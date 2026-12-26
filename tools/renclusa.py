"""Blender 4.3: generate the editable pilot and bake it for Hérisson.

blender -b --factory-startup --python-exit-code 1 -P tools/renclusa.py
Append -- --save /tmp/pilot.blend to keep the sources. Re-export edits with
blender -b /tmp/pilot.blend --python-exit-code 1 -P tools/renclusa.py -- --bake
"""

import random
import struct
import sys
from math import cos, pi, sin
from pathlib import Path

import bmesh
import bpy
from mathutils import Color, Vector

OUT = Path(__file__).resolve().parents[1] / "crates/pyren3d-viewer/src/blender"
PARTS = ("porch", "window", "bench", "garden", "pack")


def part(name):
    global group
    group = bpy.data.collections.new(name)
    # Space out the editable pieces in the workshop. The collection offset
    # is also Blender's origin when instancing a piece in another scene.
    group.instance_offset.x = {"window": -3, "garden": 3, "bench": -6}.get(name, 0)
    bpy.context.scene.collection.children.link(group)


def material(rgb, surface=0):
    mat = bpy.data.materials.new(rgb)
    mat.diffuse_color = [
        ((v / 255 + 0.055) / 1.055) ** 2.4 for v in bytes.fromhex(rgb)
    ] + [1.0]
    mat["surface"] = surface
    return mat


def mesh(name, bm, mat, center):
    data = bpy.data.meshes.new(name)
    bm.to_mesh(data)
    bm.free()
    data.materials.append(mat)
    obj = bpy.data.objects.new(name, data)
    group.objects.link(obj)
    obj.location = Vector(center) + group.instance_offset
    return obj


def box(name, pos, size, mat):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts[:])
    return mesh(name, bm, mat, pos)


def beam(a, b, width, depth, mat):
    delta = Vector(b) - Vector(a)
    obj = box("Traverse", Vector(a) + delta / 2, (width, depth, delta.length), mat)
    obj.rotation_euler = delta.to_track_quat("Z", "Y").to_euler()


def stone(pos, size, mat):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=1, radius=1)
    for v in bm.verts:
        v.co *= rng.uniform(0.86, 1.12)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts[:])
    obj = mesh("Facettes", bm, mat, pos)
    obj.rotation_euler.z = rng.uniform(-pi, pi)


def inscription(label, pos, width, finish):
    font = bpy.data.curves.new(label, "FONT")
    font.resolution_u = 3
    font.body = label
    font.align_x = font.align_y = "CENTER"
    font.space_character = 1.07
    font.materials.append(finish)
    obj = bpy.data.objects.new(label, font)
    group.objects.link(obj)
    obj.location = Vector(pos) + group.instance_offset
    obj.rotation_euler = (pi / 2, 0, pi)
    bpy.context.view_layer.update()
    obj.scale = (width / obj.dimensions.x,) * 3


def lintel(x, y, z, width, rise, height):
    # Shallow segmental head, cut from one pale stone.
    points = []
    for i in range(9):
        u = (i - 4) / 4
        points.append((u * width / 2, rise * (1 - u**2)))
    bm = bmesh.new()
    sides = []
    for d in (-0.06, 0.06):
        sides.append(
            [
                bm.verts.new((u, d, h + offset))
                for u, h in points
                for offset in (0, height)
            ]
        )
    for side in sides:
        for i in range(0, 16, 2):
            bm.faces.new([side[i], side[i + 1], side[i + 3], side[i + 2]])
    a, b = sides
    for i, j in [(i, i + 2) for i in range(16)] + [(0, 1), (16, 17)]:
        bm.faces.new([a[i], b[i], b[j], a[j]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    mesh("Arc surbaissé", bm, limestone, (x, y, z))


def porch():
    part("porch")
    # Open timber truss over the steps. The doorway sits on the back wall.
    x, y = -4.15, 4.625
    for side in (-1, 1):
        for d in (2.66, 4.63):
            beam((x + side * 1.60, d, 2.48), (x, d, 3.46), 0.125, 0.15, charcoal)
        box("Sablière", (x + side * 1.26, 3.57, 2.58), (0.18, 2.46, 0.15), charcoal)
        box("Jambage", (x + side * 0.674, 2.49, 1.30), (0.20, 0.18, 2.10), granite[1])
        for h in (1.29, 1.88, 2.39):
            box("Traverse", (x + side * 1.27, 3.46, h), (0.21, 1.74, 0.073), charcoal)
        for d in (2.66, 3.46, 4.27):
            box("Montant", (x + side * 1.27, d, 1.85), (0.22, 0.075, 1.16), charcoal)
        box("Vitrage dépoli", (x + side * 1.27, 3.46, 1.85), (0.078, 1.59, 1.15), frost)
    lintel(x, 2.51, 2.30, 1.55, 0.15, 0.21)
    box("Plaque", (x + 0.93, 2.494, 1.72), (0.29, 0.08, 0.33), pine)
    inscription("R", (x + 0.93, 2.545, 1.72), 0.14, ivory)
    box("Panne faîtière", (x, 3.57, 3.432), (0.14, 2.56, 0.15), charcoal)
    box("Poinçon", (x, y, 2.949), (0.129, 0.13, 0.96), charcoal)
    box("Entrait", (x, y, 2.52), (2.56, 0.17, 0.18), charcoal)
    box("Enseigne", (x, y + 0.113, 2.52), (1.69, 0.074, 0.25), cedar)
    inscription("LA RENCLUSA", (x + 0.12, y + 0.158, 2.516), 1.32, ivory)
    inscription("2140", (x - 0.657, y + 0.158, 2.558), 0.245, ivory)
    inscription("mt", (x - 0.692, y + 0.158, 2.466), 0.119, ivory)


def window():
    part("window")
    # Off-white masonry and plain green boards with iron straps.
    box("Appui", (0, 0.077, -0.049), (1.34, 0.22, 0.105), limestone)
    lintel(0, 0.074, 1.303, 1.32, 0.139, 0.18)
    box("Dormant", (0, 0.078, 0.71), (0.059, 0.061, 1.42), frost)
    for side in (-1, 1):
        box("Tableau", (side * 0.587, 0.052, 0.67), (0.135, 0.128, 1.352), limestone)
        pivot = Vector((side * 0.529, 0.135, 0))
        angle = side * 0.88

        def board(name, centre, size, mat, pivot=pivot, angle=angle):
            u, v, h = centre
            offset = Vector(
                (u * cos(angle) - v * sin(angle), u * sin(angle) + v * cos(angle), h)
            )
            obj = box(name, pivot + offset, size, mat)
            obj.rotation_euler.z = angle

        board("Volet", (side * 0.242, 0, 0.697), (0.49, 0.052, 1.389), pine)
        for z in (0.27, 1.08):
            board("Penture", (side * 0.197, 0.04, z), (0.367, 0.033, 0.044), charcoal)


def bench():
    part("bench")
    for j in range(3):
        box("Assise", (0, (j - 1) * 0.154, 0.435), (3.4, 0.145, 0.088), cedar)
    for side in (-1, 1):
        box("Socle", (side * 1.39, 0, 0.183), (0.32, 0.41, 0.41), granite[1])


def garden():
    part("garden")
    # Glacial boulder on the right of the steps and low alpine herbs.
    stone((0, 0, 0.179), (0.979, 0.656, 0.706), granite[1])
    greens = [material(c) for c in ("365741", "59713d", "829456")]
    rose = material("d85276")
    for i in range(7):
        a = i * 2.4
        x, y = 0.94 * cos(a), 0.61 * sin(a)
        stone((x, y, 0.06), (0.266, 0.184, 0.138), rng.choice(granite))
        for j in range(3):
            p = (x + 0.129 * cos(j * 2.1), y + 0.114 * sin(j * 2.1), 0.15 + j * 0.041)
            stone(p, (0.172, 0.107, 0.167), greens[j])
        for j in range(3):
            stone(
                (p[0] + j * 0.048, p[1] - 0.028 * j, 0.361 - j * 0.01),
                (0.04, 0.041, 0.05),
                rose,
            )


def pack():
    part("pack")
    # Rounded horizontal cross sections in the runner's bind pose.
    navy, blue, teal, amber = [
        material(c) for c in ("14243a", "28516c", "179a9f", "ff952e")
    ]
    bm = bmesh.new()
    prev = []
    for z, w, depth, mat in [
        (1.09, 0.076, 0.045, navy),
        (1.13, 0.13, 0.084, navy),
        (1.25, 0.148, 0.111, teal),
        (1.29, 0.15, 0.113, navy),
        (1.403, 0.143, 0.098, blue),
        (1.467, 0.121, 0.078, teal),
        (1.508, 0.079, 0.04, navy),
    ]:
        row = [
            bm.verts.new((w * cos(i * pi / 6), -0.16 + depth * sin(i * pi / 6), z))
            for i in range(12)
        ]
        if not prev:
            bm.faces.new(row[::-1])
        else:
            for i in range(12):
                bm.faces.new(
                    (prev[i - 1], prev[i], row[i], row[i - 1])
                ).material_index = [
                    navy,
                    blue,
                    teal,
                ].index(
                    mat
                )
        prev = row
    bm.faces.new(row)
    obj = mesh("Gilet", bm, navy, (0, 0, 0))
    obj.data.materials.append(blue)
    obj.data.materials.append(teal)
    for s in (-1, 1):
        beam((s * 0.112, -0.221, 1.403), (s * 0.097, -0.245, 1.248), 0.017, 0.013, navy)
        beam(
            (s * 0.082, -0.247, 1.414), (s * 0.048, -0.263, 1.354), 0.011, 0.008, ivory
        )
        beam((s * 0.078, -0.257, 1.29), (-s * 0.071, -0.249, 1.155), 0.006, 0.006, navy)
        box("Attache", (s * 0.078, -0.257, 1.29), (0.022, 0.014, 0.024), amber)
        beam((s * 0.034, -0.267, 1.324), (0, -0.268, 1.357), 0.009, 0.008, amber)
    box("Passant", (0, -0.192, 1.509), (0.067, 0.018, 0.019), amber)


def bake(collection, write=True):
    # Indexed millimetres, then triangle indices, sRGB and shader surface.
    deps = bpy.context.evaluated_depsgraph_get()
    vertices = {}
    faces = bytearray()
    for obj in collection.all_objects:
        evaluated = obj.evaluated_get(deps)
        data = evaluated.to_mesh()
        data.calc_loop_triangles()
        for tri in data.loop_triangles:
            mat = data.materials[tri.material_index]
            rgb = [
                round(255 * v)
                for v in Color(mat.diffuse_color[:3]).from_scene_linear_to_srgb()[:3]
            ]
            indices = []
            points = []
            for i in tri.vertices:
                p = (
                    evaluated.matrix_world @ data.vertices[i].co
                    - collection.instance_offset
                )
                key = tuple(round(v * 1000) for v in (p.x, p.z, p.y))
                points.append(Vector(key))
                indices.append(vertices.setdefault(key, len(vertices)))
            # The Y/Z swap changes handedness.
            a, b, c = indices
            # Quantisation may collapse tiny triangles in the lettering.
            if (points[1] - points[0]).cross(points[2] - points[0]).length_squared > 0:
                faces.extend(struct.pack("<3H4B", a, c, b, *rgb, mat["surface"]))
        evaluated.to_mesh_clear()
    path = OUT / (collection.name + ".mesh")
    packed = (
        struct.pack("<H", len(vertices))
        + b"".join(struct.pack("<3h", *v) for v in vertices)
        + faces
    )
    if write and (not path.exists() or path.read_bytes() != packed):
        path.write_bytes(packed)
    print(path.name, len(vertices), "vertices,", len(faces) // 10, "triangles")
    return packed


if __name__ == "__main__":
    args = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    if "--bake" not in args:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        rng = random.Random(220270171)
        granite = [material(c, 1) for c in ("837c73", "c6b59e", "99948a")]
        cedar, pine, charcoal = [material(c, 3) for c in ("956942", "17532f", "302929")]
        ivory, frost, limestone = (
            material("fff5d5"),
            material("b2b1aa"),
            material("e2d7bf"),
        )
        porch()
        window()
        bench()
        garden()
        pack()
        bpy.context.view_layer.update()
    if "--bake" in args:
        # A presentation scene may contain instances of the source collections.
        bpy.context.window.scene = next(
            scene
            for scene in bpy.data.scenes
            if all(name in scene.collection.children for name in PARTS)
        )
    for name in PARTS:
        bake(bpy.data.collections[name])
    if "--save" in args:
        bpy.ops.wm.save_as_mainfile(filepath=args[args.index("--save") + 1])
