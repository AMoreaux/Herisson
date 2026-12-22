//! Long-course policy. Only the route, the athlete and work already done
//! are known. Durations are in seconds, distances in metres, grades in m/m.
use super::{
    aptitudes::Aptitudes,
    model::{adapted_vo2max, cost, power_w_per_kg, Conditions, GaitKind},
    session::Realiste,
};

fn weight(distance: f64) -> f64 {
    ((distance - 30000.) / 50000.).clamp(0., 1.)
}

impl Realiste {
    /// Flat-equivalent threshold speed at the current altitude. A measured
    /// threshold pace already incorporates economy. Never apply it twice.
    fn threshold_speed(&self, at: Conditions) -> f64 {
        let engine = &self.engine;
        let p = engine.params;
        let a = &engine.athlete;
        let profile = self.profile.as_ref();
        let relief = profile.map_or(0., |p| 0.25 * Aptitudes::bias(p.aptitudes.altitude));
        let (alt, _) = adapted_vo2max(p, a.vo2max, at.altitude_m, relief);
        let reserve = (alt - p.vo2_rest_ml_kg_min).max(0.);
        if let Some(pace) = profile
            .filter(|p| p.threshold_hr.is_none())
            .and_then(|p| p.threshold_pace_s_per_km)
            .filter(|s| s.is_finite() && *s > 0.)
        {
            return 1000. / pace * reserve / (a.vo2max - p.vo2_rest_ml_kg_min).max(1.);
        }
        let efficiency = self.profile_efficiency(at, &self.mods).unwrap_or(1.);
        power_w_per_kg(p, reserve * engine.threshold_reserve()) * efficiency
            / cost(p, GaitKind::Run, 0.).c
    }

    /// Adjust the requested effort, never the VO2 ceiling or the reserves.
    pub fn pace_step(&mut self, distance: f64, covered: f64, at: Conditions) {
        let base = f64::from(self.control.intensity.unwrap_or(0));
        let stress = self.fatigue.thermal.max(self.fatigue.gut).clamp(0., 1.);
        self.mods.trail_rhythm = 0.;
        self.mods.evening_alertness = self.sleep.evening(self.state.elapsed_s, distance, covered);
        let mut extra = 0.;
        if base > 30.
            && weight(distance) > 0.
            && at.moving
            && !self.mods.swimming
            && !self.mods.walk_only
            && !self.state.souffle_empty
        {
            let p = self.engine.params;
            let speed = self.threshold_speed(at);
            let margin = ((speed - 4.1) / 0.8).clamp(0., 1.);
            let reserve = (self.state.glycogen_g
                / (self.engine.athlete.glycogen0_g * p.glycogen.low_reserve_from).max(1.))
            .clamp(0., 1.);
            let start = (1. - 2. * covered / distance).clamp(0., 1.);
            let threshold = self.engine.threshold_reserve() - p.souffle.drain_above_vo2r;
            // Scarcity can cancel a surge but never remove a precaution.
            let adjustment = 40. * threshold + 3. * margin * (1. + start);
            extra = adjustment.min(0.) + adjustment.max(0.) * reserve * (1. - stress);
            if self.mods.trail.unwrap_or(at.m_tech > 1.) {
                // Fade the population correction continuously as a fitted
                // pace moves away from neutral. Do not stack a legacy fit.
                if let Some(economy) = self.profile_efficiency(at, &self.mods) {
                    let prior = (1. - (economy - 1.).abs() / 0.20).clamp(0., 1.);
                    let skill = self.profile.as_ref().map_or(1., |p| {
                        let t = Aptitudes::bias(p.aptitudes.technique);
                        let d = Aptitudes::bias(p.aptitudes.descent);
                        1. + (t.min(0.) + d.min(0.)) * 0.5
                    });
                    self.mods.trail_rhythm = margin
                        * prior
                        * skill
                        * weight(distance)
                        * (1. - stress)
                        * ((base - 30.) / 18.).clamp(0., 1.);
                }
            }
        }
        self.control.intensity = self.paced_intensity(distance, covered, at.slope, extra);
        // A finishing effort is local. Never extend the window indefinitely
        // on very long routes. Heat, GI problems or an empty reserve inhibit it.
        let remaining = (distance - covered).max(0.);
        let window = (0.05 * distance).clamp(1., 5000.);
        let approach = (1. - remaining / window).clamp(0., 1.);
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
    fn paced_intensity(&self, distance: f64, covered: f64, slope: f64, extra: f64) -> Option<u8> {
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
        let adjust = extra + 4. * start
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

    fn flat() -> Conditions {
        Conditions {
            slope: 0.,
            altitude_m: 0.,
            m_tech: 1.15,
            moving: true,
        }
    }

    fn trained() -> Realiste {
        let profile: super::super::profile::Profile = serde_json::from_value(serde_json::json!({
            "vo2max": 65., "hr_max": 190., "hr_rest": 50., "mass_kg": 70.
        }))
        .unwrap();
        let mut r = Realiste::new(Engine::new(
            profile.athlete(super::super::params::Params::v1()),
        ));
        r.profile = Some(profile);
        r.control.set_intensity(48);
        r
    }

    #[test]
    fn threshold_and_economy_distinguish_equal_vo2_without_double_counting() {
        let mut r = trained();
        let at = flat();
        let base = r.threshold_speed(at);
        r.profile.as_mut().unwrap().efficiency.road = 0.85;
        assert_eq!(r.threshold_speed(at), base);
        r.profile.as_mut().unwrap().efficiency.trail = 0.9;
        assert!((r.threshold_speed(at) / base - 0.9).abs() < 1e-8);
        r.profile.as_mut().unwrap().threshold_pace_s_per_km = Some(250.);
        assert_eq!(r.threshold_speed(at), 4.);
        assert!(
            r.threshold_speed(Conditions {
                altitude_m: 2500.,
                ..at
            }) < 4.
        );
        let target = |hr| {
            let mut r = trained();
            let profile = r.profile.as_mut().unwrap();
            profile.threshold_hr = Some(hr);
            r.engine = Engine::new(profile.athlete(r.engine.params));
            r.pace_step(160000., 10000., at);
            (r.control.intensity, r.mods.trail_rhythm)
        };
        let (low, cautious) = target(154.);
        let (high, confident) = target(173.);
        assert!(high > low && confident > cautious);
    }

    #[test]
    fn rhythm_respects_limits_and_never_switches_at_neutral_efficiency() {
        let at = flat();
        let mut r = trained();
        let mut speeds = vec![];
        for value in [0.8, 0.95, 0.999, 1., 1.001, 1.05, 1.2] {
            r.control.set_intensity(48);
            r.profile.as_mut().unwrap().efficiency.trail = value;
            r.pace_step(160000., 10000., at);
            speeds.push(r.speed(r.effort(false).0, at));
        }
        assert!(speeds.is_sorted());
        assert!(r.mods.trail_rhythm < 1e-8);
        r.profile.as_mut().unwrap().efficiency.trail = 1.;
        r.mods.v_max_mps = Some(0.75);
        r.pace_step(160000., 10000., at);
        assert!(r.mods.trail_rhythm > 0.);
        assert!(r.speed(r.effort(false).0, at) <= 0.75);
        for case in 0..8 {
            let mut r = trained();
            match case {
                0 => r.mods.swimming = true,
                1 => r.mods.walk_only = true,
                2 => r.fatigue.thermal = 1.,
                3 => r.fatigue.gut = 1.,
                4 => r.personal.climb = 0.05,
                5 => r.mods.trail = Some(false),
                6 => r.state.souffle_empty = true,
                _ => r.control.set_intensity(30),
            }
            r.pace_step(160000., 10000., at);
            assert_eq!(r.mods.trail_rhythm, 0.);
        }
        let mut r = trained();
        r.pace_step(25000., 10000., at);
        assert_eq!(r.control.intensity, Some(48));
        assert_eq!(r.mods.trail_rhythm, 0.);
        r.state.glycogen_g = 0.;
        r.pace_step(160000., 10000., at);
        assert_eq!(r.control.intensity, Some(51));
    }

    #[test]
    fn policy_keeps_user_intent_and_all_physiological_limits() {
        let mut r = Realiste::new(Engine::new(athlete()));
        assert_eq!(r.paced_intensity(100000., 0., 0., 0.), None);
        r.control.set_intensity(55);
        let target = |d, grade| r.paced_intensity(100000., d, grade, 0.).unwrap();
        assert!(target(0., 0.2) < 55);
        assert!(target(99000., 0.) > target(60000., 0.));
        assert_eq!(r.control.intensity, Some(55));
        r.fatigue.thermal = 1.;
        assert!(r.paced_intensity(100000., 99000., 0., 0.).unwrap() < 55);
        assert_eq!(r.paced_intensity(30000., 0., 0.2, 0.), Some(55));
        for v in [0, 20, 30, 100] {
            r.control.set_intensity(v);
            assert_eq!(r.paced_intensity(100000., 0., 0.2, 0.), Some(v));
        }
        for grade in [-0.2, 0., 0.2] {
            for at in [0., 50000., 99000.] {
                let targets: Vec<_> = (0..=100)
                    .map(|v| {
                        r.control.set_intensity(v);
                        r.paced_intensity(100000., at, grade, 0.).unwrap()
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
            r.paced_intensity(160000., 120000., -0.15, 0.)
                < r.paced_intensity(160000., 120000., 0., 0.)
        );
        let target = r.control;
        r.pace_step(160000., 154000., flat());
        assert_eq!(r.mods.finish_drive, 0.);
        r.control = target;
        r.pace_step(160000., 159000., flat());
        assert!(r.mods.finish_drive > 0.);
        r.control = target;
        r.state.souffle_empty = true;
        r.pace_step(160000., 159000., flat());
        assert_eq!(r.mods.finish_drive, 0.);
        r.state.souffle_empty = false;
        r.fatigue.gut = 1.;
        r.control = target;
        r.pace_step(160000., 159000., flat());
        assert_eq!(r.mods.finish_drive, 0.);
    }
}
