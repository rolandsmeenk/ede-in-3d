#!/usr/bin/env python3
"""Fetch PDOK's Ede 2025 orthophotos or a small scene-aligned crop."""

import argparse
from concurrent.futures import ThreadPoolExecutor
import gzip
import json
import math
from pathlib import Path
import subprocess
import time
from urllib.parse import urlencode
from urllib.request import urlopen


WMS = "https://service.pdok.nl/hwh/luchtfotorgb/wms/v1_0"
LAYER = "2025_ortho25"
CRS = "EPSG:28992"
PIXEL = 0.5
TILE_METRES = 1000
# Includes the full Ede scene and the bake's 150 m overview margin.
BOUNDS = 168000, 446000, 177000, 454000
ROOT = Path(__file__).resolve().parents[1]


def scene_affine():
    with gzip.open(ROOT / "assets/ede-map-v1.json.gz", "rt", encoding="utf-8") as source:
        return json.load(source)["meta"]["lonLatAffine"]


def scene_to_lon_lat(affine, x, z):
    x0, x_lon, x_lat = affine["x"]
    z0, z_lon, z_lat = affine["z"]
    determinant = x_lon * z_lat - x_lat * z_lon
    dx, dz = x - x0, z - z0
    return (
        affine["lon0"] + (dx * z_lat - dz * x_lat) / determinant,
        affine["lat0"] + (dz * x_lon - dx * z_lon) / determinant,
    )


def download_crop(directory, name, bounds, layer, pixel_size, force=False):
    """Fetch a JPEG crop; bounds are local scene metres x_min,z_min,x_max,z_max."""
    directory.mkdir(parents=True, exist_ok=True)
    image = directory / name
    metadata = image.with_suffix(".json")
    if image.exists() and metadata.exists() and not force:
        print(f"CACHE {image}")
        return image, True

    x0, z0, x1, z1 = bounds
    if x1 <= x0 or z1 <= z0:
        raise ValueError(f"Invalid scene bounds: {bounds}")
    affine = scene_affine()
    corners = [scene_to_lon_lat(affine, x, z) for x in (x0, x1) for z in (z0, z1)]
    west, east = min(p[0] for p in corners), max(p[0] for p in corners)
    south, north = min(p[1] for p in corners), max(p[1] for p in corners)
    mean_lat = (south + north) / 2
    width_m = (east - west) * 111320 * math.cos(math.radians(mean_lat))
    height_m = (north - south) * 111320
    width = max(1, math.ceil(width_m / pixel_size))
    height = max(1, math.ceil(height_m / pixel_size))
    query = urlencode({
        "SERVICE": "WMS", "VERSION": "1.3.0", "REQUEST": "GetMap",
        "LAYERS": layer, "STYLES": "", "CRS": "EPSG:4326",
        "FORMAT": "image/jpeg", "WIDTH": width, "HEIGHT": height,
        # EPSG:4326 axis order for WMS 1.3.0 is latitude, longitude.
        "BBOX": f"{south:.11f},{west:.11f},{north:.11f},{east:.11f}",
    })
    for attempt in range(3):
        try:
            with urlopen(f"{WMS}?{query}", timeout=45) as response:
                data = response.read()
            if not (data.startswith(b"\xff\xd8") and data.endswith(b"\xff\xd9")):
                raise ValueError("PDOK returned an incomplete image")
            temporary = image.with_suffix(".tmp")
            temporary.write_bytes(data)
            temporary.replace(image)
            metadata.write_text(json.dumps({
                "source": WMS,
                "attribution": "Beeldmateriaal Nederland",
                "licence": "CC BY 4.0",
                "year": 2025,
                "layer": layer,
                "crs": "EPSG:4326",
                "wms_bbox_axis_order": "south,west,north,east",
                "wgs84_bounds": [west, south, east, north],
                "scene_bounds_m": list(bounds),
                "requested_resolution_m": pixel_size,
                "output_resolution_m": [width_m / width, height_m / height],
                "width": width,
                "height": height,
                "image": image.name,
            }, indent=2) + "\n", encoding="utf-8")
            print(f"FETCH {image} ({width}x{height}, {pixel_size:.2f} m)")
            return image, False
        except (OSError, ValueError):
            if attempt == 2:
                raise
            time.sleep(2 ** attempt)


def download_tile(args):
    directory, x, y = args
    image = directory / f"{x}_{y}.jpg"
    world = image.with_suffix(".jgw")
    size = int(TILE_METRES / PIXEL)
    if not image.exists():
        query = urlencode({
            "SERVICE": "WMS", "VERSION": "1.3.0", "REQUEST": "GetMap",
            "LAYERS": LAYER, "STYLES": "", "CRS": CRS, "FORMAT": "image/jpeg",
            "WIDTH": size, "HEIGHT": size, "BBOX": f"{x},{y},{x + TILE_METRES},{y + TILE_METRES}",
        })
        for attempt in range(3):
            try:
                with urlopen(f"{WMS}?{query}", timeout=45) as response:
                    data = response.read()
                if not (data.startswith(b"\xff\xd8") and data.endswith(b"\xff\xd9")):
                    raise ValueError("PDOK returned an incomplete image")
                image.with_suffix(".tmp").write_bytes(data)
                image.with_suffix(".tmp").replace(image)
                print(f"Downloaded {image.name}", flush=True)
                break
            except (OSError, ValueError):
                if attempt == 2:
                    raise
                time.sleep(2 ** attempt)
    world.write_text(f"{PIXEL}\n0\n0\n{-PIXEL}\n{x + PIXEL / 2}\n{y + TILE_METRES - PIXEL / 2}\n")
    return image


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, help="Local directory for JPEG tiles and the VRT")
    parser.add_argument("--scene-bounds", nargs=4, type=float, metavar=("XMIN", "ZMIN", "XMAX", "ZMAX"),
                        help="Fetch one crop using local scene-metre bounds")
    parser.add_argument("--name", help="JPEG filename for --scene-bounds")
    parser.add_argument("--layer", default=LAYER, help="PDOK WMS layer (default: %(default)s)")
    parser.add_argument("--pixel-size", type=float, default=PIXEL, help="Requested ground pixel size in metres")
    parser.add_argument("--force", action="store_true", help="Replace a cached crop")
    args = parser.parse_args()
    directory = args.directory.resolve()
    if args.scene_bounds:
        if not args.name:
            parser.error("--name is required with --scene-bounds")
        if args.pixel_size <= 0:
            parser.error("--pixel-size must be positive")
        download_crop(directory, args.name, args.scene_bounds, args.layer, args.pixel_size, args.force)
        return

    directory.mkdir(parents=True, exist_ok=True)
    west, south, east, north = BOUNDS
    tiles = [(directory, x, y) for x in range(west, east, TILE_METRES) for y in range(south, north, TILE_METRES)]
    with ThreadPoolExecutor(max_workers=4) as executor:
        images = list(executor.map(download_tile, tiles))
    vrt = directory / "ede-aerial-2025.vrt"
    subprocess.run(["gdalbuildvrt", "-overwrite", "-strict", "-addalpha", "-a_srs", CRS, str(vrt), *map(str, images)], check=True)
    print(vrt)


if __name__ == "__main__":
    main()
