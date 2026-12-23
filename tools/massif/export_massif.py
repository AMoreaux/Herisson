"""Static streaming pack for the full WebGPU map. No raw surveys in the browser."""

import argparse
import hashlib
import json
import struct
import zlib
from concurrent.futures import ProcessPoolExecutor
from functools import lru_cache
from pathlib import Path

import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.transform import from_origin
from rasterio.warp import reproject

from server import (
    CACHE,
    CENTER,
    ES,
    FR,
    IGN,
    SCALE,
    bounds,
    french,
    land,
    provider,
    rasters,
)

STEP = 256
# 128 m to the key boundary, 36 m of detail, one interpolation margin.
HALF = 168
PAD = 2
NX, NZ = 37, 39
BLOCK = 4


def keys():
    return [
        (x * STEP, z * STEP) for z in range(-NZ, NZ + 1) for x in range(-NX, NX + 1)
    ]


def extent(crs, x, z, half):
    d = half + 4
    a, b = crs.transform(
        CENTER[0] + (x + np.array([-d, -d, d, d])) / SCALE[0],
        CENTER[1] + (z + np.array([-d, d, -d, d])) / SCALE[1],
    )
    return min(a), min(b), max(a), max(b)


@lru_cache(maxsize=1)
def sources():
    from prepare import HD

    paths = [(path, bounds(path), provider(path)) for path in rasters()]
    border = HD / "border" / "icgc-2m.tif"
    if border.exists():
        with rasterio.open(border) as src:
            paths.append((border, src.bounds, 5))
    return paths


def mosaic(x, z, half, offline):
    """Warp each source only once per block. Preserve no-data and attribution."""
    side = 4 * half + 1
    h = np.zeros((side, side), "f")
    masks = np.zeros_like(h, dtype="u1")
    transform = from_origin(
        CENTER[0] + (x - half - 0.25) / SCALE[0],
        CENTER[1] + (z - half - 0.25) / SCALE[1],
        0.5 / SCALE[0],
        -0.5 / SCALE[1],
    )

    def add(data, affine, epsg, kind):
        tmp = np.empty_like(h)
        reproject(
            data,
            tmp,
            src_transform=affine,
            src_crs=f"EPSG:{epsg}",
            src_nodata=-9999,
            dst_transform=transform,
            dst_crs="EPSG:4326",
            dst_nodata=0,
            resampling=Resampling.bilinear,
        )
        valid = (masks == 0) & (tmp > 300) & (tmp < 3600)
        h[valid] = tmp[valid]
        masks[valid] = kind

    left, bottom, right, top = extent(ES, x, z, half)
    for path, b, kind in sources():
        if b.right < left or b.left > right or b.top < bottom or b.bottom > top:
            continue
        with rasterio.open(path) as src:
            w = rasterio.windows.from_bounds(left, bottom, right, top, src.transform)
            col = max(0, int(w.col_off))
            row = max(0, int(w.row_off))
            w = rasterio.windows.Window(
                col,
                row,
                min(src.width, int(w.col_off + w.width) + 1) - col,
                min(src.height, int(w.row_off + w.height) + 1) - row,
            )
            data = src.read(1, window=w)
            data[~np.isfinite(data) | (data < 300) | (data > 3600)] = -9999
            add(data, src.window_transform(w), 25831, kind)
        if masks.all():
            break
    if not masks.all():
        left, bottom, right, top = extent(FR, x, z, half)
        for i in range(int(left // 500), int(right // 500) + 1):
            for j in range(int(bottom // 500), int(top // 500) + 1):
                u, v = i * 500, j * 500
                if (i // 2, j // 2) not in IGN or (
                    offline and not (CACHE / f"fr-{u}-{v}.tif").exists()
                ):
                    continue
                add(french(u, v), from_origin(u, v + 500, 0.5, 0.5), 2154, 3)
    return residual(h, masks), masks | (land(x, z, half) << 3)


def residual(h, source):
    """Same high-pass as Patch::detail, integer units of 2.5 cm, no datum shift."""
    dm = np.rint(h * 10).astype("i4")
    dm[source == 0] = 0
    mid = dm[3:-3, 3:-3]
    neighbors = [dm[:-6, 3:-3], dm[6:, 3:-3], dm[3:-3, :-6], dm[3:-3, 6:]]
    valid = (source[3:-3, 3:-3] != 0) & (np.minimum.reduce(neighbors) > 0)
    out = np.zeros_like(source, dtype="i1")
    out[3:-3, 3:-3] = np.where(valid, np.clip(4 * mid - sum(neighbors), -11, 14), 0)
    return out


def encode(x, z, r, m, mobile):
    # Decimate the local deviations, never re-filter the slope at a new scale.
    step = 2 if mobile else 1
    header = struct.pack("<4siiB", b"HLD1", x, z, step)
    return zlib.compress(
        header + r[::step, ::step].tobytes() + m[::step, ::step].tobytes(), 4
    )


def block(args):
    folder, x, z, offline, refresh = args
    offsets = [
        (i, j)
        for i in range(BLOCK)
        for j in range(BLOCK)
        if x + i * STEP <= NX * STEP and z + j * STEP <= NZ * STEP
    ]
    if not refresh and all(
        (folder / f"{x + i * STEP}_{z + j * STEP}.{ext}").exists()
        for i, j in offsets
        for ext in ["h", "m"]
    ):
        return
    delta = (BLOCK - 1) * STEP // 2
    r, m = mosaic(x + delta, z + delta, delta + HALF + PAD, offline)
    for i, j in offsets:
        a, b = x + i * STEP, z + j * STEP

        def region(idx):
            start = 2 * (idx * STEP + PAD)
            return slice(start, start + 4 * HALF + 1)

        section = region(j), region(i)
        for mobile in [False, True]:
            path = folder / f"{a}_{b}.{'m' if mobile else 'h'}"
            payload = encode(a, b, r[section], m[section], mobile)
            tmp = path.with_suffix(".partial")
            tmp.write_bytes(payload)
            tmp.replace(path)


def align(folder, dx, dz, axis):
    """Use one canonical sample for both copies of a block overlap.

    GDAL may approximate a transformed scanline differently in adjacent
    blocks. Inside a block all windows already share the same source array.
    Process east/west first, then north/south so corners agree as well.
    """
    for x, z in keys():
        if ((x // STEP + NX if dx else z // STEP + NZ) + 1) % BLOCK:
            continue
        if x + dx > NX * STEP or z + dz > NZ * STEP:
            continue
        pair = [(x, z), (x + dx, z + dz)]

        def load(key):
            path = folder / f"{key[0]}_{key[1]}.h"
            raw = zlib.decompress(path.read_bytes())
            if raw[:13] != struct.pack("<4siiB", b"HLD1", *key, 1):
                raise ValueError(f"Bad key {key}")
            return (
                np.frombuffer(raw, "u1", offset=13)
                .reshape(2, 4 * HALF + 1, 4 * HALF + 1)
                .copy()
            )

        grids = [load(k) for k in pair]
        a, b = [grid.swapaxes(axis, 2) for grid in grids]
        overlap = a.shape[-1] - 2 * STEP
        mid = overlap // 2
        if np.array_equal(a[:, :, -overlap:], b[:, :, :overlap]):
            continue
        b[:, :, :mid] = a[:, :, -overlap : -mid - 1]
        a[:, :, -mid - 1 :] = b[:, :, mid:overlap]
        for (u, v), grid in zip(pair, grids):
            for mobile, ext in [(False, "h"), (True, "m")]:
                path = folder / f"{u}_{v}.{ext}"
                tmp = path.with_suffix(".partial")
                tmp.write_bytes(encode(u, v, *grid, mobile))
                tmp.replace(path)


def index(folder):
    digest = hashlib.sha256()
    for x, z in keys():
        for ext in ["h", "m"]:
            path = folder / f"{x}_{z}.{ext}"
            digest.update(path.read_bytes())
    version = digest.hexdigest()
    (folder / "index.json").write_text(
        json.dumps({"version": version, "tiles": len(keys())}) + "\n"
    )
    print(version, len(keys()))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument(
        "--offline", action="store_true", help="only use cached French surveys"
    )
    parser.add_argument("--jobs", type=int, default=2)
    parser.add_argument("--refresh", action="store_true")
    parser.add_argument(
        "--bounds", type=int, nargs=4, metavar=("WEST", "NORTH", "EAST", "SOUTH")
    )
    opts = parser.parse_args()
    folder = opts.folder
    folder.mkdir(parents=True, exist_ok=True)
    if opts.refresh:
        (folder / "index.json").unlink(missing_ok=True)
    jobs = []
    for z in range(-NZ, NZ + 1, BLOCK):
        for x in range(-NX, NX + 1, BLOCK):
            if opts.bounds:
                west, north, east, south = opts.bounds
                span = (BLOCK - 1) * STEP + HALF
                if (
                    x * STEP + span < west
                    or x * STEP - HALF > east
                    or z * STEP + span < north
                    or z * STEP - HALF > south
                ):
                    continue
            jobs.append((folder, x * STEP, z * STEP, opts.offline, opts.refresh))
    with ProcessPoolExecutor(max_workers=opts.jobs) as pool:
        for i, _ in enumerate(pool.map(block, jobs), 1):
            if i % 10 == 0 or i == len(jobs):
                print(i, len(jobs), flush=True)
    if not opts.bounds:
        align(folder, STEP, 0, 2)
        align(folder, 0, STEP, 1)
        index(folder)


if __name__ == "__main__":
    main()
