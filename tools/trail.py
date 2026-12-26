"""Blender 4.3 • Hérisson trail workshop. See docs/trail.md.

Local coordinates below are millimetres, X across, Y forward, Z up.
Export uses the same indexed, Y-up format as the refuge. Finish 1 is the
product fabric, 2 the trim, 3 the lens. Finish 0 retains the authored colour.
"""

import base64
import sys
from math import cos, sin, tau
from pathlib import Path

import bmesh
import bpy
from mathutils import Vector

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
import renclusa as depot

INK, BLACK, STEEL, WHITE = "182536", "0e1821", "98afbd", "f7f3dd"
TEAL, AMBER, CORAL, BLUE = "14abb0", "ffb237", "fb542c", "286197"
FABRIC, TRIM, LENS = (TEAL, 1), (AMBER, 2), ("fff3a1", 3)
materials = {}


def material(paint):
    if paint not in materials:
        rgb, role = paint if isinstance(paint, tuple) else (paint, 0)
        mat = depot.material(rgb, role)
        mat.name = ["Finition", "Tissu", "Bordure", "Optique"][role] + " · " + rgb
        materials[paint] = mat
    return materials[paint]


def mm(p):
    return Vector(p) * 0.001


def box(p, size, color, angle=0):
    ob = depot.box("Panneau", mm(p), mm(size), material(color))
    ob.rotation_euler.z = angle


def link(a, b, r, color, end=None, n=6):
    d = mm(b) - mm(a)
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        segments=n,
        radius1=r / 1000,
        radius2=(r if end is None else end) / 1000,
        depth=d.length,
    )
    obj = depot.mesh("Tube", bm, material(color), mm(a) + d / 2)
    obj.rotation_euler = d.to_track_quat("Z", "Y").to_euler()


def path(points, r, color, n=5):
    for a, b in zip(points, points[1:]):
        link(a, b, r, color, n=n)


def hull(rings, paints):
    bm = bmesh.new()
    shades = list(dict.fromkeys(paints))
    prev = None
    for j, ring in enumerate(rings):
        row = [bm.verts.new(mm(p)) for p in ring]
        if prev is None:
            bm.faces.new(row[::-1])
        else:
            for i in range(len(row)):
                face = bm.faces.new((prev[i - 1], prev[i], row[i], row[i - 1]))
                face.material_index = shades.index(paints[j - 1])
        prev = row
    bm.faces.new(prev).material_index = shades.index(paints[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    ob = depot.mesh("Coque", bm, material(shades[0]), (0, 0, 0))
    for c in shades[1:]:
        ob.data.materials.append(material(c))


def lathe(rows, n=10, pos=(0, 0, 0)):
    x, y, z = pos
    hull(
        [
            [
                (x + w * cos(i * tau / n), y + d * sin(i * tau / n), z + h)
                for i in range(n)
            ]
            for h, w, d, _ in rows
        ],
        [r[3] for r in rows[1:]],
    )


def plate(contour, width, paint):
    hull([[(x, y, z) for x, z in contour] for y in (-width / 2, width / 2)], [paint])


def shoe():
    # Heel to toe, the runner's toe joint flexes the forefoot in the game.
    stations = [
        (-108, 24, 81),
        (-88, 52, 107),
        (-43, 58, 114),
        (10, 55, 121),
        (67, 63, 96),
        (118, 68, 71),
        (166, 65, 58),
        (199, 48, 47),
        (214, 18, 38),
    ]

    def section(y, w, h):
        lift = max(0, (y - 168) * 0.28)
        return [
            (x * w, y, z)
            for x, z in [
                (-0.88, 5 + lift),
                (0.88, 5 + lift),
                (1, 21 + lift),
                (0.93, h * 0.71 + lift * 0.4),
                (0.53, h),
                (-0.53, h),
                (-0.93, h * 0.71 + lift * 0.4),
                (-1, 21 + lift),
            ]
        ]

    hull(
        [section(*s) for s in stations],
        [INK, FABRIC, FABRIC, FABRIC, FABRIC, FABRIC, INK, INK],
    )
    for s in [-1, 1]:
        path(
            [(s * 50, -85, 76), (s * 60, -35, 40), (s * 55, 11, 42), (s * 51, 42, 87)],
            6,
            TRIM,
            4,
        )
        path([(s * 61, 58, 41), (s * 54, 72, 81)], 5, WHITE, 4)
        for i in range(5):
            box((36 * s, 60 * i - 76, 5), (37, 22, 10), BLACK, s * 0.48)
    hull(
        [
            [
                (x * w, y, h + max(0, (y - 168) * 0.27))
                for x, h in [
                    (-0.94, 6),
                    (0.94, 6),
                    (1.05, 19),
                    (1.04, 29),
                    (-1.04, 29),
                    (-1.05, 19),
                ]
            ]
            for y, w, _ in stations
        ],
        [INK, WHITE, WHITE, WHITE, WHITE, TRIM, TRIM, INK],
    )
    for i in range(5):
        a = 28 * (-1) ** i
        link(
            (a, 18 + i * 17, 121 - i * 8), (-a, 35 + i * 17, 113 - i * 8), 3, WHITE, n=4
        )
    path([(-15, -94, 96), (0, -117, 129), (15, -94, 96)], 5, TRIM, 4)


def cap():
    # Coloured piping follows the brim of the existing skinned cap.
    rim = [
        (-115, 33, 1730),
        (-118, 81, 1727),
        (-107, 124, 1724),
        (-81, 163, 1721),
        (-44, 189, 1720),
        (0, 198, 1719),
    ]
    for s in [-1, 1]:
        path([(s * x, y, z) for x, y, z in rim], 4, TRIM, 4)
        path(
            [
                (s * 72, 87, 1737),
                (s * 67, 83, 1777),
                (s * 51, 65, 1813),
                (s * 27, 34, 1837),
                (0, 0, 1846),
            ],
            2,
            STEEL,
            4,
        )
        path([(s * 34, 114, 1750), (s * 16, 121, 1767), (0, 122, 1752)], 4, WHITE, 4)
    link((0, 0, 1842), (0, 0, 1853), 11, TRIM)


def shades():
    for s in [-1, 1]:
        hull(
            [
                [
                    (s * x, y + z, h)
                    for x, y, h in [
                        (6, 131, 1683),
                        (76, 100, 1682),
                        (65, 105, 1649),
                        (29, 125, 1641),
                        (12, 130, 1655),
                    ]
                ]
                for z in (-4, 2)
            ],
            [FABRIC],
        )
        path(
            [
                (0, 132, 1679),
                (s * 26, 131, 1686),
                (s * 77, 102, 1681),
                (s * 94, 18, 1667),
                (s * 82, -25, 1653),
            ],
            6,
            INK,
        )
        link((s * 76, 102, 1681), (s * 86, 65, 1674), 7, TRIM, n=5)
        link((s * 22, 130, 1677), (s * 55, 116, 1661), 2, "89f4ef", n=4)


def watch():
    # Axis of the strap is the forearm. The glass faces upwards.
    for i in range(12):

        def p(j):
            return Vector((0, 49 * cos(tau * j / 12), 51 * sin(tau * j / 12)))

        depot.beam(mm(p(i)), mm(p(i + 1)), 0.032, 0.008, material(INK))
    lathe(
        [
            (44, 26, 26, None),
            (51, 31, 31, BLACK),
            (59, 31, 31, STEEL),
            (61, 27, 27, INK),
            (62, 23, 23, FABRIC),
        ],
        16,
    )
    for i in range(12):
        a = tau * i / 12
        box((25 * cos(a), 25 * sin(a), 62), (4, 2, 2), TRIM if i % 3 == 0 else WHITE, a)
    path(
        [(-16, -5, 64), (-7, 5, 64), (0, -2, 64), (9, 12, 64), (17, 5, 64)],
        1.8,
        WHITE,
        4,
    )
    link((28, 0, 53), (36, 0, 53), 6, TRIM)


def flask():
    lathe(
        [
            (-100, 21, 17, None),
            (-91, 37, 29, INK),
            (-39, 41, 33, FABRIC),
            (-32, 42, 33, WHITE),
            (44, 40, 33, FABRIC),
            (81, 32, 28, FABRIC),
            (84, 34, 32, INK),
            (96, 35, 32, INK),
            (100, 25, 25, TRIM),
            (107, 23, 23, TRIM),
            (109, 11, 11, WHITE),
            (130, 10, 10, STEEL),
            (137, 12, 12, BLACK),
        ],
        10,
    )
    for i in range(4):
        box((0, 33, -20 + i * 14), (22 if i % 2 else 12, 3, 3), WHITE)


def pole():
    # Origin is the palm. Keep the final tip exactly 1120 mm below it.
    lathe(
        [
            (-1120, 2, 2, None),
            (-1094, 8, 8, STEEL),
            (-1054, 10, 10, BLACK),
            (-1052, 37, 37, INK),
            (-1045, 36, 36, INK),
            (-1041, 9, 9, TRIM),
            (-762, 9, 9, STEEL),
            (-761, 14, 14, INK),
            (-743, 14, 14, FABRIC),
            (-740, 11, 11, INK),
            (-389, 11, 11, INK),
            (-385, 15, 15, STEEL),
            (-369, 15, 15, INK),
            (-366, 12, 12, FABRIC),
            (-110, 13, 13, FABRIC),
            (-107, 21, 20, TRIM),
            (-93, 22, 22, INK),
            (-16, 17, 19, "b78150"),
            (36, 21, 21, "dca669"),
            (53, 25, 24, "c6915e"),
            (71, 24, 24, INK),
            (80, 17, 20, TRIM),
        ],
        8,
    )
    path(
        [
            (0, -17, 54),
            (0, -73, 42),
            (0, -94, -24),
            (0, -73, -69),
            (0, -45, -52),
            (0, -15, 48),
        ],
        5,
        BLACK,
        4,
    )
    for z in [-202, -186, -170]:
        link((0, 0, z), (0, 0, z + 7), 14, WHITE)


def axe():
    lathe(
        [
            (-600, 2, 2, None),
            (-565, 13, 11, STEEL),
            (-557, 20, 17, BLACK),
            (-435, 17, 14, INK),
            (-428, 17, 14, TRIM),
            (-19, 15, 12, FABRIC),
            (1, 21, 16, BLACK),
        ],
        8,
    )
    plate(
        [
            (-183, -63),
            (-131, -7),
            (-70, 13),
            (31, 17),
            (80, 25),
            (84, 9),
            (34, -11),
            (-65, -12),
            (-126, -27),
        ],
        14,
        STEEL,
    )
    hull(
        [
            [(x, y, z) for y, z in [(-w, h), (w, h), (w, h + 8), (-w, h + 8)]]
            for x, w, h in [(52, 9, 1), (102, 29, 6), (127, 35, 26)]
        ],
        [STEEL, WHITE],
    )
    for j in range(5):
        x, z = -135 + j * 14, -27 + j * 3
        plate([(x, z + 7), (x + 14, z + 8), (x + 12, z - 7)], 9, INK)
    link((0, -15, 2), (0, 15, 2), 10, INK)
    path(
        [(0, 0, -43), (19, 0, -92), (54, 0, -171), (79, 0, -136), (0, 0, -42)], 4, TRIM
    )


def spikes():
    box((0, 39, 5), (21, 252, 9), STEEL)
    for z, w in [(-49, 56), (134, 65)]:
        box((0, z, 6), (w * 2, 94, 10), FABRIC)
        for s in [-1, 1]:
            box((s * w, z, 12), (9, 109, 14), STEEL)
            for i in (-1, 1):
                link(
                    (w * s, z + i * 39, 11),
                    ((w + 9) * s, z + i * 49, -22),
                    13,
                    STEEL,
                    2,
                    4,
                )
            path(
                [
                    (s * w, z - 36, 15),
                    (s * (w + 5), z, 43),
                    (0, z + 9, 122 if z < 0 else 76),
                ],
                7,
                TRIM,
                4,
            )
    for s in (-1, 1):
        link((s * 39, 173, 10), (s * 42, 209, -9), 12, STEEL, 3, 4)


def lamp():
    box((0, 0, 0), (82, 41, 46), INK)
    box((0, 0, 24), (36, 22, 7), FABRIC)
    for x, r in [(-13, 19), (21, 10)]:
        for y, dy, radius, c in [
            (17, 11, r + 3, BLACK),
            (28, 5, r, STEEL),
            (33, 4, r - 3, LENS),
        ]:
            link((x, y, 0), (x, y + dy, 0), radius, c, n=10)
    for s in [-1, 1]:
        box((44 * s, 0, 0), (9, 27, 40), TRIM)
        link((47 * s, 0, 0), (51 * s, 0, 0), 9, STEEL)


def bag():
    lathe(
        [
            (-200, 91, 57, None),
            (-172, 135, 81, INK),
            (-109, 149, 95, INK),
            (68, 149, 95, FABRIC),
            (151, 137, 87, FABRIC),
            (174, 123, 75, TRIM),
            (198, 92, 60, INK),
        ],
        12,
    )
    for s in [-1, 1]:
        path(
            [
                (s * 91, -69, 158),
                (s * 135, -51, 45),
                (s * 133, -52, -95),
                (s * 85, -67, -162),
            ],
            6,
            TRIM,
            4,
        )
        box((s * 137, -13, -25), (34, 125, 12), INK)
        box((s * 137, -56, -25), (39, 25, 20), STEEL)
    path([(-41, 0, 179), (-29, 0, 221), (29, 0, 221), (41, 0, 179)], 8, INK, 4)


def clip():
    path(
        [
            (-15, 0, -31),
            (-25, 0, 18),
            (-21, 0, 36),
            (5, 0, 41),
            (20, 0, 30),
            (19, 0, 21),
        ],
        5,
        FABRIC,
    )
    path([(-15, 0, -31), (6, 0, -37), (15, 0, -24)], 5, FABRIC)
    link((15, 0, -26), (19, 0, 24), 4, STEEL)
    link((15, 0, -18), (17, 0, 2), 7, TRIM)


def binoculars():
    for s in (-1, 1):
        lathe(
            [
                (-116, 23, 23, None),
                (-113, 29, 29, "207596"),
                (-104, 31, 31, BLACK),
                (-76, 30, 30, FABRIC),
                (-38, 24, 24, INK),
                (-18, 17, 17, INK),
                (-12, 20, 20, TRIM),
                (0, 20, 20, BLACK),
            ],
            10,
            (s * 34, 0, 0),
        )
    box((0, 0, -45), (54, 33, 42), INK)
    link((0, 0, -30), (0, 0, -13), 14, STEEL, n=10)


def gps():
    box((0, 0, 0), (78, 36, 142), INK)
    box((0, 16, 6), (72, 9, 119), FABRIC)
    box((0, 21, 15), (60, 4, 87), "afd8ba")
    link((21, 0, 67), (21, 0, 114), 8, BLACK)
    path([(-23, 25, -20), (-11, 25, 11), (0, 25, 5), (21, 25, 44)], 3, CORAL, 4)
    for x in [-23, 0, 23]:
        link((x, 18, -54), (x, 24, -54), 7, WHITE if x == 0 else STEEL)


def lantern():
    lathe(
        [
            (-146, 94, 94, None),
            (-131, 108, 108, BLACK),
            (-94, 107, 107, FABRIC),
            (-89, 99, 99, TRIM),
            (-86, 70, 70, INK),
            (89, 70, 70, INK),
            (95, 106, 106, BLACK),
            (113, 105, 105, FABRIC),
            (138, 64, 64, FABRIC),
            (141, 30, 30, INK),
        ],
        12,
    )
    # The game adds the illuminated globe separately.
    for i in range(6):
        x, y = 99 * cos(i * tau / 6), 99 * sin(i * tau / 6)
        link((x, y, -96), (x, y, 93), 5, STEEL)
    path(
        [
            (-95, 0, 102),
            (-93, 0, 188),
            (-60, 0, 221),
            (60, 0, 221),
            (93, 0, 188),
            (95, 0, 102),
        ],
        7,
        INK,
    )
    link((0, 95, -115), (0, 117, -115), 14, STEEL)


def burner():
    lathe(
        [
            (13, 82, 82, None),
            (21, 95, 95, STEEL),
            (30, 94, 94, INK),
            (80, 94, 94, FABRIC),
            (88, 94, 94, WHITE),
            (98, 93, 93, FABRIC),
            (118, 78, 78, FABRIC),
            (132, 44, 44, FABRIC),
            (137, 23, 23, STEEL),
            (154, 23, 23, BLACK),
            (166, 15, 15, STEEL),
            (188, 60, 60, INK),
            (200, 60, 60, STEEL),
        ],
        12,
    )
    for i in range(4):
        x, y = cos(tau * i / 4), sin(tau * i / 4)
        path(
            [
                (12 * x, 12 * y, 152),
                (86 * x, 86 * y, 170),
                (99 * x, 99 * y, 229),
                (66 * x, 66 * y, 229),
            ],
            6,
            STEEL,
            4,
        )
    link((0, 0, 148), (58, 29, 148), 6, INK)
    link((55, 27, 148), (72, 36, 148), 11, TRIM)


def pan():
    lathe(
        [
            (227, 114, 114, None),
            (243, 139, 139, INK),
            (351, 141, 141, STEEL),
            (358, 146, 146, INK),
            (370, 137, 137, WHITE),
            (380, 49, 49, STEEL),
            (386, 23, 23, INK),
            (407, 31, 31, BLACK),
        ],
        14,
    )
    for s in (-1, 1):
        path([(-124, 51 * s, 278), (-165, 18 * s, 321), (-286, 18 * s, 351)], 8, INK)
    link((-283, -19, 351), (-283, 19, 351), 9, FABRIC)


def crate():
    oak, gold = ("935737", 3), ("db9b56", 3)
    box((0, 0, 8), (511, 431, 16), oak)
    for s in (-1, 1):
        for t in (-1, 1):
            box((242 * s, 200 * t, 58), (29, 29, 116), oak)
        for h in (34, 89):
            box((260 * s, 0, h), (13, 454, 43), gold)
            box((0, 216 * s, h), (513, 14, 43), oak)
    for i in range(4):
        for j in range(3):
            p = (i * 119 - 178, j * 123 - 123, 87 + (i + j) % 3 * 8)
            bm = bmesh.new()
            bmesh.ops.create_icosphere(bm, subdivisions=1, radius=0.063)
            obj = depot.mesh(
                "Fruit",
                bm,
                material(["fe8e18", "d93927", "ffbe24"][(i + j) % 3]),
                mm(p),
            )
            obj.rotation_euler.z = i + j
            if (i + j) % 2:
                x, y, h = p
                link((x, y, h + 53), (x + 31, y + 10, h + 69), 10, "60a040", 1, 4)


def dispenser():
    lathe(
        [
            (0, 193, 193, None),
            (34, 211, 211, INK),
            (63, 212, 212, WHITE),
            (395, 210, 210, FABRIC),
            (437, 209, 209, WHITE),
            (456, 229, 229, INK),
            (493, 229, 229, WHITE),
            (521, 171, 171, WHITE),
        ],
        12,
    )
    path([(-200, 0, 114), (-288, 0, 114), (-288, 0, 65)], 19, INK)
    link((-266, 0, 113), (-266, 0, 151), 11, STEEL)
    box((-265, 0, 152), (53, 34, 13), CORAL)
    for s in (-1, 1):
        path(
            [
                (-69, 196 * s, 336),
                (-62, 242 * s, 269),
                (62, 242 * s, 269),
                (69, 196 * s, 336),
            ],
            14,
            INK,
        )
    path([(0, -87, 519), (0, -77, 567), (0, 77, 567), (0, 87, 519)], 16, INK)


def cup():
    lathe(
        [
            (0, 30, 30, None),
            (4, 33, 33, INK),
            (72, 42, 42, WHITE),
            (92, 45, 45, CORAL),
            (108, 47, 47, WHITE),
            (113, 49, 49, WHITE),
            (113, 43, 43, WHITE),
            (34, 32, 32, "c2d5ce"),
        ],
        8,
    )


# One collection per reusable part. Catalogue exports are packed into a JS
# module for synchronous thumbnails before the WebGPU viewer starts.
RUNNER = [
    shoe,
    cap,
    shades,
    watch,
    flask,
    pole,
    axe,
    spikes,
    lamp,
    bag,
    clip,
    binoculars,
]
WORLD = [crate, dispenser, cup, lantern, burner, pan]
SHOP = [watch, flask, pole, axe, spikes, lamp, binoculars, gps, lantern, burner]
PARTS = RUNNER + WORLD + [gps]


def main(args):
    if "--bake" in args:
        bpy.context.window.scene = next(
            scene
            for scene in bpy.data.scenes
            if all(f.__name__ in scene.collection.children for f in PARTS)
        )
    else:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.context.scene.name = "Hérisson · Équipement"
        for i, build in enumerate(PARTS):
            depot.part(build.__name__)
            depot.group.instance_offset = (i % 5 * 0.82, i // 5 * 1.1, 0)
            build()
        bpy.context.view_layer.update()
    lines = [
        "// Generated by tools/trail.py. Indexed millimetres and sRGB faces.",
        "export const parts = {",
    ]
    for build in PARTS:
        key = build.__name__
        data = depot.bake(bpy.data.collections[key], write=build in RUNNER + WORLD)
        if build in SHOP:
            lines.append(f'  {key}: "{base64.b64encode(data).decode()}",')
    js = depot.OUT.parents[1] / "gear-parts.js"
    js.write_text("\n".join(lines + ["};", ""]))
    if "--save" in args:
        bpy.context.preferences.filepaths.save_version = 0
        bpy.ops.wm.save_as_mainfile(
            filepath=args[args.index("--save") + 1], compress=True
        )


if __name__ == "__main__":
    main(sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else [])
