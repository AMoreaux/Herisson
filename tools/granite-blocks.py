"""Bake three fractured granite blocks for the cinematic instancing pass.

blender -b --factory-startup --python-exit-code 1 -P tools/granite-blocks.py
"""
from itertools import combinations
from math import cos, sin, tau
from pathlib import Path
from random import Random
from struct import pack

import bmesh
from mathutils import Matrix, Vector

OUT = Path(__file__).resolve().parents[1] / "crates/pyren3d-viewer/src/granite"
OUT.mkdir(exist_ok=True)


def granite(index):
    rng = Random(410 + index)
    # Intersect joint planes with a tilted cap and a buried underside.
    planes = [(Vector((0.16, -0.07, 1)), 0.35), (Vector((0, 0, -1)), 0.31)]
    for i in range(8):
        angle = tau * i / 8 + rng.uniform(-0.2, 0.2)
        x, y = cos(angle), sin(angle)
        planes.append((Vector((x, y, rng.uniform(-0.33, 0.35))), rng.uniform(0.35, 0.51)))
        if rng.random() < 0.8:
            planes.append((Vector((x, y, rng.uniform(0.7, 1.6))), rng.uniform(0.48, 0.67)))

    mesh = bmesh.new()
    for triple in combinations(planes, 3):
        normals, distances = zip(*triple)
        matrix = Matrix(normals)
        if abs(matrix.determinant()) < 1e-5:
            continue
        point = matrix.inverted() @ Vector(distances)
        if all(n.dot(point) <= d + 1e-5 for n, d in planes):
            mesh.verts.new(point)
    bmesh.ops.convex_hull(mesh, input=list(mesh.verts))
    mesh.normal_update()
    bmesh.ops.dissolve_limit(mesh, angle_limit=0.01, verts=list(mesh.verts), edges=list(mesh.edges))
    # Small worn edges interrupt the otherwise sharp joints.
    bmesh.ops.bevel(mesh, geom=list(mesh.edges), offset=0.014, segments=1,
                    clamp_overlap=True, affect='EDGES')
    bmesh.ops.remove_doubles(mesh, verts=list(mesh.verts), dist=0.0003)
    bmesh.ops.triangulate(mesh, faces=list(mesh.faces))
    mesh.normal_update()
    assert all(e.is_manifold for e in mesh.edges)
    data = bytearray()
    for face in mesh.faces:
        # Blender Z up to viewer Y up. Preserve winding and flat normals.
        for point in [face.normal, *(v.co for v in face.verts)]:
            data.extend(pack('<3h', *(round(v * 32767) for v in (point.x, point.z, -point.y))))
    assert 20 < len(mesh.faces) <= 320, len(mesh.faces)
    print(index, len(mesh.faces))
    mesh.free()
    return data


for variant in range(3):
    (OUT / f'{variant}.bin').write_bytes(granite(variant))
