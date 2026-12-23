"""Read only eastern 1 km squares from the public ICGC cloud raster (HTTP Range)."""

import rasterio
from rasterio.windows import from_bounds

from prepare import HD

URL = (
    "https://datacloud.icgc.cat/datacloud/model-elevacions-terreny/tif_unzip/"
    "model-elevacions-terreny-lidar-catalunya-50cm-2021-2023.tif"
)


def populate():
    with (
        rasterio.Env(
            GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR",
            GDAL_HTTP_TIMEOUT="30",
            GDAL_HTTP_MAX_RETRY="2",
            CPL_VSIL_CURL_ALLOWED_EXTENSIONS=".tif",
        ),
        rasterio.open(URL) as src,
    ):
        assert src.crs.to_epsg() == 25831 and src.res == (0.5, 0.5)
        for x in range(314, 305, -1):
            for y in range(4727 if x < 310 else 4720, 4737):
                path = HD / f"icgc-{x}-{y}.tif"
                if path.exists():
                    continue
                left, top = x * 1000, y * 1000
                w = from_bounds(left, top - 1000, left + 1000, top, src.transform)
                a = src.read(1, window=w)
                if not (a > 0).any():
                    continue
                with rasterio.open(
                    path.with_suffix(".partial"),
                    "w",
                    driver="GTiff",
                    width=2000,
                    height=2000,
                    count=1,
                    dtype=a.dtype,
                    crs=src.crs,
                    nodata=src.nodata,
                    tiled=True,
                    compress="deflate",
                    transform=src.window_transform(w),
                ) as out:
                    out.write(a, 1)
                path.with_suffix(".partial").replace(path)
                print(path.name, round((a > 0).mean(), 3), flush=True)


def border():
    """Earlier 2 m ICGC survey at the SE edge, only used after finer sources."""
    url = URL.replace("50cm-2021-2023", "2m-2008-2011")
    path = HD / "border" / "icgc-2m.tif"
    if path.exists():
        return path
    path.parent.mkdir(exist_ok=True)
    with (
        rasterio.Env(
            GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR",
            GDAL_HTTP_TIMEOUT="40",
            GDAL_HTTP_MAX_RETRY="2",
            CPL_VSIL_CURL_ALLOWED_EXTENSIONS=".tif",
        ),
        rasterio.open(url) as src,
    ):
        assert src.crs.to_epsg() == 25831 and src.res == (2.0, 2.0)
        window = (
            from_bounds(308800, 4718800, 314200, 4725200, src.transform)
            .round_offsets()
            .round_lengths()
        )
        grid = src.read(1, window=window)
        if not (grid > 0).any():
            raise ValueError("No terrain at eastern edge")
        with rasterio.open(
            path.with_suffix(".partial"),
            "w",
            driver="GTiff",
            width=grid.shape[1],
            height=grid.shape[0],
            count=1,
            dtype=grid.dtype,
            crs=src.crs,
            nodata=src.nodata,
            tiled=True,
            compress="deflate",
            transform=src.window_transform(window),
        ) as out:
            out.write(grid, 1)
        path.with_suffix(".partial").replace(path)
    return path


if __name__ == "__main__":
    populate()
    border()
