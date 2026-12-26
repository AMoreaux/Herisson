"""Offline checks for joining crowns to forest inventories."""

import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from forest_stands import (
    ESTIMATE,
    GROUP,
    MIXTURE,
    SINGLE,
    TAXON_ID,
    classify,
    sample,
    stands_at,
)
from rasterio.transform import from_origin
from shapely.geometry import box, mapping


class ForestStandTests(unittest.TestCase):
    def test_cells_use_centres_and_exclude_holes(self):
        # Pixel centres run from 10.5 to 14.5 east and 24.5 to 20.5 north.
        stand = box(10.4, 20.6, 14.4, 24.6).difference(box(11.4, 22.4, 12.6, 23.6))
        mix = {"Pinus uncinata": 9}
        feature = {
            "type": "Feature",
            "geometry": mapping(stand),
            "properties": {"species": mix},
        }
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "stand.geojson"
            path.write_text(
                json.dumps({"type": "FeatureCollection", "features": [feature]})
            )
            row, col = np.indices((5, 5))
            mixtures, ids = stands_at(
                [path], from_origin(10, 25, 1, 1), row.shape, row, col
            )
        self.assertEqual(mixtures, [mix])
        expected = np.zeros_like(ids)
        expected[:4, :4] = 1
        expected[1:3, 1:3] = 0
        np.testing.assert_array_equal(ids, expected)

    def test_relative_weights_are_independent_of_sum_and_key_order(self):
        heights = np.full(4, 15)
        draws = np.array([0, 0.249, 0.25, 0.999])
        result = sample({"Pinus uncinata": 6, "Abies alba": 2}, heights, draws)
        fir, pine = TAXON_ID["Abies alba"], TAXON_ID["Pinus uncinata"]
        np.testing.assert_array_equal(result & 63, [fir, fir, pine, pine])
        np.testing.assert_array_equal(result >> 6, MIXTURE)
        scaled = sample({"Abies alba": 1, "Pinus uncinata": 3}, heights, draws)
        np.testing.assert_array_equal(result, scaled)

    def test_stature_limits_are_inclusive(self):
        for name, limit in [("Juniperus communis", 10), ("Corylus avellana", 12)]:
            with self.subTest(name=name):
                result = sample(
                    {name: 8, "Pinus sylvestris": 1},
                    np.array([limit, limit + 1]),
                    np.zeros(2),
                )
                np.testing.assert_array_equal(
                    result & 63, [TAXON_ID[name], TAXON_ID["Pinus sylvestris"]]
                )

    def test_a_group_is_not_a_named_species(self):
        for name in ("Betula sp.", "Abies / Picea", "broadleaf", "conifer"):
            with self.subTest(name=name):
                result = sample({name: 1}, np.array([16]), np.array([0.3]))
                self.assertEqual(result[0] >> 6, GROUP)
                self.assertEqual(result[0] & 63, TAXON_ID[name])
        birch = sample({"Betula alba": 1}, np.array([16]), np.array([0.3]))
        self.assertEqual(birch[0] >> 6, SINGLE)
        self.assertNotEqual(birch[0] & 63, TAXON_ID["Betula sp."])

    def test_nearby_estimates_do_not_propagate_across_gaps_or_steep_slopes(self):
        # The third crown is near the second, but far from the only survey.
        points = np.array(
            [[0, 0, 16, 1], [100, 0, 16, 1], [200, 0, 16, 1], [1, 0, 16, 1]]
        )
        ground = np.array([1200, 1200, 1200, 1300])
        direct = np.array([1, 0, 0, 0])
        result, ids = classify(points, ground, [{"Betula pendula": 1}], direct)
        np.testing.assert_array_equal(ids, [1, 1, 0, 0])
        np.testing.assert_array_equal(direct, [1, 0, 0, 0])
        np.testing.assert_array_equal(
            result >> 6, [SINGLE, ESTIMATE, ESTIMATE, ESTIMATE]
        )
        np.testing.assert_array_equal(result[:2] & 63, TAXON_ID["Betula pendula"])
        self.assertTrue(np.all((result[2:] & 63) < 4))

    def test_equidistant_tie_is_independent_of_order(self):
        points = np.array([[-10, 0, 15, 1], [0, 0, 15, 1], [10, 0, 15, 1]])
        ground = np.full(3, 1500)
        direct = np.array([1, 0, 2])
        mixes = [{"Fagus sylvatica": 1}, {"Abies alba": 1}]
        result, ids = classify(points, ground, mixes, direct)
        other, reversed_ids = classify(points[::-1], ground, mixes, direct[::-1])
        np.testing.assert_array_equal(result, other[::-1])
        np.testing.assert_array_equal(ids, reversed_ids[::-1])

    def test_point_order_does_not_change_choices(self):
        points = np.array([[x, -x, 17, 2] for x in range(-20, 20)])
        ground = np.full(len(points), 1500)
        direct = (points[:, 0] < 0).astype(int)
        mixtures = [{"Fagus sylvatica": 5, "Abies alba": 4}]
        result, ids = classify(points, ground, mixtures, direct)
        order = np.random.default_rng(42).permutation(len(points))
        shuffled, shuffled_ids = classify(
            points[order], ground[order], mixtures, direct[order]
        )
        np.testing.assert_array_equal(shuffled, result[order])
        np.testing.assert_array_equal(shuffled_ids, ids[order])


if __name__ == "__main__":
    unittest.main()
