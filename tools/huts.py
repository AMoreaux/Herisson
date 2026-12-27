"""Model the guarded huts for Adventure. Run with Blender 5.3 (docs/refuges.md)."""

import math
import struct
import sys
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Vector
from mathutils.bvhtree import BVHTree

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).parent))
from hut_furniture import furnish
from hut_details import details
from hut_dining import restaurant
from hut_hall import hall
from hut_upper import upstairs
from hut_llauset import llauset
from hut_venasque import venasque
from hut_portillon import portillon
from hut_maupas import maupas

OUT = Path(__file__).resolve().parents[1] / 'crates/pyren3d-viewer/assets/huts'
HUTS = ('hospice', 'renclusa', 'llauset', 'venasque', 'portillon', 'maupas')
# Surface numbers are shared with refuge-scene.js. Textures use world coordinates.
MATERIALS = {
    'wood': ('#efcf9d', 1), 'beam': ('#946755', 1), 'pine': ('#fff7dd', 1),
    'stone': ('#fff6ee', 2), 'tiles': ('#7f909e', 3), 'taupe': ('#c4b8a4', 3),
    'glass': ('#9acbd9', 4), 'lamp': ('#ffe5ae', 5), 'fire': ('#ff7b32', 6),
    'gingham': ('#9d362c', 7), 'dots': ('#ad2832', 8), 'mural': ('#f8f3ec', 9),
    'map': ('#f6edd1', 10), 'sign': ('#273236', 11), 'menu': ('#293336', 12),
    'wayfinding': ('#245d51', 14), 'locker-sign': ('#293336', 15),
    'portillon-menu': ('#283737', 16),
    'accent': ('#3d716d', 13), 'brass': ('#da9847', 18), 'iron': ('#283038', 18),
    'cream': ('#fff2dc', 0), 'red': ('#b42e1e', 0),
    'copper': ('#bf6c3e', 18), 'steel': ('#bec9c8', 18),
    'register': ('#fff2dc', 19), 'postcard': ('#cee1d6', 20),
    'plaster': ('#f8ebd4', 21), 'slate': ('#8797a0', 22),
    'stripe': ('#ffcb83', 17),
    'vertical': ('#dfbf92', 23), 'pack-cloth': ('#3d716d', 24),
}
PI = math.pi


def object_mesh(name, pos, vertices, faces, material, rot=(0, 0, 0)):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], faces)
    obj = bpy.data.objects.new(name, mesh)
    obj.location = pos
    obj.rotation_euler = Euler(rot)
    # Give the bedding a weave without changing each hut's dye palette.
    if name in ('Couverture', 'Couverture pliée', 'Couette', 'Couette bleue', 'Couette roulée',
                'Couette pliée', 'Pli', 'Pli de laine', 'Pli inférieur', 'Oreiller', 'Oreiller blanc',
                'Ourlet', 'Matelas', 'Tapis', 'Rideau rouge', 'Serviette', 'Drapeau', 'Sac', 'Poche', 'Rabat'):
        color, surface = MATERIALS.get(material, (material, 0))
        material = 'cloth-' + material
        MATERIALS[material] = (color, 24 if surface == 13 else 17)
    mat = bpy.data.materials.get(material)
    if not mat:
        mat = bpy.data.materials.new(material)
        color, surface = MATERIALS.get(material, (material, 0))
        mat.diffuse_color = [pow(c / 255, 2.2) for c in bytes.fromhex(color[1:])] + [1]
        mat['surface'] = surface
    mesh.materials.append(mat)
    collection.objects.link(obj)
    return mesh


def box(name, pos, size, material, rot=(0, 0, 0)):
    w, d, h = (s / 2 for s in size)
    vertices = [(x, y, z) for z in (-h, h) for x, y in ((-w, -d), (w, -d), (w, d), (-w, d))]
    faces = [(3, 2, 1, 0), (4, 5, 6, 7)]
    faces.extend((i, (i + 1) % 4, (i + 1) % 4 + 4, i + 4) for i in range(4))
    mesh = object_mesh(name, pos, vertices, faces, material, rot)
    # Only round edges close to the camera. One flat cut on the wood,
    # two on the softer upholstery and leather, no run-time modifiers.
    soft = name in ('Coussin', 'Dossier', 'Sac', 'Poche', 'Rabat', 'Fond', 'Chaussure',
                    'Tige', 'Carrosserie', 'Oreiller', 'Matelas')
    if soft or name in ('Table', 'Banc', 'Chaise', 'Plateau', 'Caissette', 'Montant',
                         'Garde-corps', 'Échelon', 'Échelle', 'Lambris', 'Traverse', 'Manteau',
                         'Corniche', 'Poutre', 'Tablette', 'Panneau trois plis', 'Tabouret',
                         'Poêle', 'Porte en fonte', 'Marche', 'Provision', 'Sommier'):
        radius = min(.065 if soft else .013, min(size) * (.32 if soft else .16))
        if radius >= .003:
            bm = bmesh.new()
            bm.from_mesh(mesh)
            bmesh.ops.bevel(bm, geom=list(bm.edges), affect='EDGES', profile=.5,
                            offset=radius, segments=2 if soft else 1)
            bm.to_mesh(mesh)
            bm.free()


def cylinder(name, pos, radius, height, material, rot=(0, 0, 0), sides=12, top=None):
    if top is None:
        top = radius
    vertices = [(r * math.cos(i * 2 * PI / sides), r * math.sin(i * 2 * PI / sides), z)
                for r, z in ((radius, -height / 2), (top, height / 2)) for i in range(sides)]
    faces = [list(reversed(range(sides))), list(range(sides, sides * 2))]
    for i in range(sides):
        j = (i + 1) % sides
        faces.append((i, j, j + sides, i + sides))
    object_mesh(name, pos, vertices, faces, material, rot)


def entrance():
    box('Huisserie', (0, -3.94, 1.18), (1.62, .18, 2.36), 'beam')
    box('Porte', (0, -3.84, 1.13), (1.37, .08, 2.26), 'accent')
    for i in range(-4, 5):
        box('Lame', (i * .15, -3.79, 1.12), (.144, .03, 2.22), 'accent')
    box('Vitre', (0, -3.757, 1.62), (1.03, .04, .91), 'glass')
    for i in (-1, 0, 1):
        box('Bois', (.51 * i, -3.72, 1.62), (.051, .081, .97), 'wood')
        box('Bois', (0, -3.72, 1.62 + i * .47), (1.09, .074, .04), 'wood')
    box('Serrure', (-.52, -3.75, .99), (.08, .045, .18), 'iron')
    box('Poignée', (-.46, -3.68, 1.04), (.18, .05, .035), 'brass')
    # Deep reveal and individual lights above the bench. Clear of the
    # hinges, stove, seating position and the arrival camera.
    box('Châssis du banc', (-1.84, -3.938, 2.035), (1.76, .152, 1.52), 'beam')
    box('Vitre du banc', (-1.84, -3.853, 2.035), (1.61, .028, 1.37), 'glass')
    for x in (-2.645, -1.84, -1.035):
        box('Montant', (x, -3.814, 2.035), (.064, .093, 1.41), 'wood')
    for z in (1.35, 2.035, 2.72):
        box('Traverse', (-1.84, -3.814, z), (1.68, .097, .057), 'wood')
    box('Appui', (-1.84, -3.807, 1.313), (1.846, .289, .076), 'wood')
    box('Tapis', (0, -3.16, .008), (1.91, 1.09, .016), '#513931')
    for i in range(6):
        box('Rayure', (0, -3.56 + i * .155, .018), (1.89, .026, .005), '#875539')


def stove():
    box('Cheminée', (-3.95, -3.78, 1.69), (2.15, .48, 3.38), 'stone')
    box('Foyer', (-3.95, -3.39, .061), (2.39, 1.22, .122), '#504742')
    box('Manteau', (-3.95, -3.49, 1.47), (2.48, .43, .14), 'beam')
    box('Poêle', (-3.95, -3.22, .546), (1.01, .59, .85), 'iron')
    cylinder('Conduit', (-3.95, -3.33, 1.21), .115, .49, 'iron')
    box('Corniche', (-3.95, -3.22, .97), (1.12, .68, .065), '#494543')
    box('Porte en fonte', (-3.95, -2.91, .61), (.88, .066, .58), '#131518')
    box('Flammes', (-3.95, -2.87, .605), (.79, .04, .47), 'fire')
    for i in range(7):
        box('Grille', (-4.31 + .12 * i, -2.84, .43), (.018, .035, .16), 'iron')
    for j in range(4):
        for i in range(4 - j):
            x = -3.29 + .152 * i + .076 * j
            cylinder('Bûche', (x, -3.23, .2 + j * .135), .075, .57, 'beam', (PI/2, 0, 0))
            cylinder('Bois', (x, -2.94, .2 + j * .135), .059, .012, 'pine', (PI/2, 0, 0))
    box('Banc', (-2.23, -3.42, .235), (1.16, .78, .47), 'wood')
    box('Coussin', (-2.23, -3.33, .54), (1.17, .7, .18), 'pack-cloth')
    box('Dossier', (-2.23, -3.73, .8), (1.17, .16, .81), 'pack-cloth', (.14, 0, 0))
    for x in (-2.67, -1.79):
        for d in (-.039, .039):
            box('Galon', (x+d, -3.33, .631), (.024, .572, .003), 'stripe')
            box('Galon', (x+d, -3.660, .885), (.024, .004, .516), 'stripe', (.14, 0, 0))
    for x in (-2.42, -2.04):
        cylinder('Bouton capitonné', (x, -3.651, .86), .024, .031, 'brass', (PI/2, 0, 0), 8)


def notices():
    for x, w, mat in ((.53, 1.65, '#b6804e'), (2.44, 1.69, 'map')):
        box('Cadre', (x, 3.92, 1.58), (w + .115, .15, 1.32), 'beam')
        box('Panneau', (x, 3.829, 1.58), (w, .04, 1.2), mat)
        box('Rebord', (x, 3.76, .9), (w + .155, .27, .062), 'wood')
    for i in range(8):
        x, z = -.04 + i % 4 * .37, 1.81 - i // 4 * .525 + .052 * math.sin(i * 7)
        tilt = (0, .12 * math.sin(i * 2), 0)
        box('Fiche', (x, 3.797, z), (.32, .016, .424), ('cream', '#f3d09d', '#bdd2c5')[i % 3], tilt)
        if i in (0, 2, 5, 7):
            box('Carte postale', (x, 3.785, z+.012), (.286, .009, .304), 'postcard', tilt)
        else:
            box('Entête', (x, 3.786, z+.097), (.232, .01, .054), ('accent', 'red', '#536c75')[i % 3], tilt)
            for j in range(5):
                box('Ligne', (x, 3.786, z+.02-j*.037), (.22+.037*math.sin(9*j+i), .008, .008), '#847269', tilt)
        cylinder('Punaise', (x, 3.775, z + .194), .018, .036, 'red', (PI/2, 0, 0), 8)
    box('Ardoise', (-3.12, 3.898, 1.58), (1.432, .091, 1.18), 'wood')
    box('Menu', (-3.12, 3.843, 1.58), (1.36, .03, 1.108), 'menu')
    box('Enseigne', (-3.18, 3.78, 2.66), (4.94, .156, .48), 'beam')
    box('Nom du refuge', (-3.18, 3.683, 2.66), (4.81, .048, .376), 'sign')


def patch(name, pos, rows, material, turn=(0, 0, 0)):
    """A small regular grid, for draped cloth, rolled edges and pressed seams."""
    size = len(rows[0])
    faces = [(a, a+1, a+size+1, a+size) for row in range(len(rows)-1)
             for a in range(row*size, (row+1)*size-1)]
    object_mesh(name, pos, [p for row in rows for p in row], faces, material, turn)


def bedding(x, z, style, blanket):
    # The lower berth by the ladder is used by refuge-actors.js. The player
    # pulls a second cover over their body as they lie down, so keep it low.
    low = x < 3 and z < 1
    pos = (x, -3.37, z+.215)
    for flip in (1, -1):
        pillow = []
        for j in range(-3,4):
            t = j/3
            row = []
            for i in range(-2,3):
                s = i*.5
                crown = (1-s*s)*(1-t*t)
                row.append((.718+(.2-.018*t*t)*s, (.384-.038*s*s)*t,
                            .039+.009*s+flip*(.094 if flip>0 else .042)*crown))
            pillow.append(row)
        patch('Oreiller', pos, pillow if flip>0 else pillow[::-1], 'cream')
    # Below the guardrail the cloth rolls over the front edge of the mattress.
    phase = x*4+z*13
    fall = [(-.463, .016), (-.328, .047), (-.153, .058), (.09, .044), (.35, .038),
            (.45, .029), (.482, .003), (.49, -.093), (.478, -.157)]
    def section(s, seam=False):
        row = []
        roll = 0 if low or not style else .072*math.exp(-((s-8.5)/1.6)**2)
        for y, h in fall:
            height = .011*math.cos(3*s+phase+y*2) + .008*math.sin(1.7*s-3*y)
            row.append((-.925+.109*s+.011*math.sin(y*9)+.014*math.cos(phase+2*y),
                        y+.008*math.sin(s*3+phase+y*5), h+height+roll+(.008 if seam else 0)))
        return row
    patch('Couverture', pos, [section(i) for i in range(10,-1,-1)], blanket)
    patch('Ourlet', pos, [section(i,True) for i in (10,9.25)], 'cream')
    if low or style:
        return
    # Three folds of ochre wool, just as on the beds in the Hospice dormitory.
    for layer in range(3):
        fold = []
        for j in range(6):
            row = []
            for i in range(7):
                dx = i/6
                row.append((-.59+.61*dx+.019*math.sin(j*1.94+layer),
                            -.34+.134*j+.014*math.sin(i+layer),
                            .064+.032*layer+.023*math.sin(i*1.21+j*.94)))
            fold.append(row)
        for end in (-1, 0):
            edge = fold[end]
            rim = [(a, b+(.013 if end else -.013), c-.014) for a,b,c in edge]
            lower = [(a,b,c-.029) for a,b,c in edge]
            fold = fold+[rim,lower] if end else [lower,rim]+fold
        patch('Pli de laine', pos, fold, blanket)


def dorm(style):
    blanket = ('#d38534', '#363638', '#38424d', '#7498cf', '#a03428', '#414866')[style]
    box('Cloison', (1.73, -3.36, 1.47), (.15, 1.31, 2.94), 'pine')
    for x in (2.77, 4.84):
        for i in (-1, 1):
            for y in (-3.87, -2.88):
                box('Montant', (x + .972*i, y, 1.11), (.084, .09, 2.22), 'wood')
        for z in (.38, 1.55):
            box('Sommier', (x, -3.37, z), (2.02, 1.045, .15), 'pine')
            box('Matelas', (x, -3.37, z+.144), (1.91, .94, .143), '#30b5c3' if style == 2 else 'cream')
            bedding(x, z, style, blanket)
        box('Garde-corps', (x+.24, -2.875, 2.012), (1.437, .065, .139), 'pine')
        for i in (-1, 1):
            box('Échelle', (x-.691+i*.206, -2.777, .946), (.051, .058, 1.892), 'wood')
        for i in range(6):
            box('Échelon', (x-.691, -2.777, .181 + i*.285), (.415, .069, .042), 'pine')


def chair_back(x, y, side):
    # Scalloped pine chair with a heart cut right through the back.
    outer = [(0,.995),(-.084,.978),(-.131,.93),(-.199,.918),(-.193,.793),
             (-.164,.694),(-.126,.598),(-.122,.45),(0,.45)]
    heart = [(0,.831),(-.021,.858),(-.05,.86),(-.068,.842),(-.069,.815),
             (-.057,.794),(-.037,.774),(-.018,.758),(0,.738)]
    def ring(profile, y):
        return [(u,y+side*.11*(v-.45),v) for u,v in
                profile+[(-u,v) for u,v in profile[-2:0:-1]]]
    rings = [ring(outer,-.023),ring(outer,.023),ring(heart,.023),ring(heart,-.023)]
    faces = []
    for i in range(4):
        for j in range(16):
            a, b = 16*i, 16*((i+1)%4)
            k = (j+1)%16
            faces.append((a+j,a+k,b+k,b+j))
    object_mesh('Dossier cœur', (x,y,0), sum(rings,[]), faces, 'wood')


def place_setting(x, y, side, style):
    # Leave space for the meal, spoon and moving cup of the seated hiker.
    z = .811 if style in (0, 5) else .801
    color = ('#90422c','#2b6655','#378087','#426d93','#913e30','#b54436')[style]
    cylinder('Assiette', (x,y,z+.016), .091, .032, 'cream', top=.136, sides=16)
    cylinder('Filet', (x,y,z+.034), .132, .004, color, sides=16)
    cylinder('Faïence', (x,y,z+.037), .123, .004, 'cream', sides=16)
    box('Serviette', (x+.183*side,y,z+.005), (.079,.187,.01), 'cream', (0,0,.05*side))
    box('Couverts', (x+.181*side,y,z+.014), (.014,.168,.008), '#c1c6c6')
    cx, cy = x-.16*side, y-.102*side
    cylinder('Gobelet', (cx,cy,z+.056), .041, .112, color, sides=10, top=.054)
    cylinder('Bord', (cx,cy,z+.112), .056, .009, 'cream', sides=10)
    cylinder('Infusion', (cx,cy,z+.117), .047, .003, '#69361a', sides=10)


def dining(style, center=None):
    timber = ('wood', 'wood', 'pine', 'pine', 'wood', 'pine')[style]
    tables = [center] if center else [(-3.89,-.665), (-8.11 if style < 2 else 3.89,-.665)]
    for x,y in tables:
        box('Table', (x, y, .76), (2.49, .85, .082), timber)
        for i in (-1, 1):
            for j in (-1, 1):
                box('Pied', (x + i*1.04, y + j*.305, .37), (.097, .099, .74), timber)
            if style == 0:
                for j in (-1, 0, 1):
                    a, b = x + j*.782, y + i*.69
                    box('Chaise', (a, b, .451), (.424, .412, .053), 'wood')
                    for side in (-1, 1):
                        for d in (-1, 1):
                            box('Pied', (a + side*.173, b + d*.156, .21), (.045, .049, .431), 'wood')
                    chair_back(a,b+i*.184,i)
            else:
                box('Banc', (x, y + i*.685, .446), (2.34, .346, .071), timber)
                for j in (-1, 1):
                    box('Pied', (x + j*.937, y + i*.685, .207), (.099, .328, .414), timber)
        if style in (0, 5):
            mat = 'gingham' if not style else 'dots'
            box('Nappe', (x, y, .805), (2.523, .885, .012), mat)
            for a,b,angle in ((1.26,.443,0),(.443,1.26,PI/2)):
                for side in (-1,1):
                    edge = []
                    for t in (0,.18,.84,1):
                        row = []
                        for i in range(-12,13):
                            s = i/12
                            w = (.014*math.sin(i*2.7)+.018*s**8)*t
                            row.append((a*s*(1+.018*t),side*(b+.026*t+w),
                                        .81-t*(.183+.06*s**8)-w*.73))
                        edge.append(row)
                    patch('Retombée de nappe',(x,y,0),edge,mat,(0,0,angle))
            cylinder('Ruban', (x,y,1.003), .057, .028, 'red')
        cylinder('Vase', (x, y, .919), .069, .22, 'accent', top=.042)
        for i in range(-3,4):
            cylinder('Épi', (x+.026*i, y, 1.139), .006, .283, '#c19c57', (0, i*.18, 0), 5)
            cylinder('Fleur', (x+.055*i, y, 1.235), .017, .102, '#f4d188', (0, i*.18, 0), 7)
        for j in (-1,1):
            place_setting(x+.782,y+j*.205,j,style)
            if x < 0 and x != -8.11:
                place_setting(x-.782,y+j*.205,j,style)


def panorama(x, y, z, width, north):
    """Framed relief of the pass, cut into layered strips of painted wood."""
    f = -1 if north else 1
    box('Encadrement',(x,y,z),(width+.12,.057,.669),'beam')
    box('Passe-partout',(x,y+f*.03,z),(width+.045,.012,.59),'cream')
    box('Ciel',(x,y+f*.041,z),(width,.012,.53),'#8fbdc4')
    cylinder('Soleil levant',(x-.3*width,y+f*.052,z+.105),.098,.009,'#ffd392',(PI/2,0,0),18)
    ridges = (
        ('#618494',[.03,-.079,.057,.034,.163,.098,.173,.153,.026,.13,.017,.106,.02]),
        ('#335564',[-.146,-.053,-.129,-.006,-.031,.118,-.003,-.04,.086,.038,-.055,-.121,-.031]),
        ('#233e41',[-.071,-.141,-.161,-.211,-.183,-.122,-.138,-.124,-.082,-.127,-.09,-.03,.026]),
    )
    for k,(ink,heights) in enumerate(ridges):
        patch('Crêtes',(x,y+f*(.06+.006*k),z),
              [[(width*(i/12-.5),0,h if upper else -.265) for i,h in enumerate(heights)]
               for upper in (False,True)],ink)
    for i in range(7):
        a = x+width*(.19+.041*i)
        h = .122+.06*math.cos(3*i)
        object_mesh('Sapin',(a,y+f*.081,z-.16),[(-.052,0,0),(.052,0,0),(0,0,h)],[(0,1,2)],'#173130')


def hospice():
    """Library, glazed lamps and framed panoramas above the reception desk."""
    box('Bandeau',(0,3.826,3.083),(11.8,.288,.22),'beam')
    box('Corniche',(0,3.68,3.174),(11.8,.115,.05),'wood')
    for x in (-5.05,-.56):
        y = 2.46
        cylinder('Rosace',(x,y,3.32),.072,.068,'iron')
        cylinder('Tringle',(x,y,2.997),.013,.628,'iron',sides=8)
        cylinder('Douille',(x,y,2.631),.055,.126,'brass')
        cylinder('Réflecteur',(x,y,2.462),.265,.247,'#35615a',sides=24,top=.083)
        cylinder('Filet cuivre',(x,y,2.34),.275,.035,'brass',sides=24)
        cylinder('Verre opalin',(x,y,2.289),.123,.081,'lamp',sides=18,top=.221)
    # A gallery above the map and on the stone chimney.
    panorama(1.46,3.927,2.623,2.496,True)
    panorama(-3.95,-3.495,2.112,1.439,False)
    box('Porte-bagages',(4.652,3.713,2.288),(2.28,.51,.074),'wood')
    for i in range(7):
        x = 3.717+i*.106
        h = .33+math.cos(i*1.42)*.07
        box('Carnet de voyage',(x,3.726,2.326+h/2),(.098,.316,h),
            ('#874432','#244141','#cc9c52','#354d68')[i%4])
        box('Dossier',(x,3.562,2.457),(.061,.014,.12),'cream')
    for i in range(2):
        x = 4.941+i*.494
        box('Caissette',(x,3.711,2.452),(.452,.396,.252),'pine')
        box('Poignée',(x,3.507,2.487),(.182,.022,.041),'beam')
    box('Applique',(0,-3.836,2.702),(.579,.183,.217),'beam')
    box('Verre opalin',(0,-3.736,2.702),(.508,.073,.135),'lamp')
    for side in (-1,1):
        box('Attache',(side*.174,-3.695,2.702),(.025,.027,.161),'brass')


def upper_bunks(index):
    start = len(collection.objects)
    dorm(index)
    for obj in list(collection.objects)[start:]:
        obj.location += Vector((6.55,0,2.90))


def architecture(style):
    if style in (0, 1, 2, 4):
        # The long blank side of the stairwell faces the common room.
        box('Soubassement escalier', (3.81,-1.524,.46), (4.38,.04,.92), 'vertical')
        box('Appui', (3.81,-1.499,.913), (4.39,.08,.07), 'beam')
        panorama(3.84,-1.507,1.817,2.52,False)
        for x in (1.67,5.91):
            box('Montant', (x,-1.49,1.66), (.133,.12,3.32), 'beam')
    if style < 2:
        hall(style, box, cylinder)
        if style == 0:
            hospice()
        restaurant(style, box, cylinder, dining)
        upstairs(style, box, cylinder, upper_bunks)
    elif style == 2:
        llauset(box, cylinder, dining, bedding)
    elif style == 3:
        venasque(box, cylinder, dining, patch)
    elif style == 4:
        portillon(box, cylinder, dining, upper_bunks)
    else:
        maupas(box, cylinder, dining, patch)


def vertex_shade(tree, point, normal):
    """Contact shadows on shelves, bunks and small details."""
    side = normal.orthogonal().normalized()
    up = normal.cross(side)
    origin = point + .006 * normal
    occlusion = 0
    for i in range(24):
        r = math.sqrt((i+.5)/24)
        a = i * 2.399963
        ray = normal * math.sqrt(1-r*r) + r * (side * math.cos(a) + up * math.sin(a))
        distance = tree.ray_cast(origin, ray, .65)[3]
        if distance is not None:
            occlusion += 1 - distance/.65
    return 1 - occlusion * .72/24


def export(group, tree):
    vertices, triangles = [], []
    for obj in group.objects:
        mesh = obj.data
        mat = obj.active_material
        rgb = [round(255 * c ** (1/2.2)) for c in mat.diffuse_color[:3]]
        start = len(vertices)
        detailed = max(obj.dimensions) < 5 and mat['surface'] in (0, 1, 2, 7, 8, 13, 17, 18, 19, 22, 23, 24)
        for v in mesh.vertices:
            point = obj.matrix_world @ v.co
            xyz = [round(1000 * p) for p in point]
            shade = vertex_shade(tree, point, obj.rotation_euler.to_matrix() @ v.normal) if detailed else 1
            color = [round(c * shade) for c in rgb]
            vertices.append(struct.pack('<hhh4B', *xyz, *color, mat['surface']))
        for face in mesh.loop_triangles:
            triangles.append(struct.pack('<HHH', *(start + i for i in face.vertices)))
    if len(vertices) > 65535:
        raise ValueError(f'{group.name} exceeds the u16 mesh budget')
    print(f'{group.name}: {len(vertices)} vertices, {len(triangles)} triangles', flush=True)
    with (OUT / (group.name + '.bin')).open('wb') as file:
        file.write(struct.pack('<H', len(vertices)))
        file.writelines(vertices)
        file.writelines(triangles)


def scene_tree(groups):
    vertices, faces, glass = [], [], set()
    for group in groups:
        for obj in group.objects:
            start = len(vertices)
            vertices.extend(obj.matrix_world @ v.co for v in obj.data.vertices)
            if obj.active_material['surface'] == 4:
                glass.update(range(len(faces), len(faces) + len(obj.data.loop_triangles)))
            faces.extend([start + i for i in tri.vertices] for tri in obj.data.loop_triangles)
    return BVHTree.FromPolygons(vertices, faces, all_triangles=True), glass


def bake_shade(tree, glass, name):
    """Match the floor and wall UVs of illumination() in refuge-scene.js."""
    wing = 9 if name == 'llauset' else 7
    width, height = max(24, 2*wing+8)*32, 704
    pixels = bytearray([255] * (width*height))
    daylight = bytearray(width*height)
    # First hit from the floor towards the windows. The glazing sits in
    # front of solid walls, so the BVH also catches each mullion and chair.
    sun = [Vector((.37+dx, -1, .425+dz)) for dx, dz in
           ((-.008, 0), (.008, 0), (0, -.008), (0, .008))]
    # Offset from atlas top left, dimensions, origin, U, V, inward normal
    if name in ('venasque', 'maupas'):
        span = 18 if name == 'venasque' else 21
        plates = (
            (0,0,span,8, (-6,-4,0), (1,0,0), (0,1,0), (0,0,1)),
            (0,8,span,4, (-6,4,0), (1,0,0), (0,0,1), (0,-1,0)),
            (0,12,span,4, (-6,-4,0), (1,0,0), (0,0,1), (0,1,0)),
            (0,16,8,4, (-6,-4,0), (0,1,0), (0,0,1), (1,0,0)),
            (8,16,8,4, (span-6,-4,0), (0,1,0), (0,0,1), (-1,0,0)),
            (16,16,8,4, (5.936,-4,0), (0,1,0), (0,0,1), (-1,0,0)),
        )
    else:
        plates = (
            (0,0,23,8, (-17,-4,0), (1,0,0), (0,1,0), (0,0,1)),
            (0,8,23,4, (-17,4,0), (1,0,0), (0,0,1), (0,-1,0)),
            (0,12,wing,8, (6,-4,2.9), (1,0,0), (0,1,0), (0,0,1)),
            (wing,12,wing,4, (6,4,2.9), (1,0,0), (0,0,1), (0,-1,0)),
            (wing,16,wing,4, (6,-4,2.9), (1,0,0), (0,0,1), (0,1,0)),
            (wing*2,12,8,4, (6,-4,0), (0,1,0), (0,0,1), (-1,0,0)),
            (wing*2,16,8,4, (6+wing,-4,2.9), (0,1,0), (0,0,1), (-1,0,0)),
        )
    # Extra strips for the reception desk and both rows of tables. Their
    # crockery and the vases are too small for per-vertex shading alone.
    table = .811 if name in ('hospice', 'maupas') else .801
    plates += (
        (0,20,6,1, (-6,1.9,1.05), (1,0,0), (0,1,0), (0,0,1)),
        (0,21,23,1, (-17,-1.165,table), (1,0,0), (0,1,0), (0,0,1)),
    )
    if name == 'maupas':
        plates += ((6,20,3,1, (2.4,-3.323,table), (1,0,0), (0,1,0), (0,0,1)),)
    for u, v, w, h, start, du, dv, n in plates:
        du, dv, n = Vector(du), Vector(dv), Vector(n)
        origin = Vector(start) + n * (.004 if v >= 20 else .016)
        rays = []
        # Interleave four hemisphere patterns. The small spatial filter below
        # reconstructs all 32 directions while retaining narrow contact shadows.
        for i in range(32):
            a = i * 2.399963
            r = math.sqrt((i+.5)/32)
            rays.append(n * math.sqrt(1-r*r) + r * (du * math.cos(a) + dv * math.sin(a)))
        kernels = [rays[k::4] for k in range(4)]
        for j in range(h * 32):
            row = origin + dv * ((j+.5)/32)
            for i in range(w * 32):
                p = row + du * ((i+.5)/32)
                kernel = kernels[(j % 2)*2+i%2]
                hits = (tree.ray_cast(p, ray, 1.65)[3] for ray in kernel)
                occlusion = sum(1 - distance / 1.65 for distance in hits if distance is not None)
                index = (v*32+j)*width+u*32+i
                pixels[index] = round(255 - occlusion * 30.)
                if n.z > 0:
                    count = sum(tree.ray_cast(p, ray, 11)[2] in glass for ray in sun)
                    daylight[index] = round(255 * count / len(sun))
    key = 'shade-' + name
    image = bpy.data.images.new(key, width=width, height=height, alpha=False)
    image.colorspace_settings.name = 'Non-Color'
    rgba = np.ones((height, width, 4), dtype=np.float32)
    ao = np.frombuffer(pixels, dtype=np.uint8).reshape(height, width).astype(np.float32)
    for u, v, w, h, *_ in plates:
        plate = ao[v*32:(v+h)*32, u*32:(u+w)*32]
        # Separable 1:2:1 filter clamped within each atlas rectangle.
        for rows in (plate, plate.T):
            pad = np.pad(rows, ((1,1),(0,0)), mode='edge')
            rows[:] = (pad[:-2] + 2*rows + pad[2:]) * .25
    rgba[:,:,:2] = ao[::-1,:,None] / 255.
    rgba[:,:,2] = np.frombuffer(daylight, dtype=np.uint8).reshape(height, width)[::-1] / 255.
    image.pixels.foreach_set(rgba.ravel())
    image.file_format = 'WEBP'
    image.filepath_raw = str((OUT / (key+'.webp')).resolve())
    image.save()


def new_group(name):
    group = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(group)
    return group


def preview():
    """Open the editable copy at eye level. Text and lighting in play are dynamic."""
    scene = bpy.context.scene
    camera = bpy.data.cameras.new("Entrée")
    camera.lens = 17
    eye = bpy.data.objects.new(camera.name, camera)
    scene.collection.objects.link(eye)
    scene.camera = eye
    eye.location = (0, -3.15, 1.58)
    eye.rotation_euler = (PI/2-.105, 0, 0)
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == 'VIEW_3D':
                view = area.spaces.active
                view.region_3d.view_perspective = 'CAMERA'
                view.region_3d.view_camera_zoom = 16
                view.overlay.show_overlays = False
                view.shading.color_type = 'MATERIAL'
                view.shading.show_cavity = True
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = 24
    scene.cycles.use_denoising = False
    scene.render.resolution_x = 1440
    scene.render.resolution_y = 840
    for x, y, z, watts, color in (
        (-8,0,3,205,(1,.85,.66)), (-14,0,3,235,(1,.85,.66)),
        (12.5,0,3.21,112,(1,.85,.66)), (8.5,0,3.25,145,(1,.85,.66)),
        (7,-2,5.35,100,(1,.82,.62)), (10,0,5.45,175,(1,.78,.62)),
        (-3,1,3,155,(1,.75,.49)), (3,1,3,155,(1,.75,.49)),
        (0,-2,3,210,(1,.81,.56)), (-5.6,-.4,2,146,(.79,.9,1)),
        (5.6,-.4,2,146,(.79,.9,1)), (-3.95,-2.62,.65,40,(1,.24,.05)),
    ):
        light = bpy.data.lights.new("Éclairage", 'POINT')
        light.energy = watts
        light.color = color
        light.shadow_soft_size = .41
        obj = bpy.data.objects.new(light.name, light)
        scene.collection.objects.link(obj)
        obj.location = (x,y,z)
    textures = {1:'oak_wood_planks', 23:'oak_wood_planks', 2:'rustic_stone_wall', 3:'brown_floor_tiles',
                4:'aneto', 10:'map'}
    for mat in bpy.data.materials:
        if 'surface' not in mat:
            continue
        surface = mat['surface']
        if bpy.app.version < (5, 0, 0):
            mat.use_nodes = True
        nodes = mat.node_tree.nodes
        link = mat.node_tree.links.new
        bsdf = nodes.get("Principled BSDF")
        bsdf.inputs["Base Color"].default_value = mat.diffuse_color
        if surface in (4,5,6):
            bsdf.inputs["Emission Color"].default_value = mat.diffuse_color
            bsdf.inputs["Emission Strength"].default_value = 2
        if surface == 7:
            # World-space tartan at the same scale on the valance and tablecloth.
            coords = nodes.new("ShaderNodeNewGeometry")
            coords.location = (-890,240)
            checker = nodes.new("ShaderNodeTexChecker")
            checker.location = (-540,240)
            checker.inputs["Scale"].default_value = 30
            checker.inputs["Color1"].default_value = mat.diffuse_color
            checker.inputs["Color2"].default_value = (.97,.86,.75,1)
            link(coords.outputs["Position"], checker.inputs[0])
            link(checker.outputs[0], bsdf.inputs["Base Color"])
        if surface not in textures:
            continue
        tex = nodes.new("ShaderNodeTexImage")
        tex.image = bpy.data.images.load(str(OUT / (textures[surface]+'.webp')), check_existing=True)
        tex.location = (-590, 260)
        tex.projection = 'BOX'
        if surface in (4,10):
            link(tex.outputs[0], bsdf.inputs["Emission Color" if surface == 4 else "Base Color"])
        else:
            coords = nodes.new("ShaderNodeNewGeometry")
            scale = nodes.new("ShaderNodeVectorMath")
            coords.location, scale.location = (-1100,260), (-850,260)
            scale.operation = 'SCALE'
            scale.inputs['Scale'].default_value = .34 if surface == 3 else .46
            link(coords.outputs["Position"], scale.inputs[0])
            link(scale.outputs[0], tex.inputs[0])
            tint = nodes.new("ShaderNodeMixRGB")
            tint.location = (-245,260)
            tint.blend_type = 'MULTIPLY'
            tint.inputs[0].default_value = 1
            tint.inputs[2].default_value = mat.diffuse_color
            link(tex.outputs[0], tint.inputs[1])
            link(tint.outputs[0], bsdf.inputs["Base Color"])
    bpy.ops.file.pack_all()


bpy.ops.wm.read_factory_settings(use_empty=True)
OUT.mkdir(exist_ok=True)
collection = common = new_group('common')
furnish(box, cylinder)
entrance()
stove()
notices()
details(box, cylinder, object_mesh)
for style, name in enumerate(HUTS):
    collection = new_group(name)
    architecture(style)
    bpy.context.view_layer.update()
    tree, glass = scene_tree([common, collection])
    export(collection, tree)
    if style == 4:
        export(common, tree)
    bake_shade(tree, glass, name)
    collection.hide_viewport = collection.hide_render = style != 0
if '--' in sys.argv:
    preview()
    bpy.ops.wm.save_as_mainfile(filepath=sys.argv[sys.argv.index('--') + 1])
