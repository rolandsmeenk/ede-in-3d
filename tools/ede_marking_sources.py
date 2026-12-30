"""Download all three 1GIS marking layers, keeping the complete GM0228 footprint."""
import argparse
from datetime import date
import json
from pathlib import Path
import runpy
import subprocess
from urllib.parse import urlencode

import numpy as np
from shapely import get_coordinates

from ede_map import ROOT, load_playable_boundary, load_scene_metadata
from ede_gis import Frame
from ede_motorway_infrastructure import write_json

gis = runpy.run_path(str(ROOT / 'tools/build-ede-1gis.py'))
SOURCE = gis['SOURCE']
SNAPSHOT = ROOT / 'tools/data/ede-markings.snapshot.json.gz'
LAYERS = (7, 30, 48)


def request(layer, **args):
    url = f'{SOURCE}/{layer}/query?' + urlencode(dict(f='json', **args))
    out = subprocess.check_output(['curl', '-fsSL', '--retry', '3', '--max-time', '90', url])
    data = json.loads(out)
    if 'error' in data:
        raise ValueError(data['error'])
    return data


def download(layer, bounds, local, boundary):
    args = dict(where='1=1', geometry=','.join(map(str, bounds)), geometryType='esriGeometryEnvelope',
                inSR=28992, spatialRel='esriSpatialRelIntersects')
    ids = sorted(request(layer, **args, returnIdsOnly='true')['objectIds'])
    rows = []
    for i in range(0, len(ids), 500):
        block = ids[i:i+500]
        data = request(layer, objectIds=','.join(map(str, block)), outSR=28992,
                       returnZ='true', outFields='*', orderByFields='objectid')
        gis['validate'](layer, data)
        if sorted(row['attributes']['objectid'] for row in data['features']) != block:
            raise ValueError(f'Incomplete response for layer {layer}, page {i}')
        rows.extend(data['features'])
    selected = []
    for row in rows:
        geom = row.get('geometry')
        if not geom or not gis['scene_geometry'](row, local).intersects(boundary):
            continue
        attributes = {k: v for k, v in row['attributes'].items()
                      if k in gis['ATTRIBUTES'] and v is not None}
        selected.append(dict(attributes=attributes, geometry=geom))
    print(layer, len(rows), 'in envelope,', len(selected), 'intersect Ede', flush=True)
    return selected


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=SNAPSHOT)
    args = parser.parse_args()
    frame = Frame(load_scene_metadata()['lonLatAffine'])
    boundary = load_playable_boundary()
    east, north = frame.scene_to_rd(*get_coordinates(boundary).T)
    bounds = [int(np.floor(v))-5 for v in (east.min(), north.min())] + [
        int(np.ceil(v))+5 for v in (east.max(), north.max())]
    print('RD extent', bounds, flush=True)
    layers = {str(n): download(n, bounds, frame.rd_to_scene, boundary) for n in LAYERS}
    write_json(args.output, dict(version=1, source=SOURCE, date=date.today().isoformat(),
                                 horizontalCrs=28992, verticalDatum='NAP', municipality='GM0228',
                                 bounds=bounds, layers=layers))
