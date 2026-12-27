"""Small close-up details for the trail rig at the refuge. Blender 5.3.

X across, Y forward, Z up, in runner.glb bind millimetres. See docs/refuges.md.
"""

import sys
from math import cos, sin, tau
from pathlib import Path

import bpy
from mathutils import Vector

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).parent))
import renclusa as depot
from trail import FABRIC, TRIM, LENS, box, hull, link, path


def lock(points, widths, color):
    rings = []
    for i, (p, width) in enumerate(zip(points, widths)):
        tangent = Vector(points[min(i+1,len(points)-1)]) - Vector(points[max(0,i-1)])
        across = tangent.cross(Vector((0,1,0))).normalized()
        out = tangent.cross(across).normalized()
        rings.append([Vector(p) + width*(across*cos(j*tau/6)+.68*out*sin(j*tau/6)) for j in range(6)])
    hull(rings, [color]*(len(points)-1))


def fringe():
    depot.part("room_hair")
    # Two swept locks break the cap-like silhouette of the uncovered scalp.
    lock([(-71,28,1730),(-57,77,1786),(2,102,1812),(50,99,1793),(68,71,1758)],
         [7,26,34,19,1], FABRIC)
    lock([(-63,63,1767),(-34,105,1791),(12,113,1783),(46,105,1757)],
         [6,21,19,2], LENS)
    lock([(-40,95,1785),(-60,83,1756),(-70,68,1702)], [11,23,2], TRIM)
    for s in (-1,1):
        lock([(s*65,46,1770),(s*85,31,1732),(s*82,35,1670)], [14,19,1], FABRIC)
        lock([(s*55,53,1792),(s*79,41,1781),(s*96,0,1754),(s*85,-50,1722)],
             [11,20,19,2], LENS)
        lock([(s*38,4,1823),(s*88,-24,1784),(s*81,-65,1739),(s*68,-80,1692)],
             [12,22,17,2], FABRIC)


def collar():
    depot.part("room_collar")
    # Raised back folds towards the shoulder blades. The lighter piping and
    # the zipper stop at the chin so the rig can sip from either side.
    angles = [i*tau/20 for i in range(20)]
    rings = [[(w*sin(a),d*cos(a)-38,z-rise*cos(a)) for a in angles]
             for z,w,d,rise in [(1448,139,145,30),(1481,137,142,24),
                                (1515,117,127,13),(1524,114,124,10),(1522,99,108,10)]]
    hull(rings,[FABRIC,FABRIC,TRIM,LENS])
    path([(0,141,1320),(0,143,1360),(0,128,1420),(0,108,1457),(0,92,1510)],6,TRIM)
    box((0,106,1470),(17,12,25),"f9ad46")
    link((0,114,1465),(9,130,1434),4,"f9ad46")
    # A two-peak embroidered ridge, matching the guardian's apron.
    path([(51,137,1346),(66,134,1364),(78,128,1351),
          (90,122,1361),(105,116,1345)],3,TRIM)


if __name__ == "__main__":
    args = sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else []
    if "--bake" not in args:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        fringe()
        collar()
        bpy.context.view_layer.update()
    for name in ("room_hair", "room_collar"):
        depot.bake(bpy.data.collections[name])
    if "--save" in args:
        bpy.context.preferences.filepaths.save_version = 0
        bpy.ops.wm.save_as_mainfile(filepath=args[args.index("--save")+1], compress=True)
