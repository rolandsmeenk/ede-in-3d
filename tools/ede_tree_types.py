"""Link named Ede and Gelderland trees to existing EDT4 stems, without adding points."""

import argparse
from collections import Counter, defaultdict
import gzip
import json
from pathlib import Path
import runpy

from scipy.spatial import cKDTree

from ede_gis import Frame, source_crs
from ede_map import ROOT, load_scene_metadata
from ede_tree_expansion import ROAD_REFS, ROADSIDE, SURVEYED

MUNICIPAL = 2
GENUS = {
    'acer': 'maple', 'aesculus': 'horse-chestnut', 'alnus': 'alder', 'betula': 'birch',
    'carpinus': 'hornbeam', 'castanea': 'sweet-chestnut', 'fagus': 'beech', 'fraxinus': 'ash',
    'gleditsia': 'locust', 'larix': 'larch', 'malus': 'apple', 'ostrya': 'hop-hornbeam',
    'picea': 'spruce', 'platanus': 'plane', 'populus': 'poplar', 'prunus': 'cherry',
    'pseudotsuga': 'douglas-fir', 'quercus': 'oak', 'robinia': 'black-locust', 'salix': 'willow',
    'sorbus': 'rowan', 'tilia': 'linden', 'ulmus': 'elm',
}


def model(label):
    label = (label or '').strip().lower().replace('*', ' ')
    genus = label.split(' ', 1)[0]
    if label.startswith('pinus sylvestris'):
        return 'scots-pine'
    if label.startswith('quercus rubra'):
        return 'red-oak'
    if genus == 'fagus' and ('purpurea' in label or 'atropunicea' in label):
        return 'copper-beech'
    if genus == 'populus' and ('italica' in label or 'fastigiata' in label):
        return 'columnar-poplar'
    if genus == 'salix' and any(v in label for v in ('tristis', 'babylonica', 'sepulcralis')):
        return 'weeping-willow'
    return GENUS.get(genus)


def provincial(path):
    data = json.loads(path.read_text())
    if source_crs(data).to_epsg() != 28992 or data.get('exceededTransferLimit'):
        raise ValueError('Expected Gelderland roadside inventory in RD New')
    for feature in data['features']:
        a = feature['attributes']
        if (a['weg'] in ROAD_REFS and a['bgt_status'] == 'bestaand'
                and a['status'] in ('Bestaand', None) and a['relatieve_hoogteligging'] in (None, 0)):
            yield tuple(feature['geometry'][axis] for axis in ('x', 'y')), a['soortnaam_boom']


def pairs(sites, points, flag, reach):
    """Only unambiguous mutual nearest neighbours, tighter tolerance outside the original source."""
    if not len(points) or not sites:
        return
    distances, indices = cKDTree([t.rd for t in sites]).query(points, k=2)
    reverse, nearest = cKDTree(points).query([t.rd for t in sites], k=2)
    for i, index in enumerate(indices[:, 0]):
        tree = sites[index]
        limit = reach if tree.sources & flag else .75
        if tree.sources & SURVEYED or nearest[index, 0] != i or distances[i, 0] > limit:
            continue
        if min(distances[i, 1], reverse[index, 1]) - distances[i, 0] < .3:
            continue
        yield tree, i, distances[i, 0]


def match(sites, rows, flag, reach):
    result = {}
    for tree, i, _ in pairs(sites, [p for p, _ in rows], flag, reach):
        if name := model(rows[i][1]):
            result[tree.world] = name
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('municipal', type=Path)
    parser.add_argument('roadside', type=Path)
    args = parser.parse_args()
    inventory = runpy.run_path(str(ROOT / 'tools/build-ede-trees.py'))
    frame = Frame(load_scene_metadata()['lonLatAffine'])
    sites = inventory['unpack_baseline'](ROOT / 'assets/ede-trees-expanded.bin', frame)
    monuments = ((rd, props.get('boomsoort_')) for rd, props, _ in
                 inventory['read_geojson'](args.municipal, 'MultiPoint'))
    city = match(sites, list(monuments), MUNICIPAL, 2.5)
    province = match(sites, list(provincial(args.roadside)), ROADSIDE, 2)
    conflicts = {p for p in city.keys() & province.keys() if city[p] != province[p]}
    groups = defaultdict(list)
    for point, name in sorted((city | province).items()):
        if point not in conflicts:
            groups[name].extend(round(v * 5) for v in point)
    counts = Counter({name: len(coords) // 2 for name, coords in groups.items()})
    print('Municipal', len(city), 'provincial', len(province), 'held', len(conflicts),
          'total', counts.total(), counts)
    data = json.dumps(dict(version=1, groups=groups), separators=(',', ':'), sort_keys=True)
    (ROOT / 'tools/data/ede-tree-types-base.json.gz').write_bytes(gzip.compress(data.encode(), mtime=0))


if __name__ == '__main__':
    main()
