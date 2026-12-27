"""Flight equipment in the runner's bind pose. Metres, facing +Y, Z up."""

from math import cos, sin, tau

import bpy
import bmesh
from mathutils import Vector


def _material(name, rgb, roughness, metallic=0.):
    material = bpy.data.materials.new(name)
    material.diffuse_color = (*rgb, 1.0)
    material.roughness = roughness
    material.metallic = metallic
    return material


def _mesh(part, name, material, vertices, faces):
    data = bpy.data.meshes.new(name)
    data.from_pydata(vertices, [], faces)
    data.materials.append(material)
    # The mirrored fittings and the return around the helmet rim have
    # opposite winding. Resolve each connected shell before triangulation.
    bm = bmesh.new()
    bm.from_mesh(data)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.to_mesh(data)
    bm.free()
    for face in data.polygons:
        face.use_smooth = True
    data.update()
    obj = bpy.data.objects.new(name, data)
    obj["part"] = part
    bpy.context.collection.objects.link(obj)


def _loft(part, name, material, rings, closed=False):
    """Stitch sections in order. Closed paths have no end caps."""
    n = len(rings[0])
    vertices = [v for ring in rings for v in ring]
    faces = []
    for row in range(len(rings) if closed else len(rings) - 1):
        a, b = n * row, n * ((row + 1) % len(rings))
        for i in range(n):
            j = (i + 1) % n
            faces.append((a + i, a + j, b + j, b + i))
    if not closed:
        faces.extend([tuple(reversed(range(n))), tuple(range(len(vertices) - n, len(vertices)))])
    _mesh(part, name, material, vertices, faces)


def _sweep(part, name, material, path, width, depth, axis, closed=False):
    """Oval webbing. The axis sets the broad face across each bend."""
    points = [Vector(p) for p in path]
    rings = []
    for i, p in enumerate(points):
        prev = points[i - 1] if closed or i else p
        following = points[(i + 1) % len(points)] if closed or i + 1 < len(points) else p
        tangent = ((p - prev).normalized() + (following - p).normalized()).normalized()
        normal = tangent.cross(Vector(axis)).normalized()
        lateral = normal.cross(tangent)
        rings.append([p + lateral * (width * .5 * cos(a)) + normal * (depth * .5 * sin(a))
                      for a in (j * tau / 8 for j in range(8))])
    _loft(part, name, material, rings, closed)


def _helmet(mango, rubber, steel):
    # Deep nape and ear coverage, lifting clear of the eyes at the brow.
    n = 28
    sections = [
        # half-width, depth, centre Y, height at nape, brow lift
        (.121, .140, -.007, 1.626, .104),
        (.130, .150, -.007, 1.643, .094),
        (.132, .154, -.006, 1.695, .053),
        (.129, .151, -.006, 1.738, .034),
        (.115, .140, -.006, 1.789, .013),
        (.089, .111, -.006, 1.829, .004),
        (.047, .069, -.009, 1.853, .001),
        (.023, .034, -.009, 1.858, 0.),
    ]

    def section(row, inset=0.):
        w, d, y, z, lift = sections[row]
        ring = []
        for i in range(n):
            a = tau * i / n
            front = max(0., -cos(a))
            ring.append(Vector(((w - inset) * sin(a), y - (d - inset) * cos(a),
                                z + lift * front ** 1.6 - inset * row / (len(sections) - 1))))
        return ring

    # A separate foam liner is visible below the shell and inside the ports.
    liner = [section(i, .010) for i in range(len(sections))]
    liner.insert(0, [p - Vector((0, 0, .013)) for p in liner[0]])
    _loft("helmet", "Helmet • EPS liner", rubber, liner)
    rings = [section(i) for i in range(len(sections))]
    vertices = [v for ring in rings for v in ring]
    inner = len(vertices)
    centre_head = Vector((0, 0, 1.694))
    vertices.extend([v.lerp(centre_head, .047) for v in vertices])
    faces = []
    # Recessed paired exhausts at the back and intake slots over the temples.
    for row in range(len(rings) - 1):
        for i in range(n):
            j = (i + 1) % n
            quad = (row*n + i, row*n + j, (row+1)*n + j, (row+1)*n + i)
            reverse = tuple(inner + k for k in reversed(quad))
            if not ((row == 3 and i in (0, 2, 6, 9, 18, 21, 25, 27)) or
                    (row == 4 and i in (4, 11, 16, 23))):
                faces.extend((quad, reverse))
                continue
            centre = sum((vertices[k] for k in quad), Vector()) * .25
            lip = len(vertices)
            for k in quad:
                vertices.append(centre.lerp(vertices[k], .66))
            for k in quad:
                vertices.append(centre.lerp(vertices[k], .58).lerp(centre_head, .047))
            for k in range(4):
                r = (k + 1) % 4
                faces.append((quad[k], quad[r], lip+r, lip+k))
                faces.append((lip+k, lip+r, lip+4+r, lip+4+k))
                faces.append((inner+quad[r], inner+quad[k], lip+4+k, lip+4+r))
    faces.append(tuple(range(inner - n, inner)))
    faces.append(tuple(reversed(range(2 * inner - n, 2 * inner))))
    for k in range(n):
        j = (k + 1) % n
        faces.append((k, inner + k, inner + j, j))
    _mesh("helmet", "Helmet • vented shell", mango, vertices, faces)
    _sweep("helmet", "Helmet • chin strap", rubber,
           [(-.112, .010, 1.657), (-.093, .037, 1.594), (-.055, .061, 1.549),
            (0., .064, 1.536), (.055, .061, 1.549), (.093, .037, 1.594),
            (.112, .010, 1.657)], .019, .008, (0, 1, 0))
    for side in (-1, 1):
        _sweep("helmet", "Helmet • hinge", steel,
               [(side*x, .010, 1.658) for x in (.119, .133, .136)],
               .023, .023, (0, 1, 0))


def _seat(ink, ocean, mango, gold, steel):
    # The seat board rolls up into the lumbar cushion and narrows above it.
    def pad(name, color, sections):
        rings = []
        for z, width, back, front in sections:
            ring = []
            # Keep the shallow cap curved after millimetre quantization.
            fullness = .18 if width < .1 else .37
            for i in range(20):
                a = tau * i / 20
                # A rounded rectangular cross-section leaves room at the hips.
                x = width * sin(a) * (1. + fullness * cos(a)**2)
                y = .5 * (front + back - (front - back) * cos(a) * (1. + fullness * sin(a)**2))
                ring.append((x, y, z))
            rings.append(ring)
        _loft("harness", name, color, rings)

    pad("Harness • seat and spinal protection", ink, [
        (.753, .146, -.216, .097), (.767, .188, -.263, .192),
        (.802, .214, -.285, .241), (.845, .227, -.299, .263),
        (.874, .226, -.306, .248), (.897, .224, -.309, .196),
        (.924, .218, -.317, -.017), (1.012, .211, -.335, -.064),
        (1.191, .201, -.356, -.101), (1.324, .194, -.354, -.154),
        (1.429, .173, -.328, -.182), (1.466, .134, -.304, -.211),
        (1.474, .099, -.280, -.227),
    ])
    pad("Harness • ripstop rear pocket", ocean, [
        (.882, .111, -.316, -.254), (.918, .156, -.343, -.243),
        (1.028, .179, -.377, -.249), (1.214, .18, -.397, -.248),
        (1.336, .161, -.386, -.269), (1.41, .123, -.349, -.275),
        (1.422, .084, -.332, -.294),
    ])
    # Wrap the chevrons around the convex back pocket.
    curve = [(0., -.403, 1.139), (.043, -.403, 1.153), (.081, -.401, 1.176),
             (.112, -.396, 1.210), (.132, -.388, 1.236), (.148, -.376, 1.266)]
    for name, material, height, thickness in [
        ("Harness • safety panel", mango, 0., .055),
        ("Harness • reflective piping", gold, -.031, .012),
    ]:
        rings = []
        for x, y, z in [(-x, y, z) for x, y, z in curve[:0:-1]] + curve:
            h = z + height
            rings.append([(x, y+dy, h+dz) for dy, dz in
                          [(0., 0.), (0., thickness), (.019, thickness), (.019, 0.)]])
        _loft("harness", name, material, rings)

    zip_path = [(-.153, -.355, 1.307), (-.122, -.378, 1.350),
                (-.076, -.381, 1.372), (0., -.377, 1.381),
                (.076, -.381, 1.372), (.122, -.378, 1.350), (.153, -.355, 1.307)]
    _sweep("harness", "Harness • pocket zipper", ink, zip_path, .015, .014, (0, 0, 1))
    _sweep("harness", "Harness • zip slider", steel, zip_path[1:3],
           .017, .016, (0, 0, 1))
    _sweep("harness", "Harness • zipper pull", gold,
           [(-.101, -.383, 1.362), (-.108, -.397, 1.338), (-.106, -.401, 1.307)],
           .014, .009, (1, 0, 0))
    _sweep("harness", "Harness • reserve handle", mango,
           [(-.206, -.163, .918), (-.246, -.134, .935), (-.25, -.096, .94),
            (-.246, -.008, .945), (-.235, .019, .931), (-.199, .041, .908)],
           .026, .024, (0, 0, 1))


def _rigging(side, ink, ocean, mango, gold, steel):
    hand = "L" if side > 0 else "R"

    def strap(name, material, points, width, depth, axis=(0, 1, 0), loop=False, part="harness"):
        path = [(x * side, y, z) for x, y, z in points]
        _sweep(part, hand + " • " + name, material, path, width, depth, axis, loop)

    lateral = (1, 0, 0)
    # Both load paths meet at the lower rail of the main carabiner.
    strap("seat sling", ocean, [
        (.151, .138, .772), (.207, .138, .792), (.227, .139, .83),
        (.234, .140, .876), (.225, .116, 1.026), (.211, .087, 1.164),
    ], .068, .025)
    strap("lumbar sling", ink, [
        (.157, -.237, .912), (.204, -.215, .949), (.223, -.154, 1.001),
        (.224, -.031, 1.088), (.212, .069, 1.163),
    ], .053, .021, (0, 0, 1))
    strap("lateral adjuster", steel, [
        (.224, -.113, 1.031), (.224, -.080, 1.055),
    ], .066, .028, (0, 0, 1))
    strap("shoulder yoke", ink, [
        (.144, -.281, 1.372), (.142, -.244, 1.448), (.139, -.197, 1.5),
        (.13, -.087, 1.528), (.127, -.021, 1.509), (.116, .077, 1.421),
        (.112, .100, 1.363), (.108, .099, 1.304), (.095, .118, 1.163),
    ], .059, .024, lateral)
    strap("chest webbing", ink, [
        (.209, .075, 1.161), (.183, .122, 1.157), (.103, .134, 1.156),
        (.011, .146, 1.156),
    ], .048, .013, (0, 0, 1))
    strap("chest lock", steel, [
        (.044, .145, 1.156), (.019, .148, 1.156), (.001, .148, 1.156),
    ], .061, .031, (0, 0, 1))
    strap("leg loop", ink, [
        (.201, .148, .847), (.196, .178, .936), (.148, .199, .988),
        (.086, .188, .993), (.035, .159, .961), (.021, .133, .876),
    ], .045, .019)
    strap("leg lock", steel, [
        (.149, .199, .989), (.121, .197, .994),
    ], .056, .031)
    # Offset the gate forward, keeping the handles on the palm side.
    strap("forged carabiner", steel, [
        (.210, .053, 1.161), (.210, .095, 1.161), (.212, .105, 1.174),
        (.223, .109, 1.220), (.225, .098, 1.233), (.225, .061, 1.233),
        (.223, .048, 1.223), (.212, .043, 1.176),
    ], .014, .014, lateral, True, "risers")
    strap("twist lock", mango, [
        (.213, .105, 1.177), (.221, .109, 1.213),
    ], .023, .023, lateral, part="risers")
    # The upper ends coincide with the suspension fan in the wing asset.
    strap("main riser", ink, [
        (.224, .078, 1.228), (.239, .091, 1.320), (.285, .132, 1.630),
        (.310, .150, 1.800),
    ], .042, .021, part="risers")
    strap("split riser", ocean, [
        (.232, .088, 1.279), (.265, .134, 1.456), (.294, .171, 1.674),
        (.310, .150, 1.800),
    ], .024, .014, part="risers")
    strap("bar tack reinforcement", gold, [
        (.225, .079, 1.234), (.236, .090, 1.300),
    ], .049, .029, part="risers")
    strap("quick link sleeve", steel, [
        (.303, .146, 1.769), (.310, .150, 1.800),
    ], .051, .027, part="risers")


def build_kit():
    """Add the kit to the active collection for the shared wing exporter."""
    ink = _material("Graphite • webbing", (.019, .032, .046), .85)
    rubber = _material("Charcoal • EPS", (.009, .013, .019), .78)
    ocean = _material("Atlantic • ripstop", (.015, .118, .177), .64)
    mango = _material("Mango • safety", (.96, .236, .018), .31)
    gold = _material("Amber • binding", (.99, .55, .082), .45)
    steel = _material("Titanium • hardware", (.42, .52, .57), .26, .78)
    _helmet(mango, rubber, steel)
    _seat(ink, ocean, mango, gold, steel)
    for side in (-1, 1):
        _rigging(side, ink, ocean, mango, gold, steel)
