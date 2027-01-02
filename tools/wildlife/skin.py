"""Parametric surfaces, skin weights and cyclic FK animation for the wildlife library.

Coordinates are (forward, lateral, height) in metres. Blender's -Y becomes
+Z on export, matching the heading used by the Ede wildlife simulation.
"""

from functools import lru_cache
from math import cos, sin, tau
from random import Random

import bmesh
import bpy
from mathutils import Quaternion, Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree


def xyz(p):
    return Vector((p[1], -p[0], p[2]))


def clamp(t):
    return min(1.0, max(0.0, t))


def ramp(t, a, b):
    x = clamp((t - a) / (b - a))
    return x * x * (3 - 2 * x)


@lru_cache(None)
def rgb(code):
    return Vector(((code >> 16) / 255, ((code >> 8) & 255) / 255, (code & 255) / 255))


def color(c):
    return rgb(c) if isinstance(c, int) else c


def mix(a, b, t):
    return color(a).lerp(color(b), clamp(t))


def skin(a, b, t):
    return {a: 1 - clamp(t), b: clamp(t)}


def spline(rows, steps):
    """Catmull-Rom interpolation through the measured stations of a profile."""
    for i in range(len(rows) - 1):
        a, b, c, d = (rows[max(0, min(len(rows) - 1, j))] for j in (i - 1, i, i + 1, i + 2))
        for k in range(steps):
            t = k / steps
            yield tuple(
                q + 0.5 * t * ((r - p) + t * ((2 * p - 5 * q + 4 * r - s) + t * (3 * (q - r) + s - p)))
                for p, q, r, s in zip(a, b, c, d)
            )
    yield rows[-1]


class Model:
    def __init__(self, name):
        self.name = name
        self.random = Random(name)
        self.bones = {}
        self.parts = {}
        self.part = "Skin"
        self.motion = []
        self.surfaces = []
        self.face = None
        self.furry = False
        self.clip = "Watch"
        self.frames = 24

    def bone(self, name, start, end, parent="Body"):
        self.bones[name] = (start, end, parent)
        return name

    def rings(self, rows, sides, point, paint, weights, noise=0, finish=None):
        vertices, faces, colors, groups = self.parts.setdefault(self.part, ([], [], [], []))
        start = len(vertices)
        if finish and self.part == "Skin":
            self.surfaces.append((finish, start, len(rows), sides))
        for i, row in enumerate(rows):
            base = len(vertices)
            for j in range(sides):
                a = tau * j / sides
                u, v = cos(a), sin(a)
                p = point(row, u, v)
                args = (p, i / (len(rows) - 1), u, v)
                c = paint(*args) if callable(paint) else paint
                w = weights(*args) if callable(weights) else weights
                vertices.append(xyz(p))
                colors.append(color(c) * (1 + self.random.uniform(-noise, noise)))
                groups.append({w: 1} if isinstance(w, str) else w)
                if i:
                    m, n = base + j, base + (j + 1) % sides
                    faces.append((m - sides, n - sides, n, m))
        faces.append(tuple(reversed(range(start, start + sides))))
        faces.append(tuple(range(base, base + sides)))

    def profile(self, rows, paint, bone="Body", sides=24, steps=3, noise=0.045):
        # Each station runs from the dorsal contour to the ventral contour.
        def point(r, u, v):
            x, z, f, h, width = r
            return ((x + f + v * (x - f)) * 0.5, width * u, (z + h + v * (z - h)) * 0.5)

        self.rings(list(spline(rows, steps)), sides, point, paint, bone, noise, "body")
        vertices, faces, *_ = self.parts[self.part]
        self.face = BVHTree.FromPolygons(vertices, faces)

    def tube(self, rows, paint, bone="Body", sides=10, steps=2, noise=0.03, axis=(0, 1, 0), finish=None):
        # Parallel sections perpendicular to the local tangent. Optional second
        # radius flattens the section, e.g. for feathers, ear pinnae and toes.
        path = list(spline(rows, steps))
        sections = []
        for i, r in enumerate(path):
            diff = Vector(path[min(len(path) - 1, i + 1)][:3]) - Vector(path[max(i - 1, 0)][:3])
            up = diff.cross(Vector(axis)).normalized()
            across = up.cross(diff).normalized()
            sections.append((Vector(r[:3]), across * max(1e-6, r[3]), up * max(1e-6, r[-1])))
        self.rings(sections, sides, lambda r, u, v: r[0] + r[1] * u + r[2] * v, paint, bone, noise, finish)

    def oval(self, center, size, paint, bone="Body", sides=10, pitch=0):
        x, y, z = center
        a, b, c = size

        def point(t, u, v):
            f, h = a * cos(t), c * sin(t) * v
            return (x + f * cos(pitch) - h * sin(pitch), y + b * sin(t) * u, z + h * cos(pitch) + f * sin(pitch))

        steps = max(6, sides // 2)
        self.rings([0.08 + (tau / 2 - 0.16) * i / steps for i in range(steps + 1)], sides, point, paint, bone)

    def trace(self, path, tint, bone="Head", inset=0):
        """Fit both sides of a mouth, stripe or eyelid to the head profile."""
        line = []
        for x, z, r in spline(path, 3):
            point = self.face.ray_cast((1, -x, z), (-1, 0, 0))[0]
            if point:
                line.append((x, point.x - inset * r, z, max(r, 0.00001)))
        if len(line) > 1:
            for s in (-1, 1):
                self.tube([(x, s * y, z, r) for x, y, z, r in line], tint, bone, 7, 1)

    def eye(self, x, y, z, radius, iris=0x8B5224, bone="Head", pupil=0.68):
        # Fit the cornea to the actual cheek contour. A narrow lid rolls into
        # the coat instead of stacking spheres in front of the head.
        mammal = self.furry
        grazing = self.name in ("sayaguesa", "new-forest-pony")
        canine = self.name in ("wolf", "fox")
        if self.face and self.name != "heron":
            hit, normal, *_ = self.face.ray_cast((y * 4, -x, z), (-1, 0, 0))
            if hit is not None:
                y = hit.x
                if normal.x < 0:
                    normal.negate()
            else:
                normal = None
        else:
            normal = None
        radius *= 1.29 if grazing else 1.11 if canine else 1.01 if mammal else 0.84
        aspect = 0.67 if canine or grazing or "deer" in self.name else 0.8 if mammal else 0.94
        golden = self.name in ("heron", "black-woodpecker", "green-woodpecker", "alpine-newt")
        rim = mix(0x282222, iris, 0.26 if not golden else 0.14)
        # Light coming from above the iris is partly masked by the upper lid.
        layers = [
            (1.39, -0.39, rim),
            (1.18, 0.021, rim),
            (1.04, 0.093, 0x171518),
            (0.945, 0.104, 0x131016),
            (0.868, 0.15, mix(iris, 0x432C1E, 0.13 if golden else 0.39)),
            (min(pupil + 0.045, 0.84), 0.198, iris),
            (min(pupil, 0.796), 0.202, 0x090A0D),
            (0.31, 0.28, 0x0B0B0D),
            (0.026, 0.304, 0x0C0D10),
        ]
        for sign in (-1, 1):
            out = Vector((-normal.y, sign * normal.x, normal.z)) if normal else Vector((0.21, sign, 0))
            out.normalize()
            centre = Vector((x, sign * y, z))
            forward = Vector((1, 0, 0))
            if grazing:
                forward = Vector((0.59, 0, -0.81))
            local_x = (forward - forward.dot(out) * out).normalized()
            local_z = local_x.cross(out) * sign

            def lens(row, u, v, centre=centre, out=out, local_x=local_x, local_z=local_z):
                scale, depth, _ = row
                height = aspect * v * (1 - (0.24 if mammal else 0.045) * u * u)
                return centre + radius * (out * depth + scale * (local_x * u + local_z * (height - 0.104 * u)))

            def shade(p, t, u, v):
                c = color(layers[round(t * (len(layers) - 1))][2])
                return c * (1 - 0.39 * ramp(v, 0.08, 0.92))

            self.rings(layers, 20, lens, shade, bone, 0.06)
            glint = centre + radius * (0.302 * out + 0.21 * local_x + 0.245 * local_z)
            self.oval(glint, (radius * 0.158, radius * 0.075, radius * 0.092), 0xCDD3D7, bone, 8)

    def make_mesh(self, label, data, rig, material):
        vertices, faces, colors, weights = data
        mesh = bpy.data.meshes.new(label)
        mesh.from_pydata(vertices, [], faces)
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
        bm.to_mesh(mesh)
        bm.free()
        mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
        attr = mesh.color_attributes.new(name="Coat", type="BYTE_COLOR", domain="POINT")
        attr.data.foreach_set("color_srgb", [v for c in colors for v in (*c, 1)])
        mesh.materials.append(material)
        obj = bpy.data.objects.new(label, mesh)
        rig.users_collection[0].objects.link(obj)
        obj.parent = rig
        obj.modifiers.new("Skin", "ARMATURE").object = rig
        groups = {name: obj.vertex_groups.new(name=name) for name in self.bones}
        for i, influences in enumerate(weights):
            for name, strength in influences.items():
                if strength > 0:
                    groups[name].add([i], strength, "REPLACE")
        mesh.validate()
        return obj

    def fuse(self):
        """Join the shoulders and haunches to the torso before binding the skin."""
        verts, faces, colors, weights = self.parts.pop("Muscle")
        mesh = bpy.data.meshes.new("Volume")
        mesh.from_pydata(verts, [], faces)
        obj = bpy.data.objects.new("Volume", mesh)
        bpy.context.scene.collection.objects.link(obj)
        bpy.context.view_layer.objects.active = obj
        # Voxelise at a uniform resolution relative to the animal's length.
        mesh.remesh_voxel_size = (max(p.y for p in verts) - min(p.y for p in verts)) / 178
        bpy.ops.object.voxel_remesh()
        smooth = obj.modifiers.new("Smooth", "SMOOTH")
        smooth.factor, smooth.iterations = 0.82, 6
        simplify = obj.modifiers.new("Retopology", "DECIMATE")
        simplify.ratio = min(1, 4200 / len(mesh.polygons))
        baked = obj.evaluated_get(bpy.context.evaluated_depsgraph_get()).data
        out, polys, paint, binding = self.parts["Skin"]
        offset = len(out)
        self.surfaces.append(("fur", offset, len(baked.vertices), 1))
        tree = KDTree(len(verts))
        for i, v in enumerate(verts):
            tree.insert(v, i)
        tree.balance()
        for vert in baked.vertices:
            out.append(vert.co.copy())
            total, tint, group = 0, Vector(), {}
            for _, idx, d in tree.find_n(vert.co, 5):
                w = 1 / max(d, 0.0001) ** 2
                total += w
                tint += w * colors[idx]
                for name, strength in weights[idx].items():
                    group[name] = group.get(name, 0) + w * strength
            paint.append(tint / total)
            # Keep the editable skin identical to the four weights per vertex
            # read by the game, including at a fused knee or shoulder.
            if len(group) > 4:
                group = dict(sorted(group.items(), key=lambda item: -item[1])[:4])
                total = sum(group.values())
            binding.append({name: w / total for name, w in group.items()})
        seen = set()
        for face in baked.polygons:
            key = tuple(sorted(face.vertices))
            if key not in seen:
                polys.append(tuple(offset + i for i in face.vertices))
                seen.add(key)
        bpy.data.objects.remove(obj, do_unlink=True)
        bpy.data.meshes.remove(mesh)

    def scale(self, factor):
        for vertices, *_ in self.parts.values():
            for v in vertices:
                v *= factor
        for name, (a, b, parent) in self.bones.items():
            self.bones[name] = (Vector(a) * factor, Vector(b) * factor, parent)
        return self

    def build(self, material):
        scene = bpy.context.scene
        collection = bpy.data.collections.new(self.name)
        scene.collection.children.link(collection)
        arm = bpy.data.armatures.new(self.name)
        rig = bpy.data.objects.new(self.name, arm)
        collection.objects.link(rig)
        bpy.context.view_layer.objects.active = rig
        bpy.ops.object.mode_set(mode="EDIT")
        for name, (start, end, parent) in self.bones.items():
            b = arm.edit_bones.new(name)
            b.head, b.tail = xyz(start), xyz(end)
            if parent:
                b.parent = arm.edit_bones[parent]
        bpy.ops.object.mode_set(mode="OBJECT")
        for label, data in self.parts.items():
            self.make_mesh(label if label != "Skin" else self.name + "-skin", data, rig, material)
        scene.frame_end = self.frames + 1
        for frame in range(self.frames + 1):

            def pose(name, pitch=0, yaw=0, roll=0, dz=0, forward=0, lateral=0, frame=frame):
                b = rig.pose.bones[name]
                basis = b.bone.matrix_local.to_quaternion()
                rotation = (
                    Quaternion((0, 0, 1), yaw) @ Quaternion((1, 0, 0), pitch) @ Quaternion((0, -1, 0), roll)
                )
                b.rotation_quaternion = basis.inverted() @ rotation @ basis
                b.keyframe_insert("rotation_quaternion", frame=frame + 1, group=name)
                if name == "Body" or name.startswith("Upper"):
                    b.location = basis.inverted() @ xyz((forward, lateral, dz))
                    b.keyframe_insert("location", frame=frame + 1, group=name)

            for animate in self.motion:
                animate(tau * frame / self.frames, pose)
        rig.animation_data.action.name = self.name + "-" + self.clip
        scene.frame_set(1)
        return rig
