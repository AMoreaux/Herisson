#!/usr/bin/env python3
"""Build the flowing water layer from the same OSM XML tiles as osm-areas.
Usage: python3 tools/extract_waterways.py osmmap/ > crates/pyren3d-viewer/assets/waterways.json
"""
import json
import sys
import xml.etree.ElementTree as ET
from pathlib import Path


def inside(point, margin=0):
    x, y = point
    return .50 - margin <= x <= .73 + margin and 42.57 - margin <= y <= 42.75 + margin


def extract(folder):
    nodes, ways, falls = {}, {}, {}
    for path in sorted(folder.glob("*.osm")):
        for el in ET.parse(path).getroot():
            key = int(el.get("id", "0"))
            if el.tag == "node":
                nodes[key] = (round(float(el.get("lon")), 6), round(float(el.get("lat")), 6))
                if el.find("tag[@k='waterway'][@v='waterfall']") is not None:
                    falls[key] = el.find("tag[@k='name']")
            if el.tag != "way":
                continue
            tags = {t.get("k"): t.get("v") for t in el.findall("tag")}
            kind = tags.get("waterway")
            if kind not in ("river", "stream") or tags.get("tunnel", "no") != "no":
                continue
            if tags.get("covered") == "yes" or tags.get("area") == "yes":
                continue
            # Metres, illustrative where OSM has no measured width.
            default = 6 if kind == "river" else 1.2 if tags.get("intermittent") == "yes" else 2.2
            try:
                width = max(.5, min(25, float(tags.get("width", default))))
            except ValueError:
                width = default
            ways[key] = (width, [int(n.get("ref")) for n in el.findall("nd")])

    lines, used = [], set()
    for key, (width, refs) in sorted(ways.items()):
        chunk = []
        # Keep direction and split at missing nodes or exits, never link across a gap.
        for ref in refs + [None]:
            if ref in nodes and inside(nodes[ref], .002):
                chunk.append(ref)
            else:
                if len(chunk) >= 2 and any(inside(nodes[n]) for n in chunk):
                    lines.append(dict(id=key, width=width, points=[nodes[n] for n in chunk]))
                    used.update(chunk)
                chunk = []
    waterfalls = [dict(id=k, name=t.get("v") if t is not None else None, point=nodes[k])
                  for k, t in sorted(falls.items()) if k in used and inside(nodes[k])]
    if not lines or not waterfalls:
        raise ValueError("Check OSM tile coverage")
    return dict(attribution="© OpenStreetMap contributors, ODbL 1.0, https://www.openstreetmap.org/copyright",
                lines=lines, falls=waterfalls)


if __name__ == "__main__":
    print(json.dumps(extract(Path(sys.argv[1])), ensure_ascii=False, separators=(",", ":")))
