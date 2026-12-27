"""Generate the distant Pyrenean valley for the climbing wall.

blender --background --factory-startup --threads 4 --python-exit-code 1 --python tools/cliff-valley.py
Append "-- preview" to check the composition without replacing the game asset.
"""
import math
from pathlib import Path
import random
import sys

import bpy
from mathutils import Vector
from mathutils.noise import noise, ridged_multi_fractal, turbulence


ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "target/esc-check"
OUT.mkdir(parents=True, exist_ok=True)
PREVIEW = "preview" in sys.argv
rng = random.Random(127)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.cycles.samples = 5 if PREVIEW else 14
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 0
scene.render.resolution_x = 1800
scene.render.resolution_y = 1152
scene.render.resolution_percentage = 50 if PREVIEW else 100
scene.render.threads_mode = "FIXED"
scene.render.threads = 4
scene.view_settings.look = "AgX - Medium High Contrast"

# Long lens looking north. The distant backdrop is seen mostly at both edges.
bpy.ops.object.camera_add(location=(0, -30, 0), rotation=(math.pi / 2, 0, 0))
scene.camera = bpy.context.object
scene.camera.data.type = "ORTHO"
scene.camera.data.ortho_scale = 18
bpy.ops.object.light_add(type="SUN", location=(-15, -3, 10))
sun = bpy.context.object
sun.rotation_euler = Vector((1, .25, -.391)).to_track_quat("-Z", "Y").to_euler()
sun.data.energy = 6.3
sun.data.color = (1, .63, .29)
sun.data.angle = .013


def clamp(a):
    return min(1., max(0., a))


def mix(a, b, t):
    return tuple(x + (y - x) * t for x, y in zip(a, b))


def material(name, lit):
    # A vertex field supplies aerial perspective and diffuse skylight. Direct
    # light and occlusion by adjacent spurs are ray traced by Cycles.
    mat = bpy.data.materials.new(name)
    nodes = mat.node_tree.nodes
    link = mat.node_tree.links.new
    nodes.clear()
    out = nodes.new("ShaderNodeOutputMaterial")
    out.location = (500, 0)
    emission = nodes.new("ShaderNodeEmission")
    emission.location = (0, 120)
    ambient = nodes.new("ShaderNodeVertexColor")
    ambient.layer_name = "Sky"
    ambient.location = (-300, 120)
    link(ambient.outputs["Color"], emission.inputs["Color"])
    combined = emission
    if lit:
        albedo = nodes.new("ShaderNodeVertexColor")
        albedo.layer_name = "Rock"
        albedo.location = (-300, -100)
        diffuse = nodes.new("ShaderNodeBsdfDiffuse")
        diffuse.location = (0, -100)
        link(albedo.outputs["Color"], diffuse.inputs["Color"])
        combined = nodes.new("ShaderNodeAddShader")
        combined.location = (250, 0)
        link(diffuse.outputs[0], combined.inputs[0])
        link(emission.outputs[0], combined.inputs[1])
    link(combined.outputs[0], out.inputs[0])
    return mat


sky = material("Atmosphère", False)
stone = material("Gneiss, névés et forêt", True)


def mesh(name, vertices, faces, ambient, albedo=None):
    data = bpy.data.meshes.new(name)
    data.from_pydata(vertices, [], faces, shade_flat=False)
    data.materials.append(stone if albedo else sky)
    for channel, values in (("Sky", ambient), ("Rock", albedo)):
        if values:
            colors = data.color_attributes.new(name=channel, type="FLOAT_COLOR", domain="POINT")
            colors.data.foreach_set("color", values)
    data.update()
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)
    return obj


def grid(nx, ny):
    return [(i, i + 1, i + nx + 2, i + nx + 1)
            for i in range((nx + 1) * ny) if i % (nx + 1) != nx]


def atmosphere():
    nx, nz = 440, 145
    points, ambient = [], []
    for j in range(nz + 1):
        for i in range(nx + 1):
            x, z = 18.2 * (i / nx - .5), 7 * j / nz - 1
            points.append((x, 43, z))
            zenith = (.024, .274, .78)
            horizon = (2.12, 1.46, 1.02)
            rgb = mix(horizon, zenith, clamp((z - 1.28) / 4.47) ** .34)
            cirrus = turbulence((x * .49, z * 2.2, 5), 6, False)
            cloud = clamp(1.7 * cirrus - .24) * clamp((5.64 - z) * .68)
            rgb = mix(rgb, (2.65, 2.45, 2.3), cloud * .82)
            glow = 1.78 / (1 + ((x + 10) * .44) ** 2 + ((z - 3.2) * .8) ** 2)
            ambient.extend((rgb[0] + glow, rgb[1] + glow * .65, rgb[2] + glow * .24, 1))
    obj = mesh("Ciel et cirrus", points, grid(nx, nz), ambient)
    obj.visible_shadow = False


def woods(points, nx, ny, count, size):
    # Successive whorls of uneven boughs, tapering up to the crown.
    vertices, faces, ambient, albedo = [], [], [], []
    for _ in range(count):
        j = rng.randrange(round(ny * .05), round(ny * .61))
        i = rng.randrange(nx)
        x, y, z = points[j * (nx + 1) + i]
        if z < -6.5 or noise((x, y, 80)) > .39:
            continue
        length = size * rng.uniform(.42, 1.04) * (1.7 if z < -4 else 1)
        lean = length * rng.uniform(-.041, .041)
        tint = rng.uniform(.65, 1.26)
        base = len(vertices)
        for k in range(8):
            row = k / 8
            dz = length * row
            width = (.16 - row * .13) * length
            for b in range(7):
                angle = (b + row * 2.4) * math.tau / 7
                radius = width * rng.uniform(.54, 1.23)
                vertices.append((x + lean * row + math.cos(angle) * radius,
                                 y + math.sin(angle) * radius,
                                 z + dz + length * rng.uniform(-.063, .045)))
                ambient.extend((.009 * tint, .022 * tint, .029 * tint, 1))
                albedo.extend((.052 * tint, .093 * tint, .049 * tint, 1))
                faces.append((base + b, base + (b + 1) % 7, base + 7))
            vertices.append((x + lean * row, y, z + dz + length * .25))
            ambient.extend((.014 * tint, .028 * tint, .035 * tint, 1))
            albedo.extend((.083 * tint, .116 * tint, .058 * tint, 1))
            base += 8
    mesh("Pins à crochets", vertices, faces, ambient, albedo)


def ridge(name, y0, peaks, relief, haze, snowline, seed, nx, ny):
    points, ambient, albedo = [], [], []
    dx, dy = 20 / nx, 7 / ny
    for j in range(ny + 1):
        y = dy * j
        for i in range(nx + 1):
            x = dx * i - 10
            # Intersect several overlapping massifs with narrow subsidiary ridges.
            warp = noise((x * .54, y * .49, seed)) * .34
            u = x + warp
            envelope = max(peak - math.hypot((u - px) * slope, (y - py) * slope * .86)
                           for px, py, peak, slope in peaks)
            rock = ridged_multi_fractal((u * .58, y * .49, seed), 1.01, 2.17, 7, .93, 2.3)
            z = envelope + relief * (rock - .96) + .053 * turbulence((x * 5, y * 5, seed), 3, False)
            z -= 6 * clamp(1 - y / 2.24) ** 2
            points.append((x, y0 + y, z))
    for k, (x, y, z) in enumerate(points):
        dxs = (z - points[k - 1][2]) / dx if k % (nx + 1) else 0
        dys = (z - points[k - nx - 1][2]) / dy if k > nx else 0
        slope = math.hypot(dxs, dys)
        detail = turbulence((x * 3, y * 4, z * 6), 4, False)
        lichen = noise((x * 36, y * 30 + z * 23, z * 16))
        snow = clamp((z - snowline + .73 * detail) * 3.4) * clamp((3.23 - slope + .57 * detail) * 1.7)
        forest = clamp((-.5 - z + detail * .31) * 2)
        base = mix((.268, .232, .208), (.048, .073, .065), forest)
        base = mix(base, (.92, .91, .88), snow)
        fog = clamp(haze * (1.13 - z * .22) ** 1.69 + .004 * (y - y0))
        # Veins and fractured, iron-rich layers remain visible in shade.
        variation = max(.04, 1 + .26 * detail + .47 * lichen)
        light = tuple(base[i] * v * variation for i, v in enumerate((.15, .26, .49)))
        ambient.extend((*mix(light, (.454, .72, 1.07), fog), 1))
        albedo.extend((*(v * (1 - fog * .9) * variation for v in base), 1))
    mesh(name, points, grid(nx, ny), ambient, albedo)
    if y0 == -8:
        woods(points, nx, ny, 4900, .69)


atmosphere()
ridge("Ligne de partage", 29,
      [(-8, 3, 2.1, .6), (-3, 4, 2.5, .82), (1, 2, 2, .7), (5, 6, 2, .55), (9, 3, 2.5, .8)],
      1.22, .58, 1.25, 16, 440, 140)
ridge("Cirque des neiges", 19,
      [(-8, 5, 2.21, 1.12), (-6.2, 3, 3.09, 1.15), (-4.2, 5, 2.58, 1.13), (-1, 3, .9, 1.2),
       (2, 5, .42, 1.17), (4.39, 3.8, 2.23, 1.32), (5.9, 4.82, 3.25, 1.15), (6.6, 3.81, 2.92, 1.6), (7.65, 3.6, 1.28, 1.22)],
      1.06, .18, 1.32, 72, 980 if PREVIEW else 1580, 310 if PREVIEW else 510)
ridge("Éperons", 10,
      [(-9, 4, .94, .72), (-6, 3, .11, .83), (-2, 3, -.81, .82), (2, 3, .3, .72),
       (3.4, 4, 1.14, .8), (9.5, 3.8, .41, .72)], .70, .13, 3, 42, 720, 210)
ridge("Vallée", 1, [(-9, 3, -.81, .44), (-2, 4, -2.04, .56), (2, 2, -2.27, .73),
                   (8.97, 3, -.45, .55)], .34, .041, 6, 34, 480, 150)
ridge("Pins de la combe", -8,
      [(-8.97, 3, -2.11, .38), (-2, 3, -2.82, .28), (3.3, 2, -2.56, .46), (10, 3, -2.68, .47)],
      .22, .0, 10, 23, 350, 110)

if PREVIEW:
    scene.render.filepath = str(OUT / "valley-preview.png")
    scene.render.image_settings.file_format = "PNG"
else:
    target = ROOT / "crates/pyren3d-viewer/assets/climbing/valley.webp"
    target.parent.mkdir(parents=True, exist_ok=True)
    scene.render.filepath = str(target)
    scene.render.image_settings.file_format = "WEBP"
    scene.render.image_settings.quality = 93
    bpy.ops.wm.save_as_mainfile(filepath=str(OUT / "valley.blend"), compress=True)
bpy.ops.render.render(write_still=True)
