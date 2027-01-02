"""Run the two facade specialists on geo-located wall proposals after ADE segmentation."""
import argparse
import json
from pathlib import Path
import time

import cv2
import numpy as np
import torch

from ede_panoramax_geo import bearings, build_index, positions, project
from ede_panoramax_cache import WORK, image_path, mask_path, revision, unavailable
from ede_panoramax_seg import views
from ede_panoramax_vision import extract, FacadeModels


def analyse(work, index, loc, row, delta, observations):
    path = image_path(work, row)
    pano = row["fov"] == 360
    seg = cv2.imread(str(mask_path(work,row)),cv2.IMREAD_UNCHANGED)
    if seg is None or seg.shape != (96,384 if pano else 96,3):
        raise ValueError(f'Bad segmentation for {row["id"]}')
    masks = np.split(seg, 4 if pano else 1, axis=1)
    result = dict(id=row["id"], delta=None if delta is None else round(delta,1), candidates=[],
                  planes=len(masks), buildingPixels=int(np.isin(seg[:,:,0],[1,25,48]).sum()))
    if result["buildingPixels"] < 52:
        result["status"] = "no-building"
        return result
    if row["heading"] is None:
        result["status"] = "no-heading"
        return result
    image = cv2.imread(str(path))
    aspect = 1 if pano else image.shape[1]/image.shape[0]
    projected = [(turn,r) for turn in range(len(masks)) for r in project(index,loc,row,aspect,turn)]
    if not projected:
        result["status"] = "no-residential-view"
        return result
    result["status"] = "obstructed"
    planes = views(image, pano, 768)
    for turn,r in projected:
        item = extract(masks[turn], planes[turn], r, aspect)
        if item is None:
            continue
        item["turn"] = turn
        observations.append(item)
        result["candidates"].append(item)
        result["status"] = "candidate"
    return result


def run(work, watch=False):
    cv2.setNumThreads(1)
    torch.set_num_threads(4)
    data = json.loads((work / "inventory.json").read_text())["pictures"]
    index = build_index(work)
    version = revision(work)
    out = work/"measures"/version
    out.mkdir(exist_ok=True, parents=True)
    (out/"blocks.json").write_text(json.dumps(index[4], separators=(",",":")))
    (work/"current.txt").write_text(version)
    xy = positions(data)
    delta = bearings(data,xy)
    net = None
    count, samples = 0, 0
    idle = time.monotonic()
    print("Measurements", version, "housing blocks",len(index[4]),flush=True)
    while True:
        ready, missing = [], set()
        for i,row in enumerate(data):
            mask = mask_path(work,row)
            target = out/(row["id"]+".json")
            image = image_path(work,row)
            if not image.exists() or not mask.exists() or image.stat().st_mtime_ns>mask.stat().st_mtime_ns:
                missing.add(row["id"])
            elif not target.exists() or mask.stat().st_mtime_ns>target.stat().st_mtime_ns:
                ready.append((i,row,target))
        if not ready:
            pending = missing - unavailable(work).keys()
            if not watch or not pending or time.monotonic()-idle>180:
                print("Remaining", len(pending), "unavailable", len(missing)-len(pending), flush=True)
                if pending:
                    raise SystemExit("Missing inputs. Resume after segmenting the remaining pictures.")
                return
            time.sleep(6)
            continue
        for j in range(0,len(ready),72):
            observations = []
            results = [(target,analyse(work,index,xy[i],row,delta[i],observations))
                       for i,row,target in ready[j:j+72]]
            if observations and net is None:
                net = FacadeModels(work)
            for k in range(0,len(observations),16):
                net(observations[k:k+16])
            for target, row in results:
                tmp = target.with_suffix(".part")
                tmp.write_text(json.dumps(row,separators=(",",":"),allow_nan=False))
                tmp.replace(target)
            count += len(results)
            samples += len(observations)
        print("Processed",count,"photos,",samples,"crops",flush=True)
        idle = time.monotonic()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--work", type=Path, default=WORK)
    parser.add_argument("--watch", action="store_true")
    args = parser.parse_args()
    run(args.work, args.watch)
