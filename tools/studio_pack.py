"""Trail vest for the portrait studio. Coordinates in metres, Y up, Z forward."""

from math import cos, pi, sin, sqrt

from studio_mesh import box, loft, mesh, oval, part, tube


LINING = "131d2b"
WEBBING = "212e41"
RUBBER = "101825"
STEEL = "metal:8292a3"
SILVER = "d1dfeb"
ORANGE = "gloss:ff7920"
NYLON = "pack:234671"
LIP = "pack:325a8b"
DARK = "pack:152b49"
THREAD = "pack:6087ac"


def samples(count, start=0, stop=1):
    return [start + (stop - start) * i / count for i in range(count + 1)]


def offset(point, dx=0, dy=0, dz=0):
    return (point[0] + dx, point[1] + dy, point[2] + dz)


def mix(a, b, t):
    return a * (1 - t) + b * t


def spline(rows, t):
    """Catmull-Rom interpolation through the anatomical cross sections."""
    t = min(len(rows) - 1, max(0, t))
    i = int(t)
    f = t - i
    controls = [rows[min(len(rows) - 1, max(0, i + k))] for k in (-1, 0, 1, 2)]
    return [b + .5 * f * (c - a + f * (2*a - 5*b + 4*c - d + f * (3*(b - c) + d - a)))
            for a, b, c, d in zip(*controls)]


def face_outward(obj, inner=False, separate=False):
    """Expose the intended side of open fabrics to the ambient occlusion bake."""
    data = obj.data

    def facing(face):
        x, y, z = face.center  # Blender coordinates, Z up.
        n = face.normal
        vertical = max(0, z-1.385) + min(0, z-.97)
        return x*n.x + y*n.y + vertical*n.z

    if separate:
        for face in data.polygons:
            if facing(face) < 0:
                face.flip()
    elif (sum(facing(f)*f.area for f in data.polygons) < 0) != inner:
        data.flip_normals()
    data.update()


def cloth(name, point, cols, rows, color, inner=False):
    """A fitted textile surface, with coordinates reused for piping and decals."""
    width = len(cols)
    verts = [point(u, t) for t in rows for u in cols]
    faces = [(a, a+1, a+width+1, a+width) for j in range(len(rows)-1)
             for i in range(width-1) for a in [j * width + i]]
    face_outward(mesh(name, verts, faces, color), inner)


def dashes(path, count, color=THREAD, thickness=.00055):
    """Individual basting stitches along a curved edge."""
    verts, faces = [], []
    for i in range(count):
        a = path((i + .16) / count)
        b = path((i + .84) / count)
        dx, dy = b[0]-a[0], b[1]-a[1]
        length = max(.00001, sqrt(dx*dx + dy*dy))
        side = (-dy * thickness / length, dx * thickness / length)
        idx = len(verts)
        verts.extend([offset(a, *side), offset(b, *side),
                      offset(b, -side[0], -side[1]), offset(a, -side[0], -side[1])])
        faces.append((idx, idx+1, idx+2, idx+3))
    face_outward(mesh("Topstitch", verts, faces, color), separate=True)


# The two rails run from the lower hem over the clavicle to the yoke.
# Each profile is (inside x, y, z, outside x, y, z).
STRAP = [
    (.061, 1.029, .119, .176, 1.010, .049),
    (.042, 1.083, .128, .171, 1.078, .062),
    (.036, 1.157, .139, .163, 1.150, .075),
    (.036, 1.234, .145, .168, 1.241, .088),
    (.049, 1.310, .140, .174, 1.333, .082),
    (.070, 1.381, .120, .173, 1.391, .086),
    (.080, 1.448, .075, .176, 1.450, .056),
    (.081, 1.482, .011, .179, 1.465, -.001),
    (.076, 1.463, -.060, .166, 1.448, -.051),
    (.062, 1.428, -.107, .153, 1.410, -.095),
    (.027, 1.379, -.150, .128, 1.360, -.125),
]


def harness(side):
    def strap(u, t):
        x, y, z, xo, yo, zo = spline(STRAP, t)
        bend = sin(pi*u) * .012
        angle = min(1, max(0, (t-4)/6)) * pi
        return (side * mix(x, xo, u),
                mix(y, yo, u) + bend * sin(angle) - .023 * sin(pi*u) * max(0, 1-t)**2,
                mix(z, zo, u) + bend * cos(angle))

    cloth("Air mesh", strap, samples(7), samples(30, 0, 10), LINING)
    for edge in (0, 1):
        rail = [strap(edge, t) for t in samples(34, 0, 10)]
        tube("Bound edge", rail, .006, DARK, n=7)
        tube("Woven selvedge", [strap(.035 if not edge else .965, t)
                                for t in samples(23, 3.8, 9.5)], .0028, LIP, n=5)
    tube("Bottom binding", [strap(u, 0) for u in samples(14)], .007, RUBBER)
    # Subtle diamond knit over each exposed shoulder, following its curvature.
    verts, faces = [], []
    for j in range(29):
        t = 4.12 + j * .167
        for i in range(8):
            u = .09 + .109*i + .054*(j % 2)
            idx = len(verts)
            for x, y in [(u-.040, t), (u, t-.106), (u+.040, t), (u, t+.106)]:
                angle = pi * (t - 4) / 6
                verts.append(offset(strap(x, y), 0, .0011*sin(angle), .0011*cos(angle)))
            faces.append((idx, idx+1, idx+2, idx+3))
    face_outward(mesh("Knitted spacer", verts, faces, "283346"), separate=True)
    for t, color in [(4.80, LIP), (6.22, WEBBING)]:
        def band(u, v):
            angle = pi * (t-4) / 6
            lift = .005 + .009 * sin(pi*u)
            return offset(strap(u, t+v), 0, lift*sin(angle), lift*cos(angle))
        cloth("Keeper", band, samples(9), [-.13, .13], color)
        for v in [-.13, .13]:
            tube("Keeper welt", [band(u, v) for u in samples(8)], .0015, DARK, n=5)
        cloth("Reflective tab", lambda u, v: offset(band(u, v), dy=.0015, dz=.002),
              [.77, .87], [-.135, .135], SILVER)
    return strap


def wrinkle(u, t, side):
    # Tension is greatest at the corners, fabric gathers along the elastic.
    return (.0026 * sin(11*t + side*8*u + 3*sin(6*u + t))
            + .0013 * sin(21*t - 4*u + side*5*sin(2*t + 1))
            + .0016 * sin(35*u + 3*t)) * sin(pi*u)**.5


def chest(side, strap):
    def pocket(u, t):
        x, y, z = strap(u, t)
        k = sin(pi*u)
        # Stretch fabric bulges over a cylindrical flask and tapers at the hem.
        fill = min(1, max(0, t-2.6))
        crown = k**.55 * (.053 + .022*fill + .040*(u-.5)) * min(1, .10 + t*2.7)
        folds = wrinkle(u, t, side) * (1.45 if t < 2.4 else .95)
        return x, y, z + crown + folds + .004

    def pouch(u, t):
        x, y, z = pocket(u, t)
        # Tension lines fan out from the lateral zip and gathered hem.
        tension = min(1, .14+abs(u-(.76 if side < 0 else .19))*3)
        fold = .007*sin(t*9.4-u*6+side)*sin(pi*u)**.65*sin(min(1,t/2.17)*pi)*tension
        return x, y, z + .006 + (.017*sin(pi*u)**.5 + fold)*min(1, t*3)

    cols = [.0, .025, .075] + samples(10, .145, .855) + [.925, .975, 1.]
    cloth("Soft flask sleeve", pocket, cols, samples(17, 2, 4), "pack:2b5087")
    cloth("Front stretch pocket", pouch, cols, samples(28, 0, 2.17), "pack:274a7a")
    base = [pouch(u, 0) for u in cols]
    tube("Hem", base, .0057, WEBBING)
    for edge in (0, 1):
        tube("Pocket binding", [pouch(edge, t) for t in samples(10, 0, 2.17)], .0048, DARK, n=6)
        dashes(lambda f: offset(pouch(.035 if not edge else .965, .18 + 1.8*f), dz=.002), 20)
    # Dark, recessed liner and turned-over elastic rims.
    cloth("Sleeve interior", lambda u, t: tuple(mix(a, b, t) for a, b in
          zip(strap(u, 4), pocket(u, 4))), cols, [0, 1], RUBBER)
    for panel, t in [(pocket, 4), (pouch, 2.17)]:
        def cuff(u, v):
            return offset(panel(u, t+v), dz=.0028)
        cloth("Stretch binding", cuff, cols, [-.184, -.08, 0], LIP)
        tube("Lipped opening", [cuff(u, 0) for u in cols], .0031, DARK, n=5)
        dashes(lambda f: offset(cuff(f, -.121), dz=.0018), 18)
        dashes(lambda f: offset(cuff(f, -.047), dz=.002), 22, THREAD, .0007)
    cloth("Retroreflective tape", lambda u, v: offset(pouch(u, .61 + .18*u + v), dz=.003),
          samples(12, .12 if side < 0 else .30, .65 if side < 0 else .86), [0, .068], SILVER)
    if side < 0:
        insignia(lambda u, t: offset(pocket(u, t), dz=.0037), .43, 3.24, .45, .49)
        # Horizontal bartacks secure the pocket beside the mountain patch.
        for u in (.24,.37,.50):
            cloth("Bar tack", lambda i,t: offset(pocket(i,t), dz=.0035),
                  [u,u+.087], [3.135,3.184], SILVER)
    else:
        cloth("Diagonal gusset", lambda u, t: offset(pocket(u, 2.71 + u + t), dz=.003),
              samples(12, .025, .97), [0, .12], DARK)
        for label in ("5", "12"):
            part("capacity"+label)
            capacity(pouch, label+"L")
        part("pack")
    zipper(side, pocket, pouch)


def capacity(pouch, label):
    """Reflective print, bent over the fabric in 5 L and 12 L variants."""
    glyphs = {"1": [(0, .77), (.48, 1), (.48, 0)],
              "2": [(0, 1), (1, 1), (1, .53), (0, .47), (0, 0), (1, 0)],
              "5": [(1, 1), (0, 1), (0, .54), (1, .54), (1, 0), (0, 0)],
              "L": [(0, 1), (0, 0), (1, 0)]}
    for i, char in enumerate(label):
        x = .455 - .113*(len(label)-1-i)
        points = []
        for a,b in zip(glyphs[char],glyphs[char][1:]):
            for f in samples(3)[int(bool(points)):]:
                v = mix(a[1],b[1],f)
                u = x + mix(a[0],b[0],f)*.075 + v*.018
                points.append(offset(pouch(u,.31+.29*v), dz=.0055))
        tube("Volume "+char, points, .0021, SILVER, n=5)


def insignia(surface, x, y, width, height):
    # Follow the relief of the fabric, including the folds below the flask.
    for edges in [
        [(-.5, 0, -.345, 0), (-.13, .92, -.13, .54), (.038, .52, -.043, .35)],
        [(-.14, 0, .02, 0), (.17, .71, .17, .36), (.5, 0, .34, 0)],
    ]:
        for a, b in zip(edges, edges[1:]):
            def decal(f, g):
                u, t, v, s = [mix(j, k, f) for j, k in zip(a, b)]
                return surface(x + mix(u, v, g)*width, y + mix(t, s, g)*height)
            cloth("Ridgeline", decal, samples(4), [0, 1], SILVER)


def zipper(side, pocket, pouch):
    u = .76 if side < 0 else .19
    top = 1.94 if side < 0 else 2.64

    def track(v, t):
        x = u + v - side * (.035 * (1-t/top))
        edge = min(1, max(0, (t-2.16)/.20))
        p, q = pouch(x, t), pocket(x, t)
        return p[0], p[1], mix(p[2], q[2], edge) + .004

    cloth("Zip tape", track, [-.065, 0, .065], samples(26, .34, top), RUBBER)
    for off in (-.059, .059):
        tube("Zip welt", [track(off, t) for t in samples(16, .34, top)], .0018, LIP, n=4)
    dashes(lambda f: offset(track(0, mix(.38, top, f)), dz=.0031), 31, STEEL, .0016)
    x, y, z = track(0, top-.09)
    oval("Slider", (x, y, z+.005), (.008, .012, .005), STEEL, n=8, rings=5)
    cord = [(x-.004, y, z+.008), (x, y+.005, z+.012), (x+.004, y, z+.009),
            (x+.001, y-.014, z+.014), (x-.004, y-.032, z+.020),
            (x-.008, y-.014, z+.014), (x-.004, y, z+.008)]
    tube("Zip pull", cord, .0024, ORANGE, n=5)
    tube("Rubber grip", [cord[4], (x-.008, y-.055, z+.024), (x-.009, y-.063, z+.025)],
         [.004, .0057, .0063], ORANGE, n=7)

def bridge(strap):
    """Adjustable sternum cords and side-release toggles."""
    for t in (.53, 2.03, 3.64):
        x, y, z = strap(0, t)
        z += .014
        u = x - .012
        for sign in (-1, 1):
            box("Clip tab", (sign * x, y, z-.009), (.020, .023, .017), RUBBER, .003)
            eye = [(sign*a, y+b, z) for a, b in
                   [(x+.003, .010), (u, .010), (u-.002, .008), (u-.002, -.008),
                    (u, -.010), (x+.003, -.010), (x+.003, .010)]]
            tube("Quick release", eye, .0028, STEEL, n=5)
            box("Tongue", (sign*(x-.004), y, z), (.010, .015, .007), WEBBING)
            box("Lock", (sign*(x-.006), y+.001, z+.004), (.004, .008, .002), ORANGE)
            tube("Sternum elastic", [(-u, y+sign*.006, z), (0, y-.003, z+sign*.002),
                                     (u, y-sign*.006, z)], .0028, WEBBING, n=6)


# Horizontal section of the dorsal compartment, from the scooped base to
# the neck.  Inner and outer panels share their edges with the side gussets.
BACK = [
    (1.014, .124, -.073, -.115, -.172),
    (1.040, .156, -.064, -.12, -.196),
    (1.114, .167, -.063, -.13, -.208),
    (1.190, .163, -.077, -.138, -.215),
    (1.272, .148, -.10, -.143, -.207),
    (1.350, .143, -.101, -.142, -.195),
    (1.406, .142, -.084, -.105, -.137),
    (1.433, .106, -.070, -.091, -.098),
]


def back(u, t, outside=True):
    y, width, side, base, face = spline(BACK, t)
    z = mix(face if outside else base, side, 1 - max(0, 1 - u*u)**(.45 if outside else .8))
    # Contour the neckline, lumbar arch, and wrinkles at the elastic edges.
    y += .022 * max(0, 1-t) * (1-u*u) - .036 * max(0, t-5)**2 / 4 * (1-u*u)
    if outside:
        z -= wrinkle(.5*(u+1), t, 1)*min(1, t, 7-t)
    return u*width, y, z


def wing(side, strap):
    def fabric(u, v):
        a = strap(1, v*2.85)
        b = back(side, .98 + v*1.62)
        arc = sin(pi*u)
        bulge = .026 + .008*v + wrinkle(u, 1.8*v, side)
        return (mix(a[0], b[0], u) + side*arc*bulge,
                mix(a[1], b[1], u) - arc * (.028 + .049*v),
                mix(a[2], b[2], u))
    cloth("Side stretch", fabric, samples(12), samples(10), NYLON)
    for v in (0, 1):
        tube("Armhole" if v else "Side hem", [fabric(u, v) for u in samples(16)],
             .006, DARK, n=6)
    cloth("Side pocket opening", fabric, samples(12), [.77, .87], LIP)
    tube("Inner welt", [fabric(u, .87) for u in samples(13)], .003, WEBBING, n=5)


def dorsal():
    cols = [-cos(pi*u) for u in samples(24)]
    cloth("Dorsal ripstop", back, cols, samples(28, 0, 7), NYLON)
    cloth("Padded back", lambda u, t: back(u, t, False), cols, samples(15, 0, 7), LINING, inner=True)
    for t in (0, 7):
        cloth("Yoke" if t else "Base reinforcement", lambda u, v: tuple(
            mix(a, b, v) for a, b in zip(back(u, t), back(u, t, False))), cols, [0, 1], DARK)
        tube("Crescent binding", [back(u, t) for u in cols], .006, WEBBING)
    # Back pocket curves around the lumbar panel.
    def stash(u, t):
        p = back(u, t*(3.52 + u*.70))
        return offset(p, dz=-(.006 + .016*sin(pi*t*.73)) * (1-u*u)**.45)
    cloth("Rear stash", stash, cols, samples(12), DARK)
    tube("Rear opening", [stash(u, 1) for u in cols], .005, LIP, n=6)
    dashes(lambda f: offset(stash(-.95 + 1.9*f, .96), dz=-.0025), 27)
    for side in (-1, 1):
        tube("Lateral spine", [back(side, t) for t in samples(20, 0, 7)], .005, DARK, n=6)
        def border(t):
            return back(side*(.83 - .36 * max(0, t - 4.7)), t)
        tube("Watertight zipper", [border(t) for t in samples(21, .68, 6.65)], .006, RUBBER)
        tube("Zipper coil", [offset(border(t), dz=-.005) for t in samples(21, .68, 6.65)], .002, STEEL, n=4)
        x, y, z = border(5.05 if side < 0 else 4.67)
        oval("Rear slider", (x, y, z-.008), (.009, .011, .005), STEEL, n=8, rings=5)
        tube("Grab loop", [(x-.004, y, z-.011), (x-.012, y-.039, z-.033),
                           (x, y-.042, z-.032), (x+.004, y, z-.011)], .003, ORANGE, n=5)
        for j in range(4):
            u = side * (-1)**j * (.57 + .042*j)
            t = .19 + .233*j
            tip = offset(stash(u, t), dz=-.008)
            tube("Cord keeper", [stash(u*1.14, t-.033), tip,
                                 stash(u*1.14, t+.033)], .005, LIP, n=5)
            if j:
                # The cords follow the bulge of the elastic stash pocket.
                points = [offset(stash(mix(prev_u, u, f), t-.233*(1-f)),
                                 dz=-.008 + .003*side*sin(pi*f)) for f in samples(9)]
                tube("Compression cord", points, .0035, WEBBING, n=6)
            prev_u = u
        tube("Reflective flash", [offset(back(side*u, 4.29+u*.36), dz=-.002)
                                  for u in samples(6, .11, .62)], .0028, SILVER, n=5)
    insignia(lambda u, t: offset(back(u, t), dz=-.006), 0, 4.78, .55, .91)
    tube("Carry loop", [(-.041, 1.394, -.137), (-.034, 1.420, -.129),
                         (0, 1.43, -.128), (.034, 1.42, -.129), (.041, 1.394, -.137)],
         .008, WEBBING, n=7)


def flask(group, x, y0, z):
    part(group)

    def turn(name, profile, color, n=18):
        loft(name, [(y+y0, r, r*.94, x, z) for y, r in profile], color, n=n)

    turn("Soft flask", [(1.297, .030), (1.322, .033), (1.337, .032),
                       (1.345, .029), (1.354, .0235), (1.362, .022)], "flask:c0cbd9")
    turn("Neck", [(1.351, .024), (1.354, .026), (1.357, .026)], "d3dde6")
    turn("Cap", [(1.356, .027), (1.358, .029), (1.371, .028), (1.375, .024),
                 (1.376, .012)], ORANGE, n=22)
    for i in range(22):
        angle = 2*pi*i/22
        tube("Cap knurl", [(x + r*sin(angle), y+y0, z + .94*r*cos(angle))
                           for r, y in [(.0287, 1.358), (.0279, 1.37)]], .0014, "ff9945", n=4)
    turn("Bite valve", [(1.374, .012), (1.38, .011), (1.390, .009), (1.394, .011),
                       (1.398, .010), (1.400, .008)], ORANGE)
    turn("Nozzle", [(1.398, .011), (1.401, .010), (1.402, .006)], "ffc27c")
    turn("Outlet", [(1.401, .005), (1.403, .004)], RUBBER, n=10)


def reservoir():
    part("hose")
    path = [(-.082, 1.369, -.119), (-.128, 1.451, -.082), (-.128, 1.482, -.039),
            (-.128, 1.489, .005), (-.121, 1.479, .05), (-.118, 1.45, .087),
            (-.122, 1.412, .115), (-.126, 1.365, .134), (-.12, 1.34, .142)]
    tube("Hydration tube", path, .006, "64b5d0", n=8)
    tube("Mouthpiece", [path[-1], (-.111, 1.331, .149), (-.103, 1.341, .156)],
         [.008, .010, .008], WEBBING, n=8)


def build():
    part("pack")
    dorsal()
    for side in (-1, 1):
        strap = harness(side)
        chest(side, strap)
        wing(side, strap)
        if side > 0:
            bridge(strap)
    flask("pocket", .106, 0, .161)
    flask("flaskright", -.106, 0, .161)
    reservoir()
    belt()


def waistband(angle, height):
    """Fitted oval above the hips. Front is zero, both signs meet at the back."""
    return ((.197 - .014*height)*sin(angle),
            .952 + .093*height + .008*cos(2*angle),
            (.138 - .009*height)*cos(angle) - .004)


def belt_pocket(rear):
    # The long rear pocket and the narrow gel pouch share a zip and gripper.
    sign = -1 if rear else 1
    half = 1.14 if rear else .56
    center = pi if rear else -.48
    cols = samples(24 if rear else 16)

    def panel(u, t):
        a = center + half*(2*u - 1)
        p = waistband(a, t)
        gather = (sin(pi*u)*sin(pi*t))**.45
        bulge = (.068 if rear else .042) * gather + wrinkle(u, t*2, sign)*gather
        return offset(p, .028*sin(a)*gather, -.004*gather, sign*bulge)

    cloth("Lumbar pocket" if rear else "Gel pouch", panel, cols, samples(12), NYLON)
    for u in (0, 1):
        tube("Dart", [panel(u, t) for t in (0, .5, 1)], .0048, DARK, n=5)
    cloth("Zip tape", lambda u, t: offset(panel(u, t), dz=sign*.004),
          cols, [.70, .756, .82], RUBBER)
    tube("Zip coil", [offset(panel(u, .756), dz=sign*.005) for u in cols], .0022, STEEL, n=4)
    dashes(lambda f: offset(panel(f, .645), dz=sign*.0025), 36 if rear else 23)
    x, y, z = panel(.79, .756)
    oval("Slider", (x, y, z+.008*sign), (.011, .007, .005), STEEL, n=8, rings=5)
    tube("Zip pull", [(x-.005, y, z+.009*sign), (x-.012, y-.020, z+.018*sign),
                      (x-.006, y-.024, z+.022*sign), (x+.006, y, z+.009*sign)], .002, ORANGE, n=5)
    tube("Rubber grip", [(x-.009, y-.017, z+.021*sign), (x-.015, y-.040, z+.028*sign)],
         [.004, .006], ORANGE)
    insignia(lambda u, t: offset(panel(u, t), dz=sign*.003),
             .5, .22, .165 if rear else .28, .34)
    if rear:
        for edge in (-1, 1):
            tube("Reflective strip", [offset(panel(.5 + edge*f, .35+.30*f), dz=-.003)
                                      for f in samples(9, .14, .39)], .0027, SILVER, n=5)


def belt_sleeve():
    def sleeve(u, t):
        a = .257 + .94*u
        x, y, z = waistband(a, t)
        k = sin(pi*u)**.54
        gather = min(1, t*4)
        return (x + .007*k*gather, y + t*.014*(u-.5),
                z + k*gather*(.097 + .081*(u-.5)) + wrinkle(u, t*2, 1))
    cols = samples(16)
    cloth("Bottle holster", sleeve, cols, samples(14), NYLON)
    cloth("Lining", lambda u, f: tuple(mix(p, q, f) for p, q in
          zip(waistband(.257+.94*u, 1), sleeve(u, 1))), cols, [0, 1], LINING)
    cloth("Elastic", lambda u, t: offset(sleeve(u, t), dz=.002), cols, [.85, .92, 1], LIP)
    tube("Opening", [sleeve(u, 1) for u in cols], .004, DARK, n=6)
    dashes(lambda f: offset(sleeve(f, .9), dz=.0035), 19)
    for edge in (0, 1):
        tube("Holster edge", [sleeve(edge, t) for t in samples(5)], .0045, DARK, n=5)
    for i in range(3):
        cloth("Retroreflector", lambda u, t: offset(sleeve(.25+i*.115+u+t*.1, t), dz=.003),
              [0, .047], [.29, .41, .53], SILVER)


def belt():
    part("belt")
    angles = samples(52, -pi, pi)
    cloth("Hip band", waistband, angles, samples(4), LINING)
    for edge in (0, 1):
        tube("Border", [waistband(a, edge) for a in angles], .0058, DARK, n=6)
    belt_pocket(False)
    belt_pocket(True)
    belt_sleeve()
    for side in (-1, 1):
        def web(u, t):
            angle = side * (1.03 + 1.01*u)
            x, y, z = waistband(angle, t)
            return x + side*.005, y, z
        cloth("Side webbing", web, samples(10), [.22, .77], WEBBING)
        for t in (.26, .73):
            tube("Welt", [web(u, t) for u in samples(8)], .0028, LIP, n=4)
        for i in range(2):
            u = .36 + .29*i
            cloth("Loop", lambda s, t: offset(web(s, t), dx=side*.002),
                  [u, u+.09], [.014, .98], LIP)
    for x in (.024, .044):
        box("Buckle housing", (x, 1.002, .137), (.021, .034, .019), WEBBING, .003)
        box("Catch", (x, 1.002, .147), (.011, .020, .003), STEEL)
    box("Latch", (.034, 1.002, .151), (.012, .009, .004), ORANGE, .001)
    flask("beltflask", .116, -.282, .144)
