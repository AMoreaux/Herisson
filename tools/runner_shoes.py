"""Orthographic inventory cutouts using the dressing room's actual shoe lasts.

Run in a disposable Blender scene. Coordinates are those of runner-base.webp,
with the bare feet cropped at y=1390 to leave the skin under the knitted cuffs.
"""

from math import cos, sin, tau

import bpy
from mathutils import Matrix, Vector

import studio_footwear as last
from studio_mesh import part
from studio_runner import cord, panels

# Studio collections, dyed upper, laces, midsole, width, height, sock height (mm).
# The bow and quick laces are separate meshes even in the frontal projection.
SHOES = {
    "salomon-s-lab-pulsar-4": ("ridge speed", "c25168", "f3f5ea", "f9ece1", .92, .91, 157),
    "salomon-speedcross-6": ("armour speed", "4779bb", "ff7337", "bbd1df", 1, 1, 172),
    "chaussures-sentier": ("ridge bow", "19868f", "eaff50", "f0e2c7", .98, 1, 145),
    "chaussures-roche": ("armour bow", "52997e", "f3f5ea", "46556a", 1.03, 1.04, 189),
    "bottes-alpines": ("armour speed ankle", "d2c344", "ff7337", "31394b", 1.04, 1, 223),
}


def _toe(name):
    """Wrap the raised midsole around the forefoot in front of the rubber."""
    part("outsole")
    shape = {
        "salomon-s-lab-pulsar-4": (19, 26, 4, last.FOAM),
        "salomon-speedcross-6": (6, 12, 2, last.TRIM),
        "chaussures-sentier": (15, 20, 2, last.FOAM),
        "chaussures-roche": (11, 5, 6, last.PLATE),
        "bottes-alpines": (4, 8, 1, last.TRIM),
    }
    drop, rise, piping, color = shape[name]
    for side in (-1, 1):
        rows = []
        for z, w, _, welt, high, _ in last.LAST[-8:-1]:
            blend = min(1, max(0, (z-73)/40))
            x = side*(w*(.99+.15*blend)+2*blend)
            v = min(high-5, welt+rise*(.5-abs(131-z)/60))
            y = v-drop*blend
            rows.append([(x*.92, v+.5, z), (x, v, z), (x*1.025, (v+y)/2, z),
                         (x, y, z), (x*.91, y+1, z)])
        # Roll the exposed corner under the rubber bumper.
        rows.append([(side*13, y, 157) for y in (54, 53, 49, 45, 44)])
        rows.append([(side*9, y, 155) for y in (54, 53, 49, 45, 44)])
        last.panel("Mousse de pointe", rows, color)
        cord("Liseré de pointe", [row[1] for row in rows], piping*.55, last.PLATE)
        if name == "salomon-speedcross-6":
            for z in (96, 105, 114):
                cord("Ailette", [last.upper(side, z+t*8, .45+t*.28, 4)
                                 for t in (0, .3, .7, 1)], 1.65, last.PLATE)


def _sock(height):
    part("sock")
    # Tilt the knitted opening towards the lens to keep the back of the cuff
    # behind the shin in this flat composite. A taller cuff fits the calf.
    radius = 33 + max(0, height-180)*.175
    rows = [(63, 26, 34, 0), (93, 36, 40, 0), (115, 34, 39, 0),
            (height-11, radius, 38, .27), (height-2, radius+1, 40, .27),
            (height, radius, 39, .27)]

    def point(row, a):
        y, rx, rz, slope = row
        return (rx*sin(a), y-slope*rz*(1-cos(a)), rz*cos(a)-72)

    panels("Chaussette", [[point(row, i*tau/56) for i in range(56)] for row in rows],
           "182337", cap=False)
    for i in range(34):
        cord("Côte", [point(row, i*tau/34) for row in rows[2:]], .92, "31405b", 5)
    for y, color in [(height-3, "131929"), (height-8, last.TRIM)]:
        cord("Bord-côte", [point((y, radius+1, 40, .27), i*tau/48)
                           for i in range(49)], 1.55, color)


def _studio():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 96
    scene.cycles.max_bounces = 2
    scene.cycles.use_denoising = False
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.exposure = -1.05
    render = scene.render
    render.resolution_x, render.resolution_y, render.resolution_percentage = 512, 1536, 100
    render.film_transparent = True
    render.image_settings.file_format = "PNG"
    render.image_settings.color_mode = "RGBA"
    # Keep the canvas registration while tracing only the band around the feet.
    render.use_border = True
    render.border_min_x, render.border_max_x = 0, 1
    render.border_min_y, render.border_max_y = 0, .20
    render.use_crop_to_border = False
    cam = bpy.data.cameras.new("Portrait")
    cam.type = "ORTHO"
    scene.camera = bpy.data.objects.new(cam.name, cam)
    scene.collection.objects.link(scene.camera)
    scene.world = bpy.data.worlds.new("Ciel")
    scene.world.color = (.19, .23, .32)
    for name, pos, watts, tint, radius in [
        ("Soleil", (-.91, -.33, .78), 45, (1, .76, .52), .68),
        ("Réflexion", (.7, -.94, .7), 24, (.71, .86, 1), .87),
        ("Liseré", (-.62, .68, .47), 44, (1, .51, .15), .42),
    ]:
        light = bpy.data.lights.new(name, "AREA")
        light.energy, light.color, light.size = watts, tint, radius
        lamp = bpy.data.objects.new(name, light)
        scene.collection.objects.link(lamp)
        lamp.location = pos
        lamp.rotation_euler = (Vector((0, 0, .1))-lamp.location).to_track_quat("-Z", "Y").to_euler()
    return scene


def _dye(upper, laces, foam):
    for mat in bpy.data.materials:
        role = mat.get("role")
        if role in ("fabric", "knit"):
            dye = bytes.fromhex(upper)
            swatch = bytes.fromhex(mat.name.split(":")[1])
            rgb = [d*s/128 if s <= 128 else d+(255-d)*(s-128)/127 for d, s in zip(dye, swatch)]
        elif role == "laces" or mat.name == last.FOAM:
            rgb = bytes.fromhex(laces if role == "laces" else foam)
        else:
            continue
        rgb = [c/255 for c in rgb]
        mat.diffuse_color = [c/12.92 if c <= .04045 else ((c+.055)/1.055)**2.4 for c in rgb]+[1]
        if mat.node_tree:
            nodes, links = mat.node_tree.nodes, mat.node_tree.links
            bsdf = nodes["Principled BSDF"]
            bsdf.inputs["Base Color"].default_value = mat.diffuse_color
            if role == "knit":
                mesh = nodes.new("ShaderNodeTexVoronoi")
                mesh.inputs["Scale"].default_value = 240
                mesh.inputs["Randomness"].default_value = .18
                coord = nodes.new("ShaderNodeTexCoord")
                links.new(coord.outputs["Object"], mesh.inputs["Vector"])
                bump = nodes.new("ShaderNodeBump")
                bump.inputs["Distance"].default_value = .0013
                bump.inputs["Strength"].default_value = .78
                links.new(mesh.outputs["Distance"], bump.inputs["Height"])
                links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])


def _position(camera, feet, female, width, height):
    # Centre each ankle over the painted leg before turning the toes out.
    centres, scale = ((149, 375), 774) if female else ((144, 383), 820)
    pitch = .225
    axis = Vector((0, -cos(pitch), sin(pitch)))
    camera.data.ortho_scale = 1536/scale
    camera.location = Vector((0, 0, (1475-768)/(scale*cos(pitch)))) + axis*3
    camera.rotation_euler = axis.to_track_quat("Z", "Y").to_euler()
    for x, angle, meshes in zip(centres, (-.153, .22), feet):
        transform = (Matrix.Translation(((x-256)/scale, .072, 0))
                     @ Matrix.Rotation(angle, 4, "Z")
                     @ Matrix.Diagonal((width, 1, height, 1))
                     @ Matrix.Translation((0, -.072, 0)))
        for obj in meshes:
            obj.matrix_world = transform


def render_shoes(out):
    """Write one transparent, aligned 512 x 1536 PNG per shoe and body."""
    for name, (details, upper, laces, foam, width, height, sock) in SHOES.items():
        scene = _studio()
        last.sole()
        last.upper_mesh()
        last.lacing()
        if "ankle" in details:
            last.boot()
        _toe(name)
        _sock(sock)
        _dye(upper, laces, foam)
        left, right = [], []
        active = {"outsole", "upper", "sock", *details.split()}
        for collection in bpy.data.collections:
            if collection.name not in active:
                collection.hide_render = True
                continue
            for obj in list(collection.objects):
                # In a worn shoe the shin occludes the pull loop.
                if obj.name.startswith(("Tirette de talon", "Passant")):
                    obj.hide_render = True
                    continue
                other = obj.copy()
                collection.objects.link(other)
                left.append(obj)
                right.append(other)
        for female, suffix in [(False, "m"), (True, "f")]:
            _position(scene.camera, (left, right), female, width, height)
            scene.render.filepath = str((out / f"{name}-{suffix}.png").resolve())
            bpy.ops.render.render(write_still=True)
