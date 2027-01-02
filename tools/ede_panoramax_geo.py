"""Occlusion-aware Panoramax projection onto residential BAG building blocks (RD, metres)."""
from collections import defaultdict
import gzip
import json
import math
from pathlib import Path
import runpy

import numpy as np
import shapely as geo
from ede_gis import to_rd
from ede_map import ROOT, read_packed

HOUSING = runpy.run_path(str(Path(__file__).with_name("build-ede-housing-profiles.py")))
MAX_DISTANCE = 50
N = 96


def build_index(work, city=HOUSING["CITY"]):
    data = read_packed(ROOT / "assets/ede-housing-profiles.json.gz")
    # Keep non-residential BAG polygons to block views through other buildings.
    path = work / "all-plans.json.gz"
    if not path.exists():
        shapes = HOUSING["snapshot"](city, None)
        if not shapes:
            raise ValueError("No CityJSON occluders available")
        with gzip.open(path, "wt") as stream:
            json.dump(shapes, stream, separators=(",",":"))
    plans = read_packed(work.parent / "plans.json.gz") | read_packed(work.parent / "additional.json.gz")
    pands = [r[0] for r in data["homes"]]
    groups = [(r[4], *data["profiles"][r[3]][1:3]) for r in data["homes"]]
    ids = set(pands)
    all_plans = read_packed(path)
    pands.extend(sorted(set(all_plans)-ids))
    shapes, edges, height = [], [], []
    for key in pands:
        _, floors, rings = plans[key] if key in plans else all_plans[key]
        p = geo.Polygon(rings[0], rings[1:])
        if not p.is_valid:
            p = geo.make_valid(p)
        shapes.append(p)
        height.append(3 * min(floors or 2, 20))
        xy = np.asarray([*rings[0], rings[0][0]], np.float64)
        edge = np.hstack([xy[:-1], np.diff(xy, axis=0)])
        edges.append(edge[np.linalg.norm(edge[:,2:],axis=1) > .02])
    links = HOUSING["neighbours"](shapes[:len(ids)])
    labels = np.full(len(pands), -1, np.int32)
    blocks = []
    for block in HOUSING["components"](links, groups):
        labels[block] = len(blocks)
        blocks.append(dict(pands=[pands[i] for i in block], area=groups[block[0]][0],
                           kind=groups[block[0]][1], era=groups[block[0]][2]))
    return geo.STRtree(shapes), edges, np.array(height), labels, blocks, pands


def positions(photos):
    x,y = to_rd(np.array([r["lon"] for r in photos]), np.array([r["lat"] for r in photos]), "OGC:CRS84")
    return np.column_stack([x,y])


def bearings(rows, xy):
    # Motion headings are a sanity check only. A side-facing camera need not
    # point along its track, so never overwrite the camera direction with GPS.
    tracks = defaultdict(list)
    for i, row in enumerate(rows):
        if row.get("rank") is not None:
            tracks[row["sequence"]].append(i)
    delta = [None] * len(rows)
    for seq in tracks.values():
        for j,i in enumerate(seq):
            a,b = seq[max(j-1,0)], seq[min(j+1,len(seq)-1)]
            dx,dy = xy[b]-xy[a]
            if (rows[i]["heading"] is not None and 3 < math.hypot(dx,dy) < 80
                    and rows[b]["rank"] - rows[a]["rank"] <= 3):
                delta[i] = abs((math.degrees(math.atan2(dx,dy))-rows[i]["heading"]+180)%360-180)
    return delta


def raycast(edges, owners, origin, heading, hfov, size=N):
    # First positive ray/segment intersection at every column. No centroid join.
    xy = edges[:, :2] - origin
    ax,ay = xy[:,0,None], xy[:,1,None]
    dx,dy = edges[:,2,None], edges[:,3,None]
    t = ((np.arange(size)+.5)*2/size-1) * math.tan(math.radians(hfov/2))
    angle = math.radians(heading) + np.arctan(t)
    rx,ry = np.sin(angle), np.cos(angle)
    denom = rx * dy - ry * dx
    with np.errstate(divide="ignore", invalid="ignore"):
        distance = (ax * dy - ay * dx) / denom
        frac = (ax * ry - ay * rx) / denom
    valid = (distance > 0) & (frac >= 0) & (frac <= 1)
    distance[~valid] = np.inf
    index = np.argmin(distance, axis=0)
    pairs = index, np.arange(size)
    d = distance[pairs]
    cos = np.abs(denom[pairs])/np.hypot(dx[index,0],dy[index,0])
    return np.where(np.isfinite(d), owners[index], -1), d, cos, t


def project(index, center, row, aspect, turn):
    tree, segments, heights, labels, blocks, pands = index
    near = tree.query(geo.Point(center), predicate="dwithin", distance=MAX_DISTANCE)
    if row["heading"] is None or not len(near) or not np.any(labels[near] >= 0):
        return
    edges = np.vstack([segments[i] for i in near])
    if not len(edges):
        return
    owners = np.repeat(near, [len(segments[i]) for i in near])
    pano = row["fov"] == 360
    # The 35mm-equivalent value is for landscape orientation.
    fov = 90 if pano else float(row["fov"] or 70)
    if not pano and aspect < 1:
        fov = math.degrees(2*math.atan(math.tan(math.radians(fov/2))*aspect))
    if not (20 <= fov <= 125):
        return
    bearing = row["heading"] + turn*90
    ids, d, cos, t = raycast(edges, owners, center, bearing, fov)
    reliable = (ids >= 0) & (d >= 4) & (d <= MAX_DISTANCE) & (cos > .45)
    hit = np.where(reliable, labels[ids], -1)
    scale = N * aspect/(2*math.tan(math.radians(fov/2))) * np.sqrt(1+t*t)/np.maximum(d,1)
    horizon = N/2
    yy = np.arange(N)[:,None]+.5
    gate = (yy > horizon-(heights[ids]-.8)*scale-3) & (yy < horizon+1.65*scale+3)
    for ix in np.unique(hit[hit>=0]):
        cols = hit == ix
        if cols.sum() < 7:
            continue
        selected = cols[None,:] & gate
        if selected.sum() < 105:
            continue
        start, end = np.where(cols)[0][[0,-1]]
        pitch = float(np.median(scale[cols]))
        yield dict(block=int(ix), mask=selected, width=int(end-start+1), ppm=pitch,
                   tangent=math.tan(math.radians(fov/2)),
                   incidence=round(float(np.median(cos[cols])),3),
                   pands=sorted({pands[j] for j in ids[cols]}),
                   distance=round(float(np.median(d[cols])),2),
                   azimuth=round((bearing+math.degrees(math.atan(np.median(t[cols]))))%360,2))
