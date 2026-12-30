"""Common AHN sampling for camera poses and BAG wall seats, in scene metres."""

import math
from functools import cached_property
from pathlib import Path

import numpy as np
from ede_height_field import (
    TERRAIN_DIRECTORY,
    expansion_collision_path,
    read_height_field,
)
from ede_scene import SCENE_NAP_ORIGIN


class Grid:
    def __init__(self, path):
        columns, rows, self.x, self.z, self.step, nap, data = read_height_field(path)
        if abs(nap - SCENE_NAP_ORIGIN) > 0.001:
            raise ValueError(f"Unexpected AHN datum in {path}")
        self.values = np.frombuffer(data, dtype=np.int16).reshape(rows, columns)
        self.right = self.x + (columns - 1) * self.step
        self.bottom = self.z + (rows - 1) * self.step

    def covers(self, x, z):
        return self.x <= x <= self.right and self.z <= z <= self.bottom

    def sample(self, x, z):
        if not self.covers(x, z):
            raise ValueError("Position outside AHN coverage")
        cx, cz = (x - self.x) / self.step, (z - self.z) / self.step
        i = min(math.floor(cz), len(self.values) - 2)
        j = min(math.floor(cx), self.values.shape[1] - 2)
        u, v = cx - j, cz - i
        (a, b), (c, d) = self.values[i : i + 2, j : j + 2].astype(float)
        # Match the mesh diagonal in js/terrain.js.
        if u + v <= 1:
            return (a + (b - a) * u + (c - a) * v) / 100 - SCENE_NAP_ORIGIN
        return (d + (c - d) * (1 - u) + (b - d) * (1 - v)) / 100 - SCENE_NAP_ORIGIN


class Ground:
    def __init__(self):
        self.town = Grid(Path(__file__).resolve().parents[1] / "assets/ede-ahn.bin")

    @cached_property
    def expansion(self):
        return Grid(expansion_collision_path())

    @cached_property
    def detail(self):
        path = TERRAIN_DIRECTORY / "ginkel-detail.bin"
        return Grid(path) if path.exists() else None

    def at(self, x, z):
        t = self.town
        if t.covers(x, z):
            return t.sample(x, z)
        if self.detail and self.detail.covers(x, z):
            return self.detail.sample(x, z)
        field = self.expansion
        y = field.sample(x, z)
        ex, ez = max(t.x, min(x, t.right)), max(t.z, min(z, t.bottom))
        blend = max(0, 1 - math.hypot(x - ex, z - ez) / 5)
        return y + blend * (t.sample(ex, ez) - field.sample(ex, ez)) if blend else y
