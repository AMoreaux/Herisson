//! Same three-metre samples as the viewer on a deterministic climb.
use super::*;
use crate::{
    aventure::{refresh, HutNight, HutService, Itinerary, Journey, Supplies},
    physio::model::Conditions,
};

fn loaded(meals: usize) -> Player {
    let mut p = Player::new();
    for id in [
        "sac-alpinisme-35",
        FLASK,
        "tente-altitude",
        "duvet-montagne",
        "matelas-isolant",
        "rechaud-compact",
        "gaz-100",
        "briquet",
    ] {
        p.buy(id);
    }
    for _ in 0..meals {
        p.buy("ration-risotto");
    }
    p.ok(json!({"op":"fill"}));
    p.wait();
    p.run.rt.control.set_intensity(65);
    p
}

fn walk(plan: &mut Itinerary, trial: &mut Sortie, steps: usize, sleep: bool) -> (f64, Value) {
    let mut route = Supplies::new(trial);
    let at = Conditions {
        slope: 0.1,
        altitude_m: 1800.,
        moving: true,
        m_tech: 1.,
    };
    let mut seconds = 0.;
    let mut end = [0., 0., 1800.];
    for k in 1..=steps {
        end[0] = 3. * k as f64;
        seconds += route.project_leg(trial, at, end, 3.);
        plan.sample(trial, &route, None);
    }
    let weather = night::camp_weather(trial);
    let (report, arrival) = plan.finish_stage_with_arrival(
        trial,
        &route,
        seconds,
        None,
        sleep.then_some((end, weather)),
    );
    for key in ["glycogenG", "balanceMl", "legsPct"] {
        assert_eq!(json!(arrival)[key], report["arrival"][key]);
    }
    (seconds, report)
}

#[test]
fn itinerary_spends_only_the_carried_stock_on_paper() {
    let mut p = loaded(1);
    p.buy(BAR);
    p.wait();
    let before = json!(p.pack);
    let mut trial = p.run.clone();
    let j = Journey::default();
    let mut plan = Itinerary::new(&trial, &p.pack, &j);
    let (_, first) = walk(&mut plan, &mut trial, 1400, true);
    eprintln!("first {first}");
    assert_eq!(first["startMassG"], p.pack.mass_g());
    assert_eq!(first["leftG"], 0.);
    assert_eq!(first["leftMl"], 0);
    assert!(first["missingMl"].as_u64().unwrap() > 0);
    assert!(first["meal"].is_string());
    assert_eq!(
        first["arrival"]["massG"],
        p.pack.mass_g() - 500 - product(BAR).unwrap().g
    );
    let morning = &first["morning"];
    assert_eq!(
        morning["massG"],
        first["arrival"]["massG"].as_u64().unwrap()
            - 8
            - u64::from(product("ration-risotto").unwrap().g)
    );
    assert!(morning["glycogenG"].as_f64() > first["arrival"]["glycogenG"].as_f64());
    assert!(morning["legsPct"].as_f64() < first["arrival"]["legsPct"].as_f64());
    assert!(trial.rt.visible_fatigue().legs > 0.);
    assert!(trial.rt.hydration.as_ref().unwrap().balance_l() < 0.);
    let (_, next) = walk(&mut plan, &mut trial, 1400, true);
    assert_eq!(next["startMassG"], morning["massG"]);
    assert!(next["meal"].is_null());
    assert!(next["missingG"].as_f64().unwrap() > 0.);
    assert!(next["arrival"]["balanceMl"].as_f64() < morning["balanceMl"].as_f64());
    assert_eq!(json!(p.pack), before);
    assert_eq!(p.run.rt.session.distance_m, 0.);
    assert_eq!(p.run.rt.hydration.as_ref().unwrap().water_left_l(), 0.5);
    assert_eq!(p.run.rt.fuel.eaten_g, 0.);
    assert_eq!(j.history(), json!([]));
}

#[test]
fn stage_two_depends_on_dinner_and_weather_without_replaying_events() {
    let simulate = |meals, cold| {
        let mut p = loaded(meals);
        let mut plan = Itinerary::new(&p.run, &p.pack, &Journey::default());
        let weather = if cold {
            night_weather(-5., 52., 7.)
        } else {
            night_weather(16., 3., 0.)
        };
        refresh(&mut p.run, 1_798_675_200., weather);
        let (_, first) = walk(&mut plan, &mut p.run, 1600, true);
        let second = walk(&mut plan, &mut p.run, 1600, false);
        assert!(second.1.get("morning").is_none());
        (first, second)
    };
    let (warm, next) = simulate(1, false);
    let (wet, later) = simulate(1, true);
    let (empty, _) = simulate(0, false);
    eprintln!(
        "warm {warm}, wet {wet}, second {:?} vs {:?}",
        next.0, later.0
    );
    assert!(warm["recoveryPct"].as_u64() > wet["recoveryPct"].as_u64());
    assert!(warm["morning"]["glycogenG"].as_f64() > empty["morning"]["glycogenG"].as_f64());
    assert!(next.0 < later.0);
    assert_eq!((warm, next), simulate(1, false));
}

#[test]
fn short_stops_and_missing_shelters_never_grant_free_recovery() {
    let mut p = loaded(0);
    let mut plan = Itinerary::new(&p.run, &p.pack, &Journey::default());
    let (_, first) = walk(&mut plan, &mut p.run, 10, true);
    assert!(first["morning"].is_object());
    let (_, short) = walk(&mut plan, &mut p.run, 10, true);
    assert!(short["sleepWalkS"].as_f64().unwrap() > 0.);
    assert!(short.get("morning").is_none());
    let (_, long) = walk(&mut plan, &mut p.run, 1300, true);
    assert!(long["morning"].is_object());
    let mut bare = Player::new();
    let mut plan = Itinerary::new(&bare.run, &bare.pack, &Journey::default());
    let (_, stage) = walk(&mut plan, &mut bare.run, 500, true);
    assert!(stage.get("morning").is_none());
    assert!(bare.run.rt.session.distance_m > 1499.);
}

#[test]
fn itinerary_only_credits_powder_as_it_is_drunk_and_carries_pending_carbs() {
    let mut p = loaded(0);
    p.buy("maurten-drink-mix-160");
    p.wait();
    let mut trial = p.run.clone();
    let mut plan = Itinerary::new(&trial, &p.pack, &Journey::default());
    let (_, first) = walk(&mut plan, &mut trial, 400, false);
    let remaining = trial.rt.fuel.mixed_carbs_g();
    assert!(remaining > 0. && trial.rt.fuel.eaten_g > 0.);
    assert_eq!(first["leftG"], remaining.floor());
    assert!((remaining + trial.rt.fuel.eaten_g - 40.).abs() < 0.01);
    let (_, second) = walk(&mut plan, &mut trial, 1400, false);
    assert_eq!(second["leftG"], 0.);
    assert!(second["missingG"].as_f64().unwrap() > 0.);
    assert!((trial.rt.fuel.eaten_g - 40.).abs() < 0.01);
    assert_eq!(p.pack.count("maurten-drink-mix-160"), 1);
}

#[test]
fn first_leg_matches_gps_and_refill_does_not_cancel_earlier_shortage() {
    let p = loaded(0);
    let mut trial = p.run.clone();
    let mut plan = Itinerary::new(&trial, &p.pack, &Journey::default());
    let mut route = Supplies::new(&trial);
    let at = Conditions {
        slope: 0.1,
        altitude_m: 1800.,
        moving: true,
        m_tech: 1.,
    };
    let mut seconds = 0.;
    for k in 1..=1400 {
        seconds += route.project_leg(&mut trial, at, [3. * k as f64, 0., 1800.], 3.);
        plan.sample(&mut trial, &route, None);
    }
    let one_way = route.view(&p.run);
    let report = plan.finish_stage(&mut trial, &route, seconds, Some("Refuge"), None);
    assert_eq!(report["needG"], one_way["needG"]);
    assert_eq!(report["needMl"], one_way["needMl"]);
    assert!(report["missingMl"].as_u64().unwrap() > 0);
    assert_eq!(report["leftMl"], 500);
    assert_eq!(trial.rt.hydration.as_ref().unwrap().water_left_l(), 0.5);
    assert_eq!(report["arrival"]["massG"], p.pack.mass_g());
}

#[test]
fn projected_training_only_changes_the_runner_after_an_eligible_night() {
    let p = loaded(1);
    let journey = Journey::default();
    let before = json!(journey);
    let mut trial = p.run.clone();
    let mut plan = Itinerary::new(&trial, &p.pack, &journey);
    let (elapsed, _) = walk(&mut plan, &mut trial, 2000, false);
    assert!(elapsed > 3600.);
    assert_eq!(trial.rt.engine.athlete.vo2max, 40.);
    assert_eq!(trial.rt.profile.as_ref().unwrap().aptitudes.endurance, 0);
    let (_, first) = walk(&mut plan, &mut trial, 1, true);
    assert!(first["morning"].is_object());
    assert_eq!(trial.rt.engine.athlete.vo2max, 41.);
    assert!(trial.rt.profile.as_ref().unwrap().aptitudes.endurance >= 25);
    let profile = trial.rt.profile.clone();
    let (_, short) = walk(&mut plan, &mut trial, 1, true);
    assert!(short["sleepWalkS"].as_f64().unwrap() > 0.);
    assert_eq!(json!(trial.rt.profile), json!(profile));
    assert_eq!(json!(journey), before);
    assert_eq!(p.run.rt.engine.athlete.vo2max, 40.);
}

#[test]
fn guarded_night_matches_sleep_without_camp_gear_or_meals() {
    let p = Player::new();
    let mut trial = p.run.clone();
    trial.rt.fatigue.legs = 0.6;
    trial.rt.hydration.as_mut().unwrap().lost_l += 0.45;
    let mut actual = trial.clone();
    let mut journey = Journey::new_adventure();
    let mut plan = Itinerary::new(&trial, &p.pack, &journey);
    let route = Supplies::new(&trial);
    let pos = [0., 0., 1800.];
    let (report, arrival) = plan.finish_at_refuge(&mut trial, &route, 1., "Refuge", pos);
    assert_eq!(json!(arrival)["balanceMl"], -450);
    assert_eq!(report["refuge"], true);
    assert!(report["meal"].is_null() && report["recoveryPct"].is_null());
    assert_eq!(report["morning"]["massG"], p.pack.mass_g());
    Journey::balance_in_hut(&mut actual);
    journey.begin_rest("sleep", true).unwrap();
    assert!(journey.rest_frame(&mut actual, NIGHT));
    let expected = json!(crate::aventure_atlas::StageForm::read(&actual));
    for key in ["glycogenG", "balanceMl", "legsPct"] {
        assert_eq!(report["morning"][key], expected[key]);
    }
    assert_eq!(report["morning"]["balanceMl"], 0);
    assert_eq!(report["missingMl"], 450);
}

#[test]
fn forecast_charges_only_available_nights_and_never_touches_the_wallet() {
    let p = loaded(1);
    let mut trial = p.run.clone();
    let mut journey = Journey::new_adventure();
    journey.drops = 99;
    let mut plan = Itinerary::new(&trial, &p.pack, &journey);
    let pos = [0., 0., 1800.];
    for (day, missing) in [0, 1].into_iter().enumerate() {
        trial.rt.fatigue.legs = 0.6;
        let route = Supplies::new(&trial);
        let mut report = plan.finish_stage(&mut trial, &route, 32.5, Some("Refuge"), None);
        let stay = plan.project_refuge(&mut trial, &mut report, pos, HutNight::default(), false);
        assert_eq!((stay.cost, stay.remaining, stay.missing), (50, 49, missing));
        assert_eq!(report["morning"].is_object(), day == 0);
        assert_eq!(report["fills"], json!(["Refuge"]));
    }
    assert_eq!(trial.rt.fatigue.legs, 0.6);
    assert_eq!(plan.elapsed_s(), NIGHT + 20.);
    assert_eq!(journey.drops, 99);
}

#[test]
fn half_board_uses_both_meals_and_the_chosen_duration_only_during_service() {
    let p = Player::new();
    for hours in 4..=8 {
        let mut trial = p.run.clone();
        trial.rt.state.glycogen_g = 140.;
        trial.rt.fatigue.legs = 0.6;
        let mut actual = trial.clone();
        let mut journey = Journey::new_adventure();
        journey.drops = 100;
        let mut plan = Itinerary::new(&trial, &p.pack, &journey);
        let pos = [0., 0., 1800.];
        let night = HutNight {
            service: HutService::HalfBoard,
            hours,
        };
        let route = Supplies::new(&trial);
        let mut report = plan.finish_stage(&mut trial, &route, 0., Some("Refuge"), None);
        let closed = plan.project_refuge(&mut trial, &mut report, pos, night, false);
        assert!(closed.closed && !closed.available());
        assert_eq!(closed.remaining, 100);
        assert!(report["morning"].is_null());
        assert_eq!(trial.rt.fuel.eaten_g, actual.rt.fuel.eaten_g);
        let stay = plan.project_refuge(&mut trial, &mut report, pos, night, true);
        assert_eq!((stay.cost, stay.remaining, stay.missing), (100, 0, 0));
        assert_eq!(journey.drops, 100);
        Journey::balance_in_hut(&mut actual);
        journey
            .hut_service(&mut actual, "half-board", Some(true), true, &json!(hours))
            .unwrap();
        assert_eq!(
            plan.elapsed_s(),
            f64::from(hours) * 3600. / crate::aventure::SPEED
        );
        assert!(journey.rest_frame(&mut actual, plan.elapsed_s()));
        assert_eq!(journey.drops, stay.remaining);
        assert_eq!(
            crate::aventure_atlas::StageForm::read(&trial),
            crate::aventure_atlas::StageForm::read(&actual)
        );
        assert_eq!(trial.rt.fuel.eaten_g, actual.rt.fuel.eaten_g);
        assert_eq!(trial.rt.fuel.pending_g(), actual.rt.fuel.pending_g());
    }
}

#[test]
fn hut_leaves_the_only_dinner_for_camp_and_resets_the_walk_gate() {
    let p = loaded(1);
    let mut trial = p.run.clone();
    let mut plan = Itinerary::new(&trial, &p.pack, &Journey::new_adventure());
    let route = Supplies::new(&trial);
    let (hut, _) = plan.finish_at_refuge(&mut trial, &route, 60., "Refuge", [0., 0., 1800.]);
    assert_eq!(hut["fills"], json!(["Refuge"]));
    assert_eq!(hut["morning"]["massG"], p.pack.mass_g());
    let (_, short) = walk(&mut plan, &mut trial, 10, true);
    assert!(short["meal"].is_string());
    assert!(short["sleepWalkS"].as_f64().unwrap() > 0.);
    let (_, long) = walk(&mut plan, &mut trial, 1400, true);
    assert!(long["morning"].is_object());
    assert!(long["meal"].is_null());
}

#[test]
fn camp_survey_uses_the_real_preview_and_keeps_the_gear_private() {
    let mut p = loaded(1);
    refresh(&mut p.run, 1_798_675_200., night_weather(4., 50., 2.));
    let before = json!(p.pack);
    let wx = night::camp_weather(&p.run);
    let land = || CampGround {
        height: &|[x, _]| Some(1800. + 0.1 * x),
        ..flat_camp()
    };
    let survey = p
        .pack
        .survey_camp([0., 0.], |_| Some(land()), |_| true, |_| wx);
    let sites = p.pack.camp_sites(&p.run, &land());
    let candidates = sites["tente-altitude"].as_array().unwrap();
    let plan = json!(survey.plan);
    assert_eq!(plan["status"], "site");
    assert_eq!(plan["offset"], 0);
    let sector = candidates
        .iter()
        .find(|row| row["direction"] == plan["direction"])
        .unwrap();
    assert_eq!(plan["slope"], sector["slope"]);
    assert_eq!(
        sector["qualityPct"].as_u64(),
        candidates
            .iter()
            .filter_map(|row| row["qualityPct"].as_u64())
            .max()
    );
    let mut budget = Itinerary::new(&p.run, &p.pack, &Journey::default());
    let mut trial = p.run.clone();
    let mut report = json!({});
    budget.project_surveyed_camp(&mut trial, &mut report, survey);
    assert_eq!(report["recoveryPct"], sector["qualityPct"]);
    assert!(report["meal"].is_string() && report["morning"].is_object());
    assert_eq!(json!(p.pack), before);
}

#[test]
fn survey_distinguishes_unavailable_ground_from_a_blocked_pitch_and_missing_gear() {
    let p = loaded(1);
    let steep = |origin| {
        Some(CampGround {
            origin,
            height: &|[x, _]| Some(1800. + 0.25 * x),
            ..flat_camp()
        })
    };
    let bare = Player::new();
    let none = bare.pack.survey_camp(
        [0., 0.],
        |_| panic!("no terrain needed"),
        |_| true,
        |_| None,
    );
    assert_eq!(none.plan, CampPlan::NoShelter);
    let missing = p.pack.survey_camp([0., 0.], |_| None, |_| true, |_| None);
    assert_eq!(missing.plan, CampPlan::Unknown);
    let partial = p.pack.survey_camp(
        [0., 0.],
        |_| {
            Some(CampGround {
                height: &|[x, y]| (x == 0. && y == 0.).then_some(1800.),
                ..flat_camp()
            })
        },
        |_| true,
        |_| None,
    );
    assert_eq!(partial.plan, CampPlan::Unknown);
    let blocked = p.pack.survey_camp([0., 0.], steep, |_| true, |_| None);
    assert_eq!(blocked.plan, CampPlan::Blocked);
    let mut trial = p.run.clone();
    let mut budget = Itinerary::new(&trial, &p.pack, &Journey::default());
    for survey in [missing, partial, blocked] {
        let mut report = json!({});
        budget.project_surveyed_camp(&mut trial, &mut report, survey);
        assert!(report.get("meal").is_none() && report.get("morning").is_none());
    }
    let (_, next) = walk(&mut budget, &mut trial, 1400, true);
    assert!(next["meal"].is_string());
}

#[test]
fn survey_rejects_an_obstructed_approach_and_selects_a_nearby_stop() {
    let p = loaded(1);
    let ground = |origin| {
        Some(CampGround {
            origin,
            height: &|[x, _]| Some(1800. + 0.25 * x.clamp(-6., 6.)),
            ..flat_camp()
        })
    };
    let blocked = p.pack.survey_camp([0., 0.], ground, |_| false, |_| None);
    assert_eq!(blocked.plan, CampPlan::Blocked);
    let nearby = p
        .pack
        .survey_camp([0., 0.], ground, |[x, _]| x > 0., |_| None);
    assert!(matches!(nearby.plan, CampPlan::Site { offset: 12, .. }));
    assert!(nearby.point[0] > 0.);
}

fn plan_pitch(p: &Player, plan: &mut Itinerary, trial: &mut Sortie, options: CampOptions) -> Value {
    let survey = p
        .pack
        .survey_camp([0., 0.], |_| Some(flat_camp()), |_| true, |_| None);
    let mut report = json!({});
    let budget = plan.project_camp(trial, &mut report, survey, options);
    assert_eq!(json!(budget), report["campBudget"]);
    report
}

#[test]
fn dinner_coffee_and_light_follow_the_private_pack_across_stages() {
    let mut p = loaded(1);
    p.buy("ration-cafe");
    p.buy("lanterne-poche");
    p.wait();
    let before = json!(p.pack);
    let mut trial = p.run.clone();
    let mut plan = Itinerary::new(&trial, &p.pack, &Journey::default());
    let both = CampOptions {
        meals: CampMeals::Both,
        light: CampLight::Hour,
    };
    let mut blocked = json!({});
    let skipped = plan.project_camp(
        &mut trial,
        &mut blocked,
        CampSurvey::unknown([0., 0.]),
        both,
    );
    assert_eq!(skipped.options, both);
    assert!(skipped.usage.is_none());
    let first = plan_pitch(&p, &mut plan, &mut trial, both);
    let usage = &first["campBudget"]["usage"];
    assert_eq!(usage["dinner"]["served"], "Risotto aux champignons");
    assert_eq!(usage["breakfast"]["served"], "Café et tartines");
    assert_eq!(usage["gasUsedG"], 16);
    assert_eq!(usage["gasLeftG"], 84);
    assert_eq!(usage["ignitionsLeft"], 98);
    assert_eq!(usage["dinnersLeft"], 0);
    assert_eq!(usage["breakfastsLeft"], 0);
    assert_eq!(usage["lantern"]["leftS"], 7 * 3600);
    assert_eq!(first["morning"]["massG"], p.pack.mass_g() - 350 - 300 - 16);
    assert_eq!(trial.rt.fuel.eaten_g, 110.);
    let (_, next) = walk(&mut plan, &mut trial, 1400, false);
    assert_eq!(next["startMassG"], first["morning"]["massG"]);
    let second = plan_pitch(&p, &mut plan, &mut trial, both);
    let stock = &second["campBudget"]["usage"];
    assert!(stock["dinner"]["missing"].is_string());
    assert!(stock["breakfast"]["missing"].is_string());
    assert_eq!(stock["gasUsedG"], 0);
    assert_eq!(stock["ignitionsLeft"], 98);
    assert_eq!(stock["lantern"]["leftS"], 6 * 3600);
    assert_eq!(json!(p.pack), before);
}

#[test]
fn breakfast_requires_a_wake_and_its_own_fuel_and_ignition() {
    for (gas, sparks, missing) in [(12, 2, "gaz"), (16, 1, "allumettes")] {
        let mut p = loaded(1);
        p.buy("ration-cafe");
        p.wait();
        p.pack.stock.get_mut("gaz-100").unwrap().spent = 100 - gas;
        p.pack.stock.get_mut("briquet").unwrap().spent = 100 - sparks;
        let mut trial = p.run.clone();
        let mut plan = Itinerary::new(&trial, &p.pack, &Journey::default());
        let report = plan_pitch(
            &p,
            &mut plan,
            &mut trial,
            CampOptions {
                meals: CampMeals::Both,
                light: CampLight::Overnight,
            },
        );
        let usage = &report["campBudget"]["usage"];
        assert!(usage["breakfast"]["missing"]
            .as_str()
            .unwrap()
            .contains(missing));
        assert_eq!(usage["breakfastsLeft"], 1);
        assert_eq!(usage["gasLeftG"], gas - 8);
        assert_eq!(usage["ignitionsLeft"], sparks - 1);
        assert_eq!(usage["lantern"]["usedS"], 0);
        assert_eq!(usage["lantern"]["needS"], 28800 + 240);
    }
    let mut p = loaded(0);
    p.buy("ration-cafe");
    p.wait();
    let mut trial = p.run.clone();
    let mut plan = Itinerary::new(&trial, &p.pack, &Journey::default());
    let first = plan_pitch(&p, &mut plan, &mut trial, CampOptions::default());
    assert!(first["campBudget"]["usage"]["dinner"]["missing"].is_string());
    let second = plan_pitch(
        &p,
        &mut plan,
        &mut trial,
        CampOptions {
            meals: CampMeals::Breakfast,
            light: CampLight::Off,
        },
    );
    assert!(second["sleepWalkS"].is_number());
    let stock = &second["campBudget"]["usage"];
    assert!(stock["breakfast"].is_null());
    assert_eq!(stock["breakfastsLeft"], 1);
    assert_eq!(stock["gasLeftG"], 100);
}

#[test]
fn depleted_lantern_and_skipped_meals_never_draw_on_reserve_stock() {
    let mut p = loaded(1);
    p.buy("lanterne-poche");
    p.buy("lanterne-camp");
    p.ok(json!({"op":"move","id":"lanterne-camp","slot":"reserve"}));
    p.wait();
    p.pack.stock.get_mut("lanterne-poche").unwrap().spent = 8 * 3600 - 20;
    let mut trial = p.run.clone();
    let mut plan = Itinerary::new(&trial, &p.pack, &Journey::default());
    let options = CampOptions {
        meals: CampMeals::None,
        light: CampLight::HalfHour,
    };
    let first = plan_pitch(&p, &mut plan, &mut trial, options);
    let stock = &first["campBudget"]["usage"];
    assert_eq!(stock["lantern"]["usedS"], 20);
    assert_eq!(stock["lantern"]["needS"], 1800);
    assert_eq!(stock["lantern"]["leftS"], 0);
    assert_eq!(stock["dinnersLeft"], 1);
    assert_eq!(stock["gasUsedG"], 0);
    let second = plan_pitch(&p, &mut plan, &mut trial, options);
    assert_eq!(second["campBudget"]["usage"]["lantern"]["usedS"], 0);
    assert_eq!(p.pack.stock["lanterne-poche"].spent, 8 * 3600 - 20);
}

#[test]
fn collective_ice_checks_the_active_pair_without_blocking_individual_travel() {
    let mut p = Player::new();
    let mut journey = Journey::default();
    // Estasen is a narrow crossing. Both endpoints and the midpoint are outside.
    let paths = [
        ([[3250., -3214.], [3305., -3214.]], [3260., -3214.]),
        ([[3200., -2400.], [3204., -2400.]], [3202., -2400.]),
        ([[3070., -2879.], [3090., -2879.]], [3080., -2879.]),
    ];
    let check = |j: &Journey, p: &Player, missing: Option<&str>| {
        for (path, point) in paths {
            let gps = j.route_plan(&p.run, &path, &p.pack, RouteGear::default());
            assert_eq!(gps["partyIce"], true);
            assert!(gps["firstBlock"].is_null());
            assert!(j.strict_segment(&p.run, path[0], path[1]).is_ok());
            let gate = j.party_gate(&p.run, point);
            assert_eq!(gate["minimum"], gps["minimum"]);
            assert_eq!(gate["reason"].is_string(), missing.is_some(), "{gate}");
            let tools = gps["gear"]["compatibleTools"].as_array().unwrap();
            assert!(tools.contains(&json!("petzl-summit-evo-52")));
            assert!(!tools.contains(&json!("petzl-ride-45")));
            assert!(!tools.contains(&json!("petzl-leopard-flexlock")));
            if let Some(word) = missing {
                assert!(gps["partyAdvice"].as_str().unwrap().contains(word), "{gps}");
            } else {
                assert!(gps["partyAdvice"].is_null(), "{gps}");
            }
        }
    };
    journey.prepare(&mut p.run, 2, 4);
    check(&journey, &p, Some("crampons"));
    for id in ["sac-alpinisme-35", "simond-makalu-12-auto", "petzl-ride-45"] {
        p.buy(id);
        p.wait();
    }
    p.ok(json!({"op":"buy","id":"petzl-summit-evo-52","slot":"bag"}));
    p.wait();
    check(&journey, &p, Some("piolet"));
    p.ok(json!({"op":"move","id":"petzl-ride-45","slot":"bag"}));
    p.wait();
    p.ok(json!({"op":"move","id":"petzl-summit-evo-52","slot":"hand"}));
    p.wait();
    check(&journey, &p, None);
}
