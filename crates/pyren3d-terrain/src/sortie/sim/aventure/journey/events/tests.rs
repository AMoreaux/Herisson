use super::*;
use crate::{
    aventure::{restore, save, start},
    physio::{model::Surface, nutrition::GutState},
    sortie::sim::SimWeather,
};

fn runner() -> Sortie {
    start([0., 0., 3100.], 1780000000., SimWeather::None)
}

#[test]
fn ordinary_ground_is_safe_and_only_real_speed_counts() {
    let mut run = runner();
    let mut env = Environment::default();
    env.visibility = 1.;
    run.rt.control.set_intensity(100);
    for slope in [0., -0.08, -0.2, 0.2] {
        assert_eq!(risks(&run, env, 5., slope, 1.3).fall, 0.);
    }
    assert_eq!(risks(&run, env, 1., -0.5, 1.).fall, 0.);
    let fast = risks(&run, env, 2., -0.5, 1.).fall;
    assert!(fast > 0.);
    run.rt.control.set_intensity(30);
    assert_eq!(risks(&run, env, 2., -0.5, 1.).fall, fast);
    assert!(risks(&run, env, 2., -0.5, 1.3).fall > fast);
    env.rain = true;
    assert!(risks(&run, env, 2., -0.5, 1.).fall > fast);
    assert_eq!(risks(&run, env, 0., -0.8, 1.).fall, 0.);
}

#[test]
fn reload_while_deciding_cannot_reroll_or_charge_twice() {
    let mut run = runner();
    let mut j = Journey::default();
    let mut pack = Pack::default();
    j.drops = 500;
    for id in ["salomon-adv-skin-5", "pansement"] {
        pack.apply(
            &mut run,
            &mut j.drops,
            Some("refuge:way/220270171"),
            false,
            &json!({"op":"buy","id":id}),
        )
        .unwrap();
    }
    assert_eq!(pack.count("pansement"), 1);
    j.events.open(Incident::Blister, run.clock_s);
    let bytes = serde_json::to_string(&(j, pack, save(&run, &Default::default()))).unwrap();
    let (mut j, mut pack, snapshot): (Journey, Pack, _) = serde_json::from_str(&bytes).unwrap();
    let mut run = restore(snapshot, run.scene_unix_s(), SimWeather::None).unwrap();
    pack.attach(&mut run).unwrap();
    let pending = j.incident();
    j.step(
        &mut run,
        ManualInput {
            pos: [1., 0., 3100.],
            moved_m: 1.,
            slope: -0.1,
            surface: Surface::Rock,
            difficulty: None,
            boost: false,
        },
    );
    assert_eq!(j.incident(), pending);
    assert_eq!(run.clock_s, 0);
    let answer = pending["choices"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["item"] == "pansement")
        .unwrap()["id"]
        .as_str()
        .unwrap();
    j.decide(&mut run, &mut pack, answer).unwrap();
    assert_eq!(pack.count("pansement"), 0);
    assert!(!j.waiting());
    assert!(j.decide(&mut run, &mut pack, answer).is_err());
    assert_eq!(j.events.log.len(), 1);
}

// 14 July 2026 at 23:22 in the Pyrenees.
const SUMMER_NIGHT: f64 = 1_784_064_120.;

fn warm_jacket(time: f64) -> Sortie {
    use crate::physio::thermique::{tests::veste, ThermalWeather};
    let mut run = start([0., 0., 1800.], time, SimWeather::None);
    let params = &run.rt.engine.params.vetements;
    let t = run.rt.thermal.as_mut().unwrap();
    t.load_adventure(params, &[veste()]);
    t.layers[0].worn = true;
    t.weather = Some(ThermalWeather {
        t_c: 15.,
        rh_pct: 70.,
        wind_mps: 1.,
        precip_mm_h: 0.,
    });
    for _ in 0..60 {
        t.tick(params, 500., 1., 1.);
    }
    assert_eq!(t.state(), ThermalState::Chaud);
    run
}

fn observe_heat(events: &mut Events, run: &mut Sortie, seconds: u32) {
    for _ in 0..seconds {
        run.clock_s += 1;
        events.observe(run, Environment::default(), 0., 0., 0., 1800., 1.);
        if events.pending.is_some() {
            break;
        }
    }
}

#[test]
fn warming_up_on_the_cold_side_is_not_overheating() {
    let mut run = warm_jacket(SUMMER_NIGHT);
    let mut events = Events::default();
    // Net balance rises 0.9 points per minute, displayed as +1.1 °C/h.
    run.rt.thermal_loads.reading.cold = 0.20;
    for second in 1..=600 {
        run.rt.thermal_loads.reading.heat = f64::from(second) * 0.009 / 60.;
        observe_heat(&mut events, &mut run, 1);
    }
    assert!(events.pending.is_none());
}

#[test]
fn ambient_weather_and_mixed_loads_cannot_bypass_the_gauge() {
    let mut run = runner();
    let mut events = Events::default();
    for temp in [42., -12.] {
        run.rt.thermal.as_mut().unwrap().weather = Some(crate::physio::thermique::ThermalWeather {
            t_c: temp,
            rh_pct: 70.,
            wind_mps: 5.,
            precip_mm_h: 0.,
        });
        observe_heat(&mut events, &mut run, 1000);
        assert!(events.pending.is_none());
    }
    run.rt.thermal_loads.reading.heat = 0.65;
    run.rt.thermal_loads.reading.cold = 0.60;
    observe_heat(&mut events, &mut run, 600);
    assert!(events.pending.is_none());
}

#[test]
fn heat_requires_ten_consecutive_minutes_and_survives_reload() {
    let mut run = warm_jacket(SUMMER_NIGHT);
    let mut j = Journey::default();
    run.rt.thermal_loads.reading.heat = NET_HEAT;
    observe_heat(&mut j.events, &mut run, 599);
    run.rt.thermal_loads.reading.heat = NET_HEAT - 0.001;
    observe_heat(&mut j.events, &mut run, 1);
    run.rt.thermal_loads.reading.heat = NET_HEAT;
    observe_heat(&mut j.events, &mut run, 599);
    assert!(!j.waiting());
    let mut j: Journey = serde_json::from_value(serde_json::to_value(j).unwrap()).unwrap();
    j.resume_events();
    observe_heat(&mut j.events, &mut run, 1);
    assert_eq!(j.incident()["kind"], "heat");
    assert_eq!(j.incident()["choices"].as_array().unwrap().len(), 2);
    let care = format!("{}-{}-care", j.events.seed.unwrap(), run.clock_s);
    assert_eq!(
        j.decide(&mut run, &mut Pack::default(), &care),
        Err("Réponse inconnue ou expirée.")
    );
    let question = j.incident();
    let mut resumed: Journey = serde_json::from_value(serde_json::to_value(j).unwrap()).unwrap();
    resumed.resume_events();
    assert_eq!(resumed.incident(), question);
}

#[test]
fn extreme_daytime_weather_only_triggers_after_the_gauge_stays_hot() {
    use crate::weather::{ScenarioId, Source};
    let pos = [0., 0., 1800.];
    let mut values = ScenarioId::Chaud.scenario().values;
    values.t_c = 42.;
    values.elevation_m = pos[2];
    let weather = SimWeather::Fixed {
        values,
        source: Source::Scenario(ScenarioId::Chaud),
    };
    let mut run = start(pos, SUMMER_NIGHT - 10. * 3600., weather);
    let mut j = Journey::default();
    let mut hot_seconds = 0;
    for _ in 0..7200 {
        j.step(
            &mut run,
            ManualInput {
                pos,
                moved_m: 0.,
                slope: 0.,
                difficulty: None,
                surface: Surface::Normal,
                boost: false,
            },
        );
        let reading = run.rt.thermal_reading().unwrap();
        if reading.heat - reading.cold >= NET_HEAT {
            hot_seconds += 1;
        } else {
            hot_seconds = 0;
        }
        if j.waiting() {
            break;
        }
    }
    assert!(run.clock_s > 600);
    assert_eq!(hot_seconds, 600);
    assert_eq!(j.incident()["choices"][2]["item"], "creme");
}

#[test]
fn legacy_clothing_streaks_and_unobserved_seconds_do_not_count() {
    let mut run = warm_jacket(SUMMER_NIGHT);
    run.rt.thermal_loads.reading.heat = 0.55;
    let mut j = Journey::default();
    j.events.hot_s = 599;
    observe_heat(&mut j.events, &mut run, 599);
    assert!(!j.waiting());
    run.clock_s += 1;
    observe_heat(&mut j.events, &mut run, 1);
    assert_eq!(j.events.hot_s, 1);
    assert!(!j.waiting());
}

#[test]
fn legacy_heat_prompts_are_dropped_only_for_local_play() {
    let mut j = Journey::default();
    j.events.open(Incident::Heat, 600);
    let mut legacy = serde_json::to_value(j).unwrap();
    legacy["events"]["pending"]
        .as_object_mut()
        .unwrap()
        .remove("night");
    let mut j: Journey = serde_json::from_value(legacy).unwrap();
    let mut verified = j.clone();
    verified.bind_incident("prior", &Pack::default());
    j.resume_events();
    verified.resume_events();
    assert!(!j.waiting());
    assert!(j.events.log.is_empty());
    assert!(verified.waiting());
}

#[test]
fn rapid_ascent_and_gut_distress_are_observed() {
    let mut run = runner();
    let mut state = Events::default();
    let env = Environment::default();
    for t in 1..=1200 {
        run.clock_s = t;
        state.observe(&run, env, 1., 0.4, 0.4, 3100., 1.);
        if state.pending.is_some() {
            break;
        }
    }
    assert_eq!(state.pending.unwrap().kind, Incident::Altitude);
    state = Events::default();
    run.rt.nutrition.gut_state = GutState::Nausea;
    state.observe(&run, env, 0., 0., 0., 1800., 1.);
    assert_eq!(state.pending.unwrap().kind, Incident::Gut);
}

#[test]
fn only_a_resolved_local_gut_prompt_expires_during_absence() {
    for (kind, verified) in [
        (Incident::Gut, false),
        (Incident::Gut, true),
        (Incident::Injury, false),
    ] {
        let mut run = runner();
        let mut j = Journey::default();
        run.rt.nutrition.gut_load = 0.9;
        run.rt.nutrition.gut_state = GutState::Nausea;
        j.events.gut_alert = true;
        j.events.open(kind, run.clock_s);
        if verified {
            j.bind_incident("trip", &Pack::default());
        }
        let prompt = j.incident();
        j.recover_absence(&mut run, 60., false);
        assert_eq!(j.incident(), prompt);
        j.recover_absence(&mut run, 3600., false);
        if verified || kind != Incident::Gut {
            assert_eq!(j.incident(), prompt);
        } else {
            assert!(!j.waiting());
            assert!(!j.events.gut_alert);
        }
        assert!(j.events.log.is_empty());
        assert!(j.events.effect.is_none());
    }
}

#[test]
fn resolved_digestive_stop_releases_the_walker_and_preserves_the_log() {
    let mut run = runner();
    let mut j = Journey::default();
    j.events.open(Incident::Gut, run.clock_s);
    let prompt = j.incident();
    let stop = prompt["choices"][1]["id"].as_str().unwrap();
    j.decide(&mut run, &mut Pack::default(), stop).unwrap();
    assert!(j.stopped(&run));
    j.recover_absence(&mut run, 3600., false);
    assert!(!j.stopped(&run));
    assert_eq!(j.events.log.len(), 1);
}

#[test]
fn absence_keeps_a_verified_stop_when_the_answer_still_needs_replay() {
    let mut run = runner();
    let mut j = Journey::default();
    j.events.open(Incident::Gut, run.clock_s);
    j.bind_incident("trip", &Pack::default());
    let prompt = j.incident();
    let stop = prompt["choices"][1]["id"].as_str().unwrap();
    j.decide(&mut run, &mut Pack::default(), stop).unwrap();
    j.recover_absence(&mut run, 3600., false);
    assert!(j.stopped(&run));
    assert_eq!(
        j.follow_incident(&run, &prompt).unwrap().as_deref(),
        Some(stop)
    );
    assert_eq!(j.events.log.len(), 1);
}

#[test]
fn verified_question_survives_clock_skew_and_reconnect_without_recharging() {
    let mut server = runner();
    server.clock_s = 600;
    let mut local = start(
        [0., 0., 3100.],
        server.setup.start_unix_s + 0.240,
        SimWeather::None,
    );
    local.clock_s = 608;
    let mut host = Journey::default();
    host.events.seed = Some(123456);
    host.events.open(Incident::Cold, 600);
    let mut mirror = Journey::default();
    let mut pack = Pack::default();
    host.bind_incident("trip-a", &pack);
    let incident = host.incident();
    assert!(!incident.to_string().contains("123456"));
    assert_eq!(incident["choices"].as_array().unwrap().len(), 2);
    assert_eq!(mirror.follow_incident(&local, &incident).unwrap(), None);
    assert_eq!(mirror.incident(), incident);
    let answer = incident["choices"][1]["id"].as_str().unwrap();
    assert!(mirror.decide(&mut local, &mut pack, "other").is_err());
    mirror.decide(&mut local, &mut pack, answer).unwrap();
    let mut resumed: Journey =
        serde_json::from_value(serde_json::to_value(&mirror).unwrap()).unwrap();
    assert_eq!(
        resumed
            .follow_incident(&local, &incident)
            .unwrap()
            .as_deref(),
        Some(answer)
    );
    assert!(!resumed.waiting());
    assert_eq!(resumed.events.log.len(), 1);
    host.decide(&mut server, &mut pack, answer).unwrap();
    assert_eq!(host.effect(&server), mirror.effect(&local));
    assert_eq!(host.effect(&server)["remaining"], 60);
    assert!(host.decide(&mut server, &mut pack, answer).is_err());
    host.events.open(Incident::Heat, 600);
    host.bind_incident("trip-b", &pack);
    assert!(host.decide(&mut server, &mut pack, answer).is_err());
    assert!(host.waiting());
}

#[test]
fn verified_care_uses_both_inventories_once() {
    let mut run = runner();
    let mut host = Journey::default();
    let mut pack = Pack::default();
    host.drops = 500;
    for id in ["salomon-adv-skin-5", "pansement"] {
        pack.apply(
            &mut run,
            &mut host.drops,
            Some("refuge:way/220270171"),
            false,
            &json!({"op":"buy","id":id}),
        )
        .unwrap();
    }
    let mut remote_pack = pack.clone();
    let mut mirror = Journey::default();
    let mut local = runner();
    host.events.open(Incident::Blister, run.clock_s);
    host.bind_incident("trip", &pack);
    let incident = host.incident();
    mirror.follow_incident(&local, &incident).unwrap();
    let choice = incident["choices"][2]["id"].as_str().unwrap();
    assert!(mirror
        .decide(&mut local, &mut Pack::default(), choice)
        .is_err());
    assert!(mirror.waiting());
    mirror.decide(&mut local, &mut pack, choice).unwrap();
    assert_eq!(
        mirror
            .follow_incident(&local, &incident)
            .unwrap()
            .as_deref(),
        Some(choice)
    );
    host.decide(&mut run, &mut remote_pack, choice).unwrap();
    assert!(host.decide(&mut run, &mut remote_pack, choice).is_err());
    assert_eq!(host.effect(&run), mirror.effect(&local));
    assert_eq!(pack.count("pansement"), 0);
    assert_eq!(remote_pack.count("pansement"), 0);
    assert_eq!(host.events.log.len(), 1);
    assert_eq!(mirror.events.log.len(), 1);
}

#[test]
fn old_local_cold_prompt_is_dismissed_without_spending_an_item() {
    let mut j = Journey::default();
    j.events.open(Incident::Cold, 600);
    j.resume_events();
    assert!(!j.waiting());
    assert!(j.events.log.is_empty());
    assert!(j.incident().is_null());
    j.events.open(Incident::Cold, 600);
    j.bind_incident("prior", &Pack::default());
    j.resume_events();
    assert!(j.waiting());
}

#[test]
fn a_fall_freezes_progress_and_accepts_a_single_call_before_the_deadline() {
    let mut run = runner();
    let mut j = Journey::default();
    let mut pack = Pack::default();
    let pos = [0., 0., 1900.];
    j.drops = 230;
    j.events.open(Incident::Fall, run.clock_s);
    assert_eq!(j.distress_cause(&run), Some("chute"));
    assert_eq!(j.rescue_cost(&run), 230);
    assert!(j.stopped(&run));
    assert!(!j.advance_distress(&run, 59.9));
    assert!(j.decide(&mut run, &mut pack, "continue").is_err());
    assert!(j.rescue(&mut run, pos, false));
    assert_eq!(j.drops, 0);
    assert_eq!(j.history()[0]["cause"], "chute");
    assert_eq!(j.history()[0]["died"], false);
    assert!(!j.waiting());
    assert!(!j.resting());
    assert!(j.distress(&run).is_null());
    assert!(!j.advance_distress(&run, 60.));
    assert!(!j.rescue(&mut run, pos, false));
}

#[test]
fn rescue_after_a_fall_is_immediate_and_preserves_the_kit() {
    let mut run = runner();
    let mut j = Journey::default();
    let mut pack = Pack::default();
    j.drops = 500;
    pack.apply(
        &mut run,
        &mut j.drops,
        Some(crate::aventure_atlas::FIRST_HUT),
        false,
        &json!({"op":"buy","id":"trousse"}),
    )
    .unwrap();
    let pos = [0., 0., 1900.];
    assert_eq!(pack.count("trousse"), 1);
    j.events.open(Incident::Fall, run.clock_s);
    assert_eq!(j.incident()["choices"], json!([]));
    assert!(j.rescue(&mut run, pos, false));
    assert_eq!(pack.count("trousse"), 1);
    assert!(!j.resting());
}

#[test]
fn slope_traverse_ice_darkness_and_wind_change_exposure() {
    let mut env = Environment::default();
    env.visibility = 1.;
    let flat = Footing::default();
    let steep = Footing { cross: 0.8, ..flat };
    assert!(flat.hazard(-0.5, env, 0., 0.9).is_none());
    let tired = flat.hazard(-0.5, env, 0.8, 0.9).unwrap();
    assert!(tired.explain().contains("jambes fatiguées"));
    assert!(flat.hazard(-0.5, env, 0.8, 1.5).unwrap().factor > tired.factor);
    assert!(flat.hazard(0.7, env, 0., 1.5).is_some());
    let calm = steep.hazard(0., env, 0., 1.).unwrap();
    let ice = Footing {
        surface: Surface::Glacier,
        ..steep
    };
    assert!(ice.hazard(0., env, 0., 0.6).is_some());
    assert!(Footing {
        gear: Equip {
            crampons: true,
            ..Default::default()
        },
        ..ice
    }
    .hazard(0., env, 0., 0.6)
    .is_none());
    env.gust_kmh = 90.;
    assert!(steep.hazard(0., env, 0., 1.).unwrap().factor > calm.factor);
    env.visibility = 0.;
    assert!(flat.hazard(0., env, 1., 5.).is_none());
    assert!(Footing {
        surface: Surface::Water,
        ..steep
    }
    .hazard(-0.8, env, 1., 2.)
    .is_none());
}

#[test]
fn injury_requires_a_decision_then_heals_and_survives_reload() {
    let mut run = runner();
    let mut j = Journey::default();
    let mut pack = Pack::default();
    j.events.open(Incident::Injury, run.clock_s);
    assert_eq!(j.fall_at(run.clock_s), Some(Fall::Injury));
    assert!(j.distress_cause(&run).is_none());
    let choices = j.incident()["choices"].clone();
    assert!(j
        .decide(&mut run, &mut pack, choices[2]["id"].as_str().unwrap())
        .is_err());
    j.decide(&mut run, &mut pack, choices[1]["id"].as_str().unwrap())
        .unwrap();
    let saved = serde_json::to_string(&j).unwrap();
    let j: Journey = serde_json::from_str(&saved).unwrap();
    assert!(choices[1]["label"]
        .as_str()
        .unwrap()
        .ends_with("puis 1 m/s maximum pendant 90 s"));
    assert!(choices[2]["label"]
        .as_str()
        .unwrap()
        .ends_with("puis 1 m/s maximum pendant 35 s"));
    assert_eq!(j.events.cap(89), Some(0.));
    assert_eq!(j.events.cap(90), Some(1.));
    assert_eq!(j.events.cap(180), None);
}

#[test]
fn one_draw_selects_one_level_and_never_awards_a_second_fall_at_rest() {
    let mut run = runner();
    run.clock_s = 45;
    run.rt.control.set_intensity(65);
    let mut env = Environment::default();
    env.visibility = 1.;
    // On a dry 80% slope the thresholds are about 2.38, 9.42 and 20 per million.
    for (seed, kind) in [
        (47238762, Fall::Slide),
        (2061872, Fall::Injury),
        (137909, Fall::Stumble),
    ] {
        let mut j = Journey::default();
        j.events.seed = Some(seed);
        j.events.observe(&run, env, 0., -0.8, 0., 2000., 1.);
        assert_eq!(j.fall_at(45), None);
        j.events.observe(&run, env, 1., -0.8, 0., 2000., 1.);
        assert_eq!(j.fall_at(45), Some(kind));
        let restored: Journey = serde_json::from_str(&serde_json::to_string(&j).unwrap()).unwrap();
        let reason = restored.events.fall_reason.as_ref().unwrap();
        assert!(
            reason.contains("Descente raide")
                && reason.contains("pour mieux contrôler")
                && !reason.contains(char::is_numeric)
        );
        if kind != Fall::Stumble {
            assert_eq!(restored.incident()["fallReason"], *reason);
        }
        assert_eq!(j.waiting(), kind != Fall::Stumble);
        assert_eq!(j.fallen(), kind == Fall::Slide);
        if kind == Fall::Stumble {
            assert_eq!(j.events.cap(46), Some(0.65));
            assert_eq!(j.events.cap(50), None);
        }
    }
}

#[test]
fn grace_period_keeps_guidance_without_triggering_a_slide() {
    let mut run = runner();
    run.clock_s = 45;
    let mut j = Journey::default();
    j.events.seed = Some(47238762);
    j.events.cooldown = 600;
    let mut env = Environment::default();
    env.visibility = 1.;
    j.events.observe(&run, env, 1., -0.8, 0., 2000., 1.);
    let warning = j.footing_warning().unwrap();
    assert!(warning.contains("pour mieux contrôler"));
    assert!(!warning.contains(char::is_numeric));
    assert_eq!(j.fall_at(45), None);
    j.events.observe(&run, env, 0.5, -0.8, 0., 2000., 1.);
    assert_eq!(j.footing_warning(), None);
}

#[test]
fn occupied_hands_do_not_spend_care_or_block_rescue() {
    let mut run = runner();
    let mut j = Journey::default();
    let mut pack = Pack::default();
    j.drops = 50000;
    for id in [
        "salomon-adv-skin-5",
        "trousse",
        "pansement",
        "kiprun-trail-carbone-120",
    ] {
        pack.apply(
            &mut run,
            &mut j.drops,
            Some(crate::aventure_atlas::FIRST_HUT),
            false,
            &json!({"op":"buy","id":id}),
        )
        .unwrap();
    }
    assert!(pack.hands().iter().all(Option::is_some));
    j.events.open(Incident::Blister, run.clock_s);
    let q = j.incident();
    let choices = q["choices"].as_array().unwrap();
    let care = choices.iter().find(|c| c["item"] == "pansement").unwrap();
    assert_eq!(
        j.decide(&mut run, &mut pack, care["id"].as_str().unwrap()),
        Err("Libère tes deux mains.")
    );
    assert_eq!(pack.count("pansement"), 1);
    assert!(j.waiting());
    j.bind_incident("trip", &pack);
    assert!(j.incident()["choices"]
        .as_array()
        .unwrap()
        .iter()
        .all(|c| c["item"].is_null()));
    let answer = j.incident()["choices"][0]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    j.decide(&mut run, &mut pack, &answer).unwrap();
    j.events.open(Incident::Fall, run.clock_s);
    assert!(j.rescue(&mut run, [0., 0., 1900.], false));
    assert_eq!(pack.count("trousse"), 1);
}

#[test]
fn glacier_grip_follows_crampon_usage_independently_of_the_axe() {
    let mut env = Environment::default();
    env.visibility = 1.;
    let mut ice = Footing {
        surface: Surface::Glacier,
        cross: 0.8,
        ..Default::default()
    };
    let bare = ice.hazard(0., env, 0., 0.6).unwrap();
    ice.gear.crampons = true;
    ice.gear.piolet = true;
    ice.gear.usages.crampons.pente_raide = false;
    let wrong = ice.hazard(0., env, 0., 0.6).unwrap();
    assert_eq!(wrong.factor, bare.factor);
    assert_eq!(wrong.severity, bare.severity);
    assert!(wrong.explain().contains("Crampons inadaptés"));
    assert!(ice.has_grip(0.3));
    ice.gear.usages.crampons.pente_raide = true;
    ice.gear.piolet = false;
    assert!(ice.hazard(0., env, 0., 0.6).is_none());
    ice.gear.usages.crampons.glacier = false;
    assert!(!ice.has_grip(0.3));
    assert!(ice.hazard(0., env, 0., 0.6).is_some());
}

#[test]
fn alpine_decisions_survive_reload_and_apply_once() {
    for kind in [
        Incident::Strap,
        Incident::Skid,
        Incident::Bridge,
        Incident::Crevasse,
        Incident::AxeDrop,
        Incident::Fog,
        Incident::Squall,
    ] {
        for index in 0..2 {
            let mut j = Journey::default();
            let mut run = runner();
            j.events.open(kind, run.clock_s);
            let pending = j.incident();
            let mut j: Journey = serde_json::from_value(serde_json::to_value(j).unwrap()).unwrap();
            assert_eq!(j.incident(), pending);
            let id = pending["choices"][index]["id"].as_str().unwrap();
            let mut pack = Pack::default();
            j.decide(&mut run, &mut pack, id).unwrap();
            assert!(j.decide(&mut run, &mut pack, id).is_err());
            assert_eq!(
                j.events.cap(run.clock_s),
                Some(if index == 0 { 0. } else { 0.25 })
            );
            assert_eq!(j.events.log.len(), 1);
            assert_eq!(j.events.cap(run.clock_s + 311), None);
        }
    }
}

#[test]
fn poor_visibility_guidance_follows_actual_movement() {
    let mut env = Environment::default();
    env.visibility = 0.;
    let ground = Footing::default();
    for speed in [0., 0.11] {
        assert!(ground.hazard(0.88, env, 0.25, speed).is_none());
    }
    let warning = ground.hazard(0.88, env, 0.25, 1.).unwrap().warning();
    assert!(warning.contains("appuis") && warning.contains("relief"));
    assert!(!warning.contains(char::is_numeric));
}

#[test]
fn touchdown_uses_persistent_injury_and_rescue_decisions() {
    let run = runner();
    for (severity, expected) in [
        (0., None),
        (0.25, Some(Fall::Injury)),
        (0.6, Some(Fall::Slide)),
    ] {
        let mut j = Journey::default();
        j.landing_impact(&run, severity);
        let mut loaded: Journey = serde_json::from_value(serde_json::to_value(j).unwrap()).unwrap();
        loaded.resume_events();
        assert_eq!(loaded.fall_at(run.clock_s), expected);
        assert_eq!(loaded.distress_cause(&run).is_some(), severity >= 0.6);
        assert_eq!(loaded.stopped(&run), severity > 0.);
    }
}

#[test]
fn the_bank_does_not_trigger_a_traverse_warning_on_a_level_tread() {
    let mut run = runner();
    run.clock_s = 45;
    run.manual_ground = Some(Ground {
        theta_deg: 45.,
        ..Default::default()
    });
    let mut j = Journey::default();
    j.events.cooldown = 600;
    let mut env = Environment::default();
    env.visibility = 1.;
    j.events.observe(&run, env, 2., 0.1, 0., 2000., 1.);
    assert!(j.footing_warning().unwrap().contains("dévers"));
    run.on_trail_bed = true;
    j.events.observe(&run, env, 2., 0.1, 0., 2000., 1.);
    assert_eq!(j.footing_warning(), None);
    j.events.observe(&run, env, 2., -0.8, 0., 2000., 1.);
    assert!(j.footing_warning().unwrap().contains("descente"));
}
