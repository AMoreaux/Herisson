use super::*;

mod expedition;

#[test]
#[ignore = "requires generated data/tiles/maladeta"]
fn verified_absence_uses_only_the_host_gap_before_the_batch() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../data/tiles/maladeta");
    let world = World::load(&dir).unwrap();
    let start = 1_798_675_200_000i64;
    let batch = |now: i64, previous: Option<(&State, i64)>, steps: usize| {
        let inputs = vec![json!({"aim":records::HOSPICE_POS,"effort":65,"boost":false}); steps];
        let request = serde_json::from_value(json!({
            "protocol":PROTOCOL, "trip":"absence", "now":now,
            "previousAt":previous.map(|(_, at)| at),
            "previous":previous.map(|(s, _)| serde_json::to_string(s).unwrap()),
            "line":records::HOSPICE, "team":1, "roster":"", "inputs": inputs
        }))
        .unwrap();
        let reply = simulate(&world, request).unwrap();
        serde_json::from_str::<State>(reply["saved"].as_str().unwrap()).unwrap()
    };
    let restore = |s: &State| {
        aventure::restore(s.snapshot.clone(), 1_798_675_200., SimWeather::None).unwrap()
    };
    let mut saved = batch(start, None, 0);
    let mut run = restore(&saved);
    run.rt.state.glycogen_g = 40.;
    run.rt
        .fuel
        .eat_grams(&run.rt.engine.params.alimentation, 90., Default::default());
    run.rt.fatigue.legs = 0.8;
    saved.snapshot = aventure::save(&run, &Default::default());

    // The last 10 seconds are steps. A 65-second round trip leaves a gap
    // below the one-minute threshold, exactly like a normal short batch.
    // Keep the weather identical across the two replays.
    let now = start + 65_000;
    let early = batch(now, Some((&saved, start)), 33);
    let normal = batch(now, Some((&saved, now - 11_000)), 33);
    assert_eq!(
        restore(&early).rt.fatigue.legs,
        restore(&normal).rt.fatigue.legs
    );
    let later = start + 8 * 3_600_000;
    let back = batch(later, Some((&saved, start)), 1);
    let rested = restore(&back);
    assert_eq!(rested.clock_s, 1);
    assert_eq!(rested.rt.session.distance_m, 0.);
    assert_eq!(back.journey.drops, saved.journey.drops);
    assert!(rested.rt.fuel.pending_g() < 0.01);
    assert!(rested.rt.state.glycogen_g <= 40.);
    assert!(rested.rt.state.dietary.available_g > 89.);
    assert!(rested.rt.fatigue.legs < 0.01);
}

#[test]
#[ignore = "requires generated data/tiles/maladeta"]
fn camp_replay_uses_the_private_inventory_and_holds_position_until_folded() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../data/tiles/maladeta");
    let world = World::load(&dir).unwrap();
    let mut now = 1_798_675_200_000i64;
    let mut batch = |previous, inventory, inputs: Vec<Input>| {
        let then = now;
        let until_alarm = matches!(inputs.first(), Some(Input::Action { action }) if action["op"] == "rest-finished");
        now += if until_alarm { 9_000_000 } else { 10_000 };
        simulate(
            &world,
            Batch {
                previous_at: until_alarm.then_some(then),
                protocol: PROTOCOL,
                trip: "camp".into(),
                now,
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
        )
    };
    let start = batch(None, None, vec![]).unwrap();
    let saved = |r: &Value| r["saved"].as_str().unwrap().to_owned();
    let pitch = || Input::Action {
        action: json!({"op":"pitch","id":"tarp-leger","site":1,"remaining":0}),
    };
    assert!(batch(Some(saved(&start)), None, vec![pitch()]).is_err());
    let mut pack = Pack::default();
    let mut run = aventure::start([0., 0., 1800.], 1_798_675_200., SimWeather::None);
    let mut drops = 5000;
    for id in [
        "sac-rando-20",
        "tarp-leger",
        "rechaud-compact",
        "gaz-100",
        "lanterne-poche",
        "briquet",
        "ration-soupe",
    ] {
        pack.apply(
            &mut run,
            &mut drops,
            Some("refuge:way/220270171"),
            false,
            &json!({"op":"buy","id":id}),
        )
        .unwrap();
    }
    // The parking itself is crossed by a track. A few metres south
    // there is room for the tarp, but not in every direction.
    assert_eq!(
        batch(Some(saved(&start)), Some(pack.clone()), vec![pitch()]).unwrap_err(),
        "Route ou piste."
    );
    let mut nearby: State = serde_json::from_str(&saved(&start)).unwrap();
    nearby.at = [world.parking[0] + 2., world.parking[1] - 11.];
    // East of the car park, a mapped tree blocks the northeast sector and
    // a rock blocks the southwest. A forged clear footprint must still fail.
    let mut wooded: State = serde_json::from_str(&saved(&start)).unwrap();
    wooded.at = [world.parking[0] + 514., world.parking[1] - 102.];
    let height = |p| world.height(p);
    let preview = pack.camp_sites(&run, &world.camp_ground(wooded.at, &height));
    let sites = preview["tarp-leger"].as_array().unwrap();
    assert_eq!(sites.iter().filter(|s| s.get("error").is_none()).count(), 5);
    for (site, reason) in [(1, "Arbre trop proche."), (5, "Rocher trop proche.")] {
        assert!(sites
            .iter()
            .any(|s| s["site"] == site && s["error"] == reason));
        let forged = Input::Action {
            action: json!({"op":"pitch","id":"tarp-leger","site":site,"obstacles":[],"valid":true}),
        };
        let saved = Some(serde_json::to_string(&wooded).unwrap());
        assert_eq!(
            batch(saved, Some(pack.clone()), vec![forged]).unwrap_err(),
            reason
        );
    }
    let previous = || Some(serde_json::to_string(&nearby).unwrap());
    let pitch_at = |site: u8| Input::Action {
        action: json!({"op":"pitch","id":"tarp-leger","site":site,"slope":0,"valid":true,"remaining":0}),
    };
    for site in [0, 8] {
        assert!(batch(previous(), Some(pack.clone()), vec![pitch_at(site)]).is_err());
    }
    let mut reply = batch(previous(), Some(pack), vec![pitch_at(4)]).unwrap();
    assert_eq!(reply["inventory"]["camp"]["site"], 4);
    assert_eq!(
        reply["inventory"]["camp"]["terrain"],
        json!({"slope":10,"forest":false})
    );
    let mut edited = reply["inventory"].clone();
    edited["camp"]["terrain"]["slope"] = json!(0);
    assert!(batch(
        Some(saved(&reply)),
        Some(serde_json::from_value(edited).unwrap()),
        vec![]
    )
    .is_err());
    let mut moved = reply["inventory"].clone();
    moved["camp"]["site"] = json!(5);
    assert!(batch(
        Some(saved(&reply)),
        Some(serde_json::from_value(moved).unwrap()),
        vec![]
    )
    .is_err());
    let cook = || Input::Action {
        action: json!({"op":"cook","id":"ration-soupe","remaining":1,"carbsG":255,"costG":0}),
    };
    assert!(batch(Some(saved(&reply)), None, vec![cook()]).is_err());
    let walk = || Input::Walk {
        aim: [world.parking[0] + 10., world.parking[1]],
        effort: 65,
        boost: false,
    };
    for remaining in (0..8).rev() {
        let inputs = (0..30).map(|_| walk()).collect();
        reply = batch(Some(saved(&reply)), None, inputs).unwrap();
        assert_eq!(reply["inventory"]["camp"]["remaining"], remaining * 30);
        assert_eq!(reply["display"]["distance"], 0.);
    }
    reply = batch(Some(saved(&reply)), None, vec![walk()]).unwrap();
    assert_eq!(reply["display"]["distance"], 0.);
    let light = Input::Action {
        action: json!({"op":"lantern-on","id":"lanterne-poche","remaining":999999}),
    };
    let unlit: Pack = serde_json::from_value(reply["inventory"].clone()).unwrap();
    reply = batch(Some(saved(&reply)), None, vec![light]).unwrap();
    assert!(batch(Some(saved(&reply)), Some(unlit), vec![walk()]).is_err());
    let previous = serde_json::from_value(reply["inventory"].clone()).unwrap();
    reply = batch(Some(saved(&reply)), None, vec![cook()]).unwrap();
    assert_eq!(reply["inventory"]["camp"]["cooking"]["remaining"], 120);
    assert!(batch(Some(saved(&reply)), None, vec![cook()]).is_err());
    assert!(batch(Some(saved(&reply)), Some(previous), vec![walk()]).is_err());
    for i in (0..4).rev() {
        let inventory = serde_json::from_value(reply["inventory"].clone()).unwrap();
        reply = batch(
            Some(saved(&reply)),
            Some(inventory),
            (0..30).map(|_| walk()).collect(),
        )
        .unwrap();
        assert_eq!(reply["display"]["distance"], 0.);
        if i > 0 {
            assert_eq!(reply["inventory"]["camp"]["cooking"]["remaining"], i * 30);
            assert!(reply["inventory"]["stock"]["gaz-100"]["spent"].is_null());
        }
    }
    assert!(reply["inventory"]["camp"]["cooking"].is_null());
    let stock = &reply["inventory"]["stock"];
    assert_eq!(stock["lanterne-poche"]["spent"], 120);
    assert_eq!(stock["gaz-100"]["spent"], 8);
    assert_eq!(stock["briquet"]["spent"], 1);
    assert!(stock["ration-soupe"].is_null());
    // Branch off a verified save with five minutes of prior walking.
    // The full movement path is exercised by the multi-day simulation.
    let nap = || Input::Action {
        action: json!({"op":"camp-nap","id":"tarp-leger","activeS":1800}),
    };
    assert!(batch(Some(saved(&reply)), None, vec![nap()]).is_err());
    let mut walked: Value = serde_json::from_str(&saved(&reply)).unwrap();
    walked["journey"]["active_s"] = json!(300);
    walked["journey"]["outing"]["active_s"] = json!(300);
    let mut paused = batch(Some(walked.to_string()), None, vec![nap()]).unwrap();
    let alarm = || Input::Action {
        action: json!({"op":"rest-finished"}),
    };
    assert_eq!(
        paused["display"]["rest"],
        json!({"kind":"nap","remaining":1200. / aventure::SPEED})
    );
    paused = batch(Some(saved(&paused)), None, vec![Input::Rest { rest: 10. }]).unwrap();
    let early = batch(
        Some(saved(&paused)),
        None,
        vec![Input::Action {
            action: json!({"op":"wake"}),
        }],
    )
    .unwrap();
    assert!(early["display"]["rest"].is_null());
    assert_eq!(early["inventory"]["stock"]["lanterne-poche"]["spent"], 152);
    paused = batch(Some(saved(&paused)), None, vec![alarm()]).unwrap();
    assert!(paused["display"]["rest"].is_null());
    let rested: State = serde_json::from_str(&saved(&paused)).unwrap();
    assert_eq!(rested.journey.history(), json!([]));
    assert_eq!(
        paused["inventory"]["stock"]["lanterne-poche"]["spent"],
        1320
    );
    assert!(batch(Some(saved(&paused)), None, vec![nap()]).is_err());

    let sleep = || Input::Action {
        action: json!({"op":"camp-sleep","id":"tarp-leger","qualityPct":100}),
    };
    assert!(batch(
        Some(saved(&reply)),
        None,
        vec![Input::Action {
            action: json!({"op":"sleep"})
        }]
    )
    .is_err());
    reply = batch(Some(saved(&reply)), None, vec![sleep()]).unwrap();
    assert_eq!(
        reply["display"]["rest"],
        json!({"kind":"sleep","remaining":28800. / aventure::SPEED})
    );
    assert!(batch(
        Some(saved(&reply)),
        Some(Pack::default()),
        vec![Input::Rest { rest: 10. }]
    )
    .is_err());
    assert!(batch(Some(saved(&reply)), None, vec![walk()]).is_err());
    reply = batch(Some(saved(&reply)), None, vec![alarm()]).unwrap();
    assert!(reply["display"]["rest"].is_null());
    assert_eq!(
        reply["inventory"]["stock"]["lanterne-poche"]["spent"],
        28800
    );
    let state: State = serde_json::from_str(&saved(&reply)).unwrap();
    assert_eq!(state.pack.pitched_shelter(), Some("tarp-leger"));
    assert_eq!(state.pack.camp_view().unwrap().site, Some(4));
    let report = state.journey.history();
    assert_eq!(report.as_array().unwrap().len(), 1);
    assert_eq!(report[0]["camp"]["site"]["direction"], "Sud");
    assert_eq!(report[0]["camp"]["site"]["slope"], 10);
    assert_eq!(report[0]["camp"]["site"]["deltaPoints"], -4);
    assert!(report[0]["camp"]["qualityPct"].as_u64().unwrap() < 100);
    assert_eq!(reply["display"]["distance"], 0.);
    assert!(batch(Some(saved(&reply)), None, vec![nap()]).is_err());
    // A fresh batch after reconnect must not close a second outing at camp.
    assert!(batch(Some(saved(&reply)), None, vec![sleep()]).is_err());
    assert!(batch(Some(saved(&reply)), None, vec![Input::Rest { rest: 10. }]).is_err());
    let fold = Input::Action {
        action: json!({"op":"fold","id":"tarp-leger"}),
    };
    reply = batch(Some(saved(&reply)), None, vec![fold, walk()]).unwrap();
    assert!(reply["inventory"].get("camp").is_none());
    assert_eq!(
        reply["inventory"]["stock"]["lanterne-poche"]["spent"],
        28800
    );
    assert!(reply["display"]["distance"].as_f64().unwrap() > 0.);
}

fn route_catalogue() -> Value {
    serde_json::from_str(include_str!("../../../voies.v1.json")).unwrap()
}

#[test]
#[ignore = "requires generated data/tiles/maladeta"]
fn crabioules_replay_reanchors_old_saves_once_without_charging_the_ridge() {
    use pyren3d_terrain::trail_mode::speed::{slope_along, Terrain};

    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../data/tiles/maladeta");
    let world = World::load(&dir).unwrap();
    let at @ [x, y] = [-6864.43, 4679.48];
    let old = world.previous_height(at).unwrap();
    let h = world.z(at).unwrap();
    assert!(h - old > 60.);
    // At this heading the old grid went up, but the fine mesh goes down.
    let before = slope_along(x, y, 292.27, &|x, y| {
        world.previous_height([x, y]).map(|z| z as f32)
    })
    .unwrap();
    assert!((46. ..48.).contains(&before.atan().to_degrees()));
    let angle = world.slope_along(x, y, 292.27).unwrap().atan().to_degrees();
    assert!((-42. ..-40.).contains(&angle), "{angle}");
    let now = 1_798_675_200.;
    let replay = |previous: Option<&State>| -> State {
        let b = serde_json::from_value(json!({
            "protocol":PROTOCOL, "trip":"ridge", "now":1_798_675_200_000i64,
            "previous":previous.map(|s| serde_json::to_string(s).unwrap()),
            "line":records::HOSPICE, "team":1, "roster":"", "inputs":[]
        }))
        .unwrap();
        let reply = simulate_with(&world, b, |t| (t, SimWeather::None)).unwrap();
        serde_json::from_str(reply["saved"].as_str().unwrap()).unwrap()
    };
    let step = |y, z| ManualInput {
        pos: [x, y, z],
        moved_m: 1.,
        slope: 0.,
        difficulty: None,
        surface: Surface::Rock,
        boost: false,
    };
    // Pic Lézat lay inside the old ridge blend. Its previous height was
    // neither the original regional grid nor the new MDT05 sample.
    let lezat = [-8059.7764824, 5260.7051551];
    let blended = 3065.826172;
    let mut ridge = replay(None);
    ridge.at = lezat;
    ridge.simulation = Some(Simulation::current(version::WITH_RIDGES));
    ridge.altitude_revision = 0; // Older workers did not store this field.
    let run = aventure::start([lezat[0], lezat[1], blended], now, SimWeather::None);
    ridge.snapshot = aventure::save(&run, &Default::default());
    let migrated = replay(Some(&ridge));
    assert_eq!(migrated.simulation, ridge.simulation);
    assert_eq!(migrated.altitude_revision, ALTITUDE_REVISION);
    let run = aventure::restore(migrated.snapshot, now, SimWeather::None).unwrap();
    let new = world.z(lezat).unwrap();
    assert!(new - blended > 30.);
    assert!(blended - world.previous_height(lezat).unwrap() > 60.);
    assert!((run.origin.unwrap().h - new).abs() < 1e-6);
    assert_eq!(run.rt.session.ascent_m, 0.);
    assert_eq!(run.rt.session.descent_m, 0.);

    let mut saved = replay(None);
    let pin = Simulation::current(version::WITH_LAKE_SHORES);
    saved.simulation = Some(pin.clone());
    saved.altitude_revision = 0;
    saved.slope.push(0.5, 1.);
    // A checkpoint already at the current altitude keeps its slope history.
    let mut saved = replay(Some(&saved));
    assert_eq!(saved.slope.value(), 0.5);
    saved.at = at;
    saved.altitude_revision = 0;
    let mut run = aventure::start([x, y - 1., old - 6.], now, SimWeather::None);
    assert!(saved.journey.record("start", now));
    saved.journey.step(&mut run, step(y, old));
    saved.snapshot = aventure::save(&run, &Default::default());

    let mut saved = replay(Some(&saved));
    assert_eq!(saved.simulation.as_ref(), Some(&pin));
    assert_eq!(saved.altitude_revision, ALTITUDE_REVISION);
    assert_eq!(saved.slope.value(), 0.);
    let mut run = aventure::restore(saved.snapshot, now, SimWeather::None).unwrap();
    assert!((run.samples.last().unwrap().h - h).abs() < 1e-6);
    saved.at = [x, y + 1.];
    saved
        .journey
        .step(&mut run, step(saved.at[1], world.z(saved.at).unwrap()));
    assert_eq!(run.rt.session.ascent_m, 6.);
    assert_eq!(saved.journey.recording()["up"], 6.);
    assert_eq!(run.rt.session.descent_m, 0.);

    // Resuming again must keep the new slope and pending descent.
    saved.slope.push(-0.5, 1.);
    saved.snapshot = aventure::save(&run, &Default::default());
    let mut saved = replay(Some(&saved));
    assert_eq!(saved.slope.value(), -0.5);
    let mut run = aventure::restore(saved.snapshot, now, SimWeather::None).unwrap();
    let end = world.z([x, y + 3.]).unwrap();
    assert!(h - end > 5.);
    saved.journey.step(&mut run, step(y + 3., end));
    assert!((run.rt.session.descent_m - (h - end)).abs() < 1e-6);
    let recording = saved.journey.recording();
    assert!((recording["down"].as_f64().unwrap() - (h - end)).abs() < 1e-6);
    assert_eq!(recording["up"], 6.);
    assert_eq!(run.rt.session.ascent_m, 6.);
}

#[test]
#[ignore = "requires generated data/tiles/maladeta"]
fn off_route_rock_replay_checks_gear_in_both_directions() {
    use pyren3d_terrain::trail_mode::speed::Terrain;

    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../data/tiles/maladeta");
    let world = World::load(&dir).unwrap();
    // A mapped rock face west of La Rencluse, away from authored routes.
    // The top of the original four-metre traverse is too steep on MDT05.
    // Keep that refusal and test both directions below the break in slope.
    let foot = [1500., 880.];
    let top = [1500., 882.5];
    let steep = [1500., 884.];
    let mut distances = [0.; 3];
    for (i, (at, aim)) in [(foot, top), (top, foot), (steep, foot)]
        .into_iter()
        .enumerate()
    {
        let heading = if at == foot { 0. } else { 180. };
        let angle = world
            .slope_along(at[0], at[1], heading)
            .unwrap()
            .atan()
            .to_degrees();
        if at == steep {
            assert!(angle < -60.);
        } else {
            assert!((53. ..58.).contains(&angle.abs()));
        }
        let h = world.z(at).unwrap();
        let mut run = aventure::start([at[0], at[1], h], 1_785_758_400., SimWeather::None);
        let mut state = State {
            simulation: Some(world.simulation.clone()),
            altitude_revision: ALTITUDE_REVISION,
            trip: "rock".into(),
            at,
            book: Book::default(),
            traverse: None,
            journey: Journey::new_adventure(),
            pack: Pack::default(),
            snapshot: aventure::save(&run, &Default::default()),
            roster: String::new(),
            changed_at: 0,
            departure: 0,
            slope: Default::default(),
        };
        let mut drops = 50_000;
        // Even a full harness, helmet and rope cannot replace the last
        // missing part of the kit. Refusal must not add movement or D+.
        for id in [
            "sac-expedition-50",
            "casque-escalade",
            "baudrier-club",
            "assureur-descendeur",
            "mousquetons-vis",
            "degaines-6",
            "corde-escalade-40",
            "chaussons-escalade",
        ] {
            if matches!(id, "casque-escalade" | "chaussons-escalade") {
                let next = [at[0], at[1] + (aim[1] - at[1]) * 0.01];
                state.journey.prepare_with_pack(&mut run, &state.pack, 1);
                state.walk(&world, &mut run, aim, 65, false, false).unwrap();
                state.journey.prepare_with_pack(&mut run, &state.pack, 1);
                state.walk(&world, &mut run, next, 65, false, true).unwrap();
                assert_eq!(state.at, at);
                assert_eq!(run.rt.session.distance_m, 0.);
                assert_eq!(run.rt.session.ascent_m, 0.);
                assert_eq!(run.rt.session.descent_m, 0.);
            }
            state
                .pack
                .apply(
                    &mut run,
                    &mut drops,
                    Some(pyren3d_terrain::aventure_atlas::RENCLUSE),
                    false,
                    &json!({"op":"buy","id":id}),
                )
                .unwrap();
        }
        for _ in 0..60 {
            state.journey.prepare_with_pack(&mut run, &state.pack, 1);
            state.walk(&world, &mut run, aim, 65, false, false).unwrap();
        }
        let dh = world.z(state.at).unwrap() - h;
        let session = &run.rt.session;
        distances[i] = distance(at, state.at);
        eprintln!(
            "off-route {at:?} at {angle:.2}° in 60 s: {:.3} m, {dh:+.3} m",
            distances[i]
        );
        if at == steep {
            assert_eq!(distances[i], 0.);
        } else {
            assert!((1. ..3.).contains(&distances[i]));
        }
        assert!((session.distance_m - distances[i]).abs() < 1e-6);
        assert!((session.ascent_m - dh.max(0.)).abs() < 1e-6);
        assert!((session.descent_m - (-dh).max(0.)).abs() < 1e-6);
        assert!(!state.journey.on_climb());
    }
    assert!(distances[1] < distances[0]);
}

#[test]
#[ignore = "requires generated data/tiles/maladeta"]
fn verified_traverses_keep_the_climb_and_only_level_the_easier_paths() {
    use pyren3d_terrain::{trail_mode::speed::Terrain, Difficulty};
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../data/tiles/maladeta");
    let world = World::load(&dir).unwrap();
    // Straight sections with more than 30 cm of natural crossfall between boots.
    for (grade, point, [s, c]) in [
        (Difficulty::T2, [7021.138, -9397.330], [-0.993324, 0.115358]),
        (Difficulty::T4, [-268.104, 4981.101], [0.987533, -0.157411]),
        (Difficulty::T5, [-1768.915, 4986.100], [-0.965191, 0.261545]),
    ] {
        assert_eq!(world.difficulty(point), Some(grade));
        let sample = |d: f64| [point[0] + c * d, point[1] - s * d];
        let raw = |d| world.height(sample(d)).unwrap();
        let walking = |d| world.z(sample(d)).unwrap();
        assert!((raw(0.21) - raw(-0.21)).abs() > 0.30);
        if grade == Difficulty::T5 {
            assert_eq!(walking(-0.21), raw(-0.21));
            assert_eq!(walking(0.21), raw(0.21));
        } else {
            assert!((walking(-0.21) - walking(0.21)).abs() < 0.001);
        }
        let [x, y] = point;
        let slope = world.slope_along(x, y, s.atan2(c).to_degrees()).unwrap();
        let rise = world.height([x + s, y + c]).unwrap() - world.height([x - s, y - c]).unwrap();
        assert!(rise.abs() > 0.1);
        assert!((slope - rise / 2.).abs() < 0.001);
    }
}

#[test]
#[ignore = "requires generated data/tiles/maladeta"]
fn wall_anchors_follow_the_reference_relief() {
    use pyren3d_terrain::{adventure_tile, mesh_height, TileId, TileIndex};

    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../data/tiles/maladeta");
    let world = World::load(&dir).unwrap();
    let index: TileIndex =
        serde_json::from_slice(&std::fs::read(dir.join("index.json")).unwrap()).unwrap();
    let layout = index.layout();

    let catalogue = route_catalogue();
    for wall in catalogue["walls"]
        .as_array()
        .unwrap()
        .iter()
        .chain([&catalogue["cable"]])
    {
        let id = wall["id"].as_str().unwrap();
        for (i, point) in wall["anchors"].as_array().unwrap().iter().enumerate() {
            let [x, y, z]: [f64; 3] = serde_json::from_value(point.clone()).unwrap();
            // Wall anchors belong to the original rock, even at a trailhead.
            let ground = world.height([x, y]).unwrap();
            let span = layout.tile_size(6);
            let tile = TileId {
                level: 6,
                x: ((x - layout.origin_x) / span) as u32,
                y: ((y - layout.origin_y) / span) as u32,
            };
            let grid = adventure_tile(&layout, tile).unwrap();
            let drawn = mesh_height(&layout, tile, grid, 1, x, y).unwrap();
            assert_eq!(ground, f64::from(drawn), "{id}:{i}");
            assert!(
                (ground - z).abs() < 0.01,
                "{id}:{i} at {z} vs ground {ground}"
            );
            if i == 0 && matches!(id, "ecole" | "eperon" | "orgues" | "prairie") {
                assert!(world.difficulty([x, y]).is_some(), "{id} starts off trail");
            }
        }
    }
}

#[test]
#[ignore = "requires generated data/tiles/maladeta"]
fn sacs_replay_only_accepts_direction_and_effort_from_the_cable() {
    replay_pitch(
        Journey::SACS_START,
        route_catalogue()["cable"]["anchors"][0][2]
            .as_f64()
            .unwrap(),
        || Input::Ferrata {
            sacs: true,
            effort: 65,
        },
        2,
        &["longe-ferrata"],
        |now| (now, SimWeather::None),
    );
}

#[test]
#[ignore = "requires generated data/tiles/maladeta"]
fn rock_replay_uses_the_mapped_entry_and_server_gear() {
    assert!(
        serde_json::from_value::<Input>(json!({"rock":"rappel","effort":65,"edge":2})).is_err()
    );
    for route in route_catalogue()["walls"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|r| r["kind"] == "rock")
    {
        let [x, y, z]: [f64; 3] = serde_json::from_value(route["anchors"][0].clone()).unwrap();
        replay_pitch(
            [x, y],
            z,
            || Input::Rock {
                rock: aventure::RockAction::Climb,
                effort: 65,
            },
            2,
            &[
                "assureur-descendeur",
                "mousquetons-vis",
                "degaines-6",
                "chaussons-escalade",
                "corde-escalade-60",
            ],
            |now| (now, SimWeather::None),
        );
    }
}

#[test]
#[ignore = "requires generated data/tiles/maladeta"]
fn ice_replay_uses_the_winter_scene_and_ice_gear() {
    for route in route_catalogue()["walls"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|r| r["kind"] == "ice")
    {
        let [x, y, z]: [f64; 3] = serde_json::from_value(route["anchors"][0].clone()).unwrap();
        replay_pitch(
            [x, y],
            z,
            || Input::Rock {
                rock: aventure::RockAction::Climb,
                effort: 65,
            },
            3,
            &["petzl-summit-evo-52", "simond-makalu-12-auto"],
            |_| {
                // January 1, 2026 at 04:00 UTC in the game's seasonal calendar.
                let scene = 1_767_240_000.;
                (scene, aventure::climate::simulation(scene))
            },
        );
    }
}

fn replay_pitch(
    entry: Point,
    altitude: f64,
    advance: impl Fn() -> Input,
    xp_slot: usize,
    kit: &[&str],
    conditions: impl Fn(f64) -> (f64, SimWeather),
) {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../data/tiles/maladeta");
    let world = World::load(&dir).unwrap();
    let replay = |previous, inputs| {
        simulate_with(
            &world,
            Batch {
                previous_at: None,
                protocol: PROTOCOL,
                trip: "sacs".into(),
                now: 1_798_675_200_000,
                previous,
                inventory: None,
                inputs,
                line: Some(records::PARKING.into()),
                belay: None,
                team: 1,
                roster: String::new(),
                award: None,
                _legacy_weather: None,
            },
            &conditions,
        )
    };
    let state = |result: &Value| result["saved"].as_str().unwrap().to_owned();
    let fresh = state(&replay(None, vec![]).unwrap());
    assert!(replay(Some(fresh.clone()), vec![advance()]).is_err());
    assert!(serde_json::from_value::<Input>(json!({"sacs":true,"effort":65,"aim":[0,0]})).is_err());

    let mut start: State = serde_json::from_str(&fresh).unwrap();
    start.at = entry;
    let [x, y] = start.at;
    let z = world.z(start.at).unwrap();
    assert!((z - altitude).abs() < 0.01);
    let mut run = aventure::start([x, y, z], 1_798_675_200., SimWeather::None);
    start.snapshot = aventure::save(&run, &Default::default());
    let previous = || serde_json::to_string(&start).unwrap();
    assert!(replay(Some(previous()), vec![advance()]).is_err());
    let mut drops = 50_000;
    for id in ["sac-expedition-50", "casque-escalade", "baudrier-club"]
        .into_iter()
        .chain(kit.iter().copied())
    {
        start
            .pack
            .apply(
                &mut run,
                &mut drops,
                Some("refuge:way/220270171"),
                false,
                &json!({"op":"buy","id":id}),
            )
            .unwrap();
    }
    start.snapshot = aventure::save(&run, &Default::default());
    let first = replay(
        Some(serde_json::to_string(&start).unwrap()),
        vec![advance()],
    )
    .unwrap();
    assert_eq!(first["display"]["seconds"], 1);
    assert!((first["duration"].as_f64().unwrap() - 1000. / aventure::SPEED).abs() < 1e-5);
    assert!(replay(
        Some(state(&first)),
        vec![Input::Walk {
            aim: [x, y],
            effort: 65,
            boost: false
        }]
    )
    .is_err());
    let next = replay(Some(state(&first)), vec![advance()]).unwrap();
    let direct = replay(
        Some(serde_json::to_string(&start).unwrap()),
        vec![advance(), advance()],
    )
    .unwrap();
    // Every pitch starts with sub-point gains. Splitting the replay must
    // preserve them and never count the horizontal projection as hiking.
    let fractions = |reply: &Value| {
        let checkpoint: Value = serde_json::from_str(&state(reply)).unwrap();
        checkpoint["journey"]["discipline_fractions"].clone()
    };
    let gains = fractions(&next);
    assert_eq!(gains, fractions(&direct));
    for slot in 0..4 {
        assert_eq!(gains[slot].as_u64().unwrap() > 0, slot == xp_slot);
    }
    // Turn back after two ticks, checkpointing every step. A refused
    // walk and the extra save boundaries must not create another passage.
    let mut reversed = next.clone();
    for seconds in 3..=12 {
        let back = match advance() {
            Input::Ferrata { effort, .. } => Input::Ferrata {
                sacs: false,
                effort,
            },
            Input::Rock { effort, .. } => Input::Rock {
                rock: aventure::RockAction::Downclimb,
                effort,
            },
            _ => unreachable!(),
        };
        reversed = replay(Some(state(&reversed)), vec![back]).unwrap();
        let saved: State = serde_json::from_str(&state(&reversed)).unwrap();
        if !saved.journey.on_climb() {
            let history = saved.journey.climb_history();
            assert_eq!(history.as_array().unwrap().len(), 1);
            assert_eq!(history[0]["outcome"], "returned");
            assert_eq!(history[0]["seconds"], seconds);
            assert_eq!(history[0]["partial"], false);
            break;
        }
        assert!(seconds < 12);
    }
    // Batch timestamps are integral milliseconds but a step is 1000/3.25 ms.
    // Compare the replay to sub-millimetre precision.
    let point =
        |r: &Value| serde_json::from_value::<Point>(r["display"]["position"].clone()).unwrap();
    assert!(distance(point(&next), point(&direct)) < 1e-5);
    assert!(
        (next["display"]["distance"].as_f64().unwrap()
            - direct["display"]["distance"].as_f64().unwrap())
        .abs()
            < 1e-5
    );
}

#[test]
#[ignore = "requires generated data/tiles/maladeta"]
fn traverse_uses_stamped_huts_and_cumulative_movement_only() {
    use pyren3d_terrain::aventure_atlas::{traverse_stops, FIRST_HUT};
    let world = World::load(
        &std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../data/tiles/maladeta"),
    )
    .unwrap();
    let now = std::cell::Cell::new(1_798_675_200_000_i64);
    let batch = |previous, inputs, team| {
        now.set(now.get() + 120_000);
        simulate(
            &world,
            Batch {
                previous_at: None,
                protocol: PROTOCOL,
                trip: "private-trip".into(),
                previous,
                inputs,
                team,
                line: Some(records::HOSPICE.into()),
                roster: if team == 1 { "solo" } else { "party" }.into(),
                now: now.get(),
                inventory: None,
                belay: None,
                award: None,
                _legacy_weather: None,
            },
        )
    };
    let restore = |r: &Value| serde_json::from_str::<State>(r["saved"].as_str().unwrap()).unwrap();
    let start = || Input::Action {
        action: json!({"op":"traverse-start","from":FIRST_HUT,"days":2,
        "seconds":1,"via":["untrusted"]}),
    };
    let mut state = restore(&batch(None, vec![], 1).unwrap());
    assert!(batch(
        Some(serde_json::to_string(&state).unwrap()),
        vec![start()],
        1
    )
    .is_err());
    let door = |id: &str| world.atlas.get(id).unwrap().door().unwrap();
    state.at = door(FIRST_HUT);
    state
        .book
        .walk(&world.atlas, state.at, 0, |p| world.height(p), |_| true);
    state.book.cross_door(&world.atlas, state.at, true).unwrap();
    let initial = serde_json::to_string(&state).unwrap();
    let wrong = batch(
        Some(initial.clone()),
        vec![Input::Action {
            action: json!({"op":"traverse-start","from":FIRST_HUT,"days":2,"team":3}),
        }],
        1,
    )
    .unwrap();
    assert!(restore(&wrong).traverse.is_none());
    for team in 1..=4 {
        let reply = batch(Some(initial.clone()), vec![start()], team).unwrap();
        assert_eq!(reply["display"]["traverseTeam"], team);
        let mut swapped = restore(&reply);
        swapped.roster = "changed".into();
        assert!(restore(
            &batch(Some(serde_json::to_string(&swapped).unwrap()), vec![], team).unwrap()
        )
        .traverse
        .is_none());
        let saved = || Some(reply["saved"].as_str().unwrap().to_owned());
        assert!(
            restore(&batch(saved(), vec![], if team == 1 { 2 } else { 1 }).unwrap())
                .traverse
                .is_none()
        );
        assert!(restore(
            &batch(
                saved(),
                vec![Input::Action {
                    action: json!({"op":"traverse-clear"})
                }],
                team
            )
            .unwrap()
        )
        .traverse
        .is_none());
        state = restore(&reply);
        let stops = traverse_stops(FIRST_HUT, 2).unwrap();
        state.check_traverse(stops[1], now.get());
        // Fixtures stand in for the long approaches. Each actual arrival is
        // detected by the worker's movement and passport code on the next step.
        for (i, id) in stops.iter().enumerate() {
            let at = door(id);
            state.at = [at[0] - 0.5, at[1]];
            state.book.shelter = None;
            state.book.indoors = false;
            let mut fixture = serde_json::to_value(&state).unwrap();
            fixture["journey"]["active_s"] = json!((i + 1) * 3600);
            fixture["journey"]["distance_m"] = json!((i + 1) * 5000);
            let arrival = batch(
                Some(fixture.to_string()),
                vec![Input::Walk {
                    aim: at,
                    effort: 65,
                    boost: false,
                }],
                team,
            )
            .unwrap();
            state = restore(&arrival);
            let proofs: Vec<_> = arrival["proofs"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|p| p["result"]["kind"] == "traverse")
                .collect();
            assert_eq!(arrival["display"]["traverseFinished"], i == 1);
            if i == 0 {
                assert!(proofs.is_empty());
                state.book.close(
                    false,
                    now.get() as u64 / 1000,
                    Some(id.to_string()),
                    5000.,
                    0.,
                );
            } else {
                assert_eq!(proofs.len(), 1);
                let proof = proofs[0];
                assert_eq!(proof["members"], team);
                assert_eq!(proof["result"]["conditions"]["team"], team);
                if team > 1 {
                    assert_eq!(proof["result"]["gates"].as_array().unwrap().len(), 3);
                    assert_eq!(proof["result"]["movement"].as_array().unwrap().len(), 2);
                }
                assert_eq!(proof["checks"], json!([FIRST_HUT, stops[0], stops[1]]));
                assert_eq!(proof["result"]["via"], json!([stops[0]]));
                assert_eq!(proof["result"]["trace"].as_array().unwrap().len(), 3);
                assert_eq!(proof["ticks"], state.journey.walk_totals().active_s);
                assert!(proof["ticks"].as_u64().unwrap() >= 7200);
                assert!(state.traverse.is_none());
            }
        }
    }
}
