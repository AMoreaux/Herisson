"""Upload the public files prepared by pack-vercel. Never publish the Vercel functions."""
import argparse
import base64
import hashlib
import json
import re
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.request import urlopen

BUCKET = "herisson-lidar-29edf1d1-eu-west-1"
CDN = "https://d32bwtbv445ml9.cloudfront.net/"
# Conservative decimal ceiling, including earlier builds and the LiDAR pack.
LIMIT = 4_800_000_000
TYPES = {
    ".bin": "application/octet-stream", ".u16": "application/octet-stream",
    ".json": "application/json", ".geojson": "application/geo+json",
    ".glb": "model/gltf-binary", ".mp3": "audio/mpeg", ".woff2": "font/woff2",
    ".webp": "image/webp", ".svg": "image/svg+xml", ".jpg": "image/jpeg",
}


def plan(folder, existing):
    """Fail before any writes if an immutable key conflicts or the build would exceed quota."""
    files, missing = {}, []
    size = sum(item["Size"] for item in existing.values())
    for path in folder.rglob("*"):
        if path.is_symlink():
            raise ValueError(f"Unexpected symlink {path}")
        if path.is_dir():
            continue
        name = path.relative_to(folder).as_posix()
        if path.suffix not in TYPES or not re.fullmatch(
            r"[a-f0-9]{64}/(?:assets/[\w./-]+|tiles/(?:index\.json|\d+/\d+/\d+\.u16)"
            r"|terrain-v2\.bin|donnees/catalogue-equipements\.v1\.json)", name
        ):
            raise ValueError(f"Unexpected public file {name}")
        key = "public/" + name
        files[key] = path
        # A site deploy carries only the small index. Every referenced row
        # must already have been staged by the independent photo publisher.
        if name.endswith("/assets/ortho-index.json"):
            for row in json.loads(path.read_text()):
                length = sum(row["sizes"])
                if not length:
                    continue
                photo = (f"public/{row['sha256']}/assets/ortho/{row['source']}/"
                         f"{row['z']}/{row['row']}.bin")
                if existing.get(photo, {}).get("Size") != length:
                    raise ValueError(f"Missing or incomplete orthophoto row {photo}")
        item = existing.get(key)
        if item is None:
            missing.append(key)
            size += path.stat().st_size
        else:
            # S3 ETags for these single-part, SSE-S3 objects are MD5 checksums.
            etag = hashlib.md5(path.read_bytes(), usedforsecurity=False).hexdigest()
            if item["Size"] != path.stat().st_size or item["ETag"].strip('"') != etag:
                raise ValueError(f"Conflicting immutable object {key}")
    if size > LIMIT:
        raise ValueError(f"Projected S3 storage {size} exceeds {LIMIT} bytes")
    return files, missing, size


def publish(folder):
    import boto3
    from botocore.config import Config

    s3 = boto3.client("s3", region_name="eu-west-1", config=Config(max_pool_connections=16))
    pages = s3.get_paginator("list_objects_v2").paginate(Bucket=BUCKET)
    existing = {item["Key"]: item for page in pages for item in page.get("Contents", [])}
    files, missing, size = plan(folder, existing)
    print(f"{len(files)} public files, {len(missing)} new, projected bucket size {size} bytes", flush=True)

    def upload(key):
        path = files[key]
        body = path.read_bytes()
        s3.put_object(Bucket=BUCKET, Key=key, Body=body, IfNoneMatch="*",
                      ChecksumSHA256=base64.b64encode(hashlib.sha256(body).digest()).decode(),
                      ContentType=TYPES[path.suffix], CacheControl="public,max-age=31536000,immutable")

    with ThreadPoolExecutor(max_workers=16) as pool:
        list(pool.map(upload, missing))
    for sample in ["tiles/index.json", "tiles/6/42/44.u16", "terrain-v2.bin", "assets/home-routes.json",
                   "assets/relief.webp", "assets/runner.glb", "assets/fonts/inter-400.woff2",
                   "assets/sons/massif.mp3", "assets/ortho-index.json"]:
        key = next(k for k in files if k.endswith("/" + sample))
        with urlopen(CDN + key, timeout=20) as response:
            if (response.status != 200 or response.url != CDN + key or
                    response.headers.get("Access-Control-Allow-Origin") != "*" or
                    "immutable" not in response.headers.get("Cache-Control", "") or
                    response.headers.get_content_type() != TYPES[files[key].suffix] or
                    response.read() != files[key].read_bytes()):
                raise ValueError(f"Invalid CloudFront response for {sample}")
        print("Verified", sample)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    publish(parser.parse_args().folder)
