"""Source reconciliation for the Ede yard bake. Distances are in scene metres."""
from collections import Counter, defaultdict
from hashlib import sha256
import gzip
import json
import math
from pathlib import Path
from statistics import median

import numpy as np
from PIL import Image
import shapely as geo
from shapely.geometry import shape

from ede_map import ROOT, read_packed


def packed(value):
    return gzip.compress(json.dumps(value, separators=(',', ':'), allow_nan=False).encode(), mtime=0)


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix('.partial')
    tmp.write_bytes(data)
    tmp.replace(path)


def polygon(ring, *holes):
    def pairs(flat):
        return list(zip(flat[::2], flat[1::2]))
    p = geo.Polygon(pairs(ring), list(map(pairs, holes)))
    return p if p.is_valid else p.buffer(0)


def baseline(scene, boundary):
    totals, rows = Counter(), {}
    geo.prepare(boundary)
    for row in scene['buildings']:
        p = polygon(row['ring'], *row['holes'])
        if boundary.covers(p.representative_point()):
            totals[row['kind']] += 1
            if not row.get('part') and row['kind'] != 'part':
                rows[row['id']] = (p, row['kind'], row['name'])
    return totals, rows


def dimensions(p):
    coords = list(p.minimum_rotated_rectangle.exterior.coords)
    width, length, angle = math.inf, 0, 0
    for (x, y), (u, v) in zip(coords, coords[1:]):
        d = math.hypot(u-x, v-y)
        width = min(width, d)
        if d > length:
            length, angle = d, math.degrees(math.atan2(v-y, u-x)) % 180
    return round(length, 1), round(width, 1), round(angle, 1)


def parallel(a, b):
    return a is not None and b is not None and abs((a-b+90) % 180-90) <= 14


def roof(obj, city):
    a = obj['attributes']
    ground = a.get('b3_h_maaiveld')
    faces = [f for key in obj.get('children', []) for g in city[key].get('geometry', [])
             if g['lod'] == '2.2' for f in g.get('semantics', {}).get('surfaces', [])
             if f['type'] == 'RoofSurface' and f.get('b3_hellingshoek') is not None]
    slopes = [f for f in faces if 6 < f['b3_hellingshoek'] < 75]
    angles = [round(f['b3_azimut'] % 180) for f in slopes if f.get('b3_azimut') is not None]
    # Opposite roof aspects give the same ridge direction, modulo 180 degrees.
    axis = max(angles, key=lambda a: sum(parallel(a, b) for b in angles), default=None)
    eaves = [f['b3_h_dak_min'] for f in slopes if f.get('b3_h_dak_min') is not None]
    def height(z):
        return round(z-ground, 1) if z is not None and ground is not None and z > ground else None
    return dict(year=a.get('oorspronkelijkbouwjaar'), lidar=a.get('b3_pw_datum'),
                top=height(a.get('b3_h_nok') or a.get('b3_h_dak_max')),
                eave=height(median(eaves)) if eaves else None, ridge=axis,
                pitch=round(median(f['b3_hellingshoek'] for f in slopes or faces), 1) if faces else None,
                ridges=a.get('b3_n_nok'), planes=len(faces) or None,
                glass=a.get('b3_is_glas_dak'), nursery=a.get('b3_kas_warenhuis'),
                poor=a.get('b3_pw_onvoldoende'))


def city_rows(path, frame):
    doc = read_packed(path)
    meta = doc['metadata']
    if meta['version'] != 'v2025.09.03' or not meta['referenceSystem'].endswith('/7415'):
        raise ValueError(f'Unexpected 3DBAG version or CRS: {path}')
    if not doc['vertices']:
        return
    xyz = np.asarray(doc['vertices']) * doc['transform']['scale'] + doc['transform']['translate']
    xy = np.column_stack(frame.rd_to_scene(xyz[:, 0], xyz[:, 1]))
    city = doc['CityObjects']
    for key, obj in city.items():
        if obj['type'] != 'Building':
            continue
        rings = [r for g in obj.get('geometry', []) if g['lod'] == '0' for r in g['boundaries']]
        if not rings:
            continue
        polys = [geo.Polygon(xy[outer], [xy[h] for h in holes]) for outer, *holes in rings]
        p = geo.union_all(polys) if len(polys) > 1 else polys[0]
        if not p.is_valid:
            p = p.buffer(0)
        if p.area > 0:
            yield key.rsplit('.', 1)[-1], p, roof(obj, city)


def city(cache, frame, boundary, dry):
    result = {}
    # Cache only inert data, never Python objects. Include source and importer versions.
    tag = sha256(Path(__file__).read_bytes() + repr(vars(frame)).encode()).hexdigest()[:10]
    for path in sorted(cache.glob('*.city.json.gz')):
        digest = sha256(path.read_bytes()).hexdigest()[:16]
        dest = cache / 'features' / f'{tag}-{digest}.json.gz'
        if dest.exists():
            rows = ((key, geo.from_wkb(wkb), data) for key, wkb, data in read_packed(dest))
        else:
            rows = list(city_rows(path, frame))
            if not dry:
                write(dest, packed([(k, p.wkb_hex, d) for k, p, d in rows]))
        for key, p, data in rows:
            if key not in result and boundary.covers(p.representative_point()):
                result[key] = (p, dict(data, tile=path.name.split('.')[0]))
    return result


def links(osm, bag, known):
    ids = list(osm)
    tree = geo.STRtree([osm[k][0] for k in ids])
    matches = defaultdict(list)
    for key, (p, _) in bag.items():
        definite = known.get(key)
        for i in tree.query(p, predicate='intersects'):
            oid = ids[i]
            q = osm[oid][0]
            common = p.intersection(q).area
            small, large = sorted((p.area, q.area))
            if common < .5 * small:
                continue
            ratio = common / large
            # A contained small fragment may represent a many-to-one relation.
            if ratio >= .75 or (definite == oid and ratio > .5):
                mode = 'id' if definite == oid else 'overlap'
            elif common >= .85 * small and ratio < .7:
                mode = 'deel'
            elif (ratio >= .53 and p.centroid.distance(q.centroid) <= 4
                  and parallel(dimensions(p)[2], dimensions(q)[2])):
                mode = 'nabij'
            else:
                continue
            matches[key].append((round(common, 2), oid, mode))
    return {k: sorted(v, reverse=True) for k, v in matches.items()}


def reconcile(osm, bag, residential):
    known = {row[0]: row[1] for row in residential if row[1] in osm}
    units = {row[0]: ('home' if len(row[3]) == row[4] else 'mixed') for row in residential if row[3]}
    matches = links(osm, bag, known)
    for key, oid in known.items():
        if key not in bag:
            bag[key] = (osm[oid][0], {})
            matches[key] = [(0, oid, 'id')]
    by_osm = defaultdict(list)
    for key, items in matches.items():
        for _, oid, _ in items:
            by_osm[oid].append(key)
    buildings = {}
    for key, (p, data) in bag.items():
        items = matches.get(key, [])
        aliases = [oid for _, oid, _ in items]
        oid = aliases[0] if aliases else None
        ambiguous = (len(items) > 1 or any(len(by_osm[o]) > 1 for o in aliases)
                     or bool(items and items[0][2] in ('deel', 'nabij'))
                     or key in known and known[key] != oid)
        _, kind, name = osm[oid] if oid else (None, '', '')
        buildings[key] = dict(data, poly=p, osm=aliases, kind=kind, name=name, bag=key, use=units.get(key),
                              match=items[0][2] if items else None, ambiguous=ambiguous)
    for oid, (p, kind, name) in osm.items():
        if oid not in by_osm:
            buildings[oid] = dict(poly=p, osm=[oid], kind=kind, name=name, bag=None, use=None,
                                  match=None, ambiguous=False)
    return buildings


def read_fields():
    folder = ROOT / 'assets/ede-fields-v1'
    index = json.loads((folder / 'index.json').read_bytes())
    for name in index['tiles']:
        x, z = (int(i) * index['tileSize'] for i in name.split('_'))
        for code, rings in read_packed(folder / f'{name}.json.gz'):
            if index['fields'][str(code)][3] == 'brp':
                yield code, polygon(*[[v * index['coordinateUnit'] + (z if i % 2 else x)
                                       for i, v in enumerate(ring)] for ring in rings])


def bgt(cache, collection, frame):
    seen = set()
    for path in sorted(cache.glob(f'{collection}-*.json.gz')):
        _, rows = read_packed(path)
        for key, version, kind, geometry in rows:
            if key in seen:
                continue
            seen.add(key)
            p = geo.transform(shape(geometry), frame.rd_to_scene, interleaved=False)
            yield key, kind, p if p.is_valid else p.buffer(0)


def driveways(scene):
    for r in scene['roads']:
        if r['kind'] in ('track', 'service') and not r['bridge'] and not r['tunnel']:
            yield r['id'], geo.LineString(list(zip(r['pts'][::2], r['pts'][1::2])))
    for region in ('road-surfaces', 'corridor-paving', 'north-paving', 'fringe-paving', 'terrain-paving'):
        for r in read_packed(f'assets/ede-{region}.json.gz')['surfaces']:
            if r.get('function') == 'inrit' and not r['layer']:
                for rings in r['polygons']:
                    yield r['id'], polygon(*rings)


def aerial(cache, frame, buildings):
    by_tile = defaultdict(list)
    for key, d in buildings.items():
        x, z = d['poly'].representative_point().coords[0]
        u, v = frame.scene_to_rd(x, z)
        by_tile[int(u//1000)*1000, int(v//1000)*1000].append((key, u, v))
    for (x, y), rows in by_tile.items():
        path = cache / f'rgb-{x}-{y}.jpg'
        if not path.exists():
            continue
        with Image.open(path) as image:
            rgb = np.asarray(image)
        for key, u, v in rows:
            # 3 x 3 m centre sample. Colour is not a material identification.
            i, j = int((u-x)*2), int((y+1000-v)*2)
            patch = rgb[max(j-3, 0):j+3, max(i-3, 0):i+3]
            if patch.size and buildings[key]['poly'].area > 25:
                buildings[key]['rgb'] = [int(a) for a in np.median(patch, axis=(0, 1))]
                buildings[key]['photo'] = path.stem


def ahn(cache, frame, buildings, dry):
    """AHN6 roof P95 relative to nearby terrain. Reject clipped footprints."""
    import laspy
    from scipy.spatial import cKDTree
    for path in sorted(cache.glob('*_*.laz')):
        tag = sha256(path.read_bytes()).hexdigest()
        dest = cache / 'features' / f'ahn-{tag[:16]}.json.gz'
        bounds = tuple(map(int, path.stem.split('_')))
        tile = geo.box(*bounds, bounds[0]+1000, bounds[1]+1000).buffer(-6)
        search = geo.transform(tile, frame.rd_to_scene, interleaved=False).envelope.buffer(2)
        geo.prepare(search)
        local = {}
        for key, d in buildings.items():
            if not search.intersects(d['poly']):
                continue
            p = geo.transform(d['poly'], frame.scene_to_rd, interleaved=False)
            if tile.contains(p):
                local[key] = p
        values = dict(read_packed(dest)) if dest.exists() else {}
        missing = {k: p for k, p in local.items() if k not in values or values[k][0] != p.wkb_hex}
        if missing:
            with laspy.open(path) as src:
                if src.header.parse_crs().to_epsg() not in (7415, 28992):
                    raise ValueError('AHN expected in RD')
                points = src.read()
            cls = np.asarray(points.classification)
            xyz = points.xyz
            roof_pts, ground = xyz[cls == 6], xyz[cls == 2]
            del points, xyz, cls
            rt, gt = cKDTree(roof_pts[:, :2]), cKDTree(ground[:, :2])
            for key, poly in missing.items():
                c = poly.centroid.coords[0]
                r = max(math.dist(c, a) for a in geo.box(*poly.bounds).exterior.coords)
                pts = roof_pts[rt.query_ball_point(c, r)]
                pts = pts[geo.contains_xy(poly, pts[:, 0], pts[:, 1])]
                base = ground[gt.query_ball_point(c, r+5)]
                base = base[geo.contains_xy(poly.buffer(5).difference(poly), base[:, 0], base[:, 1])]
                height = None
                if len(pts) >= 30 and len(base) >= 20:
                    height = round(float(np.percentile(pts[:, 2], 95) - np.median(base[:, 2])), 1)
                values[key] = [poly.wkb_hex, height]
            if not dry:
                write(dest, packed(values))
        for key in local:
            if values[key][1] is not None:
                buildings[key].update(ahn=values[key][1], sheet=path.stem)
