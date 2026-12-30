"""Train a small road-surface U-Net on local BGT masks. No OSM or BGT channel at inference."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import re

import numpy as np
import shapely
import torch
from torch import nn
from torch.nn import functional as F

from ede_lane_photos import frame, image, to_rd, SIDE, SIZE, STEP, PAD, SEED
from ede_map import read_packed

# Same ground-level functions as indexPathPaving(..., true).
MOTOR = re.compile(r'^(rijbaan |verbindingsweg$|ov-baan$|overweg$|verkeersdrempel$|woonerf$)')
PACKS = ('road-surfaces', 'corridor-paving', 'north-paving', 'fringe-paving', 'terrain-paving')
INSET = int(2 * PAD / STEP)  # Keep the WMS border AND an inner buffer out of training.


def motor_index():
    scene = frame()
    polygons = []
    for pack in PACKS:
        for surface in read_packed(f'assets/ede-{pack}.json.gz')['surfaces']:
            if surface.get('layer') or not MOTOR.match(surface['function']):
                continue
            for rings in surface['polygons']:
                outer, *holes = [to_rd(scene, np.asarray(ring).reshape(-1, 2)) for ring in rings]
                polygons.append(shapely.Polygon(outer, holes))
    return shapely.STRtree(polygons)


def mask(index, tile):
    x, y = tile
    xmin, ymax = x - PAD, y + SIDE + PAD
    extent = shapely.box(xmin, y - PAD, x + SIDE + PAD, ymax)
    labels = np.zeros((SIZE, SIZE), np.uint8)
    for polygon in index.geometries.take(index.query(extent)):
        left, bottom, right, top = polygon.bounds
        u = slice(max(0, int((left-xmin)/STEP)), min(SIZE, int((right-xmin)/STEP)+1))
        v = slice(max(0, int((ymax-top)/STEP)), min(SIZE, int((ymax-bottom)/STEP)+1))
        east = xmin + (np.arange(u.start, u.stop) + .5)*STEP
        north = ymax - (np.arange(v.start, v.stop) + .5)*STEP
        labels[v, u] |= shapely.contains_xy(polygon, east, north[:, None])
    return labels


def conv(a, b):
    return nn.Sequential(nn.Conv2d(a, b, 3, padding=1, bias=False), nn.BatchNorm2d(b), nn.ReLU(),
                         nn.Conv2d(b, b, 3, padding=1, bias=False), nn.BatchNorm2d(b), nn.ReLU())


class RoadNet(nn.Module):
    def __init__(self):
        super().__init__()
        self.down = nn.ModuleList([conv(4, 16), conv(16, 24), conv(24, 40), conv(40, 64)])
        self.middle = conv(64, 96)
        self.up = nn.ModuleList([conv(160, 64), conv(104, 40), conv(64, 24), conv(40, 16)])
        self.out = nn.Conv2d(16, 1, 1)

    def forward(self, x):
        skip = []
        for block in self.down:
            x = block(x)
            skip.append(x)
            x = F.max_pool2d(x, 2)
        x = self.middle(x)
        for block in self.up:
            x = block(torch.cat((F.interpolate(x, scale_factor=2), skip.pop()), dim=1))
        return self.out(x)[:, 0]


def example(rng, tiles, side=160):
    data, centres = tiles[rng.integers(len(tiles))]
    # Sample off-centre chips. Never give the network the path coordinates.
    if rng.random() < .25:
        # Also show the network yards, roofs and isolated paths away from cars.
        v, u = rng.integers(INSET, SIZE-INSET-side+1, size=2)
    else:
        centre = centres[rng.integers(len(centres))] + rng.integers(-side//3, side//3, size=2)
        v, u = np.clip(centre - side//2, INSET, SIZE-INSET-side)
    patch = np.rot90(data[v:v+side, u:u+side], rng.integers(4))
    return patch if rng.random() < .5 else patch[::-1]


def train(work, groups, device, steps):
    rng = np.random.default_rng(SEED)
    torch.manual_seed(SEED)
    index = motor_index()
    tiles = []
    for tile in groups['train']:
        y = mask(index, tile)
        pts = np.argwhere(y[INSET:-INSET:4, INSET:-INSET:4]) * 4 + INSET
        if not len(pts):
            raise ValueError(f'No training labels at {tile}')
        tiles.append((np.dstack((image(work/'photos', tile), y)), pts))
    print(len(tiles), 'training blocks ready', flush=True)
    net = RoadNet().to(device)
    opt = torch.optim.AdamW(net.parameters(), lr=.002)
    schedule = torch.optim.lr_scheduler.OneCycleLR(opt, .002, steps, pct_start=.08)
    for i in range(steps):
        batch = np.stack([example(rng, tiles) for _ in range(12)])
        inputs = batch[:, :, :, :4].astype(np.float32)/64 - 1.8
        inputs *= rng.uniform(.86, 1.14, size=(len(batch), 1, 1, 1))
        inputs += rng.normal(0, .13, size=(len(batch), 1, 1, 4))
        x = torch.from_numpy(inputs).permute(0, 3, 1, 2).to(device)
        y = torch.from_numpy(batch[:, :, :, 4].copy()).float().to(device)
        opt.zero_grad(set_to_none=True)
        logits = net(x)
        p = logits.sigmoid()
        dice = 2 * (p*y).sum() / (p.sum() + y.sum() + 1e-6)
        loss = F.binary_cross_entropy_with_logits(logits, y) + .5 * (1-dice)
        loss.backward()
        opt.step()
        schedule.step()
        if (i+1) % 100 == 0 or i in (0, steps-1):
            print(i+1, 'loss', round(loss.item(), 4), 'soft Dice', round(dice.item(), 4), flush=True)
    torch.save(net.cpu().state_dict(), work/'road.pt')
    metadata = dict(steps=steps, seed=SEED, device=str(device), torch=str(torch.__version__),
                    modelSHA256=sha256((work/'road.pt').read_bytes()).hexdigest(),
                    trainBlocks=groups['train'])
    (work/'training.json').write_text(json.dumps(metadata, indent=2))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('work', type=Path)
    parser.add_argument('--steps', type=int, default=3600)
    parser.add_argument('--device', default='mps' if torch.backends.mps.is_available() else 'cpu')
    args = parser.parse_args()
    groups = json.loads((args.work/'blocks.json').read_bytes())
    all_tiles = [tuple(tile) for g in groups.values() for tile in g]
    if len(all_tiles) != len(set(all_tiles)):
        raise ValueError('Overlapping spatial splits')
    train(args.work, groups, args.device, args.steps)


if __name__ == '__main__':
    main()
