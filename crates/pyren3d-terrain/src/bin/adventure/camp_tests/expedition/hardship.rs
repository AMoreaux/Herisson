//! Continue around the same loop, carrying the first week's fatigue and stock.
use super::*;

const STORM: (i32, i32, i32) = (-2, 35, 4);
const MILD: (i32, i32, i32) = (14, 3, 0);
const NIGHTS: u32 = 14;

impl Trek<'_> {
    fn reject(&mut self, action: Value, reason: &str) {
        let error = self
            .batch(vec![Input::Action { action }], None)
            .unwrap_err();
        assert_eq!(error, reason);
        self.reconnect();
    }

    fn cooking_budget(&self) -> Value {
        let state = self.state();
        let run =
            aventure::restore(state.snapshot, self.now as f64 / 1000., SimWeather::None).unwrap();
        state.pack.autonomy(&run)["cooking"].clone()
    }

    fn replace_gas(&mut self, stage: usize) {
        let camp = self.pos();
        let budget = self.cooking_budget();
        assert_eq!(budget["portions"], 2);
        assert_eq!(budget["gasG"], 4);
        assert_eq!(budget["meals"], 0);
        self.reject(
            json!({"op":"cook","id":FOOD}),
            "Pas assez de gaz. Emporte une cartouche au refuge.",
        );
        self.action(json!({"op":"fold","id":ALPINE[0]}));
        let buy = json!({"op":"buy","id":"gaz-100"});
        self.reject(buy.clone(), "Rejoins un refuge gardé pour cette action.");
        self.enter_hut();
        let before = self.state().journey.drops;
        self.action(buy);
        assert!(self.state().journey.drops < before);
        self.refill();
        self.action(json!({"op":"exit"}));
        self.go(camp);
        self.pitch(stage, ALPINE[0]);
        let budget = self.cooking_budget();
        assert_eq!(budget["gasG"], 104);
        assert_eq!(budget["meals"], 2);
    }
}

#[test]
#[ignore = "requires generated data/tiles/maladeta"]
fn fourteen_days_with_a_forced_resupply() {
    let w = reference_world();
    let mut t = Trek::start(&w, supplies(&ALPINE, NIGHTS));
    assert_eq!(t.cooking_budget()["meals"], 12);
    let mut quality = Vec::new();
    for day in 1..=NIGHTS {
        // Only the first leg starts at La Besurta. Repeat legs 2 to 7 from the hut area.
        let stage = if day == 1 {
            0
        } else {
            1 + (day as usize - 2) % 6
        };
        t.now = START + DAY * i64::from(day - 1);
        t.weather = (16, 4, 0);
        if day == 8 {
            assert_eq!(t.water(), 800);
            t.reject(json!({"op":"fill"}), "Rejoins un point d’eau.");
            t.go(TAP.map(f64::from));
            t.refill();
        }
        t.hike(stage, DAYS[stage], Drinks::FourStops);
        // Fix the overnight departure seed for an uninterrupted replay.
        // interrupted_stage covers a forced rescue with the same live rules.
        t.now += (12 * 60 + if matches!(day, 2 | 9) { 5 } else { 0 }) * 60_000;
        t.pitch(stage, ALPINE[0]);
        if day == 13 {
            t.replace_gas(stage);
        }
        t.cook(NIGHTS + 1 - day);
        t.weather = if (3..=6).contains(&day) { STORM } else { MILD };
        t.sleep(ALPINE[0]);
        let state = t.state();
        let history = state.journey.history();
        assert_eq!(history.as_array().unwrap().len(), day as usize);
        let report = history.as_array().unwrap().last().unwrap();
        let camp = &report["camp"];
        eprintln!(
            "day {day}, {} ml, {} °C, sleep {}%",
            t.water(),
            camp["minTempC"],
            camp["qualityPct"]
        );
        assert_eq!(camp["weatherMissing"], false);
        assert_eq!(camp["peakWindKmh"], t.weather.1);
        assert_eq!(camp["peakRainMmH"], t.weather.2);
        if t.weather == STORM {
            assert!(camp["minTempC"].as_i64().unwrap() <= 0);
        }
        quality.push(camp["qualityPct"].as_u64().unwrap());
        assert!(report["distanceM"].as_f64().unwrap() > 3000.);
        let run =
            aventure::restore(state.snapshot, t.now as f64 / 1000., SimWeather::None).unwrap();
        assert!(state.journey.valid(&run));
        let hydration = run.rt.hydration.as_ref().unwrap();
        assert_eq!(
            (hydration.drunk_l * 1000.).round() as u64,
            1200 * u64::from(day)
        );
        assert_eq!(1200 * u64::from(day) + t.water(), 2600 + t.refilled_ml);
        assert_eq!((hydration.water_left_l() * 1000.).round() as u64, t.water());
        assert!(run.rt.state.glycogen_g > 0.);
        let gas = if day < 13 { 100 } else { 200 };
        assert_eq!(state.pack.autonomy(&run)["cooking"]["gasG"], gas - 8 * day);
        assert_eq!(state.pack.count(FOOD), NIGHTS - day);
        assert_eq!(state.pack.count(BAR), 2 * (NIGHTS - day));
        let stock = &t.reply["inventory"]["stock"];
        assert_eq!(stock["briquet"]["spent"], day);
        assert_eq!(stock[LAMP]["spent"], 8 * 3600);
        t.action(json!({"op":"fold","id":ALPINE[0]}));
    }
    // Same camps on the second loop, this time in mild, dry weather.
    for i in 2..6 {
        assert!(quality[i] < quality[i + 6]);
    }
    assert_eq!(t.refilled_ml, 15_600);
    assert_eq!(t.water(), 1400);
}

// Skip the first tap. There is no refill on leg two either.
fn two_cold_nights<'a>(w: &'a World, kit: &[&str]) -> Trek<'a> {
    let mut t = Trek::start(w, supplies(kit, 3));
    let direct: Vec<_> = DAYS[0].iter().copied().filter(|&p| p != TAP).collect();
    for (stage, route) in [direct.as_slice(), DAYS[1]].into_iter().enumerate() {
        t.now = START + DAY * stage as i64;
        t.weather = (16, 4, 0);
        t.hike(stage, route, Drinks::FourStops);
        t.now += 12 * 3600 * 1000;
        t.pitch(stage, kit[0]);
        t.cook(3 - stage as u32);
        t.weather = STORM;
        t.action(json!({"op":"camp-sleep","id":kit[0]}));
        if kit.len() == 1 && stage == 0 {
            // Eight full hours in this storm now require rescue without bedding.
            let before = t.now;
            t.reject(json!({"op":"rest-finished"}), "Secours nécessaire.");
            t.now = before;
        }
        // Compare both kits on the same cold start followed by a dry night.
        t.send(vec![Input::Rest { rest: 15. }], None);
        t.weather = MILD;
        t.action(json!({"op":"rest-finished"}));
        t.action(json!({"op":"fold","id":kit[0]}));
    }
    // The last sip from the 2 L reservoir is 50 ml. Two full sips remain in the flask.
    assert_eq!(t.water(), 300);
    assert_eq!(
        t.reply["inventory"]["stock"]["katadyn-befree-0-6l"]["water_ml"],
        300
    );
    t
}

#[test]
#[ignore = "requires generated data/tiles/maladeta"]
fn missing_bedding_and_empty_flasks() {
    let w = reference_world();
    let mut bare = two_cold_nights(&w, &ALPINE[..1]);
    let equipped = two_cold_nights(&w, &ALPINE);
    let bare_history = bare.state().journey.history();
    let equipped_history = equipped.state().journey.history();
    for i in 0..2 {
        let a = &bare_history[i]["camp"];
        let b = &equipped_history[i]["camp"];
        eprintln!(
            "night {}, {} °C, bare {}%, equipped {}%",
            i + 1,
            a["minTempC"],
            a["qualityPct"],
            b["qualityPct"]
        );
        assert_eq!(a["site"], b["site"]);
        assert!(a["minTempC"].as_i64().unwrap() < 0);
        assert!(b["duvet"].is_string() && b["pad"].is_string());
        assert!(a["duvet"].is_null() && a["pad"].is_null());
        assert_eq!(a["minTempC"], b["minTempC"]);
        assert!(a["qualityPct"].as_u64().unwrap() < b["qualityPct"].as_u64().unwrap());
    }

    let leg_fatigue = |t: &Trek<'_>| {
        aventure::restore(t.state().snapshot, t.now as f64 / 1000., SimWeather::None)
            .unwrap()
            .rt
            .visible_fatigue()
            .legs
    };
    assert!(leg_fatigue(&bare) > leg_fatigue(&equipped));

    bare.now = START + 2 * DAY;
    bare.weather = (16, 4, 0);
    bare.drink(2);
    assert_eq!(bare.water(), 0);
    bare.reject(
        json!({"op":"drink"}),
        pyren3d_terrain::physio::hydratation::ERR_EMPTY,
    );
    bare.reject(json!({"op":"fill"}), "Rejoins un point d’eau.");
    for &p in DAYS[2] {
        bare.go(p.map(f64::from));
        if p == SPRING {
            break;
        }
    }
    assert!(!w.water(bare.pos()).unwrap().potable);
    bare.refill();
    bare.reconnect();
    let run = aventure::restore(
        bare.state().snapshot,
        bare.now as f64 / 1000.,
        SimWeather::None,
    )
    .unwrap();
    let hydration = run.rt.hydration.as_ref().unwrap();
    assert_eq!(hydration.filtered_refills, 1);
    assert!((hydration.drunk_l - 2.6).abs() < 1e-6);
    bare.drink(1);
    assert_eq!(bare.water(), 2450);
}
