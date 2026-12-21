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
fn wet_technical_fast_descents_are_riskier_without_triple_multiplier() {
    let mut run = runner();
    run.rt.control.set_intensity(65);
    let mut env = super::super::conditions::Environment::default();
    env.visibility = 1.;
    let baseline = risks(&run, env, 1., -0.1, 1.);
    assert_eq!(baseline.fall, 1. / 250000.);
    run.rt.control.set_intensity(90);
    let fast = risks(&run, env, 1., -0.1, 1.).fall;
    env.rain = true;
    let wet = risks(&run, env, 1., -0.1, 1.).fall;
    assert!(fast > baseline.fall && wet > fast);
    env.visibility = 0.1;
    assert!(risks(&run, env, 1., -0.1, 1.3).fall > wet);
    assert_eq!(risks(&run, env, 0., -0.1, 1.3).fall, 0.);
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
    assert!(j.resting());
    assert!(j.distress(&run).is_null());
    assert!(!j.advance_distress(&run, 60.));
    assert!(!j.rescue(&mut run, pos, false));
}

#[test]
fn a_carried_first_aid_kit_shortens_recovery_only_on_request_after_a_fall() {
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
    assert!(j.rescue_with_kit(&mut run, pos, &mut pack, false).is_err());
    assert_eq!(pack.count("trousse"), 1);
    j.events.open(Incident::Fall, run.clock_s);
    assert_eq!(j.incident()["choices"], json!([]));
    j.rescue_with_kit(&mut run, pos, &mut pack, false).unwrap();
    assert_eq!(pack.count("trousse"), 0);
    assert_eq!(j.rest_info()["remaining"], 10.);
    assert!(j.rest_frame(&mut run, 10.));
}
