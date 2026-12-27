"""Build the Maladeta crown index. Run offline once the inputs are cached."""

from pathlib import Path

import canopy_open
import canopy_photo
import forest_stands
import numpy as np
import rasterio
from crown_width import measure, width_codes
from imagery import CENTER, SCALE
from rasterio.transform import from_origin
from rasterio.warp import reproject, transform_bounds
from rasterio.windows import Window, from_bounds
from scipy import ndimage as ndi

ROOT = Path(__file__).resolve().parents[2]
HD = ROOT / "data/hd"
OUTPUT = ROOT / "crates/pyren3d-terrain/src/vegetation/maladeta.bin"
SIDE = 20000
HALF = SIDE // 2
GRID = from_origin(
    CENTER[0] - HALF / SCALE[0],
    CENTER[1] - HALF / SCALE[1],
    1 / SCALE[0],
    -1 / SCALE[1],
)
NODATA = 255
SATELLITE, IGN, ICGC, ARAGON = range(4)
LABELS = ["Meta/WRI", "IGN", "ICGC", "Aragón"]


def warp(path, satellite=False):
    """Read only the overlap, honour cloud masks, keep valid zero heights."""
    with rasterio.open(path) as src:
        bounds = transform_bounds(src.crs, 4326, *src.bounds)
        w = from_bounds(*bounds, transform=GRID)
        left = max(0, int(w.col_off) - 2)
        top = max(0, int(w.row_off) - 2)
        right = min(SIDE, int(w.col_off + w.width) + 2)
        bottom = min(SIDE, int(w.row_off + w.height) + 2)
        if right <= left or bottom <= top:
            return None
        dst = Window(left, top, right - left, bottom - top)
        view = rasterio.windows.transform(dst, GRID)
        roi = transform_bounds(4326, src.crs, *rasterio.windows.bounds(dst, GRID))
        win = src.window(*roi)
        win = Window(
            int(win.col_off) - 2,
            int(win.row_off) - 2,
            int(win.width) + 5,
            int(win.height) + 5,
        )
        win = win.intersection(Window(0, 0, src.width, src.height))
        if satellite:
            # In these two v6 tiles, the separate cloud layer flags clouds
            # with 255 (opposite to GDAL validity). Verify against the actual
            # observations, so a change of convention cannot erase the map.
            raw = src.read(1, window=win)
            cloud = src.read_masks(1, window=win) != 0
            if np.count_nonzero(raw[cloud]) > np.count_nonzero(raw) / 2:
                raise ValueError(f"Check cloud mask convention: {path}")
            raw[cloud] = NODATA
        else:
            raw = src.read(1, window=win, masked=True)
        if raw.dtype != np.uint8:
            raw = np.clip(np.rint(raw), 0, 254).astype("u1")
        out = np.empty((bottom - top, right - left), "u1")
        reproject(
            raw if satellite else raw.filled(NODATA),
            out,
            src_transform=src.window_transform(win),
            src_crs=src.crs,
            src_nodata=NODATA,
            dst_transform=view,
            dst_crs=4326,
            dst_nodata=NODATA,
        )
        return dst.toslices(), out


def overlay(height, source, data, code):
    # A LiDAR zero is a measured gap, not an invitation to add a tree.
    valid = data != NODATA
    height[valid] = data[valid]
    source[valid] = code


def mosaic():
    _, land = warp(HD / "worldcover.tif")
    if land.shape != (SIDE, SIDE) or np.any(land == NODATA):
        raise ValueError("Incomplete ESA WorldCover map")
    forest = land == 10
    print(f"WorldCover tree cover: {forest.mean():.2%}")
    height = np.zeros_like(land)
    source = np.full_like(land, NODATA)
    for code, paths in [
        (SATELLITE, [HD / f"{key}.tif" for key in (120222200, 120222201)]),
        (ARAGON, sorted((HD / "canopy-es").glob("aragon-*.tif"))),
        (ICGC, sorted((HD / "canopy-es").glob("icgc-*.tif"))),
        (IGN, sorted((HD / "canopy-fr").glob("*.tif"))),
    ]:
        expected = {IGN: 114, ICGC: 6, ARAGON: 83, SATELLITE: 2}
        if len(paths) != expected[code]:
            raise ValueError(
                f"Expected {expected[code]} {LABELS[code]} rasters, got {len(paths)}"
            )
        for path in paths:
            if code == SATELLITE and not path.with_suffix(".tif.msk").is_file():
                raise FileNotFoundError(f"Missing cloud mask for {path}")
            result = warp(path, code == SATELLITE)
            if result is None:
                continue
            window, data = result
            overlay(height[window], source[window], data, code)
        print(f"{LABELS[code]}: {len(paths)} rasters")
    for code, label in [*enumerate(LABELS), (NODATA, "No data")]:
        mask = source == code
        area = np.count_nonzero(mask)
        trees = np.count_nonzero(forest & mask)
        print(
            f"{label}: {area / 1e6:.4f} km², including {trees / 1e6:.4f} km² tree cover"
        )
        if code == NODATA and trees:
            raise ValueError(f"Missing height data for {trees} forest pixels")
    # Local QA artefact with the winning source for every square metre.
    with rasterio.open(
        HD / "canopy-sources.tif",
        "w",
        driver="GTiff",
        width=SIDE,
        height=SIDE,
        transform=GRID,
        crs="EPSG:4326",
        count=1,
        dtype="uint8",
        nodata=NODATA,
        tiled=True,
        compress="deflate",
    ) as dst:
        dst.write(source, 1)
    height[(height > 45) | ((source == SATELLITE) & (height < 5))] = 0
    return height, source, land


def peaks(height):
    """One local maximum per 7×7 neighbourhood, with deterministic ties."""
    # Rank by the sum of a 3×3 patch to dampen isolated returns on rock.
    smooth = ndi.convolve(height, np.ones((3, 3), "u2"), output="u2", mode="constant")
    y, x = np.ogrid[: height.shape[0], : height.shape[1]]
    # The low six bits are distinct within each neighbourhood.
    rank = smooth * 64 + ((y % 8) * 8 + x % 8).astype("u2")
    return (
        (smooth >= 27)
        & (smooth > height)
        & (height >= 4)
        & (rank == ndi.maximum_filter(rank, 7))
    )


def crowns(height, source):
    # Process strips with the full filter halo, never per 256 m render tile.
    records = []
    rows, cols = height.shape
    for start in range(0, rows, 512):
        lo = max(0, start - 8)
        band = height[lo : start + 512 + 8]
        y, x = np.nonzero(peaks(band)[start - lo : start - lo + 512])
        row = start + y
        # The terrain projection uses positive north, unlike raster rows.
        # Select the actual highest return near the smoothed maximum.
        # Keep the centre on ties and never borrow a neighbouring source.
        h = height[row, x]
        provider = source[row, x]
        px, py = x.copy(), row.copy()
        for dy, dx in (
            (0, -1),
            (0, 1),
            (-1, 0),
            (1, 0),
            (-1, -1),
            (-1, 1),
            (1, -1),
            (1, 1),
        ):
            u, v = (x + dx).clip(0, cols - 1), (row + dy).clip(0, rows - 1)
            better = (source[v, u] == provider) & (height[v, u] > h)
            h[better] = height[v[better], u[better]]
            px[better], py[better] = u[better], v[better]
        records.append(np.column_stack((px - HALF, HALF - 1 - py, h, provider)))
    return np.concatenate(records)


def pack(points, taxa, diameters):
    """CHM2: palette, 80×80 tile offsets, then five bytes per crown."""
    x, y, h, provider = points.T
    if (
        np.any((x < -HALF) | (x >= HALF))
        or np.any((y < -HALF) | (y >= HALF))
        or np.any((h < 4) | (h > 45))
        or np.any((provider < 0) | (provider > 3))
        or np.any((taxa & 63) >= len(forest_stands.TAXA))
        or np.any(((diameters & 127) < 4) | ((diameters & 127) > 96))
        or np.any((provider == SATELLITE) & (diameters < 128))
    ):
        raise ValueError("Invalid crown")
    tile = (y // 256 + 40) * 80 + x // 256 + 40
    offsets = np.bincount(tile, minlength=6400).cumsum()
    order = np.lexsort((x, y, tile))
    if np.any((np.diff(x[order]) == 0) & (np.diff(y[order]) == 0)):
        raise ValueError("Duplicate crown")
    data = np.column_stack((x % 256, y % 256, h + 64 * provider, taxa, diameters))
    return (
        b"CHM2"
        + bytes([len(forest_stands.TAXA)])
        + forest_stands.palette()
        + np.r_[0, offsets].astype("<u4").tobytes()
        + data[order].astype("u1").tobytes()
    )


def elevations(points):
    # The local treeline varies by aspect. Above this generous upper limit
    # a canopy detection is more likely to be an outcrop or a steep face.
    dem = ROOT / "data/cache/Copernicus_DSM_COG_10_N42_00_E000_00_DEM.tif"
    x, y = points[:, :2].T + 0.5
    with rasterio.open(dem) as src:
        col, row = ~src.transform * (CENTER[0] + x / SCALE[0], CENTER[1] - y / SCALE[1])
        ground = src.read(1)[row.astype(int), col.astype(int)]
    return ground


def enrich(points, ground, widths, forest_count):
    x, y, h, provider = points.T
    # Prefer the MFE25 inventory in the small overlaps at the border.
    paths = [HD / "stands-fr.geojson", HD / "stands-es.geojson"]
    mixes, direct = forest_stands.stands_at(
        paths, GRID, (SIDE, SIDE), HALF - 1 - y, HALF + x
    )
    taxa, used = forest_stands.classify(points, ground, mixes, direct, forest_count)
    diameter = width_codes(widths, h, forest_count)
    for code, label in enumerate(LABELS):
        count = np.count_nonzero(provider == code)
        print(f"{label}: {count} crowns")
        if count == 0:
            raise ValueError(f"Missing input for {label}")
    print(f"{len(points)} crowns, median height {np.median(h)} m")
    print(
        f"Median span {np.median(diameter & 127) / 4} m, {np.sum(diameter < 128)} from profiles"
    )
    print("Estimated / group / mixed / single:", np.bincount(taxa >> 6, minlength=4))
    print("Of the estimates, altitude only:", np.count_nonzero(used == 0))
    # Open-country crowns already passed the stricter positive photo test.
    keep = np.ones(len(points), bool)
    keep[:forest_count] = canopy_photo.keep_crowns(
        points[:forest_count], HD / "ortho", IGN
    )
    print(
        f"Final index: {keep.sum()} crowns, {len(points) - forest_count} outside forests"
    )
    return pack(points[keep], taxa[keep], diameter[keep])


def build():
    raw, source, land = mosaic()
    # Freeze all measurements of the original forest pass. Applying the mask
    # only after peak extraction would move trees at woodland boundaries.
    forest = np.where(land == 10, raw, 0)
    points = crowns(forest, source)
    points = points[elevations(points) <= 2450]
    widths = measure(forest, source, HALF - 1 - points[:, 1], HALF + points[:, 0])
    del forest

    # Compare against every forest peak before exclusions, so removals and
    # runtime clearings can never become apparent holes to refill.
    raw[source == SATELLITE] = 0
    outside = canopy_open.candidates(
        crowns(raw, source),
        points,
        raw,
        source,
        land,
        (IGN, ICGC, ARAGON),
        IGN,
        ROOT / "data/tiles/maladeta",
    )
    outside = outside[elevations(outside) <= 2450]
    confirmed = canopy_photo.confirmed_additions(outside, HD / "ortho", IGN)
    extra = canopy_open.spaced(confirmed)
    spans = measure(raw, source, HALF - 1 - extra[:, 1], HALF + extra[:, 0])
    combined = np.concatenate((points, extra))
    return enrich(combined, elevations(combined), np.r_[widths, spans], len(points))


if __name__ == "__main__":
    with rasterio.Env(GDAL_CACHEMAX=256 * 1024**2):
        data = build()
    OUTPUT.write_bytes(data)
