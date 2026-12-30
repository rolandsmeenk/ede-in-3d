"""Spatially held-out comparison. No review corrections or landmark flags are model inputs."""
from collections import Counter, defaultdict
from sklearn.ensemble import RandomForestClassifier
import numpy as np

from ede_yards import CLASSES, source_class


def vector(d):
    rgb = d.get('rgb', [None]*3)
    values = [d.get(k) for k in ('area', 'length', 'width', 'year', 'top', 'eave', 'pitch', 'ridges',
                                  'planes', 'glass', 'distance', 'road', 'parallel', 'shared', 'conflict')]
    values.extend([*rgb, bool(d.get('yard')), bool(d.get('silo')), bool(d.get('use')),
                   d['use'] == 'mixed', d['kind'] in ('house', 'detached'), d['kind'] in ('farm_auxiliary', 'barn')])
    return [np.nan if v is None else float(v) for v in values]


def metrics(pairs):
    matrix = [[0 for _ in CLASSES] for _ in CLASSES]
    for actual, predicted in pairs:
        matrix[CLASSES.index(actual)][CLASSES.index(predicted)] += 1
    scores = {}
    for i, label in enumerate(CLASSES):
        n = sum(matrix[i])
        m = sum(r[i] for r in matrix)
        tp = matrix[i][i]
        scores[label] = dict(n=n, predicted=m, precision=round(tp/m, 3) if m else None,
                            recall=round(tp/n, 3) if n else None, f1=round(2*tp/(n+m), 3) if n+m else None)
    return dict(matrix=matrix, scores=scores)


def references(buildings, groups):
    by_osm = defaultdict(list)
    for k, d in buildings.items():
        for oid in d['osm']:
            by_osm[oid].append(k)
    sets = defaultdict(dict)
    seen, skipped = {}, []
    for group, row in enumerate(groups):
        split = row['split']
        for label, ids in row['labels'].items():
            for oid in ids:
                if len(by_osm[oid]) != 1:
                    skipped.append(oid)
                    continue
                key, = by_osm[oid]
                d = buildings[key]
                if d['region'] == 'Noord' and split != 'test':
                    raise ValueError(f'Held-out area leaked into {split}: {oid}')
                for identity in [('camera', row['camera']), ('key', key), ('yard', d.get('yard') or key)]:
                    if seen.setdefault(identity, split) != split:
                        raise ValueError(f'Group crosses splits: {identity}')
                if key in sets[split]:
                    raise ValueError(f'Duplicate reference {key}')
                sets[split][key] = (group, label)
    return sets, skipped


def yard_errors(groups, refs, buildings):
    detected = defaultdict(set)
    for key, (group, _) in refs.items():
        if buildings[key].get('yard'):
            detected[group].add(buildings[key]['yard'])
    truth = {group for group, _ in refs.values() if groups[group]['yard']}
    counts = Counter(y for g in truth for y in detected[g])
    return dict(n=len(truth), missed=sorted(g for g in truth if not detected[g]),
                split=sorted(g for g in truth if len(detected[g]) > 1),
                merged=sorted(y for y, n in counts.items() if n > 1),
                falsePositive=sorted(g for g in set(detected)-truth if detected[g]))


def eligible(d):
    if (d['ambiguous'] or d['against'] or not d.get('yard') or not d.get('bag')
            or not d['osm'] or not d.get('tile') or not d.get('photo')):
        return False
    if d['rule'] == 'stal':
        return bool(d.get('silo') and not d['use'] and d.get('pitch') and d.get('top'))
    return d['rule'] == 'woning' and d['use'] == 'home'


def audit_limit(rows, buildings, label, limit):
    chosen = [(group, actual) for k, (group, actual) in rows.items()
              if (d := buildings[k])['rule'] == label and d['score'] >= limit and eligible(d)]
    return dict(n=len(chosen), groups=len({g for g, _ in chosen}), errors=sum(a != label for _, a in chosen))


def evaluate(buildings, groups, final):
    sets, skipped = references(buildings, groups)
    train = sets['train']
    model = RandomForestClassifier(n_estimators=160, min_samples_leaf=2, random_state=228, n_jobs=1,
                                   class_weight='balanced_subsample')
    model.fit([vector(buildings[k]) for k in train], [v[1] for v in train.values()])
    keys = [k for k, d in buildings.items() if d.get('yard') or any(k in subset for subset in sets.values())]
    for key, predicted in zip(keys, model.predict([vector(buildings[k]) for k in keys]), strict=True):
        buildings[key]['model'] = str(predicted)

    report = dict(classes=CLASSES, skipped=skipped, train=len(train), calibration={}, limits={})
    enabled = {}
    for label in CLASSES:
        grid = {threshold: audit_limit(sets['val'], buildings, label, threshold)
                for threshold in (75, 80, 85, 90, 95)}
        report['calibration'][label] = grid
        for threshold, result in grid.items():
            if result['groups'] < 5 or result['errors']:
                continue
            report['limits'][label] = dict(threshold=threshold, val=result)
            if final:
                test = audit_limit(sets['test'], buildings, label, threshold)
                report['limits'][label]['test'] = test
                if label == 'stal' and test['groups'] >= 5 and not test['errors']:
                    enabled[label] = threshold
            break
    report['enabled'] = enabled
    for split in (['val', 'test'] if final else ['val']):
        refs = sets[split]
        results = dict(n=len(refs), yards=yard_errors(groups, refs, buildings))
        for mode in ('source', 'rule', 'model'):
            results[mode] = metrics((actual, source_class(buildings[key]['kind']) if mode == 'source'
                                     else buildings[key][mode]) for key, (_, actual) in refs.items())
        report[split] = results
    return report


def decide(d, corrections, enabled):
    correction = corrections.get(d['key'])
    if not correction and not d['ambiguous']:
        correction = next((corrections[k] for k in d['osm'] if k in corrections), None)
    if correction:
        if correction['class'] not in CLASSES or not correction['reason']:
            raise ValueError(f"Invalid correction for {d['key']}")
        d.update(label=correction['class'], review='handmatig', note=correction['reason'])
    else:
        d.update(label=d['rule'], review='voorstel')
    # A decision may change inferred openings only. Manual corrections cannot bypass validation.
    if d['label'] == d['rule'] and eligible(d) and d['score'] >= enabled.get(d['rule'], 101):
        d['review'] = 'actief' if not correction else 'handmatig actief'
