"""Offline geometry regressions for the residential entrance evidence bake."""

import importlib.util
from pathlib import Path
import sys
import unittest

from shapely.geometry import box

TOOLS = Path(__file__).resolve().parents[1] / 'tools'
sys.path.insert(0, str(TOOLS))
spec = importlib.util.spec_from_file_location('residential_units', TOOLS / 'build-ede-residential-units.py')
baker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(baker)


def building(id_, kind, xmin, xmax):
    return {'id': id_, 'kind': kind, 'ring': [xmin, 0, xmax, 0, xmax, 8, xmin, 8], 'levels': 2, 'h': 7}


class EntranceEvidence(unittest.TestCase):
    def test_two_pands_on_one_osm_shell_and_shared_apartment(self):
        scene = {'buildings': [building('w1', 'semidetached_house', 0, 12), building('w2', 'apartments', 20, 32)]}
        units = {'u1': (['a'], {'woonfunctie'}, (3, 4)), 'u2': (['b'], {'woonfunctie'}, (9, 4)),
                 'u3': (['c'], {'woonfunctie'}, (23, 4)), 'u4': (['c'], {'woonfunctie'}, (29, 4))}
        pands = {'a': box(0, 0, 6, 8), 'b': box(6, 0, 12, 8), 'c': box(20, 0, 32, 8)}
        a, b, c = baker.bake(scene, '2026-11-08', units, pands)['pands']
        self.assertEqual([row[1] for row in (a, b, c)], ['w1', 'w1', 'w2'])
        self.assertTrue(a[2] and b[2])
        self.assertEqual((c[2], c[4], c[5]), ([], 2, 0))
        self.assertEqual([a[5], b[5]], [1, 1])

    def test_one_vbo_spanning_two_pands_has_one_owner(self):
        pands = {'a': box(0, 0, 5, 6), 'b': box(5, 0, 10, 6)}
        units = {'u1': (['a', 'b'], {'woonfunctie'}, (3, 2)), 'u2': (['b'], {'woonfunctie'}, (7, 2))}
        a, b = baker.bake({'buildings': []}, '2026-11-08', units, pands)['pands']
        self.assertEqual([u[0] for row in (a, b) for u in row[3]], ['u1', 'u2'])
        self.assertEqual((a[4], b[4], b[5]), (1, 2, 0))

    def test_distinct_cadastral_ground_parcels(self):
        def lot(identity, left, right):
            return [identity, [[left, -400, right, -400, right, 1200, left, 1200]]]
        footprint = box(0, 0, 12, 8)
        pair = [['a', 30, 40], ['b', 90, 40]]
        halves = [lot('land1', 0, 600), lot('land2', 600, 1200)]
        partitions = baker.ground_partitions(halves, footprint, pair)
        self.assertEqual(set(partitions), {'a', 'b'})
        self.assertEqual(max(partitions['a'][::2]), 60)
        self.assertEqual(min(partitions['b'][::2]), 60)
        self.assertFalse(baker.ground_partitions([lot('land1', 0, 1200)], footprint, pair))
        self.assertFalse(baker.ground_partitions(halves, footprint, [['a', 30, 40], ['b', 32, 30]]))
        self.assertFalse(baker.ground_partitions(
            [lot('tiny', 0, 100), lot('rest', 100, 1200)], footprint, [['a', 7, 40], ['b', 90, 40]]))

    def test_side_by_side_requires_independent_evidence(self):
        shell = building('w', 'terrace', 0, 12)
        residents = [['a', 30, 40], ['b', 90, 40]]
        self.assertTrue(baker.side_by_side(shell, residents, 2, True, 1))
        self.assertFalse(baker.side_by_side(shell, [residents[0], ['b', 31, 40]], 2, True, 1))
        self.assertFalse(baker.side_by_side(shell, residents, 2, False, 1))
        self.assertFalse(baker.side_by_side(building('w', 'house', 0, 12), residents, 2, True, 1))


if __name__ == '__main__':
    unittest.main()
