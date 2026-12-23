#[path = "../voies.rs"]
mod voies;

use serde_json::{json, Value};

const DATA: &str = include_str!("../voies.v1.json");
const IDS: &str = include_str!("../voies.ids.txt");

#[test]
fn legacy_saves_do_not_depend_on_json_order() {
    assert_eq!(
        IDS.lines().take(7).collect::<Vec<_>>(),
        [
            "dalles",
            "pilier",
            "rideau-bleu",
            "ecole",
            "eperon",
            "orgues",
            "prairie"
        ]
    );
    let mut reordered: Value = serde_json::from_str(DATA).unwrap();
    reordered["walls"].as_array_mut().unwrap().reverse();
    assert_eq!(
        voies::compile(DATA, IDS).unwrap(),
        voies::compile(&reordered.to_string(), IDS).unwrap()
    );
    assert!(voies::compile(DATA, "dalles\npilier").is_err());
    assert!(voies::compile(DATA, &format!("{IDS}dalles\n")).is_err());
}

#[test]
fn invalid_routes_never_reach_the_simulation() {
    for index in [1, 2] {
        let mut data: Value = serde_json::from_str(DATA).unwrap();
        data["walls"][index]["school"] = json!(true);
        assert!(voies::compile(&data.to_string(), IDS).is_err());
    }
    for (path, value) in [
        ("/version", json!(2)),
        ("/terrain", json!("other")),
        ("/cable/osmWay", json!(0)),
        ("/cable/anchors", json!([[1, 2, 3], [1, 2, 3]])),
        ("/walls/0/id", json!("sacs")),
        ("/walls/0/name", json!(" ")),
        ("/walls/0/difficulty", json!(1.1)),
        ("/walls/0/anchors", json!([[1, 2, 3]])),
        ("/walls/0/anchors", json!([[1, 2, 3], [2, 2, 2]])),
        ("/walls/0/anchors", json!([[1, 2, 3], [2, 2, 5]])),
        ("/walls/0/anchors/0", json!([10000., 0., 1000.])),
    ] {
        let mut data: Value = serde_json::from_str(DATA).unwrap();
        *data.pointer_mut(path).unwrap() = value;
        assert!(voies::compile(&data.to_string(), IDS).is_err(), "{path}");
    }
    let mut data: Value = serde_json::from_str(DATA).unwrap();
    for wall in data["walls"].as_array_mut().unwrap() {
        wall["ropeM"] = json!(1);
    }
    assert!(voies::compile(&data.to_string(), IDS).is_err());
}

#[test]
fn new_wall_only_needs_data_and_an_appended_slot() {
    let mut data: Value = serde_json::from_str(DATA).unwrap();
    data["walls"].as_array_mut().unwrap().insert(
        0,
        json!({
            "id":"test", "kind":"rock", "name":"Test", "difficulty":0.5,
            "ropeM":40, "anchors":[[0.,0.,1800.],[10.,0.,1810.]]
        }),
    );
    assert!(voies::compile(&data.to_string(), IDS).is_err());
    let source = voies::compile(&data.to_string(), &format!("{IDS}test\n")).unwrap();
    assert!(source.lines().rev().nth(1).unwrap().contains("\"test\""));
}
