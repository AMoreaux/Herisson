"""Small synthetic scenes for the open-country crown pass."""

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import canopy_open as survey
import canopy_photo as ortho
import numpy as np
from canopy import ARAGON, ICGC, IGN, SATELLITE
from crown_width import width_codes
from forest_stands import classify
from PIL import Image


class OpenCountryTests(unittest.TestCase):
    def test_only_supported_lidar_in_open_land_with_clearance(self):
        surface = np.zeros((64, 64), "u1")
        surface[27:36, 28:37] = 9
        source = np.full_like(surface, ARAGON)
        land = np.full_like(surface, 30)
        grid = np.zeros((65, 65))

        def found(code=ARAGON, cover=30, distance=12, h=9):
            land[31, 32] = cover
            source.fill(code)
            points = np.array([[0, 0, h, code]])
            return len(
                survey.candidates(
                    points,
                    np.array([[distance, 0, 12, ICGC]]),
                    surface,
                    source,
                    land,
                    (ARAGON, ICGC, IGN),
                    IGN,
                    None,
                )
            )

        with (
            patch.object(survey, "terrain_grid", return_value=(grid, 64)),
            patch.object(
                survey.canopy_exclusions, "allowed", return_value=np.array([True])
            ),
        ):
            self.assertEqual(found(), 1)
            self.assertEqual(found(code=IGN, cover=20), 1)
            self.assertEqual(found(code=ICGC, cover=40), 1)
            self.assertEqual(found(code=SATELLITE), 0)
            for cover in (10, 50, 60, 70, 80, 90, 100, 255):
                self.assertEqual(found(cover=cover), 0)
            self.assertEqual(found(distance=11), 0)
            self.assertEqual(found(h=6), 0)
            surface.fill(9)
            self.assertEqual(found(), 0)
            surface.fill(0)
            surface[31, 32] = 9
            self.assertEqual(found(), 0)

    def test_neighbouring_survey_does_not_supply_support(self):
        surface = np.zeros((64, 64), "u1")
        surface[28:35, 29:36] = 10
        points = np.array([[0, 0, 10, IGN]])
        source = np.full_like(surface, ARAGON)
        source[31, 32] = IGN
        self.assertFalse(survey.supported(points, surface, source, IGN)[0])
        source.fill(IGN)
        self.assertTrue(survey.supported(points, surface, source, IGN)[0])

    def test_north_south_slope_void_and_boundary(self):
        grid = np.zeros((21, 21))
        grid[16, 10] = 4
        grid[6, 12] = np.nan
        ok = survey.gentle_slopes(
            np.array([0, 0, 0, -10]), np.array([4, -4, 0, 0]), grid, 20
        )
        np.testing.assert_array_equal(ok, [False, False, True, False])

    def test_spaced_peaks_cross_tile_boundaries_and_break_ties(self):
        peaks = np.array(
            [[255, 0, 8, IGN], [256, 1, 11, IGN], [300, 0, 9, IGN], [304, 0, 9, IGN]]
        )
        np.testing.assert_array_equal(survey.spaced(peaks), peaks[[1, 2]])
        np.testing.assert_array_equal(survey.spaced(peaks[::-1]), peaks[[2, 1]])
        self.assertEqual(len(survey.spaced(peaks[:0])), 0)

    def test_photo_requires_texture_green_and_shadow(self):
        def accepted(image):
            grey = np.asarray(Image.fromarray(image).convert("L"))
            return ortho.crown_signal(image, grey, np.array([34]), np.array([34]))[0]

        image = np.full((100, 100, 3), [80, 105, 76], "u1")
        self.assertFalse(accepted(image))
        image[::3] = 38
        self.assertTrue(accepted(image))
        image[49:52] = 170
        image[:, :, 0] = image[:, :, 1]
        self.assertFalse(accepted(image))
        for value in (0, 255):
            image[:] = [56, 77, 52]
            image[:45] = value
            self.assertFalse(accepted(image))
            image.fill(value)
            self.assertFalse(accepted(image))

    def test_new_photo_tile_reads_the_correct_corner_and_provider(self):
        points = np.array([[0, -1, 12, ARAGON], [-1, 0, 10, IGN], [0, -10, 8, ARAGON]])

        def fixture(path, french, east, north, span, pixels):
            image = np.zeros((3000, 3000, 3), "u1")
            if french:
                self.assertEqual((east, north), (-1000, 1000))
                image[-50:, -50:] = [80, 105, 76]
                image[-50::3, -50:] = 38
            return image

        with TemporaryDirectory() as cache, patch.object(ortho, "photo", fixture):
            result = ortho.confirmed_additions(points, Path(cache), IGN)
        np.testing.assert_array_equal(result, points[[1]])

    def test_additions_never_change_existing_estimates(self):
        points = np.array([[0, 0, 12, IGN], [60, 0, 12, IGN], [72, 0, 12, IGN]])
        mixes = [{"Fagus sylvatica": 1}, {"Abies alba": 1}]
        widths = np.array([4.0, np.nan, 12.0])
        _, ids = classify(
            points, np.full(3, 1500), mixes, np.array([1, 0, 2]), forest_count=2
        )
        np.testing.assert_array_equal(ids, [1, 1, 2])
        np.testing.assert_array_equal(
            width_codes(widths, points[:, 2], forest_count=2), [16, 128 + 16, 48]
        )
