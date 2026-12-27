"""Offline checks for the local data pack and streaming server."""

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import numpy as np
from imagery import DATA, best_photo


@unittest.skipUnless(
    (DATA / "medium.bin").exists() and (DATA / "ign.json").exists(),
    "prepare the map first",
)
class Terrain(unittest.TestCase):
    def setUp(self):
        import server

        self.server = server

    def test_bounds_and_private_files(self):
        for key in [
            "../prepare.py",
            "data/cache/file",
            "hd/128/1",
            "mid/9700/0",
            "photo/0/0",
        ]:
            with self.assertRaises(FileNotFoundError):
                self.server.resolve(key)
        for x, z in [(9400, 10000), (-9400, -10000)]:
            self.assertEqual(len(self.server.medium(x, z)), 401**2 * 2)

    def test_crown_cache_is_not_terrain(self):
        with (
            TemporaryDirectory() as folder,
            patch.object(self.server, "HD", Path(folder)),
        ):
            terrain = ["MDT50CM-1.tif", "scan-2.tif", "icgc-3.tif"]
            for name in terrain + [
                "120222200.tif",
                "120222201.tif",
                "worldcover.tif",
                "canopy-sources.tif",
            ]:
                (Path(folder) / name).touch()
            self.assertEqual([path.name for path in self.server.rasters()], terrain)

    def test_adjacent_windows(self):
        def read(x):
            buf = self.server.local_tile(x, -1664)
            self.assertEqual(len(buf), 513**2 * 3)
            return np.frombuffer(buf, "<u2", count=513**2).reshape(513, 513)

        with patch.object(self.server, "IGN", set()):
            a, b = read(3072), read(3200)
            self.assertTrue(np.all((a > 15000) & (a < 26000)))
            # Exclude the outer 11 m seam blending belt.
            delta = np.abs(a[:, 288:480].astype(int) - b[:, 32:224])
            self.assertLessEqual(np.percentile(delta, 99.9), 1)

    def test_without_lidar(self):
        with (
            patch.object(self.server, "IGN", set()),
            patch.object(self.server, "rasters", return_value=[]),
        ):
            buf = self.server.local_tile(0, 0)
            self.assertFalse((np.frombuffer(buf, "u1", offset=513**2 * 2) & 7).any())
            self.assertEqual(
                np.frombuffer(buf, "<u2", count=513**2)[513**2 // 2],
                self.server.REGIONAL[2200, 2200],
            )


class Imagery(unittest.TestCase):
    def test_degraded_photo_uses_correct_quadrant(self):
        parent = np.zeros((256, 256, 3), "u1")
        parent[:128, 128:] = 103
        with patch("imagery.photo", side_effect=[OSError(), parent]) as mock:
            self.assertTrue((best_photo((17, 101, 100)) == 103).all())
            mock.assert_called_with((16, 50, 50))


if __name__ == "__main__":
    unittest.main()
