//! Contemplatif GPS estimates in simulated seconds.
use super::speed::{runner_speed, swim_speed, SlopeSmoother, Terrain};

mod guidance;
pub use guidance::{clear as clear_leg, plan_access, switchback};

/// A rise is confirmed once, then credited all the way to its peak.
/// Requiring another 5 m at each sample loses the last part of a climb
/// differently at GPS and frame sampling rates.
#[derive(Clone, Copy, Default)]
pub enum Ascent {
    #[default]
    Start,
    Valley(f64),
    Peak(f64),
}

impl Ascent {
    pub fn push(&mut self, height: Option<f64>) -> f64 {
        use crate::ELEVATION_THRESHOLD_M as THRESHOLD;
        let Some(h) = height else {
            *self = Self::Start;
            return 0.;
        };
        match *self {
            Self::Start => *self = Self::Valley(h),
            Self::Valley(low) if h < low => *self = Self::Valley(h),
            Self::Valley(low) if h - low > THRESHOLD => {
                *self = Self::Peak(h);
                return h - low;
            }
            Self::Peak(high) if h > high => {
                *self = Self::Peak(h);
                return h - high;
            }
            Self::Peak(high) if high - h > THRESHOLD => *self = Self::Valley(h),
            _ => {}
        }
        0.
    }
}

/// Remaining [distance, ascent, time] in increasing distance from the goal.
/// Integrate forward because the climb filter and slope depend on the past.
/// Sample inside long segments too, including a lake between two dry ends.
pub fn profile(line: &[[f64; 2]], terrain: &impl Terrain, mut ascent: Ascent) -> Vec<[f64; 3]> {
    let mut result = vec![[0.; 3]];
    let mut total = [0.; 3];
    let mut slope = SlopeSmoother::default();
    let height = |x, y| terrain.height(x, y);
    if let Some(&[x, y]) = line.first() {
        if terrain.in_water(x, y) {
            ascent = Ascent::Start;
        } else if matches!(ascent, Ascent::Start) {
            ascent.push(height(x, y).map(f64::from));
        }
    }
    for pair in line.windows(2) {
        let [x, y] = pair[0];
        let [dx, dy] = [pair[1][0] - x, pair[1][1] - y];
        let len = dx.hypot(dy);
        if len <= 1e-6 {
            continue;
        }
        let heading = dx.atan2(dy).to_degrees();
        let samples = len.ceil() as usize;
        let ds = len / samples as f64;
        for i in 1..=samples {
            let f = (i as f64 - 0.5) / samples as f64;
            let (a, b) = (x + dx * f, y + dy * f);
            let water = terrain.in_water(a, b);
            let speed = if water {
                slope.reset();
                swim_speed(false, false)
            } else {
                let ice = terrain.in_glacier(a, b);
                let raw = terrain.slope_along(a, b, heading).unwrap_or_default();
                let dt = ds / runner_speed(raw, false, ice, false);
                runner_speed(slope.push(raw, dt), false, ice, false)
            };
            let end = i as f64 / samples as f64;
            let h = if water {
                None
            } else {
                height(x + dx * end, y + dy * end).map(f64::from)
            };
            total[0] += ds;
            total[1] += ascent.push(h);
            total[2] += ds / speed;
            result.push(total);
        }
    }
    result.reverse();
    for sample in &mut result {
        for i in 0..3 {
            sample[i] = total[i] - sample[i];
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::trail_mode::speed::{tests::Plane, FreeRunner, RunKeys, WalkPath};

    #[test]
    fn empty_and_duplicate_points_add_no_distance_or_time() {
        let terrain = Plane { deg: 0. };
        for line in [&[][..], &[[0., 0.]], &[[0., 0.], [0., 0.]]] {
            assert_eq!(profile(line, &terrain, Ascent::Start), vec![[0.; 3]]);
        }
    }

    #[test]
    fn threshold_is_strict_and_a_gap_restarts_the_climb() {
        let mut ascent = Ascent::Valley(0.);
        for (height, gain) in [
            (Some(5.), 0.),
            (Some(5.1), 5.1),
            (None, 0.),
            (Some(100.), 0.),
            (Some(97.), 0.),
            (Some(104.), 7.),
            (Some(107.), 3.),
            (Some(103.), 0.),
            (Some(108.), 1.),
            (Some(101.), 0.),
            (Some(107.), 6.),
        ] {
            assert_eq!(ascent.push(height), gain);
        }
    }

    #[test]
    fn forecast_matches_walk_on_ground_ice_water_and_across_a_shore() {
        for (start, end) in [
            ([0., 0.], [100., 0.]),
            ([0., -200.], [100., -200.]),
            ([110., 0.], [210., 0.]),
            ([50., 0.], [150., 0.]),
            ([150., 0.], [50., 0.]),
        ] {
            let terrain = Plane { deg: 0. };
            let line = [start, end];
            let estimate = profile(&line, &terrain, Ascent::Start);
            let mut runner = FreeRunner::new(start[0], start[1], 90.);
            let mut path = WalkPath::default();
            path.start(&mut runner, line.to_vec());
            let mut seconds = 0.;
            while runner.target.is_some() && seconds < 200. {
                path.advance(&mut runner, RunKeys::default(), 0.01, &terrain);
                seconds += 0.01;
            }
            let [distance, up, eta] = *estimate.last().unwrap();
            assert!((distance - 100.).abs() < 1e-6 && up == 0.);
            assert!((eta - seconds).abs() < 0.05, "{start:?} {eta} vs {seconds}");
        }
    }

    #[test]
    fn ascent_filters_small_oscillations_and_underwater_relief() {
        let terrain = Plane { deg: 45. };
        let line = [
            [0., 0.],
            [0., 4.],
            [0., 0.],
            [0., 3.],
            [0., 6.],
            [110., 6.],
            [110., 40.],
            [0., 40.],
        ];
        let values = profile(&line, &terrain, Ascent::Start);
        assert_eq!(values[0], [0.; 3]);
        assert_eq!(values.last().unwrap()[1], 6.);
        assert!(values
            .windows(2)
            .all(|p| p[0][0] < p[1][0] && p[0][1] <= p[1][1] && p[0][2] <= p[1][2]));
        assert_eq!(
            profile(&[[0., 0.], [0., 4.]], &terrain, Ascent::Valley(1998.))
                .last()
                .unwrap()[1],
            6.
        );
    }
}
