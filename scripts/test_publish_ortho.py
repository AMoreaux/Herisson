import base64
import hashlib
import io
import json
import runpy
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from email.message import Message
from pathlib import Path
from unittest.mock import Mock, patch

publisher = runpy.run_path(str(Path(__file__).with_name("publish-ortho.py")))
main = publisher["main"]
WEST = b"\xff\xd8west\xff\xd9"
EAST = b"\xff\xd8eastern tile\xff\xd9"


class PublishOrtho(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.dest = Path(temp.name)
        self.folder = self.dest / "publication"
        self.rows = []
        self.es = self.row("es", 13, 3017, WEST, EAST)
        self.s3 = Mock()
        self.existing = []
        self.paginator = self.s3.get_paginator.return_value
        self.paginator.paginate.return_value = [{}, {"Contents": self.existing}]
        self.open = Mock(side_effect=self.response)
        self.client = Mock(return_value=self.s3)
        mocks = patch.dict(main.__globals__, s3_client=self.client, urlopen=self.open)
        mocks.start()
        self.addCleanup(mocks.stop)

    def row(self, source, z, y, *tiles):
        data = b"".join(tiles)
        sha = hashlib.sha256(data).hexdigest() if data else ""
        self.rows.append(dict(source=source, z=z, row=y, col=4107, sha256=sha, sizes=list(map(len, tiles))))
        if data:
            path = self.folder / sha / "assets" / "ortho" / source / str(z) / f"{y}.bin"
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
            return path

    def run_cli(self, *args):
        (self.dest / "ortho-index.json").write_text(json.dumps(self.rows))
        with redirect_stdout(io.StringIO()) as output:
            main([str(self.dest), *args])
        return output.getvalue()

    def response(self, request, timeout):
        self.assertEqual(request.get_header("Accept-encoding"), "identity")
        self.assertEqual(request.get_header("Range"), f"bytes={len(WEST)}-{len(WEST + EAST) - 1}")
        result = io.BytesIO(EAST)
        result.status = 206
        result.url = request.full_url
        result.headers = Message()
        result.headers["Content-Type"] = "application/octet-stream"
        result.headers["Content-Range"] = f"bytes {len(WEST)}-{len(WEST + EAST) - 1}/{len(WEST + EAST)}"
        result.headers["Access-Control-Allow-Origin"] = "*"
        result.headers["Cache-Control"] = "public,max-age=31536000,immutable"
        return result

    def test_planning_is_read_only_and_counts_the_whole_bucket(self):
        self.existing.append({"Key": "lidar/older/tile.h", "Size": 1000})
        report = self.run_cli()
        self.paginator.paginate.assert_called_once_with(Bucket=publisher["BUCKET"])
        self.assertIn(str(1000 + len(WEST + EAST)), report)
        self.assertIn(str(publisher["LIMIT"]), report)
        with redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            self.run_cli("--up")
        self.s3.put_object.assert_not_called()
        self.open.assert_not_called()

    def test_upload_only_missing_rows_and_verify_each_nonempty_source_and_zoom(self):
        self.row("es", 14, 6035, WEST, EAST)
        self.row("es", 14, 6036, WEST, EAST)
        self.row("fr", 13, 3017, b"", b"")
        self.row("fr", 13, 3018, WEST, b"", EAST)
        self.existing.append({
            "Key": "public/" + self.es.relative_to(self.folder).as_posix(),
            "Size": len(WEST + EAST),
            "ETag": hashlib.md5(WEST + EAST, usedforsecurity=False).hexdigest(),
        })
        self.run_cli("--upload")
        prefix = "public/" + self.rows[0]["sha256"] + "/assets/ortho/"
        keys = {call.kwargs["Key"] for call in self.s3.put_object.call_args_list}
        self.assertEqual(keys, {prefix + s for s in ("fr/13/3018.bin", "es/14/6035.bin", "es/14/6036.bin")})
        for call in self.s3.put_object.call_args_list:
            self.assertEqual(call.kwargs, dict(
                Key=call.kwargs["Key"], Bucket=publisher["BUCKET"], Body=WEST + EAST,
                IfNoneMatch="*", ChecksumSHA256=base64.b64encode(hashlib.sha256(WEST + EAST).digest()).decode(),
                ContentType="application/octet-stream", CacheControl="public,max-age=31536000,immutable",
            ))
        urls = {call.args[0].full_url.rsplit("/", 1)[0] for call in self.open.call_args_list}
        self.assertEqual(urls, {publisher["CDN"] + prefix + s for s in ("es/13", "es/14", "fr/13")})

    def test_bad_index_or_unexpected_file_prevents_all_uploads(self):
        row = self.rows[0]
        for change in ({"source": "../es"}, {"z": True}, {"row": -1}, {"col": 8191},
                       {"sizes": [True]}, {"sizes": [0]}, {"sizes": [-1]}, {"sizes": [1]},
                       {"sizes": [len(WEST) + 1, len(EAST) - 1]}, {"sha256": ""}):
            with self.subTest(change=change), patch.dict(row, change), self.assertRaises(ValueError):
                self.run_cli("--upload")
        self.rows.append(row)
        with self.assertRaises(ValueError):
            self.run_cli("--upload")
        self.rows.pop()
        self.es.with_name("unexpected.bin").write_bytes(WEST)
        with self.assertRaises(ValueError):
            self.run_cli("--upload")
        self.s3.put_object.assert_not_called()
        self.open.assert_not_called()

    def test_validate_all_digest_and_size_checks_before_writing(self):
        second = self.row("es", 13, 3018, WEST, EAST)
        for data in (WEST, WEST.replace(b"west", b"xxxx") + EAST):
            second.write_bytes(data)
            with self.assertRaises(ValueError):
                self.run_cli("--upload")
        second.unlink()
        with self.assertRaises(ValueError):
            self.run_cli("--upload")
        second.symlink_to(self.es)
        with self.assertRaises(ValueError):
            self.run_cli("--upload")
        self.s3.put_object.assert_not_called()

    def test_storage_and_immutable_conflicts_are_fatal(self):
        self.existing.append({"Key": "lidar/other", "Size": publisher["LIMIT"]})
        with self.assertRaisesRegex(ValueError, "storage"):
            self.run_cli("--upload")
        self.existing[:] = [{"Key": "public/" + self.es.relative_to(self.folder).as_posix(),
                             "Size": len(WEST + EAST), "ETag": "wrong"}]
        with self.assertRaisesRegex(ValueError, "Conflicting"):
            self.run_cli("--upload")
        self.s3.put_object.assert_not_called()

    def test_verify_only_checks_range_headers_and_bytes_without_s3(self):
        self.run_cli("--verify-only")
        for header in ("Access-Control-Allow-Origin", "Cache-Control", "Content-Type", "Content-Range",
                       "status", "url", "body"):
            def invalid(request, timeout):
                result = self.response(request, timeout)
                if header == "status":
                    result.status = 200
                elif header == "url":
                    result.url += "/redirect"
                elif header == "body":
                    result.write(b"wrong")
                    result.seek(0)
                else:
                    del result.headers[header]
                return result
            self.open.side_effect = invalid
            with self.subTest(header=header), self.assertRaisesRegex(ValueError, "CloudFront"):
                self.run_cli("--verify-only")
        self.client.assert_not_called()


if __name__ == "__main__":
    unittest.main()
