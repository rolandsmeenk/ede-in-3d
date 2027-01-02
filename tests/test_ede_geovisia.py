import json
from hashlib import sha256
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs

import numpy as np
import shapely as geo

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
import ede_geovisia as gv
import ede_tree_ai as ai
from ede_tree_types import SURVEYED, pairs


def row(i, x, latin='Quercus robur'):
    return dict(id=i, featureid=f'geov_imbor_boom.{i}', geom=dict(type='Point', coordinates=[x, 20]),
                soortnaam=latin, soortnaam_ned=None, jaarvanaanleg=1995, stamdiameterklasse='Niet te beoordelen')


def response(rows):
    return dict(data=rows, recordsFiltered=len(rows), recordsTotal=len(rows), bboxprojection='EPSG:28992')


def tree(x, flag=0):
    return SimpleNamespace(rd=(x, 20), world=(x, 0), sources=flag)


class GeoVisiaTests(unittest.TestCase):
    def test_second_check_excludes_bad_mor_crowns_and_keeps_confirmations_in_baseline(self):
        meta = dict(source=dict(snapshot='.'), mor=[[10, 5, 0, 1, 'toegevoegd'], [11, 10, 0, 2, 'bevestigd']],
                    placed=[[12, 15, 0, 'BGT']])
        eligible = np.ones(3, dtype=bool)
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / 'koppelingen.csv').write_text('geovisia_id,rd_x,rd_y\n10,174000,450000\n')
            with patch.object(ai, 'extract', return_value=([], None)), patch.object(ai, 'usable', return_value=np.array([False])):
                previous, stats = ai.mor_references(Path(tmp), meta, np.array([[1, 0], [2, 0], [3, 0]]), eligible)
        self.assertEqual(eligible.tolist(), [False, True, True])
        self.assertEqual(previous.tolist(), [False, True, False])
        self.assertEqual(stats, dict(mor=0, placed=1, failedSecondCheck=1))

    def test_relative_features_use_only_the_same_row_and_work_in_single_record_batches(self):
        columns = json.loads((ai.ASSETS / 'ede-tree-ai/report.json').read_bytes())['source']['columns']
        x = np.arange(2 * len(columns)).reshape(2, -1).astype(float)
        values, names = ai.crown_features(x, columns)
        self.assertEqual(len(set(names)), len(columns) + 30)
        np.testing.assert_array_equal(values[:, :len(columns)], x)
        np.testing.assert_array_equal(values[1:], ai.crown_features(x[1:], columns)[0])

    def test_overlap_counts_and_rd_extent(self):
        form = parse_qs(gv.query(0, 0, 2000))
        self.assertEqual(form['geometry[coord][0]'], ['-1'])
        self.assertEqual(form['geometry[coord][4]'], ['2001'])
        edge = row(1, 2000)
        for x in (0, 2000):
            self.assertEqual(gv.validate(response([edge]), x, 0, 2000), [edge])
        for bad in (dict(response([edge]), recordsFiltered=2), response([edge, edge]),
                    dict(response([edge]), bboxprojection='EPSG:4326'), response([row(2, 2002)])):
            with self.assertRaises(ValueError):
                gv.validate(bad, 0, 0, 2000)

    def test_clip_after_dedup_and_reject_changed_id(self):
        area = geo.box(0, 0, 2000, 2000)
        a, b = row(1, 2000), row(2, 2000.5)
        self.assertEqual(gv.merge([[a, b], [a]], area), ([a], 2))
        with self.assertRaises(ValueError):
            gv.merge([[a], [row(1, 1999)]], area)

    def test_split_incomplete_tile_and_replay_offline(self):
        partial = dict(response([]), recordsFiltered=1)
        batches = [partial, response([row(1, 10)]), response([]), response([]), response([])]
        with tempfile.TemporaryDirectory() as folder, patch.object(gv.time, 'sleep'), patch.object(
                gv.subprocess, 'check_output', side_effect=[json.dumps(d).encode() for d in batches]) as curl:
            tile = (0, 0, 1000)
            rows = gv.fetch(Path(folder), tile, True)
            self.assertEqual(rows, [[row(1, 10)], [], [], []])
            self.assertEqual(gv.fetch(Path(folder), tile, False), rows)
            self.assertEqual(curl.call_count, 5)

    def test_distance_and_ambiguity_apply_both_ways(self):
        for sites, points in (([tree(0)], [(0.8, 20)]), ([tree(0), tree(1)], [(.4, 20)]),
                              ([tree(0)], [(.1, 20), (.3, 20)]), ([tree(0, SURVEYED)], [(0, 20)])):
            self.assertEqual(list(pairs(sites, points, 0, .75)), [])
        self.assertEqual(len(list(pairs([tree(0)], [(.75, 20)], 0, .75))), 1)

    def test_earlier_groups_and_unknown_species(self):
        rows = [row(1, 0), row(2, 10), row(3, 20), row(4, 30, 'Ginkgo biloba'), row(5, 40, None)]
        result, audit = gv.enrich([tree(10*i) for i in range(5)], rows, {'beech': [0, 0], 'oak': [50, 0]}, {})
        self.assertEqual(result['groups'], {'beech': [0, 0], 'oak': [50, 0, 100, 0]})
        meta = result['geovisia']
        self.assertEqual(meta['conflicts'], [0, 0])
        self.assertEqual(meta['classes'], [None])
        self.assertEqual(len(meta['rows']), 15)
        self.assertEqual(audit[1], ('inventory/0', 0, 'afwijkend', 'beech', 'beech'))
        self.assertEqual(audit[3], ('inventory/2', 0, 'toegevoegd', None, 'oak'))
        for key in ('added', 'confirmed', 'conflicts', 'noProfile', 'unnamed'):
            self.assertEqual(meta['source'][key], 1)

    def test_training_exclusions_and_final_threshold(self):
        base = ai.ASSETS.parent / 'tools/data/ede-tree-types-base.json.gz'
        meta = dict(rows=[5, 0, 0, 2025, 0, 10, 0, 0, 0, 0, 15, 0, 0, 2000, 0], conflicts=[0, 0],
                    source={'baseSha256': sha256(base.read_bytes()).hexdigest()})
        xy = np.array([[x, 0] for x in range(5)])
        with patch.object(ai, 'read_packed', return_value={'groups': {'oak': [0, 0]}}), patch.object(
                ai, 'usable', return_value=np.array([True, True, True, True, False])):
            old, eligible = ai.reference_masks({'geovisia': meta}, xy, None, None)
        self.assertEqual(old.tolist(), [True, False, False, False, False])
        self.assertEqual(eligible.tolist(), [False, False, True, True, False])
        metrics = dict(perClass={i: dict(accepted=dict(n=n, correct=c))
                                 for i, (n, c) in enumerate([(24, 24), (25, 18), (28, 21), (28, 28)])})
        allowed = ai.deployment_mask(np.array([True, True, True, False]), metrics, range(4))
        self.assertEqual(allowed.tolist(), [False, False, True, False])


if __name__ == '__main__':
    unittest.main()
