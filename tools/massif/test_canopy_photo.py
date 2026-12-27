"""Offline checks for the aerial exclusion pass."""

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import canopy_photo as ortho
import numpy as np
from PIL import Image


def meadow(side):
    image = np.full((side, side, 3), [131, 157, 121], dtype="u1")
    image[::3] += 14
    return image


class PhotoTests(unittest.TestCase):
    def test_both_scales_and_no_data(self):
        image = meadow(360)
        centre = np.array([180])
        self.assertTrue(ortho.open_ground(image, centre, centre)[0])
        self.assertTrue(ortho.confirmed(image))
        # A nearby shadow outside the inner disk makes the site ambiguous.
        image[170:190, 191:196] = 45
        self.assertFalse(ortho.open_ground(image, centre, centre)[0])
        self.assertFalse(ortho.confirmed(image))
        for value in (0, 130, 255):
            image.fill(value)
            self.assertFalse(ortho.open_ground(image, centre, centre)[0])
            self.assertFalse(ortho.confirmed(image))

    def test_north_south_seams_and_detail_veto(self):
        points = np.array([[0, -1, 10, 3], [-1, 0, 9, 1], [0, -2, 8, 3]])
        calls = []

        def fixture(path, french, east, north, span, pixels):
            calls.append((french, east, north, span))
            if pixels == 360:
                return meadow(360) if north > -1 else np.full((360, 360, 3), 45, "u1")
            # Only the corner nearest the origin is open terrain.
            image = np.zeros((3000, 3000, 3), dtype="u1")
            corner = slice(-65, None) if french else slice(65)
            image[corner, corner] = meadow(65)
            return image

        with TemporaryDirectory() as folder, patch.object(ortho, "photo", fixture):
            keep = ortho.keep_crowns(points, Path(folder), 1)
        np.testing.assert_array_equal(keep, [False, False, True])
        self.assertIn((1, -0.5, 0.5, 72), calls)
        self.assertIn((0, 0.5, -0.5, 72), calls)
        self.assertEqual(len(calls), 5)

    def test_incomplete_cached_tile_aborts_the_build(self):
        with TemporaryDirectory() as folder:
            path = Path(folder) / "tile.jpg"
            Image.new("RGB", (20, 20)).save(path)
            with self.assertRaises(ValueError):
                ortho.photo(path, False, 0, 0, 2040, 3000)
