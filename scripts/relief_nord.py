"""Northern Adventure grid, sampled once at build time, never in the browser.

IGN France LiDAR HD MNT, Licence Ouverte 2.0, and MDT05 © IGN / CNIG.
Use the geographic overlap before the French MNT runs out in the east.
"""
from pathlib import Path
import subprocess

import numpy as np
from pyproj import Transformer
import rasterio

CACHE = Path("data/cache/adventure")
FRANCE = (
    "https://data.geopf.fr/wms-r?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap"
    "&LAYERS=IGNF_LIDAR-HD_MNT_ELEVATION.ELEVATIONGRIDCOVERAGE.LAMB93"
    "&FORMAT=image/geotiff&STYLES=&CRS=EPSG:2154&WIDTH=1000&HEIGHT=1200"
)
SPAIN = (
    "https://servicios.idee.es/wcs-inspire/mdt?service=WCS&version=2.0.1"
    "&request=GetCoverage&CoverageId=Elevacion4258_5&format=image/tiff"
    "&subset=Lat(42.705000000000,42.751036036036)"
    "&subset=Long(0.650000000000,0.740000000000)"
)


def read(name, url, shape, bounds, crs):
    path = CACHE / name
    if not path.exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        data = subprocess.check_output(["curl", "-fsSL", "--retry", "3", "--max-time", "180", url])
        with rasterio.MemoryFile(data) as mem, mem.open() as src:
            if src.shape != shape:
                raise ValueError(f"Unexpected size for {name}")
        path.write_bytes(data)
    with rasterio.open(path) as src:
        # The WMS writes the projection name without the EPSG authority tag.
        matches = src.crs.to_epsg() == crs or src.crs.to_wkt().startswith(f'PROJCS["EPSG:{crs}"')
        if (src.shape != shape or not matches
                or not np.allclose(src.bounds, bounds, atol=1e-8, rtol=0)):
            raise ValueError(f"Unexpected georeferencing for {path}")
        return src.read(1)


def sample(grid, col, row):
    # Pixel centres, without clamping across a missing edge.
    x, y = np.floor(col).astype(int), np.floor(row).astype(int)
    if x.min() < 0 or y.min() < 0 or x.max()+1 >= grid.shape[1] or y.max()+1 >= grid.shape[0]:
        raise ValueError("Outside northern raster")
    z = np.zeros_like(col)
    for i, u in enumerate((1 - (col-x), col-x)):
        for j, v in enumerate((1 - (row-y), row-y)):
            h = grid[y+j, x+i]
            if not np.all((h > 600) & (h < 3500)):
                raise ValueError("Missing or implausible height in northern raster")
            z += h * u * v
    return z


def north(index, tiles):
    fr = np.column_stack([
        read(f"{x}.tif", FRANCE + f"&BBOX={x},6181000,{x+5000},6187000",
             (1200, 1000), (x, 6181000, x+5000, 6187000), 2154)
        for x in (494000, 499000, 504000)
    ])
    es = read("est.tif", SPAIN, (1022, 1998), (.65, 42.705, .74, 42.751036036036), 4326)
    p = index["projection"]
    step = index["root_size_m"] / 4096
    lon = p["center_lon_deg"] + (np.arange(4097)-2048)*step/p["meters_per_deg_lon"]
    y = (2048 - np.arange(15*64+1))*step
    lat = p["center_lat_deg"] + y/p["meters_per_deg_lat"]
    # South of the 50 m feather of the old raster, interpolate over 90 m.
    # Row 49 still shares its southern edge exactly with unmodified tile 48.
    k = np.count_nonzero(y > 5410)
    a, b = np.searchsorted(lon, [.6502, .6522])
    u, v = Transformer.from_crs(4326, 2154, always_xy=True).transform(*np.meshgrid(lon[:b], lat[:k]))
    west = sample(fr, (u-494000)/5-.5, (6187000-v)/5-.5)
    east = sample(es, *np.meshgrid((lon[a:]-.65)*22200-.5, (42.751036036036-lat[:k])*22200-.5))
    mix = (lon[a:b]-.6502)/.002
    print("French/Spanish overlap (m)", np.percentile(abs(west[:, a:]-east[:, :b-a]), [50, 95, 100]))
    east[:, :b-a] = west[:, a:]*(1-mix) + east[:, :b-a]*mix
    grid = np.zeros((len(y), len(lon)), dtype="<u2")
    for x in range(64):
        grid[-65:, x*64:x*64+65] = np.fromfile(tiles / "6" / str(x) / "49.u16", "<u2").reshape(65,65)
    fine = np.column_stack((west[:, :a], east))
    blend = np.minimum(1, (y[:k]-5410)/90)[:, None]
    grid[:k] = np.rint(fine*10*blend + grid[:k]*(1-blend))
    delta = max(abs(np.diff(grid.astype(int), axis=i)).max() for i in [0,1])
    print("Maximum northern grid edge (m)", delta/10)
    if delta > 1000:
        raise ValueError("Check northern relief for discontinuities")
    return grid
