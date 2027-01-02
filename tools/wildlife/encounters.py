"""Bake ten self-contained playback scenes from the rigs and the game's own paths."""

import json
import subprocess
from pathlib import Path

import bpy
from mathutils import Quaternion, Vector

HERE = Path(__file__).resolve().parent
OUT = HERE.parents[1] / "exports"
# Name, duration, camera direction, horizontal frame in metres, aim, tracking fraction.
SHOTS = {
    "red-squirrel": ("Eekhoorn", 10, (-1, -0.24, 0.12), 1.65, (0, -1.08, 2.22), 0.8),
    "brown-hare": ("Haas", 7.6, (0.2, -1, 0.14), 3.2, (0, 0, 0.24), 0.85),
    "kingfisher": ("IJsvogel", 6, (-1, -0.26, 0.12), 0.96, (0, -0.68, 0.68), 0.84),
    "pine-marten": ("Boommarter", 6.91, (-1, -0.1, 0.13), 2.48, (0, 0, 4.29), 0.7),
    "black-woodpecker": ("Zwarte specht", 3, (-0.92, -0.82, 0.13), 1.17, (-0.21, 0.22, 1.76), 0),
    "nuthatch": ("Boomklever", 8, (1, 0.95, 0.15), 0.97, (0.17, -0.08, 1.7), 0.86),
    "alpine-newt": ("Alpenwatersalamander", 16.11, (-0.25, -0.1, 1), 0.32, (0, 0, 0), 1),
    "green-woodpecker": ("Groene specht", 8.82, (0.96, -0.4, 0.18), 0.89, (0, 0, 0.15), 0.5),
    "new-forest-pony": ("New Forest-pony's", 10.62, (0.44, -1, 0.3), 13.85, (-1.24, 1.72, 0.87), 0),
    "sayaguesa": ("Sayaguesa-runderen", 9.81, (0.05, -1, 0.19), 8, (2.12, -0.77, 0.92), 0),
}


def surface(scene, name, verts, faces, colors):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    coat = mesh.color_attributes.new(name="Coat", type="FLOAT_COLOR", domain="POINT")
    coat.data.foreach_set("color", colors)
    material = bpy.data.materials.get("Habitat")
    if not material:
        material = bpy.data.materials.new("Habitat")
        tree = material.node_tree
        vertex = tree.nodes.new("ShaderNodeVertexColor")
        vertex.layer_name = "Coat"
        tree.links.new(vertex.outputs[0], tree.nodes.get("Principled BSDF").inputs["Base Color"])
    mesh.materials.append(material)
    scene.collection.objects.link(bpy.data.objects.new(name, mesh))


def context(scene, path, kind):
    if "support" in path:
        raw = path["support"]
        coords = zip(*[iter(raw["vertices"])] * 3)
        verts = [(x, -z, y) for x, y, z in coords]
        colors = [v for c in zip(*[iter(raw["colors"])] * 3) for v in (*c, 1)]
        faces = [(i, i + 1, i + 2) for i in range(0, len(verts), 3)]
        surface(scene, "Perch", verts, faces, colors)
    water = kind in ("kingfisher", "alpine-newt")
    z = -0.013 if kind == "alpine-newt" else -0.005
    color = (0.095, 0.265, 0.31, 1) if water else (0.18, 0.24, 0.12, 1)
    plane = [(-50, -50, z), (50, -50, z), (50, 50, z), (-50, 50, z)]
    surface(scene, "Water" if water else "Ground", plane, [(0, 1, 2, 3)], color * 4)


def curves(action):
    return action.layers[0].strips[0].channelbags[0].fcurves


def bake(rig, source, path):
    # Re-time the original joint channels, including the blend back to rest.
    action = source.copy()
    action.name = rig.name + " - encounter"
    rig.animation_data.action = action
    rig.scale = (path["scale"],) * 3
    frames = path["frames"]
    duration = source.frame_range[1] - 1
    for original, dest in zip(curves(source), curves(action)):
        rest = int(original.data_path.endswith("rotation_quaternion") and original.array_index == 0)
        for modifier in list(dest.modifiers):
            dest.modifiers.remove(modifier)
        points = dest.keyframe_points
        points.clear()
        samples = []
        for i, (_, _, phase, weight) in enumerate(frames):
            value = original.evaluate(1 + phase * duration)
            samples.extend([i + 1, rest + weight * (value - rest)])
        points.add(len(frames))
        points.foreach_set("co", samples)
        dest.update()
    rig.rotation_mode = "QUATERNION"
    previous = Quaternion()
    for i, (pos, quat, *_) in enumerate(frames, 1):
        rotation = Quaternion(quat)
        rotation.make_compatible(previous)
        rig.rotation_quaternion = previous = rotation
        rig.location = pos
        rig.keyframe_insert("location", frame=i)
        rig.keyframe_insert("rotation_quaternion", frame=i)


def frame_shot(scene, kind, frames):
    _, _, eye, width, centre, follow = SHOTS[kind]
    camera = bpy.data.objects.new(kind + " camera", bpy.data.cameras.new(kind))
    scene.collection.objects.link(camera)
    scene.camera = camera
    camera.data.type = "ORTHO"
    camera.data.ortho_scale = width
    eye = Vector(eye).normalized() * 12
    camera.rotation_euler = (-eye).to_track_quat("-Z", "Y").to_euler()
    for i, (location, *_) in enumerate(frames, 1):
        target = Vector(location)
        if kind in ("brown-hare", "pine-marten", "red-squirrel", "green-woodpecker"):
            target.z = centre[2] if kind != "red-squirrel" else target.z + 0.08
        camera.location = eye + Vector(centre).lerp(target, follow)
        if follow:
            camera.keyframe_insert("location", frame=i)
        else:
            break
    light = bpy.data.lights.new("Soft sun", "SUN")
    light.energy, light.angle = 3.3, 0.25
    sun = bpy.data.objects.new("Sun", light)
    sun.rotation_euler = (eye + Vector((1, -2, 9))).to_track_quat("Z", "Y").to_euler()
    scene.collection.objects.link(sun)
    scene.world = bpy.data.worlds.new("Sky")
    scene.world.color = (0.57, 0.67, 0.72)
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 8
    scene.render.fps = 24
    scene.render.resolution_x, scene.render.resolution_y = 1280, 800
    scene.frame_end = len(frames) - 1
    scene.frame_set(1)


def build():
    args = [f"{kind}={shot[1]}" for kind, shot in SHOTS.items()]
    paths = json.loads(subprocess.check_output(["node", "--no-warnings", HERE / "paths.mjs", *args]))
    bpy.ops.wm.read_factory_settings(use_empty=True)
    with bpy.data.libraries.load(str(OUT / "ede-wildlife.blend")) as (_, target):
        target.collections = list(SHOTS)
    first = bpy.context.scene
    for i, (kind, members) in enumerate(paths.items()):
        scene = first if not i else bpy.data.scenes.new(kind)
        scene.name = f"{i + 1:02}  {SHOTS[kind][0]}"
        collection = bpy.data.collections[kind]
        scene.collection.children.link(collection)
        base = bpy.data.objects[kind]
        source = base.animation_data.action
        for index, member in enumerate(members):
            rig = base
            if index:
                rig = base.copy()
                collection.objects.link(rig)
                for mesh in base.children:
                    child = mesh.copy()
                    child.parent = rig
                    child.modifiers["Skin"].object = rig
                    collection.objects.link(child)
            bake(rig, source, member)
        context(scene, members[0], kind)
        frame_shot(scene, kind, members[0]["frames"])
    for area in bpy.context.screen.areas:
        if area.type == "VIEW_3D":
            view = area.spaces.active
            view.overlay.show_overlays = False
            view.shading.color_type = "VERTEX"
            view.shading.light = "STUDIO"
            view.region_3d.view_perspective = "CAMERA"
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(OUT / "ede-wildlife-encounters.blend"), compress=True)


build()
