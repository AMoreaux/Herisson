"""Pack the Blender climber and expedition bag for the WebGL renderer.

First generate target/esc-check/{climber,kit}.blend with cliff-climber.py and
cliff-kit.py. Run from the repository root with Node 24 on PATH and the
viewer npm dependencies installed. The export includes climber.blend. An
optional target/esc-check/rig/poses.json holds {fps, frames} sampled from
createAnatomy(), with each frame containing {pose, state, input}.
blender -b --factory-startup -t 3 --python-exit-code 1 -P tools/cliff-rig.py
"""
from base64 import b64encode
import json
from math import cos, exp, pi, sin, tau
from pathlib import Path
import runpy
import struct
import subprocess

import bmesh
import bpy
from mathutils import Matrix, Vector

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "target/esc-check"
OUT = ROOT / "crates/pyren3d-viewer/climbing/rig-data.js"
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
palette, batches = [], {}


def add(part, vertices, triangles, color):
    # In each rigid piece the vertices and indices of all materials share
    # one draw call. Split vertices at colour boundaries, not at every face.
    points, faces = batches.setdefault(part, ([], []))
    start = len(points)
    for vertex in vertices:
        rgb = tuple(round(v, 4) for v in (color(vertex) if callable(color) else color))
        if rgb not in palette:
            palette.append(rgb)
        points.append((*vertex, palette.index(rgb)))
    faces.extend((a+start, b+start, c+start) for a,b,c in triangles)


def read_scene(name, groups):
    with bpy.data.libraries.load(str(SOURCE / (name + ".blend")), link=False) as (source, target):
        target.objects = list(source.objects)
    for obj in target.objects:
        if not obj.parent or obj.parent.name not in groups:
            continue
        category = groups[obj.parent.name]
        mat = obj.data.materials[0]
        color = mat.node_tree.nodes.get("Principled BSDF").inputs["Base Color"].default_value[:3]
        transform = obj.matrix_basis.copy()
        if category == "pack":
            # The still life is laid flat, in decimetres.
            transform = Matrix.Rotation(pi/2, 4, "X") @ Matrix.Scale(.1, 4) @ transform
            if obj.location.y > 2.25:
                category = "bed"
            if obj.type == "CURVE" and len(obj.data.splines[0].points) > 100:
                continue  # spiral on the rolled sleeping bag, subpixel at game scale
        if category == "head":
            if mat.name in {"Skin", "Hair"} or obj.type == "CURVE":
                continue  # replaced by the anatomical head
            if mat.name in ("ABS", "Nylon") and obj.type == "MESH":
                # Raise just the visor above the eyebrows, retaining rear coverage.
                for v in obj.data.vertices:
                    _, y, z = v.co
                    slope = min(1., max(0., (y-.012)/.072))
                    v.co.z += slope * max(0, .107-z)*.476
        if category == "harness" and mat.name in {"Gate", "Anodized"}:
            category = "rack"
        if obj.type == "MESH":
            smooth = category in {"head", "shoe"} and len(obj.data.vertices) > 800
            for modifier in list(obj.modifiers):
                if modifier.type == "SUBSURF" and not smooth:
                    obj.modifiers.remove(modifier)
                elif modifier.type == "BEVEL":
                    modifier.segments = 1
            base = len(obj.data.vertices)
            budget = {"shoe": .23, "pack": .147, "head": .235}.get(category, .11)
            if base > 110:
                reduce = obj.modifiers.new("Game resolution", "DECIMATE")
                reduce.ratio = max(40/base, budget) * (.305 if smooth else 1)
        elif obj.type == "CURVE":
            obj.data.resolution_u = 3
            obj.data.bevel_resolution = 1
        scene.collection.objects.link(obj)
        pieces.append((obj, category, transform, color))


pieces = []
read_scene("climber", {"Shoe Webbing": "shoe", "Head 0": "head", "Harness": "harness"})
read_scene("kit", {"Expedition pack": "pack"})
deps = bpy.context.evaluated_depsgraph_get()
for obj, part, matrix, color in pieces:
    mesh = bmesh.new()
    source = obj.evaluated_get(deps)
    mesh.from_mesh(source.to_mesh())
    source.to_mesh_clear()
    mesh.transform(matrix)
    bmesh.ops.recalc_face_normals(mesh, faces=list(mesh.faces))
    mesh.verts.index_update()
    add(part, (v.co for v in mesh.verts),
        (tuple(loop.vert.index for loop in face) for face in mesh.calc_loop_triangles()), color)
    mesh.free()


def surface(part, rows, color):
    # Local coordinates for extra details are centimetres. Rows progress
    # from crown to chin, angles from +X towards the front of the face (+Y).
    n = len(rows[0])
    faces = []
    for j in range(len(rows)-1):
        for i in range(n):
            a, b = j*n+i, j*n+(i+1)%n
            faces.extend(((a,a+n,b+n),(a,b+n,b)))
    for i in range(1, n-1):
        k = n*(len(rows)-1)
        faces.extend(((0,i,i+1),(k,k+i+1,k+i)))
    add(part, (tuple(v*.01 for v in p) for row in rows for p in row), faces, color)


def oval(part, color, centre, radii, n=10, slope=0):
    rows = []
    for j in range(7):
        a = (3-j)*pi/6.13
        rows.append([(centre[0]+radii[0]*cos(a)*cos(i*tau/n),
                      centre[1]+radii[1]*cos(a)*sin(i*tau/n)+slope*radii[0]*cos(a)*cos(i*tau/n),
                      centre[2]+radii[2]*sin(a)) for i in range(n)])
    surface(part, rows, color)


def tube(part, color, path, n=7):
    rows = []
    for j, p in enumerate(path):
        axis = (Vector(path[max(0,j-1)][:3])-Vector(path[min(len(path)-1,j+1)][:3])).normalized()
        if j == 0:
            u = axis.orthogonal().normalized()
        else:
            # Parallel transport keeps straps from twisting near verticals.
            u = previous.rotation_difference(axis) @ u
        previous = axis
        v = axis.cross(u)
        rows.append([Vector(p[:3]) + p[3]*(u*cos(i*tau/n)+v*sin(i*tau/n)) for i in range(n)])
    surface(part, rows, color)


skin = (.462,.179,.095)
strap = (.013,.019,.027)


# The deforming surfaces use a straight rest axis. A single strip of quads
# runs over the elbow, forearm, wrist and palm, likewise over the knee and
# shin. Profiles are in cm, from the joint along the distal axis. The first
# two radii are transverse and sagittal. Optional offsets shift the centre.
def contour(name, keys, color, detail=None, n=26, cuts=2):
    rows = []
    keys = [(*k, *([0]*(5-len(k)))) for k in keys]
    for j in range(len(keys)-1):
        a,b = keys[j:j+2]
        before, after = keys[max(0,j-1)], keys[min(len(keys)-1,j+2)]
        for k in range(cuts + int(j == len(keys)-2)):
            f = k/cuts
            h = a[0] + f*(b[0]-a[0])
            # Cubic Hermite sections keep soft tissue tangent at each ring.
            w,d,cx,cy = [
                a[i] + (b[i]-a[i])*f*f*(3-2*f) + f*(1-f)*(b[0]-a[0])*(
                    (1-f)*(b[i]-before[i])/(b[0]-before[0]) -
                    f*(after[i]-a[i])/(after[0]-a[0]))
                for i in range(1,5)]
            row = []
            for index in range(n):
                t = index*tau/n
                x,y = cos(t),sin(t)
                tweak = detail(h,x,y,t) if detail else 0
                row.append((cx+(w+tweak)*x, cy+(d+tweak)*y, h))
            rows.append(row)
    surface(name, rows[::-1], color)


def peak(value, centre, span):
    return exp(-((value-centre)/span)**2)


shell = (.012,.185,.207)
panels = (.009,.078,.115)
binding = (.013,.024,.035)
navy = (.043,.063,.096)
patch = (.019,.034,.057)
aqua = (.096,.43,.475)
yellow = (.81,.21,.009)


def shirt():
    def cut(h,x,y,t):
        # Paired trapezius, scapulae, rib cage and tucked waist.
        a = abs(x)
        trap = .69*peak(h,50,5)*peak(a,.47,.23)
        scapula = 1.51*peak(h,41,9)*peak(a,.56,.24)*max(0,-y)
        chest = 1.35*peak(h,40,5)*peak(a,.47,.31)*max(0,y)
        fold = h+abs(x)*4.3+2.2*sin(2*t+.13*h)
        wrinkle = (.158+.421*peak(h,16,9))*(sin(fold*1.04)+.35*sin(2*fold))
        return trap+scapula+chest+wrinkle
    contour("torso", [(5,13,9),(8,15.95,10.36),(12,15.67,10.73),
        (15,15.31,10.24),(19,14.32,9.52),(25,14.78,9.68),
        (30,16.56,10.64),(36,18.37,11.31),(40,19.65,11.62),
        (44,20.36,11.29),(47,20.65,10.41),(50,19.91,9.49),
        (52,17.42,8.29),(53.69,12.12,7.63),(55.71,7.44,6.52),
        (56.1,6.65,6.25)], shell, cut, 56, 4)
    contour("torso", [(53.9,11.6,7.95),(54.6,10.18,7.7),
        (55.82,8.32,7.10),(56.54,8.14,6.94),(56.96,7.67,6.52)], panels, n=36)
    contour("neck", [(-.5,4.55,4.71),(.8,6.81,6.41),(3,6.09,5.71),
        (6,5.55,5.25),(9,5.51,5.55),(12,6,6.01),(14,5,4.83)], skin,
        lambda h,x,y,t: .34*peak(h,6,4)*peak(abs(x),.42+h*.042,.125)*max(0,y), n=28)
    for s in (-1,1):
        for color,delta,r in [(panels,0,.37),(aqua,.51,.096)]:
            tube("torso",color,[(x*s,y,z+delta,r) for x,y,z in
                 [(4,-6.94,54.95),(8.64,-7.65,52.61),(11.8,-8.09,50.2),
                  (14,-7.99,46.21),(15.07,-8.12,42.57),(15.5,-7.38,36.64),
                  (13.68,-6.88,30),(12.48,-6.49,24),(12.23,-6.21,17),
                  (12.74,-6.42,10.55)]])
        tube("torso",panels,[(x*s,y,z,.214) for x,y,z in
                [(0,-11.98,39),(6,-12.05,39.7),(10.1,-11.63,40.44),
                 (15.07,-8.17,42.57),(19,-4.47,45)]])
    tube("torso",binding,[(0,7.1,56.31,.27),(0,9.39,50.22,.25),(0,11.41,44,.276),
            (0,11.85,40.2,.26),(0,11.4,36.56,.258),(0,11.06,34,.265)])
    oval("torso",aqua,(0,7.54,55.55),(.39,.21,.85))


def arms():
    def tone(vertex):
        x,y,h = [v*100 for v in vertex]
        # Warmer pigment at the elbow, a little chalk residue on knuckles.
        flush = round(peak(h,0,4)*max(0,-y/4)*4)/4
        dust = round(peak(h,36,1.26)*max(0,-y/1.72)*4)/4
        return (.462+.045*flush+.08*dust,.179-.02*flush+.072*dust,.095+.065*dust)

    def chalked(vertex):
        amount = max(0.,min(1.,(vertex[2]-.385)*25))
        return tuple(v+round(amount*7)/7*(.698-v)*.34 for v in skin)

    def muscle(h,x,y,t):
        biceps = .55*max(0,y)*peak(h,-15,6.4)
        triceps = .52*max(0,-y)*peak(h,-16,8.2)
        olecranon = .72*max(0,-y)**6*peak(h,0,2.4)
        flexors = .41*peak(h,8,7)*peak(x,.41-.042*h,.28)
        palm = .38*peak(h,31,2.66)*peak(x,-.56,.43)*max(0,y)
        extensors = .084*peak(h,33,3.8)*max(0,-y)*cos(x*12.44 + pi)
        knuckles = .18*peak(h,35.88,.84)*max(0,-y)*(1-cos(x*12.44))
        return biceps+triceps+olecranon+flexors+palm+extensors+knuckles
    contour("arm", [(-28,4.48,4.6),(-21,5.13,5.2),(-17,5.13,5.11),
        (-12,4.63,4.56),(-7,4.06,3.98),(-3,3.92,3.53),
        (0,4.11,3.42),(3,4.23,3.87),(7,4.32,4.16,-.28,.19),
        (10,4.25,4,-.23,.25),(15,3.61,3.38,-.1,.14),
        (21,3.01,2.59),(25,2.84,2.21),(27,2.99,2.14),
        (28.2,2.98,2.01),(30,3.69,1.98,-.38,.29),(31.86,4.04,1.92,-.31,.28),
        (34,4.12,1.69),(35.2,4.04,1.53),(36.08,3.94,1.29),
        (36.74,3.63,.93),(37.01,2.88,.5)], tone, muscle, 42, 3)
    # A raglan cap covers the deltoid. The hem and side tapes move with it.
    contour("arm", [(-38.71,1.1,1),(-38.22,3.51,3.35),(-37,5.45,5.36),
        (-34,7.1,7.48),(-31,7.62,7.96),(-28,7.29,7.6),
        (-24.1,6.21,6.61),(-20,5.89,6.14),(-17.48,5.93,6.08),
        (-16.39,5.57,5.65)], shell,
        lambda h,x,y,t:(.13+.31*peak(h,-21,5))*sin(1.38*h+2.9*x+.53*cos(t*3)),32,3)
    contour("arm", [(-19.1,5.95,6.32),(-18.64,6.28,6.43),
        (-17.21,6.22,6.49),(-16.24,5.84,6.06)],panels,n=32)
    contour("arm", [(-18.97,6.03,6.33),(-18.81,6.19,6.43),
        (-18.71,6.23,6.49)],aqua,n=30,cuts=1)
    # Four separate proximal, middle and distal phalanges. Web spaces start
    # inside the palm so that the soft tissue remains joined at full flexion.
    for i, length in enumerate([6.73,7.43,6.83,5.54]):
        x = i*1.952-2.925
        width = [.978,1.01,.944,.856][i]
        spread = (i-1.42)*.192
        z = 36-.35*abs(i-1)
        joints = [(0,.98),(.18,.95),(.39,.85),(.47,.91),(.57,.806),
                  (.72,.699),(.78,.703),(.88,.748),(.96,.61),(1,.215)]
        points = [(z+length*u,w*width,w*width*1.02,x+u*spread,.013+u*.44) for u,w in joints]
        contour("arm",points,chalked,n=14,cuts=2)
        oval("arm",(.638,.316,.203),(x+.91*spread,-.177,z+length-.811),
             (.49*width,.168,.707*width),n=8)
    tube("arm",skin,[(-2.01,.71,30.23,1.611),(-3.59,1.19,31.52,1.371),
        (-4.65,1.53,32.61,1.17),(-5.24,1.97,33.61,1.16),(-5.35,2.52,34.65,1.01),
        (-5.35,2.9,35.27,.863)],14)
    oval("arm",skin,(-5.32,2.89,35.22),(.94,.865,.973),12)
    oval("arm",(.638,.316,.203),(-6.099,2.58,35),(.176,.478,.73))


def legs():
    def cut(h,x,y,t):
        # Vastus medialis, patella and paired calf heads under stretch fabric.
        vastus = .91*peak(h,-11,6)*peak(x,-.55,.33)*max(0,-y)
        patella = 1.08*peak(h,-.6,3.02)*max(0,-y)**6
        calf = .58*peak(h,13,6.6)*peak(abs(x),.46,.31)*max(0,y)
        fold = h*.93+3.1*x+1.5*cos(3*t+h*.22)
        amplitude = .10+.24*peak(h,35,7)+.21*peak(h,-8,6)+.19*peak(h,-36,8)
        return vastus+patella+calf + amplitude*(sin(fold)+.42*sin(1.97*fold))
    contour("leg", [(-50,3,4),(-47,7.58,8.6),(-44,8.58,9.94),
        (-39,9.21,10.53),(-35,8.82,10.23),(-31,8.21,9.67),
        (-26,8.37,9.31),(-21,7.95,8.65),(-16,7.01,7.48),
        (-12,6.22,6.55),(-7,5.66,5.97),(-3,5.49,5.56),
        (0,5.51,5.12),(4,5.28,5.13),(9,5.64,5.97,0,.44),
        (14,5.81,6.43,0,.72),(18,5.55,6.34,0,.76),
        (23,4.83,5.58,0,.65),(30,4.08,4.59,0,.21),(34,4.12,4.37),
        (38,4.18,4.04),(41,3.73,3.84),(44.5,3.35,3.42)], navy, cut,32,4)
    contour("leg", [(-35.6,9,10.18),(-34.8,9.24,10.56),
        (-30.82,8.86,10.31),(-30.02,8.52,9.94)],binding,n=30)
    contour("leg", [(-34.82,9.28,10.61),(-34.46,9.23,10.59),
        (-34.21,9.22,10.55)],aqua,n=28,cuts=1)
    contour("leg", [(39.11,4.32,4.29),(41,4.31,4.24),(42,3.76,3.95),
        (44.91,3.41,3.5)],patch,n=24)
    tube("leg",patch,[(-w,1.81,h,.277) for h,w in
          [(-30,8.39),(-25,8.18),(-17,7.01),(-10,5.82),(-2,5.22),
           (5,5.26),(13,5.77),(20,5.37),(27,4.55),(36,3.77),(40,3.96)]])
    tube("leg",binding,[(-5,7.32,-44,1),(-6.36,7.4,-39,1.01),
                         (-5.23,8.04,-34,1.13),(-4.83,8.62,-32,1.07)])
    contour("pelvis",[(-10.69,3.95,4),(-9.45,9.72,7.54),(-6.21,14.73,10.36),
        (-1.71,16.91,11.58),(2.87,17.51,11.87),(6.88,17.26,11.61),
        (11.4,15.87,10.98)],navy,lambda h,x,y,t:
        (1.84*peak(abs(x),.43,.31)-.91*peak(x,0,.1))*peak(h,-2.61,5.91)*max(0,-y),40,3)


def footwear():
    # Climbing shoes wrap the heel and place both Velcro tabs outside the
    # foot. The contact remains the end of the downturned rubber toe.
    graphite = (.014,.019,.027)
    rubber = (.006,.008,.01)
    tube("shoe",graphite, [(-10.95,-.31,9.23,1.21),(-10.37,-3.52,10.48,1.12),
        (-7.68,-4.57,10.66,1.03),(-4.76,-4.06,9.71,1.04),(-2.95,-1.92,9.13,.91)],10)
    tube("shoe",graphite,[(-10.48,2.4,8.86,1.04),(-9.01,6.11,7.24,1.09),
            (-6.77,8.22,6.07,1.12),(-3.93,8.84,5.97,1.01),
            (-.97,7.55,5.11,.96),(.78,5.69,4.12,.87)],9)
    tube("shoe",rubber,[(-10.06,-3.44,6.41,.63),(-7.49,-5.51,6.51,.64),
         (-4.65,-4.61,5.33,.75),(-2.54,-2.61,3.98,.75),(.83,-.2,2.74,.61)],10)
    tube("shoe",yellow,[(-8.72,-4.46,12.11,.39),(-7.81,-5.56,13.07,.39),
        (-7.32,-5.61,15.77,.42),(-6.07,-5.31,15.79,.44),(-6.05,-4.34,11.27,.45)],9)
    for x,y,z in [(-1.07,3.17,8.33),(-.32,7.44,5.41)]:
        oval("shoe",graphite,(x,y,z),(1.23,.86,.92))
        oval("shoe",(.413,.452,.459),(x+.76,y+.37,z+.21),(.54,.42,.49))
    # A thin raised edge separates the rand from the sole.
    tube("shoe",(.036,.039,.043),[(x,y,z,.17) for x,y,z in [
        (-7,-6.69,.2),(-2.1,-6.03,.1),(2.21,-3.41,.12),(4.08,1.18,.18),
        (4.11,5.32,.19),(3.16,9.15,.22),(.97,12.7,.31),(-2.5,14.18,.24),
        (-6.1,14.11,.18),(-10,11.18,.14),(-11.56,7.28,.15),(-11.83,1.2,.11),
        (-10.24,-3.27,.12),(-7,-6.69,.2)]])


def face():
    runpy.run_path(str(ROOT / "tools/cliff-face.py"))["generate"](add, surface, tube, oval, skin, strap)
    # Optional headlamp independent of the helmet.
    for height, color, radius in [(0,strap,.849),(.43,(.094,.154,.181),.192)]:
        tube("lamp", color, [(10.42*cos(t),12.319*sin(t),1.08+height+4.41*max(0,sin(t)),radius)
                             for t in (tau*i/52 for i in range(53))])
    oval("lamp", strap, (0,12.12,5.82), (3.57,1.79,1.91), 16)
    oval("lamp", (.868,.801,.558), (.513,13.728,5.82), (1.267,.376,1.11), 14)
    oval("lamp", (.46,.121,.046), (-1.669,13.609,5.86), (.54,.234,.562))


def climbing_gear():
    # The harness and the bag were originally seen only from the back.
    # Route the load straps over the collarbones and add the belay loop.
    metal = (.55,.629,.65)
    nylon = (.038,.057,.068)
    teal = (.025,.31,.32)
    gold = (.81,.21,.009)
    for s in (-1, 1):
        path = [(10,-13,36),(11,-9,50),(11,-5.7,53.35),(11,0,54.1),
                (11.57,7.3,52.4),(12.3,10.53,47.55),(12.55,10.61,41.23),
                (13.35,9.66,35),(14.6,6.21,29),(15.1,.08,25),(14.2,-4,19),(11,-12.1,14)]
        tube("straps", nylon, [(x*s,y,z,1.92 if z>=29 else 1.23) for x,y,z in path], 10)
        tube("straps", strap, [(x*s,y+.58,z+.28,1.483 if z>=29 else .89) for x,y,z in path])
        tube("straps", teal, [(x*s,y+1.93,z+.31,.155) for x,y,z in path[5:9]])
        oval("straps", nylon, (12.52*s,11.51,41), (2.18,1.43,1.531))
        tube("harness", strap, [(s*2.7,12.7,9,1.75),(s*4,11.8,4.2,1.85),
                (s*6,11.34,.06,1.65),(s*8.9,10.6,-4,1.61),(s*11.74,9,-7.2,1.76)])
        # A quickdraw hangs from the outer racking carabiner.
        tube("rack", strap, [(s*16,-10.52,-2.62,.767),(s*18,-16,-7,.813),
                (s*20.8,-20,-12.1,.751)])
        tube("rack", teal, [(s*16,-11.22,-2.62,.221),(s*18,-16.73,-7,.274),
                (s*20.8,-20.71,-12.1,.219)])
        tube("rack", metal if s<0 else teal, [(s*x,-20.22,z,.506) for x,z in
                [(22.5,-14),(22.5,-12),(21,-11.4),(19.14,-12.49),(18.1,-19.53),
                 (19.9,-21.5),(22.49,-21.47),(23.43,-19.87),(23.22,-18.68)]])
        tube("rack", gold, [(s*22.38,-20.22,-13.41,.577),(s*23.27,-20.22,-18.98,.554)])
    tube("straps", strap, [(-12.4,11.96,41.2,.73),(0,13.32,40,.74),(12.4,11.96,41.2,.73)])
    oval("straps", nylon, (0,13.32,40), (2.39,.935,1.239))
    oval("straps", gold, (.2,14.23,40), (1,.17,.367))
    tube("harness", gold, [(-2,12.61,9,.717),(-2.2,13.79,7,.713),(-1.23,14.11,4,.719),
            (1,14.2,3.98,.724),(2.25,13.92,7,.716),(2,12.64,9,.71),(0,12.76,10,.72),
            (-2,12.61,9,.717)])


climbing_gear()
face()
arms()
legs()
shirt()
footwear()
instances = {"leg", "arm", "shoe"}
# Drive Blender from the same skin weights, orientation frames and solved
# contact points as the production renderer. The optional JSON is a list of
# sampled inputs, never a cache of deformed triangles.
PROOF = SOURCE / "rig"
PROOF.mkdir(exist_ok=True)
DRIVER = """
import { readFileSync, existsSync } from 'node:fs';
import { createRig } from './crates/pyren3d-viewer/climbing/rig.js';
import { createAnatomy } from './crates/pyren3d-viewer/climbing/anatomy.js';
import { sites } from './crates/pyren3d-viewer/climbing/sites.js';
import { ascent } from './crates/pyren3d-viewer/climbing/wall-engine.js';
import { depthAt } from './crates/pyren3d-viewer/climbing/wall-mesh.js';

function rest() {
  const state = ascent(sites.find(s => s.id === 'zirben-david'));
  const goals = { hip: state.hip };
  for (const [k,p] of Object.entries(state.contacts)) goals[k] = { ...p, y: depthAt(p.x,p.z) };
  const input = { limb: 'rh', grip: 1 };
  return { pose: createAnatomy()(goals, state, input, 0, 0), state, input };
}
const path = process.argv[1];
const { fps, frames } = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) :
  { fps: 24, frames: [rest()] };
const { root, update } = createRig();
const weights = {}, names = [], transforms = [];
root.traverse(o => {
  if (!o.isMesh) return;
  names.push(o.name);
  if (!o.isSkinnedMesh) return;
  const { skinIndex, skinWeight } = o.geometry.attributes;
  weights[o.name] = {
    bones: o.skeleton.bones.map(b => b.name),
    influences: Array.from({ length: skinIndex.count }, (_,i) =>
      [skinIndex.getX(i), skinWeight.getX(i), skinIndex.getY(i), skinWeight.getY(i)]),
  };
});
for (const { pose, state, input } of frames) {
  update(pose, state, input);
  root.updateMatrixWorld(true);
  const items = {};
  root.traverse(o => {
    if (o.isBone || o.isMesh) items[o.name] = [o.matrixWorld.toArray(), o.visible];
  });
  transforms.push(items);
}
process.stdout.write(JSON.stringify({ weights, names, transforms, fps }));
"""


def blender_scene():
    data = json.loads(subprocess.check_output(
        ["node", "--input-type=module", "-e", DRIVER, str(PROOF / "poses.json")], cwd=ROOT))
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.name = "David · Zirbenwald"
    scene.render.fps = int(data["fps"])
    scene.frame_start = 1
    scene.frame_end = len(data["transforms"])
    scene.world = bpy.data.worlds.new("Sky")
    scene.world.color = (.235,.31,.395)
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 8
    scene.cycles.use_denoising = True
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene.render.resolution_x = 760
    scene.render.resolution_y = 940
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = True
    scene.render.image_settings.file_format = "PNG"
    armature = bpy.data.armatures.new("Contact")
    rig = bpy.data.objects.new("Contact", armature)
    scene.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    armature.display_type = "STICK"
    bpy.ops.object.mode_set(mode="EDIT")
    for name, spec in data["weights"].items():
        arm = name.startswith("arm")
        centres = [-.32,0,.052,.098,.134,.178,.217,.27,.293,.35,.365,.392,.401,.413] if arm else [-.44,0,.061]
        for j, key in enumerate(spec["bones"]):
            centre = centres[j]
            bone = armature.edit_bones.new(key)
            bone.head = (0,0,centre)
            bone.tail = (0,0,centres[j+1] if j+1 < len(centres) else (.43 if not arm else .436))
    bpy.ops.object.mode_set(mode="OBJECT")
    shader = bpy.data.materials.new("Brushed cotton · diffuse")
    shader.node_tree.nodes.get("Principled BSDF").inputs["Roughness"].default_value = .88
    vertex = shader.node_tree.nodes.new("ShaderNodeVertexColor")
    vertex.layer_name = "Pigment"
    shader.node_tree.links.new(vertex.outputs["Color"], shader.node_tree.nodes.get("Principled BSDF").inputs["Base Color"])
    objects = {}
    for name in data["names"]:
        batch = name.split(".")[0]
        points, triangles = batches[batch]
        skin = data["weights"].get(name)
        mirror = skin and name.endswith(".L")
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata([(-x if mirror else x,y,z) for x,y,z,_ in points], [],
                         [(c,b,a) for a,b,c in triangles] if mirror else triangles)
        mesh.shade_smooth()
        mesh.materials.append(shader)
        pigment = mesh.color_attributes.new("Pigment", "FLOAT_COLOR", "POINT")
        pigment.data.foreach_set("color", [v for *_,index in points for v in (*palette[index],1)])
        item = bpy.data.objects.new(name, mesh)
        objects[name] = item
        scene.collection.objects.link(item)
        if skin:
            groups = [item.vertex_groups.new(name=key) for key in skin["bones"]]
            for i,(a,wa,b,wb) in enumerate(skin["influences"]):
                if wa:
                    groups[a].add([i], wa, "REPLACE")
                if wb:
                    groups[b].add([i], wb, "REPLACE")
            item.modifiers.new("Anatomical deformation", "ARMATURE").object = rig

    def transform(flat):
        return Matrix([flat[i:i+4] for i in range(0,16,4)]).transposed()

    frames = data["transforms"]
    for i, frame in enumerate(frames,1):
        for name,(flat,visible) in frame.items():
            if name in data["weights"]:
                continue
            matrix = transform(flat)
            if name in objects:
                obj = objects[name]
                obj.hide_render = obj.hide_viewport = not visible
            else:
                obj = rig.pose.bones[name]
                rest = obj.bone.matrix_local
                matrix = rest.inverted() @ matrix @ rest
            obj.rotation_mode = "QUATERNION"
            old = obj.rotation_quaternion.copy()
            obj.matrix_basis = matrix
            if old.dot(obj.rotation_quaternion)<0:
                obj.rotation_quaternion.negate()
            if len(frames) > 1:
                for prop in ("location","rotation_quaternion","scale"):
                    obj.keyframe_insert(data_path=prop, frame=i)
                if name in objects:
                    obj.keyframe_insert(data_path="hide_render", frame=i)
                    obj.keyframe_insert(data_path="hide_viewport", frame=i)
    scene.frame_set(1)
    centres = [transform(frame["harness"][0]).translation for frame in frames]
    target = sum(centres, Vector()) / len(centres) + Vector((0,0,.134))
    travel = max(p.z for p in centres)-min(p.z for p in centres)
    bpy.ops.object.camera_add(location=target + Vector((-.65,-4,.59)))
    camera = bpy.context.object
    camera.rotation_euler = (target - camera.location).to_track_quat("-Z","Y").to_euler()
    camera.data.type = "ORTHO"
    camera.data.ortho_scale = 2.46 + travel
    scene.camera = camera
    for offset,energy,size,tint in [((-2,-2.8,3),221,2.4,(1,.84,.71)),((2,1.3,1),108,2,(.86,.91,1))]:
        bpy.ops.object.light_add(type="AREA",location=target+Vector(offset))
        lamp = bpy.context.object
        lamp.rotation_euler = (-Vector(offset)).to_track_quat("-Z","Y").to_euler()
        lamp.data.energy = energy
        lamp.data.size = size
        lamp.data.color = tint
    bpy.ops.object.select_all(action="DESELECT")
    for area in bpy.context.screen.areas:
        if area.type == "VIEW_3D":
            space = area.spaces.active
            space.shading.color_type = "VERTEX"
            space.overlay.show_overlays = False
            space.region_3d.view_perspective = "CAMERA"
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(PROOF / "climber.blend"), compress=True)

count = 0
result = ["// Generated by tools/cliff-rig.py from the Blender climber and kit scenes.",
          "export const palette = " + json.dumps(palette, separators=(",", ":")) + ";",
          "export const parts = {"]
for name, (points, faces) in batches.items():
    count += len(faces)*(2 if name in instances else 1)
    print(name, len(points), "vertices", len(faces), "triangles")
    # 0.02 mm positions, one palette index and uint16 triangle indices.
    data = b"".join(struct.pack("<hhhB", round(x*50000), round(y*50000), round(z*50000), i)
                    for x,y,z,i in points)
    data += b"".join(struct.pack("<HHH", *face) for face in faces)
    result.append(f'  {name}: [{len(points)}, "{b64encode(data).decode()}"],')
result.append("};")
if count > 100000:
    raise ValueError(f"{count} triangles exceed the real-time budget")
OUT.write_text("\n".join(result) + "\n")
print(count, "instanced triangles", OUT.stat().st_size, "bytes")

blender_scene()
