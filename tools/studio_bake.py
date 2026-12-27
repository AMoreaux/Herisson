"""Bake removable layers independently so hiding a pocket leaves no phantom shadow."""

import json
from math import cos, sin, sqrt
from pathlib import Path
from struct import pack

import bpy
from mathutils.bvhtree import BVHTree

OUT = Path(__file__).resolve().parents[1] / "crates/pyren3d-viewer/assets/adventure-studio.bin"


def corners(collection, graph, palette):
    verts, indices, lookup = [], [], {}
    for obj in sorted(collection.objects, key=lambda ob: ob.name):
        if obj.type != "MESH":
            continue
        model = obj.evaluated_get(graph)
        data = model.data
        matrix = model.matrix_world
        normals = matrix.to_3x3().inverted().transposed()
        data.calc_loop_triangles()
        for triangle in data.loop_triangles:
            mat = data.materials[triangle.material_index]
            tint = mat.node_tree.nodes.get("Principled BSDF").inputs["Base Color"].default_value
            rgb = srgb_hex(tint)
            color = (mat.get("role", ""), rgb)
            mid = palette.setdefault(color, len(palette))
            for loop in triangle.loops:
                vertex = data.vertices[data.loops[loop].vertex_index]
                normal = (normals @ data.corner_normals[loop].vector).normalized()
                key = (obj.name, vertex.index, mid, normal.to_tuple(4))
                if key not in lookup:
                    lookup[key] = len(verts)
                    verts.append((matrix @ vertex.co, normal, mid))
                indices.append(lookup[key])
    return verts, indices


def srgb_hex(tint):
    def srgb(v):
        return 12.92*v if v <= .0031308 else 1.055*v**(1/2.4)-.055
    return "".join(f"{round(255 * min(1, max(0, srgb(v)))):02x}" for v in tint[:3])


def visibility(vertices, indices):
    """Cosine-weighted hemisphere, biased away from each surface, 6 cm radius."""
    tree = BVHTree.FromPolygons([v[0] for v in vertices],
                                list(zip(*[iter(indices)]*3)), all_triangles=True)
    rays = []
    for i in range(24):
        r = sqrt((i+.5)/24)
        rays.append((r*cos(2.39996*i), r*sin(2.39996*i), sqrt(1-r*r)))
    for co, n, _ in vertices:
        t = n.orthogonal().normalized()
        b = n.cross(t)
        start = co + .00045*n
        shade = 0
        for x, y, z in rays:
            distance = tree.ray_cast(start, t*x+b*y+n*z, .06)[3]
            if distance is not None:
                shade += 1 - distance/.06
        yield round(255*(1 - shade/len(rays)))


def bake():
    required = {"body", "head", "jacket", "shorts", "shoes", "pack", "load", "belt"}
    if required.difference(bpy.data.collections.keys()):
        raise ValueError("A complete dressing room scene is required for export")
    write_layers(OUT)


def write_layers(out, recipes=None):
    """Keep the original AVS1 header for the runner. Gear adds a recipe table."""
    for group in bpy.data.collections:
        group.hide_viewport = False
    bpy.context.view_layer.update()
    graph = bpy.context.evaluated_depsgraph_get()
    body = bytearray()
    palette, groups = {}, {}
    keep = {name for spec in recipes.values() for name in spec["parts"]} if recipes else None
    for group in sorted(bpy.data.collections, key=lambda g: g.name):
        if keep is not None and group.name not in keep:
            continue
        vertices, indices = corners(group, graph, palette)
        if not vertices:
            continue
        print(group.name, len(vertices), "vertices,", len(indices)//3, "triangles", flush=True)
        groups[group.name] = (len(vertices), len(indices))
        # One unit is 1/16000 m. Preserve the edge of a zipper at arm's length.
        for ((x,y,z), (nx,ny,nz), mat), ao in zip(vertices, visibility(vertices, indices)):
            body.extend(pack("<3h3bBH", round(x*16000), round(z*16000), round(-y*16000),
                             round(nx*127), round(nz*127), round(-ny*127), ao, mat))
        body.extend(pack("<%dH" % len(indices), *indices))
    tables = [groups, list(palette)]
    if recipes:
        for key, spec in recipes.items():
            if not spec["parts"] or set(spec["parts"]).difference(groups):
                raise ValueError(f"{key} references a missing collection")
        tables.append(recipes)
    header = json.dumps(tables, separators=(",", ":")).encode()
    header += b" " * (-len(header) % 4)
    out.write_bytes(pack("<4sI", b"AVS1", len(header)) + header + body)
    print("Baked", out.name, out.stat().st_size, "bytes")
