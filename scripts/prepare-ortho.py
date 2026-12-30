#!/usr/bin/env python3
"""Pack original PNOA and IGN France JPEGs by row for HTTP range requests.

Requires Pillow. Only --fetch needs aiohttp and contacts the WMTS providers.
The cache survives interrupted runs. No files are sent to a hosting service.
"""

import argparse
import asyncio
import hashlib
import io
import json
import math
import tempfile
from pathlib import Path

from PIL import Image

URLS = {
    "es": "https://www.ign.es/wmts/pnoa-ma?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0"
          "&LAYER=OI.OrthoimageCoverage&STYLE=default&FORMAT=image/jpeg&TILEMATRIXSET=GoogleMapsCompatible",
    "fr": "https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0"
          "&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&FORMAT=image/jpeg&TILEMATRIXSET=PM_0_19",
}
LIMITS = {"es": (5, 0.03), "fr": (4, 0.05)}  # workers and seconds between starts


def bounds(index, source, z):
    """Cover the square terrain root, including the viewer's one-pixel margin."""
    projection = index["projection"]
    center = projection["center_lon_deg"]
    radius = -index["origin_x_m"] / projection["meters_per_deg_lon"]
    box = index["bounds_wgs84"]

    def x(lon):
        return (lon + 180) / 360 * 2**z

    def y(lat):
        return (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * 2**z

    return (
        math.floor(x(center - radius) - 1 / 256),
        math.floor(y(box["north"]) - 1 / 256),
        math.floor(x(center + radius) + 1 / 256),
        math.floor(y(42.66) if source == "fr" else y(box["south"]) + 1 / 256),
    )


def rows(index, source, max_zoom):
    for z in range(13, max_zoom + 1):
        west, north, east, south = bounds(index, source, z)
        for row in range(north, south + 1):
            yield z, row, range(west, east + 1)


def validate(data, path):
    try:
        with Image.open(io.BytesIO(data), formats=["JPEG"]) as image:
            if image.size != (256, 256):
                raise ValueError(f"Unexpected image size {image.size} in {path}")
            image.load()
    except (OSError, Image.DecompressionBombError) as error:
        raise ValueError(f"Invalid JPEG in {path}") from error


def write_complete(path, data):
    # An interrupted write must never look like an IGN France no-data marker.
    path.parent.mkdir(parents=True, exist_ok=True)
    file = tempfile.NamedTemporaryFile(dir=path.parent, delete=False)
    tmp = Path(file.name)
    try:
        with file:
            file.write(data)
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)


def read_tile(path, source):
    data = path.read_bytes()
    if data or source != "fr":
        validate(data, path)
    return data


def missing(index, source, cache, max_zoom):
    for z, row, columns in rows(index, source, max_zoom):
        for col in columns:
            path = cache / source / str(z) / f"{col}-{row}.jpg"
            try:
                read_tile(path, source)
            except (FileNotFoundError, ValueError):
                yield path, f"{URLS[source]}&TILEMATRIX={z}&TILEROW={row}&TILECOL={col}"


async def fetch_source(session, source, todo):
    import aiohttp

    workers, interval = LIMITS[source]
    gate = asyncio.Lock()
    clock = asyncio.get_running_loop().time
    next_start = 0
    count = 0

    async def worker():
        nonlocal next_start, count
        for path, url in todo:
            for attempt in range(6):
                # All workers for a provider share its rate limit and pauses.
                async with gate:
                    while next_start > clock():
                        await asyncio.sleep(next_start - clock())
                    next_start = clock() + interval
                try:
                    async with session.get(url) as response:
                        data = await response.read()
                        if response.status == 404 and source == "fr" and b"No data" in data:
                            data = b""
                        elif response.status == 200 and response.content_type == "image/jpeg":
                            validate(data, path)
                        else:
                            if response.status in (403, 429, 503):
                                retry = response.headers.get("Retry-After", "")
                                pause = max(30 * 2**attempt, int(retry) if retry.isdigit() else 0)
                                next_start = max(next_start, clock() + pause)
                            raise ValueError(f"HTTP {response.status} for {path}")
                    break
                except (aiohttp.ClientError, asyncio.TimeoutError, ValueError):
                    if attempt == 5:
                        raise
                    await asyncio.sleep(2**attempt)
            write_complete(path, data)
            count += 1
            if count % 500 == 0:
                print(f"{source} cached {count} tiles", flush=True)

    await asyncio.gather(*(worker() for _ in range(workers)))


async def fetch(index, cache, max_zoom):
    import aiohttp

    # Finish decoding the existing cache before opening any timed requests.
    jobs = {source: list(missing(index, source, cache, max_zoom)) for source in URLS}
    headers = {"User-Agent": "Herisson-Maladeta/1.0 (+https://pyrenees-3d.vercel.app/)"}
    async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=20), headers=headers) as session:
        await asyncio.gather(*(fetch_source(session, source, iter(todo)) for source, todo in jobs.items()))


def pack(index, cache, dest, max_zoom):
    entries = []
    for source in URLS:
        for z, row, columns in rows(index, source, max_zoom):
            folder = cache / source / str(z)
            tiles = [read_tile(folder / f"{col}-{row}.jpg", source) for col in columns]
            data = b"".join(tiles)
            digest = ""
            if data:
                digest = hashlib.sha256(data).hexdigest()
                path = dest / "publication" / digest / "assets/ortho" / source / str(z) / f"{row}.bin"
                write_complete(path, data)
            entry = dict(source=source, z=z, row=row, col=columns.start, sha256=digest,
                         sizes=[len(tile) for tile in tiles])
            entries.append(json.dumps(entry, separators=(",", ":")))
    encoded = "[\n" + ",\n".join(entries) + "\n]\n"
    write_complete(dest / "ortho-index.json", encoded.encode("ascii"))
    print(f"{len(entries)} rows indexed in {dest}")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("cache", type=Path, help="Local {es,fr}/{z}/{x}-{y}.jpg files")
    parser.add_argument("dest", type=Path, help="Output directory for publication/ and ortho-index.json")
    parser.add_argument("--index", type=Path, default=Path("data/tiles/maladeta/index.json"))
    parser.add_argument("--max-zoom", type=int, choices=range(13, 19), default=18)
    parser.add_argument("--fetch", action="store_true", help="Download missing or invalid tiles")
    args = parser.parse_args(argv)
    index = json.loads(args.index.read_text())
    if args.fetch:
        asyncio.run(fetch(index, args.cache, args.max_zoom))
    pack(index, args.cache, args.dest, args.max_zoom)


if __name__ == "__main__":
    main()
