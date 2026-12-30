import hashlib
import json
import runpy
import tempfile
import unittest
from pathlib import Path

publisher = runpy.run_path(str(Path(__file__).with_name("publish-assets.py")))
plan = publisher["plan"]


class PublicAssets(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.asset = self.folder / ("a" * 64) / "assets" / "atlas.webp"
        self.asset.parent.mkdir(parents=True)
        self.asset.write_bytes(b"map")
        self.key = "public/" + self.asset.relative_to(self.folder).as_posix()

    def test_only_new_bytes_count_toward_limit(self):
        existing = {"lidar/version/tile.h": {"Size": publisher["LIMIT"] - 3}}
        _, new, size = plan(self.folder, existing)
        self.assertEqual(new, [self.key])
        self.assertEqual(size, publisher["LIMIT"])
        existing[self.key] = {"Size": 3, "ETag": hashlib.md5(b"map", usedforsecurity=False).hexdigest()}
        self.assertEqual(plan(self.folder, existing)[1], [])
        self.asset.write_bytes(b"new")
        with self.assertRaisesRegex(ValueError, "Conflicting"):
            plan(self.folder, existing)

    def test_site_index_points_to_existing_photo_rows(self):
        index = self.asset.with_name("ortho-index.json")
        digest = "d" * 64
        index.write_text(json.dumps([
            {"source": "fr", "z": 16, "row": 24154, "sha256": digest, "sizes": [12, 0, 25]},
            {"source": "fr", "z": 16, "row": 24155, "sha256": "", "sizes": [0, 0, 0]},
        ]))
        key = f"public/{digest}/assets/ortho/fr/16/24154.bin"
        for existing in ({}, {key: {"Size": 12}}):
            with self.assertRaisesRegex(ValueError, "orthophoto row"):
                plan(self.folder, existing)
        files, _, size = plan(self.folder, {key: {"Size": 37}})
        self.assertIn(index, files.values())
        self.assertEqual(size, 37 + 3 + index.stat().st_size)

    def test_storage_overflow_and_private_files_fail_closed(self):
        with self.assertRaisesRegex(ValueError, "storage"):
            plan(self.folder, {"lidar/old.h": {"Size": publisher["LIMIT"]}})
        (self.folder / "server.js").write_text("private")
        with self.assertRaisesRegex(ValueError, "Unexpected"):
            plan(self.folder, {})


if __name__ == "__main__":
    unittest.main()
