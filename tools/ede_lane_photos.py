"""Spatially partition Ede before downloading the 2026 RGB and CIR orthophotos."""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import time
from urllib.parse import urlencode

import numpy as np
from PIL import Image

from ede_gis import Frame
from ede_map import load_scene_metadata

SIDE, PAD, STEP = 256, 16, .25
SIZE = int((SIDE + 2 * PAD) / STEP)
LAYERS = {'rgb': '2026_orthoHR', 'cir': '2026_orthoHRIR'}
SEED = 228


def frame():
    return Frame(load_scene_metadata()['lonLatAffine'])


def to_rd(scene, points):
    x, z = np.asarray(points).T[:2]
    return np.column_stack(scene.scene_to_rd(x, z))


def blocks(rd):
    return np.floor(rd / SIDE).astype(int) * SIDE


def split(data):
    scene = frame()
    target = np.concatenate([r['points'] for r in data['roads']])
    excluded = set(map(tuple, blocks(to_rd(scene, target))))
    # Rank by the length of known carriageway. Keep some sparse rural blocks.
    counts = Counter(map(tuple, blocks(to_rd(scene, np.concatenate(data['controls'])))))
    pool = sorted((k for k in counts if k not in excluded and counts[k] >= 55), key=lambda k: (-counts[k], k))
    rng = np.random.default_rng(SEED)
    dense, sparse = pool[:180], pool[180:]
    rng.shuffle(dense)
    rng.shuffle(sparse)
    chosen = dense + sparse[:90]
    rng.shuffle(chosen)
    if len(chosen) < 150:
        raise ValueError('Not enough independent BGT control blocks')
    return {name: np.asarray(keys).tolist() for name, keys in (
        ('train', chosen[100:]), ('calibrate', chosen[:50]), ('test', chosen[50:100]), ('target', sorted(excluded)))}


def request(x, y, band):
    query = urlencode(dict(SERVICE='WMS', VERSION='1.3.0', REQUEST='GetMap', LAYERS=LAYERS[band],
                           STYLES='', CRS='EPSG:28992', FORMAT='image/jpeg', WIDTH=SIZE, HEIGHT=SIZE,
                           BBOX=f'{x-PAD},{y-PAD},{x+SIDE+PAD},{y+SIDE+PAD}'))
    return f'https://service.pdok.nl/hwh/luchtfoto{band}/wms/v1_0?{query}'


def path(cache, x, y, band):
    return cache / f'{x}_{y}_{SIZE}_{LAYERS[band]}.jpg'


def fetch(cache, x, y, band, offline):
    dest = path(cache, x, y, band)
    if offline and not dest.exists():
        raise FileNotFoundError(dest)
    tmp = dest.with_suffix('.part')
    for attempt in range(5):
        try:
            if not dest.exists():
                subprocess.run(['curl', '-fsSL', '--max-time', '60', request(x, y, band), '-o', str(tmp)], check=True)
            source = dest if dest.exists() else tmp
            with Image.open(source) as image:
                if image.size != (SIZE, SIZE) or image.mode != 'RGB' or image.getextrema()[0][1] == image.getextrema()[0][0]:
                    raise OSError('Invalid or empty orthophoto ' + dest.name)
                image.load()
            if source == tmp:
                tmp.replace(dest)
            return dest.name, sha256(dest.read_bytes()).hexdigest()
        except (OSError, subprocess.CalledProcessError):
            if attempt == 4 or dest.exists():
                raise
            time.sleep(2**attempt)


def image(cache, tile):
    rgb, cir = [np.asarray(Image.open(path(cache, *tile, band))) for band in LAYERS]
    return np.dstack((rgb, cir[:, :, 0]))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('work', type=Path)
    parser.add_argument('--offline', action='store_true')
    parser.add_argument('--workers', type=int, default=4)
    args = parser.parse_args()
    work = args.work
    cache = work / 'photos'
    cache.mkdir(exist_ok=True)
    groups = split(json.loads((work / 'input.json').read_bytes()))
    print({k: len(v) for k, v in groups.items()}, flush=True)
    (work / 'blocks.json').write_text(json.dumps(groups))
    digests = {}
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        for group, tiles in groups.items():
            jobs = [pool.submit(fetch, cache, x, y, b, args.offline) for x, y in tiles for b in LAYERS]
            for i, job in enumerate(as_completed(jobs), 1):
                name, digest = job.result()
                digests[name] = digest
                if i % 50 == 0 or i == len(jobs):
                    print(group, i, '/', len(jobs), flush=True)
    (work / 'photos.json').write_text(json.dumps(digests, sort_keys=True, indent=2) + '\n')


if __name__ == '__main__':
    main()
