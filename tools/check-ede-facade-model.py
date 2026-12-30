#!/usr/bin/env python3
"""Pixel sanity check on the CMP extension. No BAG IDs, metric scaling, or Ede calibration."""

import argparse
from pathlib import Path
from zipfile import ZipFile

import numpy as np
from ede_facade_model import Segmenter, digest
from PIL import Image

if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("models", type=Path)
    cli.add_argument("extension", type=Path)
    cli.add_argument("--device", choices=["cpu", "mps", "auto"], default="auto")
    cli.add_argument("--reference", action="store_true", help="Compare the original CMP checkpoint")
    args = cli.parse_args()
    if digest(args.extension) != "071c16c53732bb19f2d5ee294af4507b3e2ff0244909cdccad755fc51a57130b":
        cli.error("Expected CMP_facade_DB_extended.zip from the CMP Facade Database")
    segment = Segmenter(args.models, args.device, reference=args.reference)
    counts = np.zeros((13, 6), dtype=np.int64)
    with ZipFile(args.extension) as archive:
        files = sorted(name for name in archive.namelist() if name.endswith(".jpg"))
        for name in files:
            rgb = np.array(Image.open(archive.open(name)).convert("RGB"))
            truth = np.array(Image.open(archive.open(name[:-4] + ".png")))
            labels, _, _ = segment(rgb)
            if not args.reference:
                # Same three coarse categories for comparison with the published checkpoint.
                labels[labels == 5] = 2
                labels[labels == 6] = 3
            counts += np.bincount((truth * 6 + labels).ravel(), minlength=78).reshape(13, 6)
    print(len(files), "images. Rows = extension labels, columns = model predictions")
    print(counts)
    # The extension XML maps 3/8 to window/blind, 4/12 to door/shop, 7 to balcony.
    for title, ids, prediction in (("window+blind", [3, 8], 2), ("door+shop", [4, 12], 3), ("balcony", [7], 4)):
        hits = counts[ids, prediction].sum()
        print(
            title,
            "pixel precision",
            round(hits / max(1, counts[:, prediction].sum()), 4),
            "recall",
            round(hits / counts[ids].sum(), 4),
        )
