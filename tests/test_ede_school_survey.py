from copy import deepcopy
from pathlib import Path
from runpy import run_path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
try:
    importer = run_path(str(ROOT / 'tools/build-ede-school-survey.py'))
finally:
    sys.path.pop(0)
preserve_order = importer['preserve_order']


def renumber(record):
    def rotate(ring):
        return ring[1:] + ring[:1]

    def reorder(rings):
        return [rotate(rings[0]), *map(rotate, reversed(rings[1:]))]

    n = len(record['points'])
    return {
        **record,
        'outline': reorder(record['outline']),
        'points': record['points'][::-1],
        'faces': [[kind, *[[n - 1 - i for i in ring] for ring in reorder(rings)]]
                  for kind, *rings in reversed(record['faces'])],
    }


class SchoolSurveyTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.surveys = importer['reference_surveys']((ROOT / 'js/ede-school-survey.js').read_text())

    def test_renumbering_preserves_every_school_and_its_facade_indices(self):
        for key, buildings in self.surveys.items():
            for record in buildings:
                with self.subTest(school=key):
                    incoming = renumber(record)
                    self.assertNotEqual(incoming, record)
                    self.assertEqual(preserve_order(incoming, record, key), record)

    def test_pdok_entrance_walls(self):
        for key, index, corner in [('dulon-college', 202, [-644.04, -7.09, 2751.8]),
                                   ('het-streek-lyceum', 103, [-732.98, -7.51, 2493.17])]:
            record = self.surveys[key][0]
            kind, outer, *_ = record['faces'][index]
            self.assertEqual(kind, 0)
            self.assertIn(corner, [record['points'][i] for i in outer])

    def test_rejects_changed_geometry_and_surface_semantics(self):
        reference = self.surveys['dulon-college'][0]
        for change in ('height', 'winding', 'kind', 'duplicate', 'missing', 'hole', 'ground'):
            with self.subTest(change=change):
                record = deepcopy(reference)
                main = record['faces'][202]
                if change == 'height':
                    record['points'][main[1][0]][1] += 0.01
                elif change == 'winding':
                    main[1].reverse()
                elif change == 'kind':
                    main[0] = 1
                elif change == 'duplicate':
                    record['faces'].append(main)
                elif change == 'missing':
                    record['faces'].pop(202)
                elif change == 'hole':
                    record['outline'].pop()
                elif change == 'ground':
                    record['ground'] += 0.01
                with self.assertRaisesRegex(ValueError, 'dulon-college:'):
                    preserve_order(record, reference, 'dulon-college')

    def test_keeps_new_materials_when_order_changes(self):
        reference = self.surveys['het-streek-lyceum'][0]
        incoming = {**renumber(reference), 'roofColor': 123}
        self.assertEqual(preserve_order(incoming, reference, 'lyceum'), {**reference, 'roofColor': 123})


if __name__ == '__main__':
    unittest.main()
