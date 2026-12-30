#!/usr/bin/env python3
"""Pack every repaired MDT05 tile for Adventure, without resampling.

Run from the root of a checkout containing the full Maladeta tileset.
The offsets index independent rANS streams, ordered south to north then
west to east. Keep the 65th row and column for the exact tile diagonals.
"""

import json
from pathlib import Path
import struct

import numpy as np

from relief_nord import north

TILES = Path("data/tiles/maladeta")
OUTPUT = Path("crates/pyren3d-terrain/src/ridges.bin")
COLS, ROWS = 64, 64
SIDE = 65


# Byte-aligned range asymmetric numeral system. One frequency table per
# roughness class, shared across the massif. The decoder only needs the
# chosen table and the compressed bytes of the requested tile.
SCALE = 4096
LOW = 1 << 23
ESCAPE = 127
CLASSES = 8


def residuals(raw):
    grid = np.frombuffer(raw, dtype="<u2").reshape(SIDE, SIDE).astype(np.int32)
    if np.any(grid == 65535):
        raise ValueError("Missing height in the permanent grid")
    # Extrapolate the slope along the edges. Use the other three corners
    # initially, then a 3x3 predictor that also preserves planar gradients.
    pred = np.zeros_like(grid)
    pred[0, 1:] = grid[0, :-1]
    pred[1:, 0] = grid[:-1, 0]
    pred[0, 2:] += np.diff(grid[0, :-1])
    pred[2:, 0] += np.diff(grid[:-1, 0])
    pred[1:, 1:] = grid[1:, :-1] + grid[:-1, 1:] - grid[:-1, :-1]
    pred[2:, 2:] = (
        9 * (grid[2:, 1:-1] + grid[1:-1, 2:]) - 7 * grid[1:-1, 1:-1]
        - 2 * (grid[2:, :-2] + grid[:-2, 2:]) + grid[:-2, :-2] + 4
    ) >> 3
    diff = grid - pred
    symbols = np.minimum((diff << 1) ^ (diff >> 31), ESCAPE).astype(np.uint8)
    group = min(CLASSES - 1, int(np.abs(diff[1:, 1:]).mean() * 1.5))
    return group, symbols.tobytes(), grid[symbols == ESCAPE].astype("<u2").tobytes()


def table(counts):
    # All symbols have a non-zero frequency. Assign remaining slots to
    # the largest fractional remainders with a deterministic tie break.
    total = max(1, int(counts.sum()))
    slots = counts * (SCALE - len(counts))
    freq = 1 + slots // total
    left = int(SCALE - freq.sum())
    if not counts.any():
        freq[0] += left
    else:
        freq[np.argsort(-(slots % total), kind="stable")[:left]] += 1
    assert freq.sum() == SCALE
    return freq


def encode(group, symbols, literals, freq):
    starts = (freq.cumsum() - freq).tolist()
    freq = freq.tolist()
    state = LOW
    stream = bytearray()
    for symbol in reversed(symbols):
        f = freq[symbol]
        while state >= ((LOW // SCALE) << 8) * f:
            stream.append(state & 255)
            state >>= 8
        state = (state // f) * SCALE + state % f + starts[symbol]
    # The first sample and the rare large residuals store exact u16s.
    return struct.pack("<BIH", group, state, len(literals)) + literals + stream[::-1]


def build():
    index = json.loads((TILES / "index.json").read_text())
    extent = next(l for l in index["detail"]["levels"] if l["level"] == 6)
    if (index["segments"] != 64 or index["max_level"] != 6
            or abs(index["root_size_m"] - 19995.500726961665) > 1e-6
            or index["projection"]["center_lon_deg"] != 0.615
            or index["projection"]["center_lat_deg"] != 42.66
            or (extent["x_min"], extent["x_max"], extent["y_min"], extent["y_max"])
            != (0, COLS - 1, 0, 51)):
        raise ValueError("Unexpected Maladeta grid")
    extension = north(index, TILES)
    counts = np.zeros((CLASSES, ESCAPE + 1), dtype=np.int64)
    tiles = []
    for y in range(ROWS):
        for x in range(COLS):
            if y >= 49:
                r, c = (63-y)*64, x*64
                raw = extension[r:r+65, c:c+65].tobytes()
            else:
                raw = (TILES / "6" / str(x) / f"{y}.u16").read_bytes()
            group, symbols, literals = residuals(raw)
            counts[group] += np.bincount(np.frombuffer(symbols, dtype=np.uint8), minlength=ESCAPE + 1)
            tiles.append((group, symbols, literals))

    tables = [table(hist) for hist in counts]
    data = bytearray(4 * (COLS * ROWS + 1))
    data.extend(np.asarray(tables, dtype="<u2").tobytes())
    for i, (group, symbols, literals) in enumerate(tiles):
        struct.pack_into("<I", data, 4 * i, len(data))
        data.extend(encode(group, symbols, literals, tables[group]))
    struct.pack_into("<I", data, 4 * COLS * ROWS, len(data))
    return data


if __name__ == "__main__":
    result = build()
    OUTPUT.write_bytes(result)
    print(f"{OUTPUT} · {COLS * ROWS} tiles · {len(result)} bytes")
