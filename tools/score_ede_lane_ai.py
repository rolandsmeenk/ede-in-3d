"""Calibrate lane-level support on separate blocks and sample PDOK cross sections."""
import argparse
from collections import defaultdict
from hashlib import sha256
import json
from pathlib import Path

import numpy as np
from scipy.ndimage import gaussian_filter, map_coordinates
import torch

from ede_lane_photos import frame, image, to_rd, blocks, split, PAD, SIDE, STEP, SIZE
from train_ede_lane_ai import RoadNet, motor_index, mask, INSET

RADIUS = 7
OFFSETS = np.arange(-RADIUS, RADIUS + STEP, STEP)


def sampling(scene, points, offsets):
    x, z, dx, dz = np.asarray(points).T
    # Each row follows the fitted lane normal in the same orientation as profiledLanes.
    xs = x[:, None] - dz[:, None] * offsets
    zs = z[:, None] + dx[:, None] * offsets
    east, north = scene.scene_to_rd(xs.ravel(), zs.ravel())
    return np.stack((east, north), axis=1).reshape(len(x), len(offsets), 2)


def pixels(rd, tile):
    x, y = tile
    return np.stack(((y+SIDE+PAD-rd[..., 1])/STEP-.5, (rd[..., 0]-x+PAD)/STEP-.5))


def interpolate(field, coords, order=1):
    if coords.min() < 0 or coords.max() > SIZE-1:
        raise ValueError('Photo does not cover lateral probe')
    return map_coordinates(field, coords, order=order)


def predict(net, work, tile, device):
    data = image(work/'photos', tile).astype(np.float32)/64 - 1.8
    tensor = torch.from_numpy(data).permute(2, 0, 1).unsqueeze(0).to(device)
    p = net(tensor).sigmoid()[0].cpu().numpy()
    if not np.isfinite(p).all():
        raise ValueError(f'Bad segmentation for {tile}')
    return gaussian_filter(p, sigma=1)


def controls(scene, paths, tiles):
    # Split long controls at block boundaries. Leave enough room to offset
    # both ways, without drawing any test labels from a neighbouring block.
    result = defaultdict(list)
    for path in paths:
        path = np.asarray(path)
        rd = to_rd(scene, path)
        keys = blocks(rd)
        cuts = np.flatnonzero(np.any(np.diff(keys, axis=0), axis=1))+1
        for ids in np.split(np.arange(len(path)), cuts):
            tile = tuple(keys[ids[0]])
            if tile not in tiles:
                continue
            inside = np.all((rd[ids] - tile >= PAD+5) & (rd[ids] - tile <= SIDE-PAD-5), axis=1)
            for run in np.split(ids, np.flatnonzero(np.diff(inside))+1):
                if len(run) < 7 or not inside[run[0]-ids[0]]:
                    continue
                points = path[run]
                # Match the approx. 1 metre interval of target lanes.
                dense = np.empty((len(points)*2-1, 4))
                dense[::2] = points
                dense[1::2] = (points[:-1] + points[1:]) / 2
                dense[:, 2:] /= np.linalg.norm(dense[:, 2:], axis=1, keepdims=True)
                result[tile].append(sampling(scene, dense, np.arange(-6, 7)*.75))
    return result


def evaluate(index, net, work, tiles, paths, device):
    tp = truth = positive = 0
    support, outcome = [], []
    for tile in tiles:
        p = predict(net, work, tile, device)
        y = mask(index, tile)
        interior = np.s_[INSET:-INSET, INSET:-INSET]
        binary = p[interior] >= .5
        tp += int(np.sum(binary & y[interior]))
        truth += int(y[interior].sum())
        positive += int(binary.sum())
        for rd in paths[tuple(tile)]:
            coords = pixels(rd, tile)
            # Round exactly as in the portable per-station cross sections.
            support.extend(np.rint(interpolate(p, coords)*255).mean(axis=0)/255)
            outcome.extend(interpolate(y, coords, 0).mean(axis=0) >= .9)
    stats = dict(precision=tp/positive, recall=tp/truth, iou=tp/(truth+positive-tp),
                 controlSections=len(outcome)//13, probes=len(outcome))
    return stats, np.asarray(support), np.asarray(outcome)


def calibrate(scores, hits):
    """Pool adjacent violations without splitting ties across quantile bins."""
    bins = []
    order = np.argsort(scores, kind='stable')
    if len(order) < 40:
        raise ValueError('Insufficient calibration probes')
    parts = np.array_split(order, min(30, len(order)//40))
    right = np.searchsorted(scores[order], [scores[part[-1]] for part in parts], side='right')
    for ids in np.split(order, np.unique(right)[:-1]):
        bins.append([float(max(scores[ids])), int(hits[ids].sum()), len(ids)])
        while len(bins) > 1:
            a, b = bins[-2:]
            if a[0] < b[0] and a[1]/a[2] <= b[1]/b[2]:
                break
            bins[-2:] = [[b[0], a[1]+b[1], a[2]+b[2]]]
    bins[-1][0] = 1.
    return [dict(through=end, score=round(k/n, 5), hits=k, count=n) for end, k, n in bins]


def validation(bins, scores, hits):
    estimates = np.array([next(b['score'] for b in bins if p <= b['through']) for p in scores])
    bands = []
    for lo, hi in [(0, .5), (.5, .75), (.75, .9), (.9, 1.01)]:
        ids = (estimates >= lo) & (estimates < hi)
        if ids.any():
            bands.append(dict(min=lo, count=int(ids.sum()), predicted=float(estimates[ids].mean()),
                              actual=float(hits[ids].mean())))
    return dict(brier=float(np.mean((estimates-hits)**2)), bands=bands)


def strips(scene, net, work, tiles, roads, device):
    tasks = defaultdict(list)
    for road in roads:
        pts = road.pop('points')
        centre = blocks(to_rd(scene, pts))
        rd = sampling(scene, pts, OFFSETS)
        road['probes'] = np.full(rd.shape[:2], -1, np.int16)
        for tile in set(map(tuple, centre)):
            ids = np.where((centre == tile).all(axis=1))[0]
            tasks[tile].append((road, ids, pixels(rd[ids], tile)))
    if set(tasks) != set(map(tuple, tiles)):
        raise ValueError('Target tiles do not match traffic geometry')
    for i, tile in enumerate(tiles):
        p = predict(net, work, tile, device)
        for road, ids, coords in tasks[tuple(tile)]:
            road['probes'][ids] = np.rint(interpolate(p, coords)*255)
        if (i+1) % 50 == 0:
            print('Scored', i+1, 'target tiles', flush=True)
    for road in roads:
        if np.any(road['probes'] < 0):
            raise ValueError('Missing score')
        road['probes'] = road['probes'].tolist()


@torch.inference_mode()
def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('work', type=Path)
    parser.add_argument('--device', default='mps' if torch.backends.mps.is_available() else 'cpu')
    args = parser.parse_args()
    work = args.work
    data = json.loads((work/'input.json').read_bytes())
    groups = json.loads((work/'blocks.json').read_bytes())
    metadata = json.loads((work/'training.json').read_bytes())
    if (groups != split(data) or metadata.pop('trainBlocks') != groups['train']
            or metadata['modelSHA256'] != sha256((work/'road.pt').read_bytes()).hexdigest()):
        raise ValueError('Stale split or model')
    for name, digest in json.loads((work/'photos.json').read_bytes()).items():
        if sha256((work/'photos'/name).read_bytes()).hexdigest() != digest:
            raise ValueError(f'Changed photo {name}')
    scene, index = frame(), motor_index()
    net = RoadNet()
    net.load_state_dict(torch.load(work/'road.pt', weights_only=True, map_location='cpu'))
    net.to(args.device).eval()
    paths = controls(scene, data['controls'], set(map(tuple, groups['calibrate'] + groups['test'])))
    fit, scores, hits = evaluate(index, net, work, groups['calibrate'], paths, args.device)
    bins = calibrate(scores, hits)
    test, scores, hits = evaluate(index, net, work, groups['test'], paths, args.device)
    test.update(validation(bins, scores, hits))
    print('Calibration', fit, 'Test', test, flush=True)
    metadata.update(calibration=fit, test=test, bins=bins, radius=RADIUS, step=STEP,
                    tiles={k: len(v) for k, v in groups.items()})
    strips(scene, net, work, groups['target'], data['roads'], args.device)
    (work/'inference.json').write_text(json.dumps(dict(metadata=metadata, roads=data['roads']), separators=(',', ':')))


if __name__ == '__main__':
    main()
