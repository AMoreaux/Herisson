//! Race-day replay. Geometry, weather and optional hypothetical kits, never measured splits.
use pyren3d_terrain::{
    catalogue::bundled,
    physio::{
        materiel::{GearRun, MaterielSac},
        model::{Conditions, Engine},
        params::Params,
        profile::Profile,
        sac::CarbKind,
        session::{Realiste, StepInput},
        thermique::{Couche, Thermal, ThermalWeather},
    },
    weather::{
        conditions_evolving, openmeteo::HourRow, physio_modifiers, GroundState, MeteoParams,
        SeriesOrigin, Source, WeatherSeries,
    },
};
use serde::Deserialize;
use serde_json::json;
use std::collections::BTreeMap;

#[derive(Deserialize)]
struct Cell {
    elevation: f64,
    hours: Vec<[f64; 7]>,
}

#[derive(Deserialize)]
struct Day {
    start: i64,
    #[serde(default)]
    offset_s: i64,
    local_hour: Option<f64>,
    #[serde(default)]
    unknown_bearing: bool,
    cells: Vec<Cell>,
}

impl Day {
    fn series(&self) -> Vec<WeatherSeries> {
        self.cells
            .iter()
            .map(|cell| {
                let mut rows = Vec::with_capacity(cell.hours.len());
                for (i, &values) in cell.hours.iter().enumerate() {
                    let [t_c, rh_pct, precip_mm, wind_kmh, wind_dir_deg, snowfall_cm, cloud_pct] =
                        values;
                    rows.push(HourRow {
                        time_s: self.start - self.offset_s + (i as i64 - 12) * 3600,
                        t_c,
                        rh_pct,
                        precip_mm,
                        wind_kmh,
                        wind_dir_deg,
                        snowfall_cm,
                        cloud_pct,
                        rain_mm: (precip_mm - snowfall_cm / 0.7).max(0.),
                        gust_kmh: wind_kmh,
                        code: 0,
                        visibility_m: None,
                    });
                }
                WeatherSeries::from_rows(SeriesOrigin::Live { issued_ms: 0. }, cell.elevation, rows)
            })
            .collect()
    }
}

// Centimetres along GPX, decimetres above sea level, bearing in tenths of a degree, ERA5 cell.
#[derive(Deserialize)]
struct Course {
    samples: Vec<(u32, i32, i16, usize)>,
    stops: Vec<(usize, String)>,
}
impl Course {
    fn elevation(&self, cm: u32) -> f64 {
        let k = self.samples.partition_point(|p| p.0 <= cm);
        let a = self.samples[k.saturating_sub(1)];
        let Some(b) = self.samples.get(k) else {
            return a.1 as f64 / 10.;
        };
        (a.1 as f64 + (b.1 - a.1) as f64 * (cm - a.0) as f64 / (b.0 - a.0) as f64) / 10.
    }
}

fn runner(vo2: u8) -> Realiste {
    let p: Profile =
        serde_json::from_value(json!({"mass_kg":70,"vo2max":vo2,"hr_max":190,"hr_rest":50}))
            .unwrap();
    let mut r = Realiste::new(Engine::new(p.athlete(Params::v1())));
    r.profile = Some(p);
    r.control.set_intensity(48);
    let kit: Couche = serde_json::from_value(
        json!({"nom":"Tenue","type":"maillot_long","masse_g":400,"clo":0.26}),
    )
    .unwrap();
    let mut t = Thermal::new(1.85);
    t.load(&r.engine.params.vetements, &[kit]);
    r.thermal = Some(t);
    r
}

#[derive(Deserialize)]
struct Kit {
    products: Vec<String>,
    contents_kg: f64,
}

impl Kit {
    fn gear(&self) -> GearRun {
        let catalog = bundled();
        let mut bag = MaterielSac::default();
        for id in &self.products {
            let (item, row) = catalog
                .get(id)
                .unwrap()
                .to_item_sac(&catalog.revision)
                .unwrap();
            assert!(!bag.get(item).emporte);
            *bag.get_mut(item) = row;
        }
        GearRun::new(bag)
    }
}

fn replay(
    course: &Course,
    day: &Day,
    vo2: u8,
    stops: &[u32],
    kit: Option<&Kit>,
    plan: Option<&Plan>,
    local_hour: f64,
) -> serde_json::Value {
    let mut r = runner(vo2);
    r.sleep = pyren3d_terrain::physio::sleep::Sleep::starting_at(local_hour);
    let supply = plan.and_then(|p| p.supply);
    let mut next_drink = 900.;
    if let Some(policy) = supply {
        use pyren3d_terrain::physio::hydratation::{Contenant, Hydration, SweatProfile};
        let mut sweat = SweatProfile::of(r.engine.params, r.profile.as_ref(), &r.engine.zones);
        // Population scenarios only. Keep the unmeasured-profile heat response.
        sweat.rate_l_h *= policy.sweat_scale.unwrap_or(1.);
        let mut h = Hydration::new(sweat, 70.);
        h.load(&[Contenant {
            nom: "Flasque".into(),
            contenance_l: 0.5,
            quantite: 4,
            masse_vide_g: Some(30.),
            plein_au_depart: true,
            filtre: false,
            copie: Default::default(),
        }]);
        r.hydration = Some(h);
    }
    let mut onset = None;
    let mut recovered = None;
    let mut total_kj = 0.;
    let mut first_tenth_s = None;
    let mut first_third_s = None;
    let mut last_third_s = None;
    let mut spent_s = 0.;
    if let Some(plan) = plan {
        let profile = r.profile.as_mut().unwrap();
        profile.aptitudes.endurance = plan.endurance;
        profile.initial_fatigue = plan.initial_fatigue.unwrap_or(0);
        profile.aptitudes.recovery = plan.recovery.unwrap_or(50);
        if let Some(days) = &plan.downhill {
            profile.downhill = pyren3d_terrain::physio::downhill::Downhill::from_days(days, 0)
                .expect("invalid downhill history");
        }
    }
    r.gear = kit.map(Kit::gear);
    let series = day.series();
    let p = MeteoParams::v1();
    let mut ground = GroundState::default();
    let mut last_cell = None;
    let (mut t, mut feed, mut pause) = (0_f64, 1200., 0.);
    let (mut lo, mut hi, mut rain, mut wind) = (100_f64, -100_f64, 0., 0.);
    let mut breaks = vec![];
    let mut times = vec![];
    let mut hourly = vec![];
    let end = course.samples.last().unwrap().0;
    for (i, pair) in course.samples.windows(2).enumerate() {
        let (start, z, bearing, cell) = pair[0];
        let length = (pair[1].0 - start) as f64 / 100.;
        let left = start.saturating_sub(2500);
        let right = end.min(start + 2500);
        let slope =
            (course.elevation(right) - course.elevation(left)) * 100. / (right - left) as f64;
        let mut x = 0.;
        while x < length - 1e-8 {
            let time = day.start as f64 + t;
            let ws = &series[cell];
            assert!(time <= ws.span().1, "missing weather at {time}");
            let altitude = z as f64 / 10. + (pair[1].1 - z) as f64 / 10. * x / length;
            if last_cell != Some(cell) {
                ground = GroundState::spin_up(p, ws, time, None, altitude);
                last_cell = Some(cell);
            }
            let sample = ws.sample(&p.evolution, time, None);
            let wx = conditions_evolving(
                p,
                &sample,
                Source::Cached {
                    fetched_at_ms: 0.,
                    age_s: 0.,
                    other_cell: false,
                },
                altitude,
                &ground,
            );
            if t >= hourly.len() as f64 * 3600. {
                hourly.push([
                    t,
                    start as f64 / 100. + x,
                    altitude,
                    wx.t_c,
                    wx.rh_pct,
                    wx.precip_mm_h,
                    wx.wind_kmh(),
                    wx.wind_dir_deg,
                ]);
            }
            r.mods = physio_modifiers(Default::default(), Some(&wx));
            if let Some(kit) = kit {
                r.mods.carried_kg += kit.contents_kg;
                let gear = r.gear.as_mut().unwrap();
                // Fixed policy across editions. Ignore transition times to isolate
                // the physiological effect and keep poles packed on easier grades.
                gear.equip.batons = gear.sac.batons.emporte && slope.abs() >= 0.12;
            }
            // Station profiles without tracks have no known wind alignment.
            r.mods.wind_alignment =
                (!day.unknown_bearing).then(|| wx.wind_alignment(bearing as f64 / 10.));
            r.thermal.as_mut().unwrap().weather = Some(ThermalWeather::of(&wx));
            if let Some(h) = r.hydration.as_mut() {
                h.apparent_c = Some(wx.apparent_c);
                if t >= next_drink {
                    let sip = r.engine.params.hydratation.gorgee_ml / 1000.;
                    let mut budget = r.nutrition.drink_budget(h);
                    while budget + 1e-12 >= sip {
                        match r.drink() {
                            Ok(l) if l > 0. => budget -= l,
                            _ => break,
                        }
                    }
                    next_drink += 900.;
                }
            }
            if t >= feed
                && !r.sleep.sleeping()
                && supply.is_none_or(|s| (start as f64 + x * 100.) < s.until * end as f64)
            {
                r.fuel.eat_grams(
                    &r.engine.params.alimentation,
                    supply.map_or(20., |s| s.carbs_g_h / 3.),
                    CarbKind::GlucoseFructose,
                );
                feed += 1200.;
            }
            let at = Conditions {
                slope,
                altitude_m: altitude,
                m_tech: 1.15 + p.grip.wet_extra * wx.ground_h,
                moving: pause <= 0. && !r.standing_still(),
            };
            let control = r.control;
            let covered = start as f64 / 100. + x;
            let progress = covered / (end as f64 / 100.);
            if let Some(plan) = plan {
                let level = if let Some(opening) = plan.opening {
                    // Prescribe the rush up to a known checkpoint, never by
                    // a recorded time. Same target and nutrition thereafter.
                    if times.is_empty() {
                        opening
                    } else {
                        let (start_s, _, _) =
                            *onset.get_or_insert((t, r.resilience.damage, r.resilience.gut_drag));
                        if t - start_s >= 1800. {
                            recovered.get_or_insert((
                                r.resilience.damage,
                                r.resilience.gut_drag,
                                r.fuel.absorbed_g,
                            ));
                        }
                        48
                    }
                } else {
                    supply.map_or_else(|| plan.strategy.target(progress, slope), |s| s.effort)
                };
                r.control.set_intensity(level);
                r.pace_step(end as f64 / 100., covered, at);
                if progress >= 0.1 {
                    first_tenth_s.get_or_insert(t);
                }
                if progress >= 1. / 3. {
                    first_third_s.get_or_insert(t);
                }
                if progress >= 2. / 3. {
                    last_third_s.get_or_insert(t);
                }
            }
            let speed = r.speed(r.effort(false).0, at);
            let dt = if at.moving {
                assert!(speed.is_finite() && speed > 0.);
                1_f64.min((length - x) / speed)
            } else if pause > 0. {
                1_f64.min(pause)
            } else {
                1.
            };
            if at.moving && r.state.souffle < 0.1 {
                spent_s += dt;
            }
            let moved_m = dt * speed;
            x += moved_m;
            pause = (pause - dt).max(0.);
            ground.advance(&p.evolution, time, dt, wx.t_c, wx.precip_mm_h);
            let step = r.step(StepInput {
                at,
                boost: false,
                dt,
                moved_m,
                pos: [start as f64 / 100. + x, 0., altitude],
            });
            total_kj += step.readout.power_w * dt / 1000.;
            r.control = control;
            t += dt;
            if let Some(cause) = r
                .resilience
                .retired
                .filter(|_| covered + moved_m < end as f64 / 100. - 1e-8)
            {
                assert!(supply.is_some(), "unplanned withdrawal at {t} s, {cause:?}");
                return json!({"times":times, "metres":covered + moved_m, "cause":cause.label(), "time":t, "stops":r.resilience.stops,"maxdry":r.hydration.as_ref().unwrap().max_deficit});
            }
            lo = lo.min(wx.t_c);
            hi = hi.max(wx.t_c);
            rain += wx.precip_mm_h * dt / 3600.;
            wind += wx.wind_kmh() * dt;
        }
        if course.stops[times.len()].0 == i + 1 {
            let previous = times
                .len()
                .checked_sub(1)
                .map_or(0, |j| course.samples[course.stops[j].0].0);
            pause = if let Some(plan) = plan {
                assert!(stops.is_empty());
                r.planned_stop_s(
                    end as f64 / 100.,
                    pair[1].0 as f64 / 100.,
                    (pair[1].0 - previous) as f64 / 100.,
                    0.,
                    plan.major.contains(&times.len()),
                )
            } else {
                stops.get(times.len()).copied().unwrap_or_default() as f64
            };
            if plan.is_some_and(|p| p.major.contains(&times.len()) && !p.no_naps)
                && r.sleep.proposed_s(t, (end - pair[1].0) as f64 / 100.) > 0.
            {
                let nap = r.sleep.begin(t);
                // Reserve ten minutes for non-sleep services at a major aid station.
                pause = pause.max(600. + nap);
            }
            if supply.is_some() && pair[1].0 < end {
                if let Ok(refill) = r.refill() {
                    pause = pause.max(refill);
                }
            }
            breaks.push(pause as u32);
            times.push(t.round() as u32);
        }
    }
    assert_eq!(times.len(), course.stops.len());
    let state = r.state;
    let g = &r.engine.params.glycogen;
    let accounted =
        state.fat_used_g * g.fat_energy_kj_per_g + state.carbs_used_g * g.carb_energy_kj_per_g;
    let stores = r.engine.athlete.glycogen0_g - state.glycogen_g;
    assert!((accounted - total_kj).abs() < 1e-5);
    assert!((state.carbs_used_g - stores - state.dietary.oxidized_g).abs() < 1e-6);
    assert!(state.dietary.oxidized_g <= r.fuel.absorbed_g + 1e-6);
    if plan.is_some_and(|p| p.downhill.is_some()) {
        return json!({"times":times, "time":t, "loss":r.state.descent_m,"ecc":r.state.ecc_m,
            "damage":r.resilience.damage,"late":last_third_s.map(|start| t-start)});
    }
    if let Some(level) = plan.and_then(|p| p.opening) {
        return json!({"times":times, "level":level, "switch":onset, "after":recovered,
                      "damage":r.resilience.damage,"late":last_third_s.map(|start| t - start)});
    }
    if supply.is_some() {
        return json!({"times":times, "metres":end as f64/100., "cause":null, "time":t, "stops":r.resilience.stops, "maxdry":r.hydration.as_ref().unwrap().max_deficit});
    }
    if plan.is_some() {
        return json!({
            "opening_s": first_tenth_s, "first_s": first_third_s,
            "late_s": last_third_s.map(|start| t - start), "spent_s": spent_s,
            "sleep_s": r.sleep.slept_s, "naps": r.sleep.naps,
            "times": times, "breaks": breaks, "energy_kj": total_kj,
            "fat_g": state.fat_used_g, "carbs_g": state.carbs_used_g,
            "demand_g": state.carb_demand_g, "dietary_g": state.dietary.oxidized_g,
            "stores_g": stores,
        });
    }
    if kit.is_some() {
        return json!({"times":times});
    }
    json!({"times":times,"hourly":hourly,"weather":[lo,hi,rain,wind/t]})
}

// Prescribed slider targets, independent of recorded splits and finish times.
#[derive(Deserialize, Default, Clone, Copy)]
#[serde(rename_all = "snake_case")]
enum Strategy {
    #[default]
    Regular,
    Fast,
    Attack,
    Recover,
    Progressive,
    Descend,
}

impl Strategy {
    fn target(self, progress: f64, slope: f64) -> u8 {
        match self {
            Self::Fast if progress < 0.10 => 75,
            Self::Attack | Self::Recover if progress < 0.10 => 95,
            Self::Recover if progress < 0.16 => 38,
            Self::Progressive if progress < 0.25 => 43,
            Self::Progressive if progress >= 0.75 => 55,
            Self::Descend if slope <= -0.08 => 85,
            _ => 48,
        }
    }
}

#[derive(Deserialize, Clone, Copy)]
struct Supply {
    effort: u8,
    carbs_g_h: f64,
    until: f64,
    sweat_scale: Option<f64>,
}

#[derive(Deserialize)]
struct Plan {
    initial_fatigue: Option<u8>,
    recovery: Option<u8>,
    downhill: Option<Vec<[u32; 3]>>,
    opening: Option<u8>,
    supply: Option<Supply>,
    #[serde(default)]
    strategy: Strategy,
    #[serde(default)]
    no_naps: bool,
    major: Vec<usize>,
    endurance: u8,
}

#[derive(Deserialize)]
struct Input {
    #[serde(default)]
    plans: BTreeMap<String, Plan>,
    courses: BTreeMap<String, Course>,
    days: BTreeMap<String, Day>,
    #[serde(default)]
    stops: BTreeMap<String, Vec<Vec<u32>>>,
    #[serde(default)]
    kits: BTreeMap<String, Kit>,
}

fn replay_day(input: &Input, key: &str, day: &Day) -> Vec<serde_json::Value> {
    let c = &input.courses[&key[..2]];
    [65, 55, 48]
        .into_iter()
        .enumerate()
        .map(|(i, vo2)| {
            let pauses = input.stops.get(key).map_or(&[][..], |s| s[i].as_slice());
            replay(
                c,
                day,
                vo2,
                pauses,
                input.kits.get(key),
                input.plans.get(key),
                // Summer Pacific time at Western States, Mountain at Hardrock.
                day.local_hour.unwrap_or(
                    day.start as f64 / 3600. - if key.starts_with("hr") { 6. } else { 7. },
                ),
            )
        })
        .collect()
}

fn main() {
    let input: Input = serde_json::from_reader(std::io::stdin()).unwrap();
    let workers = std::thread::available_parallelism()
        .map_or(1, usize::from)
        .min(input.days.len());
    // Race lengths vary. Take the next day only when a worker finishes its current one.
    let days = std::sync::Mutex::new(input.days.iter());
    let results = std::sync::Mutex::new(BTreeMap::new());
    std::thread::scope(|scope| {
        for _ in 0..workers {
            scope.spawn(|| loop {
                let next = days.lock().unwrap().next();
                let Some((key, day)) = next else { break };
                let runs = replay_day(&input, key, day);
                results.lock().unwrap().insert(key, runs);
            });
        }
    });
    println!("{}", json!(results.into_inner().unwrap()));
}
