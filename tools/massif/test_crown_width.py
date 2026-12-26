"""Offline 1 m canopy fixtures, with coordinates in raster row/column order."""

import unittest

import numpy as np
from crown_width import measure, width_codes


def disk(row, col, radius):
    y, x = np.ogrid[:96, :96]
    return ((y - row) ** 2 + (x - col) ** 2 <= radius**2).astype("u1") * 16


class CrownWidthTests(unittest.TestCase):
    def test_isolated_disks_recover_two_known_diameters(self):
        height = disk(20, 32, 3) + disk(64, 56, 8)
        row, col = np.array([20, 64]), np.array([32, 56])
        widths = measure(height, np.ones_like(height), row, col)
        # Allow half a 1 m cell for sampling and smoothing the circular edge.
        np.testing.assert_allclose(widths, [6, 16], atol=0.5)

    def test_adjacent_peaks_compete_across_a_strip_boundary(self):
        # The canopies meet without a trough. Each peak must limit the other.
        height = np.maximum(disk(45, 48, 7), disk(51, 48, 7))
        source = np.ones_like(height)
        row, col = np.array([45, 51]), np.array([48, 48])
        whole = measure(height, source, row, col)
        split = measure(height, source, row, col, strip=48)
        np.testing.assert_allclose(split, whole, atol=1e-5)
        self.assertAlmostEqual(whole[0], whole[1], places=4)
        self.assertTrue(7 < whole[0] < 14)
        alone = measure(height, source, row[:1], col[:1])
        self.assertGreater(alone[0], whole[0])

    def test_other_survey_cannot_bleed_into_interpolated_profile(self):
        height = disk(45, 48, 7)
        source = np.ones_like(height)
        source[52:] = 2
        height[52:] = 5
        height = np.maximum(height, disk(80, 48, 5))
        row, col = np.array([45, 80]), np.array([48, 48])
        whole = measure(height, source, row, col)
        split = measure(height, source, row, col, strip=48)
        self.assertTrue(np.isfinite(whole).all())
        np.testing.assert_allclose(split, whole, atol=1e-5)
        height[52:] = 0
        reference = measure(height, source, row[:1], col[:1])
        self.assertAlmostEqual(whole[0], reference[0], places=4)

    def test_satellite_and_truncated_profiles_require_estimates(self):
        height = disk(0, 30, 6) + disk(50, 70, 5) + disk(40, 20, 4)
        source = np.ones_like(height)
        source[:, 50:] = 0  # Satellite
        row, col = np.array([0, 50, 40]), np.array([30, 70, 20])
        widths = measure(height, source, row, col)
        np.testing.assert_array_equal(np.isnan(widths), [True, True, False])
        codes = width_codes(widths, height[row, col])
        self.assertEqual(codes[2], round(widths[2] * 4))
        np.testing.assert_array_equal(codes[:2], [codes[2] | 128] * 2)

    def test_fallback_uses_nearby_height_classes_then_all_valid_spans(self):
        heights = np.array([12, 14, 25, 13, 40], dtype="u1")
        widths = np.array([4.25, 6.25, 10, np.nan, np.nan], dtype="f")
        codes = width_codes(widths, heights)
        # At 13 m the local median is 5.25 m. At 40 m use the global 6.25 m.
        np.testing.assert_array_equal(codes, [17, 25, 40, 128 + 21, 128 + 25])
        with self.assertRaises(ValueError):
            width_codes(widths[-2:], heights[-2:])


if __name__ == "__main__":
    unittest.main()
