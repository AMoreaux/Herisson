"""Optional hiking compartment behind the studio vest, modelled at 35 L.

The same webbing anchors serve the 20 L hiking and 50 L expedition packs.
Scale around the lumbar panel at Y=1.20 to keep all three on the harness.
"""
from math import copysign, cos, pi, sin, tau

from studio_mesh import box, mesh, part, tube
from studio_pack import (
    DARK, LIP, NYLON, ORANGE, RUBBER, SILVER, STEEL, THREAD, WEBBING,
    cloth, dashes, insignia, mix, offset, samples, spline,
)


# Height, half width, depth of outer face and depth of padded contact panel.
# Compress the section at each webbing station and round the reinforced base.
SHELL = [
    (.947, .103, -.290, -.180),
    (.952, .144, -.332, -.141),
    (.986, .165, -.349, -.126),
    (1.048, .17, -.356, -.125),
    (1.138, .166, -.357, -.133),
    (1.224, .157, -.351, -.140),
    (1.29, .166, -.359, -.142),
    (1.365, .158, -.344, -.142),
    (1.423, .159, -.349, -.164),
    (1.46, .134, -.328, -.186),
    (1.482, .107, -.304, -.211),
]
HOOD = [
    (1.398, .117, -.327, -.180),
    (1.401, .164, -.361, -.159),
    (1.418, .173, -.374, -.161),
    (1.461, .176, -.376, -.176),
    (1.499, .164, -.356, -.193),
    (1.522, .117, -.314, -.215),
    (1.525, .068, -.292, -.231),
]


def fabric(a, t, rows=SHELL, lift=0):
    """Trace a horizontal seam around a softly wrinkled, rounded rectangle."""
    h, width, outer, inner = spline(rows, t)
    u, v = sin(a), cos(a)
    x, z = (copysign(abs(q) ** .68, q) for q in (u, v))
    folds = .0024 * sin(13*a + 4*t + 1.8*sin(4*a - 3*t)) + .0013 * sin(29*a - 3*t)
    bulge = lift + folds * min(1, t, len(rows) - 1 - t)
    if rows is HOOD:
        h += (.026 * u*u + .019 * (1-v)) * max(0, 1 - t / 4)
    return (width + bulge) * x, h, (outer+inner) / 2 - ((inner-outer) / 2 + bulge) * z


def panel(rows, start, end, steps, color):
    angles = samples(28, pi, -pi)
    cloth("Panneau", lambda a, t: fabric(a, t, rows), angles, samples(steps, start, end), color)
    if start == 0:
        mesh("Fond", [fabric(a, 0, rows) for a in angles[:-1]], [tuple(reversed(range(28)))], color)
    if end == len(rows) - 1:
        mesh("Dessus", [fabric(a, end, rows) for a in angles[:-1]], [tuple(range(28))], color)


def lid():
    panel(HOOD, 0, 1, 1, DARK)
    panel(HOOD, 1, 6, 8, NYLON)
    tube("Passepoil", [fabric(a, 1, HOOD) for a in samples(28, -pi, pi)], .005, RUBBER, n=5)
    # Concealed zip with contrasting cord loop, slider and rubber end stop.
    def zipline(a):
        return fabric(a, 3.8 - .65*sin(a)**2, HOOD, .004)
    track = [zipline(a) for a in samples(20, -1.56, 1.56)]
    tube("Zip", track, .006, RUBBER, n=6)
    dashes(lambda f: offset(zipline(mix(-1.3, 1.3, f)), dy=.002, dz=-.0055),
           40, STEEL, .0014)
    grip = zipline(-.86)
    box("Curseur", grip, (.019, .014, .022), STEEL, .004)
    pull = [offset(grip, dx, dy, dz) for dx, dy, dz in
            [(-.004, 0, -.01), (-.012, -.025, -.027), (-.014, -.044, -.032),
             (-.002, -.032, -.031), (.004, 0, -.01)]]
    tube("Tirette", pull, .0028, ORANGE, n=5)
    tube("Embout", [pull[2], offset(pull[2], dy=-.026)], .006, ORANGE, n=6)
    insignia(lambda u, t: fabric(u, t, HOOD, .006), 0, 1.91, .30, 1.33)
    handle = [(-.061, 1.492, -.22), (-.052, 1.53, -.222), (-.038, 1.545, -.222),
              (0, 1.548, -.222), (.038, 1.545, -.222), (.052, 1.53, -.222),
              (.061, 1.492, -.22)]
    tube("Poignée de portage", handle, .009, WEBBING, n=7)


def pocket(side):
    # The upper lip gathers and stands away from the pack like stretch mesh.
    def panel_point(u, f, extra=0):
        a = side * mix(.91, 2.19, u)
        t = 1.87 + f * (2.31 + .28*u)
        bulge = (.009 + .037*sin(pi*u)**.65 * min(1, 3*f) * (1 - .38*f))
        return fabric(a, t, lift=bulge + extra)
    cols = samples(10)
    cloth("Poche latérale", panel_point, cols, samples(8), DARK)
    cloth("Élastique", lambda u, t: panel_point(u, t, .002), cols, [.89, 1], LIP)
    cloth("Doublure", lambda u, t: panel_point(u, 1, -.026*t), cols, [0, 1], RUBBER)
    tube("Ourlet", [panel_point(u, 1) for u in cols], .004, WEBBING, n=5)
    for u in (0, 1):
        tube("Liseré", [panel_point(u, t) for t in samples(6)], .005, WEBBING, n=5)
    tube("Drain", [panel_point(u, 0) for u in cols], .004, RUBBER, n=5)
    cloth("Réflecteur", lambda u, t: panel_point(u, t + .13*u, .004),
          cols, [.61, .676], SILVER)


def compression(side):
    # Horizontal straps follow the bulge of the upper compartment.
    for t in (5, 7):
        def web(a, f):
            return fabric(side * a, t + f + .16*sin(2*a), lift=.007)
        cloth("Sangle de compression", web, samples(15, .41, 2.64), [-.15, .15], WEBBING)
        cloth("Couture", lambda a, f: offset(web(a, f), dx=.0016*side),
              samples(15, .41, 2.64), [.095, .118], THREAD)
        x, y, z = web(1.48, 0)
        box("Boucle latérale", (x, y, z), (.018, .035, .043), RUBBER, .005)
        box("Passant", (x + .009*side, y, z), (.005, .029, .016), STEEL)
        box("Barrette", (x + .011*side, y, z), (.004, .022, .008), LIP)


def closure(side):
    # A continuous pair of straps holds the hood down over the top of the sack.
    def buckle_path(u, t):
        a = side * (.4 + .021*sin(t)) + u
        if t <= 7:
            return fabric(a, t, lift=.007)
        base = fabric(side*(.4 + .021*sin(7)) + u, 7, lift=.007)
        top = fabric(side*.46 + u, 1.69, HOOD, lift=.009)
        return tuple(mix(x, y, t-7) for x, y in zip(base, top))
    cols = [-.087, 0, .087]
    cloth("Sangle de fermeture", buckle_path, cols, samples(17, 1.8, 8), WEBBING)
    dashes(lambda f: offset(buckle_path(-.054, 2.1 + 4*f), dz=-.0038), 29, THREAD)
    x, y, z = buckle_path(0, 6.66)
    box("Fermoir", (x, y, z-.006), (.04, .056, .019), RUBBER, .006)
    box("Bouton de déverrouillage", (x, y+.005, z-.016), (.023, .013, .005), ORANGE, .002)
    for dy in (-.021, .021):
        box("Axe", (x, y+dy, z-.015), (.032, .004, .006), STEEL)
    # Tail of webbing below the ratchet, turned slightly outwards.
    cloth("Brin libre", lambda u, v: (x + u + side*.011*v, y-.015-.074*v,
          z-.012-.018*sin(pi*v)-.006*v), [-.011, .011], samples(6), WEBBING)
    # Ice axe loop, sewn onto the reinforced base.
    loop = [buckle_path(0, 2.26), (x, 1.009, -.364), (x, .957, -.372),
            (x + side*.009, .936, -.362), (x + side*.025, .929, -.35),
            (x + side*.042, .935, -.34), (x + side*.053, .951, -.334),
            (x + side*.041, .992, -.331), buckle_path(0, 2.14)]
    tube("Porte-piolet", loop, .006, ORANGE, n=5)
    box("Renfort", buckle_path(0, 2.28), (.04, .024, .012), RUBBER, .003)


def lacing():
    # Criss-crossed bungee holds a spare layer against the rear panel.
    for side in (-1, 1):
        for i in range(4):
            a = side * (-1)**i * .285
            t = 2.68 + i * .92
            anchor = fabric(a, t, lift=.016)
            tube("Guide", [fabric(1.34*a, t-.04, lift=.008), anchor,
                           fabric(1.34*a, t+.04, lift=.008)], .005, LIP, n=5)
            if i:
                points = [fabric(mix(-a, a, u), t - .92*(1-u), lift=.016 + .004*side*sin(pi*u))
                          for u in samples(9)]
                tube("Sandow", points, .0032, WEBBING, n=5)
    x, y, z = fabric(0, 5, lift=.02)
    box("Bloqueur", (x, y, z), (.029, .026, .019), RUBBER, .005)
    box("Poussoir", (x, y+.014, z), (.016, .008, .015), ORANGE, .003)


def build():
    part("load")
    panel(SHELL, 0, 2, 4, DARK)
    panel(SHELL, 2, 10, 18, NYLON)
    tube("Cordon de fond", [fabric(a, 2) for a in samples(28, -pi, pi)], .006, WEBBING, n=5)
    lid()
    lacing()
    for side in (-1, 1):
        pocket(side)
        compression(side)
        closure(side)
