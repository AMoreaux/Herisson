//! Sustained effort and failed recovery, integrated on the simulation clock.
//! These are game calibration parameters, not clinical thresholds. See docs/abandon-ultra.md.
use super::{
    aptitudes::Aptitudes,
    model::{Modifiers, Readout},
    session::Realiste,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Cause {
    Water,
    Energy,
    Gut,
    Exhaustion,
}

impl Cause {
    pub fn label(self) -> &'static str {
        match self {
            Self::Water => "déficit hydrique persistant",
            Self::Energy => "réserves et apports insuffisants",
            Self::Gut => "troubles digestifs persistants",
            Self::Exhaustion => "épuisement prolongé",
        }
    }
}

#[derive(Clone, Copy, Debug, Default)]
pub struct Resilience {
    // Seconds of near-threshold work on a depleted reserve, with slow decay.
    debt_s: f64,
    // Short-term loss of economy from severe work, independent of stored fuel.
    severe: f64,
    supply_g_h: f64,
    recent_deficit: f64,
    pub pressure: f64,
    pub recovery_s: f64,
    pub walking: bool,
    pub retired: Option<Cause>,
    pub cause: Option<Cause>,
    pub stops: u32,
    pub walk_s: f64,
    pub rest_s: f64,
    attempted: bool,
}

fn ramp(x: f64, start: f64, width: f64) -> f64 {
    ((x - start) / width).clamp(0., 1.)
}

impl Resilience {
    pub fn debt(&self) -> f64 {
        ramp(self.debt_s, 7200., 10800.)
    }

    pub fn stopped(&self) -> bool {
        self.retired.is_some() || self.recovery_s > 0.
    }

    pub(super) fn constrain(&self, m: &mut Modifiers) {
        let strain = ramp(self.pressure, 0.1, 0.9);
        if self.walking {
            m.walk_only = true;
            let cap = 1.65 - 0.65 * strain;
            m.v_max_mps = Some(m.v_max_mps.map_or(cap, |v| v.min(cap)));
        }
    }

    pub(super) fn extra_cost(&self) -> f64 {
        0.035 * self.severe.powi(2)
            + 0.10 * self.debt().powi(2)
            + 0.18 * ramp(self.pressure, 0.1, 0.9)
    }

    fn respond(&mut self, cause: Cause, severity: f64, tolerance: f64, recovery: f64, dt: f64) {
        // A single bad sample cannot end a race. Give a runner time to drink,
        // absorb food or recover, even after the first forced stop.
        let was_resting = self.recovery_s > 0.;
        self.rest_s += self.recovery_s.min(dt);
        self.recovery_s = (self.recovery_s - dt).max(0.);
        if severity > 0. {
            self.cause = Some(cause);
            self.pressure += dt * severity / (2700. * tolerance);
        } else {
            self.pressure -= dt * recovery / 1800.;
        }
        self.pressure = self.pressure.clamp(0., 1.);
        if self.pressure < 0.1 {
            self.attempted = false;
            self.walking = false;
            if self.recovery_s == 0. {
                self.cause = None;
            }
        } else if self.pressure >= 0.30 {
            self.walking = true;
        }
        if self.pressure >= 0.55 && !self.attempted {
            self.recovery_s = 300.;
            self.stops += 1;
            self.attempted = true;
        } else if self.pressure >= 1. - 1e-10 && !was_resting && severity > 0. {
            self.retired = Some(cause);
        }
    }
}

impl Realiste {
    pub(super) fn sustain(&mut self, r: &Readout, moving: bool, dt: f64) {
        if !(dt > 0. && dt.is_finite()) || self.resilience.retired.is_some() {
            return;
        }
        let skills = self
            .profile
            .as_ref()
            .map(|p| p.aptitudes)
            .unwrap_or_default();
        let recovery = Aptitudes::bias(skills.recovery);
        let endurance = Aptitudes::bias(skills.endurance);
        let s = &mut self.resilience;
        if s.walking && moving {
            s.walk_s += dt;
        }

        // Realised aerobic work only. Terrain caps and an empty tank can
        // lower this even with the slider held at its maximum.
        let f = if moving { r.vo2r } else { 0. };
        let intensity = f / r.sustainable;
        // Use the same remaining headroom as reserve_power. Repeated
        // excursions all the way to the ceiling leave a longer trace.
        let band = self.engine.params.souffle.release_at.max(1e-6);
        let depleted = 1. - (self.state.souffle / band).clamp(0., 1.).sqrt();
        let hard = ramp(intensity, 0.90, 0.10) * ramp(f, 0.55, 0.15) * depleted.powi(2);
        let relief = (1. - intensity).clamp(0., 1.) * (1. + 0.35 * recovery);
        // Above the critical fraction, the last available watts are
        // disproportionately costly. Near exhaustion, headroom matters
        // only if the runner still produces near-threshold work.
        let excess = ramp(f, r.sustainable, 1. - r.sustainable);
        let strain = excess.powi(6).max(hard.powi(6));
        let tau = if strain > s.severe {
            420. * (1. + 0.25 * endurance)
        } else {
            900. / (0.50 + relief)
        };
        s.severe += (strain - s.severe) * -(-dt / tau).exp_m1();
        s.debt_s = (s.debt_s * (-dt * relief / 14400.).exp() + dt * hard * (1. - 0.30 * endurance))
            .min(21600.);

        // Recent absorption, not the last bite. A depleted internal store
        // alone is insufficient to force a runner out of a fed ultra.
        s.supply_g_h += (self.fuel.rate_g_h - s.supply_g_h) * -(-dt / 1800.).exp_m1();
        let empty = 1. - ramp(r.glycogen_frac, 0.01, 0.07);
        let short = 1. - ramp(s.supply_g_h, 8., 24.);
        // Even shuffling still needs some fuel. A genuine rest allows
        // recovery, a forced walk alone cannot restore empty stores.
        let fuel = if moving {
            empty * short * (0.35 + 0.65 * ramp(f, 0.15, 0.25))
        } else {
            0.
        };
        let dry = self
            .hydration
            .as_ref()
            .map_or(0., |h| h.deficit_after_stomach());
        // A slow but improving fluid balance after a stop is different
        // from the same deficit that continues to grow. Never give this
        // relief to runners whose balance has only stabilised.
        s.recent_deficit += (dry - s.recent_deficit) * -(-dt / 900.).exp_m1();
        let improving = ramp(s.recent_deficit - dry, 0., 0.002);
        // Moderate losses already affect pace. Give them much less
        // weight than severe, unresolved losses in the failure model.
        let water = ramp(dry, 0.045, 0.035).powi(2) * (1. - 0.90 * improving);
        let gut = ramp(self.nutrition.gut_load, 0.68, 0.32);
        let wear = self.fatigue.legs.max(self.endurance.peripheral);
        let exhaustion = ramp(s.debt(), 0.75, 0.25) * ramp(wear, 0.5, 0.4);
        let stressors = [
            (Cause::Energy, fuel),
            (Cause::Water, water),
            (Cause::Gut, gut),
            (Cause::Exhaustion, exhaustion),
        ];
        let (cause, peak) = stressors
            .into_iter()
            .max_by(|a, b| a.1.total_cmp(&b.1))
            .unwrap();
        let combined = stressors.iter().map(|p| p.1).sum::<f64>() - peak;
        let severity = (peak + 0.45 * combined - 0.10).max(0.)
            * (1. + 0.35 * self.fatigue.thermal + 0.20 * wear + 0.25 * s.debt());
        let tolerance = 1. + 0.20 * endurance + 0.15 * recovery;
        s.respond(cause, severity, tolerance, 0.35 + relief, dt);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::physio::model::{tests::athlete, Conditions, Engine};

    fn sample() -> (Realiste, Readout) {
        let mut r = Realiste::new(Engine::new(athlete()));
        r.control.set_intensity(100);
        let at = Conditions {
            slope: 0.,
            altitude_m: 0.,
            m_tech: 1.,
            moving: true,
        };
        let frame = r
            .engine
            .instant(&r.state, r.effort(false).0, at, &r.mods_now());
        (r, frame)
    }

    #[test]
    fn severe_cost_tracks_realised_work_and_recovers_gradually() {
        let (mut runner, mut frame) = sample();
        let mut capped = runner.clone();
        let mut steady = runner.clone();
        let mut single = runner.clone();
        frame.vo2r = 1.;
        single.sustain(&frame, true, 420.);
        for _ in 0..420 {
            runner.sustain(&frame, true, 1.);
        }
        let peak = runner.resilience.severe;
        assert!((peak - single.resilience.severe).abs() < 1e-10);
        assert!(peak > 0.5 && peak < 1.);
        frame.vo2r = 0.90;
        steady.sustain(&frame, true, 420.);
        assert!(steady.resilience.severe < peak);
        frame.vo2r = 0.4;
        capped.sustain(&frame, true, 420.);
        assert_eq!(capped.resilience.severe, 0.);
        runner.sustain(&frame, false, 300.);
        assert!(runner.resilience.severe > 0. && runner.resilience.severe < peak);
        runner.finish();
        assert_eq!(runner.resilience.severe, 0.);
    }

    #[test]
    fn slow_debt_uses_real_work_and_headroom_and_decays_at_rest() {
        let (mut r, mut frame) = sample();
        r.state.souffle = 0.;
        let mut eased = r.clone();
        eased.state.souffle = 0.1;
        frame.vo2r = frame.sustainable;
        for _ in 0..14400 {
            r.sustain(&frame, true, 1.);
            eased.sustain(&frame, true, 1.);
        }
        let debt = r.resilience.debt();
        assert!(debt > 0.5 && eased.resilience.debt() < debt);
        assert!(r.resilience.extra_cost() > eased.resilience.extra_cost());
        r.sustain(&frame, false, 300.);
        assert!(r.resilience.debt() < debt && r.resilience.debt() > 0.);
        r.finish();
        assert_eq!(r.resilience.debt(), 0.);
    }

    #[test]
    fn low_stores_are_not_an_automatic_withdrawal() {
        let (mut fed, mut frame) = sample();
        frame.glycogen_frac = 0.;
        frame.vo2r = 0.40;
        let mut hungry = fed.clone();
        fed.fuel.rate_g_h = 60.;
        fed.resilience.supply_g_h = 60.;
        for _ in 0..7200 {
            fed.sustain(&frame, true, 1.);
            hungry.sustain(&frame, !hungry.resilience.stopped(), 1.);
        }
        assert_eq!(fed.resilience.pressure, 0.);
        assert_eq!(hungry.resilience.retired, Some(Cause::Energy));
        assert_eq!(hungry.resilience.rest_s, 300.);
        assert!(hungry.resilience.walk_s > 0.);
    }

    #[test]
    fn digestive_recovery_prevents_retirement_and_releases_the_walking_cap() {
        let (mut r, frame) = sample();
        r.nutrition.gut_load = 1.;
        for _ in 0..1800 {
            r.sustain(&frame, true, 1.);
        }
        assert!(r.resilience.walking && r.resilience.stopped());
        assert_eq!(r.resilience.cause, Some(Cause::Gut));
        let mut m = Modifiers {
            v_max_mps: Some(0.7),
            ..Default::default()
        };
        r.resilience.constrain(&mut m);
        assert!(m.walk_only);
        assert_eq!(m.v_max_mps, Some(0.7));
        r.nutrition.gut_load = 0.;
        for _ in 0..1200 {
            r.sustain(&frame, false, 1.);
        }
        assert!(!r.resilience.walking && !r.resilience.stopped());
        assert_eq!(r.resilience.rest_s, 300.);
        assert_eq!(r.resilience.cause, None);
    }

    #[test]
    fn tolerance_changes_time_to_failure_without_frame_rate_dependence() {
        let elapsed = |tol, dt| {
            let mut s = Resilience::default();
            let mut t = 0.;
            while s.retired.is_none() && t < 6000. {
                s.respond(Cause::Exhaustion, 1., tol, 1., dt);
                t += dt;
            }
            assert_eq!(s.retired, Some(Cause::Exhaustion));
            assert_eq!(s.stops, 1);
            assert_eq!(s.rest_s, 300.);
            t
        };
        assert!((elapsed(1., 1.) - elapsed(1., 0.1)).abs() <= 1.);
        assert!(elapsed(0.75, 1.) < elapsed(1.25, 1.));
    }
}
