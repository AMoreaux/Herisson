"""Adventure camp equipment. Local dimensions are in mm, exported in metres."""

from math import cos, sin, tau

import bpy

from studio_mesh import box, loft, mesh, oval, part, tube

FABRIC = "fabric:808080"
SHADE = "fabric:565656"
LIGHT = "fabric:999999"
TRIM = "accent:808080"
INK = "152133"
GRIP = "2e3948"
STEEL = "metal:8194a7"
SILVER = "metal:d1dce4"
BRASS = "metal:e8a64c"
WHITE = "fff4da"
SIDES = (-1, 1)


def mm(seq):
    return tuple(value / 1000 for value in seq)


def block(name, pos, size, color, bevel=0):
    return box(name, mm(pos), mm(size), color, bevel / 1000)


def line(name, pts, radius, color, n=5):
    return tube(name, [mm(p) for p in pts], radius / 1000, color, n=n)


def shell(name, rows, color, n=16, power=1):
    return loft(name, [mm(row) for row in rows], color, n=n, power=power)


def roundel(name, x, y, z, r, d, color, n=16):
    return line(name, [(x, y, z), (x, y, z+d)], r, color, n)


def skin(name, stripes, color):
    n = len(stripes[0])
    faces = [(i, i+1, i+n+1, i+n) for i in range((len(stripes)-1)*n) if (i+1) % n]
    return mesh(name, [mm(p) for row in stripes for p in row], faces, color)


def decal(name, verts, color, back=False):
    """Face away from the support so the baked occlusion stays on the underside."""
    ob = mesh(name, verts, [tuple(range(len(verts)))], color, smooth=False)
    if (ob.data.polygons[0].normal.y > 0) != back:
        ob.data.flip_normals()
        ob.data.update()
    return ob


def print_on(name, points, z, color):
    return decal(name, [mm((x,y,z)) for x,y in points], color)


def radial(name, rows, color, n=16, x=0, z=0):
    return shell(name, [(h, r, r, x, z) for h, r in rows], color, n)


def arc(n=16):
    return [tau*i/n for i in range(n+1)]


def graphic_number(value, x, y, z, size):
    # Seven segments, ordered clockwise starting from the top, then the centre.
    strokes = {"0": "abcdef", "2": "abged", "3": "abgcd",
               "4": "fgbc", "5": "afgcd", "6": "afgecd"}
    bars = {"a": (0,1), "b": (.5,.5), "c": (.5,-.5), "d": (0,-1),
            "e": (-.5,-.5), "f": (-.5,.5), "g": (0,0)}
    for i, char in enumerate(str(value)):
        left = x + size*1.55*(i-(len(str(value))-1)/2)
        if char == "1":
            outline = [(-.4,.74),(0,1.08),(.17,1.08),(.17,-.87),(.46,-.87),(.46,-1.1),
                       (-.4,-1.1),(-.4,-.87),(-.10,-.87),(-.10,.70),(-.4,.5)]
            print_on("Chiffre", [(left+size*a,y+size*b) for a,b in outline], z, WHITE)
            continue
        for bar in strokes[char]:
            u, v = bars[bar]
            section = [(-.46,0),(-.34,-.12),(.34,-.12),(.46,0),(.34,.12),(-.34,.12)]
            if u:
                section = [(b,a) for a,b in section]
            corners = [(left+size*(u+dx), y+size*(v+dy)) for dx,dy in section]
            print_on("Chiffre", corners, z, WHITE)


def shelter():
    part("c-tent")
    # Unequal hoops and a vestibule form the tunnel. A darker hem runs all around.
    def hoop(z, w, h):
        return [(w*cos(t/2), 60+h*sin(t/2), z) for t in arc(18)]

    frame = [(-1070, 725, 790), (-670, 870, 980), (-170, 886, 977),
             (440, 900, 1080), (790, 820, 975), (1070, 760, 870)]
    hoops = [hoop(z, w, h) for z, w, h in frame]
    for i, color in enumerate([SHADE, FABRIC, FABRIC, LIGHT, FABRIC]):
        skin("Double toit", hoops[i:i+2], color)
    for i in (0, 1, 3, 5):
        line("Fourreau", hoops[i], 26, INK)
        line("Arceau", [(x, y, z+19) for x, y, z in hoops[i]], 12, TRIM)
    for idx, s in ((0, -1), (5, 1)):
        mesh("Pignon", [mm(p) for p in hoops[idx]], [tuple(range(19))], FABRIC, False)
        j = 4 if s==1 else 14
        guyline(hoops[3][j], (s*1320,850))
        guyline(hoops[1][j], (s*1190,-994))
        for ring in (hoops[1],hoops[3]):
            line("Passant", ring[j:j+2], 33, INK)
            line("Clip", [ring[j],tuple((a+b)*.5 for a,b in zip(ring[j],ring[j+1]))], 36, STEEL)
        edge = [row[0 if s > 0 else -1] for row in hoops]
        skin("Baignoire", [edge, [(x, 0, z) for x, y, z in edge]], INK)
        line("Couture", [row[9+s*4] for row in hoops], 10, TRIM)
    skin("Sol", [[(s*w, 0, z) for s in SIDES] for z,w,h in frame], INK)
    for z,w,h in (frame[0], frame[-1]):
        block("Ourlet", (0, 30, z), (w*2, 60, 20), GRIP)
    entry = hoop(1079, 541, 699)
    print_on("Porte moustiquaire", [(x, y) for x, y, z in entry], 1079, GRIP)
    line("Zip", entry, 21, WHITE)
    line("Tirette", [(311,633,1094),(294,501,1120),(337,507,1120),(311,633,1094)],
         12, BRASS)
    block("Curseur", (311,633,1103), (51,68,33), STEEL, 10)
    # A reflective mountain insignia picks up the runner's chest emblem.
    line("Crêtes", [(-168,795,1076),(-85,852,1076),(-33,811,1076),
                    (38,883,1076),(133,794,1076)], 13, WHITE)
    print_on("Rabat", [(-540, 60), (60, 75), (-386, 572), (-507, 350)], 1086, SHADE)
    line("Rabat", [(-386, 573, 1092), (60, 75, 1092)], 23, TRIM)
    vent = [(-295, 745, -1075), (0, 825, -1075), (295, 745, -1075)]
    skin("Ventilation", [vent, [(x, y-130, z-142) for x, y, z in vent]], SHADE)
    line("Avant-toit", [(x, y-130, z-142) for x, y, z in vent], 19, TRIM)
    for s in SIDES:
        # Vent in the central panel, following the slope and taper of the tent.
        opening = []
        for j in range(4):
            t = (j+1)*.19
            w, h, z = 886+14*t, 977+103*t, -170+610*t
            opening.append([(s*(w+8)*cos(a),60+(h+8)*sin(a),z) for a in (.27,.41,.55)])
        skin("Aération", opening, GRIP)
        line("Pare-pluie", [row[-1] for row in opening], 25, TRIM)
        for row in opening[1:3]:
            line("Grille", row, 11, STEEL)


def guyline(start, stake, radius=9):
    """Anchor a tensioned cord, including its sliding adjuster, peg and hook."""
    x,z = stake
    dx = 1 if x >= 0 else -1
    end = (x,58,z)
    a = tuple(.19*u+.81*v for u,v in zip(start,end))
    b = tuple(.24*u+.76*v for u,v in zip(start,end))
    line("Hauban", [start,end], radius, "f4b636")
    line("Tendeur", [a,b], 1.8*radius, GRIP, 6)
    line("Sardine", [(x-dx*13,0,z),(x,58,z),(x+dx*4,84,z),(x-dx*22,87,z)],
         12, SILVER, 6)


def high_tent():
    part("c-snow")
    # Crossed poles on a geodesic dome. Sampling panels, sleeves, tie-outs
    # and clips from one profile keeps the hardware attached to the flysheet.
    def dome(a,t,offset=0):
        u,v = sin(a),cos(a)
        return ((975+offset)*cos(t)*u,
                90+(1300+offset)*sin(t),
                (1090+offset)*cos(t)*v)

    for sector in range(8):
        angles = [(sector+k/4)*tau/8 for k in range(5)]
        panels = [[dome(a,j*tau/32) for a in angles] for j in range(9)]
        skin("Panneau", panels[:2], SHADE)
        skin("Voile", panels[1:], FABRIC if sector in (1,2,5,6) else LIGHT)
        bottom = [(x*1.14,0,z*1.14) for x,y,z in panels[0]]
        skin("Jupe pare-neige", [panels[0],bottom], TRIM)
        line("Ourlet", bottom, 14, GRIP)
        if sector % 2:
            sleeve = [dome(angles[0],j*tau/32,25) for j in range(9)]
            line("Fourreau", sleeve, 33, INK, 6)
            line("Arceau", [dome(angles[0],j*tau/32,52) for j in range(9)], 22, TRIM, 7)
            for k in (1,3,5):
                line("Clip", [dome(angles[0],(k+u)*tau/32,43) for u in (-.11,.11)], 35, STEEL, 6)
            x,y,z = sleeve[3]
            guyline((x,y,z),(x*2.15,z*1.84))
            line("Fixation", [sleeve[0],bottom[0]], 24, GRIP)
        else:
            line("Couture", [row[0] for row in panels], 9, SHADE)

    radial("Faîtière", [(1360,130),(1380,213),(1412,151),(1432,57)], TRIM)
    for s in SIDES:
        angles = [s*tau/4+t for t in (-.39,-.2,0,.2,.39)]
        opening = [[dome(a,h,15) for a in angles] for h in (.48,.63,.78)]
        skin("Aération", opening, INK)
        for j in (1,2,3):
            line("Moustiquaire", [row[j] for row in opening], 9, STEEL)
        brim = [dome(a,.64,158) for a in angles]
        crown = [dome(a,.82,8) for a in angles]
        skin("Auvent", [brim,crown], SHADE)
        for corner in (0,-1):
            mesh("Soufflet", [mm(q) for q in (brim[corner],crown[corner],opening[1][corner])],
                 [(0,1,2)], SHADE, False)
        line("Jonc", brim, 12, TRIM)

    # Sloped entrance. The awning ends on a smaller offset arch and is
    # tensioned to the same corners as the storm skirt.
    arch = []
    seam = []
    for side in SIDES:
        pts = [(side*x, y, z) for x,y,z in
               [(604,40,1200),(572,351,1132),(450,645,1043),(319,836,985),
                (177,903,947),(0,920,933)]]
        profile = [(side*.77,.02),(side*.73,.27),(side*.65,.56),(side*.51,.78),
                   (side*.33,.91),(0,1.03)]
        rear = [dome(a,t,15) for a,t in profile]
        skin("Abside", [rear,pts], SHADE)
        line("Arête", rear, 21, TRIM, 6)
        line("Rabat", pts, 28, INK, 6)
        arch = pts + arch if side < 0 else arch + pts[-2::-1]
        seam.append(pts[0])
    center = (0,61,1285)
    step = [seam[0],center,seam[1]]
    skin("Seuil", [step, [(x,0,z) for x,y,z in step]], GRIP)
    mesh("Fond", [mm((x,0,z)) for x,z in [(-604,1200),(0,1285),(604,1200),
                                        (714,731),(-714,731)]], [(0,1,2,3,4)], INK, False)
    mesh("Entrée", [mm(center)]+[mm(p) for p in arch],
         [(0,i+1,i+2) for i in range(len(arch)-1)], GRIP)
    line("Zip", [(x,y,z+22) for x,y,z in arch], 14, WHITE)
    line("Ourlet", [seam[0],center,seam[1]], 23, INK)
    line("Glissière", [arch[5],(0,615,1062),(0,61,1295)], 19, TRIM)
    line("Tirette", [(0,633,1071),(51,521,1135),(74,535,1141),(0,633,1071)], 11, BRASS)
    # Match the lower perimeter rather than covering the opening with a box.
    mesh("Sol", [mm((x*1.14,0,z*1.14)) for x,y,z in
                 [dome(a,0) for a in arc(32)[:-1]]], [tuple(range(32))], INK, False)


def tarp(light):
    # The ultralight pitch is supported by a single pole, with the opposite
    # end pegged close to the ground. The two-pole fly has a continuous ridge.
    part("c-lean" if light else "c-tarp")
    for s in SIDES:
        if light and s < 0:
            guyline((0,235,-1120),(0,-1440))
        else:
            line("Mât", [(0,0,s*1120),(0,1290,s*1120)], 21, STEEL, 8)
            for y in (16,570,1050):
                line("Bague", [(0,y,s*1120),(0,y+44,s*1120)], 28, INK, 8)
            line("Poignée", [(0,1110,s*1120),(0,1305,s*1120)], 34, GRIP, 8)
            line("Embout", [(0,1275,s*1120),(0,1315,s*1120)], 34, TRIM, 8)
            guyline((0,1260,s*1120),(0,s*1590))
        panels = []
        for j in range(9):
            u = j/8
            panel = []
            for i in range(-5,6):
                v = i/5
                top = 1245-505*(1-v) if light else 1245
                width = 905+284*v if light else 1210
                height = top*(1-u)+(100 if light else 165)*u
                dip = min(1,top/1200)*(291*u*(1-u)+(1-v*v)*124*(1-u))
                panel.append((s*u*(width-90*(1-v*v)),height-dip,1120*v*(1-.18*u*(1-u))))
            panels.append(panel)
        skin("Toile tendue", panels[:-1], FABRIC if s < 0 else LIGHT)
        skin("Bande", panels[-2:], TRIM)
        for i in (0,-1):
            edge = [row[i] for row in panels]
            line("Ourlet", edge, 18, INK)
            x,y,z = edge[-1]
            guyline(edge[-1], (x*1.15,z*1.11), 12)
            line("Sangle", [(x,y,z),(x*1.05,y-14,z*1.037)], 25, GRIP)
        line("Galon", panels[-1], 17, GRIP)
        for i in ((5,) if light else (3,7)):
            line("Couture", [row[i] for row in panels], 8, SHADE)
        corner = [panels[0][-1],panels[0][-3],panels[1][-2],panels[2][-1]]
        mesh("Renfort", [mm((x,y+10,z)) for x,y,z in corner], [(0,1,2),(0,2,3)], TRIM)
        if not light:
            guyline(panels[-1][5], (s*1440,0))
    line("Faîtage", panels[0], 24, TRIM)
    if light:
        line("Piquet arrière", [(0,0,-1120),(0,262,-1120)], 17, STEEL, 6)
        line("Pommeau", [(0,202,-1120),(0,268,-1120)], 29, INK, 7)


def bedding():
    part("c-bag")
    # Baffles meet at narrow stitched bands around the mummy-shaped shell.
    side = []
    for i in range(11):
        y = -915+i*141
        w = min(374, 222+17*i)
        d = min(168, 115+7*i)
        rows = [(y+t, w+a, d+b) for t,a,b in
                [(0,-5,-19), (25,8,-4), (78,14,7), (119,17,0), (146,12,-14)]]
        shell("Cloison", rows, SHADE if i in (0,1,10) else FABRIC, power=.74)
        side.extend([(-w-12, y+62, 18), (-w-9, y+141, 18)])
    shell("Pieds", [(-993,94,58), (-970,183,91), (-920,217,104), (-895,219,104)], SHADE)
    line("Glissière", side, 14, INK)
    line("Biais", [(x+4, y, z+24) for x,y,z in side], 9, TRIM)
    block("Curseur", (-383,615,24), (46,50,53), SILVER, 8)
    line("Cordon", [(-388,620,42), (-433,532,83), (-394,546,72), (-388,620,42)], 11, TRIM)
    oval("Capuche", mm((0,708,-13)), mm((364,331,159)), FABRIC, 20, 10)
    oval("Doublure", mm((0,752,82)), mm((300,225,96)), INK, 16, 8)
    line("Bourrelet", [(305*cos(t), 756+206*sin(t), 126) for t in arc(22)], 55, LIGHT, 8)
    line("Liseré", [(262*cos(t), 756+164*sin(t), 163) for t in arc(22)], 14, TRIM)
    # Reflective peak mark on a sewn patch, above the foot box.
    block("Écusson", (0,-413,140), (248,97,23), INK, 10)
    line("Sommets", [(-92,-442,152),(-45,-386,152),(-19,-416,152),
                     (19,-378,152),(78,-442,152)], 10, WHITE)
    line("Repère", [(50,-388,152),(94,-435,152)], 9, TRIM)
    part("c-bag-warm")
    shell("Collerette", [(431,356,152), (480,380,191), (560,384,204), (615,352,174)], TRIM, power=.6)
    for s in SIDES:
        line("Cordon", [(s*249,618,168), (s*221,546,212), (s*219,452,190)], 11, INK)
        block("Stoppeur", (s*221,541,212), (42,49,37), GRIP, 7)

    part("c-foam")
    # A spiral exposed at either end makes the roll readable even in the small icon.
    line("Rouleau", [(-304,0,0), (304,0,0)], 105, FABRIC, 28)
    for s in SIDES:
        line("Mandrin", [(304*s,0,0), (308*s,0,0)], 24, INK, 16)
        pts = [(s*307, (25+t*3.1)*cos(t), (25+t*3.1)*sin(t)) for t in [tau*i/20 for i in range(81)]]
        line("Spirale", pts, 4, SHADE, 4)
        line("Sangle", [(s*176,0,0), (s*216,0,0)], 111, INK, 22)
        block("Boucle", (s*196,0,111), (56,54,15), STEEL, 6)
        block("Clip", (s*196,0,120), (38,31,9), GRIP)
        for i in (-9,0,9):
            block("Cran", (s*196+i,0,124.4), (3,19,2), INK)
    # The rolled end comes over the top, trapped under both compression straps.
    skin("Recouvrement", [[(x,108*cos(t),108*sin(t)) for t in (0,.23,.46,.69,.92,1.15)]
                         for x in (-304,304)], LIGHT)
    for x1,x2 in ((-304,-216),(-176,176),(216,304)):
        line("Bord taillé", [(x1,44,99),(x2,44,99)], 3, SHADE)
    part("c-air")
    shell("Cœur", [(-942,239,21), (-901,280,25), (901,280,25), (942,239,21)], SHADE, 12, .35)
    for i in range(-5,6):
        w = 306 if abs(i)<5 else 283
        rows = [(160*i+y, f*w, d) for y,f,d in
                [(-80,.88,21), (-47,.99,44), (0,1,52), (47,.99,44), (80,.88,21)]]
        shell("Boudin", rows, FABRIC if i < 4 else TRIM, 12, .48)
    for s in SIDES:
        line("Bord soudé", [(s*278,-870,10),(s*299,-730,10),(s*299,730,10),(s*278,870,10)],
             11, TRIM)
    block("Écusson", (0,-640,47), (224,86,17), INK, 8)
    line("Sommets", [(-79,-666,58),(-33,-613,58),(-8,-641,58),
                     (21,-605,58),(72,-666,58)], 10, WHITE)
    roundel("Valve", -174,794,42,38,26,GRIP)
    roundel("Bouchon", -174,794,64,26,9,STEEL)


def flame(x, y, z, k, radius=None):
    for dz, color, points in [
        (0, "fc7934", [(-11,-9), (-14,1), (-9,13), (-6,5), (1,22), (12,6), (14,-5),
                       (9,-13), (0,-16)]),
        (.5, "ffda63", [(-5,-12), (-7,-5), (0,6), (6,-3), (5,-11), (0,-14)])]:
        if radius:
            verts = [mm(((radius+dz)*sin((x+a*k)/radius), y+b*k,
                         (radius+dz)*cos((x+a*k)/radius))) for a,b in points]
            decal("Flamme", verts, color)
        else:
            print_on("Flamme", [(x+a*k, y+b*k) for a,b in points], z+dz, color)


def rations():
    part("c-pouch")
    shell("Sachet", [(0,60,21), (9,66,23), (111,70,23), (145,73,11), (154,74,2)], FABRIC, 20, .32)
    block("Soudures", (0,164,0), (148,21,5), SHADE, 1)
    for y in (155, 159, 170):
        block("Thermoscellage", (0,y,0), (148,1.4,6), LIGHT)
    for s in SIDES:
        edge = [(s*x,y,0) for x,y in [(60,1),(70,20),(71,106),(74,155)]]
        line("Ourlet", edge, 2, SHADE)
        line("Déchirure", [(s*74,160,2), (s*66,160,2)], 1.5, WHITE)
    block("Étiquette", (0,65,21.5), (111,94,5), WHITE, 2)
    # Follow the sloped gusset of the pouch above the printed label.
    def summit(points, depth, color):
        decal("Crêtes", [mm((x,y,depth-.34*(y-110))) for x,y in points], color)
    summit([(-55,110),(-31,136),(-12,121),(12,144),(42,111),(55,110)], 24, TRIM)
    summit([(-5,127),(12,144),(28,126),(13,131),(7,126),(5,131)], 24.7, WHITE)
    summit([(-42,124),(-31,136),(-18,125),(-29,129),(-32,126)], 24.7, WHITE)
    block("Bande", (0,28,24.5), (111,20,1.3), TRIM)
    for x in (-46,46):
        roundel("Point", x,28,25,1.6,.6,WHITE,8)
    for x in range(-65,66,5):
        block("Scellage", (x,165,2.6), (1.2,6,.7), LIGHT)
    for s in SIDES:
        edge = [(s*x,y,z) for x,y,z in [(60,19,20.8),(63,105,20.8),(67,144,10.6)]]
        line("Couture", edge, 1, LIGHT)
    block("Ingrédients", (0,73,-23), (76,69,2), WHITE)
    for i in range(7):
        block("Dos", (0,89-i*6,-24), (58-(i%3)*7,2,1), GRIP)
    for group, word, width in [("soup","LENTILLES",72),("coffee","CAFÉ",48),
                               ("rice","RISOTTO",68)]:
        part("c-"+group)
        lettering(word,width,11,lambda x,y: (x,28+y,25.55))
    part("c-soup")
    print_on("Bol", [(-33,74), (-23,54), (-12,49), (12,49), (23,54), (33,74)], 25, TRIM)
    block("Pied", (0,48,25), (29,4,1.6), GRIP)
    block("Bord", (0,75,25), (68,5,1.6), GRIP)
    for x in (-14, 0, 14):
        line("Vapeur", [(x,81,26), (x+3,88,26), (x-2,96,26), (x,102,26)], 2, TRIM)
    part("c-coffee")
    line("Anse", [(12+16*sin(t/2),68+12*cos(t/2),26) for t in arc(12)], 3, TRIM)
    for x in (-11,1):
        line("Vapeur", [(x,92,25),(x+3,98,25),(x,104,25)], 1.4, TRIM)
    print_on("Tasse", [(-25,86), (-23,59), (-16,52), (5,52), (13,59), (15,86)], 28, TRIM)
    block("Soucoupe", (0,48,26), (58,4,2), GRIP)
    oval("Café", mm((-5,86,28)), mm((20,4,2)), "642f20", 12, 4)
    oval("Grain", mm((-5,69,28)), mm((7,10,2)), WHITE, 10, 4)
    line("Sillon", [(-7,60,30), (-3,68,30), (-7,77,30)], 1, GRIP)
    part("c-rice")
    for x,y,k in [(-11,70,1.1),(19,58,.65)]:
        print_on("Pied", [(x+k*a,y+k*b) for a,b in [(-9,-23),(9,-23),(5,3),(-5,3)]], 26, "a76733")
        print_on("Cèpe", [(x+k*a,y+k*b) for a,b in [(-25,0),(-22,12),(-11,22),(0,24),
                                                     (11,22),(22,12),(25,0)]], 27, TRIM)
        for a,b in [(-13,10),(0,16),(12,9)]:
            roundel("Détail", x+k*a, y+k*b, 27, k*3, 1, WHITE, 7)


def stove():
    part("c-stove")
    radial("Raccord", [(1,15),(2,19),(11,19),(13,15)], GRIP)
    radial("Bague", [(12,15),(15,15),(18,9),(31,9)], BRASS)
    for y in (21,25):
        radial("Joint", [(y,9.3),(y+1,9.3)], GRIP)
    radial("Vanne", [(28,12),(41,12),(47,9)], FABRIC, 8)
    radial("Injecteur", [(44,8),(62,8),(66,14)], STEEL)
    radial("Brûleur", [(62,12),(69,22),(72,25),(80,25),(82,22)], GRIP, 20)
    radial("Diffuseur", [(79,25),(82,26),(83,23),(84,18)], SILVER, 20)
    radial("Grille", [(83,18),(85,18)], INK, 20)
    radial("Chapeau", [(84,9),(85,10),(86,8)], STEEL)
    for t in arc(16)[:-1]:
        line("Ouïes", [(r*cos(t), y, r*sin(t)) for r,y in [(10,85), (17,85), (23,83)]], 1, STEEL, 4)
        line("Grip", [(19*cos(t), y, 19*sin(t)) for y in [4,10]], 1, STEEL, 4)
    line("Réglage", [(-10,36,0),(-24,36,0)], 6, BRASS, 10)
    line("Poignée", [(-22,36,0), (-42,39,9), (-54,40,9), (-55,40,-9), (-42,39,-9),
                     (-22,36,0)], 1.75, TRIM)
    for count, reach in [(3,53), (4,74)]:
        part("c-rest"+str(count))
        for t in arc(count)[:-1]:
            def point(r, y, side=0):
                return r*cos(t)+side*sin(t), y, r*sin(t)-side*cos(t)
            line("Articulation", [point(9,43), point(31,60), point(reach-6,86)], 4.5, STEEL)
            line("Rivet", [point(31,60,s) for s in (-7,7)], 5, BRASS, 8)
            for s in SIDES:
                line("Axe", [point(31,60,s*u) for u in (6.6,8.1)], 2.6, GRIP, 8)
            # A stamped cradle with a notched upper edge.
            path = [(29,87), (35,80), (reach-12,80), (reach,89), (reach,93)]
            for j in range(4):
                path.extend([(reach-5*j-3,90),(reach-5*j-5,93)])
            path.extend([(29,93)])
            v = [mm(point(r,y,s)) for s in (-2,2) for r,y in path]
            n = len(path)
            faces = [tuple(range(n)), tuple(range(n,2*n))]
            faces.extend((i, (i+1)%n, (i+1)%n+n, i+n) for i in range(n))
            mesh("Support", v, faces, SILVER, False)


def gas():
    part("c-gas")
    radial("Réservoir", [(1,49),(4,53),(10,54),(52,54),(59,52),(66,46),
                         (72,37),(77,24),(78,11)], FABRIC, 24)
    radial("Sertissage", [(0,51),(2,55),(5,55),(7,53)], STEEL, 24)
    radial("Bande", [(10,53),(11,54.4),(19,54.4),(20,53)], TRIM, 24)
    radial("Bague", [(71,23),(77,26),(79,23),(80,14)], SILVER, 20)
    radial("Bouchon", [(79,15),(86,15),(89,12)], GRIP)
    radial("Pastille", [(88,10),(90,10)], TRIM)
    for t in arc(16)[:-1]:
        line("Strie", [(15*cos(t),y,15*sin(t)) for y in (81,86)], .85, INK, 4)
    block("Marquage", (0,36,50.4), (51,27,9), INK, 2)
    # Follow the cylinder so the flame remains flush in side views.
    flame(-53,36,0,.62, radius=56)
    lettering("GAZ", 22, 8, lambda x,y: (55*sin((50+x)/55), 36+y, 55*cos((50+x)/55)))
    block("Étiquette", (0,36,-52), (36,23,6), WHITE, 1)
    for i,w in enumerate((24,20,23,23,13)):
        block("Impression", (0,43-3*i,-55.3), (w,1,1), GRIP)
    for amount in (100,230):
        part("c-"+str(amount))
        graphic_number(amount, 0, 36, 55.6, 8.5)


def fire():
    part("c-matches")
    block("Étui", (0,0,0), (40,49,15), FABRIC, 2)
    block("Cadre", (0,0,7.5), (36,44,1), WHITE)
    block("Marque", (0,0,8), (33,41,.8), INK)
    flame(0,-1,9,.9)
    for s in SIDES:
        block("Grattoir", (s*20,0,0), (1,42,10), "854b32")
        for i in range(-4,5):
            block("Stries", (s*20.5,4*i,0), (.6,1,7), "b5724f")
        block("Flanc", (s*17,34,0), (2,23,12), WHITE)
    block("Tiroir", (0,34,-5), (34,23,2), WHITE)
    block("Bout", (0,45,0), (36,2,12), WHITE)
    for j in range(2):
        for i in range(6):
            x, y, z = (i-2.5)*5.1, 40-((i+j)%3)*2, 4.5*j-2
            block("Bois", (x,y-8,z), (2.5,22,2.5), "e7c491")
            oval("Tête", mm((x,y,z)), mm((2.1,3.8,2.2)), "d63528", 8, 4)
    part("c-lighter")
    shell("Briquet", [(-40,11,5),(-38,13,7),(15,13,7),(19,11,6)], FABRIC, 16, .6)
    shell("Socle", [(-41,11,5),(-39,12,6),(-37,12,6)], GRIP, 16, .6)
    block("Bride", (0,19,0), (25,9,13), GRIP, 2)
    block("Poussoir", (7,25,0), (12,6,13), TRIM, 2)
    block("Pare-vent", (-5,28,0), (16,18,14), SILVER, 2)
    block("Sortie", (-6,37,0), (9,1,8), INK)
    roundel("Roulette", 3,34,-5,6,10,GRIP)
    for t in arc(16)[:-1]:
        roundel("Strie", 3+6*cos(t),34+6*sin(t),-4.1,.55,8.2,STEEL,5)
    for s in SIDES:
        for i in range(3):
            block("Ajours", (-9+4*i,28,7*s), (2.2,6,1), GRIP)
        roundel("Axe", 3,34,5*s,2,s,STEEL,8)
    flame(0,-9,7.5,.57)


def lantern():
    part("c-lamp")
    radial("Socle", [(0,28),(3,34),(11,34),(14,31)], GRIP, 20)
    radial("Corps", [(9,33),(12,36),(30,36),(34,31)], FABRIC, 20)
    radial("Jonc", [(27,35),(28,37),(31,37),(32,34)], TRIM, 20)
    radial("Diffuseur", [(31,29),(41,34),(51,34),(70,34),(78,34),(87,27)], "gloss:ffe5ad", 24)
    for y in (41,46,74,79):
        skin("Prisme", [[(r*cos(t),h,r*sin(t)) for t in arc(24)]
                        for h,r in [(y-1,33),(y,34.8),(y+1,33)]], "gloss:fff0bf")
    for t in arc(12)[:-1]:
        line("Strie", [(33.8*cos(t),y,33.8*sin(t)) for y in (4,9)], 1.3, INK, 4)
    radial("Réflecteur", [(83,34),(87,35),(92,32),(95,24)], FABRIC, 20)
    radial("Couronne", [(94,23),(96,24),(99,21)], GRIP)
    roundel("Interrupteur", 0,20,35,8,2,INK)
    roundel("Poussoir", 0,20,37,5,2,TRIM)
    line("Marche", [(2.8*sin(.6+t*.81),20+2.8*cos(.6+t*.81),39.4) for t in arc(10)], .46, INK)
    line("Arrêt", [(0,20.2,39.4),(0,23.3,39.4)], .46, INK)
    for i in range(3):
        roundel("Diode", 14+i*4,20,32-i*2.3,1.5,2,"8be394",8)
    part("c-hook")
    line("Mousqueton", [(17*cos(t),112+18*sin(t),0) for t in arc(16)], 3, TRIM)
    block("Pied", (0,99,0), (17,10,12), INK, 2)
    line("Doigt", [(17*cos(t),112+18*sin(t),0) for t in (-.6,-.3,0,.3,.6)], 3.8, STEEL, 7)
    part("c-cage")
    for t in arc(6)[:-1]:
        line("Protection", [(r*cos(t),y,r*sin(t)) for r,y in [(30,29),(38,38),(38,78),(31,88)]], 2.4, GRIP)
    radial("Abat-jour", [(81,42),(84,44),(87,40),(95,25)], FABRIC, 20)
    radial("Jonc", [(81,41),(83,45),(85,44)], TRIM, 20)
    line("Anse", [(-43,85,0)] + [(-43*cos(t/2),110+39*sin(t/2),0) for t in arc(14)]
         + [(43,85,0)], 2.8, SILVER)
    for s in SIDES:
        line("Pivot", [(s*39,86,0),(s*48,86,0)], 5, GRIP, 8)


def batteries():
    part("c-aaa")
    for x in (-11,0,11):
        radial("Pile", [(-22,4.7),(-21,5.25),(18,5.25),(20,4.9)], INK, x=x)
        radial("Pôle", [(6,5.35),(19,5.35),(21,4.7)], FABRIC, x=x)
        radial("Joint", [(5,5.4),(7,5.4)], TRIM, x=x)
        radial("Plot", [(20,3),(22,2.6),(23,1.9)], SILVER, 12, x)
        radial("Culot", [(-22.5,4.7),(-21,5.25)], STEEL, 12, x)
        block("Plus", (x,14,5.3), (6,1.5,.7), INK)
        block("Plus", (x,14,5.3), (1.5,6,.7), INK)
        block("Moins", (x,-17,5.2), (5,1.4,.7), WHITE)
    block("Collier", (0,-3,0), (35,9,12), TRIM, 2)
    for i in range(-2,3):
        block("Tresse", (i*5.4,-3,6.1), (2.3,6,.8), INK)
    part("c-power")
    block("Accu", (0,0,0), (46,65,21), GRIP, 6)
    block("Couvercle", (0,0,8), (45,62,11), FABRIC, 5)
    block("Fiche", (0,32,1), (29,6,14), INK, 2)
    for i in range(-2,3):
        block("Contact", (i*5,35,3), (3,1,7), BRASS)
        block("Rainure", (0,i*6,-10.5), (28,2,1.3), STEEL)
    roundel("Sceau", 0,3,13,16,1.5,INK,20)
    print_on("Éclair", [(7,16),(-2,14),(-8,2),(-2,2),(-6,-11),(8,5),(2,5)], 15.2, TRIM)
    block("Indicateur", (0,-20,13.4), (29,8,1.5), INK, 1)
    for x in (-9,-3,3,9):
        block("Diode", (x,-20,14.4), (4,4,.9), "89e4a5")
    part("c-clip")
    for s in SIDES:
        for y in (-24,24):
            roundel("Vis", s*16,y,12,1.7,1.9,STEEL,8)
            block("Fente", (s*16,y,13.95), (2.1,.45,.4), INK)
        block("Protection", (s*22,0,-1), (6,59,18), INK, 2)
        for i in range(-2,3):
            block("Cran", (s*24,i*6,-1), (4,3,13), TRIM)


def lettering(text, width, height, point, color=WHITE):
    """Project Blender's built-in vector letters onto the packaging, without textures."""
    font = bpy.data.curves.new("Marquage", "FONT")
    font.body = text
    font.resolution_u = 3
    font.space_character = 1.08
    obj = bpy.data.objects.new("Gabarit", font)
    bpy.context.scene.collection.objects.link(obj)
    try:
        data = obj.to_mesh()
        xs, ys = zip(*[(v.co.x, v.co.y) for v in data.vertices])
        cx, cy = (max(xs)+min(xs))/2, (max(ys)+min(ys))/2
        sx, sy = width/(max(xs)-min(xs)), height/(max(ys)-min(ys))
        vertices = [mm(point((x-cx)*sx, (y-cy)*sy)) for x,y in zip(xs,ys)]
        faces = [tuple(f.vertices) for f in data.polygons]
    finally:
        obj.to_mesh_clear()
        bpy.data.objects.remove(obj, do_unlink=True)
        bpy.data.curves.remove(font)
    label = mesh(text, vertices, faces, color, False)
    normal = label.data.polygons[0].normal
    if normal.y > .01 or normal.z < -.99:
        label.data.flip_normals()
        label.data.update()


def map_sheet(index, name, folds, water, route):
    """Stylised wayfinding illustrations, not navigation data.

    Each facet is a sheet of paper 80 mm wide. Use the same projection for
    the contours, trail, symbols, and ink to avoid floating tubes at the folds.
    """
    start = -120
    for i, (z0, z1) in enumerate(zip(folds, folds[1:])):
        span = (80**2-(z1-z0)**2)**.5

        def p(x,y,d=0):
            return start+span*x/80, y-81, z0+(z1-z0)*x/80+d

        def patch(points, color, depth):
            verts = [mm(p(x,y,depth)) for x,y in points]
            decal("Impression", verts, color, back=depth<0)

        def disc(x,y,r,color,d,n=16):
            patch([(x+r*cos(a), y+r*sin(a)) for a in arc(n)[:-1]], color, d)

        def stroke(points, color, width, d, closed=False):
            # Two edges of a constant-width printed ribbon, joined at each bend.
            pairs = []
            for j,(x,y) in enumerate(points):
                a,b = points[j-1] if j or closed else points[0]
                u,v = points[(j+1)%len(points)] if closed else points[min(j+1,len(points)-1)]
                dx,dy = u-a,v-b
                r = width*.5/(dx*dx+dy*dy)**.5
                pairs.append([p(x-sign*dy*r, y+sign*dx*r, d) for sign in SIDES])
            if closed:
                pairs.append(pairs[0])
            ribbon = skin("Courbe", pairs, color)
            if (ribbon.data.polygons[0].normal.y > 0) != (d < 0):
                ribbon.data.flip_normals()
                ribbon.data.update()

        part(f"c-sheet{index}")
        sheet = [(0,0),(80,0),(80,162),(0,162)]
        patch(sheet, "f6edce", 0)
        patch(sheet, "e0d9b8", -.6)
        for j in (0,162):
            skin("Tranche", [[p(x,j,d) for d in (-.6,0)] for x in (0,80)], WHITE)
        if i != 1:
            edge = 0 if i == 0 else 80
            skin("Tranche", [[p(edge,y,d) for d in (-.6,0)] for y in (0,162)], WHITE)
        patch([(0,141),(80,141),(80,162),(0,162)], FABRIC, -1.1)
        for y in (17,49,81,113):
            stroke([(4,y),(76,y)], "a1af97", 1, -1)
        for x in (8,40,72):
            stroke([(x,4),(x,139)], "a1af97", 1, -1)
        if i == 1:
            stroke([(40+29*cos(t),86+29*sin(t)) for t in arc(22)[:-1]], GRIP, 2, -1.4, True)
            patch([(40,124),(32,78),(40,86),(48,78)], "c44630", -1.8)
            patch([(40,48),(32,78),(40,86),(48,78)], INK, -1.8)
            for x in (16,32,48):
                patch([(x,21),(x+8,21),(x+8,25),(x,25)], GRIP, -1.4)
        else:
            for j in range(5):
                y = 110-18*j
                patch([(12,y),(20,y),(20,y+7),(12,y+7)], FABRIC, -1.4)
                patch([(25,y),(62,y),(62,y+4),(25,y+4)], GRIP, -1.4)

        # A valley, a lake and a pass give each refuge a distinct route.
        a,b = water[i:i+2]
        bend = (13 if (index+i)%2 else -11)
        river = [(0,a),(16,.78*a+.22*b+bend),(31,.56*a+.44*b+bend*.8),
                 (55,.32*a+.68*b-bend*.55),(80,b)]
        lower = [(x,y-8) for x,y in river]
        patch([(0,8),(80,8)] + list(reversed(lower)), "bad299", .35)
        patch([(x,y+8) for x,y in river]+[(80,144),(0,144)], "ded1ae", .35)
        part(f"c-map{index}")
        for j in range(3):
            cx = 18+((19*i+17*index+23*j)%45)
            cy = 28+((23*i+38*index+11*j)%88)
            if j == 0:
                for r in (11,18,25):
                    outline = [(cx*.64+14+r*cos(t), cy+(r*.81)*sin(t)+4*sin(t*3+i))
                               for t in arc(16)[:-1]]
                    stroke(outline, "ad8456", 1, .7, True)
            else:
                for offset in range(2):
                    x,y = cx+offset*7, min(cy, (a+b)/2-12)-offset*2
                    patch([(x-5,y-3),(x,y+7),(x+5,y-3)], "467455", .84)
        if (index+i)%3 == 0:
            x,y = river[2]
            k = 1.3 if index in (2,3,5) else .8
            patch([(x+20*k*cos(t), y+12*k*sin(t)+3*sin(3*t)) for t in arc(16)[:-1]],
                  "459fbd", .95)
        stroke(river, "459fbd", 4, 1)
        u,v = route[i:i+2]
        path = [(0 if i else 13,u), (25,u+bend*.5), (37,(u+v)/2-bend),
                (49,(u+v)/2), (60,v+5), (65 if i==2 else 80,v)]
        stroke(path, "fff6da", 6.5, 1.4)
        stroke(path, "c93322", 3.8, 1.65)
        if i!=1:
            x,y = path[0 if i==0 else -1]
            disc(x,y,7.5,"b12c1c",1.82)
            disc(x,y,3.8,WHITE,2)
        patch([(0,140),(80,140),(80,162),(0,162)], FABRIC, 2)
        patch([(0,0),(80,0),(80,9),(0,9)], FABRIC, 2)
        if i == 0:
            for r,d,color in [(24,2.1,WHITE),(21.5,2.4,INK),(19,2.7,FABRIC)]:
                disc(34,123,r,color,d,24)
            if index == 1:
                patch([(27,130),(34,135),(37,135),(37,110),(32,110),(32,128),(27,125)], WHITE, 3)
            else:
                lettering(str(index), 16, 25, lambda x,y: p(34+x,123+y,3))
        elif i == 1:
            lettering(name, min(72,10*len(name)), 11, lambda x,y: p(40+x,151+y,2.6))
        else:
            patch([(17,145),(32,158),(43,150),(49,154),(61,145)], WHITE, 2.4)
            for x in (12,24,36,48):
                patch([(x,2),(x+6,2),(x+6,6),(x,6)], WHITE, 2.5)
            patch([(5,20),(26,54),(42,34),(51,42),(70,20)], GRIP, 2.2)
            patch([(15,37),(26,54),(39,38),(28,42),(24,38),(22,42)], WHITE, 2.6)
        start += span


def charts():
    # Depth at each fold, followed by stream and trail crossing heights.
    for index, data in enumerate([
        ("RENCLUSE", (-26,15,-9,24), (72,51,81,34), (32,85,110,72)),
        ("PORTILLON", (11,-32,23,-12), (47,95,54,93), (71,38,86,120)),
        ("CAP DE LLAUSET", (-15,25,-20,18), (97,53,92,44), (65,115,48,81)),
        ("VÉNASQUE", (37,-15,21,-24), (42,87,46,99), (65,117,86,65)),
        ("MAUPAS", (-20,19,-34,19), (87,72,37,105), (32,53,95,62)),
        ("HOSPICE DE FRANCE", (13,-22,27,-25), (83,47,105,75), (64,112,41,108)),
    ],1):
        map_sheet(index,*data)


def gps():
    part("c-gps")
    block("Coque", (0,0,0), (73,145,35), GRIP, 13)
    block("Joint étanche", (0,0,4), (75,143,25), FABRIC, 11)
    block("Façade", (0,0,12), (67,140,21), INK, 10)
    block("Écran", (0,13,22), (54,83,3), "gloss:e1e4bb", 1.2)
    block("Barre", (0,49,24), (54,11,1), "385263")
    for i in range(4):
        block("Signal", (-22+4*i,47+i,24.7), (2.4,2+1.6*i,1), "a1e5ab")
    block("Charge", (17,49,24.7), (12,5,1), WHITE)
    block("Charge", (16,49,25.3), (8,3,1), "4fb875")
    print_on("Bois", [(-26,12),(-10,22),(-4,15),(10,22),(17,42),(-26,42)], 24, "8cbe80")
    print_on("Bois", [(-26,-27),(-26,-19),(6,-13),(26,4),(26,-27)], 24, "9eca89")
    # The display is printed flush. The routes must not protrude in profile.
    print_on("Rivière", [(-26,27),(-12,13),(-2,7),(4,-4),(26,-12),(26,-16),
                         (2,-8),(-4,5),(-13,10),(-26,23)], 24.15, "gloss:36b7da")
    print_on("Route", [(-19,-19),(-1,-6),(-7,6),(12,16),(14,33),(16,33),
                      (14,14),(-3,5),(3,-7),(-17,-21)], 24.33, "gloss:d53522")
    for x,y,r in [(15,32,4),(-18,-20,3.2)]:
        for fraction,d,color in [(1,24.5,"gloss:d53522"),(.47,24.65,WHITE)]:
            print_on("Balise", [(x+fraction*r*cos(t),y+fraction*r*sin(t))
                                for t in arc(12)[:-1]], d, color)
    print_on("Cap", [(-13,-3),(-7,16),(3,-1),(-6,2)], 24.56, INK)
    print_on("Aiguille", [(-9,2),(-7,11),(-2,3),(-6,6)], 24.73, WHITE)
    lettering("GPS", 11.5,4.6,lambda x,y: (x,49+y,24.88))
    for x in (-19,19):
        roundel("Fixation", x,62,21,2.1,2.1,STEEL,8)
        block("Fente", (x,62,23.1), (2.5,.65,.5), INK)
    for x in (4,8,12,16):
        block("Échelle", (x,-23,24.3), (4.1,1.8,.4), WHITE if x%8 else INK)
    line("Œillet", [(23,-65,1),(24,-73,1),(29,-76,1),(35,-74,1),(35,-67,1),
                    (31,-62,1)], 3.2, GRIP, 7)
    line("Dragonne", [(29,-71,3),(30,-73,-6),(36,-79,-3),(47,-69,-4),(57,-43,-8),
                      (58,-28,-10),(56,-21,-11),(53,-18,-11),(50,-18,-10),
                      (47,-20,-9),(45,-24,-8),(44,-43,-5),(43,-65,2),(35,-77,6),
                      (30,-74,8),(29,-71,3)], 1.6, TRIM, 6)
    block("Stoppeur", (45,-67,0), (12,8,14), INK, 3)
    roundel("Molette", 0,-46,22,14,3,STEEL)
    roundel("Valider", 0,-46,25,10,3,GRIP)
    roundel("OK", 0,-46,28,5,1.4,FABRIC)
    for s in SIDES:
        for i in (0,1):
            roundel("Touches", 22*s,-39-14*i,21,5,3,FABRIC if i else GRIP,10)
            block("Symbole", (22*s,-39-14*i,24), (5,1.5,1), WHITE)
        for i in range(5):
            block("Grip", (36*s,14*i-33,1), (5,6,18), GRIP, 2)
    block("Plus", (22,-39,24), (1.5,5,1), WHITE)
    radial("Antenne", [(66,11),(77,11),(99,9),(104,7)], INK, 12, -20)
    radial("Bague", [(78,10.7),(82,10.7)], TRIM, 12, -20)
    radial("Protecteur", [(96,9.5),(101,9.2),(105,7)], STEEL, 12, -20)
    block("Trappe", (0,-9,-18), (53,96,7), GRIP, 3)
    block("Clip", (0,2,-23), (22,66,8), STEEL, 3)


def bezel(x, profile, color, n=20):
    """Turn a radial profile around the viewing axis, including its recessed lip."""
    rings = [[(x+r*cos(a), r*sin(a), z) for a in arc(n)] for z,r in profile]
    return skin("Fût", rings, color)


def lens(x, z, radius, glass, reflection):
    # Glass sits behind the barrel edge. The thin highlights are curved to the
    # convex surface, with a bright sliver of sky reflected near the rim.
    r = radius
    bezel(x, [(z-8,r-.4),(z-7,r+1),(z-1,r+1),(z,r),(z,r-2),(z-1,r-3),(z-5,r-3)], INK, 24)
    bezel(x, [(z-2,r-2.9),(z-3,r-2.9)], STEEL, 24)
    bezel(x, [(z-5,r-2),(z-5,r-5)], GRIP, 24)
    a = r-5
    bezel(x, [(z-5,a),(z-3,.86*a),(z-2,.6*a),(z-1,.25*a),(z-1,0)], glass, 24)
    bezel(x, [(z-4,.92*a),(z-3,.88*a)], reflection, 24)
    for start, end, size in [(1.74,2.77,.16),(4.40,5.51,.06)]:
        def curve(k):
            return [(x+k*a*cos(t), k*a*sin(t), z-1.6-k)
                    for t in (start+j*(end-start)/8 for j in range(9))]
        skin("Reflet", [curve(.79),curve(.79-size)], reflection)
    print_on("Éclat", [(x+a*dx,a*dy) for dx,dy in [(-.30,.52),(-.19,.54),(-.28,.31),(-.42,.27)]],
             z-1.16, "gloss:e0f6ff")


def neckstrap():
    # A woven sling runs through the two outer lugs and hangs under the bridge.
    path = [(-68,-1,-21),(-73,-6,-20),(-75,-24,-14),(-68,-41,-3),(-48,-53,17),
            (-26,-58,30),(0,-61,32),(24,-58,27),(49,-52,17),(68,-41,-1),
            (75,-25,-14),(73,-6,-20),(68,-1,-21)]
    left, right = [], []
    for i,(x,y,z) in enumerate(path):
        w = min(9,4+min(i,len(path)-1-i))
        tilt = min(i/3,1,(len(path)-1-i)/3)*1.28
        left.append((x,y+w*sin(tilt),z-w*cos(tilt)))
        right.append((x,y-w*sin(tilt),z+w*cos(tilt)))
    skin("Sangle", [left,right], "50625c")
    line("Galon", left, 1, SHADE)
    line("Galon", right, 1, TRIM)
    line("Couture", [(x,y+4,z+1) for x,y,z in right[3:-3]], .7, SHADE)
    for x in (-73,73):
        block("Passant", (x,-15,-17), (6,7,17), INK, 1.5)


def optics():
    # Eyepieces and the knurled focus shaft fit all three chassis.
    part("c-optic")
    for s in SIDES:
        x = 33*s
        roundel("Oculaire", x,0,-57,16,27, GRIP,20)
        bezel(x, [(-42,17),(-44,18),(-56,18),(-59,17),(-59,12),(-57,11)], INK)
        bezel(x, [(-43,18.3),(-45,18.3)], TRIM)
        roundel("Verre", x,0,-60,11,2, "gloss:165f88")
        roundel("Reflet", x-3,3,-60.6,2.3,1, "a6e3ef",8)
    roundel("Axe", 0,0,-32,9,47,GRIP)
    roundel("Molette", 0,0,-37,13,16,INK)
    roundel("Jonc", 0,0,-35,13.4,2,TRIM)
    for t in arc(16)[:-1]:
        roundel("Moletage", 13*cos(t),13*sin(t),-31,.9,9,STEEL,4)
    roundel("Bague", 0,0,-38,10,2,STEEL)
    roundel("Pastille", 0,0,-39,7,2,GRIP)

    for power, x0, radius, depth, glass, sky in [
        (4,33,18,30,"gloss:174980","gloss:55d0e7"),
        (8,33,27,64,"gloss:163b50","gloss:60cfad"),
        (12,50,33,91,"gloss:39357f","gloss:84abfb"),
    ]:
        part("c-lens"+str(power))
        if power == 4:
            # Compact theatre-style folding bridge with a gap between the hinges.
            for z in (-17,9):
                block("Traverse", (0,0,z), (54,13,10), STEEL, 3)
                for x in (-16,16):
                    roundel("Charnière", x,0,z-8,8,16,INK,12)
                    roundel("Vis", x,0,z+8,4,1.2,TRIM,10)
            front = 15
        elif power == 8:
            block("Pont", (0,0,-8), (75,25,48), FABRIC, 9)
            block("Caoutchouc", (0,11,-7), (39,6,36), GRIP, 3)
            neckstrap()
            front = 16
        else:
            # Offset Porro prisms have wide objectives and a metal tripod socket.
            block("Pont", (0,0,-7), (82,27,45), GRIP, 9)
            line("Embase", [(0,-9,3),(0,-26,3)], 12, STEEL, 14)
            line("Pas de vis", [(0,-27,3),(0,-25,3)], 7, INK, 12)
            front = 18
        if power == 4:
            roundel("Pivot", 0,0,front-6,11.5,7,TRIM)
            roundel("Écusson", 0,0,front,10,2,INK)
            lettering("4", 7,10,lambda a,b: (a,b,front+2.6))
        else:
            roundel("Pivot", 0,0,front-6,9,7,STEEL)
            roundel("Cache", 0,0,front,6,2,INK)
            y = 28 if power == 12 else 15
            if power == 12:
                block("Capot", (0,20,-5), (32,16,27), GRIP, 4)
            block("Écusson", (0,y,-5), (28,4,22), INK, 1.6)
            lettering(str(power)+"×", 21 if power==12 else 16, 11, lambda a,b: (a,y+2.4,-5-b))
        for s in SIDES:
            x = x0*s
            if power == 4:
                block("Poignée", (x,0,-8), (38,39,62), FABRIC, 10)
                block("Gomme", (x,15,-9), (34,12,44), SHADE, 5)
                for j in (-19,-12,-5,2):
                    line("Grip", [(x+s*u,y,j) for u,y in [(-10,21),(11,21),(16,19),
                                                          (19,13),(19,1)]], 1, LIGHT)
                roundel("Fût", x,0,11,18,15,TRIM,20)
            elif power == 8:
                roundel("Fût", x,0,-39,22,59,FABRIC,24)
                bezel(x, [(-22,22),(-19,23.5),(9,23.5),(12,22)], SHADE)
                for z in (-15,-10,-5,0,5):
                    line("Nervure", [(x+s*23.5*cos(a),23.5*sin(a),z) for a in
                                      (-1.6,-1.2,-.8,-.4,0,.4,.8,1.2,1.6)], .8, GRIP)
                bezel(x, [(17,22.4),(21,22.4),(21,22)], TRIM)
                line("Patte", [(x+s*a,0,z) for a,z in [(18,-29),(34,-29),(37,-26),
                                                       (37,-16),(34,-13),(18,-13)]], 2.5, INK)
                bezel(x, [(20,22),(46,27),(59,27)], FABRIC)
            else:
                block("Prisme", (s*42,0,-7), (58,56,61), FABRIC, 11)
                block("Couvercle", (s*42,0,-32), (55,54,18), SHADE, 8)
                for j in range(5):
                    line("Rainure", [(s*u,y,j*6-18) for u,y in [(46,28),(61,28),(68,25),
                                                               (71,18),(71,9)]], 1.5, INK)
                line("Patte", [(s*a,0,z) for a,z in [(66,-26),(75,-26),(79,-20),
                                                      (79,-9),(75,-4),(66,-4)]], 2.6, STEEL)
                roundel("Collier", x,0,18,27,12,INK,20)
                bezel(x, [(25,25),(29,27),(34,27),(51,33),(85,33)], FABRIC)
                for z in (53,59,65):
                    bezel(x, [(z,33.5),(z+2,33.5)], SHADE)
                bezel(x, [(71,33.4),(76,33.4)], TRIM)
            lens(x,depth,radius,glass,sky)


def build():
    for light in (False,True):
        tarp(light)
    for model in (shelter, high_tent, bedding, rations, stove, gas, fire, lantern,
                  batteries, charts, gps, optics):
        model()
    items = {}

    def add(key, groups, fabric, accent, angle=(.44,.28), scale=(1,1,1)):
        items[key] = {"parts": ["c-"+g for g in groups.split()],
                      "angle": list(angle), "scale": list(scale),
                      "tints": {"fabric": "#"+fabric, "accent": "#"+accent}}

    add("tente-trek", "tent", "df6722", "ffbc34", (.70,.30))
    add("tente-altitude", "snow", "2478a1", "ffbd30", (.64,.24))
    add("tarp-rando", "tarp", "498467", "cfdf52", (.62,.38))
    add("tarp-leger", "lean", "df7630", "ffd148", (.82,.22), (.87,.94,.9))
    add("duvet-ete", "bag", "2ca8b3", "f7ce49", (.44,.59), (.93,1,.75))
    add("duvet-montagne", "bag bag-warm", "df5726", "feb140", (.42,.58))
    add("matelas-mousse", "foam", "6faa4d", "f9af22", (.87,.35))
    add("matelas-isolant", "air", "156eaa", "58c2d1", (.45,.91))
    add("ration-soupe", "pouch soup", "db7737", "a43a2c", (.33,.17), (1,.94,1))
    add("ration-cafe", "pouch coffee", "288486", "653324", (.33,.17))
    add("ration-risotto", "pouch rice", "418152", "bb5724", (.33,.17), (1.06,1.02,1.15))
    add("rechaud-trek", "stove rest4", "e45629", "fe9937", (.58,.44))
    add("rechaud-compact", "stove rest3", "277c96", "60bdc0", (.30,.54), (.88,.78,.88))
    add("gaz-100", "gas 100", "238ab1", "e7d142", (.22,.36), (.93,.79,.93))
    add("gaz-230", "gas 230", "dc462e", "f9c742", (.22,.34), (1,1.13,1))
    add("allumettes", "matches", "ba4729", "faab3d", (.54,.45))
    add("briquet", "lighter", "328ba2", "f55621", (.46,.30))
    add("lanterne-poche", "lamp hook", "1a9d8e", "d2e971", (.36,.29), (.85,.83,.85))
    add("lanterne-camp", "lamp cage", "b33325", "ffc753", (.37,.28))
    add("piles-aaa", "aaa", "e99f40", "42bdbf")
    add("batterie-endurance", "power clip", "265d83", "f8c024", (.46,.40))
    add("batterie-sprint", "power", "dc5936", "fbda55", (.41,.41), (.86,.66,.72))
    add("gps-randonnee", "gps", "ef912c", "ffc442", (.37,.26))
    add("jumelles-4", "optic lens4", "2f90ac", "83d9e3", (.44,.54), (.83,.83,.79))
    add("jumelles-8", "optic lens8", "548064", "e4b85c", (.42,.49))
    add("jumelles-12", "optic lens12", "364d76", "efaf36", (.52,.50), (1.03,1.03,1.06))
    for i, color in enumerate(("ac3b30","296b94","287d55","7959a2","bf6b1a","137778"), 1):
        yaw, pitch = [(-.17,.23),(.10,.29),(-.17,.18),(.11,.28),(-.19,.33),(.14,.20)][i-1]
        add(f"carte-{i}", f"sheet{i} map{i}", color, color, (yaw,pitch))
    return items
