"""Run with the offline tools/requirements-ede-facade-ai.txt environment."""
from pathlib import Path
import os
import runpy
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

import numpy as np
from shapely import box

TOOLS = Path(__file__).resolve().parents[1] / "tools"
sys.path.insert(0, str(TOOLS))
from ede_panoramax_geo import raycast
from ede_panoramax_cache import image_path, mask_path, unavailable, up_to_date
from ede_panoramax_seg import views
from ede_panoramax_vision import wall_color, window_layout, S
fetch = runpy.run_path(str(TOOLS / "fetch-ede-panoramax.py"))
build = runpy.run_path(str(TOOLS / "build-ede-panoramax.py"))
sys.path.pop(0)


def observation(index, distance=4, color=None, material="brick", glass=True):
    return dict(id=str(index), xy=[distance*index,0], fov=90, width=35, incidence=.9,
                distance=15, wall=.65, support=.8, color=color,
                materials={material:.82, "unknown":.18}, windows=(
                    dict(spacing=2.7+.05*index,height=1.5,fraction=.6) if glass else None))


class Panoramax(unittest.TestCase):
    def test_only_confirmed_missing_from_origin_can_be_excluded(self):
        key = "12345678-4321-1234-4321-000000000001"
        row = dict(id=key, sequence=key, urls={s:"https://panoramax.openstreetmap.fr/"+s for s in ["sd","hd","thumb"]})
        get = fetch["get_picture"]
        missing = ValueError("http-404")
        with TemporaryDirectory() as folder:
            root = Path(folder)
            for replies, expected in [([missing]*4, "unavailable:http-404"),
                                      ([missing]*3 + [b"{}"], "failed:http-404"),
                                      ([ValueError("http-503"),missing,missing], "failed:http-404"),
                                      ([ValueError("connection")], "failed:connection")]:
                with patch.dict(get.__globals__, fetch=Mock(side_effect=replies)):
                    self.assertEqual(get(row,root), expected)
                (root/"fetch.log").write_text(f"{key} {expected}\n")
                self.assertEqual(key in unavailable(root), expected.startswith("unavailable:"))

    def test_refreshed_image_needs_a_new_mask_and_measurement(self):
        with TemporaryDirectory() as folder:
            work, row = Path(folder), {"id":"example"}
            image, mask = image_path(work, row), mask_path(work, row)
            output = work / "measurement.json"
            for time, path in enumerate([image, mask, output], 1000):
                path.parent.mkdir(exist_ok=True)
                path.touch()
                os.utime(path, (time,time))
            self.assertTrue(up_to_date(work, row, output))
            for time, path in enumerate([image, mask, output], 2000):
                os.utime(path, (time,time))
                self.assertEqual(up_to_date(work, row, output), path == output)
            mask.unlink()
            self.assertFalse(up_to_date(work, row, output))

    def test_only_public_in_boundary_and_unique(self):
        def row(i, lon=5, license="CC-BY-SA-4.0", visibility="anyone"):
            return dict(id=f"00000000-0000-0000-0000-{i:012}", collection="road",
                        geometry=dict(coordinates=[lon,52]), assets={}, providers=[],
                        properties={"license":license,"geovisio:visibility":visibility,
                                    "geovisio:status":"ready","view:azimuth":0})
        good, excluded = fetch["select"]([row(1),row(1),row(2,7),row(3,license="private"),
                                          row(4,visibility="private")], box(4,51,6,53))
        self.assertEqual(len(good),1)
        self.assertEqual(good[0]["heading"],0)
        self.assertEqual(sum(excluded.values()),3)

    def test_panorama_seam_and_four_directions(self):
        img = np.broadcast_to(np.arange(240,dtype=np.float32), (120,240)).copy()
        planes = views(img,True,81)
        centers = [p[40,40] for p in planes]
        np.testing.assert_allclose(centers,[119.5,179.5,119.5,59.5],atol=.2)
        self.assertGreater(planes[2][40,39],230)
        self.assertLess(planes[2][40,41],10)

    def test_blocking_edge_in_front_of_house(self):
        edges = np.array([[-10,15,20,0],[-2,5,4,0],[4,-4,0,8]],float)
        owners = np.array([2,4,6])
        hit, distance, cosine, _ = raycast(edges, owners, [0,0],0,70,31)
        self.assertEqual(hit[15],4)
        self.assertEqual(distance[15],5)
        self.assertAlmostEqual(cosine[15],1)
        hit, _, _, _ = raycast(edges,owners,[0,0],90,60,31)
        self.assertEqual(hit[15],6)

    def test_low_light_and_obscured_samples(self):
        rgb = np.zeros((64,64,3), np.uint8)
        m = np.ones((64,64), bool)
        self.assertIsNone(wall_color(rgb,m))
        rgb[:,:48] = (148,86,59)
        rgb[:,48:] = (42,170,52)
        m[:,48:] = False
        self.assertEqual(wall_color(rgb,m), [148,86,59])

    def test_window_rhythm_requires_neighbouring_openings(self):
        m = np.zeros((S,S), bool)
        m[35:65,22:48] = True
        scale = dict(pxm=20,pym=20)
        self.assertIsNone(window_layout(m,m.astype(float),scale))
        m[36:66,82:108] = True
        result = window_layout(m,m.astype(float),scale)
        self.assertEqual(result["spacing"],3)
        self.assertEqual(result["height"],1.5)
        self.assertEqual(result["count"],2)

    def test_views_are_not_independent_at_same_location_or_from_one_panorama(self):
        a,b = observation(0),observation(1)
        self.assertEqual(build["refine"]([a,a,dict(b,id="0")]),{})
        self.assertEqual(build["refine"]([a,dict(b,xy=[2,0])]),{})

    def test_consensus_per_field_and_estimated_fov(self):
        a,b = observation(0,color=[151,95,64]),observation(1,color=[154,92,68],material="wood")
        fields = build["refine"]([a,b])
        self.assertEqual(set(fields),{"color","windows"})
        self.assertNotIn("windows",build["refine"]([a,dict(b,fov=None)]))
        fields = build["refine"]([a,dict(b,color=[225,240,240],materials=a["materials"])])
        self.assertEqual(set(fields),{"material","windows"})
        self.assertEqual(fields["material"]["kind"], "brick")
        self.assertEqual(fields["material"]["agreement"],1)

    def test_missing_lens_and_misaligned_camera_is_not_assumed_forward(self):
        photo = dict(fov=None, accuracy=4,roll=None,pitch=None)
        self.assertEqual(build["rejection"](photo,{"delta":90},observation(0)),"uncertain-lens")
        self.assertIsNone(build["rejection"](photo,{"delta":10},observation(0)))


if __name__ == "__main__":
    unittest.main()
