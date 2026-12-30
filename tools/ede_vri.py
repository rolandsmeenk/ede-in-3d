"""Join Ede VRI registers, reviewed signal plans/photos and decoded MAPEM JSON.

No network calls. Survey evidence describes lenses, MAP describes movements.
"""
import argparse
from collections import Counter
from datetime import date
import math
from pathlib import Path

from pyproj import Geod

from ede_gis import Frame
from ede_map import ROOT, load_scene_metadata
from ede_motorway_infrastructure import read_json, write_json

DATA = ROOT / 'tools/data'
REGISTERS = DATA / 'ede-vri-registers.json'
REVIEWS = DATA / 'ede-vri-observations.json'
MAPS = DATA / 'ede-vri-mapem'
TYPES = {'left', 'straight', 'right', 'ahead-left', 'ahead-right', 'full'}
GEOD = Geod(ellps='WGS84')


def load_registers(frame, snapshot):
    if snapshot['crs'] != 'EPSG:28992':
        raise ValueError('Expected RD New coordinates')
    result = {}
    for source in snapshot['sources']:
        records = []
        for record in source['records']:
            x, y = record['point']
            # Ede WFS advertises 4326 but returns raw RD values. Reject any
            # accidental reprojection or change of units at source.
            if not (160000 < x < 198000 and 430000 < y < 480000):
                raise ValueError('Invalid VRI coordinates')
            records.append((str(record['id']), frame.rd_to_scene(x, y)))
        result[source['source']] = records
    return result


def installations(head, registers):
    ids = []
    for authority, entries in registers.items():
        by_id = {}
        for identifier, p in entries:
            d = math.dist(head['anchor'], p)
            if d <= 56 and math.dist(head['point'], p) <= 50:
                by_id[identifier] = min(d, by_id.get(identifier, math.inf))
        ranked = sorted((d, k) for k, d in by_id.items())
        if ranked and (len(ranked) == 1 or ranked[1][0] > ranked[0][0]+10):
            ids.append(authority + ':' + ranked[0][1])
    return ids


def _lonlat(point):
    lon = point.get('long', point.get('lon'))
    lat = point['lat']
    if not (isinstance(lon, int) and isinstance(lat, int) and
            30000000 <= lon <= 74000000 and 505000000 <= lat <= 540000000):
        raise ValueError('Expected Dutch MAPEM coordinates in 1e-7 degrees')
    return lon/1e7, lat/1e7


def decode_map(document, frame):
    """ETSI MAPEM decoded into JSON objects with explicit node lists.

    Only vehicle ingress lanes with a signalled connection are eligible.
    Computed lanes and relative references are never guessed.
    """
    payload = document.get('map', document)
    result = []
    for junction in payload['intersections']:
        origin = _lonlat(junction['refPoint'])
        identity = junction['id']
        ref = str(identity.get('region', 0)) + '/' + str(identity['id'])
        lane_ids = {lane['laneID'] for lane in junction['laneSet']}
        if len(lane_ids) != len(junction['laneSet']):
            raise ValueError('Duplicate lane in MAP ' + ref)
        for lane in junction['laneSet']:
            if not lane.get('ingressApproach') or 'vehicle' not in lane['laneAttributes']['laneType']:
                continue
            links = []
            for link in lane.get('connectsTo', []):
                if 'remoteIntersection' in link or not link.get('signalGroup'):
                    continue
                target = link['connectingLane']['lane']
                if target not in lane_ids:
                    raise ValueError('Missing target lane in MAP ' + ref)
                links.append({'lane': target, 'group': link['signalGroup']})
            if not links:
                continue
            points = []
            lon, lat = origin
            for node in lane['nodeList'].get('nodes', []):
                delta = node['delta']
                if len(delta) != 1:
                    raise ValueError('Ambiguous MAP node')
                choice, val = next(iter(delta.items()))
                if choice in ('node-LatLon', 'nodeLatLon'):
                    lon, lat = _lonlat(val)
                elif choice in {f'node-XY{i}' for i in range(1,7)}:
                    x, y = val['x']/100, val['y']/100
                    lon, lat, _ = GEOD.fwd(lon, lat, math.degrees(math.atan2(x, y)), math.hypot(x, y))
                else:
                    raise ValueError('Unsupported MAP node type ' + choice)
                points.append(frame.lon_lat_to_scene(lon, lat))
            if len(points) >= 2:
                result.append(dict(intersection=ref, revision=junction['revision'], lane=lane['laneID'],
                                   connections=links, points=points))
    return result


def map_match(head, lanes):
    if head['level'] or head['mount'] != 'overhead':
        return None
    scores = []
    for record in lanes:
        # First ingress node is at the stop line. Head may hang beyond it.
        (x, z), *points = record['points']
        u, v = next(((a, b) for a, b in points if math.hypot(x-a, z-b) >= 3), points[-1])
        d = math.hypot(u-x, v-z)
        if d < 1:
            continue
        dx, dz = (u-x)/d, (v-z)/d
        if dx*math.sin(head['heading']) + dz*math.cos(head['heading']) < .94:
            continue
        a, b = head['point'][0]-x, head['point'][1]-z
        along, across = a*dx+b*dz, abs(a*dz-b*dx)
        if -28 <= along <= 8 and across <= 2.5:
            scores.append((across+.025*abs(along), across, record))
    scores.sort(key=lambda s: s[0])
    if not scores or scores[0][1] > 1.35 or len(scores)>1 and scores[1][0]-scores[0][0] < .6:
        return None
    _, _, best = scores[0]
    return {k:v for k,v in best.items() if k != 'points'}


def apply_reviews(heads, reviews):
    # The source supplies a complete sequence from the approaching driver's
    # left to right. Reversed supports and changed layouts must not inherit it.
    for review in reviews:
        if review['kind'] not in ('street', 'drawing') or not review['url'] or not review['provider']:
            raise ValueError('Missing provenance for signal observation')
        date.fromisoformat(review['date'])
        group = [h for h in heads if h['mount']=='overhead' and h['wayId']==review['wayId'] and
                 h['level']==review['level'] and math.dist(h['anchor'], review['anchor']) < .1 and
                 review['installation'] in h['installations']]
        if not group or len({h['support'] for h in group}) != 1:
            raise ValueError('Missing or ambiguous support for ' + review['wayId'])
        yaw = group[0]['heading']
        group.sort(key=lambda h: h['point'][0]*math.cos(yaw)-h['point'][1]*math.sin(yaw))
        if [h['source'] for h in group] != review['heads'] or len(group)!=len(review['types']):
            raise ValueError('Changed VRI layout for ' + review['wayId'])
        extras = review.get('auxiliary', [None]*len(group))
        if len(extras)!=len(group):
            raise ValueError('Auxiliary signals must be indicated per head')
        for h, indication, extra in zip(group, review['types'], extras):
            if extra is not None:
                # Only a dated plan can identify all phases of an auxiliary
                # green lens. A single observed colour is not a phase plan.
                if (review['kind']!='drawing' or indication!='full' or
                        extra.get('direction') not in TYPES-{'full'} or extra.get('side') not in ('left','right') or
                        not isinstance(extra.get('phases'), list) or not extra['phases'] or
                        set(extra['phases'])-{'red','amber','green'} or
                        h.get('greenArrow', extra)!=extra):
                    raise ValueError('Unverified auxiliary lens')
                if 'greenArrow' not in h:
                    h['greenArrow'] = extra
                    h['auxiliaryFromDrawing'] = True
            if indication is None:
                continue
            if indication not in TYPES or any(value and value != indication for value in (
                    h.get('arrow'), h.get('optics',{}).get('type'), h.get('visual',{}).get('type'))):
                raise ValueError('Conflicting signal observations for ' + h['source'])
            evidence = {k: review[k] for k in ('kind','url','date','provider','author','license','sheet') if k in review}
            h.setdefault('visual', {'type': indication, 'evidence': []})['evidence'].append(evidence)
            if indication != 'full':
                h['arrow'] = indication


def apply_vri(hardware, reviews=REVIEWS, folder=MAPS):
    frame = Frame(load_scene_metadata()['lonLatAffine'])
    snapshot = read_json(REGISTERS)
    registers = load_registers(frame, snapshot)
    lanes = []
    for path in sorted(folder.glob('*.json')):
        lanes.extend(decode_map(read_json(path), frame))
    heads = hardware['heads']
    for h in heads:
        if h.pop('auxiliaryFromDrawing', False):
            h.pop('greenArrow', None)
        if h.pop('visual', None) and not (h.get('optics') or h.get('photoArrow')):
            h.pop('arrow', None)
        h.pop('mapLane', None)
        h['installations'] = installations(h, registers)
        match = map_match(h, lanes)
        if match:
            h['mapLane'] = match
    observations = read_json(reviews)
    apply_reviews(heads, observations)
    hardware['vriEvidence'] = dict(snapshot=snapshot['snapshot'], sources=[
        {'source': s['source'], 'url': s['url']} for s in snapshot['sources']],
        mapLanes=len(lanes), observations=dict(Counter(r['kind'] for r in observations)))
    return hardware


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--reviews', type=Path, default=REVIEWS)
    parser.add_argument('--map-dir', type=Path, default=MAPS)
    parser.add_argument('--output', type=Path, default=ROOT/'assets/ede-signal-hardware.json')
    args = parser.parse_args()
    if args.map_dir != MAPS and not list(args.map_dir.glob('*.json')):
        parser.error('No MAPEM JSON files in supplied folder')
    hardware = apply_vri(read_json(ROOT/'assets/ede-signal-hardware.json'), args.reviews, args.map_dir)
    heads = [h for h in hardware['heads'] if h['mount']=='overhead']
    print(hardware['vriEvidence']['observations'], Counter(
        h.get('optics', h.get('visual', {})).get('type') for h in heads))
    print(sum(bool(h['installations']) for h in heads), 'with register match,',
          sum('mapLane' in h for h in heads), 'with MAP link')
    write_json(args.output, hardware)
