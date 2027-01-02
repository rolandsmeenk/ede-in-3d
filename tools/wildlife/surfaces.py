"""Directional colour detail and local occlusion for the skinned GLBs.

The texture is packed into the material as a base-colour multiplier. Everything
uses the same draw call as the vertex markings, including the little feathers.
"""

from functools import lru_cache
from math import cos, sin, tau

import bpy
import numpy as np
from mathutils.bvhtree import BVHTree


def smooth(x, start, end):
    q = np.clip((x - start) / (end - start), 0, 1)
    return q * q * (3 - 2 * q)


def layered(x, y, rng, width, length, kind):
    """Overlapping contour feathers, with dark centres and worn pale margins."""
    x = x + 3 * np.sin(0.052 * y + 0.018 * x) + 1.7 * np.sin(0.12 * y - 0.041 * x)
    y = y + 3 * np.sin(0.026 * x + 0.02 * y) + 1.9 * np.sin(0.071 * x - 0.018 * y)
    row = np.floor(x / length)
    result = np.ones_like(x)
    jitter = rng.uniform(-1, 1, (64, 128, 4))
    for k in (0, 1, 2):
        i = row + k
        j = np.round(y / width - 0.5 * i)
        offset, centre, tint, lean = jitter[i.astype(int) % 64, j.astype(int) % 128].transpose(2, 0, 1)
        v = (i * length - x) / length + 0.15 * offset
        u = 2 * (y / width - 0.5 * i - j) + 0.216 * centre + lean * v * 0.17
        q = v + 0.39 * u * u
        mask = smooth(q, 1.52, 1.42) * smooth(abs(u), 1.34, 0.9)
        ridge = np.exp(-((u * 12) ** 2))
        edge = smooth(q, 1.07, 1.436)
        strand = np.sin(28 * (v + 0.38 * abs(u)) + offset + np.sin(16 * u))
        c = 0.866 + 0.071 * tint + 0.038 * strand + 0.048 * ridge - 0.087 * abs(u) + 0.133 * edge
        c -= 0.17 * smooth(q, 1.35, 1.56)
        if kind in ("scallop", "streaked"):
            c -= (0.42 if kind == "scallop" else 0.335) * smooth(abs(u), 0.52, 0.055) * smooth(v, 1.39, 0.53)
            c += 0.125 * edge
        elif kind == "barred":
            c -= 0.34 * smooth(np.cos(v * 10 + u * u * 1.6), 0.04, 0.89)
        elif kind == "dark":
            c += 0.05
        result += mask * (c - result)
    return result


@lru_cache(None)
def pattern(kind):
    rng = np.random.default_rng(42)
    size = 768 if kind not in ("newt", "leather", "scales", "dust") else 512
    y, x = np.indices((size, size), dtype=float)
    grit = rng.normal(0, 1, x.shape)
    if kind == "scales":
        # Alternating rows of small keeled scales.
        v = y / 10 + 0.18 * np.sin(x * 0.025)
        u = (x / 9 + np.floor(v) * 0.5) % 1
        rim = np.abs(v % 1 - 0.5) + 0.46 * (u - 0.5) ** 2
        value = 0.93 - 0.246 * smooth(rim, 0.38, 0.55) - 0.106 * smooth(abs(u - 0.5), 0.38, 0.5) + 0.039 * grit
    elif kind == "newt":
        m = np.sin(0.092 * x + 0.34 * np.sin(y * 0.26)) * np.cos(0.127 * y + 0.4 * np.sin(0.093 * x))
        value = (
            0.90
            - 0.42 * smooth(m + 0.16 * np.sin(0.35 * y + 0.24 * x) + 0.075 * grit, 0.28, 0.872)
            + 0.061 * grit
        )
    elif kind == "leather":
        v = 0.099 * x + 1.79 * np.sin(0.042 * y) + 0.194 * np.sin(0.164 * y + 0.088 * x)
        value = (
            0.86
            + 0.05 * np.sin(v)
            + 0.028 * np.cos(4 * v)
            + 0.068 * grit
            - 0.142 * smooth(np.sin(0.51 * v), 0.96, 1)
        )
    elif kind == "dust":
        value = 0.88 + 0.094 * grit + 0.036 * np.sin(y * 0.35 + 0.46 * x)
    else:
        value = layered(x, y, rng, 14, 22, kind)
        if kind == "drake":
            value = 0.794 * value + 0.17 - 0.185 * np.sin(0.743 * x + 1.62 * np.cos(y * 0.28))
        # Head feather tracts are finer and have no breast pattern.
        down = (
            0.85
            + 0.053 * np.sin(0.739 * y + 1.32 * np.sin(0.041 * x + 0.23 * y))
            + 0.036 * np.cos(0.36 * y + 0.11 * x)
        )
        value += smooth(x, 428, 518) * (down - value)
        value[455:654] = layered(x[455:654], y[455:654], rng, 32, 55, kind)
        # Barbs run diagonally outwards on either side of the shaft.
        dist = abs(y - 709) / 48
        shaft = 0.18 * np.exp(-((dist * 21) ** 2))
        vanes = 0.051 * np.cos(0.313 * x - dist * 39 + np.sin(0.041 * x + dist * 5))
        vane = 0.82 + shaft + vanes + 0.133 * smooth(dist, 0.7, 0.98) - 0.122 * smooth(dist, 0.875, 0.92)
        value[654:] = vane[654:]
        value += 0.063 * grit
    value[:16, :16] = 1
    rgba = np.ones((size, size, 4), dtype=np.float32)
    rgba[:, :, :3] = np.clip(value[:, :, None], 0.14, 1)
    image = bpy.data.images.new(kind + " detail", width=size, height=size, alpha=False)
    image.pixels.foreach_set(rgba.ravel())
    image.pack()
    return image


def finish_kind(model):
    name = model.name
    if model.furry:
        return "fur"
    if name in ("long-eared-bat", "water-bat"):
        return "leather"
    return {
        "sand-lizard": "scales",
        "alpine-newt": "newt",
        "butterfly": "dust",
        "gadwall-female": "scallop",
        "gadwall": "drake",
        "skylark": "streaked",
        "nightjar": "streaked",
        "buzzard": "streaked",
        "kestrel": "streaked",
        "peregrine": "barred",
        "coot": "dark",
        "black-woodpecker": "dark",
    }.get(name, "plumage")


def map_surface(model, mesh):
    # Preserve the longitudinal and transverse coordinates on each profile.
    # A mirrored unwrap on each side avoids seams on the breast and back.
    uv = mesh.uv_layers.new(name="Detail")
    coords = np.full((len(mesh.vertices), 2), 0.009, dtype=np.float32)
    for role, base, count, sides in model.surfaces:
        end = base + count * sides
        i, j = np.divmod(np.arange(count * sides), sides)
        t = i / (count - 1)
        v = np.sin(2 * np.pi * j / sides)
        u = np.cos(2 * np.pi * j / sides)
        if role == "pinion":
            coords[base:end] = np.column_stack((0.02 + 0.958 * t, 0.923 + 0.061 * u))
        elif role == "folded":
            # The different shafts share the same rows of lesser coverts.
            coords[base:end] = np.column_stack((0.93 - 0.857 * t, 0.63 + 0.185 * (base % 97) / 97 + 0.027 * v))
        elif role == "mantle":
            coords[base:end] = np.column_stack((0.52 + 0.45 * u, 0.607 + 0.23 * t))
        elif role == "membrane":
            coords[base:end] = np.column_stack((0.03 + 0.94 * t, 0.5 + 0.48 * u))
        else:
            av = 0.5 + np.arcsin(np.clip(v, -1, 1)) / np.pi
            coords[base:end] = np.column_stack((0.032 + 0.929 * t, 0.029 + 0.554 * av))
    loops = np.empty(len(mesh.loops), dtype=np.int32)
    mesh.loops.foreach_get("vertex_index", loops)
    uv.data.foreach_set("uv", coords[loops].ravel())


def occlusion(mesh):
    # Short rays only, so the pose does not leave a baked shadow of an
    # antler or a raised wing on the back of an animated animal.
    points = [v.co.copy() for v in mesh.vertices]
    tree = BVHTree.FromPolygons(points, [p.vertices[:] for p in mesh.polygons])
    distance = max(max(p[k] for p in points) - min(p[k] for p in points) for k in range(3)) * 0.055
    attr = mesh.color_attributes["Coat"]
    colors = np.empty((len(points), 4), dtype=np.float32)
    attr.data.foreach_get("color_srgb", colors.ravel())
    for i, vertex in enumerate(mesh.vertices):
        normal = vertex.normal
        if normal.length_squared < 0.1:
            continue
        tangent = normal.orthogonal().normalized()
        across = normal.cross(tangent)
        offset = points[i] + normal * (distance * 0.009)
        shade = 0
        for j in range(7):
            angle = tau * (j / 7 + 0.021 * i)
            ray = 0.536 * normal + 0.844 * (cos(angle) * tangent + sin(angle) * across)
            hit = tree.ray_cast(offset, ray, distance)[3]
            if hit is not None:
                shade += 1 - hit / distance
        colors[i, :3] *= 1 - 0.051 * shade
    attr.data.foreach_set("color_srgb", colors.ravel())
