"""Original procedural head for cliff-rig.py. Centimetres, facing +Y."""

from bisect import bisect_right
from math import cos, exp, pi, sin, tau


def blend(a, b, t):
    return a + (b - a) * t


def smooth(t):
    t = min(1., max(0., t))
    return t * t * (3 - 2 * t)


def stain(colour, tint, value, steps=8):
    t = round(min(1., max(0., value)) * steps) / steps
    return tuple(blend(a, b, t) for a, b in zip(colour, tint))


def curve(profile):
    # Cubic Hermite sections through anatomical landmarks at irregular heights.
    levels, *channels = zip(*profile)
    slopes = []
    for values in channels:
        rates = [(b-a)/(v-u) for u, v, a, b in zip(levels, levels[1:], values, values[1:])]
        slopes.append([rates[0]] + [2*a*b/(a+b) if a*b > 0 else 0
                       for a, b in zip(rates, rates[1:])] + [rates[-1]])

    def sample(z):
        i = min(len(levels)-2, max(0, bisect_right(levels, z)-1))
        dz = levels[i+1] - levels[i]
        t = min(1., max(0., (z-levels[i])/dz))
        return tuple(blend(a[i], a[i+1], smooth(t)) +
                     dz*t*(1-t)*blend(b[i], -b[i+1], t) for a, b in zip(channels, slopes))
    return sample


# Height, half width, temple/jaw plane, facial plane and occiput.
skull = curve([
    (-11.55, .51, 5.86, 6.46, 5.47), (-11.34, 1.87, 5.71, 7.49, 4.5),
    (-10.9, 3.03, 5.15, 8.04, 2.71), (-10.2, 4.48, 3.7, 8.35, 1.18),
    (-9.27, 5.64, 2.16, 8.33, -.82), (-8.47, 6.28, 1.21, 8.19, -2.95),
    (-7.23, 6.81, .67, 8.38, -5.16), (-6.22, 6.94, .64, 8.57, -6.99),
    (-4.65, 7.15, .55, 8.68, -8.67), (-3.05, 7.48, .55, 8.68, -9.49),
    (-1.88, 7.58, .49, 8.57, -9.78), (-.95, 7.57, .41, 8.63, -9.75),
    (.41, 7.67, .31, 8.99, -9.54), (2.12, 7.82, .22, 8.99, -9.12),
    (4.11, 7.66, .08, 8.52, -8.68), (6.4, 6.67, 0, 7.12, -7.51),
    (8.3, 5.01, 0, 5.33, -5.8), (9.74, 2.72, 0, 2.92, -3.2),
    (10.1, .52, 0, .66, -.66),
])

# Height, projection and half width of the bridge, tip and columella.
nose = curve([
    (-5.61, 0, .62), (-5.27, .54, .54), (-5.1, 1.03, .59),
    (-4.89, 1.55, .81), (-4.59, 2.03, 1.06), (-4.27, 2.18, 1.13),
    (-3.77, 1.94, 1.1), (-3.22, 1.58, 1.15), (-2.27, 1.23, 1.09),
    (-1.38, .71, 1.1), (-.52, .41, 1.15), (.6, .07, 1.23), (1.55, 0, 1.4),
])


def mouth(x):
    return -6.93 + .073*exp(-((x-.81)/.64)**2) - .026*(x/2.39)**2


def front(x, z):
    x = abs(x)
    w, cy, y, _ = skull(z)
    u = max(0., 1 - (x/w)**2)
    def mound(a, b, width, height):
        return exp(-((x-a)/width)**2 - ((z-b)/height)**2)
    # Zygoma, orbital recess, brow ridge, temple, hollow below the cheek.
    relief = (.45*mound(4.36, -3.21, 2.8, 1.91)
              - .41*mound(3.21, -1.32, 2.12, 1.03)
              + .52*mound(3.26, .19, 2.43, .76)
              + .17*mound(1.37, .04, .62, .83)
              - .31*mound(6.78, .22, 1.09, 1.57)
              - .104*mound(4.79, -5.62, 1.85, 1.96))
    bridge, breadth = nose(z)
    relief += (bridge * exp(-(x/breadth)**2) + .91*mound(1.32, -4.61, .53, .59)
               - .19*mound(1.86, -4.77, .29, .48) + .117*mound(.38, -5.87, .239, .63)
               - .078*mound(2.1-.41*(z+5.33), -5.5, .38, 1.08))
    # Lips share their silhouette and normals with the chin and cheeks.
    h = z - mouth(x)
    lip = smooth((2.76-x)/1.44)
    relief += (.28*mound(0, -6.75, 2.54, 1.64)
               - .089*mound(2.47, -6.96, .36, .44)
               - .142*mound(.23, -8.07, 1.29, .43)
               + lip*(.261*exp(-((h-.19)/.33)**2) + .336*exp(-((h+.29)/.34)**2)
                      - .14*exp(-(h/.11)**2)))
    return cy + (y-cy)*u**.41 + relief*smooth(u/.32)


def generate(add, surface, tube, oval, skin, strap):
    hair = (.034, .014, .009)
    def tint(vertex):
        x, y, z = (v*100 for v in vertex)
        x = abs(x)
        if y < -1:
            return skin
        h = z - mouth(x)
        if x < 2.75 and abs(h) < .63 and y > 4:
            width = (.42 + .137*exp(-((x-.57)/.38)**2) if h > 0 else .51)
            weight = smooth((width-abs(h))/.22)*smooth((2.75-x)/1.14)
            if abs(h) < .046:
                return stain(skin, (.083,.022,.017), smooth((2.73-x)/.44))
            if weight > .13:
                return stain(skin, (.312,.086,.057) if h > 0 else (.414,.122,.079), weight)
        if -5.48 < z < -4.56 and x < 1.77 and y > 4:
            nostril = ((x-.939)/.373)**2 + ((z+5.014-.19*(x-.939))/.126)**2
            return stain(skin, (.051,.014,.009), smooth((1.57-nostril)/.92))
        if -2.75 < z < .74:
            shade = exp(-((x-3.23)/2.03)**2 - ((z+1.24)/1.07)**2)
            return stain(skin, (.256,.077,.039), shade)
        if z < -4.64:
            beard = smooth((-z - 7.6 + .41*x)/2.22)
            beard += .57*exp(-((x-1.11)/1.38)**2 - ((z+6.03)/.57)**2)
            beard += .14*exp(-((x-2.29)/.88)**2 - ((z+6.88)/.56)**2)
            return stain(skin, (.246,.109,.063), beard*smooth((y+1)/4.3), 15)
        return stain(skin, (.493,.163,.086), exp(-((x-4.1)/2.12)**2-((z+3.72)/.83)**2))

    # More rings around the nostrils and lips. Concentrate meridians towards
    # the midline while keeping a lower polygon density under the helmet.
    heights = [10.1,9.74,9.,8.3,7.4,6.4,5.23,4.11,3.2,2.1,1.35,.91,.58,.34,.12]
    heights += [-.22*i for i in range(20)]
    heights += [-4.33,-4.47,-4.62,-4.75,-4.85,-4.95,-5.05,-5.15,-5.25,-5.4,-5.6,-5.83,
                -6.06,-6.27,-6.42,-6.54,-6.65,-6.76,-6.84,-6.93,-7.02,-7.13,-7.25,-7.38,
                -7.53,-7.69,-7.85,-8.07,-8.29,-8.57,-8.89,-9.24,-9.61,-9.94,-10.25,-10.56,
                -10.87,-11.11,-11.34,-11.55]
    rows = []
    for h in heights:
        w, cy, _, back = skull(h)
        row = []
        for i in range(81):
            t = (40-i)/40
            x = w*sin(pi/2*t*(.49+.51*abs(t)))
            z = h + (mouth(abs(x))+6.93)*exp(-((h+6.93)/.51)**2)*smooth((3.4-abs(x))/.84)
            row.append((x, front(x,z), z))
        for i in range(1,21):
            a = pi*i/21
            row.append((-w*cos(a), cy+(back-cy)*sin(a), h))
        rows.append(row)
    surface("head", rows, tint)

    # Open patches run from lower to upper edge with outward winding.
    def patch(rows, colour, reverse=False):
        n = len(rows[0])
        triangles = []
        for j in range(len(rows)-1):
            for i in range(n-1):
                a = j*n+i
                triangles.extend(((a,a+n,a+1),(a+1,a+n,a+n+1)))
        if reverse:
            triangles = [(a,c,b) for a,b,c in triangles]
        add("head", (tuple(.01*v for v in p) for row in rows for p in row), triangles, colour)

    for side in (-1, 1):
        # A corneal patch ends exactly at both lids. The iris and pupil are
        # clipped by that aperture, including at the outside corner.
        def limits(x):
            u = (x-1.66)/2.94
            arc = max(0.,sin(u*pi))**.73
            middle = -1.49 + .174*u
            return middle-.249*arc, middle+(.465-.154*u)*arc

        def eye(x,z,offset=0):
            r = x-3.13
            cornea = front(3.13,-1.34) + .719 - .32*r - .246*r*r - .32*(z+1.36)**2
            y = blend(front(x,z)+.02, cornea, smooth((1.47-abs(r))/.81))
            return (side*x,y+offset,z)

        # Leave enough opening at both corners for the 0.02 mm rig grid.
        xs = [1.674+i*2.912/20 for i in range(21)]
        patch([[eye(x,blend(*limits(x),j/7)) for x in xs] for j in range(8)],
              (.366,.347,.307), side<0)
        for radius, colour, offset in [(.583,(.035,.023,.014),.018), (.514,(.089,.052,.022),.036),
                                       (.313,(.009,.006,.004),.053)]:
            def iris(t,j):
                x = 3.09+radius*sin(t)
                lo,hi = limits(x)
                z = blend(max(lo,-1.37-radius*cos(t)), min(hi,-1.37+radius*cos(t)),j/6)
                return eye(x,z,offset)
            patch([[iris(pi*(i/16-.5)*.98,j) for i in range(17)] for j in range(7)], colour, side<0)
        # A small matte catchlight follows the cornea without a protruding
        # sphere. The upper lid occludes it at shallow viewing angles.
        patch([[eye(3.09+side*.145+.058*sin(a), -1.211+.057*t*cos(a), .076)
                for a in (-1.35,-.73,0,.73,1.35)] for t in (-1,0,1)], (.73,.63,.48), side<0)
        for sign in (-1,1):
            rows = []
            for extent, offset in [(0,.063),(.13,.097),(.38,.041),(.69,-.02),(1,-.078)]:
                row = []
                for x in xs:
                    u = (x-1.66)/2.94
                    z = limits(x)[int(sign>0)]
                    arc = sin(pi*u)
                    border = eye(x,z)[1]
                    z += sign*extent*(.14+(.56 if sign>0 else .46)*arc)
                    y = blend(border,front(x,z),extent) + offset
                    if sign < 0:
                        y -= .098*arc*extent
                    row.append((side*x,y,z))
                rows.append(row)
            patch(rows, (.365,.127,.067) if sign>0 else (.402,.141,.073), side*sign<0)
            if sign>0:
                tube("head", hair, [(*p,.017+.047*sin(i*pi/20)) for i,p in enumerate(rows[0])], 5)
        # Slightly lowered inner brow, highest above the outer iris.
        rows = []
        for t in (0,.25,.68,1):
            row = []
            for j in range(17):
                u = j/16
                x = 1.17+4.49*u
                z = -.423+.29*u+.401*sin(u*pi*.97) + (t-.5)*(.047+.65*sin(pi*u)**.41*(1-.59*u))
                row.append((side*x,front(x,z)+.017+.054*sin(pi*t),z))
            rows.append(row)
        patch(rows, hair, side<0)

        # Auricle with a raised helix and a recessed, warmer concha.
        rows = []
        for radius, out in [(.014,.22),(.32,.33),(.52,.63),(.65,.55),(.78,.93),(.9,.91),(1,.57)]:
            ring = []
            for i in range(25):
                a = tau*i/24
                y = -.29 + radius*(1.59*cos(a)-.45*sin(a))*(1+.17*sin(a))
                z = -3.36+2.67*radius*sin(a)
                x = 7.49 + out - .24*y - .15*(1-sin(a))
                ring.append((side*x,y,z))
            rows.append(ring)
        def ear(p):
            return stain(skin, (.31,.079,.047), smooth((7.94-100*abs(p[0]))/.76))
        patch(rows, ear, side<0)
        oval("head", skin, (side*7.13,-.46,-3.31), (.57,1.41,2.57), 12)
        # Webbing passes in front of the ear, underneath the jaw.
        tube("head", strap, [(side*x,y,z,r) for x,y,z,r in [
            (9.61,2.83,-1.46,.36),(7.81,2.62,-3.79,.32),(7.19,2.26,-6.93,.36),
            (6.1,2.32,-8.93,.34),(4.18,3.14,-10.54,.35),(2.28,3.7,-11.32,.34),
            (0,3.97,-11.53,.34)]])

    # A short, irregular hairline follows the nape under the rear brim.
    def hairline(a):
        return -6.61 + 2.24*abs(sin(a)) + .29*sin(a*22) + .14*cos(a*31)

    rows = []
    for j in range(8):
        row = []
        for i in range(49):
            a = (i/48-.5)*3.72
            z = blend(hairline(a),3,j/7)
            w,cy,_,back = skull(z)
            r = .19 + .56*sin(j*pi/7) + .14*cos(21*a-.45*j)
            r -= 1.33*exp(-((abs(a)-1.54)/.246)**2 - ((z+3.1)/3.3)**2)
            row.append(((w+r)*sin(a),cy+(back-cy-r)*cos(a),z))
        rows.append(row)
    patch(rows,hair,True)
    for i in range(-10,11):
        rows = []
        for j in range(5):
            t = j/4
            row = []
            for u in (-1,-.45,0,.45,1):
                a = i*.119 + .033*cos(i*3.1+t*3.7) + u*(.006+.087*sin(t*2.7))
                z = hairline(i*.119) -.45 + .22*sin(1.71*i) + 3.78*t
                w,cy,_,back = skull(z)
                r = .34 + (.31 + .45*(1-u*u))*sin(t*pi)
                row.append(((w+r)*sin(a),cy+(back-cy-r)*cos(a),z))
            rows.append(row)
        patch(rows, stain(hair, (.069,.029,.015), (i%5)/6), True)
