"""Screen town orthophotos, then fit 8 cm detections to individual LoD 2.2 faces."""
import importlib
import hashlib
import json
import math
import sys
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor

import cv2
import numpy as np
from shapely import Polygon, STRtree, union_all, from_wkt, box
from ede_map import load_scene_metadata

town = importlib.import_module('build-ede-town-roofs')
CACHE = town.CACHE / 'fittings'
OUTPUT = town.ASSETS / 'ede-roof-fittings-v1.json'
cv2.setNumThreads(1)
VILLAGES = '--villages' in sys.argv
AREAS = {
    'Bennekom': (-1600,3850,1550,6100),
    'Lunteren': (-5200,-6500,-2050,-3350),
    'Ederveen': (-7450,-3350,-5650,-1100),
    'De Klomp': (-7900,-650,-6100,1150),
    'Harskamp': (4250,-11000,6950,-8750),
    'Otterlo': (6050,-7400,8300,-5150),
    'Wekerom': (2000,-8300,3800,-6500),
    'De Valk': (200,-8750,1550,-7400),
    'Deelen': (14600,-3350,16400,-1550),
}
REGION = town.REGION
if VILLAGES:
    REGION = union_all([box(*bounds) for bounds in AREAS.values()])
    CACHE = town.CACHE / 'village-fittings'
    OUTPUT = town.ASSETS / 'ede-village-fittings-v1.json'


def geometry_files(frame):
    regions = REGION.geoms if VILLAGES else [REGION]
    return town.bag.fetch_cityjson(union_all([Polygon([frame.scene_to_rd(*p) for p in area.exterior.coords])
                                              for area in regions]), town.CACHE)


def village_images():
    def download(origin):
        x,z = origin
        return town.aerial.download_crop(town.CACHE, f'ede25-{x}-{z}.jpg',
                                        [x-16,z-16,x+466,z+466], town.aerial.LAYER, .25)
    with ThreadPoolExecutor(4) as pool:
        crops = list(pool.map(download, [(x,z) for a,b,c,d in AREAS.values()
                                         for x in range(a,c,450) for z in range(b,d,450)]))
    return sorted(file.with_suffix('.json') for file,_ in crops)


def planes(files, frame, skip):
    for file in files:
        doc = json.loads(town.bag.ungzip(file.read_bytes()))
        objects = doc['CityObjects']
        sx, sy, _ = doc['transform']['scale']
        tx, ty, _ = doc['transform']['translate']

        def point(i):
            x, y, _ = doc['vertices'][i]
            return frame.rd_to_scene(tx + sx*x, ty + sy*y)

        for key, obj in objects.items():
            match = town.bag.ID.fullmatch(key)
            if not match or not match[1].startswith('0228') or match[1] in skip:
                continue
            number = 0
            for child in obj.get('children', []):
                for g in objects[child]['geometry']:
                    if g['lod'] != '2.2':
                        continue
                    faces = defaultdict(list)
                    for shell, ids in zip(g['boundaries'], g['semantics']['values']):
                        for (outer, *holes), i in zip(shell, ids):
                            if g['semantics']['surfaces'][i]['type'] != 'RoofSurface':
                                continue
                            face = Polygon(list(map(point, outer)), [list(map(point, h)) for h in holes])
                            if face.is_valid:
                                faces[i].append(face)
                    for i, surface in enumerate(g['semantics']['surfaces']):
                        if surface['type'] != 'RoofSurface':
                            continue
                        number += 1
                        if not faces[i]:
                            continue
                        shape = union_all(faces[i])
                        pitch = surface.get('b3_hellingshoek') or 0
                        if shape.area >= 9 and pitch < 65 and REGION.contains(shape):
                            yield shape, [match[1], number-1, round(pitch, 1), round(surface.get('b3_azimut') or 0, 1)]


def rectangles(file, bounds, detail=False, small=False):
    image = cv2.imread(str(file))
    x,z,e,s = bounds
    scale = np.array([(e-x)/image.shape[1], (s-z)/image.shape[0]])
    b,g,r = cv2.split(image.astype(np.int16))
    blue = (b-r > 14) & (b-g > 4) if detail else (b-r >= 4) & (b-g >= -7)
    for kind, pixels in [
        (1, (b-r > 7) & (b >= g-3) & (g > 140) & (b > 155)),
        *((1, (g > cutoff) & (b > r-8)) for cutoff in ((125,155,185) if detail else ())),
        *((0, blue & (g < cutoff) & (g > 24)) for cutoff in (76, 96, 116)),
        *((0, (b-r > 8) & (g < cutoff) & (g > 23)) for cutoff in ((66,86,106) if detail else ())),
    ]:
        mask = pixels.astype(np.uint8)
        if small and kind:
            continue
        if detail:
            mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((3,3), np.uint8))
        contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        for contour in contours:
            if len(contour) < 3:
                continue
            rect = cv2.minAreaRect(contour)
            w,h = sorted((v+1)*scale[0] for v in rect[1])
            if kind:
                if not (.45 <= w <= 1.45 and .55 <= h <= 1.85 and h/w < 2.3):
                    continue
            elif small:
                if not (.67 <= w and 1.5 <= h <= 10 and w*h >= 1.8 and h/w < 6):
                    continue
            elif not (.75 <= w and 2 <= h <= 35 and w*h >= 3.2 and h/w < 13):
                continue
            area = cv2.contourArea(contour)
            fill = area/max(1, math.prod(rect[1]))
            if fill < (.68 if small else (.63 if kind else .71) if detail else .56):
                continue
            corners = (cv2.boxPoints(rect)+.5)*scale+[x,z]
            yield kind, Polygon(corners), fill


def screen(affine):
    frame = town.Frame(affine)
    files = geometry_files(frame)
    skip = json.loads((town.ASSETS/'ede-roof-survey/roof-survey-v1.json').read_text())['records']
    shapes, labels = zip(*planes(files, frame, skip))
    tree = STRtree(shapes)
    groups = defaultdict(list)
    for meta in village_images() if VILLAGES else sorted(town.CACHE.glob('ede25-*.json')):
        bounds = json.loads(meta.read_text())['scene_bounds_m']
        if not VILLAGES and not REGION.contains(box(bounds[0]+16,bounds[1]+16,bounds[2]-16,bounds[3]-16)):
            continue
        for kind, poly, fill in rectangles(meta.with_suffix('.jpg'), bounds):
            x,z = poly.centroid.coords[0]
            if not (16 <= x-bounds[0] < 466 and 16 <= z-bounds[1] < 466):
                continue
            matches = tree.query(poly.centroid, predicate='within')
            if len(matches) != 1:
                continue
            i = matches[0]
            key, number, pitch, az = labels[i]
            if kind and pitch < 18:
                continue
            if pitch > 12:
                a,b = list(poly.exterior.coords)[:2]
                angle = math.degrees(math.atan2(b[1]-a[1], b[0]-a[0]))
                if abs((angle-az+45)%90-45) > (19 if kind else 10):
                    continue
            if shapes[i].intersection(poly).area < poly.area*.86:
                continue
            groups[(int(x//110),int(z//110))].append([kind, poly.bounds, labels[i], shapes[i].wkt, bounds])
    print(len(shapes), 'faces',len(groups),'groups',Counter(r[0] for rows in groups.values() for r in rows))
    (CACHE/'screen.json').write_text(json.dumps(list(groups.values())))


def fetch(rows):
    a,b,c,d = zip(*(r[1] for r in rows))
    bounds = [math.floor(min(a))-2, math.floor(min(b))-2, math.ceil(max(c))+2, math.ceil(max(d))+2]
    name = 'hr_' + '_'.join(map(str,bounds)) + '.jpg'
    file, hit = town.aerial.download_crop(CACHE, name, bounds, '2025_orthoHR', .08)
    return file, hit, bounds


def inspect(groups):
    results = []
    evidence = []
    for rows in groups:
        file, hit, bounds = fetch(rows)
        candidates = []
        targets = [(kind, box(*area), face, from_wkt(shape), first) for kind,area,face,shape,first in rows]
        evidence.append([bounds, sorted(set(t[0] for t in targets))])
        for kind, poly, fill in rectangles(file, bounds, True):
            for k, area, face, shape, first in targets:
                if kind and face[2] < 18:
                    continue
                if not area.buffer(4 if kind else 1).contains(poly.centroid):
                    continue
                if not shape.contains(poly.buffer(.07)):
                    continue
                a,b = list(poly.exterior.coords)[:2]
                angle = math.degrees(math.atan2(b[1]-a[1], b[0]-a[0]))
                if face[2] > 12 and abs((angle-face[3]+45)%90-45) > (12 if kind else 6):
                    continue
                candidates.append((poly.area*fill, kind, poly, face, first, fill))
                break
        accepted = []
        for _,kind,poly,face,first,fill in sorted(candidates,key=lambda r:-r[0]):
            if any(poly.intersects(other) for other in accepted):
                continue
            accepted.append(poly)
            points = np.round(list(poly.exterior.coords)[:4],2).tolist()
            results.append([kind, face, points, first, len(evidence)-1, round(fill,2)])
    results.sort(key=lambda r:(r[0],r[1],r[2]))
    print(Counter(r[0] for r in results))
    (CACHE/'results.json').write_text(json.dumps([results,evidence]))
    review(results,evidence,'review')


def extra(affine):
    results,evidence = json.loads((CACHE/'results.json').read_text())
    frame = town.Frame(affine)
    files = geometry_files(frame)
    skip = json.loads((town.ASSETS/'ede-roof-survey/roof-survey-v1.json').read_text())['records']
    shapes, labels = zip(*[(p,r) for p,r in planes(files,frame,skip) if r[2] >= 15])
    tree = STRtree(shapes)
    occupied = defaultdict(list)
    for _,face,pts,*_ in results:
        occupied[face[0]].append(Polygon(pts))
    additions = []
    for i,(bounds,_) in enumerate(evidence):
        file = CACHE/('hr_' + '_'.join(map(str,bounds)) + '.jpg')
        for kind,poly,fill in sorted(rectangles(file,bounds,True,True), key=lambda r:-r[1].area*r[2]):
            matches = tree.query(poly, predicate='within')
            if len(matches) != 1:
                continue
            face = labels[matches[0]]
            a,b = list(poly.exterior.coords)[:2]
            angle = math.degrees(math.atan2(b[1]-a[1], b[0]-a[0]))
            if abs((angle-face[3]+45)%90-45) > 6 or not shapes[matches[0]].contains(poly.buffer(.07)):
                continue
            if any(poly.intersects(other) for other in occupied[face[0]]):
                continue
            occupied[face[0]].append(poly)
            x,z = poly.centroid.coords[0]
            u,v = [lo+450*((c-lo)//450)-16 for lo,c in zip([-5200,-2000],[x,z])]
            additions.append([0,face,np.round(list(poly.exterior.coords)[:4],2).tolist(),[u,v,u+482,v+482],i,round(fill,2)])
    print(len(additions),'additional candidates')
    (CACHE/'extra.json').write_text(json.dumps(additions))
    review(additions,evidence,'extra')


def review(results,evidence,prefix):
    sheet = np.zeros((960,1200,3),np.uint8)
    for i,(_,_,pts,_,crop,_) in enumerate(results):
        bounds = evidence[crop][0]
        file = CACHE/('hr_' + '_'.join(map(str,bounds)) + '.jpg')
        image = cv2.imread(str(file))
        p = (np.array(pts)-bounds[:2])*[image.shape[1],image.shape[0]]/(np.array(bounds[2:])-bounds[:2])
        radius = max(31,int(np.ptp(p,axis=0).max()/2)+16)
        x,y = p.mean(axis=0)
        transform = np.array([[60/radius,0,60-x*60/radius],[0,60/radius,60-y*60/radius]])
        patch = cv2.warpAffine(image,transform,(120,120))
        for a,b in (p-[x,y])*60/radius+60:
            cv2.circle(patch,(round(a),round(b)),1,(0,255,255),-1)
        cv2.putText(patch,str(i),(2,115),cv2.FONT_HERSHEY_SIMPLEX,.42,(0,255,255),1)
        u,v = i%10*120,i//10%8*120
        sheet[v:v+120,u:u+120] = patch
        if i%80==79 or i==len(results)-1:
            cv2.imwrite(str(CACHE/f'{prefix}{i//80}.jpg'),sheet)
            sheet.fill(0)


def map_fallbacks(records):
    scene = town.load_playable_scene()
    frame = town.Frame(scene['meta']['lonLatAffine'])
    profiles = json.loads((town.ASSETS/'ede-roof-profiles-v1.json').read_text())
    excluded = set(profiles['excludedOsmIds'])
    reserved = {osm for profile in profiles['profiles'] for osm in profile['scope'].get('osm_ids', [])}
    shapes, mapped = [], []
    for row in scene['buildings']:
        if row['id'] in excluded or row['kind'] in ('shed','garage','garages','roof'):
            continue
        ring = row['ring']
        holes = [list(zip(h[::2],h[1::2])) for h in row.get('holes', [])]
        shape = Polygon(list(zip(ring[::2],ring[1::2])), holes)
        if shape.is_valid and REGION.contains(shape):
            mapped.append(row)
            shapes.append(shape)
    tree = STRtree(shapes)
    for key, poly, attrs, faces in town.measurements(geometry_files(frame),frame,REGION):
        if key not in records:
            continue
        # A mapped house can omit an annex. Require a unique mutual majority
        # overlap and check the complete outline of each fitting separately.
        matches = [i for i in tree.query(poly, predicate='intersects')
                   if shapes[i].intersection(poly).area > .5*max(poly.area, shapes[i].area)]
        if len(matches) != 1:
            continue
        i = matches[0]
        row, shape = mapped[i], shapes[i]
        indices = []
        for j,feature in enumerate(records[key]['features']):
            outline = Polygon(feature[5])
            if not shape.covers(outline):
                # Only solar banks can be shown partially. Keep a single contiguous
                # portion inside the eave and leave the measured outline untouched.
                visible = shape.buffer(-.06).intersection(outline)
                if (feature[0] != 'solar_array' or visible.geom_type != 'Polygon' or
                        visible.interiors or visible.area < .65*outline.area):
                    continue
                pts = np.round(list(visible.simplify(.015).exterior.coords)[:-1], 3).tolist()
                if not Polygon(pts).is_valid or not shape.covers(Polygon(pts)):
                    continue
                records[key].setdefault('fallback_outlines', {})[str(j)] = pts
            indices.append(j)
        if not indices:
            continue
        records[key].update(osm_id=row['id'], fallback_indices=indices)
        # Transferring a ridge still needs a close match of the entire shell.
        if (row['id'] not in reserved and not row.get('roofHeight') and row['roofShape'] in ('flat','gabled')
                and shape.intersection(poly).area >= .90*max(poly.area, shape.area)):
            layout = town.gable(attrs,faces,row)
            if layout and layout[-1]:
                records[key]['gable'] = layout[:3]


def export():
    # Bind visual decisions to the exact review sheets' inputs. Reordered detections
    # or updated sources must never inherit someone else's review by position.
    def checked(filename, digest):
        blob = (CACHE/filename).read_bytes()
        if hashlib.sha256(blob).hexdigest() != digest:
            raise ValueError(f'{filename} changed. Review the new sheets before exporting.')
        return json.loads(blob)
    if VILLAGES:
        results,evidence = checked('results.json','ad224edeef73d3abdcbcc2860b9185a4afc9bc0d19a1837449ef0934f1c70737')
        additional = checked('extra.json','fd74ebf201e668da20bc1fc7aaa8c21969c3c1b2cf20d486bb7dec2b932d04be')
        rejected = [4,8,10,14,17,18,20,21,23,26,34,37,40,44,56,57,61,63,70,73,74,75,76,82,84,85,86,94,98,105,107,111,114,118,121,125,126,127,129,136,137,138,139,141,143,144,147,148,150,151,156,157,158,159,164,165,167,170,175,178,180,185]
        rejected_extra = [0,1,3,7,9,12,13,14,16,18,21,22,26,27,29,30,34,35,36,37,41,51,53,55,56,57,58,62,74,75,76,79,80,82,85,90,93,96,98]
    else:
        results,evidence = checked('results.json','e7fb9b70a14c47c1bd7938186e26352fce0d4231c70f185e5d46556038ee0831')
        additional = checked('extra.json','563fb82b2aa4a9a0f742df1c3fa766251d51c750c0fe7568c16c3550da2519dc')
        rejected = [42,43,44,45,46,47,49,50,52,54,58,59,60,64,65,73,74,76,77,78,80,81,85,86,92,93,94,95,97,98,103,107,110,116,119,121,125,127,130,134,135,136,138,139,141,143,144,145,153,155,156,157,163,164,170,172,175,180,181,182,183,184,185,186,191,194,196,197,205,206,207,211,213,216,217,218,219,220,223,224,225,227,228,230,233,234,236,237,238,239,243,244,246,250,252,253,257,258,261,262,267,271,273,277,281,283,285,286,287,288,289,290,297,298,300,303,305,313,317,320,321,324,326,327,339,340,343,344,349,353,355,365,368,370]
        rejected_extra = [2,4,8,9,14,18,24,25,26,32,33,34,40,41,48,49,58,61,62,63,64,67,70,73,79,80,81,82,83,91,97,102,104,107,108,109,110,111,113,114,117,118,121,122,123,128,130,131,133,138,140,143]
    records = {}
    seen = []
    counts = Counter()
    for batch, omit in [(results,rejected),(additional,rejected_extra)]:
        for i,(kind,face,pts,first,crop,fill) in enumerate(batch):
            if i in omit:
                continue
            poly = Polygon(pts)
            # A rotated bounding rectangle can extend past a clipped image edge.
            visible = poly.intersection(box(*evidence[crop][0])).intersection(box(*first))
            if visible.area < .9*poly.area:
                continue
            if not visible.equals(poly):
                pts = np.round(list(visible.exterior.coords)[:-1],2).tolist()
                poly = Polygon(pts)
            if any(poly.intersection(p).area > .01 for p in seen):
                continue
            seen.append(poly)
            key,plane,pitch,aspect = face
            label = 'rooflight' if kind else 'solar_array'
            counts[label] += 1
            confidence = (.72 if kind else .79) if fill < .85 else (.79 if kind else .86)
            records.setdefault(key,{'features':[]})['features'].append(
                [label,plane,pitch,aspect,confidence,pts,first,crop])
    map_fallbacks(records)
    if VILLAGES:
        # Additional visual check of the long strips in the existing Deelen pilot.
        bounds = [15429,-2475,15456,-2445]
        town.aerial.download_crop(CACHE,'brinkhorsterweg.jpg',bounds,'2025_orthoHR',.08)
        evidence.append([bounds,[2]])
        for record in records.values():
            centre = Polygon(record['features'][0][5]).centroid
            record['area'] = next(name for name, bounds in AREAS.items() if box(*bounds).contains(centre))
    data = dict(version=1, year=2025, source=town.aerial.WMS, geometry=town.bag.CITYJSON,
                resolution_m=[.25,.08], detail_crops=evidence,
                reasons=['suspected solar array','suspected roof window'],
                fields=['type','roof_plane_index','pitch_deg','aspect_deg','confidence',
                        'outline_scene_xz_m','first_bounds_m','detail_crop_index'],records=records)
    if VILLAGES:
        data['reasons'].append('Check long strips near Brinkhorsterweg against planes 2 and 4 of 0228100000028687. Flat sections, no confirmed fitting.')
        data['survey_bounds_m'] = AREAS
    OUTPUT.write_text(json.dumps(data,separators=(',',':'))+'\n')
    print(len(records),'buildings',counts)


if __name__ == '__main__':
    CACHE.mkdir(parents=True, exist_ok=True)
    affine = load_scene_metadata()['lonLatAffine']
    town.aerial.scene_affine = lambda: affine
    if '--screen' in sys.argv:
        screen(affine)
    if '--fetch' in sys.argv:
        groups = json.loads((CACHE/'screen.json').read_text())
        with ThreadPoolExecutor(4) as pool:
            print(Counter(hit for _,hit,_ in pool.map(fetch, groups)))
    if '--inspect' in sys.argv:
        inspect(json.loads((CACHE/'screen.json').read_text()))
    if '--extra' in sys.argv:
        extra(affine)
    if '--export' in sys.argv:
        export()
