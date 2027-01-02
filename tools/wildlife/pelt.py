"""Short guard hairs and longer silhouette tufts bound to the coat beneath."""

from math import sin
from random import Random

import bpy
import numpy as np
from mathutils import Vector


def guard_hair():
    rng = np.random.default_rng(744)
    size = 512
    y, x = np.indices((size, size), dtype=float)
    # Bend short, overlapping guard hairs in clumps.
    warp = (
        3 * np.sin(0.061359 * x + 0.024544 * y)
        + 1.8 * np.sin(0.085903 * x - 0.098175 * y)
        + 5 * np.sin(0.024544 * x + 0.012272 * y)
    )
    grain = np.zeros_like(x)
    for length, slope, amount in [(10, 0.32, 0.19), (7, 0.12, 0.19), (4, 0.5, 0.13), (2, -0.12, 0.08)]:
        layer = rng.standard_normal(x.shape)
        for k in range(length):
            row = (y + warp - k * slope).astype(int) % size
            col = (x - k).astype(int) % size
            grain += layer[row, col] * amount / np.sqrt(length)
    rgba = np.ones((size, size, 4), dtype=np.float32)
    rgba[:, :, :3] = np.clip(0.82 + grain[:, :, None] * 0.41, 0.2, 1)
    image = bpy.data.images.new("Guard hair", width=size, height=size, alpha=False)
    image.pixels.foreach_set(rgba.ravel())
    image.pack()
    return image


def detail_material(base, name, image):
    mat = base.copy()
    mat.name = name
    tree = mat.node_tree
    tex = tree.nodes.new("ShaderNodeTexImage")
    tex.image = image
    tex.location = (-620, -180)
    coat = tree.nodes.get("Color Attribute")
    coat.location = (-620, 120)
    blend = tree.nodes.new("ShaderNodeMixRGB")
    blend.blend_type = "MULTIPLY"
    blend.inputs[0].default_value = 1
    blend.location = (-310, 0)
    tree.links.new(coat.outputs[0], blend.inputs[1])
    tree.links.new(tex.outputs[0], blend.inputs[2])
    tree.links.new(blend.outputs[0], tree.nodes.get("Principled BSDF").inputs["Base Color"])
    tree.nodes.get("Principled BSDF").inputs["Roughness"].default_value = {
        "newt": 0.41,
        "scales": 0.58,
        "leather": 0.64,
        "fur": 0.89,
    }.get(name, 0.76)
    return mat


def groom(model):
    """Sample tufts from the actual skin. Each root follows its own nearby bones."""
    verts, faces, colors, weights = model.parts["Skin"]
    rng = Random(model.name + "-coat")
    length = max(p.y for p in verts) - min(p.y for p in verts)
    name = model.name
    short = name in ("new-forest-pony", "sayaguesa", "roe-deer")
    bristles = name == "wild-boar"
    # Vertex normals before adding the tufts, in Blender's Z-up frame.
    normals = [Vector() for _ in verts]
    for f in faces:
        a, b, c = (verts[j] for j in f[:3])
        n = (b - a).cross(c - a)
        for j in f:
            normals[j] += n
    for role, base, count, sides in model.surfaces:
        if role not in ("fur", "body", "brush", "ruff"):
            continue
        tail = role == "brush"
        if tail:
            centres = [
                sum(verts[j : j + sides], Vector()) / sides for j in range(base, base + count * sides, sides)
            ]
        density = (2.25 if name == "red-squirrel" else 1.56) if tail else (0.12 if short else 0.34)
        for i in range(base, base + count * sides):
            p = verts[i]
            n = normals[i].normalized()
            if n.length_squared < 0.8:
                continue
            if tail:
                j = (i - base) // sides
                flow = centres[min(j + 1, count - 1)] - centres[max(0, j - 1)]
                size = 0.062 if name == "red-squirrel" else 0.044 if name == "fox" else 0.036
                size *= 0.37 + 0.63 * sin(3.14 * j / (count - 1)) ** 0.45
            else:
                neck = weights[i].get("Neck", 0)
                head = weights[i].get("Head", 0)
                if head > 0.55 and (short or abs(n.x) < 0.47):
                    continue
                leg = any(b.startswith(("Upper", "Lower", "Pastern", "Foot", "Shin", "Paw")) for b in weights[i])
                flow = Vector((0.16 * n.x, 0.14 if leg else 1, -1 if leg else -0.16 - 0.87 * neck))
                size = 0.01 if short else 0.019
                if name in ("wolf", "fox", "red-deer"):
                    size += 0.011 * neck
                if bristles:
                    size = 0.029
                if head > 0.5:
                    size = 0.017
                if leg:
                    size *= 0.42
            flow -= n * flow.dot(n)
            if flow.length_squared < 1e-10:
                continue
            flow.normalize()
            across = flow.cross(n)
            for _ in range(int(rng.random() + density)):
                span = length * size * rng.uniform(0.54, 1.3)
                centre = p + span * (rng.uniform(-0.27, 0.26) * across + rng.uniform(-0.36, 0.18) * flow)
                width = span * rng.uniform(0.012, 0.038 if tail else 0.054)
                end = centre + span * (flow + n * rng.uniform(0.18, 0.55) + across * rng.uniform(-0.34, 0.34))
                root = centre - n * span * 0.074
                k = len(verts)
                verts.extend((root - width * across, root + width * across, end))
                faces.append((k, k + 1, k + 2))
                tone = colors[i] * rng.uniform(0.82, 1.14)
                colors.extend((tone * 0.89, tone * 0.89, tone * rng.uniform(0.92, 1.13)))
                weights.extend([weights[i]] * 3)


def coat_uv(mesh):
    uv = mesh.uv_layers.new(name="Grain")
    length = max(p.co.y for p in mesh.vertices) - min(p.co.y for p in mesh.vertices)
    for loop in mesh.loops:
        x, y, z = mesh.vertices[loop.vertex_index].co
        u = (-y + 0.27 * abs(x)) / length
        v = (z - 0.33 * abs(x)) / length
        uv.data[loop.index].uv = (1.31 * u, 1.48 * v - 0.39 * u * u + 0.045 * sin(u * 13))
