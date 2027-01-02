"""Build the Ede wildlife library with Blender in background mode."""

import sys
from pathlib import Path

import bpy

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))
sys.dont_write_bytecode = True

from birds import heron, perched, swimmer
from flight import FLIERS, bat, flier
from grazers import grazer
from heath import butterfly, lizard, newt
from mammals import SPECIES, mammal
from pelt import coat_uv, detail_material, groom, guard_hair
from surfaces import finish_kind, map_surface, occlusion, pattern
from woodbirds import kingfisher, woodbird
from woodland import runner


def build():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = 24
    material = bpy.data.materials.new("Wildlife")
    material.use_backface_culling = True
    tree = material.node_tree
    shader = tree.nodes.get("Principled BSDF")
    shader.inputs["Roughness"].default_value = 0.83
    colors = tree.nodes.new("ShaderNodeVertexColor")
    colors.layer_name = "Coat"
    tree.links.new(colors.outputs[0], shader.inputs["Base Color"])
    finishes = {"fur": detail_material(material, "fur", guard_hair())}
    models = [mammal(name) for name in SPECIES]
    models.extend(flier(name) for name in FLIERS)
    models.extend([bat("water-bat"), bat("long-eared-bat")])
    models.extend(
        [
            heron(),
            swimmer("coot"),
            swimmer("gadwall"),
            swimmer("gadwall-female"),
            perched("lesser-spotted-woodpecker"),
            perched("stonechat"),
            lizard(),
            butterfly(),
            runner("red-squirrel"),
            runner("brown-hare"),
            runner("pine-marten"),
            grazer("new-forest-pony"),
            grazer("sayaguesa"),
            woodbird("black-woodpecker"),
            woodbird("green-woodpecker"),
            woodbird("nuthatch"),
            kingfisher(),
            newt(),
        ]
    )
    directory = ROOT / "assets" / "ede-wildlife"
    directory.mkdir(exist_ok=True)
    for i, model in enumerate(models):
        kind = finish_kind(model)
        if kind == "fur":
            groom(model)
        if kind not in finishes:
            finishes[kind] = detail_material(material, kind, pattern(kind))
        rig = model.build(material)
        if model.name in SPECIES:
            rig["strideLength"] = model.stride
            rig["stanceFraction"] = model.stance
            rig["hindLead"] = model.lead
        for child in rig.children:
            if child.name == "Antlers":
                continue
            mesh = child.data
            occlusion(mesh)
            if kind == "fur":
                coat_uv(mesh)
            else:
                map_surface(model, mesh)
            mesh.materials[0] = finishes[kind]
        bpy.ops.object.select_all(action="DESELECT")
        for obj in [rig, *rig.children]:
            obj.select_set(True)
        bpy.ops.export_scene.gltf(
            filepath=str(directory / (model.name + ".glb")),
            use_selection=True,
            export_animation_mode="ACTIVE_ACTIONS",
            export_anim_single_armature=False,
            export_vertex_color="ACTIVE",
            export_image_format="JPEG",
            export_jpeg_quality=83,
            export_frame_step=1 if model.frames > 24 or model.clip == "Fly" else 2,
            export_extras=True,
            export_anim_slide_to_zero=True,
            export_nla_strips_merged_animation_name=model.clip,
            export_optimize_animation_keep_anim_armature=False,
        )
        # Move only the editable copies. Game files stay rooted at the origin.
        row = (-4.2, -2.14, -0.47, 0.34, 1.32, 2.14, 2.83, 3.63, 6.05, 7.65, 8.29)[i // 3]
        rig.location = ((i % 3 - 1) * 1.67, row, 0)
        rig.data.display_type = "STICK"
    scene.frame_end = max(model.frames for model in models)
    for action in bpy.data.actions:
        for layer in action.layers:
            for strip in layer.strips:
                for bag in strip.channelbags:
                    for curve in bag.fcurves:
                        curve.modifiers.new("CYCLES")
    bpy.ops.object.select_all(action="DESELECT")
    for area in bpy.context.screen.areas:
        if area.type == "VIEW_3D":
            area.spaces.active.region_3d.view_distance = 12
            area.spaces.active.region_3d.view_location = (0, 1.5, 0)
            area.spaces.active.shading.color_type = "VERTEX"
            area.spaces.active.overlay.show_floor = False
            area.spaces.active.overlay.show_axis_x = False
            area.spaces.active.overlay.show_axis_y = False
    bpy.context.preferences.filepaths.save_version = 0
    (ROOT / "exports").mkdir(exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=str(ROOT / "exports" / "ede-wildlife.blend"), compress=True)


build()
