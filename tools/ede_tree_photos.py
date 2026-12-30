"""Sample co-registered PDOK colour-infrared imagery at Ede's real inventory and AHN6 crowns."""
import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
from hashlib import sha256
import json
from pathlib import Path
import runpy
import struct
import subprocess
import time
from urllib.parse import urlencode

import numpy as np
from PIL import Image

from ede_gis import Frame
from ede_map import ROOT, load_scene_metadata, read_packed

ASSETS = ROOT / 'assets'
LIDAR = ASSETS / 'ede-lidar-trees'
LAYERS = ('2025_ortho25IR', '2025_orthoHRIR')
WMS = 'https://service.pdok.nl/hwh/luchtfotocir/wms/v1_0'
STEP, SIDE, BORDER = .5, 1000, 12
PIXELS = int((SIDE + 2 * BORDER) / STEP)
ROW = np.dtype([('x', '<u2'), ('z', '<u2'), ('h', 'u1'), ('w', 'u1')])


def sources():
    """Order defines the score slices. Keep real stems separate from procedural infill."""
    frame = Frame(load_scene_metadata()['lonLatAffine'])
    unpack = runpy.run_path(str(ROOT / 'tools/build-ede-trees.py'))['unpack_baseline']
    trees = unpack(ASSETS / 'ede-trees-expanded.bin', frame)
    raw = (LIDAR / 'sizes.bin').read_bytes()
    if raw[:4] != b'ELS1':
        raise ValueError('Expected ELS1 dimensions')
    sizes = {(x / 5, z / 5): (h / 5, w / 10) for x, z, h, w in struct.iter_unpack('<iiBB', raw[4:])}

    def stem(tree):
        h, w = tree.height, tree.crown_width
        if not (h or w or tree.sources & 8):
            h, w = sizes.get(tree.world, (0, 0))
        return *tree.world, h, w

    yield 'inventory', np.array([stem(t) for t in trees])
    north = read_packed('assets/ede-north-v1.json.gz')['trees']
    yield 'north', np.array([(t['x'], t['z'], t.get('h') or 0, 0) for t in north])
    samples = json.loads((ASSETS / 'ede-forest-canopy/manifest.json').read_bytes())['northernTreeSamples']
    yield 'samples', np.array([(*s, 0) for s in samples])
    manifest = json.loads((LIDAR / 'manifest.json').read_bytes())
    for tx, tz, count in manifest['tiles']:
        name = f'{tx}_{tz}'
        raw = (LIDAR / f'{name}.bin').read_bytes()
        if struct.unpack_from('<4shhI', raw) != (b'ELT1', tx, tz, count) or len(raw) != count * 6 + 12:
            raise ValueError(f'Bad AHN6 tile {name}')
        a = np.frombuffer(raw, dtype=ROW, offset=12)
        yield name, np.column_stack((tx * 512 + a['x'] / 10, tz * 512 + a['z'] / 10,
                                     a['h'] / 5, a['w'] / 10))


def photo(cache, x, y, layer, offline):
    path = cache / f'{x}_{y}_{layer}.jpg'
    if path.exists():
        return path
    if offline:
        raise FileNotFoundError(path)
    query = urlencode(dict(SERVICE='WMS', VERSION='1.3.0', REQUEST='GetMap', LAYERS=layer, STYLES='',
                           CRS='EPSG:28992', FORMAT='image/jpeg', WIDTH=PIXELS, HEIGHT=PIXELS,
                           BBOX=f'{x-BORDER},{y-BORDER},{x+SIDE+BORDER},{y+SIDE+BORDER}'))
    tmp = path.with_suffix('.part')
    for retry in range(4):
        try:
            subprocess.run(['curl', '-fsSL', '--max-time', '65', f'{WMS}?{query}', '-o', str(tmp)], check=True)
            with Image.open(tmp) as img:
                if img.size != (PIXELS, PIXELS) or img.mode != 'RGB':
                    raise ValueError(f'Invalid orthophoto {path.name}')
                img.load()
            tmp.replace(path)
            return path
        except (OSError, subprocess.CalledProcessError):
            if retry == 3:
                raise
            time.sleep(2 ** retry)


def elevation(cache, x, y, kind, offline):
    """Use one ground and surface pair per 2 km, on the same RD grid as the photos."""
    path = cache / f'{x}_{y}_{kind}.tif'
    if path.exists():
        return path
    if offline:
        raise FileNotFoundError(path)
    query = urlencode([('service', 'WCS'), ('request', 'GetCoverage'), ('version', '2.0.1'),
                       ('coverageId', f'{kind}_05m'), ('format', 'image/tiff'), ('scaleFactor', '0.25'),
                       ('subset', f'x({x-BORDER},{x+2*SIDE+BORDER})'),
                       ('subset', f'y({y-BORDER},{y+2*SIDE+BORDER})')])
    url = 'https://service.pdok.nl/rws/ahn/wcs/v1_0?' + query
    tmp = path.with_suffix('.part')
    subprocess.run(['curl', '-fsSL', '--retry', '3', '--max-time', '90', url, '-o', str(tmp)], check=True)
    with Image.open(tmp) as img:
        if (img.size != (1012, 1012) or img.mode != 'F' or img.tag_v2[33550][:2] != (2, 2)
                or img.tag_v2[33922][3:5] != (x - BORDER, y + 2 * SIDE + BORDER)):
            raise ValueError(f'Unexpected AHN extent for {path.name}')
        img.load()
    tmp.replace(path)
    return path


def terrain_origin(x, y):
    return tuple(int(v // (2 * SIDE)) * (2 * SIDE) for v in (x, y))


def heights(cache, tiles, workers, offline):
    origins = sorted({terrain_origin(*xy) for xy, _ in tiles})
    with ThreadPoolExecutor(max_workers=workers) as pool:
        jobs = [pool.submit(elevation, cache, x, y, kind, offline)
                for x, y in origins for kind in ('dtm', 'dsm')]
        for i, job in enumerate(as_completed(jobs), 1):
            job.result()
            if i % 30 == 0:
                print(f'AHN {i}/{len(jobs)}', flush=True)


def groups(rd):
    xy = np.floor(rd / SIDE).astype(int) * SIDE
    order = np.lexsort((xy[:, 0], xy[:, 1]))
    cuts = np.flatnonzero(np.any(np.diff(xy[order], axis=0), axis=1)) + 1
    return [(tuple(xy[ids[0]]), ids) for ids in np.split(order, cuts)]


def disc(radius, spacing):
    limit = int(radius / spacing)
    y, x = np.mgrid[-limit:limit+1, -limit:limit+1]
    near = x*x + y*y <= (radius / spacing) ** 2
    return y[near], x[near]


def colour_features(image, rows, cols, prefix):
    """False-colour WMS JPEG channels. Ratios are image features, not calibrated reflectance."""
    dr, dc = disc(5, STEP)
    rr, cc = rows[:, None] + dr, cols[:, None] + dc
    nir, red, green = image[rr, cc].astype(np.float32).transpose(2, 0, 1)
    contrast = (nir - red) / (nir + red + 8)
    green_ratio = (green - red) / (green + red + 8)
    texture = np.abs(nir - image[rr, cc+1, 0]) + np.abs(nir - image[rr+1, cc, 0])
    result = {}
    for ring, mask in [('inner', dr*dr + dc*dc <= 16), ('outer', dr*dr + dc*dc > 16)]:
        key = f'{prefix}_{ring}_'
        for name, array in [('nir', nir), ('red', red), ('green', green), ('contrast', contrast),
                            ('green_ratio', green_ratio), ('texture', texture)]:
            region = array[:, mask]
            result[key + name] = region.mean(axis=1)
            result[key + name + '_sd'] = region.std(axis=1)
        result[key + 'green_share'] = (contrast[:, mask] > .15).mean(axis=1)
        result[key + 'shadow'] = (nir[:, mask] < 65).mean(axis=1)
        values = np.sort(contrast[:, mask], axis=1)
        result[key + 'p90'] = values[:, int(.9 * values.shape[1])]
        result[key + 'p10'] = values[:, int(.1 * values.shape[1])]
    return result


def height_features(dtm, dsm, rows, cols):
    # Apply the same height measurement to labelled and unlabelled sites. Registered sizes
    # are often missing or class midpoints, unlike the individual AHN6 crown measurements.
    dr, dc = disc(8, 2)
    rr, cc = rows[:, None] + dr, cols[:, None] + dc
    terrain, top = dtm[rr, cc], dsm[rr, cc]
    valid = (np.abs(terrain) < 500) & (np.abs(top) < 500)
    surface = np.where(valid, np.clip(top - terrain, 0, 50), 0)
    distance = dr*dr + dc*dc
    peak = np.sort(surface[:, distance <= 4], axis=1)[:, -2]
    result = {'height': peak, 'valid_ahn': valid.mean(axis=1)}
    for ring, mask in [('centre', distance <= 2), ('middle', (distance > 2) & (distance <= 6)),
                       ('edge', distance > 6)]:
        heights = surface[:, mask]
        result[ring + '_height'] = heights.mean(axis=1)
        result[ring + '_relief'] = heights.std(axis=1)
        result[ring + '_density'] = (heights > np.maximum(3, peak[:, None] * .6)).mean(axis=1)
    return result


def extract(cache, xy, rd):
    x, y = xy
    ox, oy = terrain_origin(x, y)

    def load(name):
        with Image.open(name) as img:
            return np.array(img)

    images = [load(photo(cache, x, y, layer, True)) for layer in LAYERS]
    ahn = [load(elevation(cache, ox, oy, layer, True)) for layer in ('dtm', 'dsm')]
    batches = []
    for batch in np.array_split(rd, max(1, (len(rd) + 1023) // 1024)):
        east, north = batch.T
        rows = np.floor((y + SIDE + BORDER - north) / STEP).astype(int)
        cols = np.floor((east - x + BORDER) / STEP).astype(int)
        features = colour_features(images[0], rows, cols, 'summer')
        features.update(colour_features(images[1], rows, cols, 'spring'))
        for name in ('nir', 'contrast', 'green_share', 'texture', 'green_ratio'):
            features['change_' + name] = features['summer_inner_' + name] - features['spring_inner_' + name]
        features.update(height_features(*ahn, np.floor((oy + 2 * SIDE + BORDER - north) / 2).astype(int),
                                        np.floor((east - ox + BORDER) / 2).astype(int)))
        batches.append(np.column_stack(list(features.values())).astype(np.float32))
    return list(features), np.concatenate(batches)


def source_digest(data):
    digest = sha256()
    for name, a in data.items():
        digest.update(name.encode())
        digest.update(np.asarray(a, dtype='<f8').tobytes())
    return digest.hexdigest()


def build_features(cache, tiles, rd, data, workers):
    def process(tile):
        xy, ids = tile
        return ids, extract(cache, xy, rd[ids])
    output = None
    with ThreadPoolExecutor(max_workers=workers) as pool:
        for i, (ids, (names, values)) in enumerate(pool.map(process, tiles), 1):
            if output is None:
                output = np.empty((len(rd), len(names)), dtype=np.float32)
            output[ids] = values
            if i % 30 == 0:
                print(f'Features {i}/{len(tiles)}', flush=True)
    if not np.isfinite(output).all():
        raise ValueError('Non-finite tree features')
    sources = sorted([photo(cache, *xy, layer, True) for xy, _ in tiles for layer in LAYERS] +
                     [elevation(cache, *origin, kind, True) for origin in {terrain_origin(*xy) for xy, _ in tiles}
                      for kind in ('dtm', 'dsm')])
    hashes = ''.join(f'{sha256(path.read_bytes()).hexdigest()}  {path.name}\n' for path in sources)
    (cache / 'images.sha256').write_text(hashes)
    np.save(cache / 'features.npy', output)
    (cache / 'features.json').write_text(json.dumps(dict(columns=names, records=source_digest(data),
                                                        images=sha256(hashes.encode()).hexdigest())))
    print('Features', output.shape, flush=True)


def sample(cache, data, rd, workers, download):
    tiles = groups(rd)
    print(f'{len(rd):,} points, {len(tiles)} photo pairs', flush=True)
    heights(cache, tiles, workers, not download)

    def process(tile):
        (x, y), ids = tile
        return [photo(cache, x, y, layer, not download) for layer in LAYERS]
    with ThreadPoolExecutor(max_workers=workers) as pool:
        jobs = [pool.submit(process, tile) for tile in tiles]
        for n, job in enumerate(as_completed(jobs), 1):
            job.result()
            if n % 15 == 0:
                print(f'{n}/{len(tiles)}', flush=True)
    build_features(cache, tiles, rd, data, workers)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    parser.add_argument('--download', action='store_true', help='Fetch missing PDOK images')
    parser.add_argument('--workers', type=int, default=5)
    args = parser.parse_args()
    args.cache.mkdir(parents=True, exist_ok=True)
    data = dict(sources())
    trees = np.concatenate(list(data.values()))
    frame = Frame(load_scene_metadata()['lonLatAffine'])
    rd = np.column_stack(frame.scene_to_rd(*trees[:, :2].T))
    sample(args.cache, data, rd, args.workers, args.download)


if __name__ == '__main__':
    main()
