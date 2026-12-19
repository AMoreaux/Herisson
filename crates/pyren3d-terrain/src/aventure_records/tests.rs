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
