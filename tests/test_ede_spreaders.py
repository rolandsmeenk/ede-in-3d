"""Verify RWS map filtering and the optional /api/ede-traffic payload without network access."""

import json
import runpy
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

TOOLS = Path(__file__).resolve().parents[1] / 'tools'
sys.path.insert(0, str(TOOLS))
from ede_spreaders import read_spreaders, vehicles_at

STAMP = b'2026-12-30T16:20Z\n'
START = int(datetime(2026, 12, 30, 16, 20, tzinfo=timezone.utc).timestamp())


def truck(identifier, status='gritting', heading=279, position=(5.6639, 52.0136)):
    info = {'id': identifier, 'heading': heading, 'status': status}
    return {'type': 'Feature', 'geometry': {'type': 'Point', 'coordinates': position},
            'properties': {'id': identifier, 'properties': json.dumps(info)}}


def collection(*rows):
    return json.dumps({'type': 'FeatureCollection', 'features': rows}).encode()


class SpreaderTest(unittest.TestCase):
    def setUp(self):
        vehicles_at.cache_clear()
        self.addCleanup(vehicles_at.cache_clear)

    def test_only_unique_gritting_vehicles_inside_the_municipality(self):
        data = collection(
            truck('A12'), truck('A12'), truck('A30', heading=358, position=(5.6214, 52.0465)),
            truck('moving', 'driving'), truck('parked', 'stopped'), truck('other', 'unknown'),
            truck('outside polygon', position=(5.556, 52.023)), truck('outside bounds', position=(4, 51)),
            truck('bad heading', heading=None), truck('no fix', position=(None, 52.01)), None,
            {**truck('invalid'), 'properties': {'properties': '{'}},
        )
        with patch('ede_spreaders.fetch', side_effect=[STAMP, data, STAMP]) as fetch, patch('time.time', return_value=START + 180):
            report = read_spreaders()
            self.assertEqual(read_spreaders(), report)
            self.assertEqual([call.args[0] for call in fetch.call_args_list],
                             ['now.txt', 'timedContent/2026-12-30T16:20Z/trucks.json', 'now.txt'])
        self.assertEqual(report, {'observedAt': START * 1000, 'vehicles': [
            {'id': 'A12', 'x': -524.0, 'z': 3607.1, 'heading': 279},
            {'id': 'A30', 'x': -3433.7, 'z': -55.3, 'heading': 358},
        ]})

    def test_map_time_must_be_current_and_valid_before_fetching_trucks(self):
        for stamp, age in [(STAMP, -1), (STAMP, 600), (b'not a map time', 1)]:
            with patch('ede_spreaders.fetch', return_value=stamp) as fetch, patch('time.time', return_value=START + age):
                with self.assertRaises(ValueError):
                    read_spreaders()
                self.assertEqual(fetch.call_count, 1)

    def test_traffic_server_distinguishes_empty_from_missing_and_expires_cached_positions(self):
        feeds = runpy.run_path(str(TOOLS / 'serve-ede.py'))['LiveFeeds'](offline=True)
        self.assertNotIn('spreaders', feeds.snapshot())
        with patch('ede_spreaders.fetch', side_effect=[STAMP, collection(truck('idle', 'stopped'))]), \
                patch('time.time', return_value=START + 599):
            feeds.data['spreaders'] = read_spreaders()
            self.assertEqual(feeds.snapshot()['spreaders'], {'observedAt': START * 1000, 'vehicles': []})
        with patch('time.time', return_value=START + 600):
            self.assertNotIn('spreaders', feeds.snapshot())
