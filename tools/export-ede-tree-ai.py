"""Export ETA1 predictions to a zipped CSV for GIS users without loading a training model."""
import argparse
import csv
import gzip
from hashlib import sha256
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
    if report['labelsSha256'] != sha256((ASSETS / 'ede-tree-types.json.gz').read_bytes()).hexdigest():
        raise ValueError('Registry changed. Refresh tree predictions before exporting.')
    registry = read_packed('assets/ede-tree-types.json.gz')
    groups = registry['groups']
    geo = registry['geovisia']
    details = {(a / 5, b / 5): (*geo['species'][i], year or '', geo['classes'][d])
               for a, b, i, year, d in zip(*[iter(geo['rows'])] * 5, strict=True)}
    conflicts = {(a / 5, b / 5) for a, b in zip(geo['conflicts'][::2], geo['conflicts'][1::2])}
    conflicts.update((a / 5, b / 5) for a, b in zip(*[iter(geo['morConflicts'])] * 2, strict=True))
    origin = {(a / 5, b / 5): ('MOR', identity, distance, '') for identity, a, b, distance, _ in geo['mor']}
    origin.update({(a / 5, b / 5): ('nieuwe stam', identity, '', bgt) for identity, a, b, bgt in geo['placed']})
    audit = read_packed('tools/data/ede-mor-links.json.gz')
    if audit['source'] != geo['source']['sha256'] or audit['mor'] != geo['source']['morSha256']:
        raise ValueError('MOR snapshot changed')
    known = {(x / 5, z / 5): NAMES[k] for k, values in groups.items()
             for x, z in zip(values[::2], values[1::2])}
    frame = Frame(load_scene_metadata()['lonLatAffine'])
    target.parent.mkdir(parents=True, exist_ok=True)
    total = 0
    with zipfile.ZipFile(target, 'w', compression=zipfile.ZIP_DEFLATED) as archive:
        archive.write(DIR / 'report.json', 'validatie.json')
        with archive.open('mor-controle.csv', 'w') as stream, io.TextIOWrapper(stream, encoding='utf-8', newline='') as text:
            writer = csv.writer(text)
            writer.writerow(['geovisia_id', 'bron_id', 'afstand_m', 'besluit'])
            for identity, k, distance, status in audit['decisions']:
                writer.writerow([identity, f'inventory/{k}', distance, status])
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
            'De soortnamen, het aanlegjaar en de stamdiameterklasse komen uit GeoVisia van Gemeente Ede.\n'
            'https://geo.ede.nl/?@OpenData · GeoVisia - Bomen - Openbaar\n'
            'aanvulling onderscheidt bestaande MOR-stammen en nieuwe BGT-stammen. mor_id is ook het GeoVisia-ID.\n'
            'mor-controle.csv bevat alle onderzochte paren inclusief afwijzingen. Koppel via bron_id.\n'
            'Bij verschillen blijft de eerdere registratie staan. Voor soorten zonder 3D-profiel vervalt het AI-voorstel.\n'
            'De score is een schatting en geen determinatie.\n'
            'Bronnen: Gemeente Ede, Provincie Gelderland, PDOK BGT, © AHN 2025, '
            '© Beeldmateriaal Nederland 2025 (CC BY 4.0), © OpenStreetMap contributors (ODbL).\n' + credits))
        with archive.open('ede-boomsoorten.csv', 'w') as stream, io.TextIOWrapper(stream, encoding='utf-8', newline='') as text:
            writer = csv.writer(text)
            writer.writerow(['bron_id', 'rd_x', 'rd_y', 'registratie', 'ai_voorstel', 'ai_score', 'status',
                             'soortnaam', 'soortnaam_ned', 'aanlegjaar', 'stamdiameterklasse', 'afwijkend_register',
                             'aanvulling', 'mor_id', 'afstand_mor_m', 'bgt_id'])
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
                    point = tuple(rows[i, :2]) if key == 'inventory' else None
                    registered = known.get(point, '')
                    detail = details.get(point)
                    status = 'registratie' if registered or detail else 'AI' if score >= head['threshold'] else 'onzeker'
                    ai = ('', '') if detail and not registered else (labels[model], int(score))
                    writer.writerow([f'{key}/{i}', f'{e:.2f}', f'{n:.2f}', registered, *ai, status,
                                     *(detail or ('', '', '', '')), int(point in conflicts),
                                     *origin.get(point, ('', '', '', ''))])
                total += len(rows)
            if total != report['records'] or offset != len(dense):
                raise ValueError('Incomplete output')
    print(f'{total:,} tree records in {target}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path)
    export(parser.parse_args().output)
