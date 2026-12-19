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
def tile(level, i, j):
    path = TILES / str(level) / str(i) / f"{j}.u16"
    return struct.unpack("<" + "H" * GRID["samples"] ** 2, path.read_bytes())


def height(x, y):
    for level in range(GRID["max_level"], -1, -1):
        side = GRID["root_size_m"] / (1 << level)
        i, u = divmod(x - GRID["origin_x_m"], side)
        j, v = divmod(y - GRID["origin_y_m"], side)
        try:
            pixels = tile(level, int(i), int(j))
            break
        except FileNotFoundError:
            continue
    else:
        raise ValueError(f"No DEM tile at {x}, {y}")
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
    x, y = point
    east = height(x + 12.5, y) - height(x - 12.5, y)
    north = height(x, y + 12.5) - height(x, y - 12.5)
    slope = math.degrees(math.atan(math.hypot(east, north) / 25))
    return x, y, round(height(x, y), 1), round(slope, 1)


def steep_metres(path):
    """Check the directional Trail probe and any local switchback needed.
    Detours are a slope diagnostic, not new edges in the trail graph."""
    threshold = 2 * math.tan(math.radians(50))

    def leg(a, b):
        d = math.dist(a, b)
        if d == 0:
            return False
        dx, dy = (b[0]-a[0])/d, (b[1]-a[1])/d
        n = math.ceil(d)
        for i in range(n+1):
            x, y = a[0]+i*d*dx/n, a[1]+i*d*dy/n
            if abs(height(x+dx, y+dy)-height(x-dx, y-dy)) > threshold:
                return False
        return True

    def turn(x, y, dx, dy):
        gx = height(x+1, y)-height(x-1, y)
        gy = height(x, y+1)-height(x, y-1)
        norm = math.hypot(gx, gy)
        if norm == 0:
            return False
        for offset in (1, -1, 2, -2, 4, -4, 6, -6):
            via = x+dx/2+offset*gy/norm, y+dy/2-offset*gx/norm
            if leg((x, y), via) and leg(via, (x+dx, y+dy)):
                return True
        return False

    length = unresolved = 0.
    for p, q in zip(path, path[1:]):
        segment = math.dist(p[:2], q[:2])
        if segment == 0:
            continue
        dx = (q[0] - p[0]) / segment
        dy = (q[1] - p[1]) / segment
        for i in range(math.ceil(segment)):
            x, y = p[0] + i*dx, p[1] + i*dy
            rise = height(x+dx, y+dy) - height(x-dx, y-dy)
            if abs(rise) > threshold:
                d = min(1., segment-i)
                length += d
                if not turn(x, y, d*dx, d*dy):
                    unresolved += d
    return math.ceil(length), math.ceil(unresolved)


def approaches(ways, peaks):
    """Trace real connected ends of the GPS network. Never snap to a
    disconnected ridge, or link neighbouring trails at a visual crossing."""
    from collections import defaultdict
    from heapq import heappop, heappush

    graph = defaultdict(set)
    bins = defaultdict(list)
    for way in ways.values():
        if way["properties"]["highway"] == "via_ferrata":
            continue
        path = way["geometry"]["coordinates"]
        for a, b in zip(path, path[1:]):
            p, q = xy(a), xy(b)
            if p == q or any(abs(c) > 9980 for c in p + q):
                continue
            graph[p].add(q)
            graph[q].add(p)
            for x in range(math.floor(min(p[0], q[0])/50), math.floor(max(p[0], q[0])/50)+1):
                for y in range(math.floor(min(p[1], q[1])/50), math.floor(max(p[1], q[1])/50)+1):
                    bins[x, y].append((p, q))
    for peak in peaks:
        if peak["id"] in NAMED:
            continue
        x, y = xy(peak["geometry"]["coordinates"])
        queue = []
        # A trail can enter a stamp circle with both vertices outside.
        for i in (-1, 0, 1):
            for j in (-1, 0, 1):
                for a, b in bins[x//50+i, y//50+j]:
                    dx, dy = b[0]-a[0], b[1]-a[1]
                    t = min(1., max(0., ((x-a[0])*dx + (y-a[1])*dy)/(dx*dx + dy*dy)))
                    p = round(a[0]+t*dx, 2), round(a[1]+t*dy, 2)
                    if math.dist(p, (x, y)) <= 24.9:
                        for node in (a, b):
                            heappush(queue, (math.dist(node, p), node, p))
        parent = {}
        ends = []
        while queue:
            length, node, prev = heappop(queue)
            if node in parent:
                continue
            parent[node] = prev
            if length >= 900 or len(graph[node]) == 1:
                if length >= 80:
                    ends.append((height(*node), -length, node))
            if length < 900:
                for q in graph[node]:
                    if q not in parent:
                        heappush(queue, (length+math.dist(node, q), q, node))
        seen = set()
        for _, _, node in sorted(ends):
            line = [node]
            while node in parent and parent[node] != node:
                node = parent[node]
                line.append(node)
            if any(pt in seen for pt in line[:len(line)//2]):
                continue
            seen.update(line)
            yield peak, line


def relief():
    """50 m game grid. 8 bits of elevation in 20 m steps, 7 bits
    of slope, 1 bit of exposure. '00' marks missing relief."""
    rows = bytearray()
    for y in range(-9975, 10000, 50):
        for x in range(-9975, 10000, 50):
            try:
                east = height(x + 12.5, y) - height(x - 12.5, y)
                north = height(x, y + 12.5) - height(x, y - 12.5)
                slope = math.degrees(math.atan(math.hypot(east, north) / 25))
                rows.extend((round(height(x, y)/20), round(slope) | (128 if north < 0 else 0)))
            except (FileNotFoundError, ValueError):
                rows.extend((0, 0))
    if 0 in rows[::2]:
        raise ValueError("Incomplete DEM. Keep the existing game reference.")
    return rows


def profile(ring, routes):
    """Use the longest measured approach, else a continuous intersection
    through the contour. A narrow or re-entrant outline need not span
    its bounding rectangle. Never infer the rule from the area alone."""
    def spans(axis, v):
        crossings = sorted(a[1-axis] + (b[1-axis]-a[1-axis]) * (v-a[axis])/(b[axis]-a[axis])
                           for a, b in zip(ring, ring[1:]) if (a[axis] > v) != (b[axis] > v))
        return zip(crossings[::2], crossings[1::2])
    lengths = []
    points = []
    for axis in (0, 1):
        dim = [pt[axis] for pt in ring]
        for v in range(math.ceil(min(dim)), math.ceil(max(dim)), 10):
            for lo, hi in spans(axis, v):
                lengths.append(hi - lo)
                for u in range(math.ceil(lo), math.ceil(hi), 25):
                    points.append((u, v) if axis else (v, u))
    xs, ys = zip(*ring)
    bounds = min(xs), max(xs), min(ys), max(ys)
    def inside(x, y):
        return bounds[0] <= x <= bounds[1] and bounds[2] <= y <= bounds[3] and any(
            lo <= x < hi for lo, hi in spans(1, y))
    measured = []
    for line in routes:
        length = 0.
        for p, q in zip(line, line[1:]):
            x, y = p[:2]
            dx, dy = q[0]-x, q[1]-y
            n = math.ceil(math.hypot(dx, dy))
            length += sum(inside(x+dx*i/n, y+dy*i/n) for i in range(1, n+1)) * math.hypot(dx, dy)/max(n, 1)
        measured.append(length)
    probes = [sample(pt) for pt in points]
    slope = max(p[3] for p in probes)
    z = round(sum(p[2] for p in probes)/len(probes))
    north = sum(height(x, y+12.5) < height(x, y-12.5) for x, y in points) > len(points)/2
    return {"span": round(max(measured) or max(lengths), 2), "mapped": max(measured) > 0,
            "slope": slope, "alt": z, "north": north}


NAMED = (4252339778, 623866300)



def sql_profiles(data):
    migration = ROOT / "supabase/migrations/20261219125500_adventure_passages.sql"
    rows = []
    for key, (ring,) in data["glaciers"].items():
        config = data["profiles"][key]
        vertices = ",".join(f"({x},{y})" for x, y in ring)
        snow_alt = config["alt"] + (120 if config["north"] else 0)
        rows.append(f"({key},'{vertices}',{config['span']},{snow_alt})")
    begin, end = "-- BEGIN GENERATED\n", "-- END GENERATED\n"
    before, body = migration.read_text().split(begin)
    _, after = body.split(end)
    migration.write_text(before + begin + ",\n".join(rows) + ";\n" + end + after)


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
    names = {p["id"]: p["properties"]["name_local"] for p in peaks}
    ice = {k: v for k, v in areas.items() if v["properties"]["kind"] == "glacier"}
    assert all(v["geometry"]["type"] == "Polygon" and len(v["geometry"]["coordinates"]) == 1
               for v in ice.values()), "Update the SQL generator to handle polygons with holes"
    intro = lines[177364003][7:-1] + lines[175572128][:-1] + lines[177363999][:2]
    first_walk = [xy(q) for q in intro]
    assert steep_metres(first_walk) == (0, 0), "Introductory path exceeds the slope limit"
    out = {
        "intro": first_walk,
        "glaciers": {k: [[xy(pt) for pt in ring] for ring in v["geometry"]["coordinates"]]
                     for k, v in ice.items()},
        "ice_names": {k: v["properties"].get("name", "Glacier sans nom") for k, v in ice.items()},
        "summits": [xy(summits[k]) for k in NAMED],
        "peaks": {k: xy(pt) for k, pt in summits.items()},
        "names": names,
        "routes": {name: [sample(xy(pt)) for pt in path] for name, path in routes.items()},
        "targets": {name: NAMED[int(name == "Rimaya")] for name in routes},
    }
    out["profiles"] = {k: profile(rings[0], out["routes"].values()) for k, rings in out["glaciers"].items()}
    for peak, line in approaches(ways, peaks):
        osm = peak["id"]
        key = str(osm) + "/" + str(1 + list(out["targets"].values()).count(osm))
        out["routes"][key] = [sample(pt) for pt in line]
        out["targets"][key] = osm
    probes = {name: steep_metres(path) for name, path in out["routes"].items()}
    out["steep_m"] = {k: v[0] for k, v in probes.items()}
    out["unresolved_m"] = {k: v[1] for k, v in probes.items()}
    grid = relief()
    (HERE / "massif.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n")
    (HERE / "relief.bin").write_bytes(grid)
    sql_profiles(out)
    print(len(out["glaciers"]), "glaciers", len(out["routes"]), "approaches",
          len(set(out["targets"].values())), "peaks", sum(x > 0 for x in out["steep_m"].values()), "steep sections")


if __name__ == "__main__":
    main()
