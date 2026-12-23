"""Pack only verified public HLD1 grids into independently addressable rows."""

import argparse
import hashlib
import json
from pathlib import Path


def pack(source, destination):
    manifest = json.loads((source / "index.json").read_text())
    destination.mkdir(parents=True, exist_ok=False)
    digest = hashlib.sha256()
    rows = []
    for z in range(-39, 40):
        row = []
        with (destination / f"row-{z + 39}.bin").open("xb") as out:
            for x in range(-37, 38):
                for ext in ["h", "m"]:
                    path = source / f"{x * 256}_{z * 256}.{ext}"
                    data = path.read_bytes()
                    digest.update(data)
                    row.append([len(data), hashlib.sha256(data).hexdigest()])
                    out.write(data)
        rows.append(row)
    if manifest != {"version": digest.hexdigest(), "tiles": 5925}:
        raise ValueError("Unexpected LiDAR pack version or window count")
    with (destination / "lidar-index.json").open("x") as out:
        json.dump(
            {"version": manifest["version"], "rows": rows}, out, separators=(",", ":")
        )
        out.write("\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    pack(args.source, args.destination)
