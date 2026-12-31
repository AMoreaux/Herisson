//! Matched adventure stages with fixed terrain and effort.
//! The movement probe sees the actual mass and previous nights' fatigue.
use super::*;
use crate::{
    aventure::{refresh, Journey},
    physio::{model::Conditions, resilience::Cause},
};

mod mountain;

const SUMMER: [&str; 2] = ["duvet-ete", "matelas-mousse"];
const MOUNTAIN: [&str; 2] = ["duvet-montagne", "matelas-isolant"];

type Forecast = (f64, f64, f64);
const MILD: Forecast = (16., 3., 0.);
const WET: Forecast = (1., 35., 4.);
const STORM: Forecast = (1., 45., 5.);

struct Morning {
    walking_s: u32,
    quality: u64,
    legs: f64,
    glycogen_g: f64,
    balance_l: f64,
}

fn traverse(
    player: &mut Player,
    journey: &mut Journey,
    pos: &mut [f64; 3],
    slope: f64,
    mut left: f64,
) -> std::result::Result<u32, Cause> {
    let run = &mut player.run;
    let mut time = 0;
    while left > 1e-6 {
        let at = Conditions {
            slope,
            altitude_m: pos[2],
            moving: true,
            m_tech: 1.,
        };
        let step = run.rt.speed(run.rt.effort(false).0, at).min(left);
        assert!(
            (step > 0. || run.rt.resilience.stopped()) && time < 8000,
            "walk stopped at {pos:?} after {time} s, {:?}, {:?}",
            run.phase,
            run.rt.resilience.retired
        );
        pos[2] += step * slope;
        pos[0] += step * slope.signum();
        left -= step;
        // Tracking excludes random incidents from the comparison.
        let step_out = journey.step_with_tracking(
            run,
            ManualInput {
                pos: *pos,
                moved_m: step,
                slope,
                surface: Surface::Normal,
                difficulty: None,
                boost: false,
            },
            true,
            false,
        );
        assert!(step_out.frame.is_some(), "missing frame at {pos:?}");
        player.pack.tick(run);
        time += 1;
        if let Some(reason) = run.rt.resilience.retired {
            return Err(reason);
        }
    }
    Ok(time)
}

fn stage(player: &mut Player, journey: &mut Journey) -> u32 {
    player.run.rt.control.set_intensity(65);
    let mut pos = [0., 0., 1800.];
    // Out and back, 4.8 km horizontal, 360 m up and down.
    let up = traverse(player, journey, &mut pos, 0.15, 2400.).unwrap();
    let down = traverse(player, journey, &mut pos, -0.15, 2400.).unwrap();
    assert_eq!(player.run.rt.resilience.stops, 0);
    up + down
}

fn trek(shelter: &str, bedding: [&str; 2], nights: [Forecast; 5]) -> Vec<Morning> {
    let mut p = Player::new();
    let mut journey = Journey::default();
    for id in ["sac-rando-20", shelter, bedding[0], bedding[1], FLASK] {
        p.buy(id);
    }
    for _ in &nights {
        p.buy(BAR);
    }
    p.wait();
    let grams = p.pack.mass_g();
    let mut days = Vec::with_capacity(nights.len());
    for (day, (temp, wind, rain)) in nights.into_iter().enumerate() {
        let morning = 1_798_675_200. + day as f64 * 86400.;
        refresh(&mut p.run, morning, night_weather(14., 2., 0.));
        p.pack.fill_at_source(&mut p.run, false).unwrap();
        p.wait();
        p.at(None, json!({"op":"eat","id":BAR})).unwrap();
        p.wait();
        for _ in 0..3 {
            p.at(None, json!({"op":"drink","id":FLASK})).unwrap();
            p.wait();
        }
        p.mass();
        let walking_s = stage(&mut p, &mut journey);
        let cmd = json!({"op":"pitch","id":shelter,"site":2});
        p.pack
            .camp_action(&p.run, &cmd, false, Some(&flat_camp()))
            .unwrap();
        for _ in 0..p.pack.setup_seconds(shelter).unwrap() {
            p.second();
        }
        // Refill at the evening source too. A full night costs more water
        // than the former six and a half simulated minutes of exposure.
        p.pack.fill_at_source(&mut p.run, false).unwrap();
        p.wait();
        for _ in 0..3 {
            p.at(None, json!({"op":"drink","id":FLASK})).unwrap();
            p.wait();
        }
        // The east-facing pitch gets a crosswind on every night.
        let mut weather = night_weather(temp, wind, rain);
        if let SimWeather::Fixed { values, .. } = &mut weather {
            values.wind_dir_deg = 0.;
        }
        refresh(&mut p.run, morning + 43200., weather);
        let preview = p.pack.sleep_preview(&p.run);
        journey.begin_camp_sleep(&p.pack, shelter).unwrap();
        assert!(journey.rest_frame(&mut p.run, NIGHT));
        let report = journey.history();
        assert_eq!(report.as_array().unwrap().len(), day + 1);
        assert_eq!(report[day]["camp"], preview);
        p.mass();
        days.push(Morning {
            walking_s,
            quality: preview["qualityPct"].as_u64().unwrap(),
            legs: p.run.rt.visible_fatigue().legs,
            glycogen_g: p.run.rt.state.glycogen_g,
            balance_l: p.run.rt.hydration.as_ref().unwrap().balance_l(),
        });
        p.pack
            .camp_action(&p.run, &json!({"op":"fold","id":shelter}), false, None)
            .unwrap();
    }
    eprintln!(
        "{shelter} {bedding:?} {grams}g {nights:?} (sleep %, legs %) {:?}",
        days.iter()
            .map(|d| (d.quality, (d.legs * 10000.).round() / 100.))
            .collect::<Vec<_>>()
    );
    days
}

#[test]
fn mild_nights_keep_the_light_kit_competitive() {
    let light = trek("tarp-leger", SUMMER, [MILD; 5]);
    // One bar and six sips per stage leave real cumulative deficits.
    assert!(light[4].glycogen_g < light[0].glycogen_g);
    assert!(light[4].balance_l < light[0].balance_l && light[4].balance_l < 0.);
    eprintln!(
        "Five light stages: {:.2} g, {:+.3} L",
        light[4].glycogen_g, light[4].balance_l
    );
    let insulated = trek("tarp-leger", ["duvet-ete", "matelas-isolant"], [MILD; 5]);
    let alpine = trek("tente-altitude", MOUNTAIN, [MILD; 5]);
    // The first walk precedes any recovery and isolates the cost of carrying gear.
    assert!(light[0].walking_s < alpine[0].walking_s);
    for (foam, pad) in light.iter().zip(insulated) {
        assert!(foam.quality < pad.quality && pad.quality - foam.quality <= 2);
        assert!(foam.legs > pad.legs && foam.legs - pad.legs < 0.015);
    }
    assert!(light[4].legs < alpine[4].legs + 0.015);
}

#[test]
fn cold_wet_nights_reward_each_layer_of_protection() {
    let light = trek("tarp-leger", SUMMER, [WET; 5]);
    let insulated = trek("tarp-leger", ["duvet-ete", "matelas-isolant"], [WET; 5]);
    let warm = trek("tarp-leger", MOUNTAIN, [WET; 5]);
    let enclosed = trek("tente-trek", MOUNTAIN, [WET; 5]);
    for day in 0..light.len() {
        let kits = [&light[day], &insulated[day], &warm[day], &enclosed[day]];
        for pair in kits.windows(2) {
            assert!(pair[0].quality < pair[1].quality);
            assert!(pair[0].legs > pair[1].legs);
        }
    }
    assert!(light[4].legs > 2. * enclosed[4].legs);
}

#[test]
fn a_storm_changes_the_next_stage_and_the_following_night() {
    let calm = trek("tarp-leger", SUMMER, [MILD; 5]);
    let storm = trek("tarp-leger", SUMMER, [MILD, MILD, STORM, MILD, MILD]);
    assert_eq!(storm[2].walking_s, calm[2].walking_s);
    assert!(storm[2].legs > calm[2].legs);
    assert!(storm[3].walking_s > calm[3].walking_s);
    assert_eq!(storm[3].quality, calm[3].quality);
    assert!(storm[3].legs > calm[3].legs);
    assert!(storm[4].legs < storm[3].legs);
    assert!((storm[4].legs - calm[4].legs).abs() < 0.005);
}

#[test]
fn mild_air_only_relaxes_insulation_for_a_carried_pad() {
    let score = |extra: &[&str], wx| {
        let mut p = night_player("tarp-leger", extra);
        p.run.setup.weather = wx;
        p.pack.sleep_preview(&p.run)["qualityPct"].as_u64().unwrap()
    };
    let summer = |temp| score(&SUMMER, night_weather(temp, 0., 0.));
    assert!(summer(8.) < summer(12.) && summer(12.) < summer(16.));
    assert_eq!(summer(16.), summer(22.));
    assert_eq!(score(&["duvet-ete"], night_weather(16., 0., 0.)), 85);
    assert_eq!(score(&SUMMER, SimWeather::None), 70);
    assert!(score(&SUMMER, night_weather(16., 55., 6.)) < summer(8.));
}

// Return to the same flat pitch to isolate movement time from relocation.
fn walk(p: &mut Player, j: &mut Journey, seconds: u32) {
    p.pack
        .camp_action(&p.run, &json!({"op":"fold","id":"tarp-leger"}), false, None)
        .unwrap();
    for i in 0..seconds {
        let step = j.step_with_tracking(
            &mut p.run,
            ManualInput {
                pos: [f64::from((i + 1) % 2), 0., 1800.],
                moved_m: 1.,
                slope: 0.,
                surface: Surface::Normal,
                difficulty: None,
                boost: false,
            },
            true,
            false,
        );
        assert!(step.frame.is_some());
        p.pack.tick(&mut p.run);
    }
    p.pack
        .camp_action(
            &p.run,
            &json!({"op":"pitch","id":"tarp-leger","site":2}),
            false,
            Some(&flat_camp()),
        )
        .unwrap();
    for _ in 0..p.pack.setup_seconds("tarp-leger").unwrap() {
        p.second();
    }
}

#[test]
fn camp_rests_follow_walked_time_across_saves_and_repeated_pitches() {
    let id = "tarp-leger";
    let mut p = night_player(id, &SUMMER);
    let mut j = Journey::default();
    assert!(j.begin_camp_nap(&p.pack, id).is_err());
    j.begin_camp_sleep(&p.pack, id).unwrap();
    assert!(j.rest_frame(&mut p.run, NIGHT));
    // A previous save has the completed outing but no camp nap flag.
    let mut old = json!(j);
    old["outing"]
        .as_object_mut()
        .unwrap()
        .remove("camp_nap_taken");
    j = serde_json::from_value(old).unwrap();
    p.resume();
    assert!(j.valid(&p.run));
    refresh(&mut p.run, 1_798_675_200. + 86400., SimWeather::None);
    walk(&mut p, &mut j, 0);
    assert_eq!(
        j.camp_rest_options(),
        json!({"stage":2,"sleepWalkS":1800,"napWalkS":300})
    );
    assert!(j.begin_camp_sleep(&p.pack, id).is_err());
    walk(&mut p, &mut j, 298);
    assert!(j.begin_camp_nap(&p.pack, id).is_err());
    walk(&mut p, &mut j, 2);
    assert!(j.begin_camp_nap(&p.pack, "tente-trek").is_err());
    j.begin_camp_nap(&p.pack, id).unwrap();
    assert_eq!(j.camp_sleep(), None);
    let elapsed = p.run.clock_s;
    let distance = p.run.rt.session.distance_m;
    let history = j.history();
    assert!(!j.rest_frame(&mut p.run, NAP / 2.));
    j = serde_json::from_value(json!(j)).unwrap();
    p.resume();
    assert!(j.valid(&p.run) && j.rest_matches(&p.pack));
    assert_eq!(j.rest_info(), json!({"kind":"nap","remaining":NAP / 2.}));
    assert!(!j.rest_frame(&mut p.run, 0.));
    assert!(j.rest_frame(&mut p.run, NAP / 2.));
    assert_eq!(p.run.clock_s, elapsed + 1200);
    assert_eq!(p.run.rt.session.distance_m, distance);
    assert_eq!(j.history(), history);
    j = serde_json::from_value(json!(j)).unwrap();
    assert!(j.begin_camp_nap(&p.pack, id).is_err());
    assert_eq!(
        j.camp_rest_options(),
        json!({"stage":2,"sleepWalkS":1500,"napWalkS":null})
    );
    walk(&mut p, &mut j, 1498);
    assert!(j.begin_camp_sleep(&p.pack, id).is_err());
    walk(&mut p, &mut j, 2);
    assert!(j.begin_camp_nap(&p.pack, id).is_err());
    j.begin_camp_sleep(&p.pack, id).unwrap();
    assert!(j.rest_frame(&mut p.run, NIGHT));
    assert_eq!(j.rest_ticks(), 28800);
    assert_eq!(j.history().as_array().unwrap().len(), 2);
    assert_eq!(
        j.camp_rest_options(),
        json!({"stage":3,"sleepWalkS":1800,"napWalkS":300})
    );
}

#[test]
fn camp_nap_only_adds_a_comfort_weighted_mental_bonus() {
    for weather in [night_weather(16., 3., 0.), night_weather(1., 35., 4.)] {
        let mut p = night_player("tarp-leger", &SUMMER);
        let mut j = Journey::default();
        walk(&mut p, &mut j, 300);
        p.run.setup.weather = weather;
        p.run.rt.fatigue.mental = 0.6;
        p.run.rt.state.glycogen_g = 180.;
        p.run.rt.state.dietary.available_g = 10.;
        p.run.drink_at_station(0.15);
        let quality = p.pack.sleep_preview(&p.run)["qualityPct"].as_f64().unwrap();
        j.begin_camp_nap(&p.pack, "tarp-leger").unwrap();
        assert!(!j.rest_frame(&mut p.run, NAP / 2.));
        let before = p.run.rt.fatigue;
        j.wake(&mut p.run).unwrap();
        assert_eq!(j.rest_ticks(), 0);
        let after = p.run.rt.fatigue;
        assert!(before.mental > 0.);
        assert!((after.mental - before.mental * (1. - quality / 400.)).abs() < 1e-8);
        assert_eq!(after.legs, before.legs);
        assert_eq!(after.arms, before.arms);
        assert!(p.run.rt.state.glycogen_g <= 180.);
        assert!(p.run.rt.hydration.as_ref().unwrap().absorbed_l > 0.);
    }
}
