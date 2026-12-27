"""Rebuild the equipment still life with Blender, from the repository root.

blender --background --factory-startup --threads 4 --python tools/cliff-kit.py
Append -- --preview for a smaller proof in target/esc-check.
"""
import math
from math import cos, sin, pi, tau
from pathlib import Path
import random
import sys

import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "target/esc-check"
OUT.mkdir(parents=True, exist_ok=True)
PREVIEW = "--preview" in sys.argv
roll_parts = []
rng = random.Random(211)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.render.threads_mode = "FIXED"
scene.render.threads = 4
scene.cycles.samples = 4 if PREVIEW else 16
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 4
scene.cycles.diffuse_bounces = 2
scene.render.resolution_x = 960
scene.render.resolution_y = 1200
scene.render.resolution_percentage = 50 if PREVIEW else 100
scene.render.image_settings.file_format = "PNG" if PREVIEW else "WEBP"
scene.render.image_settings.quality = 92
scene.render.image_settings.color_mode = "RGB"
scene.view_settings.look = "AgX - Medium High Contrast"
scene.world = bpy.data.worlds.new("Open sky")
scene.world.color = (.11, .13, .17)


def mat(name, color, rough=.54, metallic=0, grain=0):
    m = bpy.data.materials.new(name)
    nodes = m.node_tree.nodes
    link = m.node_tree.links.new
    shader = nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = (*color, 1)
    shader.inputs["Roughness"].default_value = rough
    shader.inputs["Metallic"].default_value = metallic
    if grain:
        noise = nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = grain*.36
        noise.inputs["Detail"].default_value = 2
        coord = nodes.new("ShaderNodeTexCoord")
        link(coord.outputs["Object"], noise.inputs["Vector"])
        bump = nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = .56
        bump.inputs["Distance"].default_value = .022
        link(noise.outputs["Fac"], bump.inputs["Height"])
        link(bump.outputs["Normal"], shader.inputs["Normal"])
    return m


def add(obj, parent, pos, material=None, angle=0):
    obj.parent = parent
    obj.location = pos
    obj.rotation_euler.z = angle
    if material:
        obj.data.materials.append(material)
    return obj


def group(name, x, y, angle):
    obj = bpy.data.objects.new(name, None)
    scene.collection.objects.link(obj)
    return add(obj, None, (x, y, 0), angle=angle)


def mesh(parent, material, verts, faces, smooth=0):
    data = bpy.data.meshes.new(material.name)
    data.from_pydata(verts, [], faces)
    data.shade_smooth()
    obj = bpy.data.objects.new(data.name, data)
    scene.collection.objects.link(obj)
    if smooth:
        sub = obj.modifiers.new("Form", "SUBSURF")
        sub.levels = sub.render_levels = smooth
    return add(obj, parent, (0, 0, 0), material)


def block(parent, material, pos, dims, radius=.02, angle=0):
    bpy.ops.mesh.primitive_cube_add(size=1)
    o = bpy.context.object
    for v in o.data.vertices:
        v.co = [v.co[i] * dims[i] for i in range(3)]
    bevel = o.modifiers.new("Rolled edge", "BEVEL")
    bevel.width = radius
    bevel.segments = 4
    o.modifiers.new("Normals", "WEIGHTED_NORMAL")
    return add(o, parent, pos, material, angle)


def cord(parent, material, points, radius, loop=False, soft=True):
    data = bpy.data.curves.new(material.name, "CURVE")
    data.dimensions = "3D"
    data.bevel_depth = radius
    data.bevel_resolution = 3
    data.resolution_u = 6
    spline = data.splines.new("BEZIER" if soft else "POLY")
    knots = spline.bezier_points if soft else spline.points
    knots.add(len(points) - 1)
    for k, point in zip(knots, points):
        if soft:
            k.co = point
            k.handle_left_type = k.handle_right_type = "AUTO"
        else:
            k.co = (*point, 1)
    spline.use_cyclic_u = loop
    data.use_fill_caps = True
    obj = bpy.data.objects.new(data.name, data)
    scene.collection.objects.link(obj)
    return add(obj, parent, (0, 0, 0), material)


def power(x, exponent):
    return math.copysign(abs(x) ** exponent, x)


# Cross-sections run from the bottom of the pack or the toe of a shoe
# towards the top. Each section specifies y, half-width, depth, half-height.
def loft(parent, material, sections, exponent=.7, turn=0, wrinkling=0):
    n = 48
    verts, faces = [], []
    for i, (y, w, z, h) in enumerate(sections):
        for j in range(n):
            t = j * tau / n
            r = 1 + wrinkling * (sin(7*t + i*.8) + .4*sin(19*t - i*.7))
            verts.append((w * r * power(cos(t), exponent), y, z + h * r * power(sin(t), exponent)))
            if i:
                a = (i-1)*n + j
                b = (i-1)*n + (j+1) % n
                faces.append((a, a+n, b+n, b))
    faces.extend([tuple(range(n)), tuple(reversed(range(len(verts)-n, len(verts))))])
    obj = mesh(parent, material, verts, faces, 2)
    obj.rotation_euler.z = turn
    return obj


black = mat("Rubber", (.014, .018, .021), .56, grain=63)
webbing = mat("Nylon", (.016, .026, .035), .70, grain=84)
teal = mat("Petrol ripstop", (.017, .124, .143), .6, grain=82)
dark = mat("Reinforced canvas", (.006, .043, .055), .69, grain=65)
edge = mat("Piping", (.058, .23, .26), .52, grain=50)
sand = mat("Sleeping mat", (.44, .265, .104), .68, grain=40)
yellow = mat("Ochre suede", (.91, .418, .049), .6, grain=62)
orange = mat("Moulded shell", (1.0, .138, .008), .3)
steel = mat("Brushed aluminium", (.64, .72, .79), .24, .83)
aqua = mat("Anodised alloy", (.028, .52, .56), .25, .66)
gold = mat("Braided polyamide", (.96, .25, .02), .58, grain=58)
thread = mat("Tracer", (.97, .68, .25), .51)
slate = mat("Slate", (.02, .03, .04), .75, grain=28)


def stone():
    nodes = slate.node_tree.nodes
    link = slate.node_tree.links.new
    coarse = nodes.new("ShaderNodeTexNoise")
    coarse.inputs["Scale"].default_value = 2
    coarse.inputs["Detail"].default_value = 8
    coarse.inputs["Roughness"].default_value = .77
    link(nodes.get("Texture Coordinate").outputs["Object"], coarse.inputs["Vector"])
    colors = nodes.new("ShaderNodeValToRGB")
    colors.color_ramp.elements[0].position = .26
    colors.color_ramp.elements[0].color = (.008, .012, .017, 1)
    colors.color_ramp.elements[1].position = .73
    colors.color_ramp.elements[1].color = (.095, .114, .142, 1)
    link(coarse.outputs["Fac"], colors.inputs["Fac"])
    link(colors.outputs[0], nodes.get("Principled BSDF").inputs["Base Color"])
    texture = nodes.new("ShaderNodeBump")
    texture.inputs["Strength"].default_value = .65
    texture.inputs["Distance"].default_value = .12
    link(coarse.outputs["Fac"], texture.inputs["Height"])
    link(texture.outputs["Normal"], nodes.get("Bump").inputs["Normal"])
    # Break the slab along warped mineral boundaries.
    split = nodes.new("ShaderNodeTexVoronoi")
    split.feature = "DISTANCE_TO_EDGE"
    split.inputs["Scale"].default_value = .41
    warp = nodes.new("ShaderNodeVectorMath")
    warp.operation = "ADD"
    link(nodes.get("Texture Coordinate").outputs["Object"], warp.inputs[0])
    link(coarse.outputs["Color"], warp.inputs[1])
    link(warp.outputs[0], split.inputs["Vector"])
    cracks = nodes.new("ShaderNodeValToRGB")
    cracks.color_ramp.elements[1].position = .088
    link(split.outputs[0], cracks.inputs[0])
    fissure = nodes.new("ShaderNodeBump")
    fissure.inputs["Distance"].default_value = .055
    fissure.inputs["Strength"].default_value = .65
    link(cracks.outputs[0], fissure.inputs["Height"])
    link(fissure.outputs["Normal"], texture.inputs["Normal"])
    bpy.ops.mesh.primitive_plane_add(size=24)
    add(bpy.context.object, None, (0, 0, 0), slate)


def pack():
    bag = group("Expedition pack", -1.62, 1.20, .12)
    loft(bag, dark, [(-2.28, 1, .9, .55), (-2.23, 1.31, .9, .83),
                     (-1.9, 1.44, .89, .91), (-1.27, 1.49, .88, .92),
                     (1.65, 1.50, .89, .91), (2.14, 1.29, .83, .8)], .52, wrinkling=.022)
    loft(bag, teal, [(-1.77, 1.33, 1.33, .40), (-1.67, 1.45, 1.33, .53),
                     (-1.27, 1.45, 1.38, .56), (-.70, 1.35, 1.42, .57),
                     (.24, 1.39, 1.42, .61), (.88, 1.46, 1.44, .61),
                     (1.16, 1.38, 1.43, .52)], .56, wrinkling=.055)
    loft(bag, edge, [(.47, 1.29, 1.64, .32), (.52, 1.46, 1.8, .37),
                     (1.2, 1.44, 1.76, .46), (1.53, 1.26, 1.35, .28)], .64, wrinkling=.032)
    cord(bag, black, [(-1.29, .74, 2), (-.72, .73, 2.163), (0, .76, 2.18),
                      (.8, .82, 2.16), (1.3, .92, 1.98)], .031)
    cord(bag, yellow, [(.56, .81, 2.19), (.70, .54, 2.21), (.8, .51, 2.21), (.55, .81, 2.19)], .022)
    # A roll compressed under two closed straps. Side spirals reveal its layers.
    roll = loft(bag, sand, [(-1.84, .43, .75, .43), (-1.8, .52, .75, .52),
                           (-1.21, .53, .75, .54), (-1, .45, .75, .45),
                           (0, .56, .75, .55), (1, .45, .75, .45),
                           (1.21, .53, .75, .54), (1.80, .52, .75, .52),
                           (1.84, .43, .75, .43)], .95, pi/2, .012)
    roll.location.y = 2.34
    roll_parts.append(roll)
    for s in (-1, 1):
        spiral = cord(bag, dark, [(1.84*s, 2.34 + .0022*i*cos(i*.13), .75 + .0022*i*sin(i*.13))
                                 for i in range(205)], .012, soft=False)
        x = s * .93
        strap = block(bag, webbing, (x, 2.31, .75), (.19, 1.08, 1.08), .08)
        roll_parts.extend((spiral, strap))
        block(bag, webbing, (x, 1.56, 1.78), (.19, 1.51, .07)).rotation_euler.x = -.74
        block(bag, black, (x, 1.48, 1.90), (.24, .12, .09)).rotation_euler.x = -.74
        block(bag, webbing, (x, .71, 2.145), (.19, .92, .08)).rotation_euler.x = .33
        for off in (-.058,.058):
            cord(bag, edge, [(x+off,-1.92,1.904), (x+off,.24,2.067)], .006)
        for k in range(3):
            block(bag, edge, (s*1.14, -.95+k*.38, 1.92), (.17,.053,.041))
        block(bag, webbing, (x, -.72, 1.96), (.18, 2.65, .054)).rotation_euler.x = .069
        for y in (.22, -1.43):
            z = 2.01 + .075*y
            block(bag, black, (x, y, z), (.31, .37, .1), .04)
            block(bag, dark, (x, y, z+.05), (.17, .23, .08))
            block(bag, steel, (x, y-.09, z+.09), (.23, .035, .035))
        for y in (-1.12, -.77, -.41, -.05):
            block(bag, dark, (s*.59, y, 2.015), (.14, .09, .06))
        cord(bag, black, [(s*.60*(-1)**i, -.05-i*.35, 2.05) for i in range(4)], .021, soft=False)
        cord(bag, edge, [(s*1.30, -1.65, 1.62), (s*1.27, -.82, 1.77),
                        (s*1.26, .03, 1.9), (s*1.32, .56, 1.84)], .025)
        for y in (-1.22, .21, 1.17):
            block(bag, webbing, (s*1.47, y, 1), (.15, .16, 1.27), .055)
            block(bag, black, (s*1.54, y, 1.16), (.14, .25, .32), .04)
    cord(bag, webbing, [(-.6, -2.13, 1.07), (-.39, -2.5, .82), (.39, -2.5, .83), (.6, -2.13, 1.07)], .065)
    return bag


def helmet():
    hat = group("Climbing helmet", 1.84, 2.18, -.35)
    n = 80
    for inner, material in ((True, black), (False, orange)):
        verts, faces = [], []
        for j in range(22):
            polar = .035 + 1.55 * j/21
            for i in range(n):
                t = tau * i/n
                k = sin(polar) * (1 if not inner else .91)
                x = 1.28*k*cos(t)
                y = 1.48*k*sin(t)
                z = (.13 if not inner else .02) + 1.39*cos(polar) + .09*cos(2*t)*k
                verts.append((x, y, z))
                if j == 0:
                    continue
                side = i if cos(t) > 0 else (39-i) % n
                vent = any(a <= side < b and bottom <= j <= top for a,b,bottom,top in (
                    (1, 5, 6, 12), (74, 78, 6, 12), (7, 11, 12, 16),
                    (69, 73, 12, 16), (77, 80, 16, 18), (0, 3, 16, 18)))
                if not inner and vent:
                    continue
                a = (j-1)*n+i
                b = (j-1)*n+(i+1) % n
                faces.append((a, a+n, b+n, b))
        faces.append(tuple(range(n)))
        obj = mesh(hat, material, verts, faces, 2)
        if not inner:
            obj.modifiers.new("Shell", "SOLIDIFY").thickness = .04
    for s in (-1, 1):
        block(hat, black, (s*.64, 1.27, .33), (.23, .14, .3), .05, -s*.55)
        block(hat, black, (s*.64, -1.27, .33), (.23, .14, .3), .05, s*.55)
        cord(hat, webbing, [(s*1.1, -.65, .05), (s*1.38, -1.1, .05),
                           (s*1.19, -1.5, .04), (s*.69, -1.58, .04)], .043)
    block(hat, webbing, (0, -1.54, .06), (1.42, .094, .065))
    block(hat, black, (.39, -1.55, .08), (.34, .18, .11))


def rope():
    bundle = group("Coiled dynamic rope", 1.59, -2.01, -.20)
    for layer in range(4):
        for turn in range(6):
            w = .633 + turn*.117 + .029*(layer % 2)
            h = 1.45 + turn*.117
            z = .065 + layer*.116
            pts = []
            for i in range(112):
                t = tau*i/112
                x = w*cos(t) * (.93 - .19*math.exp(-18*sin(t)**2))
                y = h*sin(t)
                pts.append((x + .014*sin(4*t+turn*.35), y, z + .009*cos(t*5+turn)))
            cord(bundle, gold, pts, .058, True, False)
            if layer == 3:
                # Small contrasting flecks woven along the rope sheath.
                for k in range((turn*3)%5, 112, 5):
                    a, b = Vector(pts[k]), Vector(pts[(k+1)%112])
                    perp = (b-a).normalized().cross(Vector((0,0,1)))
                    p = a.lerp(b, .43)
                    cord(bundle, webbing if k%2 else thread, [p-perp*.032+Vector((0,0,.048)),
                                          p+Vector((0,0,.056)), p+perp*.032+Vector((0,0,.048))+.25*(b-a)], .012)
    for k in range(7):
        y = (k-3)*.116
        cord(bundle, gold, [(-.39,y,.09), (-.41,y,.39), (-.53,y,.52),
                            (-.98,y,.54), (-1.02,y,.3), (-.92,y,.04)], .057, True)
    cord(bundle, gold, [(-.5,.4,.48), (-.75,.12,.65), (-.66,-.42,.51), (-.7,-1,.44),
                        (-.65,-1.89,.31), (-.12,-2.14,.11), (1.11,-2.14,.067),
                        (1.49,-1.22,.065), (1.54,-.58,.064)], .057)
    block(bundle, black, (1.54,-.58,.067), (.119,.18,.12), .05)


def carabiner(x, y, angle, alloy):
    clip = group("Locking carabiner", x, y, angle)
    cord(clip, alloy, [(.27,.20,.068), (.29,.48,.068), (.17,.58,.068), (-.28,.47,.068),
                      (-.29,.34,.068), (-.24,-.48,.068), (-.12,-.56,.068),
                      (.07,-.52,.068), (.147,-.32,.068)], .064)
    block(clip, steel, (.21,-.055,.07), (.097,.65,.10), .047, -.231)
    for i in range(6):
        block(clip, alloy, (.219+i*.009,-.026+i*.038,.09), (.175,.037,.164), .018, -.231)


def shoe(x, y, angle):
    shoe = group("Climbing shoe", x, y, angle)
    loft(shoe, black, [(-1.27,.13,.17,.1),(-1.21,.36,.19,.175),(-.78,.53,.20,.20),
                       (.0,.42,.18,.15),(.55,.35,.21,.18),(1.05,.37,.31,.3),(1.2,.27,.39,.2)])
    loft(shoe, yellow, [(-1,.27,.28,.13),(-.67,.51,.31,.20),(-.14,.47,.38,.26),
                        (.27,.41,.42,.31),(.96,.36,.44,.28),(1.13,.26,.4,.185)])
    loft(shoe, black, [(-1.3,.14,.21,.11),(-1.12,.41,.255,.20),(-.88,.5,.28,.22),(-.72,.47,.29,.2)])
    loft(shoe, webbing, [(.14,.28,.61,.09),(.36,.36,.62,.15),(.89,.34,.62,.135),(1.09,.21,.51,.10)])
    cord(shoe, black, [(.31*cos(t*tau/24), .62+.43*sin(t*tau/24), .755-.06*sin(t*tau/24))
                      for t in range(24)], .056, True)
    cord(shoe, webbing, [(-.16,1,.62),(-.105,1.36,.63),(.10,1.36,.62),(.16,1,.58)], .04)
    for s in (-1, 1):
        cord(shoe, black, [(s*.35,-.84,.39), (s*.44,-.45,.42), (s*.4,.26,.45), (s*.26,.91,.48)], .026)
        cord(shoe, yellow, [(s*.15,1.03,.60), (s*.13,1.19,.67), (s*.08,1.28,.67)], .019)
    for i in range(2):
        z=.571+i*.107
        block(shoe, webbing, (0,-.44+i*.37,z), (.94,.23,.076), .034, .16)
        block(shoe, dark, (.38,-.37+i*.37,z+.035), (.14,.25,.06), .023, .16)
        block(shoe, yellow, (-.29,-.48+i*.37,z+.044), (.14,.09,.015), .007, .16)


stone()
backpack = pack()
helmet()
rope()
shoe(-2.86,-2.89,-.32)
shoe(-1.71,-2.85,-.26)
carabiner(-.40,-2.15,.38,aqua)
carabiner(-.38,-3.39,-.25,steel)
carabiner(1.00,.18,-1.01,steel)
carabiner(2.81,.20,1.25,aqua)

bpy.ops.object.camera_add(location=(0,-3.4,16))
scene.camera = bpy.context.object
scene.camera.data.type = "ORTHO"
scene.camera.data.ortho_scale = 10.95
scene.camera.rotation_euler = (Vector((0,0,.53))-scene.camera.location).to_track_quat("-Z","Y").to_euler()
for pos, energy, size, color in [
        ((-7.8,4.2,5.6), 1840, 1.8, (1,.79,.58)),
        ((5.5,1.5,4), 340, 3.2, (.65,.86,1)),
        ((1,-5,6), 100, 4, (.85,.93,1))]:
    bpy.ops.object.light_add(type="AREA", location=pos)
    lamp = bpy.context.object
    lamp.data.energy = energy
    lamp.data.shape = "DISK"
    lamp.data.size = size
    lamp.data.color = color
    lamp.rotation_euler = (-lamp.location).to_track_quat("-Z","Y").to_euler()

asset = ROOT / "crates/pyren3d-viewer/assets/climbing/kit.webp"
asset.parent.mkdir(parents=True, exist_ok=True)
scene.render.filepath = str(OUT / "kit.png" if PREVIEW else asset)
if not PREVIEW:
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(OUT / "kit.blend"), compress=True)
bpy.ops.render.render(write_still=True)

if not PREVIEW:
    def render_pack(name, bedding):
        for part in roll_parts:
            part.hide_render = not bedding
        scene.render.filepath = str(asset.with_name(name + ".webp"))
        bpy.ops.render.render(write_still=True)

    render_pack("kit-light", False)
    # Keep the same fabric and hardware on the climber. Both isolated
    # versions share the same pivot so a change of kit leaves the belt fixed.
    for obj in scene.objects:
        if obj.type in {"MESH", "CURVE"} and obj.parent != backpack:
            obj.hide_render = True
    backpack.location = (0, 0, 0)
    backpack.rotation_euler.z = 0
    scene.camera.location = (0, .13, 11)
    scene.camera.rotation_euler = (0, 0, 0)
    scene.camera.data.ortho_scale = 5.7
    scene.render.film_transparent = True
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.resolution_x = 200
    scene.render.resolution_y = 256
    render_pack("pack", True)
    render_pack("pack-light", False)
