"""Integrity checks and negative controls for the GitHub gate."""
import unittest
import downhill
import durability
import equipment
import levels
import long_efforts
import mountain_weather
import pacing
import physiology
import readiness
import replays
import sleep
import strategies
import starts
import withdrawals
import short_trail
from score import read, report, scores


class BenchmarkTests(unittest.TestCase):
    def setUp(self):
        self.course = read("western.json")
        self.pulse = read("fitrec.json")
        self.ref = read("reference.json")

    def test_downhill_controls_and_course_resolution(self):
        for key in short_trail.RACES:
            original = short_trail.landmarks(key)
            refined = short_trail.profile(key)
            def stations(course):
                return [(course["samples"][i], label) for i, label in course["stops"]]
            self.assertEqual(stations(original), stations(refined))
            path = refined["samples"]
            self.assertTrue(set(map(tuple, original["samples"])).issubset(map(tuple, path)))
            self.assertTrue(all(0 < b[0]-a[0] <= 2500 for a, b in zip(path, path[1:])))
        run = dict(times=[100, 200], time=200, late=80, damage=0, loss=12, ecc=12)
        downhill.verify(run)
        for changes in [dict(times=[210, 200]), dict(cause="stop"), dict(loss=-5)]:
            with self.assertRaises(ValueError):
                downhill.verify(dict(run, **changes))

    def test_pikes_peak_first_descent_is_not_flattened(self):
        course = short_trail.profile("pm")
        start, end = [i for i, _ in course["stops"][3:5]]
        samples = course["samples"]
        self.assertAlmostEqual((samples[start][1] - samples[end][1]) / 10, 624.8)
        # A crest may have zero centred grade. Its successor must be on the descent.
        self.assertGreater(end - start, 1)
        self.assertGreater(samples[start][1], samples[start+1][1])
        downhill.check_descent("pm", 2329.6)
        with self.assertRaises(ValueError):
            downhill.check_descent("pm", 1753.1)

    def test_forecast_uses_prior_only_for_uncertainty_or_empty_signal(self):
        old = [10., 20.]
        raw = [0., 15.]
        self.assertEqual(short_trail.forecast([raw]*3, old), raw)
        self.assertEqual(short_trail.forecast([[0., 0.]]*3, old), old)
        mixed = short_trail.forecast([raw, raw, [5., 30.]], old)
        self.assertEqual(mixed, [5., 17.5])
        with self.assertRaises(ValueError):
            short_trail.forecast([raw]*3, [0.])

    def test_comparisons_pair_only_the_same_finishers(self):
        before = [[100, None, 100], [101, 105, 102]]
        after = [[100, 100, 100], [103, 101, None]]
        rows = short_trail.gaps(before, after)
        self.assertEqual(len(rows), 1)
        self.assertAlmostEqual(rows[0][0], 1.)
        self.assertAlmostEqual(rows[0][1], 3.)
        with self.assertRaises(ValueError):
            short_trail.gaps(before, [[100], [100]])

    def test_short_trails_keep_weather_and_results_separate(self):
        data = read("short_trail.json")
        totals = [(r["dnf"]+r["arrivals"], r["dnf"]) for r in data["races"].values()]
        self.assertEqual(list(map(sum, zip(*totals))), [2919, 159])
        request = dict(days={}, plans={}, courses={})
        weather = read("withdrawals_weather.json")
        request["days"].update({k: weather["ws22"] for k in withdrawals.DEVELOPMENT})
        withdrawals.add_plans(request, weather)
        short_trail.add(request, data)
        data["races"].clear()
        data["history"].clear()
        again = dict(days=request["days"].copy(), plans=request["plans"].copy(), courses={})
        short_trail.add(again, data)
        self.assertEqual(request, again)
        starts.add(request)
        downhill.add(request)
        readiness.add(request)
        self.assertEqual(set(request["courses"]), set(short_trail.RACES))
        for key in short_trail.RACES:
            route = request["courses"][key]
            # The replay keeps the centred grade at a vertex until the next
            # one. At Pikes Peak that used to flatten 5 km after the summit.
            samples = route["samples"]
            self.assertLessEqual(max(b[0]-a[0] for a, b in zip(samples, samples[1:])), 2500, key)
            self.assertEqual(route["stops"][-1][0], len(route["samples"])-1)
            a, b = [withdrawals.tag(key, (n, 60, 1.)) for n in (90, 100)]
            self.assertEqual(request["days"][a], request["days"][b])
            self.assertEqual(request["plans"][a]["supply"]["effort"], 90)
            self.assertEqual(request["plans"][b]["supply"]["effort"], 100)
        self.assertEqual(request["courses"]["a5"]["samples"][-1][0],
                         request["courses"]["a2"]["samples"][-1][0] * 2)

    def test_opening_requires_persistent_damage_and_real_elapsed_time(self):
        run = dict(level=95, times=[2400, 9000], switch=[2400, 0.1, 0.15],
                   after=[0.12, 0.02, 36], damage=0.15, late=3300)
        starts.verify(run, 95)
        for changes in (dict(level=48), dict(times=[2500, 9000]), dict(damage=0.09),
                        dict(after=None), dict(after=[0.15, 1.2, 20]), dict(late=-1)):
            with self.assertRaises(ValueError):
                starts.verify({**run, **changes}, 95)

    def test_opening_reference_uses_finishers_with_ordered_splits(self):
        from starts_data import summarize
        rows = [(100+i, 300+i, 600+i) for i in range(100)]
        sample = summarize([*rows, (0, 300, 600), (200, 190, 700), (120, 330, 0)])
        self.assertEqual(sample["n"], 100)
        self.assertTrue(all(a < 0 and b == c == 0 for a, b, c in sample["bands_pct"]))
        self.assertEqual(sum(r["n"] for r in read("starts.json")["races"].values()), 2592)

    def test_strategy_gate_rejects_indistinguishable_starts_and_regression(self):
        data = read("races.json")
        held = read("endurance.json")["holdout"]
        before = read("strategies_before.json")
        runs = {tag: [dict(opening_s=a, first_s=2*a, late_s=b, times=[finish], spent_s=0)
                      for a, b, finish in rows] for tag, rows in before.items()}
        for key in ("ws21", "ws25", "ws26"):
            runs[key+"/attack"] = runs[key+"/recover"] = runs[key+"/fast"]
        runs["ws25"][0]["times"][-1] *= 2
        _, failures = strategies.report(data, held, before, runs)
        self.assertTrue(any("Départs" in issue for issue in failures))
        self.assertTrue(any("Arrivée régulière ws25" in issue for issue in failures))
        runs["ws21"][0]["spent_s"] = -1
        with self.assertRaises(ValueError):
            strategies.report(data, held, before, runs)

    def test_late_ratio_interpolates_and_ignores_the_finish(self):
        metres = [10000, 20000, 30000, 100000, 120000, 135000, 140000]
        times = [3600*h for h in (1, 2, 3, 14, 18, 21, 22)]
        # 105 km at 15 h, then 30 km in 6 h at half the opening speed.
        self.assertEqual(long_efforts.late_ratio(times, metres), 2.)
        times[-1] *= 2
        self.assertEqual(long_efforts.late_ratio(times, metres), 2.)
        self.assertIsNone(long_efforts.late_ratio([t/2 for t in times], metres))
        for bad in ([], times[:-1], sorted(times, reverse=True)):
            with self.assertRaises(ValueError):
                long_efforts.late_ratio(bad, metres)
        with self.assertRaises(ValueError):
            long_efforts.late_ratio(times, metres[::-1])

    def test_late_gate_rejects_no_gain_and_arrival_regression(self):
        from copy import deepcopy
        data = read("races.json")
        held = read("endurance.json")["holdout"]
        observed = read("long_efforts.json")
        baseline = read("long_efforts_before.json")
        current = deepcopy(baseline)
        current["ws25"][1]["times"][-1] *= 2
        _, failed = long_efforts.report(data, held, observed, baseline, current, pacing.moving_clock)
        self.assertEqual(failed, ["Ordre des chronos ws25, Intermédiaire",
                                  "Arrivée ws25, Intermédiaire", "Dispersion de contrôle après 15 h"])
        observed["ws21"][0]["used"] = 0
        with self.assertRaises(ValueError):
            long_efforts.report(data, held, observed, baseline, current, pacing.moving_clock)

    def test_durability_distinguishes_spread_from_mean_and_rejects_reversals(self):
        groups = [dict(n=20)] * 3
        observed = [dict(n=20, quartiles=[1., 2., 3.])] * 3
        exact = [(3., 2., 1.)] * 3
        self.assertEqual(durability.discrepancy(groups, observed, exact), (0., 100.))
        different = [(2.5, 2., 1.5), (3.5, 2., 0.5), (3., 2., 1.)]
        gap, width = durability.discrepancy(groups, observed, different)
        self.assertEqual(width, 100.)
        self.assertAlmostEqual(gap, 100/3)
        with self.assertRaises(ValueError):
            durability.discrepancy(groups, observed, [(1., 2., 3.)] * 3)
        with self.assertRaises(ValueError):
            durability.discrepancy(groups, observed, exact[:2])

    def test_unchanged_durability_fails_both_control_gates(self):
        data = read("races.json")
        held = read("endurance.json")["holdout"]
        observed = dict(read("durability.json"), hr26=read("stops.json")["2026"]["durability"])
        baseline = read("durability_before.json")
        _, failed = durability.report(data, held, observed, baseline, baseline,
                                      pacing.errors, pacing.moving_clock)
        self.assertEqual(len(failed), 2)
        self.assertTrue(any("dernier tiers" in m for m in failed))
        self.assertTrue(any("dispersion" in m for m in failed))

    def test_sleep_window_uses_observed_local_time_and_excludes_finish(self):
        # 05:00 departure. Exclude 20 h exactly and the 06:00 passage.
        actual = [3600*h for h in (5, 20, 21, 25, 45)]
        group = dict(elapsed=actual, splits=[3600*h for h in (5, 15, 1, 4, 20)])
        run = dict(times=[3600*h for h in (5, 20, 24, 26, 45)])
        count, err, _, _ = sleep.metrics([group]*3, [run]*3, range(5), 5, pacing.moving_clock)
        self.assertEqual(count, 3)
        self.assertAlmostEqual(err, 100*3/21)
        with self.assertRaises(ValueError):
            sleep.metrics([group]*3, [run]*3, range(5), 10, pacing.moving_clock)

    def test_sleep_gate_requires_progress_and_a_real_awake_control(self):
        before = read("sleep_before.json")
        runs = dict(before)
        runs["hr26/awake"] = [dict(r, sleep_s=0, naps=0) for r in before["hr26"]]
        runs["hr26"] = [dict(r, sleep_s=600, naps=1) for r in before["hr26"]]
        def check():
            return sleep.report(read("races.json"), read("endurance.json")["holdout"],
                                before, runs, pacing.moving_clock)[1]
        self.assertEqual(check(), ["Pointages de nuit"])
        runs["hr26/awake"][0]["sleep_s"] = 600
        with self.assertRaises(ValueError):
            check()

    def test_arrival_and_departure_clocks(self):
        run = dict(times=[100, 220, 350], breaks=[20, 30, 0])
        self.assertEqual(pacing.moving_clock(run), [100, 200, 300])
        for bad in ([20, 0], [20, 30, 1], [20, -1, 0], [120, 0, 0]):
            with self.assertRaises(ValueError):
                pacing.moving_clock(dict(run, breaks=bad))

    def test_stop_inputs_exclude_the_dwell_target(self):
        data = read("stops.json")["2025"]
        rows, _ = pacing.station_rows(data, 110, 14)
        data["groups"][0]["stops"][2] += 100
        self.assertEqual(rows, pacing.station_rows(data, 110, 14)[0])
        data["groups"][0]["moving"][2] = 0
        with self.assertRaises(ValueError):
            pacing.station_rows(data, 110, 14)

    def test_equipment_laboratory_controls(self):
        obs = read("equipment_data.json")
        old = read("equipment_lab_before.json")
        # Artificial readings reproduce the experimental targets.
        run = dict(old, shoes=[100, 101.11, 103.33], feet=[100, 103.96],
                   load=[13.18, 13.49, 13.62, 13.69], pre=[100, 100],
                   post=[102.5, 100], steep=[[100, x] for x in (97.45, 97.21, 98)],
                   transition=[1.945, 1.775, 1.62, 1.465])
        score = lambda r: equipment.laboratory(obs, old, r)[1]
        self.assertFalse(score(run))
        for key in ("shoes", "feet", "load", "post", "transition"):
            self.assertTrue(score({**run, key: [1.] * len(run[key])}), key)
        self.assertTrue(score(dict(run, pre=[105, 100])))
        self.assertTrue(score(dict(run, steep=[[1, 1]] * 3)))
        with self.assertRaises(ValueError):
            score(dict(run, feet=[100, float("nan")]))
        with self.assertRaises(ValueError):
            score(dict(run, duration=0))

    def test_equipment_replays_are_paired_and_blind(self):
        data, endurance = read("races.json"), read("endurance.json")
        old = read("equipment_before.json")
        request = equipment.race_inputs(data, endurance)
        self.assertEqual(set(request), {"courses", "days", "kits"})
        self.assertEqual(len(request["kits"]), 36)
        self.assertEqual(set(old), set(request["kits"]))
        self.assertTrue(all(set(d) == {"start", "cells"} for d in request["days"].values()))
        self.assertFalse(equipment.field(data, endurance, old, old)[1])
        with self.assertRaises(ValueError):
            equipment.field(data, endurance, old, {})
        bad = read("equipment_before.json")
        for key, profiles in bad.items():
            if key.startswith("ws21/"):
                for r in profiles:
                    r["times"] = [2 * t for t in r["times"]]
        self.assertEqual(len(equipment.field(data, endurance, old, bad)[1]), 1)

    def test_lab_protocols(self):
        cohorts = read("malaga.json")
        self.assertEqual([cohorts[k]["people"] for k in ("dev", "test")], [422, 238])
        result = {k: v[2] for k, v in physiology.PROTOCOLS.items()}
        result["substrates"] = [2.16, 0.58]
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

    def test_fast_improvement_cannot_hide_a_slower_group_regression(self):
        data = read("races.json")
        held = read("endurance.json")["holdout"]
        baseline = read("levels_before.json")
        runs = {k: [{"times": [0, 0, split, end]} for split, end in rows]
                for k, rows in baseline.items()}

        def issues():
            return levels.report(data, held, baseline, runs)[1]

        self.assertEqual(len(issues()), 2)
        for key in levels.CONTROLS:
            groups = (held if key == "ws21" else data["editions"][key])["groups"]
            runs[key][0]["times"] = groups[0]["elapsed"]
        self.assertFalse(issues())
        runs["ws25"][2]["times"][-1] *= 1.1
        self.assertEqual(issues(), ["Allure ws25, Plus lent"])
        runs["ws25"].pop()
        with self.assertRaises(ValueError):
            issues()

    def test_full_replay_inputs_exclude_future_times(self):
        data = read("races.json")
        replays.validate(data)
        inputs = replays.inputs(data)
        groups = data["editions"]["hr26"]["groups"]
        runs = read("races_before.json")["hr26"]
        old = replays.metrics(groups, runs)
        groups[0]["elapsed"][-1] += 3600
        groups[0]["stops"][2] += 1800
        self.assertEqual(inputs, replays.inputs(data))
        self.assertNotEqual(old[0], replays.metrics(groups, runs)[0])
        self.assertEqual(old[3], replays.metrics(groups, runs)[3])
        data["editions"]["ws26"]["weather"]["cells"][0]["hours"].pop()
        with self.assertRaises(ValueError):
            replays.validate(data)

    def test_replay_rejects_missing_passages_and_wrong_order(self):
        data = read("races.json")
        runs = read("races_before.json")["ws24"]
        runs[0]["times"].pop()
        with self.assertRaises(ValueError):
            replays.metrics(data["editions"]["ws24"]["groups"], runs)
        stations = data["courses"]["hr"]["stops"]
        stations[1], stations[2] = stations[2], stations[1]
        with self.assertRaises(ValueError):
            replays.validate(data)

    def test_climbs_follow_descents_and_use_the_correct_split(self):
        course = {"samples": [[0, z] for z in [3, 1, 4, 2, 6, 6, 7]],
                  "stops": list(enumerate("abcdefg"))}
        # Ignore the first climb before the calibration checkpoint, and a
        # climb following a flat. Use arrival differences, not total time.
        self.assertEqual(replays.climb_indices(course), [4])
        group = {"splits": [10] * 7}
        run = {"times": [15, 25, 35, 45, 57, 67, 77]}
        self.assertAlmostEqual(replays.climb_error([group], [run], [4]), 20.)
        with self.assertRaises(ValueError):
            replays.climb_error([group], [run], [])
        data = read("races.json")
        for key, count in (("ws", 5), ("hr", 3)):
            self.assertEqual(len(replays.climb_indices(data["courses"][key])), count)

    def test_last_third_uses_splits_and_excludes_early_time_offsets(self):
        course = {"samples": [[i*100] for i in range(1, 7)],
                  "stops": list(enumerate("abcdef"))}
        group = {"elapsed": [10, 20, 30, 40, 50, 60], "splits": [10]*6}
        run = {"times": [15, 25, 35, 45, 55, 65]}
        self.assertEqual(replays.long_errors(course, [group], [run], range(6))[2], 0.)
        run["times"][-1] += 5
        self.assertEqual(replays.long_errors(course, [group], [run], range(6))[2], 25.)

    def test_endurance_holdout_and_regression_guard(self):
        data, control = read("races.json"), read("endurance.json")
        runs = read("endurance.json")["previous"]
        self.assertFalse(replays.endurance_report(data, control, runs)[1])
        runs["ws21"][0]["times"][-1] += 12000
        self.assertTrue(replays.endurance_report(data, control, runs)[1])
        control["holdout"]["indices"].pop()
        with self.assertRaises(ValueError):
            replays.endurance_report(data, control, runs)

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

    def test_withdrawal_gate_rejects_all_finish_all_out_and_missing_stops(self):
        ref = read("withdrawals.json")
        data = read("races.json")
        self.assertEqual(sum(sum(r["last"]) for r in ref["editions"].values()), 2191)
        self.assertEqual(sum(sum(r["last"][:-1]) for r in ref["editions"].values()), 448)
        self.assertEqual(sum(r["late"] for r in ref["editions"].values()), 9)
        self.assertEqual(withdrawals.curve([0, 1, 3]), [0., 25.])
        for completed in (False, True):
            run = dict(times=list(range(20 if completed else 10)), time=100,
                       cause=None if completed else "épuisement", stops=1)
            outcomes = {withdrawals.tag(k, plan): [run]*3 for k in withdrawals.EDITIONS
                        for plan in [*withdrawals.PLANS, withdrawals.STRESS]}
            self.assertEqual(len(withdrawals.report(data, ref, outcomes)[1]), 7)
        with self.assertRaises(ValueError):
            withdrawals.histogram([dict(times=[], cause="test", stops=0)], 20)
        with self.assertRaises(ValueError):
            withdrawals.histogram([dict(times=[], cause=None, stops=0)], 20)
        with self.assertRaises(ValueError):
            withdrawals.curve([0, -1, 4])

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
