"""Offline regression checks for the Maladeta OSM crossing layer."""
import json
import tempfile
import unittest
from pathlib import Path

import extract_crossings as osm
from extract_osm_areas import point_in_ring


class Extraction(unittest.TestCase):
    def test_only_walkable_bridges_and_dams(self):
        for tags in ({"bridge": "no", "highway": "track"},
                     {"bridge": "yes", "highway": "path", "foot": "no"},
                     {"bridge": "yes", "highway": "service", "access": "private"},
                     {"bridge": "yes", "railway": "rail"},
                     {"man_made": "bridge"}, {"waterway": "weir"}):
            self.assertIsNone(osm.classify(tags))
        self.assertEqual(osm.classify({"waterway": "dam"}), "dam")
        self.assertEqual(osm.classify({"bridge": "boardwalk", "highway": "footway",
                                       "access": "no", "foot": "permissive"}), "bridge")

    def test_overlapping_tiles_share_nodes_and_emit_one_span(self):
        with tempfile.TemporaryDirectory() as folder:
            tile = '<way id="1"><nd ref="7"/><nd ref="8"/><tag k="bridge" v="yes"/>' \
                   '<tag k="highway" v="path"/><tag k="surface" v="wood"/>' \
                   '<tag k="width" v="1"/></way>'
            for n, lon in ((7, .61), (8, .6101)):
                (Path(folder) / f"{n}.osm").write_text(
                    f'<osm><node id="{n}" lon="{lon}" lat="42.7"/>{tile}</osm>')
            self.assertEqual(osm.extract(Path(folder)), [
                dict(id=1, kind="bridge", points=[[.61, 42.7], [.6101, 42.7]],
                     width=2.2, material="wood")
            ])

    def test_curved_dam_uses_both_faces_instead_of_tracing_the_perimeter(self):
        key = 283115854
        a, b, c, d = osm.CREST_FACES[key]
        nodes = {a: [0, 0], 1: [1, 1], b: [2, 0], c: [2, 2], d: [0, 2]}
        self.assertEqual(osm.crest(key, [b, c, d, a, 1, b], nodes, {}),
                         [[0, 1], [1, 1.5], [2, 1]])
        with self.assertRaisesRegex(ValueError, "Review the crest"):
            osm.crest(1, [a, b, c, d, a], nodes, {})


class BundledCrossings(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.items = json.loads((osm.ASSETS / "crossings.json").read_text())
        cls.by_id = {item["id"]: item for item in cls.items}
        cls.paths = osm.game_paths()

    def test_coverage_and_playable_widths(self):
        self.assertEqual(len(self.items), len(self.by_id))
        self.assertEqual(sum(it["kind"] == "dam" for it in self.items), 10)
        self.assertEqual(sum(it["kind"] == "bridge" for it in self.items), 148)
        for item in self.items:
            with self.subTest(way=item["id"]):
                self.assertGreaterEqual(item["width"], {"bridge": 2.2, "dam": 3}[item["kind"]])
                self.assertIn(item["material"], {"wood", "metal", "concrete", "stone"})
                line = item["points"]
                self.assertGreaterEqual(len(line), 2)
                self.assertEqual(len(set(map(tuple, line))), len(line))
                if item["kind"] == "bridge":
                    path = self.paths[item["id"]]
                    if item["id"] == 1583160945:
                        path = path + self.paths[1583160946][1:]
                    self.assertEqual(line, path)

    def test_overlapping_decks_and_split_ways(self):
        honorine = self.by_id[177014050]["points"]
        self.assertEqual(honorine[1:4], self.by_id[1372182640]["points"])
        self.assertEqual(honorine[-3:], self.paths[398180216][:3])
        self.assertEqual(self.by_id[177704442]["points"], self.paths[520973839][-3:][::-1])
        for dam, path in osm.CREST_PATHS.items():
            self.assertEqual(self.by_id[dam]["points"], self.paths[path])
        self.assertTrue({1583160946, 975487903, 1087198457}.isdisjoint(self.by_id))
        self.assertGreaterEqual(self.by_id[37977878]["width"], 10)

    def test_garonne_banks_leave_both_northern_approaches_dry(self):
        features = json.loads((osm.ASSETS / "osm-areas.geojson").read_text())["features"]
        river = next(f["geometry"] for f in features if f["properties"]["osm_id"] == 6033472)
        self.assertEqual(river["type"], "Polygon")
        for way in (1147958569, 263704814):
            for point in self.paths[way]:
                self.assertFalse(point_in_ring(point, river["coordinates"][0]))


if __name__ == "__main__":
    unittest.main()
