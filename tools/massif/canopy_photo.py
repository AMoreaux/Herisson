"""Offline check of LiDAR peaks against orthophotos at two resolutions."""

from io import BytesIO

import numpy as np
import requests
from imagery import CENTER, SCALE
from PIL import Image


def photo(path, french, east, north, span, pixels):
    """Square centred in game metres. WMS 1.3.0 uses latitude first."""
    lon, lat = CENTER[0] + east / SCALE[0], CENTER[1] - north / SCALE[1]
    dx, dy = span / (2 * SCALE[0]), -span / (2 * SCALE[1])
    if french:
        url = "https://data.geopf.fr/wms-r"
        layer = "ORTHOIMAGERY.ORTHOPHOTOS"
        bounds = lat - dy, lon - dx, lat + dy, lon + dx
    else:
        url = "https://www.ign.es/wms-inspire/pnoa-ma"
        layer = "OI.OrthoimageCoverage"
        bounds = lon - dx, lat - dy, lon + dx, lat + dy

    if path.exists():
        data = path.read_bytes()
    else:
        response = requests.get(
            url,
            params={
                "SERVICE": "WMS",
                "VERSION": "1.3.0" if french else "1.1.1",
                "REQUEST": "GetMap",
                "LAYERS": layer,
                "STYLES": "",
                "CRS" if french else "SRS": "EPSG:4326",
                "BBOX": ",".join(map(str, bounds)),
                "WIDTH": pixels,
                "HEIGHT": pixels,
                "FORMAT": "image/jpeg",
            },
            timeout=60,
        )
        response.raise_for_status()
        data = response.content
    with Image.open(BytesIO(data)) as im:
        if im.size != (pixels, pixels) or im.format != "JPEG":
            raise ValueError(f"Unexpected orthophoto: {path}")
        rgb = np.asarray(im.convert("RGB"))
    if not path.exists():
        path.write_bytes(data)
    return rgb


def open_ground(rgb, col, row):
    """Reject shadows, blank imagery and textured canopy in both neighbourhoods."""

    def sample(radius):
        d = np.arange(-radius, radius + 1, 2)
        a, b = np.meshgrid(d, d)
        disk = a * a + b * b <= radius**2
        return rgb[row[:, None] + a[disk], col[:, None] + b[disk]].mean(2, dtype="f")

    inner = sample(8)
    outer = sample(15)
    contrast = inner.std(1)
    return (
        (np.percentile(inner, 5, axis=1) > 110)
        & (inner.mean(1) < 220)
        & (contrast > 1.6)
        & (contrast < 18)
        & (np.percentile(outer, 5, axis=1) > 85)
        & (outer.std(1) < 26)
    )


def confirmed(rgb):
    """Inspect the central 8 m and its 14 m context at 20 cm per pixel."""
    core = rgb[160:200, 160:200].astype("f")
    r, g, b = core.mean((0, 1))
    # Pale mineral surfaces have more fine texture than open pasture.
    threshold = 100 if 2 * g - r - b < 20 else 110
    light = core.mean(2)
    return (
        1.6 < light.std() < 30
        and light.mean() < 220
        and np.percentile(light, 5) > threshold
        and np.percentile(rgb[145:215, 145:215].mean(2), 5) > 90
    )


def tile_photos(points, cache, ign):
    """Yield the matching orthophoto and metre offsets for each group."""
    cache.mkdir(parents=True, exist_ok=True)
    x, y, _, source = points.T
    # 2 km tiles, 20 m overlap on every side. Pixels start in the northwest.
    tile = (x // 2000 + 5) + 10 * (y // 2000 + 5)
    keys = 2 * tile + (source == ign)
    for key in np.unique(keys):
        k, fr = divmod(int(key), 2)
        east, north = (k % 10 - 5) * 2000 + 1000, (k // 10 - 5) * 2000 + 1000
        rgb = photo(cache / f"{k}_{fr}.jpg", fr, east, north, 2040, 3000)
        ids = np.flatnonzero(keys == key)
        yield ids, rgb, x[ids] + 0.5 - east + 1020, north + 1020 - y[ids] - 0.5, fr


def keep_crowns(points, cache, ign):
    """Return a mask in input order. Missing files must never silently skip a tile."""
    x, y = points[:, :2].T
    keep = np.ones(len(points), bool)
    candidates = 0
    for ids, rgb, u, v, fr in tile_photos(points, cache, ign):
        col, row = (u / 0.68).astype(int), (v / 0.68).astype(int)
        for i in ids[open_ground(rgb, col, row)]:
            candidates += 1
            path = cache / f"detail-{fr}-{x[i]}-{y[i]}.jpg"
            keep[i] = not confirmed(photo(path, fr, x[i] + 0.5, y[i] + 0.5, 72, 360))
    print(
        f"Orthophotos: {len(points)} checked, {candidates} reviewed, {(~keep).sum()} removed"
    )
    return keep


def crown_signal(rgb, grey, u, v):
    """Check a 5x5 metre footprint, keeping the centre on the LiDAR peak."""
    # The 20 m tile margins cover all windows, including at the four corners.
    dx, dy = np.meshgrid(np.arange(-2, 3), np.arange(-2, 3))
    col = ((u[:, None] + dx.ravel()) / 0.68).astype(int)
    row = ((v[:, None] + dy.ravel()) / 0.68).astype(int)

    def sample(image, radius):
        d = np.arange(-radius, radius + 1)
        return image[row[..., None, None] + d[:, None], col[..., None, None] + d]

    # 6.12 m for colour, 15.64 m for contrast and cast shadows.
    r, g, b = sample(rgb, 4).mean(axis=(2, 3), dtype="f").transpose(2, 0, 1)
    light = (r + g + b) / 3
    green = g - np.maximum(r, b)
    context = sample(grey, 11)
    contrast = context.std(axis=(2, 3), dtype="f")
    dark = (context < 77).mean(axis=(2, 3))
    # A black or white no-data edge must not supply the missing contrast.
    extreme = ((context < 3) | (context > 251)).mean(axis=(2, 3))
    canopy = (
        (extreme <= 0.05)
        & (light >= 31)
        & (light < 137)
        & (green > 0.5)
        & (contrast > 13)
        & (dark >= 0.085)
    )
    strong = canopy & (green > 1) & (contrast >= 16) & (dark >= 0.12) & (light < 126)
    return canopy[:, 12] & (canopy.sum(1) >= 12) & (strong.sum(1) >= 8)


def confirmed_additions(points, cache, ign):
    """Require positive photo evidence, including for previously empty tiles."""
    keep = np.zeros(len(points), bool)
    for ids, rgb, u, v, _ in tile_photos(points, cache, ign):
        grey = np.asarray(Image.fromarray(rgb).convert("L"))
        for start in range(0, len(ids), 128):
            part = slice(start, start + 128)
            keep[ids[part]] = crown_signal(rgb, grey, u[part], v[part])
    print(
        f"Outside forests: {len(points)} LiDAR candidates, {keep.sum()} supported by photos"
    )
    return points[keep]
