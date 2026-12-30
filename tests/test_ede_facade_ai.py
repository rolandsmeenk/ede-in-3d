"""Run with the offline tools environment. Optional real inference uses EDE_FACADE_MODELS."""

import gzip
import json
import math
import os
import runpy
import sys
import tempfile
import unittest
from importlib.util import find_spec
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
AVAILABLE = all(find_spec(m) for m in ("cv2", "numpy", "ijson", "PIL"))
if AVAILABLE:
    sys.path.insert(0, str(ROOT / "tools"))
    import cv2
    import numpy as np
    from ede_facade_eval import accepted, calibrate, consensus, metrics, split_groups
    from ede_facade_model import EXTRACT, Segmenter, digest, measure, physical
    from ede_facade_overlay import combine, overlay, protected
    from ede_facade_views import Views, atomic, camera, clear_rays, discover, rank

    analysis = runpy.run_path(str(ROOT / "tools/analyse-ede-facades.py"))
    sys.path.pop(0)


def wall():
    return {
        "bagId": "NL.IMBAG.Pand.0228100000000001",
        "wallId": "-4,0,4,0,0",
        "wallType": "street",
        "a": [-4, 0],
        "b": [4, 0],
        "width": 8,
        "height": 6,
        "minY": 0,
        "baseOffset": 0,
        "street": "Test",
        "buildingType": "terraced",
        "storeys": 2,
    }


def opening(x=1):
    return {"kind": "window", "x": x, "y": 1.0, "width": 1.5, "height": 1.6}


def sample(i, x=1):
    return {
        "quality": 0.95,
        "visible": 0.99,
        "modelScore": 0.95,
        "balconyPixels": 0,
        "rejected": [],
        "openings": [opening(x)],
        "wallColor": "#a06030",
        "source": {"imageId": str(i), "capturedAt": "2024-01-01", "creator": "fixture"},
    }


@unittest.skipUnless(AVAILABLE, "install the façade tool requirements")
class TestFacadeAI(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.frame = EXTRACT["scene_frame"]()
        cls.ground = EXTRACT["Ground"]()

    def camera(self, x, key=1):
        return {
            "id": str(key),
            "computed_geometry": {"coordinates": self.frame.scene_to_lon_lat(x, 10)},
            "computed_rotation": [math.pi / 2, 0, 0],
            "camera_type": "perspective",
            "captured_at": 1704067200000,
            "camera_parameters": [0.5, 0, 0],
            "creator": {"username": "fixture"},
        }

    def test_expanded_ground_and_seam(self):
        for x, z in [(302, 5172), (-3350, -4300)]:
            self.assertFalse(self.ground.town.covers(x, z))
            self.assertAlmostEqual(self.ground.at(x, z), self.ground.expansion.sample(x, z))
        x = self.ground.town.right
        self.assertAlmostEqual(self.ground.at(x, 100), self.ground.at(x + 1e-6, 100), places=5)
        with self.assertRaises(ValueError):
            self.ground.at(100000, 100000)

    def test_bad_metadata_scale_direction_and_occlusion(self):
        info, mask = rank(wall(), self.camera(0), (900, 1280), self.frame, self.ground, [])
        self.assertAlmostEqual(info["sourcePPM"], 64, places=2)
        self.assertTrue(mask.all())
        for bad in ({"a": [4, 0], "b": [-4, 0]}, {"width": 16}, {"a": [0, 0], "b": [0, 8]}):
            with self.assertRaises(ValueError):
                rank(wall() | bad, self.camera(0), (900, 1280), self.frame, self.ground, [])
        with self.assertRaises((ValueError, KeyError)):
            camera({"geometry": self.camera(0)["computed_geometry"]}, self.frame, self.ground)
        with self.assertRaises(ValueError):
            rank(
                wall(),
                self.camera(0),
                (900, 1280),
                self.frame,
                self.ground,
                [("neighbour", "front", -2, 5, 2, 5, -10, 10)],
            )
        x = np.array([1.0, 7.0])
        partial = clear_rays((0, 10, 2), wall(), x, x * 0 + 2, [("wing", "left", -3, 5, 0, 5, 0, 8)])
        self.assertEqual(partial.tolist(), [False, True])
        with self.assertRaises(ValueError):
            EXTRACT["rectification"](
                np.zeros((20, 20, 3), np.uint8),
                {},
                wall(),
                self.frame,
                self.ground,
                [0, 0, 8, 6],
                {"corners": [[18, 1], [1, 1], [1, 18], [18, 18]]},
            )

    def test_metric_mask_hidden_opening_and_color(self):
        rgba = np.full((384, 512, 4), [156, 88, 65, 255], np.uint8)
        label = np.ones(rgba.shape[:2], np.uint8)
        label[20:120, 60:155] = 2
        label[220:320, 60:155] = 2
        label[210:384, 240:450] = 6
        ade = np.zeros_like(label)
        ade[35:95, 60:155] = 20

        def fake(rgb):
            return label, np.ones_like(label), ade

        result, _ = measure(fake, rgba, wall() | {"buildingType": "shop"}, [0, 0, 8, 6])
        self.assertEqual(result["wallColor"], "#9c5841")
        self.assertEqual([o["kind"] for o in result["openings"]], ["window", "storefront"])
        self.assertEqual(result["openings"][0]["y"], 1)
        self.assertIn("occluded", result["rejected"])
        self.assertFalse(physical(opening(7), wall()))
        self.assertFalse(physical(opening() | {"kind": "door", "y": 3}, wall()))
        self.assertFalse(physical(opening(), wall() | {"outline": [[0, 0], [8, 0], [4, 6]]}))

    def test_independent_calibration_and_projection_residual(self):
        views = [sample(1), sample(2, 1.08)]
        row = dict(consensus(wall(), views), views=views)
        self.assertEqual(len(row["candidate"]["openings"]), 1)
        self.assertEqual(row["crossViewErrorM"], 0.08)
        self.assertIsNone(accepted(row, None))
        refs = [(row, {"bagId": str(i), "openings": [opening()]}) for i in range(3)]
        self.assertIsNone(calibrate(refs[:2]))
        calibration = calibrate(refs)
        self.assertEqual(accepted(row, calibration)["openings"][0]["x"], 1.04)
        self.assertIn("unverified-projection", consensus(wall(), [sample(1), sample(2, 1.4)])["reasons"])
        self.assertIn("one-camera", consensus(wall(), [sample(1), sample(1)])["reasons"])
        self.assertIn(
            "occluded-or-incomplete", consensus(wall(), [sample(1), sample(2) | {"visible": 0.45}])["reasons"]
        )
        scores = metrics([([opening()], [opening(), opening()])])
        self.assertEqual(scores["window"]["precision"], 0.5)
        self.assertEqual(scores["window"]["recall"], 1)
        with self.assertRaises(ValueError):
            split_groups({"calibration": ["1"], "test": ["1"]}, [])
        with self.assertRaises(ValueError):
            split_groups(
                {"calibration": ["1"], "test": ["2"]},
                [{"bagId": b, "sources": [{"imageId": "1"}]} for b in ("1", "2")],
            )

    def test_calibration_uses_bag_keys_and_only_surveyed_storeys(self):
        walls = [wall() | {"bagId": f"NL.IMBAG.Pand.022810000000000{i}"} for i in range(3)]
        records, refs, folds = {}, [], {}
        for i, w in enumerate(walls):
            views = [sample(2 * i + j) | {"bounds": [0, 0, 8, 6]} for j in (1, 2)]
            row = dict(consensus(w, views), views=views)
            records[(w["bagId"], w["wallId"])] = row
            refs.append(row["candidate"].copy())
            folds[w["bagId"][-16:]] = "calibration"
        refs[0]["reviewedStoreys"] = 2
        controls, _ = analysis["checked_controls"](walls, refs, analysis["BAKE"]["checked_walls"](walls))
        self.assertEqual(calibrate([(records[k], t) for k, t in controls.items()])["kinds"], ["window"])
        scores = analysis["compare"](controls, records, {}, {}, folds)["calibration"]["proposals"]
        self.assertEqual(scores["storeys"], {"walls": 1, "meanAbsoluteError": 1})
        self.assertEqual(scores["visibleRows"]["walls"], 3)

    def test_property_priority_and_source_filter(self):
        auto = consensus(wall(), [sample(1), sample(2)])["candidate"] | {"frameColor": "#123456", "png": "private"}
        old = wall() | {
            "status": "observed",
            "wallColor": "#ff0000",
            "openings": [opening() | {"kind": "door"}],
            "detail": {"opening": 0},
            "sources": [sample(4)["source"]],
        }
        merged = combine(wall(), old, auto)
        self.assertEqual(merged["detail"], old["detail"])
        self.assertEqual(merged["openings"], old["openings"])
        self.assertEqual(merged["wallColor"], "#ff0000")
        self.assertEqual(merged["frameColor"], "#123456")
        self.assertNotIn("png", merged)
        self.assertEqual(combine(wall(), None, auto)["status"], "automatic")
        self.assertTrue(protected(wall(), [[-3, -1, -1, 3, 7, 1]]))
        self.assertTrue(protected(wall() | {"buildingType": "landmark"}, []))
        for changes in ({"wallType": "shared", "openings": []}, {"rail": True}, {"a12": True}):
            existing = old | changes
            self.assertEqual(combine(wall(), existing, auto), existing)

    def test_no_token_in_error(self):
        with (
            tempfile.TemporaryDirectory() as d,
            patch.dict(os.environ, MAPILLARY_TOKEN="dummy-private"),
            patch("ede_facade_views.urlopen", side_effect=ValueError("dummy-private")),
        ):
            with self.assertRaisesRegex(ValueError, "Mapillary query failed") as raised:
                discover(Path(d), self.frame, wall(), 2)
            self.assertNotIn("dummy-private", str(raised.exception))

    def test_isolated_bake_preserves_shared_walls_and_rejects_stale_geometry(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d)
            source = p / "source"
            atomic(source / "ede-murals/placements-v1.json", {"sites": []})
            atomic(source / "ede-facades.json", {"version": 2, "tileSize": 384, "tiles": {}})
            shared = wall() | {"wallId": "other", "wallType": "shared", "a": [4, 0], "b": [4, 8]}
            atomic(p / "walls.json", {"version": 1, "walls": [wall(), shared]})
            obs = consensus(wall(), [sample(1), sample(2)])["candidate"]
            payload = {
                "version": 1,
                "method": "automatic",
                "catalogue": digest(p / "walls.json"),
                "observations": [obs],
            }
            atomic(p / "obs.json", payload)
            # The staging rule uses the parent of the real assets directory as checkout.
            with patch("ede_facade_overlay.ASSETS", source), tempfile.TemporaryDirectory() as other:
                staging = Path(other) / "ede-facades.json"
                args = p / "walls.json", p / "obs.json", staging
                self.assertEqual(overlay(*args)["appliedBuildings"], 1)
                tile = staging.parent / "ede-facades/0_0.json.gz"
                first = tile.read_bytes()
                out = json.loads(gzip.decompress(first))["walls"]
                self.assertEqual(out[0]["status"], "automatic")
                self.assertEqual(out[1]["openings"], [])
                self.assertNotIn("overlay", str(out))
                overlay(*args)
                self.assertEqual(tile.read_bytes(), first)
                atomic(p / "walls.json", {"version": 1, "walls": [wall()]})
                with self.assertRaises(ValueError):
                    overlay(*args)

    def test_orthofacade_import_and_ambiguous_match(self):
        w = wall()
        record = {
            "a_lonlat": self.frame.scene_to_lon_lat(*w["a"]),
            "b_lonlat": self.frame.scene_to_lon_lat(*w["b"]),
            "tier": "A",
            "unknown_share": 0.05,
            "confidence": 0.9,
            "views": [{"pano": "1"}],
            "png": "sample.png",
            "extent": {"s_l": 0},
        }
        neighbour = w | {"bagId": "0228100000000002", "a": [-4, 0.08], "b": [4, 0.08]}
        self.assertIsNone(EXTRACT["match_wall"](record, [w, neighbour], self.frame))
        with tempfile.TemporaryDirectory() as d:
            p = Path(d)
            atomic(p / "facades/example.json", {"osm_id": 123, "walls": [record]})
            grid = np.full((6, 8, 4), [70, 100, 150, 255], np.uint8)
            grid[3:5, 1:3, 3] = 192
            grid[4:, 5, 3] = 128
            (p / "texture/blocks").mkdir(parents=True)
            cv2.imwrite(str(p / "texture/blocks/sample.png"), grid)
            (obs,) = EXTRACT["from_orthofacade"](p, {}, [w], self.frame, {"1": self.camera(0)}, set())
            self.assertEqual([o["kind"] for o in obs["openings"]], ["window", "door"])
            self.assertAlmostEqual(obs["openings"][0]["x"], 1)

    def test_projection_cache_and_missing_model(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d)
            target = wall() | {"minY": self.ground.at(0, 10)}
            atomic(p / "walls.json", {"version": 1, "walls": [target]})
            atomic(p / "metadata.json", {"data": [self.camera(-1, 1), self.camera(1, 2), {"id": "3"}]})
            for i, x in enumerate((-1, 1), 1):
                im = np.full((900, 1280, 3), [62, 94, 152], np.uint8)
                for y in range(5, 900, 5):
                    im[y, :, :] += 18
                for u in (-3, -0.75, 1.65):
                    for v in (0.9, 3.8):
                        a, b = int(640 + (u - x) * 64), int(450 + (1.8 - v) * 64)
                        cv2.rectangle(im, (a, b - 96), (a + 88, b), (220, 220, 220), -1)
                        cv2.rectangle(im, (a + 5, b - 91), (a + 83, b - 5), (74, 55, 42), -1)
                        cv2.line(im, (a + 44, b - 96), (a + 44, b), (215, 215, 215), 3)
                cv2.imwrite(str(p / f"{i}.jpg"), im)
            index = Views(p / "walls.json", p, self.frame, self.ground, [p / "metadata.json"])
            self.addCleanup(index.db.close)
            self.assertEqual(index.count, 2)
            self.assertEqual(index.errors["metadata-or-file"], 1)
            args = type("Args", (), {"work": p, "dry_run": False})
            infer = analysis["infer"]
            self.assertEqual(infer(args, target, index, [], None, [])["reasons"], ["no-model"])

            def fake(rgb):
                # The stub labels a whole window including its centre mullion.
                glass = (rgb[:, :, 0] < 100).astype(np.uint8)
                label = cv2.morphologyEx(glass, cv2.MORPH_CLOSE, np.ones((7, 7), np.uint8)) + 1
                return label, np.ones_like(label), np.zeros_like(label)

            args.dry_run = True
            first = infer(args, target, index, [], fake, ["1"])
            self.assertFalse((p / "cache").exists())
            args.dry_run = False
            second = infer(args, target, index, [], fake, ["1"])
            self.assertEqual(first, second)
            self.assertEqual(len(second["candidate"]["openings"]), 6)
            self.assertEqual(infer(args, target, index, [], lambda _: self.fail("cache miss"), ["1"]), second)
            infer(args, target, index, [], fake, ["2"])
            self.assertEqual(len(list(p.rglob("cache/*/*.json"))), 2)
            if directory := os.getenv("EDE_FACADE_MODELS"):
                sys.path.insert(0, str(ROOT / "tools"))
                self.addCleanup(sys.path.remove, str(ROOT / "tools"))
                model = Segmenter(Path(directory), os.getenv("EDE_FACADE_DEVICE", "cpu"))
                real = infer(args, target, index, [], model, model.version)
                self.assertEqual(len(real["views"]), 2)
                print(
                    "Synthetic two-view inference:", model.device, json.dumps(real["candidate"]), real["reasons"]
                )


if __name__ == "__main__":
    unittest.main()
