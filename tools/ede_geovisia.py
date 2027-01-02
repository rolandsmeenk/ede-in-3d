"""Fetch the public GeoVisia tree table from KaartViewer, clipped to GM0228."""
import argparse
from collections import Counter, defaultdict
import csv
import gzip
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from itertools import chain
import json
from math import dist
from pathlib import Path
import subprocess
import time
from urllib.parse import urlencode

import shapely as geo
from scipy.spatial import cKDTree

from ede_gis import Frame
from ede_map import ROOT, load_coverage_polygon, load_scene_metadata, read_packed
from ede_tree_types import model, pairs

URL = ('https://geo.ede.nl/admin/v2/kaartviewerapi/bookmark/60/domain/13/'
       'presentation/2864/filter/3005?request=data&trekking=1')
FIELDS = ('id beheergebied wijk buurt openbareruimte soortnaam soortnaam_ned '
          'stamdiameter stamdiameterklasse leeftijd jaarvanaanleg geom').split()
SIDE = 2000
STATUS = {'unnamed': 'geen soortnaam', 'conflicts': 'afwijkend', 'confirmed': 'bevestigd',
          'added': 'toegevoegd', 'noProfile': 'geen profiel'}


def municipality():
    frame = Frame(load_scene_metadata()['lonLatAffine'])
    return geo.transform(load_coverage_polygon('playableBoundary'), frame.scene_to_rd, interleaved=False)


def tiles(area, side=SIDE):
    west, south, east, north = map(int, area.bounds)
    for x in range(west // side * side, east + 1, side):
        for y in range(south // side * side, north + 1, side):
            if area.intersects(geo.box(x, y, x + side, y + side)):
                yield x, y, side


def query(x, y, side):
    # WITHIN excludes the polygon edge. Overlap by one metre on every side.
    left, b, r, t = x - 1, y - 1, x + side + 1, y + side + 1
    form = {'draw': 2, 'start': 0, 'length': 25, 'search[value]': '', 'search[regex]': 'false',
            'geometryCheck': 'true', 'geometry[column]': 'geom', 'querytype': 'WITHIN',
            'filter_linked_with_geometry': 'false', 'geometriekoppel': '', 'base_filter': '',
            'base_filter_linked': '', 'cql_filter': '', 'cql_filter_linked': ''}
    for i, v in enumerate([left, b, r, b, r, t, left, t, left, b]):
        form[f'geometry[coord][{i}]'] = v
    for i, field in enumerate(FIELDS):
        for key, value in [('data', field), ('name', ''), ('searchable', 'true'), ('orderable', 'true'),
                           ('search][value', ''), ('search][regex', 'false')]:
            form[f'columns[{i}][{key}]'] = value
    return urlencode(form)


def validate(d, x, y, side):
    rows = d['data']
    if (d.get('init') or d.get('error') or len(rows) != d['recordsFiltered']
            or len(rows) != d['recordsTotal'] or len(set(i['id'] for i in rows)) != len(rows)):
        raise ValueError(f'Incomplete GeoVisia response for {x}, {y}')
    if rows and d['bboxprojection'] != 'EPSG:28992':
        raise ValueError('Expected RD New')
    for row in rows:
        a, b = row['geom']['coordinates']
        if (row['geom']['type'] != 'Point' or row['featureid'] != f"geov_imbor_boom.{row['id']}"
                or not (x - 1 < a < x + side + 1 and y - 1 < b < y + side + 1)):
            raise ValueError(f'Unexpected feature in GeoVisia tile {x}, {y}')
    return rows


def fetch(cache, tile, download):
    x, y, side = tile
    path = cache / f'{x}_{y}_{side}.json'
    if path.exists():
        return [validate(json.loads(path.read_bytes()), *tile)]
    half = side // 2
    children = [(x + dx, y + dy, half) for dx in (0, half) for dy in (0, half)]
    if not any((cache / f'{a}_{b}_{s}.json').exists() for a, b, s in children) and download:
        for attempt in range(2):
            try:
                raw = subprocess.check_output(['curl', '-fsSL', '--max-time', '45', '--data-raw', query(*tile), URL])
                rows = validate(json.loads(raw), *tile)
                tmp = path.with_suffix('.part')
                tmp.write_bytes(raw)
                tmp.replace(path)
                return [rows]
            except (subprocess.CalledProcessError, ValueError, KeyError) as error:
                print('Retry or split', tile, error, flush=True)
                if side <= 500 and attempt:
                    raise
                time.sleep(2)
                if side > 500:
                    break
    if side <= 500:
        raise FileNotFoundError(path)
    return [batch for child in children for batch in fetch(cache, child, download)]


def merge(batches, area):
    by_id = {}
    for batch in batches:
        for row in batch:
            if by_id.setdefault(row['id'], row) != row:
                raise ValueError(f"GeoVisia changed between requests for {row['featureid']}")
    if not by_id:
        raise ValueError('Empty GeoVisia register')
    geo.prepare(area)
    return [row for _, row in sorted(by_id.items()) if geo.intersects_xy(area, *row['geom']['coordinates'])], len(by_id)


def snapshot(cache, download=False):
    cache.mkdir(parents=True, exist_ok=True)
    area = municipality()
    cells = list(tiles(area))
    batches = []
    with ThreadPoolExecutor(max_workers=2) as pool:
        for i, result in enumerate(pool.map(lambda cell: fetch(cache, cell, download), cells), 1):
            batches.extend(result)
            if i % 10 == 0:
                print('GeoVisia', i, '/', len(cells), sum(map(len, batches)), flush=True)
    rows, unique = merge(batches, area)
    total = sum(map(len, batches))
    digest = sha256(json.dumps(rows, sort_keys=True, separators=(',', ':')).encode()).hexdigest()
    info = dict(url=URL, crs='EPSG:28992', area='GM0228', tiles=len(batches), downloaded=total,
                repeated=total-unique, outside=unique-len(rows), records=len(rows), sha256=digest)
    print(info, flush=True)
    return rows, info


def enrich(sites, rows, base, info, recovered=()):
    """Keep earlier fieldwork and model labels. Use original EDT4 positions as persistent keys."""
    names = {(x / 5, z / 5): label for label, coords in base.items()
             for x, z in zip(coords[::2], coords[1::2], strict=True)}
    info.update(original=len(names), distanceMeters=.75, ambiguityMeters=.30)
    counters = Counter()
    groups = defaultdict(list)
    species, classes, details, conflicts = {}, {}, [], []
    inventory = {tree.world: f'inventory/{i}' for i, tree in enumerate(sites)}
    links = {}
    points = [row['geom']['coordinates'] for row in rows]
    seen = set()
    for tree, i, distance in chain(pairs(sites, points, 0, .75), recovered):
        row = rows[i]
        if tree.world in seen or row['id'] in links:
            raise ValueError('MOR link would displace an existing registration')
        seen.add(tree.world)
        x, z = (round(v * 5) for v in tree.world)
        old = names.get(tree.world)
        latin = ' '.join((row['soortnaam'] or '').split())
        label = model(latin)
        counters['matched'] += 1
        if not latin:
            status = 'unnamed'
        elif old and label != old:
            status = 'conflicts'
            conflicts.extend((x, z))
        elif label:
            status = 'confirmed' if old else 'added'
            names[tree.world] = label
        else:
            status = 'noProfile'
        counters[status] += 1
        links[row['id']] = (inventory[tree.world], round(distance, 3), STATUS[status], old, names.get(tree.world))
        if status in ('unnamed', 'conflicts'):
            continue
        group = (latin, row['soortnaam_ned'])
        diameter = row['stamdiameterklasse']
        if diameter == 'Niet te beoordelen':
            diameter = None
        year = row['jaarvanaanleg']
        if year and not 1500 <= year <= 2100:
            year = None
        counters['diameterClass'] += int(bool(diameter))
        counters['year'] += int(bool(year))
        details.extend((x, z, species.setdefault(group, len(species)), year or 0,
                        classes.setdefault(diameter, len(classes))))
    for point, label in sorted(names.items()):
        groups[label].extend(round(v * 5) for v in point)
    info.update(counters, labelled=len(names), unmatched=len(rows)-counters['matched'])
    return dict(version=1, groups=groups,
                geovisia=dict(source=info, species=list(species), classes=list(classes),
                              rows=details, conflicts=conflicts)), links


def write_links(path, rows, links):
    """Keep the original ID and explicit non-matches for tracing the GIS export back to Ede."""
    with path.open('w', newline='', encoding='utf-8') as stream:
        writer = csv.writer(stream)
        writer.writerow(['geovisia_id', 'rd_x', 'rd_y', 'soortnaam', 'soortnaam_ned',
                         'bron_id', 'afstand_m', 'koppeling', 'groep_voor', 'groep_na'])
        for row in rows:
            link = links.get(row['id'], ('', '', 'niet gekoppeld', '', ''))
            writer.writerow([row['id'], *row['geom']['coordinates'], row['soortnaam'], row['soortnaam_ned'], *link])


def reviewed_sites(frame, rows, info):
    from ede_tree_mor import BUILD, INVENTORY, LINKS, original, reviewed
    replay = read_packed(LINKS)
    stems = original(BUILD['unpack_baseline'](INVENTORY, frame))
    if (replay['source'] != info['sha256']
            or replay['inventory'] != sha256(BUILD['pack'](stems, preserve_order=True)).hexdigest()):
        raise ValueError('Refresh the MOR replay before changing GeoVisia or the inventory')
    index = {row['id']: i for i, row in enumerate(rows)}
    by_id = {row['id']: row for row in rows}
    additions = []
    placed = []
    for r in reviewed():
        row = by_id[r['id']]
        world = r['scene_x'], r['scene_z']
        p = frame.scene_to_rd(*world)
        if row['soortnaam'] != r['naam'] or dist(p, row['geom']['coordinates']) > .15:
            raise ValueError(f"Changed placement for {r['id']}")
        additions.append(BUILD['Tree'](p, world, height=r['hoogte_top'], species=BUILD['classify'](r['naam']),
                                       sources=BUILD['PDOK'] | BUILD['MOR'] | BUILD['AHN'],
                                       crown_width=r['kroonbreedte']))
        placed.append([r['id'], round(world[0]*5), round(world[1]*5), r['bgt_id']])
    origins = [t.rd for t in additions]
    if (cKDTree(origins).query_pairs(5) or cKDTree([t.rd for t in stems]).query(origins)[0].min() <= 5
            or len({r[3] for r in placed}) != len(placed)):
        raise ValueError('Reviewed positions no longer clear')
    recovered, links, held = [], [], []
    for identity, k, distance, status in replay['decisions']:
        tree = stems[k]
        x, z = (round(v*5) for v in tree.world)
        if status == 'afwijkende soort':
            held.extend([x, z])
        if status not in ('toegevoegd', 'bevestigd', 'geen profiel'):
            continue
        if (not tree.sources & BUILD['MOR'] or tree.sources & BUILD['SURVEYED']
                or abs(dist(tree.rd, by_id[identity]['geom']['coordinates']) - distance) > .0001):
            raise ValueError('Stale MOR registration')
        recovered.append((tree, index[identity], distance))
        links.append([identity, x, z, distance, status])
    info.update(placements=len(placed), morRecovered=len(links), morDecisions=Counter(d[3] for d in replay['decisions']),
                morSha256=replay['mor'], bgtSha256=replay['bgt'])
    return stems + additions, recovered, dict(placed=placed, mor=links, morConflicts=held), replay['decisions']


def build(cache, download=False):
    from ede_tree_mor import BUILD, INVENTORY
    rows, info = snapshot(cache, download)
    info['snapshot'] = cache.name
    base = ROOT / 'tools/data/ede-tree-types-base.json.gz'
    info['baseSha256'] = sha256(base.read_bytes()).hexdigest()
    frame = Frame(load_scene_metadata()['lonLatAffine'])
    sites, recovered, supplement, decisions = reviewed_sites(frame, rows, info)
    result, links = enrich(sites, rows, read_packed(base)['groups'], info, recovered)
    result['geovisia'].update(supplement)
    if any(links.get(r[0], (None, None, None))[2] != 'toegevoegd' for r in supplement['placed']):
        raise ValueError('Missing reviewed registration')
    info['strict'] = info['matched'] - len(recovered) - info['placements']
    print(info)
    with (cache / 'mor-controle.csv').open('w', newline='', encoding='utf-8') as stream:
        writer = csv.writer(stream)
        writer.writerow(['geovisia_id', 'bron_id', 'afstand_m', 'besluit'])
        for identity, k, offset, status in decisions:
            writer.writerow([identity, f'inventory/{k}', offset, status])
    write_links(cache / 'koppelingen.csv', rows, links)
    raw = json.dumps(result, sort_keys=True, separators=(',', ':')).encode()
    INVENTORY.write_bytes(BUILD['pack'](sites, preserve_order=True))
    (ROOT / 'assets/ede-tree-types.json.gz').write_bytes(gzip.compress(raw, mtime=0))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    parser.add_argument('--download', action='store_true')
    args = parser.parse_args()
    build(args.cache, args.download)
