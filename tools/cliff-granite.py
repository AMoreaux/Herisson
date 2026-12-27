"""Model and light the continuous granite wall. Run from the repository root.
blender -b --factory-startup -t 5 --python-exit-code 1 -P tools/cliff-granite.py
"""
from math import tau
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "crates/pyren3d-viewer/assets/climbing"
SOURCE = ROOT / "target/esc-check"
OUT.mkdir(exist_ok=True, parents=True)
SOURCE.mkdir(exist_ok=True, parents=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = 8
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 3
scene.render.image_settings.file_format = 'WEBP'
scene.render.image_settings.quality = 88
scene.render.resolution_x = 896
scene.render.resolution_y = 2688
scene.render.resolution_percentage = 100
scene.world = bpy.data.worlds.new("Reflets du ciel")
scene.world.color = (.39, .53, .78)

# Overdraw the top and bottom by half a metre. Even the shadows line up
# when the viewer repeats the 12 m section. Dimensions are in metres.
rng = np.random.default_rng(625)
x, y = np.meshgrid(np.linspace(-2.16, 2.16, 433), np.linspace(-6.5, 6.5, 1301))


def noise(u, v, periods):
    field = rng.random((periods, periods)) - .5
    i, j = np.floor(u).astype(int), np.floor(v).astype(int)
    a, b = u - i, v - j
    i, j = i % periods, j % periods
    s = (1 - a) * field[j, i] + a * field[j, (i+1) % periods]
    t = (1 - a) * field[(j+1) % periods, i] + a * field[(j+1) % periods, (i+1) % periods]
    return s*(1-b) + t*b


def band(scale, u, v):
    return noise(u*scale, v*scale, 12*scale)


# Heat fractures and two crossing families of tilted bedding planes.
warp = sum(.17 / n * band(n, x, y) for n in (1, 3, 7, 16, 33))
u = x + y / 3 + warp
v = y - x * .26 + warp
relief = .13 * band(1, u, v) + .038 * band(2, u, v)
for slope, frequency, depth in [(.5, .76, .073), (-.75, 1.65, .031)]:
    phase = x * frequency + y * slope + warp * frequency + .31 * band(1, x, y)
    plane = np.abs(phase - np.floor(phase) - .5)
    relief += depth * (np.tanh((phase % 1 - .5) * 28) - (phase % 1 - .5) * 2)
    relief -= depth * np.exp(-plane * 70)
for scale, depth in [(1, .066), (2, .039), (4, .014), (12, .005), (29, .002)]:
    grain = band(scale, x + warp, y - x * .31 + warp * 1.4)
    relief += depth * (np.abs(grain) - np.exp(-np.abs(grain)*56)*.45)

mesh = bpy.data.meshes.new("Dalles et fractures")
ny, nx = x.shape
a = np.arange(x.size).reshape(x.shape)[:-1, :-1].ravel()
quads = np.column_stack((a, a + 1, a + nx + 1, a + nx))
mesh.from_pydata(np.column_stack((x.ravel(), y.ravel(), relief.ravel())).tolist(), [], quads.tolist())
mesh.update()
obj = bpy.data.objects.new("Granite de la grande paroi", mesh)
scene.collection.objects.link(obj)
# Project the stone grain through a cylindrical coordinate field. Each
# mineral vein has the same position at either edge of the rendered band.
coord = mesh.attributes.new("strates", 'FLOAT_VECTOR', 'POINT')
angle = (y / 12 * tau).ravel()
vec = np.column_stack((x.ravel(), np.cos(angle)*1.9, np.sin(angle)*1.9))
coord.data.foreach_set("vector", vec.astype('f').ravel())

material = bpy.data.materials.new("Quartz, feldspath et mica")
obj.data.materials.append(material)
if not material.node_tree:
    material.use_nodes = True
nodes = material.node_tree.nodes
link = material.node_tree.links.new
shader = nodes.get("Principled BSDF")
shader.inputs["Roughness"].default_value = .83
uv = nodes.new("ShaderNodeAttribute")
uv.attribute_name = "strates"
uv.location = -1010, 100


def grain(scale, ypos):
    n = nodes.new("ShaderNodeTexNoise")
    n.location = -770, ypos
    link(uv.outputs["Vector"], n.inputs["Vector"])
    n.inputs["Scale"].default_value = scale
    n.inputs["Detail"].default_value = 5
    n.inputs["Roughness"].default_value = .72
    return n.outputs["Fac"]


salt = grain(98, -110)
mineral = grain(2.4, 240)
mix = nodes.new("ShaderNodeMixRGB")
mix.location = -545, 270
mix.inputs[0].default_value = .52
link(mineral, mix.inputs[1])
link(salt, mix.inputs[2])
ramp = nodes.new("ShaderNodeValToRGB")
ramp.location = -310, 340
stops = ramp.color_ramp.elements
stops[0].position, stops[0].color = .36, (.047, .039, .035, 1)
stops[1].position, stops[1].color = .66, (.78, .68, .47, 1)
stops.new(.455).color = (.17, .155, .14, 1)
stops.new(.515).color = (.305, .26, .21, 1)
stops.new(.56).color = (.46, .398, .32, 1)
link(mix.outputs[0], ramp.inputs[0])
link(ramp.outputs[0], shader.inputs["Base Color"])
bump = nodes.new("ShaderNodeBump")
bump.location = -310, -60
bump.inputs["Strength"].default_value = .48
bump.inputs["Distance"].default_value = .008
link(salt, bump.inputs["Height"])
link(bump.outputs["Normal"], shader.inputs["Normal"])

bpy.ops.object.light_add(type='SUN', location=(-4, 6, 4))
sun = bpy.context.object
sun.name = "Soleil levant"
sun.rotation_euler = Vector((.75, -1.02, -.79)).to_track_quat('-Z', 'Y').to_euler()
sun.data.energy = 4.5
sun.data.angle = .095
sun.data.color = (1, .89, .78)
bpy.ops.object.camera_add(location=(0, 0, 8))
scene.camera = bpy.context.object
scene.camera.data.type = 'ORTHO'
scene.camera.data.ortho_scale = 12
scene.render.filepath = str(OUT / "granite.webp")
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=str(SOURCE / "granite.blend"), compress=True)
bpy.ops.render.render(write_still=True)
