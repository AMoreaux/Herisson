import hashlib
import io
import json
import runpy
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

from PIL import Image

prepare = runpy.run_path(str(Path(__file__).with_name("prepare-ortho.py")))
main = prepare["main"]
INDEX = {
    "projection": {"center_lon_deg": 0.615, "meters_per_deg_lon": 81989.12019345455},
    "origin_x_m": -9997.750363480833,
    "bounds_wgs84": {"north": 42.75, "south": 42.57},
}


def image(color, size=(256, 256), fmt="JPEG"):
    data = io.BytesIO()
    Image.new("RGB", size, color).save(data, format=fmt)
    return data.getvalue()


WEST = image("blue")
EAST = image("red")


class PrepareOrtho(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.cache = root / "cache"
        self.dest = root / "dest"
        self.index = root / "index.json"
        self.index.write_text(json.dumps(INDEX))
        self.manifest = self.dest / "ortho-index.json"
        for source, last in (("es", 3023), ("fr", 3020)):
            folder = self.cache / source / "13"
            folder.mkdir(parents=True)
            for row in range(3017, last + 1):
                for col in range(4107, 4113):
                    tile = WEST if col == 4107 else EAST
                    if source == "fr" and (row == 3020 or col == 4108):
                        tile = b""
                    (folder / f"{col}-{row}.jpg").write_bytes(tile)

    def pack(self, *args):
        http = MagicMock(ClientError=OSError)
        self.client = MagicMock()
        http.ClientSession.return_value.__aenter__.return_value = self.client
        self.client.get.side_effect = self.replies if args else AssertionError("Unexpected network access")
        with patch.dict("sys.modules", aiohttp=http), redirect_stdout(io.StringIO()):
            main([str(self.cache), str(self.dest), "--max-zoom", "13", "--index", str(self.index), *args])
        if not args:
            http.ClientSession.assert_not_called()
        return self.manifest.read_bytes()

    def test_extent_and_order(self):
        self.assertEqual(prepare["bounds"](INDEX, "es", 18), (131431, 96573, 131608, 96751))
        self.assertEqual(prepare["bounds"](INDEX, "fr", 18), (131431, 96573, 131608, 96662))
        for source, count in (("es", 42770), ("fr", 21614)):
            rows = list(prepare["rows"](INDEX, source, 18))
            self.assertEqual(sum(len(cols) for _, _, cols in rows), count)
            self.assertEqual(rows, sorted(rows))

    def test_original_bytes_sizes_and_empty_rows(self):
        raw = self.pack()
        self.assertEqual(self.pack(), raw)
        rows = json.loads(raw)
        expected = [("es", y) for y in range(3017, 3024)] + [("fr", y) for y in range(3017, 3021)]
        self.assertEqual([(r["source"], r["row"]) for r in rows], expected)
        lines = [json.dumps(r, separators=(",", ":")) for r in rows]
        self.assertEqual(raw, ("[\n" + ",\n".join(lines) + "\n]\n").encode())
        for index, tiles in ((0, [WEST] + [EAST] * 5), (7, [WEST, b""] + [EAST] * 4)):
            source = expected[index][0]
            body = b"".join(tiles)
            sha = hashlib.sha256(body).hexdigest()
            self.assertEqual(rows[index], dict(source=source, z=13, row=3017, col=4107, sha256=sha,
                                               sizes=list(map(len, tiles))))
            path = self.dest / "publication" / sha / "assets/ortho" / source / "13/3017.bin"
            self.assertEqual(path.read_bytes(), body)
        self.assertEqual(rows[-1]["sha256"], "")
        self.assertEqual(rows[-1]["sizes"], [0] * 6)
        self.assertEqual(len(list(self.dest.rglob("*.bin"))), 10)

    def test_missing_is_not_no_data_and_invalid_tiles_do_not_replace_index(self):
        previous = self.pack()
        tile = self.cache / "es/13/4107-3017.jpg"
        for invalid in (b"", WEST[:-100], image("red", (257, 256)), image("red", fmt="PNG")):
            tile.write_bytes(invalid)
            with self.assertRaisesRegex(ValueError, tile.name):
                self.pack()
            self.assertEqual(self.manifest.read_bytes(), previous)
        tile.write_bytes(WEST)
        (self.cache / "fr/13/4107-3020.jpg").unlink()
        with self.assertRaises(FileNotFoundError):
            self.pack()

    def response(self, status, body):
        reply = MagicMock()
        reply.__aenter__.return_value = MagicMock(
            status=status, content_type="image/jpeg", read=AsyncMock(return_value=body)
        )
        return reply

    def test_fetch_resumes_without_redownloading_jpegs_or_empty_markers(self):
        first = self.cache / "fr/13/4107-3017.jpg"
        first.write_bytes(b"invalid")
        second = self.cache / "fr/13/4109-3017.jpg"
        second.unlink()
        self.replies = [self.response(200, EAST), self.response(404, b"No data found")]
        self.pack("--fetch")
        self.assertEqual(first.read_bytes(), EAST)
        self.assertEqual(second.read_bytes(), b"")
        self.assertEqual(list(prepare["missing"](INDEX, "fr", self.cache, 13)), [])
        self.assertEqual(self.client.get.call_count, 2)
        self.assertTrue(self.client.get.call_args.args[0].endswith("&TILEMATRIX=13&TILEROW=3017&TILECOL=4109"))

    def test_unexpected_404s_are_retried_and_never_saved_as_no_data(self):
        for source, body in (("es", b"No data found"), ("fr", b"Not found")):
            tile = self.cache / source / "13/4107-3017.jpg"
            tile.unlink()
            self.replies = [self.response(404, body) for _ in range(6)]
            with patch.dict(prepare["LIMITS"], {source: (1, 0)}), patch("asyncio.sleep") as sleep:
                with self.assertRaisesRegex(ValueError, "404"):
                    self.pack("--fetch")
                self.assertEqual([call.args[0] for call in sleep.call_args_list], [1, 2, 4, 8, 16])
            self.assertFalse(tile.exists())
            self.assertFalse(self.manifest.exists())
            tile.write_bytes(WEST)


if __name__ == "__main__":
    unittest.main()
