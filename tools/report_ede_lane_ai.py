"""Join the paired traffic audits to the fixed cohort. Export a local, offline review."""
import argparse
from base64 import b64encode
from collections import defaultdict
import json
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

import numpy as np

from ede_map import ROOT
from ede_lane_photos import frame, path, to_rd, blocks, PAD, SIDE


def load(file):
    return json.loads(file.read_bytes())


def identity(row):
    return row['key'], row['lane']


def audit(payload):
    indexed = defaultdict(list)
    for row in payload['flags']:
        if row['category'] in ('beside motor pavement', 'no nearby motor pavement'):
            indexed[identity(row)].append(row['category'])
    return indexed


def overlays(work):
    scene = frame()
    images, lines = {}, {}
    for pair in load(work/'paths.json'):
        before, after = [to_rd(scene, pair[k]) for k in ('before', 'after')]
        points = np.vstack((before, after))
        left, bottom = points.min(axis=0) - 7
        right, top = points.max(axis=0) + 7
        tiles = []
        for x, y in sorted(set(map(tuple, blocks(before)))):
            name = f'{x}_{y}'
            if name not in images:
                images[name] = b64encode(path(work/'photos', x, y, 'rgb').read_bytes()).decode()
            tiles.append([name, float(x-PAD-left), float(top-y-SIDE-PAD)])
        def local(line):
            return np.round((line - [left, top]) * [1, -1], 3).tolist()
        lines[pair['key']] = dict(width=right-left, height=top-bottom, tiles=tiles,
                                  before=local(before), after=local(after))
    return dict(lines=lines, images=images, side=SIDE+2*PAD)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('work', type=Path)
    args = parser.parse_args()
    work = args.work
    data = load(work/'review.json')
    rows = data['review']
    ids = {identity(r) for r in rows}
    initial = load(work/'before.json')
    if len(ids) != len(rows) or ids != set(audit(initial)):
        raise ValueError('Missing or duplicate review')
    stats = {}
    for phase, name in [('initial', 'before'), ('before', 'current-before'), ('after', 'after')]:
        report = load(work/f'{name}.json')
        flags = audit(report)
        stats[phase] = dict(totals=report['totals'], unique=len(flags), cohort=len(ids.intersection(flags)))
        for row in rows:
            if phase != 'initial':
                row[phase]['flags'] = flags.get(identity(row), [])
    for row in rows:
        if row['reason'] != 'corrected' and row['before'] != row['after']:
            raise ValueError('Graph changed during comparison ' + row['key'])
        if row['after']['flags'] and not row['before']['flags']:
            raise ValueError('Newly flagged lane ' + row['key'])
    data['audit'] = stats
    changed = [r for r in rows if r['reason'] == 'corrected']
    for group, records in [('cohort', rows), ('corrected', changed)]:
        summary = data[group] = {}
        for phase in ('before', 'after'):
            metrics = [r[phase] for r in records]
            summary[phase] = {k: sum(m[k] for m in metrics) for k in ('samples', 'motor', 'photo', 'side')}
            summary[phase]['meanScore'] = sum(m['score'] for m in metrics)/len(records)
    data['definition'] = ('Score estimates support for at least 90% of centre samples on BGT motor pavement '
                          'from aerial imagery. Calibrated on separate control lanes and parallel offsets. '
                          'It does not estimate the probability that a correction is correct.')
    review = ROOT/'tools/data/ede-lane-ai.review.json'
    review.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n')
    out = ROOT/'exports'
    out.mkdir(exist_ok=True)
    with ZipFile(out/'ede-lane-ai.zip', 'w', compression=ZIP_DEFLATED) as archive:
        for name in ('training.json', 'road.pt', 'photos.json', 'blocks.json', 'before.json', 'current-before.json',
                     'after.json', 'input.json', 'inference.json', 'paths.json', 'review.json'):
            archive.write(work/name, name)
        archive.write(review, review.name)
        archive.write(ROOT/'assets/ede-lane-ai.json.gz', 'ede-lane-ai.json.gz')
    data['map'] = overlays(work)
    template = (ROOT/'tools/ede-lane-ai-report.html').read_text()
    payload = json.dumps(data, ensure_ascii=False, separators=(',', ':')).replace('<', r'\u003c')
    (out/'ede-rijstroken.html').write_text(template.replace('/*DATA*/', payload))
    print(len(rows), 'reviewed,', len(changed), 'changed,', data['corrected'])


if __name__ == '__main__':
    main()
