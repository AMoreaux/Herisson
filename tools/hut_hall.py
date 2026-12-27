"""Entrance bays of the two larger huts. Coordinates shared with refuge-walk.js."""

from math import pi


def lockers(box, cylinder):
    # La Renclusa. Powder-coated steel doors, small square key plates,
    # dark numbered tags on split rings. This bank also divides the vestibule.
    box('Caisson', (1.98,-.32,1.077), (.54,2.25,2.154), 'iron')
    for col in range(5):
        y = -1.216 + col*.448
        for row in range(3):
            z = .411 + row*.68
            box('Casier', (1.692,y,z), (.04,.437,.668), ('#81a169','#688658','#8faa6e')[(col+row)%3])
            box('Platine', (1.667,y-.173,z+.031), (.019,.067,.11), '#bdbead')
            cylinder('Serrure', (1.651,y-.173,z+.03), .023,.023,'iron',(0,pi/2,0),10)
            if (row+col*2)%3:
                box('Clé', (1.624,y-.173,z+.03), (.064,.012,.021), 'brass')
                cylinder('Porte-clés', (1.59,y-.173,z+.03), .029,.017,'iron',(0,pi/2,0),10)
                box('Lanière', (1.59,y-.172,z-.038), (.012,.016,.105), 'beam')
                box('Jeton', (1.59,y-.17,z-.103), (.025,.055,.067), 'cream')
    box('Casquette', (1.968,-.32,2.181), (.632,2.329,.064), 'wood')
    box('Cadre des casiers', (1.712,-.32,2.4), (.079,2.21,.39), 'beam')
    box('Taquillas', (1.664,-.32,2.4), (.022,2.12,.32), 'locker-sign')
    # Shelves for the overshoes on the other side of the partition.
    for h in (.18,.48,.78):
        box('Étagère', (2.425,-.32,h), (.35,2.222,.045), 'wood')
        if h < .78:
            for i in range(6):
                for side in (-1,1):
                    y = -1.16+i*.332+side*.069
                    box('Semelle', (2.42,y,h+.048), (.26,.116,.044), 'iron')
                    box('Chausson', (2.47,y,h+.099), (.154,.122,.083),
                        ('#cb5237','#516276','cream')[i%3], (0,.12,0))
    for y in (-1.396,.756):
        box('Joue', (2.429,y,.423), (.36,.046,.74), 'beam')


def hall(style, box, cylinder):
    plaster = 'plaster' if style == 0 else 'mural'
    timber = 'cream' if style == 0 else 'wood'
    box('Sol', (0,0,-.07), (12,8,.14), 'tiles' if style == 0 else 'taupe')
    for i in (-1,1):
        box('Façade', (0, i*4.06,1.675), (12,.12,3.35), plaster)
        box('Plinthe', (0, i*3.97,.102), (12,.075,.204), 'wood')
    # Leave a full-height slot for the stairwell. Its side wall hides
    # the small height difference between the two ceilings.
    box('Plafond hall', (0,1.2,3.43), (12,5.6,.16), timber)
    box('Plafond entrée', (-2.2,-2.8,3.43), (7.6,2.4,.16), timber)
    box('Mur est', (6.06,1.2,1.675), (.12,5.6,3.35), plaster)
    box('Soubassement', (5.967,1.2,.39), (.069,5.6,.78), 'wood')
    box('Poutre', (-5.85,0,3.18), (.205,8,.32), 'beam')
    box('Poutre', (0,3.73,3.19), (12,.22,.295), 'beam')
    for x in (-4.65,-1.47,1.28,4.55):
        for y in (-2.57,.14,2.858):
            if y < -1.6 and x > 1.6:
                continue
            cylinder('Collerette',(x,y,3.334),.144,.032,'iron')
            cylinder('Spot',(x,y,3.311),.121,.019,'lamp',sides=18)
    for x in (-2.84, .1, 3.42):
        east = x > 1.6
        box('Poutre', (x, 1.2 if east else 0, 3.245), (.17, 5.6 if east else 8, .21), 'beam')
        for y in (-1.32 if east else -3.68, 3.41):
            box('Frette', (x, y, 3.236), (.18, .085, .228), 'iron')
    # East-facing window, visible through the information area.
    box('Châssis', (5.949,.97,1.808), (.112,2.31,1.87), 'beam')
    box('Baie', (5.881,.97,1.808), (.032,2.14,1.72), 'glass')
    box('Appui', (5.847,.97,.882), (.326,2.48,.084), 'wood')
    for i in (-1,0,1):
        box('Croisillon', (5.836,.97+i*1.05,1.808), (.075,.054,1.751), 'wood')
    box('Traverse', (5.836,.97,2.246), (.075,2.19,.057), 'wood')
    # Suspended wayfinding board. Its text is drawn in the same texture
    # as the localised locker sign in refuge-scene.js.
    for x in (-.81,1.43):
        cylinder('Tige', (x,1.89,3.057), .015,.586,'iron',sides=8)
    box('Cadre du panneau', (.31,1.89,2.574), (2.91,.094,.472), 'wood')
    for side in (-1,1):
        box('Orientation', (.31,1.89+side*.055,2.574), (2.82,.024,.401), 'wayfinding')
    if style == 1:
        lockers(box, cylinder)
    else:
        # A reading ledge and travel guides below the terrace windows.
        box('Console', (5.585,.956,.719), (.512,2.58,.069), 'wood')
        for y in (-.254,2.17):
            box('Pied', (5.598,y,.349), (.45,.061,.699), 'beam')
        for i in range(7):
            box('Guide', (5.52,.32,.771+i*.024), (.297,.21,.023),
                ('#396368','#cb5331','cream')[i%3], (0,0,.074*i))
        for i in range(3):
            box('Dépliant', (5.51,1.11+i*.265,.761), (.282,.195,.015), ('cream','#87af97','#c38046')[i])
