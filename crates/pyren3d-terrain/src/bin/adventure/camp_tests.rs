use super::*;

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
                team: 1,
                roster: String::new(),
                award: None,
                weather: None,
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
    for id in ["sac-rando-20", "tarp-leger"] {
        pack.apply(
            &mut run,
            &mut drops,
            Some("refuge:way/220270171"),
            false,
            &json!({"op":"buy","id":id}),
        )
        .unwrap();
    }
    let mut reply = batch(Some(saved(&start)), Some(pack), vec![pitch()]).unwrap();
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
    let fold = Input::Action {
        action: json!({"op":"fold","id":"tarp-leger"}),
    };
    reply = batch(Some(saved(&reply)), None, vec![fold, walk()]).unwrap();
    assert!(reply["inventory"].get("camp").is_none());
    assert!(reply["display"]["distance"].as_f64().unwrap() > 0.);
}
