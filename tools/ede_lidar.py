"""Reduce AHN6 classified point clouds to metre cells for Ede tree detection."""
from concurrent.futures import ThreadPoolExecutor, as_completed
from hashlib import sha256
from pathlib import Path
import argparse
import io
import time

import laspy
import numpy as np
import requests
import shapely as geo
from scipy import ndimage as ndi

from ede_gis import Frame
from ede_map import load_coverage_polygon, load_scene_metadata

SIZE = 1000
BASE = 'https://basisdata.nl/hwh-ahn/AHN6/01_LAZ/'
SELECTION = laspy.DecompressionSelection.base().decompress_z().decompress_classification()


def sheets(frame):
    # GM0228 without the 500 m travel collar.
    rd = geo.transform(load_coverage_polygon('playableBoundary'), frame.scene_to_rd, interleaved=False)
    west, south, east, north = map(int, rd.bounds)
    return [(x, y) for x in range(west // SIZE * SIZE, east, SIZE)
            for y in range(south // SIZE * SIZE, north, SIZE)
            if rd.intersects(geo.box(x, y, x + SIZE, y + SIZE))]


def grid(points, x, y):
    """Rows run north. Keep only unclassified returns as potential vegetation."""
    col = np.floor(points.x - x).astype(np.int32)
    row = np.floor(points.y - y).astype(np.int32)
    if min(col.min(), row.min()) < 0 or max(col.max(), row.max()) >= SIZE:
        raise ValueError(f'Unexpected extent in {x}_{y}')
    cell = row * SIZE + col
    z = np.rint(points.z * 100).astype(np.int32)
    cls = np.asarray(points.classification)
    ground = cls == 2
    terrain = np.bincount(cell[ground], weights=z[ground], minlength=SIZE**2)
    counts = np.bincount(cell[ground], minlength=SIZE**2)
    terrain = np.rint(terrain / np.maximum(1, counts)).reshape(SIZE, SIZE).astype(np.int16)
    missing = counts.reshape(SIZE, SIZE) == 0
    if missing.all():
        raise ValueError(f'No ground in {x}_{y}')
    terrain[missing] = terrain[tuple(ndi.distance_transform_edt(
        missing, return_distances=False, return_indices=True)[:, missing])]
    height = z - terrain.ravel()[cell]
    candidates = (cls == 1) & (height >= 250) & (height <= 5000)
    top = np.zeros(SIZE**2, dtype=np.int16)
    np.maximum.at(top, cell[candidates], height[candidates].astype(np.int16))
    # Pulses penetrating a canopy often give multiple returns, unlike a roof.
    multi = candidates & (np.asarray(points.return_number) < np.asarray(points.number_of_returns))
    count = np.bincount(cell[multi], minlength=SIZE**2)
    roof = np.bincount(cell[cls == 6], minlength=SIZE**2)
    return dict(top=top.reshape(SIZE, SIZE),
                multi=count.reshape(SIZE, SIZE).clip(0, 255).astype(np.uint8),
                roof=roof.reshape(SIZE, SIZE) >= 3)


def reduce_sheet(cache, x, y):
    dest = cache / f'{x}_{y}.npz'
    if dest.exists():
        return 'cached'
    source = f'AHN6_2025_C_{x}_{y}.COPC.LAZ'
    local = cache / f'{x}_{y}.laz'
    for attempt in range(4):
        try:
            if local.exists():
                raw = local.read_bytes()
            else:
                with requests.get(BASE + source, timeout=(15, 120)) as response:
                    response.raise_for_status()
                    raw = response.content
            break
        except requests.RequestException:
            if attempt == 3:
                raise
            time.sleep(2**attempt)
    with laspy.open(io.BytesIO(raw), decompression_selection=SELECTION) as reader:
        # Some sheets declare only horizontal RD New. Height is a same-sheet difference.
        if reader.header.parse_crs().to_epsg() not in (7415, 28992):
            raise ValueError(f'Unexpected CRS in {source}')
        cloud = reader.read()
    arrays = grid(cloud.points, x, y)
    tmp = dest.with_suffix('.part.npz')
    np.savez_compressed(tmp, **arrays, source=source, digest=sha256(raw).hexdigest(),
                        points=len(cloud.points), size=len(raw))
    tmp.replace(dest)
    return f'{len(cloud.points)} points, {len(raw) / 1e6:.1f} MB'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    parser.add_argument('--workers', type=int, default=3)
    args = parser.parse_args()
    args.cache.mkdir(parents=True, exist_ok=True)
    frame = Frame(load_scene_metadata()['lonLatAffine'])
    tiles = sorted(sheets(frame), key=lambda t: (t[0]-173000)**2 + (t[1]-450000)**2)
    print(f'{len(tiles)} AHN6 sheets', flush=True)
    errors = []
    with ThreadPoolExecutor(args.workers) as pool:
        jobs = {pool.submit(reduce_sheet, args.cache, *xy): xy for xy in tiles}
        for i, job in enumerate(as_completed(jobs), 1):
            try:
                status = job.result()
            except Exception as exc:
                errors.append(jobs[job])
                status = f'ERROR {exc}'
            print(f'{i}/{len(tiles)} {jobs[job]} {status}', flush=True)
    if errors:
        raise SystemExit(f'Missing sheets: {errors}')


if __name__ == '__main__':
    main()
