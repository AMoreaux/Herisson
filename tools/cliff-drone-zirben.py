"""Model the Zirbenwald crag in an illustrative Alpine landscape.

blender -b --factory-startup -t 3 --python-exit-code 1 -P tools/cliff-drone-zirben.py
Pass -- --preview for a smaller proof, or -- --prepare to cache the survey only.
The source is the Rocktopo LAS used by cliff-zirben.py. The surround is synthetic.
"""
from math import cos, sin, tau, radians, hypot, exp
from pathlib import Path
import random
import sys
import zlib

import bpy
import numpy as np
from mathutils import Vector
from mathutils.noise import noise, ridged_multi_fractal, turbulence

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "target/esc-check/drone-zirben"
OUT.mkdir(exist_ok=True, parents=True)
SOURCE = OUT.parent / "zirben/original/OnlyRock_bottompart_final_norm.las"
CACHE = OUT / "survey-7d5a572f.npz"
PREVIEW = "--preview" in sys.argv
rng = random.Random(9762)
ANGLE = radians(16.5)
C, S = cos(ANGLE), sin(ANGLE)
DISTANCE = 82
WIDTH = 104
CREDIT = ("Rocktopo (2024) · C. Bottaro, L.-Y. Chang, D. Thomas, S. Jai, A. Kedich, J. Doornbos\n"
          "https://doi.org/10.5281/zenodo.13838949 · https://creativecommons.org/licenses/by/4.0/\n"
          "Adaptation · projection, maillage et éclairage de la paroi. Paysage environnant créé pour Hérisson.")


def grid(nx, ny):
    a = np.arange(nx*ny, dtype=np.int32).reshape(ny, nx)[:-1, :-1].ravel()
    return np.column_stack((a, a+1, a+nx+1, a+nx))


def prepare():
    # The normalized LAS is a fixed-format, uncompressed PointFormat 2 file.
    # Work in batches. Each bin stores the nearest return and a mean colour.
    with SOURCE.open("rb") as las:
        checksum = 0
        while chunk := las.read(1024 * 1024):
            checksum = zlib.crc32(chunk, checksum)
    if checksum != 0x7d5a572f:
        raise ValueError("Incomplete or unexpected Rocktopo survey")
    dtype = np.dtype([("xyz", "<i4", 3), ("flags", "u1", 8), ("rgb", "<u2", 3), ("extra", "u1", 20)])
    cloud = np.memmap(SOURCE, dtype=dtype, mode="r", offset=1673, shape=13095907)
    right = np.array([.58, .815]) / hypot(.58, .815)
    across = np.array([right, (-right[1], right[0])])
    spacing = .029
    nx, ny = 1420, 620
    size = nx*ny
    near = np.full(size, 100.)
    tint = np.zeros((3, size))
    count = np.zeros(size)
    for start in range(0, len(cloud), 600_000):
        scan = cloud[start:start+600_000]
        coords = scan["xyz"]*.0001 - (10.3, 18.05, 0)
        x, y = across @ coords[:, :2].T
        z = coords[:, 2]
        d = C*y - S*z
        factor = (1 + d/DISTANCE)*spacing
        i = np.rint(x/factor + nx/2).astype(int)
        j = np.rint((S*y+C*z)/factor + ny/2).astype(int)
        good = (i >= 0) & (i < nx) & (j >= 0) & (j < ny)
        index = j[good]*nx + i[good]
        np.minimum.at(near, index, d[good])
        count += np.bincount(index, minlength=size)
        for channel in range(3):
            tint[channel] += np.bincount(index, scan["rgb"][good, channel], minlength=size)
    color = (tint/np.maximum(count, 1)/65535).T.reshape(ny, nx, 3)
    valid = (count > 0).reshape(ny, nx)
    depth = near.reshape(ny, nx)
    # Close small subpixel holes along the occluding contours only.
    for _ in range(2):
        neighbours = [np.roll(valid, sign, axis) for sign in (-1, 1) for axis in (0, 1)]
        total = sum(neighbours)
        fill = ~valid & (total >= 2)
        for field in (depth, *np.moveaxis(color, 2, 0)):
            combined = sum(np.roll(field*valid, sign, axis) for sign in (-1, 1) for axis in (0, 1))
            field[fill] = combined[fill]/total[fill]
        valid |= fill
    b, a = np.indices(depth.shape)
    q = (1+depth/DISTANCE)*spacing
    u, v = (a-nx/2)*q, (b-ny/2)*q
    xyz = np.stack((u, C*depth+S*v, C*v-S*depth), axis=2)
    faces = grid(nx, ny)
    faces = faces[valid.ravel()[faces].all(axis=1)]
    faces = faces[np.ptp(depth.ravel()[faces], axis=1) < .44]
    remap = np.cumsum(valid)[faces]-1
    np.savez(CACHE, xyz=xyz[valid].astype("f"), rgb=color[valid].astype("f"), faces=remap.astype("i"))


if not CACHE.exists() or CACHE.stat().st_mtime < SOURCE.stat().st_mtime:
    prepare()
if "--prepare" in sys.argv:
    sys.exit(0)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.render.threads_mode = "FIXED"
scene.render.threads = 3
scene.cycles.samples = 3 if PREVIEW else 8
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 1
scene.cycles.diffuse_bounces = 1
scene.render.resolution_x = 2400
scene.render.resolution_y = 1500
scene.render.resolution_percentage = 40 if PREVIEW else 100
scene.render.image_settings.file_format = "PNG" if PREVIEW else "WEBP"
scene.render.image_settings.color_mode = "RGB"
scene.render.image_settings.quality = 94
scene.view_settings.look = "AgX - Medium High Contrast"
scene.view_settings.exposure = -.19
scene.world = bpy.data.worlds.new("Ciel alpin")
scene.world.color = (.383, .462, .66)
bpy.data.texts.new("Sources et licences").write(CREDIT)
bpy.ops.object.camera_add(location=(0, -DISTANCE*C, DISTANCE*S))
scene.camera = bpy.context.object
scene.camera.rotation_euler = (-scene.camera.location).to_track_quat("-Z", "Y").to_euler()
scene.camera.data.lens = 36*DISTANCE/WIDTH
scene.camera.data.clip_end = 5000
bpy.ops.object.light_add(type="SUN", location=(-35, -30, 48))
sun = bpy.context.object
sun.rotation_euler = Vector((.58, .77, -.565)).to_track_quat("-Z", "Y").to_euler()
sun.data.energy = 5.23
sun.data.angle = .041
sun.data.color = (1, .765, .53)


def clamp(t):
    return min(1., max(0., t))


def mix(a, b, t):
    return tuple(i+(j-i)*t for i, j in zip(a, b))


def material(name, texture=None, haze=False):
    m = bpy.data.materials.new(name)
    nodes = m.node_tree.nodes
    link = m.node_tree.links.new
    shader = nodes.get("Principled BSDF")
    shader.inputs["Roughness"].default_value = .89
    shader.inputs["Specular IOR Level"].default_value = .15
    color = nodes.new("ShaderNodeVertexColor")
    color.layer_name = "Albedo"
    link(color.outputs["Color"], shader.inputs["Base Color"])
    if name == "Aiguilles de pin":
        link(color.outputs["Color"], shader.inputs["Emission Color"])
        shader.inputs["Emission Strength"].default_value = .138
    if haze:
        air = nodes.new("ShaderNodeVertexColor")
        air.layer_name = "Air"
        link(air.outputs["Color"], shader.inputs["Emission Color"])
        shader.inputs["Emission Strength"].default_value = 1
    if texture:
        scale, strength, distance = texture
        detail = nodes.new("ShaderNodeTexNoise")
        detail.inputs["Scale"].default_value = scale
        detail.inputs["Detail"].default_value = 7
        detail.inputs["Roughness"].default_value = .72
        coords = nodes.new("ShaderNodeTexCoord")
        link(coords.outputs["Object"], detail.inputs["Vector"])
        bump = nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = strength
        bump.inputs["Distance"].default_value = distance
        link(detail.outputs["Fac"], bump.inputs["Height"])
        link(bump.outputs["Normal"], shader.inputs["Normal"])
    return m


rock = material("Gneiss", (4.6, .59, .25))
soil = material("Lande et éboulis", (2.9, .74, .41))
pine = material("Aiguilles de pin")
distance = material("Perspective aérienne", (.115, .49, 1.74), haze=True)


def mesh(name, xyz, faces, rgb, mat, air=None, smooth=False, instance=False):
    data = bpy.data.meshes.new(name)
    data.from_pydata(xyz.tolist() if isinstance(xyz, np.ndarray) else xyz, [],
                     faces.tolist() if isinstance(faces, np.ndarray) else faces, shade_flat=not smooth)
    data.materials.append(mat)
    for layer, colors in (("Albedo", rgb), ("Air", air)):
        if colors is not None:
            attr = data.color_attributes.new(layer, "FLOAT_COLOR", "POINT")
            rgba = np.ones((len(colors), 4), dtype="f")
            rgba[:, :3] = colors
            attr.data.foreach_set("color", rgba.ravel())
    data.update()
    if instance:
        return data
    o = bpy.data.objects.new(name, data)
    scene.collection.objects.link(o)
    return o


with np.load(CACHE) as survey:
    rgb = survey["rgb"]
    rgb = rgb*.57 + rgb.mean(axis=1, keepdims=True)*.43
    wall = mesh("Zirbenwald · Rocktopo", survey["xyz"], survey["faces"], rgb**2.12, rock, smooth=True)
    wall["Source"] = CREDIT


def save():
    asset = ROOT / "crates/pyren3d-viewer/assets/climbing/drone-zirben.webp"
    if not PREVIEW:
        scene.render.filepath = "//drone-zirben.webp"
        bpy.ops.wm.save_as_mainfile(filepath=str(OUT / "drone-zirben.blend"), compress=True)
    scene.render.filepath = str(OUT / "preview.png" if PREVIEW else asset)
    bpy.ops.render.render(write_still=True)


def ridge(label, y0, span, crests, height, roughness, seed, air, white):
    # Near and distant crests vary independently. Break the ridgelines
    # with fluting, alternating spurs and scree, with snow in the gullies.
    nx, ny = (310, 52) if PREVIEW else (560, 92)
    points, colors, fog = [], [], []
    for j in range(ny):
        v = j/(ny-1)
        for i in range(nx):
            u = (i/(nx-1) - .5)*2
            x = u*span
            w = u + .042*noise((u*11+v, 7*v, seed))
            edge = max(z - abs(w-pos)*slope for pos, z, slope in crests)
            ridge_y = .76+.126*noise((u*7, v*3, seed+8))
            ribs = ridged_multi_fractal((u*8+v*1.2, v*3.4, seed), .97, 2.17, 7, .99, 2.33)
            fractures = turbulence((u*24, v*8, seed+40), 5, False)
            z = height + (edge - 1.53*abs(v-ridge_y) + 1.11*roughness*(ribs-1.03)
                          + .093*(fractures-.43))*span*.225
            y = y0 + (v-.5)*span*.46
            points.append((x, y, z))
    for k, (x, y, z) in enumerate(points):
        dx = (z-points[k-1][2])*nx/(2*span) if k % nx else 0
        dy = (z-points[k-nx][2])*ny/(.46*span) if k >= nx else 0
        grain = noise((x*.28, y*.27, z*.52))
        snowy = clamp((z-white)*.037 + .29*grain - .49*hypot(dx, dy)
                      + .41*noise((x*.043,y*.054,seed)) + .43)
        hue = mix((.021, .055, .074), (.122, .16, .19), clamp(hypot(dx, dy)*.67 + .24*grain))
        if span > 340:
            hue = mix(hue, (.78, .82, .87), snowy)
        else:
            hue = tuple(c*(.427+.47*grain) for c in hue)
        mist = clamp(air+.21*clamp((height-z)*7/span)+.02*grain)
        colors.append(tuple(c*(1-mist) for c in hue))
        fog.append(tuple(mist*c for c in mix((.168, .328, .59), (1.02, .87, .693), clamp((-x/span+.3)*.51))))
    mesh(label, points, grid(nx, ny), colors, distance, fog, smooth=True)


def landscape():
    # Sky behind the high passes. The distant layers use vertex haze.
    pts, sky = [], []
    nx, nz = 184, 70
    for j in range(nz):
        for i in range(nx):
            u, v = i/(nx-1), j/(nz-1)
            pts.append(((u-.5)*4250, 2140, (v-.52)*665))
            sunlit = (1-u)**2
            cirrus = turbulence((u*8, v*17, 15), 5, False)
            color = mix((2.3, 1.77, 1.28), (.20, .58, 1.22), clamp((v-.495)*2.65)**.57)
            color = mix(color, (2.5, 2.4, 2.05), clamp(cirrus*1.62-.32)*.65)
            sky.append(tuple(a+b*sunlit for a,b in zip(color, (1.87, .89, .22))))
    backdrop = mesh("Ciel du soir", pts, grid(nx, nz), [(0, 0, 0)]*len(pts), distance, sky)
    backdrop.visible_shadow = False
    ridge("Crêtes enneigées", 920, 913, [(-.72,.54,1.8),(-.49,.47,1.3),(-.21,.38,1.32),
        (.029,.24,1.38),(.187,.32,1.95),(.294,.44,1.46),(.533,.58,1.64),(.77,.55,2)], -20, .124, 32, .505, 19)
    ridge("Hautes aiguilles", 507, 538, [(-.69,.55,1.51),(-.414,.24,1.34),(-.207,.024,1.1),
        (.13,.07,.63),(.333,.22,1.45),(.62,.42,1.55),(.78,.73,1.38)], -21, .134, 3, .31, 55)
    ridge("Vallée", 226, 290, [(-.89,.38,.92),(-.63,.18,.77),(-.36,.096,.76),(-.21,-.05,1),
        (.31,-.23,.89),(.54,.012,.82),(.78,.3,.85)], -15, .076, 15, .147, 50)
    ridge("Forêt lointaine", 121, 177, [(-.67,.24,1.28),(-.42,.02,.92),(-.05,-.28,.6),
        (.48,-.01,.92),(.71,.31,1.2)], -15, .092, 48, .081, 33)


def series(xs, values):
    return lambda x: float(np.interp(x, xs, values))


# A narrow apron and rock cap fitted to the ends of the measured returns.
base = series([-45,-28,-18,-15,-13,-10,-6,-2,0,3,6,9,13,16,19,23,36,55],
              [-1,1,3,1,-.55,-2.8,-3.84,-3,-2.7,-3.82,-5.43,-5.58,-4.75,-4.5,-3.5,-4,-7,-13])
crown = series([-45,-32,-20,-16,-13,-11,-7,-6,-4,0,3,7,10,13,16,20,25,48],
               [4,2,4,4.6,6.6,6.6,5.9,3.8,3.43,3.38,2.38,3,2.93,3.97,3.44,1,1,4])
rim = series([-42,-25,-17,-14,-11,-8,-3,0,3,5,8,11,14,17,22,32,55],
             [4,4,1.4,.28,-.64,-1.6,-1.4,-.78,-.2,-1.36,-.45,1.3,3.17,5.04,7.44,4,1])


def ground_height(x, y):
    rough = noise((x*.12,y*.15,1))+.29*noise((x*.43,y*.49,4))+.126*noise((x*1.14,y*.94,33))
    apron = base(x) - .09 + .27*min(0,y+3) + .19*rough
    cap = crown(x)+.27*rough - .21
    edge = rim(x)
    step = (1.45 - 1.31*clamp((abs(x)-16)*.15))
    h = apron + (cap-apron)*clamp((y-edge+.17)*step)
    flat = clamp((-y-4)/13)
    h += (-5.27+.192*y+.94*noise((x*.095,y*.12,5))-h)*flat*.91
    # The ridge falls into a deep valley beyond the climbing sector.
    h -= max(0, y-11)**1.37*.245
    h += clamp((abs(y-edge)-2)*.108)*(rough*.77 + 1.44*noise((x*.063,y*.071,3)))
    h += clamp((abs(x)-16)*.064)*(rough*1.76+2.85*noise((x*.041,y*.081,6)))
    return h


def trail(x):
    return -6.3 + .149*x + 1.81*sin(x*.203) + 1.76*sin(x*.368+1.6)


def terrain():
    nx, ny = (385, 299) if PREVIEW else (750, 506)
    points, colors = [], []
    for j in range(ny):
        y = 93*(j/(ny-1)) - 46
        for i in range(nx):
            x = 119*(i/(nx-1)-.5)
            z = ground_height(x,y)
            fine = noise((x*.81,y*.86,18))
            patch = noise((x*.198,y*.226,2))
            grass = mix((.044,.075,.033),(.34,.281,.12), clamp(.43+.83*patch+.56*fine))
            dust = clamp((.97-abs(y-trail(x)))*2+fine*.48)
            grass = mix(grass, (.34,.26,.185), dust)
            rise = abs(z-points[-nx][2])*ny/93 if j > 0 else 0
            grade = abs(z-points[-1][2])*nx/119 if i > 0 else 0
            color = mix(grass,(.198,.179,.149),clamp(max(rise,grade)*1.22-.63))
            points.append((x,y,z))
            colors.append(tuple(c*(.87+.42*fine) for c in color))
    mesh("Lande alpine", points, grid(nx, ny), colors, soil, smooth=True)



def place(data, x, y, z, width, length, height, tilt=0):
    item = bpy.data.objects.new(data.name, data)
    item.location = (x, y, z)
    item.rotation_euler = (rng.uniform(-tilt, tilt), rng.uniform(-tilt, tilt), rng.random()*tau)
    item.scale = (width, length, height)
    scene.collection.objects.link(item)
    return item


def pine_tree(tag, tone, slim, mature):
    # Linked meshes of broken boughs and uneven fans of needle sprays.
    verts, faces, rgb = [], [], []

    def node(x, y, z, tint, bark=False):
        verts.append((x, y, z))
        palette = (.172,.098,.061) if bark else tone
        rgb.append(tuple(tint*c for c in palette))
        return len(verts)-1

    def shaft(ax, ay, az, bx, by, bz, base, tip):
        start = len(verts)
        for x,y,z,d in ((ax,ay,az,base), (bx,by,bz,tip)):
            for k in range(5):
                a = k*tau/5
                node(x+d*cos(a), y+d*sin(a), z, rng.uniform(.53,1.1), True)
        for k in range(5):
            n, m = start+k, start+(k+1)%5
            faces.append((n,m,m+5,n+5))

    shaft(0,0,-.055,0,0,.98,.014,.0021)
    count = 18 if mature else 10
    first = rng.uniform(.089,.302) if mature else .06
    for ring in range(count):
        q = ring/count
        dz = first + (.97-first)*q
        depth = (.056+.081*q)*(1-.67*q)
        length = (.196-.133*q-.044*q*q)*slim
        boughs = rng.randrange(6,10)
        offset = rng.uniform(0,tau)
        for j in range(boughs):
            a = offset + (j+rng.uniform(-.24,.24))*tau/boughs
            x, y = cos(a), sin(a)
            base = dz + rng.uniform(-.029,.025)
            radius = length*rng.uniform(.68,1.18)
            drop = rng.uniform(.03,.094)*(.7-q)
            shade = rng.uniform(.56,1.26)*(.63+.6*q)
            if mature and q < .7:
                shaft(0,0,base, radius*x*.85, radius*y*.85, base-drop*.8, .004, .0011)
                if q < .09 and rng.random()<.54:
                    continue
            root = node(0,0,base+.009,shade*.52)
            prev = root
            fans = 6 if mature else 4
            for b in range(fans):
                p = (b+1)/fans
                r = radius*p
                z = base - drop*p + depth*p*p*.62 + rng.uniform(-.014,.011)
                tip = node(x*r, y*r, z, shade*(1+p*.38))
                for side in (-1, 1):
                    spread = side*radius*(.29-.176*p)*rng.uniform(.61,1.36)
                    a1 = x*r - y*spread
                    b1 = y*r + x*spread
                    out = node(a1, b1, z - rng.uniform(.003,.042)*(1.12-q), shade*.74)
                    tuft = node(a1+x*.008, b1+y*.008, z+depth*rng.uniform(.24,.89), shade*1.37)
                    faces.extend(((prev,out,tip),(tip,prev,tuft),(out,tip,tuft)))
                prev = tip
    return mesh(tag, verts, faces, rgb, pine, instance=True)


def stone(i):
    # Displace a rounded cube in a common fracture frame. Give exposed
    # upper surfaces a little lichen, with pale veins across the sides.
    verts, faces, colors = [], [], []
    n = 10
    seed = i*13.9
    tint = rng.uniform(.57,1.13)
    for axis in range(3):
        for sign in (-1,1):
            start = len(verts)
            for j in range(n):
                for k in range(n):
                    p = [0,0,0]
                    p[axis], p[(axis+1)%3], p[(axis+2)%3] = sign, sign*(2*k/(n-1)-1), 2*j/(n-1)-1
                    x,y,z = p
                    wobble = noise((x*.84+seed, y*.84, z*.74))
                    layer = noise((x*1.7,y*1.8,z*3.9+seed))
                    edge = (.9+.28*wobble+.109*layer) / (abs(x)**3.8+abs(y)**3.8+abs(z)**3.8)**(1/3.8)
                    verts.append(((x+.17*z)*edge,(y-.09*z)*edge,(z-.152*x-.051*y)*edge))
                    color = mix((.115,.118,.123),(.427,.396,.351),clamp(.61+.51*layer+.33*wobble))
                    moss = clamp((z-.68)*1.94+layer*1.56-.44)
                    colors.append(tuple(tint*c for c in mix(color,(.113,.118,.031),moss)))
            faces.extend((grid(n,n)+start).tolist())
    return mesh("Bloc de gneiss", verts, faces, colors, rock, instance=True)


def forest():
    tones = [(.064,.126,.046),(.044,.086,.057),(.063,.112,.067),(.104,.164,.063),
             (.043,.081,.037),(.145,.182,.056),(.058,.093,.067),(.302,.178,.035)]
    large = [pine_tree("Pin cembro",tone,rng.uniform(.73,1.07),True) for tone in tones]
    shrubs = [pine_tree("Pin nain",tone,rng.uniform(1,1.45),False) for tone in tones[:5]]
    boulders = [stone(i) for i in range(12)]
    for _ in range(1450):
        x, y = rng.uniform(-58,58), rng.uniform(-33,34)
        if abs(x) > 53+.57*y:
            continue
        woods = noise((x*.098,y*.127,45))
        if woods < -.344:
            continue
        h = rng.uniform(4.2,12.8)*(1+.4*woods)
        if abs(x)<20 and y < rim(x)+3:
            if abs(x) < 15 and y > -25:
                continue
            h *= clamp((abs(x)-13)/8) if y > -19 else .59
        if abs(x)<17 and y>rim(x):
            h *= .37+.48*clamp((y-rim(x)-4)/14)
            if y < rim(x)+4:
                continue
        if h < .7:
            continue
        z = ground_height(x,y)
        if abs(x)<18 and y<rim(x) and z+h > -2+y*.245:
            continue
        scale = h*rng.uniform(.74,1.31)
        place(rng.choice(large), x,y,z-.32, scale,scale,h,.043)
    for _ in range(2350):
        x,y = rng.uniform(-45,45), rng.uniform(-35,14)
        if abs(y-trail(x)) < 1 or abs(y-rim(x))<.7:
            continue
        if noise((x*.251,y*.262,9)) < -.095:
            continue
        h = rng.uniform(.53,2.52)
        if abs(x)<16 and y<rim(x):
            h *= .48
        width = h*rng.uniform(1.37,2.71)
        place(rng.choice(shrubs), x,y,ground_height(x,y)-.12, width,width,h,.162)
    for _ in range(1700):
        x,y = rng.uniform(-39,38),rng.uniform(-33,16)
        d = y-rim(x)
        if abs(y-trail(x))<.64 or (abs(d)<.53 and abs(x)<17):
            continue
        h = .052 + 1.56*rng.random()**3
        if abs(x)<17:
            h *= .325 if d<0 else .78
        if abs(d)<2 and abs(x)>17:
            h *= 2.7
        place(rng.choice(boulders), x,y,ground_height(x,y)-h*.21, h*rng.uniform(.68,1.69),h*.97,h*.83,.52)
    # Broken ribs of gneiss at either end of the measured wall.
    for sign in (-1,1):
        for _ in range(76):
            x = sign*rng.uniform(18.5,50)
            y = rim(x)+rng.uniform(-4,2.6)
            h = rng.uniform(.79,3.83)
            place(rng.choice(boulders),x,y,ground_height(x,y)-h*.24,h*1.11,h*1.08,h,.48)


    for _ in range(24):
        x,y = rng.uniform(39,46),rng.uniform(-9,-4)
        h = rng.uniform(8.81,14.4)
        place(rng.choice(large),x,y,ground_height(x,y)-.3,h,h,h,.04)


    for x,y,h in ((-17.5, .2, 4.7), (-16.95, -.8, 3.34), (-17.7, -4.7, 6.72)):
        place(rng.choice(large), x,y,ground_height(x,y)-.25,h,h,h,.06)


def meadow():
    # Clusters of bent blades around the approach path and at the base.
    points, faces, colors = [], [], []
    for _ in range(21800):
        x, y = rng.uniform(-33,33), rng.uniform(-30,7)
        if y > rim(x)-.85 or abs(trail(x)-y) < .51:
            continue
        mass = .54+.71*noise((x*.56,y*.55,9))
        if mass < .28:
            continue
        z = ground_height(x,y)
        h = rng.uniform(.11,.46)*mass
        straw = rng.uniform(.25,1.02)+.52*noise((x*.26,y*.41,24))
        hue = mix((.055,.087,.033),(.633,.46,.165),clamp(straw))
        for _ in range(7):
            angle = rng.random()*tau
            dx,dy = cos(angle),sin(angle)
            w = h*rng.uniform(.064,.216)
            r = h*rng.uniform(.15,1.32)
            x0,y0 = x+dx*r*.57,y+dy*r*.57
            k = len(points)
            points.extend(((x0-dy*w,y0+dx*w,z-.09),(x0+dy*w,y0-dx*w,z-.09),
                           (x0+dx*r*.56,y0+dy*r*.56,z+h*rng.uniform(.48,1.36))))
            colors.extend((tuple(a*.33 for a in hue),tuple(a*.55 for a in hue),hue))
            faces.append((k,k+1,k+2))
    mesh("Herbes et graminées", points, faces, colors, pine)


landscape()
terrain()
forest()
meadow()
save()
