"""Refuge de Vénasque. The hall and a sample dormitory share one level.

The doors, slate, timber furniture and lighting use the operator's two views
and the 2023 Globefreelancers reverse angles. The number and arrangement of
bays in the playable room are not a survey of the 36-bed building.
"""
from math import atan, cos, hypot, pi, sin


INK = '#242529'
JOINT = '#725947'


def _shell(box, cylinder):
    # Long ridge parallel to the façade. Leave the bedroom threshold flush.
    box('Chape', (3, 0, -.076), (18, 8, .14), '#899398')
    slate = ('#46515b', '#4b5662', '#505b66', '#465462', '#475260')
    for j in range(20):
        for i in range(25):
            a = -6 + (i - .5*(j % 2))*.75
            left, right = max(-6, a), min(12, a+.75)
            if right > left:
                box('Ardoise', ((left+right)/2, -3.8+j*.4, -.004),
                    (right-left-.005, .395, .008), slate[(i*3+j*j+i*j) % len(slate)])

    for x in (-6.06, 12.06):
        box('Pignon', (x, 0, 2.67), (.12, 8, 5.34), 'pine')
    for sign in (-1, 1):
        box('Façade', (3, sign*4.06, 1.75), (18.2, .12, 3.5), 'pine')
        box('Plinthe', (3, sign*3.97, .056), (18, .054, .112), 'wood')
        for x in range(-5, 12):
            box('Joint du panneau', (x, sign*3.998, 1.667), (.008, .005, 3.334), JOINT)
        pitch = (-sign*atan(.44), 0, 0)
        box('Versant', (3, sign*2, 4.34), (18.1, 4.43, .18), 'pine', pitch)
        for x in (-5.85, -3, 0, 3, 5.87, 9.82):
            box('Arbalétrier', (x, sign*2, 4.16), (.14, 4.39, .215), 'wood', pitch)
            if x < 5.87:
                for j in (0, 1):
                    box('Fibre de bois', (x+1.437, sign*(1.015+1.95*j), 4.62-.858*j),
                        (2.70, 2.079, .062), '#d9c7aa' if j else '#e6d3b9', pitch)
        for x in (-5.86, 5.86):
            box('Poteau', (x, sign*3.865, 1.68), (.23, .27, 3.36), 'wood')
            for n in range(4):
                cylinder('Boulon', (x+.118*(1 if x < 0 else -1), sign*(3.785+n*.053),
                                    3.21-.026*n), .014, .014, 'iron', (0, pi/2, 0), 8)
    box('Faîtière', (3, 0, 5.004), (18, .21, .22), 'wood')
    # The chimney in the shared mesh stops at the eaves of a flat hut.
    box('Souche', (-3.95, -3.78, 3.52), (2.15, .48, .34), 'stone')


def _hall(box, cylinder, dining):
    for x in (-3.89, 3.89):
        dining(3, (x, -.665))
        for sign in (-1, 1):
            box('Chant sombre', (x+sign*1.23, -.665, .787), (.04, .86, .037), INK)
            box('Joue de table', (x+sign*1.04, -.665, .384), (.104, .7, .743), 'pine')
            for y in (-1.35, .02):
                box('Chant du banc', (x+sign*1.155, y, .468), (.037, .348, .035), INK)
                box('Joue de banc', (x+sign*.94, y, .222), (.102, .328, .42), 'pine')
    # Short middle row preserves both walkways and the camera by Maïa.
    for y, z, depth, width in ((-.665,.76,.85,1.84), (-1.35,.446,.346,1.73), (.02,.446,.346,1.73)):
        box('Panneau trois plis', (0, y, z), (width, depth, .082), 'pine')
        for sign in (-1, 1):
            box('Chant sombre', (sign*(width/2-.022), y, z+.024), (.049, depth+.009, .042), INK)
            box('Joue', (sign*(width/2-.122), y, z/2-.02), (.08, depth-.043, z-.04), 'pine')
    box('Topo plié', (.16, -.68, .811), (.34, .238, .018), 'cream', (0, 0, -.11))
    box('Bandeau du topo', (.17, -.592, .822), (.34, .062, .008), '#8e442e', (0, 0, -.11))
    for j in range(4):
        box('Itinéraire', (.164-.004*j, -.639-.03*j, .822), (.254, .009, .006), INK, (0, 0, -.11))

    for x in (-3.89, 0, 3.89):
        for y in (-1.83, -.55, .73):
            high = 5.16-.44*abs(y)
            cylinder('Suspente', (x, y, (high+2.86)*.5), .009, high-2.86, INK, sides=6)
            cylinder('Douille', (x, y, 2.822), .104, .207, INK, sides=20)
            cylinder('Cloche', (x, y, 2.61), .235, .25, INK, sides=24, top=.107)
            cylinder('Réflecteur', (x, y, 2.484), .222, .009, 'lamp', sides=24)
    for x in (1.66, 3.04, 4.58):
        box('Tableau', (x, -3.955, 1.32), (1.16, .082, 2.62), 'wood')
        box('Baie sur les Boums', (x, -3.897, 1.32), (1.024, .044, 2.456), 'glass')
        box('Traverse', (x, -3.864, 1.044), (1.09, .052, .075), 'wood')
        box('Béquille', (x-.505, -3.823, 1.132), (.03, .057, .192), 'iron')
    for y in (-1.74, .76):
        box('Ébrasement', (-5.938, y, 1.646), (.113, 1.85, 2.208), 'wood')
        box('Baie', (-5.862, y, 1.65), (.052, 1.708, 2.058), 'glass')
        box('Assise de baie', (-5.816, y, .52), (.366, 1.95, .092), 'pine')
        box('Fond du casier', (-5.956, y, 2.949), (.09, 1.886, .433), JOINT)
        for z in (2.73, 3.18):
            box('Étagère haute', (-5.796, y, z), (.398, 1.942, .061), 'pine')
        for i in range(4):
            box('Casier', (-5.796, y-.929+.62*i, 2.964), (.398, .045, .436), 'pine')


def _partition(box, cylinder):
    # Leaves folded against the wall, clear opening y = -2.40 ... -.55.
    for a, b in ((-4, -2.4), (-.55, 4)):
        box('Refend', (6, (a+b)*.5, 2.64), (.12, b-a, 5.28), 'pine')
    box('Linteau', (6, -1.475, 3.77), (.12, 1.85, 2.98), 'pine')
    for side in (-1, 1):
        edge = -1.475+side*.925
        y = edge+side*.465
        box('Cadre de porte', (6, edge+.043*side, 1.144), (.214,.086,2.288), 'wood')
        box('Vantail ouvert', (5.844, y, 1.114), (.082,.917,2.228), 'beam')
        box('Cadre de vitrage', (5.795, y, 1.45), (.048,.53,.76), 'wood')
        box('Vitrage fumé', (5.76, y, 1.45), (.031,.465,.692), '#374447')
        box('Poignée', (5.754, y+.313*side, .988), (.114,.172,.037), 'iron')
    box('Huisserie', (6, -1.475, 2.336), (.23, 2.028, .112), 'wood')
    for side in (-1, 1):
        box('Panneau de nuit', (6+side*.084, -1.475, 2.597), (.053, .636, .377), INK)
        def mark(y, z, w, h):
            box('Pictogramme de lits', (6+side*.118, -1.475+y, z), (.018, w, h), 'cream')
        for b in (-.212, .212):
            mark(b, 2.596, .036, .273)
        for z in (2.51, 2.637):
            mark(0, z, .434, .044)
            mark(.125, z+.044, .105, .041)
    # Store-room door and the jackets visible beside the bunks sign.
    box('Porte de service', (5.921, 2.093, 1.116), (.086, .814, 2.232), 'beam')
    box('Imposte', (5.876, 2.093, 1.438), (.027,.477,.645), '#425057')
    box('Poignée', (5.811, 1.837, 1.012), (.122,.147,.037), 'iron')
    for i in range(4):
        y = .535+i*.315
        box('Patère', (5.85, y, 1.62), (.19,.026,.03), INK, (0,.4,0))
        if i not in (0, 2):
            continue
        color = '#455467' if i else '#273134'
        cylinder('Capuche', (5.788,y,1.554), .086,.156,color, sides=8, top=.054)
        box('Veste', (5.822,y,1.216), (.177,.354,.596), color, (.062, .044, 0))
        for d in (-1, 1):
            box('Manche', (5.78,y+d*.182,1.231), (.156,.106,.47), color, (d*.112,.152,0))
        box('Glissière', (5.728,y,1.196), (.023,.011,.526), 'iron')
    cylinder('Extincteur', (5.78,-3.636,.353), .101,.553, 'red')
    cylinder('Vanne', (5.78,-3.636,.658), .049,.063, INK)
    box('Consignes', (5.67,-3.636,.393), (.016,.116,.156), 'cream')


def _linen(patch, pos, angle, occupied, phase):
    # A folded blue duvet below a grey pillow. The player and two neighbours
    # animate on the south wall, so leave a low cover on the occupied beds.
    def cushion(name, x, z, width, depth, rise, fabric):
        for flip in (1, -1):
            rows = []
            for j in range(-4, 5):
                t = j/4
                row = []
                for i in range(-5, 6):
                    u = i/5
                    shape = ((1-u*u)*(1-t*t))**.45
                    crease = .006*cos(phase+i*1.72+j*.78)+.004*sin(phase-i*2+j*4)
                    row.append((x+width*u*(1-.056*t*t), depth*t*(1-.057*u*u),
                                z+rise*shape*(1 if flip == 1 else -.78)+crease))
                rows.append(row)
            patch(name, pos, rows if flip == 1 else rows[::-1], fabric, (0,0,angle))
    if occupied:
        cushion('Couette', -.378,.042,.557,.459,.048,'#7498cf')
        cushion('Oreiller', .715,.061,.215,.376,.078,'#696477')
        return
    offset = .416+.038*sin(phase)
    cushion('Pli inférieur', offset,.089,.42,.421,.104,'#6589cb')
    cushion('Couette bleue', offset,.214,.431,.44,.121,'#7c9fe2')
    cushion('Oreiller', offset+.031,.362,.31,.392,.082,'#625f69')


def _beds(box, cylinder, patch, x, y, angle, south=False):
    # Four berths grouped around a single ladder. Local Y faces the aisle.
    turn = (0, 0, angle)
    def world(a, b, z):
        return (x+a*cos(angle)-b*sin(angle), y+a*sin(angle)+b*cos(angle), z)
    def board(name, a, b, z, size, material='pine'):
        box(name, world(a,b,z), size, material, turn)
    for i in (-1, 1):
        a = i*1.035
        for b in (-.494, .494):
            board('Montant', i*2.045,b,1.18,(.076,.077,2.36))
        for z in (.38, 1.55):
            board('Plateforme',a,0,z,(2.044,1.016,.144))
            board('Matelas',a,0,z+.144,(1.935,.946,.143),'#d0d5df')
            board('Traverse',i*1.14,.499,z+.074,(1.777,.068,.206))
            board('Barre arrière',a,-.506,z+.157,(2.05,.052,.082),'wood')
            _linen(patch,world(a,0,z+.215),angle,south and (z<1 or i==1),a*5+z*13)
        board('Garde-corps', i*1.14,.5,2.064,(1.782,.065,.132))
        board('Appui',i*.254,.509,1.121,(.053,.068,2.242))
        for z in (.43, 1.596, 2.064):
            cylinder('Vis',world(i*.255,.548,z),.012,.013,'iron',(pi/2,0,angle),8)
    for k in range(6):
        board('Échelon', 0,.516,.191+k*.278,(.484,.089,.049),'wood')
    if not south:
        board('Plinthe du lit',0,.472,.167,(4.08,.056,.334))
    # Metal cable trays following the panels above the berths.
    board('Chemin de câbles', 0,-.394,2.766,(4.12,.196,.034),'#686765')
    for k in range(-7, 8):
        board('Ajourage',k*.254,-.292,2.802,(.186,.042,.051),'iron')


def _dormitory(box, cylinder, patch):
    _beds(box,cylinder,patch,9.805,-3.37,0,True)
    _beds(box,cylinder,patch,9.805,3.37,pi)
    _beds(box,cylinder,patch,6.69,1.751,-pi/2)
    for side in (-1, 1):
        box('Joue de l’alcôve', (7.68,side*3.35,1.43), (.088,1.27,2.86), 'pine')
        box('Fenêtre haute', (11.94,side*1.564,1.363), (.1,1.036,2.638), 'wood')
        box('Baie du dortoir', (11.868,side*1.564,1.353), (.048,.868,2.481), 'glass')
        box('Traverse', (11.825,side*1.564,1.032), (.052,.98,.054),'pine')
        box('Poignée', (11.785,side*1.147,1.194), (.048,.034,.178),'iron')
        box('Applique', (11.821,side*1.564,2.808), (.163,.373,.096),'brass')
        box('Diffuseur', (11.768,side*1.564,2.759), (.14,.336,.062),'lamp')
    for y in (-.58,.58):
        box('Patère', (11.937,y,1.135), (.112,.047,.18), INK)
        box('Crochet', (11.84,y,1.182), (.172,.017,.024), INK, (0,.4,0))
    box('Ardoise du drap-sac', (11.966,0,1.77), (.053,.8,.482), INK)
    for side in (-1,1):
        box('Ficelle', (11.95, side*.15,2.167), (.012,.012,.444), JOINT, (side*.752,0,0))
    # A sleeping bag pictogram on the slate, readable without lettering.
    box('Drap-sac', (11.926,0,1.724), (.016,.137,.231), 'cream')
    cylinder('Capuche du drap', (11.926,0,1.864), .069,.016,'cream',(0,pi/2,0),16)
    cylinder('Ouverture', (11.916,0,1.864), .044,.012,INK,(0,pi/2,0),16)
    for i in range(3):
        box('Couture', (11.915,0,1.661+i*.054), (.012,.129,.013), INK)


def venasque(box, cylinder, dining, patch):
    _shell(box, cylinder)
    _hall(box, cylinder, dining)
    _partition(box, cylinder)
    _dormitory(box, cylinder, patch)
