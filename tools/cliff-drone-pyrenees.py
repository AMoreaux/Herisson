"""Render the fictional Pyrenean drone panorama, using Blender 5.3 and NumPy.

blender -b --factory-startup -t 3 --python-exit-code 1 -P tools/cliff-drone-pyrenees.py
Append -- preview for a quick composition check under target/esc-check.
"""
import sys
from pathlib import Path

import bpy
import numpy as np
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector


ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT / "target/esc-check/drone-pyrenees"
WORK.mkdir(exist_ok=True, parents=True)
PREVIEW = "preview" in sys.argv
rng = np.random.default_rng(411)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.render.threads_mode = "FIXED"
scene.render.threads = 3
scene.cycles.samples = 4 if PREVIEW else 10
scene.cycles.max_bounces = 0
scene.cycles.use_denoising = True
scene.cycles.pixel_filter_type = 'GAUSSIAN'
scene.cycles.filter_width = 1.15
scene.render.resolution_x = 2400
scene.render.resolution_y = 1500
scene.render.resolution_percentage = 45 if PREVIEW else 100
scene.view_settings.look = "AgX - Medium High Contrast"
scene.world = bpy.data.worlds.new("Atmosphère de haute montagne")
scene.world.node_tree.nodes.get("Background").inputs["Strength"].default_value = 0

bpy.ops.object.camera_add(location=(0, -3100, 1540))
camera = scene.camera = bpy.context.object
camera.name = "Survol de la combe"
camera.rotation_euler = (Vector((0, 0, 385)) - camera.location).to_track_quat("-Z", "Y").to_euler()
camera.data.lens = 45
camera.data.clip_end = 30000
bpy.context.view_layer.update()
for point in [(37, 0, 0), (-46, 88, 720)]:
    u, v, _ = world_to_camera_view(scene, camera, Vector(point))
    print("Route UV", u, 1 - v, flush=True)

bpy.ops.object.light_add(type="SUN", location=(-3500, -1800, 1800))
sun = bpy.context.object
sun.rotation_euler = Vector((1, .62, -.46)).to_track_quat("-Z", "Y").to_euler()
sun.data.energy = 7.5
sun.data.color = (1, .635, .32)
sun.data.angle = .012

# Air light increases in distant valleys. Keep Cycles shadows on each spur.
material = bpy.data.materials.new("Albédo, ciel diffus et brume")
nodes = material.node_tree.nodes
link = material.node_tree.links.new
nodes.clear()
out = nodes.new("ShaderNodeOutputMaterial")
mix_shader = nodes.new("ShaderNodeAddShader")
link(mix_shader.outputs[0], out.inputs[0])
out.location = (540, 0)
mix_shader.location = (300, 0)
for i, (name, kind) in enumerate([("Direct", "BsdfDiffuse"), ("Sky", "Emission")]):
    attr = nodes.new("ShaderNodeVertexColor")
    attr.layer_name = name
    shader = nodes.new("ShaderNode" + kind)
    attr.location = (-300, i * 230)
    shader.location = (0, i * 230)
    link(attr.outputs["Color"], shader.inputs["Color"])
    link(shader.outputs[0], mix_shader.inputs[i])


def blend(a, b, t):
    return a + (b - a) * t


def sat(x):
    return np.clip(x, 0, 1)


def smooth(t):
    t = sat(t)
    return t * t * (3 - 2 * t)


def color(a, b, t):
    return blend(np.asarray(a), np.asarray(b), sat(t)[..., None])


def noise(x, y, seed=0, soft=True):
    # A repeatable 2D value field. Use piecewise linear interpolation for
    # blocky rock and cubic interpolation for weathering and vegetation.
    i, j = np.floor(x).astype('i'), np.floor(y).astype('i')
    u, v = x - i, y - j
    if soft:
        u, v = smooth(u), smooth(v)
    table = np.random.default_rng(seed).uniform(-1, 1, 65536).astype('f')

    def at(a, b):
        return table[(a * 1177 + b * 3719) & 65535]
    return blend(blend(at(i, j), at(i+1, j), u), blend(at(i, j+1), at(i+1, j+1), u), v)


def fbm(x, y, scale, seed, octaves=6, decay=.51, ridges=False):
    u, v = x / scale, y / scale
    amplitude = 1
    field = 0
    for k in range(octaves):
        n = noise(u + .131, v - .71, seed + k, not ridges)
        field += amplitude * (.3 - abs(n) if ridges else n)
        u, v = u * 1.77 + v * 1.014, v * 1.77 - u * 1.014
        amplitude *= decay
    return field


def mesh(name, x, y, z, albedo, ao, faces=None):
    vertices = np.stack((x, y, z), axis=-1).reshape(-1, 3)
    if faces is None:
        cols = z.shape[1]
        a = np.arange(z.size, dtype="i").reshape(z.shape)[:-1, :-1].ravel()
        faces = np.column_stack((a, a + 1, a + cols + 1, a + cols))
    data = bpy.data.meshes.new(name)
    data.vertices.add(len(vertices))
    data.vertices.foreach_set("co", vertices.astype("f").ravel())
    data.loops.add(faces.size)
    data.loops.foreach_set("vertex_index", faces.astype("i").ravel())
    data.polygons.add(len(faces))
    data.polygons.foreach_set("loop_start", np.arange(0, faces.size, faces.shape[1], dtype="i"))
    data.materials.append(material)
    depth = np.maximum(0, y + 420)
    fog = 1 - np.exp(-depth * .000125 * np.exp(-z * .00044))
    indirect = albedo * np.array([.223, .309, .49]) * np.asarray(ao)[..., None]
    air = color(indirect, (.35, .50, .73), fog)
    direct = albedo * (1 - fog[..., None])
    for key, channel in [("Direct", direct), ("Sky", air)]:
        attr = data.color_attributes.new(name=key, type="FLOAT_COLOR", domain="POINT")
        rgba = np.ones((len(vertices), 4), dtype="f")
        rgba[:, :3] = channel.reshape(-1, 3)
        attr.data.foreach_set("color", rgba.ravel())
    data.update()
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)
    return obj


def terrain(name, x, y, z, trees=0, scree=0):
    # Steep, bare ribs cut through alpine grass and the forest canopy.
    dy = np.gradient(z, axis=0) / np.maximum(.2, np.gradient(y, axis=0))
    dx = (np.gradient(z, axis=1) - dy * np.gradient(y, axis=1)) / np.maximum(.2, np.gradient(x, axis=1))
    slope = np.hypot(dx, dy)
    tint = fbm(x, y, 85, 721, 4)
    detail = noise(x / 4, y / 4, 133)
    bare = smooth((slope - .92 + tint * .23 + detail * .17) * 1.8)
    bare = np.maximum(bare, scree)
    woods = smooth((.35 - z / 510 + .55 * tint + detail * .15) * 2) * (1 - bare)
    stone = color((.117, .11, .093), (.38, .322, .25), .51 + tint * .44)
    turf = color((.068, .069, .026), (.265, .193, .065), .52 + tint * .6)
    ground = color(turf, (.027, .059, .037), woods)
    surface = color(ground, stone, bare)
    snow = smooth((z - 1010 + 140 * tint) / 135) * smooth((1.45 - slope + .22 * detail) * 2)
    surface = color(surface, (.88, .91, .94), snow)
    surface *= np.maximum(.12, 1 + .21 * tint + .29 * detail)[..., None]
    mesh(name, x, y, z, surface, .62 + .24 * sat(slope))
    if trees:
        forest(x, y, z, woods, trees)


def forest(x, y, z, woods, count):
    target = np.flatnonzero(woods > rng.uniform(.12, 1, woods.shape))
    picks = rng.choice(target, min(len(target), count), replace=False)
    n = len(picks)
    a, b, h = (p.ravel()[picks, None] for p in (x, y, z))
    size = rng.uniform(8, 23, (n, 1))
    # Irregular whorls on each conifer, with a brighter tip.
    layer = np.arange(3)[None, :, None]
    angle = np.arange(5) * np.pi * .4 + rng.random((n, 3, 1)) * 6
    width = rng.uniform(.15, .29, (n, 3, 5)) * (1 - layer * .27)
    def rings(values, tip):
        return np.concatenate([values, tip], axis=-1).reshape(n, 18)
    dx = rings(np.cos(angle)*width, np.zeros((n, 3, 1)))
    dy = rings(np.sin(angle)*width, np.zeros((n, 3, 1)))
    dz = rings(rng.uniform(-.11, .09, (n, 3, 5)) + layer * .295, np.broadcast_to(.43 + layer * .295, (n, 3, 1)))
    base = np.arange(n * 18, step=6)[:, None]
    u = base + np.arange(5)
    faces = np.stack((u, base + (np.arange(5) + 1) % 5, base + np.full(5, 5)), axis=-1).reshape(-1, 3)
    needles = color((.018, .046, .032), (.135, .166, .049), rng.random((n, 1))**3)
    needles = needles * (.62 + dz * .72)[..., None]
    mesh("Pins à crochets", a + dx * size, b + dy * size, h + dz * size, needles, .74, faces)


def distant():
    for k, (depth, points) in enumerate([
        (6800, [(-3600, 320, 1330), (-1600, 30, 1340), (600, 510, 740), (2600, 50, 1430)]),
        (3850, [(-2400, 400, 1240), (-1660, 700, 790), (-900, 0, 265),
                (1020, 800, 90), (2120, 410, 840), (2900, 10, 1280)]),
        (2100, [(-2100, 600, 850), (-1340, 300, 380), (-790, 560, 310),
                (720, 180, -10), (1970, 510, 480)]),
        (10500, [(-2500, 0, 1200), (0, 0, 1280), (2500, 0, 1200)]),
    ]):
        nx = 420 if depth > 9000 else (700 if PREVIEW else 940)
        x, v = np.meshgrid(np.linspace(-4600, 4600, nx), np.linspace(-2350, 1300, nx//3))
        y = depth + v
        warp = fbm(x, v, 560, 31+k, 5) * 125
        z = np.maximum.reduce([high - np.hypot(x + warp - a, v - b) * .88 for a, b, high in points])
        z += 180 * fbm(x + warp, y, 400, 17+k*19, 8, .51, True)
        z -= np.maximum(0, -v - 1320) * 1.6
        terrain("Crêtes lointaines", x, y, z)


def foot(x):
    return .205 * (x - 37) + .00047 * (x - 37) ** 2 + 42 * np.sin((x - 37) / 134)


def crown(x):
    a = x + 46
    return np.maximum(30, 720 - .00081 * a*a - 88 * np.sin(a / 113) + 29 * np.sin(a / 48)
                      + 24 * np.sin(a / 23) + 107 * fbm(x, x*.41, 106, 52, 6, .47, True) * sat(abs(a)/58))


def face():
    nx, nz = (940, 425) if PREVIEW else (1600, 756)
    x, t = np.meshgrid(np.linspace(-1480, 1480, nx), np.linspace(0, 1, nz))
    high = crown(x)
    z = blend(-95, high, t)
    axis = 37 - 83 * z / 720
    warp = 13 * fbm(x, z, 172, 65, 5)
    u = x + z * .13 + warp
    v = z - .29 * x + warp * .39
    rib = fbm(u, v * .32, 178, 51, 7, .44, True)
    strata = fbm(u * .36, v, 56, 27, 6, .47, True)
    grain = fbm(x, z, 14, 171, 4, .58, True)
    y = foot(x) + t * (119 + .00043 * (x + 5)**2) - 194 * rib + 16 * strata + 4 * grain
    # Preserve a central line for the map overlay even in portrait crops.
    y = blend(88 * z / 720 + 5 * grain, y, smooth(abs(x - axis) / 117))
    fissure = noise(u / 21, v / 97, 420, False)
    y += 6 * np.exp(-abs(fissure) * 20)
    warm = fbm(u, v, 96, 11, 6)
    stone = color((.078, .067, .055), (.48, .386, .29), .5 + .36 * warm + .31 * strata)
    stain = fbm(u, z * .15, 29, 163, 5)
    stone *= np.maximum(.08, 1 + .45*grain + .45*stain - .52*np.exp(-abs(fissure)*14))[..., None]
    mesh("Grandes dalles", x, y, z, stone, np.clip(.82 + .6 * rib - .66 * grain - .42 * strata, .22, 1))
    # Let the broken crest run back from the lip towards a hanging valley.
    q, d = np.meshgrid(x[0], np.linspace(0, 1, 180 if PREVIEW else 320))
    back = y[-1] + d * 1190
    zz = high[-1] + d * (270 - d*1130) + smooth(d * 10) * 90 * fbm(q, back, 180, 215, 7, .5, True)
    terrain("Arête", q, back, zz)


def valley():
    nx, ny = (990, 550) if PREVIEW else (1390, 745)
    x, t = np.meshgrid(np.linspace(-2350, 2350, nx), np.linspace(0, 1, ny))
    y = blend(-1710, foot(x) + 480, t)
    high = fbm(x, y, 506, 332, 6, .47) * 58 + fbm(x, y, 110, 322, 6, .48, True) * 15
    z = .17*y + .000089*x*x + high
    z -= 165 * np.exp(-((x - 1150 - .06*y)/390)**2)
    # Talus and fallen rock fans between the foot of the wall and the forest.
    grit = fbm(x, y, 42, 621, 4)
    apron = smooth((y - foot(x) + 145 + 52 * grit) / 230) * smooth((810 - abs(x)) / 250)
    z = blend(z, .34 * (y - foot(x)) + 11 * grit + 26, apron)
    z *= smooth(np.hypot(x - 37, y) / 150)
    terrain("Combe boisée", x, y, z, 48000 if PREVIEW else 65500, smooth(1.7 * apron))


distant()
face()
valley()
if PREVIEW:
    scene.render.filepath = str(WORK / "preview.png")
    scene.render.image_settings.file_format = "PNG"
else:
    scene.render.filepath = str(ROOT / "crates/pyren3d-viewer/assets/climbing/drone-pyrenees.webp")
    scene.render.image_settings.file_format = "WEBP"
    scene.render.image_settings.quality = 92
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(WORK / "pyrenees.blend"), compress=True)
bpy.ops.render.render(write_still=True)
