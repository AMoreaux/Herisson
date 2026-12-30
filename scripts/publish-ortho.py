"""Check the S3 storage budget for a pack produced by prepare-ortho.py.

Only --upload writes to S3. Use --verify-only to check CloudFront without AWS credentials.
"""
import argparse
import base64
import hashlib
import json
import re
import runpy
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.request import Request, urlopen

assets = runpy.run_path(str(Path(__file__).with_name("publish-assets.py")))
BUCKET = assets["BUCKET"]
CDN = assets["CDN"]
LIMIT = assets["LIMIT"]
MIME = assets["TYPES"][".bin"]


def indexed_rows(dest):
    """Keep row order compatible with the viewer's binary search."""
    index = dest / "ortho-index.json"
    if index.is_symlink() or (dest / "publication").is_symlink():
        raise ValueError("Unexpected symlink in orthophoto pack")
    entries = json.loads(index.read_text())
    if not isinstance(entries, list) or not entries:
        raise ValueError("Expected a non-empty orthophoto index")
    rows = {}
    previous = None
    fields = {"source", "z", "row", "col", "sizes", "sha256"}
    for entry in entries:
        if not isinstance(entry, dict) or not fields <= entry.keys():
            raise ValueError("Incomplete orthophoto row")
        source, z, y, x = entry["source"], entry["z"], entry["row"], entry["col"]
        sizes, digest = entry["sizes"], entry["sha256"]
        if (source not in ("es", "fr") or any(type(n) is not int for n in (z, y, x))
                or not 13 <= z <= 18 or not 0 <= y < 2**z
                or not isinstance(sizes, list) or not sizes or x < 0 or x + len(sizes) > 2**z
                or any(type(n) is not int or n < 0 for n in sizes)
                or sum(sizes) >= 2**32 or (source == "es" and 0 in sizes)):
            raise ValueError("Invalid orthophoto row")
        if previous is not None and previous >= (source, z, y):
            raise ValueError("Duplicate or unordered orthophoto rows")
        previous = source, z, y
        if not any(sizes) and digest == "":
            continue
        if not any(sizes) or not isinstance(digest, str) or not re.fullmatch("[a-f0-9]{64}", digest):
            raise ValueError(f"Invalid digest for {source}/{z}/{y}")
        rows[f"public/{digest}/assets/ortho/{source}/{z}/{y}.bin"] = entry
    return rows


def verified_body(path, row):
    data = path.read_bytes()
    if len(data) != sum(row["sizes"]) or hashlib.sha256(data).hexdigest() != row["sha256"]:
        raise ValueError(f"Invalid size or SHA-256 for {path}")
    # prepare-ortho.py decoded the JPEGs. Check that the offsets still point
    # to their boundaries, even when an edited index preserves the total.
    offset = 0
    for size in row["sizes"]:
        if size and not data.startswith(b"\xff\xd8", offset):
            raise ValueError(f"Invalid JPEG offset in {path}")
        offset += size
    return data


def verify_sample(key, row, data):
    # Prefer a nonzero offset to exercise the same range reads as the viewer.
    sizes = row["sizes"]
    cols = [i for i, size in enumerate(sizes) if size]
    i = cols[len(cols) // 2]
    start = sum(sizes[:i])
    stop = start + sizes[i]
    span = f"{start}-{stop - 1}"
    url = CDN + key
    request = Request(url, headers={"Range": "bytes=" + span, "Accept-Encoding": "identity"})
    with urlopen(request, timeout=20) as response:
        headers = response.headers
        if (response.status != 206 or response.url != url
                or headers.get("Content-Range") != f"bytes {span}/{len(data)}"
                or headers.get("Access-Control-Allow-Origin") != "*"
                or "immutable" not in (v.strip().lower() for v in headers.get("Cache-Control", "").split(","))
                or headers.get_content_type() != MIME
                or response.read() != data[start:stop]):
            raise ValueError(f"Invalid CloudFront range for {key}")
    print(f"Verified {row['source']} {row['z']}/{row['col'] + i}/{row['row']}")


def s3_client():
    import boto3
    from botocore.config import Config

    return boto3.client("s3", region_name="eu-west-1", config=Config(max_pool_connections=16))


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("dest", type=Path)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--upload", action="store_true", help="Upload missing rows and check CloudFront")
    mode.add_argument("--verify-only", action="store_true", help="Check CloudFront samples only")
    args = parser.parse_args(argv)
    rows = indexed_rows(args.dest)
    existing = {}
    if not args.verify_only:
        s3 = s3_client()
        pages = s3.get_paginator("list_objects_v2").paginate(Bucket=BUCKET)
        existing = {item["Key"]: item for page in pages for item in page.get("Contents", [])}

    files, missing, projected = assets["plan"](args.dest / "publication", existing)
    if files.keys() != rows.keys():
        raise ValueError(f"Unindexed or missing orthophoto file: {min(files.keys() ^ rows.keys())}")
    samples = {}
    for key, row in rows.items():
        verified_body(files[key], row)
        samples.setdefault((row["source"], row["z"]), key)

    if not args.verify_only:
        size = sum(sum(row["sizes"]) for row in rows.values())
        print(f"{len(files)} rows ({size} bytes), {len(missing)} new, projected bucket size "
              f"{projected} / {LIMIT} bytes", flush=True)
        if not args.upload:
            return

        def upload(key):
            # Recheck the exact bytes being submitted after the pack-wide preflight.
            data = verified_body(files[key], rows[key])
            digest = bytes.fromhex(rows[key]["sha256"])
            s3.put_object(Bucket=BUCKET, Key=key, Body=data, IfNoneMatch="*",
                          ChecksumSHA256=base64.b64encode(digest).decode(),
                          ContentType=MIME, CacheControl="public,max-age=31536000,immutable")

        with ThreadPoolExecutor(max_workers=16) as pool:
            list(pool.map(upload, missing))
    for key in samples.values():
        verify_sample(key, rows[key], verified_body(files[key], rows[key]))


if __name__ == "__main__":
    main()
