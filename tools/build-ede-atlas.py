"""Build the optional Ede atlas layers and upgrade existing generic ACV models in place."""
import argparse
from collections import Counter, defaultdict
import gzip
from hashlib import sha256
from html import unescape
import json
from pathlib import Path
import re

from scipy.spatial import cKDTree
import shapely as geo
from shapely.geometry import shape

from ede_atlas_sources import LAYERS, description, files, municipality, validate
from ede_gis import Frame
from ede_map import ROOT, load_scene_metadata, read_packed

# Field order also determines the heading and searchable text in the atlas.
FIELDS = {
    'kunst': 'titel kunstenaam jaar materiaal afmeting soort straatnaam plaats kunstroute',
    'acv': 'categorie onder_bovengronds inworp zuil type straatnaam woonplaats locatienummer',
    'fietsparkeren': 'locatie capaciteit omschrijvi nr',
    'terrassen': 'bedrijfsnaam adres_bedrijf totopp oppeigen oppergem stat',
    'zitbanken': 'type',
    'laadpalen': 'locatie status exploitant aantal_gereserveerde_plekken',
    'historie': 'naam gein_typer cat_symbool straat plaats bouwjaar_v bouwjaar_t bouwperiode functie waardering bestaand_ja_nee',
    'erven1832': 'grondgebr bron histned',
    'wallen': 'type ouderdom',
    'boerderijen': 'type naam plaats',
    'rijksmonumenten': 'subcategorie hoofdcategorie rijksmonument_nummer aard_monument kwaliteit_geometrie',
    'wandelen': 'naam opmerking',
    'mtb': 'mtb_naam categorie richting beschikbaar bron',
    'ruiter': 'categorie',
    'fietsknooppunten': 'knooppuntnr regio provincie soort_knooppunt',
    'dooradering': 'klasse hoofdgroep kroon_opp boomhoogte bron_geom bron_clas',
}
OUTPUT = ROOT / 'assets/ede-atlas'


def pack(path, obj):
    raw = json.dumps(obj, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode()
    path.write_bytes(gzip.compress(raw, mtime=0))


def acv_models(records):
    # Compare with the raw MOR position, including clusters that were moved to clear a street.
    review = read_packed('tools/data/ede-municipal-detail.review.json.gz')['records']['container']
    sites = {r['id']: r['sourceRD'] for r in review if r['status'] == 'placed'}
    index = cKDTree([row['geom']['coordinates'] for row in records])
    models = {'bovengronds': 'surface', 'ondergronds': 'underground', 'semi ondergronds': 'semi-underground'}
    streams = {'gfe': 'organic', 'rest': 'residual', 'glas': 'glass', 'textiel': 'textile',
               'luiers': 'diapers', 'papier - rolcontainer': 'paper', 'papier - ondergrondse container': 'paper'}
    asset = read_packed('assets/ede-municipal-detail.json.gz')
    changes = Counter()
    for feature in asset['features']:
        if feature['type'] != 'container' or (feature['model'] != 'generic' and 'atlasIds' not in feature):
            continue
        hits = [records[i] for i in index.query_ball_point(sites[feature['id']], .15)]
        kinds = {r['onder_bovengronds'] for r in hits}
        model = models.get(next(iter(kinds))) if len(kinds) == 1 else None
        changes[model or ('mixed' if kinds else 'missing')] += 1
        feature['model'] = model or 'generic'
        feature.pop('atlasOpening', None)
        feature.pop('atlasStreams', None)
        if model:
            feature['atlasIds'] = sorted(r['featureid'] for r in hits)
            openings = {r['inworp'] for r in hits}
            if len(openings) == 1 and None not in openings:
                feature['atlasOpening'] = openings.pop()
            if not feature.get('streams'):
                categories = {streams[r['categorie']] for r in hits if r['categorie'] in streams}
                if categories:
                    feature['atlasStreams'] = sorted(categories)
        else:
            feature.pop('atlasIds', None)
    # Keep the original footprint, height, collision body and BGT deduplication.
    pack(ROOT / 'assets/ede-municipal-detail.json.gz', asset)
    return dict(changes)


def category(name, row):
    if name == 'boerderijen' and row['type'] != 'woning of boerderij':
        return None
    if name == 'laadpalen' and row['status'] != 'Gerealiseerd':
        return 'laadplannen'
    if name != 'dooradering':
        return name
    if row['klasse'] == 'Solitaire boom':
        return 'solitair'
    if row['klasse'] in ('Houtwal en houtsingel', 'Heggen en hagen', 'Bossingel'):
        return 'houtwallen'
    if row['hoofdgroep'] == 'Wateren':
        return 'water'
    if row['hoofdgroep'] == 'Houtachtig element':
        return 'kronen'
    return 'overig'


def encode(g):
    # Independent rings, drawn with the even-odd fill rule. Preserve interior holes.
    def line(s):
        return [round(v, 1) for xy in s.coords for v in xy[:2]]
    parts = list(g.geoms) if g.geom_type.startswith('Multi') else [g]
    if parts[0].geom_type == 'Point':
        return [0, [line(p) for p in parts]]
    if parts[0].geom_type == 'LineString':
        return [1, [line(p) for p in parts]]
    if parts[0].geom_type == 'Polygon':
        return [2, [line(ring) for p in parts for ring in [p.exterior, *p.interiors]]]
    raise ValueError(g.geom_type)


def clean(value):
    if not isinstance(value, str):
        return value
    return ' '.join(unescape(re.sub('<[^>]+>', ' ', value)).split()) or None


def build(cache, name, frame, region):
    meta, paths = files(cache, name)
    cols = FIELDS[name].split()
    seen, groups, counts = {}, defaultdict(list), Counter()
    report = dict(source=description(LAYERS[name]), layer=meta['Layer'], geometry=meta['GeometryName'],
                  fields=cols, tiles=len(paths), hashes={})
    if name == 'dooradering':
        report['within'] = sum(path.name.endswith('.within.json') for path in paths)
        report['intersects'] = len(paths) - report['within']
    for path in paths:
        raw = path.read_bytes()
        report['hashes'][path.name] = sha256(raw).hexdigest()
        records = validate(json.loads(raw))
        if name == 'acv':
            report['applied'] = acv_models(records)
        batch = []
        for r in records:
            identity = r['featureid']
            counts['rows'] += 1
            g = r.get(meta['GeometryName'])
            values = [clean(r[k]) for k in cols]
            stamp = sha256(json.dumps([values, g], separators=(',', ':')).encode()).digest() if name == 'dooradering' else None
            if identity in seen:
                if seen[identity] != stamp:
                    raise ValueError(f'Inconsistent overlap for {identity}')
                counts['overlap'] += 1
                continue
            seen[identity] = stamp
            key = category(name, r)
            if not key:
                counts['other'] += 1
            elif not g or not g.get('coordinates'):
                counts['noLocation'] += 1
            else:
                batch.append((identity, key, values, shape(g)))
        if not batch:
            continue
        shapes = [item[3] for item in batch]
        inside = geo.intersects(region, shapes)
        counts['outside'] += int((~inside).sum())
        # Keep whole intersecting features, including routes that leave and re-enter Ede.
        shapes = geo.simplify(shapes, 1.0 if name == 'dooradering' else .15, preserve_topology=True)
        if name == 'dooradering':
            for j, item in enumerate(batch):
                if item[1] == 'solitair':
                    shapes[j] = shapes[j].representative_point()
        shapes = geo.transform(shapes, frame.rd_to_scene, interleaved=False)
        for (identity, key, values, _), show, g in zip(batch, inside, shapes, strict=True):
            if show:
                groups[key].append([identity, *encode(g), values])
    if not groups:
        raise ValueError(f'No map objects for {name}')
    for layer, rows in groups.items():
        rows.sort(key=lambda row: row[0])
        pack(OUTPUT / f'{layer}.json.gz', dict(version=1, source=name, fields=cols, rows=rows))
    report.update(counts=counts, layers={k: len(v) for k, v in groups.items()})
    print(name, report['layers'], report.get('applied', ''), counts, flush=True)
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    parser.add_argument('--layers', choices=LAYERS, nargs='+', default=list(LAYERS))
    args = parser.parse_args()
    OUTPUT.mkdir(exist_ok=True)
    frame = Frame(load_scene_metadata()['lonLatAffine'])
    region = municipality()
    geo.prepare(region)
    manifest = OUTPUT / 'bronnen.json'
    data = json.loads(manifest.read_bytes()) if manifest.exists() else {}
    for key in args.layers:
        data[key] = build(args.cache, key, frame, region)
    manifest.write_text(json.dumps(data, ensure_ascii=False, indent=2, sort_keys=True) + '\n')
