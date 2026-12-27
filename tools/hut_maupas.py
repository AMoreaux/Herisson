"""Maupas. Jan Novak's 2018 dining room and the three communal sleeping decks."""

from math import cos, sin, pi

PINK = '#c72263'
RASPBERRY = '#e63582'
STEEL = '#a6adb5'
HONEY = '#de9e21'
CLOTH = '#fdf9e7'


def _dresser(box, cylinder, patch):
    # The paper map is pinned to the lower door. Keep it at the exact
    # coordinates of the shared map so both the texture and touch ray agree.
    for x, w in ((.53, 1.79), (2.44, 1.85)):
        box('Porte framboise', (x, 3.69, .43), (w, .135, .83), PINK)
        box('Porte du haut', (x, 3.812, 2.71), (w, .14, .92), RASPBERRY)
        for z in (.64, 2.47):
            box('Poignée', (x-w/2+.116, 3.59 if z < 1 else 3.708, z), (.028,.081,.21),'iron')
        for side in (-1,1):
            box('Montant laqué', (x+side*w*.5,3.713,1.58),(.058,.096,3.155),CLOTH)
        for j in (-1,1):
            a=x+j*.318
            box('Affiche', (a,3.733,2.733),(.508,.013,.636),CLOTH)
            box('Titre', (a,3.724,2.952),(.422,.008,.063),'#72959e')
            for k in range(6):
                box('Texte', (a,3.722,2.861-k*.064),(.339+.048*cos(k),.008,.015),'#737981')
    for s in (-1,1):
        box('Encadrement rose', (2.44+s*.861,3.78,1.58), (.083,.07,1.33),PINK)
        box('Cadre carte', (2.44,3.78,1.58+s*.626), (1.76,.07,.072),PINK)
    for i in range(3):
        x=-4.795+1.62*i
        box('Crédence blanche',(x,2.084,.531),(1.621,.052,.99),CLOTH)
        box('Toile cirée',(x,2.048,1.009),(1.621,.012,.075),'dots')
        if i==2:
            for side in (-1,1):
                box('Porte', (x+side*.389,2.041,.51),(.756,.04,.822),PINK)
                box('Loquet', (x+side*.093,1.993,.769),(.034,.079,.151),'iron')
        else:
            waves=[[(1.616*(j/96-.5),-.036*cos(j*pi/4+.28*t),
                     .953-.845*t+(.021*cos(j*.31)+.009*sin(j))*t)
                    for j in range(97)] for t in (0,.12,.87,1)]
            patch('Rideau plissé', (x,2.007,0),waves, RASPBERRY if i else '#b61954')
    # Earthenware, tin cans and stacked bowls above the sink.
    for z in (2.11,2.54,2.98):
        box('Tablette',(-4.89,3.765,z),(1.78,.402,.043),'pine')
        box('Chant',(-4.89,3.552,z),(1.79,.029,.052),'red')
        for i in range(7):
            x=-5.603+.232*i
            if z==2.11:
                for j in range(3):
                    cylinder('Bol vernissé',(x,3.693,z+.069+.061*j),.063,.093,'#a95938',sides=10,top=.107)
                    cylinder('Liseré',(x,3.693,z+.113+.061*j),.108,.008,CLOTH,sides=10)
            else:
                cylinder('Conserve',(x,3.689,z+.145),.09,.237,(CLOTH,'#cc5539','#e1b550')[i%3],sides=10)
                cylinder('Couvercle',(x,3.689,z+.261),.092,.014,STEEL,sides=10)


def _number(box, x, z, number):
    # Painted strokes on the front rail, viewed from +Y.
    digits = ('abcdef','bc','abged','abgcd','fgbc','afgcd','afgecd','abc','abcdefg','abcdfg')
    for k,d in enumerate(str(number)):
        a=x+(.049-k*.098 if number==10 else 0)
        for stroke in digits[int(d)]:
            if stroke in 'agd':
                box('Numéro peint',(a,-1.932,z+.061*(1-'agd'.index(stroke))),(.066,.007,.011),'#95321e')
            else:
                box('Numéro peint',(a+(.032 if stroke in 'fe' else -.032),-1.932,z+(.032 if stroke in 'fb' else -.032)),(.012,.007,.065),'#305f60' if number%2 else '#95321e')


def _dormitory(box,cylinder,patch):
    # Each place faces the aisle, the pillow against the plaster wall.
    for i in range(4):
        x=(6.71,9.17,12.45,14.91)[i]
        box('Madrier',(x,-1.97,1.601),(.106,.164,3.202),'wood')
        for z in (1.55,2.72):
            box('Contrefiche',(x,-2.16,z-.232),(.097,.109,.466),'wood',(-.72,0,0))
    for j in range(3):
        z=.38+1.17*j
        box('Bat-flanc',(10.81,-2.976,z),(8.2,2.025,.112),'pine')
        box('Rive',(10.81,-1.998,z),(8.205,.122,.205),'pine')
        for i in range(10):
            x=7.12+i*.82
            _number(box,x,z,10-i)
            box('Solive',(x,-2.982,z-.094),(.079,1.906,.096),'wood')
            box('Matelas',(x,-2.99,z+.139),(.801,1.937,.154),('#70adbb','#c1cc6d','#d88e82')[(i+2*j)%3])
            box('Niche',(x,-3.985,z+.554),(.314,.042,.131),'#898f8f')
            # Rounded, soft edges. Leave the three animated beds free.
            occupied=i==2 and j==0 or i==4 and j<2
            for top in (1,-1):
                grid=[]
                for b in range(-3,4):
                    v=b/3
                    grid.append([(.31*(1-.067*v*v)*a/4,.179*v,
                                   top*(.037+.069*(1-(a/4)**2)*(1-v*v))) for a in range(-4,5)])
                patch('Oreiller blanc',(x,-3.703,z+.286),grid if top==1 else grid[::-1],CLOTH)
            if occupied:
                continue
            tone=('#20345b','#deba3c','#984249','#347576')[(i+2*j)%4] if j else '#243761'
            for k in (0,1):
                grid=[]
                for b in range(13):
                    t=b*pi/6
                    grid.append([(.352*a/4, (.291-.01*(a/4)**2)*cos(t),
                                  .069*sin(t)+.008*cos(a*1.35+i)) for a in range(-4,5)])
                patch('Couverture pliée',(x,-3.155,z+.289+.107*k),grid,tone)
                for side in (-1,1):
                    box('Ourlet',(x+.322*side,-3.155,z+.355+.107*k),(.031,.457,.011),CLOTH)
            for k in (-1,0,1):
                box('Motif',(x+k*.105,-3.128,z+.466),(.041,.045,.009),CLOTH,(0,0,pi/4))
    for x in (6.97,10.81,14.38):
        for side in (-1,1):
            box('Rail aluminium',(x+.198*side,-1.794,1.58),(.044,.067,3.16),STEEL)
            for z in (.38,1.55,2.72):
                box('Attache',(x+.198*side,-1.866,z),(.032,.19,.055),STEEL)
        for j in range(10):
            box('Échelon plat',(x,-1.79,.245+.287*j),(.404,.093,.041),STEEL)
    # Red curtain visible in the winter view of the hut.
    cylinder('Tringle',(14.834,.18,2.43),.022,1.826,'wood',(pi/2,0,0))
    for i in range(22):
        box('Rideau rouge',(14.824+.022*cos(i*pi),-.65+.079*i,1.254),(.05,.101,2.24),'#992636',(0,0,.41*cos(i*pi)))
    for i in (0,3,7,9):
        box('Réserve',(7.12+i*.82,-2.47,.106),(.648,.69,.209),'#c59756')
        box('Étiquette',(7.12+i*.82,-2.117,.106),(.313,.021,.127),CLOTH)


def maupas(box,cylinder,dining,patch):
    box('Sol minéral',(4.5,0,-.07),(21,8,.14),'slate')
    box('Plafond',(4.5,0,3.563),(21,8,.126),CLOTH)
    for y in (-4.06,4.06):
        box('Mur enduit',(4.5,y,1.75),(21,.12,3.5),'plaster')
        box('Peinture moutarde',(0,y*.981,.508),(12,.062,1.016),HONEY)
    for x in (-6.06,15.06):
        box('Pignon',(x,0,1.75),(.12,8,3.5),CLOTH)
    for y,h in ((-1.675,4.65),(3.263,1.474)):
        box('Cloison',(6,y,1.75),(.126,h,3.5),CLOTH)
        box('Soubassement',(5.916,y,.513),(.064,h,1.026),HONEY)
    box('Linteau',(6,1.588,2.952),(.15,1.877,1.1),CLOTH)
    for y in (.65,2.526):
        box('Huisserie',(6,y,1.22),(.191,.079,2.44),PINK)
    box('Plaque de porte',(5.894,1.588,2.655),(.073,1.547,.398),'iron')
    for z in (2.58,2.702):
        box('Symbole lit',(5.842,1.588,z),(.025,.434,.051),CLOTH)
        box('Oreiller',(5.841,1.722,z+.043),(.022,.103,.051),CLOTH)
    for y in (1.35,1.823):
        box('Pied',(5.841,y,2.635),(.022,.033,.31),CLOTH)
    for x in (-4,-.14,3.91,8.2,11.38,13.93):
        for y in (-1.1,1.89):
            cylinder('Plafonnier',(x,y,3.445),.226,.112,CLOTH)
            cylinder('Verre dépoli',(x,y,3.38),.199,.045,'lamp')
    # Two double casements and round sconce visible on the 2011 reverse
    # angle, the cloth and cupboard colours follow the 2018 summer views.
    for x in (2.47,4.78):
        box('Cadre',(x,-3.942,1.744),(1.392,.103,1.266),'pine')
        box('Vitre',(x,-3.873,1.744),(1.224,.047,1.108),'glass')
        box('Montant',(x,-3.826,1.744),(.071,.044,1.12),'pine')
        for side in (-1,1):
            box('Tringle',(x+.316*side,-3.81,2.218),(.607,.017,.025),'brass')
            for k in range(9):
                box('Rideau',(x+.311*side+.067*(k-4),-3.791,2.174),(.068,.021,.132+.035*sin(k*.85)),CLOTH,(0,0,.2*sin(k*2)))
    cylinder('Applique',(3.61,-3.897,2.63),.199,.186,'pine',(pi/2,0,0),24)
    cylinder('Opaline',(3.61,-3.789,2.63),.163,.041,'lamp',(pi/2,0,0),24)
    box('Convecteur',(5.796,-1.58,.706),(.196,1.63,.65),'#ccbfb1')
    for i in range(22):
        box('Ailette',(5.695,-2.337+i*.072,.706),(.044,.045,.607),CLOTH)
    box('Paysage',(5.837,-1.569,2.215),(.078,1.437,.804),'pine')
    box('Ciel',(5.783,-1.569,2.215),(.043,1.325,.704),'#99c9d2')
    for layer,material in enumerate(('#e0eef4','#5893a4','#2e6968')):
        patch('Massif',(5.746-.014*layer,-1.569,2.215),
              [[(0,.65*i/12,.077+.151*cos(i*.49+layer)+.044*sin(i*1.72)-.126*layer if upper else -.334)
                for i in range(-12,13)] for upper in (False,True)],material)
    colors=('#314d91',CLOTH,'#a0282a','#288473','#e6b332')
    for side in (-1,1):
        for i in range(14):
            y=(i+.5)*.331-3.913
            z=3.381-.386*sin(pi*(i+.5)/14)
            x=3.15+1.236*side
            box('Cordon',(x,y,z),(.014,.357,.014),'beam',(-.256*cos(i*pi/14),0,0))
            patch('Drapeau',(x,y,z),[[(-.056*t+.023*cos(j+t+i), (j-2)*.072,
                   -.372*t-.026*cos(i*pi/14)*(j-2)+.018*sin(j*2.1)*t)
                   for j in range(5)] for t in (0,.28,.8,1)],colors[(i+side)%5])
    for x in (8.65,11.58):
        box('Cadre',(x,3.927,1.701),(1.681,.147,1.429),'pine')
        box('Vitre',(x,3.841,1.701),(1.537,.054,1.29),'glass')
        box('Traverse',(x,3.791,1.75),(1.55,.069,.059),'pine')
    box('Jupe moutarde',(-5.96,0,.542),(.082,8,1.084),HONEY)
    for y in (-1.61,.376):
        box('Cadre',(-5.927,y,1.806),(.146,1.74,1.4),'pine')
        box('Baie',(-5.818,y,1.806),(.079,1.554,1.26),'glass')
        for j in range(19):
            box('Cantonnière',(-5.729,y+(j-9)*.081,2.29),(.046,.089,.235+.04*cos(j)),CLOTH,(0,0,.284*sin(j)))
    dining(5)
    dining(5,(3.89,-2.823))
    for x,y in ((-2.332,-.665),(2.321,-.665),(2.321,-2.823)):
        box('Tabouret',(x,y,.45),(.377,.377,.055),'pine')
        for side in (-1,1):
            for d in (-1,1):
                box('Tube',(x+.157*side,y+.157*d,.22),(.027,.027,.441),STEEL)
    _dresser(box,cylinder,patch)
    _dormitory(box,cylinder,patch)
