"""Cap de Llauset. The two-wing layout follows FAM's 2016 drawing (fig. 66,
J. Vallés Benlloch). The game straightens the angle between the wings, shows
one six-bed room, and keeps both parts of the dining room open to each other.
"""

from math import atan, cos, hypot, pi, sin

from hut_upper import LEVEL, STAIR_RUN, STAIR_START

LINO = '#484b50'
ALUMINIUM = '#c3c4be'
RUBBER = '#212229'
STEEL = '#899296'
DUVET = '#474352'
TURQUOISE = '#42bfc8'
BLUE = '#223d50'


def llauset(box, cylinder, dining, bedding):
    """X increases from the dining gable to the shoe room and up the stairs."""
    box('Linoléum', (-3, 0, -.07), (18, 8, .14), LINO)
    for side in (-1, 1):
        box('Façade', (-3, side*4.06, 1.68), (18.2, .12, 3.36), 'pine')
        box('Plinthe', (-3, side*3.97, .057), (18, .05, .114), STEEL)
    box('Pignon du réfectoire', (-12.06, 0, 1.68), (.12, 8, 3.36), 'pine')
    box('Vestiaire', (6.06, 1.2, 1.68), (.12, 5.6, 3.36), 'pine')
    box('Plafond', (-3, 1.2, 3.40), (18, 5.6, .12), '#c9ba99')
    box('Plafond du sas', (-5.2, -2.80, 3.40), (13.6, 2.4, .12), '#c9ba99')
    # Long joints of the acoustic boards, continuous strips of warm white light.
    for i in range(-4, 5):
        edge = 6 if i > -2 else 1.6
        box('Profil', ((edge-12)/2, .79*i, 3.33), (edge+12, .035, .028), 'iron')
    for x, length in ((-8.95, 4.9), (-3.75, 4.44), (2.99, 4.85)):
        for y in (-2.03, .44, 2.77):
            if y < 0 and x > 0:
                continue
            box('Linéaire', (x, y, 3.262), (length, .134, .071), ALUMINIUM)
            box('Diffuseur', (x, y, 3.219), (length-.048, .096, .022), 'lamp')

    # The two dining areas can be partitioned. Leave the folding panels stacked.
    box('Rail de séparation', (-6, 0, 3.122), (.119, 8, .099), 'iron')
    for side in (-1, 1):
        for j in range(5):
            box('Panneau replié', (-6.14+j*.07, side*3.79, 1.54),
                (.052, .38, 3.061), 'wood', (0, 0, (-1)**j*.04))
    for x in (-7.55, -10.45):
        _window(box, x, -3.985, 0, 2.36, 1.43, 1.68, True)
    for y in (-2.36, -1.12, .12, 1.36):
        _window(box, -11.985, y, -pi/2, .73, 2.19, 1.30, False)
    _window(box, 5.985, 1.22, pi/2, 1.03, 1.61, 1.63, False)
    for x in (-3.89, -8.11):
        dining(2, (x, -.665))
        # Trestle ends, feet and stretcher, as in the 2016 dining photograph.
        for s in (-1, 1):
            box('Piétement', (x+s*1.04, -.665, .376), (.107, .445, .705), 'pine')
            box('Patin', (x+s*1.04, -.665, .04), (.16, .744, .08), 'wood')
        box('Entretoise', (x, -.665, .234), (2.26, .086, .124), 'pine')
    _kitchen(box, cylinder)

    # The wind lobby separates the food and boot wings. Keep clear sightlines
    # to the reception, using a change of floor and a contrasting portal.
    for x in (-1.35, 1.35):
        box('Seuil du sas', (x, -2.84, .004), (.058, 2.22, .008), ALUMINIUM)
        box('Traverse du sas', (x, -2.84, 3.019), (.111, 2.32, .316), 'wood')
    box('Linteau du sas', (0, -1.69, 3.019), (2.85, .126, .316), 'wood')
    for x in (-.81, 1.43):
        cylinder('Tige', (x, 1.89, 3.038), .012, .536, STEEL, sides=6)
    box('Cadre indicateur', (.31, 1.89, 2.574), (2.91, .094, .472), 'pine')
    for s in (-1, 1):
        box('Orientation', (.31, 1.89+s*.055, 2.574), (2.82, .024, .401), 'wayfinding')
    _shoe_room(box, cylinder)
    _flight(box, cylinder)
    _bridge(box, cylinder)
    _room(box, cylinder, bedding)


def _window(box, x, y, turn, width, height, z, mullion):
    def part(label, u, v, h, size, material):
        box(label, (x+u*cos(turn)-v*sin(turn), y+u*sin(turn)+v*cos(turn), h),
            size, material, (0, 0, turn))

    part('Embrasure', 0, .03, z, (width+.18, .16, height+.18), 'wood')
    part('Joint', 0, .12, z, (width+.037, .025, height+.037), RUBBER)
    part('Baie', 0, .14, z, (width, .018, height), 'glass')
    part('Appui', 0, .12, z-height/2-.055, (width+.26, .31, .068), 'pine')
    if mullion:
        part('Meneau', 0, .17, z, (.084, .068, height+.12), 'wood')
    else:
        part('Traverse', 0, .17, z-.29, (width+.12, .068, .081), 'wood')
    part('Béquille', .059 if mullion else width/2-.012, .22, z, (.027, .036, .168), 'iron')


def _shoe_room(box, cylinder):
    # The first side has open pigeonholes. Rubber clogs are sorted by colour.
    box('Meuble à chaussures', (1.994, -.32, 1.099), (.068, 2.25, 2.198), '#a4a599')
    for i in range(7):
        box('Joue', (1.815, -1.43+i*.37, 1.1), (.367, .021, 2.2), '#e6e2d4')
    for j in range(6):
        box('Tablette', (1.815, -.32, .108+j*.41), (.366, 2.237, .017), '#dedcc9')
    for i in range(6):
        for j, mat in enumerate(('#af3634', 'cream', 'cream', '#d2d3cd', BLUE)):
            if (i, j) in ((0, 2), (3, 3), (2, 0), (5, 1)):
                continue
            for sign in (-1, 1):
                y, z = -1.245+i*.37+sign*.073, .117+j*.41
                box('Semelle', (1.777, y, z+.018), (.281, .123, .036), mat)
                box('Sabot', (1.846, y, z+.064), (.156, .127, .073), mat, (0, .121, 0))
                box('Intérieur', (1.706, y, z+.039), (.108, .092, .011), '#626365')
                box('Bride', (1.638, y, z+.076), (.024, .127, .036), mat)
                for side in (-1, 1):
                    box('Attache', (1.729, y+side*.056, z+.068),
                        (.178, .012, .028), mat, (0, .11, 0))
    box('Casquette', (2.06, -.32, 2.192), (.861, 2.283, .052), 'wood')
    box('Taquillas', (1.664, -.32, 2.4), (.022, 2.12, .32), 'locker-sign')
    box('Caisson', (2.26, -.32, 1.095), (.462, 2.24, 2.19), '#697788')
    for i in range(5):
        y = -1.216 + i*.448
        for z in (.56, 1.63):
            box('Consigne', (2.486, y, z), (.04, .438, 1.06), '#c1cbdf')
            cylinder('Serrure', (2.515, y-.164, z), .025, .02, RUBBER, (0, pi/2, 0))
            for n in range(3):
                box('Aération', (2.508, y, z+.319+n*.035), (.007, .218, .013), STEEL)


def _kitchen(box, cylinder):
    # The staffed stainless kitchen adjoins the dining room in the first wing.
    box('Crédence', (-8.96, 3.924, 1.41), (4.72, .121, 2.76), '#e1e2d9')
    box('Fourneaux', (-8.96, 3.537, .443), (4.61, .836, .886), STEEL)
    box('Plan inox', (-8.96, 3.51, .937), (4.74, .894, .1), ALUMINIUM)
    box('Hotte', (-9.12, 3.455, 2.402), (3.98, 1.061, .437), ALUMINIUM)
    box('Extracteur', (-9.12, 3.58, 2.931), (2.92, .664, .83), STEEL)
    box('Grille de hotte', (-9.12, 3.26, 2.164), (3.92, .636, .076), RUBBER)
    for i in range(48):
        box('Filtre', (-11.017+i*.081, 3.212, 2.131), (.033, .63, .065), ALUMINIUM)
    for i in range(6):
        x = -10.881 + i*.767
        box('Vantail inox', (x, 3.114, .452), (.745, .04, .766), ALUMINIUM)
        box('Poignée', (x, 3.076, .746), (.462, .055, .048), 'iron')
        cylinder('Thermostat', (x, 3.055, .92), .045, .052, 'iron', (pi/2, 0, 0))
    for i, x in enumerate((-10.08, -9.49, -8.85, -8.21)):
        cylinder('Plaque', (x, 3.41, 1.0), .214, .03, RUBBER, sides=16)
        h = (.28, .17, .36, .12)[i]
        cylinder('Marmite', (x, 3.41, 1.015+h*.5), .174, h, ALUMINIUM, sides=20, top=.198)
        cylinder('Soupe', (x, 3.41, 1.018+h), .178, .012, '#e99e33' if i == 2 else STEEL, sides=20)
        for side in (-1, 1):
            box('Anse', (x+side*.222, 3.41, .979+h), (.079, .102, .042), 'iron')
    cylinder('Barre', (-7.28, 3.772, 1.943), .018, .982, STEEL, (0, pi/2, 0))
    for j in range(5):
        x = -7.661+j*.186
        cylinder('Manche', (x, 3.768, 1.765), .013, .36, STEEL, sides=7)
        cylinder('Louche', (x, 3.759, 1.54), .066, .054, ALUMINIUM, (pi/2, 0, 0))


def _flight(box, cylinder):
    # The straight flight shares the viewer's rise. The actual distributor
    # has a full wooden balustrade, a continuous light and two skylights.
    pitch = -atan(LEVEL/STAIR_RUN)
    length = hypot(STAIR_RUN, LEVEL)
    box('Trémie', (3.8, -1.60, 3.13), (4.4, .11, 6.26), 'pine')
    box('Mur haut', (3.8, -4.06, 4.8), (4.4, .12, 2.9), 'pine')
    box('Toiture', (3.8, -2.80, 3.416+LEVEL/2), (length+.18, 2.46, .136), 'pine', (0, pitch, 0))
    box('Linteau', (1.60, -2.80, 3.25), (.16, 2.4, .30), 'wood')
    for x in (3.1, 4.72):
        z = 3.30+(x-STAIR_START)*LEVEL/STAIR_RUN
        for offset, size, mat in (
            (0, (1.41, .765, .104), 'wood'),
            (.051, (1.312, .674, .035), RUBBER),
            (.076, (1.26, .628, .017), 'glass'),
        ):
            box('Fenêtre de toit', (x, -2.80, z-offset), size, mat, (0, pitch, 0))
    run, rise = STAIR_RUN/17, LEVEL/17
    for i in range(17):
        x, z = STAIR_START+(i+.5)*run, (i+1)*rise
        box('Contremarche', (x, -2.80, z*.5), (run, 2.4, z), '#777777')
        box('Marche', (x, -2.80, z-.014), (run, 2.38, .028), LINO)
        box('Nez de marche', (x-run/2+.011, -2.80, z-.008), (.04, 2.39, .027), ALUMINIUM)
    box('Parapet plein', (3.8, -1.816, 1.886), (length, .117, 1.065), 'pine', (0, pitch, 0))
    box('Main courante', (3.8, -1.816, 2.516), (length+.055, .139, .069), 'wood', (0, pitch, 0))
    box('Réglette', (3.8, -3.933, 4.03), (length, .125, .124), 'wood', (0, pitch, 0))
    box('Éclairage indirect', (3.8, -3.923, 3.96), (length, .12, .041), 'lamp', (0, pitch, 0))
    for x in (2.31, 3.82, 5.32):
        z = 1.049+(x-STAIR_START)*LEVEL/STAIR_RUN
        cylinder('Support de rampe', (x, -3.91, z), .017, .178, STEEL, (pi/2, 0, 0))
    cylinder('Rampe', (3.8, -3.821, LEVEL*.5+1.049), .036, length, 'wood', (0, pi/2+pitch, 0))
    for y in (-3.095, -2.505):
        cylinder('Suspente', (1.6, y, 2.979), .012, .322, 'iron', sides=6)
    _bed_sign(box, 1.60, -2.8, 2.695)


def _bed_sign(box, x, y, z):
    box('Panneau nuit', (x, y, z), (.064, .784, .34), BLUE)
    for dy, dz, w, h in ((.05, -.018, .493, .052), (.29, .018, .03, .202),
                         (-.183, -.054, .031, .118), (.183, .037, .127, .037)):
        box('Lit', (x-.036, y+dy, z+dz), (.012, w, h), 'cream')


def _bridge(box, cylinder):
    # Link between the upper storeys. The slanting lintel cuts the top of
    # the low trapezoid window, leaving a broad bench below the opening.
    box('Sol du passage', (8, -1.24, 2.83), (4, 5.52, .14), LINO)
    box('Palier', (6.058, -.04, 4.82), (.116, 3.12, 2.96), 'pine')
    box('Parement', (8, -4.06, 4.645), (4.1, .12, 3.49), 'pine')
    box('Sous-face', (8, -3.105, 6.30), (4.12, 1.961, .137), 'pine')
    tilt = -atan(.49)
    box('Rampant du passage', (8, -.297, 5.38), (4.12, 4.47, .14), 'pine', (tilt, 0, 0))
    for x in (6.285, 9.716):
        box('Portique', (x, -.377, 5.23), (.198, 4.345, .21), 'wood', (tilt, 0, 0))
        box('Retour de portique', (x, -3.158, 6.120), (.198, 1.73, .211), 'wood')
    box('Retour de palier', (6, -2.803, 6.222), (.15, 2.44, .307), 'wood')
    box('Éclairage', (8, -3.967, 5.747), (3.99, .073, .056), 'lamp')
    box('Allège', (8, 1.58, 3.67), (4.1, .12, 1.54), 'pine')
    box('Huisserie', (8, 1.457, 3.714), (2.955, .25, 1.111), 'wood')
    box('Baie sur la terrasse', (8, 1.329, 3.718), (2.766, .024, .979), 'glass')
    box('Linteau biais', (8, 1.275, 4.341), (3.015, .104, .641),
        'pine', (0, .118, 0))
    box('Joint de vitrage', (8, 1.267, 4.018), (2.865, .08, .03),
        RUBBER, (0, .118, 0))
    box('Socle de banquette', (8, 1.192, 3.08), (2.844, .563, .36), 'wood')
    box('Assise', (8, 1.178, 3.274), (2.893, .675, .069), 'pine')
    for x in (7.169, 8.702):
        box('Porte de chambre', (x, -3.965, 4.02), (1.101, .088, 2.24), 'wood')
        box('Vantail', (x, -3.903, 3.995), (.997, .062, 2.19), 'pine')
        box('Cartel', (x, -3.866, 4.598), (.239, .017, .16), BLUE)
        box('Béquille', (x+.34, -3.819, 3.896), (.153, .093, .032), STEEL)
        for side in (-1, 1):
            box('Lit', (x, -3.85, 4.598+.021*side), (.136, .02, .014), 'cream')
    # Extinguisher visible at the far end of the upper hallway in 2018.
    cylinder('Extincteur', (9.896, -3.248, 4.06), .097, .474, '#b63226', sides=16)
    cylinder('Collerette', (9.896, -3.248, 4.335), .095, .08, '#b63226', top=.039)
    cylinder('Étiquette', (9.896, -3.248, 4.085), .10, .159, 'cream', sides=16)
    box('Gâchette', (9.90, -3.211, 4.40), (.057, .157, .043), 'iron')
    cylinder('Flexible', (9.85, -3.136, 4.18), .018, .444, 'iron', sides=8)
    box('Signal', (9.926, -3.248, 4.72), (.036, .258, .24), 'red')
    for w, h in ((.148, .036), (.036, .148)):
        box('Croix', (9.899, -3.248, 4.72), (.022, w, h), 'cream')


def _room(box, cylinder, bedding):
    box('Sol de la chambre', (12.50, 0, 2.83), (5, 8, .14), LINO)
    box('Pignon', (15.06, 0, 4.795), (.12, 8, 3.79), 'pine')
    for side in (-1, 1):
        box('Façade haute', (12.50, side*4.06, 4.795), (5.16, .12, 3.79), 'pine')
    for lo, hi in ((-4, -2.4), (-.55, 4)):
        box('Refend', (10, (lo+hi)/2, 4.795), (.12, hi-lo, 3.79), 'pine')
    box('Imposte', (10, -1.475, 5.936), (.12, 1.85, 1.508), 'pine')
    for y in (-2.44, -.51):
        box('Encadrement', (10, y, 4.054), (.18, .111, 2.31), 'wood')
    box('Linteau', (10, -1.475, 5.194), (.211, 2.03, .136), 'wood')
    _bed_sign(box, 9.922, -1.475, 5.455)

    # Roof lights over the two free-standing berths; the sloping roof drops
    # to knee height along the eaves. Surface offsets are measured in metres.
    slope = -atan(.72)
    box('Plafond', (12.5, -2.02, 6.408), (5.14, 4.31, .144), 'pine')
    box('Sous pente', (12.5, 2.0, 5.736), (5.14, 5.60, .139), 'pine', (slope, 0, 0))
    box('Faîtage', (12.5, .676, 6.41), (5.14, 1.32, .148), 'pine')
    box('Réglette de lecture', (12.5, -.78, 6.242), (2.18, .09, .038), 'lamp')
    for x in (11.9, 13.95):
        for d, w, h, mat in ((.088, .98, 1.336, 'wood'), (.125, .877, 1.235, 'pine'),
                             (.167, .818, 1.17, RUBBER), (.183, .773, 1.117, 'glass')):
            box('Lucarne', (x, 2.86+d*sin(slope), 5.117-d*cos(slope)),
                (w, h, .052), mat, (slope, 0, 0))
    for x in (11.32, 13.39):
        for s in (-1, 1):
            for y in (-3.87, -2.88):
                box('Montant', (x+s*.972, y, LEVEL+1.11), (.084, .09, 2.22), 'pine')
        for z in (LEVEL+.38, LEVEL+1.55):
            box('Sommier', (x, -3.37, z), (2.02, 1.045, .15), 'pine')
            box('Matelas', (x, -3.37, z+.144), (1.91, .94, .143), TURQUOISE)
            bedding(x, z, 2, DUVET)
        box('Garde-corps', (x+.24, -2.875, LEVEL+2.012), (1.437, .065, .139), 'pine')
        for s in (-1, 1):
            box('Échelle métallique', (x-.691+s*.206, -2.777, LEVEL+1.118),
                (.041, .063, 2.236), RUBBER)
        for i in range(8):
            box('Échelon', (x-.691, -2.777, LEVEL+.181+i*.285), (.415, .069, .042), RUBBER)

    for x, y, angle in ((12.77, 3.42, 0), (14.407, 2.773, pi/2)):
        def part(name, u, v, h, size, mat):
            box(name, (x+u*cos(angle)-v*sin(angle), y+u*sin(angle)+v*cos(angle), LEVEL+h),
                size, mat, (0, 0, angle))

        for side in (-1, 1):
            for end in (-1, 1):
                part('Pied', side*.91, end*.421, .196, (.078, .076, .392), 'pine')
        part('Sommier', 0, 0, .382, (2.06, .975, .142), 'pine')
        part('Matelas', 0, 0, .52, (1.99, .939, .134), TURQUOISE)
        part('Oreiller', -.727, 0, .653, (.434, .781, .132), 'cream')
        for i in range(3):
            part('Couette pliée', .548, .01*i, .615+i*.048, (.704, .757, .052), DUVET)
            part('Bordure', .313, .01*i, .643+i*.048, (.014, .77, .006), '#94a1ae')

    # Compact wash area. Hand basin in polished metal and a narrow mirror.
    box('Retour de salle d’eau', (10.53, 1.328, 4.065), (1.0, .111, 2.33), '#f0f1ef')
    box('Panneau hydrofuge', (10.102, .831, 4.065), (.077, 1.077, 2.33), '#edede7')
    box('Miroir', (10.15, .81, 4.49), (.034, .541, .687), '#9dacae')
    box('Tablette', (10.514, .805, 3.753), (.803, .924, .081), 'cream')
    for r, z, col in ((.237, 3.794, STEEL), (.205, 3.806, ALUMINIUM), (.165, 3.811, STEEL),
                      (.037, 3.816, RUBBER)):
        cylinder('Vasque', (10.56, .805, z), r, .02, col, sides=24)
    cylinder('Robinet', (10.275, .805, 3.903), .031, .216, STEEL)
    cylinder('Bec', (10.363, .805, 4.00), .019, .168, ALUMINIUM, (0, pi/2, 0))
