//! Two out-and-back climbs a day with a potable source at the base.
use super::*;

const TENT: &str = "tente-altitude";
const MEAL: &str = "ration-risotto";
const STAGES: [(u32, f64); 3] = [(15_000, 1000.), (20_000, 1250.), (25_000, 1500.)];
const SECTOR: u32 = 1250;

#[derive(Debug, Clone, Copy)]
struct Reading {
    glycogen: f64,
    balance: f64,
    lost: f64,
    deep: f64,
    eccentric: f64,
    damage: f64,
}

fn read(p: &Player) -> Reading {
    let rt = &p.run.rt;
    let h = rt.hydration.as_ref().unwrap();
    Reading {
        glycogen: rt.state.glycogen_g,
        balance: h.balance_l(),
        lost: h.lost_l,
        deep: rt.endurance.peripheral,
        eccentric: rt.state.ecc_m,
        damage: rt.resilience.damage,
    }
}

fn provision() -> Player {
    let mut p = Player::new();
    for id in [
        "sac-alpinisme-35",
        "chaussures-sentier",
        "kiprun-trail-run-500-h",
        "short-trail",
        "hydrapak-contour-2l",
        "katadyn-befree-0-6l",
        TENT,
        MOUNTAIN[0],
        MOUNTAIN[1],
        "rechaud-compact",
        "gaz-100",
        "briquet",
    ] {
        p.buy(id);
    }
    for (distance, _) in STAGES {
        p.buy(MEAL);
        for _ in 0..distance / (2 * SECTOR) {
            p.buy(BAR);
        }
    }
    p.wait();
    for id in p.pack.hands().into_iter().flatten() {
        p.ok(json!({"op":"move","id":id,"slot":"bag"}));
    }
    assert_eq!(p.pack.count(BAR), 24);
    assert_eq!(p.pack.count(MEAL), 3);
    p
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Plan {
    Reference,
    Rationed,
    HotLastDay,
}

fn walk_stage(
    p: &mut Player,
    j: &mut Journey,
    plan: Plan,
    distance: u32,
    up: f64,
) -> std::result::Result<u32, Cause> {
    p.run.rt.control.set_intensity(65);
    let mut pos = [0., 0., 1800.];
    let climb = distance / (4 * SECTOR);
    let grade = 2. * up / f64::from(distance);
    let interval = if plan == Plan::Rationed { 6 } else { 2 };
    let mut seconds = 0;
    for sector in 0..4 * climb {
        if sector % (2 * climb) == 0 {
            p.pack.fill_at_source(&mut p.run, false).unwrap();
            p.wait();
        }
        if sector % interval == 0 {
            p.at(None, json!({"op":"eat","id":BAR})).unwrap();
            p.wait();
        }
        let uphill = sector % (2 * climb) < climb;
        let sips = if uphill { 2 } else { 1 };
        for _ in 0..sips {
            p.at(None, json!({"op":"drink"})).unwrap();
            p.wait();
        }
        let slope = if uphill { grade } else { -grade };
        seconds += traverse(p, j, &mut pos, slope, f64::from(SECTOR))?;
    }
    let s = &p.run.rt.session;
    assert!((s.distance_m - f64::from(distance)).abs() < 0.01);
    assert!((s.ascent_m - up).abs() < 0.01 && (s.descent_m - up).abs() < 0.01);
    Ok(seconds)
}

fn camp(p: &mut Player, j: &mut Journey) {
    p.pack
        .camp_action(
            &p.run,
            &json!({"op":"pitch","id":TENT,"site":2}),
            false,
            Some(&flat_camp()),
        )
        .unwrap();
    for _ in 0..p.pack.setup_seconds(TENT).unwrap() {
        p.second();
    }
    p.at(None, json!({"op":"cook","id":MEAL})).unwrap();
    p.wait();
    j.begin_camp_sleep(&p.pack, TENT).unwrap();
    assert!(j.rest_frame(&mut p.run, 120.));
    p.pack
        .camp_action(&p.run, &json!({"op":"fold","id":TENT}), false, None)
        .unwrap();
    p.mass();
}

fn check_rescue(p: &mut Player, j: &mut Journey, reason: Cause, day: usize) {
    let rt = &p.run.rt;
    let at = rt.session.distance_m;
    let reached = read(p);
    eprintln!(
        "Day {day}, {reason:?} after {at:.0} m, {} stops, {:.1} g glycogen, {:+.2} L",
        rt.resilience.stops, reached.glycogen, reached.balance
    );
    assert!(at > 0. && at < f64::from(STAGES[day - 1].0));
    assert!(rt.resilience.stops > 0 && rt.resilience.rest_s > 0.);
    match reason {
        Cause::Energy => assert!(reached.glycogen < 1.),
        Cause::Water => assert!(reached.balance < 0. && reached.glycogen > 1.),
        _ => panic!("unexpected failure {reason:?}"),
    }
    assert!(j.rescue(&mut p.run, [0., 0., 1800.], true));
    assert!(!j.resting());
    assert_eq!(j.ui(&p.run)["last"]["cause"], reason.label());
    assert_eq!(j.camp_rest_options()["stage"], day);
    let history = j.history();
    assert_eq!(history.as_array().unwrap().len(), day);
    let last = &history[day - 1];
    assert_eq!(last["assisted"], true);
    assert!(last["camp"].is_null());
    assert!((last["distanceM"].as_f64().unwrap() - at).abs() < 1e-6);
    assert!((last["glycogenG"].as_f64().unwrap() - reached.glycogen).abs() < 1e-6);
    let deficit = (-reached.balance).max(0.);
    assert!((last["waterDeficitL"].as_f64().unwrap() - deficit).abs() < 1e-6);
    assert_eq!(p.pack.count(MEAL), 1);
}

fn expedition(plan: Plan) -> Vec<Reading> {
    let mut p = provision();
    let mut j = Journey::new_adventure();
    let mut mornings = Vec::new();
    for (i, (distance, up)) in STAGES.into_iter().enumerate() {
        let day = i + 1;
        let start = 1_798_675_200. + i as f64 * 86400.;
        let temp = if day == 3 && plan == Plan::HotLastDay {
            32.
        } else {
            16.
        };
        refresh(&mut p.run, start, night_weather(temp, 3., 0.));
        let result = walk_stage(&mut p, &mut j, plan, distance, up);
        if day == 3 && plan != Plan::Reference {
            let reason = result.unwrap_err();
            assert_eq!(
                reason,
                if plan == Plan::Rationed {
                    Cause::Energy
                } else {
                    Cause::Water
                }
            );
            check_rescue(&mut p, &mut j, reason, day);
            return mornings;
        }
        let seconds = result.unwrap();
        if day == 1 {
            assert_eq!(
                j.visit(&p.run, "pic", "Pic", "sommet", 2900., false, false),
                100
            );
        }
        let before = read(&p);
        refresh(&mut p.run, start + 43200., night_weather(12., 3., 0.));
        camp(&mut p, &mut j);
        assert_eq!(j.pending_return(), 20);
        let after = read(&p);
        assert!(
            after.glycogen > before.glycogen
                && after.glycogen <= p.run.rt.engine.athlete.glycogen0_g
        );
        assert!(0. < after.deep && after.deep < before.deep);
        assert!(0. < after.eccentric && after.eccentric < before.eccentric);
        assert!(0. < after.damage && after.damage < before.damage);
        assert_eq!(j.camp_rest_options()["stage"], day + 1);
        assert_eq!(p.pack.count(MEAL), 3 - day as u32);
        let h = p.run.rt.hydration.as_ref().unwrap();
        // The last sip of each 2 L reservoir on day three is only 50 ml.
        assert!((h.drunk_l - [2.7, 6.3, 10.6][i]).abs() < 1e-6);
        assert!((h.drunk_l - h.absorbed_l - h.gastric_l - h.expelled_l).abs() < 1e-6);
        let fuel = &p.run.rt.fuel;
        assert!((fuel.eaten_g - fuel.absorbed_g - fuel.pending_g() - fuel.expelled_g).abs() < 1e-6);
        eprintln!(
            "{plan:?} day {day}, {distance} m +{up} m in {seconds} s, morning {:.1} g glycogen, \
             {:+.2} L, deep {:.2}%, eccentric {:.0} m",
            after.glycogen,
            after.balance,
            after.deep * 100.,
            after.eccentric
        );
        mornings.push(after);
        p.resume_at(start + 86400.);
        j = serde_json::from_value(json!(j)).unwrap();
        assert!(j.valid(&p.run));
        let resumed = read(&p);
        assert!((resumed.glycogen - after.glycogen).abs() < 1e-6);
        assert!((resumed.balance - after.balance).abs() < 1e-6);
        assert!((resumed.deep - after.deep).abs() < 1e-9);
        assert!((resumed.damage - after.damage).abs() < 1e-9);
        assert!((resumed.eccentric - after.eccentric).abs() < 1e-6);
    }
    mornings
}

#[test]
fn long_stages_carry_fatigue_and_expose_shortages() {
    let reference = expedition(Plan::Reference);
    assert_eq!(reference.len(), STAGES.len());
    assert!(reference[2].balance < 0.);
    for pair in reference.windows(2) {
        assert!(pair[1].glycogen < pair[0].glycogen);
        assert!(pair[1].eccentric > pair[0].eccentric);
        assert!(pair[1].lost > pair[0].lost);
    }
    let limited = expedition(Plan::Rationed);
    assert_eq!(limited.len(), 2);
    assert!(limited[0].glycogen < reference[0].glycogen);
    assert!(limited[1].glycogen < reference[1].glycogen);
    let hot = expedition(Plan::HotLastDay);
    assert_eq!(hot.len(), 2);
    assert_eq!(hot[1].balance, reference[1].balance);
    assert_eq!(hot[1].glycogen, reference[1].glycogen);
}
