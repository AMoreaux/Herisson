"""Aerial perspective of the El Capitan climbing line, made with Blender 5.3.

First generate target/esc-check/elcap.blend with tools/cliff-elcap.py.
blender -b --factory-startup -t 3 --python-exit-code 1 -P tools/cliff-drone-elcap.py
Append -- preview for a proof. Geometry on the central face comes from
USGS 10.5066/P1YT5RK3. The valley, trees and hidden slopes are scenic art.
"""
from pathlib import Path
import sys

import bpy
import numpy as np
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "target/esc-check/drone-elcap"
OUT.mkdir(exist_ok=True, parents=True)
PREVIEW = "preview" in sys.argv
rng = np.random.default_rng(535)
D = 3600
YAW, DIP = .36, .235
RIGHT = np.array([np.cos(YAW), np.sin(YAW), 0])
HORIZON = np.array([-np.sin(YAW), np.cos(YAW), 0])
FORWARD = HORIZON * np.cos(DIP) - [0, 0, np.sin(DIP)]
TARGET = np.array([350, 630, 470])
EYE = TARGET - D * FORWARD


def source_grid():
    # Reverse the recentering in cliff-elcap.py. Copy the mesh before
    # constructing a separate scene, keeping the original blend untouched.
    bpy.ops.wm.open_mainfile(filepath=str(OUT.parent / "elcap.blend"))
    wall = bpy.data.objects["El Capitan · 4 mai 2022"].data
    xyz = np.empty(3 * len(wall.vertices), np.float32)
    wall.vertices.foreach_get("co", xyz)
    x, y, z = xyz.reshape(-1, 3).T
    grid = np.zeros((980, 1300))
    grid[np.rint(z+502).astype(int), np.rint(x+645).astype(int)] = y + 620
    return grid


def clamp(a):
    return np.clip(a, 0, 1)


def mix(a, b, t):
    return np.asarray(a) * (1-t) + np.asarray(b) * t


def noise(x, y, seed, octaves=5, decay=.52):
    # Smooth, tileable value noise, in physical coordinates.
    source = np.random.default_rng(seed).uniform(-1, 1, (257, 257))
    source[-1] = source[0]
    source[:, -1] = source[:, 0]
    result = 0.
    for i in range(octaves):
        ix = np.floor(x).astype(int)
        iy = np.floor(y).astype(int)
        u, v = x-ix, y-iy
        u *= u*(3-2*u)
        v *= v*(3-2*v)
        ix, iy = ix % 256, iy % 256
        result += decay**i * mix(mix(source[ix, iy], source[ix+1, iy], u),
                                 mix(source[ix, iy+1], source[ix+1, iy+1], u), v)
        x, y = 1.64*x - 1.21*y + 7, 1.21*x + 1.64*y + 13
    return result


def material():
    # The atmosphere and sky fill vary with camera distance. Cycles traces
    # directional light between the wall, terrain and individual trees.
    mat = bpy.data.materials.new("Alpenglow")
    nodes = mat.node_tree.nodes
    link = mat.node_tree.links.new
    nodes.clear()
    output = nodes.new("ShaderNodeOutputMaterial")
    output.location = (580, 0)
    add = nodes.new("ShaderNodeAddShader")
    add.location = (315, 0)
    for i, (name, kind) in enumerate([("Stone", "BsdfDiffuse"), ("Air", "Emission")]):
        attr = nodes.new("ShaderNodeVertexColor")
        attr.layer_name = name
        attr.location = (-350, 170-310*i)
        shader = nodes.new("ShaderNode" + kind)
        shader.location = (0, 170-310*i)
        link(attr.outputs["Color"], shader.inputs["Color"])
        link(shader.outputs[0], add.inputs[i])
    link(add.outputs[0], output.inputs[0])
    return mat


def mesh(name, x, y, z, color, faces=None, sky=False):
    shape = x.shape
    x, y, z = x.ravel(), y.ravel(), z.ravel()
    if faces is None:
        k = np.arange(x.size).reshape(shape)[:-1, :-1].ravel()
        n = shape[1]
        faces = np.column_stack((k, k+1, k+n+1, k+n))
    data = bpy.data.meshes.new(name)
    data.from_pydata(np.column_stack((x, y, z)).tolist(), [], faces.tolist(), shade_flat=False)
    data.materials.append(shader)
    data.update()
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)
    color = color.reshape(-1, 3)
    if sky:
        glow = color
        diffuse = np.zeros_like(color)
        obj.visible_shadow = False
    else:
        distance = (x-EYE[0]) * HORIZON[0] + (y-EYE[1]) * HORIZON[1]
        left = clamp(.52 - ((x-EYE[0])*RIGHT[0] + (y-EYE[1])*RIGHT[1]) / distance)
        mist = clamp((distance - 2650) / 11200) ** 1.42
        mist += .045 * clamp((distance-1600)/1550) * clamp((950-z)/800)
        mist += .093 * clamp((distance-3670)/1150) * clamp((2100-z)/1850)
        mist = np.minimum(.85, mist)
        haze = mix([.26, .44, .68], [1.32, .94, .59], (left**4)[:, None])
        glow = mix(color * [.145, .23, .365], haze, mist[:, None])
        direct = np.maximum(.11, 1-mist)
        # Broad cloud shadows over the forest and a blue falloff
        # along the valley floor give the sunlit granite a clear outline.
        shade = np.sin((x + 1.7*y)/370 + .65*np.sin(x/131))
        direct *= 1 - .63*clamp((-y+70)/350)*clamp(.65 - .8*shade)
        diffuse = color * direct[:, None]
    for key, values in (("Air", glow), ("Stone", diffuse)):
        layer = data.color_attributes.new(key, 'FLOAT_COLOR', 'POINT')
        rgba = np.column_stack((values, np.ones(len(values))))
        layer.data.foreach_set("color", rgba.astype('f').ravel())
    return obj


def trees(x, y, z, ok, size):
    # Uneven whorls on a tapered silhouette. Combine each grove into one
    # mesh so tens of thousands of crowns cast shadows without object cost.
    use = np.nonzero(ok)
    n = len(use[0])
    x, y, z = x[use], y[use], z[use]
    # Scatter roots within cells instead of planting on survey grid lines.
    drift = np.random.default_rng(878)
    offset = 3.42 if size > 20 else .96
    x = x + drift.uniform(-offset, offset, n)
    y = y + drift.uniform(-offset, offset, n)
    h = rng.uniform(.45, 1.36, n) * size
    tint = rng.uniform(.59, 1.54, n)
    # Patches of old, dark pines and warmer deciduous trees along the river.
    habitat = noise(x/108, y/72, 709, 3)
    broadleaf = clamp(.15 + habitat) * clamp((-y+70)/350)
    tint *= np.clip(1 + .26*habitat, .69, 1.3)
    broadleaf = np.maximum(broadleaf, clamp((habitat-.3)*2.1)*.52)
    spread = drift.uniform(.78, 1.21, n) + .47*broadleaf
    h *= 1-.27*broadleaf
    sides, layers = 5, 3
    angles = np.arange(sides) * (np.pi*2/sides) + rng.uniform(0, 5, (n, 1))
    v, f, c = [], [], []
    for layer in range(layers):
        bend = angles + layer*.61
        radius = rng.uniform(.66, 1.37, (n, sides)) * (spread*h)[:, None] * (.26 - layer*.051)
        dx, dy = radius * np.cos(bend), radius * np.sin(bend)
        dz = h[:, None] * rng.uniform(.228*layer-.24, .24*layer+.115, (n, sides))
        v.append(np.column_stack([(x[:, None]+dx).ravel(), (y[:, None]+dy).ravel(),
                                  (z[:, None]+dz).ravel()]))
        lean = drift.normal(0, .032, n) * h
        v.append(np.column_stack([x+lean, y-lean*.69, z+h*(.47+.26*layer)]))
        k = n * (sides+1) * layer
        i = np.arange(n*sides).reshape(n, sides)
        f.append(k + np.column_stack([i.ravel(), np.roll(i, -1, axis=1).ravel(),
                                      np.repeat(np.arange(n) + n*sides, sides)]))
        shade = mix([.034, .065, .038], [.152, .124, .041], broadleaf[:, None]) * (1+.24*layer)
        c.extend([np.repeat(tint[:, None] * shade, sides, axis=0), tint[:, None] * shade * 1.34])
    mesh("Forêt de pins", *np.concatenate(v).T, np.concatenate(c), np.concatenate(f))


def mountain(grid):
    # Close scanner shadows for the illustration. Continue the shoulders
    # outside the survey, then wrap the summit into a forested plateau.
    cols = np.arange(150, 1231)
    heights = np.arange(980)
    field = np.zeros((980, len(cols)))
    ridge = []
    for i, col in enumerate(cols):
        observed = np.flatnonzero(grid[:, col])
        field[:, i] = np.interp(heights, observed, grid[observed, col])
        ridge.append(observed[-1])
    ridge = np.asarray(ridge)
    # Keep narrow spikes from bridging two intersecting scanner returns.
    ridge = np.convolve(np.pad(ridge, 8, mode='edge'), np.ones(17)/17, mode='valid')
    ridge = np.minimum(ridge, np.interp(cols, [150,245,355,440,1200], [949,948,954,938,720]))
    axis = np.r_[np.arange(-1900, 150, 5), np.arange(150, 1231, 2), np.arange(1235, 2750, 5)]
    border = np.clip(axis, 150, 1230)
    extent = abs(axis - border)
    x = axis.astype(float)
    outside = np.where(x < 150,
        np.interp(x, [-1900,-1320,-870,-570,-310,-180,0,150], [720,490,580,845,830,912,950,960]),
        np.interp(x, [1230,1470,1830,1950,2330,2600], [580,530,320,460,310,380]))
    mix_edge = clamp(extent/160)
    crest = mix(ridge[border-150], outside, mix_edge)
    crest += 34 * mix_edge * noise(x/220, x*.001, 26)
    X, f = np.meshgrid(axis, np.linspace(0, 1, 441))
    Z = -120 + f * (crest+120)
    measured = field[np.rint(np.clip(Z, 0, 979)).astype(int), border-150]
    D0 = np.where(X < 150, 850 + extent*.88, 680+extent*.35)
    folded = noise(X/159, Z/470, 71, 6, .56)
    folded_edge = clamp((extent - 8 + 22*folded)/168)
    Y = mix(measured, D0 - (1-f)**2*130 + 83 * folded, folded_edge * clamp(extent/30))
    Y += clamp(extent/160) * np.where(X<150, (150-X)*.26, (X-1230)*.46)
    # The central face is the original survey. Talus and trees cover the
    # low, intermittent returns at either side of the start of the route.
    apron = clamp((205-Z)/115) * clamp((abs(X-292)-50)/100)
    Y = mix(Y, 570 + 31*folded, apron * (1-mix_edge))
    grain = noise(X/27, Z/66, 83, 4)
    iron = noise((X+Z*.019)/92, Z/330, 45, 5)
    streak = noise((X+Z*.03)/18, Z/217, 55)
    flecks = noise(X/7, Z/14, 215, 3)
    difference = sum(np.roll(Y, step, axis=k)-Y for k in (0,1) for step in (-4,4))
    shadow = np.tanh(difference/3.5)
    tint = np.maximum(.16, 1 + .23*grain + .27*iron + .245*streak + .24*flecks + .2*shadow)
    color = tint[..., None] * [.37, .321, .27]
    mesh("El Capitan · USGS 4 mai 2022", X, Y, Z, color)

    X, back = np.meshgrid(axis, np.linspace(0, 1, 139)**1.43 * 2100)
    Y = Y[-1] + back
    rock = noise(X/269, back/213, 82, 7, .55)
    Z = crest + 61*(1-np.exp(-back/157)) + clamp(back/150)*rock*62 - back*.117
    heath = clamp((back-61)/360 + .32*noise(X/146, Y/124, 87))
    tint = np.maximum(.3, 1 + .28*noise(X/24, Y/28, 55))
    color = mix([.36,.33,.298], [.076,.103,.057], heath[..., None]) * tint[..., None]
    mesh("Épaulement", X, Y, Z, color)
    use = (heath > .47) & (back < 984) & (rng.random(X.shape) < .24)
    trees(X, Y, Z, use, 12)


def floor():
    x, y = np.meshgrid(np.arange(-2400, 2950, 7.), np.arange(-1750, 1900, 7.))
    river = -425 + 134*np.sin(x/427) + 71*np.sin(x/135) + 19*np.cos(x/78)
    distance = abs(y-river)
    shoulder = clamp((y-105)/490)
    low = noise(x/215, y/227, 128)
    z = 2 + low*17 + .026*distance + 4*noise(x/51, y/51, 238)
    z += 1.85 * noise(x/16, y/22, 415, 3)
    z += clamp((-y-745)/710)**2*(270+140*low)
    height = 88 + 131*np.exp(-((x-756)/352)**2)
    z += shoulder**2*(height+37*low) * clamp((abs(x-286)-67)/175)
    z += 96*clamp((abs(x-300)-826)/960)**1.32 * (1+.42*low)
    bank = distance - 18 - 4*noise(x/90, y/110, 31)
    z = mix(-10+bank*.16, np.maximum(z, 2), clamp((bank+5)/44))
    meadow = clamp(1.8*noise(x/244, y/126, 712)+.40) * clamp((210-distance)/110)
    tint = 1 + .45*noise(x/32, y/27, 55)
    tint *= clamp((abs(x-110)-410)/1405)*.49+.72
    color = mix([.045,.066,.042], [.248,.195,.079], meadow[..., None])
    color = mix([.201,.169,.124], color, clamp(bank/38)[..., None])
    color *= (1+.41*noise(x/12, y/16, 517, 2))[..., None]
    mesh("Vallée", x, y, z, np.maximum(.16, tint[..., None])*color)
    p, q = np.meshgrid(np.arange(-2400, 2951, 29.), np.arange(-1020, 0, 15.))
    water = noise(p/72, q/21, 33, 3) + .62*noise(p/14, q/8, 524, 2)
    mesh("Rivière", p, q, water*.42, (1+.33*water[..., None])*[.074,.159,.219])
    woody = noise(x/161, y/145, 614)
    ok = (bank > 19) & (meadow < .64) & (woody > -.63)
    ok &= (y < 900) | (x < 100)
    ok &= rng.random(x.shape) < .28
    trees(x, y, z, ok, 24)
    reeds = (bank > 12) & (bank < 49) & (woody > -.49)
    trees(x, y, z, reeds & (rng.random(x.shape) < .45), 10)


def horizon():
    a, b = np.meshgrid(np.linspace(-.61,.61,301), np.linspace(-.39,.18,111))
    position = EYE + 25500*(HORIZON + a[...,None]*RIGHT)
    high = clamp((b+.065)*8.25)
    clouds = clamp(noise(a*8,b*49,46,6)*1.5-.07)
    sky = mix([1.98, 1.51, 1.22], [.136, .362, .82], high[...,None])
    sky += (clouds*.51 + .8*clamp(-a*2)**3)[...,None]*[1,.74,.46]
    mesh("Ciel", position[:,:,0], position[:,:,1], EYE[2] + b*25500, sky, sky=True)
    for depth, altitude, seed in [(14600,1040,61), (9350,814,78), (6200,594,117)]:
        x, t = np.meshgrid(np.linspace(-.68,.68,901), np.linspace(0,1,166))
        y = depth*(1+t*.28)
        location = EYE + y[...,None]*HORIZON + (x*depth)[...,None]*RIGHT
        main = noise(x*7.4,t*1.9,seed,7,.52)
        spine = noise(x*19,t*3,seed+7,7,.48)
        massif = 415*np.exp(-((x+.355)/.086)**2 - ((t-.53)/.29)**2)
        massif += 342*np.exp(-((x-.407)/.105)**2 - ((t-.43)/.23)**2)
        z = altitude + massif + 210*main + 128*(.38-abs(spine)) - 1000*clamp(1-t*2)**2
        tint = .17 + .16*clamp(.24+noise(x*101, t*28, seed+8))
        snow = clamp((z-1300)/100) * clamp(1.8-abs(np.gradient(z,axis=0))*.06)
        color = mix(tint[...,None]*[.78,.76,.71], [.91,.93,.97], snow[...,None])
        mesh("Sierra Nevada", location[:,:,0],location[:,:,1],z,color)


grid = source_grid()
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.render.threads_mode = "FIXED"
scene.render.threads = 3
scene.cycles.samples = 3 if PREVIEW else 12
scene.cycles.max_bounces = 0
scene.cycles.use_denoising = True
scene.render.resolution_x = 2400
scene.render.resolution_y = 1500
scene.render.resolution_percentage = 40 if PREVIEW else 100
scene.render.image_settings.file_format = "WEBP"
scene.render.image_settings.color_mode = "RGB"
scene.render.image_settings.quality = 92
scene.view_settings.look = "AgX - Medium High Contrast"
bpy.ops.object.camera_add(location=EYE)
camera = scene.camera = bpy.context.object
camera.rotation_euler = Vector(FORWARD).to_track_quat("-Z","Y").to_euler()
camera.data.lens = 38
camera.data.sensor_width = 36
camera.data.clip_end = 36000
bpy.ops.object.light_add(type="SUN")
sun = bpy.context.object
sun.rotation_euler = Vector((1, .52, -.53)).to_track_quat("-Z", "Y").to_euler()
sun.data.energy = 7.1
sun.data.angle = .028
sun.data.color = (1, .637, .32)
shader = material()
mountain(grid)
floor()
horizon()
if PREVIEW:
    scene.render.filepath = str(OUT / "proof.webp")
else:
    scene.render.filepath = str(ROOT / "crates/pyren3d-viewer/assets/climbing/drone-elcap.webp")
    bpy.ops.wm.save_as_mainfile(filepath=str(OUT / "drone-elcap.blend"), compress=True)
bpy.ops.render.render(write_still=True)
