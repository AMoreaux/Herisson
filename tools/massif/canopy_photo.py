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


def keep_crowns(points, cache, ign):
    """Return a mask in input order. Missing files must never silently skip a tile."""
    cache.mkdir(parents=True, exist_ok=True)
    x, y, _, source = points.T
    # 2 km tiles, 20 m overlap on every side. Pixels start in the northwest.
    tile = (x // 2000 + 5) + 10 * (y // 2000 + 5)
    keys = 2 * tile + (source == ign)
    keep = np.ones(len(points), bool)
    candidates = 0
    for key in np.unique(keys):
        k, fr = divmod(int(key), 2)
        east, north = (k % 10 - 5) * 2000 + 1000, (k // 10 - 5) * 2000 + 1000
        rgb = photo(cache / f"{k}_{fr}.jpg", fr, east, north, 2040, 3000)
        ids = np.flatnonzero(keys == key)
        col = ((x[ids] + 0.5 - east + 1020) / 0.68).astype(int)
        row = ((north + 1020 - y[ids] - 0.5) / 0.68).astype(int)
        for i in ids[open_ground(rgb, col, row)]:
            candidates += 1
            path = cache / f"detail-{fr}-{x[i]}-{y[i]}.jpg"
            keep[i] = not confirmed(photo(path, fr, x[i] + 0.5, y[i] + 0.5, 72, 360))
    print(
        f"Orthophotos: {len(points)} checked, {candidates} reviewed, {(~keep).sum()} removed"
    )
    return keep
