use super::*;

const START: [f64; 2] = [2498.2, 2277.3];

fn reading(t: u32, m: f64) -> Reading<'static> {
    Reading {
        trip: "run",
        origin: None,
        pos: [START[0] + m, START[1]],
        start: START,
        clock: t,
        now: 1_782_907_200,
        distance: m,
        ascent: m * 0.1,
        pack_g: 533,
        team: 1,
        weather: Some((13., 4., false, false)),
        snow: Some(false),
        day: true,
    }
}
fn site(id: &str, family: &'static str) -> Site {
    Site {
        id: id.to_owned(),
        name: id.to_owned(),
        family,
        xy: START,
        altitude: None,
        has_toponym: true,
        iconic: false,
        estimated: false,
        hut: None,
        shore: Vec::new(),
        extent: 0.,
    }
}

#[test]
fn raw_time_includes_stops_and_resumes_a_private_ghost() {
    let mut records = Records::default();
    let hut = site("hut", "refuge");
    for t in 1..=90 {
        let d = if t <= 20 {
            t
        } else if t <= 50 {
            20
        } else {
            t - 30
        };
        let sample = reading(t, f64::from(d));
        records.tick(sample.clone());
        records.tick(sample);
    }
    records.arrived(&hut, 90);
    records.arrived(&hut, 90);
    assert_eq!(records.results.len(), 1);
    let id = records.results[0].id.clone();
    assert_eq!(records.results[0].seconds, 90);
    assert!(records.view()["attempts"][0].get("trace").is_none());
    records.close(false, 60., 6.);
    assert_eq!(records.longest, 60.);
    records.select(&json!({"id":id})).unwrap();
    assert!(records.ghost().is_none());
    for t in 1..=30 {
        records.tick(reading(t, f64::from(t)));
    }
    let at = records.ghost().unwrap();
    assert_eq!(at[3], 0.);
    assert!((at[0] - START[0] - 20.).abs() < 0.1);
    let copy: Records = serde_json::from_slice(&serde_json::to_vec(&records).unwrap()).unwrap();
    assert_eq!(copy.ghost(), Some(at));
    for t in 31..=60 {
        let mut r = reading(t, f64::from(t));
        r.pos = [START[0] + 30., START[1] + f64::from(t - 30)];
        records.tick(r);
    }
    assert_eq!(records.gap().as_deref(), Some("Voies différentes"));
    records.select(&json!({"id":""})).unwrap();
    assert!(records.ghost().is_none());
    records.close(true, 900., 850.);
    assert_eq!(records.longest, 60.);
    assert_eq!(records.highest, 6.);
}

#[test]
fn first_motion_marks_the_departure_and_approaches_are_distinct() {
    let mut records = Records::default();
    for i in 1..=40 {
        let mut r = reading(i, f64::from(i.saturating_sub(10)));
        r.start = TRAILHEAD_POS;
        r.pos = [TRAILHEAD_POS[0] + r.distance, TRAILHEAD_POS[1]];
        records.tick(r);
    }
    records.arrived(&site("hut", "refuge"), 40);
    assert_eq!(records.results[0].from, TRAILHEAD);
    assert_eq!(records.results[0].seconds, 30);
    records.close(false, 30., 0.);
    let hut = site("hut", "refuge");
    let col = site("col", "col");
    let summit = site("peak", "sommet");
    for t in 1..=30 {
        let mut r = reading(t, f64::from(t));
        if t == 4 {
            r.weather = None;
            r.snow = None;
        }
        if t >= 16 {
            r.weather = Some((11., 20., true, false));
            r.snow = Some(true);
            r.day = false;
        }
        records.tick(r);
        match t {
            10 => records.arrived(&hut, t),
            20 => records.arrived(&col, t),
            30 => records.arrived(&summit, t),
            _ => {}
        }
    }
    let top = records.results.last().unwrap();
    assert_eq!(top.from, PARKING);
    assert_eq!(top.to, "peak");
    assert_eq!(top.via, vec!["hut", "col"]);
    assert_eq!(top.seconds, 30);
    let c = &top.conditions;
    assert_eq!((c.weather, c.light, c.partial), (3, 3, true));
    assert_eq!(c.temperature, Some([11., 13.]));
    assert_eq!(c.snow_m, 15.);
    assert_eq!(c.unknown_m, 1.);
    records.close(false, 30., 3.);
    let mut after = reading(1, 2.);
    after.origin = Some(("hut", "refuge"));
    records.tick(after);
    records.arrived(&summit, 1);
    assert_eq!(records.results.last().unwrap().from, "hut");
}

#[test]
fn no_record_after_teleport_and_no_shared_track_in_a_save() {
    let mut records = Records::default();
    records.tick(reading(1, 1.));
    let mut warp = reading(2, 2.);
    warp.pos[0] += 300.;
    records.tick(warp);
    records.arrived(&site("peak", "sommet"), 2);
    assert!(records.results.is_empty());
    assert!(records.select(&json!({"id":"missing"})).is_err());
    let trace = json!({"id":"shared","public":{"from":PARKING,"to":"hut","trace":[[24982,22773,0],[25082,22773,7]]}});
    records.select(&trace).unwrap();
    assert!(records.reference().is_some());
    let restored: Records =
        serde_json::from_str(&serde_json::to_string(&records).unwrap()).unwrap();
    assert!(restored.reference().is_none());
}

#[test]
fn shared_segment_stops_at_arrival_and_gap_interpolates_between_samples() {
    let mut records = Records::default();
    let data = json!({"id":"shared","public":{"from":PARKING,"to":"hut",
        "startName":"La Besurta","finishName":"Refuge","trace":[
        [24982,22773,0],[25082,22773,20],[25082,22773,40],[25182,22773,50]
    ]}});
    records.select(&data).unwrap();
    assert_eq!(records.view()["reference"]["finishName"], "Refuge");
    for t in 1..=5 {
        records.tick(reading(t, f64::from(t)));
    }
    assert_eq!(records.gap().as_deref(), Some("5 s d’avance"));
    for t in 6..=30 {
        records.tick(reading(t, f64::from(t.min(10))));
    }
    assert_eq!(records.gap().as_deref(), Some("À égalité"));
    assert_eq!(records.ghost().unwrap()[3], 0.);
    for t in 31..=40 {
        records.tick(reading(t, f64::from(t - 20)));
    }
    assert_eq!(records.gap().as_deref(), Some("10 s d’avance"));
    records.arrived(&site("hut", "refuge"), 40);
    assert!(records.ghost().is_none());
    assert!(records.gap().is_none());
    let mut summit = data;
    summit["public"]["kind"] = json!("summit");
    summit["public"]["to"] = json!("peak");
    records.select(&summit).unwrap();
    assert!(records.ghost().is_some());
    records.arrived(&site("peak", "sommet"), 40);
    assert!(records.ghost().is_none());
}

#[test]
fn endurance_spans_segments_rest_and_save_and_only_drains_once() {
    let mut r = Records::default();
    for t in 1..=12 {
        r.tick(reading(t, f64::from(t.saturating_sub(2))));
    }
    r.arrived(&site("hut", "refuge"), 12);
    let initial = r.take_results();
    assert_eq!(initial[0]["kind"], "segment");
    assert_eq!(r.take_results(), json!([]));
    let mut saved: Records = serde_json::from_value(serde_json::to_value(&r).unwrap()).unwrap();
    for t in 13..=27 {
        saved.tick(reading(t, f64::from((t - 7).max(10))));
    }
    saved.arrived(&site("peak", "sommet"), 27);
    let mut assisted = saved.clone();
    assisted.take_results();
    assisted.close(true, 20., 2.);
    assert_eq!(assisted.take_results(), json!([]));
    let mut loop_back = saved.clone();
    loop_back.take_results();
    loop_back.tick(reading(28, 21.));
    loop_back.arrived(&site(PARKING, "refuge"), 28);
    loop_back.close(false, 21., 2.1);
    let closed = loop_back.take_results();
    assert_eq!(
        closed.as_array().unwrap().last().unwrap()["to"],
        "expedition:end"
    );
    saved.close(false, 20., 2.);
    let all = saved.take_results();
    assert_eq!(all.as_array().unwrap().len(), 3);
    let e = &all[2];
    assert_eq!(e["kind"], "endurance");
    assert_eq!(e["from"], PARKING);
    assert_eq!(e["to"], "peak");
    assert_eq!(e["via"], json!(["hut"]));
    assert_eq!(e["seconds"], 25);
    assert_eq!(e["metres"], 20.);
    assert_eq!(e["trace"].as_array().unwrap().last().unwrap()[2], 25);
    saved.close(false, 20., 2.);
    assert_eq!(saved.take_results(), json!([]));
}

#[test]
fn explicit_nap_is_counted_but_unobserved_movement_cannot_set_a_record() {
    for confirmed in [false, true] {
        let mut r = Records::default();
        for t in 1..=4 {
            r.tick(reading(t, f64::from(t)));
        }
        if confirmed {
            r.rest(0);
            r.rest(64);
            r.rest(33);
        }
        r.tick(reading(102, 6.));
        r.arrived(&site("hut", "refuge"), 102);
        r.close(false, 6., 0.);
        let rows = r.take_results();
        if !confirmed {
            assert_eq!(rows, json!([]));
            continue;
        }
        for i in 0..=1 {
            assert_eq!(rows[i]["seconds"], 102);
            let trace = rows[i]["trace"].as_array().unwrap();
            assert_eq!(trace[1][2], 4);
            assert_eq!(trace[2][2], 101);
            assert_eq!(trace[1][0], trace[2][0]);
        }
    }
}

#[test]
fn paragliding_breaks_open_records_even_after_a_reload() {
    let mut records = Records::default();
    records.tick(reading(1, 3.));
    assert!(records.segment.is_some());
    records.break_for_flight();
    let mut records: Records =
        serde_json::from_value(serde_json::to_value(records).unwrap()).unwrap();
    records.tick(reading(2, 6.));
    records.arrived(&site("peak", "sommet"), 2);
    records.close(false, 6., 3.);
    assert!(records.results.is_empty());
    assert_eq!((records.highest, records.longest), (0., 0.));
    records.tick(reading(1, 2.));
    assert!(records.segment.is_some());
}
