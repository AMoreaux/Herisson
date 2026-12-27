use super::*;
use super::{protocol::Plan, setup::catalogue};
use pyren3d_terrain::physio::materiel::MaterielSac;

#[test]
fn aid_reports_only_successful_fills_without_changing_the_plan_or_stop() {
    let route = test_route();
    for (sip, cup, banana, rest, stop) in [
        (false, true, false, false, 10),
        (false, false, false, true, 120),
        (false, true, true, true, 160),
        (false, false, false, false, 0),
        (true, false, false, false, 20),
        (true, true, true, true, 180),
    ] {
        let mut req = test_request("aid", 15);
        req.entry.aid = Some(8);
        req.entry.plan.refill = true;
        req.entry.plan.cup = cup;
        req.entry.plan.banana = banana;
        req.entry.plan.rest = rest;
        if sip {
            req.commands =
                serde_json::from_value(json!([{"at":1,"action":"drink","value":1}])).unwrap();
        }
        let state = Cache::<1>::default().answer(&route, req);
        assert_eq!(state["refill"], true, "{state}");
        assert_eq!(state["stop"], stop);
        assert_eq!(state["aidRefilled"], sip);
    }
}

#[test]
fn replay_rejects_late_refill_even_when_a_valid_pace_follows() {
    let route = test_route();
    let mut req = test_request("a", 45);
    req.entry.aid = Some(1);
    req.commands = serde_json::from_value(json!([
        {"at":20, "action":"refill", "value":1},
        {"at":30, "action":"pace", "value":58}
    ]))
    .unwrap();
    let mut cache = Cache::<2>::default();
    let rejected = cache.answer(&route, req);
    assert_eq!(rejected["error"], "Ravitaillement déjà passé.");
    assert_eq!(rejected["errorIndex"], 0);
    assert!(rejected.get("status").is_none());
    assert!(cache.runners.is_empty());
}

#[test]
fn warm_replay_reports_the_absolute_index_and_discards_rejected_state() {
    let route = test_route();
    let request = |elapsed| {
        let mut req = test_request("a", elapsed);
        req.entry.aid = Some(1);
        req.commands =
            serde_json::from_value(json!([{"at":2, "action":"pace", "value":58}])).unwrap();
        req
    };
    let mut cache = Cache::<2>::default();
    assert_eq!(cache.answer(&route, request(10))["pace"], 58);
    assert_eq!(cache.runners["a"].runner.commands.len(), 1);
    let mut req = request(25);
    req.commands
        .push(serde_json::from_value(json!({"at":20, "action":"refill", "value":1})).unwrap());
    let rejected = cache.answer(&route, req);
    assert_eq!(rejected["error"], "Ravitaillement déjà passé.");
    assert_eq!(rejected["errorIndex"], 1);
    assert!(cache.runners.is_empty());
    assert_eq!(
        cache.answer(&route, request(30)),
        Cache::<2>::default().answer(&route, request(30))
    );
}

#[test]
fn warm_runners_release_profiles_between_requests() {
    let route = test_route();
    let mut cache = Cache::<2>::default();
    for at in [30, 60] {
        let expected = Cache::<2>::default().answer(&route, test_request("a", at));
        assert_eq!(cache.answer(&route, test_request("a", at)), expected);
        assert_eq!(std::sync::Arc::strong_count(&route.pts), 1);
    }
}

#[test]
fn cache_eviction_and_rewind_match_cold_replay() {
    let route = test_route();
    let mut cache = Cache::<2>::default();
    for elapsed in [10, 20, 60, 85, 5] {
        for id in ["a", "b", "c"] {
            let result = cache.answer(&route, test_request(id, elapsed));
            assert_eq!(
                result,
                Cache::<2>::default().answer(&route, test_request(id, elapsed))
            );
            assert!(cache.runners.contains_key(id));
        }
        assert_eq!(cache.runners.len(), 2);
    }
}

#[test]
fn every_catalogue_choice_reaches_the_race_engine() {
    let cat = catalogue();
    assert_eq!(cat.ignored, 0);
    for a in &cat.articles {
        let layer = a.vetement.as_ref().map(|v| v.couche.as_str());
        let plan:Plan=serde_json::from_value(json!({
            "kit":[{"id":a.id,"qty":1}], "flasks":1,"gels":0, "climb":60, "descent":60,
            "refill":false,"poles":false, "jacket":layer==Some("externe"),"fleece":layer==Some("intermediaire"),
            "insulated":layer==Some("isolante")
        })).unwrap();
        let mut gear = MaterielSac::default();
        let bag = plan.bag(&mut gear);
        if let Some(food) = a.to_article(&cat.revision) {
            assert_eq!(bag.articles, vec![food]);
        } else if let Some(bottle) = a.to_contenant(&cat.revision) {
            assert_eq!(bag.contenants, vec![bottle]);
        } else if let Some((item, row)) = a.to_item_sac(&cat.revision) {
            assert_eq!(gear.get(item), &row);
        } else {
            let mut garment = a.to_couche(&cat.revision).unwrap();
            garment.portee_au_depart = layer == Some("base");
            assert_eq!(
                bag.vetements[if garment.portee_au_depart { 0 } else { 2 }],
                garment
            );
        }
    }
}

#[test]
fn cold_worker_requests_the_saved_point_before_advancing() {
    let route = test_route();
    let request = |elapsed, at, save| {
        serde_json::from_value(json!({
            "entry":{"id":"a","plan":{"flasks":1,"gels":1,"climb":60,"descent":60,
                "refill":false,"poles":false,"jacket":false}},
            "elapsed": elapsed, "commands":[{"at":5, "action":"pace","value":61}],
            "checkpointAt":at, "saveCheckpoint": save,
        }))
        .unwrap()
    };
    let mut warm = Cache::<2>::default();
    let first = warm.answer(&route, request(45, 0, true));
    assert_eq!(first["checkpoint"]["revision"], 1);
    let mut cold = Cache::<2>::default();
    assert_eq!(
        cold.answer(&route, request(60, 45, false)),
        json!({"needsCheckpoint":true})
    );
    assert!(cold.runners.is_empty());
    let saved = first["checkpoint"].clone();
    let mut resume = request(60, 0, false);
    resume.checkpoint = Some(saved.clone());
    let mut resumed = cold.answer(&route, resume);
    assert_eq!(
        resumed.as_object_mut().unwrap().remove("resumedAt"),
        Some(json!(45))
    );
    assert_eq!(resumed, warm.answer(&route, request(60, 45, false)));
    assert_eq!(
        resumed,
        Cache::<2>::default().answer(&route, request(60, 0, false))
    );
    for (field, invalid) in [
        ("at", json!(44)),
        ("revision", json!(0)),
        ("data", json!("broken")),
        ("version", json!(1)),
    ] {
        let mut req = request(60, 0, false);
        let mut damaged = saved.clone();
        damaged[field] = invalid;
        req.checkpoint = Some(damaged);
        assert!(Runner::restore(&route, &req).is_none());
    }
    let mut changed = request(60, 0, false);
    changed.checkpoint = Some(saved.clone());
    changed.entry.plan.climb += 1;
    assert!(Runner::restore(&route, &changed).is_none());
    let mut rewind = request(44, 0, false);
    rewind.checkpoint = Some(saved.clone());
    assert!(Runner::restore(&route, &rewind).is_none());
    let mut earlier = request(60, 0, false);
    earlier.checkpoint = Some(saved);
    earlier
        .commands
        .push(serde_json::from_value(json!({"at":42,"action":"pace","value":70})).unwrap());
    assert!(Runner::restore(&route, &earlier).is_none());
}

#[test]
fn rule_six_keeps_original_muscle_loads_after_a_cold_resume() {
    let route = test_route();
    let mut req = test_request("a", 60);
    req.entry.drift_recovery = true;
    req.entry.leg_recovery = true;
    req.entry.arm_recovery = true;
    req.entry.uphill_poles = true;
    let mut live = Runner::new(&route, req.entry.clone());
    live.advance(30);
    assert!(live.run.rt.last_load.moving);
    assert!(live.run.rt.last_load.support.is_none());

    req.checkpoint = live.checkpoint();
    let mut resumed = Runner::restore(&route, &req).unwrap();
    live.advance(req.elapsed);
    resumed.advance(req.elapsed);
    assert!(resumed.run.rt.last_load.moving);
    assert!(resumed.run.rt.last_load.support.is_none());
    assert_eq!(resumed.run.rt.fatigue, live.run.rt.fatigue);
    assert_eq!(resumed.run.cursor_d, live.run.cursor_d);
}

#[test]
fn work_report_only_counts_actual_steps_and_does_not_change_results() {
    let route = test_route();
    let mut cache = Cache::<1>::default();
    let plain = Cache::<1>::default().answer(&route, test_request("a", 30));
    assert!(plain.get("workerStats").is_none());
    let mut request = test_request("a", 30);
    request.report_work = true;
    request.save_checkpoint = true;
    let mut first = cache.answer(&route, request);
    let point = first.as_object_mut().unwrap().remove("checkpoint").unwrap();
    let stats = first
        .as_object_mut()
        .unwrap()
        .remove("workerStats")
        .unwrap();
    assert_eq!(stats, json!({"source":"start", "steps":30}));
    assert_eq!(first, plain);
    let mut next = test_request("a", 40);
    next.report_work = true;
    assert_eq!(
        cache.answer(&route, next)["workerStats"],
        json!({"source":"memory","steps":10})
    );
    let mut other = test_request("b", 20);
    other.report_work = true;
    assert_eq!(cache.answer(&route, other)["workerStats"]["evicted"], true);
    for (saved, source, steps) in [(point, "checkpoint", 15), (json!({}), "fallback", 45)] {
        let mut req = test_request("a", 45);
        req.report_work = true;
        req.checkpoint = Some(saved);
        let mut result = Cache::<1>::default().answer(&route, req);
        let stat = result
            .as_object_mut()
            .unwrap()
            .remove("workerStats")
            .unwrap();
        assert_eq!(stat, json!({"source":source,"steps":steps}));
        result.as_object_mut().unwrap().remove("resumedAt");
        result.as_object_mut().unwrap().remove("checkpoint");
        assert_eq!(
            result,
            Cache::<1>::default().answer(&route, test_request("a", 45))
        );
    }
}

#[test]
fn typed_actions_keep_the_original_checkpoint_strings() {
    // Older engine 180 builds encoded the action as a String in named MessagePack.
    for name in [
        "cramp",
        "injury",
        "weather",
        "digestion",
        "lampMode",
        "swapBattery",
        "lamp",
        "pace",
        "refill",
        "cup",
        "rest",
        "banana",
        "drink",
        "portion",
        "eat",
        "bar",
        "puree",
        "jacket",
        "fleece",
        "gloves",
        "insulated",
        "poles",
    ] {
        let saved = rmp_serde::to_vec_named(name).unwrap();
        let action: protocol::Action = rmp_serde::from_slice(&saved).unwrap();
        assert_eq!(json!(action), name);
        assert_eq!(rmp_serde::to_vec_named(&action).unwrap(), saved);
    }
}
