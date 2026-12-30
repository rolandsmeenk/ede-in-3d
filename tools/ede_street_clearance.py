"""Bake visual corrections for misplaced stems, lamps and street furniture in Ede."""

from collections import Counter, defaultdict
from dataclasses import dataclass
import gzip
import json
import math
import runpy
import struct

import numpy as np
import shapely as geo

from ede_gis import Frame
from ede_map import ROOT, load_coverage_polygon, load_playable_scene, read_packed
from ede_tree_expansion import SOLID_STRUCTURES, SURVEYED, poly, polygons, xy

OUTPUT = ROOT / 'assets/ede-street-clearance.json.gz'
MOVABLE = {'bench', 'bikeRack', 'bin', 'container', 'electricalCabinet'}
PAVING = ('road-surfaces', 'corridor-paving', 'north-paving', 'fringe-paving', 'terrain-paving')
TRAFFIC = {'fietspad', 'ov-baan', 'verbindingsweg', 'verkeersdrempel', 'woonerf', 'overweg'}
WALKING = {'footway', 'pedestrian', 'path', 'steps', 'bridleway'}
GAP = 0.12
# Shortest translation first. Never send a misplaced object across a carriageway to the opposite verge.
OFFSETS = np.array([(r * math.cos(i * math.pi / 8), r * math.sin(i * math.pi / 8))
                    for r in (.2, .4, .65, .95, 1.3, 1.65, 1.99) for i in range(16)])


@dataclass
class Site:
    kind: str
    x: float
    z: float
    radius: float
    fixed: bool = False
    identity: str = ''
    footprint: object = None

    def shapes(self, positions):
        if self.footprint is None:
            return geo.points(positions)
        return geo.polygons(positions[:, None, :] + self.footprint)


def furniture(row):
    x, z = row['position']
    kind = row['type']
    width, length = row.get('width', .5), row.get('length', row.get('depth', .5))
    if kind == 'bikeRack':
        width, length = .06, length + .06
    if row.get('model') == 'underground':
        width, length = width * 1.55, length * 1.55
    # Same local X/Z basis as the mesh and oriented collider in ede-detail.js.
    a = row.get('angle', 0)
    c, s = math.cos(a), math.sin(a)
    corners = np.array([[-1, -1], [1, -1], [1, 1], [-1, 1]]) * [width / 2, length / 2]
    fixed = (kind not in MOVABLE or bool(row.get('profileId'))
             or row.get('topY') is not None or row.get('surveyY') is not None)
    return Site(kind, x, z, .04, fixed, row['id'], corners @ np.array([[c, -s], [s, c]]))


def inventory(frame):
    unpack = runpy.run_path(str(ROOT / 'tools/build-ede-trees.py'))['unpack_baseline']
    trees = {}
    for name in ('ede-trees-expanded.bin', 'ede-trees.bin'):
        for tree in unpack(ROOT / 'assets' / name, frame):
            trees.setdefault(tree.world, Site('tree', *tree.world, max(.16, tree.diameter / 200),
                                             bool(tree.sources & SURVEYED)))
    for tree in read_packed('assets/ede-north-v1.json.gz')['trees']:
        p = tree['x'], tree['z']
        trees.setdefault(p, Site('tree', *p, .16))
    yield from trees.values()
    data = gzip.decompress((ROOT / 'assets/ede-lamps.bin.gz').read_bytes())
    magic, count = struct.unpack_from('<4sI', data)
    if magic != b'EDL3' or len(data) != 8 + count * 18:
        raise ValueError('Expected EDL3 lamps')
    for x, z, _, _, _, _, flags, layer in struct.iter_unpack('<iihHhHBb', data[8:]):
        if not layer:
            yield Site('lamp', x / 5, z / 5, .11, bool(flags & 14))
    for name in ('municipal', 'bgt', 'utility'):
        for row in read_packed(f'assets/ede-{name}-detail.json.gz')['features']:
            if not row.get('level') and 'position' in row and row['type'] != 'groundCover':
                yield furniture(row)


def masks(scene):
    traffic, obstacles = [], polygons(scene['buildings']) + polygons(scene['water'])
    covered = defaultdict(set)
    for name in PAVING:
        data = read_packed(f'assets/ede-{name}.json.gz')
        for way, indices in data['covered'].items():
            covered[way].update(indices)
        for surface in data['surfaces']:
            if surface.get('layer'):
                continue
            kind = surface.get('function', '')
            if kind in TRAFFIC or kind.startswith('rijbaan '):
                target = traffic
            elif surface.get('traffic') or kind in {'inrit', 'parkeervlak', 'voetpad', 'voetgangersgebied'}:
                # Do not displace objects already on a sidewalk, but avoid placing new ones there.
                if kind in {'voetpad', 'voetgangersgebied'}:
                    # Keep a through route clear, allow narrow street furniture at the outer edge.
                    for polygon in surface['polygons']:
                        core = poly(polygon).buffer(-.55, quad_segs=2)
                        if not core.is_empty:
                            obstacles.append(core)
                    continue
                target = obstacles
            else:
                continue
            target.extend(poly(polygon) for polygon in surface['polygons'])
    for road in scene['roads']:
        if road.get('layer') or road.get('bridge') or road.get('tunnel'):
            continue
        coords = xy(road['pts'])
        half = (road.get('bgtWidth') or road.get('bgt', {}).get('width') or road.get('width') or 6) / 2
        if road['kind'] in WALKING:
            obstacles.append(geo.LineString(coords).buffer(min(half, .8), quad_segs=2))
            continue
        if road['kind'] == 'cycleway':
            half = max(.75, half)
        for i, (a, b) in enumerate(zip(coords, coords[1:])):
            if i not in covered[road['id']] and math.dist(a, b) >= .8:
                traffic.append(geo.LineString([a, b]).buffer(half, cap_style='flat'))
    for way in scene['railways']:
        if not way.get('layer'):
            obstacles.append(geo.LineString(xy(way['pts'])).buffer(2, quad_segs=2))
    for row in json.loads((ROOT / 'assets/ede-bgt.json').read_text())['structures']:
        if row['kind'] in SOLID_STRUCTURES:
            obstacles.extend(poly(polygon) for polygon in row['polygons'])
    return geo.STRtree(traffic), geo.STRtree(obstacles)


def clear_sites(sites, traffic, obstacles, boundary):
    positions = np.array([(s.x, s.z) for s in sites])
    shapes = geo.points(positions)
    for i, site in enumerate(sites):
        if site.footprint is not None:
            shapes[i] = site.shapes(positions[i:i+1])[0]
    radii = np.array([s.radius for s in sites])
    occupied = geo.STRtree(shapes)
    moved = defaultdict(list)
    result = defaultdict(list)
    geo.prepare(boundary)
    hits = traffic.query(shapes, predicate='dwithin', distance=radii)[0]
    for i in np.unique(hits):
        site = sites[i]
        if site.fixed or not geo.contains_xy(boundary, site.x, site.z):
            continue
        key = [site.x, site.z] if not site.identity else [site.identity, site.x, site.z]
        candidates = np.round(positions[i] + OFFSETS, 2)
        footprints = site.shapes(candidates)
        free = geo.contains_xy(boundary, *candidates.T)
        for index in (traffic, obstacles):
            free[index.query(footprints, predicate='dwithin', distance=site.radius + GAP)[0]] = False
        # Reserve original positions conservatively, plus all accepted destinations.
        near = occupied.query(shapes[i], predicate='dwithin', distance=6)
        near = near[near != i]
        if len(near):
            free &= ~geo.dwithin(footprints[:, None], shapes[near], site.radius + radii[near] + GAP).any(axis=1)
        cell = math.floor(site.x / 8), math.floor(site.z / 8)
        for dx in (-1, 0, 1):
            for dz in (-1, 0, 1):
                for shape, radius in moved.get((cell[0] + dx, cell[1] + dz), ()):
                    free &= ~geo.dwithin(footprints, shape, site.radius + radius + GAP)
        for k in np.flatnonzero(free):
            # Reject jumps through a wall, canal or footpath.
            path = geo.LineString([positions[i], candidates[k]])
            if len(obstacles.query(path, predicate='intersects')):
                continue
            key.extend(candidates[k].tolist())
            moved[cell].append((footprints[k], site.radius))
            break
        result[site.kind].append(key)
    return dict(result)


def isolated_hedges(scene):
    """Only inferred stubs, checking neighbouring tiles and measured boundary continuations."""
    parcels = read_packed('assets/ede-parcel-detail.json.gz')
    lines, stubs = [], {}

    def add(rows):
        for row in rows:
            if row['type'] not in {'fence', 'hedge'} or row.get('level'):
                continue
            if row.get('points'):
                shape = geo.LineString(row['points'])
                if row['type'] == 'hedge' and row.get('status') == 'inferred' and shape.length < 1.5:
                    stubs[len(lines)] = row['id']
                lines.append(shape)
            elif row.get('polygon'):
                lines.append(geo.Polygon(row['polygon'], row.get('holes')))

    add(read_packed('assets/ede-bgt-detail.json.gz')['features'])
    add(parcels['features'])
    for tile in parcels['tiles']:
        add(read_packed(f"assets/ede-parcel-tiles/{tile['id']}.json.gz")['features'])
    index = geo.STRtree(lines + polygons(scene['buildings']))
    return sorted(identity for i, identity in stubs.items()
                  if len(index.query(lines[i], predicate='dwithin', distance=.8)) == 1)


def main():
    scene = load_playable_scene()
    sites = list(inventory(Frame(scene['meta']['lonLatAffine'])))
    print('Sites', Counter(site.kind for site in sites), flush=True)
    roads, obstacles = masks(scene)
    corrections = clear_sites(sites, roads, obstacles, load_coverage_polygon('playableBoundary'))
    for kind, rows in corrections.items():
        shifted = sum(len(row) >= 4 for row in rows)
        print(kind, 'moved', shifted, 'hidden', len(rows) - shifted)
    hedges = isolated_hedges(scene)
    print('Isolated inferred hedges', len(hedges))
    data = json.dumps(dict(version=1, corrections=corrections, hedges=hedges), separators=(',', ':'), allow_nan=False)
    OUTPUT.write_bytes(gzip.compress(data.encode(), mtime=0))


if __name__ == '__main__':
    main()
