"""Spatial alignment, leakage and calibration checks for the aerial lane bake."""
import sys
import unittest
from pathlib import Path

import numpy as np
import shapely

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
from ede_lane_photos import PAD, SIZE, STEP, SIDE
from train_ede_lane_ai import mask, INSET
from score_ede_lane_ai import calibrate, pixels, interpolate, validation


class RoadPhotos(unittest.TestCase):
    def test_mask_and_rd_centres_preserve_holes(self):
        polygon = shapely.Polygon([(10, 20), (20, 20), (20, 30), (10, 30)],
                                  [[(14, 24), (16, 24), (16, 26), (14, 26)]])
        data = mask(shapely.STRtree([polygon]), (0, 0))
        self.assertEqual(int(data.sum()), (100-4) / STEP**2)
        rd = np.array([[10.125, 29.875], [15.125, 25.125], [20.125, 25.125]])
        self.assertEqual(interpolate(data, pixels(rd, (0, 0)), 0).tolist(), [1, 0, 0])
        self.assertEqual(pixels(np.array([[-PAD+STEP/2, SIDE+PAD-STEP/2]]), (0, 0)).ravel().tolist(), [0, 0])

    def test_training_pixels_do_not_overlap_adjacent_target_photos(self):
        self.assertGreaterEqual(INSET*STEP-PAD, PAD)
        self.assertLessEqual((SIZE-INSET)*STEP-PAD, SIDE-PAD)

    def test_calibration_pools_inversions_and_covers_all_probabilities(self):
        scores = np.repeat([0., .3, .7, .99], 100)
        hits = np.repeat([False, True, False, True], 100)
        bins = calibrate(scores, hits)
        self.assertEqual([b['score'] for b in bins], [0, .5, 1])
        self.assertEqual(bins[-1]['through'], 1)
        self.assertEqual(sum(b['count'] for b in bins), 400)
        self.assertAlmostEqual(validation(bins, scores, hits)['brier'], .125)


if __name__ == '__main__':
    unittest.main()
