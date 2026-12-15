//! Continuous-intensity gameplay. Coefficients here are simulation tunings,
//! not measured athlete parameters. A probe reads the same snapshot as a
//! committed step, but only a committed step advances the six loads.
use super::{
    model::{muscle_fatigue, vo2max_at, Conditions, Effort, Modifiers, Readout},
    session::Realiste,
    thermique::ThermalState,
};

#[derive(Clone, Copy, Debug, Default, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct Fatigue {
    pub cardio: f64,
    pub legs: f64,
    pub arms: f64,
    pub mental: f64,
    pub gut: f64,
    pub thermal: f64,
}

impl Fatigue {
    pub fn sum(self) -> f64 {
        self.cardio + self.legs + self.arms + self.mental + self.gut + self.thermal
    }
}

/// Signed contributions in fractions of aerobic reserve, after saturation.
#[derive(Clone, Copy, Debug, Default, serde::Serialize)]
pub struct Load {
    pub moving: bool,
    pub base: f64,
    pub grade: f64,
    pub terrain: f64,
    pub altitude: f64,
    pub pack: f64,
    pub poles: f64,
    pub fatigue: f64,
    // These are fractions of mechanical cost or load, not reserve.
    pub costs: Fatigue,
    pub poles_cost: f64,
    pub leg_relief: f64,
    pub using_poles: bool,
}

impl Load {
    pub fn demand(self) -> Effort {
        Effort {
            vo2r: self.base
                + self.grade
                + self.terrain
                + self.altitude
                + self.pack
                + self.poles
                + self.fatigue,
        }
    }
}

fn approach(x: &mut f64, target: f64, dt: f64, rise_s: f64, fall_s: f64) {
    let target = target.clamp(0., 1.);
    let tau = if target > *x { rise_s } else { fall_s };
    *x += (target - *x) * (1. - (-dt.max(0.) / tau).exp());
}

impl Realiste {
    pub(super) fn performance(&self, effort: Effort, at: Conditions, mods: &mut Modifiers) -> Load {
        let f = effort.vo2r;
        let mut l = Load {
            moving: at.moving,
            base: f,
            ..Load::default()
        };
        if self.control.intensity.is_none() || !at.moving {
            return l;
        }
        let a = &self.engine.athlete;
        let p = self.engine.params;
        let (alt, _) = vo2max_at(p, a.vo2max, at.altitude_m);
        let tech = (at.m_tech - 1.).clamp(0., 0.7);
        let up = (at.slope / 0.20).clamp(0., 1.);
        let down = (-at.slope / 0.18).clamp(0., 1.);
        let q = self.fatigue;
        l.using_poles = !self.hands_required
            && self
                .gear
                .as_ref()
                .is_some_and(|g| g.equip.batons && !g.equip.piolet && g.sac.batons.emporte);
        if l.using_poles {
            // Swinging on the flat costs a little. Tired arms progressively
            // lose leverage. The mass is already included even when stowed.
            let leverage = 1. - 0.8 * q.arms;
            l.poles_cost = 0.015 - leverage * (0.095 * up + down * (0.025 + 0.05 * tech));
            l.leg_relief = leverage * (0.26 * up + down * (0.20 + 0.18 * tech));
            mods.eccentric_relief = l.leg_relief;
        }
        l.costs = Fatigue {
            cardio: 0.09 * q.cardio,
            legs: (0.10 + 0.07 * up + 0.05 * down) * q.legs * (1. - l.leg_relief),
            arms: (if l.using_poles { 0.08 } else { 0.012 }) * q.arms,
            mental: (0.055 + 0.10 * tech) * q.mental,
            gut: 0.12 * q.gut,
            thermal: 0.13 * q.thermal,
        };
        mods.cost_delta = l.costs.sum() + l.poles_cost;
        let grade = at.slope.clamp(-0.09, 0.3);
        let terrain = 0.25 * tech;
        let altitude = 0.45 * (1. - alt / a.vo2max.max(1.)).clamp(0., 0.35);
        let pack = 0.5 * (mods.carried_kg / a.mass_kg.max(1.)).clamp(0., 0.4);
        let fatigue = 0.08 * muscle_fatigue(p, self.state.ecc_m) + 0.45 * l.costs.sum();
        let poles = 0.45 * l.poles_cost;
        let strain = grade + terrain + altitude + pack + fatigue + poles;
        // Scale all contributions together so their sum remains exact at
        // the ceiling, with a monotonic response to the slider.
        let k = 2. * f * (1. - f) * 0.48 / strain.max(0.48);
        l.grade = grade * k;
        l.terrain = terrain * k;
        l.altitude = altitude * k;
        l.pack = pack * k;
        l.fatigue = fatigue * k;
        l.poles = poles * k;
        l
    }

    pub(super) fn accumulate(&mut self, at: Conditions, r: &Readout, dt: f64) {
        let l = self.last_load;
        let f = if at.moving { r.vo2r } else { 0. };
        let up = (at.slope / 0.2).clamp(0., 1.);
        let down = (-at.slope / 0.2).clamp(0., 1.);
        let tech = ((at.m_tech - 1.) / 0.7).clamp(0., 1.);
        let axe = self.gear.as_ref().is_some_and(|g| g.equip.piolet);
        // Clothing comfort alone misses heat exposure in a light outfit.
        // Prefer the weather engine's apparent temperature to the raw air.
        let p = self.engine.params;
        let temp = self
            .mods
            .apparent_c
            .or_else(|| self.thermal.as_ref()?.weather.map(|w| w.t_c));
        let heat = super::model::thermal_hr_bpm(p, temp, false) / p.fc_chaleur.plafond_bpm.max(1.);
        let clothing = match self.thermal.as_ref().map(|t| t.state()).unwrap_or_default() {
            ThermalState::Confort => 0.,
            ThermalState::Froid => 0.65,
            ThermalState::Chaud => 0.55 + 0.45 * f,
        };
        let stress = clothing.max(heat * (0.50 + 0.50 * f));
        let water = self.hydration.as_ref().map_or(0., |h| h.gastric_l);
        let food =
            self.fuel.pending_g() / self.engine.params.alimentation.seuil_digestion_g.max(1.);
        let reserve = self.state.glycogen_g / self.engine.athlete.glycogen0_g.max(1.);
        let q = &mut self.fatigue;
        let legs = f * (0.50 + 0.54 * up + 0.75 * down + 0.25 * tech) * (1. - l.leg_relief);
        let arms = if l.using_poles {
            f * (0.34 + 0.70 * up + 0.45 * down)
        } else if axe || self.hands_required {
            0.65 * f
        } else {
            0.
        };
        approach(&mut q.cardio, (f - 0.42) * 1.85, dt, 1500., 240.);
        approach(&mut q.legs, legs, dt, 3200., 1200.);
        approach(&mut q.arms, arms, dt, 1950., 540.);
        approach(
            &mut q.mental,
            f * (0.40 + 0.65 * tech + (0.45 - reserve).max(0.) + 0.3 * stress),
            dt,
            5100.,
            1800.,
        );
        approach(
            &mut q.gut,
            (food + water - 0.72) * (0.4 + f * f),
            dt,
            180.,
            420.,
        );
        approach(&mut q.thermal, stress, dt, 900., 540.);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::physio::{
        materiel::{GearRun, MaterielSac},
        model::{tests::athlete, Engine},
        session::StepInput,
    };

    fn runner(equipped: bool) -> Realiste {
        let mut rt = Realiste::new(Engine::new(athlete()));
        rt.control.set_intensity(65);
        let mut sac = MaterielSac::default();
        sac.batons.emporte = true;
        let mut gear = GearRun::new(sac);
        gear.equip.batons = equipped;
        rt.gear = Some(gear);
        rt
    }

    fn input(slope: f64) -> StepInput {
        StepInput {
            at: Conditions {
                slope,
                altitude_m: 1500.,
                m_tech: 1.2,
                moving: true,
            },
            dt: 1.,
            boost: false,
            pos: [0.; 3],
            moved_m: 2.,
        }
    }

    #[test]
    fn leverage_depends_on_grade_and_arm_fatigue_at_equal_pack_mass() {
        for slope in [0., 0.20, -0.20] {
            let mut off = runner(false);
            let mut on = runner(true);
            let step = input(slope);
            assert_eq!(off.mods_now().carried_kg, on.mods_now().carried_kg);
            let a = off.step(step).readout;
            let probe = on.speed(on.effort(false).0, step.at);
            assert_eq!(on.fatigue, Fatigue::default());
            let b = on.step(step).readout;
            assert_eq!(b.speed_mps, probe);
            if slope == 0. {
                assert!(b.speed_mps < a.speed_mps);
                assert!(b.vo2r > a.vo2r);
            } else {
                if slope > 0. {
                    assert!(b.speed_mps > a.speed_mps);
                }
                assert!(b.vo2r < a.vo2r);
                assert!(on.fatigue.legs < off.fatigue.legs);
                let mut tired = runner(true);
                tired.fatigue.arms = 0.9;
                tired.step(step);
                assert!(tired.last_load.leg_relief < on.last_load.leg_relief);
            }
            if slope < 0. {
                assert!(on.state.ecc_m < off.state.ecc_m);
            }
            assert!(on.fatigue.arms > off.fatigue.arms);
        }
    }

    #[test]
    fn each_load_affects_pace_and_effort_and_caps_are_respected() {
        let step = input(0.06);
        let base = runner(true).step(step).readout;
        for i in 0..6 {
            let mut rt = runner(true);
            let q = &mut rt.fatigue;
            *[
                &mut q.cardio,
                &mut q.legs,
                &mut q.arms,
                &mut q.mental,
                &mut q.gut,
                &mut q.thermal,
            ][i] = 0.7;
            let r = rt.step(step).readout;
            assert!(
                r.vo2r > base.vo2r && r.speed_mps < base.speed_mps,
                "load {i}"
            );
            assert_eq!(r.vo2r, rt.last_load.demand().vo2r);
            rt.mods.v_max_mps = Some(0.5);
            assert!(rt.step(step).readout.speed_mps <= 0.5);
        }
    }

    #[test]
    fn different_recovery_rates_pause_and_reset() {
        let mut rt = runner(true);
        let mut step = input(0.17);
        for _ in 0..1500 {
            rt.step(step);
        }
        let full = rt.fatigue;
        assert!(full.legs > 0. && full.arms > 0. && full.mental > 0.);
        rt.paused = true;
        rt.step(step);
        assert_eq!(rt.fatigue, full);
        rt.paused = false;
        rt.gear.as_mut().unwrap().equip.batons = false;
        rt.step(step);
        assert!(rt.fatigue.arms < full.arms);
        step.at.moving = false;
        step.moved_m = 0.;
        for _ in 0..300 {
            rt.step(step);
        }
        let q = rt.fatigue;
        assert!(q.cardio / full.cardio < q.arms / full.arms);
        assert!(q.arms / full.arms < q.legs / full.legs);
        assert!(q.legs / full.legs < q.mental / full.mental);
        assert!(q.mental < full.mental);
        rt.finish();
        assert_eq!(rt.fatigue, Fatigue::default());
    }
}
