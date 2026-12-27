"""Generate the compact contact table from the game routes and their source surveys.

After cliff-zirben.py and cliff-elcap.py, run from the project root using Node 24:
    target/esc-check/zirben/.venv/bin/python tools/cliff-contact.py

The LAS files stay local. The shipped data describe geometric estimates, not
friction measurements or rated protection placements.
"""
import base64
import json
from pathlib import Path
import struct
import subprocess

import laspy
import numpy as np
from scipy import ndimage as nd

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "target/esc-check"
ZIRBEN = DATA / "zirben"
CLIMBING = ROOT / "crates/pyren3d-viewer/climbing"
KINDS = ["bac", "reglette", "pince", "plat"]


def game_routes():
    # Ask the same JS generator as the game. Do not read sites.js, which
    # already includes our secondary holds after the first generation.
    source = """
      import { zirben } from './zirben-data.js';
      import { elcap } from './elcap-data.js';
      import { elCapitan } from './elcap.js';
      console.log(JSON.stringify([zirben, elCapitan(elcap)]));
    """
    raw = subprocess.check_output(["node", "--input-type=module", "-e", source], cwd=CLIMBING)
    return json.loads(raw)


def encode(data):
    return base64.b64encode(data).decode("ascii")


def fit(x, z, depth, weight):
    # Fit d = px*x + pz*z + c. The orthogonal scatter around the tangent
    # plane estimates the relief after removing wall tilt.
    basis = np.column_stack((x, z, np.ones_like(x)))
    (px, pz, c), _, rank, _ = np.linalg.lstsq(basis * weight[:, None], depth * weight, rcond=None)
    if rank != 3:
        raise ValueError("No tangent plane at a playable contact")
    normal = np.array([px, -1, pz])
    normal /= np.linalg.norm(normal)
    error = (depth - (px*x + pz*z + c)) * normal[1]
    scatter = np.sqrt(np.average(error**2, weights=weight**2))
    return normal, c, scatter


def record(normal, roughness, ledge, depth, local):
    # Unit vector, two 0..1 scores, depth in route-specific units, local mm.
    return struct.pack("<bbbBBhb", *np.rint(normal * 127).astype(int),
                       round(255 * min(1, roughness)), round(255 * min(1, ledge)),
                       round(depth), round(np.clip(local * 1000, -127, 127)))


def measured_cells(cloud, name, shape):
    # Repeat cliff-zirben.py's projection to distinguish actual laser hits
    # from the small gaps filled in the visual mesh.
    route = np.loadtxt(next((ZIRBEN / "routes").glob(f"*_{name}.poly")))
    if name == "klupa":
        right, depth = np.asarray(cloud.x), np.asarray(cloud.y)
    else:
        right, depth = np.asarray(cloud.y), -np.asarray(cloud.x)
        route[:, :2] = route[:, [1, 0]] * [1, -1]
    origin = route[0, 2] + (.5 if name == "klupa" else .28)
    centre = (route[:, 0].max() + route[:, 0].min()) / 2
    z = np.asarray(cloud.z) - origin
    near = np.flatnonzero((abs(right - centre) <= 1) & (z >= 0) & (z <= 9))
    expected = np.interp(z[near], route[:, 2] - origin, route[:, 1])
    keep = near[abs(depth[near] - expected) < 2.2]
    cells = np.zeros(shape, dtype=bool)
    rows = np.rint((z[keep] + 1.2) * 100).astype(int)
    cols = np.rint((right[keep] - centre + 4.5) * 100).astype(int)
    inside = rows < shape[0]
    cells[rows[inside], cols[inside]] = True
    return cells


def mask(valid):
    # A 5 cm square is usable only if every one of its 6x6 mesh vertices
    # exists. Thus simplification can shrink edges but cannot bridge gaps.
    corners = valid[:-1, :-1] & valid[:-1, 1:] & valid[1:, :-1] & valid[1:, 1:]
    return corners.reshape(corners.shape[0] // 5, 5, -1, 5).all(axis=(1, 3))


def additional(depth, lip, prominence, gain, eligible, main, top):
    # Discover positive edges at fingertip scale. Suppress discontinuities
    # between different faces and keep a 16 cm clearance around contacts.
    sideways = np.gradient(depth, axis=1) * 100
    rows, cols = np.indices(depth.shape)
    eligible &= (abs(cols-450) <= 95) & (rows >= 125) & (rows <= 120 + round(top*100) - 5)
    eligible &= (gain >= .009) & (lip < .15) & (abs(sideways) < 3)
    v, u = np.mgrid[-16:17, -16:17]

    def reserve(r, c):
        eligible[r-16:r+17, c-16:c+17] &= u*u + v*v >= 16*16

    for r, c in main:
        reserve(r, c)
    r, c = np.nonzero(eligible)
    secondary = []
    for i in np.argsort(-gain[r, c], kind="stable"):
        if eligible[r[i], c[i]]:
            secondary.append((r[i], c[i]))
            reserve(r[i], c[i])

    secondary.sort()
    data = bytearray()
    for r, c in secondary:
        slope = np.clip(-sideways[r, c] * .36, -.55, .55)
        grip = ("bac" if lip[r, c] >= .052 else "pince" if abs(slope) > .3 else
                "reglette" if lip[r, c] > .016 else "plat")
        y = np.clip(-prominence[r, c] - .04, -.11, -.01)
        data += struct.pack("<bHbbB", c - 450, r - 120, round(y * 1000),
                            round(slope * 100), KINDS.index(grip))
    return secondary, encode(data)


def section(cloud, route):
    name = route["name"].lower()
    with np.load(ZIRBEN / f"{name}.npz") as source:
        depth, valid = source["depth"], source["valid"]
    # Same 9 m width and 1.2 m lower margin as contact.js hasRock().
    assert depth.shape == valid.shape == (round(route["top"] * 100) + 241, 901)
    seen = measured_cells(cloud, name, depth.shape)
    rock = mask(valid)
    main = [(120 + round(z * 100), 450 + round(x * 100)) for x, z, *_ in route["holds"]]
    assert all(seen[r, c] for r, c in main)
    prominence = nd.gaussian_filter(depth, 12) - depth
    # Gain over a 6 cm patch, median across three adjacent columns. Limit
    # the contribution of prominence to 17.5 mm on sharp discontinuities.
    lip = nd.median_filter(np.roll(depth, -3, axis=0) - np.roll(depth, 3, axis=0), (1, 3))
    gain = np.minimum(lip, .09) + .35 * np.clip(prominence, 0, .05)
    # Check returns on the lip itself, above and below it.
    eligible = seen & np.roll(seen, -3, axis=0) & np.roll(seen, 3, axis=0)
    eligible[:-1, :-1] &= rock.repeat(5, 0).repeat(5, 1)
    more, extra = additional(depth, lip, prominence, gain, eligible, main, route["top"])
    data = bytearray()
    v, u = np.mgrid[-3:4, -3:4]
    for r, c in main + more:
        assert seen[r, c] and rock[r//5, c//5]
        patch = depth[r + v, c + u]
        present = seen[r + v, c + u]
        x, z = u[present], v[present]
        normal, _, scatter = fit(x / 100, z / 100, patch[present], np.exp(-(x*x+z*z) / 18))
        ledge = max(0, gain[r, c]) / .085
        data += record(normal, scatter / .006, ledge, depth[r, c] * 1000, -prominence[r, c])
    print(name, len(main), "guided contacts,", len(more), "secondary contacts")
    return dict(count=len(main), samples=encode(data), extra=extra, rock=encode(np.packbits(rock)))


def elcap(route):
    # Same orthographic axes and 68 m datum as cliff-elcap.py. Crop the LAS
    # to the route corridor, then index points by height for local fits.
    path = DATA / "elcap/ElCapitan_20220504_1800.las"
    scan = route["scan"]
    line = np.asarray(scan["line"])
    assert len(line) == route["top"] + 1
    axis = 37 + scan["width"] * line[:, 0]
    levels = np.arange(len(axis))
    co, si = np.cos(.19), np.sin(.19)
    pieces = []
    with laspy.open(path) as source:
        assert source.header.point_count == 59003461
        for points in source.chunk_iterator(1_000_000):
            x, y, z = np.asarray(points.x), np.asarray(points.y), np.asarray(points.z) - 68
            u = co * y - si * (x + 700) + 700
            select = (u > axis.min()-5) & (u < axis.max()+5) & (z >= -2) & (z <= route["top"]+2)
            u, z, d = u[select], z[select], -co * x[select] - si * y[select]
            close = abs(u - np.interp(z, levels, axis)) < 5
            pieces.append(np.column_stack([u[close], z[close], d[close]]))
    points = np.concatenate(pieces)
    u, z, d = points[np.argsort(points[:, 1])].T
    data = bytearray()
    for i, hold in enumerate(route["holds"]):
        assert hold["id"] == f"p{i}"
        height = hold["z"]
        centre = np.interp(height, levels, axis) + hold["x"]
        distance = np.interp(height, levels, line[:, 2])
        low, high = np.searchsorted(z, [height-2, height+2])
        x, v, y = u[low:high]-centre, z[low:high]-height, d[low:high]
        r2 = x*x + v*v
        ok = (r2 < 1) & (abs(y-distance) < 2)
        if ok.sum() < 12:
            ok = (r2 < 4) & (abs(y-distance) < 3)
        assert ok.sum() >= 12
        normal, depth, scatter = fit(x[ok], v[ok], y[ok], np.exp(-r2[ok]))
        # The metric relief is real, the lip will be simulated in contact.js.
        data += record(normal, scatter / .20, 0, (depth-600)*100, hold["y"])
    print("El Capitan", len(route["holds"]), "metric fits")
    return dict(count=len(route["holds"]), samples=encode(data))


if __name__ == "__main__":
    zirben, yosemite = game_routes()
    rock = laspy.read(ZIRBEN / "original/OnlyRock_bottompart_final_norm.las")
    routes = {"zirben-" + route["name"].lower(): section(rock, route) for route in zirben}
    del rock
    routes["elcap"] = elcap(yosemite)
    with (CLIMBING / "contact-data.js").open("w") as out:
        out.write("// Generated by tools/cliff-contact.py\n")
        out.write("// Rocktopo, Bottaro et al. (2024), doi:10.5281/zenodo.13838949, CC BY 4.0\n")
        out.write("// Adaptation: projected contacts and coverage. See assets/CREDITS.md.\n")
        out.write("// USGS, Corbett, Collins and Helfrich, doi:10.5066/P1YT5RK3, CC0\n")
        out.write("export const contacts = " + json.dumps(routes, indent=2) + ";\n")
