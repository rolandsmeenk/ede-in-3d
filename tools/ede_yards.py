"""Generate candidate farmyards first, then classify individual buildings."""
from collections import defaultdict
import shapely as geo
from ede_yard_sources import bgt, dimensions, driveways, parallel, polygon, read_fields

CLASSES = ('woning', 'hoeve', 'stal', 'loods', 'kas', 'klein', 'gemengd', 'overig', 'onbekend')
AG = {'farm_auxiliary', 'farm', 'greenhouse', 'barn', 'sty'}
NEGATIVE = {'sports_hall', 'sports_centre', 'static_caravan', 'warehouse', 'industrial', 'commercial',
            'retail', 'church', 'school', 'office', 'apartments', 'supermarket', 'hotel', 'parking'}
HOUSES = {'house', 'residential', 'detached', 'semidetached_house', 'farm'}
OBJECTS = {'voedersilo', 'silo', 'bassin', 'mestbassin', 'opslagtank', 'sleufsilo', 'voeropslag'}
AREAS = ('Binnenveld', 'Ederveen', 'Noord', 'Frankeneng', 'Woonwijken', 'Overig')


def region(x, z):
    if z < -6500 and -2400 <= x < 7000:
        return 'Noord'
    if z > 3300 and x < -1500:
        return 'Binnenveld'
    if x < -5100 and -6500 <= z < -1000:
        return 'Ederveen'
    if -4000 < x < -2500 and 900 < z < 2200:
        return 'Frankeneng'
    if -2100 < x < 500 and -500 < z < 1200:
        return 'Woonwijken'
    return 'Overig'


class Index:
    def __init__(self, rows):
        rows = list(rows)
        self.keys = [k for k, p in rows]
        self.tree = geo.STRtree([p for k, p in rows])

    def near(self, p, distance):
        return sorted(self.keys[i] for i in self.tree.query(p, 'dwithin', distance=distance))

    def nearest(self, p):
        i = self.tree.nearest(p)
        if i is not None:
            return self.keys[i], round(p.distance(self.tree.geometries[i]), 1)
        return None, None


def context(scene, frame, cache, boundary, buildings):
    fields = Index(read_fields())
    plots = Index((k, p) for k, _, p in bgt(cache, 'onbegroeidterreindeel', frame))
    entrances = Index(driveways(scene))
    roads = Index((d['id'], geo.LineString(list(zip(d['pts'][::2], d['pts'][1::2]))))
                  for d in scene['roads'] if d['kind'] in {'residential', 'unclassified', 'tertiary',
                  'secondary', 'primary', 'motorway', 'living_street'} and not d['bridge'] and not d['tunnel'])
    water = [p for _, _, p in bgt(cache, 'waterdeel', frame)]
    water.extend(polygon(d['ring'], *d['holes']) for d in scene['water'])
    obstacles = geo.STRtree([*roads.tree.geometries, *water])
    objects = {k: (kind, p) for k, kind, p in bgt(cache, 'overigbouwwerk', frame)
               if kind in OBJECTS and boundary.covers(p.representative_point())}
    silos = Index((k, p) for k, (kind, p) in objects.items() if kind == 'voedersilo')
    candidates = {}
    for key, d in buildings.items():
        p = d['poly']
        x, z = p.representative_point().coords[0]
        d.update(region=region(x, z), area=round(p.area, 1))
        field, dist = fields.nearest(p)
        # Keep a generous fringe of neighbours, including dwellings outside the crop buffer.
        if (dist is None or dist > 145) and d['kind'] not in AG and not silos.near(p, 30):
            continue
        length, width, axis = dimensions(p)
        drive, gap = entrances.nearest(p)
        d.update(field=field, distance=dist, length=length, width=width, axis=axis,
                 plots=plots.near(p, 1.5), entrance=drive if gap is not None and gap <= 16 else None,
                 road=roads.nearest(p)[1], silo=silos.near(p, 15))
        candidates[key] = d
    return group(candidates, obstacles, objects)


def plausible(d):
    return not (d['use'] or d['kind'] in HOUSES | NEGATIVE) and d['area'] >= 230 and d['length'] >= 20


def orientation(d):
    return d['ridge'] if d.get('ridge') is not None else d['axis']


def edge(a, b, obstacles):
    p, q = a['poly'], b['poly']
    gap = p.distance(q)
    if gap > 32:
        return None
    line = geo.LineString([p.representative_point(), q.representative_point()])
    if len(obstacles.query(line, 'intersects')):
        return None
    shared = bool(set(a['plots']).intersection(b['plots']))
    drive = a['entrance'] and a['entrance'] == b['entrance']
    separate = a['entrance'] and b['entrance'] and not drive
    aligned = parallel(orientation(a), orientation(b))
    if separate and not shared and gap > 7:
        return None
    limit = 10 + 13 * shared + 6 * bool(drive) + 4 * aligned - 5 * bool(separate)
    if gap > limit:
        return None
    return (gap - 10 * shared - 6 * bool(drive) - 3 * aligned + 8 * bool(separate),
            shared, bool(drive), aligned)


def group(candidates, obstacles, objects):
    """Use one global graph so tile seams never create new yard identifiers."""
    tree = Index((k, d['poly']) for k, d in candidates.items())
    seeds = {k for k, d in candidates.items() if d['kind'] in AG or
             plausible(d) and (d['silo'] or (d['distance'] is not None and d['distance'] <= 75))}
    # Small outbuildings and homes may join but never link two independent yards.
    edges, nearby = [], defaultdict(list)
    for k in sorted(seeds):
        d = candidates[k]
        for j in tree.near(d['poly'], 32):
            if k == j or (j in seeds and k > j):
                continue
            e = edge(d, candidates[j], obstacles)
            if e is None:
                continue
            if j in seeds:
                edges.append((e, k, j))
            else:
                nearby[j].append((e, k))
    owner = {k: k for k in seeds}
    members = {k: {k} for k in seeds}
    for e, a, b in sorted(edges):
        first, second = sorted([owner[a], owner[b]])
        if first == second:
            continue
        whole = members[first] | members[second]
        if len(whole) > 16:
            continue
        centres = [candidates[k]['poly'].centroid for k in whole]
        if max(x.distance(y) for x in centres for y in centres) > 165:
            continue
        for k in members.pop(second):
            owner[k] = first
        members[first] = whole
    for key, choices in nearby.items():
        e, anchor = min(choices)
        members[owner[anchor]].add(key)

    yards = {}
    for root, group_keys in sorted(members.items()):
        rows = [candidates[k] for k in sorted(group_keys)]
        barns = [r for r in rows if plausible(r)]
        explicit = any(r['kind'] in AG or r.get('nursery') for r in rows)
        silo = any(r['silo'] for r in rows)
        field = any(r['distance'] is not None and r['distance'] < 48 for r in rows)
        long = any(r['length'] >= 38 and r['width'] >= 7 and r['length'] >= 2.15*r['width'] for r in barns)
        aligned = any(parallel(orientation(a), orientation(b)) for i, a in enumerate(barns) for b in barns[:i])
        shared = any(set(a['plots']).intersection(b['plots']) for i, a in enumerate(rows) for b in rows[:i])
        drive = any(a['entrance'] and a['entrance'] == b['entrance'] for i, a in enumerate(rows) for b in rows[:i])
        if len(rows) < 2 and not (silo or explicit):
            continue
        evidence = [label for label, yes in [('BRP', field), ('erfvlak', shared), ('inrit', drive),
                    ('parallel', aligned), ('lang', long), ('voedersilo', silo), ('bronlabel', explicit)] if yes]
        if not (silo or explicit or (field and barns and (long or len(barns) >= 2)
                                     and (shared or drive or aligned))):
            continue
        conflicts = []
        if any(r['kind'] in NEGATIVE for r in rows):
            conflicts.append('andere functie')
        if sum(bool(r['use']) for r in rows) > 2:
            conflicts.append('woningcluster')
        if not field:
            conflicts.append('geen BRP dichtbij')
        yard_id = 'e-' + root
        hull = geo.union_all([r['poly'] for r in rows]).convex_hull.buffer(2, join_style='mitre')
        yards[yard_id] = dict(keys=sorted(group_keys), evidence=evidence, conflicts=conflicts, hull=hull,
                              region=candidates[root]['region'], objects=[])
        for r in rows:
            r.update(yard=yard_id, parallel=aligned, shared=shared, conflict=bool(conflicts))
    # Attribute a registered object to the closest member only, never infer tank contents.
    index = Index((k, d['poly']) for k, d in candidates.items() if d.get('yard'))
    for key, (kind, p) in sorted(objects.items()):
        k, gap = index.nearest(p)
        if k and gap <= 20:
            x, z = p.representative_point().coords[0]
            yards[candidates[k]['yard']]['objects'].append([key, kind, round(x, 1), round(z, 1)])
    return yards


def source_class(kind):
    if kind in NEGATIVE:
        return 'overig'
    if kind in HOUSES - {'farm'}:
        return 'woning'
    return {'farm': 'hoeve', 'farm_auxiliary': 'loods', 'barn': 'loods', 'shed': 'klein',
            'greenhouse': 'kas', 'stable': 'stal', 'sty': 'stal'}.get(kind, 'onbekend')


def classify(d, yard):
    kind, area = d['kind'], d['area']
    support, against = [], []
    if d['ambiguous']:
        against.append('onzekere koppeling')
    if d.get('poor'):
        against.append('onvoldoende dakpunten')
    if d.get('ahn') and d.get('top') and abs(d['ahn']-d['top']) > 2.5:
        against.append('hoogteverschil AHN6')
    if d['use'] and kind in AG - {'farm'}:
        against.append('woonfunctie en bedrijfslabel')

    def result(label, score, why):
        return label, max(0, score - 15*len(against)), support+[why], against

    if kind in NEGATIVE:
        return result('overig', 92, 'niet-agrarisch bronlabel')
    if not yard:
        if d['use'] or kind in HOUSES:
            return result('overig', 75, 'woning buiten herkend erf')
        return result('onbekend', 0, 'geen overtuigend erf')
    against.extend(yard['conflicts'])
    length, width = d['length'], max(1, d['width'])
    pitch, top = d.get('pitch'), d.get('top')
    if d['use'] == 'mixed':
        return result('gemengd', 80, 'BAG woon- en andere eenheden')
    if d['use'] or kind in HOUSES:
        if (d.get('year') or 9999) < 1945 and area > 170 and (kind == 'farm' or 'hoeve' in d['name'].lower()
                or 'boerderij' in d['name'].lower() or (pitch or 0) > 38 and length > 21):
            return result('hoeve', 74, 'oude bouw met grote woonkap')
        if d.get('road') is not None and d['road'] < 28:
            support.append('aan de weg')
        return result('woning', 94 if d['use'] else 70, 'BAG wonen' if d['use'] else 'OSM woning')
    if d.get('material') == 'glas' or d.get('nursery') or kind == 'greenhouse':
        if (d.get('ridges') or 0) >= 3:
            support.append('repeterende kappen')
        return result('kas', 89 if d.get('glass') else 72, 'glas of kasregistratie')
    if area < 75:
        return result('klein', 80, 'klein oppervlak')
    if pitch is not None and pitch < 5 and not d['silo']:
        against.append('plat dak')
    if top and top > 14:
        against.append('hoge hal')
    if length >= 35 and length/width >= 2.15 and 6 <= width <= 43:
        score = 55
        for signal, points, note in [
                (d.get('material') == 'corrugated_sheet', 2, 'gemeten golfplaat'),
                (pitch is not None and 9 <= pitch <= 36, 9, 'flauwe kap'),
                (top is not None and 3.5 <= top <= 12, 5, 'lage nok'),
                (d.get('eave') is not None and 1.7 <= d['eave'] <= 6, 4, 'lage goot'),
                (d['parallel'], 5, 'evenwijdige kappen'),
                (d['silo'], 20, 'voedersilo naast pand')]:
            if signal:
                support.append(note)
                score += points
        return result('stal', score, 'langgerekte vorm')
    if area >= 120 and (d['shared'] or kind in AG or 'voedersilo' in yard['evidence']):
        return result('loods', 72, 'grote kap op erf')
    return result('onbekend', 0, 'te weinig aanwijzingen')
