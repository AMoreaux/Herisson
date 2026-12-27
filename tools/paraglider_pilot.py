"""Static reference from export_blender_pilot. The game keeps its own skinned runner."""
import json
from math import hypot

import bmesh
import bpy
from mathutils import Matrix, Vector


def _cloth(garment, tee, point):
    # Same boundaries as garment_color in runner.wgsl, in bind coordinates.
    x, y, z = point
    skin, top, bottom = garment
    if y >= 1.55 or abs(x) >= .741 or y < bottom[3] - .125:
        return None
    if y < 1.045:
        return bottom if y >= bottom[3] else skin
    collar = max(hypot(x, .92 * (z + .042)) - .090, 1.478 - y)
    if collar <= 0 or abs(x) >= abs(top[3]):
        return skin
    return tee if top[3] < 0 else top


def add_pilot(path):
    """Add the seated body alone. Return the helmet's bind-to-flight transform."""
    data = json.loads(path.read_text(encoding="utf-8"))
    mesh = bpy.data.meshes.new("Traileur en vol")
    palette = {}

    def swatch(rgba):
        color = tuple(rgba[:3])
        if color not in palette:
            material = bpy.data.materials.new(f"Pilote · {len(palette) + 1:02}")
            material.diffuse_color = (*color, 1.)
            bsdf = material.node_tree.nodes["Principled BSDF"]
            bsdf.inputs["Base Color"].default_value = material.diffuse_color
            bsdf.inputs["Roughness"].default_value = .64
            palette[color] = len(mesh.materials)
            mesh.materials.append(material)
        return palette[color]

    bm = bmesh.new()
    flight = bm.verts.layers.float_vector.new("Vol")
    vertices = {}

    def vertex(i):
        if i not in vertices:
            v = vertices[i] = bm.verts.new(data["bind"][i])
            x, y, z = data["positions"][i]
            v[flight] = (x, z, y)
        return vertices[i]

    # Reversing the face winding compensates for swapping Y and Z. Split
    # hems in bind space, interpolating the pose the game already computed.
    garment = data["garment"]
    sleeve = abs(garment[1][3])
    for body in (True, False):
        for a, b, c in data["faces"]:
            if (a < data["body_vertices"]) == body:
                face = bm.faces.new((vertex(a), vertex(c), vertex(b)))
                face.smooth = body
                color = data["colors"][a]
                face.material_index = swatch(data["tee"] if body and color[3] > .5 else color)
        if body:
            for axis, offset in [
                (1, garment[2][3]), (1, 1.045), (1, 1.478), (0, -sleeve), (0, sleeve),
            ]:
                normal = Vector((0, 0, 0))
                normal[axis] = 1.
                bmesh.ops.bisect_plane(
                    bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:],
                    plane_co=normal * offset, plane_no=normal, dist=.00001,
                )
            for face in bm.faces:
                color = _cloth(garment, data["tee"], face.calc_center_median())
                if color:
                    face.material_index = swatch(color)
    for v in bm.verts:
        v.co = v[flight]
    bm.verts.layers.float_vector.remove(flight)
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()
    group = bpy.data.collections.new("Pilote · référence")
    bpy.context.scene.collection.children.link(group)
    # No 'part' tag. The equipment baker must never include a second body.
    group.objects.link(bpy.data.objects.new(mesh.name, mesh))

    # Rust stores column-major transforms. Change the basis on both sides.
    order = (0, 2, 1, 3)
    return Matrix([[data["head"][4 * j + i] for j in order] for i in order])
