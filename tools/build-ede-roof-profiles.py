#!/usr/bin/env python3
"""Build shared roof-surface profiles from the reviewed pilot records."""

import argparse
import json
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SURVEY = ROOT / "assets/ede-roof-survey/roof-survey-v1.json"
OUTPUT = ROOT / "assets/ede-roof-profiles-v1.json"
SOURCE_OSM_IDS = {
    "0228100000047411": ["w271720923"],
    "0228100000022501": ["w271717668"],
    "0228100000086666": ["w1051455535"],
}
ROW_CANDIDATES = [
    "0228100000007283",
    "0228100000041696",
    "0228100000048700",
]
MINIMUM_CONFIDENCE = 0.62


def profile_from(records, excluded):
    samples = []
    for bag_id, record in records.items():
        if bag_id == excluded:
            continue
        for plane in record.get("planes", []):
            material = plane.get("material", {})
            family = material.get("family")
            if not family and material.get("type") in ("clay_tile", "concrete_tile"):
                family = "tile"
            roof_shape = record.get("geometry", {}).get("roof_shape")
            if family == "tile" and roof_shape in ("gabled", "hipped", "half-hipped", "pyramidal", "gambrel") \
                    and material.get("confidence", 0) >= MINIMUM_CONFIDENCE \
                    and plane.get("pitch_degrees", 0) >= 18:
                samples.append({
                    "bag_id": bag_id,
                    "roof_plane_index": plane["roof_plane_index"],
                    "roof_shape": roof_shape,
                    "family": family,
                    "confidence": material["confidence"],
                })
    if not samples:
        return None, []
    confidence = min(0.9, sum(sample["confidence"] for sample in samples) / len(samples) * 0.92)
    if confidence < MINIMUM_CONFIDENCE:
        return None, samples
    profile = {
        "id": "lunteren-residential-hipped-tile",
        "material_family": "tile",
        "material_type": "unknown",
        "pattern": "tile_courses",
        "course_spacing_m": 0.33,
        "strength": 0.5,
        "colour_mode": "preserve the target roof's sampled or 3DBAG colour",
        "confidence": round(confidence, 2),
        "minimum_confidence": MINIMUM_CONFIDENCE,
        "scope": {
            "description": "Lunteren residential hipped roofs in the Wilbrinkstraat survey neighbourhood",
            "bounds_m": [-3750, -4600, -3350, -4260],
            "height_m": [2.5, 13],
            "roof_shapes": sorted({sample["roof_shape"] for sample in samples}),
            "building_kinds": ["apartments", "detached", "house", "residential", "semidetached_house", "terrace"],
            "minimum_pitch_degrees": 18,
            "maximum_pitch_degrees": 55,
        },
        "source_samples": samples,
        "application": "Only inferred surface finish; keep each target's 3DBAG geometry, sampled colour, and site-specific features.",
    }
    return profile, samples


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--holdout", help="Exclude one BAG ID while validating transfer")
    parser.add_argument("--validate-holdouts", action="store_true",
                        help="Hold out each reviewed pitched roof in turn and report the result")
    args = parser.parse_args()
    survey = json.loads(SURVEY.read_text(encoding="utf-8"))
    records = survey["records"]
    known = ["0228100000047411", "0228100000022501"]
    if args.validate_holdouts:
        for held_out in known:
            profile, samples = profile_from(records, held_out)
            predicted = profile["material_family"] if profile else None
            expected = records[held_out]["planes"][0]["material"].get("family", "tile")
            passed = predicted == expected and profile["confidence"] >= MINIMUM_CONFIDENCE if profile else False
            print(json.dumps({
                "holdout_bag_id": held_out,
                "training_bag_ids": sorted({sample["bag_id"] for sample in samples}),
                "predicted_family": predicted,
                "expected_family": expected,
                "profile_confidence": profile["confidence"] if profile else None,
                "passed": passed,
            }))
        print(json.dumps({
            "street_scope_candidates": ROW_CANDIDATES,
            "candidate_count": len(ROW_CANDIDATES),
            "normal_bag_path_note": "These three are existing custom roofscape replacements; the standard BAG fallback skips them to avoid duplicate rendering.",
        }))
        return

    profile, samples = profile_from(records, args.holdout)
    profiles = [profile] if profile else []
    data = {
        "version": 1,
        "source_survey": "assets/ede-roof-survey/roof-survey-v1.json",
        "excludedOsmIds": sorted({osm for ids in SOURCE_OSM_IDS.values() for osm in ids}),
        "excludedBagIds": sorted(SOURCE_OSM_IDS),
        "profiles": profiles,
        "profile_sources": samples,
        "unlearned_materials": ["smooth_metal", "corrugated_sheet", "membrane", "gravel", "vegetation"],
        "coverage": {
            "compatible_row_candidates": ROW_CANDIDATES,
            "candidate_count": len(ROW_CANDIDATES),
            "normal_bag_path_note": "These three are explicit custom replacements; profile fallback does not duplicate them.",
        },
    }
    if args.holdout:
        print(json.dumps(data, indent=2))
    else:
        OUTPUT.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
        print(f"Wrote {OUTPUT.relative_to(ROOT)} with {len(profiles)} profile(s) from {len(samples)} source sample(s).")


if __name__ == "__main__":
    main()
