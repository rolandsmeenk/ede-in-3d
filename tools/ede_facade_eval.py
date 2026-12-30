"""Cross-view consistency, BAG-disjoint calibration and held-out comparisons."""

import itertools
import math
import runpy
from collections import defaultdict
from pathlib import Path
from statistics import median

from ede_facade_model import EXTRACT, physical

BAKE = runpy.run_path(str(Path(__file__).with_name("build-ede-facades.py")))
COLORS = ("wallColor", "frameColor", "glazingColor")
KINDS = BAKE["OPENING_TYPES"]


def centre(o):
    return o["x"] + o["width"] / 2, o["y"] + o["height"] / 2


def match(left, right, threshold=0.5):
    pairs = sorted(
        (
            (-BAKE["overlap"](a, b), i, j)
            for i, a in enumerate(left)
            for j, b in enumerate(right)
            if a["kind"] == b["kind"]
        )
    )
    used_a, used_b = set(), set()
    for neg, i, j in pairs:
        if -neg >= threshold and i not in used_a and j not in used_b:
            yield i, j
            used_a.add(i)
            used_b.add(j)


def floors(openings):
    # Rows of visible openings are a lower bound, never a count of blind storeys.
    levels = sorted(centre(o)[1] if o["kind"] == "window" else 1.4 for o in openings)
    rows = []
    for y in levels:
        if not rows or y - rows[-1] > 1:
            rows.append(y)
    return rows


def storey_error(pairs):
    return {
        "walls": len(pairs),
        "meanAbsoluteError": round(sum(abs(a - b) for a, b in pairs) / len(pairs), 3) if pairs else None,
    }


def metrics(samples):
    result = {}
    for kind in KINDS:
        errors = defaultdict(list)
        count = matched = tp = pred = truth = 0
        for expected, actual in samples:
            a = [o for o in expected if o["kind"] == kind]
            b = [o for o in actual if o["kind"] == kind]
            count += int(bool(a or b))
            truth += len(a)
            pred += len(b)
            pairs = list(match(a, b))
            tp += len(pairs)
            matched += int(bool(pairs))
            for i, j in pairs:
                errors["centre"].append(math.dist(centre(a[i]), centre(b[j])))
                for k in ("width", "height"):
                    errors[k].append(abs(a[i][k] - b[j][k]))
        result[kind] = {
            "walls": count,
            "matchedWalls": matched,
            "truth": truth,
            "predictions": pred,
            "tp": tp,
            "precision": round(tp / pred, 4) if pred else None,
            "recall": round(tp / truth, 4) if truth else None,
            "medianErrorM": {k: round(median(v), 3) for k, v in errors.items()},
        }
    result["visibleRows"] = storey_error([(len(floors(a)), len(floors(b))) for a, b in samples if a and b])
    return result


def consensus(wall, views):
    groups, reasons = [], []
    for index, v in enumerate(views):
        current = v["openings"]
        links = {j: i for i, j in match([g[0][1] for g in groups], current, 0.45)}
        for j, opening in enumerate(current):
            if j in links:
                groups[links[j]].append((index, opening))
            else:
                groups.append([(index, opening)])
    openings, residuals = [], []
    for group in groups:
        seed = group[0][1]
        if len(group) < 2:
            reasons.append("single-view-opening")
        for _, other in group[1:]:
            residuals.append(
                max(
                    math.dist(centre(seed), centre(other)),
                    abs(seed["width"] - other["width"]),
                    abs(seed["height"] - other["height"]),
                )
            )
        o = {
            "kind": seed["kind"],
            **{k: round(median(b[k] for _, b in group), 3) for k in ("x", "y", "width", "height")},
        }
        if not physical(o, wall) or any(BAKE["overlap"](o, old) > 0.05 for old in openings):
            reasons.append("overlap-or-shape")
        else:
            openings.append(o)
    openings.sort(key=lambda o: (o["y"], o["x"]))
    error = max(residuals, default=None)
    if error is None or error > 0.25:
        reasons.append("unverified-projection")
    if len({v["source"]["imageId"] for v in views}) < 2:
        reasons.append("one-camera")
    if any(v["visible"] < 0.80 or v["rejected"] for v in views):
        reasons.append("occluded-or-incomplete")
    rows = floors(openings)
    if any(not 2.1 <= b - a <= 4.5 for a, b in itertools.pairwise(rows)):
        reasons.append("storey-height")
    if isinstance(wall.get("storeys"), (int, float)) and len(rows) > wall["storeys"] + 1:
        reasons.append("storeys")
    if not openings:
        reasons.append("no-openings")
    agreement = sum(len(g) >= 2 for g in groups) / max(1, len(groups))
    quality = median(v["quality"] * v["visible"] * v.get("sharpness", 1) for v in views)
    model = median(v["modelScore"] for v in views)
    confidence = (
        0.3 * quality + 0.3 * model + 0.2 * agreement + 0.2 * (max(0, 1 - error / 0.5) if error is not None else 0)
    )
    sources = {v["source"]["imageId"]: v["source"] for v in views}
    candidate = EXTRACT["observation"](wall, confidence, list(sources.values()), openings=openings)
    attributes = {
        k: "unknown"
        for k in (
            *COLORS,
            "wallMaterial",
            "storeySpacing",
            "storeys",
            "balcony",
            "blind",
            "shutter",
            "glass",
            *KINDS,
        )
    }
    for k in COLORS:
        values = [BAKE["rgb"](v[k]) for v in views if v.get(k)]
        if values and all(math.dist(a, b) < 38 for a in values for b in values):
            candidate[k] = BAKE["hex_color"](median(channel) for channel in zip(*values))
            attributes[k] = "measured" if k == "wallColor" else "derived"
    if all(v.get("wallMaterial") == "brick" for v in views):
        candidate["wallMaterial"] = "brick"
        attributes["wallMaterial"] = "derived"
    if any(v["balconyPixels"] >= 500 for v in views):
        attributes["balcony"] = "derived"
    if any(v.get("masks", {}).get("blind", 0) > 0.02 for v in views):
        attributes["blind"] = "derived"
    if rows and not any(v.get("partial") for v in views) and "storey-height" not in reasons:
        attributes["storeys"] = "derived"
    if candidate.get("storeySpacing"):
        attributes["storeySpacing"] = "derived"
    for o in openings:
        attributes[o["kind"]] = "derived"
        if o["kind"] != "door":
            attributes["glass"] = "derived"
    return {
        "candidate": candidate,
        "attributes": attributes,
        "visibleRows": len(rows) or None,
        "crossViewErrorM": round(error, 3) if error is not None else None,
        "reasons": sorted(set(reasons)),
    }


def split_groups(split, references):
    folds = {}
    for name in ("calibration", "test"):
        for bag in split[name]:
            number = bag[-16:]
            if number in folds:
                raise ValueError("Repeated BAG across folds")
            folds[number] = name
    seen = {}
    for ref in references:
        fold = folds[ref["bagId"][-16:]]
        for source in ref["sources"]:
            key = BAKE["source_key"](source)
            if seen.setdefault(key, fold) != fold:
                raise ValueError("Image shared by calibration and test")
    return folds


def calibrate(records):
    # Full multiview controls only. Never lower a threshold to fit the held-out test.
    for cut in (0.75, 0.80, 0.85, 0.90, 0.95):
        usable = [(r, t) for r, t in records if not r["reasons"] and r["candidate"]["confidence"] >= cut]
        if len({t["bagId"] for _, t in usable}) < 3:
            continue
        scores = metrics([(t["openings"], r["candidate"]["openings"]) for r, t in usable])
        support = {
            k: len({t["bagId"] for r, t in usable if any(o["kind"] == k for o in t["openings"])}) for k in KINDS
        }
        approved = [
            k
            for k in KINDS
            if support[k] >= 3
            and scores[k]["matchedWalls"] >= 3
            and (scores[k]["precision"] or 0) >= 0.9
            and (scores[k]["recall"] or 0) >= 0.8
            and max(scores[k]["medianErrorM"].values()) <= 0.20
        ]
        if approved:
            properties = []
            for k in (*COLORS, "wallMaterial", "storeySpacing"):
                pairs = [
                    (r["candidate"][k], t[k], t["bagId"]) for r, t in usable if k in r["candidate"] and k in t
                ]
                if len({bag for _, _, bag in pairs}) < 3:
                    continue
                if k in COLORS:
                    good = median(math.dist(BAKE["rgb"](a), BAKE["rgb"](b)) for a, b, _ in pairs) <= 30
                elif k == "wallMaterial":
                    good = all(a == b for a, b, _ in pairs)
                else:
                    good = median(abs(a - b) for a, b, _ in pairs) <= 0.25
                if good:
                    properties.append(k)
            return {
                "threshold": cut,
                "kinds": approved,
                "properties": properties,
                "calibrationWalls": len(usable),
                "scores": scores,
            }
    return None


def accepted(record, calibration):
    obs = record["candidate"]
    if not calibration or record["reasons"] or obs["confidence"] < calibration["threshold"]:
        return None
    if not obs.get("openings") or any(o["kind"] not in calibration["kinds"] for o in obs["openings"]):
        return None
    # Require colour agreement from multiple sources independently of layout acceptance.
    return {
        k: v
        for k, v in obs.items()
        if k in ("bagId", "wallId", "openings", "sources", "confidence")
        or k in calibration["properties"]
        and sum(bool(view.get(k)) for view in record["views"]) >= 2
    }
