#!/usr/bin/env python3
"""Bake BAG residential VBOs into the playable OSM scene from a monthly LV-BAG extract.

Usage: python tools/build-ede-residential-units.py lvbag-extract-nl.zip
Download the official ZIP from https://service.pdok.nl/kadaster/bag/atom/downloads/lvbag-extract-nl.zip.
The build reads local inputs and needs the same Shapely/pyproj environment as ede_gis.
"""

import argparse
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import gzip
import json
from math import dist
from pathlib import Path
import re
import shutil
import tempfile
import subprocess
from urllib.parse import urlencode
import xml.etree.ElementTree as ET
from zipfile import ZipFile

from shapely import STRtree, make_valid, transform
from shapely.geometry import Point, Polygon, box, shape

from ede_gis import Frame
from ede_map import ROOT, load_playable_scene

ACTIVE_VBO = {'Verblijfsobject in gebruik', 'Verblijfsobject in gebruik (niet ingemeten)', 'Verbouwing verblijfsobject'}
ACTIVE_PAND = {'Pand in gebruik', 'Pand in gebruik (niet ingemeten)', 'Verbouwing pand'}
PARCEL_CACHE = ROOT / 'tools/data/ede-residential-ground-parcels.json.gz'
BRK = 'https://api.pdok.nl/kadaster/brk-kadastrale-kaart/ogc/v1/collections/perceel/items'
SOURCE = 'https://service.pdok.nl/kadaster/bag/atom/downloads/lvbag-extract-nl.zip'


def municipal_records(archive, kind, object_name):
    # The country ZIP contains a compressed ZIP for each object type. Spool the two
    # needed streams separately. Seeking within an outer compressed member is expensive.
    member, = [name for name in archive.namelist() if re.fullmatch(r'9999' + kind + r'\d{8}\.zip', name)]
    with archive.open(member) as compressed, tempfile.TemporaryFile() as spool:
        shutil.copyfileobj(compressed, spool, length=2**20)
        with ZipFile(spool) as chunks:
            for name in chunks.namelist():
                if not name.endswith('.xml'):
                    continue
                data = chunks.read(name)
                # Search decompressed bytes before XML parsing. A VBO registered by
                # another municipality can still name an Ede pand as a parent.
                if b'>0228' not in data:
                    continue
                root = ET.fromstring(data)
                snapshot = root.findtext('.//{*}StandTechnischeDatum')
                if not snapshot:
                    raise ValueError(f'Missing snapshot date in {name}')
                for obj in root.iterfind('.//{*}' + object_name):
                    identity = obj.findtext('{*}identificatie')
                    refs = tuple(sorted(set(n.text for n in obj.iterfind('.//{*}PandRef'))))
                    if not identity.startswith('0228') and not any(p.startswith('0228') for p in refs):
                        continue
                    history = obj.find('.//{*}Voorkomen')
                    start = history.findtext('{*}beginGeldigheid')
                    end = history.findtext('{*}eindGeldigheid')
                    if (start > snapshot or (end and end <= snapshot)
                            or history.find('{*}eindRegistratie') is not None
                            or history.find('{*}tijdstipNietBag') is not None
                            or history.find('{*}tijdstipInactief') is not None):
                        continue
                    yield snapshot, identity, refs, obj


def source_data(archive, frame):
    units, polygons, dates = {}, {}, set()
    for snapshot, identity, refs, obj in municipal_records(archive, 'VBO', 'Verblijfsobject'):
        dates.add(snapshot)
        if obj.findtext('{*}status') not in ACTIVE_VBO or not refs:
            continue
        uses = {n.text for n in obj.findall('{*}gebruiksdoel')}
        position = obj.find('.//{*}Point/{*}pos')
        xy = None
        if position is not None:
            easting, northing, *_ = map(float, position.text.split())
            xy = frame.rd_to_scene(easting, northing)
        units[identity] = (refs, uses, xy)
    parents = {p for refs, uses, _ in units.values() if 'woonfunctie' in uses for p in refs}
    for snapshot, identity, _, obj in municipal_records(archive, 'PND', 'Pand'):
        dates.add(snapshot)
        if identity not in parents or obj.findtext('{*}status') not in ACTIVE_PAND:
            continue
        polygon = obj.find('.//{*}Polygon')
        if polygon is None or not polygon.get('srsName', '').endswith('28992'):
            raise ValueError(f'Unsupported pand geometry {identity}')
        dimension = int(polygon.get('srsDimension', '2'))
        rings = []
        for element in polygon.findall('.//{*}posList'):
            coordinates = list(map(float, element.text.split()))
            stride = int(element.get('srsDimension', dimension))
            rings.append(list(zip(coordinates[::stride], coordinates[1::stride])))
        geometry = make_valid(transform(Polygon(rings[0], rings[1:]), frame.rd_to_scene, interleaved=False))
        if geometry.geom_type == 'Polygon' and geometry.area > 1:
            polygons[identity] = geometry
    if len(dates) != 1 or not parents or not polygons:
        raise ValueError(f'Incomplete monthly BAG snapshot ({dates}, {len(parents)} parents, {len(polygons)} polygons)')
    return dates.pop(), units, polygons


def osm_shapes(buildings):
    ids, shapes, info = [], [], {}
    for building in buildings:
        ring = building['ring']
        if len(ring) < 6 or building.get('part') or building['kind'] == 'part':
            continue
        outer, *holes = [list(zip(r[::2], r[1::2])) for r in [ring, *building.get('holes', [])]]
        polygon = make_valid(Polygon(outer, holes))
        if polygon.area > 1:
            ids.append(building['id'])
            shapes.append(polygon)
            info[building['id']] = building
    return ids, shapes, info


def match_osm(pand, index, shapes, ids):
    candidates = []
    for i in index.query(pand, predicate='intersects'):
        overlap = pand.intersection(shapes[i]).area
        coverage = overlap / pand.area
        if coverage >= 0.75:
            iou = overlap / (pand.area + shapes[i].area - overlap)
            candidates.append((coverage, iou, ids[i]))
    if not candidates:
        return None
    # Prefer the tightest matching envelope among equally well-covered pands.
    best_coverage = max(row[0] for row in candidates)
    comparable = sorted((r for r in candidates if r[0] >= best_coverage - 0.05), key=lambda r: (-r[1], r[2]))
    if len(comparable) > 1 and comparable[1][1] > comparable[0][1] * 0.95:
        return None
    return comparable[0][2]


def side_by_side(building, residents, active_count, homogeneous, owners, *, parcel_check=False):
    if (not building or not homogeneous or owners != 1 or active_count != len(residents)
            or not 2 <= active_count <= 12
            or building['kind'] not in ({'house'} if parcel_check else {'terrace', 'semidetached_house'})
            or building.get('levels', 0) > 3 or building.get('h', 0) > 12):
        return False
    if building['kind'] == 'semidetached_house' and active_count != 2:
        return False
    points = [(x / 10, z / 10) for _, x, z in residents]
    a, b = max(((a, b) for a in points for b in points), key=lambda pair: dist(*pair))
    length = dist(a, b)
    if length < 3.5:
        return False
    dx, dz = (b[0] - a[0]) / length, (b[1] - a[1]) / length
    if any(abs((x - a[0]) * dz - (z - a[1]) * dx) > 2.0 for x, z in points):
        return False
    stations = sorted((x - a[0]) * dx + (z - a[1]) * dz for x, z in points)
    return all(3.5 <= right - left <= 15 for left, right in zip(stations, stations[1:]))


def fetch_ground_parcels(requests, frame, path):
    def fetch(item):
        pand, footprint, dwellings = item
        # The clipped sample keeps enough of the lot on all sides of the house
        # to re-test point containment and land extending outside the footprint.
        clip = box(*footprint.bounds).buffer(5, join_style='mitre')
        params = {'bbox': ','.join(f'{v:.8f}' for v in frame.geographic_bounds(clip.bounds)),
                  'limit': 1000, 'f': 'json'}
        data = json.loads(subprocess.check_output(
            ['curl', '-fsSL', '--max-time', '45', '--retry', '3', BRK + '?' + urlencode(params)]))
        if any(link['rel'] == 'next' for link in data['links']):
            raise ValueError(f'Truncated parcel response at {pand}')
        points = [Point(x/10, z/10) for _, x, z in dwellings]
        found = []
        for feature in data['features']:
            prop = feature['properties']
            if prop.get('status_historie_waarde') != 'Geldig' or not feature['geometry']:
                continue
            geom = make_valid(transform(shape(feature['geometry']), frame.lon_lat_to_scene, interleaved=False))
            local = geom.intersection(clip)
            if local.geom_type != 'Polygon' or not any(local.covers(point) for point in points):
                continue
            rings = [[round(c * 100) for xy in list(r.coords)[:-1] for c in xy]
                     for r in [local.exterior, *local.interiors]]
            found.append([prop['identificatie_lokaal_id'], rings])
        return pand, sorted(found)

    with ThreadPoolExecutor(max_workers=5) as pool:
        snapshots = dict(pool.map(fetch, requests))
    payload = {'source': BRK, 'retrieved': datetime.now(timezone.utc).date().isoformat(),
               'pands': {p: v for p, v in sorted(snapshots.items()) if len(v) > 1}}
    path.write_bytes(gzip.compress(json.dumps(payload, separators=(',', ':')).encode(), mtime=0))


def ground_partitions(records, footprint, dwellings):
    """Require one substantial, separate land parcel under and outside each dwelling."""
    polygons = []
    for identity, rings in records:
        outer, *holes = [list(zip((x / 100 for x in ring[::2]), (z / 100 for z in ring[1::2]))) for ring in rings]
        polygons.append((identity, make_valid(Polygon(outer, holes))))
    if len(polygons) != len(dwellings):
        return {}
    assigned = set()
    partitions = {}
    for unit_id, x, z in dwellings:
        point = Point(x / 10, z / 10)
        if not footprint.covers(point):
            return {}
        owners = [(identity, poly) for identity, poly in polygons
                  if poly.contains(point) and poly.boundary.distance(point) >= 0.6]
        if len(owners) != 1:
            return {}
        identity, parcel = owners[0]
        section = parcel.intersection(footprint)
        area = section.area
        if identity in assigned or area < max(22, footprint.area * 0.55 / len(dwellings)) or parcel.area - area < 5:
            return {}
        assigned.add(identity)
        partitions[unit_id] = (
            [round(c * 10) for xy in list(section.exterior.coords)[:-1] for c in xy]
            if section.geom_type == 'Polygon' else [])
    return partitions if sum(poly.intersection(footprint).area for _, poly in polygons) >= footprint.area * 0.94 else {}


def bake(scene, snapshot, units, polygons, parcel_path=None, refresh=False):
    osm_ids, osm_polys, osm_info = osm_shapes(scene['buildings'])
    index = STRtree(osm_polys)
    counts, residents, mixed = Counter(), defaultdict(list), set()
    for identity, (refs, uses, xy) in units.items():
        counts.update(refs)
        if uses != {'woonfunctie'}:
            mixed.update(refs)
        if 'woonfunctie' not in uses or xy is None:
            continue
        eligible = [p for p in refs if p in polygons]
        if len(refs) > 1:
            # One VBO can span several pands. Count it on every parent, assign
            # its door group once, and only where its surveyed point lies.
            point = Point(xy)
            eligible = [p for p in eligible if polygons[p].covers(point)]
        if len(eligible) == 1:
            residents[eligible[0]].append([identity, *(round(c * 10) for c in xy)])
    matched = {p: match_osm(polygons[p], index, osm_polys, osm_ids) for p in residents}
    owners = Counter(matched.values())
    candidates = {p for p, dwellings in residents.items()
                  if side_by_side(osm_info.get(matched[p]), dwellings, counts[p], p not in mixed,
                                  owners[matched[p]], parcel_check=True)}
    if refresh:
        fetch_ground_parcels([(p, polygons[p], residents[p]) for p in sorted(candidates)],
                             Frame(scene['meta']['lonLatAffine']), parcel_path)
    parcels = json.loads(gzip.decompress(parcel_path.read_bytes()))['pands'] if parcel_path else {}
    rows = []
    for p, dwellings in sorted(residents.items()):
        osm = matched[p]
        ring = []
        if osm and owners[osm] > 1:
            ring = [round(c * 10) for xy in list(polygons[p].exterior.coords)[:-1] for c in xy]
        building = osm_info.get(osm)
        if counts[p] == 1:
            # One entirely residential VBO in its own pand is one household.
            # An explicit apartment/non-residential or tall OSM building vetoes
            # private ground access; direct BAG-only rendering also checks height.
            ground = p not in mixed and (not building or (
                building['kind'] in {'house', 'yes', 'detached', 'semidetached_house', 'terrace',
                                     'residential', 'farm', 'bungalow'}
                and building.get('levels', 0) <= 3 and building.get('h', 0) <= 12))
        else:
            ground = side_by_side(building, dwellings, counts[p], p not in mixed, owners[osm])
            if p in candidates and p in parcels:
                partitions = ground_partitions(parcels[p], polygons[p], dwellings)
                ground = bool(partitions)
                if ground:
                    dwellings = [unit + [partitions[unit[0]]] if partitions[unit[0]] else unit for unit in dwellings]
        row = [p, osm, ring, sorted(dwellings), counts[p], int(ground)]
        rows.append(row)
    if sum(len(r[3]) for r in rows) != len({u[0] for r in rows for u in r[3]}):
        raise ValueError('A VBO was assigned to multiple building envelopes')
    return {'version': 1, 'source': SOURCE, 'date': snapshot, 'pands': rows}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('extract', type=Path)
    parser.add_argument('--output', type=Path, default=ROOT / 'assets/ede-residential-units.json.gz')
    parser.add_argument('--parcel-cache', type=Path, default=PARCEL_CACHE)
    parser.add_argument('--refresh-parcels', action='store_true', help='refresh the public BRK ground parcel evidence')
    args = parser.parse_args()
    scene = load_playable_scene()
    frame = Frame(scene['meta']['lonLatAffine'])
    with ZipFile(args.extract) as source:
        payload = bake(scene, *source_data(source, frame), args.parcel_cache, args.refresh_parcels)
    data = json.dumps(payload, separators=(',', ':')).encode()
    args.output.write_bytes(gzip.compress(data, compresslevel=9, mtime=0))
    rows = payload['pands']
    print(f'{len(rows):,} pands, {sum(len(r[3]) for r in rows):,} unique residential VBOs, '
          f'{sum(r[1] is not None for r in rows):,} matched to OSM; {args.output.stat().st_size:,} bytes')


if __name__ == '__main__':
    main()
