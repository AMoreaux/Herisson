//! Compare a frozen GPS plan with independently verified, one-second walking orders.
//! The polylines end at actual campsites, not at a passport's proximity radius.
use super::*;
use pyren3d_terrain::{
    aventure::{forecast_profile, ForecastTerrain, Itinerary},
    aventure_atlas::{StageForm, StageMeasure},
    AreaFlags, Difficulty,
};

struct Map<'a> {
    world: &'a World,
    sky: weather::openmeteo::CellValues,
}

impl ForecastTerrain for Map<'_> {
    fn elevation(&self, x: f64, y: f64) -> f64 {
        self.world.z([x, y]).unwrap()
    }
    fn surface_height(&self, x: f64, y: f64) -> Option<f32> {
        self.world.height([x, y]).map(|z| z as f32)
    }
    fn flags(&self, x: f64, y: f64) -> AreaFlags {
        self.world.flags(x, y)
    }
    fn difficulty(&self, p: Point) -> Option<Difficulty> {
        self.world.difficulty(p)
    }
    fn weather(&self, height: f64) -> Option<weather::Conditions> {
        Some(weather::conditions_at(
            weather::MeteoParams::v1(),
            &self.sky,
            weather::Source::Adventure,
            height,
        ))
    }
}

// Follow the forecast's intake decisions, not its speed or physiology. The
// server still chooses the actual sip size and checks every fill and meal.
struct Stop {
    pos: Point,
    drink: bool,
    eat: bool,
    fill: bool,
}
struct Forecast {
    expected: Value,
    morning: Value,
    left_ml: u64,
    left_g: f64,
    stops: Vec<Stop>,
}

fn forecast(t: &Trek, routes: &[&[[i32; 2]]]) -> Vec<Forecast> {
    let mut state = t.state();
    let map = Map {
        world: t.world,
        sky: t.sky(),
    };
    let mut run = aventure::restore(
        state.snapshot,
        t.now as f64 / 1000.,
        SimWeather::Fixed {
            values: map.sky,
            source: weather::Source::Adventure,
        },
    )
    .unwrap();
    state.pack.attach(&mut run).unwrap();
    run.rt.control.set_intensity(55);
    state.journey.prepare(&mut run, state.pack.light(), 1);
    let known = [TAP, SPRING, ALBA, BANOS, PASSES]
        .map(|p| t.world.water(p.map(f64::from)).unwrap().id.as_str());
    let mut budget = Itinerary::new(&run, &state.pack, &state.journey);
    let mut start = t.pos();
    let mut plan = Vec::new();
    for (day, route) in routes.iter().enumerate() {
        let line: Vec<_> = std::iter::once(start)
            .chain(route.iter().map(|p| p.map(f64::from)))
            .collect();
        let mut stops = Vec::new();
        let mut corners = line.iter().skip(1).peekable();
        let (profile, supplies) = forecast_profile(&map, &line, &mut run, |p, _, runner, stock| {
            let eaten = runner.rt.fuel.eaten_g;
            let drunk = runner.rt.hydration.as_ref().unwrap().drunk_l;
            let source = t.world.water(p).filter(|s| known.contains(&s.id.as_str()));
            budget.sample(runner, stock, source);
            let eat = runner.rt.fuel.eaten_g > eaten;
            let drink = runner.rt.hydration.as_ref().unwrap().drunk_l > drunk;
            let corner = corners.next_if(|q| distance(**q, p) < 1e-6).is_some();
            if eat || drink || corner {
                stops.push(Stop {
                    pos: p,
                    drink,
                    eat,
                    fill: corner && source.is_some(),
                });
            }
        });
        assert!(corners.next().is_none());
        let &[metres, up, seconds] = profile.last().unwrap();
        start = *line.last().unwrap();
        let z = t.world.z(start).unwrap();
        let night = (day + 1 < routes.len()).then_some(([start[0], start[1], z], map.weather(z)));
        let (mut report, arrival) =
            budget.finish_stage_with_arrival(&mut run, &supplies, seconds, None, night);
        assert_eq!(night.is_some(), report["morning"].is_object());
        assert_eq!(night.is_some(), report["meal"].is_string());
        assert_eq!(report["missingMl"], 0);
        plan.push(Forecast {
            morning: report["morning"].take(),
            left_ml: report["leftMl"].as_u64().unwrap(),
            left_g: report["leftG"].as_f64().unwrap(),
            expected: json!(StageMeasure::new(metres, up, seconds, arrival)),
            stops,
        });
    }
    plan
}

// Regression budgets for these fixtures, not a general accuracy claim. The
// plan projects training but cannot anticipate the storm or the actual pitch.
#[derive(Clone, Copy)]
struct Limits {
    leg_pct: f64,
    total_pct: f64,
    glycogen_g: i64,
    water_ml: i64,
    legs_pt: i64,
}

const MORNING: Limits = Limits {
    leg_pct: 3.,
    total_pct: 1.,
    glycogen_g: 5,
    water_ml: 150,
    legs_pt: 4,
};
const SHORT: Limits = Limits {
    leg_pct: 1.,
    total_pct: 0.5,
    glycogen_g: 5,
    water_ml: 30,
    legs_pt: 3,
};
const WEEK: Limits = Limits {
    leg_pct: 4.,
    total_pct: 1.5,
    glycogen_g: 20,
    water_ml: 150,
    legs_pt: 8,
};

fn check_form(label: &str, plan: &Value, actual: &Value, limits: Limits) {
    for (field, max) in [
        ("glycogenG", limits.glycogen_g),
        ("balanceMl", limits.water_ml),
        ("legsPct", limits.legs_pt),
    ] {
        let delta = actual[field].as_i64().unwrap() - plan[field].as_i64().unwrap();
        assert!(
            delta.abs() <= max,
            "{label}: {field} delta {delta:+}, limit {max}"
        );
    }
}

fn check_stage(label: &str, planned: &Value, actual: &Value, limits: Limits) -> f64 {
    let delta = |key: &str| actual[key].as_f64().unwrap() - planned[key].as_f64().unwrap();
    let seconds = actual["seconds"].as_f64().unwrap();
    let error = delta("seconds").abs();
    eprintln!(
        "{label}: planned {planned}, verified {actual}, time error {:.2}%",
        100. * error / seconds
    );
    assert!(delta("metres").abs() <= 2., "{label}: distance");
    // The GPS sums positive DEM increments. The walking session filters small oscillations.
    assert!(delta("up").abs() <= 22., "{label}: climb");
    assert!(
        seconds > 0. && 100. * error <= limits.leg_pct * seconds,
        "{label}: time"
    );
    check_form(label, &planned["form"], &actual["form"], limits);
    error
}

fn replay(w: &World, routes: &[&[[i32; 2]]], kit: [&str; 3], limits: Limits) {
    let mut t = Trek::start(w, supplies(&kit, routes.len() as u32));
    let plan = forecast(&t, routes);
    assert_eq!(plan.len(), routes.len());
    let mut elapsed = 0.;
    let mut errors = [0.; 2];
    let mut totals = [0.; 2];
    for (day, (stage, route)) in plan.iter().zip(routes).enumerate() {
        let label = format!("{} day {}", kit[0], day + 1);
        t.now = START + DAY * day as i64;
        t.weather = (16, 4, 0);
        // Only the original plan supplies waypoints and intake instructions.
        // Reforecast before moving, from this morning's verified save.
        let fresh = forecast(&t, &[route]).pop().unwrap();
        if day == 0 {
            assert_eq!(fresh.expected, stage.expected);
        }
        let before = t.state().journey.walk_totals();
        for stop in &stage.stops {
            t.go(stop.pos);
            if stop.drink {
                t.drink(1);
            }
            if stop.eat {
                t.action(json!({"op":"eat","id":BAR}));
            }
            if stop.fill && t.water() < 2600 {
                t.refill();
            }
        }
        assert!(distance(t.pos(), route.last().unwrap().map(f64::from)) < 0.05);
        let state = t.state();
        let after = state.journey.walk_totals();
        let run =
            aventure::restore(state.snapshot, t.now as f64 / 1000., SimWeather::None).unwrap();
        // The plan fills at the edge of the source, the walker at the waypoint.
        // A sip from a nearly empty flask may therefore differ in size.
        let carbs = state.pack.autonomy(&run)["supplies"]["carbsG"]
            .as_f64()
            .unwrap();
        assert_eq!(stage.left_g, carbs, "{label}: walking provisions");
        assert!(
            stage.left_ml.abs_diff(t.water()) <= 250,
            "{label}: planned {} ml, actual {} ml",
            stage.left_ml,
            t.water()
        );
        let actual = json!(StageMeasure::new(
            (after.metres - before.metres) as f64,
            (after.up - before.up) as f64,
            (after.active_s - before.active_s) as f64,
            StageForm::read(&run),
        ));
        elapsed += actual["seconds"].as_f64().unwrap();
        for (i, (when, reference, bounds)) in
            [("departure", stage, limits), ("morning", &fresh, MORNING)]
                .into_iter()
                .enumerate()
        {
            errors[i] += check_stage(
                &format!("{label} {when}"),
                &reference.expected,
                &actual,
                bounds,
            );
            totals[i] += reference.expected["seconds"].as_f64().unwrap();
        }
        if day + 1 < routes.len() {
            t.now += 12 * 3600 * 1000;
            t.pitch(day, kit[0]);
            t.cook((routes.len() - day) as u32);
            t.weather = if day == 2 { (3, 30, 3) } else { (14, 3, 0) };
            t.sleep(kit[0]);
            let state = t.state();
            let run =
                aventure::restore(state.snapshot, t.now as f64 / 1000., SimWeather::None).unwrap();
            let wake = json!(StageForm::read(&run));
            eprintln!("{label} wake: planned {}, verified {wake}", stage.morning);
            // The unforecast storm changes the night, especially leg recovery.
            let wake_limits = if day == 2 {
                Limits {
                    legs_pt: 16,
                    ..limits
                }
            } else {
                limits
            };
            check_form(&format!("{label} wake"), &stage.morning, &wake, wake_limits);
            t.action(json!({"op":"fold","id":kit[0]}));
        }
    }
    // Sum absolute errors so early and late arrivals cannot cancel out.
    eprintln!(
        "{}: departure/morning {totals:?} s, verified {elapsed} s, absolute errors {errors:?} s",
        kit[0]
    );
    assert!(100. * errors[0] <= limits.total_pct * elapsed);
    assert!(100. * errors[1] <= MORNING.total_pct * elapsed);
}

#[test]
#[ignore = "requires generated data/tiles/maladeta"]
fn gps_against_server() {
    let w = reference_world();
    // The shorter route retraces the second day back to the Rencluse camp.
    let back: Vec<_> = DAYS[1]
        .iter()
        .rev()
        .skip(1)
        .chain(DAYS[0].last())
        .copied()
        .collect();
    replay(&w, &[DAYS[0], DAYS[1], &back], ALPINE, SHORT);
    replay(&w, &DAYS, LIGHT, WEEK);
}

// An alternative, fixed intake policy in constant weather. Leave the live
// incidents enabled and never turn a truncated track into a measured arrival.
#[test]
#[ignore = "requires generated data/tiles/maladeta"]
fn interrupted_stage() {
    let w = reference_world();
    let mut t = Trek::start(&w, supplies(&LIGHT, 7));
    let plan = forecast(&t, &DAYS);
    for (day, route) in DAYS.iter().take(2).enumerate() {
        t.now = START + DAY * day as i64;
        t.hike(day, route, Drinks::FourStops);
        t.now += 12 * 3600 * 1000;
        t.pitch(day, LIGHT[0]);
        t.cook(7 - day as u32);
        t.sleep(LIGHT[0]);
        t.action(json!({"op":"fold","id":LIGHT[0]}));
    }
    t.now = START + 2 * DAY;
    assert_eq!(
        t.try_hike(2, DAYS[2], Drinks::FourStops).unwrap_err(),
        "fall"
    );
    let state = t.state();
    let run = aventure::restore(state.snapshot, t.now as f64 / 1000., SimWeather::None).unwrap();
    assert_eq!(state.journey.distress_cause(&run), Some("chute"));
    assert!(run.rt.session.distance_m < plan[2].expected["metres"].as_f64().unwrap());
    assert_eq!(state.journey.history().as_array().unwrap().len(), 2);
    assert_eq!(state.pack.count(FOOD), 5);
    let incident = t.reply["display"]["incident"].clone();
    let position = t.pos();
    t.now += 600_000;
    assert_eq!(t.try_send(vec![], None).unwrap_err(), "fall");
    assert_eq!(t.reply["display"]["incident"], incident);
    assert!(distance(t.pos(), position) < 1e-6);
}
