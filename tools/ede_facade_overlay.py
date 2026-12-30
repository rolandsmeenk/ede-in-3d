"""Apply a separate, optional research bake after all existing reviews and profiles."""

import gzip
import json
import math
import shutil
from collections import defaultdict
from pathlib import Path

from ede_facade_eval import BAKE, COLORS
from ede_facade_model import digest, physical
from ede_facade_views import walls

ASSETS = Path(__file__).resolve().parents[1] / "assets"
IDENTITY_FIELDS = ("bagId", "wallId", "a", "b", "height", "baseOffset", "minY", "wallType")


def protected(wall, murals):
    if wall.get("buildingType") == "landmark" or wall["wallType"] != "street":
        return True
    for x0, _, z0, x1, _, z1 in murals:
        if (
            min(wall["a"][0], wall["b"][0]) <= x1 + 1
            and max(wall["a"][0], wall["b"][0]) >= x0 - 1
            and min(wall["a"][1], wall["b"][1]) <= z1 + 1
            and max(wall["a"][1], wall["b"][1]) >= z0 - 1
        ):
            return True
    return False


def combine(wall, old, obs):
    """Preserve surveyed layouts as a unit (including indices into openings)."""
    if old and (old["wallType"] == "shared" or old.get("motorway") or old.get("a12") or old.get("rail")):
        return old
    if not 0.75 <= obs["confidence"] <= 1 or len({s["imageId"] for s in obs["sources"]}) < 2:
        raise ValueError("Unreliable or single-source automatic proposal")
    if any(not isinstance(s.get("creator"), str) or not s["creator"] or "url" in s for s in obs["sources"]):
        raise ValueError("Missing or unexpected attribution")
    checked = BAKE["checked_observations"]([obs], {BAKE["key"](wall): wall})[BAKE["key"](wall)]
    boxes = checked["openings"]
    if (
        len(boxes) != len(obs.get("openings", []))
        or any(not physical(o, wall) for o in boxes)
        or any(BAKE["overlap"](a, b) > 0.05 for i, a in enumerate(boxes) for b in boxes[:i])
    ):
        raise ValueError("Unsafe automatic layout")
    result = dict(old) if old else {k: wall[k] for k in IDENTITY_FIELDS}
    reviewed = result.get("status") == "observed"
    changed = False
    for prop in (*COLORS, "wallMaterial", "storeySpacing"):
        if prop in checked and (not reviewed or prop not in result):
            result[prop] = checked[prop]
            changed = True
    if boxes and (not reviewed or result.get("layoutMeasured") is False) and not result.get("detail"):
        result["openings"] = [{k: o[k] for k in ("kind", "x", "y", "width", "height")} for o in boxes]
        result.pop("layoutMeasured", None)
        result["layoutStatus"] = "automatic"
        changed = True
    if not changed:
        return old
    result.setdefault("openings", [])
    if not reviewed:
        result.update(status="automatic", confidence=obs["confidence"])
    credits = list(result.get("sources", []))
    for source in checked["sources"]:
        if not any(s.get("imageId") == source["imageId"] for s in credits):
            credits.append({k: source[k] for k in ("imageId", "capturedAt", "creator")})
    result["sources"] = credits
    return BAKE["rounded"](result)


def overlay(catalogue, automatic, output):
    if output.name != "ede-facades.json" or output.resolve().is_relative_to(ASSETS.parent):
        raise ValueError("Use a separate local staging folder outside the checkout, ending in ede-facades.json")
    data = BAKE["load"](automatic, "observations")
    if data.get("method") != "automatic" or data.get("catalogue") != digest(catalogue):
        raise ValueError("Expected separate automatic observations from this exact catalogue")
    observations = {BAKE["key"](o): o for o in data["observations"]}
    if len(observations) != len(data["observations"]):
        raise ValueError("Repeated automatic wall")
    manifest = json.loads((ASSETS / "ede-facades.json").read_text())
    murals = [r["bounds"] for r in json.loads((ASSETS / "ede-murals/placements-v1.json").read_text())["sites"]]
    bags = {key[0] for key in observations}
    targets, shared = {}, defaultdict(list)
    if bags:
        for w in walls(catalogue):
            if w["bagId"] in bags:
                if w["wallType"] == "shared":
                    shared[w["bagId"]].append(w)
                if BAKE["key"](w) in observations:
                    targets[BAKE["key"](w)] = w
    if set(targets) != set(observations):
        raise ValueError("Automatic proposal does not match exact catalogue release")
    by_bag = defaultdict(list)
    numbers = {b[-16:] for b in bags}
    # Search all neighbouring cells and other layers before adding or replacing a plane.
    layers = ("tiles", "railTiles", "a12Tiles", "a30Tiles")
    for layer in layers:
        for name in manifest.get(layer, {}).values():
            if not bags:
                break
            for row in json.loads(gzip.decompress((ASSETS / name).read_bytes()))["walls"]:
                if row["bagId"][-16:] in numbers:
                    by_bag[row["bagId"][-16:]].append((name, row))
    updates, added = defaultdict(dict), defaultdict(list)

    def insert(row):
        cell = ",".join(str(math.floor((a + b) / (2 * manifest["tileSize"]))) for a, b in zip(row["a"], row["b"]))
        name = manifest["tiles"].setdefault(cell, "ede-facades/" + cell.replace(",", "_") + ".json.gz")
        added[name].append(row)

    applied = set()
    for identity, wall in sorted(targets.items()):
        if protected(wall, murals):
            continue
        hits = [(name, r) for name, r in by_bag[identity[0][-16:]] if BAKE["same_wall"](wall, r)]
        if len(hits) > 1:
            continue
        name, old = hits[0] if hits else (None, None)
        new = combine(wall, old, observations[identity])
        if new == old:
            continue
        if old:
            updates[name][BAKE["key"](old)] = new
        else:
            insert(new)
        applied.add(identity[0])
    for bag in sorted(applied):
        for w in shared[bag]:
            if not any(BAKE["same_wall"](w, r) for _, r in by_bag[bag[-16:]]):
                insert({k: w[k] for k in IDENTITY_FIELDS} | {"openings": [], "status": "inferred"})
    for layer in layers:
        for name in manifest.get(layer, {}).values():
            src, dst = ASSETS / name, output.parent / name
            dst.parent.mkdir(parents=True, exist_ok=True)
            if name in updates or name in added:
                rows = json.loads(gzip.decompress(src.read_bytes()))["walls"] if src.exists() else []
                rows = [updates[name].get(BAKE["key"](r), r) for r in rows] + added[name]
                BAKE["save"](dst, {"version": 2, "walls": rows})
            else:
                shutil.copyfile(src, dst)
    if applied:
        BAKE["save"](output, manifest)
    else:
        shutil.copyfile(ASSETS / "ede-facades.json", output)
    return {"appliedBuildings": len(applied), "changedTiles": len(updates.keys() | added.keys())}
