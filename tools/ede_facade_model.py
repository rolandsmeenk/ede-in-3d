"""Local-only SegFormer inference and metric measurements. No network or pickle loading."""

import hashlib
import runpy
from pathlib import Path

import cv2
import numpy as np

EXTRACT = runpy.run_path(str(Path(__file__).with_name("extract-ede-facades.py")))
PPM = EXTRACT["PPM"]
# Published revisions and the only two files consumed by each model.
MODELS = {
    "cmp": (
        "Marco333/segformer-b0-facade-cmp",
        "f95d623ab89d1179d9f59b8d390cc7a2818d255a",
        "280b9ffb3402d9b7fb352c6aee037bfd574b7ad5bad60608e34d0f93b11c15a4",
        "bee4d6a016723e2e64ce20a49c58c49a13a770c918f83a9ff22e88cf4b3db539",
    ),
    "ade": (
        "nvidia/segformer-b0-finetuned-ade-512-512",
        "489d5cd81a0b59fab9b7ea758d3548ebe99677da",
        "209caa9091e4632f7c8883c11170cd08ad29af68b23c09590aa4a5befb1a2a7f",
        "6ae39addd01de6b1b8bde2cf677d43a5cd733424b8d186de3f95d1c51fee23f9",
    ),
}
OCCLUDERS = {
    "vegetation": [4, 9, 17, 66, 72],
    "vehicle": [20, 80, 83, 102, 116, 127],
    "shade": [63, 86, 106],
    "other": [2, 6, 11, 12, 32, 43, 87, 93, 100, 123, 136],
}


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def preprocess(rgb):
    import torch

    inp = cv2.resize(rgb, (512, 512), interpolation=cv2.INTER_LINEAR).astype(np.float32) / 255
    inp -= [0.485, 0.456, 0.406]
    inp /= [0.229, 0.224, 0.225]
    return torch.from_numpy(inp.transpose(2, 0, 1)[None])


class Segmenter:
    def __init__(self, directory, device="auto", *, encoder_only=False, reference=False):
        from ede_facade_head import WEIGHTS, head
        from safetensors.torch import load_file

        selected = {}
        for key, (_, _, config, weights) in MODELS.items():
            if key == "cmp" and not reference:
                continue
            selected[key] = MODELS[key]
            for name, expected in (("config.json", config), ("model.safetensors", weights)):
                if digest(directory / key / name) != expected:
                    raise ValueError(f"Incorrect {key}/{name} checksum")
        import torch
        import transformers
        from transformers import SegformerForSemanticSegmentation

        if device == "auto":
            device = "mps" if torch.backends.mps.is_available() else "cpu"
        self.device = device
        self.version = [
            selected,
            device,
            torch.__version__,
            transformers.__version__,
            cv2.__version__,
            np.__version__,
        ]
        self.models = {
            k: SegformerForSemanticSegmentation.from_pretrained(
                directory / k, local_files_only=True, use_safetensors=True
            )
            .to(device)
            .eval()
            for k in selected
        }
        self.head = None
        if not (encoder_only or reference):
            self.version.append({WEIGHTS: digest(directory / WEIGHTS)})
            self.head = head()
            self.head.load_state_dict(load_file(directory / WEIGHTS))
            self.head.to(device).eval()

    def __call__(self, rgb):
        import torch

        size = rgb.shape[1], rgb.shape[0]
        from ede_facade_head import features

        with torch.inference_mode():
            batch = preprocess(rgb).to(self.device)
            outputs = self.models["ade"](batch, output_hidden_states=self.head is not None)
            ade = outputs.logits[0].argmax(0).byte().cpu().numpy()
            logits = (
                self.head(features(outputs))[0]
                if self.head is not None
                else self.models["cmp"](batch).logits[0].permute(1, 2, 0)
            )
        logits = cv2.resize(logits.cpu().numpy(), size)
        probs = np.exp(logits - logits.max(axis=2, keepdims=True))
        return (
            probs.argmax(2).astype(np.uint8),
            probs.max(2) / probs.sum(2),
            cv2.resize(ade, size, interpolation=cv2.INTER_NEAREST),
        )


def material(rgb, masonry):
    # Recurrent mortar beds about 6-8 cm apart. Do not equate brown paint with brick.
    light = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY).astype(np.float32)
    edges = np.diff(light, axis=0)
    valid = masonry[1:] & masonry[:-1]
    if valid.sum() < PPM**2:
        return None

    def correlation(offset):
        use = valid[offset:] & valid[:-offset]
        a, b = edges[offset:][use], edges[:-offset][use]
        if len(a) < 1000 or min(a.std(), b.std()) < 4:
            return 0
        return float(np.mean(a * b) / (a.std() * b.std()))

    if max(min(correlation(k), correlation(2 * k)) for k in (4, 5)) > 0.23:
        return "brick"
    return None


def components(mask):
    return cv2.connectedComponentsWithStats(mask.astype(np.uint8), connectivity=8)


def physical(o, wall, tolerance=0.04):
    x, y, w, h = [o[k] for k in ("x", "y", "width", "height")]
    if not (
        x >= -tolerance
        and y >= -tolerance
        and x + w <= wall["width"] + tolerance
        and y + h <= wall["height"] + tolerance
        and 0.3 <= w <= 15
        and 0.4 <= h <= 10
    ):
        return False
    if "outline" in wall:
        outline = np.float32(wall["outline"])
        if any(
            cv2.pointPolygonTest(outline, (u, v), True) < -tolerance
            for u in (x, x + w / 2, x + w)
            for v in (y, y + h / 2, y + h)
        ):
            return False
    if o["kind"] == "window":
        return 0.15 <= w / h <= 6 and w <= 6 and (h <= 4 or wall["buildingType"] == "landmark")
    if y + wall.get("baseOffset", 0) > 0.55 or not 1.65 <= h <= 6.5:
        return False
    return 0.6 <= w <= 2.4 if o["kind"] == "door" else o["kind"] == "storefront" and w >= 1.8


def measure(segment, rgba, wall, bounds):
    rgb = np.ascontiguousarray(rgba[:, :, :3])
    label, probability, ade = segment(rgb)
    x0, _, _, top = bounds
    masks = {k: np.isin(ade, ids) for k, ids in OCCLUDERS.items()}
    masks["geometry"] = rgba[:, :, 3] < 250
    masks["blind"] = label == 5
    masks["unknown"] = (label == 0) | (probability < 0.45)
    hidden = np.logical_or.reduce(list(masks.values()))
    shaded = cv2.dilate(hidden.astype(np.uint8), np.ones((5, 5), np.uint8)) > 0
    visible = ~shaded
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    # Relative contrast after remapping. Ignore the artificial image/wall boundary.
    inner = cv2.erode(visible.astype(np.uint8), np.ones((5, 5), np.uint8)) > 0
    detail = cv2.Laplacian(gray, cv2.CV_32F)[inner]
    sharpness = min(1.0, float(detail.std()) / 7) if len(detail) else 0
    masonry = visible & (label == 1) & (probability >= 0.8)
    masonry = cv2.erode(masonry.astype(np.uint8), np.ones((7, 7), np.uint8)) > 0
    color = EXTRACT["wall_color"]([rgb[masonry]]) if masonry.sum() > 350 else None
    frames, glass, openings, scores, rejected = [], [], [], [], []
    overlay = rgb.copy()
    overlay[hidden] = (rgb[hidden] * 0.35 + [120, 0, 30]).astype(np.uint8)
    # Components before masking prevent reporting the visible half of a hidden opening.
    for code in (2, 3, 4, 6):
        count, ids, stats, _ = components(label == code)
        for i in range(1, count):
            x, y, w, h, area = map(int, stats[i])
            if area < 150 or min(w, h) < 10:
                continue
            patch = np.s_[y : y + h, x : x + w]
            fg = ids[patch] == i
            score = float(probability[patch][fg].mean())
            if code == 4:
                cv2.rectangle(overlay, (x, y), (x + w, y + h), (255, 170, 0), 2)
                continue
            base = top - (y + h) / PPM
            kind = {2: "window", 3: "door", 6: "storefront"}[code]
            box = EXTRACT["clip_opening"](kind, x0 + x / PPM, base, x0 + (x + w) / PPM, top - y / PPM, wall)
            reason = None
            if code == 6 and wall["buildingType"] not in ("shop", "mixed-use"):
                reason = "unconfirmed-shop"
            elif not box or not physical(box, wall) or area < 0.48 * w * h or score < 0.58:
                reason = "shape-or-score"
            elif shaded[patch][fg].mean() > 0.04 or hidden[patch].mean() > 0.12:
                reason = "occluded"
            elif x <= 1 or x + w >= rgb.shape[1] - 1 or y <= 1 or (base > 0.1 and y + h >= len(rgb) - 1):
                reason = "truncated"
            cv2.rectangle(overlay, (x, y), (x + w - 1, y + h - 1), (255, 80, 20) if reason else (0, 250, 140), 2)
            if reason:
                rejected.append(reason)
                continue
            openings.append(box)
            scores.append(score)
            # Sample only the inside rim. Avoid highlights and deeply shaded pixels in wall_color.
            depth = cv2.distanceTransform(np.pad(fg.astype(np.uint8), 1), cv2.DIST_L2, 3)[1:-1, 1:-1]
            rim = rgb[patch][visible[patch] & (depth >= 1) & (depth <= 0.065 * PPM)]
            if len(rim) >= 30:
                frames.append(rim)
            if kind != "door":
                glass.append(rgb[patch][visible[patch] & (depth > 0.12 * PPM)])
    spacing = EXTRACT["storey_spacing"](openings)
    result = {
        "openings": openings,
        "wallColor": color,
        "wallMaterial": material(rgb, masonry),
        "frameColor": EXTRACT["wall_color"](frames),
        "glazingColor": EXTRACT["wall_color"](glass),
        "storeySpacing": spacing,
        "visible": round(float(visible.mean()), 4),
        "sharpness": round(sharpness, 3),
        "masks": {k: round(float(v.mean()), 4) for k, v in masks.items()},
        "modelScore": round(float(np.mean(scores)), 4) if scores else 0,
        "balconyPixels": int(((label == 4) & visible & (probability > 0.65)).sum()),
        "rejected": rejected,
        "bounds": bounds,
        "pixelsPerMetre": PPM,
    }
    return result, overlay
