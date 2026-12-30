//! Continuous-intensity gameplay. Coefficients here are simulation tunings,
//! not measured athlete parameters. A probe reads the same snapshot as a
//! committed step, but only a committed step advances the acute and slow loads.
use super::{
    aptitudes::Aptitudes,
    model::{adapted_vo2max, braking_dose, muscle_fatigue, Conditions, Effort, Modifiers, Readout},
    session::{Realiste, StepInput},
    support::Support,
};

// Mechanical unloading at skill 75 with fresh arms and fitted poles.
// Grade is rise/run. Keep oxygen cost and downhill braking independent.
fn uphill_support(grade: f64) -> f64 {
    match grade {
        g if g <= 0. => 0.,
        g if g < 0.05 => 0.40 * g,
        g if g < 0.15 => 0.02 + 0.60 * (g - 0.05),
        g if g < 0.20 => 0.08 + 0.80 * (g - 0.15),
        g if g < 0.25 => 0.12 + 0.60 * (g - 0.20),
        g if g < 0.35 => 0.15 + 0.50 * (g - 0.25),
        _ => 0.20,
    }
}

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
#[derive(Clone, Copy, Debug, Default, serde::Serialize, serde::Deserialize)]
pub struct Load {
    pub moving: bool,
    pub base: f64,
    pub grade: f64,
    pub terrain: f64,
    pub wind: f64,
    pub altitude: f64,
    pub pack: f64,
    pub poles: f64,
    pub fatigue: f64,
    // These are fractions of mechanical cost or load, not reserve.
    pub costs: Fatigue,
    pub poles_cost: f64,
    pub leg_relief: f64,
    pub using_poles: bool,
    /// Solved once per committed stride. Never persist a pose in a checkpoint.
    #[serde(skip)]
    pub support: Option<Support>,
    /// Instantaneous speed change versus level 3 at identical fatigue.
    pub skill_speed_delta: Option<f64>,
}

impl Load {
    pub fn demand(self) -> Effort {
        Effort {
            vo2r: self.base
                + self.grade
                + self.terrain
                + self.wind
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

// Treadmill anchor at 21.5 km/h relative air speed (PMID 38867667).
// Vector drag projected on travel. Subtract self-generated drag already
// included in the calm running economy. Limit extrapolation in gusts.
pub fn wind_cost(speed: f64, body_wind: f64, alignment: f64) -> f64 {
    let along = speed + body_wind * alignment;
    let relative = super::thermique::air_speed(speed, body_wind, alignment);
    let anchor = (21.5_f64 / 3.6).powi(2);
    let coefficient = if along >= 0. { 0.022 } else { 0.031 };
    ((coefficient * relative * along - 0.022 * speed * speed) / anchor).clamp(-0.06, 0.12)
}

/// Prepared by Aventure for this step only. Neutral in all other modes.
#[derive(Clone, Copy, Debug, Default)]
pub(crate) struct AdventureBenefit {
    pub economy: f64,
    pub portage: f64,
    pub muscle: f64,
    pub foothold: f64,
    pub training: [f64; 3],
}

/// Local muscle recruitment and mental demand at the realised aerobic intensity.
#[derive(Clone, Copy, Debug)]
pub(crate) struct ClimbingWork {
    pub mental: f64,
    pub arms: f64,
    pub legs: f64,
}

/// Persistent arm loads. Acute fatigue remains in Fatigue for old saves.
/// Rates are gameplay choices in simulated hours, not injury predictions.
#[derive(Clone, Copy, Debug, Default, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct ArmLoads {
    pub deep: f64,
    pub damage: f64,
}

impl ArmLoads {
    pub(crate) fn valid(self) -> bool {
        (0. ..=1.).contains(&self.deep) && (0. ..=1.).contains(&self.damage)
    }

    pub(crate) fn recover(&mut self, hours: f64) {
        self.deep *= (-hours / 4.).exp2();
        self.damage *= (-hours / 18.).exp2();
    }

    fn advance(&mut self, use_rate: f64, support: f64, dt: f64, sleeping: bool) {
        if dt <= 0. || !dt.is_finite() {
            return;
        }
        let hours = dt / 3600.;
        let effort = use_rate.clamp(0., 1.);
        if effort == 0. {
            if self.deep > 0. || self.damage > 0. {
                self.recover(hours * if sleeping { 2. } else { 1. });
            }
            return;
        }
        // Repeated support on descents and pulling with the hands load
        // the arms even below the intensity needed for hard swimming.
        let high = ((effort - 0.55) / 0.45).max(0.);
        let stress = high * high + effort * support;
        self.deep += (1. - self.deep) * -(-0.15 * hours * effort).exp_m1();
        self.damage += (1. - self.damage) * -(-0.06 * hours * stress).exp_m1();
    }
}

impl Realiste {
    pub fn arm_loads(&self) -> [f64; 3] {
        [self.fatigue.arms, self.arms.deep, self.arms.damage]
    }

    fn arm_fatigue(&self) -> f64 {
        let acute = self.fatigue.arms;
        if self.legacy_arms || self.arms == ArmLoads::default() {
            return acute;
        }
        1. - (1. - acute) * (1. - 0.55 * self.arms.deep) * (1. - 0.65 * self.arms.damage)
    }

    // With poles the feet still bear most of the load. Only a fraction
    // of persistent arm fatigue limits that optional support.
    fn pole_fatigue(&self) -> f64 {
        let acute = self.fatigue.arms;
        acute + 0.20 * (self.arm_fatigue() - acute)
    }

    fn cushioning(&self, slope: f64) -> f64 {
        self.gear
            .as_ref()
            .map_or(0., |g| g.cushioning((-slope / 0.18).clamp(0., 1.)))
    }

    // The existing three loads already affect cost, power and downhill speed.
    // Combine only for readings and incidents, never as input to accumulation.
    pub fn leg_loads(&self) -> [f64; 3] {
        let eccentric = muscle_fatigue(self.engine.params, self.state.ecc_m);
        [
            self.fatigue.legs,
            self.endurance.peripheral,
            self.resilience.damage.max(eccentric),
        ]
    }

    pub fn visible_fatigue(&self) -> Fatigue {
        let mut result = self.fatigue;
        result.arms = self.arm_fatigue();
        if !self.legacy_legs {
            let [acute, deep, damage] = self.leg_loads();
            // The slower loads consume a share of the remaining capacity.
            result.legs = 1. - (1. - acute) * (1. - 0.55 * deep) * (1. - 0.65 * damage);
        }
        result
    }

    pub(crate) fn recover_leg_damage(&mut self, seconds: f64, sleeping: bool) {
        if seconds <= 0. {
            return;
        }
        let hours = if sleeping { 12. } else { 24. };
        let left = (-seconds / (hours * 3600.)).exp2();
        self.resilience.damage *= left;
        // Only equivalent braking load recovers. Never alter the actual D-.
        self.state.ecc_m *= left;
    }

    /// Legacy course pace replaces fitted efficiency. A pulse-only
    /// adjustment is independent. Use the same selection in the pilot.
    pub(super) fn profile_efficiency(&self, at: Conditions, mods: &Modifiers) -> Option<f64> {
        let legacy = self.personal.bounded();
        self.profile
            .as_ref()
            .filter(|_| {
                !mods.swimming && legacy.climb == 0. && legacy.descent == 0. && legacy.late == 0.
            })
            .map(|p| p.efficiency.factor(mods.trail.unwrap_or(at.m_tech > 1.)))
    }

    fn downhill(&self, swimming: bool) -> super::downhill::Downhill {
        self.profile
            .as_ref()
            .filter(|_| !swimming)
            .map(|p| p.downhill)
            .unwrap_or_default()
    }

    pub(super) fn skills(&self) -> Aptitudes {
        self.profile
            .as_ref()
            .map_or_else(Aptitudes::default, |p| p.aptitudes)
    }

    // A personal late pace correction already explains some of the
    // observed dispersion. Fade out the new redistribution at its bound.
    fn generic_durability(&self) -> f64 {
        1. - self.personal.bounded().late.abs() / 0.10
    }

    fn duration_load(&self) -> f64 {
        // Progressively relevant between 15 minutes and 3 hours of movement.
        ((self.state.moving_s - 900.) / 9900.).clamp(0., 1.)
    }

    /// Gameplay calibration for distance covered at equal metabolic power.
    /// General endurance matters late, local endurance only on its slope.
    /// Heat, digestion and incomplete recovery can only slow the runner.
    fn stride_delta(&self, at: Conditions, using_poles: bool, skills: Aptitudes) -> f64 {
        let b = Aptitudes::bias;
        let q = self.fatigue;
        let up = (at.slope / 0.20).clamp(0., 1.);
        let down = (-at.slope / 0.18).clamp(0., 1.);
        let technical = ((at.m_tech - 1.) / 0.7).clamp(0., 1.);
        let slope = (0.145 * up * b(skills.climb) + 0.13 * down * b(skills.descent))
            * (0.78 + 0.55 * q.legs);
        let poles = if using_poles {
            0.012 * (up + down) * (1. - 0.8 * self.pole_fatigue()) * b(skills.poles)
        } else {
            0.
        };
        let terrain = 0.07 * technical * b(skills.technique);
        // Spread the same endurance allowance over an ultra. An athlete
        // with a fitted late-pace residual retains its original reference.
        let duration = self.duration_load();
        let ultra = ((self.state.moving_s - 10800.) / 61200.).clamp(0., 1.);
        let generic = self.generic_durability();
        let endurance =
            (0.11 * duration - generic * 0.06 * (duration - ultra)) * b(skills.endurance);
        let endurance = endurance
            + generic
                * self.endurance.late_response(
                    self.state.moving_s,
                    self.state.ecc_m,
                    b(skills.endurance),
                );
        let gut = 0.15 * q.gut * (1. - 0.75 * b(skills.digestion));
        // A separate metabolic cost already grows with thermal fatigue.
        // Taper the additional stride penalty at the comfort boundary
        // and saturate it during prolonged climbs in the heat.
        let overload = self.thermal.as_ref().map_or(0., |t| t.overheat());
        let exposure = self.mods.apparent_c.map_or(0., |t| {
            ((t - self.engine.params.fc_chaleur.seuil_ressenti_c) / 5.).clamp(0., 1.)
        });
        let heat_load = self.heat_load();
        let penalty = (overload * 0.10 * heat_load).max(exposure * 0.04 * (heat_load / 0.4).tanh());
        let heat = penalty * (1. - 0.75 * b(skills.heat));
        // The metabolic ceiling already drops with overload. Taper the
        // overlapping stride charge as lasting mechanical damage takes over.
        let overload = self.state.overload;
        let acute = if self.mods.swimming {
            overload
        } else {
            overload / (1. + 2.25 * (overload - 0.15).max(0.))
        };
        let recovery =
            (0.080 * (1. - self.state.souffle) + 0.05 * acute) * (1. - 0.75 * b(skills.recovery));
        // Saturate smoothly so stacking specialities cannot erase the
        // physical costs of a steep, hot, technical high-altitude course.
        // Bounded sensitivity, never extrapolate a linear stimulant boost.
        let dose = self.fuel.caffeine_mg / self.engine.athlete.mass_kg.max(1.);
        let caffeine = 0.012 * (dose / 3.).clamp(0., 1.) * ((6. - dose) / 2.).clamp(0., 1.);
        let sum = caffeine + slope + poles + terrain + endurance - gut - heat - recovery;
        const MAX: f64 = 0.24;
        MAX * (sum / MAX).tanh()
    }

    pub(super) fn performance(&self, effort: Effort, at: Conditions, mods: &mut Modifiers) -> Load {
        self.performance_for(effort, at, mods, self.skills())
    }

    /// Probe only. Account for all ceilings and the same pre-step state.
    pub(super) fn reference_speed(
        &self,
        effort: Effort,
        at: Conditions,
        mut mods: Modifiers,
    ) -> Option<f64> {
        if !at.moving || self.control.intensity.is_none() || self.skills() == Aptitudes::default() {
            return None;
        }
        let load = self.performance_for(effort, at, &mut mods, Aptitudes::default());
        let v = self
            .engine
            .instant(&self.state, load.demand(), at, &mods)
            .speed_mps;
        (v > 0.).then_some(v)
    }

    fn apply_wind(&self, effort: Effort, at: Conditions, mods: &mut Modifiers) -> f64 {
        if let (Some(w), Some(direction)) = (mods.wind_mps, mods.wind_alignment) {
            if w > 0. && at.moving && !mods.swimming {
                let calm = self.engine.instant(&self.state, effort, at, mods).speed_mps;
                let body = super::thermique::body_wind_mps(&self.engine.params.vetements, w);
                let drag = wind_cost(calm, body, direction);
                mods.cost_delta += drag;
                return drag;
            }
        }
        0.
    }

    fn performance_for(
        &self,
        effort: Effort,
        at: Conditions,
        mods: &mut Modifiers,
        skills: Aptitudes,
    ) -> Load {
        let f = effort.vo2r;
        mods.pace_factor = self.profile_efficiency(at, mods);
        let mut l = Load {
            moving: at.moving,
            base: f,
            ..Load::default()
        };
        if self.control.intensity.is_none() {
            mods.cost_delta += self.nutrition.penalty();
            // Fixed-zone ghosts keep the same effort, with speed adjusted for drag.
            self.apply_wind(effort, at, mods);
            return l;
        }
        let b = Aptitudes::bias;
        let mut q = self.fatigue;
        let downhill = self.downhill(mods.swimming);
        q.legs = downhill.legs(q.legs, self.state.elapsed_s);
        // An existing training/sleep debt fades while the race's own load
        // takes over. Never accumulate the starting deficit again each step.
        let initial = self
            .profile
            .as_ref()
            .map_or(0, |p| p.initial_fatigue.min(100));
        if initial > 0 {
            let residual = f64::from(initial) * 0.01 * (-self.state.elapsed_s / 43200.).exp();
            q.cardio += (1. - q.cardio) * 0.22 * residual;
            q.mental += (1. - q.mental) * 0.25 * residual;
        }
        let vigilance = self.sleep.vigilance(self.state.elapsed_s);
        // Replace part of the old generic mental burden, not a second
        // independent charge for the same hours. Never change muscle state.
        if !mods.swimming && (vigilance.exposure > 0. || mods.evening_alertness > 0.) {
            q.mental = (q.mental * (1. - 0.50 * vigilance.exposure.max(mods.evening_alertness))
                + 0.40 * vigilance.impairment)
                .min(1.);
        }
        mods.strain = (0.36 * q.cardio
            + 0.25 * q.legs
            + 0.08 * q.arms
            + 0.11 * q.mental
            + 0.08 * q.gut
            + 0.12 * q.thermal)
            .clamp(0., 1.);
        mods.power_loss = self.endurance.power_loss();
        mods.strain += (1. - mods.strain) * mods.power_loss;
        mods.personal = self.personal;
        mods.continuous_gait = true;
        mods.recovery_bonus = 0.55 * b(skills.recovery);
        if mods.recovery_bonus != 0. {
            mods.souffle_refill_scale =
                Some(mods.souffle_refill_scale.unwrap_or(1.) * (1. + mods.recovery_bonus));
        }
        mods.altitude_relief = 0.25 * b(skills.altitude);
        mods.heat_relief = 0.25 * b(skills.heat);
        mods.endurance_relief = 0.35 * b(skills.endurance) * self.duration_load();
        if !at.moving {
            return l;
        }
        let a = &self.engine.athlete;
        let p = self.engine.params;
        let (alt, _) = adapted_vo2max(p, a.vo2max, at.altitude_m, mods.altitude_relief);
        let tech = (at.m_tech - 1.).clamp(0., 0.7);
        let up = (at.slope / 0.20).clamp(0., 1.);
        let down = (-at.slope / 0.18).clamp(0., 1.);
        l.using_poles = !mods.swimming
            && !self.hands_required
            && self
                .gear
                .as_ref()
                .is_some_and(|g| g.equip.batons && !g.equip.piolet && g.sac.batons.emporte);
        // Whole-body strain above already includes acute arm work. Apply
        // persistent loads only to tasks that actually recruit the arms.
        let pulling = self.hands_required || self.gear.as_ref().is_some_and(|g| g.equip.piolet);
        if l.using_poles {
            q.arms = self.pole_fatigue();
        } else if mods.swimming || pulling {
            q.arms = self.arm_fatigue();
        }
        mods.stride_delta = self.stride_delta(at, l.using_poles, skills);
        // Skill still matters when power exceeds the terrain speed limit.
        // Braking can only lower this limit, and never changes gear rules.
        mods.braking = down
            * (0.08 * (1. - b(skills.descent)) + 0.04 * (tech / 0.7) * (1. - b(skills.technique)));
        // Minetti's metabolic optimum does not include foot placement. On
        // real trails the speed peak is closer to -8% (Liège, 2026).
        // Fresh legs allow more control. The effect of braking on
        // coordination persists even after acute leg strain has eased.
        let wear = muscle_fatigue(p, self.state.ecc_m);
        if !mods.swimming {
            let x = ((-at.slope - 0.05) / 0.11).clamp(0., 1.);
            let steep = x * x * (3. - 2. * x);
            // Commit more of the voluntary braking margin on a fast descent.
            // Gear, ground and the absolute speed ceiling still apply.
            let commitment = ((f - 0.55) / 0.45).clamp(0., 1.);
            let wear = wear + (1. - wear) * self.resilience.damage;
            let control = steep
                * (0.27 + 0.08 * tech + 0.08 * q.legs + 0.06 * wear)
                * (1. - 0.25 * b(skills.descent))
                * (1. - 0.20 * mods.trail_rhythm);
            // A small residual for time on feet. Most of the loss now
            // follows the work history, including recovery during stops.
            let late = ((self.state.moving_s - 10800.) / 36000.).clamp(0., 1.);
            let residual = self
                .thermal
                .as_ref()
                .map_or(0., |t| 0.05 * (t.dose_s / 7200.).clamp(0., 1.));
            let resistance = 1. - 0.35 * self.generic_durability() * b(skills.endurance);
            let durability = 0.006 * late * (1. - mods.evening_alertness)
                + self.endurance.stride_loss_at(mods.finish_drive) * resistance
                + residual;
            // Recover only part of the trail surcharge. Preserve mechanical
            // speed caps, the cost of the load and all fatigue terms.
            let rhythm = 1. + 0.45 * tech.min(0.15) * mods.trail_rhythm;
            // Only half the release is an economy gain. Reaching the
            // higher speed ceiling still requires more metabolic power.
            let stride = control * (1. - 0.20 * commitment);
            let braking = control * (1. - 0.40 * commitment);
            let factor = (1. - stride) * (1. - durability) * rhythm;
            if factor != 1. {
                mods.stride_delta = ((1. + mods.stride_delta) * factor - 1.).max(-0.5);
                mods.braking = 1. - (1. - mods.braking) * (1. - braking) * (1. - durability * down);
            }
        }
        if !mods.swimming && mods.personal != Default::default() {
            let (factor, descent) = mods.personal.pace(at.slope, self.state.moving_s);
            mods.stride_delta = ((1. + mods.stride_delta) * factor - 1.).max(-0.5);
            if descent != 0. {
                mods.braking = (1. - (1. - mods.braking) * (1. + descent)).clamp(0., 0.8);
            }
        }
        if let Some(g) = self.gear.as_ref().filter(|_| !mods.swimming) {
            mods.stride_delta -= g.sway(mods.carried_kg, down, tech);
            l.leg_relief = self.cushioning(at.slope);
        }
        let mut uphill_load = None;
        if l.using_poles {
            // Swinging on the flat costs a little. Tired arms progressively
            // lose leverage. The mass is already included even when stowed.
            let leverage = self.gear.as_ref().map_or(1., |g| g.pole_fit(at.slope))
                * (1. - 0.8 * q.arms)
                * (1. + 0.30 * b(skills.poles));
            // The energetic and mechanical responses have separate targets.
            // Grades are tangents, not degrees. Fresh savings emerge mainly
            // above 20 degrees. Tired legs can benefit earlier (PMID 40622586).
            let steep = ((at.slope - 0.34) / 0.14).clamp(0., 1.);
            let fresh = 0.010 * (at.slope / 0.34).clamp(0., 1.) + 0.022 * steep;
            let relief = 0.026 * (q.legs / 0.50).clamp(0., 1.) * up;
            let uphill = (fresh + relief).min(0.042);
            l.poles_cost =
                0.012 * (1. - up) * (1. - down) - leverage * (uphill + down * 0.008 * tech);
            // Retain the calibrated oxygen cost for a given fatigue level.
            // Only future leg loading benefits from the stronger slope curve.
            let transfer = 0.026 + 0.026 * ((f - 0.7) / 0.3).clamp(0., 1.);
            let scale = (1. - l.leg_relief) * leverage;
            if !self.legacy_poles && up > 0. {
                // leverage includes the skill multiplier (1.15 at 75).
                uphill_load = Some(l.leg_relief + scale * (uphill_support(at.slope) / 1.15));
            }
            l.leg_relief += scale * (transfer * up + down * (0.20 + 0.18 * tech));
        }
        if mods.swimming {
            l.leg_relief = 0.45;
            mods.stride_delta = 0.;
        }
        let cost_relief = l.leg_relief;
        if let Some(support) = uphill_load {
            l.leg_relief = support;
        }
        mods.eccentric_relief = 1.
            - (1. - l.leg_relief)
                * (1. - 0.35 * b(skills.descent) * down)
                * downhill.braking_factor();
        l.costs = Fatigue {
            cardio: 0.09 * q.cardio,
            legs: (0.10 + 0.07 * up + 0.05 * down) * q.legs * (1. - cost_relief),
            arms: (if mods.swimming {
                0.24
            } else if l.using_poles {
                0.08
            } else if !self.legacy_arms && pulling {
                0.10
            } else {
                0.012
            }) * q.arms,
            mental: (0.055 + 0.10 * tech) * q.mental * (1. - 0.70 * mods.finish_drive),
            gut: 0.12 * q.gut + self.nutrition.penalty(),
            thermal: 0.13 * q.thermal + self.thermal_loads.extra_cost,
        };
        let terrain_skill = if mods.swimming {
            0.
        } else {
            0.18 * tech * b(skills.technique)
        };
        if !mods.swimming {
            l.costs.legs += self.resilience.extra_cost();
        }
        let hypoxia = (1. - alt / a.vo2max.max(1.)).clamp(0., 0.35);
        let rough = if mods.swimming {
            0.
        } else {
            tech * (1. - 0.35 * b(skills.technique))
        };
        l.costs.cardio += q.cardio * (0.24 * hypoxia + 0.06 * q.thermal);
        l.costs.legs +=
            q.legs * rough * (0.10 + 0.10 * down + 0.08 * q.mental) * (1. - cost_relief);
        mods.cost_delta = l.costs.sum() + l.poles_cost - terrain_skill + 0.6 * rough * hypoxia;
        if at.moving && !mods.swimming {
            let benefit = self.adventure_benefit;
            // Keep the actual mass for braking, hydration and inventory.
            mods.cost_delta -=
                benefit.economy + benefit.portage * mods.equipment_cost(a.mass_kg).clamp(0., 0.4);
        }
        // A sudden climb calls for a short surge while the runner
        // adapts to the grade (same 60 s slope history as HR).
        let ramp = ((at.slope - self.state.slope_mean) / 0.20).clamp(0., 1.);
        let climb = if mods.swimming { 0. } else { 0.05 * up * ramp };
        let grade = at.slope.clamp(-0.09, 0.3) + climb;
        let terrain = if mods.swimming {
            0.18
        } else {
            0.25 * tech - 0.45 * terrain_skill
        };
        let altitude = 0.45 * (1. - alt / a.vo2max.max(1.)).clamp(0., 0.35);
        let pack = 0.5 * mods.equipment_cost(a.mass_kg).clamp(-0.04, 0.4);
        let fatigue = 0.08 * wear + 0.45 * l.costs.sum();
        let poles = 0.45 * l.poles_cost;
        let wind = 0.45 * self.apply_wind(effort, at, mods);
        let strain = grade + terrain + altitude + pack + fatigue + poles + wind;
        // Scale all contributions together so their sum remains exact at
        // the ceiling, with a monotonic response to the slider.
        let k = 2. * f * (1. - f) * 0.48 / strain.max(0.48);
        l.grade = grade * k;
        l.terrain = terrain * k;
        l.wind = wind * k;
        l.altitude = altitude * k;
        l.pack = pack * k;
        l.fatigue = fatigue * k;
        l.poles = poles * k;
        l
    }

    /// Passive Aventure recovery uses the standing response without spending
    /// energy, accumulating exposure or adding a sample to the session.
    pub(crate) fn recover_standing(&mut self, pos: [f64; 3], dt: f64) -> Readout {
        let at = Conditions {
            moving: false,
            slope: 0.,
            altitude_m: pos[2],
            m_tech: 1.,
        };
        let mut mods = self.mods_now();
        self.last_load = self.performance(Effort { vo2r: 0. }, at, &mut mods);
        let effort = self.last_load.demand();
        let r = self.engine.instant(&self.state, effort, at, &mods);
        let mut rested = self.state;
        self.engine.advance(&mut rested, &r, at, &mods, dt);
        self.state.hr_fast_bpm = rested.hr_fast_bpm;
        self.state.hr_slow_bpm = rested.hr_slow_bpm;
        self.state.drift_load_s = rested.drift_load_s;
        self.state.souffle = rested.souffle;
        self.state.souffle_empty = rested.souffle_empty;
        self.state.overload = rested.overload;
        self.state.stopped = rested.stopped;
        self.state.vo2r = rested.vo2r;
        self.gastric_restriction(0., dt);
        let input = StepInput {
            at,
            boost: false,
            pos,
            moved_m: 0.,
            dt,
        };
        self.accumulate_loads(input, &r, 0., 0., None);
        self.recover_resilience(&r, dt);
        if let Some((_, stopped)) = self.state.stopped {
            self.recover_leg_damage((stopped - 1800.).clamp(0., dt), false);
        }
        self.engine.instant(&self.state, effort, at, &mods)
    }

    pub(super) fn accumulate(
        &mut self,
        input: StepInput,
        r: &Readout,
        carried_kg: f64,
        net_g: f64,
        climbing: Option<ClimbingWork>,
    ) {
        let (thermal, recover) = self.accumulate_loads(input, r, carried_kg, net_g, climbing);
        let dt = input.dt;
        self.fatigue.thermal = self.thermal_loads.advance(thermal, dt, recover);
        if let Some(t) = self.thermal.as_mut() {
            // Equivalent seconds of full cold exposure, including cold rain.
            let tau = 12. * 3600.;
            t.dose_s += (tau * thermal.cold - t.dose_s) * (-(-dt / tau).exp_m1());
        }
    }

    fn accumulate_loads(
        &mut self,
        input: StepInput,
        r: &Readout,
        carried_kg: f64,
        net_g: f64,
        climbing: Option<ClimbingWork>,
    ) -> (super::thermal_load::Exposure, f64) {
        let StepInput {
            at, dt, moved_m, ..
        } = input;
        let l = self.last_load;
        let skills = self.skills();
        let b = Aptitudes::bias;
        let long = 1. - 0.35 * b(skills.endurance) * self.duration_load();
        let recover = 1. + 0.55 * b(skills.recovery);
        let air = 1. - 0.25 * b(skills.altitude) * ((1. - r.vo2max_ratio) / 0.20).clamp(0., 1.);
        let f = if at.moving { r.vo2r } else { 0. };
        let up = (at.slope / 0.2).clamp(0., 1.);
        let down = (-at.slope / 0.2).clamp(0., 1.);
        let tech = ((at.m_tech - 1.) / 0.7).clamp(0., 1.);
        let axe = self.gear.as_ref().is_some_and(|g| g.equip.piolet);
        let thermal = self.exposure(f, skills);
        let stress = thermal.stress();
        let heat = self.heat_load();
        let water = self.hydration.as_ref().map_or(0., |h| h.gastric_l);
        let food =
            self.fuel.pending_g() / self.engine.params.alimentation.seuil_digestion_g.max(1.);
        let reserve = self.state.glycogen_g / self.engine.athlete.glycogen0_g.max(1.);
        let generic = self.generic_durability();
        let downhill = self.downhill(self.mods.swimming);
        // The wall, swimming and technical alpine steps have their own
        // work models. A speed probe never commits a contact or any fatigue.
        let support = (at.moving
            && dt > 0.
            && !self.legacy_support
            && !self.mods.swimming
            && climbing.is_none()
            && self.alpine_load.is_none()
            && !axe
            && !self.hands_required)
            .then(|| {
                let pole_share = if l.using_poles {
                    // Relief combines cushioning and pole leverage on the
                    // remaining load. Only the latter reaches the hands.
                    let cushion = self.cushioning(at.slope);
                    ((l.leg_relief - cushion) / (1. - cushion)).clamp(0., 0.5)
                } else {
                    0.
                };
                Support::stride(
                    at.slope,
                    tech,
                    moved_m / dt,
                    carried_kg / self.engine.athlete.mass_kg.max(1.),
                    pole_share,
                    self.fatigue,
                )
            });
        self.last_load.support = support;
        let q = &mut self.fatigue;
        let technical = tech * (1. - 0.35 * b(skills.technique));
        let depleted = (0.45 - reserve).max(0.);
        let combined = 0.25 * q.thermal + 0.12 * q.gut + 0.3 * depleted + self.nutrition.penalty();
        let recover = recover / (1. + combined + 0.25 * q.cardio);
        let air = air * (1. + combined);
        // Fast, loaded descents add braking work even with a low oxygen cost.
        let braking = if at.moving && !self.mods.swimming {
            let dose = braking_dose(r.speed_mps, carried_kg, self.engine.athlete.mass_kg);
            downhill.braking_factor()
                * down
                * (r.speed_mps / 4.).clamp(0., 1.25)
                * dose
                * (0.40 + 0.12 * technical)
                * (1. - 0.35 * b(skills.descent))
                * (1. - l.leg_relief)
        } else {
            0.
        };
        if at.moving && !self.mods.swimming {
            self.resilience.overload_legs(up, braking, r, dt);
        }
        // Easy movement offloads the legs. Hard uphill efforts recruit
        // more muscle even before the aerobic reserve runs out.
        let recruitment = if self.mods.swimming {
            f
        } else {
            f * (1. + (up + down) * (f - 0.65))
        };
        let legs = if let Some(work) = climbing {
            f * work.legs * (1. + combined) * long
        } else {
            braking
                + recruitment
                    * (1. + combined + 0.20 * technical * q.mental)
                    * (0.50
                        + 0.54 * up * (1. - 0.40 * b(skills.climb))
                        + 0.40 * down * (1. - 0.40 * b(skills.descent))
                        + 0.25 * technical)
                    * support.map_or(1. - l.leg_relief, |s| s.leg_factor(l.leg_relief))
                    * long
        };
        let alpine = self.alpine_load.filter(|_| at.moving && climbing.is_none());
        // Balancing and placing each foot still load the muscles at a low
        // aerobic intensity. Never apply this floor while stationary.
        let support_effort = 0.65 + 0.35 * f;
        let relief = if at.moving && !self.mods.swimming && climbing.is_none() {
            self.adventure_benefit.muscle
        } else {
            0.
        };
        let legs = (legs + alpine.map_or(0., |work| support_effort * work.legs)) * (1. - relief);
        // Blend slow recruitment in over the first hours. Use the
        // midpoint of this step, including work before the first climb.
        let moving_s = self.state.moving_s - if at.moving { 0.5 * dt } else { 0. };
        let exposure = ((moving_s - 900.) / 19800.).clamp(0., 1.);
        let fuel_rate = if at.moving && dt > 0. {
            (net_g.max(0.) * 3600. / (dt * self.engine.athlete.glycogen0_g.max(1.))).min(1.)
        } else {
            0.
        };
        self.endurance.advance(
            super::endurance::Work {
                intensity: f,
                legs: legs.min(1.5),
                heat,
                cold_strain: thermal.cold,
                fuel_rate,
                reserve,
                endurance: super::endurance::Endurance::resistance(
                    moving_s,
                    b(skills.endurance),
                    generic,
                ),
                recovery: recover,
            },
            dt,
            exposure,
        );
        let arms = if let Some(work) = climbing {
            f * work.arms
        } else if self.mods.swimming {
            1.15 * f
        } else if l.using_poles {
            let work = support.map_or(0.34 + 0.70 * up + 0.45 * down, |s| {
                0.34 + s.arm_factor(0.70 * up + 0.45 * down)
            });
            f * work * (1. - 0.30 * b(skills.poles))
        } else if axe || self.hands_required {
            0.65 * f
        } else {
            0.
        };
        let arms = arms + alpine.map_or(0., |work| support_effort * work.arms * (1. - relief));
        let [endurance, strength, altitude] = if at.moving && !self.mods.swimming {
            self.adventure_benefit.training
        } else {
            [0.; 3]
        };
        let legs = legs * (1. - 0.05 * strength);
        let arms = arms * (1. - 0.05 * strength);
        let air = air
            * (1.
                - 0.03 * endurance
                - 0.02 * altitude * ((1. - r.vo2max_ratio) / 0.20).clamp(0., 1.));
        // Each load recovers only when its target falls below the current value.
        let update = |x: &mut f64, target: f64, rise: f64, fall: f64| {
            approach(x, target, dt, rise, fall / recover)
        };
        update(&mut q.cardio, (f - 0.42) * 1.85 * long * air, 1500., 240.);
        // Recovery depends on the work still being done. Only the acute
        // component recedes, never the accumulated eccentric descent.
        // Preserve the fraction borne by the poles even when the unassisted
        // target exceeds one. Below saturation it is already included in legs.
        let acute = if l.using_poles {
            legs.min(1. - l.leg_relief)
        } else {
            legs
        };
        update(&mut q.legs, acute, 3200., 720. + 960. * f);
        // Sustained gripping recruits the forearms faster than pole use.
        let rise = if climbing.is_some() { 360. } else { 1950. };
        update(&mut q.arms, arms, rise, 540.);
        if !self.legacy_arms {
            let support = if self.mods.swimming {
                0.
            } else if l.using_poles {
                down * (0.5 + 0.5 * tech)
            } else if axe || self.hands_required {
                0.5 + 0.5 * tech
            } else {
                0.
            };
            let sleeping =
                self.sleep.sleeping() || self.drift_rest == super::model::DriftRest::Sleep;
            self.arms.advance(arms, support, dt, sleeping);
        }
        update(
            &mut q.mental,
            f * (0.40 + 0.65 * technical + (0.45 - reserve).max(0.) + 0.3 * stress)
                * long
                * climbing.map_or(1., |work| work.mental)
                + alpine.map_or(0., |work| support_effort * work.mental),
            5100.,
            1800.,
        );
        update(
            &mut q.gut,
            (food + water - 0.72 * (1. + 0.30 * b(skills.digestion))) * (0.4 + f * f),
            180.,
            420.,
        );
        (thermal, recover)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::physio::{
        materiel::{GearRun, MaterielSac},
        model::{tests::athlete, Engine},
    };

    #[test]
    fn legs_recover_in_minutes_hours_and_days_without_changing_descent() {
        let mut r = runner(false);
        r.fatigue.legs = 0.8;
        r.endurance.peripheral = 0.28;
        r.resilience.damage = 0.55;
        r.state.descent_m = 1300.;
        r.state.ecc_m = 1800.;
        let mut rest = input(0.);
        rest.at.moving = false;
        rest.moved_m = 0.;
        let mut legacy = r.clone();
        legacy.legacy_legs = true;
        assert_eq!(legacy.visible_fatigue(), legacy.fatigue);
        let before = r.leg_loads();
        r.paused = true;
        r.step(rest);
        assert_eq!(r.leg_loads(), before);
        r.paused = false;
        for _ in 0..1200 {
            r.step(rest);
        }
        let [acute, deep, damage] = r.leg_loads();
        assert!(acute < 0.2 && deep > 0.26 && deep < before[1]);
        assert_eq!(damage, before[2]);
        assert!(r.visible_fatigue().legs > 0.4);
        assert_eq!(r.leg_loads(), [acute, deep, damage]);
        rest.dt = 60.;
        for _ in 0..240 {
            r.step(rest);
            legacy.step(rest);
        }
        let [acute, deep, damage] = r.leg_loads();
        assert!(acute < 0.001 && deep < 0.23 && deep > 0.1);
        assert!(damage < before[2] && damage > 0.45);
        assert_eq!(r.state.descent_m, 1300.);
        assert!(r.state.ecc_m < 1800.);
        assert_eq!(legacy.state.ecc_m, 1800.);
        assert_eq!(legacy.resilience.damage, 0.55);
    }

    #[test]
    fn arms_have_independent_recovery_clocks_and_bounded_work() {
        let mut coarse = ArmLoads::default();
        coarse.advance(0.75, 0.6, 3600., false);
        let mut fine = ArmLoads::default();
        for _ in 0..3600 {
            fine.advance(0.75, 0.6, 1., false);
        }
        assert!(coarse.valid() && coarse.damage > 0. && coarse.deep > coarse.damage);
        assert!((coarse.damage - fine.damage).abs() < 1e-10);
        assert!((coarse.deep - fine.deep).abs() < 1e-10);
        let before = coarse;
        coarse.advance(0., 0., 4. * 3600., false);
        assert_eq!(coarse.deep, before.deep / 2.);
        assert!(coarse.damage > before.damage / 2.);
        coarse.advance(0., 0., 7. * 3600., true);
        assert!((coarse.damage - before.damage / 2.).abs() < 1e-10);
    }

    #[test]
    fn sustained_arm_work_limits_support_and_recovers_while_walking() {
        let mut poles = runner(true);
        let mut old = poles.clone();
        old.legacy_arms = true;
        let mut hands = runner(false);
        hands.hands_required = true;
        let mut axe = runner(false);
        axe.gear.as_mut().unwrap().equip.piolet = true;
        let mut swim = runner(false);
        swim.mods.swimming = true;
        let mut free = runner(false);
        for r in [
            &mut poles, &mut hands, &mut axe, &mut swim, &mut free, &mut old,
        ] {
            for _ in 0..900 {
                r.step(input(-0.15));
            }
        }
        for r in [&poles, &hands, &axe, &swim] {
            assert!(r.arms.deep > 0. && r.arms.damage > 0.);
            assert!(r.visible_fatigue().arms > r.fatigue.arms);
            let mut fresh = r.clone();
            fresh.arms = ArmLoads::default();
            let probe =
                |r: &Realiste| r.performance(r.effort(false).0, input(-0.15).at, &mut r.mods_now());
            assert!(probe(r).costs.arms > probe(&fresh).costs.arms);
            if r.last_load.using_poles {
                assert!(probe(r).leg_relief < probe(&fresh).leg_relief);
            }
        }
        assert_eq!(free.arms, ArmLoads::default());
        assert_eq!(old.arms, ArmLoads::default());
        assert_eq!(old.visible_fatigue().arms, old.fatigue.arms);
        let before = poles.arm_loads();
        poles.paused = true;
        poles.step(input(0.));
        assert_eq!(poles.arm_loads(), before);
        poles.paused = false;
        poles.gear.as_mut().unwrap().equip.batons = false;
        let mut unloaded = poles.clone();
        unloaded.arms = ArmLoads::default();
        let speed = |r: &Realiste| r.speed(r.effort(false).0, input(0.).at);
        assert_eq!(speed(&poles), speed(&unloaded));
        for _ in 0..600 {
            poles.step(input(0.));
        }
        let [acute, deep, damage] = poles.arm_loads();
        assert!(acute < before[0] * 0.5);
        assert!(deep < before[1] && deep > before[1] * 0.9);
        assert!(damage < before[2] && damage > before[2] * 0.99);
        poles.finish();
        assert_eq!(poles.arm_loads(), [0.; 3]);
    }

    fn athlete_run(key: &str, level: u8) -> Realiste {
        let mut p = crate::physio::profile::tests::draft()
            .validate(true)
            .unwrap();
        p.aptitudes.set(key, level);
        let mut r = runner(key == "poles");
        r.engine = Engine::new(p.athlete(r.engine.params));
        r.state = r.engine.start();
        r.profile = Some(p);
        r
    }

    #[test]
    fn accumulated_heat_does_not_cause_a_step_at_the_comfort_boundary() {
        let mut r = runner(false);
        r.mods.apparent_c = Some(42.);
        let hot = r.exposure(0.7, Aptitudes::default());
        r.fatigue.thermal = r.thermal_loads.advance(hot, 3600., 1.);
        let edge = r.engine.params.fc_chaleur.seuil_ressenti_c;
        let mut stride = |temp| {
            r.mods.apparent_c = Some(temp);
            r.stride_delta(input(0.).at, false, Aptitudes::default())
        };
        let neutral = stride(edge);
        let warm = stride(edge + 0.01);
        let hot = stride(edge + 8.);
        assert!(neutral > warm && neutral - warm < 0.001);
        assert!(warm > hot && neutral - hot < 0.041);
    }

    #[test]
    fn relative_wind_matches_air_tunnel_and_stays_bounded() {
        let air = 21.5 / 3.6;
        assert!((wind_cost(0., air, 1.) - 0.022).abs() < 1e-9);
        assert!((wind_cost(0., air, -1.) + 0.031).abs() < 1e-9);
        assert_eq!(wind_cost(3., 0., 1.), 0.);
        assert_eq!(wind_cost(3., 50., 1.), 0.12);
        assert_eq!(wind_cost(3., 50., -1.), -0.06);
    }

    #[test]
    fn nine_aptitudes_change_the_relevant_load_and_performance() {
        for (key, _, _, _) in Aptitudes::default().rows() {
            let trial = |level| {
                let mut r = athlete_run(key, level);
                let mut step = input(0.);
                step.at.altitude_m = 0.;
                step.at.m_tech = 1.;
                match key {
                    "climb" | "poles" => step.at.slope = 0.18,
                    "descent" => {
                        step.at.slope = -0.08;
                        r.control.set_intensity(48);
                    }
                    "technique" => step.at.m_tech = 1.6,
                    "heat" => r.mods.apparent_c = Some(34.),
                    "altitude" => step.at.altitude_m = 2750.,
                    "digestion" => r.fuel.eat_grams(
                        &r.engine.params.alimentation,
                        90.,
                        crate::physio::sac::CarbKind::Glucose,
                    ),
                    "endurance" => r.state.moving_s = 10800.,
                    "recovery" => {
                        r.fatigue.legs = 0.7;
                        r.fatigue.cardio = 0.7;
                        r.state.souffle = 0.1;
                        r.control.set_intensity(34);
                    }
                    _ => panic!("missing scenario"),
                }
                let seconds = match key {
                    "recovery" => 90,
                    "heat" => 900,
                    _ => 600,
                };
                for _ in 0..seconds {
                    r.step(step);
                }
                let q = r.fatigue;
                let load = match key {
                    "descent" | "climb" => q.legs,
                    "technique" => q.mental,
                    "poles" => q.arms,
                    "heat" => q.thermal,
                    "digestion" => q.gut,
                    _ => q.cardio,
                };
                let probe = r.speed(r.effort(false).0, step.at);
                let read = r.step(step).readout;
                assert_eq!(probe, read.speed_mps);
                (load, probe, r.state.ecc_m, r.state.souffle)
            };
            let weak = trial(0);
            let neutral = trial(50);
            let strong = trial(100);
            let levels = [
                weak,
                trial(25),
                trial(49),
                neutral,
                trial(51),
                trial(75),
                strong,
            ];
            println!("{key} speed m/s: {:?}", levels.map(|v| v.1));
            assert!(
                levels.windows(2).all(|p| p[0].1 < p[1].1),
                "{key}: {levels:?}"
            );
            if key == "poles" {
                assert!((1.01..1.04).contains(&(strong.1 / weak.1)));
                assert!(strong.0 < weak.0 * 0.7);
            } else {
                assert!(strong.1 > 1.05 * weak.1, "{key}: {levels:?}");
            }
            assert!(
                weak.0 > neutral.0 && neutral.0 > strong.0,
                "{key} load: {weak:?} {neutral:?} {strong:?}"
            );
            assert!(
                weak.1 < neutral.1 && neutral.1 < strong.1,
                "{key} speed: {weak:?} {neutral:?} {strong:?}"
            );
            if key == "descent" {
                assert!(weak.2 > strong.2);
            }
            if key == "recovery" {
                assert!(weak.3 < strong.3);
            }
        }
    }

    #[test]
    fn no_free_bonuses_on_a_short_flat_cool_run_with_poles_stowed() {
        let mut a = athlete_run("climb", 0);
        let mut b = a.clone();
        let mut step = input(0.);
        step.at.altitude_m = 0.;
        step.at.m_tech = 1.;
        for (key, _, _, _) in Aptitudes::default().rows() {
            if key != "recovery" {
                a.profile.as_mut().unwrap().aptitudes.set(key, 0);
                b.profile.as_mut().unwrap().aptitudes.set(key, 100);
            }
        }
        for _ in 0..300 {
            assert_eq!(a.step(step), b.step(step));
        }
        assert_eq!(a.fatigue, b.fatigue);
    }

    #[test]
    fn more_power_never_slows_the_walking_to_running_transition() {
        for slope in [-0.2, 0., 0.08, 0.18, 0.25, 0.4] {
            let mut r = runner(true);
            let mut last = 0.;
            for level in 21..=100 {
                r.control.set_intensity(level);
                let v = r.speed(r.effort(false).0, input(slope).at);
                assert!(v >= last, "{slope} at {level}: {last} to {v}");
                last = v;
            }
        }
    }

    #[test]
    fn downhill_control_and_durability_depend_on_movement() {
        let mut r = runner(false);
        r.control.set_intensity(55);
        let speed = |run: &Realiste, slope| run.speed(run.effort(false).0, input(slope).at);
        let early = speed(&r, -0.08);
        assert!(early > speed(&r, 0.) && early > speed(&r, -0.20));
        r.state.elapsed_s = 16. * 3600.;
        assert_eq!(speed(&r, -0.08), early);
        r.state.moving_s = r.state.elapsed_s;
        assert!(speed(&r, -0.08) < early);
        r.state.drift_load_s = r.state.elapsed_s;
        let late = r.step(input(0.)).readout;
        assert!((0.05..=0.12 + 1e-10).contains(&late.drift));
        assert!(late.hr_target < r.engine.athlete.hr_max);
    }

    #[test]
    fn steep_descent_rewards_control_and_never_raises_gear_limits() {
        let step = input(-0.2);
        let mut last = 0.;
        for level in 0..=100 {
            let mut r = athlete_run("descent", level);
            r.control.set_intensity(100);
            let read = r.step(step).readout;
            assert!(read.descent_capped);
            assert!(
                read.speed_mps > last
                    && read.speed_mps <= r.engine.params.descent_cap_mps / step.at.m_tech
            );
            last = read.speed_mps;
            r.mods.v_max_mps = Some(0.65);
            r.mods.walk_only = true;
            let slow = r.step(step).readout;
            assert_eq!(slow.speed_mps, 0.65);
            assert_eq!(slow.gait, crate::physio::model::GaitKind::Walk);
            assert_eq!(r.last_load.skill_speed_delta.unwrap_or(0.), 0.);
        }
    }

    #[test]
    fn live_comparison_uses_identical_fatigue_without_advancing_the_runner() {
        let step = input(0.13);
        let mut strong = athlete_run("climb", 100);
        for _ in 0..1800 {
            strong.step(step);
        }
        let mut standard = strong.clone();
        standard.profile.as_mut().unwrap().aptitudes = Aptitudes::default();
        let benchmark = standard.step(step).readout;
        let actual = strong.step(step).readout;
        let gain = strong.last_load.skill_speed_delta.unwrap();
        assert!(gain > 0.06);
        assert_eq!(gain, actual.speed_mps / benchmark.speed_mps - 1.);
        assert_eq!(strong.state.elapsed_s, 1801.);
        assert_eq!(strong.state.elapsed_s, standard.state.elapsed_s);
        assert_eq!(standard.last_load.skill_speed_delta, None);
    }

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
    fn support_is_committed_once_and_released_at_rest() {
        let mut r = runner(true);
        let climb = input(0.25);
        for _ in 0..600 {
            r.step(climb);
        }
        let last = r.last_load.support.unwrap();
        assert!(last.pole_share > 0. && last.pole_effort > 0.);
        let loaded = r.fatigue;
        r.speed(r.effort(false).0, input(-0.2).at);
        r.paused = true;
        r.step(input(0.));
        assert_eq!(r.last_load.support, Some(last));
        assert_eq!(r.fatigue, loaded);
        r.paused = false;
        let mut resumed = r.clone();
        resumed.last_load =
            serde_json::from_value(serde_json::to_value(r.last_load).unwrap()).unwrap();
        assert!(resumed.last_load.support.is_none());
        r.step(climb);
        resumed.step(climb);
        assert_eq!(r.fatigue, resumed.fatigue);
        assert_eq!(r.last_load.support, resumed.last_load.support);
        let mut rest = input(0.);
        rest.at.moving = false;
        rest.moved_m = 0.;
        for _ in 0..60 {
            r.step(rest);
        }
        assert!(r.last_load.support.is_none());
        assert!(r.fatigue.legs < loaded.legs && r.fatigue.arms < loaded.arms);
    }

    #[test]
    fn impacts_follow_the_distance_actually_covered() {
        let mut fast = runner(false);
        let mut slow = fast.clone();
        let descent = input(-0.25);
        let limited = StepInput {
            moved_m: descent.moved_m / 4.,
            ..descent
        };
        fast.step(descent);
        slow.step(limited);
        let load = |r: &Realiste| r.last_load.support.unwrap().leg_effort;
        assert!(load(&fast) > load(&slow));
    }

    #[test]
    fn specialised_movements_keep_their_own_recruitment() {
        let work = ClimbingWork {
            legs: 0.4,
            arms: 0.9,
            mental: 0.5,
        };
        let mut r = runner(true);
        r.step_with_moving_time(input(0.3), true, Some(work));
        assert!(r.last_load.support.is_none());
        r.alpine_load = Some(work);
        r.step(input(0.3));
        assert!(r.last_load.support.is_none());
        r.alpine_load = None;
        r.mods.swimming = true;
        r.step(input(0.));
        assert!(r.last_load.support.is_none());
        r.mods.swimming = false;
        r.hands_required = true;
        r.step(input(0.3));
        assert!(r.last_load.support.is_none());
    }

    #[test]
    fn uphill_pole_support_at_reference_skill() {
        for (grade, expected) in [
            (0., 0.),
            (0.05, 0.02),
            (0.10, 0.05),
            (0.15, 0.08),
            (0.20, 0.12),
            (0.25, 0.15),
            (0.30, 0.175),
            (0.35, 0.20),
            (0.50, 0.20),
        ] {
            let mut r = athlete_run("poles", 75);
            r.step(input(grade));
            let actual = r.last_load.leg_relief;
            assert!(
                (actual - expected).abs() < 1e-10,
                "grade {grade}, relief {actual}"
            );
        }
        let mut tired = runner(true);
        tired.fatigue.legs = 0.5;
        let mut previous = tired.clone();
        previous.legacy_poles = true;
        tired.step(input(0.25));
        previous.step(input(0.25));
        assert_eq!(tired.last_load.costs.legs, previous.last_load.costs.legs);
        assert!(tired.fatigue.legs < previous.fatigue.legs);

        let mut old = runner(true);
        old.legacy_poles = true;
        old.step(input(0.25));
        assert!((old.last_load.leg_relief - 0.026).abs() < 1e-10);
    }

    #[test]
    fn pole_routes_compare_leg_loads_at_equal_distance() {
        // Same pack, effort and horizontal distance. Let pace and duration vary.
        fn route(equipped: bool, slopes: &[f64]) -> Realiste {
            let mut r = runner(equipped);
            for &slope in slopes {
                let mut step = input(slope);
                let mut remaining = 3000.;
                for _ in 0..18000 {
                    let speed = r.speed(r.effort(false).0, step.at);
                    assert!(speed.is_finite() && speed > 0.);
                    step.moved_m = speed.min(remaining);
                    step.dt = step.moved_m / speed;
                    r.step(step);
                    remaining -= step.moved_m;
                    if remaining <= 0. {
                        break;
                    }
                }
                assert_eq!(remaining, 0.);
            }
            r
        }
        for slopes in [&[0.][..], &[0.25], &[-0.25], &[0.25, 0., -0.25]] {
            let off = route(false, slopes);
            let on = route(true, slopes);
            assert!(on.arm_loads()[0] > off.arm_loads()[0], "{slopes:?}");
            let [acute, deep, damage] = on.leg_loads();
            let baseline = off.leg_loads();
            if slopes == [0.] {
                assert!(on.state.moving_s > off.state.moving_s);
            } else {
                assert!(acute < baseline[0], "{slopes:?}");
            }
            if slopes.contains(&-0.25) {
                assert!(damage < baseline[2], "{slopes:?}");
            }
            if slopes.contains(&0.25) {
                assert!(deep < baseline[1], "{slopes:?}");
            }
            for r in [&off, &on] {
                println!(
                    "{slopes:?} poles={} time={:.0}s legs={:.5?} arms={:.5?}",
                    r.last_load.using_poles,
                    r.state.moving_s,
                    r.leg_loads(),
                    r.arm_loads()
                );
            }
        }
    }

    #[test]
    fn digestion_uses_recent_realised_work_instead_of_the_slider() {
        let absorption = |requested, realised| {
            let mut r = runner(false);
            r.control.set_intensity(requested);
            r.fuel.eat_grams(
                &r.engine.params.alimentation,
                25.,
                crate::physio::sac::CarbKind::GlucoseFructose,
            );
            for _ in 0..900 {
                r.state.vo2r = realised;
                r.step(input(0.));
            }
            r.fuel.absorbed_g
        };
        assert!(absorption(100, 0.95) < absorption(100, 0.45));
        assert_eq!(absorption(100, 0.45), absorption(45, 0.45));
    }

    fn section(r: &mut Realiste, slope: f64, distance: f64, intensity: u8, dt: f64) -> f64 {
        r.control.set_intensity(intensity);
        let mut step = input(slope);
        let start = r.state.elapsed_s;
        let mut left = distance;
        while left > 1e-6 {
            let v = r.speed(r.effort(false).0, step.at);
            assert!(v > 0. && v.is_finite());
            step.dt = dt.min(left / v);
            step.moved_m = v * step.dt;
            left -= step.moved_m;
            r.step(step);
        }
        r.state.elapsed_s - start
    }

    #[test]
    fn pre_start_fatigue_is_temporary_session_only_and_not_recursive() {
        let fresh = athlete_run("endurance", 50);
        let mut tired = fresh.clone();
        tired.profile.as_mut().unwrap().initial_fatigue = 70;
        assert_eq!(
            serde_json::to_value(&fresh.profile).unwrap(),
            serde_json::to_value(&tired.profile).unwrap()
        );
        let speed = |r: &Realiste| r.speed(r.effort(false).0, input(0.06).at);
        let initial = speed(&tired);
        assert!(initial < speed(&fresh));
        assert_eq!(initial, speed(&tired));
        assert_eq!(tired.fatigue.cardio, fresh.fatigue.cardio);
        let mut later = fresh.clone();
        later.state.elapsed_s = 43200.;
        tired.state.elapsed_s = 43200.;
        assert!(speed(&later) - speed(&tired) < speed(&fresh) - initial);
    }

    #[test]
    fn training_only_reduces_the_braking_load_and_is_never_saved() {
        for dt in [1., 0.25] {
            let mut plain = athlete_run("descent", 50);
            let mut trained = athlete_run("descent", 50);
            let p = trained.profile.as_mut().unwrap();
            p.downhill =
                crate::physio::downhill::Downhill::from_days(&[[7, 1200, 800], [14, 1200, 800]], 0)
                    .unwrap();
            assert_eq!(
                serde_json::to_value(p).unwrap(),
                serde_json::to_value(plain.profile.as_ref().unwrap()).unwrap()
            );
            assert_eq!(
                section(&mut trained, 0., 500., 65, dt),
                section(&mut plain, 0., 500., 65, dt)
            );
            let fast = section(&mut trained, -0.08, 6000., 100, dt);
            assert!(fast < section(&mut plain, -0.08, 6000., 100, dt));
            assert!((trained.state.descent_m - plain.state.descent_m).abs() < 0.01);
            assert!(trained.state.ecc_m < plain.state.ecc_m);
            assert!(trained.fatigue.legs < plain.fatigue.legs);
            assert!(trained.endurance.peripheral < plain.endurance.peripheral);
            assert!(trained.resilience.damage < plain.resilience.damage);
        }
    }

    #[test]
    fn slowing_after_a_rush_restores_digestion_before_muscle_function() {
        let mut r = runner(false);
        section(&mut r, 0.12, 3000., 100, 1.);
        let initial = r.resilience;
        assert!(initial.damage > 0. && initial.gut_drag > 0.05);
        let mut stop = input(0.);
        stop.at.moving = false;
        stop.moved_m = 0.;
        r.paused = true;
        r.step(stop);
        assert_eq!(r.resilience.gut_drag, initial.gut_drag);
        r.paused = false;
        r.control.set_intensity(48);
        let mut clear = r.clone();
        clear.resilience.gut_drag = 0.;
        for trial in [&mut r, &mut clear] {
            trial.fuel.eat_grams(
                &trial.engine.params.alimentation,
                25.,
                crate::physio::sac::CarbKind::GlucoseFructose,
            );
            for _ in 0..900 {
                trial.step(stop);
            }
        }
        assert!(r.fuel.absorbed_g < clear.fuel.absorbed_g);
        assert!((r.fuel.absorbed_g + r.fuel.pending_g() - 25.).abs() < 1e-6);
        for _ in 900..1800 {
            r.step(stop);
        }
        assert!(r.resilience.gut_drag < 0.10 * initial.gut_drag);
        assert_eq!(r.resilience.damage, initial.damage);
        let mut fresh = r.clone();
        fresh.resilience.damage = 0.;
        let pace = |r: &Realiste| r.speed(r.effort(false).0, input(-0.15).at);
        assert!(pace(&r) < pace(&fresh));
        r.finish();
        assert_eq!(r.resilience.damage, 0.);
        assert_eq!(r.resilience.gut_drag, 0.);
    }

    #[test]
    fn opening_damage_requires_work_and_is_stable_across_time_steps() {
        let trial = |level, dt| {
            let mut r = runner(false);
            section(&mut r, 0.12, 3000., level, dt);
            [r.resilience.damage, r.resilience.gut_drag]
        };
        let easy = trial(48, 1.);
        let hard = trial(95, 1.);
        let fine = trial(95, 0.25);
        for i in 0..2 {
            assert!(hard[i] > easy[i]);
            assert!((fine[i] / hard[i] - 1.).abs() < 0.02);
        }
    }

    #[test]
    fn the_same_meal_passes_more_slowly_five_minutes_after_a_surge_than_at_thirty() {
        let mut r = runner(false);
        section(&mut r, 0.12, 3000., 95, 1.);
        let after = |minutes: usize| {
            let mut probe = r.clone();
            let mut stop = input(0.);
            stop.at.moving = false;
            stop.moved_m = 0.;
            for _ in 0..minutes * 60 {
                probe.step(stop);
            }
            probe.fuel.eat_grams(
                &probe.engine.params.alimentation,
                25.,
                crate::physio::sac::CarbKind::GlucoseFructose,
            );
            for _ in 0..900 {
                probe.step(stop);
            }
            probe.fuel.absorbed_g
        };
        let early = after(5);
        let late = after(30);
        assert!(early > 0. && late > early && late <= 25.);
    }

    #[test]
    fn fast_braking_adds_lasting_damage_even_with_little_aerobic_work() {
        let mut r = runner(false);
        let mut frame = r.step(input(-0.15)).readout;
        frame.vo2r = 0.4;
        let mut load = |speed, braking| {
            frame.speed_mps = speed;
            let mut state = super::super::resilience::Resilience::default();
            state.overload_legs(0., braking, &frame, 600.);
            state.damage
        };
        assert_eq!(load(0., 0.4), 0.);
        assert!(load(5., 0.4) > load(3., 0.4));
        assert!(load(5., 0.4) > load(5., 0.2));
    }

    #[test]
    fn same_descent_faster_braking_carries_into_the_next_climb() {
        let trial = |level, dt| {
            let mut r = runner(false);
            let descent = section(&mut r, -0.10, 10000., level, dt);
            assert!((r.state.descent_m - 1000.).abs() < 1e-5);
            let legs = r.fatigue.legs;
            let eccentric = r.state.ecc_m;
            let climb = section(&mut r, 0.15, 6000., 55, dt);
            [descent, legs, eccentric, climb]
        };
        let easy = trial(48, 1.);
        let fast = trial(75, 1.);
        println!("descent seconds, legs, eccentric m, climb seconds: {easy:?} {fast:?}");
        assert!(fast[0] < easy[0]);
        assert!(fast[1] > easy[1] && fast[2] > easy[2]);
        assert!(fast[3] > easy[3]);
        for (a, b) in fast.into_iter().zip(trial(75, 0.25)) {
            assert!((a / b - 1.).abs() < 0.002, "{a} vs {b}");
        }
    }

    #[test]
    fn braking_uses_actual_speed_pack_mass_and_ground_contact() {
        let run = |speed, kg, swimming| {
            let mut r = runner(false);
            r.mods.carried_kg = kg;
            r.mods.v_max_mps = Some(speed);
            r.mods.swimming = swimming;
            let mut step = input(-0.15);
            step.dt = 1.;
            let read = r.step(step).readout;
            if !swimming {
                assert_eq!(read.speed_mps, speed);
            }
            (read.gait, r.state.ecc_m, r.state.descent_m)
        };
        let slow = run(1.0, 0., false);
        let fast = run(1.5, 0., false);
        let heavy = run(1.5, 8., false);
        assert_eq!(slow.0, fast.0);
        assert!(slow.1 / slow.2 < fast.1 / fast.2);
        assert_eq!(fast.2, heavy.2);
        assert!(heavy.1 > fast.1);
        let swim = run(1.5, 0., true);
        assert_eq!((swim.1, swim.2), (0., 0.));
    }

    #[test]
    fn climb_surge_settles_without_draining_at_rest() {
        let mut r = runner(false);
        r.control.set_intensity(48);
        r.state.ecc_m = 1200.;
        r.state.slope_mean = -0.10;
        let step = input(0.15);
        r.step(step);
        let surge = r.last_load.grade;
        for _ in 0..300 {
            r.step(step);
        }
        assert!(surge > r.last_load.grade + 0.01);
        let mut rest = input(-0.15);
        rest.at.moving = false;
        rest.moved_m = 0.;
        let mut active = r.clone();
        let initial = r.fatigue.legs;
        let effort = r.state.ecc_m;
        active.control.set_intensity(0);
        for _ in 0..120 {
            active.step(input(0.));
            r.step(rest);
        }
        assert!(r.fatigue.legs < initial && r.fatigue.legs < active.fatigue.legs);
        assert_eq!(r.state.ecc_m, effort);
    }

    #[test]
    fn steep_descent_limits_aerobic_demand_but_loads_the_legs() {
        let trial = |level| {
            let mut r = runner(false);
            let seconds = section(&mut r, -0.15, 5000., level, 1.);
            let read = r.movement_probe(r.effort(false).0, input(-0.15).at);
            assert!(read.descent_capped && read.vo2r < read.sustainable);
            assert_eq!(r.state.overload, 0.);
            assert_eq!(r.state.souffle, 1.);
            (seconds, r.state.ecc_m, r.fatigue.legs, read.vo2r)
        };
        let mut previous = trial(65);
        for level in [75, 90, 100] {
            let next = trial(level);
            assert!(next.0 < previous.0 && next.1 > previous.1);
            assert!(
                next.2 > previous.2 && next.3 > previous.3,
                "{previous:?} {next:?}"
            );
            previous = next;
        }
    }

    #[test]
    fn surge_and_recovery_follow_simulated_time() {
        let run = |dt| {
            let mut r = runner(false);
            let surge = section(&mut r, 0.1, 2000., 100, dt);
            let peak = r.state.overload;
            let easy = section(&mut r, 0., 1500., 35, dt);
            assert!(peak > r.state.overload && r.state.overload > 0.);
            [surge, easy, peak, r.state.overload, r.state.souffle]
        };
        for (a, b) in run(1.).into_iter().zip(run(0.25)) {
            assert!((a / b - 1.).abs() < 0.005, "{a} vs {b}");
        }
    }

    #[test]
    fn exhausted_runner_can_still_modulate_power_and_recover() {
        let mut r = runner(false);
        r.control.set_intensity(100);
        for _ in 0..900 {
            r.step(input(0.10));
        }
        assert!(r.state.souffle_empty && r.state.overload > 0.1);
        let mut last = (0., 0.);
        for level in [50, 65, 75, 90, 100] {
            r.control.set_intensity(level);
            let read = r.movement_probe(r.effort(false).0, input(0.10).at);
            assert!(read.vo2r > last.0 && read.speed_mps > last.1);
            assert!(read.vo2r <= read.sustainable + 1e-8);
            last = (read.vo2r, read.speed_mps);
        }
        let mut easy = r.clone();
        easy.control.set_intensity(30);
        r.control.set_intensity(65);
        let initial = r.state.overload;
        for _ in 0..600 {
            easy.step(input(0.));
            r.step(input(0.));
        }
        assert!(easy.state.souffle > r.state.souffle && !easy.state.souffle_empty);
        assert!(easy.state.overload < initial && easy.state.overload < r.state.overload);
        assert!(easy.state.overload > 0.8 * initial);
        easy.finish();
        assert_eq!(easy.state.overload, 0.);
    }

    #[test]
    fn treading_uses_energy_but_never_advances_the_track() {
        let mut swim = runner(false);
        let mut dry = swim.clone();
        let mut step = input(0.);
        step.at.moving = false;
        step.moved_m = 0.;
        swim.mods.swimming = true;
        for _ in 0..60 {
            assert_eq!(swim.step(step).readout.speed_mps, 0.);
            dry.step(step);
        }
        assert!(swim.state.glycogen_g < dry.state.glycogen_g);
        assert!(swim.fatigue.arms > 0.);
        assert_eq!(swim.session.moving_s, 0.);
        assert_eq!(swim.session.distance_m, 0.);
    }

    #[test]
    fn swimming_uses_the_arms_and_responds_to_intensity() {
        let mut swim = runner(true);
        let mut land = swim.clone();
        let step = input(0.);
        swim.mods.swimming = true;
        for _ in 0..180 {
            swim.step(step);
            land.step(step);
        }
        assert!(!swim.last_load.using_poles);
        assert!(swim.fatigue.arms > land.fatigue.arms);
        assert!(swim.fatigue.legs < land.fatigue.legs);
        assert!(swim.last_load.terrain > land.last_load.terrain);
        let speed = |r: &Realiste| r.speed(r.effort(false).0, step.at);
        assert!(speed(&swim) < speed(&land));
        let v = speed(&swim);
        swim.fatigue.arms = 1.;
        assert!(speed(&swim) < v);
        swim.control.set_intensity(20);
        let easy = speed(&swim);
        swim.control.set_intensity(85);
        assert!(easy < speed(&swim));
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
    fn long_fatigue_tracks_work_and_real_dietary_oxidation() {
        let trial = |level, feed| {
            let mut r = runner(false);
            r.control.set_intensity(level);
            for t in 0..21600 {
                if feed && t % 1200 == 0 {
                    r.fuel.eat_grams(
                        &r.engine.params.alimentation,
                        20.,
                        super::super::sac::CarbKind::GlucoseFructose,
                    );
                }
                r.step(input(0.04));
            }
            r
        };
        let easy = trial(30, true);
        let fueled = trial(55, true);
        let fasted = trial(55, false);
        assert!(fueled.endurance.central > easy.endurance.central);
        assert!(fueled.endurance.peripheral > easy.endurance.peripheral);
        assert!(fueled.state.dietary.oxidized_g > 0.);
        assert!(fueled.endurance.metabolic < fasted.endurance.metabolic);
        let mut r = fueled;
        let before = r.endurance;
        let mut stop = input(0.);
        stop.at.moving = false;
        stop.moved_m = 0.;
        r.paused = true;
        r.step(stop);
        assert_eq!(before, r.endurance);
        r.paused = false;
        for _ in 0..600 {
            r.step(stop);
        }
        assert!(r.endurance.central < before.central);
        assert!(r.endurance.metabolic < before.metabolic);
        assert!(r.endurance.peripheral < before.peripheral);
        assert!(r.endurance.peripheral / before.peripheral > r.endurance.central / before.central);
        r.finish();
        assert_eq!(r.endurance, Default::default());
    }

    #[test]
    fn personal_durability_uses_the_runner_not_the_weather_modifiers() {
        let mut r = runner(false);
        r.mods.personal.late = 0.1;
        assert_eq!(r.generic_durability(), 1.);
        r.mods.personal = Default::default();
        r.personal.late = -0.05;
        assert_eq!(r.generic_durability(), 0.5);
        r.personal.late = 0.1;
        assert_eq!(r.generic_durability(), 0.);
    }

    #[test]
    fn finish_mobilises_only_reversible_costs_and_preserves_fuel_limits() {
        let mut r = runner(false);
        r.state.glycogen_g = 0.;
        r.endurance.central = 0.65;
        r.endurance.peripheral = 0.6;
        r.endurance.metabolic = 0.45;
        r.fatigue.mental = 0.7;
        let at = input(0.03).at;
        let before = r.endurance;
        let tired = r.movement_probe(r.effort(false).0, at);
        r.pace_step(160000., 159000., at);
        let drive = r.movement_probe(r.effort(false).0, at);
        assert!(drive.speed_mps > tired.speed_mps);
        assert_eq!(drive.limit, Some(super::super::model::Limit::LowReserve));
        assert_eq!(drive.vo2r, tired.vo2r);
        assert_eq!(r.endurance, before);
        assert_eq!(r.state.glycogen_g, 0.);
    }

    #[test]
    fn endurance_limits_power_and_stride_without_changing_probes() {
        let mut r = runner(false);
        r.control.set_intensity(100);
        let mut step = input(0.15);
        step.at.m_tech = 1.;
        let fresh = r.speed(r.effort(false).0, step.at);
        r.endurance = super::super::endurance::Endurance {
            central: 0.7,
            peripheral: 0.6,
            metabolic: 0.5,
        };
        let before = r.endurance;
        let v = r.speed(r.effort(false).0, step.at);
        assert_eq!(r.endurance, before);
        assert!(v < fresh);
        let read = r.step(step).readout;
        assert_eq!(v, read.speed_mps);
        assert_eq!(read.limit, Some(super::super::model::Limit::Endurance));
        assert_eq!(read.vo2r, 1. - before.power_loss());
        r.state.glycogen_g = 0.;
        assert_eq!(
            r.step(step).readout.limit,
            Some(super::super::model::Limit::LowReserve)
        );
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
