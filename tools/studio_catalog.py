"""Create, inspect and bake the Blender assets for Adventure's inventory."""

import argparse
from importlib import import_module
import json
from math import cos, sin, tan
from pathlib import Path
import sys

import bpy
from mathutils import Quaternion, Vector

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from studio_bake import OUT, write_layers

FAMILIES = ("clothes", "supplies", "alpine", "camp")


def frame_product(recipe):
    """Open in an orthographic three-quarter view. Leave shader colours intact."""
    for group in bpy.data.collections:
        group.hide_render = group.hide_viewport = group.name not in recipe["parts"]
    # Neutral dyes grade around sRGB 128 in the game. Change the solid viewport
    # swatch only, so exporting this .blend still works for the other variants.
    for mat in bpy.data.materials:
        role = mat.get("role")
        if role not in ("fabric", "accent", "label"):
            continue
        code = recipe.get("tints", {}).get(role, "808080")
        swatch = bytes.fromhex(code.lstrip("#"))
        shade = bytes.fromhex(mat.name.split(":")[1])
        channels = [(v*t/128 if v <= 128 else t+(v-128)*(255-t)/127)/255
                    for v, t in zip(shade, swatch)]
        mat.diffuse_color = [v/12.92 if v <= .04045 else ((v+.055)/1.055)**2.4
                             for v in channels] + [1]
    bpy.context.view_layer.update()
    corners = [obj.matrix_world @ Vector(p) for key in recipe["parts"]
               for obj in bpy.data.collections[key].objects for p in obj.bound_box]
    low, high = (Vector(fn(axis) for axis in zip(*corners)) for fn in (min, max))
    yaw, pitch = recipe["angle"]
    eye = Vector((-sin(yaw), -cos(yaw), tan(pitch)))
    for area in bpy.context.screen.areas:
        if area.type != "VIEW_3D":
            continue
        view = area.spaces.active
        view.shading.color_type = "MATERIAL"
        view.shading.show_cavity = True
        view.overlay.show_floor = False
        view.overlay.show_axis_x = view.overlay.show_axis_y = False
        view.overlay.show_cursor = False
        region = view.region_3d
        region.view_perspective = "ORTHO"
        region.view_location = (low+high)*.5
        region.view_distance = (high-low).length*1.35
        region.view_rotation = eye.to_track_quat("Z", "Y") @ Quaternion((0,0,1), recipe.get("roll", 0))


def main(argv):
    parser = argparse.ArgumentParser()
    parser.add_argument("family", choices=FAMILIES)
    parser.add_argument("--save", type=Path)
    parser.add_argument("--bake", action="store_true")
    parser.add_argument("--show", help="Make one item's collections visible in the saved file")
    args = parser.parse_args(argv)
    if bpy.data.filepath:
        scene = bpy.context.scene
        if scene.get("family") != args.family:
            raise ValueError("The scene belongs to a different catalogue family")
        recipes = json.loads(scene["recipes"])
    else:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        scene = bpy.context.scene
        recipes = import_module("studio_"+args.family).build()
        scene["family"] = args.family
        scene["recipes"] = json.dumps(recipes, separators=(",", ":"))
    if args.save:
        frame_product(recipes[args.show or next(iter(recipes))])
        bpy.ops.wm.save_as_mainfile(filepath=str(args.save.resolve()), compress=True)
    if args.bake:
        write_layers(OUT.with_name(f"gear-{args.family}.bin"), recipes)
    print(args.family, len(recipes), "articles")


if __name__ == "__main__":
    main(sys.argv[sys.argv.index("--")+1:])
