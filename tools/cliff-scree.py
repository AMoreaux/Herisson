"""Generate a seamless 1.8 metre patch of granite scree for the approach.

blender -b --factory-startup -t 3 --python-exit-code 1 -P tools/cliff-scree.py
The game supplies the directional light. Only local relief and occlusion
are baked into the colour here, including the wrap across all four edges.
"""
from pathlib import Path

import bpy
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "crates/pyren3d-viewer/assets/climbing/scree.webp"
N = 1024
rng = np.random.default_rng(1284)


def noise(scale):
    # Value noise, periodic by construction.
    p = np.arange(N)/scale
    i = p.astype(int)
    t = p - i
    t = t*t*(3-2*t)
    s = N//scale
    raw = rng.standard_normal((s, s))
    row = raw[:, i]*(1-t) + raw[:, (i+1) % s]*t
    return row[i]*(1-t[:, None]) + row[(i+1) % s]*t[:, None]


grain = noise(1)
flecks = noise(2)
coarse = noise(4)
sand = noise(8)
layer = noise(32)
soil = noise(128)
height = 2.2*layer + .88*sand + .4*coarse + .22*flecks
hue = 1+.17*soil+.135*layer+.081*sand+.104*grain
albedo = np.maximum(.25, hue[..., None]) * (.253,.187,.134)
minerals = np.array([(.28,.225,.173),(.136,.129,.117),(.334,.308,.27),(.51,.463,.397),
                     (.24,.21,.186),(.194,.155,.118),(.279,.268,.256),(.103,.087,.07)])
for _ in range(22500):
    x,y = rng.integers(0,N,2)
    if rng.random() > .83 + .21*layer[y,x] + .093*soil[y,x]:
        continue
    size = rng.uniform(1.1,3.8) + rng.random()**9*18
    width = rng.uniform(.26,.97)*size
    angle = rng.uniform(0,np.pi)
    c, s = np.cos(angle), np.sin(angle)
    radius = int(1.42*size+1)
    axis = np.arange(-radius,radius+1)
    xs = (x+axis) % N
    ys = (y+axis[:,None]) % N
    i,j = np.meshgrid(axis,axis)
    u, v = (c*i+s*j)/size, (c*j-s*i)/width
    cut = rng.uniform(.2,.48)
    shape = np.maximum.reduce((abs(u+.17*v),abs(v-.28*u),abs(.78*u+.71*v-cut)))
    edge = 1-shape + .095*coarse[ys,xs]+.034*flecks[ys,xs]
    h = height[y,x] + size*np.minimum(edge*1.53, rng.uniform(.21,.7)+.22*u-.116*v)
    inside = (h > height[ys,xs]) & (edge>0)
    stone = minerals[rng.integers(len(minerals))]*rng.uniform(.72,1.37)
    tint = 1+.138*flecks[ys,xs]+.11*coarse[ys,xs]+.065*sand[ys,xs]
    albedo[ys,xs] = np.where(inside[...,None], stone*tint[...,None], albedo[ys,xs])
    height[ys,xs] = np.where(inside, h, height[ys,xs])

# Ambient visibility approximated from eight local horizon angles.
height += grain*.193
visibility = 0
for dx,dy in [(1,0),(0,1),(-1,0),(0,-1),(-1,1),(1,-1),(-1,-1),(1,1)]:
    slope = np.zeros_like(height)
    for k in (1,2,4,8,15,28):
        diff = np.roll(height, (dy*k,dx*k), axis=(0,1))-height
        slope = np.maximum(slope, (diff-.19)/(np.hypot(dx,dy)*k))
    visibility += (1/(1+slope**2))*.125
a = .5*(np.roll(height,-1,0)-np.roll(height,1,0))
b = .5*(np.roll(height,-1,1)-np.roll(height,1,1))
detail = (1+.31*a+.42*b)/np.sqrt(1+.36*(a*a+b*b))
tone = np.clip(detail, .35, 1.4) * (.24+.86*visibility**2)
pixels = np.ones((N,N,4), dtype="f")
pixels[:,:,:3] = np.clip(albedo*tone[...,None], .01, 1)
image = bpy.data.images.new("Éboulis", N, N, alpha=False, float_buffer=True)
image.pixels.foreach_set(pixels.ravel())
scene = bpy.context.scene
scene.view_settings.view_transform = "Standard"
scene.render.image_settings.file_format = "WEBP"
scene.render.image_settings.color_mode = "RGB"
scene.render.image_settings.quality = 91
image.save_render(str(OUT), scene=scene)
