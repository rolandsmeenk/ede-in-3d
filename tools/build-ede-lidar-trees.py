"""Identify individual crowns in the AHN6 metre grids and pack nearby trees for the game."""
from collections import Counter
from functools import lru_cache
import argparse
import json
from pathlib import Path
import runpy
import struct

import numpy as np
from scipy import ndimage as ndi
from scipy.spatial import cKDTree
import shapely as geo

from ede_gis import Frame
from ede_lidar import SIZE, sheets
from ede_map import ROOT, load_coverage_polygon, load_playable_scene, read_packed
from ede_tree_expansion import polygons, poly, xy

PAD = 20  # metres, larger than smoothing, peak search and crown sampling combined
TILE = 512
ROW = np.dtype([('x', '<u2'), ('z', '<u2'), ('height', 'u1'), ('crown', 'u1')])


@lru_cache(maxsize=12)
def load_grid(path):
    with np.load(path) as arrays:
        return {key: arrays[key] for key in ('top', 'multi', 'roof')}


def neighbourhood(cache, x, y, available):
    result = {}
    for dx in (-SIZE, 0, SIZE):
        for dy in (-SIZE, 0, SIZE):
            if (x + dx, y + dy) not in available:
                continue
            data = load_grid(cache / f'{x + dx}_{y + dy}.npz')
            col, row = dx + PAD, dy + PAD
            left, bottom = max(0, col), max(0, row)
            right, top = min(SIZE + PAD * 2, col + SIZE), min(SIZE + PAD * 2, row + SIZE)
            for key, grid in data.items():
                if key not in result:
                    result[key] = np.zeros((SIZE + PAD * 2,) * 2, grid.dtype)
                result[key][bottom:top, left:right] = grid[bottom-row:top-row, left-col:right-col]
    return result


def crowns(top, multi, roof):
    # Reject isolated high returns and smooth over small holes in bare winter crowns.
    metres = top.astype(np.float32) / 100
    support = ndi.uniform_filter((top > 0).astype(np.float32), 3)
    metres[(support < 0.32) | roof] = 0
    smooth = ndi.gaussian_filter(metres, sigma=0.9, truncate=3)
    peaks = (smooth >= 3.4) & (smooth == ndi.maximum_filter(smooth, 5))
    peaks &= ~ndi.maximum_filter(roof, 3)
    # Require multi-return evidence across a patch, not just one beam on an edge.
    peaks &= ndi.uniform_filter((multi > 0).astype(np.float32), 5) > 0.22
    peaks[:PAD] = peaks[-PAD:] = False
    peaks[:, :PAD] = peaks[:, -PAD:] = False
    r, c = np.nonzero(peaks)
    # Use the local high return for height, bounded by the second highest to reject spikes.
    patch = np.stack([metres[r+j, c+i] for j in (-1, 0, 1) for i in (-1, 0, 1)])
    patch.sort(axis=0)
    height = np.minimum(patch[-1], patch[-2] + 1.5)
    # Measure the drop on twelve rays. Overlapping crowns get a spacing cap below.
    angle = np.arange(12) * np.pi / 6
    radii = np.arange(1, 12)[:, None]
    dr = np.rint(radii * np.sin(angle)).astype(int)
    dc = np.rint(radii * np.cos(angle)).astype(int)
    values = smooth[r[:, None, None] + dr, c[:, None, None] + dc]
    below = values < smooth[r, c][:, None, None] * 0.52
    widths = 2 * np.median(np.where(below.any(axis=1), below.argmax(axis=1) + 0.5, 11), axis=1)
    widths = np.clip(widths, 2.5, np.minimum(19, height * 0.64 + 1))
    return np.column_stack((c, r, height, widths))


def sheet_trees(cache, x, y, available, frame):
    grid = neighbourhood(cache, x, y, available)
    cols, rows, heights, widths = crowns(**grid).T
    own = (heights >= 4) & (heights <= 45)
    # One owner per cell. Clip after the final 10 cm quantisation, including shared sheet edges.
    east, north = x + cols[own] - PAD + 0.5, y + rows[own] - PAD + 0.5
    sx, sz = frame.rd_to_scene(east, north)
    return np.column_stack((np.round(sx, 1), np.round(sz, 1), heights[own], widths[own]))


def separate(trees):
    # Suppress duplicate tops in broad crowns, including pairs on opposite sides of a sheet.
    trees = trees[np.argsort(-trees[:, 2], kind='stable')]
    index = cKDTree(trees[:, :2])
    pairs = index.query_pairs(6, output_type='ndarray')
    i, j = pairs.T
    gap = np.linalg.norm(trees[i, :2] - trees[j, :2], axis=1)
    close = gap < np.clip(trees[i, 2] * 0.18, 3.5, 5)
    keep = np.ones(len(trees), dtype=bool)
    keep[j[close]] = False
    trees = trees[keep]
    # A single close neighbour need not constrain the rest of the crown.
    gap = cKDTree(trees[:, :2]).query(trees[:, :2], k=5, distance_upper_bound=20)[0][:, 1:]
    trees[:, 3] = np.minimum(trees[:, 3], 1.35 * np.minimum(gap, 20).mean(axis=1))
    return trees


def exclusion_zones(scene):
    # Protect buildings (including courtyards), water, carriageways, cycle tracks and walking routes.
    obstacles = polygons(scene['buildings']) + polygons(scene['water'])
    for name in ('road-surfaces', 'north-paving', 'corridor-paving', 'fringe-paving'):
        layer = read_packed(f'assets/ede-{name}.json.gz')
        for surface in layer['surfaces']:
            obstacles.extend(poly(polygon) for polygon in surface['polygons'])
    for way in scene['roads'] + scene['railways']:
        width = way.get('width', 4)
        obstacles.append(geo.LineString(xy(way['pts'])).buffer(max(1, width / 2), quad_segs=2))
    return geo.STRtree(obstacles)


def mapped_stems(frame):
    unpack = runpy.run_path(str(ROOT / 'tools/build-ede-trees.py'))['unpack_baseline']
    mapped = unpack(ROOT / 'assets/ede-trees-expanded.bin', frame)
    north = read_packed('assets/ede-north-v1.json.gz')['trees']
    return cKDTree([row.world for row in mapped] + [(t['x'], t['z']) for t in north]), mapped


def measurements(candidates, stems, inventory):
    """Only mutual nearest neighbours. Preserve every nonzero inventory measurement."""
    distance, index = stems.query(candidates[:, :2])
    matched = np.flatnonzero((index < len(inventory)) & (distance <= np.minimum(2.5, candidates[:, 3] * 0.5)))
    nearest = cKDTree(candidates[:, :2]).query(stems.data[index[matched]])[1]
    result = bytearray()
    for i in matched[nearest == matched]:
        stem = inventory[index[i]]
        if stem.sources & 8 or stem.height or stem.crown_width:
            continue
        x, z = stem.world
        height, width = candidates[i, 2:]
        result.extend(struct.pack('<iiBB', round(x * 5), round(z * 5), round(height * 5), round(width * 10)))
    return result


def keep_clear(trees, stems, zones, counts):
    bounds = load_coverage_polygon('playableBoundary')
    geo.prepare(bounds)
    trees = trees[geo.contains_xy(bounds, *trees[:, :2].T)]
    counts['inside'] += len(trees)
    if not len(trees):
        return trees
    distance = stems.query(trees[:, :2], distance_upper_bound=9)[0]
    matched = distance <= np.clip(trees[:, 3] * 0.53, 3.5, 8)
    counts['nearInventory'] += int(matched.sum())
    trees = trees[~matched]
    blocked = np.zeros(len(trees), dtype=bool)
    hits = zones.query(geo.points(trees[:, :2]), predicate='dwithin', distance=0.45)[0]
    blocked[hits] = True
    counts['obstructed'] += int(blocked.sum())
    return trees[~blocked]


def pack(rows, tx, tz):
    records = np.empty(len(rows), dtype=ROW)
    records['x'] = np.rint((rows[:, 0] - tx * TILE) * 10)
    records['z'] = np.rint((rows[:, 1] - tz * TILE) * 10)
    records['height'] = np.rint(rows[:, 2] * 5)
    records['crown'] = np.rint(rows[:, 3] * 10)
    return struct.pack('<4shhI', b'ELT1', tx, tz, len(rows)) + records.tobytes()


def export(trees, output, counts):
    output.mkdir(parents=True, exist_ok=True)
    tx, tz = np.floor(trees[:, :2] / TILE).astype(int).T
    order = np.lexsort((trees[:, 0], trees[:, 1], tz, tx))
    change = np.flatnonzero(np.diff(tx[order]) | np.diff(tz[order])) + 1
    tiles = []
    for group in np.split(order, change):
        x, z = int(tx[group[0]]), int(tz[group[0]])
        raw = pack(trees[group], x, z)
        (output / f'{x}_{z}.bin').write_bytes(raw)
        tiles.append([x, z, len(group)])
    manifest = dict(version=1, tileMeters=TILE, count=len(trees), audit=dict(counts), tiles=tiles)
    (output / 'manifest.json').write_text(json.dumps(manifest, separators=(',', ':')) + '\n')
    print(f'{len(trees):,} trees in {len(tiles)} tiles. {counts}', flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    parser.add_argument('--output', type=Path, default=ROOT / 'assets/ede-lidar-trees')
    args = parser.parse_args()
    scene = load_playable_scene()
    frame = Frame(scene['meta']['lonLatAffine'])
    available = set(sheets(frame))
    missing = [xy for xy in available if not (args.cache / f'{xy[0]}_{xy[1]}.npz').exists()]
    if missing:
        raise SystemExit(f'Missing {len(missing)} sheets. Run tools/ede_lidar.py first.')
    stems, inventory = mapped_stems(frame)
    zones = exclusion_zones(scene)
    counts = Counter(sheets=len(available))
    sources, rows = [], []
    for i, (x, y) in enumerate(sorted(available), 1):
        with np.load(args.cache / f'{x}_{y}.npz') as raw:
            counts['returns'] += int(raw['points'])
            counts['sourceBytes'] += int(raw['size'])
            sources.append(f"{raw['digest']}  {raw['source']}")
        candidates = sheet_trees(args.cache, x, y, available, frame)
        rows.append(candidates)
        if i % 25 == 0:
            print(f'{i}/{len(available)}', counts, flush=True)
    candidates = np.concatenate(rows)
    found = separate(candidates)
    counts['duplicates'] = len(candidates) - len(found)
    dims = measurements(found, stems, inventory)
    counts['enriched'] = len(dims) // 10
    trees = np.concatenate([keep_clear(chunk, stems, zones, counts)
                            for chunk in np.array_split(found, 32)])
    export(trees, args.output, counts)
    (args.output / 'sizes.bin').write_bytes(b'ELS1' + dims)
    (args.output / 'sources.sha256').write_text('\n'.join(sources) + '\n')


if __name__ == '__main__':
    main()
