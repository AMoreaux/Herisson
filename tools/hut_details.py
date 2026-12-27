"""Small still lifes on the notice ledge and by the fire, shared by all huts."""

from math import atan2, cos, pi, sin, tau


def details(box, cylinder, object_mesh):
    # Profiles and bent handles use (offset, height, radius) in millimetres
    # relative to the supporting surface. Rings follow the tangent in XZ.
    def sweep(name, origin, material, path, sides=12, yaw=0):
        vertices, faces = [], []
        for j, (x, z, radius) in enumerate(path):
            a, b = path[max(0, j-1)], path[min(len(path)-1, j+1)]
            tilt = atan2(b[0]-a[0], b[1]-a[1])
            for i in range(sides):
                u = radius*cos(tau*i/sides)
                v = radius*sin(tau*i/sides)
                vertices.append(((x+u*cos(tilt))*.001, v*.001, (z-u*sin(tilt))*.001))
                if j:
                    p = (j-1)*sides + i
                    q = (j-1)*sides + (i+1) % sides
                    faces.append((p, q, q+sides, p+sides))
        faces.append(list(reversed(range(sides))))
        faces.append(list(range(len(vertices)-sides, len(vertices))))
        object_mesh(name, origin, vertices, faces, material, (0, 0, yaw))

    # Stoneware jug. Keep the lip and all the foliage clear of the pins.
    jug = (1.18, 3.696, .931)
    sweep('Pichet en grès', jug, '#ffdc9e',
          [(0, 0, 48), (0, 14, 50), (0, 58, 69), (0, 98, 68),
           (0, 143, 45), (0, 165, 41), (0, 181, 49)])
    sweep('Anse du pichet', jug, 'accent',
          [(62, 64, 9), (90, 84, 9), (106, 118, 10), (102, 144, 10),
           (87, 157, 9), (42, 154, 9)], 7)
    for z, h, r in ((.938, .012, .051), (1.013, .013, .070),
                    (1.026, .004, .069), (1.112, .009, .052)):
        cylinder('Filet de glaçure', (jug[0], jug[1], z), r, h, 'accent')
    cylinder('Col du pichet', (jug[0], jug[1], 1.116), .043, .003, '#41332c')

    # Two tiers of daisies and gentians, each with a folded pair of leaves.
    for i, (x, y, z) in enumerate([
        (-.172, -.051, .354), (-.089, -.016, .460), (.004, .008, .523),
        (.094, -.028, .435), (.169, -.054, .384), (-.067, -.107, .345),
        (.043, -.086, .389), (-.014, -.044, .437), (.087, -.119, .296),
        (-.126, -.088, .264), (-.009, -.131, .315),
    ]):
        dx, dy, dz = x*.91, y*.91, z-.168
        length = (dx*dx + dy*dy + dz*dz)**.5
        cylinder('Tige', (jug[0]+x-dx/2, jug[1]+y-dy/2, jug[2]+z-dz/2),
                 .002, length, '#536844', (0, atan2((dx*dx+dy*dy)**.5, dz), atan2(y, x)), 5)
        for side in (-1, 1):
            t = .49 + side*.18
            pos = (jug[0]+x-dx*t, jug[1]+y-dy*t, jug[2]+z-dz*t)
            object_mesh('Feuille', pos, [(0,0,0), (.046,-.016,.031), (.046,.016,.031),
                        (.045,0,.043), (.091,0,.052+.041*sin(i*3))],
                        [(0,1,3), (0,3,2), (1,4,3), (3,4,2)],
                        ('#567559', '#8ca858', '#9eb38b')[i % 3], (0, 0, side*1.52-1.6+.42*cos(i)))
        center = (jug[0]+x, jug[1]+y, jug[2]+z)
        turn = (.94+.28*cos(i*4), 0, x*3)
        petals = ('#ffce43', '#fff4cf', '#6993fb')[i % 3]
        count = (6, 8, 5)[i % 3]
        for j in range(count):
            angle = tau*j/count
            object_mesh('Corolle', center,
                        [(a*cos(angle)-b*sin(angle), a*sin(angle)+b*cos(angle), h)
                         for a, b, h in ((.003,0,0), (.024,-.011,.005), (.038,0,.011), (.024,.011,.005))],
                        [(0,1,2), (0,2,3)], petals, turn)
        cylinder('Cœur', center, .012, .012, '#d87220' if i % 3 == 0 else '#ffcb47', turn, 7, .008)

    kettle = (-3.652, -3.147, 1.0025)
    sweep('Bouilloire', kettle, '#bc4229',
          [(0, 0, 92), (0, 14, 111), (0, 58, 124), (0, 99, 121),
           (0, 144, 91), (0, 157, 72)], 16)
    sweep('Anse', kettle, 'iron',
          [(-99, 122, 8), (-114, 195, 8), (-90, 255, 8), (-51, 282, 8),
           (0, 289, 8), (51, 282, 8), (90, 255, 8), (114, 195, 8), (99, 122, 8)], 6, -.30)
    sweep('Poignée', kettle, 'wood', [(-58, 280, 14), (0, 289, 17), (58, 280, 14)], 8, -.30)
    sweep('Bec', kettle, 'cream', [(83, 57, 42), (154, 96, 29), (186, 152, 21), (210, 178, 24)], 9, .53)
    sweep('Ouverture du bec', kettle, 'iron', [(207, 175, 18), (212, 180, 19)], 9, .53)
    for h, r, top, z, color in ((.009,.122,.125,.047,'cream'), (.012,.079,.079,.158,'iron'),
                                (.021,.076,.031,.174,'cream'), (.023,.016,.026,.194,'iron')):
        cylinder('Émail', (kettle[0], kettle[1], kettle[2]+z), r, h, color, top=top)

    # Oil lantern with a stamped shade and a wire carrying loop.
    lantern = (-4.906, -3.404, 1.54)
    patina = '#275559'
    sweep('Réservoir', lantern, patina, [(0,0,84), (0,14,92), (0,55,80), (0,72,48)])
    sweep('Verre ambré', lantern, 'lamp', [(0,71,47), (0,112,65), (0,209,46)])
    sweep('Chapeau', lantern, patina, [(0,207,76), (0,219,76), (0,243,42), (0,275,37)])
    cylinder('Galerie', (lantern[0], lantern[1], 1.817), .048, .012, 'brass')
    for s in (-1, 1):
        sweep('Armature', lantern, patina,
              [(s*68,38,10), (s*92,80,10), (s*92,213,10), (s*36,254,10)], 6)
        for d in (-1, 1):
            box('Grille de protection', (lantern[0]+s*.04, lantern[1]+d*.052, 1.68),
                (.006,.006,.165), 'brass', (d*-.104,s*-.132,0))
    sweep('Fil de laiton', lantern, 'brass',
          [(int(-96*cos(i*pi/10)), int(211+178*sin(i*pi/10)), 4) for i in range(11)], 5)
