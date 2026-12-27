"""Sculpted portrait for the adventure dressing room.

The drawing grid is in millimetres, relative to the eye line. X goes across
the face and positive Z points forward. The lamp, hair and beard are separate
pieces so changing gear or appearance never changes the underlying face.
"""
from math import cos, exp, pi, sin, sqrt, tau

from studio_mesh import box, loft, mesh, oval, part, tube

SKIN, WARM, SHADOW = "skin:e8a36e", "skin:cc7751", "skin:9d5039"
HAIR, DARK, LIGHT = "hair:432520", "hair:321c1b", "hair:64372a"


def point(x, y, z):
    return x / 1000, (1630 + y) / 1000, z / 1000


def mm(v):
    return tuple(c / 1000 for c in v)


def bead(name, center, radii, color, n=10):
    oval(name, point(*center), mm(radii), color, n=n, rings=6)


def stroke(name, points, radii, color, n=6):
    tube(name, [point(*p) for p in points], mm(radii), color, n=n)


def surface(name, rows, color, wrap=False, cap=False, smooth=True):
    """Stitch open facial patches or closed, oriented contour rings."""
    n = len(rows[0])
    faces = []
    for i in range(len(rows) - 1):
        for j in range(n if wrap else n - 1):
            a = i * n + j
            b = i * n + (j + 1) % n
            faces.append((a, b, b + n, a + n))
    if cap:
        end = (len(rows) - 1) * n
        faces.extend((tuple(reversed(range(n))), tuple(range(end, end + n))))
    mesh(name, [point(*p) for row in rows for p in row], faces, color, smooth=smooth)


# Height, half width, back, front, bridge projection and half width.
# The continuous profile joins chin, lips, cheekbones, nose and brow ridge.
PROFILE = [
    (-125, 23, 73, 105, 0, 1),
    (-120, 40, 35, 110, 0, 1),
    (-111, 54, 4, 112, 0, 1),
    (-92, 73, -34, 109, 0, 1),
    (-82, 78, -55, 110, 0, 1),
    (-71, 82, -67, 115, 0, 1),
    (-59, 86, -82, 114, 0, 1),
    (-49, 90, -93, 112, 4, 9),
    (-45, 93, -101, 111, 20, 15),
    (-39, 96, -107, 111, 33, 17),
    (-34, 98, -112, 111, 34, 17),
    (-28, 100, -116, 112, 29, 13),
    (-17, 103, -121, 113, 20, 11),
    (-10, 104, -123, 112, 15, 11),
    (0, 105, -125, 111, 10, 11),
    (11, 106, -126, 113, 6, 12),
    (21, 107, -126, 118, 2, 14),
    (32, 107, -125, 119, 0, 1),
    (56, 106, -119, 116, 0, 1),
    (83, 101, -108, 108, 0, 1),
    (108, 86, -91, 89, 0, 1),
    (126, 62, -69, 61, 0, 1),
    (138, 32, -40, 26, 0, 1),
    (142, 9, -17, 2, 0, 1),
]


def section(y):
    for a, b in zip(PROFILE, PROFILE[1:]):
        if y <= b[0]:
            t = (y - a[0]) / (b[0] - a[0])
            return [u + (v - u) * t for u, v in zip(a, b)]
    return PROFILE[-1]


def depth(x, y):
    _, radius, back, front, bridge, width = section(y)
    z = (back + front) / 2 + (front - back) / 2 * max(0, 1 - (x / radius) ** 2) ** 0.37
    z += bridge * exp(-((x / width) ** 2))
    z += 12 * exp(-((abs(x) - 16) / 8) ** 2 - ((y + 40) / 7) ** 2)
    z += 4 * exp(-((abs(x) - 59) / 24) ** 2 - ((y + 22) / 14) ** 2)
    z -= 4 * exp(-((abs(x) - 43) / 26) ** 2 - (y / 13) ** 2)
    return z


def face():
    rows = []
    # Increase the density around the bridge of the nose.
    columns = (0, .05, .095, .14, .18, .23, .3, .39, .48, .57, .66, .75, .83, .905, .958, .988, 1)
    for y, radius, back, front, *_ in PROFILE:
        xs = [radius * c for c in columns]
        row = [(x, y, depth(x, y)) for x in [-x for x in xs[:0:-1]] + xs]
        for j in range(1, 16):
            angle = pi * j / 16
            row.append((radius * cos(angle), y, (front + back - (front - back) * sin(angle)) / 2))
        rows.append(row)
    surface("Visage", rows, SKIN, True, True)
    for s in (-1, 1):
        bead("Narine", (s * 11, -45, depth(11, -45) - 2), (4.7, 2, 2.7), SHADOW)
        # Ear rim and hollow share a tilted axis with the lobe.
        rings = []
        for r, d in ((.6, -9), (1, -3), (1, 4), (.83, 10), (.65, 8), (.56, 4)):
            row = []
            for i in range(14):
                a = s * tau * i / 14
                u, v = r * 18 * cos(a), r * 31 * sin(a)
                row.append((s * (105 + u + .19 * v + .48 * d), -29 + v, 3 - .5 * u + d))
            rings.append(row)
        surface("Oreille", rings, SKIN, True, True)
        bead("Conque", (s * 111, -28, 7), (9, 17, 6), WARM)
        bead("Tragus", (s * 106, -35, 15), (5, 9, 6), SKIN)
        eye(s)
    smile()



def eye(s):
    # The iris follows the curvature of the eyeball and stops at both lids.
    def lids(x):
        t = (x - 43) / 26
        h = max(0, 1 - t * t)
        return 2 * t - 9 * h ** .77, 2 * t + 11 * h ** .64

    def pupil_point(x, y, lift):
        z = depth(x, y) + 1.8 + 5.2 * (1 - ((x - 43) / 28) ** 2 - (y / 14) ** 2)
        return s * x, y, z + lift

    def patch(name, x0, width, tint, lift):
        rows = [[] for _ in range(6)]
        for i in range(-8, 9):
            u = i * .999 / 8
            x = x0 + s * width * u
            low, high = lids(x)
            if lift:
                dy = width * 1.09 * sqrt(1 - u * u)
                low, high = max(low, 1.8 - dy), min(high, 1.8 + dy)
            for k, row in enumerate(rows):
                row.append(pupil_point(x, low + (high - low) * k / 5, lift))
        surface(name, rows, tint)

    patch("Blanc de l’œil", 43, 26, "fff4e8", 0)
    patch("Iris", 40, 11.6, "553122", 1.2)
    patch("Pupille", 40, 8, "19141c", 2.4)
    bead("Éclat", pupil_point(40 - s * 3, 5, 3.7), (2.7, 2.7, 1.9), "fffef3", 8)
    xs = (17, 22, 30, 40, 50, 58, 65, 69, 73)
    stroke("Paupière", [pupil_point(x, lids(x)[1] + .6, 2.1) for x in xs],
           (1, 1.8, 2.1, 2.3, 2.5, 2.5, 2, 1.3, .4), "381e1f")
    stroke("Cerne", [pupil_point(x, lids(x)[0] - 1, .2) for x in xs[:-1]],
           (.5, 1, 1.3, 1.6, 1.6, 1.3, 1, .4), WARM)
    brow = [(15, 23, 3), (20, 23, 5), (37, 26, 6), (54, 29, 6),
            (62, 28, 5), (73, 23, 3), (79, 19, .8)]
    stroke("Sourcil", [(s * x, y, depth(x, y) + 2.5) for x, y, r in brow],
           [r for x, y, r in brow], DARK, 8)


def smile():
    lips = [(-40, -62), (-36, -65), (-25, -68), (-13, -69),
            (0, -69), (16, -69), (29, -67), (36, -64)]
    stroke("Sourire", [(x, y, depth(x, y) + .4) for x, y in lips],
           (1, 2.4, 2, 2.2, 2.1, 2, 1.8, .8), "632f2b")
    stroke("Lèvre inférieure", [(x, y - 6, depth(x, y - 6)) for x, y in lips[2:6]],
           (1, 2.8, 3.5, 1), WARM)


def lock(points, widths, tint):
    """Sweep a pointed, ridged lock along an artist-defined guide."""
    guide = [(*p, w) for p, w in zip(points, widths)]
    path = [guide[0]]
    for a, b in zip(guide, guide[1:]):
        for t in (.26, .74):
            path.append(tuple((1 - t) * u + t * v for u, v in zip(a, b)))
    path.append(guide[-1])
    stroke("Mèche", [p[:3] for p in path], [p[3] for p in path], tint, 8)


def haircut():
    part("hairline")
    # At the front, expose the forehead. At the back, wrap the nape.
    rings = [[] for _ in range(8)]
    for i in range(36):
        a = i * tau / 36
        u, v = sin(a), cos(a)
        edge = 77 - 154 * ((1 - v) / 2) ** .76 + 8 * sin(3 * a) + 3 * sin(8 * a)
        for ring, (y, rx, rz, dx, dz) in zip(rings, [
            (edge + 4, 95, 98, 0, 0),
            (edge, 107, 124, 0, -7),
            (edge + 13, 114, 132, 0, -6),
            (84 + 23 * v, 112, 132, 0, -6),
            (121 + 14 * v, 95, 102, 3, -6),
            (142 + 10 * v, 72, 76, 4, -5),
            (153 + 4 * v, 46, 46, 7, 0),
            (158, 16, 15, 13, 8),
        ]):
            ring.append((u * rx + dx, y, v * rz + dz))
    surface("Chevelure", rings, HAIR, True, True)
    for s in (-1, 1):
        lock([(s * 88, 59, 45), (s * 94, 22, 38), (s * 96, -30, 37)],
             (16, 13, 5), DARK)
    part("hair")
    for s in (-1, 1):
        for i in range(3):
            lock([(s * 75, 96 - i * 10, 52 - i * 36),
                  (s * (110 - i * 7), 99 - i * 12, 12 - i * 26),
                  (s * (118 - i * 16), 103 - i * 17, -34 - i * 30),
                  (s * (94 - i * 18), 118 - i * 25, -94 - i * 23)],
                 (17, 22, 13, 1), DARK if i == 1 else HAIR)
        for i in range(3):
            lock([(s * (12 + 19 * i), 136 - i * 9, -18),
                  (s * (41 + 24 * i), 133 - i * 12, -65),
                  (s * (33 + 19 * i), 87 - i * 17, -123 + 12 * i),
                  (s * (14 + 17 * i), 42 + i * 3, -157 + i * 8)],
                 (19, 26, 19, 1), LIGHT if i == 1 else HAIR)
    # A swept quiff with a few bright planes breaking the silhouette.
    lock([(-80, 77, 46), (-60, 109, 84), (-13, 137, 71), (56, 167, 47)],
         (24, 28, 26, 2), HAIR)
    lock([(-70, 88, 52), (-38, 118, 101), (17, 140, 103), (64, 158, 95)],
         (24, 23, 17, 2), LIGHT)
    lock([(-56, 91, 87), (-12, 113, 118), (42, 127, 114), (82, 149, 85)],
         (19, 22, 20, 1), HAIR)
    lock([(34, 96, 93), (72, 114, 69), (99, 126, 28)], (25, 23, 2), DARK)
    lock([(-88, 62, 25), (-95, 103, 42), (-79, 152, 15)], (16, 17, 1), HAIR)
    lock([(-82, 84, 23), (-71, 123, 51), (-36, 166, 29)], (18, 19, 1), LIGHT)
    lock([(-23, 119, -57), (9, 137, -49), (49, 152, -88)], (28, 20, 1), HAIR)
    part("ponytail")
    lock([(0, 71, -103), (0, 58, -167), (0, -55, -185), (-17, -132, -152),
          (-10, -172, -171)], (36, 39, 43, 27, 4), HAIR)
    stroke("Élastique", [(0, 60, -147), (0, 52, -160)], (44, 44), "284457", 12)
    part("locks")
    for s in (-1, 1):
        for i, tint in enumerate((DARK, HAIR, LIGHT)):
            lock([(s * 60, 6, -40), (s * (48 + i * 17), -34, -73 + i * 22),
                  (s * (80 + i * 18), -103, -89 + i * 30), (s * (52 + i * 24), -151 + i * 8, -66 + i * 22)],
                 (20, 30, 28, 4), tint)



def beard():
    part("beard")
    # Wrap the jaw, tapering from the sideburns to just below the lip.
    rows = []
    for t, thickness in ((0, -3), (0, 2), (.09, 6), (.27, 8), (.58, 7), (.87, 5), (1, 3), (1, -3)):
        row = []
        for i in range(-16, 17):
            u = i / 16
            y = -125 + t * (44 + 19 * u ** 4 + 39 * u ** 14)
            x = section(y)[1] * u
            z = depth(x, y)
            row.append((x + u * thickness, y - thickness * (1 - t), z + thickness * (1 - u ** 8)))
        rows.append(row)
    surface("Barbe", rows, HAIR)
    for s in (-1, 1):
        stroke("Moustache", [(s * x, y, depth(x, y) + 1) for x, y in
                [(1, -56), (13, -56), (27, -58), (41, -64)]], (2, 6, 5, 1), DARK)


def cap():
    part("cap")
    loft("Casquette", [(1.63 + y / 1000, x / 1000, z / 1000, 0, -.006) for y, x, z in
         [(52, 121, 142), (63, 123, 146), (101, 123, 146), (135, 107, 120),
          (159, 74, 86), (170, 22, 24), (171, 4, 4)]], "e05029", 24)
    bead("Bouton", (0, 170, -6), (11, 6, 11), "283342")
    bead("Visière", (0, 59, 123), (121, 8, 101), "242e43", 20)


def lamp():
    part("lamp")
    shell, rim, strap = "121c2c", "36465a", "202d43"
    rings = []
    for dy, inset in ((-18, -17), (-18, 0), (18, 0), (18, -17), (-18, -17)):
        row = []
        for i in range(40):
            a = tau * i / 40
            row.append(((120 + inset) * sin(a), 35 + 31 * cos(a) + dy,
                        (139 + inset) * cos(a) - 7))
        rings.append(row)
    surface("Bandeau", rings, strap, True)
    for row in rings[1:3]:
        stroke("Liseré", row + row[:1], [1.8] * 41, rim)
    box("Support", point(0, 72, 131), mm((94, 65, 26)), shell, .011)
    box("Boîtier", point(0, 74, 151), mm((86, 58, 38)), rim, .014)
    box("Interrupteur", point(0, 104, 151), mm((31, 6, 14)), "e38028", .003)
    for name, a, b, r, color in [
        ("Couronne", 165, 174, 27, shell), ("Bague", 172, 176, 23, "89a0b7"),
        ("Réflecteur", 175, 177, 21, "f3b246"), ("Faisceau", 176, 178, 17, "fff4a8"),
    ]:
        stroke(name, [(0, 74, a), (0, 74, b)], (r, r), color, 18)
    bead("Lentille", (0, 74, 178), (13, 13, 4), "fffef0", 16)


def build():
    part("head")
    face()
    haircut()
    beard()
    cap()
    lamp()
