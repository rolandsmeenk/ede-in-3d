"""Build a training-only feature cache for Arnhem and Utrecht, in RD New."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
from pathlib import Path
import subprocess
from urllib.parse import urlencode

import numpy as np
from scipy.spatial import cKDTree

from ede_map import read_packed
from ede_tree_photos import sample, source_digest
from ede_tree_types import model

ARNHEM = ('https://hub.arcgis.com/api/v3/datasets/4d988cd7848049d3a574fcbd477985be_0/'
          'downloads/data?format=geojson&spatialRefId=28992&where=1%3D1')
UTRECHT = ('https://services-eu1.arcgis.com/SMnoOtmU2UWf0vRp/arcgis/rest/services/'
           'bomenkaart_2026/FeatureServer')
LAYERS_RD = {'arnhem': ARNHEM, 'utrecht-park': UTRECHT + '/0', 'utrecht-bos': UTRECHT + '/1'}
ATTRIBUTION = {
    'arnhem': 'Gemeente Arnhem, Bomenkaart (CC BY 4.0), https://www.arcgis.com/home/item.html?id=4d988cd7848049d3a574fcbd477985be',
    'utrecht': 'Gemeente Utrecht, Bomenkaart (CC BY-SA 4.0), https://open.utrecht.nl/dataset/bomen/24462069-4993-4106-9e69-a52d5e56baac',
}
MAX_PER_CLASS_CITY = 2000
MAX_PER_CELL = 3


def fetch(url):
    return subprocess.check_output(['curl', '-fsSL', '--retry', '3', '--max-time', '120', url])


def utrecht(layer):
    def query(**options):
        data = json.loads(fetch(layer + '/query?' + urlencode(dict(f='json', where='1=1', **options))))
        if 'error' in data:
            raise ValueError(data['error'])
        return data

    count = query(returnCountOnly='true')['count']
    if not count:
        raise ValueError('Empty Utrecht register')

    def page(first):
        d = query(outFields='OBJECTID,Wetenschap,plantjaar', outSR=28992, orderByFields='OBJECTID ASC',
                  resultOffset=first, resultRecordCount=2000)
        if d['spatialReference']['wkid'] != 28992 or len(d['features']) != min(count-first, 2000):
            raise ValueError(f'Incomplete Utrecht page at offset {first}')
        return d['features']

    with ThreadPoolExecutor(max_workers=4) as pool:
        features = [f for batch in pool.map(page, range(0, count, 2000)) for f in batch]
    ids = [f['attributes']['OBJECTID'] for f in features]
    if len(set(ids)) != count or sorted(ids) != ids:
        raise ValueError('Utrecht register changed during download')
    return dict(wkid=28992, features=features)


def load(cache, key, download):
    source = LAYERS_RD[key]
    path = cache / (key + ('.geojson' if key == 'arnhem' else '.json'))
    if not download or path.exists():
        raw = path.read_bytes()
    elif key == 'arnhem':
        # Preserve the original GeoJSON bytes so the Hub download can be checked directly.
        raw = fetch(source)
    else:
        raw = json.dumps(utrecht(source), sort_keys=True, separators=(',', ':')).encode()
    d = json.loads(raw)
    if key == 'arnhem':
        if d['crs']['properties']['name'] != 'urn:ogc:def:crs:EPSG::28992':
            raise ValueError('Expected RD New for Arnhem')
    elif d['wkid'] != 28992:
        raise ValueError('Expected RD New for Utrecht')
    if not d['features']:
        raise ValueError(f'Empty register: {key}')
    if not path.exists():
        tmp = path.with_suffix('.part')
        tmp.write_bytes(raw)
        tmp.replace(path)
    print(key, len(d['features']), flush=True)
    return d['features'], dict(url=source, records=len(d['features']), sha256=sha256(raw).hexdigest())


def candidates(layers, names):
    """Keep ambiguous stems as neighbours even if their own label is unusable."""
    points = []
    for source, (key, (features, _)) in enumerate(layers.items()):
        for f in features:
            geom = f.get('geometry')
            if not geom:
                continue
            if key == 'arnhem':
                x, y = geom['coordinates']
                a = f['properties']
                label, year = a['BOOMSOORT'], a['PLANTJAAR']
            else:
                x, y = geom['x'], geom['y']
                a = f['attributes']
                label, year = a['Wetenschap'], a['plantjaar']
            in_bounds = (175000 < x < 205000 and 430000 < y < 465000) if key == 'arnhem' else (
                110000 < x < 145000 and 440000 < y < 470000)
            if not in_bounds:
                raise ValueError(f'Unexpected RD point in {key}: {x}, {y}')
            group = model(' '.join((label or '').split()))
            valid = str(year).isdecimal() and 1500 <= int(year) < 2025 and group in names
            points.append((x, y, names.index(group) if valid else -1, source))
    rows = np.array(points, dtype=float)
    distance = cKDTree(rows[:, :2]).query(rows[:, :2], k=2)[0][:, 1]
    keep = (rows[:, 2] >= 0) & (distance >= 4)
    for i, (_, info) in enumerate(layers.values()):
        info['candidates'] = int(np.sum(keep & (rows[:, 3] == i)))
        if not info['candidates']:
            raise ValueError(f'No eligible trees from {info["url"]}')
    return rows[keep]


def usable(x, columns):
    """Require a tall, leafy crown near the stem, with valid terrain and both ortho seasons."""
    def field(name):
        return x[:, columns.index(name)]
    return ((field('valid_ahn') >= .8) & (field('height') >= 3)
            & (field('centre_density') >= 1/3) & (field('summer_inner_green_share') >= .6)
            & (field('summer_inner_contrast') >= .15) & (field('spring_inner_nir') > 0))


def balanced(rows, ids, seed):
    """Limit repeated avenues, then give each city the same budget per species."""
    chosen = []
    cells, totals = {}, {}
    for i in np.random.default_rng(seed).permutation(ids):
        x, y, label, layer = rows[i]
        group = (layer == 0, label)  # Utrecht park and woodland share a budget
        cell = (*group, int(x // 100), int(y // 100))
        if cells.get(cell, 0) >= MAX_PER_CELL or totals.get(group, 0) >= MAX_PER_CLASS_CITY:
            continue
        cells[cell] = cells.get(cell, 0) + 1
        totals[group] = totals.get(group, 0) + 1
        chosen.append(i)
    return np.sort(chosen)


def training_data(cache, names, columns, ede_rd, buffer, seed):
    meta = json.loads((cache / 'registers.json').read_text())
    info = json.loads((cache / 'features.json').read_text())
    rows = np.load(cache / 'registers.npy')
    x = np.load(cache / 'features.npy', mmap_mode='r')
    if (meta['labels'] != names or list(meta['layers']) != list(LAYERS_RD)
            or info['columns'] != columns or info['records'] != source_digest({'registers': rows})
            or x.shape != (len(rows), len(columns))):
        raise ValueError('Stale external register data. Rebuild ede_tree_registers.py first.')
    # Keep one independent external training set for every outer and inner fold.
    distance = cKDTree(ede_rd).query(rows[:, :2])[0]
    keep = usable(x, columns) & (distance >= buffer)
    selected = balanced(rows, np.flatnonzero(keep), seed)
    for i, (key, layer) in enumerate(meta['layers'].items()):
        layer['eligible'] = int(np.sum(keep & (rows[:, 3] == i)))
        labels = rows[selected, 2][rows[selected, 3] == i].astype(int)
        if not len(labels):
            raise ValueError(f'No eligible training trees from {key}')
        layer['used'] = len(labels)
        layer['perClass'] = dict(zip(names, np.bincount(labels, minlength=len(names)).tolist()))
    meta.update(images=info['images'], records=info['records'], attribution=ATTRIBUTION,
                maxPerCityClass=MAX_PER_CLASS_CITY, maxPer100mClass=MAX_PER_CELL,
                minDistanceEdeMeters=round(float(distance[selected].min()), 2),
                selectedSha256=sha256(rows[selected].astype('<f8').tobytes()).hexdigest())
    return x[selected], rows[selected, 2].astype(int), meta


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    parser.add_argument('--download', action='store_true')
    parser.add_argument('--workers', type=int, default=5)
    args = parser.parse_args()
    cache = args.cache / 'external'
    cache.mkdir(parents=True, exist_ok=True)
    layers = {key: load(cache, key, args.download) for key in LAYERS_RD}
    names = sorted(read_packed('assets/ede-tree-types.json.gz')['groups'])
    rows = candidates(layers, names)
    sample(cache, {'registers': rows}, rows[:, :2], args.workers, args.download)
    np.save(cache / 'registers.npy', rows)
    info = dict(labels=names, layers={key: meta for key, (_, meta) in layers.items()})
    (cache / 'registers.json').write_text(json.dumps(info, indent=2))


if __name__ == '__main__':
    main()
