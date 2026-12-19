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

#[test]
fn heat_cold_rapid_ascent_and_gut_distress_are_observed() {
    use crate::physio::thermique::ThermalWeather;
    let mut run = runner();
    let mut state = Events::default();
    let env = super::super::conditions::Environment::default();
    for (temp, kind) in [(42., Incident::Heat), (-12., Incident::Cold)] {
        run.rt.thermal.as_mut().unwrap().weather = Some(ThermalWeather {
            t_c: temp,
            rh_pct: 70.,
            wind_mps: 5.,
            precip_mm_h: 0.,
        });
        for t in 1..=1000 {
            run.clock_s = t;
            state.observe(&run, env, 0., 0., 0., 1800., 1.);
            if state.pending.is_some() {
                break;
            }
        }
        assert_eq!(state.pending.as_ref().unwrap().kind, kind);
        state = Events::default();
    }
    run.rt.thermal.as_mut().unwrap().weather = None;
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
