"""Food, hydration and first aid for the Aventure turntable.

Working dimensions are millimetres. Printed packaging is geometry so it follows
the packet around the turntable without UVs, texture downloads or runtime fonts.
"""

from math import ceil, cos, floor, sin, tau

import bmesh
import bpy

from studio_mesh import box, loft, mesh, oval, part, tube


BASE, TRIM, PRINT = "fabric:808080", "accent:808080", "label:808080"
SHADE, LIGHT = "fabric:494949", "fabric:b3b3b3"
INK, WHITE, CREAM, STEEL = "10223c", "fafcff", "fff0cf", "metal:a6bccf"
LEAF, RED, YELLOW = "328454", "e5342c", "ffbc34"


def mm(pt):
    return tuple(i / 1000 for i in pt)


def block(name, pos, size, color, bevel=0):
    return box(name, mm(pos), mm(size), color, bevel / 1000)


def bead(name, pos, size, color, n=10, rings=5):
    oval(name, mm(pos), mm(size), color, n, rings)


def cord(name, path, radius, color, n=6):
    tube(name, [mm(pt) for pt in path], radius/1000, color, n)


def lathe(name, profile, color, n=18, power=1):
    obj = loft(name, [mm(row) for row in profile], color, n, power)
    # Keep the planar base and lid from pulling the normals of the walls.
    for face in obj.data.polygons:
        if len(face.vertices) > 4:
            face.use_smooth = False


def circle(name, pos, radius, height, color, n=16):
    x, y, z = pos
    lathe(name, [(y-height/2, radius, radius, x, z),
                 (y+height/2, radius, radius, x, z)], color, n)


def conform(obj, project, step):
    """Split long strokes transversely before bending the print onto a surface."""
    data = obj.data
    xs = [v.co.x*1000 for v in data.vertices]
    cuts = range(floor(min(xs)/step)+1, ceil(max(xs)/step))
    if cuts:
        bm = bmesh.new()
        bm.from_mesh(data)
        for i in cuts:
            bmesh.ops.bisect_plane(bm, geom=bm.edges[:]+bm.faces[:],
                                   plane_co=(i*step/1000, 0, 0), plane_no=(1, 0, 0),
                                   dist=.00001)
        bm.to_mesh(data)
        bm.free()
    for v in data.vertices:
        x, z = project(v.co.x*1000, -v.co.y*1000)
        v.co.x, v.co.y = x/1000, -z/1000
    data.update()


def stamp(poly, z, color, wrap=False):
    """Thin ink layer facing the camera, with consistent baked occlusion."""
    points = [mm((x, y, z)) for x, y in poly]
    obj = mesh("Print", points, [tuple(range(len(points)))], color, smooth=False)
    if obj.data.polygons[0].normal.y > 0:
        obj.data.flip_normals()
    if wrap:
        conform(obj, lambda x, r: (r*sin(x/r), r*cos(x/r)), 5)
    return obj


def patch(x, y, z, w, h, color, wrap=False):
    stamp([(x-w/2, y-h/2), (x+w/2, y-h/2), (x+w/2, y+h/2), (x-w/2, y+h/2)], z, color, wrap)


def medallion(x, y, z, radius, color, n=16):
    stamp([(x+radius*cos(i*tau/n), y+radius*sin(i*tau/n)) for i in range(n)], z, color)


# Stencil strokes on wrappers and volume markings. Contoured glyphs use
# the same seven-unit cap height as the straight strokes.
OUTLINES = {
    "1": [(0, 4.7), (0, 5.95), (1.7, 7), (3.15, 7), (3.15, 1.2),
          (4, 1.2), (4, 0), (.35, 0), (.35, 1.2), (1.7, 1.2), (1.7, 5.57)],
    "C": [(4, 5.7), (1.78, 5.7), (1.37, 5.2), (1.37, 1.8), (1.78, 1.3),
          (4, 1.3), (4, 0), (1, 0), (0, 1.2), (0, 5.8), (1, 7), (4, 7)],
    "L": [(0, 7), (1.43, 7), (1.43, 1.3), (4, 1.3), (4, 0), (0, 0)],
    "M": [(0, 0), (0, 7), (1.1, 7), (2, 4), (2.9, 7), (4, 7),
          (4, 0), (2.94, 0), (2.94, 3.8), (2, 1.5), (1.06, 3.8), (1.06, 0)],
    "F": [(0, 7), (4, 7), (4, 5.7), (1.5, 5.7), (1.5, 4.05),
          (3.55, 4.05), (3.55, 2.8), (1.5, 2.8), (1.5, 0), (0, 0)],
}
GLYPHS = {
    "2": "abdeg", "3": "abcdg", "5": "acdfg", "6": "acdefg", "8": "abcdefg",
    "A": "abcefg", "E": "adefg", "G": "acdefh", "I": "i", "S": "acdfg", "+": "gj",
}
STROKES = {
    "a": (2, 6.4, 4, 1.2), "b": (3.4, 5, 1.2, 3.2), "c": (3.4, 2, 1.2, 3.2),
    "d": (2, .6, 4, 1.2), "e": (.6, 2, 1.2, 3.3), "f": (.6, 5, 1.2, 3.3),
    "g": (2, 3.5, 4, 1.2), "h": (2.9, 3.5, 2.2, 1.2), "i": (2, 3.3, 1.7, 6.6),
    "j": (2, 3.5, 1.2, 4),
}


def mark(word, x, y, z, height, color, vertical=False, wrap=False):
    k = height/7
    for i, char in enumerate(word):
        start = (i-(len(word)-1)/2)*5.1 - 2
        if char in OUTLINES or char in "0O":
            paths = [OUTLINES[char]] if char in OUTLINES else [
                [(0, 3.5), (0, 6), (.9, 7), (3.1, 7), (4, 6), (4, 3.5),
                 (2.65, 3.5), (2.65, 5.44), (2.34, 5.8), (1.66, 5.8),
                 (1.35, 5.44), (1.35, 3.5)]]
            if char in "0O":
                paths.append([(a, 7-b) for a, b in paths[0]])
            for path in paths:
                pts = [((a+start)*k, (b-3.5)*k) for a, b in path]
                stamp([(x-v, y+u) if vertical else (x+u, y+v) for u, v in pts],
                      z, color, wrap)
            continue
        for stroke in GLYPHS[char]:
            a, b, w, h = STROKES[stroke]
            u = (a+start) * k
            v = (b-3.5)*k
            if vertical:
                patch(x-v, y+u, z, h*k, w*k, color)
            else:
                patch(x+u, y+v, z, w*k, h*k, color, wrap)


def crimp(y, w, color):
    # Scalloped foil seam with alternating pressed ribs and a torn edge.
    n = 17 if w > 20 else 8
    sign = 1 if y > 0 else -1
    rings = []
    for side in (-1, 1):
        for h in (0, 1.8, 3, 7.7):
            row = []
            for i in range(2*n+1):
                u = i/n-1
                rib = .73*(i % 2) if h > 2 else -.24
                notch = (i % 2)*1.25 if h > 7 else 0
                row.append(mm((u*w, y+sign*(h-notch), side*(.78+rib)+.68*sin(5*u))))
            rings.append(row)
    width = 2*n+1
    faces = [(a, a+1, a+width+1, a+width) for j in (0, 1, 2, 4, 5, 6)
             for a in range(j*width, j*width+2*n)]
    faces += [(a, a+1, a+4*width+1, a+4*width) for a in range(3*width, 4*width-1)]
    mesh("Heat seal", sum(rings, []), faces, color, False)
    for side in (-1, 1):
        cord("Cold seal", [(w*u, y+sign*2, side*.81+.68*sin(5*u))
                           for u in (i/6 for i in range(-6, 7))], .37, color, 4)


def foil_radius(x):
    return 11 - .0018*x*x


def packet(kind):
    """The central panel has a ruled printing surface. Tension at the jaws
    squeezes the edges into folds, continuous with the rest of the film."""
    part("s-"+kind)
    wide = kind == "puree"
    w = 32 if wide else 26.5
    # height, half-width, depth, crumpling
    profile = [(-62, 31, .75, .12), (-59, 30, 2.4, .75), (-56, 29, 5.3, 1.15),
               (-53, w+1.4, 8.7, 1), (-50, w+.8, 10.3, .46),
               (-47, w, 11, 0), (-39, w-.4, 11, 0), (-23, w+.2, 11, 0),
               (1, w, 11, 0), (21, w-.4, 11, 0), (34, w, 11, 0)]
    profile += {
        "bar": [(45, w, 11, 0), (49, w+.3, 10.7, .35), (53, w+.9, 8.8, .9),
                (57, 30, 4.7, 1.08), (61, 31, .85, .13)],
        "gel": [(37, 26, 10, .35), (41, 22, 8, .8), (45, 16, 6, .75),
                (48, 10, 4.2, .4), (52, 9, 2.5, .15), (54, 7.2, 1.6, .1),
                (56, 11, 1.2, 0), (61, 13, .85, 0)],
        "puree": [(40, w, 10, .45), (46, 31, 8, .76), (51, 24, 6, .63),
                  (56, 17, 4, .25), (59, 9, 3, 0)],
    }[kind]
    points = []
    width = 0
    for y, half, depth, pinch in profile:
        # Keep the ink inside the ruled area, even on a narrow energy gel.
        rim = min(22.5, .865*half)
        for side in (1, -1):
            for i in range(-10, 11):
                x = side*i*rim/10
                u = x/rim
                ripple = sin(17*u + .24*y) + .43*sin(35*u-.27*y)
                z = depth*foil_radius(x)/11 + pinch*ripple
                points.append(mm((x, y, side*z)))
            for f, h in ((.51, .82), (.89, .54), (1, .25), (1, -.25), (.89, -.54), (.51, -.82)):
                x = side*(rim+f*(half-rim))
                z = side*depth*h
                points.append(mm((x+.41*sin(.61*y+h*3), y, z)))
        if not width:
            width = len(points)
    faces = [(j*width+i, j*width+k, (j+1)*width+k, (j+1)*width+i)
             for j in range(len(profile)-1) for i in range(width)
             for k in [(i+1) % width]]
    faces.extend([tuple(range(width)), tuple(range(len(points)-width, len(points)))])
    mesh("Laminated film", points, faces, BASE)
    crimp(-61, 31, TRIM)
    if wide:
        screw_cap(0, 58, 0, 11, 14, TRIM, 10)
    else:
        crimp(60, 13 if kind == "gel" else 31, TRIM)
    if kind == "gel":
        block("Tear line", (0, 53.8, 1.95), (15, 1.2, 1.1), TRIM)

    # Overlapping strip and reverse printing, stitched to the same curvature.
    block("Fin seal", (0, -6, -11.2), (3.3, 82, 1.4), SHADE)
    for x in (-1.6, 1.6):
        block("Fold", (x, -6, -11.8), (.36, 81, .5), LIGHT)
    for i in range(3):
        block("Crease", (i*.9-.9, -6, -11.9), (.4, 80, .3), SHADE)

    def back(x, y, dx, dy, color, dz=.21):
        obj = stamp([(x-dx/2, y-dy/2), (x+dx/2, y-dy/2),
                     (x+dx/2, y+dy/2), (x-dx/2, y+dy/2)], -11, color)
        conform(obj, lambda x, _: (x, -foil_radius(x)-dz), 7)
        obj.data.flip_normals()

    back(-11.8, 12, 17.5, 38, CREAM)
    back(-11.8, 27, 15, 4, INK, .42)
    for i in range(8):
        back(-11.8, 22.5-i*3.6, 15, .55, INK, .42)
        back(-7.8, 20.8-i*3.6, 5 if i%2 else 6.7, .84, INK, .42)
        back(-17, 20.8-i*3.6, 3, .84, INK, .42)
    back(11.9, 28, 17, 4, TRIM)
    for i in range(19):
        length = (16, 13.4, 16, 11, 16, 9.5)[i%6]
        back(20-length/2, 22-i*3.15, length, 1.12, LIGHT)
    back(-12, -24, 17, 23, WHITE)
    for i in range(10):
        back(-18.75+i*1.5, -23, (.52, 1.05, .6)[i%3], 18, INK, .42)


def summit():
    part("s-summit")
    # Two distant cirques, a lit ridge and its shadowed couloir. The skyline
    # and snowfields share contour points to avoid stray slivers of sky.
    stamp([(-24, -45), (-24, -21), (-18, -17), (-14, -19), (-6, -12),
           (4, -17), (14, -10), (24, -19), (24, -45)], 11.4, "4581c3")
    medallion(16, 2, 11.5, 6, "ffca57", 20)
    stamp([(-24, -36), (-15, -28), (-9, -19), (-6, -19), (5, -3),
           (9, -7), (11, -7), (18, -20), (24, -26), (24, -39),
           (-23, -41)], 11.7, WHITE)
    stamp([(-21, -37), (-9, -26), (-2, -22), (6, -8), (9, -13), (11, -11),
           (18, -20), (24, -26), (24, -38), (5, -39)], 11.95, "4c6180")
    stamp([(-24, -36), (-15, -30), (-13, -31), (-6, -24), (-8, -31),
           (0, -23), (5, -8), (9, -20), (9, -16), (18, -28),
           (22, -27), (24, -30), (24, -39), (-24, -41)], 12.15, "192c46")
    stamp([(-18, -39), (-6, -32), (-3, -26), (5, -12), (-3, -33),
           (-9, -36)], 12.35, "bacedd")
    stamp([(-24, -35), (-19, -33), (-12, -36), (-2, -32), (3, -34),
           (11, -30), (17, -31), (24, -26), (24, -50), (-24, -50)], 12.55, "b64f1c")
    stamp([(-24, -38), (-13, -42), (-4, -37), (5, -40),
           (19, -33), (24, -34), (24, -51), (-24, -51)], 12.75, TRIM)
    patch(0, -48.2, 13, 30, 1, "783312")
    # Close-set vertical display lettering, printed over the upper ridge.
    patch(-6, 22.5, 11.6, 27, 54, CREAM)
    patch(-6, 22.5, 12.1, 25.5, 52.5, "gloss:ea3024")
    for char, y in zip("CLIF", (4.5, 18, 29, 39.5)):
        mark(char, -6.5, y, 12.9, 20, WHITE, True)
    patch(14.5, 40, 12, 10, 2, WHITE)
    patch(13, 36, 12, 7, 1.2, WHITE)
    for y, x, w in [(27, 15, 11), (25, 12, 7), (14, 14, 10), (12, 16, 8)]:
        patch(x, y, 12, w, .75, "87b8dc")


def fruit(kind):
    part("s-"+kind)
    # Artwork is re-coloured separately from the sachet for each flavour.
    if kind == "slice":
        medallion(0, -14, 12.3, 18, PRINT)
        medallion(0, -14, 12.5, 15, CREAM)
        for i in range(8):
            a = tau*i/8
            stamp([(2*cos(a+.4), -14+2*sin(a+.4)),
                   (14*cos(a+.06), -14+14*sin(a+.06)),
                   (14*cos(a+.43), -14+14*sin(a+.43)),
                   (14*cos(a+.74), -14+14*sin(a+.74))], 12.8, PRINT)
    elif kind == "mango":
        stamp([(-16, -23), (-13, -7), (-6, 0), (1, 2), (10, -5),
               (11, -13), (4, -26), (-8, -31), (-17, -29)], 12.4, "ffb319")
        stamp([(-16, -22), (-12, -9), (-7, -4), (0, -3),
               (-5, -9), (-10, -21)], 12.6, "ffe48c")
        medallion(8, -20, 12.8, 12, PRINT)
        medallion(8, -20, 13, 9.5, "ffdd43")
        for i in range(7):
            medallion(8+6*cos(i*tau/7), -20+6*sin(i*tau/7), 13.2, 1.65, "802553", 6)
    elif kind == "berry":
        for i, (x, y) in enumerate([(-7, -11), (7, -9), (0, -22)]):
            medallion(x, y, 12.3+.3*i, 10, PRINT)
            medallion(x-3, y+4, 12.45+.3*i, 2.3, "ff9991", 8)
    elif kind == "pear":
        stamp([(-14, -13), (-7, -5), (-5, 1), (1, 4), (7, 0), (8, -6),
               (15, -15), (16, -24), (10, -31), (-6, -32), (-16, -26)], 12.3, PRINT)
        medallion(-8, -18, 12.6, 3, "fdffc5", 8)
    elif kind == "banana":
        stamp([(-16, -25), (-14, -28), (-3, -30), (9, -26), (16, -15),
               (15, -5), (10, 1), (7, -9), (-1, -18)], 12.4, PRINT)
        stamp([(-13, -26), (3, -22), (12, -12), (5, -23)], 12.6, "c07b28")
    else:
        for i, x in enumerate((-7, 6)):
            stamp([(x-6, -17), (x+7, 0), (x+8, -17), (x+4, -27),
                   (x-1, -29), (x-7, -25)], 12.4+i*.3, PRINT)
            stamp([(x, -21), (x+5, -6), (x+2, -23)], 12.6+i*.3, CREAM)
    stamp([(-4, 0), (-15, 5), (-17, 10), (-5, 9), (1, 3)], 13.1, LEAF)
    stamp([(-1, 2), (6, 10), (15, 9), (12, 4)], 13.2, "86c355")


def food():
    for kind in ("bar", "gel", "puree"):
        packet(kind)
    summit()
    for kind in ("slice", "berry", "pear", "banana", "almond", "mango"):
        fruit(kind)
    part("s-fresh")
    stamp([(-23, -44), (-23, 3), (-16, 15), (23, 23),
           (23, -22), (17, -34)], 11.8, CREAM)
    patch(0, 28, 11.8, 24, 3, WHITE)
    patch(0, 34, 11.8, 35, 4, WHITE)
    for i in range(3):
        patch(-11+11*i, -46, 11.8, 8, 2, TRIM)
    for text in ("100", "160", "CAF", "GO", "GEL", "ISO+"):
        part("s-print"+text.replace("+", "plus"))
        stamp([(-22, 28), (21, 28), (21, 8), (17, 4), (-22, 4)], 11.7, TRIM)
        mark("100" if text == "CAF" else text, 0, 16, 12.6,
             16 if len(text) < 4 else 13, PRINT)
        if text == "CAF":
            mark("CAF", 0, -17, 12, 15, RED)
        elif text == "ISO+":
            drop(0, -16, 12, 10, TRIM)
        elif text in ("GO", "GEL"):
            stamp([(-14, -15), (-2, -.8), (11, -.8), (3, -11), (12, -11),
                   (-8, -29), (-3, -15)], 12.1, TRIM)
        else:
            stamp([(-18, -22), (-4, -2), (2, -11), (-1, -15), (-4, -11),
                   (-11, -22)], 12, TRIM)
            stamp([(-5, -22), (6, -6), (18, -22), (11, -22),
                   (6, -15), (1, -22)], 12, TRIM)
        patch(0, -34, 12, 36, 1.5, TRIM)
        for i in range(10):
            patch(-16.2+3.6*i, -40, 12, 1.7, 6 if i%3==0 else 3, TRIM)
    part("s-mix")
    for x in (-12, 0, 12):
        medallion(x, 39, 12, 4, TRIM, 10)



def screw_cap(x, y, z, r, h, color, count=18):
    """Continuous knurled rim, with a moulding channel above its tear ring."""
    circle("Security ring", (x, y, z), r*.90, h*.22, INK, count)
    circle("Lower lip", (x, y+h*.13, z), r*1.04, h*.11, color, count*2)
    rings = [(h*.16, .97, 0), (h*.25, .99, .015), (h*.32, .99, .04),
             (h*.76, .97, .04), (h*.85, .96, .01), (h*.97, .89, 0)]
    points = []
    n = 2*count
    for dy, radius, groove in rings:
        for i in range(n):
            angle = tau*i/n
            width = r*(radius+groove*(1 if i%2 else -1))
            points.append(mm((x+width*sin(angle), y+dy, z+width*cos(angle))))
    faces = [(a, b, b+n, a+n) for j in range(len(rings)-1)
             for i in range(n) for a, b in [(j*n+i, j*n+(i+1)%n)]]
    faces.extend((tuple(range(n)), tuple(range(len(points)-n, len(points)))))
    obj = mesh("Fluted cap", points, faces, color)
    for face in obj.data.polygons:
        if len(face.vertices) > 4 or y+h*.33 < face.center.z*1000 < y+h*.75:
            face.use_smooth = False


def drop(x, y, z, r, color, wrap=False):
    # Rounded shoulders and a punched-out gleam on a cylindrical print.
    silhouette = [(0, 1.55), (.76, .46), (.94, .08), (.96, -.31),
                  (.81, -.68), (.49, -.94), (.13, -1.05), (-.28, -1.02),
                  (-.65, -.81), (-.9, -.47), (-.98, -.13), (-.87, .31)]
    stamp([(x+r*u, y+r*v) for u, v in silhouette], z, color, wrap)
    stamp([(x+.60*r, y+.14*r), (x+.67*r, y-.34*r), (x+.46*r, y-.66*r),
           (x+.14*r, y-.77*r), (x+.03*r, y-.59*r), (x+.34*r, y-.39*r)],
          z+.47, "gloss:ddeeff" if color != PRINT else LIGHT, wrap)


def graduations(radius, y, step, count):
    for i in range(count):
        a = -1.17
        b = a + (.47 if i % 2 == 0 else .22)
        pts = [(radius*sin(t), y+i*step, radius*cos(t)) for t in (a, (a+b)/2, b)]
        cord("Graduation", pts, 1, PRINT, 4)
    mark("ML", 0, -32, radius, 6.7, PRINT, wrap=True)
    for side in (-1, 1):
        patch(side*10, -32, radius, 6, 1, PRINT, True)


def flask_back(r):
    # A two-colour screen print on the reverse. Wrap around the barrel so
    # the ridges stay in place as the player drags past the silhouette.
    def reverse(poly, color):
        obj = stamp(poly, r, color, wrap=True)
        obj.rotation_euler.z = tau/2

    reverse([(-21, -6), (-6, 18), (0, 9), (-3, 4), (-6, 9), (-15, -6)], PRINT)
    reverse([(-7, -6), (7, 15), (22, -6), (15, -6), (7, 5), (0, -6)], PRINT)
    for i, width in enumerate((16, 11, 14)):
        y = -14-i*5
        reverse([(-width, y), (width, y), (width, y-2), (-width, y-2)], PRINT)
    for side in (-1, 1):
        for j in range(3):
            x = side*(27+j*3.6)
            y = 31-j*5
            reverse([(x, -y), (x+1.7*side, -y), (x+1.7*side, y), (x, y)], LIGHT)


def soft_flask():
    """Soft TPU tapers into the folded heel and into the rigid cap thread."""
    # y, half width, half depth, strength of the pleats.
    sections = [(-97, 22, 16, .1), (-92, 26, 22, .45), (-87, 28, 26, 1),
                (-82, 29, 28, 1.75), (-76, 29, 29, 1.9), (-70, 30, 30, 1.5),
                (-64, 31, 31, .75), (-55, 31, 31, .25), (-43, 31.7, 31.8, .15),
                (-34, 32, 32, 0), (0, 32, 32, 0), (27, 32, 32, 0),
                (49, 32, 32, 0), (55, 33, 32.5, .2), (60, 33, 32, .5),
                (64, 32, 31, .65), (70, 30, 29, .6), (74, 28, 27, .45),
                (77, 25, 24, .12), (80, 23, 23, 0)]
    n = 32
    points = []
    for y, a, b, tension in sections:
        for i in range(n):
            t = i*tau/n
            fold = tension*(.86*sin(t*4+y*.34) + .42*cos(t*7-y*.51))
            points.append(mm(((a+fold)*sin(t), y+1.35*tension*sin(2*t),
                              (b+fold)*cos(t))))
    faces = [(a, b, b+n, a+n) for j in range(len(sections)-1)
             for i in range(n) for a, b in [(j*n+i, j*n+(i+1)%n)]]
    faces.extend((tuple(range(n)), tuple(range(len(points)-n, len(points)))))
    mesh("Soft flask", points, faces, BASE)
    lathe("Weld", [(-101, 19, 16), (-99, 24, 19), (-95, 26, 22), (-92, 26.4, 22.4)], SHADE)
    circle("Neck", (0, 79.5, 0), 24, 5, "gloss:b6d0dc", 28)
    for side in (-1, 1):
        cord("Lateral seam", [(side*31, -62, 0), (side*32, -40, 0),
                              (side*32, 47, 0), (side*33, 56, 0),
                              (side*31, 65, 0)], .92, LIGHT, 5)
    # Keep the ink independent of the bottle's occlusion bake. A printed
    # graphic should not cast a shadow on the underlying reservoir.
    part("s-flask-ink")
    graduations(32.5, -43, 12, 8)
    flask_back(32.5)
    drop(0, 23, 32.5, 12, PRINT, True)


def hydration():
    # Soft TPU reservoir with a welded spine, sliding hanger and hose.
    part("s-bladder")
    lathe("Reservoir", [(-157, 41, 12), (-151, 68, 23), (-135, 80, 31),
                        (-92, 82, 33), (-45, 80, 32), (0, 76, 31),
                        (54, 80, 34), (99, 82, 31), (137, 84, 18),
                        (155, 88, 6)], BASE, 24, .65)
    for side in (-1, 1):
        cord("Welded film", [(side*x, y, 0) for x, y in
             [(36, -157), (70, -151), (80, -135), (82, -92), (76, 0),
              (82, 99), (88, 152)]], 3.5, LIGHT)
        cord("Grip", [(side*45, 148, 0), (side*35, 183, 0), (0, 184, 0)], 6, TRIM)
    block("Slider", (0, 152, 0), (195, 21, 21), TRIM, 5)
    block("Rail", (0, 154, 11), (165, 5, 2), INK)
    for i in range(6):
        block("Release", (-88+i*5, 152, 12), (2, 14, 3), PRINT)
    for side in (-1, 1):
        for i, (rx, rz) in enumerate([(82,33), (81,32), (79,32), (77,31),
                                      (77,32), (79,33), (80,34), (81,32)]):
            w = 12 if i % 2 else 20
            # Match the superellipse of the reservoir at the printed tick.
            cord("Scale", [(side*x, -80+i*23, rz*(1-(x/rx)**(2/.65))**(.65/2)+.5)
                           for x in (62-w, 62-w/2, 62)], 1.3, PRINT, 5)
    block("Baffle", (0, -14, 32), (17, 96, 7), LIGHT, 3)
    for side in (-1, 1):
        cord("Dorsal reinforcement", [(side*x, y, -z) for x, y, z in
             [(29, -142, 27), (42, -113, 30), (41, -48, 30),
              (38, 0, 29), (40, 56, 32), (39, 101, 28), (32, 132, 20)]], 4, SHADE)
    for i in range(3):
        block("Rail stop", (70+i*5, 151, -11), (2, 13, 3), PRINT)
    bead("Connector", (2, -114, 34), (27, 24, 10), TRIM)
    cord("Hydration tube", [(0, -114, 38), (8, -122, 59), (38, -146, 56),
                            (84, -149, 43), (116, -121, 31), (132, -68, 18),
                            (134, 30, 0), (130, 113, -10), (107, 178, -10),
                            (77, 212, 0), (23, 229, 10), (-50, 222, 15),
                            (-108, 198, 15), (-125, 163, 19), (-124, 101, 28)], 7.5, TRIM, 9)
    cord("Hose lock", [(-124, 126, 23), (-124, 96, 27), (-117, 91, 29)], 11, INK, 8)
    cord("Bite valve", [(-118, 94, 29), (-101, 89, 29), (-94, 84, 29)], 9, PRINT, 8)
    for capacity in ("2L", "3L"):
        part("s-"+capacity)
        drop(0, 75, 35, 21, TRIM)
        mark(capacity, 0, -82, 35, 29, TRIM)

    # A flask designed around the same nozzle and orange collar as the worn vest.
    part("s-flask")
    soft_flask()
    part("s-nozzle")
    screw_cap(0, 82, 0, 27, 18, TRIM, 23)
    circle("Valve mount", (0, 100, 0), 14, 3, "gloss:efe5d2", 20)
    lathe("Bite valve", [(100, 12, 12), (104, 11, 11), (109, 9, 9),
                         (116, 8, 8), (120, 11, 11), (124, 10, 10)], TRIM)
    circle("Lip", (0, 124, 0), 10, 3, "gloss:ffe2ae")
    circle("Opening", (0, 125.8, 0), 6, 1.5, INK)
    circle("Pressure valve", (0, 126.6, 0), 4, .9, STEEL, 10)
    part("s-mini")
    lathe("Reducer", [(80, 25, 25), (83, 25, 25), (87, 19, 19)], INK, 24)
    screw_cap(0, 86, 0, 20, 17, TRIM, 18)
    lathe("Push valve", [(102, 12, 12), (108, 11, 11), (114, 9, 9),
                         (120, 10, 10), (122, 8, 8)], "gloss:daf5f8")
    circle("Lip", (0, 122, 0), 10, 4, TRIM)
    circle("Outlet", (0, 124, 0), 5, 2, INK)
    part("s-sport")
    screw_cap(0, 82, 0, 27, 21, TRIM, 22)
    circle("Spring lock", (0, 105, 0), 17, 9, INK)
    circle("Nozzle fitting", (0, 110, 0), 13, 6, PRINT)
    cord("Bent valve", [(0, 110, 0), (1, 118, 0), (7, 126, 0), (16, 130, 0)],
         9, "gloss:9bbdd5", 12)
    cord("Mouthpiece", [(12, 128, 0), (20, 132, 0)], 10, TRIM, 12)
    cord("Opening", [(19, 132, 0), (21, 133, 0)], 6, INK, 10)
    part("s-speed")
    screw_cap(0, 82, 0, 26, 20, TRIM)
    circle("Twist valve", (0, 106, 0), 14, 10, INK)
    circle("Nozzle", (0, 117, 0), 10, 18, "gloss:c4f6ff")
    circle("Lip", (0, 125, 0), 12, 4, PRINT)
    cord("Pull tab", [(20, 91, 0), (44, 96, 0), (49, 108, 0), (38, 117, 0),
                      (24, 111, 0), (18, 98, 0)], 4, TRIM, 6)
    part("s-filter")
    screw_cap(0, 82, 0, 28, 22, TRIM)
    lathe("Filter", [(103, 23, 23), (111, 23, 23), (121, 16, 16),
                     (125, 15, 15)], WHITE)
    circle("Tap", (0, 128, 0), 16, 12, TRIM)
    cord("Hinge", [(-17, 115, 0), (-23, 124, 0), (-20, 136, 0), (17, 136, 0)], 4, INK)
    for i in range(3):
        circle("Filter ribs", (0, 107+i*4.5, 0), 24.5-i*1.65, 2, STEEL)

    part("s-bottle")
    lathe("Bottle", [(-104, 33, 33), (-101, 39, 39), (-94, 41, 41),
                     (-67, 41, 41), (-63, 39, 39), (-60, 41, 41),
                     (35, 41, 41), (40, 39, 39), (44, 41, 41), (53, 41, 41),
                     (65, 38, 38), (75, 29, 29), (81, 26, 26)], BASE, 24)
    circle("Foot", (0, -98, 0), 41.5, 8, SHADE, 24)
    part("s-bottle-ink")
    graduations(41.55, -50, 13, 7)
    flask_back(41.55)
    drop(0, 11, 41.55, 12, PRINT, True)
    part("s-loop")
    screw_cap(0, 78, 0, 30, 24, TRIM)
    cord("Finger loop", [(-24, 93, 0), (-33, 113, 0), (-25, 129, 0),
                         (-3, 134, 0), (18, 128, 0), (26, 106, 0), (24, 95, 0)], 6, TRIM)
    part("s-valve")
    screw_cap(0, 78, 0, 31, 27, TRIM)
    block("Flip top", (0, 109, 0), (60, 20, 48), TRIM, 8)
    block("Thumb catch", (0, 102, 27), (24, 23, 10), PRINT, 4)
    cord("Tether", [(-23, 88, 0), (-57, 82, 0), (-62, 97, 0),
                    (-55, 121, 0), (-40, 133, 0), (-24, 115, 0)], 4, INK)
    for text in ("250", "500", "600", "800", "1000"):
        part("s-ml"+text)
        mark(text, 0, -18, 41.55 if text == "800" else 32.5,
             14 if text != "1000" else 12, PRINT, wrap=True)



def first_aid():
    part("s-dressing")
    block("Sterile backing", (0, 0, 0), (101, 57, 4), WHITE, 1.8)
    block("Sealed edge", (0, 0, 2), (95, 51, 1.4), "4b9abb")
    for x in (-40, 40):
        for i in range(8):
            block("Seal", (x, -20+i*5.7, 3), (9, 2, 1), "76c9cc")
    # Hydrocolloid with a thicker centre and small ventilation holes.
    block("Dressing", (0, 0, 4), (82, 24, 3), "eeaf72", 1.4)
    block("Pad", (0, 0, 6), (27, 19, 3), CREAM, 1.4)
    for y in range(-6, 7, 3):
        patch(0, y, 7.7, 22, .6, "e3cca7")
    for side in (-1, 1):
        for j in range(3):
            for i in range(4):
                medallion(side*(17+5*i), -6+6*j, 5.7, 1.3, "aa6631", 6)
    patch(-29, 19, 3, 10, 3, WHITE)
    patch(-29, 19, 3, 3, 10, WHITE)
    patch(-9, 20, 3, 21, 1.6, WHITE)
    patch(-12, 17, 3, 15, 1, WHITE)
    block("Peel tab", (32, 0, -2.35), (25, 46, .7), "4b9abb")
    for i in range(5):
        block("Backing seam", (-14, 14-7*i, -2.45), (49-i%2*13, 1.9, .7), STEEL)
    block("Dressing mark", (32, 0, -2.86), (14, 4, .45), WHITE)
    block("Dressing mark", (32, 0, -2.86), (4, 14, .45), WHITE)

    part("s-aid")
    lathe("First aid pouch", [(-59, 57, 21), (-54, 74, 27), (-43, 82, 30),
                              (40, 82, 30), (52, 74, 28), (57, 63, 23)], BASE, 24, .33)
    rim = [(-56, -56), (58, -56), (73, -52), (80, -40), (80, 39),
           (70, 52), (55, 55), (-55, 55), (-72, 51), (-81, 38), (-81, -39), (-70, -54)]
    for z in (-15, 15):
        cord("Piping", [(x, y, z) for x, y in rim+[rim[0]]], 3, SHADE)
    for y in (-10, 10):
        cord("Zipper", [(x*1.04, h*1.07, y*.38) for x, h in rim[2:10]], 4.5, INK)
    cord("Handle", [(-40, 54, -10), (-31, 74, -12), (-24, 78, -12),
                    (24, 78, -12), (31, 74, -12), (40, 54, -10)], 7, INK)
    for x in (-55, 55):
        block("Guard", (x, -11, 27), (12, 72, 6), SHADE)
        for y in (17, 30):
            block("Reflective stitch", (x, y, 31), (11, 6, 2), WHITE)
    for side in (-1, 1):
        x = side*17
        block("Slider", (x, 62, 4), (19, 8, 16), STEEL, 2)
        cord("Zipper pull", [(x-5, 64, 13), (x, 56, 32), (x+5, 64, 13)], 3, INK)
        block("Grip", (x, 47, 33), (9, 20, 6), TRIM, 2)
    block("Patch", (0, -6, 30), (68, 68, 4), SHADE, 2)
    block("Cross", (0, -6, 33), (20, 54, 3), WHITE)
    block("Cross", (0, -6, 33), (54, 20, 3), WHITE)
    for side in (-1, 1):
        x = side*42
        cord("Belt loop", [(x, -41, -29), (x, -34, -35), (x, 34, -35),
                           (x, 41, -29)], 8, INK, 5)
        for y in (-30, 30):
            block("Reinforcement", (x, y, -37), (25, 15, 8), SHADE)
            for h in (-4, 4):
                block("Stitching", (x, y+h, -41), (19, 1.6, 1.1), LIGHT)
    block("Emergency cross", (0, 0, -31), (39, 13, 4), WHITE)
    block("Emergency cross", (0, 0, -31), (13, 39, 4), WHITE)

    part("s-foil")
    for j in range(4):
        block("Fold", (0, 0, j*4-7), (120-j*2, 77-j, 5),
              "metal:c78b3c" if j % 2 else "metal:c3cfd5", 2)
    # Uneven crumpled facets catch different highlights as the packet rotates.
    pts = [mm(((i-7)*8, (j-5)*7.4, 9.5+2*sin(31*i+11*j)+cos(7*i)))
           for j in range(11) for i in range(15)]
    for k, color in enumerate(("metal:edab32", "metal:fff0a5", "metal:f9c45d")):
        faces = [(a, a+1, a+16, a+15) for j in range(10) for i in range(14)
                 for a in [j*15+i] if (i*i+j*7+3*i*j) % 3 == k]
        obj = mesh("Mylar folds", pts, faces, color, False)
        for p in obj.data.polygons:
            if p.normal.y > 0:
                p.flip()
    block("Band", (0, 0, 2), (44, 80, 25), INK, 2)
    for i in range(7):
        block("Instructions", (0, 21-7*i, -11), (32 if i%2 else 24, 2, 1), STEEL)
    patch(0, 24, 15, 43, 8, TRIM)
    patch(0, -25, 15, 43, 5, TRIM)
    stamp([(-17, -10), (0, 13), (17, -10), (9, -10), (0, 3), (-9, -10)], 15, WHITE)
    patch(0, -15, 15, 28, 2, WHITE)

    part("s-sun")
    lathe("Sun cream", [(-44, 18, 15), (-39, 21, 17), (-18, 25, 16),
                        (18, 29, 13), (47, 31, 3), (55, 31, 1)], BASE, 24, .58)
    block("Crimp", (0, 54, 0), (63, 8, 3), TRIM)
    for i in range(15):
        block("Ridge", (-28+i*4, 54, 1), (2, 7, 2), LIGHT)
    lathe("Hinge cap", [(-63, 18, 16), (-61, 21, 18), (-47, 21, 18),
                        (-43, 18, 16)], WHITE)
    block("Flip tab", (0, -56, 17), (14, 6, 3), STEEL, 1)
    medallion(0, 9, 16, 11, WHITE, 18)
    for i in range(10):
        a = i*tau/10
        cord("Ray", [(r*cos(a), 9+r*sin(a), 16-2*sin(a)) for r in (14, 19)], 1.55, WHITE, 5)
    for y in (-18, -25):
        cord("Waves", [(x, y+1.6*sin(.4*x), 16.8-.009*x*x)
                       for x in range(-16, 17, 2)], 1.55, PRINT, 5)

    part("s-ion")
    lathe("Electrolytes", [(-76, 26, 26), (-70, 33, 33),
                            (-53, 33, 33), (-48, 30, 30), (17, 30, 30), (25, 34, 34),
                            (31, 34, 34), (45, 28, 28), (53, 17, 17), (62, 16, 16)], BASE)
    for y in (-65, -58, 31):
        circle("Grip ring", (0, y, 0), 35, 3, LIGHT)
    circle("Sleeve", (0, -15, 0), 31, 65, PRINT, 24)
    screw_cap(0, 57, 0, 19, 17, TRIM)
    stamp([(-17, -20), (-2, 11), (13, 11), (3, -8), (17, -8),
           (-10, -43), (-1, -20)], 32, TRIM, True)
    for i in range(6):
        label = stamp([(-10, 8-5*i), (10, 8-5*i), (10, 6-5*i),
                       (-10, 6-5*i)], 32, CREAM, True)
        label.rotation_euler.z = tau/2



def spoon():
    bead("Spoon", (62, 65, 25), (21, 6, 14), STEEL, 12, 4)
    cord("Handle", [(67, 69, 21), (105, 75, 16), (154, 79, -1)], 4, STEEL)
    cord("Grip", [(116, 76, 12), (150, 79, 0), (160, 79, -3)], 7, TRIM)


def garnish(x, y, z):
    for i in range(3):
        cord("Herbs", [(x, y, z), (x+10*sin(tau*i/3), y+4, z+11*cos(tau*i/3))],
             3.2, LEAF, 4)


def mug():
    x, z = 103, -60
    lathe("Enamel mug", [(2, 26, 26, x, z), (7, 33, 33, x, z),
                        (73, 36, 36, x, z), (77, 35, 35, x, z)], CREAM)
    circle("Enamel edge", (x, 76, z), 37, 5, INK)
    circle("Coffee", (x, 79, z), 33, 2, "582e1d")
    cord("Crema", [(x+28*cos(i*.21), 80.4, z+28*sin(i*.21))
                    for i in range(13)], 1.9, "c58452", 4)
    for i in range(5):
        circle("Foam", (x-16+i*7, 80, z+16+5*sin(i)), 1.5+i%2, 2, "c58452", 6)
    cord("Mug handle", [(x+30, 59, z), (x+49, 58, z), (x+56, 49, z),
                        (x+52, 27, z), (x+31, 22, z)], 5, CREAM)


def meals():
    part("s-bowl")
    lathe("Refuge bowl", [(0, 40, 40), (8, 50, 50), (25, 72, 72),
                         (52, 90, 90), (61, 93, 93)], BASE, 24)
    circle("Foot", (0, 3, 0), 44, 5, TRIM)
    circle("Coloured rim", (0, 61, 0), 94, 6, TRIM, 28)
    circle("Enamel", (0, 64, 0), 88, 3, CREAM, 28)
    circle("Contents", (0, 66, 0), 83, 2, PRINT, 28)
    part("s-soup")
    spoon()
    cord("Cream", [((10+i)*cos(i*.38), 67.7, (10+i)*sin(i*.38))
                    for i in range(41)], 1.8, CREAM, 4)
    for i in range(8):
        x, z = 54*cos(2*i), 53*sin(2*i)
        block("Crouton", (x, 70, z), (15, 8, 13), "cd7839").rotation_euler.z = i
        block("Crust", (x, 74, z), (13, 1, 10), "ffc274").rotation_euler.z = i
    for x, z in ((-13, 1), (10, 7), (-37, -34)):
        garnish(x, 68, z)
    part("s-oats")
    for i in range(44):
        r = 11 + i*1.52
        x, z = r*sin(i*2.4), r*cos(i*2.4)
        block("Granola", (x, 68, z), (10+i%6, 7, 9),
              "e0b76a" if i % 2 else "b86c2e").rotation_euler.z = .7*i
    for i in range(6):
        x, z = -53+4*i, -38+14*i
        circle("Banana slice", (x, 73+i, z), 17, 7, "ffe399", 10)
        circle("Pith", (x, 77+i, z), 5, 2, "d99f52", 7)
    for i in range(12):
        x, z = 26+22*sin(i*2.4), i*8-44
        bead("Berry", (x, 76, z), (11, 10, 11), "39437d" if i % 3 else RED, 7, 4)
        circle("Berry stem", (x, 85, z), 3, 2, "1a1e47", 6)
    garnish(0, 82, -4)
    part("s-mug")
    mug()
    part("s-hot")
    lathe("Stoneware", [(0, 72, 72), (6, 92, 92), (19, 126, 126),
                         (24, 126, 126), (13, 92, 92)], BASE, 28)
    circle("Glaze", (0, 16, 0), 101, 3, CREAM, 24)
    # Pan-fried cutlets, roast potatoes and seasonal vegetables.
    for i in range(3):
        x, y, z = -39+12*i, 26+5*i, -28+25*i
        bead("Cutlet", (x, y, z), (52, 13, 32), "a14421", 14)
        for j in (-1, 0, 1):
            cord("Grill mark", [(x-14+j*15, y+10, z-14), (x+j*15, y+13, z),
                               (x+17+j*15, y+10, z+11)], 2, "5b2b1d", 4)
    for i in range(6):
        x, z = 42+i%2*26, -48+i//2*27
        bead("Roast potato", (x, 32, z), (19, 15, 20), "e29b31" if i%2 else "ffcf64", 8, 4)
        garnish(x, 44, z)
    for i in range(7):
        x, z = -31+i*12, 53+i%2*11
        cord("Green beans", [(x-7, 24, z-18), (x, 34, z), (x+14, 25, z+18)],
             5, "53a048" if i % 2 else "86bd49", 5)
    for x in (-62, -37, -12):
        bead("Tomato", (x, 31, -63), (15, 14, 15), RED, 8, 4)
    garnish(-28, 54, 2)
    for side in (-1, 1):
        block("Handle", (side*148, 8, 45), (17, 13, 114), TRIM, 4)
        block("Cutlery", (side*148, 9, -38), (11, 5, 75), STEEL)
    block("Blade", (141, 9, -63), (21, 4, 97), STEEL, 2)
    block("Fork", (-148, 9, -71), (26, 6, 13), STEEL)
    for i in range(4):
        block("Tine", (-159+i*7, 9, -92), (4, 4, 39), STEEL)

    part("s-board")
    block("Serving board", (-31, 1, 29), (244, 19, 206), "a75e31", 9)
    for i in range(6):
        block("Beech", (-128+i*39, 11, 29), (38, 4, 193),
              "d99756" if i % 2 else "e5b16b")
    for i in range(5):
        x, z = -108+19*i, 51+9*i
        circle("Saucisson", (x, 19+i*4, z), 28, 9, CREAM)
        circle("Dry cured meat", (x, 24+i*4, z), 25, 2, "c14736")
        for j in range(4):
            circle("Marbling", (x+14*sin(j*2.5), 25+i*4, z+15*cos(j*2.5)), 3, 1, CREAM, 5)
    pts = [mm((x, y, z)) for y in (16, 50) for x, z in
           [(5, 14), (65, 87), (57, 98), (26, 105), (-3, 99)]]
    mesh("Tomme", pts, [(0,1,2,3,4), (5,6,7,8,9)]
         + [(i, (i+1)%5, (i+1)%5+5, i+5) for i in range(5)], "ffde82", False)
    for x, z, r in [(14, 56, 5), (21, 81, 9), (39, 85, 5)]:
        circle("Eye", (x, 50, z), r, 2, "d39a45", 9)
    cord("Rind", [(-4, 43, 98), (26, 43, 104), (57, 43, 98), (65, 43, 87)], 6, "e08b36")
    bead("Country loaf", (-64, 40, -17), (70, 32, 38), "bd6528", 16, 6)
    for x in (-94, -66, -38):
        cord("Scoring", [(x-14, 54, -36), (x, 69, -19), (x+15, 61, 2)], 5, "ffcc79")
    for i in range(9):
        x, z = 10+i%3*17, -31+i//3*18
        bead("Grapes", (x, 23+i%2*9, z), (12, 12, 12), "6a4480", 8, 4)
    garnish(33, 48, -12)



def recipe(parts, fabric, accent, label=WHITE, scale=(1, 1, 1), angle=(.26, .12)):
    return {
        "parts": ["s-"+p for p in parts.split()],
        "tints": {"fabric": "#"+fabric, "accent": "#"+accent, "label": "#"+label},
        "angle": list(angle), "scale": list(scale),
    }


def build():
    food()
    # Pose the packets diagonally, like the energy bar in the bag mock-up.
    for group in bpy.data.collections:
        if group.name.startswith("s-"):
            for obj in group.objects:
                # The upper and lower folds begin outside the 45 × 92 mm
                # artwork area. Keep each ink pass within 0.9 mm of the foil.
                if obj.name.startswith("Print") and obj.data.vertices[0].co.y < 0:
                    conform(obj, lambda x, z: (x*.93, foil_radius(x*.93)+.37*(z-11)), 6)
                    obj.scale.z = .90
                obj.rotation_euler.y += .225
                obj.location.rotate(obj.rotation_euler)
    hydration()
    first_aid()
    meals()

    return {
        "clif-bar-chocolate-chip": recipe("bar summit", "1765ae", "ff9924", angle=(.24, .12)),
        "maurten-gel-100": recipe("gel print100", "172032", WHITE, INK),
        "maurten-gel-160": recipe("gel print160", "f7f6ec", INK, WHITE, (1.19, 1, 1.3)),
        "maurten-gel-100-caf-100": recipe("gel printCAF", "15171e", YELLOW, INK),
        "maurten-drink-mix-160": recipe("bar print160 mix", "1a2841", "aeebff", INK, (1.32, .94, .72)),
        "sis-go-isotonic-energy-gel-60ml": recipe("gel printGO", "1c273f", "b3f527", INK, (.72, 1.2, 1)),
        "overstims-gel-antioxydant": recipe("gel printGEL", "2e3e83", "ed2951", WHITE, (.85, 1, 1)),
        "baouw-puree-energetique-mangue-passion-gingembre": recipe(
            "puree fresh mango", "ed7a2d", "773964", "9e2949", (1.25, 1, 1.3)),
        "decathlon-energy-gel-plus-citron": recipe("gel fresh slice", "c6a009", INK, "f4c912"),
        "decathlon-energy-gel-fruits-rouges": recipe("gel fresh berry", "b31a49", "48243f", "e53439"),
        "decathlon-pate-fruits-citron-45": recipe("bar fresh slice", "809529", "d9ef41", "d8af02"),
        "decathlon-pate-fruits-agrumes": recipe("bar fresh slice", "ef6e19", "f9af1b", "fb6f17", (.81, .89, .8)),
        "decathlon-pate-fruits-bio-fraise": recipe("bar fresh berry", "d6263e", "71144a", "e12433", (.8, .89, .8)),
        "decathlon-pate-fruits-poire": recipe("bar fresh pear", "277c56", "b2d632", "92c02b", (.8, .89, .8)),
        "decathlon-pate-amande-banane": recipe("bar fresh banana", "733e2d", YELLOW, "ffba23", (.8, .89, .8)),
        "decathlon-pate-amande-nature": recipe("bar fresh almond", "3e4766", "e4af71", "b4622e", (.8, .89, .8)),
        "decathlon-iso-plus-orange": recipe("bar printISOplus mix", "f65813", INK, WHITE, (1.25, .97, .68)),
        "decathlon-iso-plus-neutre": recipe("bar printISOplus mix", "bad8ea", INK, WHITE, (1.25, .97, .68)),

        "salomon-soft-flask-250-28": recipe("flask flask-ink mini ml250", "84d1ec", "f15f23", INK, (.8, .68, .8)),
        "salomon-soft-flask-500-42": recipe("flask flask-ink nozzle ml500", "cbd8e2", "ff7118", INK),
        "hydrapak-softflask-speed-500": recipe("flask flask-ink speed ml500", "309bac", INK, WHITE),
        "kiprun-flasque-running-500": recipe("flask flask-ink sport ml500", "476e96", "d3f046", WHITE, (.98, 1.04, .98)),
        "katadyn-befree-0-6l": recipe("flask flask-ink filter ml600", "daeef0", "1b7bb8", INK, (1.15, .95, .95)),
        "katadyn-befree-1-0l": recipe("flask flask-ink filter ml1000", "4db4ca", "19345b", WHITE, (1.28, 1.25, 1.25)),
        "hydrapak-contour-2l": recipe("bladder 2L", "8ab8bb", "006265", "fc8442"),
        "forclaz-mt500-2l": recipe("bladder 2L", "92c6ea", "1a467f", "dcfbff", (1.08, .96, 1)),
        "forclaz-mt500-3l": recipe("bladder 3L", "0e8bc5", INK, "9cecfc", (1.06, 1.23, 1.17)),
        "quechua-ecozen-100-800": recipe("bottle bottle-ink loop ml800", "439d92", "153747", WHITE),
        "quechua-ecozen-500-800": recipe("bottle bottle-ink valve ml800", "ba5a35", "1d3446", CREAM),

        "pansement": recipe("dressing", WHITE, INK, angle=(.32, .27)),
        "trousse": recipe("aid", "df2922", YELLOW, angle=(.48, .24)),
        "couverture": recipe("foil", "edab32", "ffa831", angle=(.43, .29)),
        "creme": recipe("sun", "ff9913", "cc4f0e", "14214b"),
        "electrolytes": recipe("ion", "ee6826", "c8f229", "143153"),
        "petit-dejeuner": recipe("bowl oats mug", "b85535", YELLOW, "fff4dd", angle=(.35, .91)),
        "soupe": recipe("bowl soup", "215875", "5ab5b4", "e46a19", angle=(.37, .88)),
        "repas-chaud": recipe("hot", "3b8091", "79391e", angle=(.22, 1.07)),
        "menu-montagnard": recipe("board mug", CREAM, INK, angle=(.39, .87)),
    }
