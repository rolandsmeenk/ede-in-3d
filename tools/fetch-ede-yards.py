"""Cache public inputs for build-ede-yards.py. A finished request is never repeated."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import gzip
from hashlib import sha256
import json
from pathlib import Path
import time
from urllib.parse import urlparse

from flatgeobuf import Reader
import requests
import shapely as geo
from shapely.geometry import shape

from ede_map import load_playable_boundary, load_scene_metadata
from ede_gis import Frame

BAG = 'https://3dbag.fsn1.your-objectstorage.com/v20250903/'
BGT = 'https://api.pdok.nl/kadaster/bgt/ogc/v1/collections/'
WMS = 'https://service.pdok.nl/hwh/luchtfotorgb/wms/v1_0'
RD = 'http://www.opengis.net/def/crs/EPSG/0/28992'


def download(url, params=None):
    for attempt in range(4):
        try:
            response = requests.get(url, params=params, timeout=90, stream=True)
            response.raise_for_status()
            if url.endswith('.city.json.gz'):
                return response.raw.read()
            return response.content
        except requests.RequestException:
            if attempt == 3:
                raise
            time.sleep(2**attempt)


def save(path, data):
    tmp = path.with_suffix('.partial')
    tmp.write_bytes(data)
    tmp.replace(path)


def tiles(area, size):
    west, south, east, north = map(int, area.bounds)
    for x in range(west // size * size, east + 1, size):
        for y in range(south // size * size, north + 1, size):
            if area.intersects(geo.box(x, y, x + size, y + size)):
                yield x, y, x + size, y + size


def city_tiles(cache, reuse, area):
    index = cache / 'tile_index.fgb'
    if not index.exists():
        save(index, (reuse / index.name).read_bytes() if reuse and (reuse / index.name).exists()
             else download(BAG + index.name))
    with index.open('rb') as src:
        for record in Reader(src, bbox=area.bounds):
            if not area.intersects(shape(record.geometry)):
                continue
            url = record.properties['cj_download']
            if not url.startswith(BAG + 'tiles/'):
                raise ValueError(url)
            yield url, record.properties['cj_sha256']


def fetch_city(cache, reuse, item):
    url, digest = item
    path = cache / Path(urlparse(url).path).name
    source = reuse / path.name if reuse else path
    if path.exists():
        source = path
    data = source.read_bytes() if source.exists() else download(url)
    if sha256(data).hexdigest() != digest:
        raise ValueError(f'CityJSON checksum mismatch {url}')
    if source != path or not path.exists():
        save(path, data)


def fetch_bgt(cache, collection, bounds):
    path = cache / f'{collection}-{bounds[0]}-{bounds[1]}.json.gz'
    if path.exists():
        return
    endpoint = BGT + collection + '/items'
    url = endpoint
    params = {'bbox': ','.join(map(str, bounds)), 'bbox-crs': RD, 'crs': RD, 'limit': 1000, 'f': 'json'}
    features = []
    first = None
    while url:
        if url.split('?')[0] != endpoint:
            raise ValueError(url)
        page = json.loads(download(url, params))
        first = first or page.get('timeStamp')
        for row in page['features']:
            p = row['properties']
            if p.get('eind_registratie') or p.get('termination_date') or p.get('status') != 'bestaand':
                continue
            kind = p.get('fysiek_voorkomen') or p.get('plus_type') or p.get('type')
            if collection == 'onbegroeidterreindeel' and kind not in (
                    'erf', 'open verharding', 'gesloten verharding', 'half verhard'):
                continue
            features.append([p['lokaal_id'], p['version'], kind, row['geometry']])
        url = next((link['href'] for link in page['links'] if link['rel'] == 'next'), None)
        params = None
    save(path, gzip.compress(json.dumps([first, features], separators=(',', ':')).encode(), mtime=0))


def aerial(cache, bounds, layer, pixels, name):
    path = cache / name
    if not path.exists():
        data = download(WMS, dict(SERVICE='WMS', VERSION='1.3.0', REQUEST='GetMap', LAYERS=layer,
                                  STYLES='', CRS='EPSG:28992', FORMAT='image/jpeg', WIDTH=pixels,
                                  HEIGHT=pixels, BBOX=','.join(map(str, bounds))))
        if not (data.startswith(b'\xff\xd8') and data.endswith(b'\xff\xd9')):
            raise ValueError(f'Invalid orthophoto {name}')
        save(path, data)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    parser.add_argument('--reuse-city', type=Path)
    parser.add_argument('--layers', nargs='+', choices=['city', 'bgt', 'rgb', 'review', 'ahn'],
                        default=['city', 'bgt', 'rgb'])
    args = parser.parse_args()
    cache = args.cache
    cache.mkdir(parents=True, exist_ok=True)
    frame = Frame(load_scene_metadata()['lonLatAffine'])
    area = geo.transform(load_playable_boundary(), frame.scene_to_rd, interleaved=False)
    with ThreadPoolExecutor(max_workers=4) as pool:
        if 'city' in args.layers:
            jobs = list(city_tiles(cache, args.reuse_city, area.buffer(100)))
            list(pool.map(lambda item: fetch_city(cache, args.reuse_city, item), jobs))
            print('3DBAG', len(jobs), flush=True)
        if 'bgt' in args.layers:
            for collection in ['overigbouwwerk', 'waterdeel', 'onbegroeidterreindeel']:
                jobs = list(tiles(area, 4000))
                list(pool.map(lambda bounds: fetch_bgt(cache, collection, bounds), jobs))
                print(collection, len(jobs), flush=True)
        if 'rgb' in args.layers:
            jobs = list(tiles(area, 1000))
            list(pool.map(lambda b: aerial(cache, b, '2025_ortho25', 2000, f'rgb-{b[0]}-{b[1]}.jpg'), jobs))
            print('PDOK 2025', len(jobs), flush=True)
        if 'review' in args.layers:
            sites = json.loads(Path(__file__).with_name('data').joinpath('ede-yard-reference.json').read_text())
            for i, (x, z) in enumerate(sites['cameras']):
                u, v = map(round, frame.scene_to_rd(x, z))
                aerial(cache, (u-110, v-110, u+110, v+110), '2026_orthoHR', 500, f'ref-{i}.jpg')
        if 'ahn' in args.layers:
            for key in ['173000_450000', '169000_447000']:
                path = cache / f'{key}.laz'
                if not path.exists():
                    save(path, download(f'https://basisdata.nl/hwh-ahn/AHN6/01_LAZ/AHN6_2025_C_{key}.COPC.LAZ'))


if __name__ == '__main__':
    main()
