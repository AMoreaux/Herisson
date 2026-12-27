"""Estimate horizontal crown span from the 1 m canopy height model."""

import numpy as np
from scipy import ndimage as ndi

MAX_RADIUS = 12  # m
AXES = 8
HALO = MAX_RADIUS * 2 + 2


def profiles(surface, providers, seeds, y, x):
    """Eight pairs of opposite rays. Return NaN where evidence is insufficient."""
    # The nearest other peak sets a limit in closed stands where adjacent
    # crowns can meet without a marked dip in the height model.
    nearest = ndi.distance_transform_edt(~seeds).astype("f")
    values = np.empty(x.size, "f")
    for code in np.unique(providers[y, x]):
        # A separate surface per survey prevents bilinear interpolation
        # from mixing two providers on either side of a boundary.
        same = providers == code
        mask = providers[y, x] == code
        smooth = ndi.gaussian_filter(
            np.where(same, surface, 0).astype("f"), sigma=0.9, radius=2, mode="constant"
        )
        # Normalise over surveyed cells, retaining all measured zeroes.
        weight = ndi.gaussian_filter(
            same.astype("f"), sigma=0.9, radius=2, mode="constant"
        )
        smooth /= np.maximum(weight, 1e-6)
        values[mask] = trace(surface, smooth, nearest, providers, y[mask], x[mask])
    return values


def trace(surface, smooth, nearest, providers, y, x):
    center = smooth[y, x]
    cutoff = np.maximum(1.5, 0.5 * center)
    angles = np.arange(2 * AXES) * (np.pi / AXES)
    rays = np.full((len(angles), x.size), np.nan, "f")
    code = providers[y, x]
    for k, angle in enumerate(angles):
        dx, dy = np.cos(angle), np.sin(angle)
        previous = center
        active = center >= np.maximum(1.8, 0.20 * surface[y, x])
        for r in range(1, MAX_RADIUS + 1):
            coords = (y + r * dy, x + r * dx)
            # Ignore a truncated ray (map edge or change of source).
            active &= ndi.map_coordinates(providers, coords, order=0, cval=255) == code
            sample = ndi.map_coordinates(smooth, coords, order=1)
            distance = ndi.map_coordinates(nearest, coords, order=1)
            drop = sample <= cutoff
            shared = distance < r - 0.05
            end = active & (drop | shared)
            # Interpolate the height crossing, otherwise use the midpoint
            # of the last metre traversed before the other peak took over.
            frac = np.where(
                drop, (previous - cutoff) / np.maximum(previous - sample, 1e-5), 0.5
            )
            rays[k, end] = r - 1 + np.clip(frac[end], 0, 1)
            active &= ~end
            if not active.any():
                break
            previous = sample
    # The median is robust to a leaning crown and an occasional long ray
    # along a ridge. Require at least half the diameters to have two ends.
    spans = rays[:AXES] + rays[AXES:]
    valid = np.isfinite(spans).sum(axis=0) >= AXES // 2
    result = np.full(x.size, np.nan, "f")
    result[valid] = np.nanmedian(spans[:, valid], axis=0)
    result[result < 1] = np.nan
    return result


def measure(height, source, row, col, strip=384):
    """Work in north-to-south strips, including distant competitors in the halo."""
    lidar = source[row, col] != 0
    widths = np.full(row.size, np.nan, "f")
    for start in range(0, height.shape[0], strip):
        stop = start + strip
        selected = lidar & (row >= start) & (row < stop)
        if not selected.any():
            continue
        lo, hi = max(0, start - HALO), stop + HALO
        seeds = np.zeros(height[lo:hi].shape, dtype=bool)
        halo = lidar & (row >= lo) & (row < hi)
        seeds[row[halo] - lo, col[halo]] = True
        widths[selected] = profiles(
            height[lo:hi], source[lo:hi], seeds, row[selected] - lo, col[selected]
        )
    return widths


def width_codes(widths, heights, forest_count=None):
    """Quarter metres, bit 7 set for the median from similar LiDAR heights."""
    valid = np.isfinite(widths)
    # New open-country trees must not change existing forest medians.
    reference = valid.copy()
    if forest_count is not None:
        reference[forest_count:] = False
    if not reference.any():
        raise ValueError("No supported LiDAR diameters")
    filled = widths.copy()
    for height in np.unique(heights[~valid]):
        # Pool adjacent classes for very tall, uncommon trees.
        sample = reference & (np.abs(heights.astype(int) - int(height)) <= 1)
        if not sample.any():
            sample = reference
        filled[(heights == height) & ~valid] = np.median(widths[sample])
    return np.rint(filled * 4).astype("u1") | ((~valid).astype("u1") << 7)
