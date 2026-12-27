"""Freestanding kit for Adventure. Reuse the runner's pattern pieces in mm."""

from math import cos, sin, tau

import studio_head
import studio_footwear
from studio_mesh import box, part
from studio_runner import BOTH, EDGE, INK, IVORY, bead, cloth, cord, form, jacket, mm, panels, shorts

CLOTH, SHADE, LIGHT, TRIM = "fabric:808080", "fabric:535353", "fabric:ababab", "accent:808080"


def block(name, pos, size, dye, edge=0):
    return box(name, mm(pos), mm(size), dye, edge*.001)


def loop(name, x, y, z, rx, rz, r, color):
    cord(name, [(x+rx*sin(tau*i/28), y, z+rz*cos(tau*i/28)) for i in range(29)], r, color)


def chest_mark():
    """Two offset peaks on the curved chest, clear of the main zip."""
    for path in [[(-124, 1320, 100), (-104, 1345, 107), (-95, 1335, 112)],
                 [(-106, 1320, 109), (-84, 1340, 115), (-68, 1320, 121)]]:
        cord("Écusson", path, [3,4.7,3], IVORY)


def sleeves(short=False, insulated=False):
    for side in BOTH:
        rows = [(980, 297, 39, 31), (1006, 292, 46, 26), (1040, 286, 47, 19),
                (1096, 278, 51, 10), (1163, 265, 55, 1), (1192, 258, 52, -2),
                (1215, 253, 57, -6), (1260, 240, 56, -5), (1330, 220, 65, -4),
                (1371, 202, 71, -5), (1407, 182, 65, -4), (1435, 163, 47, -5),
                (1448, 151, 18, -5)]
        if short:
            rows = rows[7:]
        if insulated:
            for (y, x, w, z), (h, u, v, d) in zip(rows, rows[1:]):
                form("Compartiment", [(y-3, w, w, side*x, z),
                                      (y*.78+h*.22, w+7, w+8, side*(x*.78+u*.22), z),
                                      ((y+h)/2, (w+v)/2+9, (w+v)/2+10, side*(x+u)/2, (z+d)/2),
                                      (y*.22+h*.78, v+7, v+8, side*(x*.22+u*.78), d),
                                      (h+3, v, v, side*u, d)], CLOTH, 20)
        else:
            cloth("Manche", [(y, w, w+5, side*x, z, 2 if y > 1300 else 4)
                             for y, x, w, z in rows], CLOTH, 18, seed=side, smooth=True)
        y, x, w, z = rows[0]
        form("Poignet", [(y-12, w, w+5, side*x, z), (y+8, w+3, w+7, side*x, z)], SHADE)
        loop("Bordure", side*x, y-4, z, w+2, w+6, 2, TRIM)
        if not short:
            form("Manchon", [(y-22, w-4, w, side*x, z), (y-7, w, w+4, side*x, z)], INK, 24)
            cord("Liseré de manche", [(side*(u+v*.78), h, d+v*.65+4)
                                      for h,u,v,d in rows[:9]], 2, SHADE)
        cord("Raglan", [(side*97, 1438, 56), (side*134, 1395, 83),
                        (side*157, 1341, 81), (side*163, 1298, 67)], 2.3, SHADE)


def upper():
    jacket(trim=TRIM, smooth=True, pockets=())
    sleeves()
    chest_mark()
    for s in BOTH:
        cord("Bord franc", [(s*9,y,z) for y,z in [(1010,118),(1089,117),(1138,113),
             (1202,120),(1259,126),(1330,125),(1388,104),(1426,96),(1455,102)]], 2.3, SHADE)
        cord("Panneau latéral", [(s*x,y,z) for x,y,z in [(147,1021,71),(143,1089,71),
             (137,1138,68),(151,1202,68),(163,1260,74),(158,1301,75)]], 2.6, SHADE)
        bead("Œillet de capuche", (s*54,1450,91), (7,7,5), "metal:454e56")
        cord("Coulisse", [(s*54,1450,96),(s*58,1422,103),(s*73,1389,106)], 2.5, INK)
        cord("Arrêt", [(s*73,1389,106),(s*76,1379,107)], 4.4, TRIM)
        # Keep the shoulder seam and rear yoke visible from behind.
        cord("Découpe dos", [(s*162,1300,-76),(s*128,1314,-102),(s*73,1319,-124),
                            (0,1320,-132)], 4.2, SHADE)
    form("Capuche repliée", [(1292,21,11,0,-134),(1318,81,25,0,-136),
         (1373,113,44,0,-111),(1420,110,52,0,-101),(1472,83,44,0,-79)], CLOTH, 24)
    cord("Pli de capuche", [(0,1293,-144),(0,1319,-163),(0,1373,-158),
                           (0,1420,-157),(0,1476,-123)], 2, SHADE)
    form("Doublure", [(1446, 75, 79), (1460, 84, 79)], INK, 24)
    cord("Poche poitrine", [(104, 1273, 111), (104, 1330, 109), (104, 1363, 96)], 4, INK)
    cord("Tirette", [(104, 1359, 99), (110, 1331, 116)], 3.5, TRIM)
    for s in BOTH:
        part("left" if s > 0 else "right")
        cord("Fermeture", [(s*142, 1054, 80), (s*127, 1090, 83), (s*104, 1145, 94)], 5, SHADE)
        cord("Passepoil", [(s*142, 1054, 84), (s*127, 1090, 87), (s*104, 1145, 98)], 2.4, TRIM)
        cord("Tirette", [(s*104, 1145, 101), (s*100, 1117, 106)], 3.3, TRIM)
    part("shell-vents")
    for s in BOTH:
        for i in range(3):
            cord("Aération", [(s*253, 1330-11*i, 56), (s*266, 1342-11*i, 44)], 3, TRIM)
    part("rain")
    for s in BOTH:
        cord("Bande étanche", [(s*86, 1455, 76), (s*147, 1425, 60), (s*207, 1380, 71),
                               (s*239, 1320, 68), (s*265, 1260, 53), (s*286, 1218, 41)], 6, TRIM)
        cord("Poignet étanche", [(s*255, 1002, 57), (s*286, 1003, 83),
                                 (s*319, 1009, 69)], 6, INK)
        block("Patte", (s*303, 1005, 80), (26, 13, 6), TRIM, 2)
    cord("Réflecteur dorsal", [(-132, 1332, -105), (0, 1341, -130),
                               (132, 1332, -105)], 4, IVORY)
    part("jersey")
    cloth("Maillot", [(1004, 176, 113, 0, -2, 1), (1026, 178, 113, 0, -2, 4),
                      (1092, 163, 107, 0, 0, 4), (1163, 163, 102, 0, -3, 4),
                      (1230, 177, 115, 0, 0, 2), (1310, 190, 122, 0, 0, 1),
                      (1383, 193, 103, 0, 0, 1), (1435, 166, 83, 0, -1, 1),
                      (1452, 118, 71, 0, -2, 0), (1459, 83, 68, 0, -2, 0)], CLOTH, 32, smooth=True)
    form("Col", [(1447, 98, 79), (1465, 89, 73)], SHADE, 28)
    form("Intérieur", [(1464, 82, 66), (1467, 82, 66)], INK, 28)
    loop("Ourlet", 0, 1007, -2, 176, 113, 3.2, SHADE)
    for s in BOTH:
        cord("Couture", [(s*x, y, z) for x, y, z in
                         [(148, 1010, 67), (130, 1100, 72), (134, 1200, 74),
                          (163, 1290, 69)]], 2.8, SHADE)
    cord("Écusson", [(69, 1346, 110), (84, 1361, 100), (95, 1346, 103),
                     (103, 1356, 96), (118, 1346, 92)], 3.2, IVORY)
    part("short-arm")
    sleeves(short=True)
    part("long-arm")
    sleeves()
    part("loft")
    for i, (w, d) in enumerate([(180, 118), (178, 115), (176, 115), (186, 121),
                                 (192, 125), (196, 128), (195, 115), (166, 91)]):
        y = 1004 + i*55
        form("Matelassage", [(y-2, w-10, d-11), (y+8, w+1, d),
                             (y+27, w+6, d+4), (y+45, w+2, d), (y+58, w-9, d-11)],
             CLOTH, 28, .84)
    sleeves(insulated=True)
    for s in BOTH:
        for j in range(2):
            cord("Bande de manche", [(s*192,1374+9*j,76),(s*228,1373+9*j,69),
                                    (s*262,1371+9*j,45)], 3, IVORY)
    part("collar")
    form("Col montant", [(1434, 110, 90), (1453, 105, 91), (1506, 99, 88)], SHADE, 28)
    form("Encolure", [(1504, 87, 79), (1508, 87, 79)], INK, 28)
    loop("Liseré", 0, 1505, 0, 98, 87, 3, LIGHT)
    part("half-zip")
    zip_path = [(0, 1259, 123), (0, 1310, 127), (0, 1383, 109), (0, 1437, 94), (0, 1505, 91)]
    cord("Demi-zip", zip_path, 7, INK)
    cord("Glissière", [(x, y, z+5) for x, y, z in zip_path], 3, TRIM)
    block("Tirette", (0, 1484, 103), (11, 34, 8), IVORY, 2)
    part("zip")
    cord("Zip", [(0, 1003, 122), (0, 1143, 121), (0, 1298, 135),
                 (0, 1370, 135), (0, 1430, 98), (0, 1504, 92)], 7, INK)
    block("Tirette", (0, 1484, 103), (10, 34, 7), TRIM, 2)
    for s in BOTH:
        cord("Poche", [(s*135, 1050, 90), (s*106, 1151, 105)], 5, SHADE)
        cord("Tirette", [(s*106, 1151, 109), (s*107, 1128, 116)], 3, TRIM)


def trousers():
    shorts(standalone=True)
    for h in (989,1000,1009):
        loop("Ceinture côtelée", 0,h,-3,183-(h-989)*.35,121-(h-989)*.36,1.9, EDGE)
    for s in BOTH:
        cord("Boucle", [(s*4,991,121),(s*27,1002,116),(s*42,995,115),
                        (s*34,985,117),(s*3,992,122)], 2, IVORY)
        cord("Passepoil extérieur", [(s*170,968,53),(s*191,919,39),(s*194,866,43),
                                     (s*207,816,38),(s*209,756,39)], 3, "shorts:214f45")
        for j in range(3):
            cord("Marquage", [(s*188,822+j*9,72),(s*198,824+j*9,50)], 2, IVORY)
    part("thigh")
    for s in BOTH:
        opening = [(s*80, 853, 117), (s*112, 851, 111), (s*146, 844, 96), (s*183, 840, 68)]
        cord("Ouverture", opening, 5, INK)
        cord("Liseré", [(x, y+5, z) for x, y, z in opening], 3, "shorts:569980")
        cord("Couture de poche", [opening[0], (s*81, 771, 111), (s*130, 763, 112),
                                  (s*181, 769, 89), (s*183, 810, 77), opening[-1]], 2, "shorts:214f45")
    part("back")
    cord("Poche arrière", [(-89, 918, -120), (0, 920, -135), (89, 918, -120)], 6, INK)
    cord("Tirette", [(-78, 918, -126), (-68, 895, -136)], 4, TRIM)
    part("liner")
    for s in BOTH:
        form("Jambe", [(643, 78, 88, 106*s, -6), (717, 92, 102, 106*s, -4),
                       (744, 89, 99, 105*s, -4)], INK, 20)
        loop("Bande", s*106, 658, -6, 81, 92, 3, TRIM)


def lighting():
    studio_head.lamp()
    for y in (23, 45):
        cord("Ruban", [(120*sin(a), 1630+y+31*cos(a), 139*cos(a)-7)
                        for a in [tau*i/48 for i in range(49)]], 3, CLOTH)
    for s in BOTH:
        block("Fixation", (s*37, 1705, 168), (11, 45, 9), CLOTH, 4)
    part("battery")
    block("Accu", (0, 1637, -152), (105, 51, 41), INK, 9)
    block("Clip", (0, 1637, -173), (54, 41, 8), CLOTH, 3)
    for s in BOTH:
        bead("Feu rouge", (s*36, 1706, 174), (5, 5, 4), "ff531a")


def watch():
    part("dial")
    steel, titanium, amber = "metal:97a5ae", "metal:455768", "gloss:ff7523"

    def strap(x, a, r):
        return x, (39+r)*sin(a), (34+r)*cos(a)-36

    rings = []
    for x, r in [(-11,1),(-12,0),(-12,-2),(12,-2),(12,0),(11,1),(-11,1)]:
        rings.append([strap(x,tau*i/64,r) for i in range(64)])
    panels("Bracelet", rings, EDGE, cap=False)
    for s in BOTH:
        cord("Nervure", [strap(9*s,tau*i/64,1) for i in range(65)], .82, INK)
        for i in range(6,16):
            a = s*tau*i/40
            cord("Cannelure", [strap(k,a,1) for k in (-8.5,8.5)], .68, "46596a")
            cord("Encoche", [strap(k,a+.076,1) for k in (-4.2,4.2)], 1.65, "07101a", 9)
        block("Attache", (0, s*26, -6), (27, 11, 13), INK, 3.5)
        for k in BOTH:
            block("Corne", (k*14, s*22, -2), (6, 14, 14), titanium, 2.4)
        cord("Barrette", [(-18,s*24,-2),(18,s*24,-2)], 1.8, steel, 10)
        block("Liseré", (0, s*27, .7), (20, 1.3, 1.2), amber, .4)
    block("Boucle", (0,0,-71), (28,15,7), titanium, 2)
    block("Passant", (0,0,-74), (23,9,3), INK, 1)
    block("Ardillon", (0,0,-76), (3,12,2), steel, .6)
    for a,b,r,dye in [(-10,1,25,INK),(-8,-5,25.6,titanium),(-1,4,25.6,steel),
                      (3,8,24.8,titanium),(7,8.3,22,INK),(7,8.6,19.5,amber),
                      (8,8.9,19,"gloss:073348")]:
        cord("Cadran", [(0,0,a),(0,0,b)], r, dye, 48)
    for i in range(6):
        a = tau*i/6+tau/12
        x,y = 22*sin(a),22*cos(a)
        cord("Vis", [(x,y,7.8),(x,y,8.7)], 1.4, steel, 8)
        cord("Fente", [(x-.52,y-.52,8.75),(x+.52,y+.52,8.75)], .27, INK, 4)
    for i in range(24):
        a = tau*i/24
        cord("Index", [(r*sin(a), r*cos(a), 9.3) for r in (16 if i%2 else 14, 17)],
             .52, amber if i%6 == 0 else IVORY, 5)
    cord("Altitude", [(-8,-6,9.3),(-4,-2,9.3),(-1,-5,9.3),(2,0,9.3),
                      (7,-6,9.3)], .65, "45babc")
    for i in range(4):
        block("Charge", (-4.5+3*i,-10,9.5), (2,1.3,.36), "a3f77e" if i < 3 else EDGE)
    cord("Aiguilles", [(-9, 5, 10), (0, 0, 10), (8, 12, 10)], 1.15, IVORY)
    cord("Secondes", [(-2, 4, 11), (6, -12, 11)], .55, "ff982f")
    bead("Pivot", (0, 0, 11), (1.7, 1.7, 1.1), "ff982f")
    for s in BOTH:
        for y in (-10,10):
            cord("Bouton", [(s*21,y,0),(s*26,y,0)], 3.7, INK, 12)
            cord("Poussoir", [(s*26,y,0),(s*27,y,0)], 3.2, amber if y>0 else steel, 12)


def build():
    upper()
    trousers()
    studio_footwear.build()
    lighting()
    watch()
    recipes = {}

    def add(ids, layers, angle=(.34, .15), **options):
        for key in ids.split():
            recipes[key] = dict(parts=layers.split(), angle=angle, **options)

    add("kiprun-run-100-vent-h patagonia-houdini-homme", "jacket")
    add("kiprun-coupe-vent-trail-f", "jacket right")
    add("arcteryx-beta-sl-jacket-homme", "jacket shell-vents left right",
        tints={"fabric":"e74327", "accent":"ffc443"})
    add("kiprun-run-900-wind-h", "jacket shell-vents right")
    add("kiprun-run-900-pluie-h kiprun-run-rain-900-f", "jacket shell-vents rain left right")
    add("patagonia-nano-puff-jacket-homme arcteryx-atom-hoody-homme forclaz-mt100-synthetique-h",
        "loft collar zip")
    add("patagonia-r1-air-crew-homme icebreaker-merino-200-oasis-ls-crew-homme-m "
        "kiprun-run-900-merino-h", "jersey long-arm")
    add("quechua-mh100-zip-h quechua-mh100-demi-zip-h", "jersey long-arm collar half-zip")
    add("kiprun-trail-run-500-h kiprun-run-900-longue-distance-h kiprun-run-100-t-shirt-h",
        "jersey short-arm")
    add("short-trail", "shorts thigh", tints={"shorts": "397761"})
    add("short-double", "shorts liner thigh back")
    add("short-thermique", "shorts liner back", tints={"accent": "ef8a55"})
    add("salomon-s-lab-pulsar-4", "outsole upper ridge speed", (1.19, .32), scale=(.92, .91, 1))
    add("salomon-speedcross-6", "outsole upper armour speed", (1.13, .26))
    add("chaussures-roche", "outsole upper armour bow", (1.21, .29))
    add("chaussures-sentier", "outsole upper ridge bow", (1.04, .31), tints={"laces": "eaff50"})
    add("bottes-alpines", "outsole upper armour speed ankle", (1.02, .34))
    add("chaussons-escalade", "slipper", (1.17, .38))
    add("frontale-compacte frontale-sprint", "lamp", (.69, .41))
    add("frontale-endurance", "lamp battery", (.69, .41))
    add("montre-gps", "dial", (.53, .43))
    return recipes
