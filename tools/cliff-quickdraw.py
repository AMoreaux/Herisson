"""Render a front-facing quickdraw with Blender 5.3.
blender -b --factory-startup -t 4 --python-exit-code 1 -P tools/cliff-quickdraw.py

Drawing coordinates in cm: (-3.5, -2, 7, 21). Bolt (0,0), rope (0,16).
"""
from pathlib import Path
from math import pi

import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "target/esc-check"
OUT.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.render.threads_mode = "FIXED"
scene.render.threads = 4
scene.cycles.samples = 32
scene.cycles.max_bounces = 5
scene.cycles.use_denoising = True
scene.render.film_transparent = True
scene.render.resolution_x = 288
scene.render.resolution_y = 864
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "WEBP"
scene.render.image_settings.quality = 96
scene.render.image_settings.color_mode = "RGBA"
scene.view_settings.look = "AgX - Medium High Contrast"
scene.world = bpy.data.worlds.new("Sky")
scene.world.color = (.18, .24, .33)


def material(name, color, roughness=.24, metal=.87):
    m = bpy.data.materials.new(name)
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color, 1)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metal
    return m


alloy = material("Aluminium", (.78, .82, .88))
steel = material("Brushed stainless steel", (.45, .53, .59), .33)
dark = material("Graphite", (.035, .047, .067), .33, .52)
gold = material("Amber anodised alloy", (.98, .30, .017), .26, .62)
copper = material("Recess", (.51, .115, .006))
teal = material("Woven nylon", (.012, .128, .15), .64, .02)
thread = material("Tracer", (.71, .8, .70), .55, 0)
braid = material("Weave", (.022, .19, .23), .67, 0)


# Fine, matte fibres on the webbing and shallower brushing on the metal.
for m, distance in [(teal, .043), (braid, .048), (thread, .042), (steel, .012), (gold, .009)]:
    nodes = m.node_tree.nodes
    link = m.node_tree.links.new
    coords = nodes.new("ShaderNodeTexCoord")
    coords.location = (-1050, 0)
    grain = nodes.new("ShaderNodeTexNoise")
    grain.location = (-820, 0)
    grain.inputs["Scale"].default_value = 32
    grain.inputs["Detail"].default_value = 2
    link(coords.outputs["Object"], grain.inputs["Vector"])
    bump = nodes.new("ShaderNodeBump")
    bump.location = (-530, 0)
    bump.inputs["Strength"].default_value = .58
    bump.inputs["Distance"].default_value = distance
    link(grain.outputs["Fac"], bump.inputs["Height"])
    link(bump.outputs["Normal"], nodes.get("Principled BSDF").inputs["Normal"])


def finish(m, radius):
    o = bpy.context.object
    o.name = m.name
    o.data.materials.append(m)
    mod = o.modifiers.new("Rounded edge", "BEVEL")
    mod.width = radius
    mod.segments = 5
    o.modifiers.new("Normals", "WEIGHTED_NORMAL")
    return o


def pad(m, x, y, z, w, h, d, radius):
    bpy.ops.mesh.primitive_cube_add(size=1, location=(x, -y, z))
    for v in bpy.context.object.data.vertices:
        v.co = (v.co.x*w, v.co.y*h, v.co.z*d)
    return finish(m, radius)


def disc(m, x, y, z, r, h, n=48):
    bpy.ops.mesh.primitive_cylinder_add(vertices=n, radius=r, depth=h, location=(x, -y, z))
    return finish(m, min(.055, h*.25))


def tube(m, radius, points):
    curve = bpy.data.curves.new(m.name, "CURVE")
    curve.dimensions = "3D"
    curve.resolution_u = 12
    curve.bevel_resolution = 5
    curve.bevel_depth = radius
    curve.use_fill_caps = True
    nodes = curve.splines.new("BEZIER").bezier_points
    nodes.add(len(points)-1)
    for k, (x, y, z) in zip(nodes, points):
        k.co = x, -y, z
        k.handle_left_type = k.handle_right_type = "AUTO"
    obj = bpy.data.objects.new(m.name, curve)
    curve.materials.append(m)
    scene.collection.objects.link(obj)
    return obj


# Hanger, raised eye and recessed hex fixing.
plate = disc(steel, 0, .22, 0, 1.65, .43, 14)
plate.scale = (.98, 1.12, 1)
plate.rotation_euler.z = -.14
tube(steel, .39, [(-1.12, .95, .12), (-.81, 2.92, .4), (.21, 3.51, 1.16),
                  (1.21, 2.71, 2.25), (1.28, 1.12, .21)])
disc(dark, 0, 0, .24, 1.23, .12)
disc(alloy, 0, 0, .38, 1.17, .24)
disc(steel, 0, 0, .72, .93, .54, 6).rotation_euler.z = .27
disc(dark, 0, 0, 1, .52, .04)
disc(alloy, 0, 0, 1.09, .43, .23)
disc(steel, 0, 0, 1.22, .34, .05)
disc(dark, 0, 0, 1.25, .185, .015, 6)


def snap(lower):
    # Both spines face left. A bent gate marks the rope end.
    color = gold if lower else alloy
    def p(x, h, front=0):
        return x, (10.91+h if lower else 7.72-h), 1.68 + front + .17*x

    tube(color, .395, [p(1.23, 1.26), p(1.08, .73), p(.13, .02),
                         p(-.79, .04), p(-1.30, .82), p(-1.73, 4.65),
                         p(-1.39, 5.72), p(-.54, 6.05), p(1.28, 5.46),
                         p(1.91, 4.86), p(1.82, 4.21)])
    tube(copper if lower else steel, .102, [p(-1.32, 1.1, .31),
         p(-1.5, 2.9, .32), p(-1.67, 4.48, .31)])
    tube(alloy if lower else dark, .332, [p(1.16, 1.04), p(.99 if lower else 1.5, 2.51),
                                        p(1.86, 4.35)])
    tube(color, .41, [p(1, .7), p(1.22, 1.19)])
    tube(dark, .35, [p(1.79, 4.19), p(1.86, 4.38)])
    for m, r, f in [(dark, .173, .39), (alloy, .113, .43)]:
        disc(m, *p(1.16, 1.02, f), r, .065)


snap(False)
snap(True)

# Double-layer sling looping around the narrow ends of both snap hooks.
pad(teal, 0, 9.31, 1.68, 1.68, 4.47, 1.21, .5)
pad(teal, 0, 9.31, 2.16, 1.58, 3.72, .34, .16)
for j in range(-10, 11):
    x = j * .068
    tube(braid if abs(j) < 9 else thread, .025, [(x, 7.58, 2.31), (x, 11, 2.31)])
for row in range(3):
    y = 8.29 + .68 * row
    for i in range(11):
        x = -.49 + .092*i
        tube(thread, .027, [(x, y, 2.323), (x+.03, y+.14, 2.378), (x+.046, y+.31, 2.323)])
        tube(thread, .026, [(x+.046, y+.31, 2.323), (x+.083, y+.14, 2.378), (x+.092, y, 2.323)])
pad(dark, 0, 10.91, 1.75, 1.89, 1.14, 1.42, .34)
for i in range(3):
    pad(steel, 0, 10.71+i*.2, 2.46, 1.29, .052, .044, .02)


def softbox(pos, power, size, width, tint):
    bpy.ops.object.light_add(type="AREA", location=pos)
    lamp = bpy.context.object
    lamp.rotation_euler = (Vector((0, -8, 1)) - lamp.location).to_track_quat("-Z", "Y").to_euler()
    lamp.data.energy = power
    lamp.data.color = tint
    lamp.data.shape = "RECTANGLE"
    lamp.data.size = size
    lamp.data.size_y = width


softbox((-8, 1, 13), 4200, 6, 18, (1, .83, .67))
softbox((9, -11, 8), 1450, 2.4, 17, (.68, .84, 1))
softbox((-4, -18, 3), 650, 3, 5, (1, .78, .59))
bpy.ops.object.camera_add(location=(0, -8.5, 40))
scene.camera = bpy.context.object
scene.camera.data.type = "ORTHO"
scene.camera.data.ortho_scale = 21
scene.render.filepath = str(ROOT / "crates/pyren3d-viewer/assets/climbing/quickdraw.webp")
bpy.ops.wm.save_as_mainfile(filepath=str(OUT / "quickdraw.blend"), compress=True)
bpy.ops.render.render(write_still=True)
