"""Spatially indexed, calibrated Mapillary selection. All positions are in the Oude Kerk frame."""

import json
import math
import os
import re
import runpy
import sqlite3
from collections import Counter
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

import cv2
import ijson
import numpy as np
from ede_facade_model import EXTRACT, PPM, digest
from PIL import Image

FETCH = runpy.run_path(str(Path(__file__).with_name("fetch-ede-facade-views.py")))
RADIUS = 45


def walls(path):
    with path.open("rb") as f:
        yield from ijson.items(f, "walls.item", use_float=True)


def atomic(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(value, sort_keys=True, allow_nan=False, separators=(",", ":")) + "\n")
    tmp.replace(path)


def discover(folder, frame, wall, limit):
    # Fixed 64 m cells with a camera halo. Never serialize paging URLs or request headers.
    ix, iz = [math.floor((x + y) / 128) for x, y in zip(wall["a"], wall["b"])]
    index = folder / f"mapillary-{ix}-{iz}.json"
    if index.exists():
        return
    token = os.environ.get("MAPILLARY_TOKEN")
    if not token:
        raise ValueError("Missing MAPILLARY_TOKEN")
    bounds = frame.geographic_bounds(
        (ix * 64 - RADIUS, iz * 64 - RADIUS, ix * 64 + 64 + RADIUS, iz * 64 + 64 + RADIUS)
    )
    fields = FETCH["FIELDS"].split(",thumb_")[0] + ",width,height"
    query = urlencode({"bbox": ",".join(map(str, bounds)), "fields": "id", "limit": limit})
    request = Request("https://graph.mapillary.com/images?" + query)
    request.add_unredirected_header("Authorization", "OAuth " + token)
    try:
        with urlopen(request, timeout=45) as response:
            rows = json.load(response)["data"]
        # Obtain only the bounded candidate sample. Fetch validates the CDN and strips signed URLs.
        data = []
        for r in rows[:limit]:
            if re.fullmatch(r"[0-9]{1,24}", str(r["id"])):
                cached = folder / "camera" / f"{r['id']}.json"
                if not (folder / f"{r['id']}.jpg").exists():
                    r = FETCH["fetch"](token, folder, (str(r["id"]), "2048"))
                    atomic(cached, {k: r[k] for k in fields.split(",") if k in r})
                if cached.exists():
                    data.append(EXTRACT["read"](cached))
        atomic(index, {"data": data})
    except (OSError, ValueError, TypeError, KeyError):
        raise ValueError(f"Mapillary query failed for cell {ix},{iz}. Retry or run offline.") from None


def camera(meta, frame, terrain):
    # Raw GPS alone cannot distinguish adjacent terraced homes.
    lon, lat = meta["computed_geometry"]["coordinates"][:2]
    rotation = np.asarray(meta["computed_rotation"], dtype=float)
    if (
        rotation.shape != (3,)
        or not np.isfinite(rotation).all()
        or not math.isfinite(lon + lat)
        or not isinstance(meta["creator"]["username"], str)
        or not meta["creator"]["username"].strip()
        or not 0 < meta["captured_at"] < 4102444800000
    ):
        raise ValueError("Invalid metadata")
    if not meta.get("is_pano") and meta.get("camera_type") != "spherical":
        f, k1, k2 = meta["camera_parameters"][:3]
        if meta["camera_type"] != "perspective" or not 0.15 < f < 4 or not np.isfinite([k1, k2]).all():
            raise ValueError("Unsupported camera")
    x, z = frame.lon_lat_to_scene(lon, lat)
    return x, z, terrain.at(x, z) + 1.8


def clear_rays(camera_xyz, wall, x, y, segments):
    """First-hit test against other LoD wall segments, including wings of this very BAG."""
    cx, cz, cy = camera_xyz
    ax, az = wall["a"]
    bx, bz = wall["b"]
    dx = ax + x * (bx - ax) / wall["width"] - cx
    dz = az + x * (bz - az) / wall["width"] - cz
    visible = np.ones_like(x, dtype=bool)
    for bag, segment, u, v, s, t, low, high in segments:
        if bag == wall["bagId"] and segment == wall["wallId"]:
            continue
        sx, sz = s - u, t - v
        cross = dx * sz - dz * sx
        cross = np.where(abs(cross) < 1e-8, np.nan, cross)
        along = ((u - cx) * sz - (v - cz) * sx) / cross
        across = ((u - cx) * dz - (v - cz) * dx) / cross
        h = cy + along * (wall["minY"] + y - cy)
        # Also refuse coincident competing planes, where ownership is uncertain.
        visible &= ~(
            (along > 0) & (along < 1.003) & (across >= 0) & (across <= 1) & (h >= low - 0.15) & (h <= high + 0.15)
        )
    return visible


def rank(wall, meta, shape, frame, terrain, segments):
    cx, cz, cy = camera(meta, frame, terrain)
    a, b = np.array(wall["a"]), np.array(wall["b"])
    width, height = wall["width"], wall["height"]
    if abs(np.linalg.norm(b - a) - width) > 0.03 or width * height > 700 or width > 100 or height > 60:
        raise ValueError("scale")
    delta = (cx, cz) - (a + b) / 2
    distance = float(np.linalg.norm(delta))
    angle = float(delta @ ((a - b)[::-1] * [1, -1])) / (max(distance, 0.01) * width)
    if not 3 <= distance <= RADIUS or angle < 0.55:
        raise ValueError("back-or-oblique")
    x, y = np.meshgrid((np.arange(40) + 0.5) * width / 40, height - (np.arange(24) + 0.5) * height / 24)
    sx, sy, visible, pano = EXTRACT["project_pixels"](shape, meta, wall, frame, terrain, x, y, {})
    if pano:
        sx = np.unwrap(sx, period=shape[1], axis=1)
    # Rightward u and downward raster rows must maintain positive image area.
    ux, vx = np.gradient(sx, axis=1) * 40 / width, np.gradient(sx, axis=0) * 24 / height
    uy, vy = np.gradient(sy, axis=1) * 40 / width, np.gradient(sy, axis=0) * 24 / height
    det = ux * vy - vx * uy
    visible &= (det > 0) & (ux > 0) & (vy > 0)
    visible &= clear_rays((cx, cz, cy), wall, x, y, segments)
    share = float(visible.mean())
    if share < 0.55 or not visible[12, 20]:
        raise ValueError("blocked-or-out-of-frame")
    ppm = float(np.median(np.sqrt(det[visible])))
    if not 14 <= ppm <= 1600:
        raise ValueError("resolution")
    date = np.clip((meta["captured_at"] / 31557600000 + 1970 - 2012) / 16, 0, 1)
    quality = 0.28 * angle + 0.25 * share + 0.25 * min(1, ppm / PPM) + 0.12 * date + 0.10 * (1 - distance / RADIUS)
    return {
        "quality": round(float(quality), 4),
        "position": [cx, cz],
        "cameraY": cy,
        "sourcePPM": round(ppm, 2),
        "angleCos": round(angle, 3),
        "distance": round(distance, 2),
    }, visible


class Views:
    """Temporary disk indices keep image and wall payloads out of the hot loop."""

    def __init__(self, path, images, frame, ground, metadata):
        self.frame, self.ground = frame, ground
        self.errors = Counter()
        self.db = sqlite3.connect("")  # private on-disk database, deleted on close
        self.db.executescript("""
            CREATE TABLE camera(id TEXT PRIMARY KEY, x REAL, z REAL, file TEXT, hash TEXT, metadata TEXT);
            CREATE INDEX nearby ON camera(x,z);
            CREATE VIRTUAL TABLE extent USING rtree(id,x0,x1,z0,z1);
            CREATE TABLE segment(bag, wall, ax, az, bx, bz, low, high);
        """)
        for file in metadata:
            try:
                data = EXTRACT["read"](file)
                records = data if isinstance(data, list) else data.get("panos", data.get("data"))
                if not isinstance(records, list):
                    raise TypeError("Expected an array of image metadata")
            except (ValueError, AttributeError, OSError):
                self.errors["metadata"] += 1
                continue
            for meta in records:
                try:
                    key = str(meta["id"])
                    if not re.fullmatch(r"[0-9]{1,24}", key):
                        raise ValueError()
                    x, z, _ = camera(meta, frame, ground)
                    file = next(p for s in (".jpg", "_2048.jpg", ".png") if (p := images / (key + s)).is_file())
                    self.db.execute(
                        "INSERT OR REPLACE INTO camera VALUES(?,?,?,?,?,?)",
                        (key, x, z, str(file), digest(file), json.dumps(meta, sort_keys=True)),
                    )
                except (KeyError, TypeError, ValueError, IndexError, OSError, StopIteration, OverflowError):
                    self.errors["metadata-or-file"] += 1
        self.count = self.db.execute("SELECT COUNT(*) FROM camera").fetchone()[0]
        if self.count:
            for i, w in enumerate(walls(path), 1):
                (a, b), (c, d) = w["a"], w["b"]
                self.db.execute(
                    "INSERT INTO extent VALUES(?,?,?,?,?)", (i, min(a, c), max(a, c), min(b, d), max(b, d))
                )
                self.db.execute(
                    "INSERT INTO segment VALUES(?,?,?,?,?,?,?,?)",
                    (w["bagId"], w["wallId"], a, b, c, d, w["minY"], w["minY"] + w["height"]),
                )
        self.db.commit()

    def candidates(self, wall):
        if not self.count:
            return [], "missing-metadata" if self.errors else "no-image"
        x, z = [(a + b) / 2 for a, b in zip(wall["a"], wall["b"])]
        limits = (x - RADIUS, x + RADIUS, z - RADIUS, z + RADIUS)
        cameras = self.db.execute(
            """SELECT file,hash,metadata FROM camera WHERE x BETWEEN ? AND ?
                                   AND z BETWEEN ? AND ? ORDER BY id""",
            limits,
        )
        segments = None
        ranked, reasons = [], Counter()
        for file, sha, data in cameras:
            if segments is None:
                reach = max(RADIUS, wall["width"] / 2) + 1
                segments = self.db.execute(
                    """SELECT segment.* FROM extent JOIN segment ON segment.rowid=extent.id
                              WHERE x1>=? AND x0<=? AND z1>=? AND z0<=?""",
                    (x - reach, x + reach, z - reach, z + reach),
                ).fetchall()
            meta = json.loads(data)
            try:
                with Image.open(file) as im:
                    shape = im.height, im.width
                if (
                    math.prod(shape) > 40000000
                    or meta.get("computed_geometry", {}).get("type", "Point") != "Point"
                ):
                    raise ValueError("image-size-or-position")
                info, mask = rank(wall, meta, shape, self.frame, self.ground, segments)
            except (OSError, ValueError, cv2.error, Image.DecompressionBombError) as e:
                reasons[str(e) if isinstance(e, ValueError) and len(str(e)) < 32 else "image"] += 1
                continue
            ranked.append((info, mask, meta, file, sha))
        selected = []
        for item in sorted(ranked, key=lambda a: (-a[0]["quality"], str(a[2]["id"]))):
            if all(math.dist(item[0]["position"], p[0]["position"]) > 1.5 and item[4] != p[4] for p in selected):
                selected.append(item)
                if len(selected) == 3:
                    break
        return selected, reasons.most_common(1)[0][0] if reasons else "no-image"

    def crop(self, wall, item):
        info, mask, meta, file, _ = item
        image = cv2.imread(file, cv2.IMREAD_COLOR | cv2.IMREAD_IGNORE_ORIENTATION)
        if image is None:
            raise ValueError("unreadable")
        bounds = [0, 0, wall["width"], wall["height"]]
        rgba = EXTRACT["rectification"](image[:, :, ::-1], meta, wall, self.frame, self.ground, bounds)
        size = rgba.shape[1], rgba.shape[0]
        rgba[:, :, 3] &= cv2.resize(mask.astype(np.uint8) * 255, size, interpolation=cv2.INTER_NEAREST)
        if wall.get("outline"):
            poly = np.array(wall["outline"])
            polygon = np.rint((poly - [0, bounds[3]]) * [PPM, -PPM]).astype(np.int32)
            rgba[:, :, 3] &= cv2.fillPoly(np.zeros(rgba.shape[:2], np.uint8), [polygon], 255)
        return rgba, bounds, info, EXTRACT["source_info"](meta, info["quality"])
