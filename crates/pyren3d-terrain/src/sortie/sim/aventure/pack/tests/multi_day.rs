//! Matched adventure stages with fixed terrain and effort.
//! The movement probe sees the actual mass and previous nights' fatigue.
use super::*;
use crate::{
    aventure::{refresh, Journey},
    physio::model::Conditions,
};

const SUMMER: [&str; 2] = ["duvet-ete", "matelas-mousse"];
const MOUNTAIN: [&str; 2] = ["duvet-montagne", "matelas-isolant"];

type Forecast = (f64, f64, f64);
const MILD: Forecast = (16., 3., 0.);
const WET: Forecast = (1., 35., 4.);
const STORM: Forecast = (-3., 55., 6.);

struct Morning {
    walking_s: u32,
    quality: u64,
    legs: f64,
}

fn stage(player: &mut Player, journey: &mut Journey) -> u32 {
    let run = &mut player.run;
    run.rt.control.set_intensity(65);
    let mut time = 0;
    let mut x = 0.;
    let mut h = 1800.;
    // Out and back, 4.8 km horizontal, 360 m up and down.
    for sign in [1., -1.] {
        let slope = sign * 0.15;
        let mut left: f64 = 2400.;
        while left > 1e-6 {
            let at = Conditions {
                slope,
                altitude_m: h,
                moving: true,
                m_tech: 1.,
            };
            let step = run.rt.speed(run.rt.effort(false).0, at).min(left);
            assert!(
                step > 0. && time < 8000,
                "walk stopped at {x} after {time} s"
            );
            h += step * slope;
            x += step * sign;
            left -= step;
            // Tracking excludes random incidents from the comparison.
            let step_out = journey.step_with_tracking(
                run,
                ManualInput {
                    pos: [x, 0., h],
                    moved_m: step,
                    slope,
                    surface: Surface::Normal,
                    difficulty: None,
                    boost: false,
                },
                true,
                false,
            );
            assert!(step_out.frame.is_some());
            player.pack.tick(run);
            time += 1;
        }
    }
    time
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
        for _ in 0..3 {
            p.at(None, json!({"op":"drink","id":FLASK})).unwrap();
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
        // The east-facing pitch gets a crosswind on every night.
        let mut weather = night_weather(temp, wind, rain);
        if let SimWeather::Fixed { values, .. } = &mut weather {
            values.wind_dir_deg = 0.;
        }
        refresh(&mut p.run, morning + 43200., weather);
        let preview = p.pack.sleep_preview(&p.run);
        journey.begin_camp_sleep(&p.pack, shelter).unwrap();
        assert!(journey.rest_frame(&mut p.run, 120.));
        let report = journey.history();
        assert_eq!(report.as_array().unwrap().len(), day + 1);
        assert_eq!(report[day]["camp"], preview);
        p.mass();
        days.push(Morning {
            walking_s,
            quality: preview["qualityPct"].as_u64().unwrap(),
            legs: p.run.rt.visible_fatigue().legs,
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
    assert!(light[4].legs > enclosed[4].legs + 0.15);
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
