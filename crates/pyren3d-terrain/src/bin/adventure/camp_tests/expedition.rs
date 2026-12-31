//! Multi-day expeditions on the reference terrain, with the same inventory and runner.
use super::*;

mod forecast;
mod hardship;

const DAY: i64 = 86_400_000;
const START: i64 = 1_783_843_200_000;
const LAMP: &str = "lanterne-poche";
const FOOD: &str = "ration-risotto";
const BAR: &str = "clif-bar-chocolate-chip";
const LIGHT: [&str; 3] = ["tarp-leger", "duvet-ete", "matelas-mousse"];
const ALPINE: [&str; 3] = ["tente-altitude", "duvet-montagne", "matelas-isolant"];

// A returning hiker prepares a paid loadout once, before leaving for La Besurta.
fn supplies(kit: &[&str], days: u32) -> Pack {
    let mut p = Pack::default();
    let mut run = aventure::start([0., 0., 1800.], START as f64 / 1000., SimWeather::None);
    let mut drops = 10_000;
    let hut = Some(pyren3d_terrain::aventure_atlas::RENCLUSE);
    for id in [
        "sac-alpinisme-35",
        "chaussures-sentier",
        "kiprun-trail-run-500-h",
        "short-trail",
        "katadyn-befree-0-6l",
        "hydrapak-contour-2l",
        "rechaud-compact",
        "gaz-100",
        "briquet",
        LAMP,
    ]
    .into_iter()
    .chain(kit.iter().copied())
    .chain((0..days).flat_map(|_| [FOOD, BAR, BAR]))
    {
        p.apply(
            &mut run,
            &mut drops,
            hut,
            false,
            &json!({"op":"buy","id":id}),
        )
        .unwrap_or_else(|e| panic!("{id}: {e}"));
    }
    // Stow the filter flask before departure so both hands can pitch the tent.
    p.apply(
        &mut run,
        &mut drops,
        hut,
        false,
        &json!({"op":"move","id":"katadyn-befree-0-6l","slot":"bag"}),
    )
    .unwrap();
    assert_eq!(p.hands(), [None, None]);
    p.apply(&mut run, &mut drops, hut, false, &json!({"op":"fill"}))
        .unwrap();
    for _ in 0..p.busy_s() {
        p.tick(&mut run);
    }
    assert_eq!(p.count(FOOD), days);
    assert_eq!(p.count(BAR), days * 2);
    for item in kit {
        assert_eq!(p.count(item), 1, "{item} left in storage");
    }
    p
}
// Local metres, east and north. Each day's last target is the campsite.
// Keep the bends around rock steps and use the same surveyed sites for both shelters.
// Detours to the Rencluse tap, the northern spring and Fuen de los Baños.
const TAP: [i32; 2] = [2896, 1013];
const SPRING: [i32; 2] = [-978, 4515];
const ALBA: [i32; 2] = [-1794, 1228];
const PASSES: [i32; 2] = [-2538, 1683];
const BANOS: [i32; 2] = [-2565, 54];
#[rustfmt::skip]
const DAYS: [&[[i32; 2]]; 7] = [
    &[
        [3080, 1880], [3560, 1760], [4040, 1300], [3560, 1560], [3360, 1560],
        [3012, 1324], [2992, 1104], TAP, [2860, 1010],
    ],
    &[
        [2980, 1082], [3160, 1480], [3000, 1960], [2680, 2200], [2490, 2260], [2240, 2360],
        [1160, 2400], [840, 2480], [680, 2640], [400, 2640], [200, 2840],
        [-100, 2820],
    ],
    &[
        [-850, 2800], [-720, 3000], [-720, 3480], [-840, 3640], [-1028, 3680],
        SPRING, [-1016, 3784], [-760, 3560], [-720, 3000], [-840, 2840],
        [-703, 2678],
    ],
    &[
        [-920, 2440], [-1440, 2480], [-1640, 2280], [-1920, 2250], [-1880, 2080],
        [-2120, 1840], PASSES, [-2480, 1600], [-2192, 1588], [-1960, 1480],
        ALBA, [-1882, 1256],
    ],
    &[
        [-1990, 1262], [-2480, 880], [-2870, 883], [-2720, 800], [-2400, 360],
        [-2400, 200], BANOS, [-2400, 200], [-2400, 320], [-2640, 560],
        [-3504, 988], [-3280, 840], [-2570, 868],
    ],
    &[
        [-2666, 974], [-2520, 1280], PASSES, [-2360, 1840], [-2440, 2080],
        [-2364, 2280], [-2570, 2800], [-1440, 2480], [-1280, 2480], [-1048, 2684],
        [-730, 2670],
    ],
    &[
        [-40, 2840], [840, 2840], [880, 2770], [1000, 2640], [1400, 2640],
        [2500, 2270], [2920, 2000], [3096, 1552], TAP, [2944, 1080],
    ],
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Drinks {
    TwoStops,
    FourStops,
}

struct Trek<'a> {
    world: &'a World,
    now: i64,
    reply: Value,
    refilled_ml: u64,
    weather: (i32, i32, i32),
}

impl<'a> Trek<'a> {
    fn start(world: &'a World, pack: Pack) -> Self {
        let mut t = Self {
            world,
            now: START,
            reply: Value::Null,
            refilled_ml: 0,
            weather: (16, 4, 0),
        };
        t.send(vec![], None);
        t.send(vec![], Some(pack));
        assert_eq!(t.water(), 2600);
        t
    }

    fn sky(&self) -> weather::openmeteo::CellValues {
        let (temp, wind, rain) = self.weather;
        let weather = json!({
            "elevation":1800,
            "current":{
                "time":self.now/1000, "interval":3600, "temperature_2m":temp,
                "wind_speed_10m":wind, "wind_gusts_10m":wind, "wind_direction_10m":0,
                "precipitation":rain,
            }
        });
        weather::openmeteo::parse(&weather.to_string(), 12)
            .unwrap()
            .now
    }

    // Only the first transfer supplies inventory. Every subsequent server
    // call resumes the last private save, including during cooking and rest.
    fn batch(&mut self, inputs: Vec<Input>, inventory: Option<Pack>) -> Result<Value, String> {
        let before = self.now;
        let sleeping = self.reply["display"]["rest"]["remaining"].as_f64();
        if let Some(seconds) = sleeping {
            if matches!(inputs.first(), Some(Input::Action { action }) if action["op"] == "rest-finished")
            {
                self.now += (seconds * 1000.).ceil() as i64;
            }
        }
        self.now += inputs
            .iter()
            .map(|i| match i {
                Input::Walk { .. } => 1000. / aventure::SPEED,
                Input::Rest { rest } => rest * 1000.,
                _ => 0.,
            })
            .sum::<f64>()
            .ceil() as i64;
        let previous = self.reply["saved"].as_str().map(str::to_owned);
        let values = self.sky();
        simulate_with(
            self.world,
            Batch {
                previous_at: sleeping.map(|_| before),
                protocol: PROTOCOL,
                trip: "seven".into(),
                now: self.now,
                previous,
                inventory,
                inputs,
                line: Some(records::PARKING.into()),
                belay: None,
                team: 1,
                roster: String::new(),
                award: None,
                _legacy_weather: None,
            },
            |time| {
                (
                    time,
                    SimWeather::Fixed {
                        values,
                        source: weather::Source::Adventure,
                    },
                )
            },
        )
    }
    fn send(&mut self, inputs: Vec<Input>, inventory: Option<Pack>) {
        self.try_send(inputs, inventory).unwrap();
    }
    fn try_send(&mut self, inputs: Vec<Input>, inventory: Option<Pack>) -> Result<(), String> {
        self.reply = self.batch(inputs, inventory).unwrap_or_else(|e| {
            panic!("{} at {}: {e}", self.now, self.reply["display"]["position"])
        });
        let incident = &self.reply["display"]["incident"];
        if !incident.is_null() {
            if incident["choices"].as_array().unwrap().is_empty() {
                eprintln!("Forced rescue at {:?}: {incident}", self.pos());
                return Err(incident["kind"].as_str().unwrap().to_owned());
            }
            // Use a proposed decision, never suppress incidents or bypass rescue.
            let id = incident["choices"]
                .as_array()
                .unwrap()
                .iter()
                .find(|c| c["id"].as_str().unwrap().ends_with("-slow"))
                .unwrap_or_else(|| panic!("Forced rescue at {:?}: {incident}", self.pos()))["id"]
                .clone();
            self.action(json!({"op":"decide","choice":id}));
        }
        Ok(())
    }
    fn action(&mut self, action: Value) {
        self.send(vec![Input::Action { action }], None);
    }
    fn pos(&self) -> Point {
        serde_json::from_value(self.reply["display"]["position"].clone()).unwrap()
    }
    fn steps(&mut self, aim: Point, n: u32) -> Result<(), String> {
        self.try_send(
            (0..n)
                .map(|_| Input::Walk {
                    aim,
                    effort: 55,
                    boost: false,
                })
                .collect(),
            None,
        )
    }
    // Re-aim from the last verified position within the 100 m and 15 s limits.
    fn go(&mut self, goal: Point) {
        self.try_go(goal).unwrap();
    }
    fn try_go(&mut self, goal: Point) -> Result<(), String> {
        for _ in 0..250 {
            let p = self.pos();
            let d = distance(p, goal);
            if d < 0.05 {
                return Ok(());
            }
            let f = (90. / d).min(1.);
            let aim = [p[0] + (goal[0] - p[0]) * f, p[1] + (goal[1] - p[1]) * f];
            self.steps(aim, (d / 2.).clamp(1., 45.) as u32)?;
        }
        panic!("stuck {:?} -> {goal:?}", self.pos())
    }
    fn wait(&mut self, mut n: u32) {
        while n > 0 {
            let ticks = n.min(45);
            self.steps(self.pos(), ticks).unwrap();
            n -= ticks;
        }
    }
    fn state(&self) -> State {
        serde_json::from_str(self.reply["saved"].as_str().unwrap()).unwrap()
    }

    fn water(&self) -> u64 {
        self.reply["inventory"]["stock"]
            .as_object()
            .unwrap()
            .values()
            .filter_map(|item| item["water_ml"].as_u64())
            .sum()
    }
    fn refill(&mut self) {
        let before = self.water();
        self.action(json!({"op":"fill"}));
        let delay = self.state().pack.busy_s();
        assert_eq!(delay == 0, self.state().book.indoors);
        self.wait(delay);
        assert!(before < self.water());
        self.refilled_ml += self.water() - before;
        assert_eq!(self.water(), 2600);
    }
    fn consume(&mut self, action: Value) {
        self.action(action);
        // Replay the stop for a buried item. Accessible supplies cost no ticks.
        self.wait(self.state().pack.busy_s());
    }
    fn drink(&mut self, sips: u32) {
        let before = self.water();
        for _ in 0..sips {
            self.consume(json!({"op":"drink"}));
        }
        // The last sip from a container may be partial.
        assert!(self.water() < before);
    }
    fn hike(&mut self, day: usize, route: &[[i32; 2]], drinks: Drinks) {
        self.try_hike(day, route, drinks).unwrap();
    }
    fn try_hike(&mut self, day: usize, route: &[[i32; 2]], drinks: Drinks) -> Result<(), String> {
        let split = drinks == Drinks::FourStops;
        // The extra turns at La Rencluse are close together. Take the second
        // bar at the farthest bend, around halfway by distance on day one.
        let half = if day == 0 { 3 } else { route.len() / 2 + 1 };
        for (i, &goal) in route.iter().enumerate() {
            if i == 0 || i == half {
                self.consume(json!({"op":"eat","id":BAR}));
                self.drink(if split { 2 } else { 4 });
            }
            // Keep the same quantities on each side of the five water stops.
            if split && (i == 2 || i == (half + route.len()) / 2) {
                self.drink(2);
            }
            self.try_go(goal.map(f64::from))?;
            if matches!(
                (day, goal),
                (0, TAP) | (2, SPRING) | (3, ALBA) | (4, BANOS) | (5, PASSES)
            ) {
                let source = self.world.water(self.pos()).unwrap();
                assert_eq!(source.potable, goal == TAP);
                self.refill();
            }
        }
        Ok(())
    }
    fn reconnect(&mut self) {
        let inventory = self.reply["inventory"].clone();
        let display = self.reply["display"].clone();
        self.now += 600_000;
        self.send(vec![], None);
        assert_eq!(self.reply["inventory"], inventory);
        for key in ["seconds", "drops", "rest", "incident"] {
            assert_eq!(self.reply["display"][key], display[key]);
        }
        assert!(
            (self.reply["display"]["distance"].as_f64().unwrap()
                - display["distance"].as_f64().unwrap())
            .abs()
                < 1e-6
        );
    }
    fn pitch(&mut self, day: usize, shelter: &str) {
        self.pitch_at(shelter, [0, 2, 1, 0, 3, 0, 2][day]);
    }
    fn pitch_at(&mut self, shelter: &str, site: u8) {
        self.action(json!({"op":"pitch","id":shelter,"site":site}));
        self.wait(
            self.state().pack.camp_status()["remaining"]
                .as_u64()
                .unwrap() as u32,
        );
    }
    fn cook(&mut self, portions: u32) {
        if self.reply["inventory"]["stock"][LAMP]["spent"] != 8 * 3600 {
            self.action(json!({"op":"lantern-on","id":LAMP}));
        }
        self.action(json!({"op":"cook","id":FOOD}));
        self.wait(120);
        assert_eq!(self.state().pack.count(FOOD), portions);
        self.reconnect();
        self.wait(120);
        assert_eq!(self.state().pack.count(FOOD), portions - 1);
    }
    fn sleep(&mut self, shelter: &str) {
        self.action(json!({"op":"camp-sleep","id":shelter}));
        self.finish_sleep();
    }
    fn finish_sleep(&mut self) {
        let remaining = 8. * 3600. / aventure::SPEED;
        assert_eq!(self.reply["display"]["rest"]["remaining"], remaining);
        self.send(vec![Input::Rest { rest: 15. }], None);
        self.reconnect();
        self.action(json!({"op":"rest-finished"}));
        assert_eq!(self.reply["display"]["distance"], 0.);
        assert!(self.reply["display"]["rest"].is_null());
    }
    fn bivouac(&mut self, day: usize, shelter: &str) {
        // Use the same overnight timing for both kits and both drinking
        // schedules. The longer fifth stop keeps the four comparisons intact.
        self.now += (12 * 60 + if day == 4 { 5 } else { 0 }) * 60_000;
        self.pitch(day, shelter);
        self.cook(7 - day as u32);
        self.weather = if day == 2 { (3, 30, 3) } else { (14, 3, 0) };
        self.sleep(shelter);
        let nights = day as u32 + 1;
        let state = self.state();
        assert_eq!(state.pack.pitched_shelter(), Some(shelter));
        assert_eq!(state.pack.count(FOOD), 7 - nights);
        assert_eq!(state.pack.count(BAR), 2 * (7 - nights));
        let stock = &self.reply["inventory"]["stock"];
        assert_eq!(stock["gaz-100"]["spent"], 8 * nights);
        assert_eq!(stock["briquet"]["spent"], nights);
        assert_eq!(stock[LAMP]["spent"], 8 * 3600);
        if nights == 7 {
            assert!(self
                .batch(
                    vec![Input::Action {
                        action: json!({"op":"cook","id":FOOD})
                    }],
                    None
                )
                .is_err());
        }
        self.action(json!({"op":"fold","id":shelter}));
    }
    fn check_limits(&mut self) {
        // Try exhausting the remaining water on a separate branch of the save.
        // The rejected batch must not alter the successful expedition.
        assert_eq!(self.water(), 800);
        let drinks = (0..7)
            .map(|_| Input::Action {
                action: json!({"op":"drink"}),
            })
            .collect();
        assert!(self.batch(drinks, None).is_err());
        for action in [
            json!({"op":"buy","id":FOOD}),
            json!({"op":"lantern-charge","id":LAMP}),
        ] {
            assert!(self.batch(vec![Input::Action { action }], None).is_err());
        }
    }
    fn enter_hut(&mut self) {
        let door = self
            .world
            .atlas
            .get(pyren3d_terrain::aventure_atlas::RENCLUSE)
            .unwrap()
            .door()
            .unwrap();
        self.go(door);
        self.action(json!({"op":"enter"}));
        assert!(self.state().book.indoors);
    }
    fn resupply(&mut self) {
        self.enter_hut();
        self.action(json!({"op":"buy","id":FOOD}));
        self.action(json!({"op":"lantern-charge","id":LAMP}));
        self.refill();
        let state = self.state();
        assert_eq!(state.pack.count(FOOD), 1);
        assert!(self.reply["inventory"]["stock"][LAMP]
            .get("spent")
            .is_none());
        assert_eq!(state.journey.history().as_array().unwrap().len(), 7);
    }
}

struct Morning {
    quality: u64,
    legs: f64,
    distance: f64,
    ascent: f64,
    descent: f64,
    glycogen_g: f64,
    expelled_l: f64,
    expelled_g: f64,
    balance_l: f64,
}

fn trek(w: &World, kit: [&str; 3], drinks: Drinks) -> Vec<Morning> {
    let shelter = kit[0];
    let pack = supplies(&kit, 7);
    let grams = pack.mass_g();
    let mut t = Trek::start(w, pack);
    let departure = t.state();
    let run =
        aventure::restore(departure.snapshot, t.now as f64 / 1000., SimWeather::None).unwrap();
    let budget = departure.pack.autonomy(&run);
    assert_eq!(budget["cooking"]["meals"], 7);
    assert_eq!(budget["cooking"]["gasMeals"], 12);
    assert_eq!(budget["capacityMl"], 2600);
    let mut days = Vec::new();
    for (day, route) in DAYS.into_iter().enumerate() {
        t.now = START + DAY * day as i64;
        t.weather = (16, 4, 0);
        t.hike(day, route, drinks);
        let position = t.pos();
        let water = t.water();
        t.bivouac(day, shelter);
        assert!(distance(position, t.pos()) < 1e-6);
        assert_eq!(water, t.water());
        let state = t.state();
        let history = state.journey.history();
        assert_eq!(history.as_array().unwrap().len(), day + 1);
        let report = &history[day];
        let camp = &report["camp"];
        assert_eq!(camp["weatherMissing"], false);
        assert_eq!(camp["peakWindKmh"], t.weather.1);
        assert_eq!(camp["peakRainMmH"], t.weather.2);
        assert!(report["activeS"].as_u64().unwrap() >= 1800);
        let run =
            aventure::restore(state.snapshot, t.now as f64 / 1000., SimWeather::None).unwrap();
        let remaining = state.pack.autonomy(&run);
        assert_eq!(remaining["cooking"]["meals"], 6 - day);
        assert_eq!(remaining["cooking"]["gasMeals"], 11 - day);
        let hydration = run.rt.hydration.as_ref().unwrap();
        assert!(state.journey.valid(&run));
        assert_eq!(state.journey.camp_rest_options()["stage"], day + 2);
        assert_eq!((hydration.water_left_l() * 1000.).round() as u64, water);
        let drunk_ml = (hydration.drunk_l * 1000.).round() as u64;
        assert_eq!(drunk_ml + water, 2600 + t.refilled_ml);
        assert_eq!(hydration.filtered_refills, [0, 0, 1, 2, 3, 4, 4][day]);
        assert!(
            run.rt.state.glycogen_g > 0.,
            "energy depleted on day {}",
            day + 1
        );
        let quality = camp["qualityPct"].as_u64().unwrap();
        let legs = run.rt.visible_fatigue().legs;
        let distance = report["distanceM"].as_f64().unwrap();
        let up = report["ascentM"].as_f64().unwrap();
        let active = report["activeS"].as_u64().unwrap();
        let mass = state.pack.mass_g();
        // Daily dry load consumed: two 68 g bars, 350 g of risotto and 8 g of gas.
        assert_eq!(mass - water as u32, grams - 2600 - 494 * (day as u32 + 1));
        assert!(distance > 3000. && up > 0.);
        assert!(legs.is_finite() && legs > 0.);
        let fuel = &run.rt.fuel;
        let glycogen_g = run.rt.state.glycogen_g;
        let balance_l = hydration.balance_l();
        let expelled_l = hydration.expelled_l;
        let expelled_g = fuel.expelled_g;
        // Consumption, absorption and digestive losses persist across stages.
        assert_eq!(drunk_ml, 1200 * (day as u64 + 1));
        assert!(
            (hydration.drunk_l - hydration.absorbed_l - hydration.gastric_l - expelled_l).abs()
                < 1e-6
        );
        assert!((fuel.eaten_g - fuel.absorbed_g - fuel.pending_g() - expelled_g).abs() < 1e-6);
        assert!((balance_l - run.rt.nutrition.balance_l).abs() < 1e-6);
        assert!(glycogen_g <= run.rt.engine.athlete.glycogen0_g + 1e-6);
        eprintln!(
            "{shelter} {drinks:?} day {}: {distance:.0} m, +{up:.0} m, {active} s walking, {water} ml, \
             {mass} g, sleep {quality}%, legs {:.2}%, glycogen {glycogen_g:.2} g, balance {balance_l:+.3} L, \
             expelled {expelled_l:.3} L / {expelled_g:.2} g",
            day + 1, legs * 100.
        );
        days.push(Morning {
            quality,
            legs,
            distance,
            ascent: up,
            descent: report["descentM"].as_f64().unwrap(),
            glycogen_g,
            expelled_l,
            expelled_g,
            balance_l,
        });
    }
    assert_eq!(t.refilled_ml, 6600);
    t.check_limits();
    t.resupply();
    days
}

fn reference_world() -> World {
    World::load(&std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../data/tiles/maladeta"))
        .unwrap()
}

#[test]
#[ignore = "requires generated data/tiles/maladeta"]
fn seven_days() {
    let w = reference_world();
    let compare = |kit| {
        let grouped = trek(&w, kit, Drinks::TwoStops);
        let split = trek(&w, kit, Drinks::FourStops);
        // Different paces and stop times must preserve the same relief.
        for (a, b) in grouped.iter().zip(&split) {
            assert!((a.ascent - b.ascent).abs() < 1.);
            assert!((a.descent - b.descent).abs() < 1.);
        }
        let last = DAYS.len() - 1;
        // Same eight sips and two bars a day. Smaller drinks should help
        // without erasing the deficit on the long climb on day three.
        assert!(split[last].expelled_l < grouped[last].expelled_l);
        assert!(split[last].expelled_g < grouped[last].expelled_g);
        assert!(split[last].glycogen_g > grouped[last].glycogen_g);
        assert!(split[2].balance_l < 0.);
        // Seven eight-hour nights now contribute their full water losses.
        // Splitting improves the balance but no longer clears the shortfall.
        assert!(split[last].balance_l < split[2].balance_l);
        assert!(split[last].balance_l > grouped[last].balance_l);
        grouped
    };
    let light = compare(LIGHT);
    let alpine = compare(ALPINE);
    for (a, b) in light.iter().zip(&alpine) {
        assert!((a.distance - b.distance).abs() < 2.);
    }
    assert!(light[2].quality < light[1].quality);
    assert!(light[2].quality < alpine[2].quality);
    assert!(light[2].legs > alpine[2].legs);
}

fn replay_at(w: &World, at: Point) -> Trek<'_> {
    let mut trek = Trek::start(w, supplies(&LIGHT, 1));
    let mut state = trek.state();
    state.at = at;
    let run = aventure::start(
        [at[0], at[1], w.z(at).unwrap()],
        START as f64 / 1000.,
        SimWeather::None,
    );
    state.snapshot = aventure::save(&run, &Default::default());
    trek.reply["saved"] = json!(serde_json::to_string(&state).unwrap());
    trek
}

#[test]
#[ignore = "requires generated data/tiles/maladeta"]
fn venasque_verifies_the_last_metres_before_entry() {
    let w = reference_world();
    let mut trek = replay_at(&w, [2208.441431719921, 4461.823001356036]);
    let door = w
        .atlas
        .get("refuge:way/1190012180")
        .unwrap()
        .door()
        .unwrap();
    let enter = json!({"op":"enter"});
    assert!(trek
        .batch(
            vec![Input::Action {
                action: enter.clone()
            }],
            None
        )
        .is_err());
    trek.steps(door, 12).unwrap();
    trek.action(enter);
    assert!(trek.state().book.indoors);
    assert!(distance(trek.pos(), door) <= 1.65);
}

#[test]
#[ignore = "requires generated data/tiles/maladeta"]
fn penjat_blocked_step_preserves_the_batch() {
    let w = reference_world();
    // The abrupt step now lies eleven metres west of the old location.
    let at = [2537., 5602.];
    let mut trek = replay_at(&w, at);
    let aim = [2532., 5598.];
    trek.steps(aim, 12).unwrap();
    let stopped = trek.pos();
    assert_eq!(stopped, at);
    let elapsed = trek.reply["display"]["seconds"].as_u64().unwrap();
    trek.steps(aim, 3).unwrap();
    assert_eq!(trek.pos(), stopped);
    let unchanged = json!(trek.state().journey);
    assert!(unchanged.get("disciplines").is_none());
    assert!(unchanged.get("discipline_fractions").is_none());
    assert_eq!(trek.reply["display"]["seconds"], elapsed + 3);
    assert!(trek
        .batch(
            vec![Input::Walk {
                aim: [at[0] + 120., at[1]],
                effort: 55,
                boost: false
            }],
            None
        )
        .is_err());
    // Sub-centimetre aim jitter must not steer around a refused steep step.
    trek.send(
        [aim, [aim[0] + 0.003, aim[1]]]
            .into_iter()
            .map(|aim| Input::Walk {
                aim,
                effort: 55,
                boost: false,
            })
            .collect(),
        None,
    );
    assert_eq!(trek.pos(), stopped);
    // A moving partner rounds the bend. The chord to the next fix is
    // blocked, but a less direct step can still reduce the gap.
    let next = [aim[0] - 0.1, aim[1] + 0.1];
    trek.send(
        [aim, next]
            .into_iter()
            .map(|aim| Input::Walk {
                aim,
                effort: 55,
                boost: false,
            })
            .collect(),
        None,
    );
    let p = trek.pos();
    assert!(distance(p, next) < distance(stopped, next), "{p:?}");
    let direction = (p[0] - at[0]).atan2(p[1] - at[1]).to_degrees();
    pyren3d_terrain::trail_mode::speed::check_step(&w, at[0], at[1], p[0], p[1], direction)
        .unwrap();
    trek.steps([stopped[0], stopped[1] + 3.], 3).unwrap();
    assert_ne!(trek.pos(), stopped);
}

#[test]
#[ignore = "requires generated data/tiles/maladeta"]
fn discipline_points_resume_only_from_the_private_checkpoint() {
    use aventure::Discipline::Alpinism;
    let world = reference_world();
    let mut trek = Trek::start(&world, supplies(&LIGHT, 1));
    let mut state = trek.state();
    state.journey.credit_discipline(Alpinism, 4500);
    trek.reply["saved"] = json!(serde_json::to_string(&state).unwrap());
    trek.reconnect();
    let progress = trek.state().journey.discipline_progress(Alpinism);
    assert_eq!(progress.level, 10);
    let forged = Input::Action {
        action: json!({"op":"credit_discipline","discipline":"alpinism","xp":1000}),
    };
    assert!(trek.batch(vec![forged], None).is_err());
    trek.reconnect();
    assert_eq!(trek.state().journey.discipline_progress(Alpinism), progress);
}

#[test]
#[ignore = "requires generated data/tiles/maladeta"]
fn verified_walk_preserves_earned_xp_through_idle_time_and_reconnect() {
    use aventure::Discipline::{Trail, Trek as Hiking};
    let world = reference_world();
    let mut trek = Trek::start(&world, supplies(&LIGHT, 1));
    trek.go(DAYS[0][0].map(f64::from));
    let j = trek.state().journey;
    assert!(j.discipline_progress(Trail).xp + j.discipline_progress(Hiking).xp > 0);
    let before = json!(j);
    trek.wait(30);
    trek.reconnect();
    let after = json!(trek.state().journey);
    for field in ["disciplines", "discipline_fractions"] {
        assert_eq!(before[field], after[field]);
    }
}
