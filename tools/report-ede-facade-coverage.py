#!/usr/bin/env python3
"""Measure the checked-in base tiles against the full, unmodified GM0228 wall census."""

import argparse
import csv
import gzip
import json
from collections import Counter, defaultdict
from pathlib import Path

import ijson

ASSETS = Path(__file__).resolve().parents[1] / "assets"


def census(catalogue):
    manifest = json.loads((ASSETS / "ede-facades.json").read_text())
    published = defaultdict(Counter)
    for file in manifest["tiles"].values():
        with gzip.open(ASSETS / file) as f:
            for w in json.load(f)["walls"]:
                tag = "shared" if w["wallType"] == "shared" else w["status"]
                published[w["bagId"][-16:]][tag] += 1
    buildings, counts = defaultdict(set), defaultdict(Counter)
    with catalogue.open("rb") as f:
        for w in ijson.items(f, "walls.item", use_float=True):
            district = "WK" + w["neighbourhood"][2:8] if w.get("neighbourhood") else "outside"
            key = district, w["buildingType"]
            bag = w["bagId"][-16:]
            buildings[key].add(bag)
            counts[key]["walls"] += 1
            counts[key]["street"] += w["wallType"] == "street"
            # Reviewed sites can split a BAG plane into several surveyed wall segments.
            if bag in published:
                status = published.pop(bag)
                counts[key].update(status)
                counts[key]["observedBuildings"] += bool(status["observed"])
    print("Unmatched published BAG buildings", len(published))
    for key in sorted(counts):
        yield [
            *key,
            len(buildings[key]),
            *(counts[key][k] for k in ("walls", "street", "observedBuildings", "observed", "inferred", "shared")),
        ]


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("catalogue", type=Path)
    cli.add_argument("output", type=Path)
    args = cli.parse_args()
    with args.output.open("w", newline="") as stream:
        writer = csv.writer(stream, lineterminator="\n")
        writer.writerow(
            [
                "district",
                "type",
                "buildings",
                "walls",
                "street",
                "observedBuildings",
                "publishedObserved",
                "publishedInferred",
                "publishedShared",
            ]
        )
        writer.writerows(census(args.catalogue))
