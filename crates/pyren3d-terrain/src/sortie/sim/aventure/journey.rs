//! Lifetime progress, separate from the resettable physiological outing.
//! The caller commits both together with the position and the shop inventory.

use super::rewards;
use crate::physio::{aptitudes::Aptitudes, thermique::ThermalState};
use crate::sortie::sim::{ManualInput, Motion, Phase, Sortie, StepOut};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};

// Indoor air for clothing drying. The outdoor forecast still drives trip planning.
const HUT_AIR: crate::physio::thermique::ThermalWeather =
    crate::physio::thermique::ThermalWeather {
        t_c: 18.,
        rh_pct: 55.,
        wind_mps: 0.,
        precip_mm_h: 0.,
    };

mod cold;
mod conditions;
mod discoveries;
mod events;
mod party;
pub use party::Party;
mod rest;
mod skills;
#[cfg(test)]
mod tests;
use discoveries::Stamp;
use rest::{Report, Rest};
use skills::Experience;

// Exact integral units for each rate, including the sweat cap per simulated second.
// Convert cumulative readings first: rounding a tiny step independently
// at each tick would change the total when the same path is subdivided.
const DROP: u64 = 6_000_000;
const PER_M: u64 = 4 * DROP / 1000;
const PER_UP_M: u64 = 6 * DROP / 100;
const PER_L: u64 = 40 * DROP;

fn delta(before: f64, after: f64, units: u64) -> u64 {
    let quantize = |x: f64| (x * units as f64).round() as u64;
    quantize(after).saturating_sub(quantize(before))
}

fn effort_units((d, up, lost): (f64, f64, f64), (distance, ascent, sweat): (f64, f64, f64)) -> u64 {
    delta(d, distance, PER_M)
        + delta(up, ascent, PER_UP_M)
        + delta(lost, sweat, PER_L).min(PER_L / 600)
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
struct Outing {
    #[serde(default)]
    camp_nap_taken: bool,
    earned_units: u64,
    active_s: u64,
    z2_s: u32,
    peak_zone: u8,
    low_breath: bool,
    last_move: Option<u32>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Journey {
    /// Spendable balance. Shop transactions affect only this field.
    pub drops: u64,
    #[serde(default)]
    starter_received: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    distress_s: Option<f64>,
    #[serde(default)]
    deaths: u32,
    #[serde(default)]
    environment: conditions::Environment,
    #[serde(default)]
    backtrack: Vec<[f64; 2]>,
    #[serde(default)]
    events: events::Events,
    #[serde(default)]
    collective_visits: Vec<party::GroupVisit>,
    #[serde(skip)]
    approval: Option<(String, u32, String)>,
    fraction: u64,
    outing: Outing,
    active_s: u64,
    distance_m: f64,
    ascent_m: f64,
    descent_m: f64,
    experience: Experience,
    stamps: BTreeMap<String, Stamp>,
    animals: BTreeMap<String, Stamp>,
    pin: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ambition: Option<String>,
    achievements: BTreeSet<String>,
    // Missing only on saves predating the gradual equipment unlocks.
    #[serde(default)]
    previous_unlocks: Option<BTreeSet<String>>,
    cap: bool,
    ascent_paid: bool,
    last_hut: Option<String>,
    rest: Option<Rest>,
    rest_fraction: f64,
    #[serde(skip)]
    rest_ticks: u32,
    history: Vec<Report>,
    rescues: u32,
    completed: u32,
    longest_m: f64,
}

impl Journey {
    pub(super) fn earned(&self, achievement: &str) -> bool {
        self.achievements.contains(achievement)
    }

    /// Freeze the old entitlement once, before awarding any new badges.
    /// No new grant should ever be calculated on the former price tiers.
    pub fn resume_progression(&mut self) {
        if self.previous_unlocks.is_none() {
            self.previous_unlocks = Some(self.achievements.clone());
            self.distance_awards();
        }
    }

    pub(super) fn earned_before_rebalance(&self, goal: &str) -> bool {
        self.previous_unlocks
            .as_ref()
            .is_some_and(|old| old.contains(goal))
    }

    /// The starting allowance is neither an outing reward nor a refill.
    pub fn new_adventure() -> Self {
        Self {
            drops: 300,
            previous_unlocks: Some(BTreeSet::new()),
            ..Self::default()
        }
    }

    /// Called only after crossing the door. The stamp is earned earlier, outside.
    pub fn enter_hut(
        &mut self,
        run: &mut Sortie,
        pack: &mut super::pack::Pack,
        hut: &str,
    ) -> Result<bool, &'static str> {
        let mut granted = false;
        if matches!(
            hut,
            crate::aventure_atlas::FIRST_HUT | crate::aventure_atlas::RENCLUSE
        ) && !self.starter_received
        {
            granted = pack.starter_kit(run)?;
            self.starter_received = true;
        }
        Self::balance_in_hut(run);
        Ok(granted)
    }

    /// The guarded room neutralises exposure, not exertion or wet clothing.
    pub fn balance_in_hut(run: &mut Sortie) {
        let rt = &mut run.rt;
        rt.thermal_loads = Default::default();
        rt.fatigue.thermal = 0.;
        if let Some(t) = &mut rt.thermal {
            t.balance_in_hut();
        }
    }

    /// Import only measured totals from a walking prototype. Do not replay
    /// any of its movements, discoveries or aptitude gains.
    pub fn from_run(run: &Sortie) -> Self {
        let session = &run.rt.session;
        Self {
            active_s: session.moving_s as u64,
            distance_m: session.distance_m,
            ascent_m: session.ascent_m,
            descent_m: session.descent_m,
            outing: Outing {
                active_s: session.moving_s as u64,
                ..Default::default()
            },
            ..Default::default()
        }
    }

    pub fn valid(&self, run: &Sortie) -> bool {
        self.fraction < DROP
            && self.distress_s.is_none_or(|left| {
                (0. ..=rest::SOS_SECONDS).contains(&left) && self.distress_cause(run).is_some()
            })
            && self.active_s >= self.outing.active_s
            && self.outing.active_s <= u64::from(run.clock_s)
            && self.outing.last_move.is_none_or(|t| t <= run.clock_s)
            && self.outing.peak_zone <= 5
            && self.distance_m >= 0.
            && self.ascent_m >= 0.
            && self.descent_m >= 0.
            && self.experience.valid()
            && self.events.valid(run.clock_s)
            && self.backtrack.len() <= 4096
            && !(self.resting() && self.waiting())
            && self
                .last_hut
                .as_ref()
                .is_none_or(|id| self.stamps.contains_key(id))
            && (0. ..1.).contains(&self.rest_fraction)
            && self.rest.as_ref().is_none_or(Rest::valid)
    }

    fn credit(&mut self, units: u64) {
        self.outing.earned_units = self.outing.earned_units.saturating_add(units);
        let total = self.fraction.saturating_add(units);
        self.drops = self.drops.saturating_add(total / DROP);
        self.fraction = total % DROP;
    }

    /// The only place where movement pays. One committed manual tick
    /// serves both steering methods, including a partial final GPS metre.
    pub fn step(&mut self, run: &mut Sortie, input: ManualInput) -> StepOut {
        self.step_with_tracking(run, input, false, false)
    }

    pub fn step_at_site(
        &mut self,
        run: &mut Sortie,
        input: ManualInput,
        following: bool,
        shelter: Option<&crate::aventure_atlas::Site>,
    ) -> StepOut {
        run.rt.thermal_loads.shelter_weather = shelter.filter(|s| s.guarded()).map(|_| HUT_AIR);
        let result = self.step_with_tracking(run, input, following, shelter.is_some());
        if run.rt.thermal_loads.shelter_weather.is_some() {
            Self::balance_in_hut(run);
        }
        result
    }

    /// During verified play the viewer predicts movement, but only the
    /// authoritative replay opens questions. Existing effects still apply.
    pub fn step_with_tracking(
        &mut self,
        run: &mut Sortie,
        input: ManualInput,
        following: bool,
        sheltered: bool,
    ) -> StepOut {
        if self.resting()
            || self.waiting()
            || run.rt.resilience.retired.is_some()
            || run.phase != Phase::Running
        {
            return StepOut::default();
        }
        let old = &run.rt.session;
        let (d, up, down) = (old.distance_m, old.ascent_m, old.descent_m);
        let sweat = |r: &Sortie| r.rt.hydration.as_ref().map_or(0., |h| h.lost_l);
        let lost = sweat(run);
        let absorbed = run.rt.fuel.absorbed_g;
        run.rt.thermal_loads.sheltered = sheltered || self.events.blanket_until > run.clock_s;
        let output = run.step(Motion::Manual(input));
        if sheltered && output.frame.is_some() && !run.rt.last_load.moving {
            Self::replenish(run, 1.);
        }
        Self::check_cold(run);
        let rt = &run.rt;
        let s = &rt.session;
        let meters = s.distance_m - d;
        let Some(f) = output.frame else { return output };
        let rise = (s.ascent_m - up).max(0.);
        if !following {
            self.events.observe(
                run,
                self.environment,
                meters,
                input.slope,
                rise,
                input.pos[2],
                f.readout.m_tech,
            );
        }
        if meters <= 0. || !rt.last_load.moving {
            self.outing.z2_s = 0;
            self.outing.low_breath = false;
            return output;
        }
        self.record_path([input.pos[0], input.pos[1]], run);
        self.outing.last_move = Some(run.clock_s);
        self.outing.active_s += 1;
        self.active_s += 1;
        let fall = (s.descent_m - down).max(0.);
        self.distance_m += meters;
        self.ascent_m += rise;
        self.descent_m += fall;
        self.credit(effort_units(
            (d, up, lost),
            (s.distance_m, s.ascent_m, sweat(run)),
        ));
        let readout = f.readout;
        let critical_heat = rt.resilience.retired.is_some() || rt.fatigue.thermal >= 1.;
        let hot = !critical_heat
            && rt
                .thermal
                .as_ref()
                .is_some_and(|t| t.state() == ThermalState::Chaud);
        let cycle = self.outing.low_breath && readout.souffle > 0.9;
        self.outing.low_breath = !cycle && (self.outing.low_breath || readout.souffle < 0.5);
        self.experience.add([
            rise,
            fall,
            if readout.m_tech > 1. { meters } else { 0. },
            if rt.last_load.using_poles { meters } else { 0. },
            (rt.fuel.absorbed_g - absorbed).max(0.),
            f64::from(hot),
            f64::from(input.pos[2] > 2000.),
            f64::from(self.outing.active_s > 900),
            f64::from(cycle),
        ]);
        self.outing.peak_zone = self.outing.peak_zone.max(readout.zone);
        self.outing.z2_s = if readout.zone == 2 {
            self.outing.z2_s + 1
        } else {
            0
        };
        self.effort_awards(run);
        if self.pin == "dplus1500" && !self.ascent_paid && up < 1500. && s.ascent_m >= 1500. {
            self.credit(rewards::ASCENT_GOAL * DROP);
            self.ascent_paid = true;
            self.pin.clear();
        }
        output
    }

    fn vo2max(&self) -> u8 {
        let hours = self.active_s / 3600;
        40 + (1..=15_u64)
            .take_while(|n| n * (n + 1) / 2 <= hours)
            .count() as u8
    }

    /// Read-only presentation. Durations are seconds, heights and distances
    /// metres, and dates Unix seconds. Rest timers use real active seconds.
    pub fn walk_totals(&self) -> crate::aventure_atlas::WalkTotals {
        crate::aventure_atlas::WalkTotals {
            metres: self.distance_m.round() as u64,
            up: self.ascent_m.round() as u64,
            active_s: self.active_s,
            interruptions: self.rescues.saturating_add(self.deaths),
        }
    }

    pub fn ui(&self, run: &Sortie) -> Value {
        let active = run.rt.profile.as_ref().expect("Aventure profile");
        let hut = self.rescue_destination();
        let destination = self.stamps.get(hut).map_or_else(
            || json!({"id":hut, "name":"Hospice de France"}),
            |stamp| json!(stamp),
        );
        json!({
            "drops":self.drops, "earned":self.outing.earned_units/DROP, "rewards":rewards::ui(),
            "activeS":self.active_s, "distanceM":self.distance_m, "ascentM":self.ascent_m, "descentM":self.descent_m,
            "vo2max":active.vo2max, "nextVo2max":self.vo2max(),
            "skills":self.experience.ui(active.aptitudes),
            "collective":self.collective_visits,
            "stamps":self.stamps.values().collect::<Vec<_>>(),
            "animals":self.animals.values().collect::<Vec<_>>(),
            "achievements":self.achievements,"cap":self.cap,"pin":self.pin,"ascentPaid":self.ascent_paid,
            "rest":self.rest_info(), "rescueCost":self.rescue_cost(),
            "destination":destination,
            "rescues":self.rescues,"deaths":self.deaths,"completed":self.completed,"longestM":self.longest_m,
            "incident":self.incident(),"effect":self.effect(run),
            "last":self.history.last()
        })
    }

    pub fn history(&self) -> Value {
        json!(self.history)
    }
}
