//! Aventure: the shared manual simulation, civil time and local resume.

use crate::aventure::{frame, refresh, restore, save, start, Checkpoint, SPEED};
use crate::physio::model::Surface;
use crate::sortie::clock::Accumulator;
use crate::sortie::sim::{ManualInput, Motion, SimWeather, Sortie};
use crate::weather::{series::WeatherSeries, ScenarioId};
use std::sync::Arc;

const ORIGIN: [f64; 3] = [1250., 300., 1850.];
const MIDNIGHT: i64 = 1_798_675_200;
const START: f64 = MIDNIGHT as f64 + 20. * 3600. + 59. * 60.;

fn weather() -> SimWeather {
    SimWeather::Series(Arc::new(WeatherSeries::scenario(
        ScenarioId::PluieRegel,
        MIDNIGHT,
    )))
}

fn walk(run: &mut Sortie, moved_m: f64) {
    let d = run.rt.session.distance_m + moved_m;
    run.step(Motion::Manual(ManualInput {
        pos: [ORIGIN[0] + d, ORIGIN[1], ORIGIN[2] + d * 0.1],
        moved_m,
        slope: 0.1,
        surface: Surface::Normal,
        difficulty: None,
        boost: false,
    }));
}

#[test]
fn four_real_minutes_at_different_frame_rates() {
    for fps in [30, 60, 120] {
        let w = weather();
        let mut run = start(ORIGIN, START, w.clone());
        let mut acc = Accumulator::default();
        let mut pending = 0.;
        for i in 1..=240 * fps {
            refresh(&mut run, START + f64::from(i) / f64::from(fps), w.clone());
            for (dt, tick) in frame(&mut acc, 1. / f64::from(fps)).manual_intervals() {
                pending += dt;
                if tick {
                    walk(&mut run, std::mem::take(&mut pending));
                }
            }
        }
        assert_eq!(run.clock_s, 780, "{fps} fps");
        assert!((run.rt.session.distance_m - 780.).abs() < 1e-8);
        assert_eq!(run.scene_unix_s(), START + 240.);
        assert_eq!(run.meteo.sample.unwrap().t_s, START + 240.);
    }
}

#[test]
fn save_mid_step_does_not_change_the_next_step() {
    let w = weather();
    let mut run = start(ORIGIN, START, w.clone());
    let mut acc = Accumulator::default();
    run.rt
        .fuel
        .ingest(20., Default::default(), Default::default());
    run.drink_at_station(0.25);
    for i in 1..=101 {
        refresh(&mut run, START + f64::from(i) / 10., w.clone());
        for _ in 0..frame(&mut acc, 0.1).steps {
            walk(&mut run, 1.);
        }
    }
    let bytes = serde_json::to_vec(&save(&run, &acc)).unwrap();
    let snapshot: Checkpoint = serde_json::from_slice(&bytes).unwrap();
    let mut resumed_acc = snapshot.accumulator();
    let mut resumed = restore(snapshot, run.scene_unix_s(), w.clone()).unwrap();
    crate::aventure::pack::Pack::default()
        .attach(&mut resumed)
        .unwrap();
    let thermal = |r: &Sortie| serde_json::to_value(&r.rt.thermal).unwrap();
    assert_eq!(thermal(&run)["state"], thermal(&resumed)["state"]);
    assert_eq!(thermal(&run)["pending"], thermal(&resumed)["pending"]);
    assert_eq!(
        thermal(&run)["base"]["wetness"],
        thermal(&resumed)["base"]["wetness"]
    );
    // Include absorption, which only starts after five simulated minutes.
    for i in 102..=1600 {
        let t = START + f64::from(i) / 10.;
        refresh(&mut run, t, w.clone());
        refresh(&mut resumed, t, w.clone());
        let steps = frame(&mut acc, 0.1);
        assert_eq!(steps, frame(&mut resumed_acc, 0.1));
        for _ in 0..steps.steps {
            walk(&mut run, 1.);
            walk(&mut resumed, 1.);
        }
    }
    assert_eq!(run.clock_s, resumed.clock_s);
    assert_eq!(run.rt.session, resumed.rt.session);
    assert!((run.rt.state.glycogen_g - resumed.rt.state.glycogen_g).abs() < 1e-9);
    assert!((run.rt.hydration.unwrap().lost_l - resumed.rt.hydration.unwrap().lost_l).abs() < 1e-9);
    assert_eq!(run.rt.fatigue, resumed.rt.fatigue);
    assert!(run.rt.fuel.absorbed_g > 0.);
    assert!((run.rt.fuel.absorbed_g - resumed.rt.fuel.absorbed_g).abs() < 1e-9);
}

#[test]
fn warm_start_does_not_clear_thermal_load_on_resume() {
    let w = SimWeather::Series(Arc::new(WeatherSeries::scenario(
        ScenarioId::Chaud,
        MIDNIGHT,
    )));
    let noon = MIDNIGHT as f64 + 12. * 3600.;
    let mut run = start(ORIGIN, noon, w.clone());
    for i in 0..600 {
        refresh(&mut run, noon + f64::from(i) / SPEED, w.clone());
        walk(&mut run, 1.);
    }
    let bytes = serde_json::to_vec(&save(&run, &Accumulator::default())).unwrap();
    let mut resumed = restore(
        serde_json::from_slice(&bytes).unwrap(),
        run.scene_unix_s(),
        w,
    )
    .unwrap();
    let load = |run: &Sortie| run.rt.thermal_reading().unwrap().heat;
    assert!(load(&run) > 0.);
    assert!((load(&run) - load(&resumed)).abs() < 1e-10);
    walk(&mut run, 1.);
    walk(&mut resumed, 1.);
    assert!((load(&run) - load(&resumed)).abs() < 1e-10);
}

#[test]
fn new_player_has_no_personal_or_automatic_gear_on_ice() {
    use crate::physio::materiel::{step_allowed, Ground, Winter};
    let run = start(ORIGIN, START, SimWeather::None);
    let rt = &run.rt;
    assert_eq!(rt.engine.athlete.vo2max, 40.);
    assert!(rt
        .profile
        .as_ref()
        .unwrap()
        .aptitudes
        .rows()
        .iter()
        .all(|r| r.3 == 0));
    assert_eq!(rt.mods_now().carried_kg, 0.);
    assert!(rt.fuel.stock.is_empty());
    assert!(rt.hydration.as_ref().unwrap().stock.is_empty());
    assert!(rt.thermal.as_ref().unwrap().layers.is_empty());
    assert_eq!(rt.gear.as_ref().unwrap().sac.mass_g(), 0.);
    let here = run.gear_eval(Ground::default(), 2800.);
    let ice = run.gear_eval(
        Ground {
            winter: Winter::Glacier,
            theta_deg: 40.,
        },
        2800.,
    );
    assert!(!step_allowed(&here, &ice));
    assert!(step_allowed(&ice, &here));
}

#[test]
fn overnight_absence_updates_weather_without_giving_effort_or_recovery() {
    use crate::weather::Source;
    let fixed = |id: ScenarioId| SimWeather::Fixed {
        values: id.scenario().values,
        source: Source::Scenario(id),
    };
    let mut run = start(ORIGIN, START, fixed(ScenarioId::Chaud));
    for _ in 0..15 {
        walk(&mut run, 1.);
    }
    let hot = run.rt.hydration.as_ref().unwrap().apparent_c.unwrap();
    run.pause();
    walk(&mut run, 1.);
    let snapshot = save(&run, &Accumulator::default());
    let next_day = START + 10. * 3600.;
    let mut resumed = restore(snapshot, next_day, fixed(ScenarioId::BeauFroid)).unwrap();
    assert_eq!(resumed.scene_unix_s(), next_day);
    assert_eq!(resumed.clock_s, 15);
    assert_eq!(resumed.rt.state, run.rt.state);
    assert_eq!(resumed.rt.session, run.rt.session);
    assert_eq!(resumed.rt.fatigue, run.rt.fatigue);
    walk(&mut resumed, 0.3);
    assert_eq!(resumed.clock_s, 16);
    assert!((resumed.rt.session.distance_m - 15.3).abs() < 1e-9);
    assert!(resumed.rt.hydration.unwrap().apparent_c.unwrap() < hot);
}

#[test]
fn refuge_services_follow_local_time_instead_of_the_effort_clock() {
    use crate::fantome::tz::paris_to_utc;
    use crate::ravitaillement::{proximite::RefugeSite, saisons::Etat};
    use crate::refuges::RefugeKind;
    let t = paris_to_utc(2026, 12, 12, 20, 59) as f64;
    let mut run = start(ORIGIN, t, SimWeather::None);
    run.set_refuges(
        vec![RefugeSite {
            id: "way/220270171".into(),
            name: "Refugio de la Renclusa".into(),
            kind: RefugeKind::Garde,
            xy: [ORIGIN[0] + 45., ORIGIN[1]],
        }],
        vec![],
    );
    for i in 1..=65 {
        refresh(&mut run, t + f64::from(i) / SPEED, SimWeather::None);
        walk(&mut run, 1.);
    }
    assert_eq!(
        run.refuge_view().unwrap().etat,
        Etat::Ouvert { jusqu_a_h: 21 }
    );
    refresh(&mut run, t + 60., SimWeather::None);
    assert_eq!(
        run.refuge_view().unwrap().etat,
        Etat::HorsHoraires { ouvre_a_h: 7 }
    );
    refresh(&mut run, t + 60. + 10. * 3600., SimWeather::None);
    assert_eq!(
        run.refuge_view().unwrap().etat,
        Etat::Ouvert { jusqu_a_h: 21 }
    );
}

#[test]
fn reject_unknown_version_invalid_fraction_and_inconsistent_time() {
    let run = start(ORIGIN, START, SimWeather::None);
    let saved = serde_json::to_value(save(&run, &Accumulator::default())).unwrap();
    let mut previous = saved.clone();
    previous.as_object_mut().unwrap().remove("arms");
    let run = restore(
        serde_json::from_value(previous).unwrap(),
        START,
        SimWeather::None,
    )
    .unwrap();
    assert_eq!(run.rt.arm_loads(), [0.; 3]);
    for field in [
        "/version",
        "/acc/owed_s",
        "/clock_s",
        "/arms/deep",
        "/arms/damage",
    ] {
        let mut value = saved.clone();
        *value.pointer_mut(field).unwrap() = 9.into();
        let bad = serde_json::from_value(value).unwrap();
        assert!(restore(bad, START, SimWeather::None).is_none());
    }
}

fn roundtrip(run: &Sortie) -> Sortie {
    let json = serde_json::to_string(&save(run, &Accumulator::default())).unwrap();
    let snapshot = serde_json::from_str(&json).unwrap();
    restore(snapshot, run.scene_unix_s(), SimWeather::None).unwrap()
}

#[test]
fn starts_and_stationary_seconds_are_restorable() {
    let mut run = roundtrip(&start(ORIGIN, START, SimWeather::None));
    assert_eq!(run.clock_s, 0);
    for _ in 0..15 {
        walk(&mut run, 0.);
    }
    let resumed = roundtrip(&run);
    assert_eq!(resumed.clock_s, 15);
    assert_eq!(resumed.rt.session.moving_s, 0.);
    assert_eq!(resumed.rt.session.distance_m, 0.);
    assert_eq!(resumed.rt.session.ascent_m, 0.);
}

#[test]
fn guided_hike_resumes_with_the_aneto_gpx_elevation_profile() {
    let gpx = crate::parse_gpx(include_str!("../../../../docs/samples/aneto-normale.gpx")).unwrap();
    let projection = crate::LocalProjection::local_equirectangular(0.615, 42.66);
    let local = |p: &crate::GpxPoint| {
        let (x, y) = projection.to_local(p.lon, p.lat);
        [x, y, p.ele.unwrap()]
    };
    let segment = &gpx.tracks[0].segments[0];
    let mut run = start(local(&segment[0]), START, SimWeather::None);
    let mut resumed = run.clone();
    for pair in segment.windows(2).take(16) {
        let a = local(&pair[0]);
        let b = local(&pair[1]);
        let distance = (b[0] - a[0]).hypot(b[1] - a[1]);
        let mut d: f64 = 0.;
        let mut saved = false;
        while d < distance {
            let previous = d;
            d = (d + 1.125).min(distance);
            let input = Motion::Manual(ManualInput {
                pos: std::array::from_fn(|i| a[i] + (b[i] - a[i]) * d / distance),
                moved_m: d - previous,
                slope: (b[2] - a[2]) / distance,
                surface: Surface::Normal,
                difficulty: Some(crate::Difficulty::T1),
                boost: false,
            });
            run.step(input);
            resumed.step(input);
            if !saved && d > distance / 2. {
                resumed = roundtrip(&resumed);
                saved = true;
            }
        }
        let expected = run.samples.last().unwrap();
        let actual = resumed.samples.last().unwrap();
        assert_eq!(
            [actual.x, actual.y, actual.h],
            [expected.x, expected.y, expected.h]
        );
        assert!((actual.hr - expected.hr).abs() < 1e-8);
        assert!((run.rt.session.distance_m - resumed.rt.session.distance_m).abs() < 1e-8);
        assert!((run.rt.session.ascent_m - resumed.rt.session.ascent_m).abs() < 1e-8);
    }
    assert!(resumed.rt.session.ascent_m > 100.);
}

use crate::aventure::Journey;

fn advance(journey: &mut Journey, run: &mut Sortie, m: f64) {
    let d = run.rt.session.distance_m + m;
    journey.step(
        run,
        ManualInput {
            pos: [ORIGIN[0] + d, ORIGIN[1], ORIGIN[2] + d * 0.1],
            moved_m: m,
            slope: 0.1,
            surface: Surface::Normal,
            difficulty: None,
            boost: false,
        },
    );
}

#[test]
fn discovery_and_pinned_observation_pay_once_across_restores() {
    let mut run = start(ORIGIN, START, SimWeather::None);
    let mut j = Journey::default();
    assert_eq!(
        j.visit(&run, "hut", "Refuge", "refuge", 1934., false, true),
        0
    );
    advance(&mut j, &mut run, 1.);
    assert_eq!(
        j.visit(&run, "hut", "Refuge", "refuge", 1934., false, true),
        30
    );
    assert_eq!(
        j.visit(&run, "hut", "Refuge", "refuge", 1934., false, true),
        0
    );
    assert!(j.visited("hut"));
    assert_eq!(j.destination(), Some("hut"));
    let mut pinned = j.clone();
    assert_eq!(j.observe(&run, "isard", "Isard"), 25);
    assert!(!j.pin("isard"));
    assert!(pinned.pin("isard"));
    assert_eq!(pinned.observe(&run, "isard", "Isard"), 55);
    let mut restored: Journey =
        serde_json::from_str(&serde_json::to_string(&pinned).unwrap()).unwrap();
    assert_eq!(restored.observe(&run, "isard", "Isard"), 0);
    assert_eq!(restored.drops, 85);
    advance(&mut restored, &mut run, 0.);
    assert_eq!(
        restored.visit(&run, "peak", "Aneto", "sommet", 3404., true, false),
        0
    );
    advance(&mut restored, &mut run, 1.);
    assert_eq!(
        restored.visit(&run, "peak", "Aneto", "sommet", 3404., true, false),
        250
    );
    assert_eq!(restored.ui(&run)["stamps"].as_array().unwrap().len(), 2);
}

#[test]
fn ascent_goal_pays_once_on_top_of_movement() {
    let mut run = start(ORIGIN, START, SimWeather::None);
    let mut j = Journey::default();
    // Seed the same 10% grade as advance(), just below the ascent threshold.
    run.rt.session.record(1., 0., ORIGIN, false, 0, 500.);
    let at = [ORIGIN[0] + 14999., ORIGIN[1], ORIGIN[2] + 1499.9];
    run.rt.session.record(7200., 14999., at, true, 2, 400.);
    assert!(run.rt.session.ascent_m < 1500.);
    assert!(j.pin("dplus1500"));
    advance(&mut j, &mut run, 1.);
    assert_eq!(j.drops, 100);
    assert!(!j.pin("dplus1500"));
    advance(&mut j, &mut run, 1.);
    assert_eq!(j.drops, 100);
}

#[test]
fn nap_resumes_without_closing_the_outing_or_minting_drops() {
    let mut run = start(ORIGIN, START, SimWeather::None);
    let mut j = Journey::default();
    advance(&mut j, &mut run, 1.);
    run.rt.fatigue.mental = 0.8;
    assert!(j.begin_rest("nap", false).is_err());
    j.begin_rest("nap", true).unwrap();
    let half = 10. * 60. / SPEED;
    assert!(!j.rest_frame(&mut run, half));
    let mut j: Journey = serde_json::from_str(&serde_json::to_string(&j).unwrap()).unwrap();
    let mut run = roundtrip(&run);
    advance(&mut j, &mut run, 1.);
    assert!(j.rest_frame(&mut run, half));
    assert_eq!(run.clock_s, 1 + 20 * 60);
    assert!(!j.rest_frame(&mut run, 0.1));
    assert_eq!(run.rt.session.distance_m, 1.);
    assert!(run.rt.fatigue.mental < 0.8);
    assert_eq!(j.drops, 0);
    assert!(j.ui(&run)["last"].is_null());
}

#[test]
fn lot_a_checkpoint_resumes_without_retroactive_rewards() {
    let mut run = start(ORIGIN, START, SimWeather::None);
    for _ in 0..151 {
        walk(&mut run, 1.);
    }
    let mut old = serde_json::to_value(save(&run, &Accumulator::default())).unwrap();
    old["version"] = 1.into();
    old.as_object_mut().unwrap().remove("thermal_loads");
    old["thermal"].as_object_mut().unwrap().remove("base");
    old.as_object_mut().unwrap().remove("gear");
    old.as_object_mut().unwrap().remove("applied");
    let mut run = restore(
        serde_json::from_value(old).unwrap(),
        START,
        SimWeather::None,
    )
    .unwrap();
    let mut j = Journey::from_run(&run);
    assert!(j.valid(&run));
    assert_eq!(j.drops, 0);
    advance(&mut j, &mut run, 1.);
    assert_eq!(j.ui(&run)["distanceM"], 152.);
    assert_eq!(j.drops, 0);
}

#[test]
fn same_summit_gate_for_gps_off_trail_and_different_seasons() {
    let proj = crate::LocalProjection::local_equirectangular(0.615, 42.66);
    for (lon, lat) in [(0.656651, 42.631146), (0.640276, 42.646432)] {
        let (x, y) = proj.to_local(lon, lat);
        let path = [[x - 130., y], [x, y]];
        let mut j = Journey::default();
        // Isolate the ridge. In January the western approach now also
        // crosses a snowfield and still requires individual equipment.
        let mut run = start(ORIGIN, START + 220. * 86400., SimWeather::None);
        j.prepare(&mut run, 3, 1);
        let gps = j.route_info(&run, &path);
        assert!(gps["minimum"].as_u64().unwrap() >= 2);
        assert!(j.blocked(&run, path[0], path[1]).is_some());
        assert!(j.blocked(&run, path[1], path[0]).is_none());
        assert!(j.blocked(&run, [x + 125., y], [x - 125., y]).is_some());
        j.prepare(&mut run, 3, 4);
        assert!(j.blocked(&run, path[0], path[1]).is_none());
    }
}
