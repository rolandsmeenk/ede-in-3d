"""Fetch public Panoramax pictures for GM0228 into a private, resumable cache."""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import gzip
import json
from pathlib import Path
import threading
import time
from urllib.parse import urlparse
from uuid import UUID

import cv2
import numpy as np
import requests
import shapely

from ede_panoramax_cache import WORK, image_path

INDEX = "https://api.panoramax.xyz/api/search"
HOSTS = {"panoramax.koenhabets.nl", "panoramax.mapcomplete.org", "panoramax.openstreetmap.fr"}
LICENSES = {"CC-BY-SA-4.0", "CC-BY-4.0", "CC0-1.0", "etalab-2.0"}
local = threading.local()


def fetch(url, hosts, params=None):
    if not hasattr(local, "client"):
        local.client = requests.Session()
        local.client.headers["User-Agent"] = "Ede3D-facade-research/1.0"
    if urlparse(url).scheme != "https" or urlparse(url).netloc not in hosts:
        raise ValueError("unapproved source: " + urlparse(url).netloc)
    for attempt in range(3):
        try:
            r = local.client.get(url, params=params, timeout=(10, 100 if params else 25), allow_redirects=False)
            if r.status_code == 200:
                return r.content
            if r.status_code not in (429, 502, 503, 504):
                raise ValueError(f"http-{r.status_code}")
            time.sleep(max(float(r.headers.get("Retry-After", 1)), 2 ** attempt))
        except requests.RequestException:
            time.sleep(2 ** attempt)
    raise ValueError("connection")


def pages(bounds):
    # This federation does not always return a next link at the result cap.
    data = json.loads(fetch(INDEX, {"api.panoramax.xyz"},
                            {"bbox": ",".join(map(str, bounds)), "limit": 10000}))
    if len(data["features"]) < 10000 and not any(l["rel"] == "next" for l in data["links"]):
        yield from data["features"]
        return
    x, y, X, Y = bounds
    if max(X-x, Y-y) < 1e-7:
        raise ValueError("Unresolved catalogue truncation")
    halves = ((x,y,(x+X)/2,Y),((x+X)/2,y,X,Y)) if X-x > Y-y else ((x,y,X,(y+Y)/2),(x,(y+Y)/2,X,Y))
    for half in halves:
        yield from pages(half)


def select(features, boundary):
    shapely.prepare(boundary)
    data, excluded = {}, Counter()
    for f in features:
        key = str(UUID(f["id"]))
        lon, lat = f["geometry"]["coordinates"][:2]
        p = f["properties"]
        if not shapely.intersects_xy(boundary, lon, lat):
            excluded["outside"] += 1
            continue
        if p.get("geovisio:visibility") != "anyone" or p.get("geovisio:status") != "ready":
            excluded["not-public"] += 1
            continue
        if p.get("license") not in LICENSES:
            excluded["license"] += 1
            continue
        o = p.get("pers:interior_orientation", {})
        urls = {k: a["href"] for k, a in f["assets"].items() if k in ("sd","hd","thumb")}
        author = list(dict.fromkeys(a["name"] for a in f.get("providers", []) if "producer" in a["roles"]))
        data[key] = dict(id=key, lon=lon, lat=lat, urls=urls, license=p["license"],
                         author=", ".join(author) or p.get("geovisio:producer"), date=p.get("datetime"),
                         sequence=f["collection"], rank=p.get("geovisio:rank_in_collection"),
                         heading=p.get("view:azimuth"), fov=o.get("field_of_view"), model=o.get("camera_model"),
                         accuracy=p.get("quality:horizontal_accuracy"), roll=p.get("pers:roll"), pitch=p.get("pers:pitch"))
    return sorted(data.values(), key=lambda p:(p["sequence"], p["rank"] or 0, p["id"])), excluded


def get_picture(row, work):
    path = image_path(work, row)
    if path.is_file():
        return "cached"
    failures = []
    for variant in ["sd", "hd", "thumb"]:
        if variant not in row["urls"]:
            continue
        try:
            content = fetch(row["urls"][variant], HOSTS)
            if len(content) > 40000000 or not content.startswith(b"\xff\xd8"):
                raise ValueError("invalid-image")
            rgb = cv2.imdecode(np.frombuffer(content, np.uint8), cv2.IMREAD_REDUCED_COLOR_8)
            if rgb is None or min(rgb.shape[:2]) < 20:
                raise ValueError("invalid-image")
            tmp = path.with_suffix(".part")
            tmp.write_bytes(content)
            tmp.replace(path)
            return variant
        except ValueError as e:
            error = str(e)
            failures.append(error)
            if error == "connection":
                break
    # The federated index sometimes retains references missing from the
    # original instance. Check the source record as well as every image size.
    missing = {"http-404", "http-410"}
    if failures and set(failures) <= missing:
        hosts = {urlparse(url).netloc for url in row["urls"].values()}
        if len(hosts) == 1:
            origin = f'https://{hosts.pop()}/api/collections/{UUID(row["sequence"])}/items/{UUID(row["id"])}'
            try:
                fetch(origin, HOSTS)
            except ValueError as exc:
                if str(exc) in missing:
                    return "unavailable:" + str(exc)
    return "failed:" + (failures[-1] if failures else "no-source")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--work", type=Path, default=WORK)
    parser.add_argument("--refresh", action="store_true")
    parser.add_argument("--jobs", type=int, default=8)
    args = parser.parse_args()
    work = args.work
    (work / "sd").mkdir(parents=True, exist_ok=True)
    districts = json.loads((work.parent / "wijken.json").read_text())["features"]
    if len(districts) != 17 or any(f["properties"]["gemeentecode"] != "GM0228" for f in districts):
        raise ValueError("Expected the CBS boundaries of Ede")
    boundary = shapely.union_all([shapely.geometry.shape(f["geometry"]) for f in districts])
    path = work / "index.json.gz"
    if args.refresh or not path.is_file():
        bounds = [round(v + d, 5) for v,d in zip(boundary.bounds, [-.00001,-.00001,.00001,.00001])]
        items = {f["id"]: f for f in pages(bounds)}
        if not items:
            raise ValueError("Empty inventory")
        path.write_bytes(gzip.compress(json.dumps({"features":list(items.values())}).encode()))
    with gzip.open(path) as src:
        items = json.load(src)["features"]
    rows, skipped = select(items, boundary)
    inventory = {"bbox":len(items), "excluded":skipped, "pictures":rows}
    (work / "inventory.json").write_text(json.dumps(inventory, separators=(",",":")))
    print("Selected", len(rows), skipped, Counter(p["fov"] for p in rows), flush=True)
    result = Counter()
    with ThreadPoolExecutor(max_workers=args.jobs) as pool, (work / "fetch.log").open("w") as out:
        for i, (row, status) in enumerate(zip(rows, pool.map(lambda r:get_picture(r, work), rows)), 1):
            print(row["id"], status, file=out, flush=True)
            result[status] += 1
            if i % 200 == 0:
                print(i, result, flush=True)
    print("Final", result)
    if any(key.startswith("failed:") for key in result):
        raise SystemExit("Some pictures could not be fetched. Retry without --refresh.")


if __name__ == "__main__":
    main()
