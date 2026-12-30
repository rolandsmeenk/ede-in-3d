"""Refresh optical codes on existing 1GIS heads without moving any signal."""
import argparse
import math
from collections import Counter
from pathlib import Path

from ede_gis import Frame, SCENE_NAP_ORIGIN, source_crs
from ede_map import ROOT, load_scene_metadata
from ede_motorway_infrastructure import read_json, write_json

CODES = {'VR30-1': 'full', 'VR31-1L': 'left', 'VR31-1R': 'right'}
OPTICS = ROOT / 'tools/data/ede-signal-optics.json'


def extract(response, heads):
    if response.get('exceededTransferLimit') or source_crs(response).to_epsg() != 28992 or not response['hasZ']:
        raise ValueError('Incomplete 1GIS layer 13 or missing RD/NAP')
    frame = Frame(load_scene_metadata()['lonLatAffine'])
    records = []
    for row in response['features']:
        obj, loc = row['attributes'], row['geometry']
        code = obj.get('overigkenmerk')
        if code not in CODES or loc.get('z') is None:
            continue
        x, z = frame.rd_to_scene(loc['x'], loc['y'])
        records.append(dict(globalId=obj['globalid'], code=code, point=[round(x, 3), round(z, 3)],
                            y=round(loc['z'] - SCENE_NAP_ORIGIN, 3), drawing=obj.get('tekening')))
    return [r for r in records if any(same_location(h, r) for h in heads)]


def same_location(head, record):
    return (head['source'].startswith('1gis:13:') and head.get('y') is not None
            and math.dist(record['point'], head['point']) < .08 and abs(head['y']-record['y']) < .08)


def apply_optics(heads, records):
    # Object IDs are reassigned between deliveries. Require a unique 3D match
    # and keep photo evidence independent of the survey.
    used = set()
    for head in heads:
        if head.pop('optics', None) and not head.get('photoArrow'):
            head.pop('arrow', None)
        candidates = [r for r in records if same_location(head, r)]
        if len(candidates) != 1:
            continue
        row = candidates[0]
        if row['globalId'] in used:
            raise ValueError('Two heads match the same 1GIS signal')
        used.add(row['globalId'])
        indication = CODES[row['code']]
        if head.get('arrow') and head['arrow'] != indication:
            raise ValueError('Survey contradicts reviewed image for ' + head['source'])
        head['optics'] = dict(code=row['code'], globalId=row['globalId'], type=indication)
        if indication != 'full':
            head['arrow'] = indication


if __name__ == '__main__':
    from ede_vri import apply_vri
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('response', type=Path, help='Layer 13 Verkeerslantaarn, RD with Z')
    args = parser.parse_args()
    path = ROOT / 'assets/ede-signal-hardware.json'
    data = read_json(path)
    heads = data['heads']
    for head in heads:
        if head.get('arrow') and not head.get('optics') and not head.get('visual'):
            head['photoArrow'] = head['arrow']
    rows = extract(read_json(args.response), heads)
    apply_optics(heads, rows)
    apply_vri(data)
    print(Counter((h['mount'], h.get('optics', {}).get('type')) for h in heads))
    write_json(OPTICS, rows)
    write_json(path, data)
