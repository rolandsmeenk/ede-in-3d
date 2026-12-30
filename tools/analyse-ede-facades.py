#!/usr/bin/env python3
"""Offline façade research. Only explicitly selected, calibrated proposals can enter a separate bake."""

import argparse
import json
import os
import tempfile
from collections import Counter, defaultdict
from contextlib import ExitStack
from hashlib import sha256
from pathlib import Path

import cv2
from ede_facade_eval import BAKE, accepted, calibrate, consensus, floors, metrics, split_groups, storey_error
from ede_facade_model import EXTRACT, PPM, Segmenter, digest, measure
from ede_facade_views import Views, atomic, discover, walls

HERE = Path(__file__).resolve().parent
DATA = HERE / "data"
# Recorded UVs (bottom left origin) in commit 3e92e9cc, assets/ede-facades.json.
ATLAS = "84da60bc6d81f491618564078b38cb7dc2e4f461b5cfa47f005d3e46e851fc2a"
RANGES = [(0.009, 0.417, 0.581, 0.996), (0.009, 0.206, 0.419, 0.408), (0.437, 0.208, 0.989, 0.408)]
PILOT = ("Grotestraat", "Marktplein", "Kolkakkerweg", "Veldhuizen", "Bennekom", "Torenstraat", "Oude Kerk")


def archived(path, controlled):
    if not path:
        return {}
    if digest(path) != ATLAS:
        raise ValueError("Expected the credited Ede pilot atlas from 3e92e9cc")
    atlas = cv2.imread(str(path), cv2.IMREAD_COLOR)[:, :, ::-1]
    h, w = atlas.shape[:2]
    items = defaultdict(list)
    for spec, (u, v, s, t) in zip(
        EXTRACT["read"](DATA / "ede-facade-photo-crops.json")["crops"], RANGES, strict=True
    ):
        canonical = controlled.get(BAKE["key"](spec))
        if canonical is None:
            continue
        x, y, width, height = spec["rect"]
        block = atlas[round((1 - t) * h) : round((1 - v) * h), round(u * w) : round(s * w)]
        rgb = cv2.resize(block, (round(width * PPM), round(height * PPM)))
        source = {k: spec[k] for k in ("creator", "capturedAt", "imageId")}
        items[canonical].append(
            (
                cv2.cvtColor(rgb, cv2.COLOR_RGB2RGBA),
                [x, y, x + width, y + height],
                {"quality": 0.5, "partial": True},
                source,
            )
        )
    return items


def area(w, controls, market):
    bag, street, kind = w["bagId"][-16:], w["street"], w["buildingType"]
    if BAKE["key"](w) in controls:
        if bag.endswith("30468"):
            return "Oude Kerk"
        if street == "Torenstraat":
            return "Torenstraat"
    if street == "Grotestraat" and kind in ("shop", "mixed-use"):
        return "Grotestraat"
    if bag in market and any(BAKE["same_wall"](w, row) for row in market[bag]):
        return "Marktplein"
    if street == "Kolkakkerweg" and kind == "terraced":
        return "Kolkakkerweg"
    district = (w.get("neighbourhood") or "")[:8]
    if district == "BU022803" and kind == "apartments":
        return "Veldhuizen"
    if district == "BU022830" and street == "Dorpsstraat" and w["a"][1] > 4100:
        return "Bennekom"


def selected(args, controls, market):
    for w in walls(args.catalogue):
        if w["wallType"] != "street":
            continue
        if args.bag and w["bagId"][-16:] not in args.bag:
            continue
        if args.street and w["street"].casefold() != args.street.casefold():
            continue
        if args.bounds:
            x0, z0, x1, z1 = args.bounds
            x, z = [(a + b) / 2 for a, b in zip(w["a"], w["b"])]
            if not (x0 <= x <= x1 and z0 <= z <= z1):
                continue
        label = area(w, controls, market) if args.pilot else "selection"
        if label:
            yield label, w


def infer(args, wall, views, historical, model, base_hash):
    choices, reason = views.candidates(wall)
    if not (choices or historical):
        return {"reasons": [reason]}
    if not model:
        return {"reasons": ["no-model"]}
    inputs = [(info, meta, sha, mask.tobytes().hex()) for info, mask, meta, _, sha in choices]
    if historical and not choices:
        inputs = [ATLAS, [v[1] for v in historical]]
    key = sha256(json.dumps([base_hash, inputs, wall], sort_keys=True).encode()).hexdigest()
    path = args.work / "cache" / key[:2] / (key + ".json")
    if path.exists():
        record = EXTRACT["read"](path)
        if all((args.work / v["overlay"]).exists() for v in record["views"]):
            return record
    crops = (views.crop(wall, item) for item in choices) if choices else iter(historical)
    results = []
    try:
        for i, (rgba, bounds, info, source) in enumerate(crops):
            value, overlay = measure(model, rgba, wall, bounds)
            name = f"cache/{key[:2]}/{key}-{i}.png"
            if not args.dry_run:
                path.parent.mkdir(parents=True, exist_ok=True)
                if not cv2.imwrite(str(args.work / name), overlay[:, :, ::-1]):
                    raise OSError("Could not save local review overlay")
            results.append(dict(value, **info, source=source, overlay=name))
    except (ValueError, cv2.error):
        return {"reasons": ["invalid-projection"]}
    record = dict(consensus(wall, results), views=results)
    if not choices:
        record["reasons"].append("partial-archive")
    if not args.dry_run:
        atomic(path, record)
    return record


def checked_controls(known, refs, geometry):
    # The bake stores identities in dictionary keys only. Reattach the BAG for
    # calibration support counts, never infer a reference label from geometry.
    controls = BAKE["checked_observations"](refs, geometry)
    canonical = {}
    for ref, _, ident in EXTRACT["reviewed_walls"](known, refs):
        canonical[BAKE["key"](ref)] = ident
        if ident not in controls:
            continue
        truth = controls[ident]
        truth["bagId"] = ident[0]
        if "reviewedStoreys" in ref:
            n = ref["reviewedStoreys"]
            if type(n) is not int or n < 1 or truth.setdefault("reviewedStoreys", n) != n:
                raise ValueError("Invalid or conflicting surveyed storey count")
    return controls, canonical


def compare(controls, records, baseline, orthos, folds):
    by_fold = {}
    for fold in ("calibration", "test"):
        samples, original, ortho, paired, paired_ortho, complete = [], [], [], [], [], []
        storeys, profile_storeys = [], []
        for identity, truth in controls.items():
            if folds[identity[0][-16:]] != fold or not truth.get("openings") or truth.get("occludedKinds"):
                continue
            if identity in baseline:
                original.append((truth["openings"], baseline[identity]["openings"]))
                if truth.get("reviewedStoreys") and baseline[identity]["openings"]:
                    profile_storeys.append((truth["reviewedStoreys"], len(floors(baseline[identity]["openings"]))))
            rec = records.get(identity)
            if not rec or "candidate" not in rec:
                continue

            # The atlas contains selected details, not the complete street elevation.
            def covered(o, views=rec["views"]):
                return any(
                    max(0, min(o["x"] + o["width"], x1) - max(o["x"], x0))
                    * max(0, min(o["y"] + o["height"], y1) - max(o["y"], y0))
                    >= 0.85 * o["width"] * o["height"]
                    for v in views
                    for x0, y0, x1, y1 in [v["bounds"]]
                )

            target = [o for o in truth["openings"] if covered(o)]
            proposal = (target, rec["candidate"].get("openings", []))
            samples.append(proposal)
            if not any(v.get("partial") for v in rec["views"]):
                complete.append(proposal)
                if truth.get("reviewedStoreys") and rec["attributes"]["storeys"] == "derived":
                    storeys.append((truth["reviewedStoreys"], rec["visibleRows"]))
            if identity in baseline:
                paired.append((proposal, (target, [o for o in baseline[identity]["openings"] if covered(o)])))
            if identity in orthos:
                ortho.append((target, [o for o in orthos[identity].get("openings", []) if covered(o)]))
                paired_ortho.append(proposal)
        by_fold[fold] = {
            "imageWalls": len(samples),
            "proposals": metrics(samples),
            "orthofacade": metrics(ortho) if ortho else None,
            "pairedOrthofacadeWalls": len(ortho),
            "pairedWithOrthofacade": metrics(paired_ortho) if ortho else None,
        }
        by_fold[fold]["proposals"]["visibleRows"] = metrics(complete)["visibleRows"]
        by_fold[fold]["proposals"]["storeys"] = storey_error(storeys)
        if fold == "test":
            by_fold[fold].update(
                profileWalls=len(original),
                profile=metrics(original),
                pairedProfileWalls=len(paired),
                pairedWithProfile=metrics([a for a, _ in paired]) if paired else None,
                pairedProfile=metrics([b for _, b in paired]) if paired else None,
            )
            by_fold[fold]["profile"]["storeys"] = storey_error(profile_storeys)
    return by_fold


def run(args):
    reference = EXTRACT["read"](args.controls)
    if reference.get("method") == "automatic":
        raise ValueError("Controls must be independent manual observations")
    refs = reference["observations"]
    folds = split_groups(EXTRACT["read"](args.split), refs)
    bags = {r["bagId"] for r in refs}
    known = [w for w in walls(args.catalogue) if w["bagId"] in bags]
    present = {w["bagId"] for w in known}
    # Resolve reviewed coordinate drift using the very same direction/offset check as the bake.
    refs = [r for r in refs if r["bagId"] in present]
    geometry = BAKE["checked_walls"](known)
    controls, canonical = checked_controls(known, refs, geometry)
    archive = archived(args.pilot_atlas, canonical)
    market = defaultdict(list)
    for w in EXTRACT["read"](DATA / "ede-square-facades/marktplein.json")["walls"]:
        market[w["bagId"][-16:]].append(w)
    frame, ground = EXTRACT["scene_frame"](), EXTRACT["Ground"]()
    if args.fetch:
        args.images.mkdir(parents=True, exist_ok=True)
        for _, wall in selected(args, controls, market):
            discover(args.images, frame, wall, args.limit)
    metadata = sorted(
        set(
            args.metadata
            + list(args.images.glob("mapillary-*.json"))
            + [p for p in (args.images / "metadata.json", args.images / "panos.json") if p.exists()]
        )
    )
    views = Views(args.catalogue, args.images, frame, ground, metadata)
    model = None
    if args.models:
        try:
            model = Segmenter(args.models, args.device)
        except (FileNotFoundError, ImportError):
            print("Model unavailable. Measurements disabled.")
    deps = [
        HERE / name
        for name in (
            "analyse-ede-facades.py",
            "ede_facade_eval.py",
            "ede_facade_model.py",
            "ede_facade_head.py",
            "ede_facade_views.py",
            "extract-ede-facades.py",
            "ede_facade_ground.py",
            "build-ede-facades.py",
            "data/ede-facade-photo-crops.json",
        )
    ]
    base = [model.version if model else None, *map(digest, deps)]
    # Only the small, fixed control set is retained. All other walls stream through the same cache.
    records = {
        BAKE["key"](w): infer(args, w, views, archive.get(BAKE["key"](w)), model, base)
        for w in known
        if BAKE["key"](w) in controls and w["wallType"] == "street"
    }
    # A corner panorama may also show a test building. Withhold it in its entirety.
    test_images = {
        s["imageId"]
        for k, r in records.items()
        if folds[k[0][-16:]] == "test"
        for s in r.get("candidate", {}).get("sources", [])
    }
    calibration = calibrate(
        [
            (r, controls[k])
            for k, r in records.items()
            if "candidate" in r
            and folds[k[0][-16:]] == "calibration"
            and not any(s["imageId"] in test_images for s in r["candidate"]["sources"])
            and controls[k].get("openings")
            and not controls[k].get("occludedKinds")
        ]
    )
    test = {b for b in present if folds[b[-16:]] == "test"}
    profiles, _, _ = BAKE["fitting_context"](geometry, controls, {}, test)
    baseline = {
        k: style
        for k in controls
        if k[0] in test and (style := BAKE["fit_style"](k, geometry[k], profiles, {}, {}))
    }
    orthos = {}
    if args.orthofacade:
        data = EXTRACT["load_metadata"](metadata)
        for row in EXTRACT["from_orthofacade"](args.orthofacade, {}, known, frame, data, set()):
            orthos[BAKE["key"](row)] = row
    report = {
        "version": 1,
        "cameras": views.count,
        "invalid": dict(views.errors),
        "calibration": calibration,
        "catalogue": digest(args.catalogue),
        "controls": digest(args.controls),
        "split": digest(args.split),
        "model": model.version if model else None,
        "metrics": compare(controls, records, baseline, orthos, folds),
    }
    counts, ids, reasons = defaultdict(Counter), defaultdict(lambda: defaultdict(set)), defaultdict(Counter)
    if not args.dry_run:
        args.work.mkdir(parents=True, exist_ok=True)
    with ExitStack() as stack:
        if not args.dry_run:
            tmp = Path(stack.enter_context(tempfile.TemporaryDirectory(dir=args.work)))
            review = stack.enter_context((tmp / "review.jsonl").open("w"))
            output = stack.enter_context((tmp / "automatic.json").open("w"))
            output.write(
                '{"version":1,"method":"automatic","catalogue":"' + report["catalogue"] + '","observations":['
            )
        first = True
        for label, w in selected(args, controls, market):
            identity = BAKE["key"](w)
            record = records.get(identity) or infer(args, w, views, archive.get(identity), model, base)
            obs = accepted(record, calibration) if "candidate" in record else None
            if obs and (identity[0][-16:] in folds or w["buildingType"] == "landmark"):
                obs = None
                record["reasons"].append("protected-control")
            visible = any(v["visible"] > 0.20 for v in record.get("views", []))
            status = "accepted" if obs else "review" if "candidate" in record else "rejected"
            for category in ["found", status] + (["visible"] if visible else []):
                counts[label][category] += 1
                ids[label][category].add(w["bagId"])
            if not obs:
                reasons[label].update(record["reasons"] or ["uncalibrated"])
            if args.dry_run:
                continue
            if obs:
                output.write(("" if first else ",") + json.dumps(obs, sort_keys=True, separators=(",", ":")))
                first = False
            elif status == "review":
                review.write(
                    json.dumps(
                        dict(
                            record,
                            bagId=w["bagId"],
                            wallId=w["wallId"],
                            reasons=record["reasons"] or ["uncalibrated"],
                        ),
                        sort_keys=True,
                    )
                    + "\n"
                )
        report["areas"] = {
            name: {
                "walls": dict(counts[name]),
                "buildings": {k: len(v) for k, v in ids[name].items()},
                "reasons": dict(reasons[name]),
            }
            for name in (PILOT if args.pilot else ["selection"])
        }
        if not args.dry_run:
            output.write("]}\n")
            output.close()
            review.close()
            for name in ("automatic.json", "review.jsonl"):
                (tmp / name).replace(args.work / name)
            atomic(args.work / "report.json", report)
    views.db.close()
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("catalogue", type=Path)
    parser.add_argument("work", type=Path, help="Local output directory outside the checkout")
    parser.add_argument("--models", type=Path)
    parser.add_argument("--images", type=Path)
    parser.add_argument("--metadata", type=Path, action="append", default=[])
    parser.add_argument("--orthofacade", type=Path)
    parser.add_argument("--split", type=Path, default=DATA / "ede-facade-ai-split.json")
    parser.add_argument("--controls", type=Path, default=DATA / "ede-facade-observations.json")
    parser.add_argument("--device", choices=["auto", "mps", "cpu"], default="auto")
    parser.add_argument("--pilot-atlas", type=Path)
    parser.add_argument("--pilot", action="store_true")
    parser.add_argument("--bag", action="append")
    parser.add_argument("--street")
    parser.add_argument("--bounds", type=float, nargs=4)
    network = parser.add_mutually_exclusive_group()
    network.add_argument("--offline", action="store_true", help="Default")
    network.add_argument("--fetch", action="store_true", help="Only for authorised Mapillary API use")
    parser.add_argument("--limit", type=int, default=20, help="Maximum images per search cell")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    args.images = args.images or args.work / "images"
    args.bag = [s[-16:] for s in args.bag or []]
    if args.fetch and (args.dry_run or not 1 <= args.limit <= 100 or not os.getenv("MAPILLARY_TOKEN")):
        parser.error("--fetch requires MAPILLARY_TOKEN, limit 1..100 and a writable run")
    if any(p.resolve().is_relative_to(HERE.parent) for p in [args.work, args.images]):
        parser.error("Keep review data and images outside the checkout")
    os.umask(0o077)
    print(json.dumps(run(args)["areas"], indent=2))


if __name__ == "__main__":
    main()
