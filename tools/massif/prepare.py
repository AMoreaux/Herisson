"""Generate the always-available massif, trail network and optional LiDAR rasters."""

import json
import sys
from pathlib import Path

import laspy
import numpy as np
import rasterio
import requests
from rasterio.transform import from_origin
from scipy import ndimage as ndi
from shapely import LineString, box, get_parts

from imagery import CENTER, DATA, ROOT, SCALE, mosaic, pixel

REPO = ROOT.parents[1]
DEM = REPO / "data/tiles/maladeta"
HD = REPO / "data/hd"
HD.mkdir(exist_ok=True)
WAYS = [192313115, 177363995, 639161419, 177364003, 175572128]
IGN_INDEX = (
    "https://data.geopf.fr/wfs/ows?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature"
    "&TYPENAMES=IGNF_LIDAR-HD_METADONNEE:metadata&BBOX=493000,6164500,516000,6188000,EPSG:2154"
    "&outputFormat=application/json&srsName=EPSG:2154"
)


def network():
    def features(name):
        return json.loads((REPO / "crates/pyren3d-viewer/assets" / name).read_text())[
            "features"
        ]

    def xy(f):
        return (
            ((np.array(f["geometry"]["coordinates"]) - CENTER) * SCALE)
            .round(2)
            .tolist()
        )

    paths = {
        f["properties"]["osm_id"]: xy(f)
        for f in features("trails.geojson")
        if f["geometry"]["type"] == "LineString"
    }
    links = []
    for key in WAYS:
        p = paths.pop(key)
        if links:
            assert links[-1] == p[0]
        links.extend(p[1:] if links else p)
    shelters = [[f["properties"]["name"], *xy(f)] for f in features("refuges.geojson")]
    peaks = [
        [p["properties"].get("name_local") or p["properties"].get("name_es"), *xy(p)]
        for p in json.loads((REPO / "data/peaks.geojson").read_text())["features"]
        if p["properties"].get("tier") == "A"
    ]
    # A way may leave and re-enter the rectangle. Keep the two walks separate.
    area = box(-9428.74, -9997.74, 9428.74, 9997.74)
    walks = []
    for line in [links, *paths.values()]:
        way = LineString(line)
        parts = [way] if area.covers(way) else get_parts(way.intersection(area))
        for part in parts:
            if part.geom_type != "LineString" or part.length < 0.05:
                continue
            points = np.round(part.coords, 2)
            walks.append(points.tolist())
    payload = {"paths": walks, "places": shelters + peaks}
    (DATA / "map.json").write_text(json.dumps(payload, separators=(",", ":")))
    print("Paths", len(walks), "places", len(shelters + peaks))


def dem():
    info = json.loads((DEM / "index.json").read_text())
    assert info["detail"]["product"].startswith("MDT05")
    assert [
        info["projection"]["center_lon_deg"],
        info["projection"]["center_lat_deg"],
    ] == list(CENTER)
    raw = DATA / "background.tif"
    if not raw.exists():
        r = requests.get(info["source"]["url"], timeout=90)
        r.raise_for_status()
        raw.write_bytes(r.content)
    with rasterio.open(raw) as src:
        base = src.read(1)
        transform = ~src.transform
    grid = np.full((4097, 4097), np.nan, np.float32)
    for file in (DEM / "6").glob("*/*.u16"):
        i, j = int(file.parent.name) * 64, 4032 - int(file.stem) * 64
        a = np.fromfile(file, "<u2").reshape(65, 65)
        grid[j : j + 65, i : i + 65] = np.where(a == 65535, np.nan, a * 0.1)
    if np.isfinite(grid).sum() < 1_000_000:
        raise ValueError("Les tuiles MDT05 niveau 6 sont absentes")
    # The halo keeps the horizon visible at the edges of the walkable area.
    for step, radius, label in [(25, 15000, "far"), (5, 11000, "medium")]:
        axis = np.arange(-radius, radius + 1, step)
        with (DATA / (label + ".bin")).open("wb") as stream:
            for start in range(0, len(axis), 100):
                x, z = np.meshgrid(axis, axis[start : start + 100])
                u, v = transform * (x / SCALE[0] + CENTER[0], z / SCALE[1] + CENTER[1])
                h = ndi.map_coordinates(base, [v - 0.5, u - 0.5], order=1)
                ij = (np.array([z, x]) / info["root_size_m"] + 0.5) * 4096
                detail = ndi.map_coordinates(grid, ij, order=1, cval=np.nan)
                h = np.where(np.isfinite(detail), detail, h)
                assert np.all((h > 150) & (h < 3600))
                np.rint(h * 10).astype("<u2").tofile(stream)
    print("Terrain ready")


def laser(file):
    # Keep measured class 2 returns. Only interpolate within 2 m of a sample.
    selection = (
        laspy.DecompressionSelection.base().decompress_z().decompress_classification()
    )
    with laspy.open(file, decompression_selection=selection) as src:
        assert src.header.parse_crs().to_epsg() == 25831
        x, y = np.floor((src.header.mins[:2] + src.header.maxs[:2]) / 2000) * 1000
        total = np.zeros((2000, 2000), np.float64)
        count = np.zeros_like(total)
        for pts in src.chunk_iterator(1000000):
            keep = pts.classification == 2
            i = ((np.asarray(pts.x)[keep] - x) * 2).astype(int).clip(0, 1999)
            j = ((y + 1000 - np.asarray(pts.y)[keep]) * 2).astype(int).clip(0, 1999)
            np.add.at(total, (j, i), np.asarray(pts.z)[keep])
            np.add.at(count, (j, i), 1)
    weight = ndi.gaussian_filter(count, 0.78, radius=4)
    h = ndi.gaussian_filter(total, 0.78, radius=4) / np.maximum(weight, 1e-8)
    h[weight < 1e-5] = -9999
    dest = HD / ("scan-" + file.stem + ".tif")
    with rasterio.open(
        dest.with_suffix(".partial"),
        "w",
        driver="GTiff",
        width=2000,
        height=2000,
        count=1,
        dtype="float32",
        nodata=-9999,
        crs="EPSG:25831",
        tiled=True,
        compress="deflate",
        transform=from_origin(x, y + 1000, 0.5, 0.5),
    ) as dst:
        dst.write(h.astype("f"), 1)
    dest.with_suffix(".partial").replace(dest)
    print(dest.name, int(count.sum()), "ground returns")


if __name__ == "__main__":
    network()
    dem()
    for arg in sys.argv[1:]:
        laser(Path(arg))
    if not (DATA / "ign.json").exists():
        r = requests.get(IGN_INDEX, timeout=30)
        r.raise_for_status()
        (DATA / "ign.json").write_bytes(r.content)
    if not (DATA / "map.jpg").exists():
        col, row = np.floor(pixel(0, 0, 14) / 256).astype(int)
        (DATA / "map.jpg").write_bytes(mosaic(14, col, row, 8))
