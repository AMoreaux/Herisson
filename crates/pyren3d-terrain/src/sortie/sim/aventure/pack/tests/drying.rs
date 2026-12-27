use super::*;
use crate::physio::thermique::ThermalWeather;

const SHELL: &str = "kiprun-run-100-vent-h";
const SHOES: &str = "chaussures-sentier";

fn rain(p: &mut Player) {
    let thermal = p.run.rt.thermal.as_mut().unwrap();
    thermal.weather = Some(ThermalWeather {
        t_c: 14.,
        rh_pct: 90.,
        wind_mps: 1.,
        precip_mm_h: 5.,
    });
    thermal.tick(&p.run.rt.engine.params.vetements, 150., 1., 120.);
    for _ in 0..120 {
        p.pack.tick(&mut p.run);
    }
}

#[test]
fn suspending_a_jacket_preserves_absorbed_water_through_save_and_rewear() {
    let mut p = Player::new();
    p.buy(SHELL);
    rain(&mut p);
    let jacket = product(SHELL).unwrap();
    let (wet, seconds) = p.pack.drying(&p.run, jacket).unwrap();
    assert!(wet > 0);
    p.ok(json!({"op":"save","name":"Rain"}));
    p.ok(json!({"op":"move","id":SHELL,"slot":"reserve"}));
    let (hung, left) = p.pack.drying(&p.run, jacket).unwrap();
    assert!(hung.abs_diff(wet) <= 1 && left > 0 && left < seconds);
    assert!(p.run.rt.thermal.as_ref().unwrap().layers.is_empty());
    p.pack = serde_json::from_value(json!(p.pack)).unwrap();
    p.pack.attach(&mut p.run).unwrap();
    for _ in 0..left / 2 {
        p.pack.tick(&mut p.run);
    }
    let (now, _) = p.pack.drying(&p.run, jacket).unwrap();
    assert!(now > 0 && now < wet);
    p.ok(json!({"op":"load","name":"Rain"}));
    let (restored, _) = p.pack.drying(&p.run, jacket).unwrap();
    assert!(restored > 0 && restored.abs_diff(now) <= 1);
    assert!(p.pack.damp.is_empty());
    assert!(p.run.rt.thermal.as_ref().unwrap().layers[0].wetness > 0.);
}

#[test]
fn wet_footwear_and_shells_dry_indoors_despite_a_rainy_forecast() {
    let mut p = Player::new();
    p.buy(SHOES);
    p.buy(JACKET);
    rain(&mut p);
    let shoes = product(SHOES).unwrap();
    assert_eq!(p.pack.drying(&p.run, shoes), Some((100, 7200)));
    assert_eq!(
        p.pack.drying(&p.run, product(JACKET).unwrap()),
        Some((100, 3600))
    );
    crate::aventure::Journey::balance_in_hut(&mut p.run);
    p.ok(json!({"op":"move","id":SHOES,"slot":"reserve"}));
    assert_eq!(p.pack.drying(&p.run, shoes), Some((100, 3600)));
    for _ in 0..1800 {
        p.pack.tick(&mut p.run);
    }
    assert_eq!(p.pack.drying(&p.run, shoes), Some((50, 1800)));
    p.ok(json!({"op":"move","id":SHOES,"slot":"worn"}));
    assert_eq!(p.pack.drying(&p.run, shoes), Some((50, 3600)));
    for _ in 0..3600 {
        p.pack.tick(&mut p.run);
    }
    assert_eq!(p.pack.drying(&p.run, shoes), Some((0, 0)));
    assert!(json!(p.pack).get("damp").is_none());
}

#[test]
fn a_full_hut_night_dries_both_rack_and_worn_shoes() {
    let mut p = Player::new();
    p.buy(SHOES);
    p.buy(SHELL);
    rain(&mut p);
    p.ok(json!({"op":"move","id":SHELL,"slot":"reserve"}));
    assert!(p.pack.damp.contains_key(SHELL));
    assert!(p.pack.damp.contains_key(SHOES));
    p.pack.dry_after_hut_night();
    for id in [SHOES, SHELL] {
        assert_eq!(p.pack.drying(&p.run, product(id).unwrap()), Some((0, 0)));
    }
}

#[test]
fn old_inventory_needs_no_migration_and_rejects_invalid_moisture() {
    let mut p = Player::new();
    p.buy(SHOES);
    p.buy(FLASK);
    p.buy(SHELL);
    let mut saved = json!(p.pack);
    assert!(saved.get("damp").is_none());
    let old: Pack = serde_json::from_value(saved.clone()).unwrap();
    old.attach(&mut p.run).unwrap();
    for (id, value) in [
        (SHOES, 7201),
        (SHOES, 0),
        (FLASK, 1),
        (SHELL, 5),
        ("unknown", 1),
    ] {
        saved["damp"] = json!({(id):value});
        let invalid: Pack = serde_json::from_value(saved.clone()).unwrap();
        assert_eq!(invalid.attach(&mut p.run), Err(INVALID));
    }
}
