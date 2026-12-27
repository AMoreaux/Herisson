"""Combine the animated Blender rig and the detailed David survey.

Run after cliff-zirben-blender.py, cliff-motion.mjs, cliff-scree.py and
cliff-rig.py with Node 24 on PATH. Append -a to render the full sequence.
blender -b --factory-startup --python-exit-code 1 -P tools/cliff-ascension.py
"""
import json
from math import cos, pi, sin
from pathlib import Path
import runpy

import bpy
from mathutils import Vector
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "target/esc-check"
RIG = SOURCE / "rig"


def survey(scene):
    with bpy.data.libraries.load(str(SOURCE / "zirben-david.blend"), link=False) as (_, assets):
        assets.objects = ["David"]
    wall = assets.objects[0]
    scene.collection.objects.link(wall)
    bpy.data.texts.new("Sources et licences").write(wall["Source"])
    # The orthographic Blender scene uses the median depth for its zero
    # and centres the section vertically. Convert into the game's frame.
    scan = runpy.run_path(str(ROOT / "tools/cliff-mesh.py"))["david"]()["scan"]
    with np.load(SOURCE / "zirben/david.npz") as grid:
        origin = float(np.median(grid["depth"][grid["valid"]]))
    wall.rotation_euler.x = pi / 2
    wall.location = (0, origin - scan["line"][0][2], scan["height"] / 2 - 1.2)
    wall.data.shade_smooth()


def tracking(scene, poses):
    if len(poses) != scene.frame_end or len(poses) < 2:
        raise ValueError("Re-export the animated climber after generating poses.json")
    camera = scene.camera
    camera.data.type = "PERSP"
    camera.data.lens = 64
    heights = [frame["pose"]["pose"]["hip"]["z"] for frame in poses]
    for i in range(len(poses)):
        t = i / (len(poses) - 1)
        t = t * t * (3 - 2 * t)
        # Smooth vertical tracking but retain the lateral weight shift.
        z = sum(heights[max(0, min(i+j, len(poses)-1))] for j in range(-19, 20)) / 39
        target = Vector((.008, -.79, z + .238))
        angle = -.64 + .96 * t
        camera.location = target + Vector((4.15*sin(angle), -4.15*cos(angle), .04+.23*t))
        camera.rotation_euler = (target - camera.location).to_track_quat("-Z", "Y").to_euler()
        for key in ["location", "rotation_euler"]:
            camera.keyframe_insert(data_path=key, frame=i+1)
    scene.frame_set(1)


def ground():
    bpy.ops.mesh.primitive_grid_add(x_subdivisions=86, y_subdivisions=86, size=6, location=(0, 1.35, .025))
    mesh = bpy.context.object
    mesh.name = "Éboulis illustrés"
    for vertex in mesh.data.vertices:
        x, y, _ = vertex.co
        vertex.co.z = .016*sin(23*x+y*4)*cos(8*y+x*2) + .022*sin(5*x+y*2)
    mesh.data.shade_smooth()
    material = bpy.data.materials.new("Granite")
    mesh.data.materials.append(material)
    nodes = material.node_tree.nodes
    link = material.node_tree.links.new
    image = nodes.new("ShaderNodeTexImage")
    image.image = bpy.data.images.load(str(ROOT / "crates/pyren3d-viewer/assets/climbing/scree.webp"))
    image.image.pack()
    for uv in mesh.data.uv_layers.active.data:
        uv.uv *= 3.4
    shader = nodes.get("Principled BSDF")
    shader.inputs["Roughness"].default_value = .92
    bump = nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = .55
    bump.inputs["Distance"].default_value = .07
    link(image.outputs["Color"], shader.inputs["Base Color"])
    link(image.outputs["Color"], bump.inputs["Height"])
    link(bump.outputs["Normal"], shader.inputs["Normal"])


bpy.ops.wm.open_mainfile(filepath=str(RIG / "climber.blend"))
scene = bpy.context.scene
survey(scene)
tracking(scene, json.loads((RIG / "poses.json").read_text())["frames"])
scene.render.resolution_x = 672
scene.render.resolution_y = 840
scene.render.film_transparent = False
scene.render.image_settings.file_format = "JPEG"
scene.render.image_settings.quality = 96
scene.render.image_settings.color_mode = "RGB"
scene.render.use_persistent_data = True
scene.cycles.max_bounces = 2
scene.cycles.diffuse_bounces = 1
scene.cycles.samples = 4
scene.cycles.use_denoising = True
scene.cycles.use_animated_seed = False
scene.cycles.use_adaptive_sampling = False
scene.render.filepath = "//cycles/ascension-"
scene.world.node_tree.nodes.get("Background").inputs["Color"].default_value = (.24, .31, .42, 1)
bpy.ops.object.light_add(type="SUN", location=(-3, -3, 4))
sun = bpy.context.object
sun.rotation_euler = Vector((.72, 1, -.82)).to_track_quat("-Z", "Y").to_euler()
sun.data.energy = 1.77
sun.data.angle = .21
sun.data.color = (1, .79, .585)
ground()
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=str(RIG / "david.blend"), compress=True)
