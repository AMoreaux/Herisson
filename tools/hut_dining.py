"""Public dining rooms, west of the lobby. Coordinates are Blender metres."""

from math import sin, cos, pi


def restaurant(style, box, cylinder, dining):
    """The first two tables must stay registered to the seated characters."""
    hospice = style == 0
    west = -17 if hospice else -12
    length, center = -6-west, (west-6)/2
    wall = 'cream' if hospice else 'mural'
    box('Dallage', (center,0,-.07), (length,8,.14), 'tiles' if hospice else 'taupe')
    box('Plafond', (center,0,3.43), (length,8,.16), 'cream' if hospice else 'wood')
    box('Façade sur terrasse', (center,-4.06,1.68), (length,.12,3.36), wall)
    box('Mur du fond', (west-.06,0,1.68), (.12,8.24,3.36), wall)
    box('Plinthe', (west+.025,0,.08), (.06,8,.16), 'beam')
    box('Plinthe', (center,-3.97,.08), (length,.066,.16), 'beam')
    dining(style)

    spots = (-8.11,-11.90,-15.32) if hospice else (-7.55,-10.65)
    for x in spots:
        for y in (-1.05,2.13):
            cylinder('Encastrement', (x,y,3.327), .13,.046, 'iron', sides=16)
            cylinder('Opaline', (x,y,3.297), .108,.019, 'lamp', sides=16)

    # A row of terrace doors in Luchon, smaller recessed windows at La Renclusa.
    for x in ((-8.25,-11.45,-14.65) if hospice else (-7.6,-10.45)):
        w, low, high = (2.12,.08,2.67) if hospice else (1.42,.97,2.41)
        z, h = (low+high)*.5, high-low
        box('Dormant', (x,-3.941,z), (w+.19,.138,h+.16), 'beam' if hospice else 'cream')
        box('Baie', (x,-3.854,z), (w,.046,h), 'glass')
        for side in (-1,1):
            box('Montant', (x+side*w*.5,-3.829,z), (.076,.078,h), 'wood' if hospice else 'iron')
        if hospice:
            box('Meneau', (x,-3.826,z), (.089,.098,h), 'beam')
            for side in (-1,1):
                box('Allège', (x+side*.525,-3.81,.278), (.978,.076,.4), 'beam')
                box('Traverse', (x+side*.525,-3.806,2.098), (.978,.084,.066), 'beam')
            box('Serrure', (x,-3.762,1.04), (.07,.049,.218), 'iron')
            box('Béquille', (x+.068,-3.712,1.065), (.18,.064,.043), 'brass')
            # Bunched red and white valance, each fold catching light differently.
            cylinder('Tringle', (x,-3.718,2.76), .018,2.51, 'iron', (0,pi/2,0), 8)
            for i in range(-10,11):
                a = x+.113*i
                drop = .247 + .063*cos(i*.712)
                y = -3.72 + .023*cos(i*pi)
                tilt = .39*cos(i*pi)
                box('Cantonnière', (a,y,2.76-drop/2), (.127,.052,drop), 'gingham', (0,0,tilt))
                box('Galon', (a,y,2.76-drop), (.127,.057,.032), 'red', (0,0,tilt))
        else:
            box('Imposte', (x,-3.824,1.922), (w,.081,.099), 'iron')
            box('Tablette', (x,-3.815,.934), (w+.25,.32,.068), 'cream')
            box('Radiateur', (x,-3.886,.493), (1.24,.156,.574), '#d2cac1')
            for i in range(-9,10):
                box('Ailette', (x+i*.063,-3.81,.498), (.048,.07,.558), 'cream')

    if hospice:
        for x in (-11.90,-15.32):
            dining(style, (x,-.665))
        _auberge(box, cylinder)
    else:
        _comedor(box, cylinder)


def _auberge(box, cylinder):
    # The long axis of columns follows two 3.20 m bays of the 2009 drawings.
    box('Mur du buffet', (-11.5,4.06,1.68), (11,.12,3.36), 'cream')
    box('Retombée', (-11.5,1.15,3.232), (11,.33,.238), '#6a6661')
    for x in (-7.65,-14.05):
        cylinder('Colonne', (x,1.15,1.577), .18,3.154, '#9d9790', sides=24)
        for z,h in ((.09,.18),(1.524,.043),(3.056,.121)):
            cylinder('Frette', (x,1.15,z), .19,h, '#736e68', sides=24)
    for i in range(1,18):
        box('Profil du faux plafond', (-6-.604*i,0,3.343), (.011,8,.016), '#ccc9c2')
    for i in range(-6,7):
        box('Profil du faux plafond', (-11.5,.604*i,3.341), (11,.011,.016), '#ccc9c2')

    # Timber bracing, gallery of alpine landscapes and the breakfast buffet.
    for x in (-16.71,-11.67,-6.49):
        box('Poteau', (x,3.894,1.674), (.16,.234,3.348), 'wood')
        for side in (-1,1):
            if -16.7 < x+.724*side < -6.1:
                box('Aisselle', (x+.33*side,3.896,2.94), (.121,.14,1.02), 'wood', (0,.71*side,0))
    for x,sky,sun in ((-15.62,'#ce8668',-.26),(-13.02,'#86b4c6',.256),
                      (-10.38,'#d7ad71',-.124),(-7.91,'#67749b',.203)):
        box('Cadre', (x,3.933,1.99), (1.127,.106,.827), 'beam')
        box('Passe-partout', (x,3.877,1.99), (1.022,.03,.727), 'cream')
        box('Ciel', (x,3.857,1.99), (.935,.018,.57), sky)
        cylinder('Soleil', (x+sun,3.843,2.122), .076,.018, '#ffdc89', (pi/2,0,0), 14)
        for side in (-1,1):
            size = .279+.052*sin(x*side)
            box('Sommet', (x+side*.152,3.82+side*.01,1.714+size*.708),
                (size,.012,size), '#41596b' if side>0 else '#657888', (0,pi/4,0))
        box('Forêt', (x,3.8,1.807), (.94,.022,.204), '#34524a')
        box('Lac', (x,3.783,1.76), (.94,.014,.11), '#346880')
    box('Bahut', (-11.57,3.562,.473), (9.08,.64,.946), 'beam')
    box('Dessus ciré', (-11.57,3.515,.966), (9.221,.862,.075), 'wood')
    for i in range(16):
        x = -15.79 + i*.562
        box('Panneau', (x,3.234,.485), (.514,.047,.764), 'wood')
        box('Poignée', (x,3.194,.778), (.085,.055,.047), 'brass')
    for x in (-15.37,-12.97,-9.99,-7.57):
        _plates(box, cylinder, x,3.46,1.004)
        _thermos(box, cylinder, x+.286,3.46,1.004)
        _thermos(box, cylinder, x+.547,3.46,1.004)
    for x in (-13.05,-9.85):
        # Wooden trophy and splayed antlers between the glazed doors.
        box('Écusson', (x,-3.936,1.901), (.231,.153,.231), 'beam', (0,pi/4,0))
        cylinder('Trophée', (x,-3.77,1.87), .046,.26, '#d7bb8d', (.44,0,0), 8,.098)
        for side in (-1,1):
            for dx,z,angle,h in ((.118,2.041,.817,.22),(.27,2.204,.56,.27),
                                 (.35,2.397,.23,.184),(.197,2.24,-.143,.179),
                                 (.391,2.332,1.16,.176)):
                cylinder('Andouiller', (x+side*dx,-3.748,z), .021,h,'beam',(0,side*angle,0),6,.011)
    # A high two-leaf kitchen door and its small round windows.
    box('Encadrement', (-16.946,1.572,1.228), (.12,2.217,2.456), 'beam')
    for side in (-1,1):
        y = 1.572+.512*side
        box('Vantail', (-16.866,y,1.191), (.095,1.011,2.382), '#51766b')
        box('Plaque de poussée', (-16.801,y-.38*side,1.16), (.058,.127,.414), '#c4c1b6')
        cylinder('Hublot', (-16.799,y,1.69), .21,.055, 'brass', (0,pi/2,0), 24)
        cylinder('Verre dépoli', (-16.766,y,1.69), .172,.017, '#35434a', (0,pi/2,0), 24)
    box('Imposte', (-16.91,1.572,2.63), (.09,.498,.142), 'lamp')
    # The potted shrub beside the kitchen door stays outside the walking aisle.
    cylinder('Pot', (-16.778,-.221,.199), .121,.398, '#a35f42', sides=12, top=.172)
    cylinder('Tronc', (-16.778,-.221,.791), .041,.931, 'beam', sides=8)
    for i in range(19):
        x, y = -16.778+.06*sin(i*1.76), -.221+.109*cos(i*1.76)
        cylinder('Feuillage', (x,y,1.04+i*.041), .112,.377,
                 ('#244837','#52733d','#36674f')[i%3], (.84*cos(i*1.76),.44*sin(i*1.76),0), 6,.014)


def _plates(box, cylinder, x, y, z):
    for i in range(6):
        cylinder('Assiette', (x,y,z+.016+i*.024), .104,.032, 'cream', sides=12, top=.146)
    cylinder('Filet', (x,y,z+.156), .138,.006, 'accent', sides=12)
    cylinder('Faïence', (x,y,z+.16), .127,.006, 'cream', sides=12)


def _thermos(box, cylinder, x, y, z):
    cylinder('Verseuse', (x,y,z+.143), .073,.286, '#c6caca', sides=12, top=.091)
    cylinder('Couvercle', (x,y,z+.31), .096,.053, 'iron', sides=12, top=.063)
    cylinder('Bouton', (x,y,z+.35), .034,.026, 'red', sides=10)
    for h in (.113,.262):
        box('Attache', (x+.11,y,z+h), (.076,.025,.025), 'iron')
    box('Anse', (x+.144,y,z+.188), (.025,.025,.17), 'iron')


def _comedor(box, cylinder):
    # Dark slatted ceiling with two shallow slopes and a hanging projector.
    for side in (-1,1):
        box('Pan', (-9,3.322*side,3.052), (6,1.579,.089), 'wood', (-side*.422,0,0))
        box('Corniche', (-9,3.917*side,2.711), (6,.136,.099), 'beam')
    for i in range(-21,22):
        box('Joint du lambris', (-9,.119*i,3.346), (6,.008,.016), 'beam')
    box('Poutre', (-9,0,3.239), (.149,5.51,.196), 'beam')
    cylinder('Fixation', (-9,0,3.026), .033,.313, 'iron', sides=8)
    box('Projecteur', (-9,0,2.859), (.314,.391,.131), 'iron')
    cylinder('Objectif', (-9.177,.074,2.847), .056,.068, '#457282', (0,pi/2,0))
    for i in range(23):
        box('Rideau', (-11.92+.036*(i%2),-1.11+i*.101,1.266),
            (.082,.114,2.532), '#4a3c39' if i%2 else '#29282d')
    box('Écran enroulé', (-11.828,0,2.55), (.083,2.51,.974), '#d8d6cb')
    for z in (2.06,3.04):
        box('Barre', (-11.801,0,z), (.075,2.577,.074), 'iron')

    # Keep the service hatch open to a shallow, illuminated kitchen.
    steel = '#b6bec2'
    box('Cuisine', (-9,5.658,1.677), (6,.111,3.354), 'cream')
    box('Plafond de cuisine', (-9,4.849,3.403), (6.1,1.798,.119), 'cream')
    for side in (-1,1):
        box('Retour de cuisine', (-9+side*2.965,4.844,1.68), (.09,1.84,3.36), 'cream')
        box('Cloison', (-9+side*2.69,4.042,1.68), (.62,.132,3.36), 'mural')
        box('Néon', (-9+side*1.617,4.569,2.696), (1.138,.102,.069), 'lamp')
    box('Linteau', (-9,4,2.988), (4.879,.196,1.073), 'beam')
    box('Bandeau', (-9,3.862,2.518), (4.861,.17,.184), 'wood')
    for i in range(4):
        box('Montant', (-11.386+1.59*i,3.797,1.738), (.123,.172,1.43), 'beam')
    box('Passe-plat', (-9,3.68,.514), (4.772,.682,1.028), 'beam')
    for i in range(35):
        box('Lambris', (-11.312+i*.136,3.307,.502), (.127,.083,.977), 'wood')
    box('Dessus', (-9,3.584,1.052), (4.964,1.041,.072), 'wood')
    for x in (-10.945,-10.52,-8.756,-7.907):
        _plates(box, cylinder, x,3.39,1.088)
    for x in (-7.38,-7.064,-6.81):
        _thermos(box, cylinder, x,3.406,1.088)
    box('Fourneau', (-9,5.12,.55), (4.706,.874,1.1), steel)
    box('Piano', (-9,5.104,1.11), (4.721,.897,.057), 'iron')
    box('Hotte', (-9.39,5.084,2.437), (2.989,.972,.52), steel)
    box('Filtre', (-9.39,5.047,2.165), (3.012,.994,.052), 'iron')
    box('Éclairage de hotte', (-9.39,4.564,2.158), (2.843,.054,.037), 'lamp')
    for i in range(3):
        x = -10.16+i*.819
        cylinder('Marmite', (x,5.013,1.287), .23,.299, steel, sides=16)
        cylinder('Couvercle', (x,5.013,1.449), .241,.051, '#d0d5d7', sides=16, top=.14)
        cylinder('Bouton', (x,5.013,1.498), .052,.062, 'iron', sides=8)
        for side in (-1,1):
            box('Anse', (x+.269*side,5.013,1.368), (.149,.056,.047), 'iron')
    box('Réfrigérateur', (-7.36,5.062,1.239), (.843,.778,2.478), steel)
    for z in (1.211,1.985):
        box('Porte inox', (-7.36,4.63,z), (.821,.112,.749), '#90989d')
        box('Poignée', (-7.684,4.538,z), (.042,.093,.438), 'iron')
