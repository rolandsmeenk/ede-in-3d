"""Build the Ede farmyard layer offline. See docs/erven.md for validation and source acquisition."""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import re

import numpy as np
import shapely as geo
from ede_gis import Frame
from ede_map import ROOT, load_playable_boundary, load_playable_scene, read_packed
from ede_yard_sources import ahn, aerial, baseline, city, packed, reconcile, write
from ede_yards import AREAS, classify, context
from ede_yard_validation import decide, evaluate

DATA = ROOT / 'tools/data'
REFERENCE = DATA / 'ede-yard-reference.json'
OVERRIDES = DATA / 'ede-yard-corrections.json'


def sha(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def sources(cache):
    assets = ROOT / 'assets'
    files = [p for glob in ('*.city.json.gz', 'waterdeel-*.json.gz', 'onbegroeidterreindeel-*.json.gz',
                            'overigbouwwerk-*.json.gz', '*_*.laz', 'rgb-*.jpg', 'tile_index.fgb')
             for p in cache.glob(glob)]
    fixed = [*assets.glob('ede-fields-v1/*.gz'), assets / 'ede-fields-v1/index.json',
             *assets.glob('ede-*-paving.json.gz'), assets / 'ede-road-surfaces.json.gz',
             assets / 'ede-residential-units.json.gz', assets / 'ede-shorelines.json.gz',
             assets / 'ede-roof-survey/roof-survey-v1.json', ROOT / 'tools/data/proj/nl_nsgi_rdtrans2018.tif',
             *(assets / f'ede-{k}-v1.json.gz' for k in ('map', 'corridors', 'north', 'complete', 'municipality')),
             *(ROOT / 'tools' / f'ede_{module}.py' for module in ('map', 'gis', 'yards', 'yard_sources'))]
    checks = {p.name: sha(p) for p in sorted(files)}
    checks.update({str(p.relative_to(ROOT)): sha(p) for p in sorted(fixed) if p.is_file()})
    return checks


def encoded(rows, key):
    return {k: {**v, key: v[key].wkb_hex} for k, v in rows.items()}


def decoded(rows, key):
    for d in rows.values():
        d[key] = geo.from_wkb(d[key])
    return rows


def extract(cache, checks, dry):
    # Reuse completed partitions only with the same inputs and algorithms. Global
    # union precedes partitioning so an external neighbour can never disappear.
    signature = hashlib.sha256(json.dumps([2, checks], sort_keys=True).encode()).hexdigest()[:20]
    folder = cache / 'regions' / signature
    if all((folder / f'{a}.gz').exists() for a in (*AREAS, 'index')):
        buildings, yards = {}, {}
        for a in AREAS:
            rows, groups = read_packed(folder / f'{a}.gz')
            buildings.update(decoded(rows, 'poly'))
            yards.update(decoded(groups, 'hull'))
        return buildings, yards, read_packed(folder / 'index.gz')
    scene = load_playable_scene()
    meta = scene['meta']
    if meta['municipality']['id'] != 'GM0228' or not meta['playableBoundary']:
        raise ValueError('Expected the GM0228 boundary')
    boundary = load_playable_boundary()
    frame = Frame(meta['lonLatAffine'])
    totals, osm = baseline(scene, boundary)
    print(f'OSM {sum(totals.values())}, without parts {len(osm)}', flush=True)
    bag = city(cache, frame, boundary, dry)
    use = read_packed('assets/ede-residential-units.json.gz')
    print(f'3DBAG {len(bag)}', flush=True)
    with np.errstate(divide='ignore', invalid='ignore'):
        buildings = reconcile(osm, bag, use['pands'])
        del bag, osm
        ahn(cache, frame, buildings, dry)
        aerial(cache, frame, buildings)
        print(f'Building context for {len(buildings)} records', flush=True)
        yards = context(scene, frame, cache, boundary, buildings)
    dates = sorted({read_packed(cache / name)[0] for name in checks
                    if name.startswith(('waterdeel-', 'onbegroeidterreindeel-', 'overigbouwwerk-'))})
    info = dict(osm=meta['osmCompletion'], gm=meta['municipality'], bag=use['date'], brp='2025-05-15',
                city='v20250903', aerial='2025_ortho25', ahn6=2025, bgt=[dates[0], dates[-1]] if dates else [],
                counts=totals, contours=sum(totals.values()))
    if not dry:
        for a in AREAS:
            rows = {k: d for k, d in buildings.items() if d['region'] == a}
            groups = {k: d for k, d in yards.items() if d['region'] == a}
            write(folder / f'{a}.gz', packed([encoded(rows, 'poly'), encoded(groups, 'hull')]))
        write(folder / 'index.gz', packed(info))
    return buildings, yards, info


def ring(p):
    return [round(v, 1) for xy in list(p.coords)[:-1] for v in xy]


def outlines(p):
    return [[ring(g.exterior), *map(ring, g.interiors)] for g in geo.get_parts(p) if g.geom_type == 'Polygon']


def audit(d):
    data = {k: v for k, v in d.items() if k != 'poly' and k != 'name'}
    for key in ('year', 'lidar', 'top', 'eave', 'pitch', 'ridges', 'planes', 'glass', 'rgb', 'ahn', 'material',
                'entrance', 'field', 'road', 'yard', 'model', 'length', 'width'):
        data.setdefault(key, None)
    data['bagId'] = data.pop('bag')
    data['osmIds'] = data.pop('osm')
    data['osmId'] = data['osmIds'][0] if len(data['osmIds']) == 1 else None
    data['yardId'] = data.pop('yard')
    data['class'] = data.pop('label')
    return data


def summary(rows, yards):
    return dict(pands=len(rows), yards=len(yards), onYard=sum(bool(r.get('yard')) for r in rows),
                onYardCounts=Counter(r['label'] for r in rows if r.get('yard')),
                counts=Counter(r['label'] for r in rows), active=sum(r['review'].endswith('actief') for r in rows),
                ambiguous=sum(r['ambiguous'] for r in rows), osm=sum(bool(r['osm']) for r in rows),
                bag=sum(bool(r['bag']) for r in rows), roof=sum(bool(r.get('planes')) for r in rows),
                photo=sum(bool(r.get('rgb')) for r in rows), ahn=sum(bool(r.get('ahn')) for r in rows),
                objects=Counter(o[1] for y in yards for o in y['objects']))


def export(args, checks, buildings, yards, info, groups):
    farm = (ROOT / 'js/ede-farm-building-survey.js').read_text()
    manual = set(re.findall(r"osmId: '([wr]\d+)'", farm))
    surveyed = json.loads((ROOT / 'assets/ede-roof-survey/roof-survey-v1.json').read_bytes())['records']
    for key, d in buildings.items():
        d['material'] = 'glas' if d.get('glass') else surveyed.get(key, {}).get('roof_render', {}).get('pattern')
        rule, score, support, against = classify(d, yards.get(d.get('yard')))
        d.update(key=key, rule=rule, score=score, support=support, against=against)
    validation = evaluate(buildings, groups, not args.pilot)
    corrections = json.loads(OVERRIDES.read_bytes())
    for d in buildings.values():
        decide(d, corrections, validation['enabled'])
        if manual.intersection(d['osm']):
            d['review'] = 'handwerk'

    # The full set of aliases is preserved in the audit. Only unique matches can affect rendering.
    # Both Engelenhove outlines jointly cover the older BAG footprint. The two
    # small sketched annexes at Heuvelseweg and Oud Willigerweg do not cover
    # their entire OSM counterparts. Keep those measured BAG shells intact.
    excludes = {'w1463709461': '0228100000071081', 'w1463709690': '0228100000099439'}
    active, review = [], []
    selected = set(args.areas or AREAS)
    yard_ids = {k for k, y in yards.items() if y['region'] in selected}
    chosen = [d for _, d in sorted(buildings.items()) if d['region'] in selected or d.get('yard') in yard_ids]
    aliases = {k for g in groups for ids in g['labels'].values() for k in ids}
    for d in chosen:
        if (d['bag'] and not d['ambiguous'] and d['osm']
                and d['osm'][0] in manual - {'w271719200', 'w271891537'}):
            excludes[d['osm'][0]] = d['bag']
        if d['review'].endswith('actief'):
            active.append([d['osm'][0], d['bag'], d['label']])
        if not (d.get('yard') or set(d['osm']) & (aliases | manual) or d.get('note')):
            continue
        review.append([d['key'], d['osm'], d.get('yard'), d['label'], d['score'], d['review'],
                       d['support'], d['against'], d.get('note'), d['kind'], d['area'], d.get('length'),
                       d.get('width'), d.get('top'), d.get('eave'), d.get('pitch'), d.get('model'),
                       d.get('tile'), d.get('lidar'), d.get('photo'), d.get('field'), d.get('sheet'),
                       outlines(d['poly']), d['use'], d['match'], d['rule'], d['material']])
    hulls = [[k, ring(y['hull'].exterior), y['evidence'], y['conflicts'], y['objects']]
             for k, y in sorted(yards.items()) if k in yard_ids or any(buildings[j]['region'] in selected for j in y['keys'])]
    areas = {a: summary([r for r in chosen if r['region'] == a], [g for g in yards.values() if g['region'] == a])
             for a in AREAS if a in selected}
    report = dict(sources=info, coverage=areas, total=summary(chosen, [yards[k] for k in sorted(yard_ids)]),
                  validation=validation, reference=sha(REFERENCE), corrections=sha(OVERRIDES),
                  inputs=hashlib.sha256(json.dumps(checks, sort_keys=True).encode()).hexdigest())
    print(json.dumps(dict(total=report['total'], coverage=areas, limits=validation['limits']), ensure_ascii=False))
    if args.dry_run:
        return
    output = args.output
    write(output / 'assets/ede-yards-v1.json', json.dumps(dict(version=1, active=active, protected=excludes),
                                                     separators=(',', ':')).encode())
    write(output / 'assets/ede-yards-review-v1.json.gz', packed(dict(version=1, rows=review, yards=hulls, sources=info)))
    write(output / 'docs/ede-yards-report.json', (json.dumps(report, indent=2, sort_keys=True)+'\n').encode())
    write(output / 'tools/data/ede-yard-inputs.json.gz', packed(checks))
    write(args.cache / 'audit' / ('-'.join(args.areas or ['all'])+'.json.gz'),
          packed(dict(sources=info, buildings=[audit(r) for r in chosen], yards=hulls)))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=lambda s: Path(s).resolve())
    parser.add_argument('--output', type=Path, default=ROOT)
    parser.add_argument('--dry-run', action='store_true')
    parser.add_argument('--verify', action='store_true', help='require the published source digests')
    parser.add_argument('--pilot', action='store_true', help='withhold the final test and disable activation')
    parser.add_argument('--areas', nargs='+', choices=AREAS)
    args = parser.parse_args()
    if (args.pilot or args.areas) and not args.dry_run and args.output.resolve() == ROOT:
        parser.error('Use a separate --output for pilot or partial runs')
    checks = sources(args.cache)
    if args.verify and checks != read_packed(DATA / 'ede-yard-inputs.json.gz'):
        raise ValueError('Snapshot does not match the published source manifest')
    buildings, yards, info = extract(args.cache, checks, args.dry_run)
    groups = json.loads(REFERENCE.read_bytes())['groups']
    export(args, checks, buildings, yards, info, groups)


if __name__ == '__main__':
    main()
