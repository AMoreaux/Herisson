"""Look for well-supported LiDAR crowns outside the WorldCover tree mask."""

import json

import canopy_exclusions
import numpy as np
from scipy import ndimage as ndi
from scipy.spatial import cKDTree


def terrain_grid(directory):
    """Match the viewer's GLO-30 backdrop and MDT05 detail in the south."""
    info = json.loads((directory / "index.json").read_text())
    if info["segments"] != 64 or info["max_level"] != 6:
        raise ValueError("Expected the Maladeta 64-segment terrain")
    grid = np.empty((1025, 1025), dtype="f")

    def read(level, col, row):
        tile = directory / str(level) / str(col) / f"{row}.u16"
        a = np.fromfile(tile, "<u2").reshape(65, 65)
        # Tile rows run southwards, whereas the quadtree grows northwards.
        grid[64 * row : 64 * row + 65, 64 * col : 64 * col + 65] = np.where(
            a[::-1] == 65535, np.nan, a[::-1] * 0.1
        )

    for col in range(16):
        for row in range(16):
            read(4, col, row)
    grid = ndi.zoom(grid, 4097 / 1025, order=1)
    detail = next(level for level in info["detail"]["levels"] if level["level"] == 6)
    for col in range(detail["x_min"], detail["x_max"] + 1):
        for row in range(detail["y_min"], detail["y_max"] + 1):
            read(6, col, row)
    return grid, info["root_size_m"]


def gentle_slopes(east, north, grid, size):
    """Reject cliffs, missing terrain and slopes of 40 degrees and above."""
    step = size / (grid.shape[0] - 1)
    col, row = np.rint((np.array([east, north]) + size / 2) / step).astype(int)
    inside = (np.minimum(col, row) >= 2) & (np.maximum(col, row) < len(grid) - 2)
    col = col.clip(2, len(grid) - 3)
    row = row.clip(2, len(grid) - 3)
    delta = np.hypot(
        grid[row, col + 2] - grid[row, col - 2],
        grid[row + 2, col] - grid[row - 2, col],
    )
    return (
        inside
        & np.isfinite(grid[row, col])
        & (delta < 4 * step * np.tan(np.deg2rad(40)))
    )


def supported(points, height, source, ign):
    """Require a raised crown, not a single return or a continuous high wall."""
    x, y, h, provider = points.T
    row, col = len(height) // 2 - 1 - y, len(height) // 2 + x
    # The peak may be one metre away from its smoothed centre. Take the
    # strongest 3x3 neighbourhood containing it. Never pool different surveys.
    result = np.zeros(len(points), bool)
    for start in range(0, len(points), 4096):
        part = slice(start, start + 4096)
        delta = np.arange(-7, 8)
        r = row[part, None, None] + delta[None, :, None]
        c = col[part, None, None] + delta[None, None, :]
        patch = np.where(source[r, c] == provider[part, None, None], height[r, c], 0)
        core = np.lib.stride_tricks.sliding_window_view(
            patch[:, 5:10, 5:10], (3, 3), axis=(1, 2)
        )
        inner = core.mean((3, 4)).max((1, 2))
        middle = patch[:, 4:11, 4:11].mean((1, 2))
        # IGN's surface model includes non-vegetation objects too.
        french = provider[part] == ign
        result[part] = (
            (inner >= np.where(french, 5.5, 4))
            & (middle >= np.where(french, 3, 2.2))
            & (patch.mean((1, 2)) < 0.8 * h[part])
        )
    return result


def candidates(peaks, forest, height, source, land, lidar, ign, terrain):
    """Screen peaks on the unmasked surface against all original tree positions."""
    x, y, h, provider = peaks.T
    half = len(height) // 2
    row, col = half - 1 - y, half + x
    # Shrubland, grassland and crops only. Never plant on bare rock, in
    # settlements or water, or from satellite predictions alone.
    keep = (
        np.isin(land[row, col], [20, 30, 40])
        & np.isin(provider, lidar)
        & (h >= 7)
        & (h <= 45)
        & (np.minimum(row, col) >= 7)
        & (np.maximum(row, col) < len(height) - 7)
    )
    points = peaks[keep]
    # Include the 58 photo vetoes in this clearance too.
    distance, _ = cKDTree(forest[:, :2]).query(points[:, :2], distance_upper_bound=12)
    points = points[distance >= 12]
    points = points[supported(points, height, source, ign)]
    east, north = points[:, :2].T + 0.5
    ok = gentle_slopes(east, north, *terrain_grid(terrain))
    ok &= canopy_exclusions.allowed(east, north)
    return points[ok]


def spaced(points):
    """Keep the tallest of close peaks, breaking ties by position."""
    x, y, h, _ = points.T
    tree = cKDTree(points[:, :2])
    keep = np.ones(len(points), bool)
    for i in np.lexsort((x, y, -h)):
        if keep[i]:
            keep[tree.query_ball_point(points[i, :2], 4)] = False
            keep[i] = True
    return points[keep]
