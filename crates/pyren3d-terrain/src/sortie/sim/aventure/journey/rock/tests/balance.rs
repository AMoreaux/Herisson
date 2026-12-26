use super::*;
use crate::aventure::climbing::Pitch;
use crate::{physio::model::Surface, sortie::sim::ManualInput};

fn conditions(
    j: &mut Journey,
    run: &mut Sortie,
    hour: f64,
    rain: f64,
    temp: f64,
    gust: f64,
    lamp: u8,
) {
    let scene = WINTER + hour * 3600.;
    let mut wx = aventure::climate::simulation(scene);
    let SimWeather::Fixed { values, .. } = &mut wx else {
        panic!()
    };
    values.t_c = temp;
    values.precip_mm_h = rain;
    values.snowfall_cm_h = 0.;
    values.elevation_m = 1800.;
    values.freezing_level_m = Some(1400.);
    values.wind_kmh = gust * 0.6;
    values.gust_kmh = gust;
    values.code = if rain > 0. { 61 } else { 0 };
    aventure::refresh(run, scene, wx);
    j.prepare(run, lamp, 1);
}

fn walk(j: &mut Journey, run: &mut Sortie, pack: &mut Pack, foot: [f64; 3]) {
    run.rt.control.set_intensity(45);
    for i in (0..7200).rev() {
        let input = ManualInput {
            pos: [foot[0] + f64::from(i), foot[1], foot[2]],
            moved_m: 1.,
            slope: 0.,
            surface: Surface::Normal,
            difficulty: None,
            boost: false,
        };
        assert!(j
            .step_with_tracking(run, input, true, false)
            .frame
            .is_some());
        pack.tick(run);
    }
}

fn traverse(j: &mut Journey, run: &mut Sortie, pack: &mut Pack, order: ClimbOrder) -> u32 {
    let t = run.clock_s;
    loop {
        let out = j.step_climb(run, pack, order, true).unwrap();
        assert!(out.step.frame.is_some() && run.clock_s - t < 60000);
        if !j.on_climb() {
            return run.clock_s - t;
        }
    }
}

#[test]
fn extended_wall_benchmark() {
    let routes = ROUTES
        .iter()
        .map(|r| (r.id, r.anchors[0], r.ice()))
        .chain([("sacs", Journey::sacs_pitches()[0].start, false)]);
    for (id, foot, ice) in routes {
        let up = if id == "sacs" {
            ClimbOrder::Sacs(true)
        } else {
            ClimbOrder::Rock(Climb)
        };
        let back = if id == "sacs" {
            ClimbOrder::Sacs(false)
        } else {
            ClimbOrder::Rock(if ice { Downclimb } else { Rappel })
        };
        let mut times = std::collections::BTreeMap::new();
        for case in [
            "standard", "expert", "heavy", "approach", "repeat", "rain", "night", "lit", "wind",
            "cold", "low", "high", "combined", "moderate",
        ] {
            // A second full cable round trip needs resupply and rest. Test
            // consecutive ascents on the shorter, multi-pitch routes.
            if id == "sacs" && case == "repeat" {
                continue;
            }
            let mut entry = foot;
            if matches!(case, "approach" | "combined") {
                entry[0] += 7200.;
            }
            let (mut j, mut run, mut pack) = if id == "sacs" {
                equipped(
                    entry,
                    &[
                        "sac-expedition-50",
                        "casque-escalade",
                        "baudrier-club",
                        "longe-ferrata",
                    ],
                )
            } else if ice {
                equipped(entry, ICE_KIT)
            } else {
                start(entry, "corde-escalade-60")
            };
            if matches!(case, "heavy" | "combined") {
                let mut drops = 50000;
                for id in ["tente-altitude", "duvet-montagne", "matelas-isolant"] {
                    pack.apply(
                        &mut run,
                        &mut drops,
                        Some("refuge:way/220270171"),
                        false,
                        &json!({"op":"buy","id":id}),
                    )
                    .unwrap();
                }
            }
            if case == "expert" {
                j.practice = serde_json::from_value(json!([3500., 3500., 3500., 3500.])).unwrap();
            }
            if matches!(case, "approach" | "combined") {
                walk(&mut j, &mut run, &mut pack, foot);
            }
            run.rt.control.set_intensity(match case {
                "low" => 45,
                "moderate" => 55,
                "high" => 85,
                _ => 65,
            });
            let (hour, rain, temp, gust, lamp) = match case {
                "rain" => (0., 3., 8., 10., 3),
                "wind" => (0., 0., 8., 70., 3),
                "combined" => (12., 3., 5., 65., 1),
                "lit" => (12., 0., 8., 10., 3),
                "night" => (12., 0., 8., 10., 0),
                "cold" => (0., 0., -8., 10., 3),
                _ => (0., 0., 8., 10., 3),
            };
            conditions(&mut j, &mut run, hour, rain, temp, gust, lamp);
            if case == "repeat" {
                traverse(&mut j, &mut run, &mut pack, up);
                traverse(&mut j, &mut run, &mut pack, back);
            }
            let plan = j.wall_plan(&run, &pack, id).unwrap();
            assert!(plan["closure"].is_null() && plan["equipped"] == true);
            let estimate = plan["seconds"].as_f64().unwrap();
            let cap = Pitch::capacity(&run);
            let initial = run.rt.visible_fatigue();
            let actual = traverse(&mut j, &mut run, &mut pack, up);
            let f = run.rt.visible_fatigue();
            if case == "standard" {
                use crate::aventure::Discipline::*;
                let (primary, other) = if ice {
                    (Alpinism, Climbing)
                } else {
                    (Climbing, Alpinism)
                };
                let gain = j.discipline_progress(primary).xp;
                let rate = f64::from(gain) * 3600. / f64::from(actual);
                eprintln!("XP {id} {gain} in {actual}s = {rate:.1}/h");
                assert!((130. ..=280.).contains(&rate), "{id} {rate} XP/h");
                assert_eq!(j.discipline_progress(other).xp, 0);
                assert_eq!(
                    j.discipline_progress(Trek).xp + j.discipline_progress(Trail).xp,
                    0
                );
            }
            times.insert(case, actual);
            assert!(!j.waiting());
            assert!((0. ..=1.).contains(&f.arms) && (0. ..=1.).contains(&f.legs));
            eprintln!("BENCH {} {case} {}g cap={cap:.2} {estimate:.0}/{actual} arms={:.2} legs={:.2} start={:.3}/{:.3}",id,pack.mass_g(),f.arms,f.legs,initial.arms,initial.legs);
            assert!(
                (estimate / f64::from(actual) - 1.).abs() <= 0.15,
                "{id} {case}: {estimate} vs {actual}"
            );
        }
        let reference = times["standard"];
        for slower in ["approach", "heavy", "combined", "wind", "moderate"] {
            assert!(times[slower] > reference, "{id} {slower}");
        }
        assert!(times["night"] > times["lit"]);
        assert!(times["low"] > times["moderate"]);
        assert!(times["high"] < reference && times["expert"] < reference);
        if id != "sacs" {
            assert!(times["repeat"] > reference);
        }
    }
}

#[test]
fn extended_wall_storm_at_relay() {
    let (mut j, mut run, mut pack) = start(ROUTES[0].anchors[0], "corde-escalade-60");
    conditions(&mut j, &mut run, 0., 0., 8., 10., 3);
    j.step_climb(&mut run, &mut pack, ClimbOrder::Rock(Climb), true)
        .unwrap();
    conditions(&mut j, &mut run, 0., 0., 8., 95., 3);
    while !matches!(j.climb_order(), Some(ClimbOrder::Rock(Rest))) {
        j.step_climb(&mut run, &mut pack, ClimbOrder::Rock(Climb), true)
            .unwrap();
    }
    let before = run.clock_s;
    assert!(j.rock_status(&run).unwrap()["closure"].is_string());
    assert!(j.check_climb(&run, &pack, ClimbOrder::Rock(Climb)).is_err());
    assert!(j
        .step_climb(&mut run, &mut pack, ClimbOrder::Rock(Climb), true)
        .is_err());
    assert_eq!(run.clock_s, before);
    for action in [Rest, Downclimb, Rappel] {
        assert!(j.check_climb(&run, &pack, ClimbOrder::Rock(action)).is_ok());
    }
    conditions(&mut j, &mut run, 0., 0., 8., 10., 3);
    assert!(j.check_climb(&run, &pack, ClimbOrder::Rock(Climb)).is_ok());
    conditions(&mut j, &mut run, 0., 0., 8., 95., 3);
    traverse(&mut j, &mut run, &mut pack, ClimbOrder::Rock(Rappel));
}

#[test]
fn wall_decision_benchmark() {
    // Same pitch, effort and weather. Mirror an episode without drawing
    // further incidents. Rebuild the old half-speed save for comparison.
    let sample = |kind: &str, action: &str, legacy: bool, reload: bool| {
        let (mut j, mut run, mut pack) = start(ROUTES[0].anchors[0], "corde-escalade-60");
        let order = ClimbOrder::Rock(Climb);
        run.rt.control.set_intensity(65);
        j.step_climb(&mut run, &mut pack, order, true).unwrap();
        let q = json!({"episode":"test", "kind":kind,"choices":[]});
        j.follow_incident(&run, &q).unwrap();
        let answer = format!("test-{action}");
        j.decide(&mut run, &mut pack, &answer).unwrap();
        if legacy {
            let mut save = serde_json::to_value(&j).unwrap();
            let effect = save["events"]["effect"].as_object_mut().unwrap();
            effect.remove("wall_duration");
            effect.insert("cap".into(), json!(0.5));
            j = serde_json::from_value(save).unwrap();
        }
        let mut distance = 0.;
        for tick in 0..60 {
            if reload && tick == 30 {
                resume(&mut j, &mut run, &mut pack);
                assert_eq!(j.follow_incident(&run, &q).unwrap(), Some(answer.clone()));
                assert!(j.decide(&mut run, &mut pack, &answer).is_err());
            }
            distance += j
                .step_climb(&mut run, &mut pack, order, true)
                .unwrap()
                .travelled_3d_m;
        }
        let f = run.rt.visible_fatigue();
        eprintln!("{kind} {action} legacy={legacy} reload={reload}: {distance:.3} m arms={:.6} legs={:.6} mental={:.6}", f.arms,f.legs,f.mental);
        [distance, f.arms, f.legs, f.mental]
    };
    let old = sample("pump", "slow", true, false);
    let pump = sample("pump", "slow", false, false);
    assert!(pump[0] > old[0] && pump[1] < old[1] && pump[2] > old[2]);
    let rest = sample("pump", "rest", false, true);
    assert!(rest[0] == 0. && rest[1] < pump[1]);
    let vertigo = sample("vertigo", "slow", false, false);
    assert!(vertigo[3] > old[3]);
    let resumed = sample("vertigo", "slow", false, true);
    for (a, b) in resumed.into_iter().zip(vertigo) {
        assert!((a - b).abs() < 1e-8);
    }
    assert!(sample("snag", "slow", false, false)[1] > old[1]);
    assert!(sample("caught", "slow", false, false)[0] > sample("slip", "slow", false, false)[0]);
}
