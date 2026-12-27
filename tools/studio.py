"""Build the editable Blender collections, render an angle or bake the viewer assets."""

import argparse
from importlib import import_module
from math import cos, sin
from pathlib import Path
import sys

import bpy
from mathutils import Vector

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

# Only the default visible layers are rendered in the .blend file.
BELT = {"belt", "beltflask"}
HIDDEN = {"bare", "shirt", "feet", "beard", "cap", "ponytail", "locks", "hose", "watch", "load", "flaskright", "capacity12"} | BELT


def camera(scene, focus, angle):
    height, size = {"head": (1.64, .41), "pack": (1.24, .69), "belt": (1, .65),
                    "runner": (.8, 1.77), "all": (.903, 2.03)}[focus]
    center = Vector((0, 0, height))
    data = bpy.data.cameras.new("Portrait")
    data.type = "ORTHO"
    data.ortho_scale = size
    eye = bpy.data.objects.new("Portrait", data)
    scene.collection.objects.link(eye)
    scene.camera = eye
    eye.location = center + Vector((-sin(angle), -cos(angle), .065)) * 4
    eye.rotation_euler = (center - eye.location).to_track_quat("-Z", "Y").to_euler()
    for name, pos, watts, tint, radius in [
        ("Soleil", (-2.4,-3.3,3.8), 380, (1,.81,.65), 2.4),
        ("Ciel", (2.9,-1.7,1.8), 190, (.60,.78,1), 3),
        ("Crête", (.6,2.4,2.6), 560, (1,.68,.38), 1.6),
    ]:
        light = bpy.data.lights.new(name, "AREA")
        light.energy, light.color, light.size = watts, tint, radius
        ob = bpy.data.objects.new(name, light)
        scene.collection.objects.link(ob)
        ob.location = center + Vector(pos)
        ob.rotation_euler = (center - ob.location).to_track_quat("-Z","Y").to_euler()
    scene.world = bpy.data.worlds.new("Altitude")
    scene.world.color = (.13, .17, .24)
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 8
    scene.cycles.max_bounces = 3
    scene.render.resolution_x = 800 if focus in ("head", "pack", "belt") else 540
    scene.render.resolution_y = 840 if focus in ("head", "pack", "belt") else 1080
    scene.render.resolution_percentage = 100
    scene.view_settings.view_transform = "Standard"


def main(args):
    opts = argparse.ArgumentParser()
    opts.add_argument("--only", choices=["pack", "runner", "head", "belt", "all"], default="all")
    opts.add_argument("--angle", type=float, default=.45)
    opts.add_argument("--save")
    opts.add_argument("--render")
    opts.add_argument("--bake", action="store_true")
    options = opts.parse_args(args)
    if not bpy.data.filepath:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        pieces = ["runner", "head", "pack", "load"]
        if options.only != "all":
            pieces = ["pack" if options.only == "belt" else options.only]
        for piece in pieces:
            import_module("studio_" + piece).build()
        for collection in bpy.data.collections:
            hide = collection.name not in BELT if options.only == "belt" else collection.name in HIDDEN
            if hide:
                collection.hide_render = collection.hide_viewport = True
        camera(bpy.context.scene, options.only, options.angle)
        bpy.context.view_layer.update()
    if options.save:
        bpy.ops.wm.save_as_mainfile(filepath=str(Path(options.save).resolve()), compress=True)
    if options.render:
        bpy.context.scene.render.filepath = str(Path(options.render).resolve())
        bpy.ops.render.render(write_still=True)
    if options.bake:
        from studio_bake import bake
        bake()


if __name__ == "__main__":
    main(sys.argv[sys.argv.index("--")+1:])
