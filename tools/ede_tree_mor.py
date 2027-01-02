"""Recover MOR links from the inputs used before adding municipal stems to EDT4."""
import argparse
import gzip
import json
import runpy
from collections import Counter, defaultdict
from copy import copy
from hashlib import sha256
from math import dist
from pathlib import Path

import shapely as geo

from ede_gis import Frame
from ede_map import ROOT, load_coverage_polygon, load_playable_scene, load_scene_metadata, read_packed
from ede_tree_expansion import BGT, MOR, SURVEYED, VUUR_MOR, get_points, match_rows
from ede_tree_types import model, pairs

LINKS = ROOT / 'tools/data/ede-mor-links.json.gz'
INVENTORY = ROOT / 'assets/ede-trees-expanded.bin'
PLACEMENTS = ROOT / 'tools/data/ede-geovisia-placements.json'
BUILD = runpy.run_path(str(ROOT / 'tools/build-ede-trees.py'))


def reviewed():
    return json.loads(PLACEMENTS.read_bytes())


def original(stems):
    """The reviewed additions form an append-only tail. Keep the existing inventory IDs stable."""
    positions = [(r['scene_x'], r['scene_z']) for r in reviewed()]
    if [t.world for t in stems[-len(positions):]] == positions:
        return stems[:-len(positions)]
    if {t.world for t in stems}.intersection(positions):
        raise ValueError('Partial or changed reviewed set, recheck placements')
    return stems


def original_positions(stems, frame, scene, pdok):
    # The core was already on the 20 cm grid when MOR was joined. Reconstruct the
    # unrounded coordinates only for the BGT and OSM expansion outside that core.
    core = {s.world for s in BUILD['unpack_baseline'](ROOT / 'assets/ede-trees.bin', frame)}
    def grid(p):
        return tuple(round(v * 5) / 5 for v in p)
    raw = defaultdict(list)
    for p, props, _ in BUILD['read_geojson'](pdok, 'Point'):
        if props['plus_type'] == 'boom' and props['status'] == 'bestaand':
            raw[grid(frame.rd_to_scene(*p))].append(p)
    osm = defaultdict(list)
    for t in scene['trees']:
        osm[grid((t['x'], t['z']))].append(frame.scene_to_rd(t['x'], t['z']))
    before, uncertain = [], set()
    for tree in stems:
        if not tree.sources & (BGT | SURVEYED | BUILD['MUNICIPAL'] | BUILD['OSM']):
            continue
        tree = copy(tree)
        if tree.world not in core:
            candidates = (raw if tree.sources & BGT else osm)[tree.world]
            if len(candidates) == 1:
                tree.rd = candidates[0]
            else:
                uncertain.add(tree.world)
        before.append(tree)
    return before, uncertain


def replay(stems, rows, frame, pdok, mor):
    scene = load_playable_scene()
    before, uncertain = original_positions(stems, frame, scene, pdok)
    polygon = load_coverage_polygon('playableBoundary')
    geo.prepare(polygon)
    records = sorted(r for r in get_points(json.loads(mor.read_bytes()), frame, scene['meta']['bounds'])
                     if geo.contains_xy(polygon, *r[2]))
    # Keep the manually confirmed De Vuurvogel pairing reserved as in the original import.
    reserved = next(t for t in before if t.sources & SURVEYED and dist(t.rd, VUUR_MOR) < 5.6)
    assignments, _ = match_rows(records, before, 2.5, lambda r, t: r[0] != 9775 and t is not reserved, review_gap=.3)
    owner = {records[i][0]: before[j].world for i, (j, _) in assignments.items()}
    coords = {identity: p for identity, p, _ in records}
    # Re-evaluate uniqueness in both directions, including all competing MOR points.
    exact = {records[i][0]: t.world for t, i, _ in pairs(before, [r[1] for r in records], MOR, 2.5)}
    points = [r['geom']['coordinates'] for r in rows]
    known = {(a / 5, b / 5): key for key, flat in read_packed('tools/data/ede-tree-types-base.json.gz')['groups'].items()
             for a, b in zip(flat[::2], flat[1::2])}
    positions = {t.world: k for k, t in enumerate(stems)}
    for t, i, offset in pairs(stems, points, MOR, 2.5):
        if offset <= .75 or not t.sources & MOR:
            continue
        row = rows[i]
        identity, name = row['id'], (row['soortnaam'] or '').strip()
        label = model(name)
        old = known.get(t.world)
        if identity not in coords or dist(coords[identity], points[i]) >= .02:
            decision = 'afwijkend MOR-punt'
        elif t.world in uncertain:
            decision = 'onzekere bronpositie'
        elif owner.get(identity) != t.world:
            decision = 'andere of ontbrekende toewijzing'
        elif exact.get(identity) != t.world:
            decision = 'onvoldoende marge'
        elif not name:
            decision = 'geen soortnaam'
        elif ((old and old != label) or
              (t.species != 255 and BUILD['classify'](name) not in (255, t.species))):
            decision = 'afwijkende soort'
        elif old:
            decision = 'bevestigd'
        elif label:
            decision = 'toegevoegd'
        else:
            decision = 'geen profiel'
        yield [identity, positions[t.world], round(offset, 4), decision]


def build(cache):
    from ede_geovisia import snapshot
    rows, info = snapshot(cache / 'geovisia-2026-12-30')
    frame = Frame(load_scene_metadata()['lonLatAffine'])
    stems = original(BUILD['unpack_baseline'](INVENTORY, frame))
    pdok = cache / 'mor-replay/pdok.geojson'
    mor = cache / 'mor-compare-2026-12-30.geojson'
    audit = list(replay(stems, rows, frame, pdok, mor))
    counts = Counter(r[3] for r in audit)
    print('MOR', len(audit), counts)
    data = dict(source=info['sha256'], inventory=sha256(BUILD['pack'](stems, preserve_order=True)).hexdigest(),
                bgt=sha256(pdok.read_bytes()).hexdigest(), mor=sha256(mor.read_bytes()).hexdigest(),
                decisions=audit)
    LINKS.write_bytes(gzip.compress(json.dumps(data, separators=(',', ':')).encode(), mtime=0))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    build(parser.parse_args().cache)
