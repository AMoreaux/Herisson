"""Static clearances for trees recovered outside the forest mask."""

import json
import re
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import canopy_exclusions as masks
import numpy as np
import shapely
from imagery import CENTER, SCALE
from shapely.geometry import LineString, MultiPolygon, Point, Polygon, box, mapping


def feature(geometry, **properties):
    degrees = shapely.transform(
        geometry, lambda xy: CENTER + xy / (SCALE[0], -SCALE[1])
    )
    return {"geometry": mapping(degrees), "properties": properties}


class ExclusionTests(unittest.TestCase):
    def check(self, east, north, expected, trails=(), areas=(), refuges=()):
        with (
            TemporaryDirectory() as folder,
            patch.object(masks, "ASSETS", Path(folder)),
        ):
            for layer, features in (
                ("trails", trails),
                ("osm-areas", areas),
                ("refuges", refuges),
            ):
                (Path(folder) / f"{layer}.geojson").write_text(
                    json.dumps({"features": features})
                )
            np.testing.assert_array_equal(masks.allowed(east, north), expected)

    def test_outer_edges_of_trails_roads_and_refuges(self):
        path = LineString([(-50, 0), (50, 0)])
        track = LineString([(-50, 100), (50, 100)])
        road = LineString([(-50, 200), (50, 200)])
        self.check(
            np.zeros(8),
            [5.9, 6.1, 108.9, 109.1, 208.9, 209.1, 339.9, 340.1],
            [False, True] * 4,
            trails=[feature(path, highway="steps"), feature(track, highway="track")],
            areas=[feature(road, kind="road", highway="service")],
            refuges=[feature(Point(0, 300))],
        )

    def test_water_including_overlap_shore_and_island(self):
        a = Polygon(box(-50, -50, 50, 50).exterior, [box(-20, -20, 20, 20).exterior])
        b = box(25, -50, 100, 50)
        self.check(
            [0, 12, 38, 90, 109.9, 110.1],
            np.zeros(6),
            [True, False, False, False, False, True],
            areas=[feature(MultiPolygon([a, b]), kind="water")],
        )

    def test_rock_and_ice_only_exclude_their_footprints(self):
        kinds = ["scree", "bare_rock", "glacier", "forest"]
        self.check(
            [0, 10, 20, 30, 21.1],
            np.zeros(5),
            [False, False, False, True, True],
            areas=[
                feature(box(x - 1, -1, x + 1, 1), kind=kind)
                for x, kind in zip(range(0, 40, 10), kinds)
            ],
        )

    def test_grazing_centres_and_largest_possible_clearings(self):
        fauna = (masks.CRATES / "pyren3d-terrain/src/fauna.rs").read_text()
        habitats = re.findall(
            r"\((?:Sheep|Cow|Marmot),\s*\d+,\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)\)",
            fauna,
        )
        self.assertCountEqual([tuple(map(float, h)) for h in habitats], masks.PASTURES)
        lon, lat, radius = np.array(masks.PASTURES).T
        x = (lon - CENTER[0]) * SCALE[0]
        y = (CENTER[1] - lat) * SCALE[1]
        self.check(
            np.r_[x, x + radius + 22.9, x + radius + 23.1],
            np.tile(y, 3),
            np.repeat([False, False, True], len(x)),
        )

    def test_aerial_review_reserves_include_the_six_metre_boundary(self):
        self.assertEqual(len(set(masks.REVIEW_RESERVES)), 19)
        x, y = np.array(masks.REVIEW_RESERVES).T
        self.check(
            np.r_[x, x + 5.9, x, x - 6.1],
            np.r_[y, y, y - 6, y],
            np.repeat([False, False, False, True], len(x)),
        )

    def test_invalid_or_empty_input(self):
        self.assertEqual(masks.allowed([], []).size, 0)
        with self.assertRaises(ValueError):
            masks.allowed([1], [1, 2])
        with self.assertRaises(ValueError):
            masks.allowed([np.nan], [1])
