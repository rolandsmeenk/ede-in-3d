from pathlib import Path
import runpy
import sys
import unittest

from shapely import box

TOOLS = Path(__file__).resolve().parents[1] / 'tools'
sys.path.insert(0, str(TOOLS))
housing = runpy.run_path(str(TOOLS / 'build-ede-housing-profiles.py'))
sys.path.pop(0)


class HousingProfiles(unittest.TestCase):
    def test_building_links_require_a_shared_wall(self):
        plans = [box(0, 0, 5, 10), box(5.04, 0, 10, 10), box(10, 0, 15, 10),
                 box(15, 10, 20, 20), box(0, 0, 5, 10).buffer(-.2), None]
        links = housing['neighbours'](plans)
        self.assertEqual(list(housing['components'](links)), [[0, 1, 2], [3], [4], [5]])
        keys = ['period1', 'period1', 'period2', 'period2', 'period2', 'period2']
        self.assertEqual(list(housing['components'](links, keys)), [[0, 1], [2], [3], [4], [5]])

    def test_shape_and_residential_access(self):
        classify = housing['typology']
        self.assertEqual([classify('house', 1, True, 2, n, True) for n in range(1, 5)],
                         ['detached', 'pair', 'row', 'row'])
        self.assertEqual(classify('yes', 4, True, 2, 1, True), 'row')
        self.assertEqual(classify('yes', 4, False, 4, 1, True), 'apartment')
        self.assertEqual(classify('apartments', 10, False, 5, 3, True), 'flat')
        self.assertEqual(classify('farm', 1, True, 2, 2, True), 'farm')

    def test_period_boundaries_and_small_outlines(self):
        self.assertEqual([housing['period'](year) for year in (1919, 1920, 1944, 1945, 2014, 2015)],
                         [0, 1, 1, 2, 6, 7])
        self.assertEqual(housing['bay_width'](box(0, 0, 5.1, 10), 'row'), 255)
        self.assertEqual(housing['bay_width'](box(0, 0, 2, 10), 'row'), 0)
        self.assertEqual(housing['bay_width'](box(0, 0, 6, 10), 'flat'), 0)
