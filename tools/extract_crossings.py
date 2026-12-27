#!/usr/bin/env python3
"""Build walkable Maladeta bridge decks and dam crests from OSM map XML.

Use the 20 tiles described in docs/vegetation.md and the matching local
trails and road extracts. From the repository root, run

    python3 tools/extract_crossings.py osmmap/ > crates/pyren3d-viewer/assets/crossings.json

© OpenStreetMap contributors, ODbL 1.0, https://www.openstreetmap.org/copyright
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
    print("[\n" + ",\n".join(json.dumps(item, ensure_ascii=False, separators=(",", ":"))
                             for item in items) + "\n]")
