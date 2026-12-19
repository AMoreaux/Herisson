//! Deterministic race worker. Only the server supplies elapsed time and ordered
//! decisions. A cache miss resumes the last validated point or replays from zero.
#[path = "aneto/checkpoint.rs"]
mod checkpoint;
#[path = "aneto/profiles.rs"]
mod profiles;

use pyren3d_terrain::sortie::vitals::Readings;
use pyren3d_terrain::{
    catalogue::Catalogue,
    physio::{
        aptitudes::from_level,
        hydratation::Contenant,
        materiel::{Ground, MaterielSac, Winter},
        model::Surface,
        nutrition::{Form, Portion},
        profile::Profile,
        sac::{Article, CarbKind, Sac},
        thermique::{Couche, TypeCouche},
    },
    race_events::{self, Choice, Engine, Exposure, InjuryChoice, Point, WeatherChoice},
    sortie::{
        route::{ProfilePoint, RouteProfile},
        sim::{realiste_for_with, Motion, Setup, SimWeather, Sortie},
    },
    weather::{ScenarioId, Source, WeatherSeries},
    Difficulty,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{hash_map::RandomState, HashMap};
use std::hash::BuildHasher;
use std::io::{self, BufRead};

use race_events::history::History;
use race_events::Kind as Incident;

const LIMIT: u32 = 12 * 3600;

// Each record is (east, north, packed) in little-endian 16-bit words,
// sorted by signed cell coordinates. See examples/race_ground.rs.
fn terrain(x: f64, y: f64) -> (Surface, Ground) {
    let data: &[[u8; 6]] =
        bytemuck::cast_slice(include_bytes!("../../../../server/race-ground.bin"));
    let key = ((x / 5.).round() as i16, (y / 5.).round() as i16);
    let i = data
        .binary_search_by_key(&key, |&[a, b, c, d, _, _]| {
            (i16::from_le_bytes([a, b]), i16::from_le_bytes([c, d]))
        })
        .expect("course outside frozen atlas");
    let [_, _, _, _, a, b] = data[i];
    let packed = u16::from_le_bytes([a, b]);
    let surface = [
        Surface::Normal,
        Surface::Rock,
        Surface::Scree,
        Surface::Glacier,
    ][((packed >> 10) & 3) as usize];
    let winter = [Winter::None, Winter::Neve, Winter::Glacier][(packed >> 12) as usize];
    (
        surface,
        Ground {
            winter,
            theta_deg: (packed & 1023) as f64 / 10.,
        },
    )
}

fn from_rows(name: &str, rows: Vec<[i32; 5]>, is_loop: bool) -> RouteProfile {
    let pts = rows
        .into_iter()
        .enumerate()
        .map(|(i, [h, s, grade, east, north])| {
            let d = i as f64;
            let (x, y) = (east as f64 / 10., north as f64 / 10.);
            let (surface, ground) = terrain(x, y);
            ProfilePoint {
                x,
                y,
                d,
                h: h as f64 / 100.,
                slope: s as f64 / 1000.,
                difficulty: Some(Difficulty::ALL[grade as usize]),
                surface,
                ground,
            }
        })
        .collect();
    RouteProfile {
        name: Some(name.into()),
        pts,
        circuit: name.contains("--tour-pyrenees-"),
        vertices: vec![],
        water: vec![],
        refuges: vec![],
        links: vec![],
        partial: None,
        is_loop,
        off_trail_m_tech: None,
    }
}

#[derive(Deserialize, PartialEq, Clone, Serialize)]
struct Effort {
    m: u32,
    pace: u8,
}

#[derive(Deserialize, PartialEq, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
enum Kind {
    Drink,
    Eat,
    Bar,
    Puree,
    Portion,
    InsulatedOn,
    InsulatedOff,
    FleeceOn,
    FleeceOff,
    GlovesOn,
    GlovesOff,
    LampOn,
    LampEcoOn,
    LampStandardOn,
    LampPowerOn,
    LampOff,
    PolesOn,
    PolesOff,
    JacketOn,
    JacketOff,
}

#[derive(Deserialize, PartialEq, Clone, Serialize)]
struct Scheduled {
    m: u32,
    kind: Kind,
    #[serde(default)]
    index: usize,
}

#[derive(Deserialize, PartialEq, Clone, Serialize)]
struct Timeline {
    efforts: Vec<Effort>,
    events: Vec<Scheduled>,
}

#[derive(Deserialize, PartialEq, Clone, Serialize)]
struct Pick {
    id: String,
    qty: u32,
}

#[derive(Deserialize, PartialEq, Clone, Serialize)]
struct Plan {
    #[serde(default, rename = "manualDecisions")]
    manual_decisions: bool,
    light: Option<race_events::LightPlan>,
    #[serde(rename = "weatherPolicy")]
    weather_policy: Option<race_events::WeatherPolicy>,
    #[serde(rename = "injuryPolicy")]
    injury_policy: Option<InjuryChoice>,
    #[serde(rename = "crampPolicy")]
    cramp_policy: Option<race_events::CrampChoice>,
    #[serde(rename = "blisterPolicy")]
    blister_policy: Option<InjuryChoice>,
    #[serde(rename = "digestPolicy")]
    digest_policy: Option<Choice>,
    #[serde(rename = "heightCm")]
    height_cm: Option<f64>,
    kit: Option<Vec<Pick>>,
    #[serde(default)]
    insulated: bool,
    timeline: Option<Timeline>,
    flasks: u32,
    gels: u32,
    #[serde(default)]
    bars: u32,
    #[serde(default)]
    purees: u32,
    #[serde(default)]
    fleece: bool,
    #[serde(default)]
    gloves: bool,
    #[serde(default)]
    lamp: bool,
    #[serde(default)]
    cup: bool,
    #[serde(default)]
    banana: bool,
    #[serde(default)]
    rest: bool,
    poles: bool,
    jacket: bool,
    climb: u8,
    descent: u8,
    refill: bool,
    #[serde(default)]
    finish: u8,
}
fn catalogue() -> &'static Catalogue {
    pyren3d_terrain::catalogue::bundled()
}

impl Plan {
    // Indices follow the compact list in bag(), after the two base garments.
    fn worn_shell(&self, s: &Sortie) -> bool {
        self.worn(s, 0) && self.waterproof(s)
    }
    fn waterproof(&self, s: &Sortie) -> bool {
        self.layer(0)
            .and_then(|i| s.rt.thermal.as_ref()?.layers.get(i))
            .is_some_and(|l| l.impermeable)
    }
    fn layer(&self, slot: usize) -> Option<usize> {
        let packed = [self.jacket, self.fleece, self.gloves, self.insulated];
        packed[slot].then(|| 2 + packed[..slot].iter().filter(|v| **v).count())
    }
    fn worn(&self, s: &Sortie, slot: usize) -> bool {
        self.layer(slot)
            .and_then(|i| s.rt.thermal.as_ref()?.layers.get(i))
            .is_some_and(|l| l.worn)
    }
    fn bag(&self, gear: &mut MaterielSac) -> Sac {
        let layer = |nom: &str, type_couche, masse_g, worn: bool| Couche {
            nom: nom.into(),
            type_couche,
            masse_g,
            impermeable: type_couche == TypeCouche::Veste,
            coupe_vent: type_couche == TypeCouche::Veste,
            portee_au_depart: worn,
            clo: None,
            copie: Default::default(),
        };
        let mut vetements = vec![
            layer("Maillot", TypeCouche::MaillotLong, 150., true),
            layer("Short", TypeCouche::Short, 100., true),
        ];
        if self.jacket {
            vetements.push(layer("Veste", TypeCouche::Veste, 200., false));
        }
        if self.fleece {
            vetements.push(layer("Polaire", TypeCouche::Polaire, 250., false));
        }
        if self.gloves {
            let mut gloves = layer("Gants", TypeCouche::Autre, 50., false);
            gloves.clo = Some(0.05);
            vetements.push(gloves);
        }
        if let Some(kit) = &self.kit {
            let cat = catalogue();
            let rev = &cat.revision;
            let mut bag = Sac::default();
            // The first three slots keep their legacy positions. Insulation is last.
            let mut insulation = None;
            for pick in kit {
                let Some(a) = cat.get(&pick.id) else { continue };
                if let Some(mut food) = a.to_article(rev) {
                    food.quantite = pick.qty;
                    bag.articles.push(food);
                } else if let Some(mut water) = a.to_contenant(rev) {
                    water.quantite = pick.qty;
                    bag.contenants.push(water);
                } else if let Some((item, row)) = a.to_item_sac(rev) {
                    *gear.get_mut(item) = row;
                } else if let (Some(mut garment), Some(info)) = (a.to_couche(rev), &a.vetement) {
                    garment.portee_au_depart = info.couche == "base";
                    match info.couche.as_str() {
                        "base" => vetements[0] = garment,
                        "isolante" => insulation = Some(garment),
                        other => {
                            let slot = usize::from(other == "intermediaire");
                            if let Some(i) = self.layer(slot) {
                                vetements[i] = garment;
                            }
                        }
                    }
                }
            }
            vetements.extend(insulation);
            bag.vetements = vetements;
            return bag;
        }
        let food = |name: &str, qty, grams, carbs| Article {
            nom: name.into(),
            quantite: qty,
            masse_g_par_portion: grams,
            glucides_g_par_portion: carbs,
            kind: CarbKind::GlucoseFructose,
            copie: Default::default(),
        };
        Sac {
            contenants: vec![Contenant {
                nom: "Flasque".into(),
                contenance_l: 0.5,
                quantite: self.flasks,
                masse_vide_g: Some(30.),
                plein_au_depart: true,
                filtre: false,
                copie: Default::default(),
            }],
            articles: vec![
                food("Gel", self.gels, 32., 25.),
                food("Barre", self.bars, 45., 30.),
                food("Compote", self.purees, 90., 15.),
            ],
            vetements,
            ..Sac::default()
        }
    }
}

#[derive(Deserialize, PartialEq, Clone, Serialize)]
struct Ability {
    vo2: f64,
    climb: f64,
    descent: f64,
    technique: f64,
    endurance: f64,
}
#[derive(Deserialize, PartialEq, Clone, Serialize)]
struct Entry {
    id: String,
    #[serde(default, rename = "legacySlowWalk")]
    legacy_slow_walk: bool,
    route: Option<String>,
    limit_s: Option<u32>,
    weather: Option<String>,
    #[serde(rename = "eventConfig")]
    event_config: Option<race_events::Config>,
    aid: Option<u32>,
    summit: Option<u32>,
    #[serde(rename = "sectorEnds", default)]
    sector_ends: Vec<u32>,
    #[serde(default)]
    dark: Vec<[u32; 2]>,
    plan: Plan,
    ability: Option<Ability>,
    #[serde(default)]
    evolving: bool,
}
#[derive(Deserialize, PartialEq, Clone, Serialize)]
struct Decision {
    at: u32,
    action: String,
    value: u8,
    episode: Option<usize>,
    choice: Option<Choice>,
    #[serde(rename = "weatherChoice")]
    weather_choice: Option<WeatherChoice>,
    #[serde(rename = "injuryChoice")]
    injury_choice: Option<InjuryChoice>,
    #[serde(rename = "crampChoice")]
    cramp_choice: Option<race_events::CrampChoice>,
}
#[derive(Deserialize)]
struct Request {
    #[serde(default)]
    briefing: bool,
    #[serde(default)]
    forecast: bool,
    #[serde(default, rename = "saveCheckpoint")]
    save_checkpoint: bool,
    #[serde(default, rename = "reportWork")]
    report_work: bool,
    #[serde(default, rename = "checkpointAt")]
    checkpoint_at: u32,
    checkpoint: Option<Value>,
    #[serde(rename = "profileKey")]
    profile_key: Option<String>,
    profile: Option<Vec<[i32; 5]>>,
    entry: Entry,
    elapsed: u32,
    commands: Vec<Decision>,
}

// This series stays on the personal bib. Public replay positions are separate.
type Reading = ([f64; 5], [u8; 9], [u8; 3]);

fn reading(run: &Sortie) -> Option<Reading> {
    let point = run.samples.last()?;
    let (curves, endurance) = run.trace.latest_curves()?;
    Some((
        [
            point.d.round(),
            f64::from(run.clock_s),
            point.h.round(),
            point.hr.round(),
            (point.glycogen_frac * 1000.).round() / 1000.,
        ],
        curves,
        endurance,
    ))
}

#[derive(Serialize, Deserialize)]
struct Runner {
    limit: u32,
    entry: Entry,
    run: Sortie,
    history: History,
    incidents: Option<Engine>,
    battery: Option<race_events::Headlamp>,
    commands: Vec<Decision>,
    #[serde(with = "checkpoint::distances")]
    trace: Vec<u32>,
    #[serde(with = "checkpoint::measurements")]
    measurements: Vec<Reading>,
    readings: Readings,
    refill: bool,
    aid: Option<u32>,
    summit: Option<u32>,
    summit_m: f64,
    final_km: f64,
    next_effort: usize,
    next_event: usize,
    pending_layers: [Option<bool>; 4],
    lamp: bool,
    lamp_changes: Vec<(u32, bool)>,
    banana_at: Option<u32>,
    cup: bool,
    banana: bool,
    rest: bool,
    missed: usize,
    stop: u32,
}

fn apply_response(history: &mut History, run: &mut Sortie, choice: Choice, id: usize) {
    if choice == Choice::Rest {
        // The same clock as the station stop keeps weather and digestion moving.
        history.pause(run, 300, id);
    }
}

fn weather_response(
    history: &mut History,
    run: &mut Sortie,
    jacket: &mut Option<bool>,
    choice: WeatherChoice,
    id: usize,
) {
    match choice {
        WeatherChoice::Jacket | WeatherChoice::Remove => {
            *jacket = Some(choice == WeatherChoice::Jacket);
            history.jacket = Some(id);
        }
        WeatherChoice::Rest => history.pause(run, 120, id),
        WeatherChoice::Continue | WeatherChoice::Slow => {}
    }
}

fn race_point(run: &Sortie) -> Point {
    Point {
        at: run.clock_s,
        m: run.cursor_d.floor() as u32,
    }
}

fn race_weather(entry: &Entry) -> SimWeather {
    let id = match entry.weather.as_deref() {
        Some("heat") => ScenarioId::Chaud,
        _ => ScenarioId::BeauFroid,
    };

    // Shift the actual archive for every bib and for the briefing. Historical
    // races keep the original 11:15 start in the archived scenario.
    if entry.evolving {
        let delay = if entry.weather.as_deref() == Some("variable") {
            entry
                .event_config
                .map_or(0, race_events::Config::shower_delay)
        } else {
            0
        };
        SimWeather::Series(
            WeatherSeries::scenario(ScenarioId::AverseOrageuse, -40500 + delay).into(),
        )
    } else {
        SimWeather::Fixed {
            values: id.scenario().values,
            source: Source::Scenario(id),
        }
    }
}

fn briefing(route: &RouteProfile, entry: &Entry) -> Value {
    use pyren3d_terrain::physio::materiel::{route_need, Need, RoutePoint};
    let pts = route
        .pts
        .iter()
        .map(|p| RoutePoint {
            ground: p.ground,
            h: p.h,
        })
        .collect::<Vec<_>>();
    let wx = race_weather(entry).values_at(0.);
    let need = route_need(&pts, wx.as_ref().map(|w| &w.0)).max();
    json!({"crampons":need.requires(),"piolet":need==Need::Piolet})
}

impl Entry {
    fn setup(&self) -> Setup {
        Setup {
            weather: race_weather(self),
            ghost: true,
            ..Setup::default()
        }
    }
}

impl Runner {
    fn new(route: &RouteProfile, entry: Entry) -> Self {
        let mut profile: Profile = serde_json::from_value(json!({
            "mass_kg":70., "vo2max":50., "hr_max":190., "hr_rest":50.
        }))
        .unwrap();
        if let Some(a) = &entry.ability {
            profile.vo2max = a.vo2;
            profile.aptitudes.climb = from_level(a.climb);
            profile.aptitudes.descent = from_level(a.descent);
            profile.aptitudes.technique = from_level(a.technique);
            profile.aptitudes.endurance = from_level(a.endurance);
        }
        let plan = &entry.plan;
        let mut gear = MaterielSac::default();
        gear.batons.emporte = plan.poles;
        let bag = plan.bag(&mut gear);
        gear.batons.taille_cm = plan.height_cm;
        // Legacy plans have no technical equipment selector. Include the mass
        // and timed gestures of standard equipment on winter routes only.
        if plan.kit.is_none() && route.pts.iter().any(|p| p.ground.winter != Winter::None) {
            gear.crampons.emporte = true;
            gear.piolet.emporte = true;
        }
        let rt = realiste_for_with(&profile, &bag, &gear);
        let mut run = Sortie::new(rt, Some(route.clone()), entry.setup());
        run.legacy_slow_walk = entry.legacy_slow_walk;
        run.lamp_kg = match plan.light {
            Some(light) => f64::from(light.grams) / 1000.,
            None if plan.lamp => 0.09,
            None => 0.,
        };
        if plan.kit.is_none() {
            for (item, form) in
                run.rt
                    .fuel
                    .stock
                    .iter_mut()
                    .zip([Form::Gel, Form::Solid, Form::Puree])
            {
                item.portion.form = form;
            }
        }
        // On multi-day circuits the normal hydration policy supplements
        // manual sips. Short races remain entirely marker-driven.
        if !route.circuit {
            run.drink_interval_s = Some(0);
        }
        run.manual_layers = true;
        if let Some(t) = &mut run.rt.thermal {
            t.shell_cooling = plan.weather_policy.is_some_and(|p| p.clearing.is_some());
        }
        run.scripted_pace = true;
        run.planned_poles = Some(false);
        run.start(true, [0., 0., route.pts[0].h]);
        run.trace.set_sector_ends(entry.sector_ends.clone());
        run.rt.control.set_intensity(plan.climb);
        let mut runner = Self {
            limit: entry.limit_s.unwrap_or(LIMIT).clamp(LIMIT, 150 * 3600),
            refill: plan.refill,
            cup: plan.cup,
            banana: plan.banana,
            rest: plan.rest,
            run,
            commands: vec![],
            trace: vec![0],
            measurements: Vec::new(),
            readings: Readings::default(),
            aid: None,
            summit: None,
            summit_m: entry.summit.map(f64::from).unwrap_or_else(|| {
                route
                    .pts
                    .iter()
                    .max_by(|a, b| a.h.total_cmp(&b.h))
                    .unwrap()
                    .d
            }),
            battery: plan.light.map(race_events::Headlamp::new),
            incidents: entry
                .event_config
                .map(|config| Engine::new(config).with_manual_decisions(plan.manual_decisions)),
            entry,
            final_km: route.pts.last().unwrap().d - 1000.,
            next_effort: 0,
            next_event: 0,
            pending_layers: [None; 4],
            lamp: false,
            lamp_changes: Vec::new(),
            history: History::default(),
            banana_at: None,
            missed: 0,
            stop: 0,
        };
        runner.follow_plan();
        runner
    }

    // Consume each distance marker exactly once. A live override lasts until
    // the next marker of that kind. A busy runner changes layers after the stop.
    fn follow_plan(&mut self) {
        let Some(timeline) = &self.entry.plan.timeline else {
            return self.apply_layers();
        };
        let s = &mut self.run;
        let m = s.cursor_d as u32;
        while let Some(e) = timeline.efforts.get(self.next_effort).filter(|e| e.m <= m) {
            self.history.pace(s, e.pace, true);
            self.next_effort += 1;
        }
        while let Some(e) = timeline.events.get(self.next_event).filter(|e| e.m <= m) {
            self.next_event += 1;
            if matches!(e.kind, Kind::Eat | Kind::Bar | Kind::Puree | Kind::Portion)
                && self.incidents.as_mut().is_some_and(Engine::skip_food)
            {
                self.history.log(race_point(s), json!({"kind":"skipped"}));
                continue;
            }
            let missed = self.missed;
            match e.kind {
                Kind::Drink => self.missed += usize::from(s.drink_sip().is_err()),
                Kind::Portion => self.missed += usize::from(s.eat_by_hand(e.index).is_err()),
                Kind::InsulatedOn | Kind::InsulatedOff => {
                    self.pending_layers[3] = Some(e.kind == Kind::InsulatedOn)
                }
                Kind::Eat => self.missed += usize::from(s.eat_by_hand(0).is_err()),
                Kind::Bar => self.missed += usize::from(s.eat_by_hand(1).is_err()),
                Kind::Puree => self.missed += usize::from(s.eat_by_hand(2).is_err()),
                Kind::LampOn
                | Kind::LampEcoOn
                | Kind::LampStandardOn
                | Kind::LampPowerOn
                | Kind::LampOff => {
                    let mode = match e.kind {
                        Kind::LampEcoOn => Some(0),
                        Kind::LampStandardOn => Some(1),
                        Kind::LampPowerOn => Some(2),
                        _ => None,
                    };
                    if let (Some(battery), Some(mode)) = (&mut self.battery, mode) {
                        battery.set_mode(mode).expect("known beam marker");
                        self.history
                            .log(race_point(s), json!({"kind":"lampMode", "value":mode}));
                    }
                    let on = e.kind != Kind::LampOff;
                    if self.lamp != on {
                        self.lamp = on;
                        self.lamp_changes.push((s.clock_s, on));
                    }
                }
                Kind::FleeceOn | Kind::FleeceOff => {
                    self.pending_layers[1] = Some(e.kind == Kind::FleeceOn)
                }
                Kind::GlovesOn | Kind::GlovesOff => {
                    self.pending_layers[2] = Some(e.kind == Kind::GlovesOn)
                }
                Kind::PolesOn | Kind::PolesOff => s.planned_poles = Some(e.kind == Kind::PolesOn),
                Kind::JacketOn | Kind::JacketOff => {
                    self.history.jacket = None;
                    self.pending_layers[0] = Some(e.kind == Kind::JacketOn)
                }
            }
            if self.missed > missed {
                self.history.log(race_point(s), json!({"kind":"missed","action": if e.kind == Kind::Drink {"drink"} else {"eat"}}));
            }
        }
        self.apply_layers();
    }

    fn apply_layers(&mut self) {
        let s = &mut self.run;
        // A jacket requested during a stop uses the same queue as the plan.
        for (slot, pending) in self.pending_layers.iter_mut().enumerate() {
            if s.rt.standing_still() {
                break;
            }
            if let Some(wanted) = pending.take() {
                let episode = if slot == 0 {
                    self.history.jacket.take()
                } else {
                    None
                };
                if self.entry.plan.worn(s, slot) != wanted {
                    if let Some(i) = self.entry.plan.layer(slot) {
                        match s.layer_by_hand(i) {
                            Ok(seconds) => {
                                if let Some(id) = episode {
                                    self.history.window(s.clock_s, seconds.ceil() as u32, id);
                                }
                            }
                            Err(_) => {
                                self.missed += 1;
                                self.history
                                    .log(race_point(s), json!({"kind":"missed","action":"layer"}));
                            }
                        }
                    }
                }
            }
        }
    }

    // Keep the requested switch position while the cells are flat or being
    // replaced. A distance marker can still switch it off during a stop.
    fn lit(&self) -> bool {
        self.lamp
            && self
                .battery
                .as_ref()
                .is_none_or(race_events::Headlamp::available)
    }

    fn dark(&self) -> bool {
        self.entry
            .dark
            .iter()
            .any(|[a, b]| (*a..*b).contains(&self.run.clock_s))
    }

    fn pace_limit(&self) -> Option<(u8, usize, bool)> {
        self.incidents.as_ref()?.pace_limit()
    }

    fn advance(&mut self, until: u32) {
        while self.run.clock_s < until.min(self.limit) && !self.run.arrived && !self.run.partial {
            let dark = self.dark();
            self.run.unlit = dark && !self.lit();
            self.run.light_cap_mps = if dark && self.lit() {
                self.battery
                    .as_ref()
                    .and_then(race_events::Headlamp::night_cap)
            } else {
                None
            };
            let limit = self.pace_limit();
            let s = &mut self.run;
            self.readings.record(s);
            let previous = s.cursor_d;
            // Keep the latest live or sector target intact for recovery.
            let target = s.rt.control;
            let clipped = limit.filter(|(cap, ..)| target.intensity.is_some_and(|v| v > *cap));
            if let Some((limit, ..)) = clipped {
                s.rt.control.set_intensity(limit);
            }
            let effort = s.rt.control.intensity;
            let out = s.step(Motion::Route);
            if limit.is_some() {
                s.rt.control = target;
            }
            // Route motion uses only the last sample. Retain the public
            // 15-second splits instead of hours of per-second telemetry.
            if let Some(last) = s.samples.last().copied() {
                if s.clock_s.is_multiple_of(15) && self.trace.len() == (s.clock_s / 15) as usize {
                    self.trace.push(last.d.floor() as u32);
                }
                if (s.clock_s == 1 || s.clock_s.is_multiple_of(15))
                    && self
                        .measurements
                        .last()
                        .is_none_or(|r| r.0[1] < f64::from(s.clock_s))
                {
                    s.trace.retain_latest_curves();
                    if let Some(row) = reading(s) {
                        self.measurements.push(row);
                    }
                }
                s.samples.clear();
                s.samples.push(last);
            }
            if out.stopped || out.frame.is_none() {
                s.partial = true;
                break;
            }
            // The battery ticks after movement. Count a failure from the
            // next step, excluding time the runner switched it off by choice.
            let outage = if s.unlit && self.lamp {
                self.incidents
                    .as_ref()
                    .and_then(|engine| engine.active_id(Incident::Headlamp))
            } else {
                None
            };
            self.history.step(
                race_point(s),
                s.cursor_d > previous,
                s.unlit,
                outage,
                clipped,
            );
            if let Some(engine) = &mut self.incidents {
                if let Some(battery) = &mut self.battery {
                    let pause = battery.tick(
                        engine,
                        race_point(s),
                        self.lamp,
                        !s.arrived && s.clock_s < self.limit,
                    );
                    if pause > 0 {
                        self.history
                            .pause(s, pause, engine.active_id(Incident::Headlamp).unwrap());
                    }
                }
                let rain = s.meteo.conditions.is_some_and(|c| c.precipitating);
                if !s.arrived && s.clock_s < self.limit {
                    let step = Exposure {
                        metres: s.cursor_d - previous,
                        slope: s.samples.last().map_or(0., |p| p.slope),
                        legs: s.rt.fatigue.legs,
                        endurance: s.rt.profile.as_ref().map(|p| p.aptitudes.endurance),
                        effort,
                        rain,
                        unlit: s.unlit,
                    };
                    if let Some(policy) = self.entry.plan.injury_policy {
                        let pause = engine.injury(
                            race_point(s),
                            step,
                            race_events::InjuryPolicy {
                                fall: policy,
                                blister: self.entry.plan.blister_policy.unwrap_or(policy),
                            },
                        );
                        if pause > 0 {
                            let id = engine
                                .active_id(Incident::Fall)
                                .or_else(|| engine.active_id(Incident::Blister))
                                .unwrap();
                            self.history.pause(s, pause, id);
                        }
                    }
                    if let Some(fallback) = self.entry.plan.cramp_policy {
                        if let Some((id, seconds)) =
                            engine.cramp(race_point(s), step, Some(fallback))
                        {
                            self.history.pause(s, seconds, id);
                        }
                    }
                }
                if let Some(policy) = self.entry.plan.weather_policy {
                    if !s.arrived && s.clock_s < self.limit {
                        let gust = s.meteo.conditions.map_or(0., |c| c.gust_mps * 3.6);
                        if policy.clearing.is_some()
                            && self.history.jacket.is_some()
                            && self.pending_layers[0] != Some(rain)
                        {
                            self.history.jacket = None;
                            self.pending_layers[0] = None;
                        }
                        let choices = engine.weather(
                            race_point(s),
                            rain,
                            gust,
                            self.entry.plan.worn_shell(s),
                            policy,
                        );
                        for (id, choice) in choices.into_iter().flatten() {
                            weather_response(
                                &mut self.history,
                                s,
                                &mut self.pending_layers[0],
                                choice,
                                id,
                            );
                        }
                    }
                } else {
                    engine.observe(race_point(s), race_events::Kind::Precipitation, rain, 0);
                }
                if let Some(policy) = self
                    .entry
                    .plan
                    .digest_policy
                    .filter(|_| !s.arrived && s.clock_s < self.limit)
                {
                    if let Some(choice) = engine.digest(race_point(s), &s.rt.nutrition, policy) {
                        apply_response(
                            &mut self.history,
                            s,
                            choice,
                            engine.active_id(Incident::Digestion).unwrap(),
                        );
                    }
                }
            }
            if self.aid.is_none()
                && s.cursor_d >= self.entry.aid.unwrap_or(3500) as f64
                && !s.rt.standing_still()
            {
                self.aid = Some(s.clock_s);
                if self.refill {
                    self.stop = s.rt.refill().unwrap_or_default() as u32;
                }
                if self.cup {
                    s.drink_at_station(0.2);
                }
                let banana = self.banana && !self.incidents.as_mut().is_some_and(Engine::skip_food);
                if self.banana && !banana {
                    self.history
                        .log(race_point(s), json!({"kind":"skipped", "name":"Banane"}));
                }
                if banana {
                    s.rt.fuel.ingest(
                        20.,
                        CarbKind::GlucoseFructose,
                        Portion {
                            form: Form::Solid,
                            ..Default::default()
                        },
                    );
                    self.banana_at = Some(s.clock_s);
                }
                let extra =
                    10 * u32::from(self.cup) + 30 * u32::from(banana) + 120 * u32::from(self.rest);
                // Use the same stationary clock as a refill so metabolism and weather continue.
                s.rt.hydration.as_mut().unwrap().refill_left_s += f64::from(extra);
                self.stop += extra;
            }
            if self.summit.is_none() && s.cursor_d >= self.summit_m {
                self.summit = Some(s.clock_s);
                if self.entry.plan.timeline.is_none() {
                    self.history.pace(s, self.entry.plan.descent, true);
                }
            }
            if previous < self.final_km
                && s.cursor_d >= self.final_km
                && self.entry.plan.finish != 0
            {
                self.history.pace(s, self.entry.plan.finish, true);
            }
            self.follow_plan();
        }
    }
    fn decide(&mut self, d: &Decision) -> Result<(), &'static str> {
        let s = &mut self.run;
        if s.arrived || s.partial || s.clock_s >= self.limit {
            return Err("Course terminée.");
        }
        match d.action.as_str() {
            "cramp" => {
                let (Some(engine), Some(id), Some(choice)) =
                    (&mut self.incidents, d.episode, d.cramp_choice)
                else {
                    return Err("Décision de crampe indisponible.");
                };
                let pause = engine.answer_cramp(id, race_point(s), choice)?;
                if pause > 0 {
                    self.history.pause(s, pause, id);
                }
            }
            "injury" => {
                let (Some(engine), Some(id), Some(choice)) =
                    (&mut self.incidents, d.episode, d.injury_choice)
                else {
                    return Err("Décision de blessure indisponible.");
                };
                let pause = engine.answer_injury(id, s.clock_s, choice)?;
                self.history.pause(s, pause, id);
            }
            "weather" => {
                let (Some(engine), Some(id), Some(choice)) =
                    (&mut self.incidents, d.episode, d.weather_choice)
                else {
                    return Err("Décision météo indisponible.");
                };
                if choice == WeatherChoice::Jacket && !self.entry.plan.jacket {
                    return Err("Aucune veste dans le sac.");
                }
                if choice == WeatherChoice::Remove && !self.entry.plan.worn_shell(s) {
                    return Err("Aucune veste imperméable portée.");
                }
                if choice == WeatherChoice::Jacket
                    && self
                        .entry
                        .plan
                        .weather_policy
                        .is_some_and(|p| p.clearing.is_some())
                    && !self.entry.plan.waterproof(s)
                {
                    return Err("Aucune veste imperméable dans le sac.");
                }
                engine.answer_weather(id, s.clock_s, choice)?;
                weather_response(
                    &mut self.history,
                    s,
                    &mut self.pending_layers[0],
                    choice,
                    id,
                );
                self.apply_layers();
            }
            "digestion" => {
                let (Some(engine), Some(id), Some(choice)) =
                    (&mut self.incidents, d.episode, d.choice)
                else {
                    return Err("Décision digestive indisponible.");
                };
                engine.answer(id, s.clock_s, choice)?;
                apply_response(&mut self.history, s, choice, id);
            }
            "lampMode" => self
                .battery
                .as_mut()
                .ok_or("Frontale absente.")?
                .set_mode(d.value)?,
            "swapBattery" => {
                let engine = self.incidents.as_mut().ok_or("Éclairage indisponible.")?;
                let battery = self.battery.as_mut().ok_or("Frontale absente.")?;
                let pause = battery.swap(engine, race_point(s), false)?;
                self.history
                    .pause(s, pause, engine.active_id(Incident::Headlamp).unwrap());
            }
            "lamp" if self.battery.as_ref().is_some_and(|b| !b.available()) => {
                return Err("Frontale déchargée ou remplacement en cours.");
            }
            "pace" => self.history.pace(s, d.value, false),
            "refill" if self.aid.is_none() => self.refill = d.value != 0,
            "cup" if self.aid.is_none() => self.cup = d.value != 0,
            "rest" if self.aid.is_none() => self.rest = d.value != 0,
            "banana"
                if self.aid.is_none()
                    && self.entry.route.as_deref().unwrap_or("aneto") == "aneto" =>
            {
                self.banana = d.value != 0
            }
            "refill" | "cup" | "rest" | "banana" => return Err("Ravitaillement déjà passé."),
            "drink" => {
                s.drink_sip()?;
            }
            "portion" => {
                s.eat_by_hand(d.value as usize)?;
            }
            "eat" => {
                s.eat_by_hand(0)?;
            }
            "bar" => {
                s.eat_by_hand(1)?;
            }
            "puree" => {
                s.eat_by_hand(2)?;
            }
            "lamp" if self.entry.plan.lamp => {
                self.lamp = !self.lamp;
                self.lamp_changes.push((s.clock_s, self.lamp));
            }
            "jacket" | "fleece" | "gloves" | "insulated" => {
                let slot = match d.action.as_str() {
                    "jacket" => 0,
                    "fleece" => 1,
                    "insulated" => 3,
                    _ => 2,
                };
                let i = self
                    .entry
                    .plan
                    .layer(slot)
                    .ok_or("Vêtement absent du sac.")?;
                s.layer_by_hand(i)?;
                self.pending_layers[slot] = None;
                if slot == 0 {
                    self.history.jacket = None;
                }
            }
            "poles" if self.entry.plan.poles => {
                let out = s.rt.gear.as_ref().is_some_and(|g| g.equip.batons);
                s.planned_poles = Some(!s.planned_poles.unwrap_or(out));
            }
            _ => return Err("Action indisponible."),
        }
        match d.action.as_str() {
            "lampMode" => self.history.log(
                race_point(&self.run),
                json!({"kind":"lampMode", "value":d.value}),
            ),
            "refill" | "cup" | "rest" | "banana" => self.history.log(
                race_point(&self.run),
                json!({"kind":"aidPlan","action":d.action, "on":d.value!=0}),
            ),
            _ => {}
        }
        Ok(())
    }
    // A draft never enters the live cache. Count requested light rather than
    // available light so a flat battery cannot hide its own shortfall.
    fn forecast(mut self) -> Value {
        self.entry.plan.cramp_policy = None;
        self.entry.plan.injury_policy = None;
        self.advance(self.limit);
        if !self.run.arrived {
            if let Some(reason) = self.run.rt.resilience.retired {
                return json!({"status":"withdrawn", "withdrawal":reason.label()});
            }
            let status = if self.run.gear_stop.is_some() {
                "blocked"
            } else if self.run.clock_s >= self.limit {
                "limit"
            } else {
                "incomplete"
            };
            return json!({"status":status});
        }
        let seconds = self.run.clock_s;
        let night_in = |start: u32, end: u32| -> u32 {
            self.entry
                .dark
                .iter()
                .map(|&[a, b]| b.min(end).saturating_sub(a.max(start)))
                .sum()
        };
        let night = night_in(0, seconds);
        let mut unplanned = night;
        let mut day_lit = 0;
        // The switch starts off. follow_plan records only transitions, even
        // when several markers are crossed during the same step.
        for pair in self.lamp_changes.chunks(2) {
            let start = pair[0].0;
            let end = pair.get(1).map_or(seconds, |switch| switch.0);
            let covered = night_in(start, end);
            unplanned -= covered;
            day_lit += end - start - covered;
        }
        json!({"status":"finished", "seconds":seconds, "night":night,
            "unplanned":unplanned, "dayLit":day_lit,
            "metrics":self.run.metrics(Some(&self.history.impact), self.battery.as_ref())})
    }

    fn query(&mut self, req: Request) -> Value {
        for d in req.commands.into_iter().skip(self.commands.len()) {
            self.advance(d.at);
            // The cache already contains the accepted prefix. Report the first
            // rejected command in the full journal and never emit partial state.
            if let Err(error) = self.decide(&d) {
                return json!({"error": error, "errorIndex": self.commands.len()});
            }
            self.commands.push(d);
        }
        self.advance(req.elapsed);
        let s = &self.run;
        let h = s.rt.hydration.as_ref().unwrap();
        let fuel = &s.rt.fuel;
        let last = s.samples.last();
        let status = if s.arrived {
            "finished"
        } else if s.partial || s.clock_s >= self.limit {
            "out"
        } else {
            "running"
        };
        // Public replay samples contain distance only. Never copy vitals.
        let trace = &self.trace;
        let altitude = last.map_or_else(|| s.route.as_ref().unwrap().pts[0].h, |p| p.h);
        // The event log tracks time series only. A fixed scenario still
        // changes temperature with altitude and must reach the race display.
        let conditions = if self.entry.evolving {
            s.meteo.conditions
        } else {
            s.setup.weather.at(s.clock_s as f64, altitude)
        };
        let weather = conditions.map(|w| json!({"temp":w.t_c.round(),"wind":(w.wind_mps*3.6).round(),"rain":w.precipitating}));
        let mut result = json!({"mixedMl":(fuel.mix_left_l()*1000.).round(),"blocked":s.gear_stop.map(|b|b.detail(s.rt.gear.as_ref())),"trace":trace,"weather":weather,
            "bpm":last.map_or(0.,|p|p.hr.round()),"zone":last.map_or(0,|p|p.zone),
            "reserve":(100.*s.rt.state.souffle).round(),
            "deficit":(h.deficit()*1000.).round()/10.,
            "nextEvent":self.next_event,"missed":self.missed,"plannedPoles":s.planned_poles,
            "poles":s.rt.gear.as_ref().is_some_and(|g|g.equip.batons),
            "status":status,"time":s.clock_s,"m":s.cursor_d.floor() as u32,
            "summit":self.summit,"aid":self.aid,"stop":self.stop,"refill":self.refill,
            "pace":s.rt.control.intensity,"sips":h.remaining_sips(&s.rt.engine.params.hydratation),"water":(h.water_left_l()*1000.).round(),
            "drunk":(h.drunk_l*1000.).round(),"food":fuel.stock.iter().map(|a| a.left).sum::<u32>(),
            "eaten":fuel.eaten_g,"energy":(last.map_or(1.,|p|p.glycogen_frac)*100.).round(),
            "alt":altitude.round(),"speed":last.map_or(0.,|p|(p.speed_mps*36.).round()/10.),
            "wearing":self.entry.plan.worn(s,0), "fleece":self.entry.plan.worn(s,1), "gloves":self.entry.plan.worn(s,2),
            "lamp":self.lit(),"dark":self.dark(),
            "cup":self.cup, "banana":self.banana, "rest":self.rest,
            "insulated":self.entry.plan.worn(s,3),
            "standing":s.rt.standing_still(), "error":null});
        result["vitals"] = self.readings.snapshot(s);
        if status != "running" {
            if let Some(last) = reading(s) {
                // Keep both endpoints and bound the private payload even for multi-day races.
                let n = self.measurements.len();
                let mut points: Vec<_> = self
                    .measurements
                    .iter()
                    .step_by(n.div_ceil(499).max(1))
                    .filter(|row| row.0[1] < last.0[1])
                    .collect();
                points.push(&last);
                result["measurements"] = json!(points);
            }
        }
        if let Some(reason) = s.rt.resilience.retired.filter(|_| !s.arrived) {
            result["withdrawal"] = json!(reason.label());
            result["speed"] = json!(0);
        } else if s.rt.resilience.recovery_s > 0. {
            result["recoveryS"] = json!(s.rt.resilience.recovery_s.ceil());
        } else if s.rt.resilience.walking {
            result["forcedWalk"] = json!(true);
        }
        if let Some(engine) = &mut self.incidents {
            if status != "running" {
                engine.finish(race_point(s));
            }
            result["raceEvents"] = json!(engine.journal());
        }
        if let Some((limit, episode, _)) = self.pace_limit() {
            result["paceCap"] = json!(limit);
            result["paceCapEpisode"] = json!(episode);
        }
        if status == "running" {
            if let Some(id) = self.history.stop_episode(s.clock_s) {
                result["stopEpisode"] = json!(id);
            }
        }
        if let Some(battery) = &self.battery {
            result["headlamp"] = battery.state();
        }
        if self.entry.plan.kit.is_some() {
            result["portions"] = json!(fuel.stock.iter().map(|a| a.left).collect::<Vec<_>>());
        } else {
            for (key, stock) in ["gels", "bars", "purees"].iter().zip(&fuel.stock) {
                result[*key] = json!(stock.left);
            }
        }
        if status == "finished" {
            result["metrics"] = json!(s.metrics(Some(&self.history.impact), self.battery.as_ref()));
        }
        result["impact"] = json!(self.history.impact);
        result["feed"] = Value::Array(self.actions());
        result
    }

    // Missed markers have separate entries. Never show a queued gear
    // sequence before the corresponding action actually starts.
    fn actions(&self) -> Vec<Value> {
        use pyren3d_terrain::{physio::materiel::Equip, sortie::sim::EventKind};
        let ml = |l: f64| (l * 1000.).round() as u32;
        let equipment = |at: u32, name: &str, on: bool| json!({"kind":"equipment", "at":at, "name":name, "on":on});
        let mut actions = Vec::new();
        let mut gear = Equip::default();
        // Source indices are stable even if a command arrives in the same
        // second as a scheduled action, or a queued gesture becomes visible.
        for (index, event) in self.run.events.iter().enumerate() {
            let at = event.t_s;
            if at > self.run.clock_s {
                continue;
            }
            let mut action = match &event.kind {
                EventKind::Drink { l, .. } => json!({"kind":"drink", "at":at, "ml":ml(*l)}),
                EventKind::Eat { item, name, g, .. } => {
                    let dilution = self.run.rt.fuel.stock[*item].portion.dilution_l;
                    if dilution > 0. {
                        json!({"kind":"mix", "at":at, "name":name, "ml":ml(dilution)})
                    } else {
                        json!({"kind":"eat", "at":at, "name":name, "carbsG":g})
                    }
                }
                EventKind::LowReserves => json!({"kind":"reserves","at":at}),
                EventKind::Dehydrated => json!({"kind":"dehydrated","at":at}),
                EventKind::Cold => json!({"kind":"cold","at":at}),
                EventKind::SouffleEmptied => json!({"kind":"breath","at":at}),
                EventKind::Freeze => json!({"kind":"freeze","at":at}),
                EventKind::Digestion { g } => json!({"kind":"gut","at":at,"grams":g.round()}),
                EventKind::Layer { name, worn, .. } => equipment(at, name, *worn),
                EventKind::Gesture { gesture, .. } => {
                    // Switching between poles and ice axe can change both at once.
                    let old = gear;
                    gesture.apply(&mut gear);
                    for (name, before, on) in [
                        ("Crampons", old.crampons, gear.crampons),
                        ("Piolet", old.piolet, gear.piolet),
                        ("Bâtons", old.batons, gear.batons),
                    ] {
                        if before != on {
                            let mut change = equipment(at, name, on);
                            change["id"] = json!(format!("{index}:{name}"));
                            actions.push(change);
                        }
                    }
                    continue;
                }
                _ => continue,
            };
            action["id"] = json!(index);
            actions.push(action);
        }
        // The race worker handles the lamp and station food outside Sortie.
        for (index, &(at, on)) in self.lamp_changes.iter().enumerate() {
            let mut change = equipment(at, "Frontale", on);
            change["id"] = json!(format!("lamp:{index}"));
            actions.push(change);
        }
        if let Some(at) = self.banana_at {
            actions
                .push(json!({"id":"banana", "kind":"eat", "at":at, "name":"Banane", "carbsG":20}));
        }
        self.history.append_to(&mut actions);
        actions
    }
}

struct CachedRunner {
    profile_key: Option<String>,
    runner: Runner,
}

#[derive(Default)]
struct Cache<const CAPACITY: usize> {
    runners: HashMap<String, CachedRunner>,
    eviction: RandomState,
}
impl<const CAPACITY: usize> Cache<CAPACITY> {
    fn answer(&mut self, route: &RouteProfile, mut req: Request) -> Value {
        let cached = self
            .runners
            .remove(&req.entry.id)
            .filter(|entry| entry.profile_key == req.profile_key)
            .map(|entry| entry.runner)
            .filter(|r| r.can_continue(&req));
        // A warm process only needs the clock of the available checkpoint.
        // Ask for its body before applying any command if the cache cannot help.
        if req.checkpoint_at > 0
            && req.checkpoint_at <= req.elapsed
            && cached
                .as_ref()
                .is_none_or(|r| r.run.clock_s < req.checkpoint_at)
        {
            return json!({"needsCheckpoint": true});
        }
        let warm = cached.is_some();
        let mut resumed_at = None;
        let mut runner = cached
            .map(|mut runner| {
                runner.run.route = Some(route.clone());
                runner
            })
            .or_else(|| {
                let runner = Runner::restore(route, &req)?;
                resumed_at = Some(runner.run.clock_s);
                Some(runner)
            })
            .unwrap_or_else(|| Runner::new(route, req.entry.clone()));
        let save = req.save_checkpoint || (req.checkpoint.is_some() && resumed_at.is_none());
        let profile_key = req.profile_key.take();
        // This optional response metadata never enters the runner or checkpoint.
        let work = req.report_work.then(|| {
            let source = if warm {
                "memory"
            } else if resumed_at.is_some() {
                "checkpoint"
            } else if req.checkpoint.is_some() {
                "fallback"
            } else {
                "start"
            };
            (source, runner.run.clock_s)
        });
        let mut result = runner.query(req);
        if let Some((source, from)) = work {
            result["workerStats"] =
                json!({"source":source, "steps":runner.run.clock_s.saturating_sub(from)});
        }
        if let Some(at) = resumed_at {
            result["resumedAt"] = json!(at);
        }
        if result["status"] != "running" {
            return result;
        }
        if save {
            if let Some(checkpoint) = runner.checkpoint() {
                result["checkpoint"] = checkpoint;
            }
        }
        if self.runners.len() >= CAPACITY {
            // Polling visits rooms in a cycle. FIFO evicts the very next
            // runner on every miss once the working set exceeds capacity.
            // Randomise only eviction, never the deterministic replay.
            let slot = self.eviction.hash_one(&runner.entry.id) as usize % CAPACITY;
            let victim = self.runners.keys().nth(slot).unwrap().clone();
            self.runners.remove(&victim);
            if work.is_some() {
                result["workerStats"]["evicted"] = json!(true);
            }
        }
        // The profile LRU must be able to free its last Arc even while
        // hundreds of runners remain warm.
        runner.run.route = None;
        self.runners.insert(
            runner.entry.id.clone(),
            CachedRunner {
                profile_key,
                runner,
            },
        );
        result
    }
}

#[derive(Default)]
struct Worker {
    profiles: profiles::Profiles,
    runners: Cache<1024>,
}

impl Worker {
    fn answer(&mut self, mut req: Request) -> Option<Value> {
        let report_profiles = req.profile_key.is_some() && req.profile.is_some();
        let route = self.profiles.select(&mut req)?;
        let mut result = if req.briefing {
            briefing(&route, &req.entry)
        } else if req.forecast {
            Runner::new(&route, req.entry).forecast()
        } else {
            self.runners.answer(&route, req)
        };
        // Include cache changes even on a rejected command or a checkpoint probe.
        if report_profiles {
            result["retainedProfiles"] = json!(self.profiles.keys());
        }
        result["workerVersion"] = json!(180);
        Some(result)
    }
}

fn main() {
    let mut worker = Worker::default();
    for line in io::stdin().lock().lines().map_while(Result::ok) {
        let result = serde_json::from_str::<Request>(&line)
            .ok()
            .and_then(|req| worker.answer(req));
        println!("{}", result.unwrap_or(Value::Null));
    }
}

#[cfg(test)]
fn test_route() -> RouteProfile {
    use pyren3d_terrain::{physio::params::Params, sortie::route::RouteInput};
    RouteProfile::build(
        &Params::v1().sortie,
        &RouteInput {
            name: None,
            parts: &[vec![[0., 0.], [500., 0.]]],
            ground: &|_, _| Some(1800.),
            tech: &|_, _, _| (Some(Difficulty::T1), Surface::Normal),
            water: &[],
            potable: &[],
            water_radius_m: 15.,
            is_loop: false,
        },
    )
}

#[cfg(test)]
fn test_request(id: &str, elapsed: u32) -> Request {
    serde_json::from_value(json!({
        "entry": {"id":id, "plan":{"flasks":1, "gels":0, "climb":60, "descent":60,
            "refill":false, "poles":false, "jacket":false}},
        "elapsed":elapsed, "commands":[]
    }))
    .unwrap()
}

#[test]
fn replay_rejects_late_refill_even_when_a_valid_pace_follows() {
    let route = test_route();
    let mut req = test_request("a", 45);
    req.entry.aid = Some(1);
    req.commands = serde_json::from_value(json!([
        {"at":20, "action":"refill", "value":1},
        {"at":30, "action":"pace", "value":58}
    ]))
    .unwrap();
    let mut cache = Cache::<2>::default();
    let rejected = cache.answer(&route, req);
    assert_eq!(rejected["error"], "Ravitaillement déjà passé.");
    assert_eq!(rejected["errorIndex"], 0);
    assert!(rejected.get("status").is_none());
    assert!(cache.runners.is_empty());
}

#[test]
fn warm_replay_reports_the_absolute_index_and_discards_rejected_state() {
    let route = test_route();
    let request = |elapsed| {
        let mut req = test_request("a", elapsed);
        req.entry.aid = Some(1);
        req.commands =
            serde_json::from_value(json!([{"at":2, "action":"pace", "value":58}])).unwrap();
        req
    };
    let mut cache = Cache::<2>::default();
    assert_eq!(cache.answer(&route, request(10))["pace"], 58);
    assert_eq!(cache.runners["a"].runner.commands.len(), 1);
    let mut req = request(25);
    req.commands
        .push(serde_json::from_value(json!({"at":20, "action":"refill", "value":1})).unwrap());
    let rejected = cache.answer(&route, req);
    assert_eq!(rejected["error"], "Ravitaillement déjà passé.");
    assert_eq!(rejected["errorIndex"], 1);
    assert!(cache.runners.is_empty());
    assert_eq!(
        cache.answer(&route, request(30)),
        Cache::<2>::default().answer(&route, request(30))
    );
}

#[test]
fn warm_runners_release_profiles_between_requests() {
    let route = test_route();
    let mut cache = Cache::<2>::default();
    for at in [30, 60] {
        let expected = Cache::<2>::default().answer(&route, test_request("a", at));
        assert_eq!(cache.answer(&route, test_request("a", at)), expected);
        assert_eq!(std::sync::Arc::strong_count(&route.pts), 1);
    }
}

#[test]
fn cache_eviction_and_rewind_match_cold_replay() {
    let route = test_route();
    let mut cache = Cache::<2>::default();
    for elapsed in [10, 20, 60, 85, 5] {
        for id in ["a", "b", "c"] {
            let result = cache.answer(&route, test_request(id, elapsed));
            assert_eq!(
                result,
                Cache::<2>::default().answer(&route, test_request(id, elapsed))
            );
            assert!(cache.runners.contains_key(id));
        }
        assert_eq!(cache.runners.len(), 2);
    }
}

#[test]
fn every_catalogue_choice_reaches_the_race_engine() {
    let cat = catalogue();
    assert_eq!(cat.ignored, 0);
    for a in &cat.articles {
        let layer = a.vetement.as_ref().map(|v| v.couche.as_str());
        let plan:Plan=serde_json::from_value(json!({
            "kit":[{"id":a.id,"qty":1}], "flasks":1,"gels":0, "climb":60, "descent":60,
            "refill":false,"poles":false, "jacket":layer==Some("externe"),"fleece":layer==Some("intermediaire"),
            "insulated":layer==Some("isolante")
        })).unwrap();
        let mut gear = MaterielSac::default();
        let bag = plan.bag(&mut gear);
        if let Some(food) = a.to_article(&cat.revision) {
            assert_eq!(bag.articles, vec![food]);
        } else if let Some(bottle) = a.to_contenant(&cat.revision) {
            assert_eq!(bag.contenants, vec![bottle]);
        } else if let Some((item, row)) = a.to_item_sac(&cat.revision) {
            assert_eq!(gear.get(item), &row);
        } else {
            let mut garment = a.to_couche(&cat.revision).unwrap();
            garment.portee_au_depart = layer == Some("base");
            assert_eq!(
                bag.vetements[if garment.portee_au_depart { 0 } else { 2 }],
                garment
            );
        }
    }
}

#[test]
fn cold_worker_requests_the_saved_point_before_advancing() {
    let route = test_route();
    let request = |elapsed, at, save| {
        serde_json::from_value(json!({
            "entry":{"id":"a","plan":{"flasks":1,"gels":1,"climb":60,"descent":60,
                "refill":false,"poles":false,"jacket":false}},
            "elapsed": elapsed, "commands":[{"at":5, "action":"pace","value":61}],
            "checkpointAt":at, "saveCheckpoint": save,
        }))
        .unwrap()
    };
    let mut warm = Cache::<2>::default();
    let first = warm.answer(&route, request(45, 0, true));
    assert_eq!(first["checkpoint"]["revision"], 1);
    let mut cold = Cache::<2>::default();
    assert_eq!(
        cold.answer(&route, request(60, 45, false)),
        json!({"needsCheckpoint":true})
    );
    assert!(cold.runners.is_empty());
    let saved = first["checkpoint"].clone();
    let mut resume = request(60, 0, false);
    resume.checkpoint = Some(saved.clone());
    let mut resumed = cold.answer(&route, resume);
    assert_eq!(
        resumed.as_object_mut().unwrap().remove("resumedAt"),
        Some(json!(45))
    );
    assert_eq!(resumed, warm.answer(&route, request(60, 45, false)));
    assert_eq!(
        resumed,
        Cache::<2>::default().answer(&route, request(60, 0, false))
    );
    for (field, invalid) in [
        ("at", json!(44)),
        ("revision", json!(0)),
        ("data", json!("broken")),
        ("version", json!(1)),
    ] {
        let mut req = request(60, 0, false);
        let mut damaged = saved.clone();
        damaged[field] = invalid;
        req.checkpoint = Some(damaged);
        assert!(Runner::restore(&route, &req).is_none());
    }
    let mut changed = request(60, 0, false);
    changed.checkpoint = Some(saved.clone());
    changed.entry.plan.climb += 1;
    assert!(Runner::restore(&route, &changed).is_none());
    let mut rewind = request(44, 0, false);
    rewind.checkpoint = Some(saved.clone());
    assert!(Runner::restore(&route, &rewind).is_none());
    let mut earlier = request(60, 0, false);
    earlier.checkpoint = Some(saved);
    earlier
        .commands
        .push(serde_json::from_value(json!({"at":42,"action":"pace","value":70})).unwrap());
    assert!(Runner::restore(&route, &earlier).is_none());
}

#[test]
fn work_report_only_counts_actual_steps_and_does_not_change_results() {
    let route = test_route();
    let mut cache = Cache::<1>::default();
    let plain = Cache::<1>::default().answer(&route, test_request("a", 30));
    assert!(plain.get("workerStats").is_none());
    let mut request = test_request("a", 30);
    request.report_work = true;
    request.save_checkpoint = true;
    let mut first = cache.answer(&route, request);
    let point = first.as_object_mut().unwrap().remove("checkpoint").unwrap();
    let stats = first
        .as_object_mut()
        .unwrap()
        .remove("workerStats")
        .unwrap();
    assert_eq!(stats, json!({"source":"start", "steps":30}));
    assert_eq!(first, plain);
    let mut next = test_request("a", 40);
    next.report_work = true;
    assert_eq!(
        cache.answer(&route, next)["workerStats"],
        json!({"source":"memory","steps":10})
    );
    let mut other = test_request("b", 20);
    other.report_work = true;
    assert_eq!(cache.answer(&route, other)["workerStats"]["evicted"], true);
    for (saved, source, steps) in [(point, "checkpoint", 15), (json!({}), "fallback", 45)] {
        let mut req = test_request("a", 45);
        req.report_work = true;
        req.checkpoint = Some(saved);
        let mut result = Cache::<1>::default().answer(&route, req);
        let stat = result
            .as_object_mut()
            .unwrap()
            .remove("workerStats")
            .unwrap();
        assert_eq!(stat, json!({"source":source,"steps":steps}));
        result.as_object_mut().unwrap().remove("resumedAt");
        result.as_object_mut().unwrap().remove("checkpoint");
        assert_eq!(
            result,
            Cache::<1>::default().answer(&route, test_request("a", 45))
        );
    }
}
