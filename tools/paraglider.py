"""Model, edit and bake the Maladeta paraglider in Blender. See docs/sports-montagne.md."""
import argparse
from math import cos, exp, pi, sin, sqrt
from pathlib import Path
import struct
import sys

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

ROOT = Path(__file__).resolve().parents[1]
ASSET = ROOT / "crates/pyren3d-viewer/src/blender/paraglider.mesh"
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT / "tools"))
from paraglider_kit import build_kit
from paraglider_ribs import add_ribs

CELLS = 44
DIV = 5
# Scene coordinates are metres, X across, Y forward, Z up.
PARTS = ("helmet", "harness", "risers", "canopy", "reserve")
THREADS = ("lines", "reserve_lines")


def material(name, rgb):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = (*rgb, 1)
    mat.roughness = 0.68
    return mat


def palette():
    global MANGO, FIRE, CORAL, SNOW, LAGOON, NAVY, VENT, CORD, BRAKE, SCARLET
    MANGO = material("Miel", (1.0, .455, .013))
    FIRE = material("Mandarine", (1.0, .152, .009))
    CORAL = material("Vermillon", (.85, .042, .014))
    SNOW = material("Ivoire", (.97, .94, .81))
    LAGOON = material("Lagon", (.014, .47, .52))
    NAVY = material("Encre", (.008, .041, .082))
    VENT = material("Prise d’air", (.042, .013, .008))
    CORD = material("Suspente", (.15, .175, .18))
    BRAKE = material("Frein", (.74, .053, .012))
    SCARLET = material("Secours", (.92, .012, .014))


def fabric(name, part, points, faces, shades, seams):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(points, [], faces, shade_flat=False)
    for mat in dict.fromkeys(shades):
        mesh.materials.append(mat)
    for face, mat in zip(mesh.polygons, shades, strict=True):
        face.material_index = mesh.materials.find(mat.name)
    # Darkening at stitched seams and at the back wall of each inlet.
    attr = mesh.attributes.new("occlusion", "FLOAT", "POINT")
    attr.data.foreach_set("value", seams)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    obj["part"] = part
    bpy.context.collection.objects.link(obj)


def lines(name, part, mat, radius=.0011):
    curve = bpy.data.curves.new(name, "CURVE")
    curve.dimensions = "3D"
    curve.bevel_depth = radius
    curve.bevel_resolution = 0
    curve.materials.append(mat)
    obj = bpy.data.objects.new(name, curve)
    obj["part"] = part
    bpy.context.collection.objects.link(obj)

    def connect(start, end):
        spline = curve.splines.new("POLY")
        spline.points.add(1)
        spline.points[0].co = (*start, 1)
        spline.points[1].co = (*end, 1)
    return connect


def section(u, t, h, billow=0):
    """Arc-length stations. Offset the two skins along the local rib, not vertical."""
    x = 5.25 * sin(1.13 * u) / sin(1.13)
    a = u * u
    chord = 2.95 * sqrt(1 - .963 * a)
    dx = 5.25 * 1.13 * cos(1.13 * u) / sin(1.13)
    dz = -3.48 * u - 4.26 * u**5
    normal = Vector((-dz, 0, dx)).normalized()
    y = .095 - .90 * a + chord * (.45 - t)
    z = 8.67 - 1.74 * a - .71 * a**3 + chord * (.048 * t)
    return Vector((x, y, z)) + normal * (chord * h + billow)


def profile(u):
    # The ivory lightning and the petrol panel sweep forward out of the
    # trailing edge. Follow the actual camber as the sailcloth panels curve.
    sweep = abs(u)**2.4
    stripe = .85 - .60 * sweep
    back = stripe + .09 + .12 * sweep
    heel = .966 - .125 * sweep
    def top(t):
        return .136 * sin(pi * t**.57) * (1 - .42 * t)
    def bottom(t):
        return -.043 * (1 - t)**2 + .009 * sin(2 * pi * t) * (1 - t)
    # Each entry gives the profile point and fabric from it to the next point.
    tip = abs(u) >= .90
    paint = NAVY if tip else FIRE
    ribbon = LAGOON if abs(u) > .84 else SNOW
    rear = NAVY if abs(u) > .55 else CORAL
    edge = MANGO if tip else CORAL
    upper = [(.012, -.006, MANGO), (0., .013, MANGO), (.006, .037, MANGO),
             (.025, .060, MANGO), (.061, .082, MANGO), (.115, .101, paint)]
    lower = [(.115, -.033, MANGO), (.062, -.042, VENT), (.14, -.008, VENT),
             (.12, .030, VENT)]
    panels = [(.115 + (stripe - .115) * a, paint) for a in (.22, .48, .74)]
    panels += [(stripe, ribbon), (back, rear), ((back+heel)/2, rear), (heel, edge)]
    return (upper + [(t, top(t), mat) for t, mat in panels]
            + [(1., 0., edge)]
            + [(t, bottom(t), prev) for (t, _), prev in zip(
                reversed(panels), reversed([paint] + [mat for _, mat in panels[:-1]]))]
            + lower)


def wing():
    verts, faces, mats, ao = [], [], [], []
    count = len(profile(0))
    def add(face, mat):
        faces.append(face)
        mats.append(mat)
    for cell in range(CELLS):
        center = 2 * (cell + .5) / CELLS - 1
        colors = [v[2] for v in profile(center)]
        for col in range(DIV + 1):
            u = 2 * (cell + col / DIV) / CELLS - 1
            base = len(verts)
            # Duplicate rib vertices between cells for a crisp stitched crease.
            fullness = sin(pi * col / DIV)**.70
            for j, (t, h, _) in enumerate(profile(u)):
                internal = j >= count - 2
                upper = j < 13
                billow = (.042 if upper else -.032) * fullness * (1-u**4 * .76)
                billow *= min(1., (1-t)*6) * (.44 + .56 * min(1., t*9))
                p = section(u, t, h, billow if not internal else 0)
                # Round the nose of each intake and pucker the trailing hem.
                p.y += fullness * (.016 * exp(-24*t) - .013 * t**12) * (1-u*u)
                verts.append(p)
                ao.append(.32 if internal else .72 + .28 * fullness)
                if col:
                    a, b = base + j, base + (j + 1) % count
                    closed = abs(center) > .91 and j >= count - 3
                    add((a-count, b-count, b, a), NAVY if closed else colors[j])
            if abs(u) == 1:
                add(tuple(range(base, base+count))[::1 if u < 0 else -1], NAVY)
            if col == 0:
                # Separator between adjacent rectangular cell mouths.
                add((base, base+count-1, base+count-2, base+count-3), CORAL)
    fabric("Voile • 44 caissons", "canopy", verts, faces, mats, ao)


def rigging():
    # Keep controls separate from the A/B/C rows. Cascades converge in
    # stages, with each upper line ending on a stitched rib of the lower skin.
    fore = lines("A • Avant", "lines", CORAL)
    rear = lines("B et C • Arrière", "lines", CORD)
    brake = lines("Commandes", "lines", BRAKE)
    for side in (-1, 1):
        for row, connect in enumerate([fore, rear, rear, brake]):
            foot = Vector((.31 * side, .15, 1.8))

            def point(rib):
                u = side * 2 * rib / CELLS
                t, h, _ = profile(u)[[21, 19, 17, 13][row]]
                return section(u, t, h)

            for ribs in ((1, 3, 5, 7), (9, 11, 13, 15), (17, 18, 19, 21)):
                if row == 3 and ribs[0] == 1:
                    continue
                anchors = [point(i) for i in ribs]
                fork = foot.lerp(sum(anchors, Vector()) / 4, .48 if row == 3 else .57)
                connect(foot, fork)
                for a, b in (anchors[:2], anchors[2:]):
                    branch = fork.lerp((a + b) / 2, .53)
                    connect(fork, branch)
                    connect(branch, a)
                    connect(branch, b)


def rescue():
    verts, faces, mats, ao = [], [], [], []
    connect = lines("Faisceau du secours", "reserve_lines", CORD)
    # Pulled-down apex, vent and alternating panels on a round reserve.
    profile_r = [(.24, 8.47), (.66, 8.78), (1.26, 8.93), (1.93, 8.79),
                 (2.47, 8.48), (2.90, 8.02), (3.12, 7.47), (3.15, 6.99), (3.12, 6.86)]
    for gore in range(18):
        for col in range(6):
            theta = 2 * pi * (gore + col / 5) / 18
            bulge = sin(pi * col / 5)
            for j, (r, z) in enumerate(profile_r):
                radius = r * (1 + .043 * bulge)
                p = Vector((sin(theta)*radius, .15 + cos(theta)*radius, z + .099*bulge))
                i = len(verts)
                verts.append(p)
                ao.append(.68 + .32 * bulge)
                if j and col:
                    n = len(profile_r)
                    faces.append((i-n-1, i-1, i, i-n))
                    mats.append(SCARLET if j in (1, 8) or gore % 3 == 0 else SNOW)
            if not col:
                connect((.31 if p.x >= 0 else -.31, .15, 1.8), p)
    fabric("Secours • 18 fuseaux", "reserve", verts, faces, mats, ao)


def finish_materials():
    # Fractions of the diffuse lobe transmitted through one layer of cloth.
    transmission = {MANGO: .44, FIRE: .42, CORAL: .32, SNOW: .54, LAGOON: .33,
                    NAVY: .16, SCARLET: .38, VENT: .05}
    for mat in bpy.data.materials:
        tree = mat.node_tree
        bsdf = tree.nodes["Principled BSDF"]
        bsdf.inputs["Base Color"].default_value = mat.diffuse_color
        bsdf.inputs["Roughness"].default_value = mat.roughness
        bsdf.inputs["Metallic"].default_value = mat.metallic
        if mat not in transmission:
            if mat.roughness > .55:
                bsdf.inputs["Sheen Weight"].default_value = .18
            continue
        bsdf.inputs["Sheen Weight"].default_value = .16
        bsdf.inputs["Roughness"].default_value = .54
        # The same albedo, stitched shadows and diffuse transmission are
        # exported for the game. The lights themselves stay in the studio.
        tint = tree.nodes.new("ShaderNodeRGB")
        tint.name = tint.label = "Teinte"
        tint.outputs[0].default_value = mat.diffuse_color
        tint.location = (-940, 350)
        seam = tree.nodes.new("ShaderNodeAttribute")
        seam.attribute_name = "occlusion"
        seam.location = (-940, 70)
        color = tree.nodes.new("ShaderNodeMixRGB")
        color.blend_type = 'MULTIPLY'
        color.inputs[0].default_value = 1.
        color.location = (-675, 320)
        tree.links.new(tint.outputs[0], color.inputs[1])
        tree.links.new(seam.outputs["Fac"], color.inputs[2])
        tree.links.new(color.outputs[0], bsdf.inputs["Base Color"])
        back = tree.nodes.new("ShaderNodeBsdfTranslucent")
        back.location = (-490, 780)
        tree.links.new(color.outputs[0], back.inputs["Color"])
        # A directional component can cross a port without scattering
        # twice. Purely diffuse transmission erases the projected cutouts.
        direct = tree.nodes.new("ShaderNodeBsdfTransparent")
        direct.location = (-490, 600)
        tree.links.new(color.outputs[0], direct.inputs["Color"])
        transmitted = tree.nodes.new("ShaderNodeMixShader")
        transmitted.location = (-150, 645)
        transmitted.inputs[0].default_value = .32
        tree.links.new(back.outputs[0], transmitted.inputs[1])
        tree.links.new(direct.outputs[0], transmitted.inputs[2])
        mix = tree.nodes.new("ShaderNodeMixShader")
        mix.name = mix.label = "Transmission"
        mix.location = (190, 450)
        mix.inputs[0].default_value = transmission[mat]
        tree.links.new(bsdf.outputs[0], mix.inputs[1])
        tree.links.new(transmitted.outputs[0], mix.inputs[2])
        output = tree.nodes["Material Output"]
        output.location = (440, 450)
        tree.links.new(mix.outputs[0], output.inputs["Surface"])


def lighting(scene, target):
    # A low warm sun, cool sky and diffuse ground reflection. No emission
    # on the model, so rotating a light also moves the highlights.
    scene.world = bpy.data.worlds.new("Ciel du massif")
    tree = scene.world.node_tree
    sky = tree.nodes["Background"]
    sky.inputs["Strength"].default_value = .72
    coords = tree.nodes.new("ShaderNodeTexCoord")
    coords.location = (-950, 300)
    separate = tree.nodes.new("ShaderNodeSeparateXYZ")
    separate.location = (-750, 300)
    altitude = tree.nodes.new("ShaderNodeMapRange")
    altitude.location = (-560, 300)
    altitude.inputs["From Min"].default_value = .72
    altitude.inputs["From Max"].default_value = -.30
    ramp = tree.nodes.new("ShaderNodeValToRGB")
    ramp.location = (-340, 300)
    gradient = ramp.color_ramp
    gradient.interpolation = 'EASE'
    gradient.elements[0].color = (.048, .18, .44, 1)
    gradient.elements[1].color = (.19, .23, .265, 1)
    gradient.elements.new(.62).color = (.44, .69, 1.0, 1)
    gradient.elements.new(.71).color = (1.3, .92, .63, 1)
    tree.links.new(coords.outputs["Generated"], separate.inputs[0])
    tree.links.new(separate.outputs["Z"], altitude.inputs["Value"])
    tree.links.new(altitude.outputs[0], ramp.inputs[0])
    tree.links.new(ramp.outputs[0], sky.inputs["Color"])
    for name, kind, pos, aim, power, size, tint in [
        ("Soleil", "SUN", (-9, -5, 12), target, 4.1, .055, (1., .78, .54)),
        ("Ciel diffus", "AREA", (5, 4, 6), Vector((0, 0, 1.4)), 920, 5, (.71, .86, 1.)),
        ("Reflet du sol", "AREA", (-2, 4, .3), Vector((0, 0, 1.3)), 86, 4, (1., .79, .61)),
    ]:
        bpy.ops.object.light_add(type=kind, location=pos)
        light = bpy.context.object
        light.name = name
        light.rotation_euler = (aim - light.location).to_track_quat("-Z", "Y").to_euler()
        light.data.energy = power
        if kind == "SUN":
            light.data.angle = size
        else:
            light.data.size = size
        light.data.color = tint


def studio(pilot):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    palette()
    wing()
    rigging()
    rescue()
    build_kit()
    for title, parts in (("01 • Voile", ("canopy", "lines")), ("02 • Sellette", ("harness", "risers")),
                         ("03 • Casque", ("helmet",)), ("04 • Secours", ("reserve", "reserve_lines"))):
        collection = bpy.data.collections.new(title)
        scene.collection.children.link(collection)
        for obj in list(scene.collection.objects):
            if obj.get("part") in parts:
                collection.objects.link(obj)
                scene.collection.objects.unlink(obj)
        if "reserve" in parts:
            collection.hide_render = True
            bpy.context.view_layer.layer_collection.children[title].hide_viewport = True

    finish_materials()
    add_ribs(CELLS, profile, section)
    if pilot:
        from paraglider_pilot import add_pilot
        head = bpy.data.objects.new("Pose de la tête", None)
        scene.collection.objects.link(head)
        head["preview_pose"] = True
        head.matrix_world = add_pilot(pilot)
        for obj in bpy.data.collections["03 • Casque"].objects:
            obj.parent = head

    target = Vector((0, 0, 4.72))
    lighting(scene, target)
    bpy.ops.object.camera_add(location=(-.025, -.072, 1.65))
    underside = bpy.context.object
    underside.name = "Sous la voile"
    underside.data.clip_start = .215  # Clear the reference head and helmet.
    underside.rotation_euler = (pi, 0, pi)
    underside.data.lens = 14
    if pilot:
        bpy.ops.object.camera_add(location=(-1.4, 4.2, 1.43))
        portrait = bpy.context.object
        portrait.name = "Pilote"
        portrait.rotation_euler = (Vector((0, .02, 1.14)) - portrait.location).to_track_quat("-Z", "Y").to_euler()
        portrait.data.lens = 61
    bpy.ops.object.camera_add(location=(7.8, 19.2, 2.45))
    camera = bpy.context.object
    camera.rotation_euler = (target - camera.location).to_track_quat("-Z", "Y").to_euler()
    camera.data.lens = 60
    camera.name = "Ensemble"
    scene.camera = camera
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 32
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene.render.resolution_x = 1440
    scene.render.resolution_y = 1200
    scene.render.resolution_percentage = 100
    bpy.ops.object.select_all(action="DESELECT")
    for area in bpy.context.screen.areas:
        if area.type == "VIEW_3D":
            view = area.spaces.active
            view.region_3d.view_location = target
            view.region_3d.view_distance = 15
            view.region_3d.view_rotation = camera.rotation_euler.to_quaternion()
            view.overlay.show_extras = False
            view.shading.color_type = "MATERIAL"


def millimetres(point):
    return tuple(round(point[i] * 1000) for i in (0, 2, 1))


def swatch(mat, shade=1):
    nodes = mat.node_tree.nodes
    rgb = (nodes["Teinte"].outputs[0] if "Teinte" in nodes else
           nodes["Principled BSDF"].inputs["Base Color"]).default_value
    return tuple(round(255 * min(1., max(0., ch * shade))**.5) for ch in rgb[:3])


def finish(mat):
    nodes = mat.node_tree.nodes
    surface = nodes["Principled BSDF"].inputs
    through = nodes["Transmission"].inputs[0].default_value if "Transmission" in nodes else 0.
    # Three spare joint indices on rigid parts. Keep all below JOINTS (64).
    return tuple(round(63 * v) for v in (surface["Roughness"].default_value,
                                         surface["Metallic"].default_value, through))


def bind_matrix(obj):
    # The in-game helmet is attached to the animated head at runtime.
    return obj.matrix_basis if obj.parent and obj.parent.get("preview_pose") else obj.matrix_world


def contact_shadows(objects):
    """Only nearby fittings in the same rigid assembly can bake a permanent shadow."""
    points, faces, normals = [], [], []
    for obj in objects:
        matrix = bind_matrix(obj)
        rotation = matrix.to_3x3().inverted().transposed()
        offset = len(points)
        faces.extend([offset + i for i in f.vertices] for f in obj.data.polygons)
        for v in obj.data.vertices:
            points.append(matrix @ v.co)
            normals.append((rotation @ v.normal).normalized())
    tree = BVHTree.FromPolygons(points, faces)
    # Cosine-weighted hemisphere, fixed sample pattern for identical exports.
    samples, radius = 32, .095
    rays = []
    for i in range(samples):
        r = sqrt((i + .5) / samples)
        a = i * pi * (3 - sqrt(5))
        rays.append((r * cos(a), r * sin(a), sqrt(1 - r*r)))
    for p, n in zip(points, normals, strict=True):
        tangent = n.orthogonal().normalized()
        bitangent = n.cross(tangent)
        start = p + .001 * n
        blocked = 0.
        for x, y, z in rays:
            distance = tree.ray_cast(start, x*tangent + y*bitangent + z*n, radius)[3]
            if distance is not None:
                blocked += 1 - distance / radius
        yield 1 - .6 * blocked / samples


def panels(objects):
    vertices, faces = {}, []
    shadows = contact_shadows(objects) if objects[0]["part"] in ("helmet", "harness", "risers") else None
    for obj in objects:
        mesh = obj.data
        matrix = bind_matrix(obj)
        finishes = [finish(mat) for mat in mesh.materials]
        normals = matrix.to_3x3().inverted().transposed()
        dark = mesh.attributes.get("occlusion")
        shades = [next(shadows) if shadows else 1. for _ in mesh.vertices]
        if dark:
            shades = [shade * a.value for shade, a in zip(shades, dark.data, strict=True)]
        mesh.calc_loop_triangles()
        for tri in mesh.loop_triangles:
            face = []
            for index in reversed(tri.vertices):
                v = mesh.vertices[index]
                pos = millimetres(matrix @ v.co)
                n = (normals @ v.normal).normalized()
                material = mesh.materials[tri.material_index]
                rgb = swatch(material, shades[index])
                key = (*pos, *(round(n[i]*127) for i in (0, 2, 1)), *rgb, *finishes[tri.material_index])
                face.append(vertices.setdefault(key, len(vertices)))
            faces.append(face)
    if not faces:
        raise ValueError("Missing surface")
    print(objects[0]["part"], len(vertices), "vertices", len(faces), "triangles")
    return (struct.pack("<HH", len(vertices), len(faces))
            + b"".join(struct.pack("<3h3b6B", *v) for v in vertices)
            + b"".join(struct.pack("<3H", *f) for f in faces))


def threads(objects):
    segments = []
    for obj in objects:
        rgb = swatch(obj.data.materials[0])
        for spline in obj.data.splines:
            points = [millimetres(obj.matrix_world @ p.co.xyz) for p in spline.points]
            for a, b in zip(points, points[1:]):
                segments.append(struct.pack("<6h3B", *a, *b, *rgb))
    if not segments:
        raise ValueError("Missing rigging")
    return struct.pack("<H", len(segments)) + b"".join(segments)


def bake(path):
    def group(part):
        return sorted((o for o in bpy.context.scene.objects if o.get("part") == part), key=lambda o: o.name)
    data = b"".join(panels(group(part)) for part in PARTS)
    data += b"".join(threads(group(part)) for part in THREADS)
    path.write_bytes(data)
    print(path, len(data), "bytes")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--save", type=Path)
    parser.add_argument("--pilot", type=Path, help="Posed figure from export_blender_pilot")
    parser.add_argument("--bake", action="store_true", help="Export the open Blender scene instead of rebuilding")
    parser.add_argument("--output", type=Path, default=ASSET)
    args = parser.parse_args(sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else [])
    if not args.bake:
        studio(args.pilot)
    if args.save:
        bpy.context.preferences.filepaths.save_version = 0
        bpy.ops.wm.save_as_mainfile(filepath=str(args.save.resolve()), compress=True)
    bake(args.output)
