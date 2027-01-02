"""Read active salt spreaders inside Ede from Rijkswaterstaat's public Strooikaart."""

import json
import subprocess
import sys
import time
from datetime import datetime, timezone
from functools import lru_cache
from urllib.request import Request, urlopen

from ede_live_buses import ROOT, inside_boundary, local_map
from ede_scene import SceneAffine

MAP_CACHE = 'https://rijkswaterstaatstrooit.nl/map-cache/'
MAX_AGE_MS = 10 * 60 * 1000  # Two five-minute map intervals.


def fetch(path, limit):
    if sys.platform == 'darwin':
        # Use the system trust store. Homebrew OpenSSL can lack the RWS intermediate.
        try:
            body = subprocess.run([
                '/usr/bin/curl', '-q', '--fail', '--silent', '--max-time', '8', '--max-filesize', str(limit),
                '--user-agent', 'Ede-in-3D', MAP_CACHE + path,
            ], check=True, stdout=subprocess.PIPE, timeout=10).stdout
        except subprocess.SubprocessError as error:
            raise OSError('Strooikaart request failed') from error
    else:
        request = Request(MAP_CACHE + path, headers={'User-Agent': 'Ede-in-3D'})
        with urlopen(request, timeout=8) as response:
            body = response.read(limit + 1)
    if len(body) > limit:
        raise ValueError('Strooikaart response exceeds size limit')
    return body


def active_spreaders(data, frame, coverage):
    if not isinstance(data, dict) or data.get('type') != 'FeatureCollection' or not isinstance(data.get('features'), list):
        raise ValueError('Invalid Strooikaart vehicle collection')
    west, north, east, south = coverage['bounds']
    vehicles = {}
    for feature in data['features']:
        try:
            point = feature['geometry']
            if point['type'] != 'Point':
                continue
            lon, lat = point['coordinates']
            if type(lon) not in (int, float) or type(lat) not in (int, float):
                continue
            x, z = frame.lon_lat_to_scene(lon, lat)
            if not (west <= x <= east and north <= z <= south):
                continue
            info = json.loads(feature['properties']['properties'])
            if info['status'] != 'gritting':
                continue
            identifier, heading = info['id'], info['heading']
        except (KeyError, TypeError, ValueError):
            continue
        if not isinstance(identifier, str) or not identifier or type(heading) not in (int, float) or not 0 <= heading <= 360:
            continue
        if inside_boundary(x, z, coverage['playableBoundary']):
            vehicles[identifier] = {'id': identifier, 'x': round(x, 1), 'z': round(z, 1), 'heading': heading}
    return list(vehicles.values())


@lru_cache(maxsize=1)
def vehicles_at(stamp):
    data = json.loads(fetch(f'timedContent/{stamp}/trucks.json', 2 * 1024 * 1024))
    coverage = json.loads((ROOT / 'assets/ede-coverage-v1.json').read_text(encoding='utf-8'))
    return active_spreaders(data, SceneAffine(local_map()[1]), coverage)


def read_spreaders():
    stamp = fetch('now.txt', 64).decode('ascii').strip()
    observed = datetime.strptime(stamp, '%Y-%m-%dT%H:%MZ').replace(tzinfo=timezone.utc)
    observed_at = int(observed.timestamp() * 1000)
    if not 0 <= int(time.time() * 1000) - observed_at < MAX_AGE_MS:
        raise ValueError('Strooikaart map time out of range')
    return {'observedAt': observed_at, 'vehicles': vehicles_at(stamp)}
