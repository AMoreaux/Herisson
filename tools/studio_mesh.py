"""Shared shapes for the Adventure dressing room. Metres, Y up, Z forward."""

from math import copysign, cos, sin, tau

import bmesh
import bpy
from mathutils import Vector

_section = None


def part(group):
    global _section
    _section = bpy.data.collections.get(group)
    if _section is None:
        _section = bpy.data.collections.new(group)
        bpy.context.scene.collection.children.link(_section)


def material(color):
    mat = bpy.data.materials.get(color)
    if mat is None:
        mat = bpy.data.materials.new(color)
        role, _, code = color.rpartition(":")
        mat["role"] = role
        rgb = [v / 255 for v in bytes.fromhex(code.lstrip("#"))]
        mat.diffuse_color = [v / 12.92 if v <= .04045 else ((v+.055)/1.055)**2.4 for v in rgb] + [1]
        mat.roughness = {"metal": .31, "gloss": .25, "knit": .82}.get(role, .62)
        mat.metallic = .78 if role == "metal" else 0
        if mat.node_tree:
            bsdf = mat.node_tree.nodes.get("Principled BSDF")
            bsdf.inputs["Base Color"].default_value = mat.diffuse_color
            bsdf.inputs["Roughness"].default_value = mat.roughness
            bsdf.inputs["Metallic"].default_value = mat.metallic
    return mat


def mesh(name, verts, faces, color, smooth=True):
    data = bpy.data.meshes.new(name)
    data.from_pydata([(x, -z, y) for x, y, z in verts], [], faces)
    bm = bmesh.new()
    bm.from_mesh(data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=.000001)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bm.to_mesh(data)
    bm.free()
    data.update()
    if smooth:
        data.polygons.foreach_set("use_smooth", [True] * len(data.polygons))
    obj = bpy.data.objects.new(name, data)
    data.materials.append(material(color))
    _section.objects.link(obj)
    return obj


def _surface(name, rings, color, closed=False):
    n = len(rings[0])
    faces = []
    for j in range(len(rings) if closed else len(rings)-1):
        a, b = j*n, ((j+1) % len(rings))*n
        for i in range(n):
            k = (i+1) % n
            faces.append((a+i, a+k, b+k, b+i))
    if not closed:
        end = (len(rings)-1) * n
        faces.extend([tuple(reversed(range(n))), tuple(range(end, end+n))])
    return mesh(name, [v for ring in rings for v in ring], faces, color)


def loft(name, rows, color, n=16, power=1):
    """Horizontal sections (height, half width, half depth, x offset, z offset)."""
    def polar(x):
        return copysign(abs(x)**power, x)
    circle = [(polar(sin(tau*i/n)), polar(cos(tau*i/n))) for i in range(n)]
    rings = []
    for row in rows:
        y, rx, rz, cx, cz = (*row, 0, 0)[:5]
        rings.append([(cx+x*rx, y, cz+z*rz) for x, z in circle])
    return _surface(name, rings, color)


def oval(name, center, radii, color, n=12, rings=8):
    x, y, z = center
    a, b, c = radii
    angles = [(i / rings - .5)*tau/2 for i in range(rings+1)]
    return loft(name, [(y+b*sin(t), a*cos(t), c*cos(t), x, z) for t in angles], color, n)


def tube(name, points, radius, color, n=7):
    points = [Vector(p) for p in points]
    closed = (points[0]-points[-1]).length < .000001
    if closed:
        points.pop()
    rings = []
    normal = None
    for i, p in enumerate(points):
        tangent = Vector((0, 0, 0))
        if i or closed:
            tangent += (p - points[i-1]).normalized()
        if i+1 < len(points) or closed:
            tangent += (points[(i+1) % len(points)] - p).normalized()
        tangent.normalize()
        if normal is None or abs(normal.dot(tangent)) > .999:
            normal = tangent.orthogonal()
        cross = tangent.cross(normal).normalized()
        normal = cross.cross(tangent).normalized()
        r = radius if isinstance(radius, (int, float)) else radius[i]
        rings.append([p+r*(normal*cos(tau*j/n)+cross*sin(tau*j/n)) for j in range(n)])
    return _surface(name, rings, color, closed)


def box(name, center, size, color, bevel=0):
    x, y, z = center
    w, h, d = (v*.5 for v in size)
    obj = mesh(name,
               [(dx*w, dy*h, dz*d) for dx in (-1, 1) for dy in (-1, 1) for dz in (-1, 1)],
               [(0,1,3,2), (4,6,7,5), (0,4,5,1), (2,3,7,6), (0,2,6,4), (1,5,7,3)],
               color, smooth=False)
    obj.location = (x, -z, y)
    if bevel:
        edge = obj.modifiers.new("Arrondi", 'BEVEL')
        edge.width = min(bevel, min(w,h,d)*.95)
        edge.segments = 2
    return obj
