"""Bake the WebGPU canopy atlas in Blender, in an empty background scene.

blender -b --factory-startup -t 3 --python-exit-code 1 -P tools/forest-canopy.py
Red stores coverage, green the exposed leaf surface, blue woody tissue.
The black background premultiplies both material channels for mip filtering.
"""
from math import cos, sin, tau
from pathlib import Path
from random import Random

import bpy
import numpy as np
from mathutils import Vector

OUT = Path(__file__).resolve().parents[1] / 'crates/pyren3d-viewer/assets/forest-canopy.webp'
rng = Random(6218)
uniform = rng.uniform
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = 4
scene.cycles.max_bounces = 0
scene.cycles.use_denoising = False
scene.view_settings.view_transform = 'Raw'
scene.render.resolution_x = scene.render.resolution_y = 1024
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = 'WEBP'
scene.render.image_settings.quality = 100
scene.render.filepath = str(OUT)
bpy.ops.object.camera_add(location=(512, 512, 1500))
scene.camera = bpy.context.object
scene.camera.data.type = 'ORTHO'
scene.camera.data.ortho_scale = 1024
scene.camera.data.clip_end = 3000

material = bpy.data.materials.new('Foliage masks')
material.use_nodes = True
nodes = material.node_tree.nodes
nodes.clear()
attribute = nodes.new('ShaderNodeVertexColor')
attribute.layer_name = 'Tissue'
emission = nodes.new('ShaderNodeEmission')
output = nodes.new('ShaderNodeOutputMaterial')
material.node_tree.links.new(attribute.outputs['Color'], emission.inputs['Color'])
material.node_tree.links.new(emission.outputs[0], output.inputs['Surface'])


class Canopy:
    def __init__(self):
        self.vertices, self.faces, self.colors = [], [], []

    def facet(self, points, light, wood=False):
        first = len(self.vertices)
        self.vertices.extend(points)
        self.faces.append(tuple(range(first, first + len(points))))
        self.colors.extend([(1, min(light, 1), float(wood), 1)] * len(points))

    def branch(self, a, b, width, taper=0.36):
        delta = b - a
        side = Vector((-delta.y, delta.x, 0)).normalized() * width
        self.facet([a-side, b-side*taper, b+side*taper, a+side], 0.26, True)

    def foliage(self, a, b, width, light):
        # A folded blade. The near half of the leaf overhangs its midrib.
        delta = b - a
        side = Vector((-delta.y, delta.x, uniform(-0.4, 0.4)*delta.length)).normalized() * width
        mid = a + delta * 0.48
        for sign in (-1, 1):
            wing = side * sign - Vector((0, 0, width*0.4))
            self.facet([a, mid+wing-delta*0.16, mid+wing*0.82+delta*0.18, b],
                       light * (1 + 0.16 * sign))

    def twig(self, root, angle, length, light, pine=False):
        axis = Vector((cos(angle), sin(angle), uniform(-0.32, 0.32)))
        tip = root + length * axis
        self.branch(root, tip, length * 0.018)
        count = 26 if pine else 12
        for i in range(count):
            f = 0.06 + 0.9 * i / count
            direction = angle + (-1)**i * uniform(0.35, 1.35) * (1.1 - 0.42*f)
            start = root.lerp(tip, f)
            end = start + Vector((cos(direction), sin(direction), uniform(-0.4, 0.4))) * (
                length * uniform(0.16, 0.4))
            width = length * uniform(0.022, 0.049) * (1 if pine else 2.45)
            self.foliage(start, end, width, light * uniform(0.57, 1.25))

    def bake(self, name, x, y, width, height):
        coords = np.array(self.vertices)
        coords[:, :2] -= coords[:, :2].min(axis=0)
        coords[:, :2] *= (np.array((width, height)) - 10) / coords[:, :2].max(axis=0)
        coords[:, :2] += (x+5, y+5)
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(coords.tolist(), [], self.faces)
        mesh.materials.append(material)
        colors = mesh.color_attributes.new(name='Tissue', type='FLOAT_COLOR', domain='POINT')
        colors.data.foreach_set('color', np.array(self.colors, dtype=np.float32).ravel())
        scene.collection.objects.link(bpy.data.objects.new(name, mesh))


def spray(pine):
    mesh = Canopy()
    if pine:
        base = Vector((0, 0, 0))
        mesh.branch(base, Vector((0, 1, 0)), 0.014)
        for i in range(32):
            h = i / 33
            side = (-1)**i
            origin = Vector((0, h, 0))
            tip = origin + Vector((side * (1-h**1.65) * uniform(0.26, 0.5),
                                   uniform(0.08, 0.24)*(1-h), uniform(-0.1, 0.1)))
            mesh.branch(origin, tip, 0.006)
            for j in range(7):
                angle = uniform(0.2, 1.3) + (j % 2)*0.46
                mesh.twig(origin.lerp(tip, (j+1)/7), angle if side > 0 else tau/2-angle,
                          uniform(0.085, 0.17)*(1-0.64*h), uniform(0.38, 0.85), True)
    else:
        for i in range(14):
            angle = i * 2.4
            base = Vector((0, 0, 0))
            end = Vector((cos(angle), sin(angle), uniform(-0.4, 0.4))) * uniform(0.54, 1.)
            mesh.branch(base, end, 0.012)
            for j in range(9):
                mesh.twig(end * (0.25 + 0.09*j), angle + (-1)**j * uniform(0.36, 1.18),
                          uniform(0.18, 0.39), uniform(0.32, 0.83))
    mesh.bake('Needles' if pine else 'Beech leaves', 512 if pine else 0, 512, 512, 512)


def tree(index):
    mesh = Canopy()
    pine = index >= 2
    lean = uniform(-0.037, 0.037)
    def stem(h):
        return Vector((lean*h*h + 0.006*sin(h*11)*h, h, 0))
    for j in range(10):
        mesh.branch(stem(j/10), stem((j+1)/10), 0.013*(1-j/10), 1-1/(10-j))
    count = 58 if pine else 25
    for i in range(count):
        t = i/count
        az = i*2.4 + uniform(-0.42, 0.42)
        radial = Vector((cos(az), 0, sin(az)))
        h = (0.18 + t*0.8) if pine else (0.22 + 0.6*t)
        root = stem(h)
        radius = uniform(0.21, 0.36) * ((1-t)**0.78 if pine else 1-t*t)
        rise = radius*uniform(-0.38, 0.08) if pine else uniform(0.26, 0.43)*(1-0.55*t)
        fork = root + radial * radius*0.48 + Vector((0, rise*0.62, 0))
        tip = root + radial * radius + Vector((0, rise, 0))
        mesh.branch(root, fork, 0.021*radius, 0.72)
        mesh.branch(fork, tip, 0.015*radius)
        for j in range(8 if pine else 14):
            joint = fork.lerp(tip, rng.random()) if not pine else root.lerp(tip, rng.random())
            length = uniform(0.04, 0.086) * (1-0.7*t if pine else 1)
            angle = uniform(-0.54, 1.42) if pine else uniform(0.1, 2.96)
            if pine and radial.x < 0:
                angle = tau/2 - angle
            end = joint + Vector((cos(angle), sin(angle), uniform(-1, 1))) * length
            mesh.branch(joint, end, 0.0016)
            exposure = uniform(0.36, 0.72) + 0.17*t + 0.31*end.z
            for k in range(6):
                mesh.twig(joint.lerp(end, k/5), angle + uniform(-1.3, 1.3),
                          length * uniform(0.4, 0.95), exposure, pine)
    mesh.bake('Mountain pine' if pine else 'Beech', index*256, 0, 256, 512)


spray(False)
spray(True)
for variant in range(4):
    tree(variant)
bpy.ops.render.render(write_still=True)
