"""Close-up lasts in mm. Each panel, stay and eyelet follows the same upper."""

from math import cos, pi, sin

from studio_mesh import mesh, part
from studio_runner import BOTH, bead, cord, form, mm, panels

RUBBER, PLATE, LINER = "0b1722", "263645", "151f30"
FOAM, WHITE = "e9e3cb", "fffae5"
KNIT, FABRIC, DEEP, LIGHT = "knit:808080", "fabric:808080", "fabric:44444a", "fabric:acacac"
TRIM, STEEL = "laces:eaff50", "metal:8496a7"

# Toe points towards +Z. Heel to toe: Z, half-width, outsole height, welt,
# crown, then fractional sweep to the edge of the ankle opening.
LAST = [
    (-146, .2, 33, 54, 67, 1),
    (-142, 18, 22, 56, 95, 1),
    (-136, 29, 15, 54, 121, 1),
    (-127, 37, 10, 52, 124, .78),
    (-114, 43, 8, 50, 123, .59),
    (-99, 46, 7, 48, 119, .48),
    (-77, 47, 7, 46, 118, .44),
    (-58, 46, 8, 44, 119, .50),
    (-42, 44, 11, 42, 121, .61),
    (-31, 43, 14, 42, 126, .74),
    (-20, 42, 15, 41, 136, 1),
    (-5, 43, 14, 39, 130, 1),
    (16, 45, 10, 37, 116, 1),
    (35, 49, 8, 35, 100, 1),
    (56, 54, 7, 34, 86, 1),
    (75, 56, 7, 33, 78, 1),
    (94, 55, 9, 33, 73, 1),
    (114, 51, 13, 35, 69, 1),
    (132, 43, 20, 38, 65, 1),
    (146, 31, 29, 43, 60, 1),
    (154, 19, 38, 48, 56, 1),
    (158, .2, 46, 51, 56, 1),
]


def steps(a, b, count):
    return [a+(b-a)*i/count for i in range(count+1)]


def station(z):
    for a, b in zip(LAST, LAST[1:]):
        if z <= b[0]:
            f = (z-a[0])/(b[0]-a[0])
            return tuple(x+(y-x)*f for x, y in zip(a[1:], b[1:]))
    return LAST[-1][1:]


def upper(s, z, t, lift=0):
    width, _, y, high, _ = station(z)
    a = min(1, t)*pi/2
    x = s*((width+lift)*cos(a)**.72 + 1.8*sin(2*a))
    return x, y+(high-y+lift)*sin(a)**.94, z


def panel(name, rows, color):
    n = len(rows[0])
    faces = [(a, a+1, a+n+1, a+n) for a in range((len(rows)-1)*n) if (a+1) % n]
    mesh(name, [mm(p) for row in rows for p in row], faces, color)


def ribbon(s, strips, color, lift=1.5, name="Empiècement"):
    # Cut a curved strip between two seams. Densify long runs to prevent
    # their straight chords from going through the instep.
    rows = []
    for a, b in zip(strips, strips[1:]):
        for i in steps(0, 1, 5)[int(bool(rows)):]:
            z, t, u, v = [k+(m-k)*i for k, m in zip(a, b)]
            rows.append([upper(s, z+(u-z)*f, t+(v-t)*f, lift) for f in steps(0, 1, 4)])
    panel(name, rows, color)


def sole():
    part("outsole")
    for title, color, profile in [
        ("Mousse amortissante", FOAM, [(0,-4),(.85,2),(.96,4),(1,3),(1.04,12),(1.01,8),(.93,5),(0,5)]),
        ("Gomme", RUBBER, [(0,0),(.93,1),(1.035,0),(1.055,-1),(1.04,3),(.99,0),(.87,-2),(0,-2)]),
    ]:
        rows = []
        for z, width, base, welt, _, _ in LAST:
            h = welt if color == FOAM else base+10
            # The foam flares beneath the heel and recedes under the arch.
            w = width*(1.09 if z < -50 else 1.06)
            side = [(w*x, min(welt+2, h+y if i < 4 else base+y), z) for i, (x, y) in enumerate(profile)]
            rows.append(side+[(-x,y,z) for x,y,z in side[-2:0:-1]])
        panels(title, rows, color)
    for s in BOTH:
        for j in range(2):
            line = []
            for z, w, low, top, _, _ in LAST[1:-3]:
                y = low+12 + (top-low-18)*(.42+.33*cos(z*.043+.48*j)) - 4*j
                line.append((s*w*(1.13 if z < -50 else 1.10), y, z))
            cord("Sillon de mousse", line, 1, "b3b0a1" if j else WHITE, 5)
        for start, end in [(-134, -40), (30, 112)]:
            panel("Liseré", [[(s*w*(1.113 if z < -50 else 1.083), top+v, z)
                              for v in (-4, 1)]
                             for z, w, _, top, _, _ in LAST if start <= z <= end], TRIM)
        # Wrap the rubber up the rockered toe, outside the foam seam.
        panel("Remontée de gomme", [[(s*w*1.14,low+7,z), (s*w*1.13,top+2,z),
                                  upper(s,z,.16,3),upper(s,z,.3,3)]
                                  for z,w,low,top,*_ in LAST[-5:]], RUBBER)
    for z in range(-120, 144, 21):
        w, low, *_ = station(z)
        for s in BOTH:
            for lane in (.08, .57):
                shift = -1 if z > 0 else 1
                rows = []
                for y, inset in [(low+4, 0), (low-5, 0), (low-7, 1.4)]:
                    rows.append([(s*(w*lane+dx*w+off*inset), y, z+shift*(dz+k*inset))
                                 for dx, dz, off, k in [(0, -8, 1, 1), (.42, -4, -1, 1),
                                                        (.42, 8, -1, -1), (0, 4, 1, -1)]])
                panels("Chevron", rows, PLATE if (z in (-99, 90) and lane < .5) else RUBBER, smooth=False)


def upper_mesh():
    part("upper")
    for s in BOTH:
        panel("Maille respirante", [[upper(s,z,t) for t in steps(0, cut, 12)]
                                     for z, *_, cut in LAST], KNIT)
        collar = [(z, cut) for z, *_, cut in LAST if -136 <= z <= -20]
        edge = [upper(s,z,t) for z,t in collar]
        # Turn the binding inwards and continue down to the actual insole.
        panel("Doublure", [[(x,y,z), (x*.84,y-8,z), (x*.79,64,z), (x*.63,61,z)]
                          for x,y,z in edge], LINER)
        panel("Première", [[(x*.63,61,z), (0,61,z)] for x,_,z in edge], PLATE)
        cord("Col matelassé", edge, [6, 8, 8, 8, 8, 8, 7, 6, 5], LINER, 12)
        cord("Galon", [upper(s,z,t-.055,6) for z,t in collar], 2.4, DEEP, 7)
        cord("Surpiqûre", [upper(s,z,t-.102,3) for z,t in collar], .83, LIGHT)
        # Rubber wraps over the toe and rises where the shoe scrapes rock.
        panel("Pare-pierres", [[upper(s,z,f*top,2.1) for f in steps(0,1,11)]
             for z,top in [(68,.02),(82,.18),(94,.24),(114,.43),(132,.62),
                           (141,.85),(146,1),(154,1),(158,1)]], RUBBER)
        panel("Renfort de talon", [[upper(s,z,f*top,2) for f in steps(0,1,6)]
              for z,top in [(-146,1),(-142,1),(-136,.62),(-127,.39),(-114,.26),
                            (-99,.19),(-77,.15),(-58,.04)]], DEEP)
        cord("Jonc", [upper(s,z,t,3.8) for z,t in
                      [(76,.125),(94,.23),(114,.426),(132,.62),(141,.85),(146,.99)]], 1, PLATE)
        # Padded tongue narrows as it follows the instep.
        panel("Languette", [[upper(s,z,f,3.5+max(0,-z-17)*.24) for f in steps(.57,1,7)]
                            for z in (-27,-20,-5,16,35,56,75,82)], DEEP)
        ribbon(s, [(-29,.42,-28,.687),(-4,.39,-3,.659),(49,.32,48,.64),
                   (75,.36,78,.57)], FABRIC, 3, "Œillères")
        cord("Bord de languette", [upper(s,z,.645,5.2) for z in (-23,-5,16,35,56,75)],
             1.3, LIGHT)
        for i,z in enumerate((-16,2,20,38,56,74)):
            p = upper(s,z,.547,4)
            bead("Œillet", p, (4.4,4.7,4.9), LINER, 10)
            bead("Anneau", upper(s,z,.55,6), (3.4,3.7,3.6), STEEL, 9)
            # Reinforcing ribs under the eye stay.
            if i < 5:
                ribbon(s, [(z,.46,z+6,.45),(z-29,.01,z-17,.01)], DEEP, 2)
        for z in (-100, -90, -80):
            ribbon(s, [(z,.26,z+4,.26),(z+6,.41,z+9,.41)], WHITE, 4, "Réflecteur")
    part("ridge")
    for s in BOTH:
        # Small angular ridge emblem follows the curved quarter.
        ribbon(s, [(-68,.138,-60,.142),(-44,.44,-42,.325),(-32,.32,-34,.247)],
               WHITE, 4, "Crête")
        ribbon(s, [(-44,.155,-36,.157),(-18,.349,-16,.239),(-1,.132,-10,.134)],
               WHITE, 4, "Crête")
    part("upper")
    for x in range(-18,19,6):
        z = 158.3-.011*x*x
        cord("Sculpture de pointe", [(x,46,z-.3),(x,51,z),(x,55,z-.6)], 1.3, PLATE, 6)
    for s in BOTH:
        cord("Tirette de talon", [(s*6,85,-144), (s*6,125,-153),
             (s*6,146,-146),(s*6,144,-131),(s*6,119,-128)], 3.5, TRIM)
    panel("Passant", [[(-6,y,z),(6,y,z)] for y,z in
                       [(86,-144),(125,-153),(146,-146),(144,-131),(119,-128)]], LINER)


def lacing():
    for quick in (True, False):
        part("speed" if quick else "bow")
        radius = 1.45 if quick else 2.24
        if quick:
            bead("Bloqueur", (0,146,-13), (11,9,10), LINER)
        else:
            bead("Nœud", (0,146,-10), (6.2,5.4,6), TRIM)
        for s in BOTH:
            for z in (-16,2,20,38,56):
                path = [upper(s,z,.55,7),upper(s,z+3,.68,8),upper(s,z+7,.84,8),
                        upper(s,z+9,1,10+s*2),upper(-s,z+12,.84,8),
                        upper(-s,z+15,.68,8),upper(-s,z+18,.55,7)]
                cord("Lacet", path, radius, TRIM, 7)
            if quick:
                cord("Coulisse", [upper(s,-16,.55,7),upper(s,-15,.77,10),(0,148,-13)], radius, TRIM)
                cord("Brin", [(0,148,-12),(s*7,152,-9),(s*6,137,19),(s*4,130,21)], radius, TRIM)
            else:
                cord("Nœud", [upper(s,-16,.55,7), upper(s,-17,.74,8),(0,146,-11),
                    (s*14,154,-18),(s*32,149,-21),(s*42,138,-10),
                    (s*34,134,3),(s*18,139,3),(0,148,-8),(s*16,142,8),(s*30,128,19),
                    (s*31,121,27)], radius, TRIM, 8)
        cord("Point d’arrêt", [upper(1,74,.55,7),upper(1,74,.8,8),upper(1,74,1,8),
                               upper(-1,74,.8,8),upper(-1,74,.55,7)], radius, TRIM, 7)
    part("armour")
    for s in BOTH:
        for a,b in [(-102,-43),(-57,-10),(-27,20),(9,52)]:
            ribbon(s, [(a,.015,a+19,.015),(b,.395,b+7,.37)], DEEP, 4, "Exosquelette")
            ribbon(s, [(a+3,.03,a+9,.03),(b+1,.395,b+5,.393)], TRIM, 5.2, "Insert")
        cord("Bande de protection", [upper(s,z,.094,5) for z, *_ in LAST[3:-3]], 4, PLATE, 7)


def boot():
    part("ankle")
    form("Tige de cuir", [(69,40,52,0,-72), (121,51,61,0,-74), (166,46,57,0,-72),
                         (186,49,57,0,-74), (198,48,55,0,-75)], DEEP, 28, .9)
    for y, r, color in [(173,7,FABRIC),(190,9,RUBBER),(201,8,LINER)]:
        cord("Col rembourré", [(47*sin(a), y+5*cos(a), -74+53*cos(a))
                              for a in steps(0,2*pi,32)], r, color, 9)
    form("Intérieur", [(197,42,50,0,-75),(199,41,49,0,-75)], LINER, 28)
    for s in BOTH:
        cord("Couture", [(s*49,101,-70),(s*52,131,-68),(s*46,167,-62)], 2, LIGHT)
        cord("Protection de cheville", [(s*44,119,-105),(s*52,136,-78),(s*47,160,-58)],
             [8,14,7], FABRIC, 12)
        bead("Rivet", (s*64,136,-78), (3,6,6), STEEL, 10)
        for y in (126,148,170):
            bead("Crochet", (s*32,y,-26), (9,7,9), STEEL)
            cord("Lacet montant", [(s*30,y,-21), (s*18,y+4,-13),(0,y+11,-10),
                                    (-s*18,y+15,-13),(-s*30,y+22,-21)], 2.8, TRIM, 8)


def slipper():
    """Asymmetric climbing shoe with a downturned toe and a split rubber sole."""
    part("slipper")
    # Longitudinal position, half-width, sole, instep, opening, rubber coverage.
    sections = [
        (-129, .1, 58, 84, 1, 1), (-124, 19, 39, 114, 1, .85),
        (-116, 31, 29, 119, .72, .43), (-104, 37, 22, 118, .53, .34),
        (-87, 40, 19, 116, .42, .24), (-66, 41, 21, 114, .38, .16),
        (-44, 39, 27, 119, .42, .12), (-24, 37, 32, 127, .56, .09),
        (-14, 37, 34, 128, .71, .10), (-5, 38, 35, 122, 1, .12),
        (12, 40, 33, 111, 1, .19), (32, 44, 28, 99, 1, .23),
        (50, 49, 21, 86, 1, .26), (69, 51, 14, 74, 1, .3),
        (85, 51, 9, 65, 1, .38), (102, 47, 4, 58, 1, .5),
        (116, 40, 2, 52, 1, .72), (130, 28, 3, 43, 1, 1),
        (138, 16, 6, 35, 1, 1), (142, .1, 12, 27, 1, 1),
    ]

    def center(z):
        return 7 - max(0, z-30)**2 * .0023

    def surface(s, z, t, lift=0):
        for a,b in zip(sections, sections[1:]):
            if z <= b[0]:
                f = (z-a[0])/(b[0]-a[0])
                w, low, high = (x+(y-x)*f for x,y in zip(a[1:4], b[1:4]))
                angle = t*pi/2
                end = max(0, (z-130)/12) - max(0, (-z-124)/5)
                return (center(z)+s*(w+lift*(1-abs(end)))*cos(angle)**.76,
                        low+9+(high-low-9+lift)*sin(angle), z+end*lift)
        raise ValueError(z)

    lime = "d8ff45"
    for s in BOTH:
        panel("Microfibre", [[surface(s,z,t) for t in steps(0,opening,10)]
              for z,_,_,_,opening,_ in sections], KNIT)
        panel("Enrobage", [[surface(s,z,t,2.4) for t in steps(0,rubber,7)]
              for z,*_,rubber in sections], RUBBER)
        panel("Semelle", [[(center(z)+s*(w+k),low+y,z) for k,y in
              [(2,11),(2.6,6),(.6,2),(-3,0),(-w,0)]]
              for z,w,low,*_ in sections], PLATE)
        for segment in (sections[:7], sections[11:]):
            panel("Gomme adhérente", [[(center(z)+s*w*k,low+y,z) for k,y in
                  [(1.04,6),(1,0),(.93,-4),(0,-4)]] for z,w,low,*_ in segment], RUBBER)
        rim = [surface(s,z,t) for z,_,_,_,t,_ in sections[1:10]]
        panel("Doublure", [[(x,y,z),(.88*x,y-10,z),(.7*x,54,z),(7,51,z)]
                            for x,y,z in rim], LINER)
        cord("Col élastique", rim, 5, LINER, 9)
        cord("Liseré", [surface(s,z,t-.068,4) for z,_,_,_,t,_ in sections[1:10]], 1.65, lime)
        panel("Tension", [[surface(s,z,t,4) for t in (p-.065,p+.04)]
                           for z,p in [(-124,.55),(-116,.43),(-104,.34),(-87,.25),
                                       (-66,.16),(-44,.10),(-24,.055),(0,.08),(22,.22)]], PLATE)
        for z in (-73,-61,-49):
            panel("Griffe", [[surface(s,z+d,t,2) for d in (k,k+6)]
                             for k,t in [(0,.18),(11,.31)]], WHITE)
        loop = [(7+s*x,y,z) for x,y,z in [(17,73,-125),(21,108,-123),
                (26,141,-130),(25,147,-112),(21,120,-106),(18,100,-108)]]
        panel("Tirette", [[(x-6,y,z),(x+6,y,z)] for x,y,z in loop], PLATE)
        for edge in (-6,6):
            cord("Galon de tirette", [(x+edge,y,z) for x,y,z in loop], 1.7, lime)
        for z in (86,94,102,110,118):
            cord("Strie de contre-pointe", [surface(s,z,t,3.8) for t in steps(.09,.34,4)], 1.2, PLATE)

    for z,_,low,high,*_ in (sections[0], sections[-1]):
        bead("Bord de gomme", (center(z),(low+high)*.5,z), (5,(high-low)*.56,2.7), RUBBER, 12)

    # Two independent hook and loop straps over the instep.
    for z, tilt in [(16,-6), (57,6)]:
        def strap(f, offset, lift):
            return surface(-1 if f < 0 else 1, z+tilt*f+offset, 1-abs(f), lift)

        for name, color, start, end, half, lift in [
                ("Bride", LINER, -.72,.72,12,4), ("Patte", DEEP,-.77,.16,10,6),
                ("Renfort", lime,-.79,-.56,10,8), ("Marquage", WHITE,-.28,-.22,7,8)]:
            panel(name, [[strap(f,d,lift) for d in (-half,0,half)] for f in steps(start,end,18)], color)
        for d in (-12,12):
            cord("Bordure", [strap(f,d,4) for f in steps(-.72,.72,18)], 1.4, PLATE)
        cord("Boucle", [strap(f,d,7) for f,d in
             [(-.36,-14),(-.49,-14),(-.49,14),(-.36,14),(-.36,-14)]], 2.2, STEEL, 8)


def build():
    sole()
    upper_mesh()
    lacing()
    boot()
    slipper()
