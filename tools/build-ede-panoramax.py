"""Join compatible independent observations. This stage never generates window coordinates."""
import argparse
from collections import Counter, defaultdict
import hashlib
import json
import math
from pathlib import Path
from statistics import median
import subprocess

from ede_map import ROOT, read_packed
from ede_panoramax_cache import WORK, revision, unavailable, up_to_date, image_path
from ede_panoramax_geo import positions
FIELDS = ["color", "material", "windows"]


def independent(items):
    return any(math.dist(a["xy"], b["xy"]) >= 3 for i,a in enumerate(items) for b in items[:i])


def rejection(row, entry, m):
    if m.get("reject"):
        return m["reject"]
    if row["accuracy"] is not None and row["accuracy"] > 9:
        return "position"
    if abs(row["roll"] or 0) > 15 or abs(row["pitch"] or 0) > 15:
        return "tilt"
    # Without a calibrated lens also require a compatible direction of travel.
    if not row["fov"] and (entry["delta"] is None or entry["delta"] > 24):
        return "uncertain-lens"
    if m["incidence"] < .54 or m["distance"] > 42:
        return "oblique-or-far"
    if m["support"] < .24 or m["wall"] < .14 or m["width"] < 10:
        return "insufficient-wall"
    return None


def quality(m):
    # A relative ranking, not a calibrated probability.
    return (.30*m["support"] + .24*m["incidence"] + .22*m["wall"] +
            .14*min(1,m["width"]/36) + .10*(1-m["distance"]/50))


def consensus(rows, values, compatible, minimum=2):
    if len(rows) < minimum:
        return []
    chosen = []
    for value in values:
        agreeing = [r for r,v in zip(rows,values) if compatible(value,v)]
        if len(agreeing) >= max(minimum, math.ceil(.60*len(rows))) and independent(agreeing):
            chosen.append(agreeing)
    return max(chosen,key=lambda g:(len(g),sum(map(quality,g))),default=[])


def evidence(group, n):
    return dict(sources=[o["id"] for o in group], eligible=n, agreement=round(len(group)/n,3))


def refine(items):
    # Use at most one plane from each panorama per block, even at the seam.
    unique = {}
    for item in sorted(items,key=quality,reverse=True):
        unique.setdefault(item["id"], item)
    rows = list(unique.values())
    if not independent(rows):
        return {}
    result = {}
    colors = [r for r in rows if r.get("color")]
    common = consensus(colors,[r["color"] for r in colors],lambda a,b:math.dist(a,b)<=40)
    if common:
        rgb = [round(median(v)) for v in zip(*(r["color"] for r in common))]
        result["color"] = dict(rgb=rgb, **evidence(common,len(colors)))
    votes, labels = [], []
    for r in rows:
        sorted_scores = sorted(r["materials"].items(),key=lambda x:-x[1])
        (label,score),(_,second) = sorted_scores[:2]
        if label == "unknown" or score < .55 or score-second < .17:
            continue
        votes.append(r)
        labels.append(label)
    common = consensus(votes, labels, lambda a,b:a==b)
    if common and len(common) >= math.ceil(.45*len(rows)):
        result["material"] = dict(kind=labels[votes.index(common[0])], **evidence(common,len(votes)))
    # Require actual neighbouring openings. Prefer no rhythm over a single
    # window, reflections in parked cars, a guessed FOV or inconsistent views.
    windows = [r for r in rows if r["fov"] and r.get("windows") and r["incidence"] >= .60
               and r["distance"]<=30 and r["width"]>=15]
    def similar(a,b):
        return (abs(a["spacing"]-b["spacing"])<=.30*min(a["spacing"],b["spacing"])
                and abs(a["fraction"]-b["fraction"])<=.17 and abs(a["height"]-b["height"])<=.52)
    common = consensus(windows,[r["windows"] for r in windows],similar)
    if common:
        result["windows"] = {k:round(median(o["windows"][k] for o in common),2)
                             for k in ["spacing","height","fraction"]}
        result["windows"].update(evidence(common,len(windows)))
    return result


def source(r):
    # Link only to public Panoramax assets. No images or personal EXIF in the output.
    return dict(author=r["author"],date=r["date"][:10],license=r["license"],
                link=r["urls"].get("sd", r["urls"].get("hd")))


def manual_ids():
    source = ('import {HOUSING_BLOCKS as reviewed} from "./js/ede-housing-blocks.js";'
              'console.log(JSON.stringify(Object.values(reviewed).flatMap(r=>r.pands)))')
    return set(json.loads(subprocess.check_output(
        ["node","--input-type=module","-e",source],cwd=ROOT)))


def build(work, preview=False):
    inventory = json.loads((work / "inventory.json").read_text())
    indexed = inventory["pictures"]
    misses = unavailable(work)
    absent = {r["id"]:misses[r["id"]] for r in indexed
              if r["id"] in misses and not image_path(work,r).exists()}
    photos = [r for r in indexed if r["id"] not in absent]
    positions_rd = positions(photos)
    location = work / "measures" / (work/"current.txt").read_text().strip()
    if not preview and location.name != revision(work):
        raise ValueError("Inputs have changed. Run analyse-ede-panoramax.py before publishing profiles.")
    blocks = json.loads((location/"blocks.json").read_text())
    data = read_packed(ROOT/"assets/ede-housing-profiles.json.gz")
    src = {r["id"]:r for r in photos}
    observed = defaultdict(list)
    candidates, statuses, skipped = Counter(), Counter(), Counter()
    seen, planes = set(), 0
    for i,r in enumerate(photos):
        key = r["id"]
        path = location / (key+".json")
        if not up_to_date(work, r, path):
            statuses["missing"] += 1
            continue
        photo = json.loads(path.read_text())
        if photo["id"] != key or key in seen:
            raise ValueError("Duplicate or mislinked photograph")
        if photo["planes"] != (4 if r["fov"] == 360 else 1):
            raise ValueError(f"Incorrect number of views for {key}")
        seen.add(key)
        statuses[photo["status"]] += 1
        planes += photo["planes"]
        for m in photo["candidates"]:
            block = m["block"]
            candidates[block] += 1
            reason = rejection(r,photo,m)
            if reason:
                skipped[reason] += 1
                continue
            observed[block].append(dict(m, xy=positions_rd[i], id=key, fov=r["fov"]))
    reviewed = manual_ids()
    details, runtime, used, summary = [], [], set(), Counter()
    counts = defaultdict(Counter)
    for b in blocks:
        counts[b["area"]]["blocks"] += 1
        counts[b["area"]]["pands"] += len(b["pands"])
    for ix in sorted(candidates):
        b = blocks[ix]
        area = counts[b["area"]]
        area["candidates"] += 1
        fields = refine(observed[ix])
        record = dict(**b, candidates=candidates[ix], usable=len({m["id"] for m in observed[ix]}))
        if reviewed.intersection(b["pands"]):
            record["status"] = "manual"
        elif not fields:
            record["status"] = "no-consensus" if observed[ix] else "insufficient"
        else:
            record["status"] = "accepted"
            area["updated"] += 1
            area["updatedPands"] += len(b["pands"])
            ids = {key for f in fields.values() for key in f["sources"]}
            used.update(ids)
            visible = sorted({p for m in observed[ix] if m["id"] in ids for p in m["pands"]})
            summary["pands"] += len(b["pands"])
            summary["projected"] += len(visible)
            summary["multi"] += int(len(b["pands"])>1)
            key = min(b["pands"])
            record.update(key=key, projected=visible, **fields)
            spec = dict(**b,key=key)
            for k, field in fields.items():
                spec[k] = {n:v for n,v in field.items() if n not in ("sources","agreement","eligible")}
                summary[k] += 1
                area[k] += 1
            runtime.append(spec)
        summary[record["status"]] += 1
        details.append(record)
    report = dict(version=1, inventory=inventory["bbox"], excluded=inventory["excluded"],
                  indexed=len(indexed), unavailable=absent,
                  photos=len(photos), panoramas=sum(r["fov"]==360 for r in photos),
                  missingFov=sum(not r["fov"] for r in photos), analyzed=len(seen), planes=planes,
                  statuses=statuses, exclusions=skipped, candidates=sum(candidates.values()),
                  housingBlocks=len(blocks), candidateBlocks=len(candidates), usedPhotos=len(used),
                  totals=summary, areas=counts, blocks=details,
                  pictures={key:source(src[key]) for key in sorted(used)},
                  revision=location.name, inventoryHash=hashlib.sha256((work/"inventory.json").read_bytes()).hexdigest())
    print(json.dumps({k:v for k,v in report.items() if k not in ("blocks","areas","pictures")}, indent=2))
    print("Areas", [(data["areas"][k],v["updated"]) for k,v in counts.items() if v["updated"]])
    if not preview and (len(seen)!=len(photos) or not seen):
        raise ValueError("Incomplete inference. The current profiles were left unchanged.")
    target = work/"preview.json" if preview else ROOT/"tools/data/ede-panoramax-report.json"
    target.write_text(json.dumps(report,indent=2,ensure_ascii=False,sort_keys=True)+"\n")
    if not preview:
        out = ROOT/"js/ede-panoramax-blocks.js"
        out.write_text("// Generated by tools/build-ede-panoramax.py. Attribution: tools/data/ede-panoramax-report.json\n"
                       "export const PANORAMAX_BLOCKS = [\n" +
                       "".join("  "+json.dumps(row,separators=(",",":"))+",\n" for row in runtime)+"];\n")
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--work", type=Path, default=WORK)
    parser.add_argument("--preview", action="store_true", help="Only write an interim report outside the project")
    args = parser.parse_args()
    build(args.work, args.preview)
