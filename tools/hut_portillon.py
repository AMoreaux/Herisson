"""Refuge Jean Arlaud. Dining room and bookcase after the Jan Novak photographs.

The summer door, yellow surround, slatted dividers, flat metal pendants and
double windows are visible from either side. The floor plan joining them,
the winter landing and the furnished room upstairs are game interpretations.
"""

from math import cos, pi, sin

from hut_upper import upstairs


def _reading_room(box, cylinder):
    # The chalkboard and the open guide are also targets in refuge-layout.js.
    box('Fond du meuble', (-9.48,3.951,1.19), (4.22,.079,2.38), '#b05b48')
    for x in (-11.55,-10.36,-7.64):
        box('Joue de bibliothèque', (x,3.617,1.226), (.079,.704,2.452), 'wood')
    for z in (.082,.48,.915,2.375):
        box('Étagère', (-9.59,3.589,z), (4.06,.704,.058), 'wood')
        box('Chant', (-9.59,3.237,z), (4.06,.05,.058), 'beam')
    box('Encadrement ardoise', (-9,3.77,1.66), (2.675,.152,1.321), 'beam')
    box('Ardoise du Portillon', (-9,3.68,1.66), (2.56,.032,1.21), 'portillon-menu')
    box('Porte-craies', (-9,3.578,1.003), (2.68,.207,.041), 'wood')
    for i, mat in enumerate(('cream', '#f4c652', '#c4e6f4')):
        cylinder('Craie', (-9.65+.098*i,3.532,1.032), .011,.084,mat,(0,pi/2,0),6)

    colors = ('#386879','#ecdca4','#9e2722','#425341','#f8f2d5','#bd8852','#223045')
    for j in range(3):
        for i in range(15):
            h = .217+.018*((i*3+j)%7)
            x = -11.45+i*.07
            z = (.111,.509,.944)[j]+h*.5
            box('Guide pyrénéen', (x,3.563,z), (.061,.315,h), colors[(i*4+j)%7])
            for s in (-1,1):
                box('Filet de reliure', (x,3.4,z+s*h*.341), (.054,.013,.012),
                    'cream' if (i*4+j)%7 not in (1,4) else 'iron')
    for j in range(2):
        for i in range(6):
            for k in range(2+(i*3+j)%4):
                z = (.129,.527)[j]+.04*k
                p = (-10.09+.432*i,3.547+.046*sin(i+2*k),z)
                r = (0,0,.129*sin(i+3*k))
                box('Revue', p, (.33,.427,.036), colors[(i+k+j)%7], r)
                box('Couverture illustrée', (*p[:2],z+.02), (.276,.318,.006),
                    ('#cc8c67','#64819b','#798650')[k%3], r)
    for i in range(4):
        box('Carnet', (-9.95,3.447,.964+.035*i), (.453,.352,.034), colors[i], (0,0,.051*i))
    for s in (-1,1):
        angle = (0,-s*.134,0)
        x = -9.15+s*.175
        box('Guide ouvert', (x,3.438,.985), (.357,.428,.059), 'cream', angle)
        box('Coupe du massif', (x,3.5,1.017), (.296,.23,.006), '#5a8698', angle)
        for i in range(3):
            box('Légende', (x,3.275+i*.034,1.017), (.252,.013,.006), 'iron', angle)
    for x,mat in ((-8.42,'#ba6038'),(-8.142,'#ceb455')):
        cylinder('Pot', (x,3.427,1.022), .098,.156,mat,top=.125)
        cylinder('Bord du pot', (x,3.427,1.086), .131,.034,mat)
        cylinder('Creux', (x,3.427,1.104), .117,.004,'#522e23')
    for i in range(4):
        box('Pense-bête', (-11.24+i%2*.429,3.898,1.649+i//2*.357),
            (.361,.012,.281), 'cream', (0,.056*sin(i),0))
        box('Photo de course', (-11.24+i%2*.429,3.89,1.67+i//2*.357),
            (.313,.01,.175), colors[(i+3)%7], (0,.056*sin(i),0))


def _facade(box, x, y, angle, bays, door=False):
    # Horizontal distances along the wall are measured from the inner face.
    def part(label, u, v, z, width, depth, h, material):
        box(label, (x+u*cos(angle)-v*sin(angle),y+u*sin(angle)+v*cos(angle),z),
            (width,depth,h), material, (0,0,angle))

    for u in bays:
        part('Boiserie verte', u,.04,1.689,2.849,.064,1.682, 'accent')
        for side in (-1,1):
            center = u+side*.674
            part('Châssis', center,.104,1.688,1.179,.093,1.566, 'cream')
            part('Ouverture', center,.162,1.688,1.05,.036,1.431, 'glass')
            part('Meneau', center,.196,1.688,.053,.046,1.48, 'cream')
            part('Appui', center,.146,.891,1.208,.282,.076, 'wood')
        part('Convecteur', u,.117,.491,1.15,.188,.492, '#d3c7ac')
        part('Grille de façade', u,.221,.576,1.02,.024,.198, '#837770')
        for i in range(8):
            part('Lame', u,.244,.49+.024*i,1.032,.021,.009, 'cream')
    if door:
        u = 2.173
        part('Porte jaune', u,.104,1.17,1.59,.154,2.34, '#dfb632')
        part('Menuiserie', u,.188,1.11,1.25,.056,2.22, '#ccc4aa')
        for z,h in ((.515,.824),(1.618,1.025)):
            part('Vitrage', u,.235,z,1.051,.042,h, 'glass')
        part('Serrure', u-.557,.267,1.053,.091,.056,.25, 'iron')
        part('Béquille', u-.477,.311,1.05,.229,.056,.042, 'brass')
        part('Secours', u,.161,2.487,.512,.167,.243, 'iron')
        part('Veilleuse', u,.262,2.487,.462,.035,.178, 'lamp')


def _hall(box, cylinder, dining):
    box('Dallage', (-3.5,0,-.07), (19,8,.14), 'tiles')
    for side in (-1,1):
        box('Lambris', (-3.5,side*4.06,1.675), (19,.12,3.35), 'wood')
        box('Plinthe', (-3.5,side*3.966,.09), (19,.068,.18), 'beam')
    box('Pignon ouest', (-13.06,0,1.675), (.12,8.24,3.35), 'wood')
    box('Pignon est', (6.06,1.2,1.675), (.12,5.6,3.35), 'wood')
    box('Plafond', (-3.5,1.2,3.43), (19,5.6,.16), 'wood')
    box('Plafond entrée', (-5.7,-2.8,3.43), (14.6,2.4,.16), 'wood')
    _facade(box, 0,-4,0,(-11.336,-7.915))
    _facade(box, -13,0,-pi/2,(2.455,-.407))
    _facade(box, 6,0,pi/2,(.697,))
    # The summer door is seen from both tables and shelves in the two photos.
    _facade(box, -13,4.81,-pi/2,(),door=True)
    box('Tablette fenêtre', (5.597,.913,.826), (.533,2.4,.083), 'pine')
    for y in (-.166,1.98):
        box('Pied de tablette', (5.661,y,.394), (.381,.084,.788), 'wood')
    for i in range(3):
        box('Livre de passage', (5.57,.571,.898+.054*i), (.361,.474,.053),
            ('#bb8045','#dbc898','#4b6175')[i],(0,0,.065*i))
    cylinder('Pot à crayons', (5.643,1.363,.953), .081,.171,'beam',sides=10)
    for i in range(6):
        cylinder('Crayon', (5.643+.044*cos(i),1.363+.044*sin(i),1.027), .009,.216,
            ('red','brass','iron')[i%3],(.131*i-.35,0,0),6)
    for i in range(19):
        z = .222+i*.157
        box('Joint du lambris', (-12.993,0,z), (.013,8,.009), 'beam')
        for side in (-1,1):
            box('Joint du lambris', (-9.5,side*3.993,z), (7,.013,.009),'beam')
    # The small fire extinguisher stands beside the left end of the shelves.
    cylinder('Extincteur', (-11.896,3.581,.475), .122,.681,'red')
    cylinder('Épaulement', (-11.896,3.581,.849), .122,.068,'red',top=.056)
    cylinder('Base caoutchouc', (-11.896,3.581,.149), .129,.053,'iron')
    box('Étiquette', (-11.896,3.465,.533), (.118,.024,.295), 'cream')
    for i in range(5):
        box('Consigne', (-11.896,3.447,.461+i*.039), (.092,.014,.017),'red')
    box('Détendeur', (-11.907,3.581,.914), (.235,.051,.056), 'iron')
    box('Gâchette', (-11.819,3.581,.951), (.159,.037,.023), 'red',(0,-.238,0))
    cylinder('Lance', (-12.044,3.581,.728), .019,.416,'iron')
    # Photo postcards pinned to the coloured strip between the window pairs.
    box('Bandeau', (-9.625,-3.96,1.698), (.627,.085,1.664), 'accent')
    for i in range(6):
        x,z = -9.759+.26*(i%2),1.49+.221*(i//2)
        r = (0,.107*sin(i),0)
        box('Carte postale', (x,-3.905,z), (.247,.021,.167), 'cream',r)
        box('Photographie', (x,-3.892,z+.01), (.215,.012,.124),
            ('#527987','#baa56b','#658467')[i%3],r)
    for x in (-12.581,-9.984,-7.103,-5.985,-2.186,.042,3.184,5.659):
        east = x>1.6
        box('Solive', (x,1.2 if east else 0,3.252), (.174,5.6 if east else 8,.196),'beam')
    for y in (-2.43,.312,2.807):
        box('Poutre', (-5.7 if y<-1.6 else -3.5,y,3.079),
            (14.6 if y<-1.6 else 19,.235,.273), 'beam')
    # Keep the rear pendant clear of the suspended library sign.
    for y, aisle in ((-.834, -.831), (1.824, 2.38)):
        for x in (-11.318,-8.13,-4.034,aisle,4.2):
            cylinder('Cache-fil', (x,y,3.322),.086,.053,'iron')
            cylinder('Suspente', (x,y,2.986),.014,.66,'iron',sides=6)
            cylinder('Chapeau', (x,y,2.64),.343,.12,'beam',sides=20,top=.084)
            cylinder('Réflecteur', (x,y,2.574),.341,.021,'lamp',sides=20)
            cylinder('Douille', (x,y,2.524),.046,.094,'cream')
            cylinder('Ampoule', (x,y,2.4),.039,.174,'lamp',sides=10,top=.048)
            for s in (-1,1):
                box('Étrier', (x+.076*s,y,2.473), (.008,.01,.222),'brass',(0,-.36*s,0))
                box('Étrier', (x+.061*s,y,2.302), (.008,.01,.165),'brass',(0,.77*s,0))

    for x in (-3.89,-8.11):
        dining(4,(x,-.665))
    # A bare continuation of the communal table towards the western window.
    box('Plateau', (-11.137,-.665,.76), (2.306,.84,.082), 'wood')
    for i in (-1,1):
        box('Banc', (-11.137,-.665+i*.69,.446), (2.25,.343,.072), 'wood')
        for j in (-1,1):
            box('Pied de table', (-11.137+j*.946,-.665+i*.29,.37), (.104,.102,.74), 'wood')
            box('Tréteau', (-11.137+j*.88,-.665+i*.69,.211), (.108,.335,.425), 'wood')
    box('Pilier', (-10.015,.227,1.505), (.24,.24,3.01), 'beam')
    box('Affiche', (-9.889,.227,2.23), (.015,.215,.321), '#e9cd89')
    for j in range(4):
        box('Programme', (-9.88,.227,2.31-.04*j), (.008,.16,.017), 'iron')
    for z in (.147,1.239,2.289,2.917):
        box('Traverse', (-11.509,.284,z), (1.849,.074,.083), 'wood')
    for i in range(10):
        x = -12.392+.196*i
        box('Claustra', (x,.285,1.466), (.085,.107,2.925), 'wood')
        box('Crochet', (x,.186,2.267), (.019,.12,.02), 'iron')
        box('Crochet', (x,.131,2.302), (.019,.027,.076), 'iron')
    for x in (-.81,1.43):
        cylinder('Tige', (x,1.89,3.057), .015,.586,'iron',sides=8)
    box('Cadre du panneau', (.31,1.89,2.574), (2.91,.094,.472), 'wood')
    for s in (-1,1):
        box('Orientation', (.31,1.89+s*.055,2.574), (2.82,.024,.401), 'wayfinding')
    _reading_room(box,cylinder)


def _winter_landing(box, cylinder, dorm):
    # Winter access is documented from outside. The inner face and its
    # connection to the summer stairs are a reconstruction for this room.
    def timber(name, pos, size, material, rot=(0,0,0)):
        x,y,z = pos
        if name in ('Coffre','Assise') or (x<8 and y>3 and z>3.5):
            return
        if name in ('Fenêtre de toit','Dormant','Traverse') and rot[0]:
            return
        if name in ('Palier','Cage','Cage haute','Pignon','Façade haute','Refend','Imposte'):
            material = 'pine'
        if name in ('Tapis','Liseré'):
            return
        box(name,pos,size,material,rot)

    def fittings(name, pos, *args, **kwargs):
        if name not in ('Couette roulée','Pli'):
            cylinder(name,pos,*args,**kwargs)

    upstairs(4,timber,fittings,dorm)
    box('Châssis d’hiver', (7,3.939,4.065), (1.51,.114,2.33), 'beam')
    box('Porte d’hiver', (7,3.854,4.016), (1.326,.083,2.232), '#66777c')
    box('Consignes du local d’hiver', (7,3.791,4.62), (.429,.036,.305), 'iron')
    box('Notice', (7,3.766,4.62), (.404,.022,.28), 'cream')
    for i in range(5):
        box('Texte', (7,3.75,4.718-i*.051), (.319,.012,.017),
            'red' if i==0 else 'beam')
    for y in (3.882,3.954):
        box('Montant acier',(6.211,y,4.082),(.083,.074,2.364),'iron')
    # A strip window onto the gable landing and its galvanised railing.
    box('Baie du palier', (6.138,1.642,4.612), (.089,2.042,1.395), 'beam')
    box('Vitrage', (6.202,1.642,4.612), (.046,1.85,1.217),'glass')
    for y in (1.02,1.589,2.279):
        box('Montant acier', (6.234,y,4.608), (.042,.042,1.23), 'iron')
    for z in (4.11,4.385):
        box('Barreau acier', (6.246,1.642,z), (.044,1.88,.039),'iron')
    box('Garde-corps', (6.26,1.42,4.515), (.045,1.55,.053), '#919996', (.657,0,0))
    box('Barre antipanique', (7,3.705,3.86), (1.103,.073,.059), 'iron')
    box('Paillasson', (7,2.757,2.913), (1.4,.975,.026), 'beam')
    for i in range(9):
        box('Grille', (7,2.36+.098*i,2.929), (1.358,.023,.009), '#a3a29d')
    # A folded blanket sits on a spare bunk.
    for i in range(3):
        box('Couverture pliée', (11.99,3.372,3.539+i*.052), (.72,.7,.05),
            ('#944936','#cd8e67','#a5483d')[i])
        box('Galon', (12.196,3.372,3.54+i*.052), (.055,.706,.054),'cream')
    for x in (9.32,11.39):
        box('Liseuse', (x,-3.762,4.234), (.426,.17,.097), 'iron')
        box('Diffuseur', (x,-3.66,4.223), (.35,.039,.07), 'lamp')
        for j in range(4):
            box('Casier', (x-.72+j*.48,-3.386,3.028), (.455,.847,.239), 'wood')
            box('Poignée', (x-.72+j*.48,-2.948,3.068), (.114,.034,.052), 'iron')


def portillon(box, cylinder, dining, upper_bunks):
    _hall(box,cylinder,dining)
    _winter_landing(box,cylinder,upper_bunks)
