"""Integrity checks and negative controls for the GitHub gate."""
import unittest
import mountain_weather
import physiology
from score import read, report, scores


class BenchmarkTests(unittest.TestCase):
    def setUp(self):
        self.course = read("western.json")
        self.pulse = read("fitrec.json")
        self.ref = read("reference.json")

    def test_lab_protocols(self):
        cohorts = read("malaga.json")
        self.assertEqual([cohorts[k]["people"] for k in ("dev", "test")], [422, 238])
        result = {k: v[2] for k, v in physiology.PROTOCOLS.items()}
        result["hr"] = [b["hr"] for key in ("dev", "test") for b in cohorts[key]["bands"]]
        self.assertFalse(physiology.evaluate(result, cohorts)[1])
        for key in result:
            broken = {**result, key: [0.] * len(result[key])}
            self.assertTrue(physiology.evaluate(broken, cohorts)[1], key)
        for bad in ([float("nan")], []):
            with self.assertRaises(ValueError):
                physiology.evaluate({**result, "blend": bad}, cohorts)

    def test_weather_controls(self):
        field = {"occ": [row[2] for row in mountain_weather.OCC],
                 "winter": [[79.8, 84]] * 3, "wind": [990, 1000, 1010],
                 "chamber": [[3., 37.], [3., 38.]],
                 "exposure": [[1000, 0], [980, 0.1], [1000, 0], [940, 0.5]]}
        self.assertFalse(mountain_weather.validate(field)[1])
        for key, bad in [
            ("occ", [46000, 37579, 37505, 36755]), ("winter", [[136.8, 140]] * 3),
            ("wind", [1010, 1000, 990]), ("exposure", [[1000, 0.]] * 4),
            ("chamber", [[3., 37.], [3., 37.]])]:
            self.assertTrue(mountain_weather.validate({**field, key: bad})[1], key)
        with self.assertRaises(ValueError):
            mountain_weather.validate({**field, "wind": [0., 1., float("nan")]})

    def test_population(self):
        cohorts = self.course["cohorts"]
        self.assertEqual([x["finishers"] for x in cohorts], [328, 286, 285, 322])
        self.assertEqual([x["complete"] for x in cohorts], [305, 263, 236, 284])
        self.assertEqual([sum(g["n"] for g in x["groups"]) for x in cohorts], [305, 249, 228, 268])
        self.assertEqual(self.course["pikes"]["n"], 609)
        self.assertEqual(self.pulse["test"]["users"], 92)
        self.assertEqual(self.pulse["development"]["users"], 193)
        for group in [g for x in cohorts for g in x["groups"]]:
            self.assertEqual(set(group), {"n", "elapsed", "splits", "last"})

    def test_test_set_is_isolated(self):
        def score(test):
            return scores(self.ref, self.course, self.pulse, test)
        dev, test = score(False), score(True)
        self.course["cohorts"][-1]["groups"][0]["elapsed"][-1] += 7200
        self.assertEqual(dev, score(False))
        self.assertNotEqual(test[0], score(True)[0])
        self.assertNotEqual(test[1], score(True)[1])
        self.assertEqual(test[2:], score(True)[2:])

    def test_invalid_times_cannot_pass(self):
        self.ref["times"][0][5] = float("nan")
        with self.assertRaises(ValueError):
            scores(self.ref, self.course, self.pulse, True)

    def test_old_model_would_block_publication(self):
        _, failures = report(self.ref, self.course, self.pulse, self.ref)
        self.assertIn("Pikes Peak", failures)
        self.assertIn("Optimum de pente", failures)
        self.assertTrue(any("Descentes" in issue for issue in failures))


if __name__ == "__main__":
    unittest.main()
