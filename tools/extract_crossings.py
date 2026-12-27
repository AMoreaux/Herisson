#!/usr/bin/env python3
"""Build walkable Maladeta bridge decks and dam crests from OSM map XML and surveyed spans.

Use the 20 tiles described in docs/vegetation.md and the matching local
trails and road extracts. From the repository root, run

    python3 tools/extract_crossings.py osmmap/ > crates/pyren3d-viewer/assets/crossings.json

© OpenStreetMap contributors, ODbL 1.0, https://www.openstreetmap.org/copyright
Additional spans adapted from IGN France BD TOPO (Licence Ouverte 2.0),
ICGC Referencial Topogràfic Territorial (CC BY 4.0) and IGR-HY 2019
(CC BY 4.0 scne.es), see docs/massif.md.
Widths (metres) and materials are illustrative where unspecified. This is
game geometry, not a record of real-world access or structural dimensions.
"""
import json
import math
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

ASSETS = Path(__file__).resolve().parents[1] / "crates/pyren3d-viewer/assets"
FOOT = {"path", "footway", "steps", "bridleway", "pedestrian", "cycleway"}
ROAD_WIDTH = {"primary": 7, "secondary": 6, "tertiary": 5.5, "unclassified": 4.5,
              "residential": 4.5, "living_street": 4, "service": 3.5, "track": 3}
# The two sidewalks lie on the same OSM bridge outline (1087198465) as
# the A-139 in Benasque. A single wide deck covers all three paths.
SIDEWALKS = {975487903, 1087198457}
# Widths estimated from outlines, including the two other pedestrian spans
# in Benasque. Dam widths describe the crest, not the footprint at the base.
WIDTH = {37977878: 11, 1087221371: 3.5, 254913375: 5.5,
         218167116: 4.5, 219680874: 4, 283115854: 7, 326817188: 5}
# Reviewed map anchors for the six dams mapped as polygons. Most crests
# follow a footway (Paso Nuevo, Portillon) or share a side of the lake
# with a hiking route (Honorine, Lac Charles). For the two remaining
# arches, pairs of nodes delimit the upstream and downstream faces.
CREST_PATHS = {218167116: 1323401914, 326817188: 147919222}
CREST_EDGES = {177014050: (1355485703, 1843866759), 177704442: (4014779110, 1915399987)}
CREST_FACES = {283115854: (255395457, 255395460, 9206375545, 9206375532),  # Llauset
               219680874: (2288200331, 2288200329, 2288200342, 2288200355)}


def game_paths():
    paths = {}
    for filename in ("trails.geojson", "osm-areas.geojson"):
        for feature in json.loads((ASSETS / filename).read_text())["features"]:
            if feature["geometry"]["type"] == "LineString":
                paths[feature["properties"]["osm_id"]] = feature["geometry"]["coordinates"]
    return paths


def classify(tags):
    if tags.get("waterway") == "dam" or tags.get("man_made") == "dam":
        return "dam"
    # man_made=bridge outlines describe the same spans as the crossing ways.
    if tags.get("bridge", "no") == "no" or tags.get("area") == "yes":
        return None
    if tags.get("foot", tags.get("access")) in {"private", "no", "use_sidepath"}:
        return None
    if tags.get("highway") in FOOT or tags.get("highway") in ROAD_WIDTH:
        return "bridge"


def dimensions(key, kind, tags):
    foot = tags.get("highway") in FOOT
    default = 3 if kind == "dam" else ROAD_WIDTH.get(tags.get("highway"), 2.2)
    try:
        width = float(tags.get("width", WIDTH.get(key, default)))
    except ValueError:
        width = default
    if not math.isfinite(width) or width <= 0:
        width = default
    width = max(3.0 if kind == "dam" else 2.2, width)
    surface = tags.get("bridge:material", tags.get("material", tags.get("surface")))
    material = {"wood": "wood", "metal": "metal", "steel": "metal", "stone": "stone",
                "cobblestone": "stone", "concrete": "concrete", "asphalt": "concrete"}.get(surface)
    if not material:
        if key in CREST_EDGES:
            material = "stone"
        elif tags.get("bridge:structure") == "simple-suspension":
            material = "metal"
        else:
            material = "wood" if foot and kind == "bridge" else "concrete"
    return width, material


def samples(line, count):
    """Sample each face of a curved wall at matching fractions of arc length."""
    totals = [0.0]
    for (x, y), (u, v) in zip(line, line[1:]):
        totals.append(totals[-1] + math.hypot((u - x) * 82000, (v - y) * 111100))
    i = 0
    for step in range(count):
        distance = totals[-1] * (step / (count - 1))
        while totals[i + 1] < distance:
            i += 1
        t = (distance - totals[i]) / (totals[i + 1] - totals[i])
        yield [a + (b - a) * t for a, b in zip(line[i], line[i + 1])]


def crest(key, refs, nodes, paths):
    if refs[0] != refs[-1]:
        return [nodes[n] for n in refs]
    if key in CREST_PATHS:
        return paths[CREST_PATHS[key]]
    anchors = CREST_EDGES.get(key) or CREST_FACES.get(key)
    if not anchors:
        raise ValueError(f"Review the crest of new OSM dam polygon {key}")
    ring = refs[:-1]
    i = ring.index(anchors[0])
    ring = ring[i:] + ring[:i]
    front = [nodes[n] for n in ring[:ring.index(anchors[1]) + 1]]
    if key in CREST_EDGES:
        # Match the trail precision and keep the separate suspended deck
        # above Honorine's spillway exactly on the same centre line.
        return [[round(x, 5) for x in point] for point in front]
    c, d = anchors[2:]
    back = [nodes[n] for n in ring[ring.index(c):ring.index(d) + 1]][::-1]
    count = max(len(front), len(back))
    return [[round((x + y) / 2, 7) for x, y in zip(p, q)]
            for p, q in zip(samples(front, count), samples(back, count))]


# The game has the approach ways but OSM lacks separate bridge ways here.
# Reviewed anchors from BD TOPO construction_lineaire (CONSLINE suffix)
# and ICGC RTT. The anchors follow the game paths, including their bends.
# The lakeside boardwalk is independent of the trail 30 m away.
# Reference, game way, width, material, start, end.
IGN = [
    (73081660, 398306623, 3, "concrete", [0.6541601, 42.7191342], [0.6540504, 42.719127]),
    (73081656, 226128161, 2.2, "wood", [0.568473, 42.7203576], [0.5685583, 42.7203068]),
    (73081579, 579194387, 5.5, "concrete", [0.5810413, 42.7486604], [0.5811922, 42.7486357]),
    (353550480, 219435397, 4.5, "concrete", [0.6154683, 42.7403854], [0.6155593, 42.7403348]),
    (353550481, 226128161, 2.2, "wood", [0.5694304, 42.7200523], [0.5695104, 42.7200385]),
    (353979504, 237490426, 2.2, "wood", [0.6242611, 42.726718], [0.6242765, 42.7267908]),
    (354039968, 398304448, 3.5, "concrete", [0.5544924, 42.7346866], [0.5544469, 42.7346494]),
    (2245016018, 237490427, 2.2, "wood", [0.6254797, 42.7264131], [0.6254812, 42.7265149]),
]
ICGC = [
    (299468, 710998553, 4.5, "concrete", [0.7128358, 42.7051816], [0.7128949, 42.7052434]),
    (10414, None, 2.2, "wood", [0.68864889, 42.71368104], [0.68864244, 42.71351918]),
]


def path_position(line, anchor):
    """Fractional index along the bundled game path. Fail if the path moved."""
    def measure(i):
        a, b = line[i:i + 2]
        dx, dy = (b[0] - a[0]) * 82000, (b[1] - a[1]) * 111100
        x, y = (anchor[0] - a[0]) * 82000, (anchor[1] - a[1]) * 111100
        t = (x * dx + y * dy) / (dx * dx + dy * dy) if dx or dy else 0
        t = max(0, min(1, t))
        return math.hypot(x - t * dx, y - t * dy), i + t

    distance, position = min(map(measure, range(len(line) - 1)))
    if distance > 0.1:
        raise ValueError(f"Review bridge anchor {anchor}, path moved")
    return position


def surveyed_bridges(paths):
    # Reserve separate ID ranges for the same numeric keys in different sources.
    for source, base, spans in (("IGN", 10_000_000_000, IGN), ("ICGC", 20_000_000_000, ICGC)):
        for ref, way, width, material, a, b in spans:
            points = [a, b]
            if way is not None:
                line = paths[way]
                start, end = path_position(line, a), path_position(line, b)
                if start >= end:
                    raise ValueError(f"Review direction of path {way}")
                points = [a, *line[math.floor(start) + 1:math.ceil(end)], b]
            yield dict(id=base + ref, kind="bridge", points=points, width=width,
                       material=material, source=source, ref=ref, path=way)


def extract(folder):
    nodes, ways = {}, {}
    for tile in sorted(folder.glob("*.osm")):
        root = ET.parse(tile).getroot()
        for node in root.iterfind("node"):
            nodes[int(node.get("id"))] = [float(node.get(k)) for k in ("lon", "lat")]
        for way in root.iterfind("way"):
            tags = {t.get("k"): t.get("v") for t in way.iterfind("tag")}
            kind = classify(tags)
            if kind:
                ways[int(way.get("id"))] = kind, tags, [int(n.get("ref")) for n in way.iterfind("nd")]

    paths = game_paths()
    result = {}
    for key, (kind, tags, refs) in sorted(ways.items()):
        if not any(.50 <= nodes[n][0] <= .73 and 42.57 <= nodes[n][1] <= 42.75 for n in refs):
            continue
        if kind == "dam":
            points = crest(key, refs, nodes, paths)
        else:
            # Use the same simplified geometry as the game when available.
            points = paths.get(key) or [nodes[n] for n in refs]
        if len(points) < 2 or points[0] == points[-1]:
            raise ValueError(f"Invalid centre line for OSM way {key}")
        width, material = dimensions(key, kind, tags)
        item = dict(id=key, kind=kind, points=points, width=width, material=material)
        name = tags.get("bridge:name") or tags.get("name")
        if name:
            item["name"] = name
        result[key] = item

    if 37977878 in result:
        for key in SIDEWALKS:
            result.pop(key, None)
    # A single bent path split into two OSM ways. Leave the unrelated
    # three-way junction near San Jaime as three connected branches.
    if 1583160945 in result and 1583160946 in result:
        first = result[1583160945]["points"]
        second = result.pop(1583160946)["points"]
        if first[-1] != second[0]:
            raise ValueError("Check the two spans of bridge 1583160945")
        result[1583160945]["points"] = first + second[1:]
    if not result:
        raise ValueError("No crossing ways found, check the OSM map tiles")
    return list(result.values())


if __name__ == "__main__":
    items = extract(Path(sys.argv[1]))
    items.extend(surveyed_bridges(game_paths()))
    print("[\n" + ",\n".join(json.dumps(item, ensure_ascii=False, separators=(",", ":"))
                             for item in items) + "\n]")
