"""Generate metric sections for Blender and contacts for the climbing game.

Input in target/esc-check/zirben/ (see docs/escalade.md).
Rocktopo, Bottaro et al. (2024), doi:10.5281/zenodo.13838949, CC BY 4.0.
"""
import json
from pathlib import Path
import zlib

import laspy
import numpy as np
from scipy import ndimage as nd

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "target/esc-check/zirben"
VIEWER = ROOT / "crates/pyren3d-viewer"
CREDIT = ("Rocktopo (2024) · C. Bottaro, L.-Y. Chang, D. Thomas, S. Jai, A. Kedich, J. Doornbos\n"
          "https://doi.org/10.5281/zenodo.13838949 · https://creativecommons.org/licenses/by/4.0/\n"
          "Adaptation · projection locale, maillage, éclairage, tracé et appuis de jeu.")
WIDTH = 9
MARGIN = 1.2


def section(cloud, name, start, top):
    route = np.loadtxt(next((DATA / "routes").glob(f"*_{name}.poly")))
    # Local right, into the wall, up. The last two routes face west.
    if name == "klupa":
        right, depth = np.asarray(cloud.x), np.asarray(cloud.y)
    else:
        right, depth = np.asarray(cloud.y), -np.asarray(cloud.x)
        route[:, :2] = route[:, [1, 0]] * [1, -1]
    origin = route[0, 2] + start
    route[:, 2] -= origin
    center = (route[:, 0].max() + route[:, 0].min()) / 2
    route[:, 0] -= center
    height = top + MARGIN * 2
    x, z = right - center, np.asarray(cloud.z) - origin
    shape = round(height * 100) + 1, WIDTH * 100 + 1
    region = np.flatnonzero((abs(x) <= WIDTH / 2) & (z >= -MARGIN) & (z <= top + MARGIN))
    keep = region[abs(depth[region] - np.interp(z[region], route[:, 2], route[:, 1])) < 2.2]
    cols = np.rint((x[keep] + WIDTH / 2) * 100).astype(int)
    rows = np.rint((z[keep] + MARGIN) * 100).astype(int)
    cells = rows * shape[1] + cols
    count = np.bincount(cells, minlength=np.prod(shape)).reshape(shape)
    distance, nearest = nd.distance_transform_edt(count == 0, return_indices=True)

    def field(values):
        grid = np.bincount(cells, weights=values[keep], minlength=count.size).reshape(shape)
        return (grid / np.maximum(1, count))[tuple(nearest)]

    # Collapse the scanner's multiple returns to a single front-facing sheet.
    # Bridge small holes in the display mesh only. Contacts require actual returns.
    relief = nd.gaussian_filter(nd.median_filter(field(depth), 3), .86)
    rgb = np.stack([field(c) / 65535 for c in (cloud.red, cloud.green, cloud.blue)], axis=-1)
    np.savez(DATA / (name + ".npz"), height=height, width=WIDTH, valid=distance < 6,
             depth=relief, rgb=rgb, credit=CREDIT)
    print(name, len(keep), "returns", np.percentile(rgb, [5, 50, 95]))
    # A positive change of depth above a cell suggests an upward facing lip.
    # Fine relief gives the lip width and coarser relief the local wall plane.
    lip = np.roll(relief, -3, axis=0) - np.roll(relief, 3, axis=0)
    plane = nd.gaussian_filter(relief, 12)
    edge = np.clip(lip, -.05, .09) + np.clip(plane - relief, -.05, .05) * .45
    sideways = np.gradient(relief, axis=1) * 100
    holds = []
    count_rows = round((top - 1.30) / .66)

    def sample(cx, cz, summit):
        j = round((cx + WIDTH / 2) * 100)
        i = round((cz + MARGIN) * 100)
        reach = 0 if summit else 4
        a, b = np.mgrid[i-reach:i+reach+1, j-10:j+11]
        valid = count[a, b] > 0
        for hx, hz, *_ in holds:
            valid &= (b - WIDTH * 50 - 100 * hx)**2 + (a - MARGIN * 100 - 100 * hz)**2 >= 40**2
        if not valid.any():
            raise ValueError(f"{name} · unsupported contact at {cx}, {cz}")
        score = edge[a, b] - .0003 * (b-j)**2 - .0007 * (a-i)**2
        k = np.argmax(np.where(valid, score, -np.inf))
        r, c = a.flat[k], b.flat[k]
        slope = float(np.clip(-sideways[r, c] * .36, -.55, .55))
        grip = ("bac" if lip[r, c] >= .052 else "pince" if abs(slope) > .3 else
                "reglette" if lip[r, c] > .016 else "plat")
        # Remove the large-scale plane so the IK solver gets local prominence.
        y = float(np.clip(relief[r, c] - plane[r, c] - .04, -.11, -.01))
        holds.append([round(c/100 - WIDTH/2, 2), round(r/100 - MARGIN, 2),
                      round(y, 3), grip, round(slope, 3)])

    for row in range(-2, count_rows+1):
        left = {-2: .1, -1: .58}.get(row, 1.3 + row * (top - 1.3) / count_rows)
        right = {-2: .3, -1: .95}.get(row, top if row == count_rows else left + .22)
        for side, level in [(-1, left), (1, right)]:
            centerline = np.interp(level, route[:, 2], route[:, 0])
            # Keep paired contacts within reach across the Heidi traverse
            # and clear of the missing returns on Klupa's left edge.
            sample(max(centerline, -.19) + side * .24, level, row == count_rows)

    profile = []
    for h in np.linspace(0, top, round(top * 10) + 1):
        dx = np.interp(h, route[:, 2], route[:, 0])
        d = relief[round((h + MARGIN)*100), round((dx + WIDTH/2)*100)]
        profile.append([round(.5 + dx/WIDTH, 5), round(1 - (h+MARGIN)/height, 5), round(d, 3)])
    return dict(name=name.capitalize(), top=top, holds=holds,
                scan=dict(src=f"assets/climbing/zirben-{name}.webp", width=WIDTH,
                          height=round(height, 2), origin=[round(center, 5), round(origin, 5)], line=profile))


if __name__ == "__main__":
    path = DATA / "original/OnlyRock_bottompart_final_norm.las"
    with path.open("rb") as source:
        crc = 0
        while chunk := source.read(1024 * 1024):
            crc = zlib.crc32(chunk, crc)
    if crc != 0x7d5a572f:
        raise ValueError("Incomplete or unexpected LAS file")
    points = laspy.read(path)
    # Trim the endpoints instead of inventing rock beyond the observed area.
    routes = [section(points, "david", .28, 8.0), section(points, "heidi", .28, 7.4),
              section(points, "klupa", .5, 4.8)]
    with (VIEWER / "climbing/zirben-data.js").open("w") as out:
        out.write("// Generated by tools/cliff-zirben.py\n// " + CREDIT.replace("\n", "\n// ") + "\n")
        out.write("export const zirben = [\n")
        for route in routes:
            out.write("  " + json.dumps(route, separators=(",", ":")) + ",\n")
        out.write("];\n")
