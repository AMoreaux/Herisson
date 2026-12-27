"""Render the three Rocktopo sections prepared by cliff-zirben.py.
blender -b --factory-startup -t 3 --python-exit-code 1 -P tools/cliff-zirben-blender.py
Append e.g. -- david to rebuild a single section.
"""
from pathlib import Path
import sys

import bpy
import numpy as np
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "crates/pyren3d-viewer/assets/climbing"
SOURCE = ROOT / "target/esc-check"
OUT.mkdir(exist_ok=True, parents=True)


def mean_grid(values, radius):
    # Box filter in the survey plane, clamping at the crop boundary.
    for axis in (0, 1):
        border = [(0, 0)] * values.ndim
        border[axis] = (radius + 1, radius)
        integral = np.pad(values, border, mode="edge").cumsum(axis=axis)
        span = 2*radius + 1
        values = (np.take(integral, range(span, integral.shape[axis]), axis=axis)
                  - np.take(integral, range(values.shape[axis]), axis=axis)) / span
    return values


def stone_colour(rgb, depth, valid):
    # Retain the photographed veins and highlight small variations close
    # to the contact. No geometry or projection changes.
    luma = rgb @ [.2126, .7152, .0722]
    base = .8 * rgb + .2 * luma[..., None]
    local = luma - mean_grid(luma, 4)
    tint = np.clip(base + .52 * local[..., None], .04, 1)
    # Approximate contact shadows at the scale of a finger and a palm.
    shade = np.zeros_like(depth)
    for radius, strength in [(2, .21), (7, .27), (18, .21)]:
        # Downweight the estimate at the edge of actual scan coverage.
        fraction = mean_grid(valid.astype(float), radius)
        residual = mean_grid(depth * valid, radius) - depth * fraction
        shade += strength * fraction * np.tanh(residual / (.0017 * radius))
    return np.power(tint, 2.12) * (1 + shade[..., None])


def granite(mesh):
    material = bpy.data.materials.new("Couleurs du relevé")
    mesh.materials.append(material)
    if not material.node_tree:
        material.use_nodes = True
    nodes = material.node_tree.nodes
    link = material.node_tree.links.new
    shader = nodes.get("Principled BSDF")
    shader.inputs["Roughness"].default_value = .86
    attr = nodes.new("ShaderNodeVertexColor")
    attr.layer_name = "Rocktopo"
    attr.location = -620, 150

    # Sub-centimetre grain is decorative, never used to place contacts.
    grain = nodes.new("ShaderNodeTexNoise")
    grain.location = -880, -100
    coord = nodes.new("ShaderNodeTexCoord")
    coord.location = -1120, -100
    link(coord.outputs["Object"], grain.inputs["Vector"])
    grain.inputs["Scale"].default_value = 51
    grain.inputs["Detail"].default_value = 2
    grain.inputs["Roughness"].default_value = .65
    # Fracture grain in the albedo also reaches the denoiser's guiding pass.
    fleck = nodes.new("ShaderNodeValToRGB")
    fleck.location = -600, 410
    low, high = fleck.color_ramp.elements
    low.position, low.color = .29, (.65, .61, .57, 1)
    high.position, high.color = .68, (1.38, 1.4, 1.43, 1)
    texture = nodes.new("ShaderNodeMixRGB")
    texture.location = -280, 220
    texture.blend_type = "MULTIPLY"
    texture.inputs[0].default_value = .8
    link(grain.outputs["Fac"], fleck.inputs["Fac"])
    link(attr.outputs["Color"], texture.inputs[1])
    link(fleck.outputs["Color"], texture.inputs[2])
    link(texture.outputs[0], shader.inputs["Base Color"])
    bump = nodes.new("ShaderNodeBump")
    bump.location = -540, -150
    bump.inputs["Strength"].default_value = .34
    bump.inputs["Distance"].default_value = .006
    link(grain.outputs["Fac"], bump.inputs["Height"])
    link(bump.outputs["Normal"], shader.inputs["Normal"])


def lighting(scene, name, height):
    scene.world = bpy.data.worlds.new("Ciel du Tyrol")
    scene.view_settings.look = "AgX - Medium High Contrast"
    sky = scene.world.node_tree.nodes.get("Background")
    sky.inputs["Color"].default_value = (.24, .33, .50, 1)
    # The Klupa scan faces into a dark cleft, with a much lower exposure.
    sky.inputs["Strength"].default_value = .97 if name == "klupa" else .67
    scene.view_settings.exposure = -.12 if name == "klupa" else -.30

    bpy.ops.object.light_add(type='SUN', location=(-4, 6, 4))
    sun = bpy.context.object
    sun.name = "Lumière rasante"
    sun.rotation_euler = Vector((1.02, -1.05, -.55)).to_track_quat('-Z', 'Y').to_euler()
    sun.data.energy = 5.25
    sun.data.angle = .11
    sun.data.color = (1, .65, .347)
    # A distant buttress intercepts part of the sunlight. Its broken
    # silhouette projects a soft diagonal shadow, leaving the measured
    # wall, outline and camera completely untouched.
    origin = 1.2 - height/2
    rim = [(-19, -20), (-16, 7), (-7.2, 7), (-7.6, 6), (-6.85, 5),
           (-6.56, 4), (-6.1, 3.75), (-5.85, 3.5), (-5.7, 3.33), (-4, 1.8),
           (-3.8, 1), (-2.9, .65), (0, -3), (0, -20)]
    baffle = bpy.data.meshes.new("Ombre de la crête")
    baffle.from_pydata([(x, y + origin + 2.64, 3.3) for x, y in rim], [], [list(range(len(rim)))])
    shade = bpy.data.objects.new(baffle.name, baffle)
    scene.collection.objects.link(shade)
    shade.visible_camera = False
    shade.visible_diffuse = False
    shade.visible_glossy = False


def render(name):
    with np.load(SOURCE / "zirben" / (name + ".npz")) as data:
        depth, valid = data["depth"], data["valid"]
        rgb, credit = data["rgb"], str(data["credit"])
        width, height = float(data["width"]), float(data["height"])
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.data.texts.new("Sources et licences").write(credit)
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    # Match the original six subpixel samples to preserve silhouette alpha.
    scene.cycles.samples = 6
    scene.cycles.use_denoising = True
    scene.render.threads_mode = 'FIXED'
    scene.render.threads = 3
    scene.cycles.max_bounces = 2
    scene.render.film_transparent = True
    scene.render.image_settings.file_format = 'WEBP'
    scene.render.image_settings.color_mode = 'RGBA'
    scene.render.image_settings.quality = 90
    scene.render.resolution_x = round(width * 190)
    scene.render.resolution_y = round(height * 190)
    scene.render.resolution_percentage = 100

    # Blender coordinates in metres. The camera looks towards negative Z.
    ny, nx = depth.shape
    x, y = np.meshgrid(np.linspace(-width/2, width/2, nx), np.linspace(-height/2, height/2, ny))
    vertices = np.column_stack((x.ravel(), y.ravel(), (np.median(depth[valid])-depth).ravel()))
    a = np.arange(x.size).reshape(x.shape)[:-1, :-1].ravel()
    quads = np.column_stack((a, a + 1, a + nx + 1, a + nx))
    quads = quads[valid.ravel()[quads].all(axis=1)]
    mesh = bpy.data.meshes.new("Relevé de Zirbenwald")
    mesh.from_pydata(vertices.tolist(), [], quads.tolist())
    mesh.update()
    obj = bpy.data.objects.new(name.capitalize(), mesh)
    scene.collection.objects.link(obj)
    obj["Source"] = credit
    colors = mesh.color_attributes.new("Rocktopo", 'FLOAT_COLOR', 'POINT')
    rgb = stone_colour(rgb, depth, valid)
    rgba = np.column_stack((rgb.reshape(-1, 3), np.ones(x.size)))
    colors.data.foreach_set("color", rgba.astype('f').ravel())
    granite(mesh)
    lighting(scene, name, height)

    bpy.ops.object.camera_add(location=(0, 0, 9))
    scene.camera = bpy.context.object
    scene.camera.data.type = 'ORTHO'
    scene.camera.data.ortho_scale = max(width, height)
    scene.render.filepath = str(OUT / f"zirben-{name}.webp")
    bpy.ops.wm.save_as_mainfile(filepath=str(SOURCE / f"zirben-{name}.blend"), compress=True)
    bpy.ops.render.render(write_still=True)


sections = ("david", "heidi", "klupa")
requested = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
for section in requested or sections:
    if section not in sections:
        raise ValueError(f"Unknown route: {section}")
    render(section)
