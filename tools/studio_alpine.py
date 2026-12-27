"""Blender workshop for the mountain equipment in the Adventure inventory.

The local drawing grid uses millimetres, Y up, Z forward. The glider is a
deployed miniature. Probes and trail poles are shown folded for transport.
Repeated fittings share a collection across the matching catalogue variants.
"""

from math import cos, pi, sin, tau

from studio_mesh import box, loft, mesh, part, tube

FABRIC, SHADOW, LIGHT = "fabric:808080", "fabric:464646", "fabric:b3b3b3"
ACCENT, TRIM = "accent:808080", "accent:484848"
INK, RUBBER, WEB = "111b29", "243449", "415368"
METAL, POLISH, STEEL = "metal:b5c4d2", "metal:e4f0f9", "metal:73869d"
EDGE = "e8f4fd"
SIDES = (-1, 1)


def mm(p):
    return tuple(v * .001 for v in p)


def block(p, size, color, bevel=0):
    box("Insert", mm(p), mm(size), color, bevel / 1000)


def line(path, r, color, n=7):
    radius = mm(r) if isinstance(r, (tuple, list)) else r / 1000
    tube("Profil", [mm(p) for p in path], radius, color, n=n)


def turn(profile, color, x=0, z=0, n=12, power=1):
    rows = [mm((h, w, d[0] if d else w, x, z)) for h, w, *d in profile]
    loft("Coque", rows, color, n=n, power=power)


def rim(center, axes, r, color, n=14, plane="xy"):
    x, y, z = center
    ring = []
    for i in range(n):
        u, v = axes[0] * cos(tau*i/n), axes[1] * sin(tau*i/n)
        ring.append((x+u, y+v, z) if plane == "xy" else (x+u, y, z+v))
    line(ring + ring[:1], r, color, 6)


def plate(contour, z, thickness, color, bevel=0):
    """Laser-cut side profile with an optional chamfer."""
    count = len(contour)
    verts = [mm((x, y, z+s*thickness/2)) for s in SIDES for x, y in contour]
    faces = [tuple(reversed(range(count))), tuple(range(count, 2*count))]
    for i in range(count):
        j = (i+1) % count
        faces.append((i, j, j+count, i+count))
    obj = mesh("Plaque", verts, faces, color, smooth=False)
    if bevel:
        chamfer = obj.modifiers.new("Chanfrein", "BEVEL")
        chamfer.width = bevel / 1000
        chamfer.segments = 1


def grid(rows, color, smooth=True):
    n = len(rows[0])
    faces = [(a, a+1, a+n+1, a+n) for j in range(len(rows)-1) for i in range(n-1)
             for a in [j*n+i]]
    mesh("Panneau", [mm(p) for row in rows for p in row], faces, color, smooth=smooth)


def strap(path, width, color):
    grid([[tuple(p[i]+s*width[i]*.5 for i in range(3)) for s in SIDES] for p in path], color)


def mark(x, y, z, w, color=EDGE):
    """Small reflective ridge sewn or printed on the face."""
    for profile in [[(-.5, 0), (-.18, .47), (.11, 0), (-.04, 0), (-.18, .21), (-.34, 0)],
                    [(-.06, .4), (.08, .58), (.5, 0), (.35, 0), (.08, .36), (.02, .29)]]:
        plate([(x+w*u, y+w*v) for u, v in profile], z, 1, color)


def serial(value, x, y, z, height, paint=EDGE):
    """Stencil the nominal length onto the flat size panel."""
    segments = ("abcdef", "bc", "abged", "abgcd", "fgbc", "afgcd",
                "afgecd", "abc", "abcdefg", "abfgcd")
    strokes = {
        "a": (-.24, .5, .24, .5), "g": (-.24, 0, .24, 0), "d": (-.24, -.5, .24, -.5),
        "b": (.24, .5, .24, 0), "c": (.24, 0, .24, -.5),
        "f": (-.24, .5, -.24, 0), "e": (-.24, 0, -.24, -.5),
    }
    verts, faces = [], []
    for i, digit in enumerate(str(value)):
        center = x + (i-(len(str(value))-1)/2)*height*.78
        for key in segments[int(digit)]:
            x0, y0, x1, y1 = strokes[key]
            dx, dy = .14*(x1-x0), .14*(y1-y0)
            a = len(verts)
            for u, v in [(x0-dy, y0+dx), (x0+dy, y0-dx), (x1+dy, y1-dx), (x1-dy, y1+dx)]:
                verts.append(mm((center + height*u, y + height*v, z)))
            faces.append((a, a+1, a+2, a+3))
    mesh("Taille gravée", verts, faces, paint, smooth=False)


def shaped(rows, tint, name, smooth=False):
    """Join closed, non-circular sections with both end faces capped."""
    n = len(rows[0])
    faces = [tuple(reversed(range(n))), tuple(range((len(rows)-1)*n, len(rows)*n))]
    for j in range(len(rows)-1):
        for i in range(n):
            a, b = j*n+i, j*n+(i+1)%n
            faces.append((a, b, b+n, a+n))
    mesh(name, [mm(p) for row in rows for p in row], faces, tint, smooth=smooth)


def tooth(x, z, d, length, forward=False):
    # A folded V-section leaves a narrow spine between the ground edges.
    rows = []
    for h, width, ridge in [(0, 15, 3.5), (.38, 12, 4), (.68, 7, 3), (1, .6, .3)]:
        row = []
        for u, v in [(-width, 0), (-.18*width, ridge), (.18*width, ridge), (width, 0),
                     (width*.72, -2.7), (0, -1.6), (-width*.72, -2.7)]:
            if forward:
                row.append((x+u, 3+v-18*h-10*h*h, z+h*length))
            else:
                row.append((x+d*(v+13*h), 4-length*h, z+u+10*h))
        rows.append(row)
    shaped(rows, STEEL if forward else METAL, "Pointe emboutie")
    line([r[1] for r in rows], (.85, .95, .75, .2), POLISH, 4)


def binding(s, x):
    # Load-bearing webbing runs from the front bail to the ankle cuff.
    for d in SIDES:
        path = [(x+d*u, y, z) for u, y, z in
                [(45, 5, 58), (52, 18, 53), (54, 41, 31), (48, 69, 6),
                 (42, 87, -36), (39, 93, -96), (33, 75, -121)]]
        strap(path, (0, 15, 14), RUBBER)
        line(path, 2.4, WEB, 5)
        line([(x+d*39, 13, 57), (x+d*57, 13, 57)], 5, METAL, 8)
    path = [(x+u, y, z) for u, y, z in [(-49, 62, 11), (-37, 79, 6), (-20, 84, 3),
            (20, 84, 3), (37, 79, 6), (49, 62, 11)]]
    strap(path, (0, 0, 23), ACCENT)
    for d in SIDES:
        line([(u, y, z+d*10) for u, y, z in path], 1.5, TRIM, 5)
    block((x+s*14, 86, 3), (28, 8, 29), INK, 3)
    block((x+s*14, 91, 3), (22, 3, 24), METAL, 1)
    block((x+s*14, 93, 3), (10, 2, 19), WEB)
    block((x+s*14, 95, 4), (13, 2, 4), POLISH)


def crampons():
    part("a-spike")
    for s in SIDES:
        x = s*67
        # The sprung coloured pads are recessed inside a steel exoskeleton.
        for z, w, d in [(-91, 42, 49), (86, 51, 61)]:
            turn([(-8, w-3, d-3), (-5, w, d), (6, w, d), (9, w-4, d-4)],
                 STEEL, x, z, 16, .63)
            turn([(-11, w-12, d-12), (-7, w-7, d-7), (10, w-7, d-7), (14, w-12, d-12)],
                 FABRIC, x, z, 16, .68)
            for side in SIDES:
                pad = [(x+side*w*u, 9.5, z+d*v) for u, v in
                       [(.42, -.91), (.74, -.78), (.89, -.54), (.93, 0),
                        (.89, .54), (.74, .78), (.42, .91)]]
                line(pad, 2.2, POLISH, 5)
                for v in (-.58, .58):
                    a, c = x+side*w*.76, z+d*v
                    line([(a, 8, c), (a, 15, c)], 5.2, METAL, 8)
                    line([(a, 14, c), (a, 16, c)], 2.5, INK, 6)
            for j in (-1, 0, 1):
                line([(x-w*.54, 14, z+j*14), (x, 14, z+j*14+5),
                      (x+w*.54, 14, z+j*14)], 2, SHADOW, 5)
            rim((x, -11, z), (w-20, d-21), 2.5, SHADOW, 12, "xz")
            line([(x, -11, z), (x, -13, z)], 10, LIGHT, 6)
            line([(x, -13, z), (x, -14, z)], 6, SHADOW, 6)
        for d in SIDES:
            for z in (-121, -66, 53, 116):
                tooth(x+d*(45 if z > 0 else 37), z, d, 40)
            tooth(x+d*27, 131, d, 59, True)
        binding(s, x)
    part("a-bar")
    for s in SIDES:
        x = s*67
        block((x, 0, 0), (26, 6, 178), STEEL, 2)
        for z in range(-39, 23, 12):
            line([(x, -4, z), (x, 4, z)], 4, INK, 8)
        for d in SIDES:
            block((x+d*10, 3, -9), (2, 2, 74), POLISH)
    part("a-cord")
    for s in SIDES:
        for d in SIDES:
            line([(s*67+d*u, 3, z) for u, z in [(21,-56),(23,-39),(11,12),(21,42)]],
                 4.5, ACCENT, 8)
        block((s*67, 3, -35), (51, 12, 13), INK, 3)
    part("a-twelve")
    for s in SIDES:
        for d in SIDES:
            tooth(s*67+d*50, 85, d, 43)
    for wire in (False, True):
        part("a-wire" if wire else "a-basket")
        for s in SIDES:
            x = s*67
            arc = [(x-47, 5, 89), (x-50, 30, 101), (x-38, 45, 123),
                   (x-20, 48, 135), (x+20, 48, 135), (x+38, 45, 123),
                   (x+50, 30, 101), (x+47, 5, 89)]
            line(arc, 4 if wire else 7, POLISH if wire else INK)
            if wire:
                line(arc[3:5], 5.8, WEB, 8)
            else:
                line([(x-48, 8, 61), (x-39, 44, 80), (x-27, 55, 96),
                      (x+27, 55, 96), (x+39, 44, 80), (x+48, 8, 61)], 6, RUBBER)
                block((x, 53, 114), (27, 9, 47), ACCENT, 4)
                for z in (105, 115, 125):
                    block((x, 58, z), (17, 2, 4), TRIM)
    for lever in (False, True):
        part("a-lever" if lever else "a-flex")
        for s in SIDES:
            x = s*67
            line([(x-37, 5, -85), (x-42, 48, -107), (x-31, 72, -128),
                  (x+31, 72, -128), (x+42, 48, -107), (x+37, 5, -85)],
                 4 if lever else 8, POLISH if lever else RUBBER)
            if lever:
                block((x, 85, -129), (55, 63, 16), INK, 6)
                block((x, 115, -132), (44, 21, 28), ACCENT, 4)
                for y in (78, 89, 100):
                    block((x, y, -119), (36, 4, 5), STEEL)
                line([(x-34, 63, -118), (x+34, 63, -118)], 6, METAL)
            else:
                line([(x-41, 41, -105), (x-42, 89, -107), (x-28, 105, -112),
                      (x+28, 105, -112), (x+42, 89, -107), (x+41, 41, -105)], 7, WEB)
                block((x, 89, -119), (34, 40, 23), ACCENT, 6)


def pick(kind):
    # A short forged pick, a steeper technical blade and a straight walking
    # axe use different ground edges. Fit serrations to the descending curve.
    part("a-" + kind)
    technical, compact = kind == "gully", kind == "ride"
    span = 116 if compact else 149 if technical else 138
    drop = 146 if technical else 89 if compact else 114

    def edge(t, thickness=0):
        height = 266 - (drop-30)*t**1.78
        return -24 - (span-24)*t, height + thickness*(1-t**1.8)

    outline = [edge(i/8, 30) for i in range(8, -1, -1)]
    outline.extend([(20, 298), (38, 290), (42, 274), (23, 262), edge(0)])
    for i in range(8):
        x, y = edge(.24+i*.091)
        outline.extend([(x, y+1), (x-2, y-8)])
    outline.append(edge(.961))
    plate(outline, 0, 10, STEEL, 1)
    for d in SIDES:
        grid([[(x, y, d*5.25) for x, y in (edge(i/10, 20), edge(i/10, 26))]
              for i in range(10)], POLISH, False)
        # Chamfered triangular lightening slot and etched bevel.
        plate([edge(.18, 8), edge(.49, 9), edge(.24, 19)], 5.3*d, .7, INK)
        line([(*edge(.18, 8), 6*d), (*edge(.49, 9), 6*d)], 1.3, METAL, 5)
    # The adze opens from a narrow forged heel to a curved ground lip.
    end = 74 if technical or compact else 103
    width = 25 if technical else 34 if compact else 47
    rows = []
    for u, h, w, thick in [(21, 290, 9, 14), (48, 289, 18, 8),
                           (end-8, 275, width, 5), (end, 267, width, 1)]:
        row = [(u, h-6, -w), (u+4, h, 0), (u, h-6, w)]
        rows.append(row+[(x, y-thick, z) for x, y, z in reversed(row)])
    shaped(rows, METAL, "Panne")
    line(rows[-1][:3], 1.6, POLISH, 5)
    plate([(-34, 272), (-24, 294), (-11, 300), (20, 299), (30, 278),
           (18, 239), (-11, 235)], 0, 31, RUBBER if technical else SHADOW, 3)
    for x, y, r in [(-14, 277, 10), (13, 281, 6), (0, 253, 5)]:
        line([(x, y, -16), (x, y, 16)], r, METAL, 12)
        line([(x, y, -17), (x, y, 17)], r*.64, INK, 8)
    if technical:
        for i in range(4):
            x, y = edge(.14+i*.11, 28)
            plate([(x, y), (x-5, y+8), (x-10, y-7)], 0, 8, METAL, .8)


def shaft(name, bend):
    part("a-" + name)
    # The hand follows the ellipse of the tube rather than a round dowel.
    path = [(252, 0), (221, 0), (175, .1), (129, .34), (69, .79),
            (42, .94), (15, 1), (-243, 1)]
    loft("Manche", [mm((h, 17, 14, bend*u, 0)) for h, u in reversed(path)],
         FABRIC, 12, .76)
    for side in SIDES:
        line([(bend*u+side*12, h, 10.4) for h, u in path[1:]], 1.1, LIGHT, 5)
    for y, h, color in [(218, 9, INK), (206, 10, ACCENT), (199, 4, EDGE)]:
        u = bend * max(0, 221-y-h/2)/460
        turn([(y, 18.6, 15.6), (y+h, 18.6, 15.6)], color, u, n=12, power=.76)
    for i in range(3):
        y = 176 - 16*i
        x = bend*(.126+i*.082)
        # Follow the bend as well as the curvature across the shaft.
        def transfer(dx, dy):
            return x+dx-bend*(dy+6)*.005, y+dy, 14.55-.026*dx*dx
        grid([[transfer(u, v-7+abs(u)*.72) for u in (-10, -5, 0, 5, 10)]
              for v in (0, -6)], ACCENT)
    mark(bend, -65, 14, 22)
    # A flattened spike with visible side flats.
    turn([(-300, .5, 1), (-272, 13, 6), (-255, 17, 12), (-241, 17, 14)], METAL, bend, n=8)
    line([(bend, -259, -12), (bend, -259, 12)], 5, POLISH, 9)
    line([(bend, -259, -13), (bend, -259, 13)], 3, INK, 8)
    turn([(-252, 17, 14), (-246, 18, 15), (-234, 18, 15)], INK, bend)


def axes():
    for kind in ("ride", "gully", "summit"):
        pick(kind)
    for group, bend in (("shaft", 0), ("curve", 35), ("steep", 68)):
        shaft(group, bend)
    part("a-grip")
    turn([(-245, 23), (-231, 25), (-214, 19), (-165, 21), (-106, 19), (-89, 17)],
         RUBBER, 35, n=14)
    for y in range(-218, -109, 16):
        turn([(y, 19), (y+4, 22), (y+8, 20)], INK, 35, n=10)
    for y in (-235, -103):
        turn([(y, 24 if y < -200 else 19), (y+5, 24 if y < -200 else 19)], ACCENT, 35)
    part("a-rest")
    plate([(44, -248), (80, -251), (124, -222), (121, -206), (84, -221),
           (52, -194), (43, -207)], 0, 38, ACCENT, 3)
    plate([(70, -247), (89, -222), (119, -215)], 19, 2, INK)
    line([(57, -230, -21), (57, -230, 21)], 6, METAL)
    for y in range(-186, -96, 14):
        turn([(y, 18, 15), (y+5, 19, 16)], SHADOW, 68, power=.76)
    for cm in (60, 68, 75):
        part("a-cm" + str(cm))
        block((0, -13, 14), (25, 27, 2), SHADOW, .8)
        serial(cm, 0, -13, 15.3, 15)
        for i in range((60, 68, 75).index(cm)+1):
            turn([(-212+i*15, 17.7, 14.7), (-204+i*15, 17.7, 14.7)], ACCENT, power=.77)


def handle(kind, s):
    x = 95*s
    # Different moulds for the extended EVA, compact foam and two-tone grips.
    alloy, distance = kind == "clamp", kind == "distance"
    base = 41 if distance else 77 if alloy else 97
    sections = [(base, 13, 14, 0), (base+4, 17, 16, 0), (base+11, 16, 16, 0),
                (124, 15, 17, 1), (156, 16, 18, 2), (179, 14, 17, 2),
                (192, 16, 18, 4), (203, 19, 20, 7), (215, 17, 17, 9)]
    loft("Poignée", [mm((h, w, d, x+s*u, 0)) for h, w, d, u in sections],
         "d89b61" if alloy else WEB if distance else RUBBER, 12, .8)
    for i in range(6 if distance else 3):
        y = base+13+11*i
        turn([(y, 17, 18), (y+5, 17.8, 18.5)], INK, x+s, n=12, power=.8)
    turn([(201, 20, 21), (210, 21, 21), (216, 19, 17), (221, 12, 12)],
         FABRIC if alloy else ACCENT, x+s*8, n=14)
    block((x+s*8, 217, 8), (17, 8, 16), INK, 3)
    line([(x+s*5, 189, -18), (x+s*5, 189, 18)], 5, STEEL, 9)
    # Strap folds outwards, rolls over at the wrist and doubles back.
    loop = [(10, 192, -6), (31, 197, -13), (55, 187, -17), (71, 163, -19),
            (82, 124, -13), (79, 88, 3), (65, 72, 17), (48, 73, 26),
            (35, 101, 34), (32, 150, 21), (24, 178, 13), (9, 190, 9)]
    width = 15 if distance else 11
    band = []
    for i, (u, h, z) in enumerate(loop):
        v = pi*i/(len(loop)-1)
        w = width*(.55 + .45*sin(v))
        band.append([(x+s*(u+k*w*sin(v)), h+k*w*cos(v), z+k*w*.36) for k in (-1, 1)])
    grid(band, ACCENT if distance else RUBBER)
    for i in (0, 1):
        line([row[i] for row in band], 1.5, INK if distance else ACCENT, 5)
    block((x+33*s, 141, 24), (28, 20, 10), INK, 3)
    block((x+33*s, 141, 29), (18, 9, 3), METAL, 1)
    if alloy:
        block((x+2*s, 156, 17), (18, 42, 6), INK, 3)
        mark(x+2*s, 151, 20, 13)


def poles():
    part("a-poles")
    for s in SIDES:
        x = 70*s
        # The shock cord keeps all three shafts linked while folded.
        for j in range(3):
            u = x+(1-j)*25*s
            top = (121, 186, 178)[j]
            turn([(-180, 7), (-173, 9), (top-10, 8.3), (top, 8.3)], FABRIC, u, n=12)
            line([(u+s*5, -168, 7), (u+s*5, top-22, 7)], .74, LIGHT, 4)
            for y in (-163, top-49):
                turn([(y, 9.2), (y+17, 9.2)], ACCENT, u, n=10)
                turn([(y+19, 9.1), (y+23, 9.1)], POLISH, u, n=10)
            turn([(-183, 7), (-180, 10), (-169, 10)], RUBBER, u, n=10)
            if j:
                turn([(top-18, 9), (top-10, 10), (top, 9), (top+13, 5)], METAL, u, n=10)
                turn([(top-8, 10), (top-3, 10)], INK, u, n=10)
        line([(x+s*u, h, 0) for u, h in [(25,-181),(25,-191),(19,-198),(6,-198),
                                          (0,-191),(0,-181)]], 3, WEB)
        line([(x-s*u, h, 0) for u, h in [(0,197),(0,208),(6,214),(18,215),
                                          (24,210),(25,190)]], 3, WEB)
        turn([(-244, 2.5), (-230, 5), (-205, 7)], STEEL, x-25*s, n=8)
        turn([(-226, 6), (-212, 10), (-201, 12), (-180, 9)], INK, x-25*s)
        turn([(-212, 9), (-207, 22), (-202, 22), (-199, 10)], RUBBER, x-25*s)
        turn([(-222, 8), (-218, 9)], METAL, x-25*s)
        for y in (-112, 6):
            turn([(y, 38, 13), (y+3, 39, 15), (y+26, 39, 15), (y+29, 38, 13)],
                 INK, x, n=12, power=.46)
            block((x, y+14, 16), (42, 22, 4), ACCENT if y > 0 else WEB, 1.5)
            if y > 0:
                mark(x, y+9, 18.5, 21, INK)
            for dx in SIDES:
                block((x+dx*28, y+14, 13), (4, 17, 4), STEEL)
    for kind in ("carbon", "distance", "clamp"):
        part("a-" + kind)
        for s in SIDES:
            handle(kind, s)
            if kind == "clamp":
                block((s*70, -34, 6), (70, 28, 19), RUBBER, 5)
                block((s*63, -34, 17), (42, 13, 6), METAL, 2)
                line([(s*91, -34, 13), (s*91, -34, 20)], 6, ACCENT, 8)
            else:
                for i in range(8):
                    y = -71+i*9
                    line([(s*70-7, y, 5), (s*70, y+4, 9), (s*70+7, y+7, 5)],
                         1.3, ACCENT if i%3 == 0 else LIGHT, 4)
    for length in (110, 120, 130):
        part("a-cm" + str(length))
        for s in SIDES:
            serial(length, 70*s, -98, 18.5, 15)
            for i in range((length-100)//10):
                y = 55+i*17
                turn([(y, 9.5), (y+10, 9.5)], ACCENT, s*45, n=9)


def helmet():
    part("a-helmet")
    profile = [(-12, 125, 143), (-4, 130, 151), (15, 130, 152), (44, 125, 145),
               (77, 111, 127), (101, 88, 104), (118, 52, 62), (123, 16, 21)]
    # The shell and liner rise over the ears and visor. Keep openings for vents.
    def patch(i, row, scale=1):
        a = i*tau/32
        y, w, d = profile[row]
        rise = (13*cos(a) + 10*sin(a)**2) * max(0, 1-row/6)
        return w*sin(a)*scale, y+rise, d*cos(a)*scale

    grid([[patch(i, j) for i in range(33)] for j in (0, 1)], INK)
    shell = [mm(patch(i, j)) for j in range(1, len(profile)) for i in range(32)]
    faces = []
    for j in range(1, len(profile)-1):
        for i in range(32):
            side = min(i, 31-i)
            vent = (j == 3 and side in (4, 5, 8, 9, 12, 13)) or (j == 5 and side in (2, 6, 10))
            if vent:
                corners = [(i, j), (i+1, j), (i+1, j+1), (i, j+1), (i, j)]
                grid([[patch(u, v, s) for u, v in corners] for s in (1, .9)], RUBBER, False)
            else:
                a = (j-1)*32 + i
                b = (j-1)*32 + (i+1)%32
                faces.append((a, b, b+32, a+32))
    mesh("Calotte ventilée", shell, faces, FABRIC)
    turn([(0, 119, 134), (40, 116, 135), (86, 93, 107), (114, 39, 54)], INK, n=20)
    turn([(117, 41, 52), (124, 13, 15)], FABRIC, n=16)
    mark(0, 36, 152, 55)
    for s in SIDES:
        for j in (1, 2):
            line([(x*1.012, y, z*1.012) for x, y, z in
                  [patch(s*u, j) for u in (5, 6, 7, 8, 9, 10, 11)]], 2.3, ACCENT, 5)
        for z in (-87, 80):
            x = s*106
            block((x, 25, z), (18, 29, 19), INK, 4)
            block((x+s*8, 25, z), (5, 14, 11), ACCENT)
            strap([(x, 15, z), (s*114, -21, z), (s*92, -83, 16)], (0, 0, 16), RUBBER)
        block((s*92, -83, 14), (15, 20, 21), ACCENT, 3)
        strap([(s*92, -82, 16), (s*65, -120, 45), (s*36, -139, 62),
               (0, -141, 65)], (0, 6, 17), WEB)
    block((0, -141, 65), (44, 17, 26), INK, 5)
    block((0, -140, 79), (23, 9, 4), ACCENT)


def clip(x, y, frame, gate, flip=1, locking=False, size=1, z=0):
    """Asymmetric D with a sprung gate and an optional screw sleeve."""
    def at(u, v, w=0):
        return x + u*size*flip, y + v*size*flip, z + w*size
    spine = [(23, 23), (25, 31), (22, 40), (15, 44), (6, 45), (-16, 41),
             (-23, 35), (-25, 26), (-23, 10), (-18, -8), (-9, -35),
             (-4, -42), (5, -44), (13, -40), (17, -32), (17, -22)]
    line([at(u, v) for u, v in spine], 5.6*size, frame, 7)
    line([at(17, -25), at(23, 27)], 5.2*size, gate, 7)
    line([at(17, -24, -6), at(17, -24, 6)], 3*size, STEEL, 6)
    if locking:
        # Raised rib and tapered collars give the forged stock its I-section.
        for w in (-4.9, 4.9):
            line([at(u, v, w) for u, v in spine[5:12]],
                 [r*size for r in (1, 2.4, 2.6, 2.1, 1.8, 2.1, 1)], SHADOW, 5)
        line([at(18, -15), at(19, -10), at(22, 15), at(22, 19)],
             [r*size for r in (5.4, 9, 9, 5.4)], ACCENT, 12)
        for v in (-8, -3, 2, 7, 12):
            line([at(20+v*.12, v), at(20+v*.12, v+2)], 9.6*size, TRIM, 10)
        line([at(23, 22), at(25, 30)], 6*size, RUBBER, 8)


def hardware():
    part("a-lock")
    for s in SIDES:
        clip(s*37, s*9, FABRIC if s < 0 else METAL, EDGE, s, True, 1.16)
    part("a-draw")
    for i in range(6):
        x, y = (i-2.5)*65, (i%2-.5)*60
        clip(x, y+89, METAL, FABRIC)
        clip(x, y-89, FABRIC, EDGE, -1)
        plate([(x+u, y+v) for u, v in [(-8, -49), (7, -51), (10, -41), (7, -29),
              (7, 29), (10, 43), (6, 53), (-8, 51), (-11, 42), (-7, 27), (-7, -25)]], 0, 14, RUBBER)
        for side in SIDES:
            block((x, y, side*7), (7, 72, 2), ACCENT)
        for j in (-28, -22, 22, 28):
            block((x, y+j, 8), (14, 2, 2), EDGE)
    part("a-ferrata")
    for s in SIDES:
        clip(s*94, 171, FABRIC, METAL, 1, True, 1.33)
        line([(s*94-29, 209, 0), (s*94-32, 189, 0), (s*94-22, 151, 0)],
             (6, 10, 6), RUBBER, 6)
        # Gathered elastic branches with contrasting woven ribs.
        branch, radii = [], []
        for i in range(52):
            t = i/51
            branch.append((s*(9 + 85*t + 8*sin(10*t)), -69+180*t, 8*sin(8*t)))
            radii.append(13 if i % 2 else 9)
        line(branch, radii, ACCENT, 6)
        for k in range(2, 51, 4):
            line([branch[k], branch[k+1]], 12, TRIM, 5)
        block((s*94, 108, 0), (23, 35, 18), INK, 4)
    rim((0, -186, 0), (24, 55), 8, WEB)
    block((0, -121, 0), (89, 113, 48), RUBBER, 15)
    block((0, -117, 23), (72, 85, 7), FABRIC, 3)
    mark(0, -125, 27, 38)
    for x in (-30, 30):
        block((x, -113, 27), (3, 73, 2), LIGHT)
    part("a-belay")
    # Twin friction channels and the wire keeper of a tubular belay device.
    for s in SIDES:
        for y in (0, 25):
            rim((s*14, y, 0), (13, 24), 4, FABRIC, 12, "xz")
        grid([[(s*14+13*cos(tau*i/12), y, 24*sin(tau*i/12)) for i in range(13)]
              for y in (0, 25)], SHADOW)
        for z in (20, 24):
            line([(s*23, 27, z), (s*14, 21, z+2), (s*4, 27, z)], 2, METAL, 5)
        block((s*28, 12, 0), (6, 19, 30), FABRIC, 2)
    line([(-25, 8, -3), (-26, -18, 0), (-18, -51, 0), (-9, -62, 0), (6, -63, 0),
          (17, -54, 0), (27, -16, 0), (25, 7, 0)], 3.5, RUBBER)
    line([(-31, 12, 0), (31, 12, 0)], 3, ACCENT, 8)


def rope():
    part("a-rope")
    # A butterfly coil. Several strands pass behind the centre wrap.
    for i in range(12):
        depth = (i//4 - 1)*15
        radius = 68 + i%4*15
        path = []
        for j in range(28):
            a = tau*j/28
            bend = .70 + .30*sin(a)**2
            x = radius*sin(a)*bend + 4*sin(3*a+i)
            y = (139 + i%4*15)*cos(a) + 10*sin(2*a+i)
            z = depth + 5*sin(a+i)
            path.append((x, y, z))
        line(path + path[:1], 8, LIGHT if i%4 == 2 else FABRIC, 7)
        # Intermittent coloured tracer yarn on the visible coil.
        if i//4 != 1:
            s = 1 if i//4 else -1
            for j in range(1, 28, 2):
                x, y, z = path[j]
                u, v = 5*sin(tau*j/28), 5*cos(tau*j/28)
                line([(x-u, y-v, z+6*s), (x+u, y+v, z+7*s)], 1.65, ACCENT, 4)
    for i in range(-3, 4):
        turn([(i*13-6, 93, 34), (i*13, 96, 38), (i*13+6, 94, 34)],
             ACCENT if abs(i) == 3 else SHADOW, n=14, power=.54)
    block((0, 0, 39), (107, 48, 9), INK, 4)
    mark(-28, -10, 44, 34)
    for y in (-18, 18):
        block((0, y, 44), (88, 1.5, 1), WEB)
    line([(-53, 38, 17), (-44, 87, 10), (-11, 117, 18), (18, 110, 14),
          (41, 90, 8), (57, 34, 16)], 7, ACCENT, 7)
    line([(41, -38, 24), (45, -88, 39), (63, -118, 47)], 7, FABRIC, 7)
    line([(60, -113, 46), (72, -133, 49)], 8, ACCENT)
    for length in (30, 40, 60):
        part("a-m" + str(length))
        serial(length, 19, 0, 44.6, 26)
    part("a-sling")
    for s in SIDES:
        path = [(s*x, y, z) for x, y, z in
                [(47, 21, -17), (78, 118, -15), (64, 194, 0), (26, 227, 2), (0, 227, 2)]]
        strap(path, (17, 13, 3), WEB)
        line(path, 3, ACCENT, 5)
        block((s*67, 171, 4), (28, 22, 46), INK, 4)
        block((s*67, 171, 27), (22, 9, 3), ACCENT)


def harness():
    part("a-harness")
    # Padded waist tapers towards the reinforced tie-in point.
    def belt(a, v, lift=0):
        width = 60 - 23*cos(a)
        return ((182+lift)*sin(a), 86 + width*v - 15*cos(a), (126+lift)*cos(a))
    belt_angles = [tau*i/36 for i in range(37)]
    grid([[belt(a, h, r) for a in belt_angles] for h, r in
          [(-1, -8), (-1, 0), (-.8, 5), (0, 8), (.8, 5), (1, 0), (1, -8), (-1, -8)]], FABRIC)
    for h in (-1, 1):
        line([belt(a, h) for a in belt_angles], 4, SHADOW, 5)
    grid([[belt(a, h, 11) for a in belt_angles] for h in (-.26, .26)], RUBBER)
    for s in SIDES:
        # Contrasting bands and webbing slots follow the actual waist profile.
        for edge in (-1, 1):
            line([belt(s*a, .74*edge, 6) for a in belt_angles[:19]], 1.6, LIGHT, 4)
        for j in range(4):
            a = s*(.88 + j*.19)
            strap([belt(a, h, r) for h, r in [(-.54, 6), (-.34, 13), (.34, 13), (.54, 6)]],
                  (9, 0, -s*14), SHADOW)
        # Tilt both leg loops so the inner straps reach the belay loop.
        def leg(a, v, radius):
            return (s*106+radius*sin(a), -110+v+19*cos(a)-s*10*sin(a), radius*.89*cos(a))
        angles = [tau*i/22 for i in range(23)]
        grid([[leg(a, h, r) for a in angles] for h, r in
              [(-27, 85), (-29, 98), (-19, 100), (19, 100), (28, 97), (27, 85), (-27, 85)]], SHADOW)
        for h in (-27, 27):
            line([leg(a, h, 98) for a in angles], 3.5, FABRIC, 5)
        grid([[leg(a, h, 102) for a in angles] for h in (-9, 9)], RUBBER)
        for edge in (-1, 1):
            line([leg(a, edge*22, 99) for a in angles], 1.7, LIGHT, 4)
        for x, y, z in [(s*114, -91, 91), (s*89, 73, 120)]:
            block((x, y, z), (47, 35, 10), METAL, 4)
            for dx in (-9, 9):
                block((x+dx, y, z+5), (12, 21, 4), INK)
        strap([(s*116, -92, 96), (s*63, -78, 123), (s*16, -39, 139), (0, -33, 137)],
              (16, 16, 0), WEB)
        strap([(s*119, -107, -80), (s*112, 62, -108)], (25, 0, 0), INK)
        for rear in (False, True):
            arc = [(s*139, 49, 89), (s*162, 5, 116), (s*196, -7, 85),
                   (s*218, -8, 33), (s*220, 2, 6), (s*187, 49, 7)]
            line([(x, y, -z if rear else z) for x, y, z in arc], 6, ACCENT)
        line([(s*45, 70, 134), (s*29, 45, 148), (0, 41, 148)], 11, WEB)
    rim((0, 6, 151), (21, 55), 9, ACCENT)
    block((0, 65, 143), (55, 39, 14), INK, 3)
    mark(0, 56, 151, 32)
    part("a-club")
    for s in SIDES:
        block((s*111, -90, 90), (63, 46, 14), FABRIC, 5)
        block((s*111, -90, 98), (44, 21, 6), ACCENT, 2)
        line([(s*174, 56, 37), (s*190, 25, 47), (s*192, 7, 57),
              (s*167, -15, 60), (s*147, 2, 83), (s*140, 50, 93)], 7, METAL)


def glacier():
    part("a-screw")
    for s in SIDES:
        x = s*44
        # Hollow toothed barrel, helical thread, hanger and folding crank.
        turn([(-104, 8), (-104, 12), (53, 12), (57, 15), (69, 15),
              (70, 8), (-104, 8)], METAL, x, n=14)
        for j in range(4):
            a = tau*j/4
            line([(x+10*sin(a), -101, 10*cos(a)), (x+10*sin(a+.33), -111, 10*cos(a+.33))],
                 (4, .45), EDGE, 4)
        line([(x+12*cos(i*pi/6), -98+i*1.14, 12*sin(i*pi/6)) for i in range(104)],
             2.45, STEEL, 5)
        turn([(56, 16), (62, 18), (73, 17), (77, 12)], FABRIC, x)
        rim((x, 95, 0), (21, 23), 6, METAL)
        line([(x, 63, 9), (x+s*28, 73, 12), (x+s*29, 55, 16)], 5, STEEL)
        line([(x+s*29, 64, 16), (x+s*29, 41, 17)], 7, ACCENT if s < 0 else FABRIC)
    part("a-probe")
    for i in range(6):
        x = (i-2.5)*18
        y = 172 + i%2*13
        turn([(-y, 6), (y-14, 6), (y, 5)], FABRIC if i < 4 else METAL, x, n=9)
        for h in range(-149, 166, 50):
            turn([(h, 6.6), (h+7, 6.6)], INK if i < 4 else FABRIC, x, n=8)
        turn([(y-10, 7), (y, 7), (y+12, 4)], STEEL, x, n=8)
        if i < 5:
            s = (-1)**i
            line([(x, s*y, 0), (x, s*203, 0), (x+9, s*211, 0),
                  (x+18, s*203, 0), (x+18, s*165, 0)], 2.7, WEB, 5)
    for y in (-83, 61):
        block((0, y, 0), (110, 28, 21), RUBBER, 5)
        block((0, y, 11), (49, 17, 3), ACCENT, 1)
    turn([(-214, .5), (-175, 9), (-169, 7)], METAL, -45)
    line([(45, -172, 0), (58, -199, 0), (85, -175, 0), (81, -62, 0), (51, 61, 0)],
         4, ACCENT)
    part("a-haul")
    clip(-54, 38, METAL, STEEL, 1, True, 1.24)
    clip(46, 34, METAL, STEEL, -1, True, 1.15)
    for s in SIDES:
        x = s*51
        for z in SIDES:
            plate([(x-26, -48), (x-25, -13), (x-12, 7), (x+12, 7), (x+25, -13),
                   (x+26, -48), (x+17, -61), (x-13, -65)], z*15, 5, FABRIC, 2)
        line([(x, -36, -18), (x, -36, 18)], 17, INK, 12)
        line([(x, -36, -20), (x, -36, 20)], 11, EDGE, 12)
        line([(x, -36, -23), (x, -36, 23)], 5, STEEL, 8)
    for j in range(4):
        rim((0, -61, -22-j*7), (60+j*3, 32+j*2), 4, ACCENT if j != 2 else LIGHT, 16)


def snow():
    part("a-snowshoe")
    # Tubular rails with a kicked-up toe and a recessed fabric deck.
    stations = [(-295, 15, 8), (-274, 42, 3), (-230, 64, 0), (-131, 79, 0),
                (-60, 82, 0), (12, 87, 0), (101, 100, 0), (161, 98, 3),
                (209, 94, 15), (257, 74, 37), (282, 46, 60), (294, 14, 69)]
    for s in SIDES:
        x = s*116
        rail = [(x+d*w, y, z) for d in SIDES for y, w, z in stations[::d]]
        line(rail + rail[:1], 10, FABRIC, 9)
        for group in (stations[1:8], stations[8:-1]):
            grid([[(x+u*w, y, z-8*(1-u*u)) for u in (-1, -.65, 0, .65, 1)]
                  for y, w, z in group], WEB)
        for d in SIDES:
            line([(x+d*w*.68, y, z-4) for y, w, z in stations[1:8]], 6, RUBBER)
            for y, w, z in stations[2:10:2]:
                line([(x+d*(w-17), y, z+6), (x+d*(w+6), y, z+9),
                      (x+d*(w+10), y, z-7), (x+d*(w-27), y, z-11)], 7, INK, 5)
            for y in (-181, -121, 59, 113):
                line([(x+d*52, y, -6), (x+d*61, y, -35)], (12, 1), STEEL, 4)
        line([(x-93, 93, -3), (x+93, 93, -3)], 8, METAL, 8)
        block((x, 1, 4), (102, 300, 23), INK, 10)
        for y in (-110, -80, -50, 60, 92):
            block((x, y, 17), (89, 11, 6), STEEL, 1)
        for y in (16, 113):
            u = [(x-54, y, 8), (x-58, y, 44), (x-36, y, 61), (x-12, y, 67),
                 (x+17, y, 67), (x+43, y, 55), (x+59, y, 43), (x+55, y, 6)]
            strap(u, (0, 40, 0), ACCENT)
            for edge in (-19, 19):
                line([(a, b+edge, c) for a, b, c in u], 3, TRIM, 5)
            block((x+4, y, 68), (38, 48, 12), INK, 4)
            block((x+4, y, 76), (25, 26, 6), METAL, 2)
        for y, w, z in stations[2:4]:
            line([(x-w*.72, y, z+3), (x, y+20, z+2), (x+w*.72, y, z+3)], 5, METAL, 6)
        for j in range(6):
            y = 201 + 8*j
            z = 10 + j*4
            line([(x-36+j*3, y, z), (x+36-j*3, y, z)], 2.5, RUBBER, 5)
        line([(x-49, -32, 19), (x-54, -129, 55), (x-38, -146, 57),
              (x+36, -146, 57), (x+51, -129, 55), (x+49, -32, 19)], 9, RUBBER)
        block((x, -145, 57), (57, 14, 23), FABRIC, 4)
    part("a-gaiter")
    for s in SIDES:
        x = s*82
        # The lower hem flares over the instep. A strap passes under the boot.
        levels = [(-132, 72, 81, x, 12), (-113, 69, 78, x, 10), (-68, 61, 58, x, 2),
                  (-43, 53, 56, x, 0), (-32, 58, 60, x, 2), (-21, 54, 53, x, 0),
                  (-9, 60, 62, x, 0), (18, 59, 64, x, 0), (56, 67, 70, x, -4),
                  (98, 73, 72, x, -5), (121, 71, 70, x, -4), (129, 67, 69, x, -4)]
        for rows, color in [(levels[:4], RUBBER), (levels[3:], FABRIC)]:
            grid([[(cx+sin(tau*i/18)*a, y, cz+cos(tau*i/18)*b) for i in range(19)]
                  for y, a, b, cx, cz in rows], color)
        path = [(x, y, cz+b+3) for y, a, b, cx, cz in levels]
        strap(path, (26, 0, 0), RUBBER)
        line([(u+s*11, y, z) for u, y, z in path], 3, ACCENT, 5)
        for u, y, z in path[1:-1]:
            block((u-5*s, y, z+1), (12, 4, 3), STEEL)
        block((x, 82, 71), (14, 23, 7), STEEL, 2)
        line([(x, 91, 74), (x, 73, 89), (x, 56, 90)], 3, ACCENT, 6)
        for h in (47, 57):
            line([(x+s*65, h, 5), (x+s*58, h+4, 33), (x+s*36, h+9, 57)],
                 2.8, EDGE, 5)
        turn([(98, 74, 74), (118, 73, 74), (120, 63, 64), (82, 62, 63)], INK, x, -5, 16)
        rim((x, 127, -4), (68, 69), 4, ACCENT, 18, "xz")
        block((x, 109, 72), (39, 26, 12), STEEL, 4)
        block((x, 110, 79), (23, 15, 5), INK)
        line([(x-66, -87, 0), (x-61, -156, 0), (x-44, -173, 0),
              (x+46, -173, 0), (x+62, -159, 0), (x+66, -91, 0)], 7, INK, 7)


def glider():
    part("a-glider")
    # Each inflated cell has a round leading edge, a tapered trailing edge
    # and shared seams with the next cell along the arched wingspan.
    count = 34

    def canopy(t, u, v):
        a = (2*t/count-1)*1.31
        chord = 276 - 102*sin(a)**2
        radius = 523 + v*chord + (8 if v > .02 else -3)*sin(pi*t)**2
        return radius*sin(a), radius*cos(a) - 25*sin(a)**2, (u-.5)*chord-67*sin(a)**2

    section = [(0, 0), (.19, .092), (.47, .148), (.74, .141), (.91, .104),
               (1, .051), (.98, 0), (.78, -.019), (.43, -.022), (0, 0)]
    for i in range(count):
        color = FABRIC if 3 <= i < count-3 else SHADOW
        rows = [[canopy(i+j/2, u, v) for u, v in section] for j in range(3)]
        grid([row[:4] for row in rows], ACCENT if i in (3, 4, 29, 30) else color)
        grid([row[3:7] for row in rows], ACCENT if 5 < i < 28 else EDGE)
        grid([row[6:] for row in rows], color)
        if i in (0, count-1):
            mesh("Saumon", [mm(p) for p in rows[0 if not i else -1][:-1]],
                 [tuple(range(len(section)-1))], INK)
    for s in SIDES:
        for j in range(4):
            anchor = (s*48, -179, 2)
            v = (s*(93+86*j), 167-41*j, -21)
            line([anchor, v], 2.5, EDGE, 5)
            for k in range(4):
                t = 17 + s*(1+j*4+k)
                line([v, canopy(t, .73, -.016)], 2, EDGE, 5)
                if k%2 == 0:
                    line([v, canopy(t, .25, -.011)], 1.25, STEEL, 4)
        line([(s*48, -179, 2), (s*57, -251, 9), (s*36, -284, -10)], 5, RUBBER)
        line([(s*49, -171, 4), (s*49, -193, 4)], 7, ACCENT)
    turn([(-326, 16, 30), (-319, 46, 52), (-298, 57, 66), (-248, 55, 39),
          (-211, 38, 26)], INK, z=-18)
    block((0, -281, 19), (90, 42, 69), FABRIC, 16)
    mark(0, -293, 54, 39)


def build():
    """Assemble catalogue views. Tints distinguish lengths, even at icon size."""
    for build_parts in (crampons, axes, poles, helmet, hardware, rope, harness, glacier, snow, glider):
        build_parts()
    products = {}

    def add(key, groups, fabric, accent, angle=(.31, .23), scale=(1, 1, 1), roll=0):
        products[key] = {
            "parts": ["a-" + name for name in groups.split()],
            "angle": list(angle), "scale": list(scale),
            "tints": {"fabric": "#" + fabric, "accent": "#" + accent},
        }
        if roll:
            products[key]["roll"] = roll

    for key, bindings, sole, strap_color, view in [
        ("petzl-leopard-flexlock", "cord basket flex", "37c6c1", "f7af24", (.47, .92)),
        ("petzl-irvis-leverlock-fil", "bar wire lever", "f8c13b", "359dde", (-.53, .84)),
        ("petzl-vasak-leverlock-fil", "bar twelve wire lever", "dc462e", "ffb42c", (.62, .80)),
        ("simond-makalu-12-semi-auto", "bar twelve basket lever", "4463b2", "72dce2", (-.39, .96)),
        ("simond-makalu-12-auto", "bar twelve wire lever", "36a6dd", "e2f34b", (.45, .90)),
    ]:
        add(key, "spike " + bindings, sole, strap_color, view)
    for key, groups, length, handle, trim, roll in [
        ("petzl-ride-45", "ride curve", 45, "f59625", "243847", .55),
        ("petzl-gully-45-panne", "gully steep rest", 45, "ed4827", "f5ba31", .62),
        ("petzl-summit-evo-52", "summit curve grip", 52, "358ce2", "e9ff45", .59),
        ("simond-ocelot-hyperlight-60", "summit shaft cm60", 60, "c4ed3b", "1f5467", .61),
        ("simond-ocelot-hyperlight-68", "summit shaft cm68", 68, "11b4ca", "ecfd89", .64),
        ("simond-ocelot-hyperlight-75", "summit shaft cm75", 75, "a277dd", "fbb141", .67),
    ]:
        add(key, groups, handle, trim, (.34, .27), (1, length/60, 1), roll)
    add("black-diamond-distance-carbon-z-120", "poles distance cm120", "293c50", "f25233",
        (.26, .21), roll=.16)
    for length, carbon, alloy in [(110, "55b9ee", "ffa927"), (120, "c4ed39", "17c6b8"),
                                  (130, "e466cf", "f7464a")]:
        for material, parts, shaft, grip in [("carbone", "carbon", "32425a", carbon),
                                              ("aluminium", "clamp", alloy, "eff5f5")]:
            add(f"kiprun-trail-{material}-{length}", f"poles {parts} cm{length}", shaft, grip,
                (-.28, .18), (1, length/120, 1), .16 if material == "carbone" else -.15)
    add("casque-escalade", "helmet", "ff8a24", "5fe1ff", (.71, .33))
    add("longe-ferrata", "ferrata", "38b6cb", "ff7336", (.22, .16))
    add("mousquetons-vis", "lock", "22a8cd", "ff972f")
    add("degaines-6", "draw", "fa5726", "52ddf6", (.24, .26))
    add("assureur-descendeur", "belay", "229cd5", "f88e24", (.69, .79))
    add("corde-escalade-40", "rope m40", "1abcd5", "edfa82", (.32, .19), (1, 1.06, 1))
    add("corde-escalade-60", "rope sling m60", "f57135", "fff074", (-.41, .18), (1, 1.15, 1.33))
    add("corde-30", "rope m30", "539452", "ddeb3a")
    add("corde-club", "rope sling m30", "8974e8", "96ebff", (-.28, .20), (1.1, 1, 1.15))
    add("corde-legere", "rope m30", "4eacea", "fd693b", (.36, .12), (.87, .92, .85))
    add("baudrier", "harness", "ec4f32", "ffb320", (.42, .42))
    add("baudrier-club", "harness club", "2477c8", "62dae7", (-.48, .42))
    add("baudrier-leger", "harness", "2bc0ad", "dbfa52", (.28, .48), (1, .83, 1))
    add("broches-glace", "screw", "3caeda", "ff9426")
    add("sonde-neige", "probe", "ffbf31", "f75e39", (.18, .16))
    add("kit-mouflage", "haul", "ff932a", "19c4d2", (-.35, .29))
    add("raquettes-neige", "snowshoe", "fc6134", "52c6f6", (.36, .39))
    add("guetres-neige", "gaiter", "2379ae", "a4ed34", (.5, .31))
    add("parapente-montagne", "glider", "158ed0", "ff7825", (.38, .72))
    return products
