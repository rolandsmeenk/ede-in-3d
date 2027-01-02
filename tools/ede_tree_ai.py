"""Spatially validate, train and bake per-tree AI suggestions for the Ede inventories."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import csv
import gzip
from hashlib import sha256
import json
from pathlib import Path
import struct
import zlib

import joblib
import numpy as np
from scipy.spatial import cKDTree
import sklearn
from sklearn.ensemble import ExtraTreesClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import GroupKFold

from ede_tree_photos import ASSETS, LIDAR, extract, groups, source_digest, sources
from ede_gis import Frame
from ede_map import load_scene_metadata, read_packed
from ede_tree_registers import training_data, usable
from ede_tree_report import comparison

SEED = 228
THRESHOLD = 75
BLOCK = 1000
BUFFER = 25
N_TREES = 160
MIN_VALIDATED = 25
MAPPED = ('inventory', 'north', 'samples')
OUTPUT = ASSETS / 'ede-tree-ai'


def labelled(stems, groups):
    by_position = {tuple(p): i for i, p in enumerate(stems[:, :2])}
    names = sorted(groups)
    ids, y = [], []
    for k, name in enumerate(names):
        positions = np.asarray(groups[name]).reshape(-1, 2) / 5
        ids.extend(by_position[tuple(p)] for p in positions)
        y.extend([k] * len(positions))
    if len(set(ids)) != len(ids):
        raise ValueError('Conflicting species labels')
    return names, np.array(ids), np.array(y)


def spatial_folds(xy, n):
    """Keep blocks intact. Also remove stems near test crowns across block boundaries."""
    blocks = np.floor(xy / BLOCK).astype(int)
    _, group = np.unique(blocks, axis=0, return_inverse=True)
    for train, test in GroupKFold(n).split(xy, groups=group):
        distance = cKDTree(xy[test]).query(xy[train], distance_upper_bound=BUFFER)[0]
        yield train[distance >= BUFFER], test


def crown_features(x, columns):
    """Add relative colour and crown-shape measurements from the same raw PDOK pixels."""
    def col(k):
        return x[:, columns.index(k)]

    derived = {}
    for season in ('spring', 'summer'):
        def measure(ring, suffix):
            return col(f'{season}_{ring}_{suffix}')
        for field in ('nir', 'contrast', 'green_ratio', 'green_share', 'texture', 'shadow'):
            inner, outer = (measure(ring, field) for ring in ('inner', 'outer'))
            derived[f'{season}_centre_minus_ring_{field}'] = inner - outer
        for ring in ('inner', 'outer'):
            nir = measure(ring, 'nir')
            green = measure(ring, 'green')
            derived[f'{season}_{ring}_nir_green'] = (nir - green) / (nir + green + 8)
            derived[f'{season}_{ring}_variation'] = measure(ring, 'nir_sd') / (nir + 8)
    for field in ('contrast', 'green_ratio', 'green_share', 'shadow'):
        derived['season_ring_' + field] = col('summer_outer_' + field) - col('spring_outer_' + field)
    for ring in ('centre', 'middle', 'edge'):
        derived[ring + '_relative_height'] = col(ring + '_height') / (col('height') + 1)
        derived[ring + '_relative_relief'] = col(ring + '_relief') / (col('height') + 1)
    return np.column_stack([x, *derived.values()]), columns + list(derived)


def forest(x, y):
    return ExtraTreesClassifier(n_estimators=N_TREES, random_state=SEED, n_jobs=8,
                                min_samples_leaf=2, class_weight='balanced').fit(x, y)


def fit_models(x, y, extra):
    models = {'ede': forest(x, y)}
    if extra is not None:
        features, labels = extra
        models['pooled'] = forest(np.vstack((x, features)), np.concatenate((y, labels)))
    return models


def votes(p):
    winner = p.argmax(axis=1)
    runner, top = np.partition(p, -2, axis=1)[:, -2:].T
    return np.column_stack((winner, top, top-runner))


def proposals(models, x, count):
    # A rare species can be absent in an Ede fold. Align columns before averaging.
    probabilities = {}
    for key, model in models.items():
        p = np.zeros((len(x), count))
        p[:, model.classes_] = model.predict_proba(x)
        probabilities[key] = p
    if 'pooled' in probabilities:
        probabilities['combined'] = (probabilities['ede'] + probabilities['pooled']) / 2
    return {name: votes(p) for name, p in probabilities.items()}


def calibration_features(v, count):
    # Calibrate top-label correctness, including class imbalance and the runner-up margin.
    species = v[:, 0].astype(int)
    return np.column_stack((v[:, 1:] * 4, np.eye(count)[species]))


def calibrator(v, y, count):
    reg = LogisticRegression(alpha=2, max_iter=500)
    features = calibration_features(v, count)
    reg.fit(features, v[:, 0] == y)
    support = np.minimum(np.bincount(y, minlength=count), np.bincount(v[:, 0].astype(int), minlength=count))
    # A rare, very confident prediction can be an artefact of a single avenue.
    # Require evidence for each label separately, using predictions outside the training blocks.
    strong = reg.predict_proba(features)[:, 1] >= THRESHOLD / 100
    assigned = v[strong, 0].astype(int)
    n = np.bincount(assigned, minlength=count)
    right = np.bincount(assigned[assigned == y[strong]], minlength=count)
    validated = (n >= MIN_VALIDATED) & (right >= n * THRESHOLD / 100)
    return reg, support, validated


def scores(calibration, v, x, columns):
    model, support, validated = calibration
    p = model.predict_proba(calibration_features(v, len(support)))[:, 1]
    # The reference set is mostly mature roadside trees. Do not extrapolate high confidence
    # to unsupported labels, near-bare patches or missing surface measurements.
    limited = ((support[v[:, 0].astype(int)] < 25) | (x[:, columns.index('valid_ahn')] < .5)
               | (x[:, columns.index('height')] < 2) | (x[:, columns.index('summer_inner_contrast')] < .1))
    cap = np.where(validated[v[:, 0].astype(int)], 99, 69)
    return np.minimum(np.rint(p * 100), np.where(limited, 49, cap)).astype(np.uint8)


def statistics(result, y, names, folds):
    pred, confidence = result.T
    correct = pred == y

    def report(mask):
        return dict(n=int(mask.sum()), correct=int(correct[mask].sum()),
                    accuracy=round(float(correct[mask].mean()), 5) if mask.any() else None,
                    meanConfidence=round(float(confidence[mask].mean()) / 100, 5) if mask.any() else None)

    per_class = {}
    for i, name in enumerate(names):
        label = y == i
        per_class[name] = dict(trained=int(label.sum()), recall=round(float(correct[label].mean()), 5),
                               predicted=report(pred == i), accepted=report((pred == i) & (confidence >= THRESHOLD)))
    stats = dict(blockMeters=BLOCK, exclusionMeters=BUFFER, folds=folds, all=report(y >= 0),
                 majorityBaseline=round(float(np.bincount(y).max() / len(y)), 5),
                 macroRecall=round(float(np.mean([m['recall'] for m in per_class.values()])), 5),
                 accepted=report(confidence >= THRESHOLD), perClass=per_class,
                 buckets={str(lo): report((confidence >= lo) & (confidence < lo+10)) for lo in range(0, 100, 10)})
    return stats


def reference_masks(registry, xy, x, columns):
    """Keep 3D registrations, even where an old photo cannot teach us the species."""
    meta = registry['geovisia']
    flat = np.asarray(meta['rows']).reshape(-1, 5)
    years = {(a, b): year for a, b, _, year, _ in flat}
    conflicts = set(zip(meta['conflicts'][::2], meta['conflicts'][1::2]))
    held = meta.get('morConflicts', [])
    conflicts.update(zip(held[::2], held[1::2]))
    base = ASSETS.parent / 'tools/data/ede-tree-types-base.json.gz'
    if sha256(base.read_bytes()).hexdigest() != meta['source']['baseSha256']:
        raise ValueError('Rebuild GeoVisia after updating the earlier registers')
    earlier = {p for values in read_packed(base)['groups'].values() for p in zip(values[::2], values[1::2])}
    points = list(map(tuple, np.rint(xy * 5).astype(int)))
    old = np.array([p in earlier for p in points])
    if old.sum() != len(earlier):
        raise ValueError('Missing earlier register positions')
    valid = np.array([p not in conflicts and years.get(p, 0) < 2025 for p in points])
    eligible = valid & usable(x, columns)
    return old, eligible


def mor_references(cache, meta, xy, eligible):
    """Keep only new examples with a visible crown at both stem and original MOR point."""
    links = {(a, b): identity for identity, a, b, _, status in meta['mor'] if status == 'toegevoegd'}
    placed = {(a, b) for _, a, b, _ in meta['placed']}
    points = list(map(tuple, np.rint(xy * 5).astype(int)))
    added = np.array([p in links for p in points])
    new = np.array([p in placed for p in points])
    if added.sum() != len(links) or new.sum() != len(placed) or (added & new).any():
        raise ValueError('Missing or duplicated MOR training locations')
    with (cache / meta['source']['snapshot'] / 'koppelingen.csv').open() as stream:
        coords = {int(row['geovisia_id']): (float(row['rd_x']), float(row['rd_y']))
                  for row in csv.DictReader(stream)}
    ids = np.flatnonzero(added & eligible)
    if len(ids):
        rd = np.array([coords[links[points[i]]] for i in ids])
        def verify(tile):
            key, subset = tile
            columns, values = extract(cache, key, rd[subset])
            return subset, usable(values, columns)
        with ThreadPoolExecutor(max_workers=4) as pool:
            for subset, valid in pool.map(verify, groups(rd)):
                eligible[ids[subset]] &= valid
    return ~(added | new), dict(mor=int((eligible & added).sum()), placed=int((eligible & new).sum()),
                               failedSecondCheck=len(ids) - int((eligible & added).sum()))


def paired_comparison(x, y, xy, names, extra, old, eligible, result):
    """Isolate the effect of adding GeoVisia on the very same held-out Ede stems."""
    baseline = np.empty_like(y)
    mode = 'combined' if extra is not None else 'ede'
    for train, test in spatial_folds(xy, 5):
        a = train[old[train] & eligible[train]]
        baseline[test] = proposals(fit_models(x[a], y[a], extra), x[test], len(names))[mode][:, 0]

    def compare(mask):
        def summarize(pred):
            correct = pred == y
            recalls = [correct[mask & (y == i)].mean() for i in np.unique(y[mask])]
            return dict(correct=int(correct[mask].sum()), accuracy=float(correct[mask].mean()),
                        macroRecall=float(np.mean(recalls)))
        return dict(n=int(mask.sum()), without=summarize(baseline), withGeoVisia=summarize(result[:, 0]))

    return dict(all=compare(eligible), earlier=compare(eligible & old), added=compare(eligible & ~old))


def deployment_mask(validated, metrics, names):
    """A calibration pass alone cannot override weak results on unseen blocks."""
    keep = []
    for name in names:
        high = metrics['perClass'][name]['accepted']
        keep.append(high['n'] >= MIN_VALIDATED and high['correct'] >= high['n'] * THRESHOLD / 100)
    return validated & np.array(keep)


def evaluate(x, y, xy, names, columns, extra=None, eligible=None):
    """Split Ede only. External stems may enter a forest, never calibration or testing."""
    keys = ('ede', 'pooled', 'combined') if extra is not None else ('ede',)
    results = {k: np.empty((len(y), 2), dtype=np.uint8) for k in keys}
    raw = {k: np.empty((len(y), 3)) for k in keys}
    folds = {k: [] for k in keys}
    count = len(names)
    if eligible is None:
        eligible = np.ones(len(y), dtype=bool)

    def predict(train, test):
        return proposals(fit_models(x[train], y[train], extra), x[test], count)

    for train, test in spatial_folds(xy, 5):
        train = train[eligible[train]]
        inner = {k: np.empty((len(train), 3)) for k in keys}
        for a, b in spatial_folds(xy[train], 3):
            for k, v in predict(train[a], train[b]).items():
                inner[k][b] = v
        for k, v in predict(train, test).items():
            cal = calibrator(inner[k], y[train], count)
            results[k][test, 0] = v[:, 0]
            results[k][test, 1] = scores(cal, v, x[test], columns)
            raw[k][test] = v
            folds[k].append(dict(training=len(train), test=len(test), accuracy=float(np.mean(v[:, 0] == y[test]))))
        print('Ede fold', len(folds['ede']), {k: folds[k][-1]['accuracy'] for k in keys}, flush=True)
    return {k: (results[k], calibrator(raw[k][eligible], y[eligible], count), statistics(results[k], y, names, folds[k]))
            for k in keys}


def encode(header, payload):
    raw = json.dumps(header, separators=(',', ':'), allow_nan=False).encode()
    return gzip.compress(struct.pack('<4sI', b'ETA1', len(raw)) + raw + payload, mtime=0)


def export(output, data, result, names, report):
    # Original coordinates in dm survive sorting, compact inventory fallback and verge corrections.
    # AHN6 keeps tile order, checked against the exact ELT1 payload by the viewer.
    inventory = np.concatenate([data[k] for k in MAPPED])
    records = np.empty(len(inventory), dtype=[('xy', '<i4', 2), ('ai', 'u1', 2)])
    records['xy'] = np.rint(inventory[:, :2] * 10)
    if not np.allclose(records['xy'] / 10, inventory[:, :2], rtol=0, atol=1e-6):
        raise ValueError('Insufficient coordinate precision')
    records['ai'] = result[:len(records)]
    header = dict(labels=names, threshold=THRESHOLD, validated=report['validated'])
    mapped = encode(dict(**header, counts=[len(data[k]) for k in MAPPED]), records.tobytes())
    tiles = []
    for key, sites in data.items():
        if key in MAPPED:
            continue
        tx, tz = map(int, key.split('_'))
        checksum = zlib.crc32((LIDAR / (key + '.bin')).read_bytes())
        tiles.append([tx, tz, len(sites), checksum])
    lidar = encode(dict(**header, tiles=tiles), result[len(records):].tobytes())
    output.mkdir(exist_ok=True, parents=True)
    (output / 'inventory.bin.gz').write_bytes(mapped)
    (output / 'lidar.bin.gz').write_bytes(lidar)
    (output / 'report.json').write_text(json.dumps(report, indent=2, allow_nan=False) + '\n')
    print('Inventory and AHN6 bytes', len(mapped), len(lidar), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    parser.add_argument('--output', type=Path, default=OUTPUT)
    parser.add_argument('--external', action='store_true', help='Compare and blend Ede with Utrecht and Arnhem')
    args = parser.parse_args()
    data = dict(sources())
    info = json.loads((args.cache / 'features.json').read_text())
    columns = info['columns']
    features = np.load(args.cache / 'features.npy', mmap_mode='r')
    if info['records'] != source_digest(data) or features.shape != (sum(map(len, data.values())), len(columns)):
        raise ValueError('Inventories changed. Run ede_tree_photos.py first.')
    registry = read_packed('assets/ede-tree-types.json.gz')
    names, ids, y = labelled(data['inventory'], registry['groups'])
    xy, x = data['inventory'][ids, :2], features[ids]
    old, eligible = reference_masks(registry, xy, x, columns)
    previous, supplement = mor_references(args.cache, registry['geovisia'], xy, eligible)
    raw_columns = columns
    x, columns = crown_features(x, raw_columns)
    print('MOR references', supplement, flush=True)
    print('Training references', int(eligible.sum()), 'including earlier', int((eligible & old).sum()), flush=True)
    extra, registers = None, None
    if args.external:
        frame = Frame(load_scene_metadata()['lonLatAffine'])
        rd = np.column_stack(frame.scene_to_rd(*xy.T))
        ext, labels, registers = training_data(args.cache / 'external', names, raw_columns, rd, BUFFER, SEED)
        extra = (crown_features(ext, raw_columns)[0], labels)
        print('Training only:', {k: v['used'] for k, v in registers['layers'].items()}, flush=True)
    experiments = evaluate(x, y, xy, names, columns, extra, eligible)
    for k, (_, _, stats) in experiments.items():
        print(k, stats['all'], 'accepted', stats['accepted'], 'macro recall', stats['macroRecall'], flush=True)
    mode = 'combined' if args.external else 'ede'
    validation, calibration, metrics = experiments[mode]
    calibration = (*calibration[:2], deployment_mask(calibration[2], metrics, names))
    paired = paired_comparison(x, y, xy, names, extra, old, eligible, validation)
    print('Paired comparison', paired, flush=True)
    incremental = paired_comparison(x, y, xy, names, extra, previous, eligible, validation)
    print('MOR comparison', incremental, flush=True)
    models = fit_models(x[eligible], y[eligible], extra)
    joblib.dump(dict(forest=models['ede'], regionalForest=models.get('pooled'), mode=mode,
                     calibration=calibration, columns=columns, rawColumns=raw_columns, labels=names, registers=registers),
                args.cache / 'ede-species.joblib', compress=3)
    result = np.empty((len(features), 2), dtype=np.uint8)
    for first in range(0, len(features), 50000):
        batch, _ = crown_features(features[first:first+50000], raw_columns)
        v = proposals(models, batch, len(names))[mode]
        out = result[first:first+len(batch)]
        out[:, 0] = v[:, 0]
        out[:, 1] = scores(calibration, v, batch, columns)
    # Registered trees get an independent prediction, never an in-sample score of 100%.
    result[ids] = validation
    # Never substitute a different AI species for a registered genus without a 3D profile.
    registered = {tuple(p) for p in np.asarray(registry['geovisia']['rows']).reshape(-1, 5)[:, :2]}
    protected = np.array([tuple(p) in registered for p in np.rint(data['inventory'][:, :2]*5).astype(int)])
    protected[ids] = False
    result[np.flatnonzero(protected), 1] = np.minimum(result[np.flatnonzero(protected), 1], 69)
    unknown = np.ones(len(features), dtype=bool)
    unknown[ids] = False
    top = result[unknown, 0]
    accepted = result[unknown, 1] >= THRESHOLD
    report = dict(model='ExtraTreesClassifier', trees=N_TREES, seed=SEED, scikitLearn=sklearn.__version__,
                  source=info, labelsSha256=sha256((ASSETS / 'ede-tree-types.json.gz').read_bytes()).hexdigest(),
                  validation=metrics, threshold=THRESHOLD, minimumValidation=MIN_VALIDATED,
                  validated=[name for name, ok in zip(names, calibration[2]) if ok], records=len(features),
                  sources={**{k: len(data[k]) for k in MAPPED}, 'lidar': len(features)-sum(len(data[k]) for k in MAPPED)},
                  unlabelled=int(unknown.sum()), aboveThreshold=int(accepted.sum()),
                  predictions={k: dict(all=int((top == i).sum()), aboveThreshold=int((top[accepted] == i).sum()))
                               for i, k in enumerate(names)})
    report['mode'] = mode
    report['features'] = dict(raw=len(raw_columns), total=len(columns), derived=columns[len(raw_columns):])
    report['trainingEligible'] = dict(zip(names, np.bincount(y[eligible], minlength=len(names)).tolist()))
    report['geovisia'] = dict(registry['geovisia']['source'], paired=paired)
    report['mor'] = dict(supplement, paired=incremental)
    if args.external:
        report['registers'] = registers
        report['comparison'] = {k: stats for k, (_, _, stats) in experiments.items() if k != mode}
    export(args.output, data, result, names, report)
    if args.external:
        comparison(args.output, report)
    print('Unlabelled', report['unlabelled'], 'above threshold', report['aboveThreshold'], flush=True)


if __name__ == '__main__':
    main()
