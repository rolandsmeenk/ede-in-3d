from hashlib import sha256
import json
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import numpy as np
from scipy.spatial import cKDTree

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
from ede_tree_ai import BUFFER, BLOCK, calibrator, evaluate, labelled, proposals, scores, spatial_folds
from ede_tree_photos import colour_features, groups, height_features
from ede_tree_registers import balanced, candidates, load, usable


class TreeModelTests(unittest.TestCase):
    def test_arnhem_download_preserves_source_bytes_and_reopens_offline(self):
        source = json.dumps(dict(crs=dict(properties=dict(name='urn:ogc:def:crs:EPSG::28992')),
                                 features=[dict(type='Feature')]), indent=2).encode()
        with tempfile.TemporaryDirectory() as folder, patch('ede_tree_registers.fetch', return_value=source) as get:
            rows, info = load(Path(folder), 'arnhem', True)
            self.assertEqual(info['sha256'], sha256(source).hexdigest())
            self.assertEqual(load(Path(folder), 'arnhem', False), (rows, info))
            get.assert_called_once()

    def test_utrecht_download_rejects_repeated_pages(self):
        pages = [dict(count=2), dict(spatialReference=dict(wkid=28992),
                                     features=[dict(attributes=dict(OBJECTID=1))] * 2)]
        with tempfile.TemporaryDirectory() as folder, patch('ede_tree_registers.fetch', side_effect=map(json.dumps, pages)):
            with self.assertRaisesRegex(ValueError, 'changed during download'):
                load(Path(folder), 'utrecht-park', True)
            self.assertFalse((Path(folder) / 'utrecht-park.json').exists())

    def test_external_points_use_latin_groups_year_and_cross_layer_spacing(self):
        def utrecht(x, name, year):
            return dict(geometry=dict(x=x, y=455000), attributes=dict(Wetenschap=name, plantjaar=year))

        layers = {
            'arnhem': ([dict(geometry=dict(coordinates=[191000, 444000]),
                             properties=dict(BOOMSOORT='Quercus rubra', PLANTJAAR='1984'))], {}),
            'utrecht-park': ([utrecht(130000, 'Fagus sylvatica', 1980), utrecht(130020, 'Acer sp.', 2025),
                              utrecht(130030, 'Betula pendula', None), utrecht(130040, 'Fagus sylvatica', 1990)], {}),
            'utrecht-bos': ([utrecht(130002, 'onbekend', 1980), utrecht(130065, 'Quercus   rubra', 2024)], {})
        }
        rows = candidates(layers, ['beech', 'red-oak'])
        self.assertEqual(rows.tolist(), [[191000, 444000, 1, 0], [130040, 455000, 0, 1], [130065, 455000, 1, 2]])

    def test_training_excludes_missing_crowns_and_balances_both_utrecht_layers_together(self):
        columns = ['valid_ahn', 'height', 'centre_density', 'summer_inner_green_share',
                   'summer_inner_contrast', 'spring_inner_nir']
        x = np.tile([1., 8., .5, .9, .4, 140.], (7, 1))
        np.fill_diagonal(x, 0)
        self.assertEqual(usable(x, columns).tolist(), [False] * 6 + [True])
        rows = np.array([(10*i, 1, 0, layer) for i in range(5) for layer in (0, 1, 2)])
        ids = balanced(rows, np.arange(len(rows)), 5)
        self.assertEqual(len(ids), 6)
        self.assertEqual(sum(rows[ids, 3] == 0), 3)
        np.testing.assert_array_equal(ids, balanced(rows, np.arange(len(rows)), 5))

    def test_mixed_votes_align_missing_local_species(self):
        models = {'ede': SimpleNamespace(classes_=np.array([0, 2]), predict_proba=lambda x: [[.1, .9]]),
                  'pooled': SimpleNamespace(classes_=np.arange(3), predict_proba=lambda x: [[.1, .7, .2]])}
        result = proposals(models, np.ones((1, 2)), 3)
        np.testing.assert_allclose(result['combined'], [[2, .55, .2]])

    def test_external_examples_never_reach_test_or_calibration(self):
        xy = np.array([[i * BLOCK + 100, j * 50] for i in range(10) for j in range(4)])
        columns = ['valid_ahn', 'height', 'summer_inner_contrast']
        x = np.tile([1., 9., .3], (len(xy), 1))
        y = np.arange(len(xy)) % 2
        extra = (np.array([[1., 50., .5]]), np.array([1]))
        fits = []

        def forest(samples, labels):
            fits.append(sum(samples[:, 1] == 50))
            return SimpleNamespace(classes_=np.arange(2), predict_proba=lambda a: np.tile([.6, .4], (len(a), 1)))

        with patch('ede_tree_ai.forest', side_effect=forest), patch('ede_tree_ai.calibrator', wraps=calibrator) as cal:
            results = evaluate(x, y, xy, ['a', 'b'], columns, extra)
        self.assertEqual(fits, [0, 1] * 20)
        for call in cal.call_args_list:
            self.assertIn(len(call.args[1]), [32, 40])
            self.assertEqual(sum(call.args[1]), len(call.args[1]) // 2)
        for _, _, stats in results.values():
            self.assertEqual(stats['all']['n'], len(xy))
            self.assertEqual(stats['perClass']['b']['trained'], 20)

    def test_spatial_blocks_do_not_leak_across_edges(self):
        points = np.array([(i * BLOCK + x, y) for i in range(-5, 6)
                           for x, y in ((2, 0), (BLOCK - 2, 0), (200, 30))])
        seen = []
        for train, test in spatial_folds(points, 5):
            seen.extend(test)
            self.assertTrue(set(points[train, 0] // BLOCK).isdisjoint(points[test, 0] // BLOCK))
            self.assertGreaterEqual(cKDTree(points[train]).query(points[test])[0].min(), BUFFER)
        self.assertEqual(sorted(seen), list(range(len(points))))

    def test_labels_key_only_on_original_coordinates(self):
        names, ids, y = labelled(np.array([[.4, 1, 0], [1, 2, 0], [-1, 1, 20]]),
                                {'oak': [2, 5], 'beech': [-5, 5]})
        self.assertEqual(names, ['beech', 'oak'])
        self.assertEqual(ids.tolist(), [2, 0])
        self.assertEqual(y.tolist(), [0, 1])
        with self.assertRaises(ValueError):
            labelled(np.array([[1, 1]]), {'oak': [5, 5], 'beech': [5, 5]})

    def test_rare_classes_and_bad_measurements_cannot_claim_high_confidence(self):
        v = np.array([[0, .9, .8]] * 65 + [[1, .2, .02]] * 30 + [[2, .98, .96]] * 3)
        y = np.array([0] * 95 + [2] * 3)
        cal = calibrator(v, y, 3)
        features = np.array([[1, 18, .4], [.2, 18, .4], [1, 1, .4], [1, 18, .02], [1, 18, .4]])
        result = scores(cal, v[[0, 0, 0, 0, -1]], features, ['valid_ahn', 'height', 'summer_inner_contrast'])
        self.assertGreaterEqual(result[0], 75)
        self.assertTrue((result[1:] <= 49).all())

    def test_feature_samples_ignore_nodata_and_keep_photo_sides_distinct(self):
        tiles = groups(np.array([[999.9, 1000], [1000, 1000], [1000, 1001]]))
        self.assertEqual([len(ids) for xy, ids in tiles], [1, 2])
        rows = cols = np.array([15])
        top = np.full((32, 32), 30, dtype=np.float32)
        top[15, 15] = np.finfo(np.float32).max
        h = height_features(np.full_like(top, 12), top, rows, cols)
        self.assertEqual(h['height'][0], 18)
        self.assertLess(h['valid_ahn'][0], 1)
        image = np.full((32, 32, 3), [160, 80, 90], dtype=np.uint8)
        f = colour_features(image, rows, cols, 's')
        self.assertAlmostEqual(float(f['s_inner_contrast'][0]), 80 / 248, places=5)
        self.assertEqual(f['s_outer_texture'][0], 0)


if __name__ == '__main__':
    unittest.main()
