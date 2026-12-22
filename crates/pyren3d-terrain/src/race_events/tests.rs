use super::*;

fn config(bib: u8) -> Config {
    Config {
        mode: Mode::Realiste,
        seed: 912345,
        bib,
        injury_rules: None,
        cramp_rules: None,
    }
}

fn point(at: u32) -> Point {
    Point { at, m: at * 2 }
}

#[test]
fn continuous_conditions_create_one_episode_even_across_repeated_ticks() {
    let mut engine = Engine::new(config(1));
    for at in [1, 2, 2, 3, 4, 5, 6, 7] {
        engine.observe(
            point(at),
            Kind::Precipitation,
            (2..5).contains(&at) || at == 7,
            0,
        );
    }
    let log = engine.journal();
    assert_eq!(log.len(), 2);
    assert_eq!(log[0].start, point(2));
    assert_eq!(log[0].end, Some(point(5)));
    assert_eq!(log[1].start, point(7));
    assert_ne!(log[0].id, log[1].id);
    assert_eq!(log[1].end, None);
}

#[test]
fn cooldown_is_local_to_a_kind_and_finishing_closes_only_open_episodes() {
    let mut engine = Engine::new(config(1));
    engine.observe(point(1), Kind::Blister, true, 10);
    engine.observe(point(2), Kind::Blister, false, 10);
    engine.observe(point(11), Kind::Blister, true, 10);
    engine.observe(point(11), Kind::Digestion, true, 0);
    engine.observe(point(12), Kind::Blister, true, 10);
    engine.finish(point(13));
    engine.finish(point(14));
    let log = engine.journal();
    assert_eq!(log.len(), 3);
    assert_eq!(log[0].end, Some(point(2)));
    assert!(!log[0].truncated && log[1].truncated && log[2].truncated);
    assert_eq!(log[1].kind, Kind::Digestion);
    assert_eq!(log[2].start, point(12));
    assert_eq!(log[1].end, Some(point(13)));
    assert_eq!(log[2].end, Some(point(13)));
}

#[test]
fn draws_are_keyed_by_race_kind_second_and_scope_not_polling_order() {
    let a = config(1);
    let b = config(2);
    assert_eq!(a.draw(Kind::Storm, 12), b.draw(Kind::Storm, 12));
    let fall = a.draw(Kind::Fall, 12);
    assert_eq!(fall, 0.311132693623836);
    assert_ne!(fall, b.draw(Kind::Fall, 12));
    assert_ne!(fall, a.draw(Kind::Fall, 13));
    assert_ne!(fall, a.draw(Kind::Blister, 12));
    assert_ne!(fall, Config { seed: 123, ..a }.draw(Kind::Fall, 12));
    assert_eq!(fall, config(1).draw(Kind::Fall, 12));
    assert!((0.0..1.0).contains(&fall));
}

#[test]
fn the_mode_selects_the_risk_threshold_without_rerolling() {
    let normal = Engine::new(config(1));
    let adventure = Engine::new(Config {
        mode: Mode::Aventure,
        ..config(1)
    });
    // The pinned draw is between these synthetic thresholds.
    assert!(!normal.check_risk(Kind::Fall, 12, 0.3, 0.4));
    assert!(adventure.check_risk(Kind::Fall, 12, 0.3, 0.4));
    assert!(!adventure.check_risk(Kind::Fall, 12, 1.0, 0.0));
    assert!(normal.check_risk(Kind::Fall, 12, 1.0, 0.0));
}

use crate::physio::nutrition::{GutState, Nutrition};

fn gut(state: GutState) -> Nutrition {
    Nutrition {
        gut_state: state,
        ..Default::default()
    }
}

#[test]
fn one_decision_per_episode_even_during_vomiting_and_recovery() {
    let mut engine = Engine::new(config(1));
    let mut step = |at, state| engine.digest(point(at), &gut(state), Choice::Slow);
    step(1, GutState::Bloating);
    step(2, GutState::Nausea);
    step(3, GutState::Vomiting);
    step(4, GutState::Recovering);
    assert_eq!(engine.journal().len(), 1);
    let episode = &engine.journal()[0];
    assert_eq!(episode.start, point(2));
    let d = episode.digestion.as_ref().unwrap();
    assert_eq!(serde_json::to_value(d).unwrap()["deadline"], 122);
    assert!(d.vomited);
    assert_eq!(d.vomit, Some(point(3)));
    assert!(d.decision.is_none());
    assert!(engine.answer(2, 5, Choice::Rest).is_err());
    engine.answer(1, 5, Choice::Slow).unwrap();
    assert!(engine.answer(1, 6, Choice::Rest).is_err());
    assert_eq!(engine.active_choice(), Some(Choice::Slow));
    assert_eq!(
        engine.digest(point(122), &gut(GutState::Nausea), Choice::Slow),
        None
    );
    engine.digest(point(123), &gut(GutState::Comfortable), Choice::Slow);
    assert_eq!(engine.active_choice(), None);
    assert_eq!(engine.journal()[0].end, Some(point(123)));
}

#[cfg(not(target_arch = "wasm32"))]
#[test]
fn restored_incident_keeps_its_pending_choice_and_original_deadline() {
    let mut engine = Engine::new(config(2));
    let sick = gut(GutState::Nausea);
    engine.digest(point(10), &sick, Choice::Rest);
    let journal = serde_json::to_value(engine.journal()).unwrap();
    assert!(journal[0].get("truncated").is_none());
    let saved = rmp_serde::to_vec_named(&engine).unwrap();
    let mut resumed: Engine = rmp_serde::from_slice(&saved).unwrap();
    assert_eq!(serde_json::to_value(resumed.journal()).unwrap(), journal);
    assert_eq!(resumed.digest(point(129), &sick, Choice::Slow), None);
    assert_eq!(
        resumed.digest(point(130), &sick, Choice::Slow),
        Some(Choice::Rest)
    );
}

#[test]
fn decision_at_deadline_is_automatic_once_and_recovery_can_cancel_it() {
    let mut engine = Engine::new(config(2));
    let sick = gut(GutState::Nausea);
    engine.digest(point(10), &sick, Choice::Rest);
    engine.digest(point(12), &gut(GutState::Comfortable), Choice::Rest);
    assert!(engine.answer(1, 13, Choice::Slow).is_err());
    engine.digest(point(20), &sick, Choice::Rest);
    assert_eq!(engine.digest(point(139), &sick, Choice::Rest), None);
    assert!(engine.answer(2, 140, Choice::Slow).is_err());
    assert_eq!(
        engine.digest(point(140), &sick, Choice::Rest),
        Some(Choice::Rest)
    );
    assert_eq!(engine.digest(point(141), &sick, Choice::Rest), None);
    let d = engine.journal()[1]
        .digestion
        .as_ref()
        .unwrap()
        .decision
        .unwrap();
    assert!(d.automatic);
    assert_eq!(d.at, 140);
    assert!(engine.journal()[0]
        .digestion
        .as_ref()
        .unwrap()
        .decision
        .is_none());
}

#[test]
fn the_variable_shower_is_shared_across_bibs_and_varies_between_races() {
    let a = config(1);
    let b = config(10);
    assert_eq!(a.shower_delay(), b.shower_delay());
    assert!((0..=1800).contains(&a.shower_delay()));
    assert_ne!(
        a.shower_delay(),
        Config { seed: 912346, ..a }.shower_delay()
    );
}

#[test]
fn gusts_have_hysteresis_and_a_separate_deadline_from_rain() {
    use WeatherChoice::*;
    let mut engine = Engine::new(config(1));
    let policy = WeatherPolicy {
        rain: Jacket,
        gust: Slow,
        clearing: None,
    };
    engine.weather(point(1), true, 29., false, policy);
    engine.weather(point(4), true, 30., false, policy);
    engine.weather(point(5), true, 29., false, policy);
    assert_eq!(engine.journal().len(), 2);
    assert!(engine.answer_weather(2, 6, Jacket).is_err());
    assert!(engine.answer_weather(1, 6, Rest).is_err());
    engine.answer_weather(1, 7, Slow).unwrap();
    assert!(engine.answer_weather(1, 8, Continue).is_err());
    assert_eq!(engine.weather_cap(), Some(60));
    assert_eq!(
        engine.weather(point(121), true, 29., false, policy),
        [None, None, None]
    );
    assert_eq!(
        engine.weather(point(124), true, 29., false, policy),
        [None, Some((2, Slow)), None]
    );
    assert!(engine.answer_weather(2, 124, Continue).is_err());
    assert_eq!(engine.weather_cap(), Some(50));
    engine.weather(point(125), true, 25., false, policy);
    assert_eq!(engine.weather_cap(), Some(60));
    engine.weather(point(126), false, 29., false, policy);
    assert_eq!(engine.weather_cap(), None);
    assert_eq!(engine.journal()[1].end, Some(point(125)));
}

#[test]
fn a_short_shower_ends_without_applying_a_stale_response() {
    use WeatherChoice::*;
    let mut engine = Engine::new(config(1));
    let policy = WeatherPolicy {
        rain: Jacket,
        gust: Rest,
        clearing: None,
    };
    engine.weather(point(1), true, 0., false, policy);
    engine.weather(point(10), false, 0., false, policy);
    assert!(engine.answer_weather(1, 11, Jacket).is_err());
    assert_eq!(
        engine.weather(point(121), false, 0., false, policy),
        [None, None, None]
    );
    assert!(engine.journal()[0]
        .weather
        .as_ref()
        .unwrap()
        .decision
        .is_none());
}

fn both(choice: InjuryChoice) -> InjuryPolicy {
    InjuryPolicy {
        fall: choice,
        blister: choice,
    }
}

#[test]
fn injuries_require_movement_and_the_right_exposure() {
    let dry = Exposure {
        metres: 1.,
        ..Default::default()
    };
    let mut runner = Engine::new(Config {
        seed: 73298,
        ..config(1)
    });
    let now = point(4000);
    runner.injury(now, Exposure::default(), both(InjuryChoice::Slow));
    runner.injury(Point { m: 2999, ..now }, dry, both(InjuryChoice::Slow));
    assert!(runner.journal().is_empty());
    runner.injury(now, dry, both(InjuryChoice::Slow));
    assert_eq!(runner.journal()[0].kind, Kind::Blister);
    assert_eq!(runner.injury_cap(), Some(60));
    assert!(runner.answer_injury(2, 4010, InjuryChoice::Rest).is_err());
    assert_eq!(runner.answer_injury(1, 4010, InjuryChoice::Rest), Ok(120));
    assert!(runner.answer_injury(1, 4010, InjuryChoice::Rest).is_err());
    assert_eq!(runner.injury(point(4120), dry, both(InjuryChoice::Slow)), 0);
    runner.injury(point(4130), dry, both(InjuryChoice::Slow));
    assert_eq!(runner.journal()[0].end, Some(point(4130)));
    assert_eq!(runner.injury_cap(), None);
}

#[test]
fn a_fall_times_out_once_and_ends_on_the_simulation_clock() {
    let mut runner = Engine::new(Config {
        seed: 614323,
        ..config(1)
    });
    let mut step = Exposure {
        metres: 1.,
        ..Default::default()
    };
    runner.injury(point(4000), step, both(InjuryChoice::Slow));
    assert!(runner.journal().is_empty());
    step.slope = -0.15;
    runner.injury(point(4000), step, both(InjuryChoice::Slow));
    assert_eq!(runner.journal()[0].kind, Kind::Fall);
    runner.injury(point(4119), step, both(InjuryChoice::Slow));
    assert_eq!(runner.injury_cap(), Some(60));
    assert!(runner.answer_injury(1, 4120, InjuryChoice::Rest).is_err());
    runner.injury(point(4120), step, both(InjuryChoice::Slow));
    assert_eq!(runner.injury_cap(), Some(45));
    runner.injury(point(4600), step, both(InjuryChoice::Slow));
    assert_eq!(runner.injury_cap(), None);
    assert_eq!(runner.journal()[0].end, Some(point(4600)));
    for at in 4601..43200 {
        runner.injury(point(at), step, both(InjuryChoice::Slow));
    }
    assert_eq!(runner.journal().len(), 1);
}

#[test]
fn injury_rest_is_automatic_only_once_and_cannot_reopen_after_finish() {
    let mut runner = Engine::new(Config {
        seed: 73298,
        ..config(1)
    });
    let moving = Exposure {
        metres: 1.,
        ..Default::default()
    };
    runner.injury(point(4000), moving, both(InjuryChoice::Rest));
    assert_eq!(
        runner.injury(point(4120), Exposure::default(), both(InjuryChoice::Rest)),
        120
    );
    assert_eq!(
        runner.injury(point(4121), Exposure::default(), both(InjuryChoice::Rest)),
        0
    );
    runner.finish(point(4130));
    assert_eq!(runner.journal()[0].end, Some(point(4130)));
    assert!(runner.answer_injury(1, 4131, InjuryChoice::Slow).is_err());
}

#[test]
fn rain_darkness_tired_legs_and_adventure_raise_the_same_fall_risk() {
    // At 4000 s this bib draws 4.52 per million, just above the dry baseline.
    let falls = |mode, step| {
        let mut runner = Engine::new(Config {
            seed: 58774,
            mode,
            bib: 1,
            injury_rules: None,
            cramp_rules: None,
        });
        runner.injury(Point { at: 4000, m: 2900 }, step, both(InjuryChoice::Slow));
        runner
            .journal()
            .first()
            .is_some_and(|e| e.kind == Kind::Fall)
    };
    let dry = Exposure {
        metres: 1.,
        slope: -0.08,
        ..Default::default()
    };
    assert!(!falls(Mode::Realiste, dry));
    assert!(falls(Mode::Realiste, Exposure { rain: true, ..dry }));
    assert!(falls(Mode::Realiste, Exposure { unlit: true, ..dry }));
    assert!(falls(Mode::Realiste, Exposure { legs: 0.5, ..dry }));
    assert!(falls(Mode::Aventure, dry));
}

fn custom_rules() -> InjuryRules {
    // Use non-standard durations to detect accidental reliance on defaults.
    serde_json::from_value(serde_json::json!({
        "fall":{"slow":{"cap":44,"seconds":280},"steady":{"cap":52,"seconds":880},"restSeconds":65},
        "blister":{"slow":{"cap":46,"seconds":240},"steady":{"cap":54,"seconds":600},"restSeconds":33},
        "adventure":3
    })).unwrap()
}

#[test]
fn only_new_races_adjust_fall_risk_to_the_effective_effort() {
    // This draw is 4.52 per million. At 1 m the new rules give a range of 3 to 6.33.
    let falls = |rules, effort, metres, mode| {
        let config = Config {
            seed: 58774,
            mode,
            bib: 1,
            injury_rules: rules,
            cramp_rules: None,
        };
        let mut engine = Engine::new(config);
        let step = Exposure {
            effort: Some(effort),
            metres,
            slope: -0.10,
            ..Default::default()
        };
        engine.injury(Point { at: 4000, m: 2000 }, step, both(InjuryChoice::Slow));
        !engine.journal().is_empty()
    };
    let rules = Some(custom_rules());
    assert!(!falls(None, 80, 1., Mode::Realiste));
    assert!(falls(rules, 80, 1., Mode::Realiste));
    assert!(!falls(rules, 80, 0.8, Mode::Realiste));
    assert!(falls(rules, 100, 0.8, Mode::Realiste));
    assert!(!falls(None, 100, 0.8, Mode::Realiste));
    assert!(!falls(rules, 65, 1., Mode::Realiste));
    assert!(falls(rules, 65, 1.3, Mode::Realiste));
    assert!(!falls(rules, 50, 1.3, Mode::Realiste));
    assert!(falls(None, 65, 0.32, Mode::Aventure));
    assert!(!falls(rules, 65, 0.32, Mode::Aventure));
}

#[test]
fn injury_rules_use_the_race_snapshot_and_the_matching_offline_policy() {
    let rules = custom_rules();
    let policy = InjuryPolicy {
        fall: InjuryChoice::Slow,
        blister: InjuryChoice::Rest,
    };
    let step = Exposure {
        metres: 1.,
        slope: -0.15,
        ..Default::default()
    };
    let mut fall = Engine::new(Config {
        seed: 614323,
        injury_rules: Some(rules),
        ..config(1)
    });
    let mut blister = Engine::new(Config {
        seed: 73298,
        injury_rules: Some(rules),
        ..config(1)
    });
    for runner in [&mut fall, &mut blister] {
        runner.injury(point(4000), step, policy);
        assert_eq!(runner.injury_cap(), Some(60));
    }
    assert_eq!(blister.injury(point(4120), step, policy), 33);
    assert_eq!(blister.injury(point(4121), step, policy), 0);
    assert_eq!(fall.injury(point(4120), step, policy), 0);
    assert_eq!(fall.injury_cap(), Some(44));
    fall.injury(point(4400), step, policy);
    assert_eq!(fall.injury_cap(), None);
}

#[test]
fn clearing_is_only_offered_for_a_worn_shell_and_expires_before_a_new_shower() {
    use WeatherChoice::*;
    let mut engine = Engine::new(config(1));
    let policy = WeatherPolicy {
        rain: Continue,
        gust: Continue,
        clearing: Some(Remove),
    };
    engine.weather(point(1), true, 0., false, policy);
    engine.weather(point(10), false, 0., false, policy);
    engine.weather(point(15), false, 0., true, policy);
    assert_eq!(engine.journal().len(), 1);
    engine.weather(point(20), true, 0., true, policy);
    engine.weather(point(50), false, 0., true, policy);
    assert_eq!(engine.active_id(Kind::Clearing), Some(3));
    assert_eq!(
        engine.weather(point(170), true, 0., true, policy),
        [None; 3]
    );
    assert!(engine.answer_weather(3, 170, Remove).is_err());
    assert_eq!(engine.journal()[2].end, Some(point(170)));
    engine.weather(point(200), false, 0., true, policy);
    engine.weather(point(201), false, 0., false, policy);
    assert_eq!(engine.active_id(Kind::Clearing), None);
    let old = WeatherPolicy {
        clearing: None,
        ..policy
    };
    engine.weather(point(220), true, 0., true, old);
    engine.weather(point(230), false, 0., true, old);
    assert_eq!(engine.journal().len(), 6);
}

#[test]
fn manual_decisions_wait_for_the_runner_or_the_end_of_the_episode() {
    let mut engine = Engine::new(Config {
        seed: 73298,
        ..config(1)
    })
    .with_manual_decisions(true);
    let step = Exposure {
        metres: 1.,
        ..Default::default()
    };
    let policy = WeatherPolicy {
        rain: WeatherChoice::Jacket,
        gust: WeatherChoice::Rest,
        clearing: Some(WeatherChoice::Remove),
    };
    for at in [4000, 4120, 4300] {
        assert_eq!(engine.injury(point(at), step, both(InjuryChoice::Rest)), 0);
        assert_eq!(
            engine.digest(point(at), &gut(GutState::Nausea), Choice::Slow),
            None
        );
        assert_eq!(
            engine.weather(point(at), true, 31., false, policy),
            [None; 3]
        );
    }
    assert_eq!(engine.journal().len(), 4);
    for event in engine.journal() {
        let json = serde_json::to_string(event).unwrap();
        for field in ["fallback", "deadline", "decision"] {
            assert!(!json.contains(field), "{json}");
        }
    }
    assert_eq!(engine.injury_cap(), Some(60));
    assert_eq!(engine.answer_injury(1, 4300, InjuryChoice::Rest), Ok(120));
    engine.answer(2, 4300, Choice::Continue).unwrap();
    engine
        .answer_weather(3, 4300, WeatherChoice::Jacket)
        .unwrap();
    engine.weather(point(4301), false, 0., true, policy);
    assert!(engine.answer_weather(4, 4301, WeatherChoice::Slow).is_err());
    assert_eq!(
        engine.weather(point(4500), false, 0., true, policy),
        [None; 3]
    );
    engine
        .answer_weather(5, 4500, WeatherChoice::Remove)
        .unwrap();
}

fn cramp_step() -> Exposure {
    Exposure {
        metres: 1_000_000.,
        effort: Some(80),
        legs: 0.6,
        ..Default::default()
    }
}

#[test]
fn cramps_have_a_private_deadline_and_four_distinct_recoveries() {
    use CrampChoice::*;
    for (choice, duration, cap) in [
        (Slow, 240, Some(45)),
        (Walk, 90, Some(20)),
        (Rest, 60, None),
        (Continue, 360, Some(65)),
    ] {
        let mut engine = Engine::new(config(1));
        engine.cramp(point(2000), cramp_step(), Some(Slow));
        assert_eq!(engine.pace_limit(), Some((55, 1, true)));
        assert!(engine.answer_cramp(2, point(2001), choice).is_err());
        assert!(engine.answer_cramp(1, point(2120), choice).is_err());
        assert_eq!(
            engine.answer_cramp(1, point(2001), choice),
            Ok(if choice == Rest { 60 } else { 0 })
        );
        assert!(engine.answer_cramp(1, point(2002), Slow).is_err());
        assert_eq!(engine.pace_limit(), cap.map(|c| (c, 1, false)));
        engine.cramp(point(2001 + duration), cramp_step(), None);
        assert_eq!(engine.journal()[0].end, Some(point(2001 + duration)));
        assert_eq!(engine.pace_limit(), None);
    }
}

#[test]
fn cramps_require_live_motion_and_allow_only_one_relapse_after_recovery() {
    let mut engine = Engine::new(config(1));
    let policy = Some(CrampChoice::Rest);
    engine.cramp(point(100), cramp_step(), policy);
    engine.cramp(point(2000), Exposure::default(), policy);
    engine.cramp(point(2001), cramp_step(), None);
    assert!(engine.journal().is_empty());
    engine.cramp(point(2002), cramp_step(), policy);
    assert_eq!(
        engine.cramp(point(2122), Exposure::default(), None),
        Some((1, 60))
    );
    assert_eq!(engine.cramp(point(2123), Exposure::default(), policy), None);
    engine.cramp(point(2182), Exposure::default(), policy);
    engine.cramp(point(2781), cramp_step(), policy);
    assert_eq!(engine.journal().len(), 1);
    engine.cramp(point(2782), cramp_step(), policy);
    assert_eq!(
        serde_json::json!(engine.journal()[1])["cramp"]["relapse"],
        true
    );
    engine.cramp(point(2902), cramp_step(), policy);
    engine.cramp(point(2962), cramp_step(), policy);
    engine.cramp(point(4000), cramp_step(), policy);
    assert_eq!(engine.journal().len(), 2);
}

#[test]
fn an_unanswered_cramp_recovers_without_inventing_a_choice_or_blocking_relapse() {
    let mut engine = Engine::new(Config {
        cramp_rules: Some(CrampRules::SOLO),
        ..config(1)
    })
    .with_manual_decisions(true);
    let policy = Some(CrampChoice::Slow);
    engine.cramp(point(2000), cramp_step(), policy);
    engine.cramp(point(2299), cramp_step(), policy);
    assert_eq!(engine.pace_limit(), Some((40, 1, true)));
    engine.cramp(point(2300), cramp_step(), policy);
    assert_eq!(engine.pace_limit(), None);
    assert!(engine
        .answer_cramp(1, point(2300), CrampChoice::Walk)
        .is_err());
    let event = serde_json::json!(&engine.journal()[0]);
    assert!(event["cramp"]["decision"].is_null());
    assert_eq!(event["end"]["at"], 2300);
    engine.cramp(point(2899), cramp_step(), policy);
    assert_eq!(engine.journal().len(), 1);
    engine.cramp(point(2900), cramp_step(), policy);
    assert_eq!(engine.journal().len(), 2);
}
