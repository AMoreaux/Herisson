"""Create the Prairie reference from the viewer export in a new headless session."""
import json
import sys
from math import pi, sqrt
from pathlib import Path

import bpy
from mathutils import Quaternion, Vector

source = Path(sys.argv[sys.argv.index("--") + 1])
output = source.with_suffix(".blend")
if not bpy.app.background or bpy.data.filepath or output.exists() or output.is_symlink():
    raise RuntimeError("Run from prairie-blender.mjs in a fresh directory")
data = json.loads(source.read_text(encoding="utf-8"))
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.name = "Rocher de la prairie"
scene.unit_settings.system = "METRIC"
scene.unit_settings.scale_length = 1


def xyz(p):
    return Vector((p["x"], p["y"], p["z"]))


def collection(name):
    group = bpy.data.collections.new(name)
    scene.collection.children.link(group)
    return group


def mesh(group, name, vertices, faces, material):
    geometry = bpy.data.meshes.new(name)
    geometry.from_pydata(vertices, [], faces)
    geometry.update()
    geometry.materials.append(materials[material])
    obj = bpy.data.objects.new(name, geometry)
    group.objects.link(obj)
    return obj


def label(route, hold):
    return f'{route["id"]}.{hold["id"]}.{hold["kind"]}'


materials = {}
for key, color in {
    "granite": (.23, .21, .19), "anchor": (.26, .40, .52),
    "bac": (.94, .42, .08), "plat": (.09, .65, .60),
    "pince": (.78, .16, .12), "reglette": (.64, .37, .82),
}.items():
    mat = bpy.data.materials.new(key)
    mat.diffuse_color = (*color, 1)
    materials[key] = mat

base = collection("00 · Paroi et moulinette")
mesh(base, "Paroi", data["wall"]["vertices"], data["wall"]["faces"], "granite")
bpy.ops.mesh.primitive_torus_add(major_radius=.044, minor_radius=.007,
                                 rotation=(pi / 2, 0, 0), location=xyz(data["anchor"]))
anchor = bpy.context.object
anchor.name = "Moulinette"
anchor.data.materials.append(materials["anchor"])
scene.collection.objects.unlink(anchor)
base.objects.link(anchor)

for index, route in enumerate(data["routes"], start=1):
    group = collection(f'{index:02} · {route["name"]} · {route["grade"]}')
    group["route"] = route["id"]
    for hold in route["holds"]:
        # The two polygon loops come directly from the game. Keep the
        # gameplay contact as the object's origin, independent of the mesh.
        vertices = hold["vertices"]
        n = len(vertices) // 2
        faces = [list(range(n)), list(reversed(range(n, 2 * n)))]
        for i in range(n):
            j = (i + 1) % n
            faces.append([j, i, i + n, j + n])
        obj = mesh(group, label(route, hold), vertices, faces, hold["kind"])
        obj.location = xyz(hold)
        obj["route"] = route["id"]
        obj["hold_id"] = hold["id"]
        obj["kind"] = hold["kind"]
    bpy.context.view_layer.layer_collection.children[group.name].hide_viewport = index > 1
    group.hide_render = index > 1

for area in bpy.context.screen.areas:
    if area.type == "VIEW_3D":
        view = area.spaces.active.region_3d
        view.view_perspective = "ORTHO"
        view.view_rotation = Quaternion((sqrt(.5), sqrt(.5), 0, 0))
        view.view_location = (0, 0, 5.6)
        view.view_distance = 15
        area.spaces.active.shading.color_type = "MATERIAL"

bpy.ops.object.select_all(action="DESELECT")
bpy.ops.wm.save_as_mainfile(filepath=str(output), compress=True)
# Check the actual saved file, including the hidden alternatives.
bpy.ops.wm.open_mainfile(filepath=str(output))
if (bpy.data.objects["Moulinette"].location - xyz(data["anchor"])).length > 1e-5:
    raise ValueError("Anchor position mismatch")
for route in data["routes"]:
    for hold in route["holds"]:
        obj = bpy.data.objects[label(route, hold)]
        if (obj.users_collection[0]["route"] != route["id"] or obj["kind"] != hold["kind"]
                or (obj.location - xyz(hold)).length > 1e-5
                or (obj.dimensions - Vector(hold["dimensions"])).length > 1e-5):
            raise ValueError(f"Geometry mismatch for {obj.name}")
print(f'Verified {len(data["routes"])} routes in {output}')
