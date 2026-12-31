//! Freeze a mixed itinerary before the first order, including the walk to each pitch.
use super::*;
use aventure::pack::{CampLight, CampOptions, CampPlan};
use pyren3d_terrain::aventure_atlas::{WalkTotals, RENCLUSE};

// These hut approaches have up to 504 GPS vertices, each targeted by whole-second orders.
const MIXED: Limits = Limits {
    leg_pct: 2.,
    total_pct: 1.,
    ..WEEK
};
const REVISED: Limits = Limits {
    glycogen_g: GPS.glycogen_g,
    water_ml: GPS.water_ml,
    legs_pt: GPS.legs_pt,
    ..MIXED
};

enum Stay {
    Camp { approach: Vec<Stop>, sector: u8 },
    Hut,
    Finish,
}

struct Leg<'a> {
    site: &'a Site,
    line: Vec<Point>,
    stops: Vec<Stop>,
    expected: Value,
    report: Value,
    stay: Stay,
}

fn mixed_plan<'a>(t: &Trek<'a>) -> Vec<Leg<'a>> {
    let (graph, bounds) = t.world.gps_network();
    let basetas = "lac:way/297107218";
    let ibonets = "lac:way/697027363";
    let destinations = [
        basetas,
        RENCLUSE,
        ibonets,
        RENCLUSE,
        ibonets,
        basetas,
        "lac:way/210040987",
    ];
    let (map, mut run, pack, mut budget) = projection(t);
    let mut start = t.pos();
    let mut detour = None;
    let mut plan = Vec::new();
    for (day, id) in destinations.into_iter().enumerate() {
        let site = t.world.atlas.get(id).unwrap();
        let mut line = Route::Gps {
            graph: &graph,
            bounds,
            site,
        }
        .line(start, t);
        // The passport stops at the waypoint. Both directions of the detour
        // count towards the next stage, but only the return is walked at dawn.
        let mut extra = [0.; 3];
        if let Some((point, metrics)) = detour.take() {
            line.insert(0, point);
            extra = metrics;
        }
        let ([m, up, s], supplies, stops) = project_walk(&map, &mut run, &mut budget, &line, &[]);
        start = *line.last().unwrap();
        let overnight = day + 1 < destinations.len();
        let hut = overnight && site.guarded();
        let (mut report, arrival) = if hut {
            budget.finish_at_refuge(
                &mut run,
                &supplies,
                s,
                &site.name,
                [start[0], start[1], t.world.z(start).unwrap()],
            )
        } else {
            budget.finish_stage_with_arrival(&mut run, &supplies, s, None, None)
        };
        let stay = if hut {
            assert_eq!(report["stay"]["cost"], 50);
            assert_eq!(report["stay"]["missing"], 0);
            Stay::Hut
        } else if overnight {
            let height = |p| t.world.height(p);
            let ground = |p| t.world.camp_ground(p, &height);
            let survey = pack.survey_camp(start, |p| Some(ground(p)), |_| true, |z| map.weather(z));
            let CampPlan::Site { ref direction, .. } = survey.plan else {
                panic!("{}: {:?}", site.name, survey.plan)
            };
            let options = pack.camp_sites(&run, &ground(survey.point));
            let sector = options[LIGHT[0]]
                .as_array()
                .unwrap()
                .iter()
                .find(|r| r["direction"] == *direction && r.get("error").is_none())
                .unwrap()["site"]
                .as_u64()
                .unwrap() as u8;
            let mut approach = Vec::new();
            if survey.point != start {
                let (metrics, stock, path) =
                    project_walk(&map, &mut run, &mut budget, &[start, survey.point], &[]);
                budget.finish_stage(&mut run, &stock, metrics[2], None, None);
                detour = Some((survey.point, metrics));
                approach = path;
            }
            budget.project_camp(
                &mut run,
                &mut report,
                survey,
                CampOptions {
                    light: CampLight::Overnight,
                    ..Default::default()
                },
            );
            Stay::Camp { approach, sector }
        } else {
            Stay::Finish
        };
        assert_eq!(report["refuge"].as_bool().unwrap_or(false), hut);
        assert_eq!(
            report["fills"],
            if hut { json!([site.name]) } else { json!([]) }
        );
        assert!(report["sleepWalkS"].is_null(), "{}: {report}", site.name);
        assert_eq!(report["morning"].is_object(), overnight);
        assert_eq!(report["meal"].is_string(), overnight && !hut);
        assert_eq!(report["missingMl"], 0);
        let expected = json!(StageMeasure::new(
            m + extra[0],
            up + extra[1],
            s + extra[2],
            arrival
        ));
        plan.push(Leg {
            site,
            line,
            stops,
            expected,
            report,
            stay,
        });
    }
    plan
}

fn morning_plan(t: &Trek, line: &mut [Point]) -> Value {
    let (map, mut run, _, mut budget) = projection(t);
    line[0] = t.pos();
    let ([m, up, s], supplies, _) = project_walk(&map, &mut run, &mut budget, line, &[]);
    let (_, arrival) = budget.finish_stage_with_arrival(&mut run, &supplies, s, None, None);
    json!(StageMeasure::new(m, up, s, arrival))
}

fn check_wake(t: &Trek, day: usize, camps: u32, report: &Value, label: &str) {
    let state = t.state();
    let history = state.journey.history();
    assert_eq!(history.as_array().unwrap().len(), day + 1);
    let hut = matches!(day, 1 | 3);
    assert_eq!(
        history[day]["cause"],
        if hut {
            "Sommeil au refuge"
        } else {
            "Sommeil en bivouac"
        }
    );
    assert_eq!(history[day]["camp"].is_object(), !hut);
    assert_eq!(
        history[day]["camp"]["qualityPct"], report["recoveryPct"],
        "{label}"
    );
    assert_eq!(state.pack.count(FOOD), 7 - camps);
    let run = aventure::restore(state.snapshot, t.now as f64 / 1000., SimWeather::None).unwrap();
    let wake = json!(StageForm::read(&run));
    let morning = &report["morning"];
    eprintln!(
        "{label} wake: planned {morning}, verified {wake} mass {}",
        state.pack.mass_g()
    );
    check_form(label, morning, &wake, MIXED);
    if hut {
        assert_eq!(wake["balanceMl"], 0);
    }
    assert_eq!(morning["massG"], state.pack.mass_g());
    let stock = &t.reply["inventory"]["stock"];
    assert_eq!(stock["gaz-100"]["spent"], 8 * camps);
    assert_eq!(stock["briquet"]["spent"], camps);
    assert_eq!(stock[LAMP]["spent"], if camps > 0 { 8 * 3600 } else { 0 });
    if hut {
        assert!(report["campBudget"].is_null());
    } else {
        let usage = &report["campBudget"]["usage"];
        assert_eq!(usage["dinnersLeft"], state.pack.count(FOOD));
        assert_eq!(
            usage["gasLeftG"],
            100 - stock["gaz-100"]["spent"].as_u64().unwrap()
        );
        assert_eq!(
            usage["ignitionsLeft"],
            100 - stock["briquet"]["spent"].as_u64().unwrap()
        );
        assert_eq!(
            usage["lantern"]["leftS"],
            8 * 3600 - stock[LAMP]["spent"].as_u64().unwrap()
        );
    }
}

#[test]
#[ignore = "requires generated data/tiles/maladeta"]
fn mixed_week_against_server() {
    let w = reference_world();
    // Already own the starter equipment so the first visit does not change the load.
    let kit = [
        LIGHT[0],
        LIGHT[1],
        LIGHT[2],
        "gps-randonnee",
        "frontale-compacte",
        "kiprun-run-100-vent-h",
    ];
    let mut t = Trek::start(&w, supplies(&kit, 7));
    t.weather = (12, 4, 0);
    let plan = mixed_plan(&t);
    assert!(t.state().pack.gps());
    assert_eq!(plan.len(), 7);
    assert_eq!(plan[5].report["camp"]["offset"], 12);
    let mut previous = t.state().journey.walk_totals();
    let mut errors = [0.; 2];
    let mut elapsed = [0.; 2];
    let mut camps = 0;
    for (day, mut leg) in plan.into_iter().enumerate() {
        let label = format!("D{} {}", day + 1, leg.site.name);
        t.now = START + DAY * day as i64;
        let before = t.state().journey.walk_totals();
        let fresh = morning_plan(&t, &mut leg.line);
        t.follow(&leg.stops, Some(leg.site));
        let state = t.state();
        assert!(state.book.present(&leg.site.id), "{label}: passport");
        assert!(distance(t.pos(), *leg.line.last().unwrap()) < 0.05);
        let after = state.journey.walk_totals();
        let run =
            aventure::restore(state.snapshot, t.now as f64 / 1000., SimWeather::None).unwrap();
        let actual = |base: WalkTotals| {
            json!(StageMeasure::new(
                (after.metres - base.metres) as f64,
                (after.up - base.up) as f64,
                (after.active_s - base.active_s) as f64,
                StageForm::read(&run)
            ))
        };
        for (i, (when, reference, base, limits)) in [
            ("departure", &leg.expected, previous, MIXED),
            ("morning", &fresh, before, REVISED),
        ]
        .into_iter()
        .enumerate()
        {
            let measured = actual(base);
            errors[i] += check_stage(&format!("{label} {when}"), reference, &measured, limits);
            elapsed[i] += measured["seconds"].as_f64().unwrap();
        }
        previous = after;
        let carbs = state.pack.autonomy(&run)["supplies"]["carbsG"]
            .as_f64()
            .unwrap();
        assert_eq!(leg.report["leftG"].as_f64().unwrap(), carbs, "{label}");
        if !matches!(leg.stay, Stay::Finish) {
            // Fix the overnight departure seed for an uninterrupted replay.
            // interrupted_stage covers a forced rescue with the same live rules.
            t.now += (12 * 60 + if day == 4 { 5 } else { 0 }) * 60_000;
        }
        if matches!(leg.stay, Stay::Hut) {
            let inventory = t.reply["inventory"].clone();
            t.enter_hut();
            assert_eq!(t.reply["inventory"], inventory);
            t.refill();
        }
        assert_eq!(leg.report["leftMl"], t.water(), "{label}");
        assert_eq!(
            leg.report["arrival"]["massG"],
            t.state().pack.mass_g(),
            "{label}"
        );
        match leg.stay {
            Stay::Camp { approach, sector } => {
                t.follow(&approach, None);
                t.pitch_at(LIGHT[0], sector);
                t.cook(7 - camps);
                t.sleep(LIGHT[0]);
                camps += 1;
                t.action(json!({"op":"fold","id":LIGHT[0]}));
            }
            Stay::Hut => {
                let inventory = t.reply["inventory"].clone();
                t.action(json!({"op":"sleep"}));
                t.finish_sleep();
                assert_eq!(t.reply["inventory"], inventory);
                t.action(json!({"op":"exit"}));
                assert!(!t.state().book.indoors);
            }
            Stay::Finish => break,
        }
        check_wake(&t, day, camps, &leg.report, &label);
    }
    eprintln!(
        "{} m, {elapsed:?} s, absolute errors {errors:?} s, {} ml filled",
        previous.metres, t.refilled_ml
    );
    // A shortened route or an omitted refill must fail even if both estimates agree.
    assert!(previous.metres.abs_diff(24_465) <= 5);
    // The full night in camp brings the second refill to eight 150 ml sips.
    assert_eq!(t.refilled_ml, 1500 + 1200);
    assert_eq!(previous.interruptions, 0);
    assert_eq!(camps, 4);
    assert_eq!(t.state().journey.history().as_array().unwrap().len(), 6);
    for i in 0..2 {
        assert!(100. * errors[i] <= MIXED.total_pct * elapsed[i]);
    }
}
