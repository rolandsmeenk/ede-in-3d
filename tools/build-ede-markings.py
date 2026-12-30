"""Join the full 1GIS inventory to Ede's actual lane paths and BGT surfaces."""
import argparse
from collections import Counter
import math
from pathlib import Path
import re

import numpy as np
from shapely import (STRtree, Point, LineString, Polygon, union_all, get_parts, make_valid,
                     constrained_delaunay_triangles)
from shapely.ops import substring

from ede_gis import Frame, source_crs
from ede_map import load_playable_boundary, load_scene_metadata, read_packed
from ede_marking_sources import SNAPSHOT, gis
from ede_motorway_infrastructure import read_json, write_json, line_parts, points

LEVEL = gis['LEVEL']
PACKS = ('road-surfaces', 'corridor-paving', 'north-paving', 'fringe-paving', 'terrain-paving')


def coords(line):
    return np.round(np.array(line.coords)[:, :2], 3).tolist()


def protected():
    polygons = []
    for pack in PACKS:
        for surface in read_packed(f'assets/ede-{pack}.json.gz')['surfaces']:
            if surface.get('layer') or surface['function'] not in (
                    'voetpad', 'voetgangersgebied', 'verkeerseiland', 'fietspad', 'parkeervlak'):
                continue
            for outer, *holes in surface['polygons']:
                polygon = Polygon(points(outer), [points(h) for h in holes])
                polygons.append(polygon if polygon.is_valid else make_valid(polygon))
    return STRtree(polygons)


def nearby(tree, geometry, distance):
    ids = tree.query(geometry, predicate='dwithin', distance=distance)
    return tree.geometries.take(ids)


def direction(line, d):
    a = line.interpolate(max(0, d-1))
    b = line.interpolate(min(line.length, d+1))
    return math.atan2(b.y-a.y, b.x-a.x)


def line_style(label, length):
    if label.startswith('Stopstreep'):
        return 'stop', dict(width=float(label.split()[1])/100)
    if label.startswith('Driehoek'):
        values = re.findall(r'\d+,\d+', label)
        return 'teeth', dict(size=[float(v.replace(',', '.')) for v in values] or [.5, .5])
    if label == 'Onderbrokenstreep':
        return 'line', dict(width=.15, period=4, duty=.25, estimated=True)
    if label == 'Blokstreep':
        return 'line', dict(width=.45, period=2, duty=.5, estimated=True)
    style = gis['mark_style']({'type': label}, length) or gis['mark_style'](
        {'type': re.sub(r'(?<=\d)\.(?=\d)', ',', label)}, length)
    return ('line', style) if style else (None, None)


def symbol(label):
    if label.startswith(('Voorsorteerpijl', 'Pijl ')):
        return [v for k, v in [('linksaf', 'left'), ('rechtdoor', 'through'), ('rechtsaf', 'right')] if k in label]
    return []


def pieces(area, kind, angle):
    # The source supplies a footprint. Reconstruct repeated stripes inside
    # that footprint, never across its holes or onto the neighbouring road.
    if kind == 'island' or kind == 'paint':
        yield area
        return
    a = angle + (math.pi/4 if kind == 'hatch' else math.pi/2)
    u = np.array([math.cos(a), math.sin(a)])
    v = np.array([-u[1], u[0]])
    centre = np.asarray(area.centroid.coords[0])
    radius = math.ceil(area.length/2)
    period, width = (1.5, .5) if kind == 'hatch' else (1, .5)
    for k in range(-math.ceil(radius/period), math.ceil(radius/period)+1):
        p = centre + k*period*u
        strip = Polygon([p+i*width*u+j*radius*v for i, j in [(0, 1), (1, 1), (1, -1), (0, -1)]])
        yield from get_parts(area.intersection(strip))


class Matcher:
    def __init__(self, roads):
        self.paths = [(e, i, LineString(path)) for e in roads for i, path in enumerate(e['lanes'])]
        self.index = STRtree([path for _, _, path in self.paths])
        self.protected = protected()
        self.boundary = load_playable_boundary()
        self.previous = {}
        marks = read_packed('assets/ede-1gis-detail.json.gz')['features']
        for level in {m['level'] for m in marks if m['type'] == 'marking'}:
            self.previous[level] = STRtree([LineString(m['points']) for m in marks
                                           if m['type'] == 'marking' and m['level'] == level])

    def match(self, p, level, limit, angle=None, transverse=False, arrow=False):
        best = None
        for index in self.index.query(p, predicate='dwithin', distance=limit):
            road, lane, line = self.paths[index]
            if level != road['level'] or road['tunnel']:
                continue
            station = line.project(p)
            a = direction(line, station)
            diff = 0 if angle is None else math.cos(angle-a)
            if angle is not None:
                if arrow and diff < .9:
                    continue
                if transverse and abs(diff) > .42 or not transverse and abs(diff) < .85:
                    continue
            delta = 0 if angle is None else abs(diff) if transverse else 1-abs(diff)
            score = line.distance(p) + 3*delta
            if best is None or score < best[0]:
                best = score, road, lane, a
        return best

    def clip(self, geom, level, margin):
        clipped = geom.intersection(self.boundary)
        if level == 0:
            obstacles = nearby(self.protected, clipped, margin)
            if len(obstacles):
                clipped = clipped.difference(union_all(obstacles).buffer(margin))
        return clipped

    def point(self, geom, props, level):
        turns = symbol(props['type'])
        rot = props.get('rotatie')
        if not turns or rot is None or not 0 <= rot <= 360:
            return
        angle = math.radians(rot-90)
        found = self.match(geom, level, 1.65, angle, arrow=True)
        if not found:
            return
        _, road, lane, a = found
        length = 7.5 if '7,5' in props['type'] else 5
        dx, dz = math.cos(a), math.sin(a)
        x, z = geom.x, geom.y
        axis = LineString([(x-i*dx, z-i*dz) for i in (-length/2, length/2)])
        if not self.boundary.covers(axis.buffer(1.06)) or (not level and len(nearby(self.protected, axis, 1.06))):
            return
        yield dict(kind='arrow', wayId=road['way'], road=road['key'], lane=lane, turns=turns,
                   point=[round(x, 3), round(z, 3)], angle=round(a, 6), length=length)

    def lines(self, geom, props, level):
        kind, style = line_style(props['type'], geom.length)
        if not kind:
            return
        for raw in line_parts(geom):
            line = self.clip(raw, level, style.get('width', .5)/2)
            if kind == 'line' and level in self.previous:
                old = nearby(self.previous[level], line, .18)
                if len(old):
                    line = line.difference(union_all(old).buffer(.18))
            for part in line_parts(line):
                if part.length < (.8 if kind != 'line' else .35):
                    continue
                # A continuous line can span multiple ways. Re-evaluate the
                # road and elevation at most every 8 m and retain dash phase.
                n = math.ceil(part.length/8) if kind == 'line' else 1
                last, start = None, 0
                for i in range(n+1):
                    pos = (i+.5)*part.length/n
                    hit = self.match(part.interpolate(pos), level, 5 if kind == 'line' else 4,
                                     direction(part, pos), kind != 'line') if i < n else None
                    road = hit[1] if hit else None
                    if last is not road:
                        if last:
                            run = substring(part, start, i*part.length/n)
                            row = dict(kind=kind, wayId=last['way'], points=coords(run.simplify(.035)), **style)
                            if kind == 'teeth':
                                row['angle'] = round(heading, 6)
                            if kind == 'stop':
                                row['road'] = last['key']
                            if 'period' in row:
                                row['phase'] = round(raw.project(Point(run.coords[0])) % row['period'], 3)
                            yield row
                        last, start = road, i*part.length/n
                        if hit:
                            heading = hit[3]

    def areas(self, geom, props, level):
        label = props['type']
        if label == 'Puntstuk':
            kind = 'island'
        elif label == 'Verdrijfstrepen':
            kind = 'hatch'
        elif label.startswith('V.O.P.'):
            kind = 'zebra'
        elif label.startswith('Vlakken'):
            kind = 'paint'
        else:
            return
        for area in get_parts(self.clip(make_valid(geom), level, .02)):
            if area.geom_type != 'Polygon' or area.area < .1:
                continue
            found = self.match(area.representative_point(), level, 7)
            if not found:
                continue
            _, road, _, angle = found
            fills = []
            for part in pieces(area, kind, angle):
                if part.geom_type != 'Polygon' or part.area < .01:
                    continue
                polygons = get_parts(constrained_delaunay_triangles(part)) if part.interiors else [part]
                fills.extend(coords(p.exterior)[:-1] for p in polygons)
            if fills:
                yield dict(kind=kind, wayId=road['way'], fills=fills,
                           rings=[coords(r)[:-1] for r in [area.exterior, *area.interiors]])


def build(snapshot, roads):
    if source_crs(snapshot).to_epsg() != 28992 or snapshot['municipality'] != 'GM0228':
        raise ValueError('Wrong source CRS or boundary')
    project = Frame(load_scene_metadata()['lonLatAffine']).rd_to_scene
    matcher = Matcher(roads)
    features, review = [], {}
    old = read_packed('tools/data/ede-1gis.snapshot.json.gz')['layers']['30']
    old_ids = {m['objectId'] for m in read_packed('assets/ede-1gis-detail.json.gz')['features']
               if m['type'] == 'marking'}
    previous = {r['attributes']['globalid'] for r in old if r['attributes']['objectid'] in old_ids}
    for layer, emit in [('7', matcher.point), ('30', matcher.lines), ('48', matcher.areas)]:
        for row in snapshot['layers'][layer]:
            props = row['attributes']
            identity = layer + ':' + str(props['objectid'])
            if identity in review:
                raise ValueError('Duplicate 1GIS identity')
            level = LEVEL.get(props.get('niveau'))
            geom = gis['scene_geometry'](row, project)
            parts = list(emit(geom, props, level)) if level is not None else []
            status = 'used' if parts else 'review'
            if layer == '30' and props['globalid'] in previous:
                status = 'extended' if parts else 'existing'
            elif props['type'] == 'Calibratiestreep':
                status = 'calibration'
            review[identity] = dict(type=props['type'], status=status, globalId=props['globalid'])
            for item in parts:
                features.append(dict(id=identity, level=level, sourceType=props['type'], **item))
    return dict(date=snapshot['date'], features=features, review=review)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('work', type=Path)
    args = parser.parse_args()
    data = build(read_json(SNAPSHOT), read_json(args.work/'graph.json'))
    write_json(args.work/'matched.json', data)
    print(Counter(r['status'] for r in data['review'].values()))
    print(Counter(r['kind'] for r in data['features']))
