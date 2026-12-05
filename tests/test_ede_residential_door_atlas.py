import unittest
from pathlib import Path

from PIL import Image


ATLAS = Path(__file__).resolve().parents[1] / "assets" / "ede-residential-facades"


class ResidentialDoorAtlasTest(unittest.TestCase):
    def test_each_garden_door_has_two_ground_level_lights_and_an_opaque_threshold(self):
        with Image.open(ATLAS / "color.webp") as color, Image.open(ATLAS / "glass.png") as mask:
            self.assertEqual(color.size, (2048, 640))
            self.assertEqual(mask.size, color.size)
            for style in range(20):
                with self.subTest(style=style + 1):
                    x = ((style % 4) * 4 + 3) * 128 + 4
                    y = (style // 4) * 128 + 4
                    for dx in (47, 73):
                        self.assertGreater(mask.getpixel((x + dx, y + 100)), 245)
                    for dx, dy in ((60, 100), (48, 119), (5, 65)):
                        self.assertLess(mask.getpixel((x + dx, y + dy)), 10)
                    front = mask.crop((x - 128, y, x - 8, y + 120))
                    garden = mask.crop((x, y, x + 120, y + 120))
                    self.assertGreater(garden.histogram()[255], front.histogram()[255] * 2)


if __name__ == "__main__":
    unittest.main()
