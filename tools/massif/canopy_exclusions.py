"""Static clearances for additional LiDAR peaks in the Maladeta index."""

import json
from pathlib import Path

import numpy as np
import shapely
from imagery import CENTER, SCALE
from shapely.geometry import shape

CRATES = Path(__file__).resolve().parents[2] / "crates"
ASSETS = CRATES / "pyren3d-viewer/assets"
PATHS = {"path", "footway", "steps", "via_ferrata", "bridleway", "cycleway"}
# The outer edge of each keep-probability ramp in vegetation/spec.rs.
TRAIL, ROAD, LAKE, REFUGE = 6, 9, 10, 40
AREAS = {"water": LAKE, "glacier": 0, "bare_rock": 0, "scree": 0}

# December 2026 aerial review. The first seven inconclusive or clear-ground
# sites came from the 48-site sample, the rest from the most distant gaps.
# Keep a 6 m reserve around each centre (east, north in local metres) until
# newer imagery establishes a crown there.
REVIEW_RESERVES = (
    (-3098.5, 7161.5),
    (7983.5, 9040.5),
    (8565.5, 8229.5),
    (7080.5, 9413.5),
    (6435.5, 3132.5),
    (-639.5, 2489.5),
    (-4532.5, 293.5),
    (1444.5, -8834.5),
    (-4451.5, 3322.5),
    (-4647.5, 2146.5),
    (6829.5, -8523.5),
    (5520.5, -9494.5),
    (-1423.5, -8842.5),
    (-2288.5, 3190.5),
    (-1836.5, 3160.5),
    (2911.5, -5129.5),
    (2807.5, -5047.5),
    (-9788.5, -2393.5),
    (-9899.5, -2162.5),
)

# Sheep, cow and marmot habitats from fauna.rs, checked by the tests.
# Longitude, latitude, grazing radius in metres.
PASTURES = (
    (0.64845, 42.70687, 12),
    (0.64524, 42.70304, 9),
    (0.64188, 42.69846, 12),
    (0.65392, 42.67278, 13),
    (0.64861, 42.66667, 9),
    (0.67524, 42.66031, 11),
    (0.62887, 42.68352, 11),
    (0.65359, 42.68876, 13),
    (0.60757, 42.67158, 15),
    (0.65205, 42.71722, 41),
    (0.65327, 42.67494, 48),
    (0.65363, 42.72079, 24),
    (0.62152, 42.68403, 30),
    (0.65023, 42.67852, 34),
)


def _local(coords):
    # Imagery uses positive south, the tree index uses positive north.
    return (coords - CENTER) * (SCALE[0], -SCALE[1])


def _exclusions():
    for layer in ("trails", "osm-areas", "refuges"):
        data = json.loads((ASSETS / f"{layer}.geojson").read_text())
        for feature in data["features"]:
            props = feature["properties"]
            kind = props.get("kind")
            if layer == "refuges":
                radius = REFUGE
            elif layer == "trails" or kind == "road":
                radius = TRAIL if props.get("highway") in PATHS else ROAD
            elif kind in AREAS:
                radius = AREAS[kind]
            else:
                continue
            geometry = shapely.transform(shape(feature["geometry"]), _local)
            # OSM multipolygon parts can overlap. Treat each as a separate
            # polygon like osm_areas.rs, preserving islands in its holes.
            for part in shapely.get_parts(geometry):
                yield part if part.is_valid else shapely.make_valid(part), radius
    for east, north in REVIEW_RESERVES:
        yield shapely.Point(east, north), 6
    for lon, lat, radius in PASTURES:
        # Meadow::for_projection adds 5 m, then Meadow::contains can add
        # 5 m and 4 m of edge variation and up to 9 m of noise.
        yield shapely.Point(_local(np.array([lon, lat]))), radius + 5 + 5 + 4 + 9


def allowed(east, north):
    """Mask of crown centres outside every static clearance, in local metres."""
    east, north = np.asarray(east), np.asarray(north)
    if east.shape != north.shape or east.ndim != 1:
        raise ValueError("Expected matching vectors of east and north coordinates")
    if not (np.isfinite(east).all() and np.isfinite(north).all()):
        raise ValueError("Non-finite crown centre")
    keep = np.ones(east.shape, dtype=bool)
    if keep.size:
        index = shapely.STRtree(shapely.points(east, north))
        for geometry, radius in _exclusions():
            keep[index.query(geometry, predicate="dwithin", distance=radius)] = False
    return keep
