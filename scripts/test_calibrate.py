"""Synthetic fixtures only. Run with python -B scripts/test_calibrate.py."""
import unittest
from unittest.mock import patch

import numpy as np
import calibrate


class CalibrationTest(unittest.TestCase):
    def test_outcomes_do_not_reach_validation(self):
        def simulate(_, profile, route, levels, personal=None):
            return {i: {"seconds": 9000 / i, "hr": 140 + (personal or {}).get("hr", 0)} for i in levels}

        routes = [dict(start=n, km=5, ascent=30, density=6, altitude=200,
                       seconds=9000 / 49, elapsed=205, by_grade=[], hr=145,
                       terrain=1, points=[]) for n in range(10)]
        with patch.object(calibrate, 'simulate', simulate):
            first = calibrate.calibrate(routes, {}, '')
            for row in routes[8:]:
                row.update(seconds=800, elapsed=850, hr=190)
            second = calibrate.calibrate(routes, {}, '')
        self.assertEqual(calibrate.export_profile(first), calibrate.export_profile(second))
        for a,b in zip(first, second):
            self.assertNotIn(a['id'], a['neighbours'])
            self.assertEqual(a['personal'], b['personal'])
            self.assertEqual(a['v3'], b['v3'])
            self.assertTrue(0 < a['factors']['hr'] < 5)
            self.assertFalse(set(a['neighbours']) & {9, 10})
            self.assertEqual(a['intensity'], 49)
        self.assertEqual(len(calibrate.export_profile(first)['routes']), 8)
        self.assertIsNone(first[-1]['fitted'])

    def test_grade_and_stops(self):
        t = np.arange(1001, dtype=float)
        speed = np.where((t > 200) & (t <= 300), 0., 2.)
        d = np.cumsum(speed) - speed[0]
        h = np.minimum(d, 1800-d) * .12
        r = calibrate.activity(np.stack([t,d,h,t*0+145,speed],axis=1), 0, 1000, 108)
        self.assertEqual(r['seconds'], 900)
        self.assertEqual(r['hr'], 145)
        self.assertEqual(sum(r['by_grade']), 900)
        self.assertGreater(min(r['by_grade'][::2]), 400)

    def test_discontinuous_input(self):
        t = np.arange(600, dtype=float)
        d = t * 2
        d[300:] += 900
        with self.assertRaises(ValueError):
            calibrate.activity(np.stack([t,d,t*0,t*0+145,t*0+2],axis=1), 0, 600, 0)


if __name__ == '__main__':
    unittest.main()
