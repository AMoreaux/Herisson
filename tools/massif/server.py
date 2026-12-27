"""Loopback-only streaming server. Serve public assets and bounded DEM/WMTS patches."""

import gzip
import json
import mimetypes
import re
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import BoundedSemaphore
from urllib.parse import urlsplit

import numpy as np
import rasterio
import requests
from imagery import CACHE, CENTER, DATA, ROOT, SCALE, mosaic, pixel
from prepare import HD, REPO
from pyproj import Transformer
from rasterio.features import rasterize
from rasterio.transform import from_origin
from rasterio.windows import Window
from scipy import ndimage as ndi
from shapely import STRtree, box
from shapely.affinity import affine_transform
from shapely.geometry import shape

# Only burn polygons intersecting the requested window. The upper bits of
# each provenance byte carry the land cover for the close-range mesh.
COVER = {"forest": 1, "wood": 1, "bare_rock": 2, "scree": 2, "glacier": 3, "water": 4}


def land_index():
    areas = json.loads(
        (REPO / "crates/pyren3d-viewer/assets/osm-areas.geojson").read_text()
    )
    polygons = []
    kinds = []
    for feature in areas["features"]:
        kind = COVER.get(feature["properties"]["kind"])
        if kind:
            sx, sz = SCALE
            polygons.append(
                affine_transform(
                    shape(feature["geometry"]),
                    [sx, 0, 0, sz, -CENTER[0] * sx, -CENTER[1] * sz],
                )
            )
            kinds.append(kind)
    return STRtree(polygons), kinds


areas, kinds = land_index()


def land(cx, cz, half=128):
    side = half * 4 + 1
    margin = half + 1
    ids = areas.query(box(cx - margin, cz - margin, cx + margin, cz + margin))
    if not ids.size:
        return np.zeros((side, side), "u1")
    rings = sorted(((areas.geometries[i], kinds[i]) for i in ids), key=lambda p: p[1])
    return rasterize(
        rings,
        out_shape=(side, side),
        transform=from_origin(cx - half - 0.25, cz - half - 0.25, 0.5, -0.5),
        dtype="uint8",
    )


REGIONAL = np.memmap(DATA / "medium.bin", dtype="<u2", mode="r", shape=(4401, 4401))
ES = Transformer.from_crs(4326, 25831, always_xy=True)
FR = Transformer.from_crs(4326, 2154, always_xy=True)
IGN = set()
for feature in json.loads((DATA / "ign.json").read_text())["features"]:
    url = feature["properties"].get("url_mnt") or ""
    key = re.search(r"FXX_(\d+)_(\d+)_MNT", url)
    if key:
        IGN.add((int(key[1]), int(key[2]) - 1))

FR_WMS = (
    "https://data.geopf.fr/wms-r?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap"
    "&LAYERS=IGNF_LIDAR-HD_MNT_ELEVATION.ELEVATIONGRIDCOVERAGE.LAMB93"
    "&FORMAT=image/geotiff&STYLES=&CRS=EPSG:2154&WIDTH=1000&HEIGHT=1000"
)
remote = ThreadPoolExecutor(max_workers=3)


@lru_cache(maxsize=24)
def french(u, v):
    # A 500 m square fits within the public WMS response limits.
    cache = CACHE / f"fr-{u}-{v}.tif"
    if not cache.exists():
        r = requests.get(FR_WMS + f"&BBOX={u},{v},{u + 500},{v + 500}", timeout=18)
        r.raise_for_status()
        with rasterio.MemoryFile(r.content) as mem, mem.open() as tile:
            if tile.shape != (1000, 1000):
                raise ValueError("IGN raster size")
        from tempfile import NamedTemporaryFile

        with NamedTemporaryFile(dir=CACHE, delete=False) as tmp:
            tmp.write(r.content)
        type(cache)(tmp.name).replace(cache)
    with rasterio.open(cache) as tile:
        return tile.read(1)


@lru_cache(maxsize=256)
def bounds(file):
    with rasterio.open(file) as src:
        if src.crs.to_epsg() != 25831 or src.res != (0.5, 0.5):
            raise ValueError(file.name)
        return src.bounds


def sample(grid, col, row):
    # Avoid interpolating across a no-data border.
    grid = grid.astype("f")
    grid[(grid < 300) | (grid > 3600)] = np.nan
    return ndi.map_coordinates(grid, [row, col], order=1, cval=np.nan)


def provider(file):
    if file.name.startswith("scan"):
        return 2
    if file.name.startswith("icgc"):
        return 4
    return 1


def rasters():
    # The offline crown generator shares this directory with terrain.
    canopy = {"120222200.tif", "120222201.tif", "worldcover.tif", "canopy-sources.tif"}
    terrain = (file for file in HD.glob("*.tif") if file.name not in canopy)
    # Keep the PNOA corridor unchanged where ICGC also has measurements.
    return sorted(terrain, key=lambda file: (provider(file), file.name))


def local_tile(cx, cz):
    half = 128
    axis = np.arange(-half, half + 0.1, 0.5)
    x, z = np.meshgrid(axis + cx, axis + cz)
    # This fallback is available immediately, even outside the HD footprints.
    base = (
        ndi.map_coordinates(
            REGIONAL, [2200 + z / 5, 2200 + x / 5], order=1, mode="nearest"
        )
        * 0.1
    )
    # The transform is nearly affine on a patch. Interpolate the projection
    # from a 9x9 grid rather than transforming a quarter million coordinates.
    lon = x[::64, ::64] / SCALE[0] + CENTER[0]
    lat = z[::64, ::64] / SCALE[1] + CENTER[1]

    def project(crs):
        return [ndi.zoom(c, 513 / 9, order=1) for c in crs.transform(lon, lat)]

    u, v = project(ES)
    h = np.full(x.shape, np.nan, "f")
    source = np.zeros(x.shape, "u1")
    box = (u.min(), v.min(), u.max(), v.max())
    for file in rasters():
        b = bounds(file)
        if b.right < box[0] or b.left > box[2] or b.top < box[1] or b.bottom > box[3]:
            continue
        with rasterio.open(file) as src:
            i, j = ~src.transform * (u, v)
            a, b0 = int(i.min()) - 3, int(j.min()) - 3
            window = Window(a, b0, int(i.max()) - a + 4, int(j.max()) - b0 + 4)
            values = src.read(1, window=window, boundless=True, fill_value=-9999)
            surface = sample(values, i - a - 0.5, j - b0 - 0.5)
            good = np.isfinite(surface) & ~np.isfinite(h)
            h[good] = surface[good]
            source[good] = provider(file)
        if np.all(source):
            break
    if not np.all(source):
        u, v = project(FR)
        jobs = []
        for i in range(int(u.min() // 500), int(u.max() // 500) + 1):
            for j in range(int(v.min() // 500), int(v.max() // 500) + 1):
                if (i // 2, j // 2) in IGN:
                    jobs.append(
                        (i * 500, j * 500, remote.submit(french, i * 500, j * 500))
                    )
        for left, bottom, future in jobs:
            try:
                grid = future.result()
            except (OSError, ValueError, requests.RequestException) as exc:
                print("IGN unavailable", exc, flush=True)
                continue
            surface = sample(grid, (u - left) * 2 - 0.5, (bottom + 500 - v) * 2 - 0.5)
            good = np.isfinite(surface) & ~np.isfinite(h)
            h[good] = surface[good]
            source[good] = 3
    # Bridge seams and isolated voids with nearby measured returns, never
    # interpolating a zero at tile boundaries.
    if source.any() and not np.all(source):
        d, nearest = ndi.distance_transform_edt(source == 0, return_indices=True)
        fill = h[tuple(nearest)]
        missing = source == 0
        alpha = np.maximum(0, 1 - d[missing] / 22)
        h[missing] = base[missing] * (1 - alpha) + fill[missing] * alpha
    heights = np.rint(np.where(np.isfinite(h), h, base) * 10).astype("<u2")
    return heights.tobytes() + (source | (land(cx, cz) << 3)).tobytes()


def medium(cx, cz):
    i, j = cx // 5 + 2200, cz // 5 + 2200
    return REGIONAL[j - 200 : j + 201, i - 200 : i + 201].tobytes()


STATIC = {
    f
    for f in (
        "index.html",
        "view.css",
        "view.mjs",
        "world.mjs",
        "path.mjs",
        "stream.mjs",
        "quality.mjs",
        "alpine.mjs",
        "atlas.mjs",
        "data/map.json",
        "data/map.jpg",
        "data/far.bin",
        "node_modules/three/build/three.module.js",
        "node_modules/three/build/three.core.js",
    )
}
jobs = BoundedSemaphore(5)


def resolve(path):
    if path in STATIC:
        return (ROOT / path).read_bytes(), mimetypes.guess_type(path)[
            0
        ] or "application/octet-stream"
    match = re.fullmatch(r"(mid|hd|photo)/(-?\d{1,5})/(-?\d{1,5})", path)
    if not match:
        raise FileNotFoundError
    kind, x, z = match.groups()
    x, z = int(x), int(z)
    if kind == "photo":
        col, row = pixel(0, 0, 17) / 256
        if abs(col - x) > 44 or abs(row - z) > 46:
            raise FileNotFoundError
        return mosaic(17, x, z, 1), "image/jpeg"
    interval = 100 if kind == "mid" else 128
    if abs(x) > 9600 or abs(z) > 10000 or x % interval or z % interval:
        raise FileNotFoundError
    return (local_tile if kind == "hd" else medium)(x, z), "application/octet-stream"


class Handler(BaseHTTPRequestHandler):
    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        if self.headers.get("Host", "").split(":")[0] not in ("127.0.0.1", "localhost"):
            return self.send_error(403)
        path = urlsplit(self.path).path[1:] or "index.html"
        try:
            with jobs:
                content, mime = resolve(path)
                compress = (
                    "gzip" in self.headers.get("Accept-Encoding", "")
                    and mime != "image/jpeg"
                )
                if compress:
                    content = gzip.compress(content, compresslevel=2)
            self.send_response(200)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(content)))
            self.send_header(
                "Cache-Control",
                "private, max-age=600"
                if path.startswith(("photo/", "hd/", "mid/"))
                else "no-cache",
            )
            if compress:
                self.send_header("Content-Encoding", "gzip")
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(content)
        except FileNotFoundError:
            self.send_error(404)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except (ValueError, OSError) as exc:
            self.send_error(503, str(exc))


if __name__ == "__main__":
    print("http://127.0.0.1:8142/", flush=True)
    ThreadingHTTPServer(("127.0.0.1", 8142), Handler).serve_forever()
