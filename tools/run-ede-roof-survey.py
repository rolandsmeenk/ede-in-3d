#!/usr/bin/env python3
"""Run the offline-first 2025 Ede roof survey pilot."""

import argparse
import json
from pathlib import Path
import subprocess
import sys

from ede_roof_expansion import review_expansion


ROOT = Path(__file__).resolve().parents[1]
FETCH = ROOT / "tools/fetch-ede-aerial.py"
OUTPUT = ROOT / "assets/ede-roof-survey"
CACHE = OUTPUT / "cache"
DATA = OUTPUT / "roof-survey-v1.json"
BASE_LAYER = "2025_ortho25"
DETAIL_LAYER = "2025_orthoHR"


ROOFS = [
    {
        "bag_id": "0228100000047411",
        "place": "Dorpsstraat 115A, Lunteren (near Wilbrinkstraat)",
        "nearest_road": "Dorpsstraat",
        "nearby_road": "Wilbrinkstraat, approximately 31 m from the entrance",
        "role": "slanted target",
        "geometry": {
            "module": "js/ede-dorpsstraat-survey.js",
            "lod": "3DBAG LoD 2.2",
            "roof_shape": "hipped",
            "roof_shape_basis": "four distinct pitched directions in the 3DBAG roof planes",
            "roof_plane_index": 5,
            "face_index": 34,
            "area_m2": 64.9,
            "pitch_degrees": 45.0,
            "downslope_aspect_degrees": 158.7,
            "aspect_reference": "clockwise from true north",
        },
        "first_bounds": [-3568.04, -4425.56, -3540.95, -4403.59],
        "detail_bounds": [-3565.54, -4423.06, -3543.45, -4406.09],
        "detail_reason": (
            "The 25 cm pass showed a dark rectangular feature on the sloped plane. "
            "Higher detail was needed to distinguish a solar array from a roof window "
            "and to place it against the roof plane."
        ),
        "first_observation": "Orange-red tiled roof planes; one dark rectangle on the main south-facing plane.",
        "detail_observation": (
            "The rectangle has the appearance of a small solar module bank. Its centre "
            "falls inside roof plane 5. No roof window is confirmed."
        ),
        "planes": [
            {
                "roof_plane_index": 5,
                "face_index": 34,
                "pitch_degrees": 45.0,
                "downslope_aspect_degrees": 158.7,
                "material": {
                    "family": "tile",
                    "type": "clay_tile",
                    "colour": "orange-red",
                    "confidence": 0.92,
                    "evidence": "Tile courses and warm terracotta tone are visible in both passes.",
                },
                "roof_windows": [],
                "solar_panels": [
                    {
                        "type": "solar_array",
                        "confidence": 0.78,
                        "position_scene_xz_m": [-3548.9, -4411.2],
                        "plane_height_m": -0.52,
                        "position_method": "approximate image centroid fitted to 3DBAG plane",
                    }
                ],
                "unknown_details": [],
                "surface_zones": [],
                "markings": [],
                "ridge_lines": [
                    {
                        "supporting_faces": [31, 32],
                        "start_xyz_m": [-3548.96, -1.19, -4421.09],
                        "end_xyz_m": [-3551.18, 3.77, -4414.92],
                        "cap_strip": {
                            "finish": "terracotta ridge tile",
                            "tint": "dark terracotta",
                            "confidence": 0.66,
                            "status": "estimated from visible 8 cm strip and matching roof tiles",
                        },
                    },
                    {
                        "supporting_faces": [31, 34],
                        "start_xyz_m": [-3545.26, -1.29, -4411.79],
                        "end_xyz_m": [-3551.18, 3.77, -4414.92],
                        "cap_strip": {
                            "finish": "terracotta ridge tile",
                            "tint": "orange-red",
                            "confidence": 0.63,
                            "status": "estimated; narrow strip blends with the tile field",
                        },
                    },
                    {
                        "supporting_faces": [32, 34],
                        "start_xyz_m": [-3551.18, 3.77, -4414.92],
                        "end_xyz_m": [-3553.07, 3.77, -4414.19],
                        "cap_strip": {
                            "finish": "terracotta ridge tile",
                            "tint": "dark terracotta",
                            "confidence": 0.72,
                            "status": "visible narrow cap strip; tint estimated from imagery",
                        },
                    },
                    {
                        "supporting_faces": [32, 36],
                        "start_xyz_m": [-3559.24, -1.46, -4417.39],
                        "end_xyz_m": [-3553.07, 3.77, -4414.19],
                        "cap_strip": {
                            "finish": "terracotta ridge tile",
                            "tint": "orange-red",
                            "confidence": 0.60,
                            "status": "estimated by matching the visible cap finish on this roof",
                        },
                    },
                    {
                        "supporting_faces": [34, 36],
                        "start_xyz_m": [-3555.42, -1.32, -4407.80],
                        "end_xyz_m": [-3553.07, 3.77, -4414.19],
                        "cap_strip": {
                            "finish": "terracotta ridge tile",
                            "tint": "orange-red",
                            "confidence": 0.60,
                            "status": "estimated by matching the visible cap finish on this roof",
                        },
                    },
                ],
            }
        ],
        "ridge_review": {
            "method": "Candidate lines are shared high edges between opposing pitched 3DBAG roof planes.",
            "imagery": "The 8 cm crop shows a narrow cap strip at the short main ridge; longer hip lines are matched to that visible finish.",
            "representative_samples": [
                {"bag_id": "0228100000047411", "supporting_faces": [32, 34], "use": "visible cap strip"},
                {"bag_id": "0228100000047411", "supporting_faces": [31, 32], "use": "matched hip cap"},
                {"bag_id": "0228100000047411", "supporting_faces": [34, 36], "use": "matched hip cap"},
            ],
            "row_transfer": "Only applied within this terracotta roof. Darker neighboring row roofs have a separate unknown finish and do not inherit this tint.",
        },
        "alignment_check": {
            "solar_centroid_inside_3dbag_plane": True,
            "result": "Feature placement agrees with the selected 3DBAG plane; no footprint offset found.",
        },
    },
    {
        "bag_id": "0228100000022501",
        "place": "Dorpsstraat 86D, Lunteren (near Wilbrinkstraat)",
        "nearest_road": "Dorpsstraat",
        "role": "no-feature control",
        "geometry": {
            "module": "js/ede-dorpsstraat-survey.js",
            "lod": "3DBAG LoD 2.2",
            "roof_shape": "hipped",
            "roof_shape_basis": "three distinct pitched directions in the 3DBAG roof planes",
            "roof_plane_index": 0,
            "face_index": 40,
            "area_m2": 41.6,
            "pitch_degrees": 26.5,
            "downslope_aspect_degrees": 63.9,
            "aspect_reference": "clockwise from true north",
        },
        "first_bounds": [-3543.27, -4454.94, -3498.73, -4426.61],
        "detail_bounds": [-3527.6, -4448.7, -3515.6, -4436.7],
        "detail_cache_suffix": "-tight",
        "detail_reason": (
            "Control sample: no feature was flagged at 25 cm. A small 8 cm crop was "
            "used to check whether that first-pass decision missed a roof window or "
            "solar array."
        ),
        "first_observation": "Dark grey tiled roof; no roof windows or solar were flagged.",
        "detail_observation": (
            "Several small dark rectangles remain inconclusive between roof windows, "
            "solar modules, and shadow. Kept as unknown. A clear nearby PV bank lies "
            "on adjacent BAG 0228100000041696, outside this control footprint."
        ),
        "planes": [
            {
                "roof_plane_index": 0,
                "face_index": 40,
                "pitch_degrees": 26.5,
                "downslope_aspect_degrees": 63.9,
                "material": {
                    "family": "tile",
                    "type": "unknown",
                    "likely_types": ["clay_tile", "concrete_tile"],
                    "colour": "dark grey",
                    "confidence": 0.68,
                    "evidence": "Rows are visible, but the imagery does not resolve clay versus concrete tile.",
                },
                "roof_windows": [],
                "solar_panels": [],
                "unknown_details": [
                    {
                        "type": "unknown",
                        "confidence": 0.34,
                        "position_scene_xz_m": [-3521.6, -4442.7],
                        "reason": "Dark rectangles in the 8 cm crop could be solar modules, roof windows, or shadow.",
                    }
                ],
                "surface_zones": [],
                "markings": [],
                "ridge_lines": [
                    {
                        "supporting_faces": [40, 48],
                        "start_xyz_m": [-3523.15, 1.62, -4444.74],
                        "end_xyz_m": [-3520.31, 1.55, -4439.25],
                        "cap_strip": {
                            "finish": "unknown",
                            "tint": None,
                            "confidence": 0.31,
                            "status": "roof ridge is visible, but the cap strip cannot be separated from tile rows and shadow",
                        },
                    },
                    {
                        "supporting_faces": [42, 44],
                        "start_xyz_m": [-3529.15, -1.36, -4439.89],
                        "end_xyz_m": [-3531.73, 1.34, -4434.36],
                        "cap_strip": {
                            "finish": "unknown",
                            "tint": None,
                            "confidence": 0.28,
                            "status": "estimated ridge candidate; imagery is shadowed",
                        },
                    },
                ],
            }
        ],
        "ridge_review": {
            "method": "Candidate lines are shared high edges between opposing pitched 3DBAG roof planes.",
            "imagery": "The 8 cm crop resolves roof geometry but does not establish a distinct ridge-cap finish or tint.",
            "representative_samples": [
                {"bag_id": "0228100000022501", "supporting_faces": [40, 48], "use": "representative long ridge; finish unknown"},
                {"bag_id": "0228100000022501", "supporting_faces": [42, 44], "use": "representative hip; finish unknown"},
                {
                    "bag_id": "0228100000048700",
                    "supporting_faces": [26, 31],
                    "start_xyz_m": [-3520.29, 1.52, -4439.26],
                    "end_xyz_m": [-3516.76, 1.55, -4432.24],
                    "use": "matching dark-tile row sample; cap tint remains unknown",
                },
            ],
            "row_transfer": "No finish is inferred for the dark tile row because the representative cap strips remain visually ambiguous.",
        },
        "alignment_check": {
            "nearby_feature": {
                "bag_id": "0228100000041696",
                "roof_plane_index": 17,
                "type": "solar_array",
                "inside_control_footprint": False,
            },
            "result": "Nearby PV is correctly excluded from the control roof; no boundary alignment issue found.",
        },
    },
    {
        "bag_id": "0228100000086666",
        "place": "Brocacef DC, Frankeneng 18, Ede",
        "nearest_road": "Frankeneng",
        "osm_id": "w1051455535",
        "role": "flat warehouse target",
        "geometry": {
            "module": "PDOK BAG footprint + simple building fallback",
            "lod": "BAG footprint (3DBAG LoD 2.2 unavailable)",
            "roof_shape": "flat",
            "roof_shape_basis": "Flat warehouse roof in 2025 imagery; current BAG footprint used because the 3DBAG item lookup returned 404",
            "roof_plane_index": None,
            "face_index": None,
            "footprint_area_m2": 42491.8,
            "pitch_degrees": 0,
            "downslope_aspect_degrees": None,
            "aspect_reference": "not meaningful for a flat plane",
        },
        "first_bounds": [-2528.1, 1339.9, -2255.0, 1605.6],
        "detail_bounds": [-2490.0, 1390.0, -2466.0, 1414.0],
        "detail_reason": (
            "The 25 cm crop clearly shows several solar banks, but the warehouse roof is "
            "large and the panel-grid edges are too small for accurate placement. A 24 m "
            "8 cm crop checks one representative array edge and whether the light-grey "
            "seams indicate corrugated sheet."
        ),
        "first_observation": "Large light-grey flat roof with multiple dark photovoltaic banks and broad seams; surface material is inconclusive.",
        "detail_observation": (
            "The representative bank has a clear module grid. The light-grey roof remains "
            "ambiguous between membrane and smooth metal; seams do not resolve into ribs, "
            "so corrugation is not confirmed. No roof windows, large zones, or painted markings are confirmed."
        ),
        "planes": [
            {
                "roof_plane_index": None,
                "face_index": None,
                "pitch_degrees": 0,
                "downslope_aspect_degrees": None,
                "material": {
                    "family": "unknown",
                    "type": "unknown",
                    "likely_types": ["membrane", "smooth_metal"],
                    "colour": "light grey",
                    "confidence": 0.47,
                    "evidence": "Broad light-grey sheet and seams are visible; the 8 cm sample does not distinguish membrane from smooth coated metal. No corrugation ribs are visible.",
                },
                "corrugation": None,
                "roof_windows": [],
                "solar_panels": [
                    {"type": "solar_array", "confidence": 0.84, "outline_scene_xz_m": [[-2489.35, 1377.4], [-2426.7, 1377.4], [-2426.7, 1407.0], [-2489.35, 1407.0]], "position_method": "approximate top bank footprint fitted to the 25 cm crop; representative edge checked at 8 cm"},
                    {"type": "solar_array", "confidence": 0.80, "outline_scene_xz_m": [[-2491.0, 1422.0], [-2460.0, 1422.0], [-2460.0, 1454.0], [-2491.0, 1454.0]], "position_method": "approximate footprint fitted to the 25 cm crop"},
                    {"type": "solar_array", "confidence": 0.80, "outline_scene_xz_m": [[-2459.0, 1407.0], [-2428.0, 1407.0], [-2428.0, 1454.0], [-2459.0, 1454.0]], "position_method": "approximate footprint fitted to the 25 cm crop"},
                    {"type": "solar_array", "confidence": 0.82, "outline_scene_xz_m": [[-2355.6, 1425.1], [-2326.9, 1425.1], [-2326.9, 1492.6], [-2355.6, 1492.6]], "position_method": "approximate footprint fitted to the 25 cm crop"},
                    {"type": "solar_array", "confidence": 0.82, "outline_scene_xz_m": [[-2318.0, 1442.4], [-2289.0, 1442.4], [-2289.0, 1502.4], [-2318.0, 1502.4]], "position_method": "approximate footprint fitted to the 25 cm crop"},
                    {"type": "solar_array", "confidence": 0.82, "outline_scene_xz_m": [[-2491.5, 1464.7], [-2471.0, 1464.7], [-2471.0, 1527.1], [-2491.5, 1527.1]], "position_method": "approximate footprint fitted to the 25 cm crop and trimmed to the BAG footprint"},
                    {"type": "solar_array", "confidence": 0.82, "outline_scene_xz_m": [[-2328.6, 1512.1], [-2310.0, 1512.1], [-2310.0, 1566.8], [-2328.6, 1566.8]], "position_method": "approximate footprint fitted to the 25 cm crop and trimmed to the BAG footprint"},
                ],
                "unknown_details": [],
                "surface_zones": [],
                "markings": [],
            }
        ],
        "alignment_check": {
            "3dbag_item_status": 404,
            "footprint_source": "PDOK BAG OGC API",
            "footprint_bounds_scene_xz_m": [-2523.1121, 1344.8985, -2259.9643, 1600.6085],
            "nearest_road": "Frankeneng",
            "result": "The aerial footprint aligns with BAG ID 0228100000086666 and OSM w1051455535. No 3DBAG roof plane is available to test; imagery and footprint alignment is used instead.",
        },
    },
]


def crop_name(bag_id, resolution, suffix=""):
    return f"{bag_id}-{resolution}{suffix}.jpg"


def fetch_crop(roof, resolution, bounds, layer, pixel_size):
    args = [
        sys.executable, str(FETCH), str(CACHE),
        "--scene-bounds", *map(str, bounds),
        "--name", crop_name(roof["bag_id"], resolution, roof.get("detail_cache_suffix", "") if resolution != "25cm" else ""),
        "--layer", layer,
        "--pixel-size", str(pixel_size),
    ]
    subprocess.run(args, cwd=ROOT, check=True)
    sidecar = CACHE / crop_name(roof["bag_id"], resolution, roof.get("detail_cache_suffix", "") if resolution != "25cm" else "")
    return {
        "year": 2025,
        "layer": layer,
        "resolution_m": pixel_size,
        "image": str(sidecar.relative_to(ROOT / "assets")),
        "scene_bounds_m": bounds,
        "wgs84_bounds": json.loads(sidecar.with_suffix(".json").read_text())["wgs84_bounds"],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--first-pass-only", action="store_true",
                        help="Fetch only the 25 cm crops for manual first-pass review")
    args = parser.parse_args()
    CACHE.mkdir(parents=True, exist_ok=True)

    crops = {}
    for roof in ROOFS:
        first = fetch_crop(roof, "25cm", roof["first_bounds"], BASE_LAYER, 0.25)
        crops[roof["bag_id"]] = {"first_pass": first}
    districts, expanded_records, profiles = review_expansion(fetch_crop, args.first_pass_only)
    if args.first_pass_only:
        print("First-pass crops ready; inspect them before running the full pilot.")
        return

    for roof in ROOFS:
        detail = fetch_crop(roof, "8cm", roof["detail_bounds"], DETAIL_LAYER, 0.08)
        crops[roof["bag_id"]]["high_resolution"] = {
            "fetched": True,
            "reason": roof["detail_reason"],
            "source": detail,
        }
    records = {}
    for roof in ROOFS:
        record = {key: value for key, value in roof.items()
                  if key not in ("first_bounds", "detail_bounds", "detail_reason", "detail_cache_suffix")}
        record["imagery"] = crops[roof["bag_id"]]
        records[roof["bag_id"]] = record
    OUTPUT.mkdir(parents=True, exist_ok=True)
    DATA.write_text(json.dumps({
        "schema": "ede-roof-survey-v1",
        "attribution": "Beeldmateriaal Nederland via PDOK, CC BY 4.0",
        "imagery_source": "https://service.pdok.nl/hwh/luchtfotorgb/wms/v1_0",
        "district_samples": districts,
        "shared_profile_reviews": profiles,
        "records": {**records, **expanded_records},
    }, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Wrote {DATA.relative_to(ROOT)}")
    subprocess.run([sys.executable, str(ROOT / "tools/build-ede-roof-profiles.py")], cwd=ROOT, check=True)


if __name__ == "__main__":
    main()
