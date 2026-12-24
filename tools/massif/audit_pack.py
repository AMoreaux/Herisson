"""Verify every compressed window and sample actual coverage on the map."""

import argparse
import hashlib
import json
import struct
import zlib
from pathlib import Path

import numpy as np

from export_massif import HALF, STEP, keys


def audit(folder):
    digest = hashlib.sha256()
    counts = np.zeros(6, dtype=np.int64)
    sizes = [[], []]
    missing = []
    south = {}
    east = {}
    seams = 0
    overlap = 4 * HALF + 1 - 2 * STEP

    def signature(plane):
        return hashlib.sha256(plane.tobytes()).digest()

    for x, z in keys():
        for j, ext in enumerate(["h", "m"]):
            payload = (folder / f"{x}_{z}.{ext}").read_bytes()
            digest.update(payload)
            sizes[j].append(len(payload))
            raw = zlib.decompress(payload)
            step = j + 1
            if raw[:13] != struct.pack("<4siiB", b"HLD1", x, z, step):
                raise ValueError(f"Incorrect header at {x},{z}")
            side = 4 * HALF // step + 1
            planes = np.frombuffer(raw, "u1", offset=13).reshape(2, side, side)
            if j == 0:
                hi = planes
            elif not np.array_equal(planes, hi[:, ::2, ::2]):
                raise ValueError(f"Mobile grid mismatch at {x},{z}")
        # Rows are ordered west to east, then north to south.
        if (x, z) in east:
            if east.pop((x, z)) != signature(hi[:, :, :overlap]):
                raise ValueError(f"West seam mismatch at {x},{z}")
            seams += 1
        if x in south:
            if south[x] != signature(hi[:, :overlap, :]):
                raise ValueError(f"North seam mismatch at {x},{z}")
            seams += 1
        south[x] = signature(hi[:, -overlap:, :])
        east[x + STEP, z] = signature(hi[:, :, -overlap:])
        # Sample only the unique 256 m core at 8 m intervals, not overlap.
        ticks = np.arange(-124, 128, 8)
        row = 2 * (ticks[np.abs(ticks + z) < 9998] + HALF)
        col = 2 * (ticks[np.abs(ticks + x) < 9430] + HALF)
        mask = hi[1][np.ix_(row, col)] & 7
        counts += np.bincount(mask.ravel(), minlength=6)
        if mask.size and not mask.any():
            missing.append((x, z))
    manifest = json.loads((folder / "index.json").read_text())
    if manifest != {"version": digest.hexdigest(), "tiles": len(keys())}:
        raise ValueError("Invalid pack digest or count")
    for name, group in zip(["Desktop", "Mobile"], sizes):
        print(
            name, sum(group), "bytes, P50/P95/max", np.percentile(group, [50, 95, 100])
        )
    print(
        "Sources",
        counts.tolist(),
        "of",
        counts.sum(),
        "measured",
        100 * (1 - counts[0] / counts.sum()),
    )
    print("Matching seams", seams)
    print("Empty cores", len(missing), missing[:12])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    audit(parser.parse_args().folder)
