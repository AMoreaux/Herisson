//! Cross-check every reference approach, not just the four named routes.
use super::*;
use crate::{
    aventure::{refresh, start},
    sortie::sim::SimWeather,
    weather::{series::WeatherSeries, ScenarioId, Source},
};

const JANUARY: f64 = 1_798_675_200.;

fn setup() -> (Journey, Sortie) {
    let mut run = start([2964.71, 1871.25, 1900.], JANUARY, SimWeather::None);
    let mut j = Journey::default();
    j.prepare(&mut run, 3, 1);
    (j, run)
}

#[test]
fn coverage_includes_all_polygons_and_real_approaches() {
    let (mut j, run) = setup();
    let map = reference();
    assert_eq!(map.peaks.len(), 428);
    assert_eq!(map.contours.len(), 19);
    assert_eq!(map.routes.len(), 262);
    assert_eq!(map.routes.iter().filter(|r| r.steep_m > 0).count(), 96);
    assert_eq!(map.routes.iter().filter(|r| r.unresolved_m > 0).count(), 7);
    for glacier in &map.contours {
        let poly = &glacier.shape;
        let p = (poly.min[0].ceil() as i32..poly.max[0] as i32)
            .find_map(|x| {
                (poly.min[1].ceil() as i32..poly.max[1] as i32).find_map(|y| {
                    let p = [f64::from(x), f64::from(y)];
                    poly.contains(p[0], p[1]).then_some(p)
                })
            })
            .expect("interior point");
        let preview = j.route_info(&run, &[p]);
        assert!(
            preview["minimum"].as_u64().unwrap() >= 2,
            "{}",
            glacier.name
        );
        assert!(j.strict_segment(&run, p, p).is_err());
    }
    let ids = map.routes.iter().map(|r| r.summit).collect::<BTreeSet<_>>();
    assert_eq!(ids.len(), 101);
    j.environment.month = 8;
    j.environment.estimated = false;
    let mut mixed = false;
    for id in ids {
        let key = format!("sommet:node/{id}");
        let mut minima = Vec::new();
        for r in map
            .routes
            .iter()
            .filter(|r| r.summit == id && r.unresolved_m == 0)
        {
            assert!(distance(map.peaks[&id], *r.points.last().unwrap()) <= 25.);
            minima.push(j.environment.on_route(r).minimum.max(1));
        }
        let best = *minima.iter().min().expect("at least one viable approach");
        assert_eq!(j.summit_access(&run, &key)["minimum"], best, "{id}");
        assert_eq!(Party::default().required(&key), best > 1, "{id}");
        mixed |= minima.contains(&1) && minima.iter().any(|&n| n >= 2);
    }
    assert!(mixed, "at least one peak has both solo and roped variants");
}

#[test]
fn storm_persists_without_weather_until_a_valid_update() {
    let (mut j, mut run) = setup();
    let peak = "sommet:node/4252339778";
    let p = reference().summits[0];
    let (mut values, _) = SimWeather::Series(std::sync::Arc::new(WeatherSeries::scenario(
        ScenarioId::PluieRegel,
        JANUARY as i64,
    )))
    .values_at(JANUARY)
    .unwrap();
    values.gust_kmh = 99.;
    values.code = 95;
    let live = Source::Live {
        fetched_at_ms: JANUARY * 1000.,
        age_s: 0.,
    };
    refresh(
        &mut run,
        JANUARY,
        SimWeather::Fixed {
            values,
            source: live,
        },
    );
    j.prepare(&mut run, 3, 4);
    let snapshot = j.summit_access(&run, peak);
    assert_eq!(snapshot["weatherState"], "live");
    assert_eq!(snapshot["weatherAt"], JANUARY);
    assert_eq!(snapshot["closed"], true);
    assert!(j.strict_segment(&run, p, p).is_err());
    values.gust_kmh = 0.;
    values.code = 0;
    for weather in [
        SimWeather::None,
        SimWeather::Fixed {
            values,
            source: Source::Fallback,
        },
        SimWeather::Fixed {
            values,
            source: Source::Cached {
                fetched_at_ms: JANUARY * 1000.,
                age_s: 4800.,
                other_cell: true,
            },
        },
    ] {
        j = serde_json::from_value(json!(j)).unwrap();
        refresh(&mut run, JANUARY, weather);
        j.prepare(&mut run, 3, 4);
        let access = j.summit_access(&run, peak);
        assert_eq!(access["weatherAt"], JANUARY);
        assert_eq!(access["estimated"], true);
        assert_eq!(access["closed"], true);
    }
    refresh(
        &mut run,
        JANUARY,
        SimWeather::Fixed {
            values,
            source: live,
        },
    );
    j.prepare(&mut run, 3, 4);
    assert_eq!(j.summit_access(&run, peak)["closed"], false);
    assert!(j.strict_segment(&run, p, p).is_ok());
}

#[test]
fn gear_advice_does_not_stop_a_large_enough_party() {
    let (mut j, run) = setup();
    j.environment.month = 8;
    j.environment.party = 4;
    let (a, b) = ([3250., -3214.], [3305., -3214.]);
    let gps = j.route_info(&run, &[a, b]);
    assert!(gps["crampons"].as_bool().unwrap());
    assert!(gps["advice"]
        .as_str()
        .unwrap()
        .contains("passage glaciaire"));
    assert!(gps["partyAdvice"]
        .as_str()
        .unwrap()
        .contains("passage glaciaire"));
    assert!(gps["firstBlock"].is_null());
    assert!(j.blocked(&run, a, b).is_none());
    assert!(j.strict_segment(&run, a, b).is_ok());
}

#[test]
fn ranked_replay_rejects_reversing_and_detects_a_thin_intersection() {
    let (mut j, run) = setup();
    j.environment.month = 8;
    let (a, b) = ([3250., -3214.], [3305., -3214.]);
    assert!(reference().control(a).glacier.is_none() && reference().control(b).glacier.is_none());
    let gps = j.route_info(&run, &[a, b]);
    assert!(gps["crossingM"].as_f64().unwrap() > 0.);
    assert_eq!(gps["firstBlock"]["passage"], "Corredor Estasen");
    assert!(j.blocked(&run, a, b).is_some());
    assert!(j.strict_segment(&run, a, b).is_err());
    assert!(j.strict_segment(&run, [f64::NAN, 0.], b).is_err());
    let [x, y] = reference().summits[0];
    let outside = [x - 90., y];
    let inside = [x - 79., y];
    j.record_path(outside, &run);
    j.environment.party = 2;
    j.record_path(inside, &run);
    j.environment.party = 1;
    assert!(j.blocked(&run, inside, outside).is_none());
    assert!(j.strict_segment(&run, inside, outside).is_err());
    assert!(j.blocked(&run, inside, [x, y]).is_some());
}

#[test]
fn the_only_solo_approach_remains_available_until_closed() {
    let (j, run) = setup();
    let env = j.environment;
    let mut solo = env.traverse(3100., 41., None, true);
    let rock = env.rock(0);
    let ice = env.traverse(3100., 38., Some(600.), true);
    let select = |s| {
        env.best_approach([(rock, 0), (ice, 0), (s, 10)], run.equip())
            .unwrap()
            .0
    };
    let selected = select(solo);
    assert_eq!(selected.minimum, 1);
    assert!(selected.crampons && selected.axe);
    solo.closed = true;
    assert_eq!(select(solo).minimum, 2);
}

#[test]
fn the_actual_first_walk_is_clear_without_a_lamp_on_a_cloudy_january_night() {
    #[derive(Deserialize)]
    struct Intro {
        intro: Vec<XY>,
    }
    let Intro { intro } = serde_json::from_str(include_str!("massif.json")).unwrap();
    let (mut j, mut run) = setup();
    j.environment.clouds = 1.;
    j.prepare(&mut run, 0, 1);
    let access = j.route_info(&run, &intro);
    assert_eq!(access["light"], 0);
    assert_eq!(access["reason"], Value::Null);
    assert!(j.environment.ambient < 0.2);
    for line in intro.windows(2) {
        assert!(j.strict_segment(&run, line[0], line[1]).is_ok());
    }
    assert!(distance(*intro.last().unwrap(), [2934.96, 1036.66]) < 30.);
}

#[test]
fn the_same_slope_can_carry_snow_a_neve_or_bare_rock() {
    let (j, _) = setup();
    let mut env = j.environment;
    let sample = |e: Environment| e.traverse(3100., 41., None, true);
    assert_eq!(sample(env).surface, "Neige saisonnière");
    env.month = 7;
    assert_eq!(sample(env).surface, "Névé");
    env.month = 8;
    assert_eq!(sample(env).surface, "Rocher");
    assert!(!sample(env).crampons);
    env.lamp = 2;
    assert!(sample(env).advice(env, Equip::default()).is_none());
    env.snow_cm = 8.;
    env.freezing_m = Some(3000.);
    assert_eq!(sample(env).surface, "Neige fraîche");
    assert!(sample(env).crampons);
    assert!(sample(env)
        .advice(env, Equip::default())
        .unwrap()
        .contains("pente enneigée"));
    assert_eq!(sample(env).minimum, 1);
}

#[test]
fn aneto_crossings_follow_the_walk_not_the_outline() {
    let (mut j, run) = setup();
    j.environment.party = 2;
    j.environment.estimated = false;
    let a = [2900., -2500.];
    let b = [3250., -2500.];
    let c = [3251., -2500.];
    let short = j.route_info(&run, &[[3200., -2400.], [3204., -2400.]]);
    assert_eq!(short["crossingM"], 4.);
    assert_eq!(short["minimum"], 2);
    assert!(short["firstBlock"].is_null());
    for end in [3249., 3250.] {
        let gps = j.route_info(&run, &[a, [end, -2500.]]);
        assert_eq!(gps["minimum"], 2);
        assert!(gps["firstBlock"].is_null());
    }
    let gps = j.route_info(&run, &[a, b, c]);
    assert_eq!(gps["firstBlock"]["atM"], 351.);
    assert_eq!(gps["longestIceM"], 351.);
    assert!(j.strict_segment(&run, a, c).is_err());
    assert!(j.blocked_path(&[a, b, c]).is_some());
    // Three stretches on the same glacier separated by exposed ground.
    let split = j.route_info(&run, &[[2800., -2400.], [3340., -2400.]]);
    assert!(split["crossingM"].as_f64().unwrap() > 350.);
    assert!(split["longestIceM"].as_f64().unwrap() < 350.);
    assert_eq!(split["minimum"], 2);
    j.environment.month = 7;
    // At 3,040 m on the north face the seasonal limit is not reached.
    assert_eq!(j.route_info(&run, &[a, c])["minimum"], 2);
    assert_eq!(j.route_info(&run, &[c, a])["minimum"], 3);
    j.environment.snow_cm = 2.;
    assert_eq!(j.route_info(&run, &[a, c])["minimum"], 3);
    j.environment.snow_cm = 0.;
    j.environment.estimated = true;
    assert_eq!(j.route_info(&run, &[a, c])["minimum"], 3);
    assert_eq!(j.route_info(&run, &[a, b])["minimum"], 2);
}

#[test]
fn recalculate_resume_and_turn_back_keep_the_crossing() {
    let (mut j, run) = setup();
    j.environment.party = 2;
    let a = [2900., -2500.];
    let b = [3249., -2500.];
    let c = [3251., -2500.];
    j.advance_crossing(a, b, true);
    j.record_path(b, &run);
    for _ in 0..2 {
        let gps = j.route_info(&run, &[b, c]);
        assert_eq!(gps["crossingM"], 2.);
        assert_eq!(gps["longestIceM"], 351.);
        assert_eq!(gps["firstBlock"]["atM"], 2.);
    }
    let mut j: Journey = serde_json::from_slice(&serde_json::to_vec(&j).unwrap()).unwrap();
    assert!(j.strict_segment(&run, b, c).is_err());
    assert!(j.blocked(&run, b, c).is_some());
    j.advance_crossing(b, [3248., -2500.], true);
    assert_eq!(j.route_info(&run, &[[3248., -2500.], b])["minimum"], 3);
    j.advance_crossing([3248., -2500.], [3350., -2500.], true);
    assert_eq!(j.route_info(&run, &[b, c])["longestIceM"], 2.);
}

#[test]
fn glacier_practice_caps_loops_without_shortening_the_crossing() {
    let (mut j, run) = setup();
    let (a, b) = ([2901., -2500.], [2906., -2500.]);
    for _ in 0..2 {
        j.advance_crossing(a, b, true);
        j.advance_crossing(b, a, true);
    }
    let before = j.practice.ui();
    let mut j: Journey = serde_json::from_slice(&serde_json::to_vec(&j).unwrap()).unwrap();
    for _ in 0..34 {
        j.advance_crossing(a, b, true);
        j.advance_crossing(b, a, true);
    }
    assert_eq!(before, j.practice.ui());
    assert_eq!(j.route_info(&run, &[a, b])["minimum"], 3);
}

#[test]
fn alpine_variants_match_route_and_current_surface() {
    let (j, run) = setup();
    let book = j.passages(&run, |_| None);
    let variants: Vec<_> = book
        .as_array()
        .unwrap()
        .iter()
        .filter(|r| r["variant"].is_string())
        .collect();
    assert_eq!(variants.len(), 4);
    for row in variants {
        assert!(row["ascentM"].as_f64().unwrap() > 0.);
        assert!(row["entryM"].as_f64().unwrap() > 2500.);
        if row["crossingM"].as_f64().unwrap() > 0. {
            assert!(row["iceSurface"].is_string());
            assert!(row["firstIceM"].as_f64().unwrap() < row["distanceM"].as_f64().unwrap());
        }
    }
}

#[test]
fn slow_glacier_steps_keep_balance_load_and_do_not_credit_rest() {
    let mut run = start([2900., -2500., 3100.], JANUARY, SimWeather::None);
    let mut j = Journey::new_adventure();
    for i in 1..=600 {
        j.prepare(&mut run, 3, 3);
        j.step_with_tracking(
            &mut run,
            ManualInput {
                pos: [2900. + f64::from(i) * 0.5, -2500., 3100.],
                moved_m: 0.5,
                slope: 0.,
                surface: crate::physio::model::Surface::Normal,
                difficulty: None,
                boost: false,
            },
            true,
            false,
        );
    }
    let before = run.rt.visible_fatigue();
    assert!(before.legs > 0.05 && before.mental > 0.02);
    let practice = j.practice.ui();
    let alpine = j.discipline_progress(Discipline::Alpinism);
    assert!(alpine.xp >= 30);
    assert_eq!(j.discipline_progress(Discipline::Trek).xp, 0);
    assert_eq!(j.discipline_progress(Discipline::Trail).xp, 0);
    j.prepare(&mut run, 3, 3);
    j.step_with_tracking(
        &mut run,
        ManualInput {
            pos: [3200., -2500., 3100.],
            moved_m: 0.,
            slope: 0.,
            surface: crate::physio::model::Surface::Normal,
            difficulty: None,
            boost: false,
        },
        true,
        false,
    );
    assert_eq!(j.practice.ui(), practice);
    assert_eq!(j.discipline_progress(Discipline::Alpinism), alpine);
    assert!(run.rt.visible_fatigue().legs <= before.legs);
    assert!(run.rt.alpine_load.is_none());
}
