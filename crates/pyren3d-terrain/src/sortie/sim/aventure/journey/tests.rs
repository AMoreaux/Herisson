use super::*;
use crate::{
    aventure::{restore, save, start, SPEED},
    aventure_atlas::FIRST_HUT,
    physio::{
        hydratation::Contenant,
        model::Surface,
        sac::{Article, Sac},
    },
    sortie::sim::SimWeather,
};

const NIGHT: f64 = 8. * 3600. / SPEED;
const NAP: f64 = 20. * 60. / SPEED;
const START: [f64; 3] = [0., 0., 1900.];
fn new() -> Sortie {
    start(START, 1780000000., SimWeather::None)
}

fn reload(j: &Journey, r: &Sortie) -> (Journey, Sortie) {
    let encoded = serde_json::to_string(&(j, save(r, &Default::default()))).unwrap();
    let (progress, checkpoint): (Journey, _) = serde_json::from_str(&encoded).unwrap();
    let run = restore(checkpoint, r.scene_unix_s(), SimWeather::None).unwrap();
    assert!(progress.valid(&run));
    (progress, run)
}

#[test]
fn the_board_can_hide_the_completed_ascent_challenge() {
    let run = new();
    let mut journey = Journey::default();
    assert_eq!(journey.ui(&run)["ascentPaid"], false);
    journey.ascent_paid = true;
    assert_eq!(journey.ui(&run)["ascentPaid"], true);
    assert!(!journey.pin("dplus1500"));
}

#[test]
fn effort_uses_integer_parts_across_saves() {
    let mut run = new();
    let mut j = Journey::default();
    for _ in 0..2 {
        let reading = |i: f64| (i * 5., i * 0.5);
        for i in 1..=1000 {
            j.credit(effort_units(
                reading(f64::from(i - 1)),
                reading(f64::from(i)),
            ));
        }
        run.clock_s += 1;
        j.outing.last_move = Some(run.clock_s);
        j.visit(&run, "hut", "Refuge", "refuge", 2100., false, true);
        j.visit(&run, "peak", "Pic", "sommet", 2900., false, false);
        assert_eq!(j.drops, if run.clock_s == 1 { 170 } else { 210 });
    }
    let origin = (0., 0.);
    let units: u64 = (0..1000)
        .map(|i| {
            let step = |x: i32| (10. * x as f64, 0.8 * x as f64);
            effort_units(step(i), step(i + 1))
        })
        .sum();
    assert_eq!(units, 70 * DROP);
    assert_eq!(effort_units(origin, (1000., 0.)), 3 * DROP);
    assert_eq!(effort_units(origin, (0., 100.)), 5 * DROP);
    let mut j = Journey::default();
    for _ in 0..5 {
        j.credit(DROP / 6);
    }
    let (mut j, _) = reload(&j, &new());
    assert_eq!(j.drops, 0);
    j.credit(DROP / 6);
    assert_eq!(j.drops, 1);
}

#[test]
fn rewards_apply_to_new_earnings_only_and_match_the_passport() {
    let run = new();
    let mut j = Journey::new_adventure();
    // Simulate an existing balance with half a drop from the previous rates.
    j.credit(50 * DROP + DROP / 2);
    j.outing.last_move = Some(run.clock_s);
    let (mut j, run) = reload(&j, &run);
    assert_eq!(j.drops, 350);
    assert_eq!(j.ui(&run)["earned"], 50);
    j.credit(effort_units((0., 0.), (200., 0.)));
    assert_eq!(j.drops, 351);
    for (id, kind, height, expected) in [
        ("lake", "lac", 2000., 20),
        ("pass", "col", 2100., 40),
        ("peak", "sommet", 2999., 100),
        ("high", "sommet", 3000., 150),
    ] {
        assert_eq!(j.visit(&run, id, id, kind, height, false, false), expected);
        assert_eq!(j.visit(&run, id, id, kind, height, false, false), 0);
    }
    assert!(j.pin("hut"));
    assert_eq!(
        j.visit(&run, "hut", "Refuge", "refuge", 1900., false, true),
        90
    );
    assert_eq!(j.observe(&run, "marmotte", "Marmotte"), 25);
    assert!(j.pin("isard"));
    assert_eq!(j.observe(&run, "isard", "Isard"), 55);
    let (mut j, run) = reload(&j, &run);
    assert_eq!(j.observe(&run, "isard", "Isard"), 0);
    assert_eq!(j.last_success(), &(2, "isard".into()));
    assert_eq!(j.drops, 831);
    let ui = j.ui(&run);
    assert_eq!(ui["earned"], 531);
    assert_eq!(ui["rewards"]["hut"], 90);
    assert_eq!(ui["rewards"]["isard"], 55);
    assert_eq!(ui["rewards"]["ascent"], 100);
    assert_eq!(ui["animals"][0]["reward"], 55);
}

#[test]
fn rest_readings_cover_each_simulated_second_even_in_a_single_frame() {
    let mut journey = Journey::default();
    let mut run = new();
    journey.begin_rest("sleep", true).unwrap();
    let mut readings = crate::sortie::vitals::Readings::default();
    let initial = readings.snapshot(&run);
    journey.rest_frame_observed(&mut run, 59. / SPEED, |s| readings.record(s));
    assert!(readings.snapshot(&run)["previous"].is_null());
    journey.rest_frame_observed(&mut run, 1. / SPEED, |s| readings.record(s));
    assert_eq!(readings.snapshot(&run)["previous"], initial["current"]);
}

#[test]
fn rescue_prefers_the_last_guarded_hut_even_after_a_revisit_and_reload() {
    let mut j = Journey::default();
    let run = new();
    assert_eq!(j.rescue_destination(), FIRST_HUT);
    assert_eq!(
        j.ui(&run)["destination"],
        json!({"id":FIRST_HUT,"name":"Hospice de France"})
    );
    j.outing.last_move = Some(run.clock_s);
    j.visit(&run, "a", "Refuge A", "refuge", 1900., false, true);
    j.visit(&run, "b", "Refuge B", "refuge", 2000., false, true);
    assert_eq!(j.rescue_destination(), "b");
    j.visit(&run, "a", "Refuge A", "refuge", 1900., false, true);
    j.visit(&run, "c", "Abri", "refuge", 2020., false, false);
    let (j, run) = reload(&j, &run);
    assert_eq!(j.rescue_destination(), "a");
    assert_eq!(j.ui(&run)["destination"]["name"], "Refuge A");
}

#[test]
fn rescue_is_quoted_without_debit_and_committed_exactly_once() {
    for (earned, balance, fee) in [(400, 400, 100), (400, 30, 30), (400, 0, 0), (4, 100, 100)] {
        let mut j = Journey::default();
        j.credit(earned * DROP);
        j.drops = balance;
        let mut run = new();
        run.rt.fatigue.legs = 0.6;
        run.rt.state.glycogen_g = 0.;
        run.rt.hydration.as_mut().unwrap().lost_l = 3.;
        assert_eq!(j.rescue_cost(&run), fee);
        assert_eq!(j.drops, balance);
        assert!(j.rescue(&mut run, START, false));
        assert!(!j.resting());
        assert_eq!(j.drops, balance - fee);
        let (mut j, mut run) = reload(&j, &run);
        assert!(!j.rescue(&mut run, START, false));
        assert_eq!(j.rescues, 1);
        assert_eq!(j.ui(&run)["last"]["fee"], fee);
        assert!(!j.resting());
        assert_eq!(j.drops, balance - fee);
        assert_eq!(j.rescue_cost(&run), (balance - fee).min(100));
        assert_eq!(run.rt.fatigue.sum(), 0.);
        assert!(run.rt.state.glycogen_g > 0.);
        assert_eq!(run.rt.hydration.as_ref().unwrap().deficit(), 0.);
        assert_eq!(run.rt.session.distance_m, 0.);
        assert!(j.destination().is_none());
        assert_eq!(j.rescue_destination(), FIRST_HUT);
        assert!(!j.visited(FIRST_HUT));
    }
}

#[test]
fn legacy_rescue_finishes_on_the_first_frame_without_advancing_time() {
    let mut j = Journey::default();
    let mut run = new();
    j.rest = Some(serde_json::from_value(json!({"kind":"recovery","remaining":95.})).unwrap());
    let before = run.scene_unix_s();
    assert!(j.rest_frame(&mut run, 0.016));
    assert!(!j.resting());
    assert_eq!(run.scene_unix_s(), before);
}

#[test]
fn abandon_carries_its_cause_and_never_credits_the_transfer() {
    let mut j = Journey::default();
    let mut run = new();
    j.step(
        &mut run,
        ManualInput {
            pos: [1., 0., 1900.],
            moved_m: 1.,
            slope: 0.,
            difficulty: None,
            surface: Surface::Normal,
            boost: false,
        },
    );
    j.visit(&run, "hut", "Refuge", "refuge", 1900., false, true);
    run.rt.resilience.retired = Some(crate::physio::resilience::Cause::Energy);
    run.end();
    assert!(j.rescue(&mut run, [123., 0., 2100.], true));
    assert_eq!(j.rescue_destination(), "hut");
    assert_eq!(j.drops, 0);
    assert_eq!(j.distance_m, 1.);
    assert_eq!(run.origin.unwrap().x, 123.);
    assert!(j.ui(&run)["last"]["cause"]
        .as_str()
        .unwrap()
        .contains("réserves"));
}

#[test]
fn another_night_at_the_hut_only_records_recovery() {
    let mut j = Journey::default();
    let mut run = new();
    j.step(
        &mut run,
        ManualInput {
            pos: [1., 0., 1900.],
            moved_m: 1.,
            slope: 0.,
            difficulty: None,
            surface: Surface::Normal,
            boost: false,
        },
    );
    j.begin_rest("sleep", true).unwrap();
    assert!(j.rest_frame(&mut run, NIGHT));
    let (mut j, mut run) = reload(&j, &run);
    assert_eq!(j.completed, 1);
    assert_eq!(j.history()[0]["activeS"], 1);
    assert!(j.history()[0]["elapsedS"].as_u64().unwrap() > 1);
    assert!(j.history()[0].get("restOnly").is_none());
    assert!(j.record("start", run.scene_unix_s()));
    j.activity.tick(0., 1900., 1900., false);
    j.begin_rest("sleep", true).unwrap();
    assert!(j.rest_frame(&mut run, NIGHT));
    let (j, run) = reload(&j, &run);
    assert_eq!(j.ui(&run)["completed"], 1);
    assert_eq!(j.camp_rest_options()["stage"], 3);
    assert!(j.recording().is_null());
    assert_eq!(j.recordings()[0]["end"], "Nuit");
    assert_eq!(j.recordings()[0]["at"], j.history()[1]["at"]);
    assert_eq!(j.history()[1]["activeS"], 0);
    assert_eq!(j.history()[1]["restOnly"], true);
    assert_eq!(j.longest_m, 1.);
    assert_eq!(j.last_stage().unwrap(), j.history()[0]);
    assert!(j.ui(&run)["last"]["restOnly"].as_bool().unwrap());
}

#[test]
fn hut_forecast_matches_both_services_without_spending_or_advancing_time() {
    use crate::{aventure::climate, sortie::vitals::Readings};
    let mut journey = Journey::new_adventure();
    let mut run = new();
    let now = 1_800_000_000.;
    run.rt.endurance.peripheral = 0.6;
    run.rt.resilience.damage = 0.4;
    run.rt.state.glycogen_g = 128.;
    run.rt.hydration.as_mut().unwrap().lost_l += 0.45;
    journey.rest_fraction = 0.75;
    let saved = json!((&journey, save(&run, &Default::default())));
    let nights = journey.hut_nights(&run, true, now, |at_ms| Some(at_ms / 1000.));
    let rows = nights.as_array().unwrap();
    assert_eq!(rows.len(), 5);
    assert_eq!(saved, json!((&journey, save(&run, &Default::default()))));
    assert!(
        rows[4]["sleep"]["current"]["legs"].as_i64() > rows[0]["sleep"]["current"]["legs"].as_i64()
    );
    for (i, row) in rows.iter().enumerate() {
        let hours = (4 + i) as u8;
        let seconds = f64::from(hours) * 3600. / SPEED;
        assert_eq!(row["hours"], hours);
        assert_eq!(row["seconds"], seconds);
        let wake = climate::game_time(now) + 3600. * f64::from(hours);
        assert!((row["scene"].as_f64().unwrap() - wake).abs() < 1e-6);
        assert_eq!(row["daylightS"], row["scene"]);
        assert!(row["weather"]["label"].is_string());
        for (op, key) in [("sleep", "sleep"), ("half-board", "halfBoard")] {
            let (mut j, mut trial) = (journey.clone(), run.clone());
            j.hut_service(&mut trial, op, Some(true), true, &json!(hours))
                .unwrap();
            assert!(j.rest_frame(&mut trial, seconds));
            let actual = Readings::default().snapshot(&trial);
            for field in ["current", "balanceMl", "digestingG", "absorbingMl"] {
                assert_eq!(row[key][field], actual[field], "{op} {hours} h · {field}");
            }
            assert_eq!(
                j.ui(&trial)["last"]["hutWake"],
                json!({"hours":hours,"breakfast":op == "half-board","dry":true})
            );
            assert!(json!(j)["history"][0].get("hutWake").is_none());
            assert!(j.last_stage().is_none());
        }
    }
    journey.drops = 0;
    let cold = journey.hut_nights(&run, false, now, |_| None);
    assert!(cold[0]["halfBoard"].is_null());
    assert_eq!(cold[0]["sleep"], rows[0]["sleep"]);
    assert!(cold[0]["daylightS"].is_null());
    journey.begin_rest("nap", true).unwrap();
    assert_eq!(journey.hut_nights(&run, true, now, |_| None), json!([]));
}

#[test]
fn full_sleep_preserves_partial_water_food_and_gear_and_applies_levels_once() {
    let mut j = Journey::default();
    let mut run = new();
    let sac = Sac {
        articles: vec![Article {
            nom: "Barre".into(),
            glucides_g_par_portion: 20.,
            kind: Default::default(),
            masse_g_par_portion: 35.,
            quantite: 2,
            copie: Default::default(),
        }],
        contenants: vec![Contenant {
            nom: "Flasque".into(),
            contenance_l: 0.5,
            quantite: 1,
            masse_vide_g: Some(30.),
            plein_au_depart: true,
            filtre: false,
            copie: Default::default(),
        }],
        vetements: vec![crate::physio::thermique::tests::veste()],
        ..Default::default()
    };
    let p = run.rt.engine.params;
    run.rt.fuel.load(&sac);
    run.rt.fuel.eat(&p.alimentation, 0).unwrap();
    run.rt.hydration.as_mut().unwrap().load(&sac.contenants);
    run.rt
        .thermal
        .as_mut()
        .unwrap()
        .load(&p.vetements, &sac.vetements);
    run.rt.thermal.as_mut().unwrap().layers[0].worn = true;
    run.rt.gear.as_mut().unwrap().sac.crampons.emporte = true;
    run.rt.gear.as_mut().unwrap().equip.crampons = true;
    run.drink_sip().unwrap();
    let water = run.rt.hydration.as_ref().unwrap().water_left_l();
    assert!(water > 0. && water < 0.5);
    j.experience.add([500., 0., 0., 0., 0., 0., 0., 0., 0.]);
    j.active_s = 3600;
    j.credit_discipline(Discipline::Trek, 1234);
    run.rt.fatigue.legs = 0.8;
    run.rt.state.glycogen_g = 122.;
    j.credit(DROP / 2);
    j.begin_rest("sleep", true).unwrap();
    assert!(!j.rest_frame(&mut run, NIGHT / 2.));
    let (mut j, mut run) = reload(&j, &run);
    assert_eq!(run.rt.engine.athlete.vo2max, 40.);
    assert_eq!(run.rt.profile.as_ref().unwrap().aptitudes.climb, 0);
    assert!(j.rest_frame(&mut run, NIGHT / 2.));
    assert!(!j.rest_frame(&mut run, NIGHT));
    let (mut j, run) = reload(&j, &run);
    assert_eq!(j.discipline_progress(Discipline::Trek).xp, 1234);
    assert_eq!(j.completed, 1);
    assert_eq!(j.history.len(), 1);
    let gains = &j.history()[0]["progress"];
    assert_eq!(gains["vo2Before"], 40.);
    assert_eq!(gains["vo2After"], 41.);
    assert_eq!(gains["before"]["climb"], 1);
    assert_eq!(gains["after"]["climb"], 2);
    assert_eq!(run.rt.engine.athlete.vo2max, 41.);
    assert_eq!(run.rt.profile.as_ref().unwrap().aptitudes.climb, 25);
    assert_eq!(run.rt.fatigue.sum(), 0.);
    assert_eq!(run.rt.fuel.stock[0].left, 1);
    assert!(run.rt.fuel.absorbed_g > 19. && run.rt.fuel.pending_g() < 1.);
    // The bar provides 20 g, the full eight hours cost about 36 g at rest.
    assert!((105. ..=107.).contains(&run.rt.state.glycogen_g));
    assert_eq!(run.rt.hydration.as_ref().unwrap().water_left_l(), water);
    assert!(run.rt.thermal.as_ref().unwrap().layers[0].worn);
    assert!(run.equip().crampons);
    assert_eq!(j.drops, 0);
    j.credit(DROP / 2);
    assert_eq!(j.drops, 1);
}

#[test]
fn vo2_thresholds_are_triangular_and_capped() {
    let mut j = Journey::default();
    for level in 1..=15u64 {
        j.active_s = level * (level + 1) / 2 * 3600 - 1;
        assert_eq!(j.vo2max(), 39 + level as u8);
        j.active_s += 1;
        assert_eq!(j.vo2max(), 40 + level as u8);
    }
    j.active_s = 1_000_000;
    assert_eq!(j.vo2max(), 55);
}

#[test]
fn return_follows_the_recorded_route_after_reconnection_lapses() {
    let mut run = new();
    let mut j = Journey::default();
    let tracking = [
        [3325., -3205.],
        [3340., -3205.],
        [3347., -3205.],
        [3347., -3211.],
    ];
    j.prepare(&mut run, 3, 2);
    for p in tracking {
        j.record_path(p, &run);
    }
    let (mut j, mut run) = reload(&j, &run);
    j.prepare(&mut run, 3, 1);
    assert_eq!(j.retreat(), Some(tracking[2]));
    assert!(j.blocked(&run, tracking[3], [3347., -3210.]).is_none());
    assert!(j.blocked(&run, tracking[3], [3348., -3211.]).is_some());
    j.record_path(tracking[2], &run);
    assert_eq!(j.retreat(), Some(tracking[1]));
    j.credit(500 * DROP);
    assert!(j.rescue_free(&mut run, START));
    assert_eq!(j.drops, 500);
    assert_eq!(j.ui(&run)["last"]["fee"], 0);
    assert!(j.retreat().is_none());
}

#[test]
fn sleep_charges_the_lamp_for_the_last_second_of_the_old_outing() {
    let mut run = new();
    let mut j = Journey::default();
    j.begin_rest("sleep", true).unwrap();
    assert!(!j.rest_frame(&mut run, NIGHT - 0.1));
    assert_eq!(j.rest_ticks(), 28799);
    assert!(j.rest_frame(&mut run, 0.2));
    assert_eq!(j.rest_ticks(), 1);
    assert_eq!(run.clock_s, 0);
    assert!(!j.rest_frame(&mut run, 1.));
    assert_eq!(j.rest_ticks(), 0);
}

#[test]
fn two_nights_only_store_unspent_absorbed_food_and_water_once() {
    let mut run = new();
    let mut j = Journey::default();
    run.rt.state.glycogen_g = 180.;
    let mut unfed = run.clone();
    let mut no_meal = j.clone();
    no_meal.begin_rest("sleep", true).unwrap();
    no_meal.rest_frame(&mut unfed, NIGHT);
    assert!(unfed.rt.state.glycogen_g <= 180.);

    let mut pack = crate::aventure::pack::Pack::default();
    j.drops = 45;
    for action in [
        serde_json::json!({"op":"buy","id":"repas-chaud"}),
        serde_json::json!({"op":"cup"}),
    ] {
        pack.apply(
            &mut run,
            &mut j.drops,
            Some("refuge:way/220270171"),
            true,
            &action,
        )
        .unwrap();
    }
    assert_eq!(run.rt.state.glycogen_g, 180.);
    assert_eq!(run.rt.fuel.pending_g(), 60.);
    j.begin_rest("sleep", true).unwrap();
    assert!(!j.rest_frame(&mut run, 30.));
    assert!(run.rt.fuel.pending_g() > 59.);
    assert!((179. ..180.).contains(&run.rt.state.glycogen_g));
    let (mut j, mut run) = reload(&j, &run);
    assert!(j.rest_frame(&mut run, NIGHT - 30.));
    let first = run.rt.state.glycogen_g;
    assert!((first - unfed.rt.state.glycogen_g - 60.).abs() < 1e-6);
    assert_eq!(j.drops, 0);
    let h = run.rt.hydration.as_ref().unwrap();
    // The cup is counted once. Night water only covers the remaining deficit.
    assert!((h.absorbed_l - 0.15_f64.max(h.lost_l + h.urine_l)).abs() < 1e-8);
    assert_eq!(h.gastric_l, 0.);
    j.begin_rest("sleep", true).unwrap();
    assert!(j.rest_frame(&mut run, NIGHT));
    assert!(run.rt.state.glycogen_g <= first + 0.001);
    assert!((run.rt.fuel.absorbed_g - 60.).abs() < 1e-8);
    let h = run.rt.hydration.as_ref().unwrap();
    assert!((h.drunk_l - 0.15_f64.max(h.lost_l + h.urine_l)).abs() < 1e-8);
}

#[test]
fn storing_carbs_is_bounded_by_capacity_and_available_fuel() {
    let mut run = new();
    let full = run.rt.engine.athlete.glycogen0_g;
    run.rt.state.glycogen_g = full - 2.;
    run.rt.state.dietary.available_g = 7.;
    Journey::replenish(&mut run, 3600.);
    assert_eq!(run.rt.state.glycogen_g, full);
    assert_eq!(run.rt.state.dietary.available_g, 5.);
}

#[test]
fn a_saved_nap_recovers_drift_once_per_simulated_second() {
    let mut journey = Journey::default();
    let mut run = new();
    run.rt.state.drift_load_s = 7200.;
    // Keep the deficit at zero despite sweat during these twenty minutes.
    run.rt.hydration.as_mut().unwrap().absorbed_l = 0.1;
    journey.begin_rest("nap", true).unwrap();
    journey.rest_frame(&mut run, 10.);
    let (mut resumed, mut other) = reload(&journey, &run);
    assert!(journey.rest_frame(&mut run, NAP - 10.));
    resumed.rest_frame(&mut other, 5.);
    assert!(resumed.rest_frame(&mut other, NAP - 15.));
    assert_eq!(run.rt.hydration.as_ref().unwrap().deficit(), 0.);
    let expected = 7200. * (-1200.0_f64 / 600.).exp2();
    assert!((run.rt.state.drift_load_s - expected).abs() < 1e-7);
    assert!((run.rt.state.drift_load_s - other.rt.state.drift_load_s).abs() < 1e-7);
    assert_eq!(run.rt.drift_rest, Default::default());
}

#[test]
fn sleep_and_reload_preserve_residual_leg_fatigue_without_reapplying_the_bonus() {
    let mut journey = Journey::default();
    let mut run = new();
    run.rt.fatigue.legs = 0.8;
    run.rt.endurance.peripheral = 0.28;
    run.rt.arms.deep = 0.6;
    run.rt.arms.damage = 0.4;
    run.rt.resilience.damage = 0.6;
    run.rt.state.ecc_m = 2600.;
    let prior = run.rt.visible_fatigue().legs;
    journey.begin_rest("sleep", true).unwrap();
    assert!(!journey.rest_frame(&mut run, NIGHT / 2.));
    let (mut saved, mut other) = reload(&journey, &run);
    assert!(journey.rest_frame(&mut run, NIGHT / 2.));
    assert!(saved.rest_frame(&mut other, NIGHT / 2.));
    let [acute, deep, damage] = run.rt.leg_loads();
    assert_eq!(acute, 0.);
    assert!((deep - 0.07).abs() < 1e-9);
    assert!(damage > 0.3 && damage < 0.4);
    assert!(run.rt.visible_fatigue().legs < prior);
    assert_eq!(run.rt.state.descent_m, 0.);
    assert!(run.rt.state.ecc_m > 0.);
    for (a, b) in run.rt.leg_loads().into_iter().zip(other.rt.leg_loads()) {
        assert!((a - b).abs() < 1e-10);
    }
    let hours = 2. * 8.;
    assert!((run.rt.arms.deep - 0.6 * (-hours / 4.0_f64).exp2()).abs() < 1e-9);
    assert!((run.rt.arms.damage - 0.4 * (-hours / 18.0_f64).exp2()).abs() < 1e-9);
    let (_, resumed) = reload(&saved, &other);
    assert!((run.rt.visible_fatigue().arms - resumed.rt.visible_fatigue().arms).abs() < 1e-9);
    assert!((resumed.rt.visible_fatigue().legs - other.rt.visible_fatigue().legs).abs() < 1e-10);
}

#[test]
fn starting_balance_is_not_an_earning_or_a_reload_bonus() {
    let run = new();
    let mut j = Journey::new_adventure();
    assert_eq!(j.drops, 300);
    assert_eq!(j.ui(&run)["earned"], 0);
    j.drops = 0;
    assert_eq!(reload(&j, &run).0.drops, 0);
    assert_eq!(Journey::from_run(&run).drops, 0);
}

#[test]
fn entering_a_guarded_hut_balances_heat_and_cold_without_resetting_the_outing() {
    let mut run = new();
    run.rt.thermal_loads.reading.cold = 0.72;
    run.rt.thermal_loads.reading.heat = 0.31;
    run.rt.thermal_loads.extra_cost = 0.4;
    run.rt.fatigue.thermal = 0.72;
    run.rt.fatigue.legs = 0.35;
    let t = run.rt.thermal.as_mut().unwrap();
    t.dose_s = 1500.;
    t.froid_s = 123.;
    Journey::balance_in_hut(&mut run);
    assert_eq!(run.rt.thermal_loads.reading.cold, 0.);
    assert_eq!(run.rt.thermal_loads.reading.heat, 0.);
    assert_eq!(run.rt.thermal_loads.extra_cost, 0.);
    assert_eq!(run.rt.fatigue.thermal, 0.);
    assert_eq!(run.rt.fatigue.legs, 0.35);
    let t = run.rt.thermal.as_ref().unwrap();
    assert_eq!(t.dose_s, 0.);
    assert_eq!(t.froid_s, 123.);
}

#[test]
fn first_distance_badges_follow_lifetime_metres_across_reloads() {
    let run = new();
    let mut j = Journey::new_adventure();
    for (m, goal) in [
        (1000., "1 km"),
        (3000., "3 km"),
        (5000., "5 km"),
        (10000., "10 km"),
    ] {
        j.distance_m = m - 0.1;
        j.effort_awards(&run);
        assert!(!j.earned(goal));
        j.distance_m = m;
        j.effort_awards(&run);
        j = reload(&j, &run).0;
        assert!(j.earned(goal), "{goal}");
    }
    assert_eq!(j.drops, 300);
}

#[test]
fn existing_saves_keep_unclaimed_gear_but_only_for_past_successes() {
    use crate::aventure::pack::Pack;
    let mut run = new();
    let mut save = serde_json::to_value(Journey::new_adventure()).unwrap();
    save.as_object_mut().unwrap().remove("previous_unlocks");
    save["achievements"] = json!(["Premier refuge", "1 km"]);
    save["distance_m"] = json!(4000.);
    let mut j: Journey = serde_json::from_value(save).unwrap();
    j.resume_progression();
    assert!(j.earned("3 km") && !j.earned("5 km"));
    let mut pack = Pack::default();
    let confirmed = j.achievements().clone();
    pack.perform(
        &mut run,
        &mut j,
        Some(&confirmed),
        Some(FIRST_HUT),
        true,
        &json!({"op":"buy","id":"simond-makalu-12-semi-auto"}),
    )
    .unwrap();
    j.achievements.insert("500 m D+".into());
    let mut j = reload(&j, &run).0;
    j.resume_progression();
    assert!(pack
        .perform(
            &mut run,
            &mut j,
            None,
            Some(FIRST_HUT),
            true,
            &json!({"op":"buy","id":"sac-rando-20"})
        )
        .is_err());
    assert_eq!(j.drops, 300);
}

#[test]
fn summit_goal_survives_reload_without_pinning_or_awarding_the_forecast() {
    let mut journey = Journey::new_adventure();
    assert!(journey.pin("isard"));
    journey.ambition = Some("sommet:node/123".into());
    let (journey, _) = reload(&journey, &new());
    assert_eq!(journey.ambition.as_deref(), Some("sommet:node/123"));
    assert_eq!(journey.objective(), "isard");
    let forecast = journey.forecast_badges(3100., 525.);
    for title in ["1 km", "3 km", "500 m D+"] {
        assert!(forecast.iter().any(|b| b == title));
        assert!(!journey.earned(title));
    }
    assert!(journey.forecast_badges(950., 490.).is_empty());
}

#[test]
fn absence_digests_the_saved_meal_and_recovers_without_playing_the_outing() {
    use crate::physio::nutrition::GutState;
    let mut run = new();
    let mut j = Journey::new_adventure();
    let mut pack = crate::aventure::pack::Pack::default();
    run.rt.state.glycogen_g = 40.;
    run.rt.hydration.as_mut().unwrap().lost_l = 1.;
    for action in [
        json!({"op":"buy","id":"menu-montagnard"}),
        json!({"op":"cup"}),
    ] {
        pack.apply(
            &mut run,
            &mut j.drops,
            Some("refuge:way/220270171"),
            true,
            &action,
        )
        .unwrap();
    }
    let rt = &mut run.rt;
    rt.nutrition.gut_state = GutState::Nausea;
    rt.nutrition.gut_load = 0.9;
    rt.resilience.cause = Some(crate::physio::resilience::Cause::Gut);
    rt.resilience.pressure = 0.56;
    rt.resilience.walking = true;
    rt.resilience.recovery_s = 300.;
    rt.fatigue.legs = 0.7;
    rt.fatigue.cardio = 0.5;
    rt.fatigue.arms = 0.4;
    rt.fatigue.mental = 0.3;
    rt.fatigue.gut = 0.8;
    rt.state.souffle = 0.;
    rt.state.souffle_empty = true;
    rt.state.drift_load_s = 3600.;
    let (mut resumed, mut after) = reload(&j, &run);
    assert!(resumed.recover_absence(&mut after, 600., true));
    assert!((120. ..180.).contains(&after.rt.fuel.pending_g()));
    assert_eq!(after.rt.nutrition.gut_state, GutState::Nausea);
    assert!((0. ..0.7).contains(&after.rt.fatigue.legs));
    assert!(after.rt.fatigue.legs > 0.);
    let (mut resumed, mut after) = reload(&resumed, &after);
    assert!(resumed.recover_absence(&mut after, 8. * 3600., true));
    let rt = &after.rt;
    assert_eq!(rt.nutrition.gut_state, GutState::Comfortable);
    assert!(!rt.nutrition.hold_food());
    assert_eq!(rt.nutrition.vomiting_count, 0);
    assert_eq!(rt.resilience.recovery_s, 0.);
    assert!(!rt.resilience.walking);
    assert!(rt.resilience.cause.is_none());
    assert_eq!(rt.resilience.rest_s, 0.);
    assert_eq!(rt.resilience.stops, 0);
    assert!(rt.fuel.pending_g() < 0.01);
    assert!((rt.state.glycogen_g - 220.).abs() < 0.01);
    let h = rt.hydration.as_ref().unwrap();
    assert_eq!(h.gastric_l, 0.);
    assert!((h.balance_l() + 0.85).abs() < 1e-8);
    assert_eq!(
        h.water_left_l(),
        run.rt.hydration.as_ref().unwrap().water_left_l()
    );
    assert!(rt.fatigue.sum() < 0.01);
    assert!(rt.state.souffle > 0.99 && !rt.state.souffle_empty);
    assert!(rt.state.drift_load_s < 3600.);
    assert_eq!(rt.session, run.rt.session);
    assert_eq!(after.clock_s, run.clock_s);
    assert_eq!(after.real_played_s, run.real_played_s);
    assert_eq!(
        serde_json::to_value(&resumed).unwrap(),
        serde_json::to_value(&j).unwrap()
    );
    let (mut resumed, mut after) = reload(&resumed, &after);
    resumed.recover_absence(&mut after, 3600., true);
    assert!((after.rt.state.glycogen_g - 220.).abs() < 0.01);
}

#[test]
fn absence_caps_recovery_and_never_treats_dehydration_or_awards_effort() {
    let mut run = new();
    let mut j = Journey::default();
    j.outing.z2_s = 120;
    j.outing.low_breath = true;
    run.rt.hydration.as_mut().unwrap().lost_l = 7.;
    run.rt.resilience.pressure = 0.9;
    run.rt.state.glycogen_g = 40.;
    run.rt.fatigue.thermal = 0.6;
    let (mut resumed, mut after) = reload(&j, &run);
    assert!(resumed.recover_absence(&mut after, 365. * 86400., false));
    assert_eq!(resumed.outing.z2_s, 0);
    assert!(!resumed.outing.low_breath);
    assert_eq!(after.rt.resilience.pressure, 0.9);
    assert!(after.rt.resilience.retired.is_none());
    assert_eq!(after.rt.resilience.stops, 0);
    assert_eq!(after.rt.hydration.as_ref().unwrap().balance_l(), -7.);
    assert_eq!(after.rt.state.glycogen_g, 40.);
    assert_eq!(after.rt.fatigue.thermal, 0.6);
    assert!(j.recover_absence(&mut run, 8. * 3600. / SPEED, false));
    assert_eq!(after.rt.state.stopped, run.rt.state.stopped);
}

#[test]
fn absence_ignores_short_or_invalid_gaps_and_never_finishes_sleep_or_rescue() {
    let mut run = new();
    let mut j = Journey::default();
    run.rt.state.souffle = 0.2;
    for gap in [f64::NAN, f64::INFINITY, -1., 0., 59.9] {
        assert!(!j.recover_absence(&mut run, gap, true));
    }
    let mut sleeping = j.clone();
    sleeping.begin_rest("sleep", true).unwrap();
    assert!(!sleeping.recover_absence(&mut run, 86400., true));
    assert_eq!(sleeping.rest_remaining(), Some(NIGHT));
    run.rt.resilience.retired = Some(crate::physio::resilience::Cause::Gut);
    j.advance_distress(&run, 12.);
    assert!(!j.recover_absence(&mut run, 86400., true));
    assert_eq!(j.distress(&run)["remaining"], 48.);
    assert_eq!(run.rt.state.souffle, 0.2);
}

#[test]
fn full_hut_dinner_and_sleep_restore_reserves_without_filling_bottles() {
    let mut run = new();
    let mut j = Journey::default();
    let mut pack = crate::aventure::pack::Pack::default();
    run.rt.state.glycogen_g = 40.;
    let h = run.rt.hydration.as_mut().unwrap();
    let water = h.water_left_l();
    h.lost_l = 2.2;
    j.drops = 70;
    pack.apply(
        &mut run,
        &mut j.drops,
        Some("refuge:way/220270171"),
        true,
        &serde_json::json!({"op":"buy","id":"menu-montagnard"}),
    )
    .unwrap();
    assert_eq!(j.drops, 0);
    assert_eq!(run.rt.fuel.pending_g(), 180.);
    j.begin_rest("sleep", true).unwrap();
    assert!(!j.rest_frame(&mut run, NIGHT / 2.));
    assert!(run.rt.hydration.as_ref().unwrap().balance_l() < -2.);
    assert!(j.rest_frame(&mut run, NIGHT / 2.));
    let h = run.rt.hydration.as_ref().unwrap();
    assert!(h.balance_l().abs() < 1e-8);
    assert_eq!(h.water_left_l(), water);
    // This dehydrated hiker cannot absorb the entire menu at once.
    assert!(run.rt.fuel.expelled_g > 0.);
    assert!((93. ..=96.).contains(&run.rt.state.glycogen_g));
}

#[test]
fn hut_sleep_duration_controls_wake_and_survives_reload() {
    let mut j = Journey::default();
    let mut run = new();
    for h in [3., 4.5, 9.] {
        assert!(j
            .hut_service(&mut run, "sleep", Some(false), false, &json!(h))
            .is_err());
    }
    assert!(j
        .hut_service(&mut run, "sleep", None, false, &json!(4))
        .is_err());
    j.hut_service(&mut run, "sleep", Some(false), false, &json!(4))
        .unwrap();
    assert_eq!(j.rest_duration(), Some(NIGHT / 2.));
    assert_eq!(
        j.rest_info(),
        json!({"kind":"sleep","remaining":NIGHT / 2.})
    );
    j.rest_frame(&mut run, NIGHT / 2. - 1.);
    let mut j: Journey = serde_json::from_value(serde_json::to_value(j).unwrap()).unwrap();
    assert_eq!(j.rest_remaining(), Some(1.));
    j.rest_frame(&mut run, 1.);
    assert!(j.rest_remaining().is_none());
}

#[test]
fn shelter_prices_and_meals_survive_reload() {
    let mut run = new();
    let mut j = Journey {
        drops: 100,
        ..Journey::default()
    };
    assert!(j
        .hut_service(&mut run, "half-board", Some(true), false, &Value::Null)
        .is_err());
    assert_eq!(j.drops, 100);
    j.hut_service(&mut run, "half-board", Some(true), true, &Value::Null)
        .unwrap();
    assert_eq!(run.rt.fuel.pending_g(), 180.);
    let (mut j, mut run) = reload(&j, &run);
    assert!(j.rest_frame(&mut run, NIGHT));
    assert_eq!(run.rt.fuel.pending_g(), 45.);
    assert_eq!(j.drops, 0);
    assert!(j
        .hut_service(&mut run, "sleep", Some(true), true, &Value::Null)
        .is_err());
    j.hut_service(&mut run, "solidarity", Some(true), false, &Value::Null)
        .unwrap();
    let (mut j, mut run) = reload(&j, &run);
    assert!(j
        .hut_service(&mut run, "solidarity", Some(true), true, &Value::Null)
        .is_err());
    j.hut_service(&mut run, "sleep", Some(false), false, &Value::Null)
        .unwrap();
}

#[test]
fn repeat_visits_only_pay_once_per_day_without_the_objective_bonus() {
    let mut j = Journey::default();
    assert!(j.pin("lake"));
    for (i, expected) in [50, 0, 4, 0].into_iter().enumerate() {
        let mut run = start(
            START,
            1780000000. + (i / 2) as f64 * 86400.,
            SimWeather::None,
        );
        run.clock_s = i as u32 + 1;
        j.outing.last_move = Some(run.clock_s);
        assert_eq!(
            j.visit(&run, "lake", "Lac", "lac", 1800., false, false),
            expected
        );
        j = serde_json::from_slice(&serde_json::to_vec(&j).unwrap()).unwrap();
    }
}

#[test]
fn difficult_badges_require_both_thresholds_in_the_same_outing() {
    let mut run = new();
    let mut j = Journey::default();
    let titles = discoveries::BADGES
        .iter()
        .flat_map(|(_, names)| names.iter().copied());
    assert_eq!(titles.clone().count(), 52);
    let titles: BTreeSet<_> = titles.collect();
    assert_eq!(titles.len(), 52);
    let traverse = "30 km et 2 000 m D+ en une sortie";
    j.distance_m = 1000000.;
    j.ascent_m = 50000.;
    j.outing.peak_zone = 3;
    run.rt.session.distance_m = 30000.;
    run.rt.session.ascent_m = 1999.;
    j.effort_awards(&run);
    assert!(!j.earned(traverse));
    assert!(!j.earned("21 km sans dépasser Z2"));
    assert!(j.earned("1 000 km") && j.earned("50 000 m D+"));
    run.rt.session.ascent_m = 2000.;
    j.effort_awards(&run);
    assert!(j.earned(traverse));
    assert!(j
        .achievements
        .iter()
        .all(|name| titles.contains(name.as_str())));
}

#[test]
fn existing_summits_count_once_when_resuming_a_save() {
    let run = new();
    let mut j = Journey::new_adventure();
    j.outing.last_move = Some(run.clock_s);
    for i in 0..10 {
        let id = format!("peak-{i}");
        j.visit(&run, &id, &id, "sommet", 2900., false, false);
        j.visit(&run, &id, &id, "sommet", 2900., false, false);
    }
    assert!(j.achievements.remove("10 sommets"));
    let balance = j.drops;
    let (mut j, _) = reload(&j, &run);
    j.resume_progression();
    assert!(j.earned("10 sommets"));
    assert!(!j.earned("20 sommets"));
    assert_eq!(j.drops, balance);
}

fn check_badge_backfill(mut j: Journey, run: &Sortie, badges: [&str; 2]) {
    j.achievements.insert("Ancien titre".into());
    let expected = j.achievements.clone();
    for title in badges {
        assert!(j.achievements.remove(title), "{title}");
    }
    j.previous_unlocks = None;
    let (mut resumed, _) = reload(&j, run);
    for _ in 0..2 {
        resumed.resume_progression();
        assert_eq!(resumed.achievements, expected);
        assert_eq!(resumed.previous_unlocks.as_ref(), Some(&j.achievements));
        assert_eq!(resumed.drops, j.drops);
        assert_eq!(resumed.pending_return(), j.pending_return());
        assert_eq!(resumed.autonomous_returns, j.autonomous_returns);
    }
}

#[test]
fn passport_badges_count_distinct_stamps_and_only_legendary_peaks() {
    for (kind, first, last, target) in [
        ("lac", "Miroirs d’altitude", "Dix lacs d’azur", 10),
        ("col", "Par-delà les cols", "Dix passages", 10),
        ("sommet", "Trio légendaire", "Les quinze géants", 15),
    ] {
        let mut run = new();
        let mut j = Journey::default();
        j.outing.last_move = Some(run.clock_s);
        j.visit(&run, "ordinary", "Pic", "sommet", 3100., false, false);
        let legendary = kind == "sommet";
        for n in 1..=target {
            let id = format!("{kind}-{n}");
            for _ in 0..2 {
                let x = f64::from(run.clock_s + 1);
                j.step(&mut run, stride(x, START[2]));
                j.visit(&run, &id, &id, kind, 3100., legendary, false);
                assert_eq!(j.earned(first), n >= 3, "{first} at {n}");
                assert_eq!(j.earned(last), n == target, "{last} at {n}");
                assert_eq!(j.cap, legendary && n == 15);
            }
        }
        check_badge_backfill(j, &run, [first, last]);
    }
}

#[test]
fn tours_require_each_family_whichever_is_visited_last() {
    let mut families = ["lac", "col", "sommet", "refuge"];
    let titles = ["Tour d’horizon", "Grand tour du massif"];
    for _ in 0..families.len() {
        families.rotate_left(1);
        let run = new();
        let mut j = Journey::default();
        j.outing.last_move = Some(run.clock_s);
        j.visit(&run, "hut", "Abri", "cabane", 1800., false, false);
        for n in 1..=3 {
            for (i, kind) in families.into_iter().enumerate() {
                let id = format!("{kind}-{n}");
                j.visit(&run, &id, &id, kind, 2100., false, kind == "refuge");
                let complete = i == families.len() - 1;
                assert_eq!(j.earned(titles[0]), n > 1 || complete);
                assert_eq!(j.earned(titles[1]), n == 3 && complete);
                if n == 3 && !complete {
                    let goals = j.passport_goals();
                    assert_eq!(goals[titles[0]], json!(["tour", 4, 4]));
                    assert_eq!(goals[titles[1]], json!(["tour", 9 + i, 12]));
                }
            }
        }
        check_badge_backfill(j, &run, titles);
    }
}

#[test]
fn return_badges_count_paid_homecomings_once_per_bonus() {
    let titles = ["Retour au bercail", "Le chemin du refuge"];
    let mut j = Journey::default();
    let mut run = new();
    let mut pack = crate::aventure::pack::Pack::default();
    j.outing.last_move = Some(run.clock_s);
    for n in 1..=5 {
        let id = format!("peak-{n}");
        j.visit(&run, &id, &id, "sommet", 2900., false, false);
        j.visit(&run, "hut", "Refuge", "refuge", 1800., false, true);
        assert_eq!(j.earned(titles[0]), n > 1);
        assert!(!j.earned(titles[1]));
        for _ in 0..2 {
            j.enter_hut(&mut run, &mut pack, "hut").unwrap();
            assert_eq!(j.autonomous_returns, n);
            assert!(j.earned(titles[0]));
            assert_eq!(j.earned(titles[1]), n == 5);
        }
    }
    check_badge_backfill(j, &run, titles);
}

#[test]
fn expedition_prices_use_effort_and_require_an_iconic_peak_for_the_top_tier() {
    let j = Journey::default();
    for (m, h, expected) in [
        (499., 0., 0),
        (500., 0., 15),
        (1000., 100., 40),
        (2000., 300., 75),
        (5000., 500., 120),
        (5000., 1000., 185),
    ] {
        assert_eq!(j.expedition_bonus("peak", m, h, true).1, expected);
    }
    assert_eq!(j.expedition_bonus("peak", 5000., 1000., false).1, 120);
}

#[test]
fn stage_goal_progress_follows_awards_but_never_changes_a_save() {
    let mut run = new();
    let mut j = Journey::default();
    j.outing.peak_zone = 2;
    j.outing.z2_s = 899;
    run.rt.session.distance_m = 9999.9;
    run.rt.session.ascent_m = 999.9;
    j.effort_awards(&run);
    let saved = json!(j);
    let mut book = json!({});
    j.add_goal_progress(&mut book);
    let hud = |j: &Journey| {
        let mut status = json!({});
        j.add_z2_progress(&mut status);
        status
    };
    assert_eq!(
        hud(&j),
        json!({"z2S":899,"z2TargetS":900,"z2DistanceM":10000})
    );
    assert_eq!(book["stageGoals"].as_array().unwrap().len(), 7);
    assert_eq!(saved, json!(j));
    run.rt.session.distance_m = 10000.;
    run.rt.session.ascent_m = 1000.;
    j.outing.z2_s = 900;
    j.effort_awards(&run);
    j.add_goal_progress(&mut book);
    assert_eq!(
        hud(&j),
        json!({"z2S":900,"z2TargetS":3600,"z2DistanceM":21000})
    );
    assert_eq!(
        book["stageGoals"],
        json!([
            {"title":"1 h en Z2 en une sortie","z2S":3600},
            {"title":"21 km sans dépasser Z2","distanceM":21000,"maxZone":2},
            {"title":"2 500 m D+ en une sortie","ascentM":2500},
            {"title":"30 km et 2 000 m D+ en une sortie","distanceM":30000,"ascentM":2000}
        ])
    );
    j.outing.peak_zone = 3;
    j.outing.z2_s = 3600;
    run.rt.session.distance_m = 30000.;
    run.rt.session.ascent_m = 2500.;
    j.effort_awards(&run);
    j.add_goal_progress(&mut book);
    assert_eq!(book["stageGoals"], json!([]));
    assert!(!j.earned("21 km sans dépasser Z2"));
    assert_eq!(hud(&j), json!({"z2S":3600}));
    j.begin_rest("nap", true).unwrap();
    assert_eq!(hud(&j), json!({"z2S":0}));
    assert!(j.rest_frame(&mut run, NAP));
    assert_eq!(hud(&j), json!({"z2S":0}));
    j.begin_rest("sleep", true).unwrap();
    assert!(j.rest_frame(&mut run, NIGHT));
    assert_eq!(hud(&j), json!({"z2S":0,"z2DistanceM":21000}));
}

#[test]
fn expedition_progress_follows_the_selected_site_across_nights() {
    let mut run = new();
    let mut j = Journey {
        distance_m: 12000.,
        ascent_m: 800.,
        ..Journey::default()
    };
    assert!(j.pin("peak"));
    j.distance_m += 1000.;
    j.ascent_m += 120.;
    j.begin_rest("sleep", true).unwrap();
    assert!(j.rest_frame(&mut run, NIGHT));
    let (mut j, _) = reload(&j, &run);
    assert!(j.pin("peak"));
    let mut book = json!({});
    j.add_goal_progress(&mut book);
    assert_eq!(
        book["expeditionProgress"],
        json!({"distanceM":1000., "ascentM":120.})
    );
    assert_eq!(j.expedition_bonus("peak", 0., 0., false).1, 40);
    assert!(j.pin("lake"));
    j.add_goal_progress(&mut book);
    assert_eq!(
        book["expeditionProgress"],
        json!({"distanceM":0., "ascentM":0.})
    );
    for id in ["isard", "dplus1500", ""] {
        assert!(j.pin(id));
        j.add_goal_progress(&mut book);
        assert_eq!(book["expeditionProgress"], Value::Null);
    }
}

#[test]
fn expedition_tracks_only_the_selected_destination_across_saves_and_rescue() {
    let run = new();
    let mut j = Journey {
        distance_m: 22000.,
        ..Journey::default()
    };
    assert!(j.pin("peak"));
    j.distance_m += 2100.;
    let (mut j, mut run) = reload(&j, &run);
    j.outing.last_move = Some(run.clock_s);
    assert_eq!(j.visit(&run, "lake", "Lac", "lac", 1000., false, false), 20);
    assert_eq!(j.objective(), "peak");
    assert_eq!(
        j.visit(&run, "peak", "Pic", "sommet", 2600., false, false),
        100 + 60 + 40
    );
    assert_eq!(j.objective(), "");
    assert!(j.pin("peak"));
    run.clock_s += 1;
    j.outing.last_move = Some(run.clock_s);
    j.distance_m += 2100.;
    assert_eq!(
        j.visit(&run, "peak", "Pic", "sommet", 2600., false, false),
        0
    );
    assert_eq!(j.objective(), "");
    assert!(j.pin("peak"));
    assert!(j.rescue(&mut run, START, false));
    assert_eq!(j.objective(), "");
    let (mut j, _) = reload(&j, &run);
    assert_eq!(j.last_success(), &(2, "peak".into()));
    j.set_expedition("lake", true).unwrap();
    j.set_expedition("", false).unwrap();
    assert_eq!(j.last_success(), &(2, "peak".into()));
    let mut legacy = serde_json::to_value(j).unwrap();
    legacy.as_object_mut().unwrap().remove("last_success");
    let restored: Journey = serde_json::from_value(legacy).unwrap();
    assert_eq!(restored.last_success(), &(0, String::new()));
}

#[test]
fn guide_sponsorship_survives_reload_and_respects_service_hours() {
    use crate::aventure::pack::Pack;
    let mut run = new();
    let mut j = Journey::default();
    let mut badges = discoveries::BADGES
        .iter()
        .flat_map(|(_, titles)| titles.iter().copied());
    for name in badges.by_ref().take(Journey::GUIDE_TARGET - 1) {
        j.achievements.insert(name.into());
    }
    j.achievements.insert("Ancien titre".into());
    let mut pack = Pack::default();
    let meal = json!({"op":"buy","id":"menu-montagnard"});
    assert!(!j.sponsored());
    assert!(pack
        .perform(&mut run, &mut j, None, Some(FIRST_HUT), true, &meal)
        .is_err());
    j.achievements.insert(badges.next().unwrap().into());
    let mut j = reload(&j, &run).0;
    assert!(j.sponsored());
    assert!(pack
        .perform(&mut run, &mut j, None, Some(FIRST_HUT), false, &meal)
        .is_err());
    pack.perform(&mut run, &mut j, None, Some(FIRST_HUT), true, &meal)
        .unwrap();
    j.hut_service(&mut run, "half-board", Some(true), true, &Value::Null)
        .unwrap();
    assert_eq!(j.drops, 0);
    j.drops = 300;
    assert_eq!(j.rescue_cost(&run), 0);
}

#[test]
fn statuses_follow_unique_known_badges_without_changing_skills() {
    let mut j = Journey::default();
    j.achievements.insert("unknown".into());
    let mut badges = discoveries::BADGES
        .iter()
        .flat_map(|(_, names)| names.iter());
    for (count, name) in [
        (0, "Novice"),
        (3, "Explorateur"),
        (6, "Aventurier"),
        (10, "Montagnard"),
        (15, "Confirmé"),
        (21, "Expert"),
        (26, "Vétéran"),
        (30, "Légende"),
    ] {
        while j.guide_progress() < count {
            j.achievements.insert((*badges.next().unwrap()).into());
        }
        assert_eq!(j.status_title(), name);
        assert_eq!(Journey::promotion(count), Some(name));
        assert_eq!(j.sponsored(), count == 30);
        assert!(j.earned_ranks().iter().all(|(_, rank)| *rank == 1));
    }
}

#[test]
fn summit_bonus_requires_a_door_once_and_survives_rest_but_not_rescue() {
    let mut j = Journey::default();
    let mut run = new();
    let mut pack = crate::aventure::pack::Pack::default();
    j.outing.last_move = Some(run.clock_s);
    for id in ["pic", "pic2"] {
        assert_eq!(j.visit(&run, id, id, "sommet", 2900., false, false), 100);
        assert_eq!(j.visit(&run, id, id, "sommet", 2900., false, false), 0);
    }
    assert_eq!(j.pending_return(), 40);
    assert_eq!(j.drops, 200);
    let (mut injured, mut other) = reload(&j, &run);
    assert!(injured.rescue_free(&mut other, START));
    assert_eq!(injured.pending_return(), 0);
    assert_eq!(injured.history()[0]["returnLost"], 40);
    assert_eq!(injured.drops, 200);
    assert_eq!(injured.autonomous_returns, 0);
    assert!(!injured.earned("Retour au bercail"));
    let (mut dead, mut casualty) = reload(&j, &run);
    casualty.rt.resilience.retired = Some(crate::physio::resilience::Cause::Exhaustion);
    assert!(dead.advance_distress(&casualty, 61.));
    dead.respawn(&mut casualty, START, &mut pack).unwrap();
    assert_eq!(dead.pending_return(), 0);
    assert_eq!(dead.history()[0]["returnLost"], 40);
    assert_eq!(dead.drops, 0);
    j.begin_rest("sleep", true).unwrap();
    assert!(j.rest_frame(&mut run, NIGHT));
    let (mut j, mut run) = reload(&j, &run);
    assert_eq!(j.pending_return(), 40);
    j.outing.last_move = Some(run.clock_s);
    j.visit(&run, "hut", "Refuge", "refuge", 1800., false, true);
    let before = j.drops;
    for _ in 0..2 {
        j.enter_hut(&mut run, &mut pack, "hut").unwrap();
    }
    assert_eq!(j.drops, before + 40);
    assert_eq!(j.autonomous_returns, 1);
    assert_eq!(j.pending_return(), 0);
    j.begin_rest("sleep", true).unwrap();
    assert!(j.rest_frame(&mut run, NIGHT));
    assert_eq!(j.history()[1]["returnPaid"], 40);
}

#[test]
fn intermediate_markers_do_not_unlock_a_title_or_pay_an_extra_badge() {
    let run = new();
    let mut journey = Journey::new_adventure();
    journey.distance_m = 10000.;
    journey.ascent_m = 1000.;
    journey.effort_awards(&run);
    let known = journey.achievements.clone();
    journey.distance_m = 42195.;
    journey.ascent_m = 4000.;
    journey.effort_awards(&run);
    assert_eq!(journey.lifetime_metres(), [42195., 4000.]);
    assert_eq!(journey.achievements, known);
    assert_eq!(journey.drops, 300);
    let next = journey.ui(&run)["nextBadges"].clone();
    assert_eq!(next["distance"]["title"], "50 km");
    assert_eq!(next["ascent"]["title"], "5 000 m D+");
    journey.distance_m = 50000.;
    journey.distance_awards();
    assert_eq!(journey.next_badges()["distance"]["title"], "100 km");
}

#[test]
fn continuous_expedition_across_manual_recordings_and_rests() {
    let mut run = new();
    let mut j = Journey::default();
    let mut legacy = serde_json::to_value(&j).unwrap();
    legacy.as_object_mut().unwrap().remove("activity");
    j = serde_json::from_value(legacy).unwrap();
    assert!(j.recording().is_null());
    assert!(j.pin("peak"));
    assert!(j.record("start", 0.));
    assert!(j.record("finish", 1.));
    assert_eq!(j.objective(), "peak");
    assert!(j.record("start", 2.));
    assert!(j.record("pause", 3.));
    j.begin_rest("nap", true).unwrap();
    assert!(j.rest_frame(&mut run, NAP));
    let (mut j, mut run) = reload(&j, &run);
    assert_eq!(j.recording()["paused"], true);
    j.begin_rest("sleep", true).unwrap();
    j.rest_frame(&mut run, NIGHT / 2.);
    j.rest_frame(&mut run, NIGHT / 2.);
    assert_eq!(j.recordings()[1]["end"], "Nuit");
    assert!(j.recording().is_null());
    assert_eq!(j.objective(), "peak");
    assert!(j.record("start", 4.));
    assert!(j.rescue(&mut run, START, false));
    assert_eq!(j.recordings()[2]["end"], "Secours");
    assert_eq!(j.objective(), "");
}

#[test]
fn ice_progress_survives_the_real_checkpoint_and_a_pause() {
    let mut run = start([3200., -2400., 3020.], 1_798_675_200., SimWeather::None);
    let mut j = Journey::default();
    j.prepare(&mut run, 2, 2);
    let walk = |x, moved_m| ManualInput {
        pos: [x, -2400., 3020.],
        moved_m,
        slope: 0.,
        difficulty: None,
        surface: Surface::Glacier,
        boost: false,
    };
    j.step(&mut run, walk(3201., 1.));
    j.step(&mut run, walk(3202., 1.));
    let earned = json!(&j.practice);
    assert!(earned[1].as_f64().unwrap() > 0.);
    j.step(&mut run, walk(3202., 0.));
    let (mut j, mut run) = reload(&j, &run);
    j.prepare(&mut run, 2, 2);
    assert_eq!(json!(&j.practice), earned);
    j.step(&mut run, walk(3203., 1.));
    let after = json!(&j.practice);
    assert!((0.125..=0.5).contains(&(after[1].as_f64().unwrap() - earned[1].as_f64().unwrap())));
    let gps = j.route_info(&run, &[[3203., -2400.], [3204., -2400.]]);
    assert_eq!(gps["crossingM"], 1.);
    assert_eq!(gps["longestIceM"], 4.);
    assert_eq!(gps["iceDoneM"], 3.);
    assert_eq!(json!(&j.practice), after);
    let mut legacy = json!(&j);
    legacy.as_object_mut().unwrap().remove("crossing");
    let restored: Journey = serde_json::from_value(legacy).unwrap();
    assert!(restored.crossing.empty());
}

fn stride(x: f64, h: f64) -> ManualInput {
    ManualInput {
        pos: [x, 0., h],
        moved_m: 1.,
        slope: 0.,
        difficulty: None,
        surface: Surface::Normal,
        boost: false,
    }
}

#[test]
fn recording_excludes_paused_metres_but_preserves_pending_rises_across_saves() {
    let mut j = Journey::default();
    let mut run = new();
    j.step(&mut run, stride(1., 1905.));
    assert!(j.record("start", 0.));
    j.step(&mut run, stride(2., 1906.));
    assert_eq!(run.rt.session.ascent_m, 6.);
    assert_eq!(j.recording()["up"], 0.);
    let (mut j, mut run) = reload(&j, &run);
    j.step(&mut run, stride(3., 1911.));
    assert_eq!(j.recording()["up"], 6.);
    assert!(j.record("pause", 0.));
    j.step(&mut run, stride(4., 1906.));
    assert!(j.record("resume", 0.));
    j.step(&mut run, stride(5., 1905.));
    assert_eq!(run.rt.session.descent_m, 6.);
    assert_eq!(j.recording()["down"], 0.);
    j.step(&mut run, stride(6., 1900.));
    assert_eq!(j.recording()["down"], 6.);
    assert_eq!(j.recording()["up"], 6.);
}

#[test]
fn the_first_climbing_step_only_confirms_walking_in_the_same_direction() {
    let work = crate::physio::performance::ClimbingWork {
        arms: 1.,
        legs: 1.,
        mental: 1.,
    };
    for (walk, climb, up, down) in [
        (3., -0.1, 0., 0.1),
        (-3., 0.1, 0.1, 0.),
        (3., 0.1, 3.1, 0.),
        (-3., -0.1, 0., 3.1),
    ] {
        let mut j = Journey::default();
        let mut run = new();
        assert!(j.record("start", 0.));
        j.step(&mut run, stride(1., START[2] + walk));
        assert_eq!(j.recording()["up"], 0.);
        assert_eq!(j.recording()["down"], 0.);
        let input = stride(2., START[2] + walk + climb);
        j.step_activity(&mut run, input, true, false, Some(work));
        assert!((j.recording()["up"].as_f64().unwrap() - up).abs() < 1e-8);
        assert!((j.recording()["down"].as_f64().unwrap() - down).abs() < 1e-8);
        assert!((run.rt.session.ascent_m - up).abs() < 1e-8);
        assert!((run.rt.session.descent_m - down).abs() < 1e-8);
    }
}

#[test]
fn a_vertical_pitch_counts_each_metre_in_the_outing_recording_and_profile() {
    let mut j = Journey::default();
    let mut run = new();
    assert!(j.record("start", 0.));
    let work = crate::physio::performance::ClimbingWork {
        arms: 1.,
        legs: 1.,
        mental: 1.,
    };
    for (altitude, up, down) in [(1900.25, 0.25, 0.), (1901., 1., 0.), (1900., 1., 1.)] {
        let input = ManualInput {
            moved_m: 0.,
            ..stride(0., altitude)
        };
        j.step_activity(&mut run, input, true, false, Some(work));
        assert_eq!(j.recording()["up"], up);
        assert_eq!(j.recording()["down"], down);
        assert_eq!(run.rt.session.ascent_m, up);
        assert_eq!(run.rt.session.descent_m, down);
    }
    assert_eq!(
        j.recording()["profile"],
        json!([[0., 1900], [0., 1901], [0., 1900]])
    );
    assert_eq!(j.lifetime_metres(), [0., 1.]);
}

#[test]
fn migrating_a_save_to_reference_ground_keeps_the_earned_d_plus() {
    let mut j = Journey::default();
    let mut run = new();
    assert!(j.record("start", 0.));
    j.step(&mut run, stride(1., 1906.));
    let (mut j, mut run) = reload(&j, &run);
    assert!(j
        .resume_ground(&mut run, 0, |x, _| {
            assert_eq!(x, 1.);
            Some(1943.)
        })
        .unwrap());
    j.step(&mut run, stride(2., 1943.));
    assert_eq!(run.rt.session.ascent_m, 6.);
    assert_eq!(j.recording()["up"], 6.);
    j.step(&mut run, stride(3., 1949.));
    assert_eq!(run.rt.session.ascent_m, 12.);
    assert_eq!(j.recording()["up"], 12.);
}

#[test]
fn old_ground_is_rebased_before_the_first_tick_and_pending_descent_survives_reload() {
    let mut j = Journey::default();
    let mut run = new();
    let current = crate::aventure::ALTITUDE_REVISION;
    assert!(j.resume_ground(&mut run, current + 1, |_, _| None).is_err());
    assert!(j.resume_ground(&mut run, 1, |_, _| None).is_err());
    assert!(j.resume_ground(&mut run, 1, |_, _| Some(1800.)).unwrap());
    assert_eq!(run.origin.as_ref().unwrap().h, 1800.);
    assert!(j.record("start", 0.));
    j.step(&mut run, stride(1., 1797.));
    let (mut j, mut run) = reload(&j, &run);
    assert!(!j
        .resume_ground(&mut run, current, |_, _| panic!("already migrated"))
        .unwrap());
    j.step(&mut run, stride(2., 1794.));
    assert_eq!(run.rt.session.descent_m, 6.);
    assert_eq!(j.recording()["down"], 6.);
    assert_eq!(run.rt.session.ascent_m, 0.);
}

#[test]
fn old_ground_climbs_keep_their_position_direction_and_earned_gain() {
    // The old anchors of the school wall and Sacs. Include an approach a
    // metre beside the route, a reversal mid-pitch, and a stop at a relay.
    for (cable, forward, relay) in [
        (false, true, false),
        (false, false, false),
        (false, true, true),
        (true, true, false),
        (true, false, false),
    ] {
        let route = routes::ROUTES.iter().position(|r| r.id == "ecole").unwrap();
        let (line, start_z, end_z) = if cable {
            (routes::SACS_LINE, 1240.37, 1254.27)
        } else {
            (routes::ROUTES[route].anchors, 1970.57, 1978.73)
        };
        let [a, b, base] = line[0];
        let [u, v, top] = line[1];
        let entry = [a + 1., b, start_z];
        let mut run = start(entry, 1_798_675_200., SimWeather::None);
        let mut j = Journey::new_adventure();
        let mut pack = crate::aventure::pack::Pack::default();
        if cable {
            j.drops = 50_000;
            for id in [
                "sac-expedition-50",
                "casque-escalade",
                "baudrier-club",
                "longe-ferrata",
            ] {
                pack.apply(
                    &mut run,
                    &mut j.drops,
                    Some("refuge:way/220270171"),
                    false,
                    &json!({"op":"buy","id":id}),
                )
                .unwrap();
            }
        } else {
            j.school_kit = true;
        }
        let along = |a: f64, b: f64| if relay { b } else { a + 0.75 * (b - a) };
        let x = along(entry[0], u);
        let y = along(entry[1], v);
        assert!(j.record("start", 0.));
        j.step(
            &mut run,
            ManualInput {
                pos: [x, y, along(start_z, end_z)],
                moved_m: (x - entry[0]).hypot(y - entry[1]),
                ..stride(x, start_z)
            },
        );
        if cable {
            j.sacs = Some(
                serde_json::from_value(json!({
                    "edge":0, "entry":entry, "from_top":false, "forward":forward
                }))
                .unwrap(),
            );
        } else {
            let action = if relay {
                RockAction::Rest
            } else if forward {
                RockAction::Climb
            } else {
                RockAction::Downclimb
            };
            j.rock = Some(serde_json::from_value(json!({
                "route":route, "entry":entry, "from_top":false, "edge":usize::from(relay), "action":action
            })).unwrap());
        }
        let mut run = restore(
            save(&run, &Default::default()),
            run.scene_unix_s(),
            SimWeather::None,
        )
        .unwrap();
        let earned = run.rt.session.ascent_m;
        assert!(earned > 5.);
        let before = j.recording();
        assert!(!j.valid(&run));
        let new_entry = base - 0.5;
        assert!(j
            .resume_ground(&mut run, 1, |px, py| {
                assert_eq!([px, py], [entry[0], entry[1]]);
                Some(new_entry)
            })
            .unwrap());
        let h = along(new_entry, top);
        let last = run.samples.last().unwrap();
        assert_eq!([last.x, last.y], [x, y]);
        assert!((last.h - h).abs() < 1e-8);
        assert_eq!(j.recording(), before);
        assert_eq!(run.rt.session.ascent_m, earned);
        assert_eq!(run.rt.session.descent_m, 0.);
        let (mut j, mut run) = reload(&j, &run);
        pack.attach(&mut run).unwrap();
        let order = j.climb_order().unwrap();
        let step = j.step_climb(&mut run, &mut pack, order, true).unwrap();
        let dz = step.position[2] - h;
        if relay {
            assert_eq!(step.position, line[1]);
        } else {
            assert_ne!(dz, 0.);
            assert_eq!(dz > 0., forward);
        }
        assert!((run.rt.session.ascent_m - earned - dz.max(0.)).abs() < 1e-8);
        assert!((run.rt.session.descent_m - (-dz).max(0.)).abs() < 1e-8);
        assert_eq!(j.recording()["up"], run.rt.session.ascent_m);
        assert_eq!(j.recording()["down"], run.rt.session.descent_m);
    }
}

#[test]
fn paragliding_resumes_walking_at_touchdown_without_credit_for_the_descent() {
    let mut j = Journey::default();
    let mut run = new();
    assert!(j.record("start", 0.));
    for x in 1..=10 {
        j.step(&mut run, stride(f64::from(x), 1900. + f64::from(x)));
    }
    let before = j.lifetime_metres();
    let descent = run.rt.session.descent_m;
    let drops = j.drops;
    j.resume_after_flight(&mut run, [1200., 0., 1500.]);
    let (mut j, mut run) = reload(&j, &run);
    assert_eq!(j.retreat(), None);
    assert_eq!(j.drops, drops);
    assert_eq!(run.samples.last().unwrap().x, 1200.);
    j.step(&mut run, stride(1201., 1500.));
    assert_eq!(j.lifetime_metres(), [before[0] + 1., before[1]]);
    assert_eq!(run.rt.session.descent_m, descent);
    assert_eq!(j.recording()["down"], 0.);
}

#[test]
fn one_night_advances_exactly_eight_hours_in_minute_batches() {
    let mut run = new();
    let mut j = Journey::default();
    j.begin_rest("sleep", true).unwrap();
    let mut ticks = 0;
    for minute in 1..=480 {
        assert!(j.sleeping());
        assert_eq!(j.rest_frame(&mut run, 60. / SPEED), minute == 480);
        ticks += j.rest_ticks();
        assert_eq!(ticks, minute * 60);
    }
    assert_eq!(j.completed, 1);
    assert!(!j.sleeping());
    assert_eq!(j.history()[0]["elapsedS"], 8 * 3600);
    assert!(j.wake(&mut run).is_err());
}

#[test]
fn early_wake_preserves_the_outing_and_only_credits_elapsed_sleep() {
    let mut run = new();
    let mut j = Journey::new_adventure();
    assert!(j.record("start", run.scene_unix_s()));
    run.rt.arms.damage = 0.6;
    run.rt.resilience.damage = 0.4;
    run.rt.hydration.as_mut().unwrap().lost_l = 0.5;
    j.hut_service(&mut run, "half-board", Some(true), true, &json!(8))
        .unwrap();
    assert_eq!(j.drops, 200);
    assert!(!j.rest_frame(&mut run, 3600. / SPEED));
    let (mut j, mut run) = reload(&j, &run);
    j.wake(&mut run).unwrap();
    assert!(!j.resting());
    assert!(!j.recording().is_null());
    assert_eq!(j.completed, 0);
    assert_eq!(run.clock_s, 3600);
    assert_eq!(run.rt.fuel.eaten_g, 180.);
    assert!(run.rt.hydration.as_ref().unwrap().balance_l() < 0.);
    assert!((run.rt.arms.damage - 0.6 * (-2.0_f64 / 18.).exp2()).abs() < 1e-9);
    assert!((run.rt.resilience.damage - 0.4 * (-1.0_f64 / 12.).exp2()).abs() < 1e-9);
    assert!((run.rt.sleep.slept_s - 3600.).abs() < 1e-6);
    assert!(j.wake(&mut run).is_err());
    let (j, run) = reload(&j, &run);
    assert!(!j.resting());
    assert_eq!(j.drops, 200);
    assert_eq!(run.clock_s, 3600);
}

#[test]
fn instant_wake_does_not_grant_recovery() {
    let mut run = new();
    run.rt.fatigue.mental = 0.6;
    let mut j = Journey::default();
    for kind in ["sleep", "nap"] {
        j.begin_rest(kind, true).unwrap();
        j.wake(&mut run).unwrap();
        assert_eq!(run.rt.fatigue.mental, 0.6);
        assert_eq!(run.rt.sleep.slept_s, 0.);
        assert_eq!(run.rt.sleep.naps, 0);
        assert_eq!(j.completed, 0);
        assert_eq!(run.clock_s, 0);
    }
}
