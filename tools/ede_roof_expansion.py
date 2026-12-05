"""Turn the district reviews and cached 3DBAG items into survey and profile data."""

import json
from pathlib import Path
from statistics import median

ROOT = Path(__file__).resolve().parents[1]
CONFIGS = [ROOT / "tools/data" / name for name in (
    "ede-roof-expansion.json", "ede-roof-villages.json", "ede-roof-frankeneng.json",
)]
CACHE = ROOT / "assets/ede-roof-survey/cache"


def measured_roof(bag_id):
    source = f"{bag_id}-3dbag.json"
    item = json.loads((CACHE / source).read_text())
    feature = item["feature"]
    building = feature["CityObjects"][feature["id"]]
    attributes = building["attributes"]
    planes = []
    for part in feature["CityObjects"].values():
        for geometry in part.get("geometry", []):
            if geometry["lod"] != "2.2":
                continue
            for surface in geometry["semantics"]["surfaces"]:
                if surface["type"] == "RoofSurface":
                    pitch = round(surface["b3_hellingshoek"], 1)
                    aspect = surface.get("b3_azimut")
                    planes.append({
                        "roof_plane_index": len(planes),
                        "pitch_degrees": pitch,
                        "downslope_aspect_degrees": round(aspect, 1) if pitch >= 2 and aspect is not None else None,
                    })
    return planes, {
        "lod": "3DBAG LoD 2.2",
        "source": f"ede-roof-survey/cache/{source}",
        "height_m": round(attributes["b3_h_dak_max"] - attributes["b3_h_maaiveld"], 1),
    }


def review_expansion(fetch_crop, first_pass_only):
    config = {"district_samples": [], "individual_roofs": [], "shared_profiles": []}
    for path in CONFIGS:
        for key, rows in json.loads(path.read_text()).items():
            config[key].extend(rows)
    reviews = config["district_samples"] + config["individual_roofs"]
    captures = {}
    for review in reviews:
        name, bounds = review["first"]
        captures[name] = {"first_pass": fetch_crop({"bag_id": name}, "25cm", bounds, "2025_ortho25", 0.25)}
    if first_pass_only:
        return [], {}, []
    for review in reviews:
        imagery = captures[review["first"][0]]
        if "detail" not in review:
            imagery["high_resolution"] = {"fetched": False, "reason": "The 25 cm image supports broad visual screening."}
            continue
        name, bounds = review["detail"]
        imagery["high_resolution"] = {
            "fetched": True,
            "reason": review["detail_reason"],
            "source": fetch_crop({"bag_id": name}, "8cm", bounds, "2025_orthoHR", 0.08),
        }

    districts = [{
        "district": row["district"], "nearest_road": row["road"], "observation": row["observation"],
        "imagery": captures[row["first"][0]],
        **({"area_type": row["area_type"]} if "area_type" in row else {}),
    } for row in config["district_samples"]]
    details = {row["first"][0]: row for row in config["district_samples"]}
    records, profiles = {}, []
    for row in config["district_samples"]:
        for bag_id, osm_id in row.get("geometry_samples", []):
            planes, geometry = measured_roof(bag_id)
            for plane in planes:
                plane["material"] = {"family": "unknown", "type": "unknown", "confidence": 0}
            records[bag_id] = {
                "bag_id": bag_id, "osm_id": osm_id, "place": row["district"], "nearest_road": row["road"],
                "role": "first-pass control", "geometry": {**geometry, "roof_shape": row.get("control_roof_shape", "shallow gabled")},
                "planes": planes, "imagery": captures[row["first"][0]], "observation": row["observation"],
            }
    for config_profile in config["shared_profiles"]:
        profile = {key: value for key, value in config_profile.items() if key != "samples"}
        profile["minimum_confidence"] = 0.62
        profile["inferred"] = True
        profile["colour_mode"] = "Preserve sampled roof colour. Use the profile tint when there is no sample."
        if profile["pattern"] == "tile_courses":
            profile.update(course_spacing_m=0.33, strength=0.5)
        scope = profile["scope"]
        roof_shape, = scope["roof_shapes"]
        samples, training_pitch, training_height, ridge = [], [], [], None
        for bag_id, osm_id, crop, holdout in config_profile["samples"]:
            planes, geometry = measured_roof(bag_id)
            principal = [plane for plane in planes if
                         scope["minimum_pitch_degrees"] <= plane["pitch_degrees"] <= scope["maximum_pitch_degrees"]]
            assert principal, (profile["id"], bag_id)
            if roof_shape == "gabled":
                aspects = [p["downslope_aspect_degrees"] for p in principal]
                assert any(abs((b - a) % 360 - 180) <= 16 for a in aspects for b in aspects), bag_id
            district = details[crop]
            for plane in planes:
                plane["material"] = ({
                    "family": profile["material_family"], "type": profile["material_type"],
                    "colour": profile["colour"], "confidence": profile["confidence"],
                } if plane in principal else {"family": "unknown", "type": "unknown", "confidence": 0})
            candidate_pitch = median([p["pitch_degrees"] for p in principal])
            samples.append({"bag_id": bag_id, "osm_id": osm_id, "main_pitch_degrees": candidate_pitch, "holdout": holdout})
            if not holdout:
                training_pitch.append(candidate_pitch)
                training_height.append(geometry["height_m"])
                if ridge is None and roof_shape == "gabled":
                    ridge = (principal[0]["downslope_aspect_degrees"] + 90) % 180
            records[bag_id] = {
                "bag_id": bag_id, "osm_id": osm_id, "place": district["district"], "nearest_road": district["road"],
                "role": "profile holdout" if holdout else "profile sample",
                "geometry": {**geometry, "roof_shape": roof_shape},
                "planes": planes, "imagery": captures[crop], "observation": district["observation"],
            }
        profile["source_samples"] = [s for s in samples if not s["holdout"]]
        profile["holdouts"] = [s for s in samples if s["holdout"]]
        if "layout" in profile:
            pitch = round(median(training_pitch), 1)
            profile["layout"].setdefault("osm_ids", scope["osm_ids"])
            profile["layout"].update(pitch_degrees=pitch, ridge_degrees=round(ridge, 1),
                                     height_m=round(median(training_height), 1))
            for sample in profile["holdouts"]:
                error = round(abs(sample["main_pitch_degrees"] - pitch), 1)
                assert error <= 3, (profile["id"], sample)
                sample["pitch_error_degrees"] = error
        profiles.append(profile)

    for row in config["individual_roofs"]:
        record = {key: value for key, value in row.items() if key not in {"first", "detail", "detail_reason"}}
        if "roof_render" in row:
            measured, geometry = measured_roof(row["bag_id"])
            record["geometry"] = {**geometry, **record["geometry"]}
            observed = {plane["roof_plane_index"]: plane for plane in row["planes"]}
            assert observed.keys() <= {plane["roof_plane_index"] for plane in measured}
            record["planes"] = [{**plane, **observed.get(plane["roof_plane_index"], {
                "material": {"family": "unknown", "type": "unknown", "confidence": 0},
            })} for plane in measured]
        record.setdefault("role", "individual roof layout")
        record["imagery"] = captures[row["first"][0]]
        records[row["bag_id"]] = record
    return districts, records, profiles
