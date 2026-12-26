import unittest

from ci_jobs import ALL, VIEWER, select


class Selection(unittest.TestCase):
    def test_pull_requests(self):
        cases = [
            (["README.md", "docs/sortie.md"], set()),
            ([VIEWER + "mobile.css", VIEWER + "home.js", VIEWER + "index.html",
              VIEWER + "src/app.rs"], {"tests", "site", "adventure"}),
            ([VIEWER + "course-map.js"], {"tests", "competition", "site", "adventure"}),
            (["server/qualification.mjs"], {"tests", "competition", "site", "adventure"}),
            ([VIEWER + "home.test.mjs"], {"tests"}),
            (["scripts/validation/score.py"], {"benchmarks"}),
            (["scripts/validation/score.py", VIEWER + "home.test.mjs"], {"benchmarks", "tests"}),
            (["server/alerts.mjs", "scripts/validation/score.py"], ALL),
        ]
        for paths, expected in cases:
            with self.subTest(paths=paths):
                self.assertEqual(select("pull_request", paths), expected)

    def test_viewer_changes_run_site_and_adventure_together(self):
        for name in ("mobile.css", "home.js", "index.html", "src/app.rs"):
            with self.subTest(name=name):
                self.assertEqual(select("pull_request", [VIEWER + name]),
                                 {"tests", "site", "adventure"})

    def test_conservative_fallback(self):
        for path in ("Cargo.lock", "docs/samples/example.gpx", "scripts/ci_jobs.py",
                     ".github/workflows/ci.yml", "crates/pyren3d-terrain/src/lib.rs",
                     VIEWER + "assets/trails.geojson", VIEWER + "donnees/catalogue.json",
                     "unknown\nfile.js"):
            with self.subTest(path=path):
                self.assertEqual(select("pull_request", ["README.md", path]), ALL)

    def test_main_always_runs_everything(self):
        self.assertEqual(select("push", ["README.md"]),
                         {"tests", "benchmarks", "competition", "site", "adventure"})


if __name__ == "__main__":
    unittest.main()
