"""Internal cloth for the Cycles model. The real-time shader traces the same ribs."""
from math import cos, sin, tau

import bpy
from mathutils import Vector
from mathutils.geometry import delaunay_2d_cdt


def _cloth():
    mat = bpy.data.materials.new("Ivoire · nervures")
    mat.diffuse_color = (.96, .91, .78, 1.)
    tree = mat.node_tree
    front = tree.nodes["Principled BSDF"]
    front.inputs["Base Color"].default_value = mat.diffuse_color
    front.inputs["Roughness"].default_value = .54
    front.inputs["Sheen Weight"].default_value = .16
    back = tree.nodes.new("ShaderNodeBsdfTranslucent")
    back.inputs["Color"].default_value = mat.diffuse_color
    back.location = (-120, 480)
    mix = tree.nodes.new("ShaderNodeMixShader")
    mix.inputs[0].default_value = .52
    mix.location = (210, 390)
    output = tree.nodes["Material Output"]
    output.location = (465, 390)
    tree.links.new(front.outputs[0], mix.inputs[1])
    tree.links.new(back.outputs[0], mix.inputs[2])
    tree.links.new(mix.outputs[0], output.inputs["Surface"])
    return mat


def _height(skin, t):
    for (a, h), (b, k) in zip(skin, skin[1:]):
        if a <= t <= b:
            return h + (k - h) * (t - a) / (b - a)
    raise ValueError(f"Outside the rib profile at {t}")


def _rib(profile):
    # Work in chord coordinates. Keep the two skins' original knots so
    # every outside edge exactly matches its sewn seam, including the heel.
    outline = [(t, h) for t, h, _ in profile]
    front, rear = [i for i, (t, _) in enumerate(outline) if t == .115]
    tip = outline.index((1., 0.))
    upper = outline[front:tip + 1]
    lower = outline[tip:rear + 1][::-1]
    # The inlet already has a separator. Recess the front edge around it.
    lip, deep, high = outline[-3:]
    points = lower + upper[-2::-1] + [
        (.115, _height([outline[0], high], .115)), high, deep,
        (.115, _height([lip, deep], .115)),
    ]
    loops = [list(range(len(points)))]
    for center, radius in [(.245, .060), (.475, .065), (.705, .050)]:
        start = len(points)
        for i in range(48):
            angle = tau * i / 48
            t = center + radius * cos(angle)
            low, high = _height(lower, t), _height(upper, t)
            points.append((t, low + (high - low) * (.5 + .285 * sin(angle))))
        loops.append(list(range(start, len(points))))

    # Triangles inside a port belong to both the outer contour and the
    # port. Keep only the outer contour's own faces, in original coordinates.
    _, _, triangles, sources, _, owners = delaunay_2d_cdt(
        list(map(Vector, points)), [], loops, 1, 1e-7,
    )
    faces = [tuple(sources[v][0] for v in tri)
             for tri, owner in zip(triangles, owners, strict=True) if owner == [0]]
    return points, faces


def add_ribs(cells, profile, section):
    """Sew one internal wall per adjacent pair of cells, without a game part tag."""
    cloth = _cloth()
    group = bpy.data.collections.new("Nervures intérieures")
    bpy.context.scene.collection.children.link(group)
    for i in range(1, cells):
        u = 2 * i / cells - 1
        points, faces = _rib(profile(u))
        mesh = bpy.data.meshes.new(f"Nervure {i:02}")
        mesh.from_pydata([section(u, t, h) for t, h in points], [], faces)
        mesh.materials.append(cloth)
        mesh.update()
        group.objects.link(bpy.data.objects.new(mesh.name, mesh))
