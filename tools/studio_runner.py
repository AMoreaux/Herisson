"""The outfitter's runner in a relaxed stance, facing +Z with +Y up.

Draft dimensions here are millimetres. The body, layer choices and foot
options share the same landmarks, so changing gear preserves the pose.
"""

from math import copysign, cos, pi, sin, tau

from studio_mesh import box, loft, mesh, oval, part, tube

SKIN = "skin:e8a36e"
INK, EDGE, IVORY = "101d2c", "263b4d", "f9eed1"
RED, WINE, LIGHT = "jacket:e84129", "jacket:ac2723", "jacket:fa6342"
PINE, MOSS, MINT = "shorts:397761", "shorts:214f45", "shorts:569980"
BLUE, LIME, SOLE = "shoes:19868f", "laces:eaff50", "111d29"
AMBER = "ffad36"
BOTH = (-1, 1)


def mm(p):
    return tuple(c * .001 for c in p)


def form(name, rows, color, n=16, power=1):
    loft(name, [mm(row) for row in rows], color, n, power)


def cord(name, points, r, color, n=6):
    radius = r * .001 if isinstance(r, (int, float)) else mm(r)
    tube(name, [mm(p) for p in points], radius, color, n)


def bead(name, p, size, color, n=10):
    oval(name, mm(p), mm(size), color, n, rings=5)


def spow(v, power):
    return copysign(abs(v) ** power, v)


def panels(name, rings, color, smooth=True, cap=True):
    n = len(rings[0])
    faces = []
    for j in range(len(rings)-1):
        for i in range(n):
            a = j*n+i
            b = j*n+(i+1) % n
            faces.append((a, b, b+n, a+n))
    if cap:
        k = n * (len(rings)-1)
        faces.extend([tuple(reversed(range(n))), tuple(range(k, k+n))])
    mesh(name, [mm(p) for ring in rings for p in ring], faces, color, smooth)


def cloth(name, rows, color, n=20, power=.93, seed=0, smooth=False):
    """Pattern-cut rings, gathered at the cuffs, elbows, pockets and waist."""
    if smooth:
        # Carry folds diagonally through the large panels of the display model.
        sections = []
        for a,b in zip(rows, rows[1:]):
            count = max(1, round((b[0]-a[0])/16))
            for step in range(count):
                sections.append([x+(y-x)*step/count for x,y in zip(a,b)])
        rows = sections + rows[-1:]
        n += 10
    rings = []
    for j, (y, rx, rz, cx, cz, fold) in enumerate(rows):
        ring = []
        for i in range(n):
            a = tau*i/n
            tuck = fold * (.65*sin(4*a+j*.9+seed) + .35*cos(7*a-j))
            tilt = fold * (1.7*sin(a+j*1.1) + .7*cos(3*a-j))
            if smooth:
                # The zip anchors the centre. The waist and elbows wrinkle more.
                local = min(1, 2.7*abs(sin(a))) if not seed else 1
                tuck = local*(tuck + fold*.85*sin(5*a+seed+j*1.36+1.6*cos(a*3)))
                tilt *= local*.61
            ring.append((cx+(rx+tuck)*spow(sin(a), power),
                         y+tilt, cz+(rz+tuck)*spow(cos(a), power)))
        rings.append(ring)
    panels(name, rings, color, smooth=smooth)


def lower_body(side):
    # Weight falls onto the right hip. Follow the patella in front and the
    # bellies of the calf and hamstrings behind the knee.
    shift = 24 if side < 0 else -18
    rows = [
        (51, 35, 40, 146, 0), (89, 36, 44, 146, -3),
        (120, 35, 41, 145, -4), (158, 34, 39, 144, -5),
        (198, 36, 43, 141, -6), (238, 42, 48, 139, -9),
        (279, 51, 61, 138, -14), (334, 61, 71, 135, -17),
        (371, 59, 67, 133, -12), (423, 50, 56, 128, 4),
        (451, 51, 56, 126, 14), (479, 56, 61, 124, 19),
        (500, 60, 68, 122, 18), (525, 61, 65, 120, 13),
        (542, 63, 67, 119, 10), (588, 74, 81, 115, 3),
        (635, 79, 87, 111, 1), (712, 85, 95, 106, -1),
        (764, 88, 98, 102, -7), (782, 82, 92, 102, -7),
    ]
    rings = []
    for y, rx, rz, x, z in rows:
        bend = max(0, min((y-200)/290, (748-y)/258))
        fore = shift * max(0, min(1, (750-y)/260))
        if side < 0:
            x += 38 * min(1, max(0, (500-y)/300)) - 8*bend
            fore += 21*bend
        else:
            x -= 9*min(1, max(0, (580-y)/300))
            fore -= 8*bend
        ring = []
        for i in range(16):
            a = tau*i/16
            muscle = max(0, 1-abs(y-352)/104) * max(0, -cos(a)) * sin(2*a)
            knee = max(0, 1-abs(y-495)/64) * max(0, cos(a))**5
            ring.append((side*(x+rx*sin(a)-6*muscle), y, z+fore+rz*cos(a)+6*knee))
        rings.append(ring)
    panels("Jambe", rings, SKIN)


def shorts(standalone=False):
    part("shorts")
    # Join the leg openings along a saddle. The back rises higher than the fly.
    form("Fond du short", [(818, 25, 30), (849, 94, 70), (894, 136, 88)], MOSS)
    for side in BOTH:
        form("Cuissard", [(730, 92, 102, side*105, -4),
                          (738, 94, 103, side*105, -4),
                          (807, 96, 104, side*103, -6)], INK, 18)
        rings = []
        for y, x, rx, rz, ease in [(748, 109, 106, 115, 0), (756, 109, 107, 116, 0),
                                   (806, 104, 104, 116, .32), (835, 101, 102, 120, .72),
                                   (858, 100, 101, 121, .91), (884, 98, 100, 124, .98),
                                   (909, 0, 195, 126, 1), (958, 0, 184, 116, 1),
                                   (1003, 0, 166, 109, 1)]:
            ring = []
            for i in range(17):
                a = pi*i/16
                # Open the nearly circular leg section into a half ellipse.
                b = a + (a - pi/2)*.9
                u = (1-ease)*(x+rx*spow(sin(b), .86)) + ease*(x+rx)*spow(sin(a), .86)
                if i in (0, 16):
                    u = 0 if y >= 806 else max(0, u-1)
                depth = rz*((1-ease)*spow(cos(b), .91)+ease*spow(cos(a), .91))-5
                drape = 6*cos(3*a+side)*sin(a) * max(0, 1-(y-750)/200)
                ring.append((side*u, y+drape, depth))
            rings.append(ring)
        n = len(rings[0])
        faces = [(j*n+i, j*n+i+1, j*n+i+n+1, j*n+i+n)
                 for j in range(len(rings)-1) for i in range(n-1)]
        for j in range(2):
            k = j*n
            faces.append((k+n-1, k, k+n, k+2*n-1))
        mesh("Panneau du short", [mm(v) for row in rings for v in row], faces, PINE)
        cord("Surpiqûre", [(side*215, 750, -2), (side*209, 812, -1),
                          (side*202, 869, -1), (side*193, 925, -4),
                          (side*177, 978, -5)], 2.4, MINT, 5)
        if not standalone:
            cord("Poche côté", [(side*193, 912, 22), (side*177, 945, 44),
                               (side*146, 981, 68)], 3, MOSS)
    form("Ceinture", [(983, 178, 116, 0, -4), (988, 180, 118, 0, -4),
                      (1006, 174, 110, 0, -2), (1015, 168, 106, 0, -1)], INK, 28, .9)
    cord("Réflecteur", [(141, 787, 106), (164, 789, 96), (184, 791, 79)], 3.2, IVORY)
    for side in BOTH:
        cord("Cordon", [(side*3, 996, 117), (side*6, 984, 120),
                        (side*16, 951+5*side, 118)], [2, 2.3, 1.8], IVORY)
    bead("Nœud", (0, 991, 118), (6, 5, 4), IVORY, 8)


def shoe(side):
    # A local last with the toe rotated slightly outwards. All uppers, tread,
    # socks and the alternate bare foot follow the same ankle.
    yaw = .18 if side < 0 else .30
    ankle = 184 if side < 0 else 137
    dz = 24 if side < 0 else -18

    def point(x, y, z):
        return side*(ankle+x*cos(yaw)+z*sin(yaw)), y, dz+z*cos(yaw)-x*sin(yaw)

    def last(name, sections, color, power=.7):
        rings = []
        for z, w, low, high in sections:
            mid = (low+high)*.5
            rings.append([point(w*spow(sin(tau*i/16), power),
                                mid+(high-mid)*spow(cos(tau*i/16), power), z)
                          for i in range(16)])
        panels(name, rings, color)

    def line(name, pts, r, color, n=6):
        cord(name, [point(*p) for p in pts], r, color, n)

    part("feet")
    last("Pied", [(-75, 12, 14, 56), (-66, 32, 4, 87), (-31, 40, 2, 110),
                  (9, 41, 4, 114), (43, 40, 9, 86), (82, 45, 5, 64),
                  (112, 53, 1, 52), (144, 54, 2, 42), (157, 41, 8, 27)], SKIN)
    for i, length in enumerate([205, 202, 195, 185, 176]):
        x = -38+21*i
        line("Orteil", [(x, 21, 136), (x, 19, 158), (x, 17, length-9), (x, 16, length)],
             [15-i, 15-i, 13-i, 6-i*.5], SKIN, 8)
    part("shoes")
    form("Chaussette", [(65, 42, 48, side*ankle, dz-3), (126, 39, 46, side*(ankle-1), dz-4),
                        (190, 39, 46, side*(ankle-4), dz-6), (200, 39, 45, side*(ankle-5), dz-6)], INK)
    for y in (184, 191):
        form("Bord côte", [(y, 40, 47, side*(ankle-4), dz-6),
                            (y+4, 40, 47, side*(ankle-4), dz-6)], EDGE)
    sole = [(-91, 24, 21, 54), (-84, 48, 11, 55), (-57, 57, 9, 50),
            (-18, 59, 9, 49), (25, 55, 12, 47), (56, 55, 16, 46),
            (97, 63, 9, 43), (132, 68, 9, 39), (168, 66, 12, 41),
            (201, 56, 22, 46), (221, 37, 37, 55), (226, 19, 49, 59)]
    last("Semelle", sole, IVORY, .47)
    last("Patin", [(z, w+1, low-4, low+10) for z, w, low, _ in sole], SOLE, .44)
    for z, w, low, _ in sole[1:-1]:
        for lane in (-1, 0, 1):
            block = box("Crampon", mm(point(w*.65*lane, low-3, z)),
                        mm((w*.53, 12, 20)), SOLE)
            block.rotation_euler.z = side*(yaw+lane*.23)
    last("Tige", [(-89, 25, 40, 86), (-79, 45, 39, 125), (-58, 52, 33, 144),
                  (-23, 55, 34, 133), (8, 49, 36, 121), (52, 52, 37, 141),
                  (85, 56, 32, 124), (117, 61, 31, 99), (152, 62, 33, 82),
                  (190, 56, 37, 75), (209, 42, 43, 64), (216, 27, 44, 58)], BLUE)
    last("Pare-pierres", [(161, 62, 38, 83), (190, 58, 40, 79),
                          (212, 46, 42, 68), (225, 22, 47, 60)], INK)
    last("Languette", [(28, 29, 100, 150), (46, 33, 110, 161),
                       (67, 34, 107, 145), (133, 34, 68, 102)], "shoes:125265")
    line("Contrefort", [(-48, 113, -16), (-42, 127, -54), (0, 133, -73),
                        (42, 127, -54), (48, 113, -16)], 9, EDGE)
    line("Tirette", [(0, 104, -80), (0, 144, -90), (0, 157, -76),
                     (0, 137, -65)], 5, LIME)
    for edge in BOTH:
        line("Panneau latéral", [(edge*43, 104, -68), (edge*55, 72, -28),
                                  (edge*54, 49, 25)], [5, 13, 9], "shoes:13495e")
        line("Bande latérale", [(edge*53, 51, -29), (edge*51, 84, 24),
                                 (edge*46, 108, 61)], [5, 8, 4], "shoes:66cec1")
        line("Renfort avant", [(edge*53, 44, 57), (edge*55, 69, 78),
                                (edge*42, 92, 105)], [6, 8, 3], LIME)
        for i in range(5):
            z, h = 50+i*18, 163-i*12
            line("Laçage", [(edge*32, h-17, z), (edge*22, h-5, z+4), (0, h-4, z+8),
                             (-edge*22, h-11, z+13), (-edge*32, h-29, z+18)], 2.8, LIME)
            bead("Œillet", point(edge*32, h-18, z), (5, 5, 5), EDGE, 6)
        line("Boucle", [(0, 157, 51), (edge*21, 166, 35), (edge*38, 159, 48),
                        (edge*24, 152, 56), (0, 156, 51), (edge*26, 146, 74)], 2.5, LIME)


def arm(side):
    # The near elbow is bent out, the opposite arm swings down. All layers
    # and the watch are fitted to one piecewise centreline.
    near = side < 0
    wrist = 954 if near else 901
    frame = ([(wrist, 251, 100), (1006, 275, 73), (1083, 307, 10),
              (1163, 316, -37), (1257, 261, -12), (1376, 193, 0), (1444, 149, 0)]
             if near else
             [(wrist, 255, 62), (983, 255, 35), (1054, 256, -8), (1140, 252, -34),
              (1231, 237, -21), (1376, 191, 0), (1444, 149, 0)])

    def centre(y):
        for (h, x, z), (h1, x1, z1) in zip(frame, frame[1:]):
            if y <= h1:
                f = (y-h)/(h1-h)
                return x+f*(x1-x), z+f*(z1-z)
        return frame[-1][1:]

    def elbow(y, rx, rz, pinch=None):
        x, z = centre(y)
        values = (y, rx, rz, side*x, z)
        return (*values, pinch) if pinch is not None else values

    part("body")
    # Index through little finger, curled loosely towards the palm.
    x, z = centre(wrist)

    def palm(u, drop, v):
        return side*(x+u-drop*(.25 if near else .053)), wrist-drop, z+v+drop*.15

    rows = []
    for down, thick, wide, cx in [(87, 17, 34, 1), (76, 24, 42, 0), (66, 26, 44, 0),
                                  (48, 26, 44, -2), (25, 26, 39, -2), (0, 29, 35, 0),
                                  ]:
        px, py, pz = palm(cx, down, 0)
        rows.append((py, thick, wide, px, pz))
    # Each visible arm is continuous through the wrist and the elbow. End the
    # mesh inside its actual sleeve so skin cannot peek through a folded cuff.
    rows += [elbow(wrist+17, 30, 34), elbow(wrist+43, 32, 36),
             elbow(wrist+66, 34, 39), elbow(wrist+100, 39, 43),
             elbow(wrist+150, 47, 49), elbow(1127, 48, 48),
             elbow(1157, 44, 44), elbow(1183, 44, 47),
             elbow(1239, 54, 59), elbow(1287, 54, 61),
             elbow(1324, 56, 64)]
    for i, length in enumerate([66, 74, 69, 55]):
        v = 30-20*i
        base = 70-abs(i-1)*3
        curl = 1 if near else .72
        joints = [(6, base, v), (10, base+11, v), (9, base+25, v),
                  (2, base+length*.65, v+1), (-14*curl, base+length*.85, v+2),
                  (-27*curl, base+length*.92, v+2), (-31*curl, base+length*.89, v+2)]
        cord("Doigt", [palm(*j) for j in joints], [11, 11, 10, 10, 9.5, 8, 4], SKIN, 9)
    cord("Pouce", [palm(*j) for j in [(-9, 24, 22), (-15, 44, 35), (-23, 58, 42),
                                        (-30, 78, 40), (-32, 89, 36), (-32, 93, 34)]],
         [19, 17, 13, 12, 10, 6], SKIN, 10)
    if near:
        part("watch")
        form("Bracelet", [elbow(wrist+i, 35, 39) for i in [3, 9, 29, 34]], INK)
        cx, cz = centre(wrist+19)
        for radius, color, start, end in [(26, INK, 27, 38), (23, "667787", 37, 40),
                                           (21, "0b1720", 40, 42)]:
            cord("Montre", [(side*(cx+t*.84), wrist+19, cz+t*.55) for t in (start, end)],
                 radius, color, 18)
        bead("Repère", (side*(cx+36), wrist+28, cz+23), (2, 2, 2), AMBER, 6)
    part("bare")
    form("Bras nu", rows + [elbow(1350, 61, 69), elbow(1390, 65, 69),
                            elbow(1425, 49, 51), elbow(1443, 23, 29)], SKIN)
    part("shirt")
    form("Bras découvert", rows, SKIN)
    cloth("Manche courte", [elbow(1277, 66, 70, 0), elbow(1303, 68, 73, 2),
                            elbow(1367, 70, 79, 3), elbow(1406, 68, 71, 2),
                            elbow(1439, 45, 50, 1), elbow(1451, 23, 29, 0)], "shirt:258699")
    form("Ourlet de manche", [elbow(1271, 68, 73), elbow(1285, 70, 75)], "shirt:195c72")
    part("jacket")
    form("Poignet", rows[:9], SKIN)
    cuff = wrist+45
    cloth("Manche coupe-vent", [elbow(cuff, 44, 49, 0), elbow(cuff+17, 53, 56, 1),
                               elbow(cuff+31, 59, 62, 4), elbow(cuff+52, 53, 56, 6),
                               elbow(1106, 66, 69, 5), elbow(1137, 62, 69, 4),
                               elbow(1168, 61, 62, 6), elbow(1199, 61, 65, 4),
                               elbow(1236, 65, 74, 5), elbow(1320, 68, 78, 4),
                               elbow(1360, 73, 79, 2), elbow(1398, 71, 71, 2),
                               elbow(1428, 58, 59, 1), elbow(1443, 41, 46, 1),
                               elbow(1451, 26, 30, 0)], RED, 16, seed=side)
    form("Patte de serrage", [elbow(cuff-7, 44, 49), elbow(cuff+1, 46, 52),
                              elbow(cuff+19, 54, 59)], WINE)
    form("Liseré", [elbow(cuff-7, 45, 50), elbow(cuff, 47, 52)], AMBER)


def jacket(trim=AMBER, smooth=False, pockets=BOTH):
    part("jacket")
    coat = [(1010, 177, 115, 0, 0, 1), (1026, 176, 115, 0, 0, 2),
            (1050, 180, 118, 0, 0, 4), (1089, 170, 114, 0, 0, 6),
            (1138, 163, 111, 0, 0, 3), (1202, 176, 118, 0, 0, 4),
            (1259, 187, 124, 0, 0, 2), (1330, 193, 126, 0, -3, 1),
            (1388, 198, 104, 0, -3, 2), (1423, 185, 87, 0, -6, 2),
            (1447, 153, 69, 0, -6, 1), (1460, 88, 62, 0, -4, 0)]
    cloth("Coupe-vent", coat, RED, 26, smooth=smooth)
    form("Bas élastiqué", [(1004, 176, 116), (1013, 179, 118), (1028, 178, 116)], WINE, 26, .91)
    # Gathered hood with a raised rear lip and lowered front to clear the chin.
    rings = []
    for y, rx, rz, x, z in [(1403, 93, 91, 0, -22), (1431, 109, 112, 0, -14),
                             (1460, 111, 117, 0, -10), (1491, 110, 108, 0, -6),
                             (1496, 101, 100, 0, -4), (1487, 91, 93, 0, -3),
                             (1452, 74, 76, 0, -2), (1418, 65, 66, 0, -2)]:
        rings.append([(x+rx*sin(a), y-14*cos(a)-22*max(0, cos(a))**9+4*sin(5*a),
                       z+rz*cos(a)) for a in [tau*i/24 for i in range(24)]])
    panels("Capuche", rings, RED, smooth=smooth, cap=False)
    cord("Liseré de capuche", rings[4]+[rings[4][0]], 3, LIGHT)
    zip_line = [(0, y, z+rz+max(2, fold)) for y, _, rz, _, z, fold in coat[:9]]
    zip_line.extend([(0, 1426, 99), (0, 1455, 104)])
    cord("Galon central", zip_line, 7, WINE, n=8)
    cord("Fermeture", [(x, y, z+5) for x, y, z in zip_line], 3.8, trim)
    box("Curseur", mm((0, 1445, 112)), mm((13, 21, 7)), EDGE, .002)
    cord("Tirette", [(0, 1446, 117), (4, 1421, 119), (4, 1417, 119)], [2, 4, 3], trim)
    for side in pockets:
        pocket = [(side*142, 1054, 79), (side*127, 1090, 83), (side*104, 1145, 94)]
        cord("Fermeture latérale", pocket, 4.5, WINE)
        cord("Passepoil", [(x, y, z+3) for x, y, z in pocket], 2.4, trim)
        cord("Tirette de poche", [pocket[2], (side*103, 1137, 102),
                                (side*101, 1117, 103)], 2.8, trim)
    if not smooth:
        cord("Bande réfléchissante", [(-123, 1342, 94), (-106, 1346, 101),
                                     (-92, 1345, 106)], 3, IVORY)


def build():
    part("body")
    form("Cou", [(1385, 96, 76, 0, -3), (1430, 76, 68), (1480, 62, 61),
                (1528, 63, 64), (1590, 63, 63)], SKIN, 20)
    for side in BOTH:
        part("body")
        lower_body(side)
        arm(side)
        shoe(side)
    shorts()
    part("bare")
    form("Torse", [(983, 153, 95), (1070, 145, 95), (1136, 142, 98),
                   (1216, 160, 107), (1279, 175, 111), (1337, 185, 112),
                   (1390, 191, 96), (1424, 168, 77), (1440, 132, 66),
                   (1470, 61, 57)], SKIN, 24)
    part("shirt")
    cloth("Maillot", [(1005, 171, 114, 0, 0, 1), (1052, 169, 110, 0, 0, 5),
                      (1131, 158, 109, 0, 0, 2), (1204, 169, 117, 0, 0, 3),
                      (1290, 184, 122, 0, 0, 2), (1355, 194, 117, 0, 0, 1),
                      (1411, 193, 92, 0, 0, 1), (1441, 151, 70, 0, 0, 0),
                      (1459, 75, 65, 0, 0, 0)], "shirt:258699", 24)
    form("Encolure", [(1447, 119, 78), (1455, 105, 75), (1463, 73, 67)], "shirt:195c72")
    form("Ourlet", [(1004, 178, 116), (1014, 177, 115), (1020, 174, 114)],
         "shirt:195c72", 26, .91)
    cord("Demi-zip", [(0, 1459, 72), (0, 1411, 93), (0, 1355, 118),
                      (0, 1298, 124)], 4, "shirt:195c72")
    box("Curseur du maillot", mm((0, 1447, 83)), mm((9, 16, 5)), IVORY, .001)
    jacket()
