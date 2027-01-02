"""Render a slow-motion study of the exported walk and flight loops in Blender."""

import sys
from pathlib import Path
from random import Random

import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[2]
# Two cycles per shot. Width and camera height are in metres.
SHOTS = [
    ("fox", 1.94, 0.294, (-1, -0.23, 0.113)),
    ("buzzard", 1.89, 0, (-0.58, -1, -0.325)),
    ("wolf", 2.93, 0.48, (-1, -0.47, 0.134)),
    ("kestrel", 1.23, 0, (0.413, -1, -0.28)),
    ("red-deer", 5.83, 1.36, (-1, -0.29, 0.131)),
    ("peregrine", 1.78, 0, (-0.65, -1, 0.398)),
]
N = 60
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.cycles.samples = 4
scene.cycles.max_bounces = 3
scene.cycles.use_denoising = True
scene.render.fps = 24
scene.render.resolution_x = 960
scene.render.resolution_y = 540
scene.render.resolution_percentage = 100
scene.frame_end = N * len(SHOTS)
scene.view_settings.view_transform = "AgX"
scene.view_settings.look = "AgX - Medium High Contrast"


def texture(tree, vector, scale, low, high):
    noise = tree.nodes.new("ShaderNodeTexNoise")
    tree.links.new(vector, noise.inputs["Vector"])
    noise.inputs["Scale"].default_value = scale
    noise.inputs["Detail"].default_value = 5
    ramp = tree.nodes.new("ShaderNodeValToRGB")
    tree.links.new(noise.outputs["Fac"], ramp.inputs[0])
    for element, position, color in zip(ramp.color_ramp.elements, (0.31, 0.705), (low, high)):
        element.position = position
        element.color = (*color, 1)
    return ramp.outputs[0]


scene.world = bpy.data.worlds.new("Sky")
tree = scene.world.node_tree
normal = tree.nodes.new("ShaderNodeTexCoord").outputs["Normal"]
sky = texture(tree, normal, 3.9, (0.18, 0.411, 0.723), (1.14, 1.13, 1.04))
tree.links.new(sky, tree.nodes.get("Background").inputs[0])
for angles, power, color in [
    ((-0.8, -0.69, 0.2), 3.65, (1, 0.832, 0.67)),
    ((-1.11, 0.94, 0.34), 2.35, (1, 0.94, 0.82)),
]:
    bpy.ops.object.light_add(type="SUN", rotation=angles)
    lamp = bpy.context.object.data
    lamp.energy, lamp.color, lamp.angle = power, color, 0.36

bpy.ops.mesh.primitive_plane_add(size=42)
floor = bpy.context.object
mat = bpy.data.materials.new("Heath")
tree = mat.node_tree
point = tree.nodes.new("ShaderNodeNewGeometry").outputs["Position"]
grass = texture(tree, point, 3.8, (0.046, 0.094, 0.024), (0.35, 0.246, 0.112))
tree.links.new(grass, tree.nodes.get("Principled BSDF").inputs[0])
tree.nodes.get("Principled BSDF").inputs["Roughness"].default_value = 1
floor.data.materials.append(mat)

# A strip of short blades makes the supporting foot easy to track.
rng = Random(31)
verts, faces = [], []
for _ in range(6800):
    x, y = rng.uniform(-1.6, 8), rng.uniform(-5.4, 2.8)
    height = rng.uniform(0.012, 0.156) * (0.16 if abs(x) < 0.37 else 1)
    for _blade in range(5):
        h = height * rng.uniform(0.55, 1.4)
        width = rng.uniform(0.002, 0.007)
        i = len(verts)
        verts.extend(
            [(x, y - width, -0.002), (x, y + width, -0.002), (x + rng.uniform(-h, h), y + rng.uniform(-h, h), h)]
        )
        faces.append((i, i + 1, i + 2))
mesh = bpy.data.meshes.new("Grass")
mesh.from_pydata(verts, [], faces)
mesh.materials.append(mat)
scene.collection.objects.link(bpy.data.objects.new("Grass", mesh))

# A distant, defocused tree line behind the path.
wood = bpy.data.materials.new("Tree line")
tree = wood.node_tree
point = tree.nodes.new("ShaderNodeNewGeometry").outputs["Position"]
leaves = texture(tree, point, 4.8, (0.009, 0.034, 0.019), (0.105, 0.162, 0.076))
tree.links.new(leaves, tree.nodes.get("Principled BSDF").inputs[0])
bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2)
crown = bpy.context.object
bpy.ops.object.shade_smooth()
crown.data.materials.append(wood)
for i in range(254):
    tree = crown if not i else crown.copy()
    if i:
        scene.collection.objects.link(tree)
    tree.location = (rng.uniform(5.5, 14), rng.uniform(-12, 19), rng.uniform(-0.4, 1.4))
    tree.scale = (1, rng.uniform(0.26, 0.95), rng.uniform(1.43, 4.81))

for i, (kind, width, height, eye) in enumerate(SHOTS):
    start = i * N + 1
    bpy.ops.object.select_all(action="DESELECT")
    bpy.ops.import_scene.gltf(filepath=str(ROOT / "assets/ede-wildlife" / (kind + ".glb")))
    rig = next(o for o in bpy.context.selected_objects if o.type == "ARMATURE")
    for obj in rig.children:
        for frame, hidden in ((0, True), (start, False), (start + N, True)):
            obj.hide_render = hidden
            obj.keyframe_insert("hide_render", frame=frame)

    # Re-time the imported action, retaining its exact joint transforms.
    action = rig.animation_data.action
    first, last = action.frame_range
    for fc in action.layers[0].strips[0].channelbags[0].fcurves:
        for k in fc.keyframe_points:
            k.co.x = start + (k.co.x - first) * (N / 2) / (last - first)
            k.interpolation = "LINEAR"
        fc.update()
        if fc.keyframe_points[-1].co.x > start:
            fc.modifiers.new("CYCLES")

    bpy.ops.object.camera_add()
    camera = bpy.context.object
    scene.timeline_markers.new(kind, frame=start).camera = camera
    if i == 0:
        scene.camera = camera
    camera.data.lens = 62
    camera.data.dof.use_dof = True
    camera.data.dof.aperture_fstop = 0.57 / height**0.66 if height else 14
    stride = rig.get("strideLength", width * 0.78)
    for frame in range(N + 1):
        u = frame / N
        rig.location = (0, -2 * stride * u, 0 if height else 56)
        rig.keyframe_insert("location", frame=start + frame)
        offset = Vector(eye)
        offset.x += 0.39 * (u - 0.5) if not height else 0
        offset.y += 0.33 * (u - 0.5) if height else 0
        offset.normalize()
        distance = width * camera.data.lens / 36
        camera.data.dof.focus_distance = distance
        target = rig.location.copy() + Vector((0, -width * 0.034 if height else width * 0.057, height))
        camera.location = target + distance * offset
        camera.rotation_euler = (-offset).to_track_quat("-Z", "Y").to_euler()
        camera.keyframe_insert("location", frame=start + frame)
        camera.keyframe_insert("rotation_euler", frame=start + frame)

if "--" in sys.argv:
    scene.render.resolution_percentage = 60
    for arg in sys.argv[sys.argv.index("--") + 1 :]:
        scene.frame_set(int(arg))
        scene.render.filepath = "/tmp/ede-shot-" + arg + ".png"
        bpy.ops.render.render(write_still=True)
else:
    scene.render.image_settings.media_type = "VIDEO"
    scene.render.image_settings.file_format = "FFMPEG"
    scene.render.ffmpeg.format = "MPEG4"
    scene.render.ffmpeg.codec = "H264"
    scene.render.ffmpeg.constant_rate_factor = "HIGH"
    scene.render.filepath = str(ROOT / "exports/ede-wildlife-motion.mp4")
    bpy.ops.render.render(animation=True)
