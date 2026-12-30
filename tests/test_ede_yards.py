import sys
import unittest
from pathlib import Path

from shapely import STRtree, LineString, box

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
from ede_yard_sources import baseline, reconcile, roof
from ede_yards import classify, group
from ede_yard_validation import decide, metrics, references


def sample(x, z, *, house=False, drive=None):
    return dict(poly=box(x, z, x+55, z+14), length=55, width=14, axis=0, area=770, plots=['plot'],
                entrance=drive, use='home' if house else None, kind='house' if house else 'yes', distance=15,
                road=30, silo=[], region='Binnenveld', name='', ambiguous=False)


class YardTests(unittest.TestCase):
    def test_interior_selection_and_parts(self):
        def row(key, left, part=False):
            return dict(id=key, ring=[left, 0, left+4, 0, left+4, 4, left, 4],
                        holes=[], part=part, kind='part' if part else 'yes', name='')
        totals, rows = baseline({'buildings': [row('a', -1), row('b', 9), row('c', 1, True)]}, box(0, 0, 10, 5))
        self.assertEqual(totals, {'part': 1, 'yes': 1})
        self.assertEqual(set(rows), {'a'})

    def test_many_to_many_never_activates(self):
        a, b = box(0, 0, 10, 10), box(10, 0, 20, 10)
        pair = {'a': (a, {}), 'b': (b, {})}
        rows = reconcile({'one': (a.union(b), 'yes', '')}, pair, [])
        self.assertEqual(len(rows), 2)
        self.assertTrue(all(d['ambiguous'] for d in rows.values()))
        reverse = reconcile({'one': (a, 'yes', ''), 'two': (b, 'yes', '')}, {'a': (a.union(b), {})}, [])
        self.assertEqual(len(reverse), 1)
        self.assertCountEqual(reverse['a']['osm'], ['one', 'two'])
        self.assertTrue(reverse['a']['ambiguous'])

    def test_road_or_ditch_splits_but_tile_seam_does_not(self):
        for blocked in (True, False):
            buildings = {'b': sample(500, 20), 'a': sample(500, 0)}
            for d in buildings.values():
                d['silo'] = ['registered']
            separators = STRtree([LineString([(450, 17), (600, 17)])] if blocked else [])
            yards = group(buildings, separators, {'registered': ('voedersilo', box(512, 16, 514, 17))})
            self.assertEqual(len(yards), 2 if blocked else 1)
            self.assertEqual(sum(len(y['objects']) for y in yards.values()), 1)
            self.assertIn('e-a', yards)

    def test_field_and_home_alone_are_insufficient(self):
        self.assertFalse(group({'a': sample(0, 0, house=True)}, STRtree([]), {}))
        a, b = sample(0, 0, drive='north'), sample(0, 25, drive='south')
        b['plots'] = ['south']
        self.assertFalse(group({'a': a, 'b': b}, STRtree([]), {}))

    def test_absent_heights_and_contradictions(self):
        self.assertIsNone(roof({'attributes': {}}, {})['pitch'])
        d = sample(0, 0)
        d.update(parallel=True, shared=True, kind='barn', use='home')
        role, _, _, against = classify(d, {'conflicts': []})
        self.assertEqual(role, 'woning')
        self.assertTrue(against)
        self.assertEqual(classify(sample(0, 0), None)[0], 'onbekend')

    def test_missing_source_or_conflict_keeps_rendering_unchanged(self):
        complete = dict(key='a', osm=['w1'], bag='a', yard='e-a', rule='stal', ambiguous=False,
                        use=None, score=90, against=[], photo='rgb', tile='city', pitch=20, top=8, silo=['s'])
        for absent in ('bag', 'osm', 'yard', 'tile', 'photo', 'pitch', 'top', 'silo'):
            d = {**complete, absent: [] if absent == 'osm' else None}
            decide(d, {}, {'stal': 75})
            self.assertEqual(d['review'], 'voorstel', absent)
        for conflict in [dict(ambiguous=True), dict(against=['hoge hal']), dict(use='home'), dict(score=74)]:
            d = {**complete, **conflict}
            decide(d, {}, {'stal': 75})
            self.assertEqual(d['review'], 'voorstel')
        decide(complete, {}, {'stal': 75})
        self.assertEqual(complete['review'], 'actief')

    def test_override_precedes_decision_and_validation_is_independent(self):
        d = dict(key='a', osm=['w1'], rule='stal', ambiguous=False, score=100, against=[])
        decide(d, {'w1': dict(reason='survey', **{'class': 'woning'})}, {'stal': 75})
        self.assertEqual((d['label'], d['review']), ('woning', 'handmatig'))
        rows = {'a': dict(region='Noord', osm=['w1'])}
        with self.assertRaises(ValueError):
            references(rows, [dict(camera=0, split='train', labels={'woning': ['w1']})])
        rows['a']['region'] = 'Ederveen'
        rows['b'] = dict(region='Ederveen', osm=['w2'])
        with self.assertRaises(ValueError):
            references(rows, [dict(camera=0, split=s, labels={'stal': [k]})
                              for s, k in [('train', 'w1'), ('test', 'w2')]])

    def test_matrix_has_true_rows_and_predictions_in_columns(self):
        m = metrics([('stal', 'stal'), ('stal', 'onbekend'), ('overig', 'stal')])
        self.assertEqual(m['scores']['stal']['f1'], .5)
        self.assertEqual(m['scores']['onbekend']['predicted'], 1)
        self.assertIsNone(m['scores']['kas']['precision'])
