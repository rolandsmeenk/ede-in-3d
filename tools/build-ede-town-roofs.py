"""Bake PDOK tints and simple measured gables for the urban Ede map."""
import importlib
import json
import math
from collections import defaultdict, Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from shapely import Polygon, STRtree, box

from ede_map import ROOT, load_playable_scene
from ede_gis import Frame

bag = importlib.import_module('build-ede-bag-exterior')
aerial = importlib.import_module('fetch-ede-aerial')
CACHE = Path.home() / '.cache/slop-ede/roofs'
ASSETS = ROOT / 'assets'
REGION = box(-5200, -2000, 2000, 3850)
STEP = 450
HOUSES = {'house', 'residential', 'terrace', 'semidetached_house', 'detached'}
# Centre of each 16 m review, reason for 8 cm inspection and tile confidence.
CHECKS = {
    '0228100000000583': (-744,-258,'Check fine bands near the end of the roof',.83),
    '0228100000033212': (-1077,320,'Separate dark rectangles from grey tile courses',.77),
    '0228100000055751': (-549,2447,'Check shadow at gable end. Surface unclear',0),
    '0228100000078919': (-1916,139,'Resolve repeated small rectangles on grey courses',.78),
    '0228100000075697': (-2937,-386,'Distinguish orange courses from solar banks',.87),
    '0228100000012845': (-990,3367,'Check shadowed slope and bright rectangles. Finish unclear',0),
    '0228100000023534': (-2392,2816,'Resolve pale rectangles and grey courses',.82),
    '0228100000075265': (283,2610,'Separate red courses from dark rectangles',.85),
}


def measurements(files, frame, region=REGION):
    for file in files:
        doc = json.loads(bag.ungzip(file.read_bytes()))
        objects = doc['CityObjects']
        sx, sy, _ = doc['transform']['scale']
        tx, ty, _ = doc['transform']['translate']

        def point(i):
            x, y, _ = doc['vertices'][i]
            return frame.rd_to_scene(tx + sx*x, ty + sy*y)

        for key, obj in objects.items():
            match = bag.ID.fullmatch(key)
            if not match or not match[1].startswith('0228'):
                continue
            rings = [r for g in obj.get('geometry', []) if g['lod'] == '0' for r in g['boundaries']]
            if len(rings) != 1:
                continue
            outer, *holes = rings[0]
            polygon = Polygon(list(map(point, outer)), [list(map(point, h)) for h in holes])
            if not polygon.is_valid or polygon.area < 32 or not region.contains(polygon):
                continue
            faces = [s for child in obj.get('children', []) for g in objects[child]['geometry']
                     if g['lod'] == '2.2' for s in g['semantics']['surfaces'] if s['type'] == 'RoofSurface']
            if faces:
                yield match[1], polygon, obj['attributes'], faces


def gable(attrs, faces, footprint):
    if footprint['kind'] not in HOUSES or attrs.get('b3_n_nok') != 1:
        return
    steep = [f for f in faces if (f.get('b3_hellingshoek') or 0) > 12]
    if len(steep) != 2 or any(f.get('b3_azimut') is None for f in steep):
        return
    a, b = [f['b3_azimut'] for f in steep]
    p, q = [f['b3_hellingshoek'] for f in steep]
    if abs((a-b) % 360 - 180) > 7 or abs(p-q) > 5 or not 27 <= (p+q)/2 <= 55:
        return
    ground, top = attrs.get('b3_h_maaiveld'), attrs.get('b3_h_nok')
    if ground is None or top is None or not 5 <= top-ground <= 14:
        return
    # RD azimuth clockwise from north is also the ridge angle from scene +X towards +Z.
    ridge = (a + ((b-a) % 360 - 180)/2) % 180
    simple = len(footprint['ring']) == 8 and not footprint.get('holes') and len(faces) == 2
    return [round((p+q)/2, 1), round(ridge, 1), round(top-ground, 1), int(simple)]


def sample(image, bounds, poly):
    inner = poly.buffer(-1.25)
    if inner.geom_type != 'Polygon' or inner.area < 10:
        return
    x, z, east, south = bounds
    west, north, right, bottom = inner.bounds
    if west < x or north < z or right > east or bottom > south:
        return
    def pixels(ring):
        return [((u-x)*image.width/(east-x), (v-z)*image.height/(south-z)) for u, v in ring.coords]
    pts = pixels(inner.exterior)
    i, j = map(int, map(min, zip(*pts)))
    w, h = map(math.ceil, map(max, zip(*pts)))
    mask = Image.new('1', (w-i+1, h-j+1))
    draw = ImageDraw.Draw(mask)
    for ring, fill in [(pts, 1)] + [(pixels(r), 0) for r in inner.interiors]:
        draw.polygon([(u-i, v-j) for u, v in ring], fill)
    rgb = np.asarray(image.crop((i, j, w+1, h+1)))[np.asarray(mask)]
    # Reject deep shadow, highlights, tree canopy and blue panel-like pixels.
    r, g, b = rgb.astype(float).T
    good = rgb[(g < r*1.1) & (b < r*1.27) & (g > 38) & (g < 220)]
    if len(good) < max(100, len(rgb)*.42):
        return
    colour = np.percentile(good, 60, axis=0).astype(int)
    spread = np.percentile(good[:, 1], 75) - np.percentile(good[:, 1], 25)
    if spread > 65:
        return
    return int(colour @ [65536, 256, 1])


def main():
    CACHE.mkdir(parents=True, exist_ok=True)
    scene = load_playable_scene()
    affine = scene['meta']['lonLatAffine']
    frame = Frame(affine)
    files = bag.fetch_cityjson(Polygon([frame.scene_to_rd(*p) for p in REGION.exterior.coords]), CACHE)
    profiles = json.loads((ASSETS/'ede-roof-profiles-v1.json').read_text())
    skip = set(json.loads((ASSETS/'ede-roof-survey/roof-survey-v1.json').read_text())['records'])
    excluded = set(profiles['excludedOsmIds'])
    for profile in profiles['profiles']:
        excluded.update(profile['scope'].get('osm_ids', []))
    mapped, shapes = [], []
    for row in scene['buildings']:
        if row['id'] in excluded or row['kind'] in ('shed', 'garage', 'garages', 'roof'):
            continue
        ring = row['ring']
        poly = Polygon(list(zip(ring[::2], ring[1::2])))
        if poly.is_valid and poly.area >= 32 and REGION.contains(poly):
            mapped.append(row)
            shapes.append(poly)
    tree = STRtree(shapes)
    groups = defaultdict(list)
    stats = Counter(mapped=len(mapped))
    for key, poly, attrs, faces in measurements(files, frame):
        if key in skip:
            continue
        stats['measured'] += 1
        matches = [i for i in tree.query(poly.centroid) if .87 <= shapes[i].area/poly.area <= 1.15
                   and shapes[i].intersection(poly).area >= .90*max(poly.area, shapes[i].area)]
        if len(matches) != 1:
            continue
        row = mapped[matches[0]]
        origin = tuple(int(lo + STEP*math.floor((c-lo)/STEP)) for c, lo in
                       zip(poly.centroid.coords[0], REGION.bounds[:2]))
        groups[origin].append((key, poly, row, gable(attrs, faces, row)))
        stats['matched'] += 1
    print(stats, flush=True)
    aerial.scene_affine = lambda: affine
    def fetch(origin):
        x, z = origin
        return aerial.download_crop(CACHE, f'ede25-{x}-{z}.jpg',
                                    (x-16, z-16, x+STEP+16, z+STEP+16), aerial.LAYER, .25)
    records, checks, centres = {}, {}, {}
    crops = []
    with ThreadPoolExecutor(4) as pool:
        for origin, (file, hit) in zip(sorted(groups), pool.map(fetch, sorted(groups))):
            stats['hits' if hit else 'downloads'] += 1
            bounds = json.loads(file.with_suffix('.json').read_text())['scene_bounds_m']
            with Image.open(file) as image:
                for key, poly, row, layout in groups[origin]:
                    tint = sample(image, bounds, poly)
                    if tint is None and not (layout and layout[-1]):
                        continue
                    centres[key] = poly.centroid.coords[0]
                    records[key] = [row['id'], tint, len(crops), *(layout or [])]
            crops.append(bounds)
    for key, (x,z,reason,confidence) in CHECKS.items():
        bounds = [x-8,z-8,x+8,z+8]
        _, hit = aerial.download_crop(CACHE, f'town-check-{x}-{z}.jpg', bounds, '2025_orthoHR', .08)
        stats['hits' if hit else 'downloads'] += 1
        checks[key] = dict(bounds_m=bounds, reason=reason, resolution_m=.08, confidence=confidence,
                           material='tile' if confidence else 'unknown')
    # Transfer the broad finish only within a matching local group.
    for key, r in records.items():
        if len(r) < 7 or not r[1]:
            continue
        for source, check in checks.items():
            ref = records[source]
            if not check['confidence'] or math.dist(centres[key], centres[source]) > 120:
                continue
            if abs(r[3]-ref[3]) > 3 or abs((r[4]-ref[4]+90)%180-90) > 6 or abs(r[5]-ref[5]) > 1:
                continue
            if max(abs((r[1]>>s & 255)-(ref[1]>>s & 255)) for s in (0,8,16)) > 24:
                continue
            r.append(source)
            stats['tile'] += 1
            break
    stats.update(colours=sum(r[1] is not None for r in records.values()), gables=sum(len(r)>3 for r in records.values()),
                 simple=sum(r[6]==1 for r in records.values() if len(r)>3))
    data = dict(version=1, year=2025, resolution_m=.25, layer=aerial.LAYER, source=aerial.WMS,
                geometry=bag.CITYJSON, bounds_m=REGION.bounds, crops_m=crops, confidence='moderate',
                fields=['osm_id','rgb','crop_index','pitch_deg','ridge_deg','height_m','simple','tile_source'],
                checks=checks,
                records=records)
    (ASSETS/'ede-town-roofs-v1.json').write_text(json.dumps(data, separators=(',', ':'))+'\n')
    print(stats)


if __name__ == '__main__':
    main()
