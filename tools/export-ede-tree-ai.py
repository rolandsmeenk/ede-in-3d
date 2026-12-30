"""Export ETA1 predictions to a zipped CSV for GIS users without loading a training model."""
import argparse
import csv
import gzip
import io
import json
from pathlib import Path
import struct
import zipfile
import zlib

import numpy as np

from ede_tree_photos import ASSETS, LIDAR, source_digest, sources
from ede_gis import Frame
from ede_map import load_scene_metadata, read_packed
from ede_tree_report import NAMES

DIR = ASSETS / 'ede-tree-ai'


def decode(name):
    raw = gzip.decompress((DIR / f'{name}.bin.gz').read_bytes())
    magic, length = struct.unpack_from('<4sI', raw)
    if magic != b'ETA1':
        raise ValueError('Expected ETA1 tree scores')
    return json.loads(raw[8:8+length]), raw[8+length:]


def export(target):
    data = dict(sources())
    report = json.loads((DIR / 'report.json').read_bytes())
    if report['source']['records'] != source_digest(data):
        raise ValueError('Source inventory no longer matches the predictions')
    head, inventory = decode('inventory')
    header, lidar = decode('lidar')
    labels = [NAMES[name] for name in header['labels']]
    if head['labels'] != header['labels']:
        raise ValueError('Mismatched species dictionaries')
    groups = read_packed('assets/ede-tree-types.json.gz')['groups']
    known = {(x / 5, z / 5): NAMES[k] for k, values in groups.items()
             for x, z in zip(values[::2], values[1::2])}
    frame = Frame(load_scene_metadata()['lonLatAffine'])
    target.parent.mkdir(parents=True, exist_ok=True)
    total = 0
    with zipfile.ZipFile(target, 'w', compression=zipfile.ZIP_DEFLATED) as archive:
        archive.write(DIR / 'report.json', 'validatie.json')
        credits = ''
        if 'registers' in report:
            for name in ('vergelijking.csv', 'vergelijking.html'):
                archive.write(DIR / name, name)
            credits = ('Aanvullende training met geselecteerde bomen en gegroepeerde soortnamen uit\n'
                       + '\n'.join(report['registers']['attribution'].values()) + '\n'
                       'https://creativecommons.org/licenses/by/4.0/ · https://creativecommons.org/licenses/by-sa/4.0/\n')
        archive.writestr('LEESMIJ.txt', (
            'Ede in 3D · boomsoortschattingen\n'
            'Gebruik rd_x en rd_y als X en Y in EPSG:28992 (RD New). Scheidingsteken is een komma.\n'
            'Elke rij is een bronrecord op de oorspronkelijke positie. Enkele aanvullende posities vallen samen.\n'
            'De score van 0 tot 100 hoort bij ai_voorstel. Een bekende soortgroep gaat altijd voor.\n'
            'Bij bekende soorten is de onafhankelijke voorspelling van het toetsgebied opgeslagen.\n'
            'De Edese toetsset bevat vooral eiken en beuken. De score is een schatting en geen determinatie.\n'
            'Bronnen: Gemeente Ede, Provincie Gelderland, PDOK BGT, © AHN 2025, '
            '© Beeldmateriaal Nederland 2025 (CC BY 4.0), © OpenStreetMap contributors (ODbL).\n' + credits))
        with archive.open('ede-boomsoorten.csv', 'w') as stream, io.TextIOWrapper(stream, encoding='utf-8', newline='') as text:
            writer = csv.writer(text)
            writer.writerow(['bron_id', 'rd_x', 'rd_y', 'registratie', 'ai_voorstel', 'ai_score', 'status'])
            scores = np.frombuffer(inventory, dtype='u1').reshape(-1, 10)[:, -2:]
            dense = np.frombuffer(lidar, dtype='u1').reshape(-1, 2)
            offset = 0
            tiles = iter(header['tiles'])
            for key, rows in data.items():
                if key in ('inventory', 'north', 'samples'):
                    values = scores[total:total+len(rows)]
                else:
                    tx, tz, count, crc = next(tiles)
                    if (key != f'{tx}_{tz}' or count != len(rows)
                            or crc != zlib.crc32((LIDAR / (key + '.bin')).read_bytes())):
                        raise ValueError(f'Stale AHN6 tile {key}')
                    values = dense[offset:offset+count]
                    offset += count
                east, north = frame.scene_to_rd(*rows[:, :2].T)
                for i, (e, n, (model, score)) in enumerate(zip(east, north, values, strict=True)):
                    registered = known.get(tuple(rows[i, :2]), '') if key == 'inventory' else ''
                    status = 'registratie' if registered else 'AI' if score >= head['threshold'] else 'onzeker'
                    writer.writerow([f'{key}/{i}', f'{e:.2f}', f'{n:.2f}', registered, labels[model], int(score), status])
                total += len(rows)
            if total != report['records'] or offset != len(dense):
                raise ValueError('Incomplete output')
    print(f'{total:,} tree records in {target}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path)
    export(parser.parse_args().output)
