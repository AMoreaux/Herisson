"""Refuge keeper for Blender 5.3. Reuse the dressing room portrait and AO bake.

The bust is rigid above the hips. The game places the sleeves, trousers and
hands from the counter, door and kitchen contacts. Z up in Blender, -Y forward.
"""

import sys
from math import cos, exp, sin, tau
from pathlib import Path
from struct import pack

import bpy

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
import studio_bake
import studio_head as head
from studio_mesh import box, loft, mesh, oval, part, tube

OUT = studio_bake.OUT.parent / "huts/keeper.bin"
SHIRT, INK = "knit:365868", "knit:243b4c"
APRON, POCKET = "knit:28716b", "knit:205752"
BRICK, HONEY, CREAM = "knit:b9412a", "knit:f6ae46", "knit:fff0ce"


def portrait():
    part("head")
    head.face()
    head.beard()
    # Slightly wider jaw, a full moustache and greying temples.
    for s in (-1, 1):
        for i, tint in enumerate(("452e28", "684433", "95715b")):
            head.lock([(s * (66 + 15*i), -42 + 14*i, 75 - 18*i),
                       (s * (63 + 13*i), -95 + 9*i, 77 - 13*i),
                       (s * (39 + 14*i), -128 + 9*i, 73 - 7*i)],
                      (10, 15, 2), tint)
        head.lock([(s * 4, -54, 117), (s * 28, -52, 124),
                   (s * 46, -63, 109), (s * 55, -68, 96)],
                  (5, 11, 8, 1), "482f29")
        for i in range(3):
            head.lock([(s * (96 - i*3), 49, 37 + i*11),
                       (s * (103 - i*3), 11, 34 + i*9),
                       (s * (91 - i*4), -36, 34 + i*7)],
                      (12, 9, 2), ("513833", "987f6e", "66493a")[i])
    head.bead("Barbiche", (0, -117, 75), (53, 26, 42), "4a302c")
    for x in (-32, -12, 8, 29):
        head.lock([(x, -103, 105), (x*.91, -124+abs(x)*.25, 113),
                   (x*.64, -144+abs(x)*.31, 82)], (7, 11, 3), "553833")
    head.bead("Nuque", (0, -24, -77), (102, 90, 62), "4a302c")


def beanie():
    part("Bonnet")
    loft("Laine", [(1.665,.122,.144), (1.74,.125,.146), (1.78,.116,.13,-.008,-.012),
                   (1.816,.091,.092,-.023,-.026), (1.843,.037,.036,-.034,-.043),
                   (1.846,.012,.014,-.038,-.045)], BRICK, 24)
    loft("Revers", [(1.673,.116,.14), (1.68,.131,.152), (1.726,.131,.152),
                    (1.736,.124,.147)], "knit:9e3529", 32)
    # The chevrons and piping follow the brim round to the back.
    for y, h, wave, tint in ((1.685,.004,0,HONEY), (1.712,.006,.009,CREAM),
                             (1.729,.003,0,HONEY)):
        rows = []
        for dh in (0, -h):
            rows.append([(.132*sin(i*tau/32), y + dh + (wave if i%2 else -wave),
                          .153*cos(i*tau/32)) for i in range(32)])
        mesh("Jacquard", rows[0]+rows[1], [(i, (i+1)%32, (i+1)%32+32, i+32)
                                             for i in range(32)], tint)
    for i in range(12):
        a = i*tau/12
        tube("Côte", [(u*sin(a)+x, y, v*cos(a)+z) for u, v, x, y, z in
                      [(.125,.146,0,1.732,0), (.117,.13,-.008,1.78,-.012),
                       (.092,.093,-.023,1.816,-.026), (.036,.035,-.034,1.843,-.043)]],
             (.002,.003,.003,.001), "knit:dc6133", 5)
    box("Étiquette", (.052,1.705,.142), (.031,.041,.009), "c58145", .002).rotation_euler.z = .46


def workwear():
    part("Chemise")
    loft("Bassin", [(.745,.137,.11), (.824,.193,.128), (.958,.191,.132)], INK)
    loft("Chemise", [(.893,.185,.126), (1.02,.185,.137), (1.16,.19,.139),
                     (1.29,.21,.132), (1.365,.218,.122), (1.409,.158,.092),
                     (1.436,.118,.074)], SHIRT, 20, .87)
    loft("Cou", [(1.386,.079,.077), (1.525,.067,.068), (1.56,.075,.065)], "skin:cc7751")
    loft("Foulard", [(1.386,.118,.103), (1.421,.133,.107), (1.442,.12,.099),
                     (1.47,.102,.092), (1.494,.096,.088)], BRICK, 18)
    loft("Liséré", [(1.439,.123,.101), (1.445,.121,.1)], HONEY, 18)
    for s in (-1, 1):
        mesh("Col", [(s*x,y,z) for x,y,z in
                     [(.088,1.45,.065), (.158,1.403,.077), (.066,1.335,.14), (.02,1.404,.116)]],
             [(0,1,2), (0,2,3)], "knit:597e8a")
    part("Tablier")
    # Curved apron front, loose below the belt. Profile in metres.
    rows = [(.712,.21,.168), (.733,.209,.168), (.95,.192,.153), (1.03,.187,.153),
            (1.21,.163,.16), (1.265,.132,.157), (1.314,.119,.149), (1.324,.118,.15)]
    def bib(row, u):
        y, w, z = row
        return (u*w, y, z - .35*u*u*w)
    mesh("Toile", [bib(row, i/6) for row in rows for i in range(-6,7)],
         [(i,i+1,i+14,i+13) for i in range(13*(len(rows)-1)) if i%13!=12], APRON)
    for s in (-1, 1):
        tube("Ourlet", [bib(row,s) for row in rows], .004, POCKET)
        tube("Bretelle", [(s*x,y,z) for x,y,z in
             [(.093,1.295,.129), (.11,1.375,.119), (.116,1.416,.078),
              (.124,1.429,.019), (.145,1.404,-.082), (.136,1.342,-.11)]],
             .014, "ae693a", 7)
        oval("Rivet", (s*.093,1.299,.144), (.011,.011,.005), "metal:ffbf55", 8, 4)
    loft("Ceinture", [(.988,.19,.143), (1.02,.189,.144)], POCKET, 20)
    box("Poche", (0,1.102,.157), (.218,.105,.015), POCKET, .006)
    box("Passepoil", (0,1.15,.167), (.216,.008,.004), APRON)
    for i, tint in enumerate((CREAM, BRICK, CREAM, BRICK, CREAM)):
        width = (.041,.007,.01,.007,.015)[i]
        x = (-.075,-.051,-.0425,-.034,-.023)[i]
        box("Torchon", (x,1.136,.174), (width,.134,.009), tint, .001)
    # Embroidered ridge and a small sun, recalling the peaks on the trail kit.
    tube("Crête", [(-.041,1.23,.163), (-.01,1.268,.163), (.018,1.236,.163),
                   (.035,1.252,.16), (.05,1.23,.159)], .004, CREAM, 5)
    oval("Soleil", (.022,1.272,.16), (.011,.011,.005), HONEY, 10, 4)


def bake():
    graph = bpy.context.evaluated_depsgraph_get()
    vertices, indices, palette = [], [], {}
    for group in sorted(bpy.data.collections, key=lambda g: g.name):
        points, triangles = studio_bake.corners(group, graph, palette)
        indices.extend(i+len(vertices) for i in triangles)
        vertices.extend(points)
    colors = [(role, bytes.fromhex(rgb)) for role, rgb in palette]
    body = bytearray(pack("<H",len(vertices)))
    for ((x,y,z),_,mat), ao in zip(vertices, studio_bake.visibility(vertices,indices)):
        role, rgb = colors[mat]
        shade = .64 + .36*ao/255
        if role == "skin":
            shade *= .92
            # Warm the high cheeks, leaving the skin under the brim in shade.
            blush = exp(-((abs(x)-.06)/.027)**2 - ((z-1.602)/.02)**2)
            rgb = [rgb[0], rgb[1]*(1-.29*blush), rgb[2]*(1-.18*blush)]
        paint = [round(c*shade) for c in rgb]
        surface = {"knit":17,"metal":18}.get(role,0)
        body.extend(pack("<3h4B",round(1000*x),round(1000*z)-910,round(-1000*y),*paint,surface))
    body.extend(pack(f"<{len(indices)}H", *indices))
    OUT.write_bytes(body)
    print(OUT.name, len(vertices), "vertices,", len(indices)//3, "triangles")


if __name__ == "__main__":
    args = sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else []
    if "--bake" not in args:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        portrait()
        beanie()
        workwear()
        bpy.context.view_layer.update()
    bake()
    if "--save" in args:
        bpy.context.preferences.filepaths.save_version = 0
        bpy.ops.wm.save_as_mainfile(filepath=args[args.index("--save")+1], compress=True)
