"""Local first pass. Classify the entire image, also where no BAG match exists."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
import hashlib
import json
from pathlib import Path
import time

import cv2
import numpy as np
import torch

from ede_panoramax_cache import WORK, SEG, image_path, mask_path, unavailable

SIZE = 384
MODEL_FILES = {
    "ade/config.json": "209caa9091e4632f7c8883c11170cd08ad29af68b23c09590aa4a5befb1a2a7f",
    "ade/model.safetensors": "6ae39addd01de6b1b8bde2cf677d43a5cd733424b8d186de3f95d1c51fee23f9",
    "siglip/config.json": "fe8b5fe6d5734360678fd71c11c21e1ea3364bd8598d34295d9206335973ffd7",
    "siglip/tokenizer.json": "cb9140fae3ac5122c972d37adf83e1248471a38147ad76f8215c8872c6fd8322",
    "siglip/model.safetensors": "612923381c76ec5a9bed335d1c48827e3f2e506ac31b044b63b2031fadee6a0b",
}


def check_model(work, key):
    for name, sha in MODEL_FILES.items():
        if name.startswith(key + "/"):
            with (work / name).open("rb") as src:
                if hashlib.file_digest(src, "sha256").hexdigest() != sha:
                    raise ValueError(f"Unexpected weights or configuration: {name}")


def device():
    return "mps" if torch.backends.mps.is_available() else "cpu"


@lru_cache(maxsize=12)
def rays(width, height, size):
    # 90 degree tangent planes with the horizon at half height, increasing yaw clockwise.
    t = (np.arange(size, dtype=np.float32) + .5) * 2 / size - 1
    x, y = np.meshgrid(t, t)
    u = width * (.5 + np.arctan(x)/(2*np.pi)) - .5
    v = height * (.5 + np.arctan(y / np.sqrt(1+x*x))/np.pi) - .5
    return [(u + i*width/4, v) for i in range(4)]


def views(img, pano, size):
    if not pano:
        return [cv2.resize(img, (size, size), interpolation=cv2.INTER_AREA)]
    h,w = img.shape[:2]
    return [cv2.remap(img, u, v, cv2.INTER_LINEAR, borderMode=cv2.BORDER_WRAP)
            for u,v in rays(w,h,size)]


def read(work, row):
    img = cv2.imread(str(image_path(work, row)))
    if img is None:
        raise ValueError("Unreadable image " + row["id"])
    pano = row["fov"] == 360
    return row, views(img, pano, SIZE)


class Semantic:
    def __init__(self, work):
        from transformers import SegformerForSemanticSegmentation
        check_model(work, "ade")
        self.device = device()
        self.model = SegformerForSemanticSegmentation.from_pretrained(
            work / "ade", local_files_only=True, use_safetensors=True).eval().to(self.device)
        self.mean = torch.tensor([.485, .456, .406], device=self.device)
        self.std = torch.tensor([.229, .224, .225], device=self.device)

    @torch.inference_mode()
    def __call__(self, views):
        images = torch.from_numpy(np.stack(views)[:,:,:,::-1].copy()).to(self.device)
        inputs = ((images.float()/255 - self.mean) / self.std).permute(0,3,1,2).contiguous()
        scores = self.model(inputs).logits.softmax(1)
        prob, label = scores.max(1)
        # Native ADE label, top confidence, separate window probability.
        return torch.stack([label, prob * 255, scores[:,8] * 255], -1).round().byte().cpu().numpy()


def run(work, batch, follow):
    cv2.setNumThreads(1)
    torch.set_num_threads(4)
    (work / SEG).mkdir(exist_ok=True)
    data = json.loads((work / "inventory.json").read_text())["pictures"]
    net = Semantic(work)
    start, idle = time.monotonic(), time.monotonic()
    count = nviews = 0

    def segment(rows, crops):
        nonlocal count, nviews
        masks = net(crops)
        offset = 0
        for row in rows:
            n = 4 if row["fov"] == 360 else 1
            path = mask_path(work, row)
            tmp = path.with_suffix(".part.png")
            if not cv2.imwrite(str(tmp), np.concatenate(masks[offset:offset+n], axis=1)):
                raise IOError(path)
            tmp.replace(path)
            offset += n
        count += len(rows)
        nviews += len(crops)
        if count <= batch or (count % 100) < len(rows):
            print(count, "photos", nviews, "views", round(time.monotonic()-start,1), "s", flush=True)

    while True:
        incomplete = [r for r in data if not mask_path(work,r).exists() or
                      (image_path(work,r).exists() and image_path(work,r).stat().st_mtime_ns >
                       mask_path(work,r).stat().st_mtime_ns)]
        ready = [r for r in incomplete if image_path(work,r).exists()]
        if not ready:
            if not incomplete or not follow or time.monotonic()-idle > 120:
                break
            if {r["id"] for r in incomplete} <= unavailable(work).keys():
                break
            time.sleep(2)
            continue
        with ThreadPoolExecutor(max_workers=3) as pool:
            rows, crops = [], []
            for j in range(0,len(ready),48):
                for row, planes in pool.map(lambda r: read(work,r), ready[j:j+48]):
                    rows.append(row)
                    crops.extend(planes)
                    if len(crops) >= batch:
                        segment(rows, crops)
                        rows, crops = [], []
            if rows:
                segment(rows, crops)
        idle = time.monotonic()
    absent = unavailable(work)
    pending = sum(r["id"] not in absent for r in incomplete)
    print("Segmented", count, "unavailable", len(incomplete)-pending, "remaining", pending, flush=True)
    if pending:
        raise SystemExit("Missing inputs. Resume after downloading the remaining pictures.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--work", type=Path, default=WORK)
    parser.add_argument("--batch", type=int, default=12)
    parser.add_argument("--follow", action="store_true")
    args = parser.parse_args()
    run(args.work, args.batch, args.follow)
