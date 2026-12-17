//! Long-course policy. Only the route, the athlete and work already done
//! are known. Durations are in seconds, distances in metres, grades in m/m.
use super::{aptitudes::Aptitudes, session::Realiste};

fn weight(distance: f64) -> f64 {
    ((distance - 30000.) / 50000.).clamp(0., 1.)
}

impl Realiste {
    /// Apply both components to this frame's control and modifiers.
    pub fn pace_step(&mut self, distance: f64, covered: f64, slope: f64) {
        let base = f64::from(self.control.intensity.unwrap_or(0));
        self.control.intensity = self.paced_intensity(distance, covered, slope);
        // A finishing effort is local. Never extend the window indefinitely
        // on very long routes. Heat, GI problems or an empty reserve inhibit it.
        let remaining = (distance - covered).max(0.);
        let window = (0.05 * distance).clamp(1., 5000.);
        let approach = (1. - remaining / window).clamp(0., 1.);
        let stress = self.fatigue.thermal.max(self.fatigue.gut).clamp(0., 1.);
        self.mods.finish_drive = if self.mods.swimming || self.state.souffle_empty {
            0.
        } else {
            weight(distance)
                * approach
                * ((base - 30.) / 18.).clamp(0., 1.)
                * (1. - stress)
                * self.state.souffle.clamp(0., 1.)
        };
    }

    /// Temporary automatic target. Keep the slider as the athlete's intent.
    pub fn paced_intensity(&self, distance: f64, covered: f64, slope: f64) -> Option<u8> {
        let base = f64::from(self.control.intensity?);
        let scale = weight(distance);
        if scale == 0. || base <= 30. || self.mods.swimming {
            return self.control.intensity;
        }
        let progress = (covered / distance).clamp(0., 1.);
        let fatigue = (self.endurance.power_loss() / 0.32).clamp(0., 1.);
        let stress = self.fatigue.thermal.max(self.fatigue.gut).clamp(0., 1.);
        let climb = (slope / 0.20).clamp(0., 1.);
        let start = (1. - progress / 0.35).max(0.);
        let finish = ((progress - 0.90) / 0.10).clamp(0., 1.);
        // In the latter part of an ultra, spare the legs on long descents.
        // Taper this restraint as the finish approaches, retaining the
        // mechanical descent cap and all fuel/heat limits.
        let downhill = (-slope / 0.15).clamp(0., 1.);
        let late = ((progress - 0.55) / 0.20).clamp(0., 1.);
        let braking = (self.state.ecc_m / 6000.).clamp(0., 1.);
        let restraint = 5. * late * downhill * braking * self.endurance.peripheral;
        let adjust = 4. * start
            - 12. * climb * (1. - finish) * (1. - progress)
            - fatigue
            - restraint * (1. - finish)
            - 4. * stress
            + 8. * finish * (1. - stress);
        let blend = ((base - 30.) / 20.).clamp(0., 1.) * ((100. - base) / 30.).clamp(0., 1.);
        Some((base + blend * scale * adjust).round().clamp(30., 100.) as u8)
    }

    pub fn planned_stop_s(
        &self,
        distance: f64,
        covered: f64,
        leg: f64,
        start_s: f64,
        major: bool,
    ) -> f64 {
        let recovery = self
            .profile
            .as_ref()
            .map_or(0., |p| Aptitudes::bias(p.aptitudes.recovery));
        stop_seconds(
            distance,
            covered,
            self.state.moving_s - start_s,
            leg,
            major,
            recovery,
        )
    }
}

/// A service budget, not extra time to add on top of a transaction.
pub fn stop_seconds(
    distance: f64,
    covered: f64,
    moving_s: f64,
    leg: f64,
    major: bool,
    recovery: f64,
) -> f64 {
    if covered <= 0. || covered >= distance || moving_s <= 0. {
        return 0.;
    }
    let progress = covered / distance;
    let pace = (moving_s / covered / 0.85).clamp(0.35, 1.4);
    let minutes = (2. + 9. * (progress / 0.7).min(1.))
        * pace.powi(2)
        * if major {
            2.4
        } else {
            (leg / 13000.).clamp(0., 1.)
        }
        * (1. - 0.20 * recovery.clamp(-1., 1.));
    (60. * minutes.min(30.) * ((distance - covered) / 14000.).min(1.) * weight(distance)).round()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::physio::model::{tests::athlete, Engine};

    #[test]
    fn policy_keeps_user_intent_and_all_physiological_limits() {
        let mut r = Realiste::new(Engine::new(athlete()));
        assert_eq!(r.paced_intensity(100000., 0., 0.), None);
        r.control.set_intensity(55);
        let target = |d, grade| r.paced_intensity(100000., d, grade).unwrap();
        assert!(target(0., 0.2) < 55);
        assert!(target(99000., 0.) > target(60000., 0.));
        assert_eq!(r.control.intensity, Some(55));
        r.fatigue.thermal = 1.;
        assert!(r.paced_intensity(100000., 99000., 0.).unwrap() < 55);
        assert_eq!(r.paced_intensity(30000., 0., 0.2), Some(55));
        for v in [0, 20, 30, 100] {
            r.control.set_intensity(v);
            assert_eq!(r.paced_intensity(100000., 0., 0.2), Some(v));
        }
        for grade in [-0.2, 0., 0.2] {
            for at in [0., 50000., 99000.] {
                let targets: Vec<_> = (0..=100)
                    .map(|v| {
                        r.control.set_intensity(v);
                        r.paced_intensity(100000., at, grade).unwrap()
                    })
                    .collect();
                assert!(targets.is_sorted());
            }
        }
    }

    #[test]
    fn dwell_uses_only_prior_motion_and_never_charges_the_finish() {
        let stop = |d, major, recovery| stop_seconds(160000., d, 65000., 12000., major, recovery);
        assert_eq!(stop(160000., true, 0.), 0.);
        assert_eq!(stop(0., true, 0.), 0.);
        assert!(stop(80000., true, 0.) > stop(80000., false, 0.));
        assert!(stop(80000., true, 1.) < stop(80000., true, -1.));
        assert_eq!(stop_seconds(12000., 6000., 5000., 6000., true, 0.), 0.);
    }

    #[test]
    fn tired_legs_moderate_descents_before_a_short_conditional_finish() {
        let mut r = Realiste::new(Engine::new(athlete()));
        r.control.set_intensity(55);
        r.endurance.peripheral = 0.8;
        r.state.ecc_m = 6500.;
        assert!(
            r.paced_intensity(160000., 120000., -0.15) < r.paced_intensity(160000., 120000., 0.)
        );
        let target = r.control;
        r.pace_step(160000., 154000., 0.);
        assert_eq!(r.mods.finish_drive, 0.);
        r.control = target;
        r.pace_step(160000., 159000., 0.);
        assert!(r.mods.finish_drive > 0.);
        r.control = target;
        r.state.souffle_empty = true;
        r.pace_step(160000., 159000., 0.);
        assert_eq!(r.mods.finish_drive, 0.);
        r.state.souffle_empty = false;
        r.fatigue.gut = 1.;
        r.control = target;
        r.pace_step(160000., 159000., 0.);
        assert_eq!(r.mods.finish_drive, 0.);
    }
}
