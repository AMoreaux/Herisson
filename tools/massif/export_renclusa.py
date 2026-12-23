"""Export only the public Besurta to Renclusa pilot for the static viewer."""

import hashlib
import json
from pathlib import Path
import sys

import numpy as np

from server import DATA, local_tile


def pilot_keys():
    path = np.array(json.loads((DATA / "map.json").read_text())["paths"][0])
    keys = set()
    for a, b in zip(path, path[1:]):
        # Include the 10 m margins of the walking corridor, even at grid corners.
        for point in np.linspace(a, b, int(np.linalg.norm(b - a)) + 2):
            for dx in (-11, 11):
                for dz in (-11, 11):
                    x, z = np.rint((point + (dx, dz)) / 128).astype(int) * 128
                    keys.add((int(x), int(z)))
    return sorted(keys)


def export(out):
    out.mkdir(parents=True, exist_ok=False)
    manifest = []
    for x, z in pilot_keys():
        data = local_tile(x, z)
        if len(data) != 513 * 513 * 3:
            raise ValueError(f"Bad tile dimensions at {x},{z}")
        sources = np.frombuffer(data, np.uint8, offset=513 * 513 * 2) & 7
        if not np.all(np.isin(sources, [0, 1, 2, 4])) or not sources.any():
            raise ValueError(f"Missing or unexpected terrain at {x},{z}")
        name = f"{x}_{z}.bin"
        (out / name).write_bytes(data)
        manifest.append(f"{hashlib.sha256(data).hexdigest()}  {name}\n")
        print(name, np.unique(sources, return_counts=True), flush=True)
    (out / "tiles.txt").write_text("".join(manifest))


if __name__ == "__main__":
    export(Path(sys.argv[1]))
