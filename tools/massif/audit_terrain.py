"""Estimate local terrain coverage. France is catalog availability, not measured coverage."""

from collections import Counter

import numpy as np
import rasterio

from server import CENTER, ES, FR, IGN, SCALE, provider, rasters


def coverage():
    x, z = np.meshgrid(np.arange(-9400, 9429, 100), np.arange(-9950, 9998, 100))
    lon, lat = x / SCALE[0] + CENTER[0], z / SCALE[1] + CENTER[1]
    u, v = ES.transform(lon, lat)
    source = np.zeros(x.shape, "u1")
    for file in rasters():
        with rasterio.open(file) as s:
            i, j = ~s.transform * (u, v)
            inside = (
                (i >= 0) & (j >= 0) & (i < s.width) & (j < s.height) & (source == 0)
            )
            if inside.any():
                mat = s.read(1)
                val = mat[j[inside].astype(int), i[inside].astype(int)]
                source[inside] = ((val > 300) & (val < 3600)) * provider(file)
    left, bottom = FR.transform(lon, lat)
    cells = zip((left // 1000).astype(int).flat, (bottom // 1000).astype(int).flat)
    available = np.array([p in IGN for p in cells]).reshape(source.shape)
    source[(source == 0) & available] = 3
    for i, name in enumerate(
        ["regional", "MDT50cm", "LAZ", "IGN France (catalogue)", "ICGC"]
    ):
        n = int((source == i).sum())
        print(name, n, "/", source.size, f"{100 * n / source.size:.2f}%")
    missing = source == 0
    print("Main uncovered cells in UTM 31N, NW corner in km")
    print(
        Counter(
            f"{int(a // 1000)}-{int(b // 1000) + 1}"
            for a, b in zip(u[missing], v[missing])
        ).most_common(10)
    )


if __name__ == "__main__":
    coverage()
