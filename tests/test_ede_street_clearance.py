from pathlib import Path
import math
import sys
from types import SimpleNamespace
import unittest

import shapely as geo

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
from ede_street_clearance import GAP, Site, clear_sites, furniture
from ede_tree_types import match, model, MUNICIPAL


class StreetCorrectionTest(unittest.TestCase):
    def setUp(self):
        self.road = geo.box(-10, -3, 10, 0)
        self.bounds = geo.box(-20, -20, 20, 20)

    def plan(self, sites, obstacles=()):
        return clear_sites(sites, geo.STRtree([self.road]), geo.STRtree(obstacles), self.bounds)

    def test_move_only_clipping_stems_and_reserve_destinations(self):
        sites = [Site('tree', 0, -.2, .2), Site('lamp', .1, -.25, .11),
                 Site('tree', 0, 3, .3), Site('lamp', 4, -.1, .11, True)]
        moved = self.plan(sites)
        self.assertEqual(self.plan(sites), moved)
        self.assertEqual(len(moved['tree']), 1)
        self.assertEqual(len(moved['lamp']), 1)
        a, b = moved['tree'][0][2:], moved['lamp'][0][2:]
        self.assertGreater(a[1], .2 + GAP)
        self.assertGreater(b[1], .11 + GAP)
        self.assertGreater(math.dist(a, b), .31 + GAP)
        self.assertLessEqual(math.dist(b, (.1, -.25)), 2)

    def test_hidden_if_trapped_instead_of_crossing_a_wall_or_leaving_the_map(self):
        post = Site('lamp', 0, -.3, .11)
        covered = geo.box(-10, .02, 10, .03)
        self.assertEqual(self.plan([post], [covered]), {'lamp': [[0, -.3]]})
        self.bounds = geo.box(-10, -10, 10, 0)
        self.assertEqual(self.plan([post]), {'lamp': [[0, -.3]]})

    def test_rotated_bench_accounts_for_the_end_of_the_seat(self):
        row = dict(id='b', type='bench', position=[1, .65], width=.56, length=1.8, angle=0)
        self.assertGreater(self.plan([furniture(row)])['bench'][0][-1], .9 + GAP)
        row['angle'] = math.pi / 2
        self.assertEqual(self.plan([furniture(row)]), {})

    def test_species_matching_requires_an_unambiguous_neighbour(self):
        self.assertEqual(model('Quercus rubra'), 'red-oak')
        self.assertEqual(model("Fagus sylvatica 'Atropunicea'"), 'copper-beech')
        self.assertIsNone(model('onbekend'))
        sites = [SimpleNamespace(rd=(x, 0), world=(x, 1), sources=MUNICIPAL) for x in (0, 3, 10, 15)]
        rows = [((1.45, 0), 'Tilia cordata'), ((9, 0), 'Pinus sylvestris'), ((12, 0), 'Betula nigra')]
        self.assertEqual(match(sites, rows, MUNICIPAL, 2.5), {(10, 1): 'scots-pine'})


if __name__ == '__main__':
    unittest.main()
