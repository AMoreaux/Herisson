"""Small offline fixtures for the 1 m crown extractor."""

import unittest
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory

import canopy_es
import forest_stands
import laspy
import numpy as np
import rasterio
from canopy import HALF, IGN, NODATA, SATELLITE, crowns, overlay, pack, peaks
from rasterio.io import MemoryFile
from rasterio.transform import from_origin


class SpanishSurveyTests(unittest.TestCase):
    def test_aragon_uses_classified_returns_and_preserves_ground_gaps(self):
        x, y = 294000, 4716000
        header = laspy.LasHeader(point_format=3, version="1.2")
        header.offsets = np.array([x, y - 2000, 0])
        points = laspy.LasData(header)
        # Two ground samples average to 12 m in the NW cell. Higher
        # building, noise and overlap returns must not become trees.
        points.x = np.array([x] * 7 + [x + 1999.99] * 2)
        points.y = np.array([y - 0.01] * 7 + [y - 2000] * 2)
        points.z = np.array([10, 14, 22, 16, 55, 80, 74, 100, 115])
        points.classification = np.array([2, 2, 5, 3, 6, 7, 12, 2, 4])
        stream = BytesIO()
        points.write(stream, do_compress=True)
        stream.seek(0)
        heights = canopy_es.aragon_height(stream, x, y)
        self.assertAlmostEqual(heights[0, 0], 10, places=4)
        self.assertAlmostEqual(heights[-1, -1], 15, places=4)
        self.assertEqual(heights[0, 1], 0)
        self.assertEqual(heights[0, 100], canopy_es.NODATA)

    def test_catalonia_distinguishes_bare_ground_from_missing_survey(self):
        x, y = 310000, 4729000
        profile = {
            "driver": "GTiff",
            "crs": canopy_es.CRS,
            "count": 1,
            "dtype": "float32",
            "nodata": canopy_es.NODATA,
        }
        with (
            TemporaryDirectory() as tmp,
            MemoryFile() as canopy,
            MemoryFile() as terrain,
            canopy.open(
                **profile, width=10, height=5, transform=from_origin(x, y, 1, 1)
            ) as chm,
            terrain.open(
                **profile, width=2, height=1, transform=from_origin(x, y, 5, 5)
            ) as dtm,
        ):
            # Only the western 5 m terrain cell was surveyed.
            dtm.write(np.array([[1000, canopy_es.NODATA]], "f"), 1)
            heights = np.full((5, 10), canopy_es.NODATA, "f")
            heights[0, 0] = 14
            chm.write(heights, 1)
            path = Path(tmp) / "icgc.tif"
            canopy_es.icgc_block(chm, dtm, path, (x, y - 5, x + 10, y))
            with rasterio.open(path) as src:
                result = src.read(1)
            self.assertEqual(result[0, 0], 14)
            self.assertEqual(result[1, 2], 0)
            np.testing.assert_array_equal(result[:, 5:], canopy_es.NODATA)


class CanopyTests(unittest.TestCase):
    def test_only_gaps_fall_back_to_satellite(self):
        height = np.array([14, 14, 14], dtype="u1")
        source = np.full_like(height, SATELLITE)
        overlay(height, source, np.array([0, NODATA, 22]), IGN)
        np.testing.assert_array_equal(height, [0, 14, 22])
        np.testing.assert_array_equal(source, [IGN, SATELLITE, IGN])

    def test_equal_peaks_straddling_strip_boundary_have_one_winner(self):
        h = np.zeros((520, 20), dtype="u1")
        h[510:514, 8:12] = 15
        h[7, 7] = 30  # isolated return
        self.assertEqual(peaks(h).sum(), 1)
        pts = crowns(h, np.ones_like(h))
        self.assertEqual(pts.shape, (1, 4))
        x, y, height, source = pts[0]
        self.assertIn(x + HALF, (9, 10))
        self.assertIn(HALF - 1 - y, (511, 512))
        self.assertEqual((height, source), (15, IGN))

    def test_coordinates_are_local_to_each_tile_and_north_is_positive(self):
        pts = np.array([[0, 0, 23, IGN], [-1, -257, 12, SATELLITE], [-256, 511, 8, 3]])
        taxa = np.array([192, 3, 66], dtype="u1")
        widths = np.array([25, 148, 14], dtype="u1")
        data = pack(pts, taxa, widths)
        self.assertEqual(data[:4], b"CHM2")
        self.assertEqual(data[4], len(forest_stands.TAXA))
        header = 5 + len(forest_stands.palette())
        self.assertEqual(data[5:header], forest_stands.palette())
        offsets = np.frombuffer(data, "<u4", 6401, offset=header)
        self.assertEqual(offsets[-1], 3)
        records = np.frombuffer(data, "u1", offset=header + offsets.nbytes).reshape(
            -1, 5
        )
        for k, (x, y, height, source) in enumerate(pts):
            i = (y // 256 + 40) * 80 + x // 256 + 40
            self.assertEqual(offsets[i + 1] - offsets[i], 1)
            np.testing.assert_array_equal(
                records[offsets[i]],
                [x % 256, y % 256, height + 64 * source, taxa[k], widths[k]],
            )
        with self.assertRaises(ValueError):
            pack(
                np.vstack((pts, pts[0])),
                np.append(taxa, taxa[0]),
                np.append(widths, widths[0]),
            )
        with self.assertRaises(ValueError):
            pack(pts, taxa, widths & 127)  # satellite recorded as measured
        with self.assertRaises(ValueError):
            pack(pts, taxa | 63, widths)


if __name__ == "__main__":
    unittest.main()
