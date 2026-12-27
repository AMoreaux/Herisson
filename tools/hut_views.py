"""Bake the 360° relief seen from each guarded refuge with Blender 4.3.

blender -b --factory-startup --python-exit-code 1 -P tools/hut_views.py
Requires the complete Maladeta tiles. Bearings follow buildings/sites.rs.
Keep the sky transparent. The room shader supplies weather and daylight.
"""
from pathlib import Path
import json
import math
import sys

import bpy
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / 'crates/pyren3d-viewer/assets'
TILES = ROOT / 'data/tiles/maladeta'
INDEX = json.loads((TILES / 'index.json').read_text())
SITES = {
    'hospice': ('way/63820853', 205),
    'renclusa': ('way/220270171', 267),
    'llauset': ('way/390374444', 190),
    'venasque': ('way/1190012180', 166),
    'portillon': ('way/326817179', 69),
    'maupas': ('node/11190742937', 357),
}


def load_heights():
    # Keep one grid ordered south to north. The northern French slopes
    # only exist at level 4, while Spain has individual 5 m samples.
    n = INDEX['segments']
    field = np.zeros((64*n+1, 64*n+1), dtype=np.float32)
    for level in (4, 6):
        step = 64 >> level
        for path in (TILES / str(level)).glob('*/*.u16'):
            x = int(path.parent.name)*n*step
            y = int(path.stem)*n*step
            block = np.fromfile(path, dtype='<u2').reshape(n+1, n+1)[::-1]
            # Keep interpolated heights where the 5 m survey has no data.
            target = field[y:y+n*step+1:step, x:x+n*step+1:step]
            np.copyto(target, block*.1, where=block != INDEX['nodata'])
        if level == 4:
            for a in (field, field.T):
                for i in range(1, 4):
                    a[i::4] = a[:-1:4]*(1-i/4) + a[4::4]*(i/4)
    if field.min() < 1:
        raise ValueError('Missing Maladeta tiles')
    return field


def lakes(coords, x, y, sample):
    """Use shoreline polygons already shipped with the map. Only nearby tarns
    are large enough in the panorama to warrant sub-pixel shoreline detail."""
    level = np.zeros_like(x)
    proj = INDEX['projection']
    scale = np.array([proj['meters_per_deg_lon'], proj['meters_per_deg_lat']])
    for area in WATER:
        points = (area - coords)*scale
        px, py = points.T
        if np.hypot(px, py).min() > 900:
            continue
        covered = (x > px.min()) & (x < px.max()) & (y > py.min()) & (y < py.max())
        a, b = x[covered], y[covered]
        inside = np.zeros(a.shape, dtype=bool)
        for (u, v), (s, t) in zip(points, points[1:]):
            if t != v:
                inside ^= ((b > v) != (b > t)) & (a < u+(s-u)*(b-v)/(t-v))
        # The lowest bank is a better estimate than the steep rock above it.
        surface = np.percentile(sample(px, py), 18)
        level[covered] = np.where(inside, surface, level[covered])
    return level


def add_mesh(name, xyz, faces, rgb, material):
    xyz = np.asarray(xyz, dtype='float32').reshape(-1, 3)
    faces = np.asarray(faces, dtype='int32')
    width = faces.shape[-1]
    mesh = bpy.data.meshes.new(name)
    mesh.vertices.add(len(xyz))
    mesh.vertices.foreach_set('co', xyz.ravel())
    mesh.loops.add(faces.size)
    mesh.loops.foreach_set('vertex_index', faces.ravel())
    mesh.polygons.add(faces.size//width)
    mesh.polygons.foreach_set('loop_start', np.arange(0, faces.size, width, dtype='int32'))
    mesh.update()
    colors = mesh.color_attributes.new(name='Slope', type='FLOAT_COLOR', domain='POINT')
    rgba = np.ones((len(xyz), 4), dtype='float32')
    rgba[:, :3] = np.clip(rgb.reshape(-1, 3), 0, 1)**2.2
    colors.data.foreach_set('color', rgba.ravel())
    mesh.materials.append(material)
    bpy.context.scene.collection.objects.link(bpy.data.objects.new(name, mesh))


def foreground(name, grid, water, distances, rng, mat):
    """Plant geometry on the actual mesh. Full shadows are baked by Cycles."""
    def scatter(n, near, far):
        az = rng.integers(grid.shape[1], size=n)
        r = rng.uniform(math.log(near), math.log(far), size=n)
        row = np.searchsorted(distances, np.exp(r))
        ok = ~water[row, az]
        return grid[row[ok], az[ok]]

    def rings(label, origin, r, a, h, color):
        # A stack of irregular horizontal rings for chipped stones and branches.
        n, rows, sides = r.shape
        xyz = np.stack((r*np.cos(a), r*np.sin(a), h), axis=-1)
        ids = np.arange(n*rows*sides, dtype='int32').reshape(n, rows, sides)
        next_id = np.roll(ids, -1, axis=2)
        faces = np.stack((ids[:, :-1], next_id[:, :-1], next_id[:, 1:], ids[:, 1:]), axis=-1)
        add_mesh(label, xyz+origin[:, None, None, :], faces, color, mat)

    meadow = name == 'hospice'
    if meadow or name == 'renclusa':
        # Loose stands below the tree line, only a few stunted pines at 2,100 m.
        trees = scatter(435 if meadow else 22, 24 if meadow else 36, 155)
        x, y, z = trees.T
        keep = (np.cos(.071*x)+np.sin(.12*y)+rng.normal(0,.35,len(x)) > .24) & (z < 22)
        trees = trees[keep]
        n = len(trees)
        tall = rng.uniform(3.7, 14.8, (n,1,1)) * (1 if meadow else .32)
        bark = rng.uniform(.72, 1.1, (n, 2, 6, 1))*[.29, .21, .14]
        rings('Troncs', trees, np.broadcast_to(tall*.012, (n,2,6)), np.arange(6)*math.pi/3,
              np.broadcast_to(tall*np.array([-.12,.82])[None,:,None], (n,2,6)), bark)
        # Each whorl has long, irregular hanging tips separated by short twigs.
        layers, sides = 13, 30
        shape = (n, layers, sides)
        v = (np.arange(layers)[None,:,None]+rng.uniform(-.49,.49,shape)) / layers
        a = np.arange(sides)*math.tau/sides + rng.uniform(0,.8,(n,layers,1))
        branch = np.where(np.arange(sides)%2, .37, 1.)
        w = (1-v)*tall*rng.uniform(.145,.28,(n,1,1))*rng.uniform(.55,1.52,shape)*branch
        low = tall*(.17+.8*v) - .18*w
        # Interleaved lower rims and tops form a series of overlapping skirts.
        r = np.stack((w, w*.05),axis=2).reshape(n,2*layers,sides)
        angle = np.repeat(a,2,axis=1)
        top = np.minimum(low+.176*tall, tall)
        h = np.stack((low, top),axis=2).reshape(n,2*layers,sides)
        needles = rng.uniform(.69,1.27,(n,1,1,1))*[.171,.323,.224]
        tint = rng.uniform(.77,1.2,(*h.shape,1))*(.73+.59*h/tall)[...,None]
        rings('Sapins', trees, r, angle, h, needles*tint)

    # Pebble fans around larger angular granite blocks.
    count = 520 if meadow else (1380 if name in ('renclusa', 'venasque') else 2130)
    stones = scatter(count, 2.4, 95)
    x, y, z = stones.T
    shelf = np.sin(.56*x+.37*y)+np.sin(.71*y-.2*x)
    stones = stones[shelf > rng.uniform(-1.9,1.7,len(x))]
    n = len(stones)
    size = rng.uniform(.23,1.02,(n,1,1))**3
    size *= np.clip(np.linalg.norm(stones[:,:2],axis=1)[:,None,None]/10,.27,2.4)
    size *= .4 if meadow else .89
    ang = np.arange(7)*math.tau/7+rng.uniform(-1,1,(n,1,1))
    rad = size*rng.uniform(.65,1.18,(n,4,7))*np.array([.88,1,.72,.01])[None,:,None]
    top = size*rng.uniform(.42,1.4,(n,1,1))
    h = top*(np.array([-.52,.25,.71,.88])[None,:,None]+rng.uniform(-.15,.15,rad.shape))
    gray = rng.uniform(.6,1.27,(n,1,1,1))*[.52,.495,.47]
    tint = np.array([.47,.85,1.1,1.13])[None,:,None,None]*rng.uniform(.83,1.13,(*rad.shape,1))
    rings('Éboulis', stones, rad, ang, h, gray*tint)

    # Irregular tufts of alpine grasses, mostly confined to the meadow below.
    tufts = scatter(15830 if meadow else 5800, 1.45, 37)
    x, y, z = tufts.T
    green = np.sin(x*.81+y*.3) + np.sin(y*.97-x*.63)
    tufts = tufts[green > (-1.62 if meadow else .49)]
    n = len(tufts)
    h = rng.uniform(.09,.43,(n,1,1)) * (1 if meadow else .7)
    a = rng.uniform(0, math.tau, (n,6))
    v = np.stack((np.sin(a), np.cos(a),np.zeros_like(a)), axis=-1)
    tip = h*(.63*v+rng.uniform(.59,1.1, (n,6,1))*[0,0,1]+[.29,0,0])
    base = .24*h*v
    xyz = np.stack((base, base+.16*h*np.stack((v[:,:,1],-v[:,:,0],v[:,:,2]),axis=-1), tip), axis=2)
    color = rng.uniform(.68,1.24,(n,1,1,1))*[.53,.61,.255]
    color = color*rng.uniform(.73,1.11,(n,6,1,1))*np.array([.5,.58,1.36])[None,None,:,None]
    add_mesh('Graminées', xyz+tufts[:,None,None,:], np.arange(n*6*3).reshape(-1,3), color, mat)
    if meadow:
        # White and gold flower heads in the taller clumps of grass.
        at = np.flatnonzero((h[:,0,0] > .27) & (np.sin(tufts[:,0]*1.7)+np.cos(tufts[:,1]) > .64))
        hearts = tufts[at]+tip[at,0]
        size = rng.uniform(.019,.046,(len(at),1,1))
        r = size*np.array([0,1,.26])[None,:,None]*np.ones(6)
        height = size*np.array([-.27,.17,.22])[None,:,None]*np.ones(6)
        petals = np.where(rng.random((len(at),1,1,1))>.45,[.98,.83,.3],[1,.97,.86])
        rings('Fleurs', hearts, r, np.arange(6)*math.pi/3, height, np.broadcast_to(petals, r.shape+(3,)))


def terrain(name, coords, grid, mat):
    proj = INDEX['projection']
    cx = (coords[0]-proj['center_lon_deg'])*proj['meters_per_deg_lon']
    cy = (coords[1]-proj['center_lat_deg'])*proj['meters_per_deg_lat']
    step = INDEX['root_size_m'] / (len(grid)-1)

    def sample(x, y):
        u = np.clip((x+cx-INDEX['origin_x_m'])/step, 0, len(grid)-1.001)
        v = np.clip((y+cy-INDEX['origin_y_m'])/step, 0, len(grid)-1.001)
        i, j = u.astype('int32'), v.astype('int32')
        return ((grid[j,i]*(1-u+i)+grid[j,i+1]*(u-i))*(1-v+j)
                + (grid[j+1,i]*(1-u+i)+grid[j+1,i+1]*(u-i))*(v-j))

    # Concentrate triangles close to the camera. Flatten only the pad
    # beneath the building to avoid a spur cutting into the glazing.
    rng = np.random.default_rng(SITES[name][1])
    angle = np.arange(1440) * (math.tau/1440)
    d = np.geomspace(1, 21000, 505)[:,None]
    angle = angle + rng.uniform(-.001, .001, (len(d), len(angle)))
    x, y = d*np.sin(angle), d*np.cos(angle)
    base = sample(0.,0.)
    h = base + (sample(x,y)-base)*np.clip((d-16)/55,0,1)
    # Fractal ground cover with independent site seeds, from 25 cm stones
    # to the bands of grass that collect between outcrops.
    # Duplicate the initial row/column for continuous interpolation across north
    # and east (negative coordinates wrap back to the end of the grid).
    noise = np.pad(rng.normal(0, 1, (511,511)), ((0,1),(0,1)), mode='wrap')

    def band(scale):
        a, b = x/scale, y/scale
        i = np.floor(a).astype('int32')
        j = np.floor(b).astype('int32')
        u, v = a-i, b-j
        u, v = u*u*(3-2*u), v*v*(3-2*v)
        i, j = i%511, j%511
        return ((noise[j,i]*(1-u)+noise[j,i+1]*u)*(1-v)
                + (noise[j+1,i]*(1-u)+noise[j+1,i+1]*u)*v)

    grain = band(.82)+.72*band(.24)+.46*band(.093)
    relief = band(7.23)+.57*band(3.2)+.32*grain
    rugged = np.clip((base-1780)/750,.21,1)
    h += rugged*relief*np.clip((d-4)/18,0,1)*.52
    h += rng.normal(0,.48,h.shape)*np.clip(d/175,0,1)
    lake = lakes(coords, x, y, sample)
    water = lake > 0
    # Ease the coarser elevation model down to the OSM lake shores.
    for ring in range(4):
        margin = np.maximum.reduce([np.roll(lake, i, axis) for i in (-1,1) for axis in (0,1)])
        rim = (margin > 0) & (lake == 0)
        h[rim] = np.maximum(margin[rim]+.13, h[rim])
        h[rim] += (margin[rim]-h[rim]) * (.77-.19*ring)
        lake[rim] = margin[rim]
    h = np.where(water, lake, h)
    # Derive a rock, grass and snow palette from the slope and altitude.
    east = (sample(x+6,y)-sample(x-6,y))/12
    north = (sample(x,y+6)-sample(x,y-6))/12
    slope = np.hypot(east,north)
    sun = np.clip((.55+.74*east+.39*north)/np.hypot(slope,1),0,1)
    variation = band(69)+.79*band(18)+rng.normal(0,.65,h.shape)
    rgb = np.broadcast_to([.415,.52,.279],h.shape+(3,)).copy()

    def layer(color, factor):
        rgb[:] += (color-rgb)*np.clip(factor,0,1)[...,None]

    layer([.12,.29,.21], (2040-h+35*variation)/120*np.clip((d-46)/90,0,1))
    layer([.436,.427,.407], (slope-.47+variation*.056)*4 + np.clip((h-2370)/300,0,1))
    # Lighter seams in the bedrock where the ridges break through the scree.
    bedding = np.sin(h*.187+variation*1.35+x*.031)
    layer([.66,.645,.59], np.clip((slope-.41)*2,0,1)*np.maximum(0,bedding-.16)*.34)
    layer([.97,.98,1.], (h-2700+45*variation)/110 - slope*1.6)
    close = np.clip((95-d)/62,0,1)
    layer([.467,.445,.419], close*np.clip((base-1970)/560,0,1)*(.87+.25*relief))
    layer([.637,.56,.317], close*np.clip(.21+.21*relief+.12*grain,0,1))
    rgb *= (.78+.29*sun[...,None])*[1.03,1.02,1.] + .061*variation[...,None]
    rgb *= 1 + (close*(.13*grain+.067*relief))[...,None]
    layer([.15,.42,.49], water)
    rgb += (water*(.027*np.sin(y*3.1+x*.81)+.024*relief+.046*variation))[...,None]
    layer([.66,.78,.9], 1-np.exp(-d/6900))
    # Do not extend the last row of the game terrain into a fictitious ridge.
    outside = np.maximum(abs(x+cx),abs(y+cy))-INDEX['root_size_m']/2
    z = h-base-4.2-np.maximum(outside,0)*.35
    z += np.where((h < 2000) & ~water, np.clip((d-95)/67,0,1)*rng.uniform(1,7,h.shape),0)
    xyz = np.stack((x,y,z),axis=-1)
    ids = np.arange(h.size, dtype='int32').reshape(h.shape)
    right = np.roll(ids,-1,axis=1)
    faces = np.stack((ids[:-1],right[:-1],right[1:],ids[1:]),axis=-1)
    add_mesh(name, xyz, faces, rgb, mat)
    foreground(name, xyz, water, d[:,0], rng, mat)


def render(name, positions, grid):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    key, bearing = SITES[name]
    mat = bpy.data.materials.new('Relief')
    mat.use_nodes = True
    # This emission only models skylight, avoid sampling individual triangles.
    mat.cycles.emission_sampling = 'NONE'
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    col = nodes.new('ShaderNodeVertexColor')
    col.layer_name = 'Slope'
    light = nodes.new('ShaderNodeEmission')
    links.new(col.outputs['Color'],light.inputs['Color'])
    light.inputs['Strength'].default_value = .51
    diffuse = nodes.new('ShaderNodeBsdfDiffuse')
    links.new(col.outputs['Color'], diffuse.inputs['Color'])
    shader = nodes.new('ShaderNodeAddShader')
    links.new(light.outputs[0], shader.inputs[0])
    links.new(diffuse.outputs[0], shader.inputs[1])
    links.new(shader.outputs[0], nodes.get('Material Output').inputs[0])
    terrain(name, positions[key], grid, mat)
    sun = bpy.data.lights.new('Soleil', 'SUN')
    sun.energy = 2.68
    sun.angle = .023
    sun_obj = bpy.data.objects.new('Soleil', sun)
    sun_obj.rotation_euler = (.46, -.69, 0)
    scene.collection.objects.link(sun_obj)
    scene.cycles.max_bounces = 0
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = 3
    scene.cycles.use_denoising = False
    scene.cycles.seed = 123
    scene.view_settings.view_transform = 'Standard'
    scene.render.film_transparent = True
    camera = bpy.data.cameras.new('Window')
    camera.clip_end = 30000
    camera.type = 'PANO'
    camera.panorama_type = 'EQUIRECTANGULAR'
    camera.latitude_min = -math.pi*3/8
    camera.latitude_max = math.pi*3/8
    scene.camera = bpy.data.objects.new('Window',camera)
    scene.collection.objects.link(scene.camera)
    scene.camera.rotation_euler = (math.pi/2,0,math.radians(180-bearing))
    scene.render.resolution_x = 2048
    scene.render.resolution_y = 768
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'WEBP'
    scene.render.image_settings.color_mode = 'RGBA'
    scene.render.image_settings.quality = 81
    scene.render.filepath = str(ASSETS/'huts'/f'view-{name}.webp')
    bpy.ops.render.render(write_still=True)


places = json.loads((ASSETS/'refuges.geojson').read_text())
positions = {f['properties']['id']: f['geometry']['coordinates'] for f in places['features']}
areas = json.loads((ASSETS/'osm-areas.geojson').read_text())['features']
WATER = [np.asarray(f['geometry']['coordinates'][0]) for f in areas
         if f['properties']['kind'] == 'water' and f['geometry']['type'] == 'Polygon']
grid = load_heights()
for name in (sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else SITES):
    render(name,positions,grid)
