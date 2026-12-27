"""Upper floors for the two inns, in metres in the reference frame of huts.py.

The landing height follows the Hospice plan. The straight flight, room access
and example rooms are interpretations for the game, not surveyed floor plans.
"""

from math import atan2, cos, hypot, pi, sin


LEVEL = 2.90
CEILING = LEVEL + 3.35
STAIR_START, STAIR_END = 1.60, 6.00
STAIR_RUN = STAIR_END - STAIR_START


def upstairs(style, box, cylinder, dorm):
    hospice = style == 0
    trim = 'wood' if hospice else 'beam'
    fabric = '#cd8336' if hospice else '#343846'
    board = '#27544c' if hospice else '#21404f'
    floor = 'tiles' if hospice else 'wood'
    roof = 'cream' if hospice else 'wood'

    def sign(x, y, z, facing, left=False):
        # Beds on the way up, cutlery for the dining room on the way down.
        def mark(dy, dz, w, h, angle=0):
            box('Pictogramme', (x+facing*.047, y+facing*dy, z+dz), (.012, w, h),
                'cream', (angle*facing, 0, 0))

        box('Panneau', (x, y, z), (.08, .85, .36), board)
        if facing < 0:
            mark(.145, -.027, .388, .061)
            mark(.24, .03, .14, .048)
            mark(.35, .033, .031, .172)
            for end in (-.055, .35):
                mark(end, -.074, .031, .073)
        else:
            for dy in (-.051, 0, .051):
                mark(.066+dy, .078, .019, .089)
            mark(.066, .028, .121, .021)
            mark(.066, -.046, .033, .146)
            mark(.226, .049, .066, .133)
            mark(.243, -.068, .031, .103)
        for side in (-1, 1):
            if left:
                mark(-.241, side*.053, .159, .044, side*pi/4)
            else:
                mark(-.241+side*.053, 0, .159, .044, side*facing*pi/4)

    # The walking surface interpolates the 17 treads in the viewer. Keep the
    # handrails on the same gradient and leave a continuous head clearance.
    tilt = -atan2(LEVEL, STAIR_RUN)
    length = hypot(STAIR_RUN, LEVEL)
    box('Sous-face', (3.8, -2.80, 3.41+LEVEL/2), (length+.16, 2.42, .12),
        roof, (0, tilt, 0))
    box('Cage', (3.8, -1.60, CEILING/2), (4.4, .11, CEILING), 'cream')
    box('Cage haute', (3.8, -4.06, 3.35+LEVEL/2), (4.4, .12, LEVEL), 'cream')
    box('Linteau bas', (1.60, -2.80, 3.25), (.16, 2.4, .30), 'beam')
    box('Linteau haut', (6, -2.80, 6.12), (.16, 2.4, .28), 'beam')
    for x, z, facing in ((1.60, 2.75, -1), (6.00, 5.65, 1)):
        sign(x, -2.8, z, facing)
        for y in (-3.10, -2.50):
            cylinder('Suspente', (x, y, z+.27), .012, .22, 'iron', sides=6)

    count = 17
    depth, height = STAIR_RUN/count, LEVEL/count
    for i in range(count):
        x = STAIR_START + (i+.5)*depth
        z = (i+1)*height
        box('Marche', (x, -2.8, z/2), (depth, 2.4, z), 'taupe' if hospice else 'wood')
        box('Nez de marche', (x-depth/2+.011, -2.8, z-.016), (.038, 2.36, .032), trim)
        for side in (-1, 1):
            y = -2.80 + side
            box('Antidérapant', (x-depth/2+.061, y, z+.002), (.041, .20, .004), 'brass')
            if i % 4 == 0:
                box('Potelet', (x, y, z+.43), (.061, .061, .87), 'iron')
                box('Pied de rampe', (x, y, z+.018), (.118, .118, .036), 'iron')
    for y in (-3.80, -1.80):
        for z, w, h, mat in ((.93, .085, .072, trim), (.55, .023, .023, 'iron')):
            box('Rampe', (3.8, y, z+LEVEL/2), (length+.18, w, h), mat, (0, tilt, 0))
    for i in (0, 1, 2):
        x = 2.22+1.58*i
        z = (x-STAIR_START)*LEVEL/STAIR_RUN
        box('Applique', (x, -1.71, z+1.82), (.23, .114, .28), 'iron')
        box('Diffuseur', (x, -1.78, z+1.82), (.198, .054, .208), 'lamp')

    # Landing, open doorway and room shell. The upper and lower areas do
    # not overlap in XY, so tapping a floor point has a unique elevation.
    box('Sol étage', (9.5, 0, LEVEL-.07), (7, 8, .14), floor)
    box('Plafond étage', (9.5, 0, CEILING+.075), (7.12, 8.16, .15), roof)
    box('Palier', (6.06, 1.2, 4.8), (.12, 5.6, 2.9), 'cream')
    box('Pignon', (13.06, 0, 4.575), (.12, 8, 3.35), 'cream')
    for side in (-1, 1):
        box('Façade haute', (9.5, side*4.06, 4.575), (7.2, .12, 3.35), 'cream')
        box('Plinthe', (9.5, side*3.976, 2.96), (7, .047, .12), trim)
    for y0, y1 in ((-4, -2.4), (-.55, 4)):
        box('Refend', (8, (y0+y1)/2, 4.575), (.12, y1-y0, 3.35), 'cream')
    box('Imposte', (8, -1.475, 5.74), (.12, 1.85, 1.02), 'cream')
    for y in (-2.44, -.51):
        box('Huisserie', (8, y, 4.07), (.21, .12, 2.34), trim)
    box('Traverse', (8, -1.475, 5.244), (.22, 2.05, .14), trim)
    sign(7.90, -3.18, 4.52, -1, left=True)
    door = '#daa637' if hospice else 'wood'
    box('Porte coulissante', (7.889, .528, 4.025), (.072, 1.827, 2.25), door)
    box('Rail', (7.875, .14, 5.223), (.089, 2.87, .074), 'iron')
    box('Poignée', (7.822, -.227, 3.93), (.035, .031, .297), 'brass')
    box('Consignes', (7.847, .463, 4.354), (.009, .235, .311), 'cream')
    for i in range(6):
        box('Ligne', (7.839, .463, 4.463-.04*i), (.008, .182, .015),
            'red' if i == 0 else board)
    for x in (7.0, 9.40, 11.84):
        box('Applique plafond', (x, .36, 6.19), (.69, .245, .12), trim)
        box('Verre opalin', (x, .36, 6.12), (.59, .183, .033), 'lamp')
    for x in (6.997, 10.51):
        # Woven stripes at the two ends of each runner.
        w = 1.44 if x < 8 else 3.72
        box('Tapis', (x, .68, 2.906), (w, 3.16, .012), board)
        for side in (-1, 1):
            for d, h in ((1.366, .021), (1.295, .048), (1.217, .021)):
                box('Liseré', (x, .68+side*d, 2.914), (w, h, .005), '#d9c399')

    # Two deep window recesses, overlooking the panorama of the hut.
    for x, y, rotation in ((7, 3.90, 0), (12.90, .14, -pi/2)):
        def part(name, u, v, z, size, material):
            box(name, (x+u*cos(rotation)-v*sin(rotation), y+u*sin(rotation)+v*cos(rotation), z),
                size, material, (0, 0, rotation))

        part('Embrasure', 0, 0, 4.64, (1.49, .177, 1.84), trim)
        part('Vitrage', 0, -.10, 4.64, (1.28, .024, 1.66), 'glass')
        for s in (-1, 0, 1):
            part('Petit bois', s*.629, -.127, 4.64, (.046, .047, 1.70), trim)
        part('Croisillon', 0, -.128, 4.94, (1.31, .052, .041), trim)
        part('Appui', 0, -.067, 3.716, (1.58, .34, .086), 'wood')
        if not hospice and rotation:
            for i in range(10):
                part('Radiateur', (i-4.5)*.094, -.033, 3.32, (.081, .134, .579), '#e4dac5')
    box('Coffre', (7, 3.75, 3.10), (1.67, .47, .40), trim)
    box('Assise', (7, 3.73, 3.35), (1.71, .49, .10), fabric)
    for i in range(2):
        x = 8.68+i*.962
        box('Armoire', (x, 3.732, 3.92), (.946, .5, 2.04), trim)
        box('Couronnement', (x, 3.717, 4.96), (.96, .552, .078), 'wood')
        for s in (-1, 1):
            box('Vantail', (x+s*.22, 3.462, 3.939), (.421, .05, 1.83), 'wood')
            cylinder('Bouton', (x+s*.069, 3.421, 3.938), .028, .05, 'brass', (pi/2, 0, 0), 8)

    if hospice:
        box('Alcôve', (10.51, -3.985, 4.575), (4.85, .018, 3.35), '#adc1ab')
        for x in (9.32, 11.39):
            box('Liseuse', (x, -3.86, 5.39), (.612, .189, .119), 'iron')
            box('Verre opalin', (x, -3.76, 5.38), (.553, .039, .077), 'lamp')
            for side in (-1, 1):
                a = x+.23+side*.226
                cylinder('Crochet', (a, -2.823, 4.878), .007, .145, 'brass', sides=6)
                for j in (-1, 1):
                    box('Cintre', (a+j*.09, -2.812, 4.765), (.21, .02, .025), 'wood', (0, j*.45, 0))
                box('Tringle', (a, -2.812, 4.725), (.36, .02, .019), 'wood')
    else:
        # Rafters under the slanting timber ceiling and the two roof lights.
        for s in (-1, 1):
            slope = (-s*pi/4, 0, 0)
            box('Rampant', (10.5, s*3.46, 5.77), (4.89, 1.65, .14), 'wood', slope)
            for x in (8.19, 10.41, 12.77):
                box('Chevron', (x, s*3.33, 5.64), (.157, 1.91, .21), 'beam', slope)
                if s == 1:
                    box('Poutre', (x, 0, 6.164), (.157, 5.62, .173), 'beam')
            for x in (9.32, 11.39):
                box('Dormant', (x, s*3.37, 5.68), (.889, 1.06, .092), 'beam', slope)
                box('Fenêtre de toit', (x, s*3.318, 5.628), (.748, .92, .029), 'glass', slope)
                box('Traverse', (x, s*3.29, 5.60), (.758, .051, .053), 'wood', slope)

    dorm(style)
    # A facing pair of beds opposite the player's berth.
    for side in (-1, 1):
        for y in (2.88, 3.87):
            box('Montant', (11.64+side*.97, y, 4.01), (.085, .084, 2.22), trim)
        box('Échelle', (12.33+side*.18, 2.77, 3.84), (.05, .06, 1.88), 'wood')
    for i in range(6):
        box('Échelon', (12.33, 2.77, 3.08+i*.285), (.357, .068, .043), 'wood')
    box('Garde-corps', (11.4, 2.875, 4.91), (1.437, .065, .139), 'pine')
    for z in (3.28, 4.45):
        box('Sommier', (11.64, 3.37, z), (2.02, 1.045, .15), trim)
        box('Matelas', (11.64, 3.37, z+.144), (1.91, .94, .143), 'cream' if hospice else fabric)
        box('Oreiller', (10.94, 3.37, z+.258), (.39, .727, .10), 'cream' if hospice else fabric)
        if hospice:
            for layer in range(3):
                box('Pli de laine', (12.04, 3.37, z+.236+.046*layer),
                    (.613, .79-layer*.014, .042), fabric)
    if not hospice:
        for x, y in ((9.32, -3.37), (11.39, -3.37), (11.64, 3.37)):
            for z in (3.28, 4.45):
                if z < 4 and x == 9.32:
                    continue  # Keep the animated blanket clear.
                cylinder('Couette roulée', (x, y, z+.399), .163, .825, fabric, (pi/2, 0, 0), sides=16)
                for j in range(3):
                    cylinder('Pli', (x, y*.875, z+.399), .131-j*.045, .014+j*.009,
                             ('iron', fabric, 'iron')[j], (pi/2, 0, 0))

    # White berth numbers under the mattress, facing towards the aisle.
    strokes = ('bc', 'abdeg', 'abcdg', 'bcfg', 'acdfg', 'acdefg')
    for i, segments in enumerate(strokes):
        s = 1 if i < 4 else -1
        x = (9.32, 11.39, 11.64)[i//2]+s*.45
        z = (3.28, 4.45)[i % 2]
        box('Numéro', (x, -s*2.841, z), (.115, .022, .127), 'cream')
        for j, dz in zip('agd', (.046, 0, -.046)):
            if j in segments:
                box('Chiffre', (x, -s*2.827, z+dz), (.058, .009, .010), 'iron')
        for j, dx, dz in (('b', 1, 1), ('c', 1, -1), ('e', -1, -1), ('f', -1, 1)):
            if j in segments:
                box('Chiffre', (x+s*dx*.024, -s*2.827, z+dz*.023), (.010, .009, .046), 'iron')
        if not hospice:
            for dx in (-.28, .28):
                box('Patère', (x+dx, -s*2.817, z), (.023, .103, .023), 'iron')
                box('Crochet', (x+dx, -s*2.775, z+.027), (.022, .019, .067), 'iron')
