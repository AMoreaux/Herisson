//! Interpolation for advisory positions, shared by the body and its label.
//! Never extrapolate a pilot past the last known point or use flight
//! altitude as a terrain height after they land.
pub(crate) mod cue;

use pyren3d_terrain::aventure_atlas::distance;
use serde_json::Value;

#[derive(Clone, Copy, PartialEq, Debug)]
pub(crate) struct Wing {
    pub altitude: f64,
    pub bank: f32,
    pub inflation: f32,
    pub seated: f32,
    pub brake: f32,
    pub collapse: f32,
    pub stalled: bool,
    pub reserve: bool,
}

impl Wing {
    pub fn read(value: &Value) -> Option<Self> {
        let bounded =
            |key: &str, low, high| value[key].as_f64().filter(|n| (low..=high).contains(n));
        Some(Self {
            altitude: bounded("altitude", 0., 10000.)?,
            bank: bounded("bank", -90., 90.)? as f32,
            inflation: bounded("inflation", 0., 1.)? as f32,
            seated: bounded("seated", 0., 1.)? as f32,
            brake: bounded("brake", 0., 1.)? as f32,
            collapse: bounded("collapse", -1., 1.)? as f32,
            stalled: value["stalled"].as_bool()?,
            reserve: value["reserve"].as_bool()?,
        })
    }

    fn blend(self, next: Self, t: f64) -> Self {
        let mix = |x: f32, y: f32| x + (y - x) * t as f32;
        Self {
            altitude: self.altitude + (next.altitude - self.altitude) * t,
            bank: mix(self.bank, next.bank),
            seated: mix(self.seated, next.seated),
            brake: mix(self.brake, next.brake),
            collapse: mix(self.collapse, next.collapse),
            inflation: mix(
                if self.reserve == next.reserve {
                    self.inflation
                } else {
                    0.
                },
                next.inflation,
            ),
            ..next
        }
    }
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub(crate) struct Pose {
    pub point: [f64; 2],
    pub heading: f64,
    pub wing: Option<Wing>,
}

pub(crate) struct Motion {
    from: Pose,
    pub to: Pose,
    start: f64,
    duration: f64,
}

impl Motion {
    pub fn update(prev: Option<&Self>, to: Pose, now: f64, partner: bool) -> Self {
        let mut next = Self {
            from: to,
            to,
            start: now,
            duration: if partner { 0.36 } else { 1.8 },
        };
        let Some(old) = prev else { return next };
        // The entire roster is sent on every peer update. Do not restart
        // a turn (including a climb in place) on someone else's packet.
        if old.to.point == to.point
            && old.to.wing == to.wing
            && (to.wing.is_none() || to.heading == old.to.heading)
        {
            return Self { to, ..*old };
        }
        if old.to.wing.is_some() == to.wing.is_some() && distance(old.to.point, to.point) < 60. {
            next.from = old.sample(now).0;
            if to.wing.is_some() {
                next.duration = (now - old.start).clamp(0.35, 2.);
            }
        }
        next
    }

    pub fn sample(&self, now: f64) -> (Pose, f64) {
        let t = ((now - self.start) / self.duration).clamp(0., 1.);
        if t >= 1. {
            return (self.to, 0.);
        }
        let mut pose = self.to;
        let [a, b] = [self.from.point, self.to.point];
        pose.point = std::array::from_fn(|i| a[i] + (b[i] - a[i]) * t);
        if let (Some(from), Some(to)) = (self.from.wing, self.to.wing) {
            pose.wing = Some(from.blend(to, t));
            let turn = (self.to.heading - self.from.heading + 180.).rem_euclid(360.) - 180.;
            pose.heading = (self.from.heading + turn * t).rem_euclid(360.);
        }
        (pose, distance(a, b) / self.duration)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn pilot() -> Pose {
        let wing = Wing::read(&json!({
            "altitude":2500, "bank":-15, "brake":0.1, "seated":1,
            "collapse":0, "inflation":1, "stalled":false, "reserve":false
        }))
        .unwrap();
        Pose {
            point: [1., 3.],
            heading: 350.,
            wing: Some(wing),
        }
    }

    #[test]
    fn interpolates_height_bank_and_shortest_turn_even_without_horizontal_motion() {
        let from = pilot();
        let mut to = from;
        to.heading = 10.;
        let wing = to.wing.as_mut().unwrap();
        wing.altitude += 2.;
        wing.bank = 15.;
        let first = Motion::update(None, from, 1., false);
        let turn = Motion::update(Some(&first), to, 1.5, false);
        let repeated = Motion::update(Some(&turn), to, 1.6, false);
        let (pose, speed) = repeated.sample(1.75);
        assert_eq!(speed, 0.);
        assert_eq!(pose.heading, 0.);
        assert_eq!(pose.wing.unwrap().altitude, 2501.);
        assert_eq!(pose.wing.unwrap().bank, 0.);
        assert_eq!(repeated.sample(9.).0, to);
    }

    #[test]
    fn reserve_opens_from_folded_and_keeps_moving_with_the_pilot() {
        let from = pilot();
        let mut to = from;
        to.point[0] += 6.;
        let reserve = to.wing.as_mut().unwrap();
        reserve.reserve = true;
        reserve.inflation = 0.5;
        reserve.altitude -= 4.;
        let first = Motion::update(None, from, 1., false);
        let opening = Motion::update(Some(&first), to, 2., false);
        let (pose, _) = opening.sample(2.5);
        let wing = pose.wing.unwrap();
        assert!(wing.reserve);
        assert_eq!(wing.inflation, 0.25);
        assert_eq!(wing.altitude, 2498.);
        assert_eq!(pose.point, [4., 3.]);
    }

    #[test]
    fn landing_walking_and_relaunch_do_not_share_a_datum() {
        let pilot = pilot();
        let feet = Pose {
            point: [9., 7.],
            wing: None,
            ..pilot
        };
        let air = Motion::update(None, pilot, 0., false);
        let land = Motion::update(Some(&air), feet, 1., false);
        assert_eq!(land.sample(1.), (feet, 0.));
        let step = Pose {
            point: [13., 7.],
            ..feet
        };
        let walk = Motion::update(Some(&land), step, 2., true);
        assert!((walk.sample(2.18).0.point[0] - 11.).abs() < 1e-6);
        let launch = Motion::update(Some(&walk), pilot, 3., false);
        assert_eq!(launch.sample(3.), (pilot, 0.));
    }
}
