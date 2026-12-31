import unittest

from ci_jobs import ALL, VIEWER, select


TESTS = {"tests", "browsers"}
SITE = TESTS | {"terrain", "camps", "adventure", "workers", "viewer", "gameplay", "site"}
FULL = SITE | {"competition", "benchmarks"}


class Selection(unittest.TestCase):
    def test_pull_requests(self):
        cases = [
            (["README.md", "docs/sortie.md"], set()),
            ([VIEWER + "mobile.css", VIEWER + "home.js", VIEWER + "index.html",
              VIEWER + "src/app.rs"], SITE),
            ([VIEWER + "course-map.js"], SITE | {"competition"}),
            ([VIEWER + "adventure-time.js"], SITE | {"competition"}),
            (["server/qualification.mjs"], SITE | {"competition"}),
            ([VIEWER + "home.test.mjs"], TESTS),
            (["scripts/validation/score.py"], {"benchmarks"}),
            (["scripts/validation/score.py", VIEWER + "home.test.mjs"], TESTS | {"benchmarks"}),
            (["server/alerts.mjs", "scripts/validation/score.py"], FULL),
        ]
        for paths, expected in cases:
            with self.subTest(paths=paths):
                self.assertEqual(select("pull_request", paths), expected)

    def test_viewer_changes_run_the_whole_site_pipeline(self):
        for name in ("mobile.css", "home.js", "index.html", "src/app.rs"):
            with self.subTest(name=name):
                self.assertEqual(select("pull_request", [VIEWER + name]), SITE)

    def test_conservative_fallback(self):
        for path in ("Cargo.lock", "docs/samples/example.gpx", "scripts/ci_jobs.py",
                     ".github/workflows/ci.yml", "crates/pyren3d-terrain/src/lib.rs",
                     VIEWER + "assets/trails.geojson", VIEWER + "donnees/catalogue.json",
                     "unknown\nfile.js"):
            with self.subTest(path=path):
                self.assertEqual(select("pull_request", ["README.md", path]), FULL)

    def test_main_always_runs_everything(self):
        self.assertEqual(ALL, FULL)
        self.assertEqual(select("push", ["README.md"]), FULL)


if __name__ == "__main__":
    unittest.main()
