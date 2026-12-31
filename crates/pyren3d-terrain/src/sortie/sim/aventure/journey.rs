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

mod activity;
mod climb_log;
mod cold;
mod conditioning;
mod conditions;
pub use conditions::seasonal_ground;
mod disciplines;
mod discoveries;
pub use disciplines::{Discipline, DisciplineProgress};
mod events;
pub use events::Fall;
mod alpinism;
mod off_route;
pub use off_route::OffRoute;
mod party;
pub use party::Party;
mod rest;
pub(super) use rest::ProjectedNight;
mod rock;
mod routes;
mod sacs;
pub use rock::{ClimbOrder, RockAction};
mod skills;
#[cfg(test)]
mod tests;
use discoveries::Stamp;
use rest::{Report, Rest};
use skills::{Experience, Totals};
pub(super) use skills::{Exposure, ProjectedProgress};

// Exact integral units for each rate.
// Convert cumulative readings first: rounding a tiny step independently
// at each tick would change the total when the same path is subdivided.
const DROP: u64 = 6_000_000;
const PER_M: u64 = 3 * DROP / 1000;
const PER_UP_M: u64 = 5 * DROP / 100;

// Only anchor altitudes changed. Recover the fraction of a saved pitch
// from its horizontal projection, including the player's actual approach.
fn pitch_height(pitch: super::climbing::Pitch, [x, y]: [f64; 2]) -> Option<f64> {
    let [a, b, h] = pitch.start;
    let [u, v, z] = pitch.end;
    let length = (u - a).hypot(v - b);
    if length == 0. {
        return None;
    }
    let fraction = ((x - a).hypot(y - b) / length).min(1.);
    let height = h + fraction * (z - h);
    pitch.contains([x, y, height]).then_some(height)
}

fn delta(before: f64, after: f64, units: u64) -> u64 {
    let quantize = |x: f64| (x * units as f64).round() as u64;
    quantize(after).saturating_sub(quantize(before))
}

fn effort_units((d, up): (f64, f64), (distance, ascent): (f64, f64)) -> u64 {
    delta(d, distance, PER_M) + delta(up, ascent, PER_UP_M)
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
struct Outing {
    #[serde(default, skip_serializing_if = "disciplines::Disciplines::empty")]
    xp: disciplines::Disciplines,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    ice_cells: Vec<(i16, i16, f64)>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    practice_cells: Vec<([i16; 3], f64)>,
    #[serde(default)]
    camp_nap_taken: bool,
    #[serde(default)]
    return_paid: u64,
    earned_units: u64,
    active_s: u64,
    z2_s: u32,
    peak_zone: u8,
    low_breath: bool,
    last_move: Option<u32>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Journey {
    #[serde(default)]
    activity: activity::Activity,
    #[serde(default)]
    practice: alpinism::Practice,
    // A cleared objective can also mean abandonment or rescue. Only a
    // successful visit or challenge advances this persistent marker.
    #[serde(default)]
    last_success: (u64, String),
    /// Spendable balance. Shop transactions affect only this field.
    pub drops: u64,
    // Pending summit bonuses span overnight camps, but never a rescue.
    #[serde(default)]
    pending_return: u64,
    #[serde(default)]
    autonomous_returns: u32,
    #[serde(default)]
    starter_received: bool,
    // A reservation for equipment kept at the school wall, never personal stock.
    #[serde(default)]
    pub(super) school_kit: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    distress_s: Option<f64>,
    #[serde(default)]
    deaths: u32,
    #[serde(default)]
    environment: conditions::Environment,
    #[serde(default)]
    backtrack: Vec<[f64; 2]>,
    #[serde(default, skip_serializing_if = "conditions::Crossing::empty")]
    crossing: conditions::Crossing,
    #[serde(default)]
    events: events::Events,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    sacs: Option<sacs::Sacs>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    rock: Option<rock::Wall>,
    #[serde(default, skip_serializing_if = "climb_log::Log::empty")]
    climb_log: climb_log::Log,
    #[serde(default)]
    collective_visits: Vec<party::GroupVisit>,
    #[serde(skip)]
    approval: Option<(String, u32, String)>,
    #[serde(default)]
    solidarity_day: Option<i64>,
    fraction: u64,
    outing: Outing,
    active_s: u64,
    distance_m: f64,
    ascent_m: f64,
    descent_m: f64,
    experience: Experience,
    #[serde(default, skip_serializing_if = "disciplines::Disciplines::empty")]
    disciplines: disciplines::Disciplines,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    historical_xp: Option<disciplines::Disciplines>,
    #[serde(default, skip_serializing_if = "conditioning::Conditioning::empty")]
    conditioning: conditioning::Conditioning,
    #[serde(
        default,
        skip_serializing_if = "disciplines::practice::Fractions::empty"
    )]
    discipline_fractions: disciplines::practice::Fractions,
    stamps: BTreeMap<String, Stamp>,
    animals: BTreeMap<String, Stamp>,
    pin: String,
    // Lifetime counters survive a night, unlike the current outing.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    expedition_start: Option<(f64, f64)>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ambition: Option<String>,
    achievements: BTreeSet<String>,
    // Missing only on saves predating the gradual equipment unlocks.
    #[serde(default)]
    previous_unlocks: Option<BTreeSet<String>>,
    cap: bool,
    ascent_paid: bool,
    last_hut: Option<String>,
    #[serde(default, deserialize_with = "rest::restore_rest")]
    rest: Option<Rest>,
    rest_fraction: f64,
    #[serde(skip)]
    rest_ticks: u32,
    history: Vec<Report>,
    rescues: u32,
    // Historical save field. Counts nights, also used to number camp stages
    // and visits. A night without an outing still advances those counters.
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
        self.restore_experience();
        if self.previous_unlocks.is_none() {
            self.previous_unlocks = Some(self.achievements.clone());
        }
        self.distance_awards();
        self.ascent_awards();
        self.passport_awards();
    }

    pub(super) fn earned_before_rebalance(&self, goal: &str) -> bool {
        self.previous_unlocks
            .as_ref()
            .is_some_and(|old| old.contains(goal))
    }

    pub fn earned_ranks(&self) -> [(&'static str, u8); 9] {
        let rows = Aptitudes::default().rows();
        std::array::from_fn(|i| (rows[i].1, self.experience.rank(i)))
    }

    /// The starting allowance is neither an outing reward nor a refill.
    pub fn new_adventure() -> Self {
        Self {
            drops: 300,
            historical_xp: Some(Default::default()),
            previous_unlocks: Some(BTreeSet::new()),
            ..Self::default()
        }
    }

    pub fn pending_return(&self) -> u64 {
        self.pending_return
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
        self.school_kit = false;
        let bonus = std::mem::take(&mut self.pending_return);
        if bonus > 0 {
            self.autonomous_returns += 1;
            self.passport_awards();
            self.outing.return_paid += bonus;
            self.credit(bonus * DROP);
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
            && self.pending_return <= u64::MAX / DROP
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
            && self.practice.valid()
            && self.outing.practice_cells.len() <= 64
            && self
                .outing
                .practice_cells
                .iter()
                .all(|(_, d)| (0. ..=300.).contains(d))
            && self.outing.ice_cells.len() <= 1024
            && self
                .outing
                .ice_cells
                .iter()
                .all(|c| (0. ..=20.).contains(&c.2))
            && self.experience.valid()
            && self.events.valid(run.clock_s)
            && self.climb_log.valid(self.on_climb())
            && self
                .rock
                .is_none_or(|w| !self.on_sacs() && !self.resting() && w.valid(run))
            && self.sacs.is_none_or(|s| s.valid(run) && !self.resting())
            && self.crossing.valid()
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
        self.step_on_ground(run, input, following, shelter, |_, _| None)
    }

    pub fn step_on_ground(
        &mut self,
        run: &mut Sortie,
        input: ManualInput,
        following: bool,
        shelter: Option<&crate::aventure_atlas::Site>,
        height: impl Fn(f64, f64) -> Option<f64>,
    ) -> StepOut {
        run.rt.thermal_loads.shelter_weather = shelter.filter(|s| s.guarded()).map(|_| HUT_AIR);
        let result = self.commit_motion(
            run,
            input,
            following,
            shelter.is_some(),
            None,
            Some(&height),
        );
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
        self.step_activity(run, input, following, sheltered, None)
    }

    pub(super) fn step_activity(
        &mut self,
        run: &mut Sortie,
        input: ManualInput,
        following: bool,
        sheltered: bool,
        climbing: Option<crate::physio::performance::ClimbingWork>,
    ) -> StepOut {
        self.commit_motion(run, input, following, sheltered, climbing, None)
    }

    fn commit_motion(
        &mut self,
        run: &mut Sortie,
        input: ManualInput,
        following: bool,
        sheltered: bool,
        climbing: Option<crate::physio::performance::ClimbingWork>,
        height: Option<&dyn Fn(f64, f64) -> Option<f64>>,
    ) -> StepOut {
        if self.resting()
            || self.waiting()
            || run.rt.resilience.retired.is_some()
            || run.phase != Phase::Running
        {
            return StepOut::default();
        }
        let before = Totals::read(run);
        let (d, up, down) = (before.meters, before.up, before.down);

        run.rt.thermal_loads.sheltered = sheltered || self.events.blanket_until > run.clock_s;
        let last = run.samples.last().or(run.origin.as_ref());
        let previous = last.map(|p| [p.x, p.y]);
        let from = last.map_or(input.pos[2], |p| p.h);
        let elevation = run.rt.session.seed_elevation(from);
        if climbing.is_some() {
            elevation.prepare_climb(from, input.pos[2]);
        } else if let (Some(start), Some(height)) = (previous, height) {
            if input.moved_m > 0. && input.surface != crate::physio::model::Surface::Water {
                let [x, y, _] = input.pos;
                super::terrain::sample_relief(elevation, start, [x, y], height);
            }
        }
        run.rt.alpine_load = self
            .environment
            .walk
            .filter(|_| climbing.is_none() && input.moved_m > 0.)
            .map(|w| w.load(input.slope));
        if climbing.is_some() {
            run.rt.adventure_benefit = Default::default();
            run.rt.adventure_benefit.training = self.conditioning.effects(run.scene_unix_s());
        } else {
            self.prepare_benefit(run);
        }
        let output = run.step_activity(Motion::Manual(input), climbing);
        run.rt.alpine_load = None;
        if sheltered && output.frame.is_some() && !run.rt.last_load.moving {
            Self::replenish(run, 1.);
        }
        Self::check_cold(run);
        let rt = &run.rt;
        let s = &rt.session;
        let meters = s.distance_m - d;
        let Some(f) = output.frame else { return output };
        let rise = (s.ascent_m - up).max(0.);
        self.activity.tick(
            meters.max(0.),
            from,
            input.pos[2],
            climbing.is_some() && rt.last_load.moving,
        );
        if !following {
            self.events.surface = input.surface;
            self.events.observe(
                run,
                self.environment,
                if climbing.is_some() { 0. } else { meters },
                input.slope,
                rise,
                input.pos[2],
                f.readout.m_tech,
            );
        }
        if (meters <= 0. && climbing.is_none()) || !rt.last_load.moving {
            self.outing.z2_s = 0;
            self.outing.low_breath = false;
            return output;
        }
        let point = [input.pos[0], input.pos[1]];
        let walking = climbing.is_none() && input.surface != crate::physio::model::Surface::Water;
        let ice = self.advance_crossing(previous.unwrap_or(point), point, walking);
        self.record_path(point, run);
        self.outing.last_move = Some(run.clock_s);
        self.outing.active_s += 1;
        self.active_s += 1;
        let fall = (s.descent_m - down).max(0.);
        if walking || climbing.is_some() {
            self.conditioning.train(
                run.scene_unix_s(),
                climbing.is_some() || input.slope.abs() >= 0.10,
                input.pos[2] >= 2300.,
            );
        }
        if walking {
            self.ground_xp(&input, f.readout.gait, meters, rise, fall, ice);
        }
        self.distance_m += meters;
        self.ascent_m += rise;
        self.descent_m += fall;
        self.credit(effort_units((d, up), (s.distance_m, s.ascent_m)));
        let readout = f.readout;
        self.experience.walk(
            run,
            &mut self.outing.low_breath,
            before,
            Exposure::new(input.pos[2], &readout),
            1.,
            self.outing.active_s as f64,
        );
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
            self.complete_objective();
        }
        output
    }

    fn vo2max(&self) -> u8 {
        Self::vo2max_at(self.active_s)
    }

    fn vo2max_at(active_s: u64) -> u8 {
        let hours = active_s / 3600;
        40 + (1..=15_u64)
            .take_while(|n| n * (n + 1) / 2 <= hours)
            .count() as u8
    }

    /// Re-anchor the last committed sample once on changing elevation models.
    /// A fresh start can be repositioned before its first tick. Climbs stay
    /// on the line between anchors, never on the ground beneath that line.
    /// Return true when the caller must discard its old slope history.
    pub fn resume_ground(
        &mut self,
        run: &mut Sortie,
        revision: u8,
        height: impl FnOnce(f64, f64) -> Option<f64>,
    ) -> Result<bool, &'static str> {
        if revision > super::ALTITUDE_REVISION {
            return Err("Version du relief incompatible.");
        }
        let climbing = self.on_climb();
        if revision == super::ALTITUDE_REVISION && (climbing || !run.samples.is_empty()) {
            return Ok(false);
        }
        let last = run
            .samples
            .last_mut()
            .or(run.origin.as_mut())
            .ok_or("Position manquante.")?;
        let xy = [last.x, last.y];
        let h = match (&mut self.rock, &mut self.sacs) {
            (Some(wall), None) => wall.resume_height(xy, height),
            (None, Some(cable)) => cable.resume_height(xy, height),
            (None, None) => height(last.x, last.y),
            _ => None,
        }
        .ok_or("Relief de référence indisponible.")?;
        // Pitch validation is stricter than the millimetre tolerance for
        // ground samples. Never leave a climber slightly off the new line.
        if h == last.h || (!climbing && (last.h - h).abs() <= 0.001) {
            return Ok(false);
        }
        last.h = h;
        run.rt.session.resume_elevation(h);
        self.activity.reset_elevation();
        // Restore sampled the weather at the previous altitude. Recompute
        // snow and wetness from the same hours at the corrected elevation.
        let now = run.scene_unix_s();
        let weather = std::mem::take(&mut run.setup.weather);
        super::refresh(run, now, weather);
        Ok(true)
    }

    /// The next stride starts here. Neither a glacier crossing nor a retreat
    /// path can span the airborne section of a hike.
    pub fn resume_after_flight(&mut self, run: &mut Sortie, [x, y, h]: [f64; 3]) {
        if let Some(last) = run.samples.last_mut().or(run.origin.as_mut()) {
            last.x = x;
            last.y = y;
            last.h = h;
            last.speed_mps = 0.;
            last.moving = false;
            last.slope = 0.;
        }
        run.rt.session.resume_elevation(h);
        self.activity.reset_elevation();
        self.crossing = Default::default();
        self.backtrack.clear();
        self.outing.last_move = None;
    }

    /// Exact counters for intermediate milestones, without rounding near a threshold.
    pub fn lifetime_metres(&self) -> [f64; 2] {
        [self.distance_m, self.ascent_m]
    }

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
            "level":self.level(),"pendingReturn":self.pending_return,"autonomousReturns":self.autonomous_returns,
            "guide":self.sponsored(),"guideCount":self.guide_progress(),"guideTarget":Self::GUIDE_TARGET,
            "schoolKit":self.school_kit,"drops":self.drops, "earned":self.outing.earned_units/DROP, "rewards":rewards::ui(),
            "activeS":self.active_s, "distanceM":self.distance_m, "ascentM":self.ascent_m, "descentM":self.descent_m,
            "vo2max":active.vo2max, "nextVo2max":self.vo2max(),
            "skills":self.experience.ui(active.aptitudes), "mountainSkills":self.practice.ui(), "snow":self.environment.walk.map(|w|w.snow.label()), "technique":self.environment.walk.map(|w|w.technique),
            "collective":self.collective_visits,
            "stamps":self.stamps.values().collect::<Vec<_>>(),
            "animals":self.animals.values().collect::<Vec<_>>(),
            "nextBadges":self.next_badges(), "badgeGroups":discoveries::BADGES,
            "passportGoals":self.passport_goals(),
            "achievements":self.achievements,"cap":self.cap,"pin":self.pin,"ascentPaid":self.ascent_paid,
            "solidarity":self.can_request_meal(run), "rest":self.rest_info(), "rescueCost":self.rescue_cost(run),
            "destination":destination,
            "rescues":self.rescues,"deaths":self.deaths,"completed":self.completed_outings(),"longestM":self.longest_m,
            "incident":self.incident(),"effect":self.effect(run),
            "last":self.history.last().map(Report::view)
        })
    }

    pub fn history(&self) -> Value {
        Value::Array(self.history.iter().map(Report::view).collect())
    }
}
