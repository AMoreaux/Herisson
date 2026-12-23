"""JPEG mosaics for the overview and for streamed high-resolution patches."""

import math
import time
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from io import BytesIO
from pathlib import Path

import numpy as np
import requests
from PIL import Image
from scipy import ndimage as ndi

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
CACHE = DATA / "cache"
CACHE.mkdir(exist_ok=True, parents=True)
CENTER = (0.615, 42.66)
SCALE = (81989.12019345455, -111086.1151497872)
PROVIDERS = {
    "fr": (
        "https://data.geopf.fr/wmts",
        "ORTHOIMAGERY.ORTHOPHOTOS",
        "normal",
        "PM_0_19",
    ),
    "es": (
        "https://www.ign.es/wmts/pnoa-ma",
        "OI.OrthoimageCoverage",
        "default",
        "GoogleMapsCompatible",
    ),
}


def pixel(x, z, zoom):
    lon = CENTER[0] + x / SCALE[0]
    lat = CENTER[1] + z / SCALE[1]
    return np.array(
        [1 + lon / 180, 1 - math.asinh(math.tan(math.radians(lat))) / math.pi]
    ) * (128 << zoom)


def fetch(key, provider):
    zoom, x, y = key
    url, layer, style, matrix = PROVIDERS[provider]
    url += (
        f"?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER={layer}&STYLE={style}"
        f"&FORMAT=image/jpeg&TILEMATRIXSET={matrix}&TILEMATRIX={zoom}&TILEROW={y}&TILECOL={x}"
    )
    for attempt in range(3):
        try:
            r = requests.get(url, timeout=7)
            if provider == "fr" and r.status_code == 404:
                return np.full((256, 256, 3), 255, np.uint8)
            r.raise_for_status()
            return np.asarray(Image.open(BytesIO(r.content)).convert("RGB"))
        except (OSError, requests.RequestException):
            if attempt == 2:
                raise
            time.sleep(0.5)


@lru_cache(maxsize=180)
def photo(key):
    zoom, x, y = key
    path = CACHE / f"{zoom}-{x}-{y}.jpg"
    if path.exists():
        return np.asarray(Image.open(path).convert("RGB"))
    lat = math.degrees(math.atan(math.sinh(math.pi * (1 - y * 2 / 2**zoom))))
    image = fetch(key, "es")
    if lat > 42.67:
        # Distinguish the olive PNOA placeholder from actual terrain.
        rgb = image.astype("f")
        flat = np.ptp(rgb.reshape(64, 4, 64, 4, 3), axis=(1, 3)).mean(axis=-1) < 7
        r, g, b = rgb[::4, ::4].transpose(2, 0, 1)
        missing = flat & (g - b > 19) & (g - b < 65) & (r + g + b < 525)
        if missing.mean() > 0.003 or lat > 42.7:
            fr = fetch(key, "fr")
            valid = np.any(fr < 247, axis=2)
            mask = ndi.maximum_filter(missing, 7).repeat(4, axis=0).repeat(4, axis=1)
            use = valid & (mask | (lat > 42.7))
            image = np.where(use[:, :, None], fr, image)
    # JPEGs are cached for this local demo only.
    from tempfile import NamedTemporaryFile

    with NamedTemporaryFile(dir=CACHE, delete=False) as tmp:
        Image.fromarray(image).save(tmp, "JPEG", quality=94)
    Path(tmp.name).replace(path)
    return image


pool = ThreadPoolExecutor(max_workers=5)


def best_photo(key):
    try:
        return photo(key)
    except (OSError, requests.RequestException, ValueError):
        zoom, x, y = key
        if zoom <= 14:
            raise
        # Degrade just the failed quadrant. The base zoom is already cached.
        print("Photo unavailable, using parent", key, flush=True)
        parent = best_photo((zoom - 1, x // 2, y // 2))
        u, v = (x % 2) * 128, (y % 2) * 128
        return np.asarray(
            Image.fromarray(parent[v : v + 128, u : u + 128]).resize((256, 256))
        )


def mosaic(zoom, x, y, radius):
    size = 2 * radius + 1
    keys = [
        (zoom, i, j)
        for j in range(y - radius, y + radius + 1)
        for i in range(x - radius, x + radius + 1)
    ]
    arr = np.stack(list(pool.map(best_photo, keys)))
    rgb = (
        arr.reshape(size, size, 256, 256, 3)
        .transpose(0, 2, 1, 3, 4)
        .reshape(256 * size, 256 * size, 3)
    )
    buf = BytesIO()
    Image.fromarray(rgb).save(buf, "JPEG", quality=93)
    return buf.getvalue()


if __name__ == "__main__":
    col, row = np.floor(pixel(0, 0, 14) / 256).astype(int)
    print(col, row, flush=True)
    (DATA / "map.jpg").write_bytes(mosaic(14, col, row, 8))
