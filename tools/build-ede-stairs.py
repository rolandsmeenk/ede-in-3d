"""Build the walkable Ede stair inventory from dated BGT polygons and 0.5 m AHN."""

import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import date
import gzip
import json
import math
from pathlib import Path
import runpy
import subprocess
from urllib.parse import urlencode

import numpy as np
import rasterio
import shapely as geo
from shapely.geometry import shape

from ede_gis import Frame, SCENE_NAP_ORIGIN
from ede_map import ROOT, load_coverage_polygon, load_scene_metadata
from ede_raster import sample_bilinear

API = 'https://api.pdok.nl/kadaster/bgt/ogc/v1/collections'
RD = 'http://www.opengis.net/def/crs/EPSG/0/28992'
AHN = runpy.run_path(str(ROOT / 'tools/fetch-ede-ahn-survey.py'))


def bgt_tile(cache, day, collection, bounds):
    key, value = ('functie', 'voetpad op trap') if collection == 'wegdeel' else ('plus_type', 'toegangstrap')
    path = cache / ('-'.join([collection, *map(str, bounds)]) + '.json')
    if not path.exists():
        query = urlencode({'bbox': ','.join(map(str, bounds)), 'bbox-crs': RD, 'crs': RD,
                           'datetime': f'{day}T00:00:00Z', key: value, 'limit': 1000, 'f': 'json'})
        url = f'{API}/{collection}/items?{query}'
        records = []
        while url:
            data = json.loads(subprocess.check_output(
                ['curl', '-fsSL', '--retry', '2', '--max-time', '65', url]))
            for feature in data['features']:
                p = feature['properties']
                if p[key] != value:
                    raise ValueError(f'Unexpected filter result: {p[key]}')
                if (p['status'] != 'bestaand' or p.get('plus_status') in ('plan', 'historie')
                        or any((p.get(k) or '9999')[:10] <= str(day) for k in ('eind_registratie', 'termination_date'))):
                    continue
                records.append(dict(id=p['lokaal_id'], kind=collection, layer=p['relatieve_hoogteligging'],
                                    material=p.get('plus_fysiek_voorkomen') or p.get('fysiek_voorkomen'),
                                    geometry=feature['geometry']))
            url = next((link['href'] for link in data['links'] if link['rel'] == 'next'), None)
        path.write_text(json.dumps(records))
    return json.loads(path.read_text())


def inventory(directory, day, frame, workers):
    cache = directory / str(day)
    cache.mkdir(parents=True, exist_ok=True)
    area = geo.transform(load_coverage_polygon('buildingBoundary'), frame.scene_to_rd, interleaved=False)
    west, south, east, north = area.bounds
    size = 1000
    tiles = [(x, y, x + size, y + size)
             for x in range(math.floor(west / size) * size, math.ceil(east), size)
             for y in range(math.floor(south / size) * size, math.ceil(north), size)
             if area.intersects(geo.box(x, y, x + size, y + size))]
    tasks = [('gebouwinstallatie', tuple(map(round, area.envelope.buffer(1).bounds)))]
    tasks.extend(('wegdeel', t) for t in tiles)
    records = {}
    print(f'Checking {len(tasks)} BGT tiles', flush=True)
    with ThreadPoolExecutor(workers) as pool:
        for batch in pool.map(lambda task: bgt_tile(cache, day, *task), tasks):
            for row in batch:
                if area.intersects(shape(row['geometry'])):
                    records[row['id']] = row
    return [records[k] for k in sorted(records)]


def survey(directory, rows, workers):
    tiles = {}
    for row in rows:
        geom = shape(row['geometry'])
        x, y = geom.centroid.coords[0]
        key = (int(x // 256) * 256, int(y // 256) * 256)
        tiles.setdefault(key, []).append(geom)

    def fetch(item):
        (x, y), parts = item
        w, s, e, n = geo.total_bounds(parts)
        bounds = (math.floor(w)-5, math.floor(s)-5, math.ceil(e)+5, math.ceil(n)+5)
        return AHN['fetch'](directory, f'stairs-{x}-{y}', bounds, 'dtm')

    with ThreadPoolExecutor(workers) as pool:
        return dict(zip(tiles, pool.map(fetch, tiles.items())))


def samples(path, polygon, margin=5):
    """Use pixel centres in the footprint. Grow the search only for missing returns."""
    with rasterio.open(path) as src:
        w, s, e, n = polygon.bounds
        window = src.window(math.floor(w)-margin, math.floor(s)-margin, math.ceil(e)+margin, math.ceil(n)+margin)
        window = window.intersection(rasterio.windows.Window(0, 0, src.width, src.height))
        y = src.read(1, window=window, masked=True).filled(np.nan)
        rows, cols = np.indices(y.shape)
        east, north = src.window_transform(window) * (cols + 0.5, rows + 0.5)
    valid = np.isfinite(y) & (y > 0) & (y < 110)
    for radius in (0, 0.5, 1, 2, 4, margin):
        mask = valid & geo.contains_xy(polygon.buffer(radius) if radius else polygon, east, north)
        if mask.sum() >= 6:
            break
    return np.column_stack((east[mask], north[mask])), y[mask].astype(float), radius


def direction(polygon, xy, heights, raised):
    # Fit the local slope, rejecting outlying returns. Snap it to the footprint
    # so a wide flight gets horizontal nosings parallel to the frontage.
    points = geo.get_coordinates(polygon.exterior)
    with np.errstate(invalid='ignore'):
        a, b, c = geo.get_coordinates(polygon.minimum_rotated_rectangle)[:3]
    axes = np.array([a-b, b-c])
    lengths = np.linalg.norm(axes, axis=1)
    axes /= lengths[:, None]
    design = np.column_stack((xy - xy.mean(axis=0), np.ones(len(xy))))
    keep = np.ones(len(xy), dtype=bool)
    for _ in range(3):
        fit = np.linalg.lstsq(design[keep], heights[keep], rcond=None)[0]
        residual = np.abs(design @ fit - heights)
        keep = residual <= max(0.10, 3 * np.median(residual))
    slopes = axes @ fit[:2]
    i = int(np.argmax(np.abs(slopes)))
    if max(abs(slopes)) < 0.065:
        i = int(np.argmin(lengths))
    if raised and lengths.max() > 3 * lengths.min():
        i = int(np.argmax(lengths))
    axis = axes[i] if slopes[i] >= 0 else -axes[i]
    run = np.ptp(points @ axis)
    return axis, run


def fit_flight(row, polygon, path, frame):
    xy, heights, radius = samples(path, polygon)
    if not len(heights):
        w, s, e, n = polygon.bounds
        bounds = (math.floor(w)-24, math.floor(s)-24, math.ceil(e)+24, math.ceil(n)+24)
        extra = AHN['fetch'](path.parent, row['id'] + '-approach', bounds, 'dtm')
        xy, heights, radius = samples(extra, polygon, 24)
    if not len(heights):
        raise ValueError(f'No nearby AHN returns at {row["id"]}')
    axis, run = direction(polygon, xy, heights, row['layer'] > 0)
    along = xy @ axis
    # End bands are more resistant to railings, trees and isolated bad cells
    # than the minimum and maximum of the raster.
    lo, hi = np.quantile(along, [0.20, 0.80])
    lower = float(np.median(heights[along <= lo]))
    upper = float(np.median(heights[along >= hi]))
    if lower > upper:
        lower, upper = upper, lower
        axis = -axis
    span = np.median(along[along >= hi]) - np.median(along[along <= lo])
    rise = min((upper - lower) * min(1.35, run / max(0.25, span)), run * 0.75)
    method = 'dtm' if not row['layer'] else 'dsm'
    if radius:
        method += '-nearby'
    # Some entrances are smaller than a cell, under an overhang, or newly
    # rebuilt. Keep their mapped outline and a modest estimated relief.
    if rise < 0.11 or radius > 2:
        rise = min(0.24, max(0.10, run * 0.16))
        method += '-estimated'
    # A thin border can wrap around a much larger landing. Its bounding
    # rectangle is not the depth of a flight (e.g. the Raadhuis facade).
    thin = polygon.area / polygon.length < 0.16
    if thin:
        rise = min(rise, 0.16)
    count = max(1, min(round(rise / 0.155), math.floor(run / 0.235)))
    if not thin and run >= 0.60 and rise >= 0.17:
        count = max(2, count)
    rise = min(rise, count * 0.205)
    center = polygon.centroid.coords[0]
    start = np.min((geo.get_coordinates(polygon.exterior) - center) @ axis)
    origin = np.array(center) + axis * start
    end = origin + run * axis
    line = np.array([frame.rd_to_scene(*origin), frame.rd_to_scene(*end)])
    return line, count, rise, method, radius, len(xy), (upper + lower) / 2


def rings(part):
    # Clockwise in scene X/Z gives upward faces in Three.js.
    poly = geo.orient_polygons(part, exterior_cw=True)
    return [geo.get_coordinates(ring)[:-1].round(3).flatten().tolist()
            for ring in [poly.exterior, *poly.interiors]]


def treads(polygon, line, count):
    """Intersect the actual outline (including holes) with each horizontal course."""
    axis = line[1] - line[0]
    width = polygon.length
    across = np.array([-axis[1], axis[0]]) * (width / np.linalg.norm(axis))
    boundaries = np.linspace(line[0], line[1], count+1)
    boundaries[0] -= axis
    boundaries[-1] += axis
    for a, b in zip(boundaries, boundaries[1:]):
        strip = geo.Polygon([a-across, a+across, b+across, b-across])
        parts = geo.get_parts(geo.intersection(polygon, strip, grid_size=0.001))
        yield [rings(p) for p in parts if p.geom_type == 'Polygon' and p.area > 1e-6]


def approach_samples(grid, path, scene, frame, step):
    """Refine the terrain only within 4 m of a steep flight."""
    w, n, e, s = scene.bounds
    xs = np.arange(math.floor((w - 4) / step), math.ceil((e + 4) / step))
    zs = np.arange(math.floor((n - 4) / step), math.ceil((s + 4) / step))
    x, z = (v.ravel() * step for v in np.meshgrid(xs, zs))
    distance = geo.distance(scene, geo.points(x, z))
    east, north = frame.scene_to_rd(x, z)
    with rasterio.open(path) as src:
        pixels = src.read(1, masked=True).filled(np.nan)
        nap = sample_bilinear(pixels, src.transform, east, north)
    for u, v, y, d in zip(x, z, nap, distance):
        if not (0 < y < 110 and d < 4):
            continue
        weight = min(1.0, (4 - d) / 3)
        key = (float(u), float(v))
        if key not in grid or weight > grid[key][1]:
            grid[key] = (round(float(y) - SCENE_NAP_ORIGIN, 3), round(float(weight), 3))


def build(rows, tiles, frame, directory):
    municipal = load_coverage_polygon('playableBoundary')
    town = geo.box(*load_scene_metadata()['bounds'])
    result, grid = [], {}
    for row in rows:
        footprint = shape(row['geometry'])
        x, y = footprint.centroid.coords[0]
        path = tiles[int(x // 256) * 256, int(y // 256) * 256]
        if row['layer']:
            w, s, e, n = footprint.bounds
            bounds = (math.floor(w)-3, math.floor(s)-3, math.ceil(e)+3, math.ceil(n)+3)
            path = AHN['fetch'](directory, row['id'], bounds, 'dsm')
        polygon = footprint.simplify(0.01)
        line, count, rise, method, radius, observations, nap = fit_flight(row, polygon, path, frame)
        scene = geo.set_precision(geo.transform(polygon, frame.rd_to_scene, interleaved=False), 0.001)
        if method == 'dtm' and rise >= 0.65 and town.covers(scene):
            approach_samples(grid, path, scene, frame, 1.5)
        elif method == 'dtm' and rise >= 1.5 and town.disjoint(scene):
            approach_samples(grid, path, scene, frame, 0.625)
        bands = list(treads(scene, line, count))
        if not all(bands):
            raise ValueError(f'Empty stair course at {row["id"]}')
        result.append(dict(id=row['id'], layer=row['layer'], material=row['material'],
                           municipal=municipal.intersects(scene), method=method, radius=radius,
                           samples=observations, midY=round(nap-SCENE_NAP_ORIGIN, 3),
                           rise=round(float(rise), 3), line=line.round(3).flatten().tolist(),
                           outline=rings(scene), treads=bands))
    return result, [[*key, *grid[key]] for key in sorted(grid)]


def from_rings(part):
    outer, *holes = (np.array(r).reshape(-1, 2) for r in part)
    return geo.Polygon(outer, holes)


def attach_structures(stairs):
    """Fit flights to BGT supports and open intersecting walls at the same level."""
    structures = json.loads((ROOT / 'assets/ede-bgt.json').read_text())['structures']
    shapes = [from_rings(s['outline']) for s in stairs]
    index = geo.STRtree(shapes)
    flights, walls = {}, {}
    for item in structures:
        kind, key = item['kind'], item['ids'][0]
        wall = not item['layer'] and kind in ('civilWall', 'noiseWall', 'retainingWall')
        if not wall and kind not in ('deck', 'platform'):
            continue
        parts, changed = [], False
        for part in item['polygons']:
            polygon = from_rings(part)
            for i in sorted(index.query(polygon)):
                stair, footprint = stairs[i], shapes[i]
                overlap = polygon.intersection(footprint).area
                if stair['layer']:
                    if not wall and 'support' not in stair and overlap > 0.5 * footprint.area:
                        stair['support'] = key
                        if kind == 'deck':
                            flights.setdefault(key, []).append(stair)
                elif wall and overlap > 0.03:
                    polygon = polygon.difference(footprint.buffer(0.20, join_style='mitre'))
                    changed = True
                elif kind == 'deck' and overlap > 0.03 and polygon.covers(geo.Point(stair['line'][:2])):
                    stair['approachDeck'] = key
            if wall:
                parts.extend(rings(p) for p in geo.get_parts(polygon) if p.area > 0.01)
        if changed:
            walls[key] = parts

    # BGT can include both opposite flights in a single footbridge deck.
    # Retain only the span between their top edges, at their mean DSM level.
    landings = {}
    for key, pair in flights.items():
        if len(pair) != 2:
            continue
        edges, axes = [], []
        for stair in pair:
            a, b = np.array(stair['line']).reshape(2, 2)
            axes.append((b - a) / np.linalg.norm(b - a))
            points = np.array(stair['outline'][0]).reshape(-1, 2)
            edges.extend(points[(points - b) @ axes[-1] > -0.05])
        if len(edges) == 4 and axes[0] @ axes[1] < -0.95:
            y = sum(s['midY'] + s['rise'] / 2 for s in pair) / 2
            landings[key] = dict(outline=rings(geo.MultiPoint(edges).convex_hull), y=round(y, 3))
    return landings, walls


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path)
    parser.add_argument('--date', type=date.fromisoformat, required=True)
    parser.add_argument('--workers', type=int, default=4)
    parser.add_argument('--output', type=Path, default=ROOT / 'assets/ede-stairs.json.gz')
    args = parser.parse_args()
    frame = Frame(load_scene_metadata()['lonLatAffine'])
    rows = inventory(args.directory, args.date, frame, args.workers)
    print(len(rows), Counter((r['kind'], r['layer']) for r in rows), flush=True)
    tiles = survey(args.directory / str(args.date), rows, args.workers)
    stairs, approaches = build(rows, tiles, frame, args.directory / str(args.date))
    source = dict(date=str(args.date), bgt=API, ahn=AHN['WCS'], resolution=0.5, datumNAP=SCENE_NAP_ORIGIN)
    landings, walls = attach_structures(stairs)
    asset = dict(version=1, source=source, stairs=stairs, approaches=approaches,
                 landings=landings, walls=walls)
    args.output.write_bytes(gzip.compress(json.dumps(asset, separators=(',', ':'), allow_nan=False).encode(), mtime=0))
    print(len(tiles), 'AHN tiles,', sum(len(s['treads']) for s in stairs), 'treads',
          Counter(s['method'] for s in stairs))


if __name__ == '__main__':
    main()
