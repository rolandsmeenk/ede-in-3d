"""Audit unmatched GeoVisia stems without changing the map or any of its tree assets."""
import argparse
import csv
import json
import runpy
import subprocess
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from pathlib import Path
from urllib.parse import urlencode

import numpy as np
import rasterio
import shapely as geo
from PIL import Image
from scipy import ndimage as ndi
from scipy.spatial import cKDTree

from ede_geovisia import snapshot
from ede_tree_mor import original
from ede_gis import Frame
from ede_map import ROOT, load_playable_scene, load_scene_metadata, read_packed
from ede_street_clearance import PAVING, TRAFFIC, inventory, masks
from ede_tree_expansion import MOR as MOR_FLAG, REVIEWED_HOLDS, VUUR_MOR, get_points, poly, rejection_masks, spatial_masks
from ede_tree_photos import extract, groups, sources
from ede_tree_registers import usable
from ede_tree_types import pairs

AHN = runpy.run_path(str(ROOT / 'tools/fetch-ede-ahn-survey.py'))
TREES = runpy.run_path(str(ROOT / 'tools/fetch-ede-trees.py'))
MOR = 'mor-compare-2026-12-30.geojson'
SIDE = 100
PAD = 15
WIDTH = SIDE + 2 * PAD
RGB = 'https://service.pdok.nl/hwh/luchtfotorgb/wms/v1_0'
BGT_DATE = '2026-12-30'


def tile(point):
    return tuple(int(v // SIDE) * SIDE for v in point)


def bounds(x, y):
    return x - PAD, y - PAD, x + SIDE + PAD, y + SIDE + PAD


def fetch_tile(folder, key, download):
    x, y = key
    stem = f'{x}_{y}'
    box = bounds(x, y)
    rgb = folder / f'{stem}.jpg'
    bgt = folder / f'{stem}.json'
    if not download:
        for path in [rgb, bgt, folder / f'{stem}-dtm.tif', folder / f'{stem}-dsm.tif']:
            if not path.exists():
                raise FileNotFoundError(path)
    if not rgb.exists():
        query = urlencode(dict(SERVICE='WMS', VERSION='1.3.0', REQUEST='GetMap', LAYERS='2026_orthoHR',
                               STYLES='', CRS='EPSG:28992', FORMAT='image/jpeg', WIDTH=WIDTH * 10,
                               HEIGHT=WIDTH * 10, BBOX=','.join(map(str, box))))
        tmp = rgb.with_suffix('.part')
        subprocess.run(['curl', '-fsSL', '--retry', '2', '--max-time', '45', f'{RGB}?{query}', '-o', str(tmp)],
                       check=True)
        with Image.open(tmp) as img:
            if img.size != (WIDTH * 10, WIDTH * 10) or img.mode != 'RGB':
                raise ValueError(f'Unexpected image {tmp}')
            img.load()
        tmp.replace(rgb)
    for model in ('dtm', 'dsm'):
        AHN['fetch'](folder, stem, box, model)
    if not bgt.exists():
        page = TREES['fetch_json'](TREES['PDOK'], bbox=','.join(map(str, box)),
                                   **{'bbox-crs': TREES['RD_NEW']}, crs=TREES['RD_NEW'],
                                   datetime=BGT_DATE + 'T00:00:00Z', limit=1000, f='json')
        if any(link['rel'] == 'next' for link in page['links']):
            raise ValueError('BGT tile truncated')
        points = []
        for feature in page['features']:
            props = feature['properties']
            if props.get('plus_type') == 'boom' and props.get('status') == 'bestaand':
                e, n = feature['geometry']['coordinates']
                if not (box[0] <= e <= box[2] and box[1] <= n <= box[3]):
                    raise ValueError('BGT tile outside RD bounds')
                points.append([props['lokaal_id'], e, n])
        bgt.write_text(json.dumps(points))


def tiles(folder, points, download):
    folder.mkdir(exist_ok=True, parents=True)
    keys = sorted({tile(p) for p in points})
    with ThreadPoolExecutor(max_workers=2) as pool:
        for i, _ in enumerate(pool.map(lambda key: fetch_tile(folder, key, download), keys), 1):
            if i % 10 == 0:
                print(f'Inspection tiles {i}/{len(keys)}', flush=True)


def native(folder, point, key=None):
    """Test the relative height of a separate local maximum in the native 50 cm grid."""
    x, y = key or tile(point)
    west, _, _, north = bounds(x, y)
    name = f'{x}_{y}'

    def read(model):
        with rasterio.open(folder / f'{name}-{model}.tif') as raster:
            return raster.read(1, masked=True).filled(np.nan)

    h = read('dsm') - read('dtm')
    valid = np.isfinite(h) & (np.abs(h) < 100)
    height = np.where(valid, h.clip(0, 50), 0)
    filtered = ndi.gaussian_filter(height, 1.5)
    peaks = (filtered == ndi.maximum_filter(filtered, 9)) & (filtered >= 3)
    r, c = np.where(peaks)
    px = west + (c + .5) * .5
    py = north - (r + .5) * .5
    distance = np.hypot(px - point[0], py - point[1])
    centre = (int((north - point[1]) * 2), int((point[0] - west) * 2))
    offsets = np.mgrid[-4:5, -4:5]
    disk = offsets[:, np.hypot(*offsets) <= 4] + np.array(centre)[:, None]
    cover = np.mean(height[tuple(disk)] >= 3)
    near = min(distance, default=np.inf)
    peak, drop, position = 0, 0, point
    if near <= 4:
        k = distance.argmin()
        position = np.array([px[k], py[k]])
        peak = filtered[r[k], c[k]]
        # Edge at 4 m. Require a clear drop in a majority of directions.
        angle = np.arange(16) * np.pi / 8
        edge = filtered[r[k] + np.rint(8*np.sin(angle)).astype(int), c[k] + np.rint(8*np.cos(angle)).astype(int)]
        drop = np.mean(edge < .75 * peak)
    bgt = json.loads((folder / f'{name}.json').read_bytes())
    near_bgt = [(np.hypot(a-point[0], b-point[1]), key) for key, a, b in bgt]
    match = min(near_bgt, default=(np.inf, ''))
    return dict(afstand_top=near, hoogte_top=peak, dekking=cover, afname=drop, bgt_afstand=match[0],
                bgt_id=match[1], bgt_aantal=sum(int(d <= .75) for d, _ in near_bgt), top_x=position[0], top_y=position[1])


def distances(index, points):
    return geo.distance(index.geometries.take(index.nearest(points)), points)


def road_and_object_distances(frame, points):
    streets = []
    for layer in PAVING:
        for s in read_packed(f'assets/ede-{layer}.json.gz')['surfaces']:
            kind = s.get('function', '')
            if not s.get('layer') and (kind in TRAFFIC or kind.startswith('rijbaan ')):
                streets.extend(poly(p) for p in s['polygons'])
    road = distances(geo.STRtree(streets), points)
    shapes = []
    for site in inventory(frame):
        if site.kind != 'tree':
            shape = site.shapes(np.array([[site.x, site.z]]))[0]
            shapes.append(shape.buffer(site.radius, quad_segs=3) if site.radius else shape)
    # A corrected lamp or bench can occupy a second position in the scene.
    for kind, adjustments in read_packed('assets/ede-street-clearance.json.gz')['corrections'].items():
        if kind != 'tree':
            for row in adjustments:
                if len(row) >= 4:
                    shapes.append(geo.Point(*row[-2:]).buffer(.15 if kind == 'lamp' else 1.5))
    return road, distances(geo.STRtree(shapes), points)


def covers(existing, sizes, candidates):
    # Check every crown, including a wider one behind the nearest stem.
    index = cKDTree(existing)
    radius = np.maximum(5, .53 * sizes + .5)
    groups = index.query_ball_point(candidates, radius.max())
    return np.array([any(np.linalg.norm(existing[i] - p) <= radius[i] for i in ids)
                     for p, ids in zip(candidates, groups)])


def image_evidence(cache, points):
    features = np.zeros((len(points), 80), dtype=np.float32)
    def calculate(group):
        xy, ids = group
        columns, values = extract(cache, xy, points[ids])
        return ids, columns, values

    with ThreadPoolExecutor(max_workers=4) as pool:
        for ids, columns, values in pool.map(calculate, groups(points)):
            features[ids] = values
    return usable(features, columns), features[:, columns.index('height')], features[:, columns.index('summer_inner_green_share')]


def mor_points(cache, scene, frame, download):
    path = cache / MOR
    if not path.exists() and download:
        doc = TREES['fetch_json'](TREES['EDE_WFS'], service='WFS', request='GetFeature', version='2.0.0',
                                  typeNames='Ede:mor_bomen', outputFormat='application/json', count=100000)
        path.write_text(json.dumps(doc))
    rows = get_points(json.loads(path.read_bytes()), frame, scene['meta']['bounds'])
    return {i: p for i, p, _ in rows}


def inspect(cache, folder, download):
    rows, info = snapshot(folder)
    baseline = read_packed('assets/ede-tree-types.json.gz')['geovisia']['source']
    if info['sha256'] != baseline['sha256']:
        raise ValueError('This is not the GeoVisia snapshot used in the map')
    frame = Frame(load_scene_metadata()['lonLatAffine'])
    unpack = runpy.run_path(str(ROOT / 'tools/build-ede-trees.py'))['unpack_baseline']
    # Reproduce the original 7,864-point review, excluding its own eleven additions.
    stems = original(unpack(ROOT / 'assets/ede-trees-expanded.bin', frame))
    rd = np.array([row['geom']['coordinates'] for row in rows])
    matched = {i for _, i, _ in pairs(stems, rd, 0, .75)}
    if len(matched) != baseline.get('strict', baseline['matched']):
        raise ValueError('Tree inventory changed since GeoVisia was linked')
    ids = np.array([j for j in range(len(rd)) if j not in matched])
    flexible = {i for t, i, _ in pairs(stems, rd, MOR_FLAG, 2.5) if t.sources & MOR_FLAG} - matched
    q = rd[ids]
    world = np.column_stack(frame.rd_to_scene(*q.T))
    geo_index = cKDTree(rd)
    other = geo_index.query(q, k=2)[0][:, 1]
    src = dict(sources())
    src['inventory'] = src['inventory'][:len(stems)]
    if not np.array_equal(src['inventory'][:, :2], [t.world for t in stems]):
        raise ValueError('Unexpected inventory order')

    def to_rd(points):
        return np.column_stack(frame.scene_to_rd(*points.T))

    # Coordinate corrections can hide or move a trunk. Never treat its old spot as free.
    corrections = read_packed('assets/ede-street-clearance.json.gz')['corrections']
    moved = np.array([r[2:] for r in corrections['tree'] if len(r) == 4])
    # Earlier placements in ede-tree-data.js, ede-lunteren-survey.js and ede-reemst-landmark-survey.js.
    manual = np.array([[-2025.55, 1369.06], [-2022.38, 1368.19], [-2018.28, 1367.49], [-2013.03, 1367.01],
                       [-1728.91, -6110.61], [7010.70, 67.20], [7014.35, 83.48], [7018.50, 101.14]])
    for name, points in [('moved', moved), ('manual', manual)]:
        src[name] = np.column_stack((points, np.zeros_like(points)))
    occupied = np.vstack(list(src.values()))
    whole = to_rd(occupied[:, :2])
    index = cKDTree(whole)
    dist, nearest = index.query(q)
    ends = np.cumsum([len(a) for a in src.values()])
    names = list(src)
    def identifier(j):
        k = np.searchsorted(ends, j, side='right')
        return f'{names[k]}/{j - (ends[k-1] if k else 0)}'

    trunk, which = cKDTree(whole[:len(stems)]).query(q)
    print('Checks against inventory and crowns', len(ids), flush=True)
    scene = load_playable_scene()
    mor = mor_points(cache, scene, frame, download)
    identical = np.array([np.linalg.norm(p - mor.get(r['id'], (0, 0))) < .02 for r, p in zip(rows, rd)])
    road, obstacles = masks(scene)
    points = geo.points(world)
    traffic, fixed = distances(road, points), distances(obstacles, points)
    grid = geo.points(np.rint(world * 5) / 5)
    grid_space = np.minimum(distances(road, grid), distances(obstacles, grid))
    del road, obstacles
    image_ok, h, green = image_evidence(cache, q)
    # First reason wins. Keep diagnostics for all rows, even where several reasons apply.
    reason = np.select([trunk <= 2.5, dist <= 5, other <= 5, traffic <= .55, fixed <= .55],
                       ['stam', 'bezet', 'buur', 'weg', 'obstakel'], default='toets').astype(object)
    todo = np.flatnonzero(reason == 'toets')
    print('Detailed review', len(todo), flush=True)
    detail = cache / 'geovisia-review'
    tiles(detail, q[todo], download)
    previous = rejection_masks([(rows[ids[j]]['id'], q[j], world[j]) for j in todo], spatial_masks(scene))
    del scene
    rounded = np.rint(world[todo] * 5) / 5
    packed = to_rd(rounded)
    ways, furniture = road_and_object_distances(frame, geo.points(np.vstack([world[todo], rounded])))
    bgt, grid_bgt = np.split(ways, 2)
    objects, grid_objects = np.split(furniture, 2)
    over = covers(whole, occupied[:, 3], q[todo]) | covers(whole, occupied[:, 3], packed)
    extras = {}
    surroundings = {}
    for k, j in enumerate(todo):
        row = rows[ids[j]]
        loc = q[j]
        f = native(detail, loc)
        peak = np.array([f['top_x'], f['top_y']])
        alternatives = geo_index.query(peak, k=2)
        second = min(d for d, g in zip(*alternatives) if g != ids[j])
        peak_gap = min(index.query(peak)[0], second)
        others = [u for u in geo_index.query_ball_point(packed[k], 5.2) if u != ids[j]]
        grid_conflict = any(np.linalg.norm(rd[u] - packed[k]) <= 5 for u in others)
        prior = ', '.join(previous.get(k, []))
        manual_hold = min(np.linalg.norm(loc - p) for p in [*REVIEWED_HOLDS.values(), VUUR_MOR]) < .5
        f.update(scene_x=rounded[k, 0], scene_z=rounded[k, 1], grid_ruimte=grid_space[j], oude_reden=prior, handmatig=manual_hold, bgt_weg=bgt[k], voorwerp=objects[k],
                 op_grid_weg=grid_bgt[k], op_grid_vrij=grid_objects[k], top_vrij=peak_gap,
                 kroon_overlap=over[k], grid_buur=grid_conflict)
        extras[j] = f
        reason[j] = decide(f, image_ok[j], row['jaarvanaanleg'])
        surroundings[str(row['id'])] = dict(
            inventory=[whole[u].tolist() for u in index.query_ball_point(loc, 15) if u < ends[1] or u >= ends[-3]],
            canopy=[whole[u].tolist() for u in index.query_ball_point(loc, 15) if ends[1] <= u < ends[-3]],
            other=[rd[u].tolist() for u in geo_index.query_ball_point(loc, 15) if u != ids[j]])
    results = []
    for j, g in enumerate(ids):
        row = rows[g]
        results.append(dict(id=row['id'], rd_x=q[j, 0], rd_y=q[j, 1], straat=row['openbareruimte'],
                            wijk=row['wijk'], soort=row['soortnaam_ned'], naam=row['soortnaam'],
                            jaar=row['jaarvanaanleg'], stamklasse=row['stamdiameterklasse'], groep=reason[j],
                            mor=identical[g], mor_kans=g in flexible, stam_m=trunk[j], stam_id=f'inventory/{which[j]}',
                            bezet_m=dist[j], bezet_id=identifier(nearest[j]), buur_m=other[j], verkeer_m=traffic[j],
                            obstakel_m=fixed[j], beeld_2025=image_ok[j], hoogte_2025=h[j], groen_2025=green[j],
                            **extras.get(j, {})))
    candidates = [r for r in results if r['groep'] == 'kandidaat']
    verify(candidates)
    test = displacement_test(detail, {tile(p) for p in q[todo]}, matched, rd, index, geo_index)
    return results, surroundings, test


def displacement_test(detail, areas, matched, rd, index, geo_index):
    """Shift known trees well beyond matching tolerance. Ignore only the original register pin."""
    bgt = {}
    for x, y in areas:
        for key, e, n in json.loads((detail / f'{x}_{y}.json').read_bytes()):
            bgt[key] = (e, n)
    chosen = np.array([i for i in sorted(matched) if tile(rd[i]) in areas], dtype=int)
    if not bgt or not len(chosen):
        return {}
    layer = cKDTree(list(bgt.values()))
    report = {}
    for shift in (6, 8):
        angles = np.arange(8) * np.pi / 4
        probes = rd[chosen, None, :] + shift * np.column_stack((np.cos(angles), np.sin(angles)))
        probes = probes.reshape(-1, 2)
        clear = index.query(probes)[0] > 5
        # The original pin is 6 or 8 m away, so it cannot block its own shifted location.
        spaced = clear & (geo_index.query(probes)[0] > 5)
        hit = spaced & (layer.query(probes)[0] <= .75)
        remaining = 0
        for j in np.flatnonzero(hit):
            f = native(detail, probes[j], tile(rd[chosen[j // 8]]))
            remaining += int(f['afstand_top'] <= 2.5 and f['hoogte_top'] >= 3.5
                             and f['dekking'] >= .35 and f['afname'] >= .5)
        report[shift] = dict(trees=len(chosen), probes=len(probes), clear=int(clear.sum()),
                             spaced=int(spaced.sum()), bgt=int(hit.sum()), ahn=remaining)
    return report


def verify(candidates):
    if not candidates:
        return
    if len({r['bgt_id'] for r in candidates}) != len(candidates):
        raise ValueError('Repeated BGT identity')
    if len({(r['top_x'], r['top_y']) for r in candidates}) != len(candidates):
        raise ValueError('Shared AHN peak')
    packed = np.array([[r['scene_x'], r['scene_z']] for r in candidates])
    if cKDTree(packed).query_pairs(5):
        raise ValueError('Candidate stems collide on the packed grid')


def decide(f, image_ok, year):
    if f['handmatig']:
        return 'handmatig'
    if f['oude_reden'] != 'OSM vehicle surface':
        return 'herzien'
    if (not image_ok or (year and year >= 2025) or f['afstand_top'] > 2.5
            or f['hoogte_top'] < 3.5 or f['dekking'] < .35 or f['afname'] < .5):
        return 'beeld'
    if (f['grid_ruimte'] <= .55 or f['kroon_overlap'] or f['grid_buur'] or f['top_vrij'] <= 3.5
            or min(f['bgt_weg'], f['op_grid_weg'], f['voorwerp'], f['op_grid_vrij']) < 1
            or f['bgt_weg'] > 6):
        return 'ruimte'
    return 'kandidaat' if f['bgt_aantal'] == 1 else 'controle'


def clean(v):
    if isinstance(v, (np.bool_, np.int64)):
        return v.item()
    if isinstance(v, (float, np.floating)):
        return round(float(v), 4) if np.isfinite(v) else None
    return v



def deliver(cache, output, rows, context, test):
    from ede_gis import rd_pipeline
    import shutil

    output.mkdir(parents=True, exist_ok=True)
    order = ['kandidaat', 'controle', 'handmatig', 'herzien', 'ruimte', 'beeld',
             'stam', 'bezet', 'buur', 'weg', 'obstakel']
    rows.sort(key=lambda r: (order.index(r['groep']), r['straat'] or '', r['id']))
    with (output / 'onderzoek.csv').open('w', encoding='utf-8', newline='') as stream:
        writer = csv.DictWriter(stream, fieldnames=list(dict.fromkeys(k for row in rows for k in row)))
        writer.writeheader()
        writer.writerows(rows)
    for group, file in [('kandidaat', 'kandidaten'), ('controle', 'controle')]:
        features = []
        for r in rows:
            if r['groep'] == group:
                ll = rd_pipeline().transform(r['rd_x'], r['rd_y'])
                features.append(dict(type='Feature', id=r['id'], properties=r,
                                     geometry=dict(type='Point', coordinates=ll)))
        (output / f'{file}.geojson').write_text(json.dumps(dict(type='FeatureCollection', features=features)))
    shortlist = [row for row in rows if str(row['id']) in context]
    review = cache / 'geovisia-review'
    files = [cache / MOR]
    (output / 'beelden').mkdir(exist_ok=True)
    for x, y in sorted({tile((r['rd_x'], r['rd_y'])) for r in shortlist}):
        picture = review / f'{x}_{y}.jpg'
        shutil.copyfile(picture, output / 'beelden' / picture.name)
        files.extend([picture, review / f'{x}_{y}.json', review / f'{x}_{y}-dtm.tif', review / f'{x}_{y}-dsm.tif'])
    sums = {str(f.relative_to(cache)): sha256(f.read_bytes()).hexdigest() for f in files}
    counts = Counter(r['groep'] for r in rows)
    stats = dict(counts=counts, displaced=test, mor=sum(r['mor'] for r in rows),
                 possibleLinks=sum(r['mor_kans'] for r in rows), sha256=sums)
    (output / 'controle.json').write_text(json.dumps(stats, indent=2))
    template = Path(__file__).with_name('ede-geovisia-review.html').read_text()
    data = json.dumps(dict(rows=shortlist, context=context, total=len(rows)), ensure_ascii=False)
    (output / 'index.html').write_text(template.replace('@@JSON@@', data.replace('<', r'\u003c')))
    print(counts, test)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    parser.add_argument('--download', action='store_true', help='Fetch missing review tiles and MOR data')
    parser.add_argument('--output', type=Path, default=ROOT / 'exports/ede-geovisia-onderzoek')
    args = parser.parse_args()
    rows, context, test = inspect(args.cache, args.cache / 'geovisia-2026-12-30', args.download)
    rows = [{key: clean(value) for key, value in row.items()} for row in rows]
    deliver(args.cache, args.output, rows, context, test)


if __name__ == '__main__':
    main()
