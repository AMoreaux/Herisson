"""The production streaming format and both map axes, using synthetic data."""

import struct
import unittest
import zlib
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import numpy as np

from imagery import DATA


@unittest.skipUnless(
    (DATA / "medium.bin").exists() and (DATA / "ign.json").exists(),
    "prepare the map first",
)
class Export(unittest.TestCase):
    def setUp(self):
        import export_massif

        self.pack = export_massif

    def test_domain_and_encoding(self):
        coords = set(self.pack.keys())
        self.assertEqual(len(coords), 5925)
        for corner in [(-9472, 9984), (9472, -9984), (9472, 9984), (-9472, -9984)]:
            self.assertIn(corner, coords)
        h = np.full((17, 17), 1900.0)
        h[8, 8] += 0.2
        mask = np.full(h.shape, 3, dtype="u1")
        r = self.pack.residual(h, mask)
        self.assertEqual(r[8, 8], 8)
        mask[5, 8] = 0
        self.assertEqual(self.pack.residual(h, mask)[8, 8], 0)
        for mobile in [False, True]:
            step = 1 + int(mobile)
            raw = zlib.decompress(self.pack.encode(-256, 512, r, mask, mobile))
            self.assertEqual(raw[:13], struct.pack("<4siiB", b"HLD1", -256, 512, step))
            self.assertEqual(
                raw[13:], r[::step, ::step].tobytes() + mask[::step, ::step].tobytes()
            )

    def test_both_sides_of_block_boundary_are_identical(self):
        e = self.pack
        for axis, dx, dz in [(1, 0, 256), (2, 256, 0)]:
            left = (-512 if dx else 0, 0)
            right = (left[0] + dx, left[1] + dz)
            with (
                TemporaryDirectory() as tmp,
                patch.object(e, "keys", return_value=[left]),
            ):
                folder = Path(tmp)
                for k, number in [(left, 1), (right, 2)]:
                    a = np.full((673, 673), number, dtype="u1")
                    (folder / f"{k[0]}_{k[1]}.h").write_bytes(e.encode(*k, a, a, False))
                e.align(folder, dx, dz, axis)
                for ext, n, width in [("h", 673, 161), ("m", 337, 81)]:

                    def plane(k, folder=folder, ext=ext, n=n, axis=axis):
                        raw = zlib.decompress(
                            (folder / f"{k[0]}_{k[1]}.{ext}").read_bytes()
                        )
                        return (
                            np.frombuffer(raw, "u1", offset=13)
                            .reshape(2, n, n)
                            .swapaxes(axis, 2)
                        )

                    a, b = plane(left), plane(right)
                    np.testing.assert_array_equal(a[:, :, -width:], b[:, :, :width])
                    self.assertTrue((a[:, :, n // 2] == 1).all())
                    self.assertTrue((b[:, :, n // 2] == 2).all())
