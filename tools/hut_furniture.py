"""Refuge furnishings, in metres. The open aisle is on the -Y side."""

from math import atan2, cos, hypot, pi, sin, tau

COPPER, STEEL, INK = "copper", "steel", "#202933"
MUSTARD, FIR, BLUE = "#efa83c", "#25594c", "#487494"
FACING = (pi / 2, 0, 0)
ALONG = (0, pi / 2, 0)


def furnish(box, cylinder):
    cloth = "accent"
    timber = "wood"
    inlay = "beam" if timber == "pine" else "pine"

    def mug(x, y, z, glaze):
        cylinder("Tasse", (x, y, z + .05), .046, .1, glaze, top=.053)
        cylinder("Bord émaillé", (x, y, z + .1), .056, .008, INK)
        cylinder("Café", (x, y, z + .105), .048, .004, "#493126")
        for h in (.025, .078):
            box("Anse", (x + .064, y, z + h), (.046, .014, .014), glaze)
        box("Anse", (x + .086, y, z + .051), (.014, .014, .061), glaze)

    def jar(x, y, z, h, color):
        cylinder("Bocal", (x, y, z + h / 2), .065, h, color, sides=8)
        cylinder("Couvercle", (x, y, z + h), .069, .026, "brass", sides=8)
        box("Étiquette", (x, y - .065, z + h / 2), (.075, .005, .068), "cream")
        cylinder("Sceau", (x, y - .069, z + h / 2), .021, .006, "red", FACING, 8)
        cylinder("Fruit", (x, y - .074, z + h / 2), .011, .005, MUSTARD, FACING, 8)
        cylinder("Filet", (x, y, z + h*.84), .067, .009, "cream", sides=8)

    # Three matching bays, with a continuous slab above the separate cabinets.
    box("Comptoir", (-3.175, 2.45, .485), (4.88, .53, .97), "beam")
    box("Plateau", (-3.175, 2.398, 1.01), (5.05, .684, .08), "wood")
    box("Chant", (-3.175, 2.055, 1.01), (5.04, .01, .014), "pine")
    for x in (-4.795, -3.175, -1.555):
        for i in range(-5, 6):
            box("Lambris", (x + i * .135, 2.175, .516), (.131, .04, .801), "vertical")
        for z in (.133, .905):
            box("Traverse", (x, 2.148, z), (1.51, .056, .094), "beam")
        for z in (.193, .845):
            box("Baguette", (x, 2.148, z), (1.51, .044, .019), "pine")
    for i in range(4):
        x = -5.605 + i * 1.62
        box("Montant", (x, 2.306, .485), (.126, .397, .97), "beam")
        box("Socle", (x, 2.295, .085), (.17, .421, .17), "wood")
        for z in (.25, .803):
            cylinder("Clou", (x, 2.104, z), .017, .015, "brass", FACING, 8)
    # A two-peak inlay beneath the keeper's desk.
    for i, (a, b) in enumerate([((-.48, .337), (-.14, .695)), ((-.14, .695), (.206, .337)),
                                ((.061, .483), (.212, .624)), ((.212, .624), (.486, .337))]):
        dx, dz = b[0] - a[0], b[1] - a[1]
        box("Crêtes", (-3.175 + a[0] + dx / 2, 2.149 - i % 2 * .003, a[1] + dz / 2),
            (hypot(dx, dz) + .019, .025, .038), inlay, (0, -atan2(dz, dx), 0))
    cylinder("Soleil", (-2.977, 2.14, .742), .059, .019, "brass", FACING)

    # Kitchen. The coffee machine has twin portafilters and a pressure gauge.
    box("Machine à café", (-5.285, 2.416, 1.265), (.602, .37, .426), "iron")
    box("Bac de récupération", (-5.285, 2.205, 1.077), (.607, .222, .05), STEEL)
    box("Carrosserie", (-5.285, 2.345, 1.432), (.643, .515, .203), "red")
    box("Bandeau", (-5.285, 2.08, 1.435), (.568, .019, .122), STEEL)
    for x in (-5.435, -5.135):
        cylinder("Groupe", (x, 2.165, 1.303), .057, .065, STEEL)
        cylinder("Poignée", (x + .083, 2.165, 1.293), .017, .096, INK, ALONG, 8)
        cylinder("Commande", (x, 2.068, 1.432), .031, .031, INK, FACING)
    for r, y, color in ((.05, 2.069, INK), (.041, 2.062, "cream")):
        cylinder("Manomètre", (-5.285, y, 1.435), r, .01, color, FACING)
    box("Aiguille", (-5.278, 2.055, 1.447), (.005, .006, .032), "red", (0, .56, 0))
    mug(-5.435, 2.167, 1.102, "cream")
    mug(-5.15, 2.167, 1.102, "cream")
    box("Planche", (-4.494, 2.385, 1.069), (.607, .364, .038), "pine")
    cylinder("Marmite", (-4.489, 2.39, 1.2), .167, .224, COPPER, sides=16, top=.196)
    cylinder("Couvercle", (-4.489, 2.39, 1.329), .207, .047, STEEL, sides=16, top=.131)
    cylinder("Bouton", (-4.489, 2.39, 1.376), .028, .048, INK)
    for side in (-1, 1):
        box("Poignée", (-4.489 + side * .222, 2.39, 1.27), (.083, .064, .023), INK)
    for i in range(5):
        cylinder("Bols empilés", (-4.016, 2.29, 1.095 + .036 * i),
                 .055, .09, "cream" if i % 2 == 0 else cloth, top=.102)
    box("Desserte", (-4.846, 3.682, .462), (1.54, .512, .924), timber)
    box("Plan de travail", (-4.846, 3.654, .947), (1.608, .59, .046), "stone")
    cylinder("Barre", (-4.846, 3.697, 2.163), .022, 1.486, "iron", ALONG)
    for x in (-5.544, -4.148):
        box("Support", (x, 3.829, 2.163), (.042, .241, .045), "iron")
    for i, r in enumerate((.184, .155, .132, .105)):
        x = -5.329 + i * .343
        box("Manche", (x, 3.658, 2.01), (.04, .032, .358), "iron")
        cylinder("Poêle", (x, 3.627, 1.872 - r), r, .084, COPPER, FACING, 16, r * .8)
        cylinder("Fond", (x, 3.581, 1.872 - r), r * .75, .008, STEEL, FACING)
        jar(x, 3.649, .97, .148 + r * .69, (MUSTARD, FIR, COPPER, "red")[i])

    # Guest book and bell. Leave the strip behind this part of the desk free.
    box("Registre", (-3.347, 2.363, 1.069), (.456, .312, .038), FIR)
    for side in (-1, 1):
        box("Pages", (-3.347 + side * .107, 2.363, 1.094), (.214, .293, .021),
            "register", (0, side * .062, 0))
    cylinder("Crayon", (-3.151, 2.363, 1.112), .006, .171, MUSTARD, FACING, 6)
    for h, z, r, top, color in ((.031, .0155, .091, .09, "beam"),
                                 (.028, .045, .081, .079, "brass"),
                                 (.052, .085, .079, .032, "brass"),
                                 (.031, .126, .009, .013, "iron"),
                                 (.013, .147, .029, .028, "brass")):
        cylinder("Sonnette", (-2.886, 2.252, 1.05 + z), r, h, color, top=top)
    mug(-2.526, 2.534, 1.05, cloth)

    # Grocery shelves with preserves, tins, flasks, and folded paper packets.
    box("Épicerie", (-1.516, 3.89, 1.235), (1.53, .073, 2.45), "beam")
    for x in (-2.269, -.763):
        box("Montant", (x, 3.756, 1.235), (.067, .363, 2.45), timber)
    for i, z in enumerate((.965, 1.332, 1.699, 2.066, 2.433)):
        box("Tablette", (-1.516, 3.733, z - .026), (1.605, .417, .052), "wood")
        if i == 4:
            break
        for j in range(8):
            x = -2.13 + j * .176
            color = (cloth, MUSTARD, "red", BLUE, FIR, COPPER)[(j // 2 + i) % 6]
            h = (.212, .246, .195, .226)[(i + j // 2) % 4] + .013*sin(j*8+i*3)
            if i == 1:
                jar(x, 3.677, z, h, color)
            elif i == 2:
                cylinder("Gourde", (x, 3.677, z + .109), .057, .218, color, sides=8)
                cylinder("Col", (x, 3.677, z + .239), .057, .042, color, sides=8, top=.03)
                cylinder("Ceinture", (x, 3.677, z + .119), .058, .042, "cream", sides=8)
                cylinder("Filet", (x, 3.677, z + .066), .058, .009, "brass", sides=8)
                cylinder("Bouchon", (x, 3.677, z + .278), .034, .036, INK, sides=8)
            else:
                box("Provision", (x, 3.684, z + h / 2), (.151, .146, h), color)
                box("Bande", (x, 3.61, z + h * .62), (.153, .005, .062), "cream")
                box("Sachet", (x, 3.684, z + h+.009), (.136, .074, .034), color)
                box("Pli", (x, 3.684, z + h+.032), (.142, .023, .017), "pine")
                for side in (-1, 1):
                    box("Sommet", (x+.014*side, 3.604, z+h*.625), (.042,.008,.01), color, (0,side*.73,0))
    for i in range(3):
        jar(-1.342 + .219 * i, 2.408, 1.05, (.251, .211, .156)[i], (FIR, COPPER, MUSTARD)[i])
    box("Caissette", (-1.93, 2.428, 1.112), (.582, .32, .124), "wood")
    for row in range(2):
        for j in range(5):
            color = ("red", "cream", MUSTARD, FIR, BLUE)[(j + row) % 5]
            box("Barre", (-2.136 + j * .102, 2.361 + row * .123, 1.188 + row * .067),
                (.085, .049, .185), color, (-.21, 0, 0))

    # Mountain gear bench, hooks, pack rail and the boot shelf.
    box("Banc", (4.65, 3.291, .458), (2.18, .982, .064), "wood")
    box("Étagère", (4.65, 3.318, .113), (2.123, .73, .055), timber)
    for x in (3.635, 4.65, 5.665):
        for y in (2.974, 3.704):
            box("Pied", (x, y, .213), (.083, .083, .426), "beam")
        box("Montant", (x, 3.861, 1.352), (.086, .105, 1.824), "beam")
    for z in (1.437, 1.967, 2.168):
        box("Patère", (4.65, 3.781, z), (2.181, .09, .121), timber)
    for x in (3.893, 4.434, 4.944, 5.432):
        cylinder("Crochet", (x, 3.652, 1.966), .021, .244, "brass", FACING, 8)

    # Hanging packs with compression straps, bedrolls and pockets.
    for x, color, webbing in ((3.893, "red", MUSTARD), (4.434, cloth, "cream")):
        box("Boucle", (x, 3.61, 1.929), (.061, .05, .129), INK)
        box("Sac", (x, 3.611, 1.536), (.345, .276, .648), color)
        box("Fond", (x, 3.597, 1.24), (.346, .299, .081), INK)
        box("Rabat", (x, 3.582, 1.824), (.38, .35, .154), color, (.125, 0, 0))
        box("Poche", (x, 3.452, 1.488), (.29, .119, .276), color)
        box("Écusson", (x, 3.386, 1.523), (.058, .017, .058), webbing, (0, pi / 4, 0))
        cylinder("Tapis", (x, 3.4, 1.269), .094, .471, BLUE, ALONG)
        for side in (-1, 1):
            a = x + side * .112
            box("Sangle", (a, 3.384, 1.555), (.026, .019, .392), INK)
            box("Boucle", (a, 3.37, 1.665), (.041, .023, .06), webbing)
            box("Poche", (x + side * .193, 3.604, 1.414), (.074, .197, .25), INK)
            cylinder("Attache", (a, 3.4, 1.269), .099, .032, INK, ALONG)

    # Elliptical alpine coils. Each segmented loop lies in the XZ plane.
    for x, color in ((4.944, MUSTARD), (5.432, "red")):
        for i in range(3):
            rx, rz = .183 - .035 * i, .417 - .032 * i
            for j in range(16):
                a, b = j * tau / 16, (j + 1) * tau / 16
                dx, dz = rx * (cos(b) - cos(a)), rz * (sin(b) - sin(a))
                center = (x + rx * cos(a) + dx / 2, 3.586, 1.59 + rz * sin(a) + dz / 2)
                cylinder("Corde", center, .018, hypot(dx, dz) + .012,
                         color, (0, atan2(dx, dz), 0), 6)
        for z in (1.284, 1.907):
            box("Sangle", (x, 3.583, z), (.257, .065, .065), INK)

    for i in range(4):
        x = 3.663 + i * .088
        h = 1.614 - (i // 2) * .19
        cylinder("Bâton", (x, 3.054, 1.013), .012, 1.046, STEEL, sides=8)
        cylinder("Poignée", (x, 3.054, h), .031, .236, INK, sides=8)
        cylinder("Dragonne", (x, 3.054, h + .061), .034, .032, MUSTARD, sides=8)
        cylinder("Tube", (x, 3.054, h - .305), .018, .4, "red" if i < 2 else BLUE, sides=8)
        cylinder("Rondelle", (x, 3.054, .646), .038, .012, INK, sides=8)
    box("Râtelier", (3.795, 3.054, .546), (.427, .129, .112), "beam")

    for middle, z, leather in ((4.134, .141, COPPER), (4.979, .141, "red"),
                               (4.482, .49, FIR), (5.212, .49, COPPER)):
        for side in (-1, 1):
            x = middle + side * .084
            box("Semelle", (x, 3.179, z + .024), (.144, .267, .048), INK)
            cylinder("Pare-pierres", (x, 3.046, z + .036), .073, .072, INK)
            box("Chaussure", (x, 3.174, z + .082), (.136, .255, .091), leather)
            cylinder("Bout", (x, 3.046, z + .092), .069, .05, leather, top=.055)
            box("Tige", (x, 3.225, z + .146), (.136, .151, .136), leather)
            box("Languette", (x, 3.135, z + .139), (.12, .153, .058), leather, (.646, 0, 0))
            cylinder("Col", (x, 3.231, z + .224), .074, .044, INK)
            for i in range(4):
                box("Lacet", (x, 3.064 + i * .029, z + .126 + i * .022), (.094, .011, .009),
                    MUSTARD, (.646, 0, 0))
