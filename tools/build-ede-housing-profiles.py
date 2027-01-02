"""Reproducible housing profile join for Ede. No street photo is a training label here."""
import argparse
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
import gzip
import json
import math
import runpy
from pathlib import Path
from statistics import median

from shapely import STRtree, Point, Polygon, make_valid, transform
from shapely.geometry import shape

from ede_map import ROOT, load_playable_scene, load_scene_metadata
from ede_gis import Frame, to_rd

ASSETS = ROOT / 'assets'
WORK = Path.home() / '.cache/ede-in-3d/woninggevels'
CITY = Path.home() / '.cache/ede-in-3d/erven-v1'
YEARS = (1920, 1945, 1965, 1975, 1990, 2005, 2015)
CBS = 'https://api.pdok.nl/cbs/wijken-en-buurten-2025/ogc/v1/collections/'


def read(path):
    with (gzip.open(path, 'rt') if path.suffix == '.gz' else path.open()) as file:
        return json.load(file)


def snapshot(city, ids):
    """Keep only the BAG ground plans and ages needed by the housing join."""
    result = {}
    for path in sorted(city.glob('*.city.json.gz')):
        tile = read(path)
        v = tile['vertices']
        sx, sy, _ = tile['transform']['scale']
        tx, ty, _ = tile['transform']['translate']
        for k, obj in tile['CityObjects'].items():
            if obj['type'] != 'Building':
                continue
            bag = k.rsplit('.', 1)[-1]
            if (ids is not None and bag not in ids) or bag in result:
                continue
            p = obj['attributes']
            rings = next((geom['boundaries'][0] for geom in obj.get('geometry', [])
                          if geom['lod'] == '0' and geom['boundaries']), [])
            if not rings:
                continue
            xy = [[(round(tx + sx * v[i][0], 3), round(ty + sy * v[i][1], 3)) for i in ring] for ring in rings]
            result[bag] = [p.get('oorspronkelijkbouwjaar'), p.get('b3_bouwlagen'), xy]
    return result


def cache_plans(city, work, ids):
    path = work / 'plans.json.gz'
    if not path.exists():
        data = snapshot(city, ids)
        if not data:
            raise ValueError('No matching 3DBAG CityJSON tiles')
        with gzip.open(path, 'wt') as out:
            json.dump(data, out, separators=(',', ':'))
    return read(path)


def fill_new_pands(rows, plans, work, frame):
    # The municipal BAG extract also includes construction after the 3DBAG release.
    # Join by exact pand ID, never by nearest building.
    missing = {bag for bag, *_ in rows if bag not in plans}
    cells = defaultdict(list)
    for bag, _, _, vbos, *_ in rows:
        if bag in missing:
            _, x, z, *_ = vbos[0]
            cells[x//5500, z//5500].append((x/10, z/10))
    download = runpy.run_path(str(Path(__file__).with_name('build-ede-building-years.py')))['download']

    def load(points):
        xs, zs = zip(*points)
        bounds = frame.geographic_bounds((min(xs)-20, min(zs)-20, max(xs)+20, max(zs)+20))
        rows = download(bounds)
        return {key: pair for key, pair in rows.items() if key in missing}

    result = {}
    with ThreadPoolExecutor(max_workers=3) as pool:
        for page in pool.map(load, cells.values()):
            for bag, (year, geo) in page.items():
                p = transform(shape(geo), lambda x,y: to_rd(x,y,'OGC:CRS84'), interleaved=False)
                if p.geom_type == 'MultiPolygon':
                    p = max(p.geoms, key=lambda g: g.area)
                if p.geom_type == 'Polygon':
                    result[bag] = [year, None, [[(round(x,3),round(y,3)) for x,y in r.coords]
                                                for r in [p.exterior,*p.interiors]]]
    with gzip.open(work / 'additional.json.gz', 'wt') as out:
        json.dump(result, out, separators=(',', ':'))
    return result


def neighbours(polys):
    """Connected blocks via actual common boundary length. No corner-only joins."""
    tree = STRtree(polys)
    links = [set() for _ in polys]
    for i, p in enumerate(polys):
        if p is None:
            continue
        for j in tree.query(p, predicate='dwithin', distance=.08):
            if j <= i:
                continue
            q = polys[j]
            if p.intersection(q).area > 1:
                continue
            # A small tolerance bridges millimetre rounding between BAG releases.
            if p.boundary.intersection(q.boundary.buffer(.08, quad_segs=1)).length >= 2.8:
                links[i].add(int(j))
                links[j].add(i)
    return links


def components(links, keys=None):
    seen = set()
    for i in range(len(links)):
        if i in seen:
            continue
        stack = [i]
        seen.add(i)
        members = []
        while stack:
            a = stack.pop()
            members.append(a)
            for b in sorted(links[a]):
                if b not in seen and (keys is None or keys[b] == keys[a]):
                    seen.add(b)
                    stack.append(b)
        yield sorted(members)


def typology(kind, count, private, floors, attached, has_plan):
    if kind == 'apartments' or (count > 1 and not private):
        return 'flat' if (floors or 0) >= 5 else 'apartment'
    if kind == 'farm':
        return 'farm'
    if kind == 'bungalow':
        return 'bungalow'
    if kind == 'terrace' or (count > 1 and private) or attached >= 3:
        return 'row'
    if kind == 'semidetached_house' or attached == 2:
        return 'pair'
    return 'detached' if has_plan or kind == 'detached' else 'house'


def bay_width(p, kind):
    # Short side is only a scale proxy. Never copy a footprint as measured glazing.
    if p is None or kind not in ('row', 'pair', 'detached', 'bungalow'):
        return 0
    box = list(p.minimum_rotated_rectangle.exterior.coords)
    width = min(math.dist(a, b) for a, b in zip(box, box[1:]))
    if not 4 <= width <= 14:
        return 0
    return round(100 * min(3.9, max(2.4, width / max(2, round(width / 3.2)))))


def period(year):
    return sum(year >= threshold for threshold in YEARS) if year else -1


def load_cbs(work):
    layers = []
    for layer, code in [('buurten','buurt'), ('wijken','wijk')]:
        page = read(work / (layer+'.json'))
        if not page['features'] or any(link.get('rel')=='next' for link in page['links']):
            raise ValueError('Expected complete CBS GM0228 layer')
        zones = {}
        for feature in page['features']:
            props = feature['properties']
            if props['gemeentecode'] != 'GM0228' or props['jaar'] != 2025:
                raise ValueError('Unexpected CBS layer')
            zones[props[code+'code']] = (props[code+'naam'], shape(feature['geometry']))
        layers.append(zones)
    return layers


def build(rows, plans, work):
    areas, districts = load_cbs(work)
    area_codes = list(areas)
    area_tree = STRtree([v[1] for v in areas.values()])
    frame = Frame(load_scene_metadata()['lonLatAffine'])
    kinds = {b['id']:b['kind'] for b in load_playable_scene()['buildings']}
    polygons, zones, attributes = [], [], []
    for bag, osm, _, units, _, private in rows:
        year, floors, rings = plans.get(bag, (0, None, []))
        if not year or not 1000 <= year < 2100 or not rings:
            raise ValueError(f'No valid construction year or outline for {bag}. Refresh the BAG cache with --fetch.')
        p = make_valid(Polygon(rings[0], rings[1:])) if rings else None
        if p is not None and (p.is_empty or p.area < 1):
            p = None
        polygons.append(p)
        _, x, z, *_ = units[0]
        address = Point(frame.scene_to_lon_lat(x/10, z/10))
        available = area_tree.query(address, predicate='intersects')
        if not len(available):
            raise ValueError('Residential address outside Ede: ' + bag)
        zones.append(area_codes[min(available)])
        attributes.append((year, floors, kinds.get(osm)))
    links = neighbours(polygons)
    sizes = [1]*len(rows)
    for block in components(links):
        for i in block:
            sizes[i] = len(block)
    keys, widths = [], []
    groups = defaultdict(list)
    year_groups = defaultdict(list)
    for i,(bag, osm, _, units, _, private) in enumerate(rows):
        year, floors, kind = attributes[i]
        typ = typology(kind, len(units), private, floors, sizes[i], polygons[i] is not None)
        width = bay_width(polygons[i], typ)
        widths.append(width)
        key = (zones[i], typ, period(year))
        keys.append(key)
        if width:
            year_groups[*key, year].append(width)
        for area in (zones[i], 'WK'+zones[i][2:8]):
            groups[area,typ,key[2]].append(width)
    block_info = {}
    for block in components(links, keys):
        if len(block) < 2:
            continue
        valid = [widths[i] for i in block if widths[i]]
        if not valid:
            continue
        # A single shade and rhythm for the contiguous part of this era.
        for i in block:
            block_info[i] = (round(median(valid)), int(rows[block[0]][0][-6:]) % 3)
    profiles = []
    lookup = {}
    for key, sample in sorted(groups.items()):
        valid = [w for w in sample if w]
        if key[0].startswith('BU') and len(sample) < 5:
            continue
        lookup[key] = len(profiles)
        profiles.append([*key, round(median(valid)) if len(valid) >= 5 else 0, len(sample)])
    # Keep one design per construction year where the group has enough
    # measurements. A connected block can still override the annual median.
    for (*key, year), sample in sorted(year_groups.items()):
        if len(sample) >= 5:
            lookup[*key, year] = len(profiles)
            profiles.append([*key, round(median(sample)), len(sample), year])
    homes = []
    for i, (zone, typ, era) in enumerate(keys):
        index = lookup.get(keys[i], lookup['WK'+zone[2:8],typ,era])
        index = lookup.get((*keys[i], attributes[i][0]), index)
        homes.append([rows[i][0],rows[i][1],attributes[i][0],index,zone,*block_info.get(i,())])
    if len(homes) != len({row[0] for row in homes}):
        raise ValueError('Duplicate BAG housing profile')
    return dict(version=1, yearBreaks=YEARS, profiles=profiles, homes=homes,
                districts={code:v[0] for code,v in districts.items()},
                areas={code:v[0] for code,v in areas.items()})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--work', type=Path, default=WORK)
    parser.add_argument('--city', type=Path, default=CITY)
    parser.add_argument('--fetch', action='store_true', help='Refresh open CBS boundaries and fill missing BAG IDs')
    args = parser.parse_args()
    args.work.mkdir(exist_ok=True, parents=True)
    rows = read(ASSETS/'ede-residential-units.json.gz')['pands']
    plans = cache_plans(args.city, args.work, {r[0] for r in rows})
    if args.fetch:
        from urllib.request import urlopen
        for layer in ('buurten', 'wijken'):
            url = CBS+layer+'/items?gemeentecode=GM0228&limit=500&f=json'
            with urlopen(url, timeout=40) as response:
                (args.work/(layer+'.json')).write_bytes(response.read())
        plans.update(fill_new_pands(rows,plans,args.work,Frame(load_scene_metadata()['lonLatAffine'])))
    else:
        plans.update(read(args.work/'additional.json.gz'))
    doc = build(rows, plans, args.work)
    print('Homes',len(rows),'districts',len(doc['districts']),'areas',len(doc['areas']),
          'years',sum(bool(r[2]) for r in doc['homes']),'block',sum(len(r)>5 for r in doc['homes']))
    print('Profiles',len(doc['profiles']),Counter(doc['profiles'][r[3]][1] for r in doc['homes']))
    out = ASSETS / 'ede-housing-profiles.json.gz'
    out.write_bytes(gzip.compress(json.dumps(doc,ensure_ascii=False,separators=(',',':')).encode(),mtime=0))


if __name__ == '__main__':
    main()
