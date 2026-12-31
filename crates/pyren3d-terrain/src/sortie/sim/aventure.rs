//! Aventure shares the manual movement and one-second physiological step with
//! Course. Only the player, gear, virtual time and local save are different.

use super::{realiste_for_with, Sample, Setup, SimWeather, Sortie, Watch};
use crate::physio::{
    aptitudes::Aptitudes,
    endurance::Endurance,
    hydratation::Hydration,
    materiel::{GearRun, MaterielSac},
    model::{Modifiers, PhysioState, Readout},
    nutrition::Nutrition,
    params::Params,
    performance::{ArmLoads, Fatigue, Load},
    profile::Profile,
    resilience::Resilience,
    sac::{Fuel, Sac},
    session::{Session, ThermalLoads, ZoneControl, MAX_CRUMBS},
    sleep::Sleep,
    thermique::Thermal,
};
use crate::sortie::{
    bilan::PhysioBilan,
    clock::{Accumulator, FrameSteps},
    meteo::{MeteoAgg, RunMeteo, WxAt},
};
use crate::weather::{series::GroundState, MeteoParams};
use serde::{Deserialize, Serialize};

pub mod climate;
pub mod climbing;
mod journey;
mod lodging;
mod rest_time;
pub use lodging::{HutEstimate, HutNight, HutService};
pub mod pack;
pub(crate) mod rewards;
mod supplies;
mod terrain;
pub use crate::ridges::RIDGE_DATA;
pub use journey::{
    seasonal_ground, ClimbOrder, Discipline, DisciplineProgress, Fall, Journey, OffRoute, Party,
    RockAction,
};
pub use supplies::{forecast_profile, ForecastTerrain, Itinerary, Supplies};
pub use terrain::{reference_height, terrain_at, TerrainReading, REFERENCE_LEVEL};

// Revision 0 used the regional or displayed DEM, 1 refined selected ridges,
// 2 added permanent fine terrain, 3 levels rated hiking paths. The original terrain
// fingerprint stays with a verified trip even after its last step is migrated.
pub const ALTITUDE_REVISION: u8 = 3;

/// Seconds in the massif per real second for movement, effort and sleep.
pub const SPEED: f64 = 3.25;
/// Ignore quick reloads, brief frame stalls and delays between server batches.
pub const MIN_ABSENCE_S: f64 = 60.;
const VERSION: u8 = 2;

/// Call only for active play. A suspended tab never supplies its absence as
/// movement. Both keys and GPS consume the same manual intervals.
pub fn frame(acc: &mut Accumulator, dt: f64) -> FrameSteps {
    acc.fixed_frame(&Params::v1().sortie, dt, SPEED)
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub(super) struct Civil {
    pub(super) now_s: f64,
    ground_s: f64,
}

impl Civil {
    fn new(now_s: f64) -> Self {
        Self {
            now_s,
            ground_s: now_s,
        }
    }

    pub(super) fn ground_step(&mut self) -> f64 {
        let dt = self.now_s - self.ground_s;
        self.ground_s = self.now_s;
        dt.max(0.)
    }
}

// V1 calibration. Thermal area uses the same reference height (1.75 m)
// as the simulator. Every aptitude starts at rank one, internal score zero.
fn profile() -> Profile {
    Profile {
        mass_kg: 70.,
        vo2max: 40.,
        hr_max: 190.,
        hr_rest: 50.,
        sweat_rate_l_h: Some(1.),
        sweat_ref_temp_c: Some(20.),
        sweat_ref_zone: Some(2),
        aptitudes: Aptitudes {
            climb: 0,
            descent: 0,
            technique: 0,
            poles: 0,
            digestion: 0,
            heat: 0,
            altitude: 0,
            endurance: 0,
            recovery: 0,
        },
        downhill: Default::default(),
        initial_fatigue: 0,
        hr_zones: Default::default(),
        efficiency: Default::default(),
        age: None,
        threshold_hr: None,
        threshold_pace_s_per_km: None,
        carbs: Default::default(),
        carb_stock_g: None,
        vo2max_estimated: false,
        hr_max_estimated: false,
    }
}

/// No Course inputs, personal profile, automatic winter kit or course plan.
pub fn start(pos: [f64; 3], unix_s: f64, weather: SimWeather) -> Sortie {
    start_with_profile(pos, unix_s, weather, &profile())
}

fn start_with_profile(pos: [f64; 3], unix_s: f64, weather: SimWeather, player: &Profile) -> Sortie {
    let mut rt = realiste_for_with(player, &Sac::default(), &MaterielSac::default());
    rt.control.set_intensity(65);
    let mut run = Sortie::new(
        rt,
        None,
        Setup {
            start_unix_s: unix_s,
            weather,
            ..Setup::default()
        },
    );
    run.civil = Some(Civil::new(unix_s));
    run.start(false, pos);
    if let Some(t) = &mut run.rt.thermal {
        t.load_adventure(&run.rt.engine.params.vetements, &[]);
    }
    run
}

/// The viewer supplies current conditions independently of the stepping
/// clock. Refresh the ground from weather history after a pause or a clock
/// jump. No part of the gap is charged to the athlete.
pub fn refresh(run: &mut Sortie, unix_s: f64, weather: SimWeather) {
    let Some(civil) = run.civil.as_mut() else {
        return;
    };
    let gap = unix_s - civil.ground_s;
    civil.now_s = unix_s;
    let last = run.samples.last().or(run.origin.as_ref());
    if let (Some(ws), Some(p)) = (weather.series(), last) {
        if !(0. ..=1.).contains(&gap) || run.setup.weather.series().is_none() {
            run.meteo.ground = RunMeteo::start(ws, unix_s, [p.x, p.y, p.h]).ground;
            civil.ground_s = unix_s;
        }
        let ev = &MeteoParams::v1().evolution;
        run.meteo.wx = Some(WxAt::Evolving {
            values: ws.sample(ev, unix_s, Some((p.x, p.y))).values(),
            wet: run.meteo.ground.wet(ev),
            fresh: run.meteo.ground.fresh_snow(ev),
        });
    } else {
        run.meteo.wx = None;
        civil.ground_s = unix_s;
    }
    run.setup.weather = weather;
}

/// Only the abilities applied at the last full sleep affect the current
/// simulation. The rest of the profile is fixed by the save version.
#[derive(Clone, Debug, Serialize, Deserialize)]
struct Applied {
    vo2max: u8,
    skills: Aptitudes,
}

/// Versioned local state for a manual outing, including equipment in use.
/// Reconstruct immutable engine parameters from the versioned profile.
/// Session totals and breadcrumbs survive. Only the last one-second
/// sample is needed to continue distance and wind alignment.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Checkpoint {
    version: u8,
    #[serde(default)]
    applied: Option<Applied>,
    #[serde(default)]
    gear: Option<GearRun>,
    #[serde(default)]
    lamp_kg: f64,
    acc: Accumulator,
    clock_s: u32,
    start_s: f64,
    real_played_s: f64,
    civil: Civil,
    ground: Option<GroundState>,
    weather_totals: MeteoAgg,
    origin: Sample,
    last: Option<Sample>,
    control: ZoneControl,
    state: PhysioState,
    #[serde(with = "session_trace")]
    session: Session,
    fatigue: Fatigue,
    #[serde(default)]
    arms: ArmLoads,
    endurance: Endurance,
    nutrition: Nutrition,
    resilience: Resilience,
    sleep: Sleep,
    fuel: Fuel,
    hydration: Hydration,
    thermal: Thermal,
    #[serde(default)]
    thermal_loads: ThermalLoads,
    watch: Watch,
    relance: bool,
    hands_required: bool,
    mods: Modifiers,
    last_load: Load,
    last_readout: Option<Readout>,
    physio: PhysioBilan,
}

impl Checkpoint {
    pub fn accumulator(&self) -> Accumulator {
        self.acc
    }

    fn valid(&self) -> bool {
        let elapsed = f64::from(self.clock_s);
        let inventory_valid = match self.version {
            1 => {
                self.gear.is_none()
                    && self.applied.is_none()
                    && self.fuel.stock.is_empty()
                    && self.hydration.stock.is_empty()
                    && self.thermal.layers.is_empty()
            }
            VERSION => {
                self.gear.is_some()
                    && self.applied.as_ref().is_some_and(|p| {
                        (40..=55).contains(&p.vo2max)
                            && p.skills.rows().iter().all(|r| r.3 % 25 == 0)
                    })
                    && self
                        .fuel
                        .stock
                        .iter()
                        .all(|f| f.left <= f.packed && f.masse_g >= 0.)
                    && self.thermal.layers.iter().all(|l| l.masse_g >= 0.)
                    && self.hydration.stock.iter().all(|h| {
                        h.masse_vide_g >= 0.
                            && h.contenance_l > 0.
                            && h.units.iter().all(|v| (0. ..=h.contenance_l).contains(v))
                    })
            }
            _ => false,
        };
        inventory_valid
            && self.acc.valid()
            && self.clock_s < u32::MAX - 86400
            && self.state.elapsed_s == elapsed
            && self.session.total_s == elapsed
            && (0. ..=elapsed).contains(&self.session.moving_s)
            && self.session.distance_m >= 0.
            && self.session.crumbs.len() <= MAX_CRUMBS
            && self.last.is_none() == (self.clock_s == 0)
            && self.last.is_none_or(|p| p.d == self.session.distance_m)
            && self.control.intensity.is_some_and(|i| i <= 100)
            && (1..=5).contains(&self.control.target)
            && self.ground.as_ref().is_none_or(GroundState::valid)
            && self.hydration.mass_kg == profile().mass_kg
            && self.arms.valid()
            && self.state.glycogen_g >= 0.
            && self.state.dietary.available_g >= 0.
            && self
                .watch
                .souffle_empties
                .iter()
                .all(|&s| s <= self.clock_s)
    }
}

/// The viewer saves pending metres, boost and current position together
/// with this state in one write.
pub fn save(run: &Sortie, acc: &Accumulator) -> Checkpoint {
    let rt = &run.rt;
    Checkpoint {
        version: VERSION,
        applied: rt.profile.as_ref().map(|p| Applied {
            vo2max: p.vo2max as u8,
            skills: p.aptitudes,
        }),
        gear: rt.gear.clone(),
        lamp_kg: run.lamp_kg,
        clock_s: run.clock_s,
        start_s: run.setup.start_unix_s,
        acc: *acc,
        civil: run.civil.expect("Aventure clock"),
        ground: run.setup.weather.series().map(|_| run.meteo.ground.clone()),
        weather_totals: run.meteo.agg,
        real_played_s: run.real_played_s,
        origin: run.origin.expect("started Aventure"),
        last: run.samples.last().copied(),
        control: rt.control,
        state: rt.state,
        session: rt.session.clone(),
        fatigue: rt.fatigue,
        arms: rt.arms,
        endurance: rt.endurance,
        nutrition: rt.nutrition,
        resilience: rt.resilience,
        sleep: rt.sleep,
        fuel: rt.fuel.clone(),
        hydration: rt.hydration.clone().expect("Aventure hydration"),
        thermal_loads: rt.thermal_loads,
        thermal: rt.thermal.clone().expect("Aventure thermal state"),
        watch: run.watch.clone(),
        relance: run.relance,
        hands_required: rt.hands_required,
        mods: rt.mods,
        last_load: rt.last_load,
        last_readout: run.last_readout,
        physio: run.physio,
    }
}

/// Restoring is an explicit resume. Never replay the elapsed wall time.
pub fn restore(s: Checkpoint, unix_s: f64, weather: SimWeather) -> Option<Sortie> {
    if !s.valid() {
        return None;
    }
    let mut player = profile();
    if let Some(applied) = s.applied {
        player.vo2max = f64::from(applied.vo2max);
        player.aptitudes = applied.skills;
    }
    let mut run = start_with_profile(
        [s.origin.x, s.origin.y, s.origin.h],
        s.start_s,
        SimWeather::None,
        &player,
    );
    run.lamp_kg = s.lamp_kg;
    run.clock_s = s.clock_s;
    run.mode_s[0] = s.clock_s;
    run.real_played_s = s.real_played_s;
    run.civil = Some(s.civil);
    if let Some(ground) = s.ground {
        run.meteo.ground = ground;
        run.setup.weather = weather.clone();
    }
    run.meteo.agg = s.weather_totals;
    run.samples.extend(s.last);
    run.watch = s.watch;
    run.relance = s.relance;
    run.last_readout = s.last_readout;
    run.physio = s.physio;
    let rt = &mut run.rt;
    rt.state = s.state;
    rt.session = s.session;
    rt.control = s.control;
    rt.fatigue = s.fatigue;
    rt.arms = s.arms;
    rt.endurance = s.endurance;
    rt.nutrition = s.nutrition;
    rt.resilience = s.resilience;
    rt.sleep = s.sleep;
    rt.fuel = s.fuel;
    rt.hydration = Some(s.hydration);
    rt.thermal = Some(s.thermal);
    rt.thermal_loads = s.thermal_loads;
    rt.hands_required = s.hands_required;
    rt.mods = s.mods;
    rt.last_load = s.last_load;
    if let Some(mut gear) = s.gear {
        gear.properties = GearRun::new(gear.sac.clone()).properties;
        gear.equip.usages = gear.sac.usages();
        rt.gear = Some(gear);
    } else if let Some(gear) = &mut rt.gear {
        gear.clock_s = f64::from(run.clock_s);
    }
    refresh(&mut run, unix_s, weather);
    Some(run)
}

// Competition checkpoints omit breadcrumbs. Aventure needs them for its
// local trace and already stores them at session.crumbs in version 1.
mod session_trace {
    use super::*;
    use crate::physio::session::Crumb;

    #[derive(Deserialize)]
    struct WithTrace {
        #[serde(flatten)]
        totals: Session,
        crumbs: Vec<Crumb>,
    }

    pub(super) fn serialize<S: serde::Serializer>(
        session: &Session,
        serializer: S,
    ) -> Result<S::Ok, S::Error> {
        #[derive(Serialize)]
        struct Borrowed<'a> {
            #[serde(flatten)]
            totals: &'a Session,
            crumbs: &'a [Crumb],
        }
        Borrowed {
            totals: session,
            crumbs: &session.crumbs,
        }
        .serialize(serializer)
    }

    pub(super) fn deserialize<'de, D: serde::Deserializer<'de>>(
        deserializer: D,
    ) -> Result<Session, D::Error> {
        let WithTrace { mut totals, crumbs } = WithTrace::deserialize(deserializer)?;
        totals.crumbs = crumbs;
        Ok(totals)
    }
}
