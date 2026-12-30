"""Synthetic controls for the AHN6 tree bake, independent of the download cache."""
from pathlib import Path
import runpy
import struct
import sys
import unittest
from types import SimpleNamespace

import numpy as np
from scipy.spatial import cKDTree
import shapely as geo

TOOLS = Path(__file__).resolve().parents[1] / 'tools'
sys.path.insert(0, str(TOOLS))
from ede_lidar import grid, sheets
from ede_gis import Frame
from ede_map import load_scene_metadata

bake = runpy.run_path(str(TOOLS / 'build-ede-lidar-trees.py'))
PAD = bake['PAD']


class LidarTest(unittest.TestCase):
    def test_sheets_include_only_municipality_intersections(self):
        frame = Frame(load_scene_metadata()['lonLatAffine'])
        cells = sheets(frame)
        self.assertEqual(len(set(cells)), 372)
        self.assertIn((174000, 450000), cells)
        self.assertNotIn((154000, 450000), cells)

    def test_classification_height_and_return_evidence(self):
        # A tree, two ground returns, a roof, a cable and a low shrub share a square metre.
        points = SimpleNamespace(
            x=np.full(8, 173001.5), y=np.full(8, 450004.5),
            z=np.array([35, 14, 16, 44, 44, 44, 49, 17.1]),
            classification=[1, 2, 2, 6, 6, 6, 14, 1],
            return_number=[1] * 8, number_of_returns=[2] * 8)
        result = grid(points, 173000, 450000)
        self.assertEqual(result['top'][4, 1], 2000)
        self.assertEqual(result['multi'].sum(), 1)
        self.assertTrue(result['roof'][4, 1])
        with self.assertRaises(ValueError):
            grid(points, 174000, 450000)

    def test_crown_at_seam_has_one_owner_and_rejects_roofs_and_single_returns(self):
        found = []
        for origin in [0, 60]:
            y, x = np.indices((60 + PAD * 2,) * 2) - PAD
            dx = x + origin - 60
            top = np.maximum(0, 1820 - 35 * (dx ** 2 + (y - 30) ** 2))
            multi = (top > 0).astype(np.uint8)
            empty = np.zeros_like(multi, dtype=bool)
            for c, r, h, width in bake['crowns'](top, multi, empty):
                found.append((c - PAD + origin, r - PAD, round(h, 1)))
                self.assertGreater(width, 3)
                self.assertLess(width, 15)
            self.assertEqual(len(bake['crowns'](top, empty, empty)), 0)
            self.assertEqual(len(bake['crowns'](top, multi, ~empty)), 0)
        np.testing.assert_allclose(found, [(60, 30, 18.2)], atol=0.01)

    def test_competing_tops_keep_tallest_and_distinct_neighbours(self):
        peaks = np.array([[999.5, 1, 12, 4], [1000.5, 1, 18, 8], [1007, 1, 14, 6]])
        kept = bake['separate'](peaks)
        np.testing.assert_array_equal(kept[:, 0], [1000.5, 1007])

    def test_preserve_known_dimensions_and_require_mutual_match(self):
        stems = cKDTree([(0, 0), (10, 0), (20, 0), (30, 0)])
        inventory = [SimpleNamespace(world=p, height=h, sources=source, crown_width=0)
                     for p, h, source in zip(stems.data, [0, 12, 0, 0], [1, 1, 8, 1])]
        trees = np.array([[1.0, 0, 11, 6], [0.2, 0, 12, 8], [10, 0, 16, 7],
                          [20.1, 0, 13, 5], [33, 0, 6, 4]])
        result = bake['measurements'](trees, stems, inventory)
        self.assertEqual(struct.unpack('<iiBB', result), (0, 0, 60, 80))

    def test_filter_mapped_trees_obstacles_and_boundary(self):
        trees = np.array([[0, 0, 12, 5], [10, 0, 12, 5], [20, 0, 12, 5], [50000, 0, 12, 5]])
        zones = geo.STRtree([geo.box(10.3, -1, 11, 1)])
        stems = cKDTree([(1, 1)])
        counts = bake['Counter']()
        kept = bake['keep_clear'](trees, stems, zones, counts)
        self.assertEqual(counts, {'inside': 3, 'nearInventory': 1, 'obstructed': 1})
        np.testing.assert_array_equal(kept[:, 0], [20])

    def test_negative_scene_tile_and_quantisation(self):
        raw = bake['pack'](np.array([[-0.1, -512, 16.4, 8.5]]), -1, -1)
        self.assertEqual(struct.unpack('<4shhIHHBB', raw), (b'ELT1', -1, -1, 1, 5119, 0, 82, 85))


if __name__ == '__main__':
    unittest.main()
