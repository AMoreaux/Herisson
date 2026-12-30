//! Desktop races request a continuous intensity. The HR reserve and zone
//! are outputs. Historical simulations retain the zone controller below.
//! « Mode jeu réaliste » (US-26): the effort chosen by heart-rate zone
//! (J / K, Maj relance), the pause, and the session accumulator that gives
//! the bilan and the breadcrumb compared with a real track ([`super::compare`]).
//! Pure and native; the viewer only reads keys and paints.
//!
//! **Control law (PO choice 6.4 B, crans de zone de FC).** The player picks a
//! target zone `z` ∈ Z1 … Z5 (Z2 at entry). Maj held asks `z + 1` (capped at
//! Z5) while the Souffle is not emptied. The displayed HR of the model is
//! `HR = (HRrest + f × (HRmax − HRrest)) × (1 + drift)` (US-25), so the
//! intensity that puts the displayed HR at the middle `m_z` of the zone is
//! solved in closed form:
//!
//! `f = clamp(((HRrest + m_z × (HRmax − HRrest)) / (1 + drift) − HRrest) / (HRmax − HRrest), 0, 1)`
//!
//! with `drift` evaluated at the current exercise time (and the US-29 / 30
//! `drift_scale`). Before 15 min `f = m_z` (the middle of Z2 is the US-25
//! reference effort, 0,65 VO2R); then the drift lowers `f` and therefore the
//! speed at a constant zone, « comportement de terrain ». Passe réalisme:
//! `drift` uses the intensity-weighted drift clock
//! ([`PhysioState::drift_load_s`]) and the direct heat effect
//! ([`super::model::thermal_hr_bpm`]) is taken off the target the same way,
//! so in the heat the runner slows to keep the zone; the closed form gives
//! the **target** HR ([`Readout::hr_target`]), which the displayed HR
//! reaches with its kinetics (τ = 40 s, ≈ 2 min). The US-25
//! limits still apply after the law: low-reserve cap and Souffle emptied →
//! threshold; then the actual zone can differ from the target one.
//!
//! **Pause.** While paused nothing advances: no glycogen use, no drift or
//! recovery clock, no Souffle change, no movement, no session time, no
//! sweat.
//!
//! **US-29 « Hydratation ».** [`Realiste::hydration`] is `None` until the
//! viewer loads the profile's sweat rate and the Sac's containers (always in
//! the app's Réaliste; the US-26 tests run without it). The modifiers each
//! step uses are [`Realiste::mods_now`]: the external ones (`mods`, set by
//! the viewer from the weather) plus the live carried mass of the Sac
//! (food left + water left + empty containers → `carried_kg`), the fluid
//! deficit (→ the dehydration cap) and the fluid drift factor (×
//! `drift_scale`). Empty Sac and no hydration: exactly `mods`, the US-26
//! step bit for bit. « Remplir » stands the runner still
//! ([`Realiste::speed`] is 0 until the refill time has passed).
//!
//! **US-31 « Vêtements ».** [`Realiste::thermal`] (`None` in the US-26 tests,
//! always set in the app) carries the run's layers and the thermal balance
//! ([`super::thermique`]). `mods_now` adds every layer's mass (worn or
//! packed) to `carried_kg` and scales Souffle recovery down to 70%
//! depending on cold strain. Each step ticks the balance at the step's
//! metabolic power and speed, then hands its `g_V` to the sweat before the
//! hydration tick (« Chaud » → more sweat → the US-29 drift). « Mettre /
//! Retirer » ([`Realiste::toggle_layer`]) stands the runner 30 s, like
//! « Remplir ». An undeclared outfit gets an implicit base when loaded.
//!
//! **US-34 « Matériel ».** [`Realiste::gear`] (`None` in the earlier tests)
//! carries the run's crampons, piolet and bâtons: every carried item joins
//! `carried_kg` to the gram (worn or packed), a gesture (chausser 2 min,
//! déchausser 1 min, piolet / bâtons 15 s) stands the runner still like a
//! layer change, and the gesture timer ticks with the session. The terrain
//! matrix itself (malus, caps, refusal) is applied by the run's step
//! (`sortie::sim`). No gear carried: the US-31 step bit for bit.

use super::hydratation::{combined_drift_scale, Hydration, HydrationBilan};
use super::materiel::GearRun;
use super::model::{drift, Conditions, Effort, Engine, Modifiers, PhysioState, Readout};
use super::sac::Fuel;
use super::thermique::{Thermal, ThermalBilan};
use crate::track::ELEVATION_THRESHOLD_M;

/// Zone at entry.
pub const DEFAULT_ZONE: u8 = 2;
/// A breadcrumb point every this much horizontal distance, metres.
pub const CRUMB_STEP_M: f64 = 10.0;
/// At most this many breadcrumb points; beyond, every other one is dropped
/// and the step doubles (amortised, ~160 km at 10 m).
pub const MAX_CRUMBS: usize = 16_384;
/// D+ / D− noise threshold: the US-11 hysteresis rule of the tracks (a rise
/// or a fall counts once the height moved more than 5 m from the last
/// extreme; the change in progress counts in full), so the bilan and the
/// comparison agree.
pub const ELEVATION_NOISE_M: f64 = ELEVATION_THRESHOLD_M;

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
enum Trend {
    Flat,
    Up,
    Down,
}

/// [`crate::elevation_gain`] fed one height at a time.
#[derive(Clone, Copy, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
pub(crate) struct Elevation {
    up: f64,
    down: f64,
    extreme: f64,
    candidate: f64,
    trend: Trend,
}

impl Elevation {
    fn new(h: f64) -> Self {
        Self {
            up: 0.0,
            down: 0.0,
            extreme: h,
            candidate: h,
            trend: Trend::Flat,
        }
    }

    pub(crate) fn resume(h: f64, up: f64, down: f64) -> Self {
        Self {
            up,
            down,
            ..Self::new(h)
        }
    }

    /// A pitch can take minutes to gain five metres. Its direction is
    /// known before the step, so count it immediately. Confirm a pending
    /// walk only if it went the same way, otherwise turn at the actual foot.
    pub(crate) fn prepare_climb(&mut self, from: f64, to: f64) {
        let (trend, start) = if to > from {
            (Trend::Up, self.candidate.min(from))
        } else if to < from {
            (Trend::Down, self.candidate.max(from))
        } else {
            return;
        };
        if self.trend == trend && self.candidate == from {
            return;
        }
        let (up, down) = self.totals();
        *self = Self {
            trend,
            ..Self::resume(start, up, down)
        };
    }

    pub(crate) fn push(&mut self, h: f64) {
        let th = ELEVATION_NOISE_M;
        match self.trend {
            Trend::Flat => {
                if h - self.extreme > th {
                    self.trend = Trend::Up;
                    self.candidate = h;
                } else if self.extreme - h > th {
                    self.trend = Trend::Down;
                    self.candidate = h;
                }
            }
            Trend::Up => {
                if h > self.candidate {
                    self.candidate = h;
                } else if self.candidate - h > th {
                    self.up += self.candidate - self.extreme;
                    self.extreme = self.candidate;
                    self.candidate = h;
                    self.trend = Trend::Down;
                }
            }
            Trend::Down => {
                if h < self.candidate {
                    self.candidate = h;
                } else if h - self.candidate > th {
                    self.down += self.extreme - self.candidate;
                    self.extreme = self.candidate;
                    self.candidate = h;
                    self.trend = Trend::Up;
                }
            }
        }
    }

    /// (D+, D−) with the change in progress counted in full.
    pub(crate) fn totals(&self) -> (f64, f64) {
        match self.trend {
            Trend::Up => (self.up + self.candidate - self.extreme, self.down),
            Trend::Down => (self.up, self.down + self.extreme - self.candidate),
            Trend::Flat => (self.up, self.down),
        }
    }
}
/// A session shorter than this (moving time, s) and this distance (m) gives
/// no bilan.
pub const MIN_SESSION_S: f64 = 1.0;
pub const MIN_SESSION_M: f64 = 1.0;

/// Target HR zone, J / K.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct ZoneControl {
    /// 1 … 5.
    pub target: u8,
    /// None keeps old, reproducible zone-based ghosts and benchmarks.
    pub intensity: Option<u8>,
}

impl Default for ZoneControl {
    fn default() -> Self {
        Self {
            target: DEFAULT_ZONE,
            intensity: None,
        }
    }
}

impl ZoneControl {
    pub fn set_intensity(&mut self, value: u8) {
        self.intensity = Some(value.min(100));
    }

    /// The low end denotes an easy walk. Pause is a separate command.
    pub fn demand(self) -> Option<f64> {
        self.intensity.map(|p| {
            if p < 30 {
                0.18 + 0.004 * f64::from(p)
            } else {
                f64::from(p) / 100.
            }
        })
    }

    /// J: one point down in race mode.
    pub fn down(&mut self) {
        if let Some(i) = self.intensity {
            return self.set_intensity(i.saturating_sub(1));
        }
        self.target = self.target.saturating_sub(1).clamp(1, 5);
    }

    /// K: one point up in race mode.
    pub fn up(&mut self) {
        if let Some(i) = self.intensity {
            return self.set_intensity(i + 1);
        }
        self.target = (self.target + 1).clamp(1, 5);
    }

    pub fn set(&mut self, zone: u8) {
        self.intensity = None;
        self.target = zone.clamp(1, 5);
    }

    /// Zone asked this frame and whether the relance is active: Maj gives
    /// +1 zone (capped at Z5) only while the Souffle is not emptied.
    pub fn effective(self, boost: bool, souffle_empty: bool) -> (u8, bool) {
        let active = boost && !souffle_empty && self.target < 5;
        (if active { self.target + 1 } else { self.target }, active)
    }
}

/// Intensity (share of VO2R) putting the target HR at the middle of
/// `zone` with `drift_s` s on the drift clock (the intensity-weighted
/// exercise time, [`PhysioState::drift_load_s`]; closed-form law, module
/// doc), the direct heat effect of `mods` taken off.
pub fn effort_for_zone(engine: &Engine, zone: u8, drift_s: f64, mods: &Modifiers) -> Effort {
    let a = &engine.athlete;
    let hrr = (a.hr_max - a.hr_rest).max(1.0);
    let vo2r = engine.zones.middle(usize::from(zone));
    let target_hr = a.hr_rest + vo2r * hrr;
    let d = drift(engine.params, drift_s) * mods.drift_scale.unwrap_or(1.0);
    let heat = mods.thermal_bpm(engine.params);
    let f = (((target_hr - heat) / (1.0 + d) - a.hr_rest) / hrr).clamp(0.0, 1.0);
    Effort { vo2r: f }
}

/// One breadcrumb point of the run.
#[derive(Clone, Copy, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct Crumb {
    /// Local metres (east, north).
    pub x: f64,
    pub y: f64,
    /// Ground height, m.
    pub h: f64,
    /// Horizontal distance since the start of the session, m.
    pub d: f64,
    /// Elapsed simulation time, including in-world stops, excluding game pauses.
    pub t: f64,
}

/// Running totals of a session (pause excluded).
#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct Session {
    /// Session time, stops included, pauses excluded, s.
    pub total_s: f64,
    /// Moving time, s.
    pub moving_s: f64,
    pub distance_m: f64,
    pub ascent_m: f64,
    pub descent_m: f64,
    /// D+ / D− hysteresis.
    elevation: Option<Elevation>,
    /// Moving time per zone of the displayed HR: `[sous Z1, Z1 … Z5]`.
    pub zone_s: [f64; 6],
    pub glycogen_start_g: f64,
    pub glycogen_end_g: f64,
    // The race worker keeps its own distance trace and never exports a solo map.
    #[serde(skip)]
    pub crumbs: Vec<Crumb>,
    crumb_step_m: f64,
    /// Last position seen (for the final crumb).
    last: Option<Crumb>,
}

impl Session {
    /// Begin a new leg without charging the change of height between legs.
    pub(crate) fn resume_elevation(&mut self, h: f64) {
        self.elevation = Some(Elevation::resume(h, self.ascent_m, self.descent_m));
    }

    pub(crate) fn seed_elevation(&mut self, h: f64) -> &mut Elevation {
        self.elevation.get_or_insert_with(|| Elevation::new(h))
    }

    pub fn new(glycogen_g: f64) -> Self {
        Self {
            total_s: 0.0,
            moving_s: 0.0,
            distance_m: 0.0,
            ascent_m: 0.0,
            descent_m: 0.0,
            elevation: None,
            zone_s: [0.0; 6],
            glycogen_start_g: glycogen_g,
            glycogen_end_g: glycogen_g,
            crumbs: Vec::new(),
            crumb_step_m: CRUMB_STEP_M,
            last: None,
        }
    }

    /// One unpaused frame of `dt` s: `moved_m` horizontal metres done this
    /// frame, the position after it `(x, y, h)`, the readout of the frame
    /// and the glycogen after it.
    pub fn record(
        &mut self,
        dt: f64,
        moved_m: f64,
        pos: [f64; 3],
        moving: bool,
        zone: u8,
        glycogen_g: f64,
    ) {
        if !(dt > 0.0 && dt.is_finite()) {
            return;
        }
        self.total_s += dt;
        self.glycogen_end_g = glycogen_g;
        let moved = moved_m.max(0.0);
        if moving {
            self.moving_s += dt;
            self.zone_s[usize::from(zone.min(5))] += dt;
        }
        self.distance_m += moved;
        let [x, y, h] = pos;
        if h.is_finite() && (moving || moved > 0.0 || self.elevation.is_none()) {
            let e = self.elevation.get_or_insert(Elevation::new(h));
            e.push(h);
            (self.ascent_m, self.descent_m) = e.totals();
        }
        let crumb = Crumb {
            x,
            y,
            h,
            d: self.distance_m,
            t: self.total_s,
        };
        self.last = Some(crumb);
        let due = self
            .crumbs
            .last()
            .is_none_or(|c| self.distance_m - c.d >= self.crumb_step_m);
        if due {
            if self.crumbs.len() >= MAX_CRUMBS {
                let mut k = 0;
                self.crumbs.retain(|_| {
                    k += 1;
                    k % 2 == 1
                });
                self.crumb_step_m *= 2.0;
            }
            self.crumbs.push(crumb);
        }
    }

    /// The bilan, or `None` for an empty session.
    pub fn finish(mut self) -> Option<Bilan> {
        if self.moving_s < MIN_SESSION_S && self.distance_m < MIN_SESSION_M {
            return None;
        }
        if let Some(last) = self.last {
            if self.crumbs.last().is_none_or(|c| last.d > c.d) {
                self.crumbs.push(last);
            }
        }
        let pace = if self.distance_m >= 10.0 && self.moving_s > 0.0 {
            Some(self.moving_s / self.distance_m * 1_000.0)
        } else {
            None
        };
        Some(Bilan {
            total_s: self.total_s,
            moving_s: self.moving_s,
            distance_m: self.distance_m,
            ascent_m: self.ascent_m,
            descent_m: self.descent_m,
            zone_s: self.zone_s,
            glycogen_start_g: self.glycogen_start_g,
            glycogen_end_g: self.glycogen_end_g,
            glycogen_used_g: (self.glycogen_start_g - self.glycogen_end_g).max(0.0),
            avg_pace_s_per_km: pace,
            carb_intake_g: None,
            water_l: None,
            hydration: None,
            thermal: None,
            crumbs: self.crumbs,
        })
    }
}

/// « Bilan » of a finished session (kept in memory, last one only, PO 6.6 A).
#[derive(Clone, Debug, PartialEq)]
pub struct Bilan {
    pub total_s: f64,
    pub moving_s: f64,
    pub distance_m: f64,
    pub ascent_m: f64,
    pub descent_m: f64,
    /// `[sous Z1, Z1 … Z5]`, sums to `moving_s`.
    pub zone_s: [f64; 6],
    pub glycogen_start_g: f64,
    pub glycogen_end_g: f64,
    pub glycogen_used_g: f64,
    /// Moving time per km; `None` under 10 m.
    pub avg_pace_s_per_km: Option<f64>,
    /// US-28 extension point: carbohydrates taken (none in US-26).
    pub carb_intake_g: Option<f64>,
    /// US-29: water drunk, L (`None` without the hydration model).
    pub water_l: Option<f64>,
    /// US-29: sweat loss, balance (end and worst), refills.
    pub hydration: Option<HydrationBilan>,
    /// US-31: time in Froid / Confort / Chaud, layer changes (`None`
    /// without clothing or weather).
    pub thermal: Option<ThermalBilan>,
    pub crumbs: Vec<Crumb>,
}

/// What the frame of the Réaliste needs from the viewer.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct StepInput {
    pub at: Conditions,
    /// Maj held.
    pub boost: bool,
    /// Position after the movement `(x, y, ground height)`.
    pub pos: [f64; 3],
    /// Horizontal metres moved this frame.
    pub moved_m: f64,
    pub dt: f64,
}

/// One frame of the Réaliste.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Frame {
    pub readout: Readout,
    /// Zone asked after the relance.
    pub zone: u8,
    pub boost_active: bool,
}

pub(crate) use super::thermal_load::ThermalLoads;
pub use super::thermal_load::{ThermalCause, ThermalReading};

/// The Réaliste: engine, physiological state, effort control, pause and
/// the session since it started.
#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
pub struct Realiste {
    pub resilience: super::resilience::Resilience,
    pub sleep: super::sleep::Sleep,
    pub nutrition: super::nutrition::Nutrition,
    pub strategy: super::nutrition::Strategy,
    /// Immutable snapshot for the simulation and its read-only athlete panel.
    pub profile: Option<super::profile::Profile>,
    pub fatigue: super::performance::Fatigue,
    pub(crate) thermal_loads: ThermalLoads,
    pub endurance: super::endurance::Endurance,
    pub last_load: super::performance::Load,
    #[serde(skip)]
    pub(crate) adventure_benefit: super::performance::AdventureBenefit,
    #[serde(skip)]
    pub(crate) alpine_load: Option<super::performance::ClimbingWork>,
    pub hands_required: bool,
    pub engine: Engine,
    pub state: PhysioState,
    /// US-28 to US-31 extension points, neutral in US-26. Each unpaused
    /// step sets `carb_intake_g_per_h` from [`Realiste::fuel`] (0 without
    /// food: the US-25 step, bit for bit).
    pub personal: super::calibration::Personal,
    pub mods: Modifiers,
    pub control: ZoneControl,
    pub paused: bool,
    /// Derived from the replay contract or the current rest action.
    #[serde(skip)]
    pub drift_rest: super::model::DriftRest,
    /// Reconstructed from the competition pin, including on cold resume.
    #[serde(skip)]
    pub legacy_legs: bool,
    #[serde(skip)]
    pub legacy_arms: bool,
    #[serde(skip)]
    pub legacy_poles: bool,
    /// Aneto races through rules v6 predate contact-based recruitment.
    #[serde(skip)]
    pub legacy_support: bool,
    #[serde(default)]
    pub arms: super::performance::ArmLoads,
    pub session: Session,
    /// US-28: the run's food, gut pool and reminder (ticks with the session).
    pub fuel: Fuel,
    /// US-29: sweat, water carried, fluid balance (`None`: no hydration,
    /// the US-26 / 28 behaviour).
    pub hydration: Option<Hydration>,
    /// US-31: the run's layers and thermal balance (`None`: no clothing
    /// model, the US-29 behaviour).
    pub thermal: Option<Thermal>,
    /// US-34: the run's gear (`None`: no gear model, the US-31 behaviour).
    pub gear: Option<GearRun>,
    /// US-36: the stop at a refuge in progress (water, resupply); the
    /// runner stands. Started and ended by the run (`sortie::sim`).
    // Competition aid stops use the hydration timer, not solo refuge services.
    #[serde(skip)]
    pub refuge: Option<crate::ravitaillement::arret::RefugeStop>,
}

impl Realiste {
    pub fn new(engine: Engine) -> Self {
        let state = engine.start();
        Self {
            engine,
            resilience: Default::default(),
            sleep: Default::default(),
            nutrition: Default::default(),
            strategy: Default::default(),
            session: Session::new(state.glycogen_g),
            state,
            personal: Default::default(),
            mods: Modifiers::default(),
            control: ZoneControl::default(),
            paused: false,
            drift_rest: Default::default(),
            legacy_legs: false,
            legacy_arms: false,
            legacy_poles: false,
            legacy_support: false,
            arms: Default::default(),
            fuel: Fuel::default(),
            hydration: None,
            thermal: None,
            profile: None,
            gear: None,
            fatigue: Default::default(),
            thermal_loads: Default::default(),
            endurance: Default::default(),
            last_load: Default::default(),
            adventure_benefit: Default::default(),
            alpine_load: None,
            hands_required: false,
            refuge: None,
        }
    }

    /// The modifiers of this instant (module doc): `mods` plus the Sac's
    /// live carried mass and, with the hydration model, the fluid deficit
    /// and the fluid drift factor. Neutral inputs give `mods` unchanged.
    pub fn mods_now(&self) -> Modifiers {
        use super::model::DriftRest;
        let mut m = self.mods;
        m.drift_rest = match self.drift_rest {
            DriftRest::Standing if self.sleep.sleeping() => DriftRest::Sleep,
            DriftRest::Standing
                if self.at_refuge() || self.thermal_loads.shelter_weather.is_some() =>
            {
                DriftRest::Shelter
            }
            rest => rest,
        };
        // The walking end of the slider also constrains downhill speed.
        // Tighter equipment limits always win.
        if let Some(i) = self.control.intensity.filter(|i| *i <= 20) {
            let walk = 1.2 + f64::from(i) * 0.04;
            m.walk_only = true;
            m.v_max_mps = Some(m.v_max_mps.map_or(walk, |v| v.min(walk)));
        }
        if self.control.intensity.is_some() && !m.swimming {
            self.resilience.constrain(&mut m);
        }
        let carried_g = self.fuel.carried_g()
            + self.hydration.as_ref().map_or(0.0, Hydration::carried_g)
            + self.thermal.as_ref().map_or(0.0, Thermal::carried_g)
            + self.gear.as_ref().map_or(0.0, GearRun::carried_g);
        m.shoe_pair_kg = self.gear.as_ref().and_then(|g| {
            let pair = &g.sac.chaussures;
            pair.emporte.then_some(pair.masse_kg)
        });
        if carried_g > 0.0 {
            m.carried_kg += carried_g / 1_000.0;
        }
        if let Some(h) = &self.hydration {
            m.fluid_deficit = Some(h.deficit());
            m.drift_scale = combined_drift_scale(
                m.drift_scale,
                h.fluid_factor(&self.engine.params.hydratation),
            );
        }
        // Cold can slow Souffle recovery by up to 30%.
        if let Some(k) = self
            .thermal
            .as_ref()
            .and_then(|t| t.souffle_refill_scale(&self.engine.params.vetements))
        {
            m.souffle_refill_scale = Some(k);
        }
        // Passe réalisme: « Chaud » adds to the direct heat effect on the HR.
        if self.thermal.as_ref().is_some_and(|t| t.overheat() > 0.) {
            m.chaud = true;
            m.clothing_heat = self.thermal.as_ref().map(Thermal::overheat);
        }
        m
    }

    /// Effort of this frame, the zone asked and whether the relance is on.
    pub fn effort(&self, boost: bool) -> (Effort, u8, bool) {
        if let Some(base) = self.control.demand() {
            let active = boost && !self.state.souffle_empty && base < 1.;
            let vo2r = if active { (base + 0.1).min(1.) } else { base };
            return (
                Effort { vo2r },
                self.engine.zones.zone(self.state.vo2r),
                active,
            );
        }
        let (zone, active) = self.control.effective(boost, self.state.souffle_empty);
        let effort = effort_for_zone(
            &self.engine,
            zone,
            self.state.drift_load_s,
            &self.mods_now(),
        );
        (effort, zone, active)
    }

    /// « Remplir » under way: the runner stands.
    pub fn refilling(&self) -> bool {
        self.hydration.as_ref().is_some_and(Hydration::refilling)
    }

    /// US-31: a layer change under way (the runner stands).
    pub fn changing_layer(&self) -> bool {
        self.thermal.as_ref().is_some_and(Thermal::changing)
    }

    /// US-34: a gesture of the gear under way (the runner stands).
    pub fn gesturing(&self) -> bool {
        self.gear.as_ref().is_some_and(GearRun::busy)
    }

    /// US-36: a stop at a refuge under way (the runner stands).
    pub fn at_refuge(&self) -> bool {
        self.refuge.is_some()
    }

    /// The runner stands for « Remplir », a layer change, a gesture or a
    /// stop at a refuge.
    pub fn standing_still(&self) -> bool {
        self.resilience.stopped()
            || self.refilling()
            || self.changing_layer()
            || self.gesturing()
            || self.at_refuge()
    }

    /// US-34 « Chausser », « Sortir le piolet »… (a Sac or pill button, or
    /// the autoplay): the gestures in order, one standing stop. Not in
    /// pause, not during another stop. Returns the standing time, s.
    pub fn gesture(
        &mut self,
        gs: &[super::materiel::Gesture],
        auto: bool,
    ) -> Result<f64, &'static str> {
        if self.paused {
            return Err(super::materiel::ERR_PAUSED);
        }
        if self.refilling() || self.changing_layer() || self.at_refuge() {
            return Err(super::materiel::ERR_BUSY);
        }
        use super::materiel::Gesture;
        if self.hands_required
            && gs.iter().any(|g| {
                matches!(
                    g,
                    Gesture::SortirBatons | Gesture::RangerPiolet { batons: true }
                )
            })
        {
            return Err("Passage technique, garde les mains libres.");
        }
        self.gear
            .as_mut()
            .ok_or(super::materiel::ERR_NOT_CARRIED)?
            .start(gs, auto)
    }

    /// Speed of the model for a slope (the movement probe of the frame);
    /// 0 while refilling or changing a layer.
    pub fn speed(&self, effort: Effort, at: Conditions) -> f64 {
        if self.standing_still() {
            return 0.0;
        }
        self.movement_probe(effort, at).speed_mps
    }

    /// Instantaneous cost and speed at a requested effort, without advancing
    /// the clock. As in speed(), callers handle stationary actions separately.
    pub fn movement_probe(&self, effort: Effort, at: Conditions) -> Readout {
        let mut mods = self.mods_now();
        let load = self.performance(effort, at, &mut mods);
        self.engine.instant(&self.state, load.demand(), at, &mods)
    }

    /// US-29 « Boire » (a Sac button): one gorgée. Not in pause.
    pub fn take_portion(&mut self, i: usize) -> Result<f64, &'static str> {
        if self.sleep.sleeping() {
            return Err(crate::ravitaillement::ERR_BUSY);
        }
        if self.paused {
            return Err(super::hydratation::ERR_PAUSED);
        }
        if self
            .fuel
            .stock
            .get(i)
            .is_some_and(|s| s.portion.dilution_l > 0.)
        {
            self.fuel
                .prepare(i, self.hydration.as_ref().map_or(0., |h| h.water_left_l()))?;
            return Ok(0.);
        }
        self.fuel.eat(&self.engine.params.alimentation, i)
    }

    pub fn drink(&mut self) -> Result<f64, &'static str> {
        if self.sleep.sleeping() {
            return Err(crate::ravitaillement::ERR_BUSY);
        }
        if self.paused {
            return Err(super::hydratation::ERR_PAUSED);
        }
        let h = &self.engine.params.hydratation;
        let l = self
            .hydration
            .as_mut()
            .ok_or(super::hydratation::ERR_NO_CONTAINER)?
            .drink(h)?;
        self.fuel.sip_mix(l);
        Ok(l)
    }

    /// US-29 « Remplir » (a Sac button), the viewer having checked the
    /// distance to the water point: fills every container, stands 20 s per
    /// container. Not in pause.
    pub fn refill(&mut self) -> Result<f64, &'static str> {
        if self.paused {
            return Err(super::hydratation::ERR_PAUSED);
        }
        if self.at_refuge() {
            return Err(crate::ravitaillement::ERR_BUSY);
        }
        let h = &self.engine.params.hydratation;
        self.hydration
            .as_mut()
            .ok_or(super::hydratation::ERR_NO_CONTAINER)?
            .refill(h)
    }

    /// US-38 « Remplir et filtrer » (a source without a potability tag, a
    /// filter in the Sac): as [`Self::refill`], the water « filtrée ».
    pub fn refill_filtered(&mut self) -> Result<f64, &'static str> {
        if self.paused {
            return Err(super::hydratation::ERR_PAUSED);
        }
        if self.at_refuge() {
            return Err(crate::ravitaillement::ERR_BUSY);
        }
        let h = &self.engine.params.hydratation;
        self.hydration
            .as_mut()
            .ok_or(super::hydratation::ERR_NO_CONTAINER)?
            .refill_filtered(h)
    }

    /// US-38: a filter is in the run's Sac.
    pub fn has_filter(&self) -> bool {
        self.hydration.as_ref().is_some_and(|h| h.has_filter())
    }

    /// US-31 « Mettre / Retirer » (a Sac button): layer `i` worn or not,
    /// the runner stands 30 s. Not in pause, one change at a time, not
    /// while refilling. Returns the standing time, s.
    pub fn toggle_layer(&mut self, i: usize) -> Result<f64, &'static str> {
        if self.paused {
            return Err(super::hydratation::ERR_PAUSED);
        }
        if self.gesturing() {
            return Err(super::materiel::ERR_BUSY);
        }
        if self.at_refuge() {
            return Err(crate::ravitaillement::ERR_BUSY);
        }
        if self.refilling() {
            return Err(super::thermique::ERR_BUSY);
        }
        let v = &self.engine.params.vetements;
        self.thermal
            .as_mut()
            .ok_or(super::thermique::ERR_NO_LAYER)?
            .toggle(v, i)
    }

    /// One frame. Paused: the instant only, nothing advances.
    pub fn step(&mut self, input: StepInput) -> Frame {
        self.step_with_moving_time(input, input.at.moving, None)
    }

    /// The activity can filter very slow steps out of its moving time.
    /// Physiology still uses the actual movement in `input.at`.
    pub(crate) fn step_with_moving_time(
        &mut self,
        input: StepInput,
        count_moving: bool,
        climbing: Option<super::performance::ClimbingWork>,
    ) -> Frame {
        let (effort, zone, boost_active) = self.effort(input.boost);
        if self.paused || self.resilience.retired.is_some() {
            let at = Conditions {
                moving: false,
                ..input.at
            };
            let mut readout = self.engine.instant(&self.state, effort, at, &self.mods);
            readout.speed_mps = 0.0;
            return Frame {
                readout,
                zone,
                boost_active: false,
            };
        }
        // Gut absorption feeds the separate oxidation pool.
        let heat = ((self
            .mods
            .apparent_c
            .or_else(|| self.hydration.as_ref().and_then(|h| h.apparent_c))
            .unwrap_or(20.)
            - 25.)
            / 15.)
            .clamp(0., 1.);
        let demand = if input.at.moving && !self.standing_still() {
            effort.vo2r
        } else {
            0.
        };
        // The last realised work rate includes terrain and resource limits.
        // Use it as a causal estimate before the current absorption step.
        let transit = if self.control.intensity.is_some() && !self.mods.swimming {
            let recent = if demand > 0. { self.state.vo2r } else { 0. };
            let stress = self.gastric_restriction(recent, input.dt);
            (self.nutrition.transit(recent, heat) * (1. - stress)).max(0.30)
        } else {
            self.nutrition.transit(demand, heat)
        };
        self.mods.carb_intake_g_per_h =
            self.fuel
                .tick_transit(&self.engine.params.alimentation, input.dt, transit);
        let mut at = input.at;
        if self.standing_still() {
            at.moving = false;
        }
        let mut mods = self.mods_now();
        // Treading consumes energy without adding distance or moving
        // time to the activity. The explicit pause above still freezes it.
        let travelling = at.moving;
        let treading = mods.swimming && !travelling;
        let effort = if treading {
            at.moving = true;
            Effort { vo2r: 0.18 }
        } else {
            effort
        };
        let reference = if climbing.is_some() {
            None
        } else {
            self.reference_speed(effort, at, mods)
        };
        self.last_load = self.performance(effort, at, &mut mods);
        let effort = self.last_load.demand();
        let fuel_before = (
            self.state.glycogen_g,
            self.state.carb_demand_g - self.state.carbs_used_g,
            self.state.fat_used_g,
        );
        let mut readout = self
            .engine
            .step(&mut self.state, effort, at, &mods, input.dt);
        if climbing.is_some() {
            readout.speed_mps = input.moved_m / input.dt;
        } else if treading {
            readout.speed_mps = 0.;
        }
        self.last_load.skill_speed_delta = reference
            .filter(|_| travelling)
            .map(|v| readout.speed_mps / v - 1.);
        let zone = if self.control.intensity.is_some() {
            readout.zone
        } else {
            zone
        };
        // US-31: the thermal balance at the step's metabolic power and
        // speed; its g_V reaches the sweat of the same step.
        let vp = &self.engine.params.vetements;
        let mut g_v = 1.0;
        if let Some(t) = self.thermal.as_mut() {
            t.tick_directional(
                vp,
                readout.power_w,
                readout.speed_mps,
                input.dt,
                mods.wind_alignment,
            );
            g_v = t.g_v(vp);
        }
        // US-29: sweat at the intensity of the step (pauses excluded).
        let hp = &self.engine.params.hydratation;
        if let Some(h) = self.hydration.as_mut() {
            h.g_v_clothing = g_v;
            h.tick_transit(hp, readout.vo2r, input.dt, transit);
        }
        let tolerance = self.profile.as_ref().map_or(0., |p| {
            super::aptitudes::Aptitudes::bias(p.aptitudes.digestion)
        });
        self.nutrition.tick(
            &mut self.fuel,
            self.hydration.as_mut(),
            &self.strategy,
            super::nutrition::Stress {
                intensity: readout.vo2r,
                heat,
                tolerance,
            },
            input.dt,
        );
        if self.control.intensity.is_some() {
            // Equivalent strain, never booked as carbohydrate use. Substitution
            // remains taxing near the lipid ceiling, but eases at walking pace.
            let (stores, gap, fat) = fuel_before;
            let substituted = (self.state.carb_demand_g - self.state.carbs_used_g - gap).max(0.);
            let lipid_work = (self.state.fat_used_g - fat)
                * self.engine.params.glycogen.fat_energy_kj_per_g
                * 1000.;
            let utilization =
                (lipid_work / (input.dt * self.engine.fat_capacity_w()).max(1e-9)).clamp(0., 1.);
            let net_g = stores - self.state.glycogen_g + substituted * utilization;
            self.accumulate(
                StepInput { at, ..input },
                &readout,
                mods.additional_kg(),
                net_g,
                climbing,
            );
            if !at.moving && !self.legacy_legs && input.dt > 0. && input.dt.is_finite() {
                let stopped = self.state.stopped.map_or(0., |(_, t)| t);
                let sleeping = mods.drift_rest == super::model::DriftRest::Sleep;
                // Only the part of the step beyond the half-hour counts.
                let seconds = if sleeping {
                    input.dt
                } else {
                    (stopped - 1800.).clamp(0., input.dt)
                };
                self.recover_leg_damage(seconds, sleeping);
            }
            if !mods.swimming {
                self.sustain(&readout, travelling, input.dt);
            }
        } else {
            // Fixed HR zones expose the same reading without changing the
            // control loop's energy costs.
            let intensity = if at.moving { readout.vo2r } else { 0. };
            let exposure = self.exposure(intensity, self.skills());
            self.thermal_loads.advance(exposure, input.dt, 1.);
        }
        // US-34: the gesture in progress, the time in crampons.
        if let Some(g) = self.gear.as_mut() {
            g.tick(input.dt);
        }
        self.sleep.tick(self.state.elapsed_s, input.dt, travelling);
        // US-36: the stop at a refuge (containers filled one by one).
        if let Some(stop) = self.refuge.as_mut() {
            stop.tick(self.hydration.as_mut(), input.dt);
        }
        self.session.record(
            input.dt,
            input.moved_m,
            input.pos,
            travelling && count_moving,
            readout.zone,
            self.state.glycogen_g,
        );
        Frame {
            readout,
            zone,
            boost_active,
        }
    }

    /// Passe réalisme: the figures of `pyren3dPhysioInfo` (never
    /// broadcast) for the readout `r` of the last step and the intake the
    /// policy aims at (`plan_g_h`).
    pub fn physio_info(&self, r: &Readout, plan_g_h: Option<f64>) -> serde_json::Value {
        let p = self.engine.params;
        let a = &self.engine.athlete;
        let mods = self.mods_now();
        let h = self.hydration.as_ref();
        let mut out = serde_json::json!({
            "nutrition": self.nutrition,
            "hrBpm": r.hr,
            "hrTargetBpm": r.hr_target,
            "hrModelBpm": r.hr_model,
            "hrRest": a.hr_rest,
            "hrMax": a.hr_max,
            "hrFastBpm": self.state.hr_fast_bpm,
            "hrSlowBpm": self.state.hr_slow_bpm,
            "thermalHrBpm": r.thermal_hr_bpm,
            "apparentC": mods.apparent_c,
            "chaud": mods.chaud,
            "driftPct": r.drift * 100.0,
            "driftLoadS": self.state.drift_load_s,
            "driftScale": mods.drift_scale,
            "vo2r": r.vo2r,
            "zone": r.zone,
            "speedMps": r.speed_mps,
            "carbPlanGH": plan_g_h,
            "carbAbsorptionGH": self.fuel.rate_g_h,
            "carbsEatenG": self.fuel.eaten_g,
            "carbsAbsorbedG": self.fuel.absorbed_g,
            "gastricCarbsG": self.fuel.pending_g(),
            "carbsNotPassedG": self.fuel.waiting_g(),
            "digestionAlert": self.fuel.digestion_loaded(&p.alimentation),
            "glycogenG": r.glycogen_g,
        });
        let vigilance = self.sleep.vigilance(self.state.elapsed_s);
        let more = serde_json::json!({
            "gastricWaterL": h.map(|h| h.gastric_l),
            "waterDrunkL": h.map(|h| h.drunk_l),
            "waterAbsorbedL": h.map(|h| h.absorbed_l),
            "sweatLostL": h.map(|h| h.lost_l),
            "waterDeficitL": h.map(|h| (-h.balance_l()).max(0.0)),
            "waterDeficitPct": h.map(|h| h.deficit() * 100.0),
            "sweatLH": h.map(|h| h.factors.rate_l_h),
            "gT": h.map(|h| h.factors.g_t),
            "gI": h.map(|h| h.factors.g_i),
            "gV": h.map(|h| h.factors.g_v),
            "muscleFatigue": r.muscle_fatigue,
            "eccentricDescentM": self.state.ecc_m,
            "descentM": self.state.descent_m,
            "economyPenaltyPct": r.economy_penalty * 100.0,
            "descentCapMps": r.descent_cap_mps,
            "elapsedS": self.state.elapsed_s,
            "movingS": self.state.moving_s,
            "sleepiness": vigilance.sleepiness,
            "vigilanceLoss": vigilance.impairment,
            "sleepS": self.sleep.slept_s,
            "naps": self.sleep.naps,
            "paused": self.paused,
        });
        if let (Some(o), serde_json::Value::Object(m)) = (out.as_object_mut(), more) {
            o.extend(m);
        }
        out
    }

    pub fn toggle_pause(&mut self) {
        self.paused = !self.paused;
    }

    /// Ends the session: its bilan (if not empty); a new session starts
    /// from a rested state (no saved session to resume, PO 6.5).
    pub fn finish(&mut self) -> Option<Bilan> {
        let fresh = self.engine.start();
        let session = std::mem::replace(&mut self.session, Session::new(fresh.glycogen_g));
        self.state = fresh;
        self.sleep = Default::default();
        self.resilience = Default::default();
        self.fatigue = Default::default();
        self.arms = Default::default();
        self.thermal_loads = Default::default();
        self.endurance = Default::default();
        self.last_load = Default::default();
        self.hands_required = false;
        self.paused = false;
        // US-28: « Glucides pris » when food was packed or eaten.
        let eaten = self.fuel.eaten_g;
        let packed = !self.fuel.stock.is_empty();
        self.fuel.reset();
        self.nutrition = Default::default();
        self.personal = Default::default();
        self.mods.carb_intake_g_per_h = 0.0;
        // US-29: the hydration of the session, then a fresh one.
        let water = self.hydration.as_ref().map(Hydration::bilan);
        if let Some(h) = self.hydration.as_mut() {
            h.reset();
        }
        // US-34: the gear back in the pack, counters at 0.
        if let Some(g) = self.gear.as_mut() {
            *g = GearRun::new(g.sac.clone());
        }
        // US-31: the thermal figures, then layers back to their start.
        let thermal = self.thermal.as_ref().and_then(Thermal::bilan);
        if let Some(t) = self.thermal.as_mut() {
            t.reset();
        }
        session.finish().map(|mut b| {
            b.thermal = thermal;
            if packed || eaten > 0.0 {
                b.carb_intake_g = Some(eaten);
            }
            if let Some(w) = water {
                b.water_l = Some(w.drunk_l);
                b.hydration = Some(w);
            }
            b
        })
    }
}

#[cfg(test)]
mod tests {
    use super::super::model::tests::athlete;
    use super::*;

    fn flat(moving: bool) -> Conditions {
        Conditions {
            slope: 0.0,
            altitude_m: 0.0,
            m_tech: 1.0,
            moving,
        }
    }

    #[test]
    fn efficiency_scales_real_speed_respects_gear_and_skips_water_and_legacy_pace() {
        let mut r = Realiste::new(Engine::new(athlete()));
        r.control.set_intensity(60);
        let mut p = super::super::profile::tests::draft()
            .validate(true)
            .unwrap();
        p.efficiency = super::super::calibration::Efficiency {
            road: 0.9,
            trail: 0.7,
        };
        let speed = |run: &Realiste| run.speed(run.effort(false).0, flat(true));
        let base = speed(&r);
        r.profile = Some(p);
        assert!((speed(&r) / base - 0.9).abs() < 1e-8);
        r.mods.trail = Some(true);
        assert!((speed(&r) / base - 0.7).abs() < 1e-8);
        r.mods.v_max_mps = Some(0.5);
        assert_eq!(speed(&r), 0.5);
        r.mods.v_max_mps = None;
        r.personal.climb = 0.1;
        assert_eq!(speed(&r), base);
        r.personal = Default::default();
        r.mods.swimming = true;
        let water = speed(&r);
        r.profile = None;
        assert_eq!(speed(&r), water);
    }

    #[test]
    fn personal_adjustments_stay_with_one_run_and_respect_limits() {
        let runner = || {
            let mut r = Realiste::new(Engine::new(athlete()));
            r.control.set_intensity(60);
            r
        };
        let mut r = runner();
        let other = runner();
        let speed = |run: &Realiste, slope| {
            run.speed(
                run.effort(false).0,
                Conditions {
                    slope,
                    ..flat(true)
                },
            )
        };
        r.personal = super::super::calibration::Personal {
            climb: 0.15,
            descent: -0.2,
            hr: 8.,
            late: -0.1,
        };
        assert!(speed(&r, 0.12) > speed(&other, 0.12));
        assert!(speed(&r, -0.12) < speed(&other, -0.12));
        assert_eq!(speed(&r, 0.), speed(&other, 0.));
        r.state.moving_s = 10800.;
        assert!(speed(&r, 0.) < speed(&other, 0.));
        r.mods.v_max_mps = Some(0.7);
        assert!(speed(&r, 0.12) <= 0.7);
        r.mods = Modifiers::default();
        assert!(r.step(input(true, false, 1.)).readout.personal_hr_bpm > 0.);
        assert_eq!(r.step(input(false, false, 1.)).readout.personal_hr_bpm, 0.);
        r.finish();
        assert_eq!(r.personal, Default::default());
        assert_eq!(speed(&r, 0.12), speed(&other, 0.12));
    }

    fn input(moving: bool, boost: bool, dt: f64) -> StepInput {
        StepInput {
            at: flat(moving),
            boost,
            pos: [0.0, 0.0, 0.0],
            moved_m: 0.0,
            dt,
        }
    }

    #[test]
    fn intensity_respects_walk_equipment_heat_and_reserve_limits() {
        let mut r = Realiste::new(Engine::new(athlete()));
        r.control.set_intensity(0);
        let mut step = input(true, false, 1.);
        step.at.slope = -0.12;
        assert!(r.step(step).readout.speed_mps <= 1.2);
        r.mods.v_max_mps = Some(0.7);
        assert!(r.step(step).readout.speed_mps <= 0.7);
        r.mods.v_max_mps = None;
        r.control.set_intensity(60);
        let mut hot = r.clone();
        hot.mods.apparent_c = Some(36.);
        hot.mods.chaud = true;
        let step = input(true, false, 1.);
        // The ambient HR bonus is independent of power. Only prolonged
        // exposure builds thermal load and affects movement economy.
        let first_hot = hot.step(step).readout;
        let first_cool = r.step(step).readout;
        assert_eq!(first_hot.vo2r, first_cool.vo2r);
        assert_eq!(first_hot.speed_mps, first_cool.speed_mps);
        for _ in 1..120 {
            hot.step(step);
            r.step(step);
        }
        let warm = hot.step(step).readout;
        let cool = r.step(step).readout;
        assert!(warm.hr > cool.hr);
        assert_eq!(hot.control.intensity, r.control.intensity);
        assert!(warm.vo2r > cool.vo2r);
        assert!(warm.speed_mps < cool.speed_mps);
        hot.state.glycogen_g = 0.;
        hot.control.set_intensity(100);
        assert!(hot.step(step).readout.vo2r < 1.);
        assert_eq!(hot.control.intensity, Some(100));
    }

    #[test]
    fn all_intensity_steps_are_distinct_even_on_a_steep_climb() {
        let mut r = Realiste::new(Engine::new(athlete()));
        let mut at = flat(true);
        at.slope = 0.4;
        at.m_tech = 1.8;
        at.altitude_m = 2800.;
        let mut last = 0.;
        for n in 0..=100 {
            r.control.set_intensity(n);
            let f = r
                .performance(r.effort(false).0, at, &mut r.mods_now())
                .demand()
                .vo2r;
            assert!(f > last && f <= 1.);
            last = f;
        }
    }

    #[test]
    fn intensity_is_continuous_and_actual_zone_follows_the_heart() {
        let mut r = Realiste::new(Engine::new(athlete()));
        r.control.set_intensity(65);
        let speed = r.speed(r.effort(false).0, flat(true));
        r.control.up();
        assert_eq!(r.control.intensity, Some(66));
        assert!(r.speed(r.effort(false).0, flat(true)) > speed);
        r.control.down();
        let mut step = input(true, false, 1.);
        for _ in 0..180 {
            r.step(step);
        }
        let easy = r.step(step).readout;
        let mut climb = r.clone();
        step.at.slope = 0.18;
        step.at.altitude_m = 2400.;
        climb.mods.carried_kg = 3.;
        let first = climb.step(step).readout;
        assert!(first.vo2r > easy.vo2r);
        assert!(first.speed_mps < easy.speed_mps);
        for _ in 0..150 {
            climb.step(step);
        }
        let hard = climb.step(step).readout;
        assert!(hard.hr > first.hr && hard.zone > easy.zone);
        assert_eq!(climb.control.intensity, Some(65));
        climb.control.set_intensity(0);
        let walk = climb.step(step).readout;
        assert!(walk.speed_mps > 0. && walk.vo2r < 0.4);
        assert!(walk.hr > easy.hr);
        climb.control.set_intensity(255);
        assert_eq!(climb.control.intensity, Some(100));
    }

    #[test]
    fn j_k_clamp_between_z1_and_z5_default_z2() {
        let mut c = ZoneControl::default();
        assert_eq!(c.target, 2);
        c.down();
        assert_eq!(c.target, 1);
        c.down();
        assert_eq!(c.target, 1);
        for _ in 0..10 {
            c.up();
        }
        assert_eq!(c.target, 5);
        c.set(0);
        assert_eq!(c.target, 1);
        c.set(9);
        assert_eq!(c.target, 5);
        assert_eq!(Realiste::new(Engine::new(athlete())).control.target, 2);
    }

    #[test]
    fn boost_is_one_zone_up_capped_and_only_with_souffle() {
        let c = ZoneControl {
            target: 3,
            intensity: None,
        };
        assert_eq!(c.effective(true, false), (4, true));
        assert_eq!(c.effective(false, false), (3, false));
        assert_eq!(c.effective(true, true), (3, false));
        assert_eq!(
            ZoneControl {
                target: 5,
                intensity: None
            }
            .effective(true, false),
            (5, false)
        );
    }

    /// Before the drift, Z2 is the US-25 reference effort.
    #[test]
    fn z2_without_drift_is_the_reference_effort() {
        let e = Engine::new(athlete());
        let f = effort_for_zone(&e, 2, 0.0, &Modifiers::default());
        assert!((f.vo2r - e.reference_effort().vo2r).abs() < 1e-12);
        assert!((f.vo2r - 0.65).abs() < 1e-12);
    }

    /// The target HR sits at the middle of the target zone, whatever the
    /// drift (and the heat), and once settled the displayed HR and the
    /// actual zone are the target.
    #[test]
    fn hr_control_law_puts_target_hr_at_zone_middle() {
        let e = Engine::new(athlete());
        let hot = Modifiers {
            apparent_c: Some(30.0),
            chaud: true,
            ..Modifiers::default()
        };
        for mods in [Modifiers::default(), hot] {
            for zone in 1..=4u8 {
                for &t in &[0.0, 1_200.0, 3_600.0, 7_200.0] {
                    let mut state = PhysioState {
                        moving_s: t,
                        drift_load_s: t,
                        ..e.start()
                    };
                    let f = effort_for_zone(&e, zone, t, &mods);
                    let r = e.instant(&state, f, flat(true), &mods);
                    let mid = 50.0 + e.zones.middle(usize::from(zone)) * 140.0;
                    assert!(
                        (r.hr_target - mid).abs() < 1e-6,
                        "Z{zone} t {t}: {} vs {mid}",
                        r.hr_target
                    );
                    e.settle(&mut state, f, flat(true), &mods);
                    let r = e.instant(&state, f, flat(true), &mods);
                    assert!((r.hr - mid).abs() < 1e-6, "Z{zone} t {t}: {}", r.hr);
                    assert_eq!(r.zone, zone, "Z{zone} t {t}");
                }
            }
        }
    }

    /// Converges over a run: stepping the Réaliste for 2 h at Z2, the target
    /// stays at the middle of Z2 and, after the rise (≈ 2 min), the
    /// displayed HR within the micro-variability (±1,5 bpm).
    #[test]
    fn hr_stays_at_target_over_a_long_run() {
        let mut r = Realiste::new(Engine::new(athlete()));
        let mid = 50.0 + 0.65 * 140.0;
        for k in 0..7_200 {
            let f = r.step(input(true, false, 1.0));
            assert!((f.readout.hr_target - mid).abs() < 1e-6, "{k}");
            if k >= 240 {
                assert!((f.readout.hr - mid).abs() < 1.6, "{k}: {}", f.readout.hr);
                assert_eq!(f.readout.zone, 2, "{k}");
            }
            assert_eq!(f.zone, 2);
        }
    }

    #[test]
    fn drift_lowers_speed_at_constant_zone() {
        let e = Engine::new(athlete());
        let mods = Modifiers::default();
        let speed_at = |t: f64| {
            let state = PhysioState {
                moving_s: t,
                ..e.start()
            };
            let f = effort_for_zone(&e, 2, t, &mods);
            (f.vo2r, e.instant(&state, f, flat(true), &mods).speed_mps)
        };
        let (f0, v0) = speed_at(0.0);
        let (f1, v1) = speed_at(900.0);
        let (f2, v2) = speed_at(7_200.0);
        assert_eq!((f0, v0), (f1, v1), "no drift before 15 min");
        assert!(f2 < f0 - 0.05, "{f2} vs {f0}");
        assert!(v2 < v0 * 0.95, "{v2} vs {v0}");
        // A drift scale (US-29 / 30) makes it stronger.
        let strong = Modifiers {
            drift_scale: Some(2.0),
            ..mods
        };
        assert!(effort_for_zone(&e, 2, 7_200.0, &strong).vo2r < f2);
    }

    #[test]
    fn boost_drains_souffle_then_stops_when_empty() {
        let mut r = Realiste::new(Engine::new(athlete()));
        r.control.set(4);
        let first = r.step(input(true, true, 0.1));
        assert!(first.boost_active);
        assert_eq!(first.zone, 5);
        assert!(first.readout.vo2r > 0.9);
        let mut emptied = None;
        for k in 0..20_000 {
            let f = r.step(input(true, true, 0.1));
            if r.state.souffle_empty {
                emptied = Some(k);
                break;
            }
            assert!(f.boost_active);
        }
        assert!(emptied.is_some(), "the Souffle empties under Z5");
        // Emptied: the relance does nothing, the intensity is back to the
        // threshold (Z3 / Z4 boundary).
        let f = r.step(input(true, true, 0.1));
        assert!(!f.boost_active);
        assert_eq!(f.zone, 4);
        assert!(f.readout.vo2r <= f.readout.sustainable + 1e-12);
        // Without relance at Z3, nothing drains, it refills.
        let mut r = Realiste::new(Engine::new(athlete()));
        r.control.set(3);
        r.step(input(true, false, 60.0));
        assert_eq!(r.state.souffle, 1.0);
        // Relance from Z3 is Z4 (0,85 at most): it does not drain either.
        r.step(input(true, true, 60.0));
        assert_eq!(r.state.souffle, 1.0);
    }

    #[test]
    fn pause_freezes_everything() {
        let mut r = Realiste::new(Engine::new(athlete()));
        r.control.set(5);
        for _ in 0..1_200 {
            let mut i = input(true, false, 1.0);
            i.moved_m = 3.0;
            r.step(i);
        }
        let state = r.state;
        let session = r.session.clone();
        r.toggle_pause();
        for _ in 0..600 {
            let mut i = input(true, true, 1.0);
            i.moved_m = 3.0;
            i.pos = [100.0, 100.0, 50.0];
            let f = r.step(i);
            assert_eq!(f.readout.speed_mps, 0.0);
            assert!(!f.boost_active);
        }
        assert_eq!(r.state, state, "glycogen, drift clock, Souffle, recovery");
        assert_eq!(r.session, session, "time, distance, crumbs");
        r.toggle_pause();
        r.step(input(true, false, 1.0));
        assert!(r.state.elapsed_s > state.elapsed_s);
    }

    #[test]
    fn standing_recovers_and_glycogen_never_rises() {
        let mut r = Realiste::new(Engine::new(athlete()));
        r.control.set(4);
        r.step(input(true, false, 600.0));
        let g = r.state.glycogen_g;
        let mut last = None;
        let hr0 = r.state.hr_fast_bpm + r.state.hr_slow_bpm;
        for _ in 0..61 {
            last = Some(r.step(input(false, false, 1.0)));
        }
        let f = last.unwrap();
        // Passe réalisme: VO2 exponential (τ = 30 s), the HR bi-exponential:
        // ≈ 60 % of its elevation gone after 1 min, not all of it.
        assert!(f.readout.vo2r < 0.15 * 0.85, "{}", f.readout.vo2r);
        let left = (f.readout.hr - 50.0) / hr0;
        assert!(left > 0.3 && left < 0.5, "{left}");
        assert!(r.state.glycogen_g <= g);
        assert_eq!(r.session.moving_s, 600.0);
        assert!((r.session.total_s - 661.0).abs() < 1e-9);
    }

    #[test]
    fn bilan_distance_elevation_zones_and_glycogen() {
        let mut r = Realiste::new(Engine::new(athlete()));
        // 100 s up a 20 m climb at 2 m/s, a 30 s stop, then 100 s down 30 m (a pause in between).
        let mut x = 0.0;
        let mut h = 1_000.0;
        for k in 0..100 {
            x += 2.0;
            h += 0.2;
            r.control.set(if k < 50 { 2 } else { 3 });
            r.step(StepInput {
                at: flat(true),
                boost: false,
                pos: [x, 0.0, h],
                moved_m: 2.0,
                dt: 1.0,
            });
        }
        for _ in 0..30 {
            r.step(StepInput {
                at: flat(false),
                boost: false,
                pos: [x, 0.0, h],
                moved_m: 0.0,
                dt: 1.0,
            });
        }
        r.toggle_pause();
        for _ in 0..50 {
            r.step(input(true, false, 1.0));
        }
        r.toggle_pause();
        for _ in 0..100 {
            x += 2.0;
            h -= 0.3;
            r.step(StepInput {
                at: flat(true),
                boost: false,
                pos: [x, 0.0, h],
                moved_m: 2.0,
                dt: 1.0,
            });
        }
        let g_end = r.state.glycogen_g;
        let bilan = r.finish().expect("bilan");
        assert!((bilan.moving_s - 200.0).abs() < 1e-9);
        assert!((bilan.total_s - 230.0).abs() < 1e-9, "pause excluded");
        assert!((bilan.distance_m - 400.0).abs() < 1e-9);
        // +19,8 m up (from the first height), −30 m down: the US-11 rule.
        assert!((bilan.ascent_m - 19.8).abs() < 1e-6, "{}", bilan.ascent_m);
        assert!((bilan.descent_m - 30.0).abs() < 1e-6, "{}", bilan.descent_m);
        let sum: f64 = bilan.zone_s.iter().sum();
        assert!((sum - bilan.moving_s).abs() < 1e-9);
        // Passe réalisme: zones of the displayed HR, which starts at rest and
        // rises with τ = 40 s (≈ [71, 40, 68, 21, 0, 0] here).
        assert!(bilan.zone_s[0] > 0.0, "the run starts at rest");
        assert!(
            bilan.zone_s[2] > 40.0 && bilan.zone_s[3] > 10.0,
            "{:?}",
            bilan.zone_s
        );
        assert!((bilan.glycogen_end_g - g_end).abs() < 1e-12);
        assert!((bilan.glycogen_used_g - (540.0 - g_end)).abs() < 1e-9);
        assert!(bilan.glycogen_used_g > 0.0);
        assert!((bilan.avg_pace_s_per_km.unwrap() - 500.0).abs() < 1e-9);
        // Breadcrumb every 10 m, the last point included.
        assert!(bilan.crumbs.len() >= 40 && bilan.crumbs.len() <= 42);
        assert!((bilan.crumbs.last().unwrap().d - 400.0).abs() < 1e-9);
        assert!(bilan
            .crumbs
            .windows(2)
            .all(|w| w[1].d > w[0].d && w[1].t >= w[0].t));
        assert!(bilan.carb_intake_g.is_none() && bilan.water_l.is_none());
        // The next session starts rested.
        assert_eq!(r.state.glycogen_g, 540.0);
        assert_eq!(r.session.moving_s, 0.0);
        assert!(r.finish().is_none(), "empty session, no bilan");
    }

    #[test]
    fn small_height_noise_is_not_counted() {
        let mut s = Session::new(540.0);
        for k in 0..1_000 {
            let h = 1_000.0 + if k % 2 == 0 { 2.0 } else { -2.0 };
            s.record(1.0, 1.0, [k as f64, 0.0, h], true, 2, 540.0);
        }
        assert_eq!(s.ascent_m, 0.0);
        assert_eq!(s.descent_m, 0.0);
    }

    /// The streaming D+ / D− equals the US-11 `elevation_gain` of the same
    /// heights after every point.
    #[test]
    fn elevation_matches_the_track_rule() {
        let heights: Vec<f64> = (0..400)
            .map(|k| {
                let k = f64::from(k);
                1_000.0 + 30.0 * (k / 37.0).sin() + 4.0 * (k * 1.7).sin() + 0.05 * k
            })
            .collect();
        let mut s = Session::new(540.0);
        for (k, &h) in heights.iter().enumerate() {
            s.record(1.0, 1.0, [k as f64, 0.0, h], true, 2, 540.0);
            let (up, down) = crate::elevation_gain(&heights[..=k], ELEVATION_NOISE_M);
            assert!((s.ascent_m - up).abs() < 1e-9, "{k}");
            assert!((s.descent_m - down).abs() < 1e-9, "{k}");
        }
    }

    #[test]
    fn breadcrumb_is_capped_by_decimation() {
        let mut s = Session::new(540.0);
        let n = MAX_CRUMBS * 3;
        for k in 0..n {
            s.record(1.0, 10.0, [k as f64 * 10.0, 0.0, 0.0], true, 2, 540.0);
        }
        assert!(s.crumbs.len() <= MAX_CRUMBS);
        assert!(s.crumbs.len() > MAX_CRUMBS / 4);
        assert!(s.crumbs.windows(2).all(|w| w[1].d > w[0].d));
        assert_eq!(s.crumbs[0].d, 10.0);
    }

    #[test]
    fn digestion_and_overheating_build_distinct_costs_in_continuous_mode() {
        let mut r = Realiste::new(Engine::new(athlete()));
        r.control.set_intensity(80);
        dressed(&mut r, &[maillot()], weather(38., 0.));
        r.fuel.eat_grams(
            &r.engine.params.alimentation,
            120.,
            super::super::sac::CarbKind::Glucose,
        );
        z2_run(&mut r, 600, true);
        assert!(r.fatigue.thermal > 0. && r.last_load.costs.thermal > 0.);
        assert!(r.fatigue.gut > 0. && r.last_load.costs.gut > 0.);
        let peak = r.fatigue;
        r.thermal.as_mut().unwrap().weather = None;
        z2_run(&mut r, 7200, false);
        assert!(r.fatigue.thermal < peak.thermal && r.fatigue.gut < peak.gut);
    }

    fn z2_run(r: &mut Realiste, seconds: u32, moving: bool) {
        for _ in 0..seconds {
            r.step(input(moving, false, 1.0));
        }
    }

    /// US-28: without food, the glycogen curve is the US-26 one bit for
    /// bit (same state as a Realiste whose fuel never existed).
    #[test]
    fn empty_sac_is_bit_for_bit_neutral() {
        let mut fed = Realiste::new(Engine::new(athlete()));
        fed.fuel.load(&super::super::sac::Sac::default());
        let e = Engine::new(athlete());
        let mut state = e.start();
        let mods = Modifiers::default();
        for k in 0..7_200 {
            let f = fed.step(input(k % 600 < 500, false, 1.0));
            let effort = effort_for_zone(&e, 2, state.drift_load_s, &mods);
            let r = e.step(&mut state, effort, flat(k % 600 < 500), &mods, 1.0);
            assert_eq!(f.readout, r, "{k}");
        }
        assert_eq!(fed.state, state);
        assert_eq!(fed.mods.carb_intake_g_per_h, 0.0);
    }

    #[test]
    fn food_keeps_more_glycogen_never_above_g0_never_rising() {
        use super::super::sac::{CarbKind, Sac};
        let mut plain = Realiste::new(Engine::new(athlete()));
        let mut fed = Realiste::new(Engine::new(athlete()));
        fed.fuel.load(&Sac::default());
        let a = &fed.engine.params.alimentation;
        for _ in 0..5 {
            fed.fuel.eat_grams(a, 25.0, CarbKind::GlucoseFructose);
        }
        // Rising check: never above the previous value, never above G₀.
        let mut last = fed.state.glycogen_g;
        for _ in 0..7_200 {
            plain.step(input(true, false, 1.0));
            fed.step(input(true, false, 1.0));
            assert!(fed.state.glycogen_g <= last + 1e-12);
            assert!(fed.state.glycogen_g <= 540.0);
            last = fed.state.glycogen_g;
        }
        let gain = fed.state.glycogen_g - plain.state.glycogen_g;
        assert!(
            (80.0..95.0).contains(&gain),
            "2 h at Z2 with 125 g eaten: {gain}"
        );
        assert!(fed.state.dietary.available_g > 25.);
        assert!(
            (fed.state.dietary.available_g + fed.state.dietary.oxidized_g - fed.fuel.absorbed_g)
                .abs()
                < 1e-6
        );
        assert!(
            gain <= fed.fuel.absorbed_g + 1e-6,
            "spared at most absorbed"
        );
        // Standing with food still in the pool: no climb.
        let mut stand = Realiste::new(Engine::new(athlete()));
        z2_run(&mut stand, 600, true);
        let a = &stand.engine.params.alimentation;
        for _ in 0..4 {
            stand.fuel.eat_grams(a, 40.0, CarbKind::Glucose);
        }
        let g = stand.state.glycogen_g;
        z2_run(&mut stand, 3_600, false);
        assert!(stand.fuel.absorbed_g > 30.0);
        assert!(stand.state.glycogen_g <= g);
    }

    #[test]
    fn bilan_reports_carbs_taken() {
        use super::super::sac::{Article, CarbKind, Sac};
        let mut r = Realiste::new(Engine::new(athlete()));
        r.fuel.load(&Sac {
            articles: vec![Article {
                nom: "Gel".into(),
                glucides_g_par_portion: 25.0,
                kind: CarbKind::GlucoseFructose,
                masse_g_par_portion: 32.0,
                quantite: 4,
                copie: Default::default(),
            }],
            ..Sac::default()
        });
        let a = r.engine.params.alimentation.clone();
        for _ in 0..3 {
            r.fuel.eat(&a, 0).unwrap();
        }
        z2_run(&mut r, 1_200, true);
        // Paused: the pool does not move.
        r.toggle_pause();
        let pending = r.fuel.pending_g();
        z2_run(&mut r, 600, true);
        assert_eq!(r.fuel.pending_g(), pending);
        r.toggle_pause();
        let b = r.finish().unwrap();
        assert_eq!(b.carb_intake_g, Some(75.0));
        // The next session: full stock, nothing taken yet.
        assert_eq!(r.fuel.stock[0].left, 4);
        assert_eq!(r.fuel.eaten_g, 0.0);
        z2_run(&mut r, 60, true);
        assert_eq!(r.finish().unwrap().carb_intake_g, Some(0.0));
    }

    fn hydrated(r: &mut Realiste) {
        use super::super::hydratation::SweatProfile;
        let sp = SweatProfile::of(r.engine.params, None, &r.engine.zones);
        r.hydration = Some(Hydration::new(sp, r.engine.athlete.mass_kg));
    }

    fn flasks() -> super::super::sac::Sac {
        super::super::sac::Sac {
            contenants: vec![super::super::hydratation::tests::flasques()],
            ..super::super::sac::Sac::default()
        }
    }

    /// US-29: no hydration and an empty Sac: `mods_now` is `mods`, bit for
    /// bit; the hydration at full replacement with nothing carried changes
    /// nothing either before any sweat.
    #[test]
    fn neutral_hydration_is_bit_for_bit() {
        let mut r = Realiste::new(Engine::new(athlete()));
        r.fuel.load(&super::super::sac::Sac::default());
        assert_eq!(r.mods_now(), r.mods);
        let mut plain = Realiste::new(Engine::new(athlete()));
        for k in 0..3_600 {
            let a = r.step(input(k % 600 < 500, false, 1.0));
            let b = plain.step(input(k % 600 < 500, false, 1.0));
            assert_eq!(a, b, "{k}");
        }
        assert_eq!(r.state, plain.state);
        assert_eq!(r.finish().unwrap().hydration, None);
    }

    #[test]
    fn carried_kg_is_the_live_sac() {
        let mut r = Realiste::new(Engine::new(athlete()));
        hydrated(&mut r);
        assert_eq!(r.mods_now().carried_kg, 0.0, "empty Sac");
        let sac = super::super::sac::Sac {
            articles: vec![super::super::sac::Article {
                nom: "Gel".into(),
                glucides_g_par_portion: 25.0,
                kind: super::super::sac::CarbKind::Glucose,
                masse_g_par_portion: 40.0,
                quantite: 5,
                copie: Default::default(),
            }],
            ..flasks()
        };
        r.fuel.load(&sac);
        r.hydration.as_mut().unwrap().load(&sac.contenants);
        // 200 g of gels, 1 L of water, 2 × 30 g of flasks.
        assert!((r.mods_now().carried_kg - 1.26).abs() < 1e-9);
        let a = r.engine.params.alimentation.clone();
        r.fuel.eat(&a, 0).unwrap();
        r.drink().unwrap();
        assert!((r.mods_now().carried_kg - (1.26 - 0.04 - 0.15)).abs() < 1e-9);
        // Slower with the load, per kg of body + load (Minetti).
        let mut free = Realiste::new(Engine::new(athlete()));
        free.state.gait = Some(super::super::model::GaitKind::Run);
        r.state.gait = free.state.gait;
        let e = free.effort(false).0;
        let v0 = free.speed(e, flat(true));
        let v1 = r.speed(e, flat(true));
        assert!((v0 / v1 - (70.0 + r.mods_now().carried_kg) / 70.0).abs() < 1e-9);
    }

    #[test]
    fn sweat_balance_drift_and_cap_in_the_session() {
        let mut r = Realiste::new(Engine::new(athlete()));
        hydrated(&mut r);
        r.hydration.as_mut().unwrap().load(&flasks().contenants);
        // Nothing drunk: factor 2 on the drift once something is lost.
        z2_run(&mut r, 3_600, true);
        let h = r.hydration.as_ref().unwrap();
        assert!(h.lost_l > 0.8 && h.lost_l <= 1.0 + 1e-9, "{}", h.lost_l);
        assert_eq!(r.mods_now().drift_scale, Some(2.0));
        assert_eq!(r.mods_now().fluid_deficit, Some(h.deficit()));
        // Drinking everything lost: back to the US-25 drift (factor 1).
        let lost = h.lost_l;
        // (Passe réalisme: the balance counts what was absorbed.)
        r.hydration.as_mut().unwrap().drunk_l = lost;
        r.hydration.as_mut().unwrap().absorbed_l = lost;
        assert_eq!(r.mods_now().drift_scale, None);
        // With weather heat: multiplied.
        r.mods.drift_scale = Some(1.3);
        r.hydration.as_mut().unwrap().drunk_l = 0.0;
        r.hydration.as_mut().unwrap().absorbed_l = 0.0;
        assert!((r.mods_now().drift_scale.unwrap() - 2.6).abs() < 1e-12);
        r.mods.drift_scale = None;
        // Paused: no sweat.
        r.toggle_pause();
        let before = r.hydration.as_ref().unwrap().lost_l;
        z2_run(&mut r, 600, true);
        assert_eq!(r.hydration.as_ref().unwrap().lost_l, before);
        assert_eq!(r.drink(), Err(super::super::hydratation::ERR_PAUSED));
        assert_eq!(r.refill(), Err(super::super::hydratation::ERR_PAUSED));
        r.toggle_pause();
        // Beyond −2 % the cap binds at a high zone.
        r.hydration.as_mut().unwrap().lost_l = 0.06 * 70.0;
        r.control.set(5);
        let f = r.step(input(true, false, 1.0));
        assert_eq!(
            f.readout.limit,
            Some(super::super::model::Limit::Dehydration)
        );
        assert!(f.readout.vo2r <= 0.88 + 1e-9);
    }

    #[test]
    fn refill_stands_the_runner_and_bilan_reports_water() {
        let mut r = Realiste::new(Engine::new(athlete()));
        hydrated(&mut r);
        r.hydration.as_mut().unwrap().load(&flasks().contenants);
        z2_run(&mut r, 1_200, true);
        for _ in 0..4 {
            r.drink().unwrap();
        }
        assert_eq!(r.refill(), Ok(20.0), "one flask emptied");
        assert!(r.refilling());
        assert_eq!(r.speed(r.effort(false).0, flat(true)), 0.0);
        let moving = r.session.moving_s;
        z2_run(&mut r, 20, true);
        assert_eq!(r.session.moving_s, moving, "standing while refilling");
        assert!(!r.refilling());
        z2_run(&mut r, 10, true);
        assert!(r.session.moving_s > moving);
        let lost = r.hydration.as_ref().unwrap().lost_l;
        let b = r.finish().unwrap();
        assert!((b.water_l.unwrap() - 0.5).abs() < 1e-9);
        let w = b.hydration.unwrap();
        assert_eq!(w.refills, 1);
        assert!((w.lost_l - lost).abs() < 1e-12);
        assert!(w.max_deficit >= w.end_deficit);
        // The next session: full flasks, nothing lost.
        let h = r.hydration.as_ref().unwrap();
        assert_eq!((h.lost_l, h.drunk_l, h.refills), (0.0, 0.0, 0));
        assert!((h.water_left_l() - 1.0).abs() < 1e-12);
        // Nothing drunk, nothing carried: the loss is still reported.
        let mut dry = Realiste::new(Engine::new(athlete()));
        hydrated(&mut dry);
        z2_run(&mut dry, 600, true);
        assert_eq!(
            dry.drink(),
            Err(super::super::hydratation::ERR_NO_CONTAINER)
        );
        let b = dry.finish().unwrap();
        assert_eq!(b.water_l, Some(0.0));
        assert!(b.hydration.unwrap().lost_l > 0.0);
    }

    /// The per-frame step stays well under 0,1 ms and does not allocate
    /// beyond the amortised breadcrumb pushes.
    #[test]
    fn step_is_cheap() {
        let mut r = Realiste::new(Engine::new(athlete()));
        let n = 100_000;
        let start = std::time::Instant::now();
        for k in 0..n {
            let mut i = input(true, k % 7 == 0, 1.0 / 60.0);
            i.moved_m = 0.05;
            i.pos = [k as f64 * 0.05, 0.0, 1_000.0];
            std::hint::black_box(r.step(i));
        }
        let per = start.elapsed().as_secs_f64() / f64::from(n);
        assert!(per < 1e-4, "{per} s per step");
    }

    // --- US-31 -------------------------------------------------------------

    use super::super::thermique::tests::{maillot, polaire, veste};
    use super::super::thermique::{Couche, ThermalState, ThermalWeather};

    fn dressed(r: &mut Realiste, layers: &[Couche], w: Option<ThermalWeather>) {
        let mut t = Thermal::new(1.85);
        t.load(&r.engine.params.vetements, layers);
        t.weather = w;
        r.thermal = Some(t);
    }

    fn weather(t_c: f64, precip: f64) -> Option<ThermalWeather> {
        Some(ThermalWeather {
            t_c,
            rh_pct: 70.0,
            wind_mps: 6.0,
            precip_mm_h: precip,
        })
    }

    fn thermal_trial(
        layers: &[Couche],
        intensity: u8,
        air: f64,
        apparent: f64,
        measured: bool,
    ) -> [(f64, f64, f64); 3] {
        let mut r = Realiste::new(Engine::new(athlete()));
        hydrated(&mut r);
        let h = r.hydration.as_mut().unwrap();
        h.sweat.measured = measured;
        h.apparent_c = Some(apparent);
        r.mods.apparent_c = Some(apparent);
        r.mods.carried_kg = if layers.is_empty() { 0.32 } else { 0. };
        dressed(&mut r, layers, weather(air, 0.));
        r.control.set_intensity(intensity);
        let mut distance = 0.;
        let mut results = [(0., 0., 0.); 3];
        let mut prev = 0;
        for (i, end) in [900, 1800, 3600].into_iter().enumerate() {
            for _ in prev..end {
                let mut step = input(true, false, 1.);
                step.moved_m = r.speed(r.effort(false).0, step.at);
                distance += step.moved_m;
                r.step(step);
            }
            results[i] = (
                distance,
                r.fatigue.thermal,
                r.hydration.as_ref().unwrap().lost_l,
            );
            prev = end;
        }
        results
    }

    #[cfg(not(target_arch = "wasm32"))]
    #[test]
    fn race_checkpoint_preserves_the_next_frames() {
        let mut live = Realiste::new(Engine::new(athlete()));
        hydrated(&mut live);
        let cat = crate::catalogue::bundled();
        let mut bag = flasks();
        bag.articles.push(
            cat.get("maurten-gel-100")
                .unwrap()
                .to_article(&cat.revision)
                .unwrap(),
        );
        live.hydration.as_mut().unwrap().load(&bag.contenants);
        live.fuel.load(&bag);
        live.gear = Some(GearRun::default());
        let jacket = cat
            .get("arcteryx-beta-sl-jacket-homme")
            .unwrap()
            .to_couche(&cat.revision)
            .unwrap();
        dressed(&mut live, &[maillot(), jacket], weather(3., 1.));
        live.control.set_intensity(82);
        z2_run(&mut live, 240, true);
        live.take_portion(0).unwrap();
        live.drink().unwrap();
        live.toggle_layer(1).unwrap();

        let bytes = rmp_serde::to_vec_named(&live).unwrap();
        let mut resumed: Realiste = rmp_serde::from_slice(&bytes).unwrap();
        assert!(std::ptr::eq(live.engine.params, resumed.engine.params));
        assert!(resumed.session.crumbs.is_empty());
        for _ in 0..180 {
            let frame = input(true, false, 1.);
            assert_eq!(live.step(frame), resumed.step(frame));
        }
        assert_eq!(live.state, resumed.state);
        assert_eq!(live.fuel, resumed.fuel);
        assert_eq!(live.hydration, resumed.hydration);
        assert_eq!(live.thermal, resumed.thermal);
    }

    #[test]
    fn thermal_load_is_continuous_across_heat_and_cold_boundaries() {
        for layers in [
            vec![maillot()],
            vec![Couche {
                clo: Some(1.4),
                ..maillot()
            }],
        ] {
            let below = thermal_trial(&layers, 60, 22., 20.99, false);
            let above = thermal_trial(&layers, 60, 22., 21.01, false);
            for (a, b) in below.into_iter().zip(above) {
                assert!(
                    (a.0 - b.0).abs() < 2. && (a.1 - b.1).abs() < 0.003,
                    "{a:?} {b:?}"
                );
            }
        }
        let a = thermal_trial(&[maillot()], 35, 10., 7., false)[2];
        let b = thermal_trial(&[maillot()], 35, 10.01, 7., false)[2];
        assert!(
            (a.0 - b.0).abs() < 1. && (a.1 - b.1).abs() < 0.001,
            "{a:?} {b:?}"
        );
    }

    #[test]
    fn thermal_load_distinguishes_moderate_and_extreme_heat() {
        let run = |t| thermal_trial(&[maillot()], 60, t, t, false)[2];
        for (a, b) in [(run(15.), run(20.)), (run(37.), run(45.))] {
            assert!(a.1 < b.1 && a.0 > b.0, "{a:?} {b:?}");
        }
    }

    #[test]
    fn thermal_load_still_responds_to_heat_under_insulating_layers() {
        let kit = [Couche {
            clo: Some(1.4),
            ..maillot()
        }];
        let a = thermal_trial(&kit, 60, 22., 21., false);
        let b = thermal_trial(&kit, 60, 30., 31., false);
        for (mild, hot) in a.into_iter().zip(b) {
            assert!(hot.0 < mild.0 && hot.1 > mild.1, "{mild:?} {hot:?}");
        }
    }

    #[test]
    fn thermal_load_identifies_heat_even_at_one_displayed_thousandth() {
        let mut r = Realiste::new(Engine::new(athlete()));
        r.mods.apparent_c = Some(12.5);
        let faint = r.exposure(0.6, r.skills());
        r.thermal_loads.advance(faint, 3600., 1.);
        let tiny = r.thermal_reading().unwrap().heat;
        assert!(tiny > 0. && tiny < 0.0005);
        r.mods.apparent_c = Some(12.9);
        let warm = r.exposure(0.6, r.skills());
        r.thermal_loads.advance(warm, 3600., 1.);
        let reading = r.thermal_reading().unwrap();
        assert_eq!((reading.heat * 1000.).round(), 1.);
        assert_eq!(reading.cause, ThermalCause::Ambient);
        r.mods.apparent_c = Some(10.);
        let neutral = r.exposure(0.6, r.skills());
        r.thermal_loads.advance(neutral, 1., 1.);
        assert_eq!(r.thermal_reading().unwrap().cause, ThermalCause::Recovery);
    }

    #[test]
    fn thermal_load_does_not_depend_on_an_unworn_jacket_at_equal_mass() {
        let a = thermal_trial(&[], 60, -10., -15., false);
        assert!(a[2].1 > 0.);
        assert_eq!(a, thermal_trial(&[veste()], 60, -10., -15., false));
    }

    #[test]
    fn thermal_load_preserves_sweat_response_at_identical_reference() {
        for t in [-10., 30.] {
            assert_eq!(
                thermal_trial(&[maillot()], 60, t, t, true),
                thermal_trial(&[maillot()], 60, t, t, false)
            );
        }
    }

    /// Without weather, no thermal effects, with or without clothes.
    #[test]
    fn missing_weather_is_bit_for_bit() {
        let mut a = Realiste::new(Engine::new(athlete()));
        let mut b = Realiste::new(Engine::new(athlete()));
        hydrated(&mut a);
        hydrated(&mut b);
        dressed(&mut a, &[], None);
        let mut c = Realiste::new(Engine::new(athlete()));
        hydrated(&mut c);
        dressed(&mut c, &[maillot()], None);
        assert_eq!(a.mods_now(), b.mods_now());
        for k in 0..3_600 {
            let moving = k % 600 < 500;
            let fa = a.step(input(moving, false, 1.0));
            let fb = b.step(input(moving, false, 1.0));
            assert_eq!(fa, fb, "{k}");
            // No weather: only the layer's mass differs.
            c.step(input(moving, false, 1.0));
        }
        assert_eq!(a.state, b.state);
        assert_eq!(a.hydration, b.hydration);
        assert_eq!(c.mods_now().souffle_refill_scale, None);
        assert_eq!(c.hydration.as_ref().unwrap().factors.g_v, 1.0);
        assert!(a.finish().unwrap().thermal.is_none());
        assert!(c.finish().unwrap().thermal.is_none());
    }

    #[test]
    fn layers_join_the_carried_mass_worn_or_packed() {
        let mut r = Realiste::new(Engine::new(athlete()));
        hydrated(&mut r);
        dressed(&mut r, &[veste(), maillot()], None);
        assert!((r.mods_now().carried_kg - 0.48).abs() < 1e-12);
        let flat_at = flat(true);
        let free = {
            let mut f = Realiste::new(Engine::new(athlete()));
            hydrated(&mut f);
            f.speed(f.effort(false).0, flat_at)
        };
        assert!(
            r.speed(r.effort(false).0, flat_at) < free,
            "heavier, slower"
        );
    }

    /// Froid: the Souffle recharges at 0,70 ×, HR and cap unchanged.
    #[test]
    fn cold_slows_the_souffle_only() {
        let mut cold = Realiste::new(Engine::new(athlete()));
        let mut ok = Realiste::new(Engine::new(athlete()));
        dressed(
            &mut cold,
            &[Couche {
                portee_au_depart: true,
                ..maillot()
            }],
            weather(-15.0, 0.0),
        );
        // Same mass, warm enough: no cold.
        dressed(
            &mut ok,
            &[Couche {
                portee_au_depart: true,
                ..maillot()
            }],
            weather(25.0, 0.0),
        );
        // Standing still: the metabolism falls, the cold settles (30 s).
        z2_run(&mut cold, 120, false);
        z2_run(&mut ok, 120, false);
        assert_eq!(cold.thermal.as_ref().unwrap().state(), ThermalState::Froid);
        assert_ne!(ok.thermal.as_ref().unwrap().state(), ThermalState::Froid);
        assert_eq!(cold.mods_now().souffle_refill_scale, Some(0.7));
        assert_eq!(ok.mods_now().souffle_refill_scale, None);
        // Empty the Souffle in both, then compare the recharge.
        for r in [&mut cold, &mut ok] {
            r.state.souffle = 0.2;
            r.state.souffle_empty = false;
        }
        z2_run(&mut cold, 30, false);
        z2_run(&mut ok, 30, false);
        let refill = |r: &Realiste| ((1. - r.state.souffle) / 0.8).ln();
        assert!((refill(&cold) / refill(&ok) - 0.7).abs() < 1e-9);
        // HR and cap: the same instant in both.
        let at = flat(true);
        let (e1, _, _) = cold.effort(false);
        let (e2, _, _) = ok.effort(false);
        assert_eq!(e1, e2);
        let r1 = cold.engine.instant(&cold.state, e1, at, &cold.mods_now());
        let r2 = ok.engine.instant(&cold.state, e2, at, &ok.mods_now());
        assert_eq!((r1.hr, r1.vo2r, r1.limit), (r2.hr, r2.vo2r, r2.limit));
    }

    /// Chaud: g_V > 1 feeds the sweat, the deficit and the drift; g_V = 1
    /// in Confort.
    #[test]
    fn heat_raises_g_v_sweat_and_drift() {
        let heavy = [
            Couche {
                portee_au_depart: true,
                ..veste()
            },
            Couche {
                portee_au_depart: true,
                ..polaire()
            },
            maillot(),
        ];
        let mut hot = Realiste::new(Engine::new(athlete()));
        let mut light = Realiste::new(Engine::new(athlete()));
        for (r, layers) in [(&mut hot, &heavy[..]), (&mut light, &[maillot()][..])] {
            hydrated(r);
            dressed(r, layers, weather(8.0, 0.0));
            r.control.set(4);
        }
        z2_run(&mut hot, 1_800, true);
        z2_run(&mut light, 1_800, true);
        assert_eq!(hot.thermal.as_ref().unwrap().state(), ThermalState::Chaud);
        let gv = hot.hydration.as_ref().unwrap().factors.g_v;
        assert!(gv > 1.0 && gv <= 1.5, "{gv}");
        assert_ne!(light.thermal.as_ref().unwrap().state(), ThermalState::Chaud);
        assert_eq!(light.hydration.as_ref().unwrap().factors.g_v, 1.0);
        let (lh, ll) = (
            hot.hydration.as_ref().unwrap().lost_l,
            light.hydration.as_ref().unwrap().lost_l,
        );
        assert!(lh > ll, "more sweat");
        // The same water drunk by both: a lower replaced share, a larger
        // deficit and a stronger drift for the over-dressed runner.
        // (Passe réalisme: absorbed water counts; 0,2 L — the cold g_T
        // recalibration made both losses smaller at 8 °C.)
        for r in [&mut hot, &mut light] {
            r.hydration.as_mut().unwrap().drunk_l = 0.2;
            r.hydration.as_mut().unwrap().absorbed_l = 0.2;
        }
        assert!(
            hot.hydration.as_ref().unwrap().deficit() > light.hydration.as_ref().unwrap().deficit()
        );
        assert!(
            hot.mods_now().drift_scale.unwrap_or(1.0) > light.mods_now().drift_scale.unwrap_or(1.0),
            "stronger drift through the water balance"
        );
    }

    /// Wetting under rain: a waterproof layer protects (state-level check).
    #[test]
    fn rain_wets_unless_a_waterproof_layer_is_worn() {
        let fleece = Couche {
            portee_au_depart: true,
            ..polaire()
        };
        let mut wet = Realiste::new(Engine::new(athlete()));
        let mut shell = Realiste::new(Engine::new(athlete()));
        dressed(&mut wet, std::slice::from_ref(&fleece), weather(3.0, 2.0));
        dressed(
            &mut shell,
            &[
                fleece,
                Couche {
                    portee_au_depart: true,
                    ..veste()
                },
            ],
            weather(3.0, 2.0),
        );
        z2_run(&mut wet, 5, true);
        z2_run(&mut shell, 5, true);
        assert!(wet.thermal.as_ref().unwrap().last.unwrap().wetted);
        assert!(!shell.thermal.as_ref().unwrap().last.unwrap().wetted);
    }

    /// « Mettre / Retirer »: 30 s standing, not in pause, one at a time;
    /// the bilan counts the changes and the time per state.
    #[test]
    fn layer_change_stands_30_s_and_reaches_the_bilan() {
        let mut r = Realiste::new(Engine::new(athlete()));
        hydrated(&mut r);
        dressed(&mut r, &[veste(), maillot()], weather(0.0, 0.0));
        z2_run(&mut r, 60, true);
        r.toggle_pause();
        assert_eq!(
            r.toggle_layer(0),
            Err(super::super::hydratation::ERR_PAUSED)
        );
        r.toggle_pause();
        assert_eq!(r.toggle_layer(0), Ok(30.0));
        assert_eq!(
            r.toggle_layer(1),
            Err(super::super::thermique::ERR_CHANGING)
        );
        let at = flat(true);
        assert_eq!(r.speed(r.effort(false).0, at), 0.0);
        let d0 = r.session.distance_m;
        for _ in 0..29 {
            let f = r.step(input(true, false, 1.0));
            assert_eq!(f.readout.speed_mps, 0.0);
        }
        assert!(r.changing_layer());
        r.step(input(true, false, 1.0));
        assert!(!r.changing_layer());
        assert!(r.speed(r.effort(false).0, at) > 0.0);
        assert_eq!(r.session.distance_m, d0);
        assert!(r.thermal.as_ref().unwrap().layers[0].worn);
        // Not during a refill either.
        let mut busy = Realiste::new(Engine::new(athlete()));
        hydrated(&mut busy);
        busy.hydration.as_mut().unwrap().refill_left_s = 10.0;
        dressed(&mut busy, &[veste()], weather(0.0, 0.0));
        assert_eq!(busy.toggle_layer(0), Err(super::super::thermique::ERR_BUSY));
        busy.hydration.as_mut().unwrap().refill_left_s = 0.;
        let mut gear = GearRun::new(Default::default());
        gear.current = Some((super::super::materiel::Gesture::Chausser, 5.));
        busy.gear = Some(gear);
        assert_eq!(busy.toggle_layer(0), Err(super::super::materiel::ERR_BUSY));
        assert_eq!(busy.thermal.as_ref().unwrap().changes, 0);
        busy.gear.as_mut().unwrap().tick(5.);
        assert!(busy.toggle_layer(0).is_ok());
        let mut bare = Realiste::new(Engine::new(athlete()));
        assert_eq!(
            bare.toggle_layer(0),
            Err(super::super::thermique::ERR_NO_LAYER)
        );
        // The bilan.
        let b = r.finish().unwrap();
        let t = b.thermal.unwrap();
        assert_eq!(t.changes, 1);
        assert!((t.froid_s + t.confort_s + t.chaud_s - 90.0).abs() < 1e-9);
        let html = super::super::realiste_ui::bilan_markup(&b, "Sortie terminée", &[]);
        assert!(html.contains("Thermique") && html.contains("changements de couche\u{a0}: 1"));
        // The next session: layers back to their start.
        assert!(!r.thermal.as_ref().unwrap().layers[0].worn);
        assert_eq!(r.thermal.as_ref().unwrap().changes, 0);
    }
}
