"""Reproduce the server's seasonal snow threshold from the embedded game grid."""
from collections import defaultdict
import json
from pathlib import Path
import sys
import textwrap

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "crates/pyren3d-terrain/src/sortie/sim/aventure/journey/conditions"
SQL = ROOT / "supabase/migrations/20261224120000_adventure_local_ice.sql"


def grid():
    relief = (DATA / "relief.bin").read_bytes()
    groups = defaultdict(set)
    for rings in json.loads((DATA / "massif.json").read_text())["glaciers"].values():
        xs, ys = zip(*rings[0])
        for x in range(int((min(xs)+10000)//50), int((max(xs)+10000)//50)+1):
            for y in range(int((min(ys)+10000)//50), int((max(ys)+10000)//50)+1):
                cell = 400*y + x
                altitude, terrain = relief[2*cell:2*cell+2]
                groups[20*altitude + (120 if terrain & 128 else 0)].add(cell)
    for height, cells in sorted(groups.items()):
        entries = textwrap.fill(", ".join(map(str, sorted(cells))), width=100)
        yield f"insert into adventure_private.ice_relief select unnest(array[\n{entries}]), {height};\n"


if __name__ == "__main__":
    original = SQL.read_text()
    prefix, rest = original.split("-- BEGIN GRID\n")
    _, suffix = rest.split("-- END GRID\n")
    generated = prefix + "-- BEGIN GRID\n" + "".join(grid()) + "-- END GRID\n" + suffix
    if sys.argv[1:] == ["--write"]:
        SQL.write_text(generated)
    elif generated != original:
        raise SystemExit("Glacier grid differs from the embedded terrain")
