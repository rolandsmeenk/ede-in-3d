"""Blender background preview of the exported skins, each framed independently."""

import sys
from math import ceil
from pathlib import Path

import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[2]
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.cycles.samples = 5
scene.cycles.max_bounces = 2
scene.cycles.use_denoising = True
scene.world = bpy.data.worlds.new("Studio")
scene.world.color = (0.53, 0.59, 0.65)
scene.view_settings.view_transform = "AgX"
scene.view_settings.look = "AgX - Medium High Contrast"
scene.render.image_settings.file_format = "PNG"
scene.render.film_transparent = False
files = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
models = files or [
    "red-deer",
    "roe-deer",
    "wild-boar",
    "fox",
    "wolf",
    "badger",
    "peregrine",
    "buzzard",
    "kestrel",
    "nightjar",
    "skylark",
    "butterfly",
    "long-eared-bat",
    "water-bat",
    "sand-lizard",
    "heron",
    "lesser-spotted-woodpecker",
    "stonechat",
    "gadwall",
    "gadwall-female",
    "coot",
    "red-squirrel",
    "brown-hare",
    "pine-marten",
    "kingfisher",
    "black-woodpecker",
    "green-woodpecker",
    "nuthatch",
    "alpine-newt",
    "new-forest-pony",
    "sayaguesa",
]
sources = [ROOT / "assets/ede-wildlife"]
if files[:1] == ["--compare"]:
    sources.insert(0, Path(files[1]))
    selection = files[2:] or ["wild-boar", "red-squirrel", "kingfisher", "gadwall-female", "new-forest-pony"]
    models = [kind for kind in selection for _ in sources]
columns = 2 if len(sources) == 2 else min(5 if files else 4, len(models))
rows = ceil(len(models) / columns)
scene.render.resolution_x = columns * 512
scene.render.resolution_y = rows * 418
scene.render.resolution_percentage = 100
filename = "ede-wildlife-selection.png" if files else "ede-wildlife.png"
if len(sources) == 2:
    filename = "ede-wildlife-comparison.png"
scene.render.filepath = str(ROOT / "exports" / filename)

bpy.ops.object.camera_add(location=(0, 0, 12))
scene.camera = bpy.context.object
scene.camera.data.type = "ORTHO"
scene.camera.data.ortho_scale = max(columns, rows * 418 / 512)
bpy.ops.object.light_add(type="SUN")
sun = bpy.context.object
sun.data.energy = 3.2
sun.data.angle = 0.4
sun.rotation_euler = (-0.86, 0.51, 0)
bpy.ops.object.light_add(type="SUN")
sun = bpy.context.object
sun.data.energy = 3.3
sun.data.angle = 0.7
sun.rotation_euler = (-1.88, -0.5, 0)
bpy.ops.mesh.primitive_plane_add(size=24, location=(0, 0, -1))
back = bpy.context.object
mat = bpy.data.materials.new("Slate")
shader = mat.node_tree.nodes.get("Principled BSDF")
shader.inputs["Base Color"].default_value = (0, 0, 0, 1)
shader.inputs["Specular IOR Level"].default_value = 0
shader.inputs["Emission Color"].default_value = (0.61, 0.68, 0.67, 1)
shader.inputs["Emission Strength"].default_value = 1.2
back.data.materials.append(mat)

pair = []
for i, kind in enumerate(models):
    bpy.ops.object.select_all(action="DESELECT")
    source = sources[i % len(sources)]
    bpy.ops.import_scene.gltf(filepath=str(source / (kind + ".glb")))
    objects = list(bpy.context.selected_objects)
    bpy.ops.object.empty_add()
    root = bpy.context.object
    for obj in objects:
        if not obj.parent:
            obj.parent = root
    flying = kind in (
        "water-bat",
        "long-eared-bat",
        "butterfly",
        "buzzard",
        "skylark",
        "kestrel",
        "nightjar",
        "peregrine",
    )
    eye = (-0.38, -0.64, 1.3) if flying else (-1, -0.46, 0.185)
    root.rotation_mode = "QUATERNION"
    root.rotation_quaternion = Vector(eye).to_track_quat("Z", "Y").inverted()
    scene.frame_set(4)
    deps = bpy.context.evaluated_depsgraph_get()
    points = []
    for obj in objects:
        if obj.type == "MESH":
            mesh = obj.evaluated_get(deps)
            points.extend(mesh.matrix_world @ v.co for v in mesh.data.vertices)
    low = Vector(map(min, zip(*points)))
    high = Vector(map(max, zip(*points)))
    scale = min(0.91 / (high.x - low.x), 0.736 / (high.y - low.y))
    frame = Vector((i % columns - (columns - 1) / 2, ((rows - 1) / 2 - i // columns) * 418 / 512, 0))
    pair.append((root, frame, (high + low) / 2, scale))
    if len(pair) == len(sources):
        scale = min(item[3] for item in pair)
        for obj, frame, centre, _ in pair:
            obj.scale = (scale,) * 3
            obj.location = frame - centre * scale
        pair.clear()

bpy.ops.render.render(write_still=True)
