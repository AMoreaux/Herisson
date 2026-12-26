"""Download IGN LiDAR HD surface heights for the Maladeta square.

Licence Ouverte 2.0, IGN, LiDAR HD MNH. Values are metres above the ground,
including buildings and other non-tree objects. Apply a vegetation mask before
detecting crowns. Each file keeps the original half-metre grid and -9999 gaps.
"""

import json
import re
import time
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import rasterio
import requests
from prepare import CENTER, HD, IGN_INDEX, SCALE
from pyproj import Transformer
from rasterio.transform import from_origin
from shapely.geometry import Polygon, shape

DIRECTORY = HD / "canopy-fr"


def get(url):
    for delay in (1, 3, 9, None):
        try:
            r = requests.get(url, timeout=90)
            r.raise_for_status()
            return r.content
        except requests.RequestException:
            if delay is None:
                raise
            time.sleep(delay)


def tiles():
    index = DIRECTORY / "index.json"
    if not index.exists():
        index.write_bytes(get(IGN_INDEX))
    data = json.loads(index.read_bytes())
    if data["numberMatched"] != len(data["features"]):
        raise ValueError("Incomplete IGN catalogue")
    project = Transformer.from_crs(4326, 2154, always_xy=True)
    corners = [(-1, -1), (-1, 1), (1, 1), (1, -1)]
    region = Polygon(
        project.transform(
            CENTER[0] + x * 10000 / SCALE[0], CENTER[1] + y * 10000 / SCALE[1]
        )
        for x, y in corners
    )
    for feature in data["features"]:
        if region.intersects(shape(feature["geometry"])):
            yield feature["properties"]["url_mnh"]


def download(url):
    name = url.rsplit("=", 1)[-1]
    coords = re.fullmatch(r"LHD_FXX_(\d{4})_(\d{4})_MNH_O_0M50_LAMB93_IGN69\.tif", name)
    if not url.startswith("https://data.geopf.fr/wms-r?") or not coords:
        raise ValueError(f"Unexpected IGN URL: {url}")
    target = DIRECTORY / name
    if target.exists():
        return
    west, north = (int(km) * 1000 for km in coords.groups())
    grid = from_origin(west - 0.25, north + 0.25, 0.5, 0.5)
    with rasterio.MemoryFile(get(url)) as file, file.open() as src:
        if src.shape != (2000, 2000) or src.transform != grid or src.nodata != -9999:
            raise ValueError(f"Unexpected IGN grid: {name}")
        heights = src.read(1)
        if not np.isfinite(heights).all():
            raise ValueError(f"Invalid heights in {name}")
        # WMS encodes the right projection with an unnamed datum. Supply its
        # official CRS so that GIS readers can identify and reproject it.
        temp = target.with_suffix(".part")
        with rasterio.open(
            temp,
            "w",
            driver="GTiff",
            crs="EPSG:2154",
            transform=src.transform,
            width=src.width,
            height=src.height,
            dtype="float32",
            count=1,
            nodata=src.nodata,
            tiled=True,
            compress="deflate",
        ) as out:
            out.write(heights, 1)
        temp.replace(target)
    print(name, flush=True)


if __name__ == "__main__":
    DIRECTORY.mkdir(parents=True, exist_ok=True)
    urls = sorted(set(tiles()))
    print(f"{len(urls)} IGN tiles", flush=True)
    with ThreadPoolExecutor(5) as pool:
        list(pool.map(download, urls))
