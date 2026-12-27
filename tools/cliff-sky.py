"""Bake the distant 360° environment for David, after cliff-drone-zirben.py.

blender -b --factory-startup -t 3 --python-exit-code 1 -P tools/cliff-sky.py
Append -- --preview for a proof under target/esc-check/mesh.
The trees and gneiss blocks come from the drone scene. The valley and peaks
outside the survey are an illustration. The game supplies the near field.
"""
from math import cos, sin, pi, tau, hypot
from pathlib import Path
import random
import sys

import bpy
import numpy as np
from mathutils import Vector
from mathutils.noise import noise, ridged_multi_fractal, turbulence

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "target/esc-check/mesh"
OUT.mkdir(exist_ok=True, parents=True)
PREVIEW = "--preview" in sys.argv
SOURCE = OUT.parent / "drone-zirben/drone-zirben.blend"
rng = random.Random(7831)
sun_dir = Vector((-.69, -.77, .574)).normalized()
# Local origin at the foot of the 8 m route. U 0, .25, .5, .75 point
# towards +Y, +X, -Y, -X respectively. North pole of the image is +Z.
EYE = 4

bpy.ops.wm.read_factory_settings(use_empty=True)
with bpy.data.libraries.load(str(SOURCE)) as (src, dst):
    dst.meshes = [m for m in src.meshes if m.startswith(("Pin cembro", "Pin nain", "Bloc de gneiss"))]
pines = [m for m in dst.meshes if m.name.startswith("Pin cembro")]
shrubs = [m for m in dst.meshes if m.name.startswith("Pin nain")]
rocks = [m for m in dst.meshes if m.name.startswith("Bloc")]
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.render.threads_mode = "FIXED"
scene.render.threads = 3
scene.cycles.samples = 2 if PREVIEW else 7
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 1
scene.cycles.diffuse_bounces = 0
scene.cycles.glossy_bounces = 1
scene.render.resolution_x = 1536 if PREVIEW else 4096
scene.render.resolution_y = scene.render.resolution_x // 2
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "WEBP"
scene.render.image_settings.color_mode = "RGB"
scene.render.image_settings.quality = 94
scene.view_settings.look = "AgX - Medium High Contrast"
scene.view_settings.exposure = -.13
scene.world = bpy.data.worlds.new("Atmosphère")
scene.world.color = (.4, .58, .92)
bpy.ops.object.camera_add(location=(0, 0, EYE), rotation=(pi/2, 0, pi))
camera = scene.camera = bpy.context.object
camera.data.type = "PANO"
camera.data.panorama_type = "EQUIRECTANGULAR"
camera.data.clip_start = 10
camera.data.clip_end = 21000
bpy.ops.object.light_add(type="SUN", location=100*sun_dir)
sun = bpy.context.object
sun.rotation_euler = (-sun_dir).to_track_quat("-Z", "Y").to_euler()
sun.data.energy = 5.41
sun.data.angle = .034
sun.data.color = (1, .776, .54)


def clamp(t):
    return min(1., max(0., t))


def mix(a, b, t):
    return tuple(i+(j-i)*t for i, j in zip(a, b))


def material():
    m = bpy.data.materials.new("Lumière alpine")
    nodes = m.node_tree.nodes
    link = m.node_tree.links.new
    nodes.clear()
    out = nodes.new("ShaderNodeOutputMaterial")
    combine = nodes.new("ShaderNodeAddShader")
    for i, (name, kind) in enumerate([("Albedo", "BsdfDiffuse"), ("Air", "Emission")]):
        attr = nodes.new("ShaderNodeVertexColor")
        attr.layer_name = name
        shader = nodes.new("ShaderNode" + kind)
        link(attr.outputs["Color"], shader.inputs["Color"])
        link(shader.outputs[0], combine.inputs[i])
    link(combine.outputs[0], out.inputs[0])
    return m


mat = material()


def band(name, nx, positions, color, air):
    data = bpy.data.meshes.new(name)
    # Shared seam vertices instead of duplicate normals at longitude zero.
    a = np.arange(len(positions)).reshape(-1, nx)[:-1]
    b = np.roll(a, -1, axis=1)
    faces = np.stack((a, b, b+nx, a+nx), axis=-1).reshape(-1, 4)
    data.from_pydata(positions, [], faces.tolist(), shade_flat=False)
    data.materials.append(mat)
    for layer, colors in (("Albedo", color), ("Air", air)):
        attr = data.color_attributes.new(layer, "FLOAT_COLOR", "POINT")
        rgba = np.ones((len(colors), 4), dtype="f")
        rgba[:, :3] = colors
        attr.data.foreach_set("color", rgba.ravel())
    data.update()
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)
    return obj


def sky():
    nx, nz = (580, 112) if PREVIEW else (1584, 321)
    points, glow = [], []
    for j in range(nz):
        alt = -.24+(pi/2+.24)*j/(nz-1)
        z = sin(alt)
        h = max(.01, z)
        for i in range(nx):
            a = tau*i/nx
            x, y = sin(a)*cos(alt), cos(a)*cos(alt)
            d = clamp(sum(v*w for v,w in zip((x,y,z), sun_dir)))
            # Slant rays through high cirrus and lower broken cumulus.
            cirrus = turbulence((x/h*1.27, y/h*2.89, 42), 6, False)
            loft = turbulence((x/h*1.41, y/h*1.63, 26), 6, False)
            cover = noise((x/h*.83, y/h*.91, 13))
            cloud = clamp(1.63*cover + 1.74*loft - .81)*clamp(h*7)*clamp(1.68-h*1.92)
            hue = mix((1.41,1.77,2.1), (.061,.31,.89), clamp(h*1.39)**.527)
            hue = mix(hue, (2.31,2.26,2.12), clamp(cirrus*1.55-.42)*.33)
            hue = mix(hue, (2.37,2.31,2.22), cloud*(.76+.18*loft))
            warm = .62*d**3 + 1.81*d**17 + 3.35*d**106 + 7*d**1472 + 77*d**18644
            glow.append(tuple(c + w*warm for c,w in zip(hue, (1,.671,.324))))
            points.append((x*15400, y*15400, z*15400+EYE))
    band("Cirrus", nx, points, [(0,0,0)]*len(points), glow).visible_shadow = False


def atmosphere(x, y, z, tint, mist):
    r = hypot(x,y)
    light = clamp((sun_dir.x*x+sun_dir.y*y)/r)
    fog = mix((.217,.387,.677), (1.34,.903,.578), light**4)
    fill = tuple(c*w for c,w in zip(tint, (.21,.30,.474)))
    return tuple(c*(1-mist) for c in tint), mix(fill, fog, mist)


def skyline(layer, distance, crests, white, seed, air):
    # Radii vary across the ridgeline so valleys and spurs self-shadow.
    nx, ny = (1216, 73) if PREVIEW else (3040, 164)
    xyz, color, fog = [], [], []
    for j in range(ny):
        v = j/(ny-1)
        for i in range(nx):
            a = tau*i/nx
            x, y = sin(a), cos(a)
            f = noise((x*6,y*6,seed+v*.48))
            ridge = .66+.143*noise((x*2,y*2,seed+20))
            clefts = ridged_multi_fractal((x*6+v, y*6, seed+4*v), .96, 2.24, 6, .99, 2.29)
            grit = turbulence((x*28+v*5,y*28,seed+v*20), 5, False)
            u = i/nx+.0067*f+.0013*grit
            edge = max(h-min(abs(u-p), 1-abs(u-p))*slope for p,h,slope in crests)
            peak = .039*f + .033*(clefts-1) + .044*(grit-.48)
            if distance < 2000:
                peak = .025*f + .014*(clefts-1) + .024*(grit-.48)
                edge -= .137
                vshape = 1.03
            else:
                vshape = .956
            h = edge + peak - vshape*abs(v-ridge)**1.11
            r = distance*(.48 + .69*v + .052*f)
            xyz.append((x*r,y*r,h*distance))
    for k, (x,y,z) in enumerate(xyz):
        dx = (z-xyz[k-1 if k%nx else k+nx-1][2])*nx/(tau*distance)
        dy = (z-xyz[k-nx][2])*ny/(.59*distance) if k>=nx else 0
        grain = noise((x*.032,y*.032,z*.074))
        grade = hypot(dx,dy)
        snow = clamp((z/distance-white)*6.7+.61*grain-grade*.34+.83*noise((x*.011,y*.011,seed)))
        rock = mix((.064,.103,.119),(.289,.265,.252),clamp(.19+.33*grade+.31*grain))
        pine = mix((.024,.061,.05),(.121,.162,.065),clamp(.4+.62*grain))
        tint = mix(pine, rock, clamp((z-311)/340+.45*grade-.39))
        tint = mix(tint,(.95,.964,1),snow)
        if distance < 2000:
            tint = mix((.011,.032,.024),(.087,.156,.073),clamp(.24+.75*grain))
        mist = clamp(air+.343*clamp(.327-z/distance)+.011*grain)
        albedo, glow = atmosphere(x,y,z,tint,mist)
        color.append(albedo)
        fog.append(glow)
    band(layer, nx, xyz, color, fog)


def elevation(x, y):
    r = hypot(x,y)
    valley = max(0, -y)
    z = -11.2 + .012*r + .067*y - .398*valley + max(0, valley-478)*.23
    z += min(5,r*.14) * noise((x*.057,y*.054,9))
    z += min(69,r*.28) * noise((x*.007,y*.008,13)) - .071*r*max(0,-y/max(r,.01))**4
    shore = (r-598)*.27 + 78*(x/max(r,1))**2 + 37*noise((x*.011,y*.013,116))
    z += clamp((r-398)/137) * shore
    tail = r-518+72*sin(x*.016+.64)+46*noise((x*.011,y*.021,92))
    z += clamp((-y-408)/199) * max(0,tail) * .538
    z -= max(0,r-746)*.65
    z = max(z, -265 + .45*noise((x*.017,y*.027,115)))
    z += min(1,r*.14) * noise((x*.54,y*.58,16))
    return z


def ground():
    nx, ny = (626,154) if PREVIEW else (1200,294)
    points, colors, fog = [], [], []
    for j in range(ny):
        t = j/(ny-1)
        r = .001+61*t+900*t**4.66
        for i in range(nx):
            a = tau*i/nx
            x, y = r*sin(a), r*cos(a)
            z = elevation(x,y)
            points.append((x,y,z))
            green = noise((x*.097,y*.11,16)) + .51*noise((x*1.14,y*1.26,48))
            tint = mix((.036,.068,.04),(.267,.233,.08),clamp(.31+.63*green))
            distance = clamp((r-67)/148)
            dark = mix((.021,.045,.023),(.117,.147,.05),clamp(.41+.74*green))
            grove = noise((x*.016,y*.016,2))
            tint = mix(tint, dark, distance*clamp(.86+grove*2))
            c, g = atmosphere(x,y,z,tint,.186*(r/960)**.91)
            colors.append(c)
            fog.append(g)
    band("Alpage", nx, points, colors, fog)
    water = []
    for j in range(190):
        r = 312+j*3.1
        for i in range(520):
            a = tau*i/520
            x, y = r*sin(a), r*cos(a)
            ripple = .052*noise((x*.174,y*.412,79))+.112*noise((x*.049,y*.135,34))
            water.append((x, y, -191+ripple))
    lake = band("Lac glaciaire", 520, water, [(0,0,0)]*len(water),[(0,0,0)]*len(water))
    surface = bpy.data.materials.new("Reflets")
    bsdf = surface.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (.014,.089,.129,1)
    bsdf.inputs["Emission Color"].default_value = (.028,.059,.084,1)
    bsdf.inputs["Emission Strength"].default_value = .86
    bsdf.inputs["Roughness"].default_value = .164
    bsdf.inputs["IOR"].default_value = 1.33
    lake.data.materials[0] = surface


def place(shape, x, y, width, height, tilt, drop):
    tree = bpy.data.objects.new(shape.name, shape)
    tree.location = (x, y, elevation(x,y) - drop)
    tree.rotation_euler = (rng.uniform(-tilt,tilt),rng.uniform(-tilt,tilt),rng.random()*tau)
    tree.scale = (width,width,height)
    scene.collection.objects.link(tree)


def forest():
    for _ in range(3250):
        a = rng.random()*tau
        r = 14+rng.random()**.81*138
        x,y = r*sin(a), r*cos(a)
        group = noise((x*.053,y*.046,4))
        if group < -.309:
            continue
        h = rng.uniform(4.53,14.92)*(1+.36*group)
        h *= 1-.46*max(0,-y/r)**8
        place(rng.choice(pines), x,y,h*rng.uniform(.88,1.33),h,.052,.43)
    for i in range(20500):
        a = rng.random()*tau
        r = 132+rng.random()**1.41*658
        if i > 16400:
            a = pi+rng.uniform(-.806,.806)
            r = rng.uniform(421,783)
        x,y = r*sin(a), r*cos(a)
        group = noise((x*.016,y*.016,2))
        if group < -.316:
            continue
        h = rng.uniform(8.7,21.32)*(1+.29*group)
        if elevation(x,y) > -191:
            place(rng.choice(shrubs), x,y,h*rng.uniform(.85,1.31),h,.041,1.7)
    for _ in range(730):
        a = rng.random()*tau
        r = 13+rng.random()*24
        x,y = r*sin(a),r*cos(a)
        h = rng.uniform(.72,3.54)
        place(rng.choice(shrubs), x,y,h*rng.uniform(1,2.2),h,.13,.21)
        x,y = -y,x
        h = rng.uniform(.22,1.49)
        place(rng.choice(rocks), x,y,h*1.28,h,.52,.33)


sky()
skyline("Pics du fond", 6560, [
    (.018,.337,2.4),(.126,.478,3),(.18,.405,3.8),(.277,.434,2),(.349,.613,4.6),
    (.374,.48,5),(.433,.174,2.83),(.523,.468,3.97),(.547,.39,5.66),(.644,.292,2.1),
    (.711,.413,4.3),(.818,.491,3.2),(.862,.481,3.88),(.935,.33,1.73)], .129, 58, .28)
skyline("Hautes crêtes", 3410, [
    (.031,.403,2.87),(.182,.29,3.3),(.231,.413,4.2),(.297,.268,3.2),(.386,.184,2.4),
    (.442,-.134,2.23),(.591,.068,2.1),(.655,.354,2.8),(.769,.312,3.4),(.849,.193,1.8),
    (.967,.294,2.1)], .165, 73, .139)
skyline("Contreforts", 1260, [
    (.088,.141,1.56),(.167,.227,1.35),(.311,.253,2.24),(.398,.081,2.39),
    (.574,-.05,1.24),(.686,.157,1.78),(.795,.144,1.45),(.946,.158,1.93)], 1, 80, .056)
ground()
forest()
image = OUT / "sky-preview.webp" if PREVIEW else ROOT / "crates/pyren3d-viewer/assets/climbing/sky-zirben.webp"
scene.render.filepath = str(image)
bpy.ops.render.render(write_still=True)
