"""Rebuild the game's alpine corridors from this checkout's OSM and DEM tiles."""

import functools
import json
import math
import struct
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = next(parent for parent in HERE.parents if (parent / "crates").is_dir())
ASSETS = ROOT / "crates/pyren3d-viewer/assets"
TILES = ROOT / "data/tiles/maladeta"
GRID = json.loads((TILES / "index.json").read_text())
PROJ = GRID["projection"]


def features(source):
    data = json.loads(source.read_text())
    return {f["properties"]["osm_id"]: f for f in data["features"]}


def xy(point):
    lon, lat = point
    return (round((lon - PROJ["center_lon_deg"]) * PROJ["meters_per_deg_lon"], 2),
            round((lat - PROJ["center_lat_deg"]) * PROJ["meters_per_deg_lat"], 2))


@functools.lru_cache(maxsize=256)
def tile(i, j):
    path = TILES / str(GRID["max_level"]) / str(i) / f"{j}.u16"
    return struct.unpack("<" + "H" * GRID["samples"] ** 2, path.read_bytes())


def height(x, y):
    side = GRID["root_size_m"] / (1 << GRID["max_level"])
    i, u = divmod(x - GRID["origin_x_m"], side)
    j, v = divmod(y - GRID["origin_y_m"], side)
    pixels = tile(int(i), int(j))
    col, dx = divmod(u / side * GRID["segments"], 1.)
    row, dy = divmod((side - v) / side * GRID["segments"], 1.)
    z = 0.
    for a, fx in enumerate([1 - dx, dx]):
        for b, fy in enumerate([1 - dy, dy]):
            if fx * fy:
                value = pixels[(int(row) + b) * GRID["samples"] + int(col) + a]
                if value == GRID["nodata"]:
                    raise ValueError(f"No DEM height at {x}, {y}")
                z += value * fx * fy / 10
    return z


def sample(point):
    x, y = xy(point)
    east = height(x + 12.5, y) - height(x - 12.5, y)
    north = height(x, y + 12.5) - height(x, y - 12.5)
    slope = math.degrees(math.atan(math.hypot(east, north) / 25))
    return x, y, round(height(x, y), 1), round(slope, 1)


def steep_metres(path):
    """Replicate the 1 m Trail slope probe along OSM, not across the whole hillside."""
    length = 0.
    for p, q in zip(path, path[1:]):
        segment = math.dist(p[:2], q[:2])
        if segment == 0:
            continue
        dx = (q[0] - p[0]) / segment
        dy = (q[1] - p[1]) / segment
        for i in range(math.ceil(segment)):
            x, y = p[0] + i * dx, p[1] + i * dy
            rise = height(x + dx, y + dy) - height(x - dx, y - dy)
            if abs(math.degrees(math.atan(rise / 2))) > 50:
                length += min(1., segment - i)
    return math.ceil(length)


def main():
    ways = features(ASSETS / "trails.geojson")
    areas = features(ASSETS / "osm-areas.geojson")
    peaks = json.loads((ROOT / "data/peaks.geojson").read_text())["features"]
    summits = {p["id"]: p["geometry"]["coordinates"] for p in peaks}
    lines = {k: v["geometry"]["coordinates"] for k, v in ways.items()}
    # Split exactly at shared OSM vertices, so an entrance is never
    # connected to a different itinerary by an invented segment.
    common = lines[1498147180]
    junction = common.index(lines[404059983][0])
    salterillo = lines[404059983].index(lines[695926553][-1])
    north = list(reversed(lines[404059983])) + common[junction + 1:]
    final = lines[451568261][1:] + lines[314843271][1:]
    routes = {
        "Portillón Superior": lines[1498147179][:-1] + north + final,
        "Ibón del Salterillo": lines[297087754][:-1] + lines[695926553][:-1]
            + north[-(len(common) - junction + salterillo):] + final,
        "Coronas": lines[695774769][-15:-1] + common + final,
        "Rimaya": lines[695974922][:-1] + lines[1530346529][:-1] + lines[1530346528],
    }
    out = {
        "glaciers": {k: [[xy(pt) for pt in ring] for ring in areas[k]["geometry"]["coordinates"]]
                     for k in [49571192, 231864676]},
        "summits": [xy(summits[k]) for k in [4252339778, 623866300]],
        "routes": {name: [sample(pt) for pt in path] for name, path in routes.items()},
    }
    out["steep_m"] = {name: steep_metres(path) for name, path in out["routes"].items()}
    (HERE / "massif.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n")
    for name, points in out["routes"].items():
        print(name, "m", round(sum(math.dist(p[:2], q[:2]) for p, q in zip(points, points[1:]))),
              "z", min(p[2] for p in points), max(p[2] for p in points), "max slope", max(p[3] for p in points),
              "steep along path (m)", out["steep_m"][name])


if __name__ == "__main__":
    main()
