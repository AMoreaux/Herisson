use super::*;

mod expedition;

#[test]
#[ignore = "requires generated data/tiles/maladeta"]
fn camp_replay_uses_the_private_inventory_and_holds_position_until_folded() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../data/tiles/maladeta");
    let world = World::load(&dir).unwrap();
    let mut now = 1_798_675_200_000i64;
    let mut batch = |previous, inventory, inputs| {
        now += 10_000;
        simulate(
            &world,
            Batch {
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
        action: json!({"op":"pitch","id":"tarp-leger","remaining":0}),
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
    assert!(batch(Some(saved(&start)), Some(pack.clone()), vec![pitch()]).is_err());
    let mut nearby: State = serde_json::from_str(&saved(&start)).unwrap();
    nearby.at[1] -= 12.;
    // East of the car park, a mapped tree blocks the southwest sector and
    // a rock blocks the northwest. A forged clear footprint must still fail.
    let mut wooded: State = serde_json::from_str(&saved(&start)).unwrap();
    wooded.at = [world.parking[0] + 467., world.parking[1] - 113.];
    let height = |p| world.height(p);
    let preview = pack.camp_sites(&run, &world.camp_ground(wooded.at, &height));
    let sites = preview["tarp-leger"].as_array().unwrap();
    assert_eq!(sites.iter().filter(|s| s.get("error").is_none()).count(), 5);
    for (site, reason) in [(5, "Arbre trop proche."), (7, "Rocher trop proche.")] {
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
    for remaining in [20., 10., 0.] {
        assert_eq!(
            paused["display"]["rest"],
            json!({"kind":"nap","remaining":remaining+10.})
        );
        paused = batch(Some(saved(&paused)), None, vec![Input::Rest { rest: 10. }]).unwrap();
    }
    assert!(paused["display"]["rest"].is_null());
    let rested: State = serde_json::from_str(&saved(&paused)).unwrap();
    assert_eq!(rested.journey.history(), json!([]));
    assert_eq!(paused["inventory"]["stock"]["lanterne-poche"]["spent"], 217);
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
        json!({"kind":"sleep","remaining":120.})
    );
    assert!(batch(
        Some(saved(&reply)),
        Some(Pack::default()),
        vec![Input::Rest { rest: 10. }]
    )
    .is_err());
    assert!(batch(Some(saved(&reply)), None, vec![walk()]).is_err());
    for _ in 0..12 {
        reply = batch(Some(saved(&reply)), None, vec![Input::Rest { rest: 10. }]).unwrap();
    }
    assert!(reply["display"]["rest"].is_null());
    assert_eq!(reply["inventory"]["stock"]["lanterne-poche"]["spent"], 510);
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
    assert_eq!(reply["inventory"]["stock"]["lanterne-poche"]["spent"], 510);
    assert!(reply["display"]["distance"].as_f64().unwrap() > 0.);
}

fn route_catalogue() -> Value {
    serde_json::from_str(include_str!("../../../voies.v1.json")).unwrap()
}

#[test]
#[ignore = "requires generated data/tiles/maladeta"]
fn wall_anchors_follow_the_reference_relief() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../data/tiles/maladeta");
    let world = World::load(&dir).unwrap();
    for wall in route_catalogue()["walls"].as_array().unwrap() {
        let id = wall["id"].as_str().unwrap();
        for (i, point) in wall["anchors"].as_array().unwrap().iter().enumerate() {
            let [x, y, z]: [f64; 3] = serde_json::from_value(point.clone()).unwrap();
            let ground = world.z([x, y]).unwrap();
            assert!(
                (ground - z).abs() < 2.,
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
    assert!((z - altitude).abs() < 2.);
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
