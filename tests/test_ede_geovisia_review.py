import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
from ede_geovisia_review import covers, decide, verify


class ReviewTests(unittest.TestCase):
    def setUp(self):
        self.f = dict(handmatig=False, oude_reden='OSM vehicle surface', afstand_top=1, hoogte_top=6,
                      dekking=.6, afname=.7, grid_ruimte=1, kroon_overlap=False, grid_buur=False,
                      top_vrij=5, bgt_weg=1.1, op_grid_weg=1, voorwerp=7, op_grid_vrij=7, bgt_aantal=1)

    def test_require_unique_bgt_and_respect_previous_holds(self):
        self.assertEqual(decide(self.f, True, None), 'kandidaat')
        for n in (0, 2):
            self.assertEqual(decide(dict(self.f, bgt_aantal=n), True, 1980), 'controle')
        self.assertEqual(decide(dict(self.f, handmatig=True), True, 1980), 'handmatig')
        self.assertEqual(decide(dict(self.f, oude_reden='water'), True, 1980), 'herzien')

    def test_no_evidence_or_recent_planting(self):
        self.assertEqual(decide(self.f, False, 1980), 'beeld')
        self.assertEqual(decide(self.f, True, 2025), 'beeld')
        for key, v in [('hoogte_top', 2.9), ('afstand_top', 2.6), ('dekking', .2), ('afname', .49)]:
            self.assertEqual(decide({**self.f, key: v}, True, 1980), 'beeld')

    def test_check_packed_position_and_crown_ownership(self):
        for key, v in [('op_grid_weg', .99), ('grid_buur', True), ('top_vrij', 3.5),
                       ('grid_ruimte', .5), ('kroon_overlap', True), ('op_grid_vrij', .8)]:
            self.assertEqual(decide({**self.f, key: v}, True, 1980), 'ruimte')

    def test_wide_crown_beyond_nearest_tree_still_blocks(self):
        occupied = np.array([[5.5, 0], [8, 0]])
        blocked = covers(occupied, np.array([3, 16]), np.array([[0., 0.], [-10., 0.]]))
        self.assertEqual(blocked.tolist(), [True, False])

    def test_reject_shared_evidence_and_grid_collisions(self):
        a = dict(scene_x=0, scene_z=0, bgt_id='a', top_x=1, top_y=2)
        b = dict(scene_x=7, scene_z=0, bgt_id='b', top_x=6, top_y=2)
        verify([a, b])
        for bad in [dict(b, bgt_id='a'), dict(b, top_x=1), dict(b, scene_x=5)]:
            with self.assertRaises(ValueError):
                verify([a, bad])


if __name__ == '__main__':
    unittest.main()
