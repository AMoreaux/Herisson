//! Compare a frozen GPS plan with independently verified, one-second walking orders.
//! Follow each line to its exact end, beyond the passport's proximity radius.
use super::*;
use pyren3d_terrain::{
    aventure::{forecast_profile, ForecastTerrain, Itinerary},
    aventure_atlas::{hospice, Site, StageForm, StageMeasure},
    discover::Graph,
    AreaBounds, AreaFlags, Difficulty,
};

mod mixed;

struct Map<'a> {
    world: &'a World,
    sky: weather::openmeteo::CellValues,
}

impl ForecastTerrain for Map<'_> {
    // Each verified Walk order keeps a single aim for one simulated second.
    fn steering_interval_s(&self) -> f64 {
        1.
    }

    fn elevation(&self, x: f64, y: f64) -> f64 {
        self.world.z([x, y]).unwrap()
    }
    fn surface_height(&self, x: f64, y: f64) -> Option<f32> {
        self.world.height([x, y]).map(|z| z as f32)
    }
    fn trail_bed(&self, x: f64, y: f64) -> Option<pyren3d_terrain::trail_mode::tread::Bed> {
        pyren3d_terrain::trail_mode::speed::Terrain::trail_bed(self.world, x, y)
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
    sips: u32,
    eat: bool,
    fill: bool,
}
struct Forecast {
    expected: Value,
    morning: Value,
    missing_ml: u64,
    left_ml: u64,
    left_g: f64,
    stops: Vec<Stop>,
}

#[derive(Clone, Copy)]
enum Route<'a> {
    Fixed(&'a [[i32; 2]]),
    Gps {
        graph: &'a Graph,
        bounds: &'a AreaBounds,
        site: &'a Site,
    },
}

impl Route<'_> {
    fn line(&self, start: Point, t: &Trek) -> Vec<Point> {
        match self {
            Self::Fixed(points) => std::iter::once(start)
                .chain(points.iter().map(|p| p.map(f64::from)))
                .collect(),
            Self::Gps {
                graph,
                bounds,
                site,
            } => {
                let end = site.target(start);
                let mut line = graph
                    .discovery_line(start, end, bounds)
                    .unwrap_or_else(|| panic!("{}: direct fallback", site.name));
                hospice::smooth_venasque(&mut line);
                let journey = t.state().journey;
                pyren3d_terrain::trail_mode::gps::plan_access(t.world, &mut line, |path| {
                    journey.blocked_path(path).is_none()
                });
                assert_eq!(line.first(), Some(&start));
                assert_eq!(line.last(), Some(&end));
                let metres: f64 = line.windows(2).map(|p| distance(p[0], p[1])).sum();
                eprintln!("GPS {}: {} points, {metres:.1} m", site.name, line.len());
                assert!(line.len() > 2 && metres > distance(start, end));
                line
            }
        }
    }
}

fn projection<'a>(t: &Trek<'a>) -> (Map<'a>, Sortie, Pack, Itinerary) {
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
    let budget = Itinerary::new(&run, &state.pack, &state.journey);
    (map, run, state.pack, budget)
}

fn project_walk(
    map: &Map<'_>,
    run: &mut Sortie,
    budget: &mut Itinerary,
    line: &[Point],
    known: &[&str],
) -> ([f64; 3], aventure::Supplies, Vec<Stop>) {
    let mut stops = Vec::new();
    let mut corners = line.iter().skip(1).peekable();
    let (profile, supplies) = forecast_profile(map, line, run, |p, _, runner, stock| {
        let eaten = runner.rt.fuel.eaten_g;
        let before = runner.rt.hydration.as_ref().unwrap().gorgees;
        let source = map
            .world
            .water(p)
            .filter(|s| known.contains(&s.id.as_str()));
        budget.sample(runner, stock, source);
        let eat = runner.rt.fuel.eaten_g > eaten;
        // A whole night can leave several sips due at the same stop.
        let sips = runner.rt.hydration.as_ref().unwrap().gorgees - before;
        let corner = corners.next_if(|q| distance(**q, p) < 1e-6).is_some();
        if eat || sips > 0 || corner {
            stops.push(Stop {
                pos: p,
                sips,
                eat,
                fill: corner && source.is_some(),
            });
        }
    });
    assert!(corners.next().is_none());
    let &[metres, up, seconds, _] = profile.last().unwrap();
    ([metres, up, seconds], supplies, stops)
}

impl Trek<'_> {
    fn follow(&mut self, stops: &[Stop], destination: Option<&Site>) {
        for (i, stop) in stops.iter().enumerate() {
            let mut goal = stop.pos;
            // Lake targets lie exactly on the water polygon. Aim one centimetre
            // short on the approach side so rounding cannot put us in the lake.
            let shore = i + 1 == stops.len() && destination.is_some_and(|s| s.family == "lac");
            if shore {
                let from = self.pos();
                let d = distance(from, goal);
                if d > 0.01 {
                    goal = std::array::from_fn(|j| goal[j] + (from[j] - goal[j]) * 0.01 / d);
                }
            }
            self.go(goal);
            // go() can stop 5 cm short of its own aim. Do not add that
            // tolerance to the 1 cm already reserved for the shoreline.
            if shore && distance(self.pos(), goal) > 0.01 {
                self.steps(goal, 1).unwrap();
            }
            if stop.sips > 0 {
                self.drink(stop.sips);
            }
            if stop.eat {
                self.consume(json!({"op":"eat","id":BAR}));
            }
            if stop.fill && self.water() < 2600 {
                self.refill();
            }
        }
    }
}

fn forecast(t: &Trek, routes: &[Route<'_>]) -> Vec<Forecast> {
    let (map, mut run, _, mut budget) = projection(t);
    let known = [TAP, SPRING, ALBA, BANOS, PASSES]
        .map(|p| t.world.water(p.map(f64::from)).unwrap().id.as_str());
    let mut start = t.pos();
    let mut plan = Vec::new();
    for (day, route) in routes.iter().enumerate() {
        let line = route.line(start, t);
        let ([metres, up, seconds], supplies, stops) =
            project_walk(&map, &mut run, &mut budget, &line, &known);
        start = *line.last().unwrap();
        let z = t.world.z(start).unwrap();
        let night = (day + 1 < routes.len()).then_some(([start[0], start[1], z], map.weather(z)));
        let (mut report, arrival) =
            budget.finish_stage_with_arrival(&mut run, &supplies, seconds, None, night);
        assert_eq!(night.is_some(), report["morning"].is_object());
        assert_eq!(night.is_some(), report["meal"].is_string());
        plan.push(Forecast {
            morning: report["morning"].take(),
            missing_ml: report["missingMl"].as_u64().unwrap(),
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

// Every OSM bend is a separate target for the one-second server orders.
// Dense polylines therefore have their own budget, including the morning run.
const GPS: Limits = Limits {
    leg_pct: 2.,
    total_pct: 1.5,
    glycogen_g: 6,
    water_ml: 75,
    legs_pt: 4,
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
    // Same elevation filter, different samples (one metre vs one second).
    let climb_error = delta("up");
    assert!(
        climb_error.abs() <= 2.,
        "{label}: climb delta {climb_error:+} m"
    );
    assert!(
        seconds > 0. && 100. * error <= limits.leg_pct * seconds,
        "{label}: time"
    );
    check_form(label, &planned["form"], &actual["form"], limits);
    error
}

fn replay<'a>(
    w: &'a World,
    routes: &[Route<'_>],
    kit: &[&str],
    limits: Limits,
    morning: Limits,
) -> Trek<'a> {
    let mut t = Trek::start(w, supplies(kit, routes.len() as u32));
    // Keep the 2.6 L load viable between sources after eight hours of sleep.
    let clear = (9, 4, 0);
    t.weather = clear;
    let plan = forecast(&t, routes);
    assert_eq!(plan.len(), routes.len());
    let mut elapsed = 0.;
    let mut errors = [0.; 2];
    let mut totals = [0.; 2];
    for (day, (stage, route)) in plan.iter().zip(routes).enumerate() {
        let name = match route {
            Route::Fixed(_) => kit[0],
            Route::Gps { site, .. } => &site.name,
        };
        let label = format!("{name} day {}", day + 1);
        t.now = START + DAY * day as i64;
        t.weather = clear;
        // Only the original plan supplies waypoints and intake instructions.
        // Reforecast before moving, from this morning's verified save.
        let fresh = forecast(&t, std::slice::from_ref(route)).pop().unwrap();
        assert_eq!(stage.missing_ml, 0, "{label}: initial water budget");
        assert_eq!(fresh.missing_ml, 0, "{label}: revised water budget");
        if day == 0 {
            assert_eq!(fresh.expected, stage.expected);
        }
        let origin = t.pos();
        let before = t.state().journey.walk_totals();
        let destination = match route {
            Route::Gps { site, .. } => Some(*site),
            Route::Fixed(_) => None,
        };
        t.follow(&stage.stops, destination);

        let state = t.state();
        let goal = match route {
            Route::Fixed(points) => points.last().unwrap().map(f64::from),
            Route::Gps { site, .. } => {
                assert!(state.pack.gps());
                assert!(
                    state.book.present(&site.id),
                    "{label}: missing from passport"
                );
                site.target(origin)
            }
        };
        assert!(distance(t.pos(), goal) < 0.05, "{label}: target");
        let after = state.journey.walk_totals();
        let run =
            aventure::restore(state.snapshot, t.now as f64 / 1000., SimWeather::None).unwrap();
        let carbs = state.pack.autonomy(&run)["supplies"]["carbsG"]
            .as_f64()
            .unwrap();
        assert_eq!(stage.left_g, carbs, "{label}: walking provisions");
        // The fixed walks refill at the waypoint and the plan at the edge of
        // the source. On the automatic lake routes no refill is expected.
        let allowance = if matches!(route, Route::Fixed(_)) {
            250
        } else {
            0
        };
        assert!(
            stage.left_ml.abs_diff(t.water()) <= allowance,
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
            [("departure", stage, limits), ("morning", &fresh, morning)]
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
            if matches!(route, Route::Gps { .. }) {
                let height = |p| w.height(p);
                let land = w.camp_ground(t.pos(), &height);
                let sites = state.pack.camp_sites(&run, &land);
                let best = &sites[kit[0]][0];
                assert!(best["error"].is_null(), "{label}: {sites}");
                let site = best["site"].as_u64().unwrap() as u8;
                t.pitch_at(kit[0], site);
            } else {
                t.pitch(day, kit[0]);
            }
            t.cook((routes.len() - day) as u32);
            t.weather = if day == 2 { (3, 30, 3) } else { clear };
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
    assert!(100. * errors[1] <= morning.total_pct * elapsed);
    t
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
    replay(
        &w,
        &[DAYS[0], DAYS[1], &back].map(Route::Fixed),
        &[ALPINE[0], ALPINE[1], ALPINE[2], "gps-randonnee"],
        SHORT,
        MORNING,
    );
    replay(&w, &DAYS.map(Route::Fixed), &LIGHT, WEEK, MORNING);
}

#[test]
#[ignore = "requires generated data/tiles/maladeta"]
fn automatic_gps_against_server() {
    let w = reference_world();
    let (graph, bounds) = w.gps_network();
    let routes = [
        "lac:way/297107218",
        "lac:way/697027363",
        "lac:way/210040987",
    ]
    .map(|id| Route::Gps {
        graph: &graph,
        bounds,
        site: w.atlas.get(id).unwrap(),
    });
    let kit = [LIGHT[0], LIGHT[1], LIGHT[2], "gps-randonnee"];
    let trek = replay(&w, &routes, &kit, GPS, GPS);
    let journey = trek.state().journey;
    assert_eq!(journey.history().as_array().unwrap().len(), 2);
    // Guard the reference distance independently of both physiology runs.
    assert!(journey.walk_totals().metres.abs_diff(7945) <= 5);
    assert_eq!(trek.refilled_ml, 0);
    // From Ibonets the same lake is reached on a different shore. Arrival
    // earns the stamp, but the server must refuse every pitch on this bank.
    let mut other = replay(&w, &[routes[1], routes[0]], &kit, GPS, GPS);
    assert_eq!(other.refilled_ml, 0);
    let state = other.state();
    assert!(state.journey.walk_totals().metres.abs_diff(4200) <= 5);
    let height = |p| w.height(p);
    let land = w.camp_ground(other.pos(), &height);
    let run =
        aventure::restore(state.snapshot, other.now as f64 / 1000., SimWeather::None).unwrap();
    let sites = state.pack.camp_sites(&run, &land);
    // The planner must not award this shore a flat, unobstructed camp.
    let survey = |nearby: bool| {
        state.pack.survey_camp(
            other.pos(),
            |p| Some(w.camp_ground(p, &height)),
            |_| nearby,
            |_| None,
        )
    };
    use aventure::pack::CampPlan;
    assert_eq!(survey(false).plan, CampPlan::Blocked);
    let alternative = survey(true);
    eprintln!("Basetas camp {:?}", alternative.plan);
    let CampPlan::Site {
        ref direction,
        offset,
        ..
    } = alternative.plan
    else {
        panic!("expected an alternative near Basetas");
    };
    assert_eq!(offset, 12);
    let options = state
        .pack
        .camp_sites(&run, &w.camp_ground(alternative.point, &height));
    let selected = options[kit[0]]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["direction"] == *direction && row.get("error").is_none())
        .unwrap();
    let rows = sites[kit[0]].as_array().unwrap();
    assert_eq!(rows.len(), 8);
    for site in 0..8 {
        let row = rows.iter().find(|r| r["site"] == site).unwrap();
        let pitch = Input::Action {
            action: json!({"op":"pitch","id":kit[0],"site":site}),
        };
        let rejection = other.batch(vec![pitch], None).unwrap_err();
        assert_eq!(rejection, row["error"].as_str().unwrap());
    }
    other.reconnect();
    let resumed = other.state();
    assert!(resumed.pack.pitched_shelter().is_none());
    assert_eq!(resumed.journey.history().as_array().unwrap().len(), 1);
    // Walk there from the saved arrival and let the server verify the pitch.
    other.go(alternative.point);
    other.pitch_at(kit[0], selected["site"].as_u64().unwrap() as u8);
    other.reconnect();
    assert_eq!(other.state().pack.pitched_shelter(), Some(kit[0]));
}

// An alternative, fixed intake policy in constant weather. Leave the live
// incidents enabled and never turn a truncated track into a measured arrival.
#[test]
#[ignore = "requires generated data/tiles/maladeta"]
fn interrupted_stage() {
    let w = reference_world();
    let mut t = Trek::start(&w, supplies(&LIGHT, 7));
    let plan = forecast(&t, &DAYS.map(Route::Fixed));
    // At 16 °C the frozen plan runs short before the spring on day three.
    assert_eq!(
        plan.iter()
            .map(|stage| stage.missing_ml)
            .collect::<Vec<_>>(),
        [0, 0, 607, 0, 0, 0, 0]
    );
    for (day, route) in DAYS.iter().take(2).enumerate() {
        t.now = START + DAY * day as i64;
        t.hike(day, route, Drinks::FourStops);
        // The second night's clock seeds day three. After eight hours asleep,
        // this offset reproduces the live fall on descending scree at 7,638 simulated seconds.
        t.now += 12 * 3600 * 1000 + 177 * day as i64;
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
    let reason = incident["fallReason"].as_str().unwrap();
    assert!(reason.contains("allure") && !reason.contains(char::is_numeric));
    let position = t.pos();
    t.now += 600_000;
    assert_eq!(t.try_send(vec![], None).unwrap_err(), "fall");
    assert_eq!(t.reply["display"]["incident"], incident);
    assert!(distance(t.pos(), position) < 1e-6);
}

#[test]
#[ignore = "requires generated data/tiles/maladeta"]
fn party_leaves_venasque_on_one_trail() {
    let w = reference_world();
    let (graph, bounds) = w.gps_network();
    let door = w
        .atlas
        .get("refuge:way/1190012180")
        .unwrap()
        .door()
        .unwrap();
    let end = w.atlas.get("refuge:way/220270171").unwrap();
    let route = |from| w.atlas.party_line(&graph, bounds, from, end, None).unwrap();
    let common = route(door);
    assert_eq!(common.first(), Some(&door));
    assert_eq!(common.last(), end.door().as_ref());
    assert!(common.len() > 20);
    for from in [[2204., 4463.], [2204., 4462.], [door[0] + 1.6, door[1]]] {
        let path = route(from);
        assert_eq!(path[0], from);
        assert!(path[1..] == common, "departure {from:?} door {door:?}");
    }

    let hut = w.atlas.get("refuge:way/1190012180");
    let i = common.len() / 2;
    let resumed = w
        .atlas
        .party_line(&graph, bounds, common[i], end, hut)
        .unwrap();
    assert!(resumed == common[i..]);
    for from in [[2269., 4350.], [2222., 4331.]] {
        let path = w.atlas.party_line(&graph, bounds, from, end, hut).unwrap();
        assert_eq!(path[0], from);
        assert!(path.ends_with(&common[i..]));
    }
}
