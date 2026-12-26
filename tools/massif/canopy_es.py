"""Build the 1 m canopy height rasters from two airborne surveys.

ICGC 2021–23 (CC BY 4.0) publishes maximum vegetation height per metre.
Gobierno de Aragón, IGEAR, publishes classified points, second coverage
2021, published 2022. These sheets use ETRS89 / UTM 31N, despite the
regional catalogue using zone 30. The NW corner is in each filename.
"""

import argparse
import time
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryFile
from zipfile import BadZipFile, ZipFile

import laspy
import numpy as np
import rasterio
import requests
from rasterio.transform import from_origin
from scipy.ndimage import gaussian_filter

HD = Path(__file__).resolve().parents[2] / "data/hd"
DEST = HD / "canopy-es"
NODATA = -9999
CRS = "EPSG:25831"
ICGC = (
    "https://datacloud.icgc.cat/datacloud/{0}/tif_unzip/"
    "{0}-lidar-catalunya-{1}-2021-2023.tif"
)
IGEAR = (
    "https://icearagon.aragon.es/datosdescarga/descarga.php?"
    "file=Modelos/LIDAR/2cob/LAZ/"
)


def save(path, height, transform):
    tmp = path.with_suffix(".partial")
    with rasterio.open(
        tmp,
        "w",
        driver="GTiff",
        width=height.shape[1],
        height=height.shape[0],
        count=1,
        dtype="float32",
        crs=CRS,
        nodata=NODATA,
        tiled=True,
        compress="deflate",
        transform=transform,
    ) as dst:
        dst.write(height, 1)
    tmp.replace(path)
    print(path.name, int((height != NODATA).sum()), "valid pixels", flush=True)


def icgc_tiles():
    # Only the eastern strip of the Maladeta square intersects this survey.
    for west, east, south in [(306, 310, 4725), (310, 315, 4717)]:
        for y in range(south, 4730, 4):
            north = y + 4 if y < 4729 else 4737
            bounds = tuple(v * 1000 for v in (west, y, east, north))
            yield DEST / f"icgc-{west}-{north}.tif", bounds


def icgc_block(canopy, dtm, path, bounds):
    window = canopy.window(*bounds)
    chm = canopy.read(1, window=window)
    # ICGC uses -9999 both without vegetation and outside the survey.
    # The corresponding LiDAR terrain model gives its footprint.
    terrain = dtm.read(1, window=dtm.window(*bounds), out_shape=chm.shape)
    if not (terrain > 0).any():
        raise ValueError(f"No ICGC coverage for {bounds}")
    chm[chm == canopy.nodata] = 0
    chm[terrain <= 0] = NODATA
    save(path, chm, canopy.window_transform(window))


def catalonia():
    missing = [(p, b) for p, b in icgc_tiles() if not p.exists()]
    if not missing:
        return
    with (
        rasterio.Env(
            GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR",
            GDAL_HTTP_TIMEOUT="45",
            GDAL_HTTP_MAX_RETRY="3",
            CPL_VSIL_CURL_ALLOWED_EXTENSIONS=".tif",
        ),
        rasterio.open(ICGC.format("model-alcaries-vegetacio", "1m")) as chm,
        rasterio.open(ICGC.format("model-elevacions-terreny", "5m")) as dtm,
    ):
        if chm.crs != CRS or dtm.crs != CRS or chm.res != (1, 1):
            raise ValueError("Unexpected ICGC georeferencing")
        for path, bounds in missing:
            icgc_block(chm, dtm, path, bounds)


def aragon_height(stream, x, y):
    """Estimate a 1 m ground-relative surface using only vegetation returns."""
    total = np.zeros(4_000_000, "f")
    count = np.zeros_like(total)
    tops = np.zeros_like(total)
    with laspy.open(stream) as src:
        h = src.header
        if not (
            x <= h.mins[0] <= h.maxs[0] < x + 2000
            and y - 2000 <= h.mins[1] <= h.maxs[1] < y
        ):
            raise ValueError(f"Unexpected extent for sheet {x},{y}")
        for p in src.chunk_iterator(2_000_000):
            c = np.asarray(p.classification)
            row = 1999 - (np.asarray(p.y) - y + 2000).astype("i4")
            idx = row * 2000 + (np.asarray(p.x) - x).astype("i4")
            z = np.asarray(p.z, dtype="f")
            ground = c == 2
            g = idx[ground]
            np.add.at(total, g, z[ground])
            np.add.at(count, g, 1)
            veg = (c >= 3) & (c <= 5)
            np.maximum.at(tops, idx[veg], z[veg])

    # Estimate ground from class 2 only. Never extrapolate across gaps
    # wider than the kernel, e.g. beyond the edge of a flight strip.
    def smooth(a):
        return gaussian_filter(
            a.reshape(2000, 2000), sigma=1.5, radius=5, mode="constant"
        )

    weight = smooth(count)
    ground = smooth(total) / np.maximum(weight, 1e-6)
    result = np.maximum(0, tops.reshape(2000, 2000) - ground)
    result[weight <= 1e-6] = NODATA
    return result


def aragon_tiles():
    # IGEAR Lidar_LAZ_2Cobertura catalogue, sheets 148 and 180. The
    # high-density Catalan survey covers the easternmost edge instead.
    for south, north, east in [(4716, 4720, 314), (4722, 4724, 310), (4726, 4732, 308)]:
        for y in range(south, north + 1, 2):
            for x in range(294, east + 1, 2):
                yield x, y


def download(name):
    for delay in (2, 8, None):
        try:
            with (
                requests.get(IGEAR + name + ".zip", stream=True, timeout=120) as r,
                TemporaryFile(dir=HD) as archive,
            ):
                r.raise_for_status()
                for chunk in r.iter_content(512 * 1024):
                    archive.write(chunk)
                with ZipFile(archive) as files:
                    return files.read(name)
        except (requests.RequestException, BadZipFile):
            if delay is None:
                raise
            time.sleep(delay)


def aragon(tile):
    x, y = tile
    path = DEST / f"aragon-{x}-{y}.tif"
    if path.exists():
        return
    points = download(f"LIDAR_2021_LAZ_{x}_{y}.laz")
    result = aragon_height(BytesIO(points), x * 1000, y * 1000)
    save(path, result, from_origin(x * 1000, y * 1000, 1, 1))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jobs", type=int, default=3, help="Concurrent IGEAR sheets")
    args = parser.parse_args()
    DEST.mkdir(parents=True, exist_ok=True)
    catalonia()
    with ThreadPoolExecutor(args.jobs) as pool:
        list(pool.map(aragon, aragon_tiles()))
