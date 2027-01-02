"""Fetch the public Ede atlas layers. Keep original responses in a dated external cache."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import subprocess
from urllib.parse import urlencode

import shapely as geo
from ede_geovisia import municipality, tiles
from ede_map import ROOT

BASE = 'https://geo.ede.nl/admin/v2/kaartviewerapi/bookmark/'
LAYERS = {
    'kunst': '27-797', 'acv': '60-10911', 'fietsparkeren': '60-2344', 'terrassen': '60-5284',
    'zitbanken': '60-14501', 'laadpalen': '60-7234', 'historie': '72-3133', 'erven1832': '72-3857',
    'wallen': '72-5027', 'boerderijen': '72-3131', 'rijksmonumenten': '72-3069',
    'wandelen': '63-3993', 'mtb': '63-2488', 'ruiter': '63-2523', 'fietsknooppunten': '63-2486',
    'dooradering': '60-14392',
}
BOUNDS = (165000, 443000, 194000, 464000)


def description(code):
    a, b = code.split('-')
    return f'{BASE}{a}/bookmarkpresentation/{b}/presentation'


def request(code, meta, box, relation='INTERSECTS'):
    form = meta['Forms'][-1 if code in ('27-797', '60-10911', '63-3993') else 0]
    url = (BASE + code.split('-')[0] + f"/domain/{meta['DomainID']}/presentation/{meta['PresentationID']}"
           + f"/filter/{form['ID']}?request=data&trekking=1")
    args = {'draw': 2, 'start': 0, 'length': 25, 'search[value]': '', 'search[regex]': 'false',
            'geometryCheck': 'false', 'filter_linked_with_geometry': 'false', 'geometriekoppel': '',
            'base_filter': '', 'base_filter_linked': '', 'cql_filter': '', 'cql_filter_linked': ''}
    if box:
        a, b, c, d = box
        args.update({'geometryCheck': 'true', 'geometry[column]': meta['GeometryName'], 'querytype': relation})
        for i, n in enumerate((a, b, c, b, c, d, a, d, a, b)):
            args[f'geometry[coord][{i}]'] = n
    for i, item in enumerate(form['FormAttributes']):
        for key, value in [('data', item['attribute']['Attribute']), ('name', ''), ('searchable', 'true'),
                           ('orderable', 'true'), ('search][value', ''), ('search][regex', 'false')]:
            args[f'columns[{i}][{key}]'] = value
    return ['--data-raw', urlencode(args), url]


def read(path, command, download):
    if path.exists():
        return json.loads(path.read_bytes())
    if not download:
        raise FileNotFoundError(path)
    raw = subprocess.check_output(['curl', '-fsSL', '--retry', '1', '--max-time', '48', *command])
    doc = json.loads(raw)
    if '--data-raw' in command:
        validate(doc)
    path.write_bytes(raw)
    return doc


def validate(doc):
    records = doc['data']
    if (doc.get('init') or doc.get('error') or (records and doc.get('bboxprojection') != 'EPSG:28992')
            or len(records) != doc['recordsFiltered'] or len(records) != doc['recordsTotal']
            or len({r['featureid'] for r in records}) != len(records)):
        raise ValueError('Incomplete data or incorrect CRS')
    return records


def files(cache, name, download=False):
    code = LAYERS[name]
    meta = read(cache / f'{code}.json', [description(code)], download)
    if name != 'dooradering':
        box = BOUNDS if name in ('rijksmonumenten', 'fietsknooppunten') else None
        path = cache / f'{code}-data.json'
        read(path, request(code, meta, box), download)
        return meta, [path]

    region = municipality()
    geo.prepare(region)
    # Keep the original spatial query plan on refresh, including split squares.
    manifest = ROOT / 'assets/ede-atlas/bronnen.json'
    previous = json.loads(manifest.read_bytes()).get(name, {}).get('hashes', {}) if manifest.exists() else {}

    def visit(tile):
        x, y, side = tile
        if not region.intersects(geo.box(x, y, x + side, y + side)):
            return []
        path = cache / f'neo-{x}-{y}-{side}.json'
        inner = path.with_suffix('.within.json')
        # Keep the original intersection responses where available. Fetch the remaining
        # squares with an overlap so that a large forest is not returned hundreds of times.
        if path.exists():
            return [path]
        if inner.exists():
            return [inner]
        half = side // 2
        subdivided = previous and side > 250 and path.name not in previous and inner.name not in previous
        if not subdivided and not path.with_suffix('.split').exists():
            crossing = path.name in previous
            margin = 1 if crossing else 125 if side >= 1000 else 75
            box = (x - margin, y - margin, x + side + margin, y + side + margin)
            try:
                target = path if crossing else inner
                read(target, request(code, meta, box, 'INTERSECTS' if crossing else 'WITHIN'), download)
                return [target]
            except (subprocess.CalledProcessError, ValueError):
                if not download or side <= 250:
                    raise
                path.with_suffix('.split').touch()
        return [p for dx in (0, half) for dy in (0, half) for p in visit((x + dx, y + dy, half))]

    paths = []
    with ThreadPoolExecutor(4) as pool:
        for i, group in enumerate(pool.map(visit, tiles(region, 1000)), 1):
            paths.extend(group)
            if not i % 10:
                print('NEO', i, 'areas', len(paths), 'tiles', flush=True)
    return meta, paths


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    parser.add_argument('--download', action='store_true')
    args = parser.parse_args()
    args.cache.mkdir(parents=True, exist_ok=True)
    for name in LAYERS:
        metadata, paths = files(args.cache, name, args.download)
        print(name, len(paths), flush=True)
