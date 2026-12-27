"""Generate the game's orthographic climber and a keyframed 3D ascent.

blender --background --factory-startup --threads 4 --python tools/cliff-climber.py
Append -- --preview for PNG proofs or -- --heads for the 13-view head
strip, independently of the body atlas. To animate on David, first build
target/esc-check/zirben-david.blend with cliff-zirben-blender.py. Then append
-- --david to export the two scenes and MP4 to target/esc-check/grace with
FFmpeg. Use -- --david --scenes-only for the two Blender scenes alone or
-- --david --preview for key poses. All three options preserve both atlases.
"""
from math import cos, sin, pi, tau
from pathlib import Path
import subprocess
import sys

import bpy
from mathutils import Matrix, Vector

ROOT = Path(__file__).resolve().parents[1]
DAVID = "--david" in sys.argv
HEADS = "--heads" in sys.argv
SOURCE = ROOT / "target/esc-check"
OUT = SOURCE / "grace" if DAVID or HEADS else SOURCE
OUT.mkdir(parents=True, exist_ok=True)
PREVIEW = "--preview" in sys.argv
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.render.threads_mode = "FIXED"
scene.render.threads = 1 if HEADS else 4
scene.render.film_transparent = True
scene.cycles.samples = 4 if PREVIEW else 20
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 3
scene.cycles.diffuse_bounces = 2
scene.render.image_settings.file_format = "PNG" if PREVIEW else "WEBP"
scene.render.image_settings.color_mode = "RGBA"
scene.render.image_settings.quality = 96
scene.view_settings.look = "AgX - Medium High Contrast"
scene.world = bpy.data.worlds.new("Sky")
scene.world.color = (.095, .13, .17)


def material(name, color, rough=.58, metal=0, weave=0):
    m = bpy.data.materials.new(name)
    nodes = m.node_tree.nodes
    link = m.node_tree.links.new
    shader = nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = (*color, 1)
    shader.inputs["Roughness"].default_value = rough
    shader.inputs["Metallic"].default_value = metal
    if weave:
        uv = nodes.new("ShaderNodeTexCoord")
        noise = nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = weave
        noise.inputs["Detail"].default_value = 2
        link(uv.outputs["Object"], noise.inputs["Vector"])
        bump = nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = .45
        bump.inputs["Distance"].default_value = .00055
        link(noise.outputs["Fac"], bump.inputs["Height"])
        link(bump.outputs["Normal"], shader.inputs["Normal"])
    return m


shell = material("Alpine shell", (.009, .18, .211), .59, weave=520)
yoke = material("Reinforcement", (.007, .063, .105), weave=380)
trim = material("Flatlock", (.10, .45, .49))
navy = material("Softshell", (.038, .072, .113), weave=610)
patch = material("Cordura", (.021, .04, .07), weave=420)
black = material("Nylon", (.009, .013, .023), weave=610)
rubber = material("Rubber", (.008, .009, .012), .64)
alloy = material("Gate", (.62, .68, .68), .26, .83)
cyan = material("Anodized", (.025, .49, .49), .29, .51)
orange = material("ABS", (.96, .135, .008), .32)
gold = material("Webbing", (.81, .21, .009), weave=540)
chalk = material("Magnesia", (.81, .78, .67))
hair = material("Hair", (.048, .022, .013), weave=180)


def complexion(name, tone, roughness, reflection):
    # Keep the warm diffuse light on the arms without the narrow white
    # streak of the hard shell. The rig is in metres, including scatter.
    mat = material(name, tone, roughness)
    nodes = mat.node_tree.nodes
    link = mat.node_tree.links.new
    shader = nodes.get("Principled BSDF")
    shader.inputs["Specular IOR Level"].default_value = reflection
    shader.inputs["Subsurface Weight"].default_value = .065
    shader.inputs["Subsurface Scale"].default_value = .0018

    # Low contrast pigment variation follows each piece as it bends.
    coord = nodes.new("ShaderNodeTexCoord")
    noise = nodes.new("ShaderNodeTexNoise")
    pigment = nodes.new("ShaderNodeValToRGB")
    coord.location, noise.location, pigment.location = (-900, 200), (-690, 200), (-430, 200)
    noise.inputs["Scale"].default_value = 31
    noise.inputs["Detail"].default_value = 3
    low, high = pigment.color_ramp.elements
    low.position, high.position = .24, .76
    low.color = (tone[0] * .90, tone[1] * .83, tone[2] * .86, 1)
    high.color = (tone[0] * 1.10, tone[1] * 1.17, tone[2] * 1.14, 1)
    link(coord.outputs["Object"], noise.inputs["Vector"])
    link(noise.outputs["Fac"], pigment.inputs["Fac"])
    link(pigment.outputs["Color"], shader.inputs["Base Color"])
    return mat


skin = complexion("Skin", (.46, .176, .094), .81, .14)
nail = complexion("Fingertips", (.58, .297, .194), .72, .19)


# Input coordinates in cm, from a joint, down the limb, towards the camera.
def point(x, down, out):
    return Vector((x * .01, -out * .01, -down * .01))


def obj(name, data, root, xyz=(0, 0, 0), mat=None):
    item = bpy.data.objects.new(name, data)
    scene.collection.objects.link(item)
    item.parent = root
    item.location = point(*xyz)
    if mat:
        data.materials.append(mat)
    if not data:
        item.empty_display_size = .02
    return item


# Atlas size 160 x 108 cm. Origins and crops are mirrored in climber.js.
def part(name, x, y):
    return obj(name, None, None, (x - 80, y - 54, 0))


def loft(root, mat, sections, folds=0, resolution=40, sides=48):
    """Elliptical cross sections (down, width, depth, offset X, offset Z).
    Interpolate profiles to add bias-cut creases and slack along the seams.
    """
    rings = [(*row, *([0] * (5-len(row)))) for row in sections]
    verts, faces = [], []
    for i, (start, end) in enumerate(zip(rings, rings[1:])):
        count = max(1, round(resolution * (end[0]-start[0]) / (rings[-1][0]-rings[0][0])))
        for j in range(count + (i == len(rings)-2)):
            f = j/count
            y, w, d, cx, depth = (a*(1-f) + b*f for a, b in zip(start, end))
            for k in range(sides):
                t = k*tau/sides
                x, z = cos(t), sin(t)
                diagonal = y + x*(3*sin(.29*y + .7) + 3.4) + z
                crease = sin(diagonal*.94 + .68*sin(3*t+y*.24))
                slack = (.77 + .23*sin(.43*y)) * (.68 + .28*cos(2*t))
                wrinkle = folds * min(1, w/5) * slack * (crease + .48*sin(diagonal*1.95))
                verts.append(point(cx + x*(w+wrinkle), y, depth + z*(d+wrinkle)))
    for i in range(0, len(verts)-sides, sides):
        for k in range(sides):
            a, b = i+k, i+(k+1)%sides
            faces.append((a, b, b+sides, a+sides))
    faces.extend((tuple(reversed(range(sides))), tuple(range(len(verts)-sides, len(verts)))))
    data = bpy.data.meshes.new(mat.name)
    data.from_pydata(verts, [], faces)
    data.shade_smooth()
    item = obj(mat.name, data, root, mat=mat)
    smooth = item.modifiers.new("Tailoring", "SUBSURF")
    smooth.levels = smooth.render_levels = 1
    return item


def feather(group, start, end):
    # Feather only the overlapping skin at pivots in the flat atlas. The
    # actual 3D assembly uses opaque meshes and their physical occlusion.
    item = next(o for o in group.children if o.data.materials[0] == skin)
    mat = skin.copy()
    item.data.materials[0] = mat
    nodes = mat.node_tree.nodes
    link = mat.node_tree.links.new
    uv = nodes.new("ShaderNodeTexCoord")
    z = nodes.new("ShaderNodeSeparateXYZ")
    alpha = nodes.new("ShaderNodeMapRange")
    alpha.inputs["From Min"].default_value = -.01*end
    alpha.inputs["From Max"].default_value = -.01*start
    link(uv.outputs["Object"], z.inputs["Vector"])
    link(z.outputs["Z"], alpha.inputs[0])
    link(alpha.outputs[0], nodes.get("Principled BSDF").inputs["Alpha"])
    return item


def oval(root, mat, xyz, size, angle=0):
    x, y, d = size
    shape = loft(root, mat, [(y*sin(t), x*cos(t), d*cos(t))
                  for t in ((i-6)*pi/12.01 for i in range(13))], resolution=1, sides=20)
    shape.location = point(*xyz)
    shape.rotation_euler.y = angle
    return shape


def cord(root, mat, pts, width, loop=False):
    data = bpy.data.curves.new(mat.name, "CURVE")
    data.dimensions = "3D"
    data.bevel_depth = width*.01
    data.bevel_resolution = 3
    data.resolution_u = 6
    spline = data.splines.new("BEZIER")
    spline.bezier_points.add(len(pts)-1)
    for k, p in zip(spline.bezier_points, pts):
        k.co = point(*p)
        k.handle_left_type = k.handle_right_type = "AUTO"
    spline.use_cyclic_u = loop
    data.use_fill_caps = True
    return obj(mat.name, data, root, mat=mat)


torso = part("Thorax", 22, 58)
loft(torso, navy, [(-14, 13, 9), (-6, 16, 11), (0, 17, 12), (7, 16, 10), (10, 11, 6), (11, 3, 3)], .42)
for side in (-1, 1):
    oval(torso, navy, (side*7.8, 2, 5), (8.5, 9.6, 6.1), -.15*side)
    cord(torso, patch, [(side*13, -2, 9), (side*12, 4, 10), (side*10, 8, 9)], .2)
loft(torso, shell, [(-55, 7, 6), (-53, 14, 9), (-50, 18, 11), (-46, 19.7, 12.5),
                   (-41, 19.2, 12), (-35, 18.5, 11.9), (-27, 16.3, 10), (-18, 14.5, 9.4),
                   (-15, 16, 10), (-13, 15, 9.6), (-10, 16.4, 10.1), (-6, 15.1, 10)], .85, 100, 72)
loft(torso, yoke, [(-57, 8, 7), (-55, 10, 7.9), (-53, 12.8, 9), (-51, 15, 9)], .3)
cord(torso, yoke, [(-17, -48, 6.3), (-9, -44, 11.46), (0, -43, 12.55), (9, -44, 11.46), (17, -48, 6.3)], .34)
cord(torso, trim, [(-17, -48.4, 6.4), (-9, -44.4, 11.5), (0, -43.45, 12.65), (9, -44.4, 11.5), (17, -48.4, 6.4)], .105)
for side in (-1, 1):
    cord(torso, yoke, [(side*11, -53, 6), (side*16, -45, 7), (side*16.5, -32, 5),
                        (side*12.7, -21, 5.5), (side*12, -9, 7)], .36)
    cord(torso, trim, [(side*10, -53, 6), (side*15.4, -45, 7.25), (side*16, -33, 5.3)], .14)

thigh = part("Thigh.R", 56, 8)
loft(thigh, navy, [(-6, 4, 4), (-3, 8, 8), (2, 9.1, 9.7), (8, 9, 10), (14, 8, 8),
                   (21, 8.5, 8.3, .7), (28, 7.6, 7), (33, 6.2, 6.2), (39, 5.8, 6),
                   (43, 5.8, 5.7), (46, 4, 4), (47, 2, 2)], .6, 87)
cord(thigh, patch, [(7, 3, 6), (6.6, 16, 5), (7, 23, 5.3), (5.5, 30, 5), (4.4, 38, 4)], .32)
loft(thigh, black, [(9, 9.3, 10), (10, 9.6, 10.2), (14, 9.25, 9.3), (15, 8.8, 9)], .18)
cord(thigh, patch, [(-9, 10, 3), (0, 13, 9.85), (8.9, 10, 3)], 1)
cord(thigh, trim, [(-9, 10, 3.8), (0, 13.9, 10.46), (8.9, 10, 3.8)], .13)
cord(thigh, black, [(6, -2, 6), (5.2, 6, 8.5), (5, 12, 9)], 1.16)

calf = part("Shin.R", 77, 8)
loft(calf, navy, [(-5, 3, 3), (0, 5.6, 5.75), (5, 5.8, 6), (10, 6.3, 6.8),
                  (14, 6.55, 7.1, -.28), (20, 5.8, 6.2), (29, 4.5, 4.6),
                  (34, 4.1, 4.6), (39, 4.5, 4.6), (43, 3.9, 4)], .59, 94)
loft(calf, patch, [(-4, 3.8, 4), (0, 5.9, 5.9), (3, 6.1, 6.35), (7, 6.2, 6.5)], .34)
cord(calf, patch, [(4, 5, 5), (5.6, 13, 3.7), (3.4, 32, 3.4), (3.7, 41, 3)], .3)
loft(calf, black, [(38, 4.7, 4.8), (39.5, 4.85, 4.9), (42, 4.4, 4.4)], .2)

arm = part("Upper arm.R", 96, 8)
loft(arm, skin, [(14, 5, 5), (19, 5.5, 5.25), (23, 5, 5.3), (28, 4.1, 4.6),
                 (32, 4.4, 4.3), (35, 3.28, 4.05), (37, 1.4, 2)])
loft(arm, shell, [(-6, 2, 2), (-4, 5.7, 5.7), (0, 7.4, 7.35), (5, 7.7, 7.7),
                 (10, 6.9, 6.9), (17, 6.4, 6.5), (19, 6, 5.8), (22, 6.5, 6.3),
                 (23, 6, 6.2)], .58, 60)
cord(arm, yoke, [(5, 0, 5.5), (5.9, 8, 4.3), (4, 17, 5.2), (4, 23, 5)], .23)
loft(arm, yoke, [(19, 6.2, 6.4), (20, 6.9, 6.8), (23.5, 6.5, 6.7), (24, 5.9, 6)], .32)
cord(arm, trim, [(-6, 21, 3), (0, 22, 6.9), (6, 21, 3)], .2)

forearm = part("Forearm.R", 112, 8)
loft(forearm, skin, [(-4, 1.9, 2), (-2, 4, 3.7), (2, 4.85, 4.4), (6, 5.05, 4.9, -.31),
                     (10, 4.75, 4.53, -.36), (14, 4.25, 3.9, -.28), (20, 3.5, 3.23),
                     (25, 3.1, 2.82), (28, 3.2, 2.73), (30, 2.65, 2.3)])
oval(forearm, skin, (2.4, 8, 1.6), (2.13, 8.3, 2.25), .108)
cord(forearm, skin, [(-2, 8, 4.3), (-1, 17, 3.35), (.5, 24, 2.84)], .16)


def hand(y, style):
    p = part("Hand " + style, 145, y)
    loft(p, skin, [(-2, 3.2, 1.25), (0, 4.35, 2.5), (3, 4.18, 2.46),
                   (6, 3.55, 2.2), (7.5, 3.23, 2.56), (10.3, 3.04, 2.59), (11.4, 2.9, 2.48)])
    for i in range(4):
        x = i*1.99 - 2.99
        if style == "pinch":
            a = (x*.79, i*.7, 1)
            b = (4.5, i*1.8-1.6, 2)
            c = (6, i*1.79-2, -.9)
        else:
            reach = (6.3 if style == "flat" else 4.2) - abs(i-1)*.79
            a = (x, 1.4, .94)
            b = (x*(1.46 if style == "flat" else 1.08), -reach, 1.54)
            c = (x*1.08, -reach-.5, -1.52)
        cord(p, skin, [a, b, c], .99-i*.038)
        oval(p, nail, b, (1-i*.04, 1.17, 1.04))
        oval(p, chalk, c, (.89, .93, 1.18))
    cord(p, skin, [(-2.2, 4.7, 0), (-5.3, 2.6, 0), (-5.7, .31, -.7)], 1.24)
    oval(p, nail, (-5.74, .29, -.77), (1.24, 1.32, 1.23))
    return p


palm = hand(8, "hook")
pinch = hand(30, "pinch")
flat = hand(52, "flat")
overlap = [feather(p, 6, 10.8) for p in (palm, pinch, flat)]
overlap.append(feather(arm, 31.7, 36.3))


def shoe(y, fabric):
    p = part("Shoe " + fabric.name, 147, y)
    loft(p, rubber, [(-14, 3.9, 3.8, -7, 0), (-11, 4.7, 5, -7),
                     (-7, 5.2, 8, -6.6, -2), (-4, 7.3, 10.1, -4.4, -4),
                     (-1, 8.1, 10.5, -3.72, -4), (1.3, 7.7, 10.3, -3.8, -4),
                     (2.34, 6, 8.8, -4, -4)])
    loft(p, fabric, [(-12, 4.65, 5, -7, .4), (-9, 5.2, 6.4, -7, -.4),
                     (-6, 6.3, 9.5, -5.8, -2.85), (-4, 7, 10, -5, -3.5),
                     (-3, 5.3, 8.3, -5, -2)])
    cord(p, black, [(-12, -9, 1), (-8, -5, 6), (-6, -4, 6.5), (-2, -10, 2)], 1.24)
    cord(p, fabric, [(-10, -8, 4), (-10, -14, 4), (-8, -14.2, 4), (-7, -9, 6)], .56)
    cord(p, patch, [(-11, -.4, 1), (-6, -.2, 6.24), (3, -1.5, .2)], .37)
    return p


boot = shoe(81, gold)
shoe(101, cyan)

belt = part("Harness", 23, 89)
loft(belt, black, [(-12, 16, 11), (-11, 17.1, 12.35), (-6, 18, 12.82), (-4.2, 17.5, 12.5)])
for side in (-1, 1):
    def strap(mat, pts, width, loop=False):
        cord(belt, mat, [(x*side, y, d) for x, y, d in pts], width, loop)
    strap(gold, [(0, -7, 12.85), (11, -8, 10), (17, -10, 3)], 1.22)
    strap(black, [(6, -7, 12.5), (11, -3, 11), (17, -4, 7), (17, -9, 5)], .95)
    strap(trim, [(6, -7, 13.25), (11, -3, 12), (17, -4, 7.85)], .21)
    for i, metal in enumerate([alloy, cyan, alloy]):
        x = i*3.1 + 10
        y = -2.8 - i*.48
        z = 13 - i*1.6
        dx = side*1.78 + (i-1)*1.5
        strap(metal, [(x-1, y+1, z), (x+1, y-1, z-1.6), (x+2, y, z), (x+dx+2, y+9, z+1),
                      (x+dx-1, y+10, z+1), (x+dx-2, y+9, z+1)], .57, True)
        strap(gold if i == 1 else alloy, [(x+2, y+1, z), (x+dx+2, y+7, z+1)], .74)
loft(belt, gold, [(-6, 6.8, 6.1, 0, 15), (-2, 6.4, 5.5, 0, 15),
                  (5, 6, 5, 0, 15), (8, 5, 5, 0, 15), (9, 3.5, 4, 0, 15)], .53)
oval(belt, chalk, (0, -6.8, 15), (7.4, 1.56, 6.3))
loft(belt, black, [(-7, 7.5, 6.6, 0, 15), (-4.6, 7.1, 6.5, 0, 15)])
cord(belt, black, [(-4.3, 3, 19), (0, 3, 20.25), (3, 3, 19.57)], 1.38)
cord(belt, trim, [(-2, 3, 20.96), (0, 2, 21), (2, 3, 20.96)], .29)


def helmet(x, yaw, collar=False):
    p = part("Head " + str(yaw), x, 78)
    jaw = (10.4, 4.1, 5.2, 0, -2.7) if not collar else (14, 6.5, 7.9)
    loft(p, skin, [(-6, 5, 7), (-2, 8, 8), (5, 8, 8), (9, 6.3, 7), jaw])
    oval(p, hair, (0, 1, 2), (8.64, 8.6, 8.4))
    for side in (-1, 1):
        oval(p, skin, (side*8.15, 3.6, 0), (1.36, 2.67, 1.44))
        cord(p, black, [(side*9.3, 1, -1), (side*8, 7.3, -2), (side*6, 9, -4)], .6)
        for i in range(4):
            oval(p, hair, (side*(i*1.8+.6), 6.3-i*.4, 7.2-i*.54),
                 (2.25, 2.7+.66*cos(i*4.3), 1.47), .22)
    loft(p, black, [(-3, 10, 11), (3.4, 10.2, 11.6), (4.8, 9, 11)])
    loft(p, orange, [(-12.2, 1, 2), (-11.6, 5, 6), (-10.5, 7.5, 8.9),
                     (-8, 9.4, 10.9), (-5, 10.2, 12), (-.4, 10.77, 12.7),
                     (2, 10.8, 12.63), (2.6, 10.6, 12.5)])
    for side in (-1, 1):
        for i in range(2):
            # Recessed black ventilation ports follow the curvature of the shell.
            u = side*(3.28+4.35*i)
            v = 11.9 - 3.1*i
            oval(p, rubber, (u, -4.4, v-.9), (1.12, 3.37-i*.56, 1.21), side*.31)
        cord(p, black, [(side*8.9, 1.8, 6.8), (side*7.7, 4.41, 7.8), (0, 4.8, 11.4)], .47)
    cord(p, chalk, [(-2, 2.84, 12.39), (2, 2.84, 12.39)], .46)
    # Only the flat atlas needs a collar baked into the head.
    if collar:
        loft(p, yoke, [(9.3, 7.23, 7.6), (9.85, 7.65, 8), (13.8, 8.6, 9.5), (15, 7.1, 8)], .28)
        cord(p, trim, [(-7, 10.4, 3), (0, 10.8, 8.1), (7, 10.4, 3)], .18)
    p.rotation_euler.z = yaw
    return p


if not DAVID and not HEADS:
    helmet(63, 0, collar=True)
    helmet(91, -.55, collar=True)
    helmet(119, .55, collar=True)

bpy.ops.object.camera_add(location=(0, -5, 0), rotation=(pi/2, 0, 0))
scene.camera = bpy.context.object
scene.camera.data.type = "ORTHO"
scene.camera.data.ortho_scale = 1.6
for xyz, energy, radius, color in [
        ((-3.1, -2.2, 3.4), 490, 1.4, (1, .83, .67)),
        ((2.5, -.8, 1.4), 101, 1.6, (.63, .82, 1)),
        ((.4, -2.5, -.9), 34, 2.65, (.77, .87, 1))]:
    bpy.ops.object.light_add(type="AREA", location=xyz)
    light = bpy.context.object
    light.data.energy = energy
    light.data.shape = "DISK"
    light.data.size = radius
    light.data.color = color
    light.rotation_euler = (-light.location).to_track_quat("-Z", "Y").to_euler()

if HEADS:
    # Each 28 cm square is centred on the skull. The same warm light
    # reaches every angle from effectively the same direction.
    for item in list(scene.objects):
        if item.type == "LIGHT":
            item.location *= 30
            item.data.energy *= 900
            item.data.size *= 30
        elif item.type != "CAMERA":
            bpy.data.objects.remove(item, do_unlink=True)
    for i in range(-6, 7):
        helmet(80 + i*28, i/10).location.z = 0
    scene.camera.data.ortho_scale = 3.64
    scene.render.resolution_x = 13*224
    scene.render.resolution_y = 224
    asset = ROOT / "crates/pyren3d-viewer/assets/climbing/head.webp"
    asset.parent.mkdir(parents=True, exist_ok=True)
    scene.render.filepath = str(OUT / "heads.png" if PREVIEW else asset)
    bpy.ops.render.render(write_still=True)
    sys.exit(0)

if not DAVID:
    asset = ROOT / "crates/pyren3d-viewer/assets/climbing/climber.webp"
    asset.parent.mkdir(parents=True, exist_ok=True)
    scale = 5 if PREVIEW else 10
    scene.render.resolution_x = 160*scale
    scene.render.resolution_y = 108*scale
    scene.render.filepath = str(OUT / "climber.png" if PREVIEW else asset)
    bpy.ops.render.render(write_still=True)


for item in overlap:
    item.data.materials[0] = skin

# Reassemble the same meshes for a two-step ascent in metres. Mirrored
# limbs share geometry but each joint gets independent transform channels.
for group in [o for o in scene.objects if o.type == "EMPTY" and o not in
              (torso, arm, forearm, thigh, calf, belt, palm, boot)]:
    for child in group.children:
        bpy.data.objects.remove(child, do_unlink=True)
    bpy.data.objects.remove(group, do_unlink=True)


def duplicate(group):
    left = obj(group.name.removesuffix(".R") + ".L", None, None)
    for child in group.children:
        twin = child.copy()
        twin.parent = left
        scene.collection.objects.link(twin)
    return left


head = helmet(63, 0)
right = (arm, forearm, palm, thigh, calf, boot)
left = tuple(duplicate(group) for group in right)


# The neck has its own pivot below the skull. The collar stays on the
# shoulders while the head turns to look for the next hand or foot.
neck = obj("Cervical", None, None)
loft(neck, skin, [(-3, 5.4, 5.8), (1, 5.25, 5.55), (6, 5.12, 5.55),
                  (11, 6, 6.42), (15, 8, 7.5)])
for side in (-1, 1):
    oval(neck, skin, (side*3.86, 7, 2.45), (1.25, 6.3, 1.66), .11*side)


def david_wall():
    # Keep the original survey vertices, quads and vertex colours within
    # a generous margin around the camera's field and the climber's shadow.
    import numpy as np
    with bpy.data.libraries.load(str(SOURCE / "zirben-david.blend"), link=False) as (_, data):
        data.objects = ["David"]
    survey = data.objects[0]
    mesh = survey.data
    xyz = np.empty((len(mesh.vertices), 3), np.float32)
    rgb = np.empty((len(mesh.vertices), 4), np.float32)
    faces = np.empty((len(mesh.polygons), 4), np.int32)
    mesh.vertices.foreach_get("co", xyz.ravel())
    mesh.color_attributes["Rocktopo"].data.foreach_get("color", rgb.ravel())
    mesh.loops.foreach_get("vertex_index", faces.ravel())
    keep = (abs(xyz[:, 0]) < 1.72) & (abs(xyz[:, 1]+.3) < 1.92)
    selected = np.cumsum(keep)[faces[keep[faces].all(axis=1)]] - 1
    crop = bpy.data.meshes.new("Zirbenwald · David")
    crop.from_pydata(xyz[keep].tolist(), [], selected.tolist())
    crop.update()
    colors = crop.color_attributes.new("Rocktopo", "FLOAT_COLOR", "POINT")
    colors.data.foreach_set("color", rgb[keep].ravel())
    crop.materials.append(mesh.materials[0])
    for node in crop.materials[0].node_tree.nodes:
        if node.type == "BUMP":
            node.inputs["Strength"].default_value = .185
    survey.data = crop
    bpy.data.meshes.remove(mesh)
    survey.rotation_euler.x = pi/2
    survey.location = (0, .166, 1.52)
    scene.collection.objects.link(survey)
    bpy.context.view_layer.update()
    return survey


rock = david_wall() if DAVID else None


def contact(x, z, shoe=False):
    # Sample only fixed endpoints. Ray-casting during a reach would make
    # the free hand follow every millimetre of relief, causing visible jitter.
    y = 0
    if rock:
        samples = []
        for dx, dz in ((0, 0), (-.03, .02), (.03, .02), (0, .04)):
            hit, p, _, _ = rock.ray_cast((x+dx, z+dz-rock.location.z, 4), (0, 0, -1))
            if hit:
                samples.append(rock.location.y-p.z)
        y = min(samples)
    return Vector((x, y-(.134 if shoe else .023), z))


def ease(f, first, last):
    t = min(1., max(0., (f-first)/(last-first)))
    return t**3*(10 + t*(6*t-15))


def arc(start, finish, t, sign, foot=False):
    # Unweight, peel away from the face, round the lip, then settle.
    lift = sin(pi*t)
    outside = .082 if foot else .052
    return start.lerp(finish, t) + Vector((sign*outside*lift, -.133*lift,
                                          lift*(.026-.052*cos(t*pi))))


def axes(roll=0, pitch=0, yaw=0):
    return Matrix.Rotation(yaw, 3, "Z") @ Matrix.Rotation(roll, 3, "Y") @ Matrix.Rotation(pitch, 3, "X")


def pose(item, pos, rotation, frame, sign=1, length=1):
    q = rotation.to_quaternion()
    item.rotation_mode = "QUATERNION"
    if q.dot(item.rotation_quaternion) < 0:
        q.negate()
    item.location = pos
    item.rotation_quaternion = q
    item.scale = (sign, 1, length)
    for key in ("location", "rotation_quaternion", "scale"):
        item.keyframe_insert(data_path=key, frame=frame)


def bone(item, a, b, length, frame, sign=1):
    vertical = (a-b).normalized()
    lateral = vertical.cross(Vector((0, -1, 0))).normalized()
    basis = Matrix((lateral, vertical.cross(lateral), vertical)).transposed()
    pose(item, a, basis, frame, sign, (a-b).length / length)


def joint(a, b, length, pole):
    d = b-a
    radial = pole - pole.project(d)
    # Ease the last few degrees of extension instead of snapping straight.
    r2 = length*length - d.length_squared*.25
    radius = (.5*(r2 + (r2*r2 + .0021**2)**.5))**.5
    return (a+b)*.5 + radial.normalized()*radius


# All distances are metres. A left reach and a high step, followed by a
# right reach and a second step. Each foot stays planted during its push.
hands = [(contact(-.365, 1.716), contact(-.364, 2.094)), (contact(.437, 1.91), contact(.274, 2.33))]
feet = [(contact(-.255, .175, True), contact(-.329, .549, True)),
        (contact(.315, .358, True), contact(.374, .758, True))]


def animate(f):
    def beat(a, b):
        return ease(f, a, b)

    # Move onto the supporting foot before releasing its opposite. The
    # pelvis and rib cage counter-rotate and the push overlaps the next reach.
    preload = beat(1, 18)
    push = beat(11, 38)
    transfer = beat(27, 55)
    settle = beat(57, 78)
    rise = beat(66, 104)
    finish = beat(109, 144)
    breathe = .004*sin(f*pi/37)
    hip = Vector((-.057 + .114*preload - .091*push + .104*transfer - .184*settle + .067*rise + .076*finish,
                  -.293 - .044*preload + .068*push - .045*transfer + .052*rise - .029*finish,
                  1.005 - .039*preload + .107*push + .021*transfer - .009*settle
                  + .221*rise + .119*finish + .042*(beat(42, 59) - beat(59, 82))))
    swing = -.101*preload + .21*push - .175*transfer + .152*settle - .204*rise + .168*finish
    twist = -.11 + .16*preload - .31*push + .13*transfer + .415*rise - .37*finish
    pelvis = axes(-.47*swing, 0, -.62*twist)
    spine = axes(swing, -.135 + .049*transfer - .038*rise, twist)
    pose(torso, hip, spine, f, length=.963 + breathe)
    pose(belt, hip, pelvis, f)

    # Look up to the hand, check the toe before lifting it, then sight
    # the next reach. Positive yaw faces left in the wall's coordinates.
    look = .11 + .53*beat(1, 14) - .21*beat(29, 47) - 1.018*beat(56, 76)
    look += .19*beat(86, 109) + .755*beat(117, 140)
    pitch = .046 + .184*beat(2, 16) - .615*beat(31, 49) + .605*beat(57, 75)
    pitch += -.59*beat(91, 109) + .584*beat(116, 138)
    gaze = axes(-.115*look + .225*swing, pitch, look)
    collar = hip + spine @ Vector((0, 0, .504+breathe))
    skull = collar + Vector((-.042*look + .028*swing, .004 - .055*pitch, .188 - .055*pitch*pitch))
    pose(head, skull, gaze, f)
    bone(neck, skull + gaze @ Vector((0, .002, -.044)), collar, .135, f)

    for sign, pieces, hand_ends, foot_ends in zip((-1, 1), (left, right), hands, feet):
        upper, lower, fingers, quad, shin, shoe_mesh = pieces
        h = beat(14, 39) if sign < 0 else beat(75, 99)
        t = beat(44, 67) if sign < 0 else beat(104, 128)
        palm_pos = arc(*hand_ends, h, sign)
        toe = arc(*foot_ends, t, sign, True)
        shoulder = hip + spine @ Vector((sign*.173, 0, .422+breathe))
        hand_rot = axes(-sign*(.155+.32*sin(h*pi)), -.27*sin(h*pi), sign*.12*sin(h*pi))
        wrist = palm_pos + hand_rot @ Vector((0, -.013, -.083))
        elbow = joint(shoulder, wrist, .326, Vector((sign*(.93+.37*sin(h*pi)), -.72, -1.6)))
        bone(upper, shoulder, elbow, .32, f, sign)
        bone(lower, elbow, wrist, .30, f, sign)
        pose(fingers, palm_pos, hand_rot, f, sign)

        root = hip + pelvis @ Vector((sign*.093, 0, -.012))
        foot_rot = axes(sign*(.098 - .26*sin(t*pi)), .24*sin(t*pi), -sign*.14*sin(t*pi))
        ankle = toe + foot_rot @ Vector((-sign*.068, 0, .106))
        knee = joint(root, ankle, .437, Vector((sign, .11, .33+.38*sin(t*pi))))
        bone(quad, root, knee, .42, f, sign)
        bone(shin, knee, ankle, .42, f, sign)
        pose(shoe_mesh, toe, foot_rot, f, sign)

    # Very gentle vertical tracking with a little headroom before the push.
    scene.camera.location.z = 1.137 + .081*beat(2, 43) + .262*beat(54, 117) + .047*finish
    scene.camera.keyframe_insert(data_path="location", frame=f)
    return hip + pelvis @ Vector((0, .116, .068))


scene.frame_start = 1
scene.frame_end = 144
scene.render.fps = 24
scene.camera.data.ortho_scale = 2.373
scene.camera.location.x = -.34
scene.camera.rotation_euler.z = -.071
tie = [animate(frame) for frame in range(1, scene.frame_end+1)]
for f, label in [(1, "Préparation"), (14, "Main gauche"), (44, "Pied gauche"),
                 (66, "Poussée"), (75, "Main droite"), (104, "Pied droit"), (128, "Transfert")]:
    scene.timeline_markers.new(label, frame=f)
scene.frame_set(1)
scene.render.resolution_x = 720
scene.render.resolution_y = 840
scene.render.image_settings.file_format = "PNG"
scene.render.filepath = "//climber-pose.png"
for light in (o for o in scene.objects if o.type == "LIGHT"):
    light.location.z += 1.24

if rock:
    # Unlinking alone leaves the survey vertices embedded as orphaned data.
    # Reload the survey after exporting the standalone character.
    if not PREVIEW:
        mesh = rock.data
        bpy.data.objects.remove(rock, do_unlink=True)
        bpy.data.meshes.remove(mesh)
    # Make the animated view easy to inspect immediately on opening.
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == "VIEW_3D":
                view = area.spaces.active
                view.region_3d.view_perspective = "CAMERA"
                view.overlay.show_overlays = False
                view.shading.color_type = "MATERIAL"
                view.shading.show_cavity = True
    for mat in bpy.data.materials:
        if mat.node_tree:
            shader = mat.node_tree.nodes.get("Principled BSDF")
            if shader:
                mat.diffuse_color = shader.inputs["Base Color"].default_value
if not PREVIEW:
    bpy.ops.wm.save_as_mainfile(filepath=str(OUT / "climber.blend"), compress=True)

if DAVID:
    if not PREVIEW:
        rock = david_wall()
    credit = rock["Source"]
    bpy.data.texts.new("Sources et licences").write(credit + "\nSéquence animée pour Hérisson. "
        "Extrait du maillage de David à Zirbenwald. Mouvement créé pour le jeu.")
    rope = cord(None, gold, [(0, -1, 0), (-12, -180, 15), (-72, -390, 24)], .565)
    rope.name = "Corde"
    points = rope.data.splines[0].bezier_points
    for k in points:
        k.handle_left_type = k.handle_right_type = "VECTOR"
    for f, end in enumerate(tie, 1):
        points[0].co = end
        points[0].keyframe_insert(data_path="co", frame=f)
        points[1].co = end.lerp(Vector((-.72, -.24, 3.9)), .34) + Vector((.011, -.044, 0))
        points[1].keyframe_insert(data_path="co", frame=f)

    # Warm direct light from high left, blue diffuse skylight and a faint
    # bounce from the valley below. A finite sun disk softens long shadows.
    key, fill, bounce = [o for o in scene.objects if o.type == "LIGHT"]
    key.name = "Soleil"
    key.data.type = "SUN"
    key.data.energy = 4.25
    key.data.angle = .149
    key.data.color = (1, .798, .592)
    key.rotation_euler = Vector((1, .76, -1.26)).to_track_quat("-Z", "Y").to_euler()
    fill.data.energy = 76
    bounce.data.energy = 24
    scene.world.color = (.335, .413, .557)
    scene.view_settings.exposure = -.32
    scene.render.film_transparent = False
    scene.render.use_persistent_data = True
    scene.cycles.samples = 3
    scene.render.image_settings.color_mode = "RGB"
    scene.render.filepath = "//frames/pose"
    scene.frame_set(1)
    if PREVIEW:
        scene.render.resolution_percentage = 60
        for f in (1, 21, 37, 55, 70, 87, 99, 116, 144):
            scene.frame_set(f)
            scene.render.filepath = str(OUT / f"pose-{f:03d}.png")
            bpy.ops.render.render(write_still=True)
    else:
        bpy.ops.wm.save_as_mainfile(filepath=str(OUT / "mouvement.blend"), compress=True)
        if "--scenes-only" in sys.argv:
            sys.exit(0)
        bpy.ops.render.render(animation=True)
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-framerate", "24", "-start_number", "1",
                        "-i", str(OUT / "frames/pose%04d.png"), "-frames:v", str(scene.frame_end),
                        "-c:v", "libx264", "-threads", "4", "-pix_fmt", "yuv420p", "-crf", "15",
                        "-movflags", "+faststart", "-metadata", "title=Hérisson · Escalade à Zirbenwald",
                        "-metadata", "comment=" + credit, str(OUT / "mouvement.mp4")], check=True)
else:
    scene.frame_set(37)
    scene.render.filepath = str(OUT / "climber-pose.png")
    bpy.ops.render.render(write_still=True)
