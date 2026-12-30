//! Sustained effort and failed recovery, integrated on the simulation clock.
//! These are game calibration parameters, not clinical thresholds. See docs/abandon-ultra.md.
use super::{
    aptitudes::Aptitudes,
    model::{Modifiers, Readout},
    session::Realiste,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub enum Cause {
    Water,
    Energy,
    Gut,
    Exhaustion,
    Hypothermia,
}

impl Cause {
    pub fn label(self) -> &'static str {
        match self {
            Self::Water => "déficit hydrique persistant",
            Self::Energy => "réserves et apports insuffisants",
            Self::Gut => "troubles digestifs persistants",
            Self::Exhaustion => "épuisement prolongé",
            Self::Hypothermia => "hypothermie sévère",
        }
    }
}

#[derive(Clone, Copy, Debug, Default, serde::Serialize, serde::Deserialize)]
pub struct Resilience {
    // Seconds of near-threshold work on a depleted reserve, with slow decay.
    debt_s: f64,
    // Short-term loss of economy from severe work, independent of stored fuel.
    severe: f64,
    /// Persistent loss of leg function within this run, not a clinical injury.
    pub damage: f64,
    /// Residual fractional restriction of gastric emptying after severe work.
    pub gut_drag: f64,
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
    /// Energy shortage after accounting for recently absorbed food.
    pub fn hunger(&self, reserve: f64) -> f64 {
        (1. - ramp(reserve, 0.01, 0.07)) * (1. - ramp(self.supply_g_h, 8., 24.))
    }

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
        // Move part of the old immediate charge to lasting recruitment damage.
        0.035 * self.severe.powi(3)
            + 0.020 * self.damage
            + 0.10 * self.debt().powi(2)
            + 0.18 * ramp(self.pressure, 0.1, 0.9)
    }

    // Only the high-load part is persistent. Ordinary vertical loss is
    // already counted as eccentric work by the energy model.
    pub(super) fn overload_legs(&mut self, uphill: f64, braking: f64, frame: &Readout, dt: f64) {
        if !(dt > 0. && dt.is_finite() && frame.speed_mps > 0.) {
            return;
        }
        let impacts = braking * ramp(frame.speed_mps, 4., 1.5).powi(2);
        // Brief, high-power strides can precede the slow oxygen response.
        // On easing off, lingering strain only counts with continued work.
        let burst = 0.5 * ramp(frame.vo2r, 0.82, 0.18).powi(2);
        let sustained = self.severe.powi(2) * ramp(frame.vo2r, 0.35, 0.30);
        let work = burst.max(sustained) * (0.15 + 0.25 * uphill + braking);
        let dose = (work + impacts) * dt / 10800.;
        self.damage += (1. - self.damage) * -(-dose).exp_m1();
    }

    fn release_if_recovered(&mut self) {
        if self.pressure < 0.1 {
            self.attempted = false;
            self.walking = false;
            if self.recovery_s == 0. {
                self.cause = None;
            }
        }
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
        self.release_if_recovered();
        if self.pressure >= 0.30 {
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
    /// Update before water and carbohydrate passage, with the same prior
    /// realised work sample for both the immediate and lingering effects.
    pub(super) fn gastric_restriction(&mut self, recent: f64, dt: f64) -> f64 {
        let skills = self
            .profile
            .as_ref()
            .map(|p| p.aptitudes)
            .unwrap_or_default();
        let recovery = Aptitudes::bias(skills.recovery);
        let sensitivity = 1. - 0.25 * Aptitudes::bias(skills.digestion);
        let dry = self
            .hydration
            .as_ref()
            .map_or(0., |h| h.deficit_after_stomach());
        let hard = ramp(recent, 0.78, 0.22);
        let band = self.engine.params.souffle.release_at.max(1e-6);
        let depleted = 1. - (self.state.souffle / band).clamp(0., 1.).sqrt();
        let drive = hard.max(depleted.powi(2) * ramp(recent, 0.60, 0.22));
        let drag = (drive
            * sensitivity
            * (0.25 + 0.08 * self.fatigue.thermal + 0.06 * ramp(dry, 0.01, 0.03)))
        .min(0.45);
        let s = &mut self.resilience;
        let tau = if drag > s.gut_drag {
            300.
        } else {
            600. / (1. - 0.5 * recent.clamp(0., 1.) + 0.15 * recovery)
        };
        if dt > 0. && dt.is_finite() {
            s.gut_drag += (drag - s.gut_drag) * -(-dt / tau).exp_m1();
        }
        // Never add the same restriction twice as it lingers.
        let acute = hard * (0.18 + 0.17 * self.state.overload);
        acute.max(s.gut_drag) + 0.12 * s.debt()
    }

    pub fn hunger(&self) -> f64 {
        self.resilience
            .hunger(self.state.glycogen_g / self.engine.athlete.glycogen0_g.max(1.))
    }

    pub(super) fn sustain(&mut self, r: &Readout, moving: bool, dt: f64) {
        if !(dt > 0. && dt.is_finite()) || self.resilience.retired.is_some() {
            return;
        }
        let (cause, severity, tolerance, recovery) = self.strain(r, moving, dt);
        self.resilience
            .respond(cause, severity, tolerance, recovery, dt);
    }

    /// Time away may clear a forced stop, but cannot create a new one,
    /// cause a retirement or add to the recorded stop duration.
    pub(super) fn recover_resilience(&mut self, r: &Readout, dt: f64) {
        let (_, severity, _, recovery) = self.strain(r, false, dt);
        let s = &mut self.resilience;
        s.recovery_s = (s.recovery_s - dt).max(0.);
        if severity == 0. {
            s.pressure = (s.pressure - dt * recovery / 1800.).max(0.);
        }
        s.release_if_recovered();
    }

    fn strain(&mut self, r: &Readout, moving: bool, dt: f64) -> (Cause, f64, f64, f64) {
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
        let hunger = s.hunger(r.glycogen_frac);
        // Even shuffling still needs some fuel. A genuine rest allows
        // recovery, a forced walk alone cannot restore empty stores.
        let fuel = if moving {
            // Even at walking pace, pushing on unfed has a cost.
            let mental = &mut self.fatigue.mental;
            *mental += (1. - *mental) * -(-dt * hunger / 1800.).exp_m1();
            hunger * (0.65 + 0.65 * ramp(f, 0.15, 0.25))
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
        (cause, severity, tolerance, 0.35 + relief)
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
    fn feeding_during_forced_rest_can_save_a_slow_walker() {
        let (mut run, mut frame) = sample();
        frame.glycogen_frac = 0.;
        frame.vo2r = 0.12;
        for _ in 0..4000 {
            run.sustain(&frame, true, 1.);
            if run.resilience.stopped() {
                break;
            }
        }
        assert_eq!(run.resilience.recovery_s, 300.);
        assert!(run.fatigue.mental > 0.5);
        let mut hungry = run.clone();
        run.fuel.rate_g_h = 60.;
        for _ in 0..7200 {
            for runner in [&mut run, &mut hungry] {
                runner.sustain(&frame, !runner.resilience.stopped(), 1.);
            }
        }
        assert_eq!(hungry.resilience.retired, Some(Cause::Energy));
        assert_eq!(run.resilience.hunger(0.), 0.);
        assert!(!run.resilience.walking && !run.resilience.stopped());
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
