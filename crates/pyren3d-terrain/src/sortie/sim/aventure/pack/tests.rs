use super::*;
use crate::{
    aventure::{restore, save, start},
    physio::{
        materiel::{step_allowed, Ground, Winter},
        model::Surface,
    },
    sortie::{
        clock::Accumulator,
        sim::{ManualInput, Motion, SimWeather},
    },
};
use serde_json::json;

mod climbing;
mod drying;
mod itinerary;
mod multi_day;

const NIGHT: f64 = 8. * 3600. / crate::aventure::SPEED;
const NAP: f64 = 20. * 60. / crate::aventure::SPEED;
const RENCLUSE: &str = "refuge:way/220270171";
const FLASK: &str = "salomon-soft-flask-500-42";
const BAR: &str = "clif-bar-chocolate-chip";
const PUREE: &str = "baouw-puree-energetique-mangue-passion-gingembre";
const BAG: &str = "salomon-adv-skin-5";
const POLES: &str = "kiprun-trail-carbone-120";
const JACKET: &str = "kiprun-run-900-pluie-h";

struct Player {
    pack: Pack,
    run: Sortie,
    drops: u64,
}

impl Player {
    fn new() -> Self {
        Self {
            pack: Pack::default(),
            run: start([0., 0., 1800.], 1_798_675_200., SimWeather::None),
            drops: 50_000,
        }
    }
    fn at(&mut self, hut: Option<&str>, cmd: Value) -> Result<()> {
        self.pack
            .apply(&mut self.run, &mut self.drops, hut, false, &cmd)
    }
    fn ok(&mut self, cmd: Value) {
        self.at(Some(RENCLUSE), cmd.clone())
            .unwrap_or_else(|m| panic!("{cmd}: {m}"));
        self.mass();
    }
    fn buy(&mut self, id: &str) {
        self.ok(json!({"op":"buy","id":id}));
    }
    fn wait(&mut self) {
        for _ in 0..self.pack.busy_s() {
            self.second();
        }
        self.mass();
    }
    fn second(&mut self) {
        self.run.step(Motion::Manual(ManualInput {
            pos: [0., 0., 1800.],
            moved_m: 0.,
            slope: 0.,
            surface: Surface::Normal,
            difficulty: None,
            boost: false,
        }));
        self.pack.tick(&mut self.run);
    }
    fn mass(&self) {
        let physics = (self.run.rt.mods_now().carried_kg * 1000.).round() as u32;
        assert_eq!(physics, self.pack.mass_g(), "{:?}", self.pack);
    }
    fn resume(&mut self) {
        self.resume_at(1_798_680_000.);
    }
    fn resume_at(&mut self, unix_s: f64) {
        let state = save(&self.run, &Accumulator::default());
        let serialized = serde_json::to_string(&(state, &self.pack)).unwrap();
        let (checkpoint, pack) = serde_json::from_str(&serialized).unwrap();
        self.pack = pack;
        self.run = restore(checkpoint, unix_s, SimWeather::None).unwrap();
        self.pack.resume_inventory(&mut self.run).unwrap();
        self.mass();
    }
}

#[test]
fn first_flask_empty_then_filled_and_drunk_without_a_pack() {
    let mut p = Player::new();
    p.drops = 50;
    p.buy(FLASK);
    assert_eq!(p.drops, 50);
    assert_eq!(p.pack.mass_g(), 33);
    assert_eq!(p.pack.visible(), vec![(FLASK, "hand")]);
    assert_eq!(p.pack.load().carrier.ml, 0);
    assert!(p.at(None, json!({"op":"fill"})).is_err());
    p.ok(json!({"op":"fill"}));
    assert_eq!(p.pack.mass_g(), 533);
    assert_eq!(p.pack.busy_s(), 0);
    assert!(!p.run.rt.refilling());
    p.resume();
    p.ok(json!({"op":"drink","id":FLASK}));
    assert_eq!(p.pack.mass_g(), 383);
    assert_eq!(p.run.rt.hydration.as_ref().unwrap().gastric_l, 0.15);
    p.ok(json!({"op":"move","id":FLASK,"slot":"reserve"}));
    assert_eq!(p.pack.mass_g(), 0);
    p.resume();
    let take = json!({"op":"move","id":FLASK,"slot":"hand"});
    assert!(p.at(None, take.clone()).is_err());
    p.at(Some(catalog::HUTS[1]), take).unwrap();
    assert_eq!(p.pack.mass_g(), 383);
    p.mass();
}

#[test]
fn panel_snapshots_keep_stock_and_only_build_the_requested_previews() {
    let mut p = Player::new();
    p.buy(BAG);
    p.buy(FLASK);
    p.buy(BAR);
    p.ok(json!({"op":"save","name":"Trail"}));
    let before = json!(p.pack);
    let hut = Some(RENCLUSE);
    let snapshot = |view| p.pack.snapshot(&p.run, hut, true, view);
    let mut full = p.pack.view(&p.run, hut, true);
    let offers = full["shop"].take();
    full["shop"] = json!([]);
    assert_eq!(snapshot(PackView::Inventory), full);
    assert_eq!(full["plans"][0]["name"], "Trail");
    assert!(full["items"]
        .as_array()
        .unwrap()
        .iter()
        .any(|i| !i["moves"].as_array().unwrap().is_empty()));

    let journey = crate::aventure::Journey::new_adventure();
    let chest = snapshot(PackView::Chest {
        journey: &journey,
        confirmed: None,
    });
    assert_eq!(chest["items"], full["items"]);
    assert_eq!(chest["plans"], full["plans"]);

    full.as_object_mut().unwrap().remove("storage");
    full["plans"] = json!([]);
    for item in full["items"].as_array_mut().unwrap() {
        item["moves"] = json!([]);
    }
    let climbing = full.as_object_mut().unwrap().remove("climbing").unwrap();
    assert_eq!(climbing.as_array().unwrap().len(), 4);
    assert_eq!(chest["climbing"], climbing);
    assert_eq!(snapshot(PackView::Summary), full);
    let mut shop = p.pack.catalogue(&p.run, hut, true, &journey, None);
    assert_eq!(chest["shop"], shop["shop"]);
    assert_eq!(
        shop["shop"].as_array().unwrap().len(),
        catalog::products().len()
    );
    shop["shop"] = json!([]);
    assert_eq!(
        shop.as_object_mut().unwrap().remove("climbing").unwrap(),
        climbing
    );
    assert_eq!(shop, full);

    full["shop"] = Value::Array(
        offers
            .as_array()
            .unwrap()
            .iter()
            .filter(|row| row["kind"] == "meal")
            .cloned()
            .collect(),
    );
    assert_eq!(snapshot(PackView::Kitchen), full);
    let cold = p.pack.snapshot(&p.run, hut, false, PackView::Kitchen);
    assert_ne!(cold["shop"], full["shop"]);
    for meal in cold["shop"].as_array().unwrap() {
        assert_eq!(meal["available"], meal["id"] == "petit-dejeuner");
    }
    assert_eq!(
        p.pack.snapshot(&p.run, None, true, PackView::Kitchen)["shop"],
        json!([])
    );
    assert_eq!(json!(p.pack), before);
}

#[test]
fn all_verified_references_and_six_restricted_shops() {
    let mut p = Player::new();
    assert_eq!(
        catalog::products()
            .iter()
            .filter(|p| p.entry.is_some())
            .count(),
        crate::catalogue::bundled().offered(false).count()
    );
    assert_eq!(p.pack.view(&p.run, None, false)["shop"], json!([]));
    let mut common = None;
    let mut exclusives = BTreeSet::new();
    for hut in catalog::HUTS {
        let view = p.pack.view(&p.run, Some(hut), false);
        let rows = view["shop"].as_array().unwrap();
        let mut essentials = BTreeMap::new();
        let mut unique = 0;
        for row in rows {
            let id = row["id"].as_str().unwrap();
            let (trial, run, _) = p
                .pack
                .trial(&p.run, hut, &json!({"op":"buy","id":id}))
                .unwrap();
            let grams = trial.mass_g();
            assert_eq!(json!(grams), row["deltaG"], "{id} in {hut}");
            assert_eq!(
                grams,
                (run.rt.mods_now().carried_kg * 1000.).round() as u32,
                "{id} in {hut}"
            );
            assert_eq!(p.pack.mass_g(), 0);
            assert_eq!(p.drops, 50_000);
            if row["exclusive"] == true {
                assert!(exclusives.insert(id.to_owned()));
                unique += 1;
                let other = catalog::HUTS.iter().find(|h| **h != hut).unwrap();
                assert!(p.at(Some(other), json!({"op":"buy","id":id})).is_err());
            } else {
                essentials.insert(id.to_owned(), row["price"].as_u64().unwrap());
            }
        }
        assert_eq!(unique, 2);
        assert_eq!(essentials[FLASK], 0);
        assert_eq!(essentials[BAR], 15);
        assert_eq!(essentials[BAG], 0);
        assert_eq!(essentials["frontale-compacte"], 0);
        assert_eq!(essentials["jumelles-12"], 0);
        assert_eq!(essentials["ration-cafe"], 40);
        assert_eq!(
            &essentials,
            common.get_or_insert_with(|| essentials.clone())
        );
    }
    let item = "salomon-s-lab-pulsar-4";
    p.buy(item);
    p.ok(json!({"op":"move","id":item,"slot":"reserve"}));
    p.at(
        Some(catalog::HUTS[2]),
        json!({"op":"move","id":item,"slot":"worn"}),
    )
    .unwrap();
    assert_eq!(p.run.rt.mods_now().shoe_pair_kg, Some(0.5));
}

#[test]
fn never_charge_or_change_equipment_for_a_failed_sale() {
    let mut p = Player::new();
    p.buy(FLASK);
    let initial = serde_json::to_value(&p.pack).unwrap();
    let mut balance = p.drops;
    for (hut, cmd) in [
        (None, json!({"op":"buy","id":BAR})),
        (Some("refuge:way/123"), json!({"op":"buy","id":BAR})),
        (Some(RENCLUSE), json!({"op":"buy","id":"repas-chaud"})),
        (Some(RENCLUSE), json!({"op":"buy","id":FLASK})),
        (Some(RENCLUSE), json!({"op":"buy","id":"inconnu"})),
        (Some(RENCLUSE), json!({"op":"buy","id":POLES,"slot":"hand"})),
        (Some(RENCLUSE), json!({"op":"sell","id":FLASK})),
    ] {
        assert!(p.at(hut, cmd).is_err());
        assert_eq!(p.drops, balance);
        assert_eq!(serde_json::to_value(&p.pack).unwrap(), initial);
    }
    balance = 9;
    p.drops = balance;
    assert!(p.at(Some(RENCLUSE), json!({"op":"buy","id":BAR})).is_err());
    assert_eq!(p.drops, balance);
    assert_eq!(p.run.rt.fuel.eaten_g, 0.);
    p.drops = 45;
    p.pack
        .apply(
            &mut p.run,
            &mut p.drops,
            Some(RENCLUSE),
            true,
            &json!({"op":"buy","id":"repas-chaud"}),
        )
        .unwrap();
    assert_eq!(p.drops, 0);
    assert_eq!(p.run.rt.fuel.pending_g(), 60.);
    assert_eq!(p.run.rt.fuel.absorbed_g, 0.);
}

#[test]
fn exact_volume_sway_full_jacket_and_missing_configuration() {
    let mut p = Player::new();
    p.buy(BAG);
    p.buy(JACKET);
    assert_eq!(p.pack.busy_s(), 0);
    assert!(p.pack.visible().iter().any(|(id, _)| *id == JACKET));
    p.resume();
    p.wait();
    assert_eq!(p.run.rt.thermal.as_ref().unwrap().worn().len(), 1);
    let sway = |p: &Player| p.run.rt.gear.as_ref().unwrap().sway(7., 1., 0.5);
    for _ in 0..40 {
        p.buy(BAR);
    }
    assert_eq!(p.pack.load().used, 4000);
    assert_eq!(sway(&p), 0.);
    p.buy(BAR);
    assert_eq!(p.pack.load().used, 4100);
    assert!(sway(&p) > 0.);
    for _ in 0..9 {
        p.buy(BAR);
    }
    assert_eq!(p.pack.load().used, 5000);
    let balance = p.drops;
    assert_eq!(
        p.at(Some(RENCLUSE), json!({"op":"buy","id":BAR,"slot":"bag"})),
        Err(FULL)
    );
    assert_eq!(p.drops, balance);
    assert_eq!(
        p.at(None, json!({"op":"move","id":JACKET,"slot":"bag"})),
        Err(FULL)
    );
    assert_eq!(p.run.rt.thermal.as_ref().unwrap().worn().len(), 1);
    p.ok(json!({"op":"save","name":"Longue"}));
    p.ok(json!({"op":"eat","id":BAR}));
    let before = p.run.rt.fuel.pending_g();
    assert!(before > 0.);
    assert_eq!(
        p.at(Some(RENCLUSE), json!({"op":"load","name":"Longue"})),
        Err(MISSING)
    );
    assert_eq!(p.pack.count(BAR), 49);
    assert_eq!(
        p.pack.view(&p.run, Some(RENCLUSE), false)["plans"][0]["missing"][0]["qty"],
        1
    );
    p.buy("ceinture-trail-2");
    assert_eq!(
        p.at(
            Some(RENCLUSE),
            json!({"op":"move","id":"ceinture-trail-2","slot":"worn"})
        ),
        Err(FULL)
    );
    assert_eq!(p.pack.load().carrier.ml, 5000);
    p.resume();
    assert_eq!(p.run.rt.fuel.pending_g(), before);
    assert!(sway(&p) > 0.);
}

#[test]
fn active_technique_requires_free_hands_and_the_actual_glacier_kit() {
    let mut p = Player::new();
    p.buy(FLASK);
    p.buy(BAG);
    p.buy(POLES);
    assert_eq!(p.pack.stock[POLES].slot, Slot::Strap);
    assert!(p
        .at(None, json!({"op":"move","id":POLES,"slot":"hand"}))
        .is_err());
    p.ok(json!({"op":"move","id":FLASK,"slot":"pocket"}));
    p.at(None, json!({"op":"move","id":POLES,"slot":"hand"}))
        .unwrap();
    assert_eq!(p.pack.busy_s(), 15);
    assert_eq!(p.pack.busy_label(&p.run), Some("Sortir les bâtons"));
    assert!(!p.run.equip().batons);
    p.wait();
    assert!(p.run.equip().batons);
    p.ok(json!({"op":"move","id":POLES,"slot":"strap"}));
    p.wait();
    let axe = "petzl-summit-evo-52";
    let crampons = "petzl-irvis-leverlock-fil";
    p.buy(axe);
    p.wait();
    assert!(p
        .at(None, json!({"op":"move","id":axe,"slot":"strap"}))
        .is_err());
    p.buy(crampons);
    let ice = |p: &Player| {
        let dry = p.run.gear_eval(Ground::default(), 2800.);
        let ice = p.run.gear_eval(
            Ground {
                winter: Winter::Glacier,
                theta_deg: 40.,
            },
            2800.,
        );
        step_allowed(&dry, &ice)
    };
    assert_eq!(p.pack.busy_s(), 0);
    p.wait();
    assert!(ice(&p));
    p.resume();
    assert!(ice(&p));
    assert_eq!(
        p.at(None, json!({"op":"move","id":crampons,"slot":"bag"})),
        Err("Libère tes deux mains.")
    );
    p.at(None, json!({"op":"move","id":axe,"slot":"bag"}))
        .unwrap();
    p.wait();
    p.at(None, json!({"op":"move","id":crampons,"slot":"bag"}))
        .unwrap();
    assert_eq!(p.pack.busy_s(), 72);
    assert_eq!(p.pack.busy_label(&p.run), Some("Retirer le sac"));
    for _ in 0..8 {
        p.second();
    }
    assert_eq!(p.pack.busy_label(&p.run), Some("Retirer les crampons"));
    p.wait();
    assert!(!ice(&p));
    assert!(p.pack.visible().iter().all(|(id, _)| *id != crampons));
}

#[test]
fn two_drinks_keep_independent_doses_through_saves_and_refills() {
    let mut p = Player::new();
    let other = "hydrapak-softflask-speed-500";
    let orange = "decathlon-iso-plus-orange";
    let powder = "maurten-drink-mix-160";
    for id in [BAG, FLASK, other, orange, powder] {
        p.buy(id);
    }
    p.ok(json!({"op":"fill"}));
    p.ok(json!({"op":"eat","id":orange,"bottle":FLASK}));
    assert!(p
        .at(None, json!({"op":"eat","id":powder,"bottle":BAG}))
        .is_err());
    p.ok(json!({"op":"eat","id":powder,"bottle":other}));
    p.resume();
    assert_eq!(p.run.rt.fuel.mixed_carbs_g(), 73.);
    p.ok(json!({"op":"drink","id":FLASK}));
    p.ok(json!({"op":"fill"}));
    p.resume();
    p.ok(json!({"op":"drink","id":other}));
    let view = p.pack.view(&p.run, None, false);
    for (id, g) in [(FLASK, 23.1), (other, 28.)] {
        let row = view["items"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["id"] == id)
            .unwrap();
        assert!((row["drinkCarbsG"].as_f64().unwrap() - g).abs() < 1e-6);
    }
    for _ in 0..3 {
        p.ok(json!({"op":"drink","id":other}));
    }
    assert_eq!(p.pack.mix_bottle.as_deref(), Some(FLASK));
    for _ in 0..4 {
        p.ok(json!({"op":"drink"}));
    }
    assert_eq!(p.pack.dissolved_g, 0);
    assert!((p.run.rt.fuel.eaten_g - 73.).abs() < 1e-8);
}

#[test]
fn empty_bottle_holds_powder_and_one_tablet_until_refill() {
    let mut p = Player::new();
    p.buy(BAG);
    p.buy(FLASK);
    p.buy("pastille-eau");
    p.buy("pastille-eau");
    let powder = "maurten-drink-mix-160";
    p.buy(powder);
    p.ok(json!({"op":"eat","id":powder,"bottle":FLASK}));
    let tablet = json!({"op":"eat","id":"pastille-eau","bottle":FLASK});
    let cue = p.pack.quick_action(&tablet).unwrap();
    assert_eq!(
        (cue.id, cue.target, cue.gesture),
        ("pastille-eau", FLASK, StorageGesture::Mix)
    );
    assert!(!cue.consuming);
    p.ok(tablet.clone());
    p.resume();
    assert!(p.at(None, tablet).is_err());
    assert_eq!(p.pack.tablets(), 1);
    assert!(p.pack.mix_bottle.is_none());
    assert!(p.at(None, json!({"op":"drink","id":FLASK})).is_err());
    assert_eq!(p.run.rt.fuel.eaten_g, 0.);
    p.pack.fill_at_source(&mut p.run, true).unwrap();
    p.wait();
    assert_eq!(p.pack.tablets(), 1);
    assert!(!p.pack.stock[FLASK].pending_tablet);
    assert!(!p.pack.stock[FLASK].untreated);
    p.ok(json!({"op":"drink"}));
    assert!((p.run.rt.fuel.eaten_g - 12.).abs() < 1e-8);
}

#[test]
fn additives_target_only_the_selected_water_and_fail_without_spending_stock() {
    let mut p = Player::new();
    p.buy(BAG);
    p.buy(FLASK);
    let other = "hydrapak-softflask-speed-500";
    p.buy(other);
    p.pack.fill_at_source(&mut p.run, true).unwrap();
    p.wait();
    p.buy("pastille-eau");
    let tablet = json!({"op":"eat","id":"pastille-eau","bottle":other});
    p.ok(tablet.clone());
    assert!(p.pack.stock[FLASK].untreated);
    assert!(!p.pack.stock[other].untreated);
    assert_eq!(p.pack.tablets(), 0);
    p.buy("pastille-eau");
    assert!(p.at(None, tablet).is_err());
    assert_eq!(p.pack.tablets(), 1);
    let powder = "maurten-drink-mix-160";
    p.buy(powder);
    p.ok(json!({"op":"drink","id":FLASK}));
    assert!(p
        .at(None, json!({"op":"eat","id":powder,"bottle":BAG}))
        .is_err());
    assert_eq!(p.pack.count(powder), 1);
    p.ok(json!({"op":"eat","id":powder,"bottle":other}));
    p.resume();
    assert_eq!(p.pack.mix_bottle.as_deref(), Some(other));
    p.ok(json!({"op":"drink"}));
    assert_eq!(p.pack.stock[other].water_ml, 350);
    assert!((p.run.rt.fuel.mixed_carbs_g() - 28.).abs() < 1e-8);
}

#[test]
fn refilling_a_legacy_drink_dilutes_only_the_remaining_carbs() {
    let mut p = Player::new();
    p.buy(BAG);
    p.buy(FLASK);
    p.ok(json!({"op":"fill"}));
    let powder = "maurten-drink-mix-160";
    p.buy(powder);
    p.ok(json!({"op":"eat","id":powder}));
    // Previous checkpoints stored the dissolved dose in Fuel.mix alone.
    let mut legacy = json!(&p.run.rt.fuel);
    legacy["mix"] = legacy["drinks"][FLASK].take();
    legacy.as_object_mut().unwrap().remove("drinks");
    p.run.rt.fuel = serde_json::from_value(legacy).unwrap();
    p.pack.mix_bottle = None;
    p.resume();
    assert_eq!(p.pack.mix_bottle.as_deref(), Some(FLASK));
    p.ok(json!({"op":"drink"}));
    p.ok(json!({"op":"fill"}));
    p.ok(json!({"op":"drink"}));
    assert!((p.run.rt.fuel.mixed_carbs_g() - 19.6).abs() < 1e-8);
    for _ in 0..3 {
        p.ok(json!({"op":"drink"}));
    }
    assert!(p.pack.mix_bottle.is_none());
    assert!((p.run.rt.fuel.eaten_g - 40.).abs() < 1e-8);
}

#[test]
fn selected_container_and_dissolved_calories_survive_pack_edits() {
    let mut p = Player::new();
    p.buy(BAG);
    p.buy(FLASK);
    let other = "hydrapak-softflask-speed-500";
    p.buy(other);
    p.ok(json!({"op":"fill"}));
    assert_eq!(p.pack.busy_s(), 0);
    p.wait();
    let powder = "maurten-drink-mix-160";
    p.buy(powder);
    p.ok(json!({"op":"eat","id":powder}));
    assert_eq!(p.pack.count(powder), 0);
    assert_eq!(p.run.rt.fuel.mix_left_l(), 0.5);
    p.ok(json!({"op":"drink","id":FLASK}));
    assert_eq!(p.pack.stock[FLASK].water_ml, 350);
    assert_eq!(p.pack.stock[other].water_ml, 500);
    p.ok(json!({"op":"drink","id":other}));
    assert!((p.run.rt.fuel.eaten_g - 12.).abs() < 1e-8);
    let view = p.pack.view(&p.run, None, false);
    let flask = view["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|i| i["id"] == FLASK)
        .unwrap();
    assert_eq!(flask["drinkCarbsG"], 28.);
    assert!(flask["drinkName"].is_string());
    p.buy(BAR);
    p.resume();
    assert!((p.run.rt.fuel.mix_left_l() - 0.35).abs() < 1e-8);
    assert!(p
        .at(
            Some(RENCLUSE),
            json!({"op":"move","id":other,"slot":"reserve"})
        )
        .is_ok());
    assert!(p
        .at(
            Some(RENCLUSE),
            json!({"op":"move","id":FLASK,"slot":"reserve"})
        )
        .is_err());
    for _ in 0..3 {
        p.ok(json!({"op":"drink"}));
    }
    assert_eq!(p.pack.dissolved_g, 0);
    assert!((p.run.rt.fuel.eaten_g - 40.).abs() < 1e-8);
}

#[test]
fn lamps_consume_exact_simulated_seconds_and_only_the_correct_spare() {
    let mut p = Player::new();
    p.buy(BAG);
    let lamp = "frontale-compacte";
    assert_eq!(p.pack.lamp_charge(), None);
    p.buy(lamp);
    assert_eq!(p.pack.lamp_charge(), Some(100));
    p.buy("piles-aaa");
    p.buy("batterie-endurance");
    p.ok(json!({"op":"light","mode":2}));
    for _ in 0..780 {
        p.pack.tick(&mut p.run);
    }
    let remaining = 12 * 3600 - 780 * 3;
    assert_eq!(p.pack.stock[lamp].charge, remaining);
    p.ok(json!({"op":"light","mode":3}));
    p.resume();
    assert_eq!(p.pack.stock[lamp].charge, remaining);
    assert!(p
        .at(None, json!({"op":"battery","id":"batterie-endurance"}))
        .is_err());
    for _ in 0..(remaining - 12 * 3600 / 5) / 12 {
        p.pack.tick(&mut p.run);
    }
    let view = p.pack.view(&p.run, None, false);
    let item = view["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|i| i["id"] == lamp)
        .unwrap();
    assert_eq!(p.pack.lamp_charge(), Some(20));
    assert_eq!(item["chargePct"], 20);
    assert_eq!(item["low"], true);
    for _ in 0..720 {
        p.pack.tick(&mut p.run);
    }
    assert_eq!(p.pack.light(), 0);
    assert_eq!(p.pack.lamp_charge(), Some(0));
    p.resume();
    assert!(p.at(None, json!({"op":"light","mode":1})).is_err());
    p.ok(json!({"op":"battery","id":"piles-aaa"}));
    assert_eq!(p.pack.stock[lamp].charge, 12 * 3600);
    assert_eq!(p.pack.count("piles-aaa"), 0);
    assert_eq!(p.pack.count("batterie-endurance"), 1);
    p.mass();
}

#[test]
fn kit_selection_saves_without_moving_stock_and_checks_before_replacing() {
    let mut p = Player::new();
    p.buy(BAG);
    p.buy(FLASK);
    p.ok(json!({"op":"move","id":FLASK,"slot":"reserve"}));
    let before = p.pack.layout();
    let save = json!({"op":"save","name":"Court","layout":{(FLASK):["hand",1]}});
    assert_eq!(p.at(None, save.clone()), Err(HUT));
    p.ok(save);
    let saved = p.pack.configs["Court"].clone();
    assert_eq!(saved.len(), 1);
    assert_eq!(saved[FLASK], Placement(Slot::Hand, 1, vec![]));
    for layout in [
        json!({}),
        json!({(FLASK):["hand",2]}),
        json!({(BAG):["hand",1]}),
        json!({"unknown":["bag",1]}),
    ] {
        let cmd = json!({"op":"save","name":"Court","layout":layout});
        assert!(p.at(Some(RENCLUSE), cmd).is_err());
    }
    assert_eq!(p.pack.layout(), before);
    assert_eq!(p.pack.configs["Court"], saved);
    p.ok(json!({"op":"load","name":"Court"}));
    assert_eq!(p.pack.layout(), saved);
}

#[test]
fn kits_can_only_be_created_replaced_and_equipped_at_guarded_refuges() {
    let mut p = Player::new();
    p.buy(BAG);
    let save = json!({"op":"save","name":"Trail"});
    let load = json!({"op":"load","name":"Trail"});
    assert_eq!(p.at(None, save.clone()), Err(HUT));
    assert!(p.pack.configs.is_empty());
    p.ok(save.clone());
    p.buy(FLASK);
    let original = p.pack.configs["Trail"].clone();
    let carried = p.pack.layout();
    for hut in [None, Some("cabane")] {
        assert_eq!(p.at(hut, save.clone()), Err(HUT));
        assert_eq!(p.at(hut, load.clone()), Err(HUT));
        assert_eq!(p.pack.configs["Trail"], original);
        assert_eq!(p.pack.layout(), carried);
    }
    p.ok(save);
    assert_eq!(p.pack.configs.len(), 1);
    p.ok(json!({"op":"move","id":FLASK,"slot":"reserve"}));
    p.ok(load);
    assert_eq!(p.pack.layout(), carried);
}

#[test]
fn configurations_restore_slots_not_water_and_remedies_are_consumable() {
    let mut p = Player::new();
    p.buy(BAG);
    p.buy(FLASK);
    p.buy("jumelles-8");
    p.buy("pansement");
    p.ok(json!({"op":"fill"}));
    p.wait();
    p.ok(json!({"op":"save","name":"Trail"}));
    p.ok(json!({"op":"drink"}));
    p.buy("sac-alpinisme-35");
    p.ok(json!({"op":"move","id":"sac-alpinisme-35","slot":"worn"}));
    p.ok(json!({"op":"move","id":"jumelles-8","slot":"bag"}));
    p.ok(json!({"op":"save","name":"Alpi"}));
    assert_eq!(p.pack.zoom(), 0);
    assert_eq!(p.pack.load().carrier.ml, 35000);
    p.resume();
    p.ok(json!({"op":"load","name":"Trail"}));
    assert_eq!(p.pack.load().carrier.ml, 5000);
    assert_eq!(p.pack.zoom(), 8);
    assert_eq!(p.pack.stock[FLASK].water_ml, 350);
    p.pack.consume(&mut p.run, "pansement").unwrap();
    assert!(p.pack.consume(&mut p.run, "pansement").is_err());
    assert!(p.pack.consume(&mut p.run, FLASK).is_err());
    p.mass();
}

#[test]
fn rope_transfer_receipt_is_preserved_in_all_loadouts() {
    let mut p = Player::new();
    p.buy("corde-30");
    p.wait();
    p.ok(json!({"op":"save","name":"encordé"}));
    p.ok(json!({"op":"move","id":"corde-30","slot":"reserve"}));
    p.wait();
    p.ok(json!({"op":"save","name":"léger"}));
    let owned_mass = p.pack.mass_g();
    p.pack.loan = Some(Loan::Lent);
    p.pack.transfer_seq = 1;
    p.resume();
    assert_eq!(p.pack.transfer_seq(), 1);
    assert!(p
        .at(Some(RENCLUSE), json!({"op":"load","name":"encordé"}))
        .is_err());
    assert!(p
        .at(Some(RENCLUSE), json!({"op":"buy","id":"corde-30"}))
        .is_err());
    p.pack.loan = None;
    p.ok(json!({"op":"load","name":"encordé"}));
    p.wait();
    p.pack.loan = Some(Loan::Borrowed);
    p.pack.transfer_seq = 2;
    p.resume();
    assert_eq!(p.pack.mass_g() - owned_mass, 1500);
    assert!(p
        .at(Some(RENCLUSE), json!({"op":"load","name":"léger"}))
        .is_err());
    assert!(p
        .at(
            Some(RENCLUSE),
            json!({"op":"move","id":"corde-30","slot":"reserve"})
        )
        .is_err());
    assert_eq!(p.pack.count("corde-30"), 1);
}

#[test]
fn shared_terrain_effect_is_applied_once_after_equipping() {
    let mut p = Player::new();
    p.buy("salomon-speedcross-6");
    p.wait();
    let dry = p.run.gear_eval(Ground::default(), 1800.);
    let tech = |p: &Player, s, wet| p.run.gear_tech(1.2, dry, s, wet);
    assert!((tech(&p, Surface::Scree, false) - 1.19).abs() < 1e-10);
    assert!((tech(&p, Surface::Normal, true) - 1.185).abs() < 1e-10);
    assert_eq!(tech(&p, Surface::Normal, false), 1.2);
    assert_eq!(p.run.gear_tech(1., dry, Surface::Rock, false), 1.);
    p.buy("petzl-irvis-leverlock-fil");
    p.wait();
    let winter_gear = p.run.gear_eval(Ground::default(), 1800.);
    let expected = 1.2 + winter_gear.extra_m_tech + 0.036 * 0.740 + 0.02;
    assert!((p.run.gear_tech(1.2, winter_gear, Surface::Rock, false) - expected).abs() < 1e-10);
}

#[test]
fn untreated_sip_risk_decreases_linearly_with_altitude_and_stays_bounded() {
    // Use the midpoint of each of 10,000 equally spaced probability bins.
    for (altitude, expected) in [
        (0., 500),
        (1000., 500),
        (1500., 425),
        (2000., 350),
        (2500., 275),
        (3000., 200),
        (3404., 200),
    ] {
        let rolls = (0..10000u64).map(|i| (((2 * i + 1) << 32) / 20000) as u32);
        assert_eq!(
            rolls
                .filter(|&roll| water_causes_nausea(roll, altitude))
                .count(),
            expected,
            "{altitude} m"
        );
    }
}

#[test]
fn untreated_water_uses_altitude_at_the_sip_after_resume() {
    let mut p = Player::new();
    p.buy(FLASK);
    p.pack.fill_at_source(&mut p.run, true).unwrap();
    p.wait();
    p.second();
    // Use the same roll between 2% and 5% for both altitudes.
    let elapsed = p.run.rt.state.elapsed_s as u32;
    p.pack.exposures = (0..1000u32)
        .find(|n| {
            let roll = ((n + 1).wrapping_mul(2654435761) ^ elapsed).wrapping_mul(2246822519);
            water_causes_nausea(roll, 1000.) && !water_causes_nausea(roll, 3000.)
        })
        .unwrap();
    for (altitude, sick) in [(3000., false), (1000., true)] {
        p.run.samples.last_mut().unwrap().h = altitude;
        p.resume();
        let mut pack = p.pack.clone();
        let mut run = p.run.clone();
        pack.apply(
            &mut run,
            &mut p.drops,
            None,
            false,
            &json!({"op":"drink","id":FLASK}),
        )
        .unwrap();
        assert_eq!(run.rt.nutrition.gut_load >= 0.8, sick);
    }
}

#[test]
fn untreated_water_only_causes_nausea_on_drinking() {
    let mut sick = 0;
    for delay in 0..64 {
        let mut p = Player::new();
        p.buy(FLASK);
        p.pack.fill_at_source(&mut p.run, true).unwrap();
        p.wait();
        p.resume();
        for _ in 0..delay {
            p.second();
        }
        assert!(p.pack.next_sip_untreated());
        assert_eq!(p.pack.exposures, 0);
        assert!(p.run.rt.nutrition.gut_load < 0.55);
        p.ok(json!({"op":"drink","id":if delay%2==0 {FLASK}else{""}}));
        assert_eq!(p.pack.exposures, 1);
        sick += usize::from(p.run.rt.nutrition.gut_load >= 0.55);
    }
    assert!(sick > 0 && sick < 64);
}

#[test]
fn tablet_is_spent_only_for_a_successful_unsafe_refill() {
    let mut p = Player::new();
    p.buy("pastille-eau");
    assert!(p.pack.fill_at_source(&mut p.run, true).is_err());
    p.buy(FLASK);
    p.resume();
    assert_eq!(p.pack.tablets(), 1);
    p.pack.fill_at_source(&mut p.run, true).unwrap();
    p.wait();
    assert_eq!(p.pack.tablets(), 0);
    assert!(!p.pack.next_sip_untreated());
    p.ok(json!({"op":"drink"}));
    assert_eq!(p.pack.exposures, 0);
}

#[test]
fn filter_must_be_carried_to_protect_the_refill() {
    let mut p = Player::new();
    p.buy(FLASK);
    assert!(!p.run.rt.has_filter());
    assert_eq!(p.pack.mass_g(), 33);
    p.buy("katadyn-befree-0-6l");
    p.ok(json!({"op":"move","id":"katadyn-befree-0-6l","slot":"reserve"}));
    assert!(!p.run.rt.has_filter());
    p.ok(json!({"op":"move","id":"katadyn-befree-0-6l","slot":"hand"}));
    assert_eq!(
        p.pack.fill_at_source(&mut p.run, true),
        Err("Libère une main.")
    );
    assert_eq!(p.pack.busy_s(), 0);
    p.buy(BAG);
    p.ok(json!({"op":"move","id":FLASK,"slot":"pocket"}));
    let before = p.pack.mass_g();
    p.pack.fill_at_source(&mut p.run, true).unwrap();
    assert_eq!(p.pack.busy_label(&p.run), Some("Filtrage et remplissage"));
    assert!(p.pack.busy_s() > 0);
    assert_eq!(p.run.rt.hydration.as_ref().unwrap().filtered_refills, 1);
    assert_eq!(p.pack.mass_g(), before + 1100);
}

#[test]
fn fitting_is_read_only_and_matches_the_final_purchase_after_the_gesture() {
    let mut p = Player::new();
    p.buy("salomon-speedcross-6");
    let before = serde_json::to_value(&p.pack).unwrap();
    let balance = p.drops;
    let cmd = json!({"op":"buy","id":"chaussures-sentier","replace":"salomon-speedcross-6"});
    let (trial, run, _) = p.pack.trial(&p.run, RENCLUSE, &cmd).unwrap();
    assert_eq!(serde_json::to_value(&p.pack).unwrap(), before);
    assert_eq!(p.drops, balance);
    assert_eq!(trial.mass_g(), 540);
    assert_eq!(run.rt.mods_now().shoe_pair_kg, Some(0.54));
    assert!(
        run.rt
            .gear
            .unwrap()
            .ground_cost(Surface::Scree, false, 0., false)
            > 0.
    );
    p.ok(cmd);
    p.wait();
    assert_eq!(p.pack.mass_g(), trial.mass_g());
    assert_eq!(p.pack.count("salomon-speedcross-6"), 0);
    assert_eq!(p.pack.stock["salomon-speedcross-6"].total, 1);
    assert_eq!(p.drops, balance);
    p.resume();
    assert_eq!(p.run.rt.mods_now().shoe_pair_kg, Some(0.54));
    let before = serde_json::to_value(&p.pack).unwrap();
    assert!(p
        .at(
            Some(RENCLUSE),
            json!({"op":"buy","id":BAG,"replace":"chaussures-sentier"})
        )
        .is_err());
    assert_eq!(serde_json::to_value(&p.pack).unwrap(), before);
}

#[test]
fn lighter_equivalents_rank_higher_and_each_new_category_has_a_tradeoff() {
    for group in [
        &[
            "simond-makalu-12-semi-auto",
            "simond-makalu-12-auto",
            "petzl-vasak-leverlock-fil",
            "petzl-irvis-leverlock-fil",
        ][..],
        &[
            "simond-ocelot-hyperlight-75",
            "simond-ocelot-hyperlight-68",
            "simond-ocelot-hyperlight-60",
            "petzl-ride-45",
        ],
        &[
            "hydrapak-softflask-speed-500",
            "kiprun-flasque-running-500",
            FLASK,
        ],
        &["baudrier-club", "baudrier", "baudrier-leger"],
        &["corde-club", "corde-30", "corde-legere"],
    ] {
        for pair in group.windows(2) {
            let a = product(pair[0]).unwrap();
            let b = product(pair[1]).unwrap();
            assert!(a.g > b.g && a.rating() < b.rating(), "{pair:?}");
        }
    }
    let mut p = Player::new();
    p.buy("baudrier-club");
    p.buy("corde-legere");
    assert!(p.pack.harness_on() && p.pack.has_rope());
    p.ok(json!({"op":"move","id":"corde-legere","slot":"reserve"}));
    assert!(!p.pack.has_rope());
    p.pack
        .apply(
            &mut p.run,
            &mut p.drops,
            Some(RENCLUSE),
            true,
            &json!({"op":"buy","id":"soupe"}),
        )
        .unwrap();
    assert_eq!(p.run.rt.fuel.pending_g(), 25.);
    p.buy("frontale-sprint");
    assert_eq!(p.pack.lamp_charge(), Some(100));
    p.ok(json!({"op":"light","mode":3}));
    p.pack.tick(&mut p.run);
    assert_eq!(p.pack.stock["frontale-sprint"].charge, 6 * 3600 - 6);
}

#[test]
fn comparing_layers_and_food_distinguishes_worn_stored_and_eaten() {
    let mut p = Player::new();
    let before = p.pack.comparison_stats(&p.run);
    p.buy(JACKET);
    p.wait();
    p.buy(BAR);
    p.wait();
    let after = p.pack.comparison_stats(&p.run);
    assert_eq!(after["rain"], true);
    assert!(after["clo"].as_f64().unwrap() > before["clo"].as_f64().unwrap());
    assert!(after["food"].as_f64().unwrap() > 0.);
    assert_eq!(after["carbs"], before["carbs"]);
    p.ok(json!({"op":"move","id":JACKET,"slot":"reserve"}));
    p.wait();
    p.ok(json!({"op":"move","id":BAR,"slot":"reserve"}));
    p.wait();
    assert_eq!(p.pack.comparison_stats(&p.run), before);
}

#[test]
fn camp_stock_is_private_and_charged_only_when_carried() {
    let mut p = Player::new();
    let shop = p.pack.view(&p.run, Some(RENCLUSE), false);
    let camp: Vec<_> = shop["shop"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|row| row["kind"] == "camp")
        .collect();
    assert_eq!(camp.len(), 19);
    for row in camp {
        assert_eq!(row["slots"], json!(["bag", "reserve"]));
        assert_eq!(row["defaultSlot"], "reserve");
        assert!(row["effect"].as_str().is_some_and(|s| !s.is_empty()));
        assert_eq!(
            row["price"].as_u64().unwrap() > 0,
            row["consumable"] == true
        );
        let id = row["id"].as_str().unwrap();
        assert!(product(id).unwrap().adventure_only);
        let mut hiker = Player::new();
        hiker.buy("sac-rando-20");
        hiker.buy(id);
        hiker.resume();
        assert_eq!(hiker.pack.count(id), 1);
        assert_eq!(hiker.pack.mass_g(), 650 + product(id).unwrap().g);
        assert_eq!(hiker.pack.load().used, product(id).unwrap().ml);
        assert_eq!(hiker.pack.visible(), vec![("sac-rando-20", "worn")]);
        assert_eq!(hiker.pack.light(), 0);
    }
    let tent = "tente-trek";
    p.buy(tent);
    assert_eq!(p.pack.mass_g(), 0);
    let balance = p.drops;
    assert!(p.at(Some(RENCLUSE), json!({"op":"buy","id":tent})).is_err());
    assert_eq!(p.drops, balance);
    p.buy(BAG);
    for slot in ["worn", "hand", "strap", "pocket", "bag"] {
        assert!(p
            .at(Some(RENCLUSE), json!({"op":"move","id":tent,"slot":slot}))
            .is_err());
    }
    p.buy("sac-rando-20");
    p.ok(json!({"op":"move","id":"sac-rando-20","slot":"worn"}));
    p.ok(json!({"op":"move","id":tent,"slot":"bag"}));
    p.buy("gaz-100");
    p.buy("gaz-100");
    p.resume();
    assert_eq!(p.pack.count("gaz-100"), 2);
    assert_eq!(p.pack.load().used, 6500 + 2 * 400);
    assert_eq!(p.pack.mass_g(), 650 + 1900 + 2 * 200);
    p.ok(json!({"op":"move","id":tent,"slot":"reserve"}));
    assert_eq!(p.pack.count(tent), 0);
    assert_eq!(p.pack.load().used, 800);
}

#[test]
fn cold_breakfast_and_free_cup_require_a_real_hut_but_no_pack_or_open_kitchen() {
    let mut p = Player::new();
    let cup = json!({"op":"cup","hut":RENCLUSE});
    let meal = json!({"op":"buy","id":"petit-dejeuner"});
    assert!(p.at(None, cup.clone()).is_err());
    assert!(p.at(None, meal.clone()).is_err());
    assert_eq!(p.run.rt.hydration.as_ref().unwrap().drunk_l, 0.);
    p.drops = 25;
    p.ok(meal.clone());
    assert_eq!(p.drops, 0);
    assert!(p.at(Some(RENCLUSE), meal).is_err());
    p.ok(cup);
    p.resume();
    assert_eq!(p.run.rt.fuel.pending_g(), 45.);
    assert!(p.pack.stock.is_empty());
    let water = p.run.rt.hydration.as_ref().unwrap();
    assert_eq!(water.water_left_l(), 0.);
    assert_eq!(water.gastric_l, 0.15);
    assert_eq!(water.absorbed_l, 0.);
}

#[test]
fn provisions_use_simulated_effort_weather_and_carried_stock_without_spending_them() {
    use crate::{aventure::Supplies, physio::model::Conditions};
    let mut p = Player::new();
    p.buy(FLASK);
    p.ok(json!({"op":"fill"}));
    p.wait();
    p.buy(BAR);
    let run = &mut p.run;
    let estimate = |run: &Sortie, seconds| {
        let mut plan = Supplies::new(run);
        let rt = &run.rt;
        let probe = rt.movement_probe(
            rt.effort(false).0,
            Conditions {
                slope: 0.1,
                altitude_m: 1800.,
                moving: true,
                m_tech: 1.,
            },
        );
        plan.add(run, &probe, seconds);
        plan.view(run)
    };
    run.rt.mods.apparent_c = Some(-4.);
    let cold = estimate(run, 3600.);
    run.rt.mods.apparent_c = Some(24.);
    let hot = estimate(run, 3600.);
    assert!(hot["needMl"].as_f64().unwrap() > cold["needMl"].as_f64().unwrap());
    assert!((1. ..=60.).contains(&hot["needG"].as_f64().unwrap()));
    assert_eq!(hot["waterMl"].as_f64(), Some(500.));
    assert_eq!(hot["carbsG"].as_f64(), Some(38.));
    assert_eq!(run.rt.hydration.as_ref().unwrap().water_left_l(), 0.5);
    assert_eq!(run.rt.fuel.eaten_g, 0.);
    p.ok(json!({"op":"eat","id":BAR}));
    let fed = estimate(&p.run, 3600.);
    assert_eq!(fed["carbsG"].as_f64(), Some(0.));
    assert!(fed["needG"].as_f64().unwrap() < hot["needG"].as_f64().unwrap());
}

#[test]
fn camp_requires_a_packed_shelter_and_free_ground() {
    let mut p = Player::new();
    let pitch = |id| json!({"op":"pitch","id":id});
    let tent = pitch("tente-trek");
    assert!(p
        .pack
        .camp_action(&p.run, &tent, false, Some(&flat_camp()))
        .is_err());
    p.buy("tente-trek");
    p.buy("sac-rando-20");
    p.buy("duvet-ete");
    p.buy("lanterne-poche");
    for id in ["tente-trek", "duvet-ete", "lanterne-poche", "sac-rando-20"] {
        assert!(p
            .pack
            .camp_action(&p.run, &pitch(id), false, Some(&flat_camp()))
            .is_err());
    }
    p.ok(json!({"op":"move","id":"tente-trek","slot":"bag"}));
    p.wait();
    assert!(p
        .pack
        .camp_action(&p.run, &tent, true, Some(&flat_camp()))
        .is_err());
    assert!(p.pack.camp_action(&p.run, &tent, false, None).is_err());
    assert!(!p.pack.camped());
    p.pack
        .camp_action(&p.run, &tent, false, Some(&flat_camp()))
        .unwrap();
    assert!(p
        .at(
            Some(RENCLUSE),
            json!({"op":"move","id":"tente-trek","slot":"reserve"})
        )
        .is_err());
    p.pack.clear_camp();
    assert!(!p.pack.camped());
}

#[test]
fn camp_timing_resume_and_packing_preserve_the_same_shelter() {
    for (id, seconds) in [
        ("tente-trek", 300),
        ("tente-altitude", 420),
        ("tarp-rando", 360),
        ("tarp-leger", 240),
    ] {
        let mut p = Player::new();
        p.buy("sac-rando-20");
        p.buy(id);
        p.wait();
        let initial = serde_json::to_value(&p.pack).unwrap();
        let pitch = json!({"op":"pitch","id":id,"remaining":0});
        let fold = json!({"op":"fold","id":id});
        p.pack
            .camp_action(&p.run, &pitch, false, Some(&flat_camp()))
            .unwrap();
        assert_eq!(p.pack.camp_status()["remaining"], seconds);
        assert!(p.pack.pitched_shelter().is_none());
        assert!(p
            .pack
            .camp_action(&p.run, &pitch, false, Some(&flat_camp()))
            .is_err());
        assert!(p
            .pack
            .camp_action(
                &p.run,
                &json!({"op":"fold","id":"wrong"}),
                false,
                Some(&flat_camp())
            )
            .is_err());
        p.second();
        p.resume();
        assert_eq!(p.pack.camp_status()["remaining"], seconds - 1);
        p.pack
            .camp_action(&p.run, &fold, false, Some(&flat_camp()))
            .unwrap();
        assert_eq!(serde_json::to_value(&p.pack).unwrap(), initial);
        p.pack
            .camp_action(&p.run, &pitch, false, Some(&flat_camp()))
            .unwrap();
        for _ in 0..=seconds {
            p.second();
        }
        p.resume();
        assert!(p.pack.camped());
        assert_eq!(p.pack.camp_status()["remaining"], 0);
        assert_eq!(p.pack.pitched_shelter(), Some(id));
        assert_eq!(p.pack.visible(), vec![("sac-rando-20", "worn")]);
        p.pack
            .camp_action(&p.run, &fold, false, Some(&flat_camp()))
            .unwrap();
        assert_eq!(serde_json::to_value(&p.pack).unwrap(), initial);
        for bad in [
            json!({"id":id,"remaining":seconds+1}),
            json!({"id":"tarp-faux","remaining":0}),
        ] {
            let mut corrupted = initial.clone();
            corrupted["camp"] = bad;
            let invalid: Pack = serde_json::from_value(corrupted).unwrap();
            assert!(invalid.attach(&mut p.run).is_err());
        }
    }
}

fn night_weather(temp: f64, wind: f64, rain: f64) -> SimWeather {
    use crate::weather::{ScenarioId, Source};
    let id = ScenarioId::CreteVentNeige;
    let mut values = id.scenario().values;
    values.elevation_m = 1800.;
    values.t_c = temp;
    values.wind_kmh = wind;
    values.gust_kmh = wind;
    values.precip_mm_h = rain;
    values.snowfall_cm_h = 0.;
    SimWeather::Fixed {
        values,
        source: Source::Scenario(id),
    }
}

fn night_player(shelter: &str, extra: &[&str]) -> Player {
    let mut p = Player::new();
    p.buy("sac-rando-20");
    p.buy(shelter);
    for id in extra {
        p.buy(id);
    }
    p.wait();
    p.pack
        .camp_action(
            &p.run,
            &json!({"op":"pitch","id":shelter}),
            false,
            Some(&flat_camp()),
        )
        .unwrap();
    for _ in 0..420 {
        p.pack.tick(&mut p.run);
    }
    p.run.rt.fatigue.legs = 0.8;
    p.run.rt.fatigue.mental = 0.6;
    p
}

#[test]
fn camp_view_follows_the_actual_timer_inventory_and_fold() {
    let mut p = Player::new();
    p.buy("duvet-montagne"); // stays in reserve
    p.buy("sac-rando-20");
    p.buy("tarp-leger");
    p.buy("matelas-mousse");
    p.wait();
    assert!(p.pack.camp_view().is_none());
    p.pack
        .camp_action(
            &p.run,
            &json!({"op":"pitch","id":"tarp-leger"}),
            false,
            Some(&flat_camp()),
        )
        .unwrap();
    assert_eq!(p.pack.camp_view().unwrap().progress, 0.);
    for _ in 0..120 {
        p.pack.tick(&mut p.run);
    }
    let mut resumed: Pack = serde_json::from_value(serde_json::to_value(&p.pack).unwrap()).unwrap();
    let halfway = resumed.camp_view().unwrap();
    assert_eq!(halfway.progress, 0.5);
    assert_eq!(halfway.shelter, "tarp-leger");
    assert_eq!((halfway.pad, halfway.duvet), (None, None));
    for _ in 0..120 {
        resumed.tick(&mut p.run);
    }
    let ready = resumed.camp_view().unwrap();
    assert_eq!(ready.progress, 1.);
    assert_eq!((ready.pad, ready.duvet), (Some("matelas-mousse"), None));
    resumed.clear_camp();
    assert!(resumed.camp_view().is_none());
}

#[test]
fn camp_sleep_requires_the_selected_finished_shelter_and_ignores_reserve() {
    let mut p = Player::new();
    let mut j = crate::aventure::Journey::default();
    assert!(j.begin_camp_sleep(&p.pack, "tente-trek").is_err());
    p.buy("duvet-montagne");
    p.buy("matelas-isolant");
    p.buy("sac-rando-20");
    p.buy("tente-trek");
    p.wait();
    p.pack
        .camp_action(
            &p.run,
            &json!({"op":"pitch","id":"tente-trek"}),
            false,
            Some(&flat_camp()),
        )
        .unwrap();
    assert!(j.begin_camp_sleep(&p.pack, "tente-trek").is_err());
    for _ in 0..300 {
        p.pack.tick(&mut p.run);
    }
    let estimate = p.pack.sleep_preview(&p.run);
    assert_eq!(estimate["shelter"], "Tente Trek");
    assert!(estimate["duvet"].is_null() && estimate["pad"].is_null());
    assert!(estimate["weatherMissing"].as_bool().unwrap());
    assert!(j.begin_camp_sleep(&p.pack, "tarp-leger").is_err());
    j.begin_camp_sleep(&p.pack, "tente-trek").unwrap();
    assert!(!j.rest_matches(&Pack::default()));
    assert_eq!(j.rest_info(), json!({"kind":"sleep","remaining":NIGHT}));
    assert!(j.begin_camp_sleep(&p.pack, "tente-trek").is_err());
}

#[test]
fn camp_sleep_only_recovers_what_the_hiker_consumed_even_after_a_reload() {
    use crate::aventure::Journey;
    let night = |fed: bool, reload: bool| {
        let mut p = night_player(
            "tarp-leger",
            &[
                FLASK,
                "rechaud-compact",
                "gaz-100",
                "briquet",
                "ration-risotto",
            ],
        );
        p.pack.fill_at_source(&mut p.run, false).unwrap();
        p.wait();
        if fed {
            p.at(None, json!({"op":"cook","id":"ration-risotto"}))
                .unwrap();
            p.wait();
            for _ in 0..2 {
                p.at(None, json!({"op":"drink"})).unwrap();
            }
        }
        p.run.rt.state.glycogen_g = 180.;
        p.run.rt.hydration.as_mut().unwrap().lost_l = 1.;
        let mass = p.pack.mass_g();
        let mut j = Journey::default();
        j.begin_camp_sleep(&p.pack, "tarp-leger").unwrap();
        if reload {
            assert!(!j.rest_frame(&mut p.run, 60.));
            // At 3 min 15 s into the night the full meal is still digesting.
            assert!((179. ..180.).contains(&p.run.rt.state.glycogen_g));
            let h = p.run.rt.hydration.as_ref().unwrap();
            assert!(h.absorbed_l > 0. && h.absorbed_l <= h.drunk_l + 1e-8);
            j = serde_json::from_str(&serde_json::to_string(&j).unwrap()).unwrap();
            p.resume();
            assert!(j.valid(&p.run) && j.rest_matches(&p.pack));
            for _ in 0..3 {
                assert!(!j.rest_frame(&mut p.run, 15.));
            }
            assert!(j.rest_frame(&mut p.run, NIGHT - 105.));
        } else {
            assert!(j.rest_frame(&mut p.run, NIGHT));
        }
        assert!(!j.rest_frame(&mut p.run, NIGHT));
        assert_eq!(p.pack.mass_g(), mass);
        assert_eq!(j.history().as_array().unwrap().len(), 1);
        let rt = &p.run.rt;
        let h = rt.hydration.as_ref().unwrap();
        assert!((h.balance_l() - rt.nutrition.balance_l).abs() < 1e-8);
        assert!((h.water_left_l() + h.drunk_l - 0.5).abs() < 1e-8);
        if fed {
            assert!((h.absorbed_l - 0.3).abs() < 1e-8);
            assert!(h.balance_l() < -0.69);
            let stored = rt.state.glycogen_g - 180.;
            assert!((28. ..30.).contains(&stored));
            assert!((rt.fuel.absorbed_g + rt.fuel.pending_g() - 65.).abs() < 1e-6);
            assert!(
                stored + rt.state.dietary.available_g + rt.state.dietary.oxidized_g
                    <= rt.fuel.absorbed_g + 1e-6
            );
        } else {
            assert!(rt.state.glycogen_g <= 180.);
            assert_eq!(h.absorbed_l, 0.);
            assert!(h.balance_l() <= -1.);
        }
        [
            rt.state.glycogen_g,
            rt.fuel.pending_g(),
            rt.state.dietary.available_g,
            h.balance_l(),
            rt.nutrition.gut_load,
        ]
    };
    night(false, false);
    for (a, b) in night(true, false).into_iter().zip(night(true, true)) {
        assert!((a - b).abs() < 1e-7, "{a} vs {b}");
    }
}

#[test]
fn camp_sleep_uses_the_best_carried_kit_weather_and_preserves_resources() {
    let sleep = |id, extra: &[&str], wx| {
        let mut p = night_player(id, extra);
        let mut j = crate::aventure::Journey::default();
        p.run.setup.weather = wx;
        let estimate = p.pack.sleep_preview(&p.run);
        let charge = p.pack.mass_g();
        let initial = p.run.rt.state.glycogen_g;
        j.begin_camp_sleep(&p.pack, id).unwrap();
        assert!(j.rest_frame(&mut p.run, NIGHT));
        assert_eq!(j.rest_ticks(), 28800);
        assert_eq!(j.history()[0]["cause"], "Sommeil en bivouac");
        assert_eq!(j.history()[0]["camp"], estimate);
        assert_eq!(j.history()[0]["earned"], 0);
        assert_eq!(p.run.clock_s, 0);
        assert!(p.run.rt.state.glycogen_g <= initial);
        assert_eq!(p.pack.mass_g(), charge);
        assert_eq!(p.pack.pitched_shelter(), Some(id));
        (p.run.rt.fatigue, estimate)
    };
    let kit = &["duvet-montagne", "matelas-isolant"];
    let bad = night_weather(-4., 45., 6.);
    let (good, d) = sleep("tente-altitude", kit, night_weather(5., 2., 0.));
    let (storm, s) = sleep("tente-altitude", kit, bad.clone());
    let (open, _) = sleep("tarp-leger", kit, bad.clone());
    let (basic, _) = sleep(
        "tente-altitude",
        &["duvet-ete", "matelas-mousse"],
        bad.clone(),
    );
    let (bare, _) = sleep("tente-altitude", &[], night_weather(4., 20., 2.));
    assert!(good.legs > 0. && good.legs < storm.legs && storm.legs < open.legs);
    assert!(storm.mental < basic.mental && basic.mental < bare.mental);
    assert!(good.thermal < bare.thermal);
    assert!(d["qualityPct"].as_u64() > s["qualityPct"].as_u64());
    let best = night_player(
        "tarp-leger",
        &[
            "duvet-ete",
            "duvet-montagne",
            "matelas-mousse",
            "matelas-isolant",
        ],
    );
    let gear = best.pack.camp_view().unwrap();
    assert_eq!(gear.duvet, Some("duvet-montagne"));
    assert_eq!(gear.pad, Some("matelas-isolant"));
    let view = best.pack.sleep_preview(&best.run);
    assert_eq!(view["duvet"], "Duvet Montagne");
    assert_eq!(view["pad"], "Matelas gonflable isolant");
}

#[test]
fn a_freezing_night_without_bedding_can_force_a_rescue_before_the_alarm() {
    let mut p = night_player("tente-altitude", &[]);
    p.run.setup.weather = night_weather(-4., 45., 6.);
    let mut j = crate::aventure::Journey::default();
    j.begin_camp_sleep(&p.pack, "tente-altitude").unwrap();
    assert!(j.rest_frame(&mut p.run, NIGHT));
    assert!(!j.resting());
    assert!(j.rest_ticks() < 28800);
    assert_eq!(
        p.run.rt.resilience.retired,
        Some(crate::physio::resilience::Cause::Hypothermia)
    );
    assert!(j.history().as_array().unwrap().is_empty());
    assert!(j.wake(&mut p.run).is_err());
}

#[test]
fn camp_sleep_resumes_across_weather_changes_and_applies_one_bonus() {
    use crate::aventure::Journey;
    let mut p = night_player("tente-trek", &["duvet-ete", "matelas-isolant"]);
    let mut j = Journey::default();
    p.run.setup.weather = night_weather(14., 0., 0.);
    let preview = p.pack.sleep_preview(&p.run);
    j.begin_camp_sleep(&p.pack, "tente-trek").unwrap();
    assert_eq!(j.camp_sleep(), Some((0, 0.)));
    assert!(!j.rest_frame(&mut p.run, NIGHT / 2.));
    assert_eq!(j.rest_ticks(), 14400);
    let json = serde_json::to_string(&j).unwrap();
    j = serde_json::from_str(&json).unwrap();
    p.resume();
    assert!(j.valid(&p.run) && j.rest_matches(&p.pack));
    assert_eq!(j.rest_info()["remaining"], NIGHT / 2.);
    assert_eq!(j.camp_sleep(), Some((0, NIGHT / 2.)));
    let mut other = night_player("tente-trek", &["matelas-isolant"]);
    assert!(!j.rest_matches(&other.pack));
    p.run.setup.weather = night_weather(-3., 45., 6.);
    let storm = p.pack.sleep_preview(&p.run);
    let expected = (preview["qualityPct"].as_u64().unwrap()
        + storm["qualityPct"].as_u64().unwrap())
    .div_ceil(2);
    assert!(j.rest_frame(&mut p.run, NIGHT / 2.));
    assert_eq!(j.camp_sleep(), None);
    let report = j.history();
    let result = &report[0]["camp"];
    assert_eq!(result["qualityPct"], expected);
    assert_eq!(result["minTempC"], -3);
    assert_eq!(result["peakWindKmh"], 45);
    assert_eq!(result["peakRainMmH"], 6);
    let legs = report[0]["fatigue"]["legs"].as_f64().unwrap();
    assert!((p.run.rt.fatigue.legs - legs * (1. - expected as f64 / 100.)).abs() < 1e-8);
    let after = p.run.rt.fatigue;
    assert!(!j.rest_frame(&mut p.run, 1.));
    assert_eq!(after, p.run.rt.fatigue);
    assert_eq!(j.history().as_array().unwrap().len(), 1);
    other.pack.clear_camp();
    let mut hut = Journey::default();
    hut.begin_rest("sleep", true).unwrap();
    assert_eq!(hut.camp_sleep(), None);
    assert!(hut.rest_frame(&mut other.run, NIGHT));
    assert_eq!(other.run.rt.fatigue.sum(), 0.);
    assert!(hut.history()[0].get("camp").is_none());
    assert_eq!(hut.camp_rest_options()["sleepWalkS"], 1800);
    assert!(hut.begin_camp_sleep(&p.pack, "tente-trek").is_err());
}

#[test]
fn autonomy_counts_only_usable_meals_and_preserves_partial_stocks() {
    let mut p = Player::new();
    let budget = |p: &Player| p.pack.autonomy(&p.run)["cooking"].clone();
    assert_eq!(budget(&p)["meals"], 0);
    for id in [
        "sac-alpinisme-35",
        "rechaud-trek",
        "gaz-100",
        "allumettes",
        "ration-soupe",
        "ration-risotto",
        "ration-soupe",
    ] {
        p.buy(id);
    }
    assert_eq!(budget(&p)["portions"], 3);
    assert_eq!(budget(&p)["meals"], 0); // No shelter.
    p.buy("tarp-leger");
    p.pack.stock.get_mut("gaz-100").unwrap().spent = 81;
    p.resume();
    assert_eq!(budget(&p)["meals"], 1);
    p.buy("rechaud-compact");
    assert_eq!(budget(&p)["meals"], 2);
    p.pack.stock.get_mut("allumettes").unwrap().spent = 19;
    assert_eq!(budget(&p)["meals"], 1);
    p.buy("briquet");
    p.buy("gaz-100");
    assert_eq!(budget(&p)["meals"], 3);
    p.ok(json!({"op":"move","id":"gaz-100","slot":"reserve"}));
    p.ok(json!({"op":"move","id":"ration-soupe","slot":"reserve"}));
    p.resume();
    let before = serde_json::to_value(&p.pack).unwrap();
    assert_eq!(
        budget(&p),
        json!({"stove":"rechaud-compact","costG":8,
        "gasG":19,"gasMeals":2,"ignitions":101,"portions":2,"meals":2})
    );
    assert_eq!(serde_json::to_value(&p.pack).unwrap(), before);
    assert!(p.pack.view(&p.run, Some(RENCLUSE), false)["kitchen"].is_null());
    assert!(p
        .at(None, json!({"op":"cook","id":"ration-soupe"}))
        .is_err());
    p.ok(json!({"op":"move","id":"tarp-leger","slot":"reserve"}));
    assert_eq!(budget(&p)["meals"], 0);
}

#[test]
fn autonomy_matches_the_current_bedding_and_trail_provisions() {
    let mut p = Player::new();
    for id in [
        "sac-alpinisme-35",
        "tarp-leger",
        "duvet-ete",
        "duvet-montagne",
        "matelas-isolant",
        "matelas-mousse",
        "katadyn-befree-0-6l",
        "hydrapak-contour-2l",
        BAR,
    ] {
        p.buy(id);
    }
    p.ok(json!({"op":"fill"}));
    p.wait();
    let a = p.pack.autonomy(&p.run);
    assert_eq!(a["shelters"], json!(["tarp-leger"]));
    assert_eq!(a["duvet"], "duvet-montagne");
    assert_eq!(a["pad"], "matelas-isolant");
    assert_eq!(a["capacityMl"], 2600);
    assert_eq!(a["supplies"]["waterMl"], 2600.);
    assert_eq!(a["supplies"]["carbsG"], 38.);
    assert!(p.run.rt.has_filter());
    for id in [
        "duvet-montagne",
        "matelas-isolant",
        "katadyn-befree-0-6l",
        BAR,
    ] {
        p.ok(json!({"op":"move","id":id,"slot":"reserve"}));
    }
    let b = p.pack.autonomy(&p.run);
    assert_eq!(b["capacityMl"], 2000);
    assert_eq!(b["supplies"]["waterMl"], 2000.);
    assert_eq!(b["supplies"]["carbsG"], 0.);
    assert!(!p.run.rt.has_filter());
    assert_eq!(b["duvet"], "duvet-ete");
    assert_eq!(b["pad"], "matelas-mousse");
}

#[test]
fn cooking_needs_a_finished_shelter_and_the_carried_supplies() {
    let cook = json!({"op":"cook","id":"ration-soupe"});
    let kit = ["rechaud-trek", "gaz-100", "allumettes", "ration-soupe"];
    for missing in kit {
        let mut p = night_player("tarp-leger", &kit);
        p.pack.clear_camp();
        assert!(p.at(None, cook.clone()).is_err());
        p.ok(json!({"op":"move","id":missing,"slot":"reserve"}));
        p.pack
            .camp_action(
                &p.run,
                &json!({"op":"pitch","id":"tarp-leger"}),
                false,
                Some(&flat_camp()),
            )
            .unwrap();
        for _ in 0..240 {
            p.pack.tick(&mut p.run);
        }
        let before = serde_json::to_value(&p.pack).unwrap();
        assert!(p.at(None, cook.clone()).is_err());
        assert_eq!(before, serde_json::to_value(&p.pack).unwrap());
        assert_eq!(p.run.rt.fuel.pending_g(), 0.);
    }
}

#[test]
fn breakfast_uses_the_camp_kitchen_and_serves_once_after_resume() {
    let mut p = night_player(
        "tente-trek",
        &["rechaud-compact", "gaz-100", "allumettes", "ration-cafe"],
    );
    assert_eq!(p.pack.breakfast_cost_g(), Some(8));
    assert_eq!(p.pack.coffee_progress(), None);
    let meal = json!({"op":"cook","id":"ration-cafe"});
    let mass = p.pack.mass_g();
    p.at(None, meal.clone()).unwrap();
    assert_eq!(p.pack.coffee_progress(), Some(0.));
    assert_eq!(p.pack.breakfast_cost_g(), None);
    assert!(p.at(None, meal.clone()).is_err());
    for _ in 0..30 {
        p.second();
    }
    p.resume();
    assert_eq!(p.pack.coffee_progress(), Some(0.5));
    assert_eq!(p.pack.mass_g(), mass);
    for _ in 0..30 {
        p.second();
    }
    assert_eq!(p.pack.mass_g(), mass - 308);
    assert_eq!(p.pack.coffee_progress(), None);
    assert_eq!(p.pack.breakfast_cost_g(), None);
    assert_eq!(p.run.rt.fuel.pending_g(), 45.);
    assert!(p.at(None, meal).is_err());
    let info = p.pack.view(&p.run, None, false);
    assert_eq!(info["kitchen"]["gasG"], 92);
    assert_eq!(info["kitchen"]["ignitions"], 19);
    for missing in ["rechaud-trek", "gaz-100", "allumettes", "ration-cafe"] {
        let kit = ["rechaud-trek", "gaz-100", "allumettes", "ration-cafe"];
        let kit: Vec<_> = kit.into_iter().filter(|id| *id != missing).collect();
        assert_eq!(
            night_player("tarp-leger", &kit).pack.breakfast_cost_g(),
            None
        );
    }
}

#[test]
fn cooking_resumes_and_spends_one_meal_fuel_and_ignition_only_at_completion() {
    let mut p = night_player(
        "tente-trek",
        &["rechaud-trek", "gaz-100", "allumettes", "ration-soupe"],
    );
    let mass = p.pack.mass_g();
    let balance = p.drops;
    let cook = json!({"op":"cook","id":"ration-soupe","gas":0,"carbs":9999,"remaining":1});
    assert!(p.at(None, json!({"op":"eat","id":"ration-soupe"})).is_err());
    assert!(p
        .at(None, json!({"op":"cook","id":"menu-montagnard"}))
        .is_err());
    p.at(None, cook.clone()).unwrap();
    assert_eq!(p.pack.busy_s(), 120);
    assert!(p.at(None, cook.clone()).is_err());
    assert!(p
        .pack
        .camp_action(
            &p.run,
            &json!({"op":"fold","id":"tente-trek"}),
            false,
            Some(&flat_camp())
        )
        .is_err());
    assert!(crate::aventure::Journey::default()
        .begin_camp_sleep(&p.pack, "tente-trek")
        .is_err());
    for _ in 0..119 {
        p.second();
    }
    assert_eq!(p.run.rt.fuel.pending_g(), 0.);
    p.resume();
    assert_eq!(p.pack.busy_s(), 1);
    assert_eq!(p.pack.mass_g(), mass);
    p.second();
    assert_eq!(p.pack.count("ration-soupe"), 0);
    assert_eq!(p.pack.mass_g(), mass - 250 - 12);
    assert_eq!(p.run.rt.fuel.pending_g(), 30.);
    assert_eq!(p.drops, balance);
    p.resume();
    assert_eq!(p.pack.busy_s(), 0);
    assert!(p.at(None, cook).is_err());
    let info = p.pack.view(&p.run, None, false);
    assert_eq!(info["kitchen"]["gasG"], 88);
    assert_eq!(info["kitchen"]["ignitions"], 19);
    assert_eq!(p.run.rt.fuel.pending_g(), 30.);
}

#[test]
fn cooking_uses_the_economical_stove_and_preserves_partial_supplies() {
    let mut p = night_player(
        "tarp-leger",
        &[
            "rechaud-compact",
            "rechaud-trek",
            "briquet",
            "gaz-100",
            "gaz-100",
            "ration-risotto",
        ],
    );
    let cook = json!({"op":"cook","id":"ration-risotto"});
    p.at(None, cook.clone()).unwrap();
    assert_eq!(p.pack.busy_s(), 240);
    p.wait();
    assert_eq!(p.run.rt.fuel.pending_g(), 65.);
    assert_eq!(p.pack.stock["briquet"].spent, 1);
    assert_eq!(p.pack.stock["gaz-100"].spent, 8);
    p.pack.clear_camp();
    for _ in 0..2 {
        p.ok(json!({"op":"move","id":"gaz-100","slot":"reserve"}));
    }
    p.resume();
    let gas = p.pack.view(&p.run, None, false);
    let row = gas["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["id"] == "gaz-100")
        .unwrap();
    assert_eq!(row["unitsLeft"], 0);
    assert_eq!(row["unitsReserve"], 192);
    p.ok(json!({"op":"move","id":"gaz-100","slot":"bag"}));
    p.resume();
    assert_eq!(p.pack.stock["gaz-100"].spent, 8);
    p.pack.stock.get_mut("gaz-100").unwrap().spent = 100;
    assert!(p.pack.attach(&mut p.run).is_err());
}

#[test]
fn cooking_combines_cartridges_exhausts_matches_and_rejects_an_invalid_resume() {
    let mut p = night_player(
        "tarp-leger",
        &["rechaud-trek", "gaz-100", "allumettes", "ration-soupe"],
    );
    p.pack.stock.get_mut("gaz-100").unwrap().spent = 96;
    p.pack.stock.get_mut("allumettes").unwrap().spent = 19;
    p.resume();
    let cook = json!({"op":"cook","id":"ration-soupe"});
    assert!(p.at(None, cook.clone()).is_err());
    p.buy("gaz-230");
    p.at(None, cook.clone()).unwrap();
    let mut invalid = p.pack.clone();
    invalid.stock.remove("gaz-230");
    assert!(invalid.attach(&mut p.run).is_err());
    let mut saved = serde_json::to_value(&p.pack).unwrap();
    saved["camp"]["cooking"]["remaining"] = json!(121);
    assert!(serde_json::from_value::<Pack>(saved)
        .unwrap()
        .attach(&mut p.run)
        .is_err());
    p.wait();
    assert_eq!(p.pack.count("allumettes"), 0);
    assert_eq!(p.pack.count("gaz-100"), 0);
    assert_eq!(p.pack.stock["gaz-230"].spent, 8);
    p.resume();
    assert_eq!(p.pack.view(&p.run, None, false)["kitchen"]["gasG"], 222);
}

#[test]
fn cooking_cannot_start_during_setup_or_survive_rescue() {
    let mut p = night_player(
        "tarp-leger",
        &["rechaud-trek", "gaz-100", "briquet", "ration-risotto"],
    );
    p.pack.clear_camp();
    p.pack
        .camp_action(
            &p.run,
            &json!({"op":"pitch","id":"tarp-leger"}),
            false,
            Some(&flat_camp()),
        )
        .unwrap();
    let cook = json!({"op":"cook","id":"ration-risotto"});
    assert!(p.at(None, cook.clone()).is_err());
    for _ in 0..240 {
        p.pack.tick(&mut p.run);
    }
    p.at(None, cook).unwrap();
    p.second();
    p.pack.clear_camp();
    assert_eq!(p.pack.busy_s(), 0);
    p.resume();
    for _ in 0..240 {
        p.pack.tick(&mut p.run);
    }
    assert_eq!(p.pack.count("ration-risotto"), 1);
    assert_eq!(p.pack.stock["gaz-100"].spent, 0);
    assert_eq!(p.run.rt.fuel.pending_g(), 0.);
}

#[test]
fn route_advice_distinguishes_the_winter_approach_from_an_unprotected_descent() {
    use crate::physio::materiel::{evaluate, Equip, Wx};
    let p = Player::new();
    let snow = evaluate(
        &p.run.rt.engine.params.materiel,
        Ground {
            winter: Winter::None,
            theta_deg: 32.,
        },
        Some(Wx {
            t_c: -4.,
            wet_ground: true,
            fresh_snow: true,
        }),
        Equip::default(),
    );
    let mut gear = RouteGear::default();
    gear.sample(p.run.gear_eval(Ground::default(), 2100.), 10., false);
    assert_eq!(gear.view(&p.pack)["crampons"], false);
    gear.sample(snow, 20., true);
    let approach = gear.view(&p.pack);
    assert_eq!(approach["optional"], true);
    assert_eq!(approach["crampons"], true);
    assert_eq!(approach["axe"], false);
    assert!(approach["risk"].is_null());
    gear.sample(snow, 150., false);
    gear.sample(snow, 250., false);
    let descent = gear.view(&p.pack);
    assert_eq!(descent["optional"], false);
    assert_eq!(descent["risk"]["atM"], 150.);
    assert_eq!(descent["risk"]["surface"], "neige fraîche");
}

#[test]
fn route_advice_checks_the_equipped_model_even_when_the_axe_is_missing() {
    let mut p = Player::new();
    p.at(
        Some("refuge:node/11190742937"),
        json!({"op":"buy","id":"petzl-leopard-flexlock"}),
    )
    .unwrap();
    p.wait();
    let sample = |theta_deg| {
        p.run.gear_eval(
            Ground {
                winter: Winter::Glacier,
                theta_deg,
            },
            3100.,
        )
    };
    let mut gear = RouteGear::default();
    gear.sample(sample(20.), 20., false);
    let gentle = gear.view(&p.pack);
    assert_eq!(gentle["items"][0]["compatible"], true);
    assert!(gentle["risk"].is_null());
    gear.sample(sample(45.), 80., false);
    let steep = gear.view(&p.pack);
    assert_eq!(steep["items"][0]["compatible"], false);
    assert_eq!(steep["items"][0]["slot"], "worn");
    assert_eq!(steep["axe"], true);
    assert_eq!(steep["risk"]["atM"], 80.);
}

#[test]
fn lanterns_require_a_pitched_shelter_and_the_correct_carried_item() {
    let mut p = night_player("tarp-leger", &["lanterne-poche", "duvet-ete"]);
    let on = json!({"op":"lantern-on","id":"lanterne-poche","remaining":999999});
    for id in ["lanterne-camp", "duvet-ete"] {
        assert!(p.at(None, json!({"op":"lantern-on","id":id})).is_err());
    }
    p.pack.clear_camp();
    assert!(p.at(None, on.clone()).is_err());
    p.pack
        .camp_action(
            &p.run,
            &json!({"op":"pitch","id":"tarp-leger"}),
            false,
            Some(&flat_camp()),
        )
        .unwrap();
    assert!(p.at(None, on.clone()).is_err());
    for _ in 0..240 {
        p.pack.tick(&mut p.run);
    }
    p.at(None, on.clone()).unwrap();
    assert_eq!(p.pack.camp_status()["lantern"]["remaining"], 28800);
    assert_eq!(p.pack.light(), 0);
    p.pack.tick(&mut p.run);
    p.resume();
    assert_eq!(p.pack.camp_status()["lantern"]["remaining"], 28799);
    assert!(p
        .at(None, json!({"op":"lantern-charge","id":"lanterne-poche"}))
        .is_err());
    p.pack
        .camp_action(
            &p.run,
            &json!({"op":"fold","id":"tarp-leger"}),
            false,
            Some(&flat_camp()),
        )
        .unwrap();
    p.pack.tick(&mut p.run);
    assert_eq!(p.pack.stock["lanterne-poche"].spent, 1);
    p.ok(json!({"op":"move","id":"lanterne-poche","slot":"reserve"}));
    p.wait();
    p.pack
        .camp_action(
            &p.run,
            &json!({"op":"pitch","id":"tarp-leger"}),
            false,
            Some(&flat_camp()),
        )
        .unwrap();
    for _ in 0..240 {
        p.pack.tick(&mut p.run);
    }
    assert!(p.at(None, on).is_err());
}

#[test]
fn lanterns_switch_preserve_charge_and_stop_at_zero() {
    let mut p = night_player("tente-trek", &["lanterne-camp", "lanterne-poche"]);
    let on = json!({"op":"lantern-on","id":"lanterne-camp"});
    p.at(None, on.clone()).unwrap();
    assert_eq!(p.pack.camp_status()["lantern"]["remaining"], 86400);
    p.pack.tick(&mut p.run);
    p.at(None, json!({"op":"lantern-on","id":"lanterne-poche"}))
        .unwrap();
    p.pack.tick(&mut p.run);
    assert_eq!(p.pack.stock["lanterne-camp"].spent, 1);
    p.at(None, json!({"op":"lantern-off","id":"lanterne-poche"}))
        .unwrap();
    p.pack.tick(&mut p.run);
    assert_eq!(p.pack.stock["lanterne-poche"].spent, 1);
    p.at(None, on.clone()).unwrap();
    p.pack.stock.get_mut("lanterne-camp").unwrap().spent = 86399;
    p.resume();
    p.pack.tick(&mut p.run);
    assert!(p.pack.camp_status().get("lantern").is_none());
    assert!(p.at(None, on.clone()).is_err());
    p.resume();
    let charge = json!({"op":"lantern-charge","id":"lanterne-camp"});
    assert!(p.at(Some(RENCLUSE), charge.clone()).is_err());
    p.pack.clear_camp();
    assert!(p.at(None, charge.clone()).is_err());
    p.ok(charge);
    assert_eq!(p.pack.stock["lanterne-camp"].spent, 0);
    assert_eq!(p.pack.stock["lanterne-poche"].spent, 1);
}

#[test]
fn lanterns_validate_resume_and_preserve_legacy_stock() {
    let mut p = night_player("tente-trek", &["lanterne-camp"]);
    let mut saved = serde_json::to_value(&p.pack).unwrap();
    assert!(saved["stock"]["lanterne-camp"].get("spent").is_none());
    p.resume();
    saved["camp"]["lantern"] = json!("lanterne-camp");
    saved["stock"]["lanterne-camp"]["spent"] = json!(86400);
    let invalid: Pack = serde_json::from_value(saved.clone()).unwrap();
    assert!(invalid.attach(&mut p.run).is_err());
    saved["camp"].as_object_mut().unwrap().remove("lantern");
    saved["stock"]["lanterne-camp"]["spent"] = json!(86401);
    let invalid: Pack = serde_json::from_value(saved).unwrap();
    assert!(invalid.attach(&mut p.run).is_err());
}

fn flat_camp() -> CampGround<'static> {
    use std::sync::LazyLock;
    static ATLAS: LazyLock<crate::aventure_atlas::Atlas> = LazyLock::new(Default::default);
    static AREAS: LazyLock<crate::OsmAreas> = LazyLock::new(Default::default);
    CampGround {
        origin: [0., 0.],
        atlas: &ATLAS,
        obstacles: vec![],
        areas: &AREAS,
        height: &|_| Some(1800.),
    }
}

#[test]
fn camp_rechecks_the_selected_footprint_and_keeps_it_on_resume() {
    let mut p = night_player("tente-trek", &[]);
    p.pack.clear_camp();
    let mut flat = flat_camp();
    let east = json!({"op":"pitch","id":"tente-trek","site":2,"slope":0,"valid":true});
    for value in [
        json!(-1),
        json!(8),
        json!(256),
        json!(1.5),
        json!("2"),
        Value::Null,
    ] {
        let mut bad = east.clone();
        bad["site"] = value;
        assert!(p
            .pack
            .camp_action(&p.run, &bad, false, Some(&flat))
            .is_err());
    }
    flat.height = &|[x, _]| Some(1800. + 0.16 * x);
    assert!(p
        .pack
        .camp_action(&p.run, &east, false, Some(&flat))
        .is_err());
    // The centre is available, one of the outer corners isn't.
    flat.height = &|[x, y]| (!(x > 4. && y > 1.)).then_some(1800.);
    let preview = p.pack.camp_sites(&p.run, &flat);
    let sectors = preview["tente-trek"].as_array().unwrap();
    assert_eq!(sectors.len(), 8);
    assert_eq!(sectors[0]["direction"], "Nord");
    assert!(sectors
        .iter()
        .any(|r| r["site"] == 2 && r["error"].is_string()));
    assert!(p
        .pack
        .camp_action(&p.run, &east, false, Some(&flat))
        .is_err());
    assert!(!p.pack.camped());
    flat.height = &|[x, _]| Some(1800. + 0.14 * x);
    p.pack
        .camp_action(&p.run, &east, false, Some(&flat))
        .unwrap();
    p.resume();
    assert_eq!(p.pack.camp_view().unwrap().site, Some(2));
    assert_eq!(p.pack.camp_status()["direction"], "Est");
    let mut saved = serde_json::to_value(&p.pack).unwrap();
    saved["camp"]["site"] = json!(9);
    let invalid: Pack = serde_json::from_value(saved.clone()).unwrap();
    assert!(invalid.attach(&mut p.run).is_err());
    saved["camp"].as_object_mut().unwrap().remove("terrain");
    saved["camp"].as_object_mut().unwrap().remove("site");
    let legacy: Pack = serde_json::from_value(saved).unwrap();
    assert!(legacy.attach(&mut p.run).is_ok());
    assert!(legacy.camp_view().unwrap().site.is_none());
    assert!(!p.pack.same_camp_activity(&legacy));
}

#[test]
fn a_track_can_block_one_direction_without_moving_an_explicit_choice() {
    let mut p = night_player("tarp-leger", &[]);
    p.pack.clear_camp();
    let mut areas = crate::OsmAreas::default();
    areas
        .roads
        .push(("track".into(), vec![[3.6, -5.], [3.6, 5.]]));
    let land = CampGround {
        areas: &areas,
        ..flat_camp()
    };
    let east = json!({"op":"pitch","id":"tarp-leger","site":2});
    assert_eq!(
        p.pack.camp_action(&p.run, &east, false, Some(&land)),
        Err("Route ou piste.")
    );
    // A legacy order still needs a free sector.
    let old = json!({"op":"pitch","id":"tarp-leger"});
    p.pack
        .camp_action(&p.run, &old, false, Some(&land))
        .unwrap();
    assert_eq!(p.pack.camp_view().unwrap().site, Some(0));
}

fn camp_wind(from: f64, wind: f64) -> SimWeather {
    let mut wx = night_weather(7., wind, 0.);
    if let SimWeather::Fixed { values, .. } = &mut wx {
        values.wind_dir_deg = from;
    }
    wx
}

#[test]
fn camp_exposure_changes_sleep_and_remaining_fatigue() {
    let simulate = |sector: u8| {
        let mut p = night_player("tarp-leger", &["duvet-ete", "matelas-isolant"]);
        p.run.rt.endurance.peripheral = 0.2;
        p.run.rt.arms.damage = 0.5;
        p.run.rt.resilience.damage = 0.4;
        p.pack.clear_camp();
        p.run.setup.weather = camp_wind(0., 32.);
        let sites = p.pack.camp_sites(&p.run, &flat_camp());
        let cmd = json!({"op":"pitch","id":"tarp-leger","site":sector,"forest":true,"slope":14});
        p.pack
            .camp_action(&p.run, &cmd, false, Some(&flat_camp()))
            .unwrap();
        for _ in 0..240 {
            p.pack.tick(&mut p.run);
        }
        let preview = p.pack.sleep_preview(&p.run);
        let mut j = crate::aventure::Journey::default();
        j.begin_camp_sleep(&p.pack, "tarp-leger").unwrap();
        assert!(j.rest_frame(&mut p.run, NIGHT));
        assert_eq!(j.history()[0]["camp"], preview);
        let quality = preview["qualityPct"].as_u64().unwrap();
        let hours = 8. * (1. + quality as f64 / 100.);
        let arms = 0.5 * (-hours / 18.).exp2();
        assert!((p.run.rt.arms.damage - arms).abs() < 1e-9);
        let expected = 0.4 * (-hours / 24.).exp2();
        assert!((p.run.rt.resilience.damage - expected).abs() < 1e-9);
        assert!(p.run.rt.endurance.peripheral > 0. && p.run.rt.endurance.peripheral < 0.1);
        let row = sites["tarp-leger"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["site"] == sector)
            .unwrap();
        (
            quality,
            p.run.rt.fatigue.legs,
            row["qualityPct"].clone(),
            preview,
        )
    };
    let lee = simulate(0);
    let cross = simulate(2);
    let head = simulate(4);
    // Keep an explicit balance checkpoint for a 32 km/h northerly wind.
    assert_eq!((lee.0, cross.0, head.0), (84, 81, 78));
    assert!(
        lee.0 > cross.0 && cross.0 > head.0,
        "{lee:?} {cross:?} {head:?}"
    );
    assert!(lee.1 < cross.1 && cross.1 < head.1);
    let neutral = cross.0;
    for (quality, _, estimate, report) in [lee, cross, head] {
        assert_eq!(estimate, quality);
        assert_eq!(report["site"]["ground"], "Sol ouvert");
        assert_eq!(report["site"]["slope"], 0);
        assert_eq!(
            report["site"]["deltaPoints"].as_i64().unwrap(),
            quality as i64 - neutral as i64
        );
    }
}

#[test]
fn camp_slope_cost_survives_missing_weather_and_forest_only_reduces_wind() {
    let areas = crate::OsmAreasExtract {
        polygons: vec![crate::AreaPolygon {
            osm_id: 1,
            flowing: false,
            name: None,
            kind: crate::AreaKind::Forest,
            rings: vec![vec![
                (-0.01, -0.01),
                (0.01, -0.01),
                (0.01, 0.01),
                (-0.01, 0.01),
            ]],
        }],
        roads: vec![],
    }
    .project(&crate::LocalProjection::local_equirectangular(0., 0.));
    let mut p = night_player("tarp-leger", &["duvet-ete", "matelas-isolant"]);
    p.pack.clear_camp();
    let forest = CampGround {
        areas: &areas,
        ..flat_camp()
    };
    let slope = CampGround {
        height: &|[_, y]| Some(1800. + 0.10 * y),
        ..flat_camp()
    };
    let preview = |run: &Sortie, land: &CampGround<'_>| {
        let sites = p.pack.camp_sites(run, land);
        sites["tarp-leger"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["site"] == 0)
            .unwrap()
            .clone()
    };
    for weather in [SimWeather::None, camp_wind(0., 0.), camp_wind(0., 4.)] {
        p.run.setup.weather = weather;
        let level = preview(&p.run, &flat_camp());
        let woods = preview(&p.run, &forest);
        let hill = preview(&p.run, &slope);
        assert!(level["wind"].is_null());
        assert_eq!(woods["ground"], "Forêt");
        assert_eq!(woods["qualityPct"], level["qualityPct"]);
        assert_eq!(hill["slope"], 10);
        assert_eq!(
            hill["qualityPct"].as_u64().unwrap() + 4,
            level["qualityPct"]
        );
    }
    p.run.setup.weather = camp_wind(0., 32.);
    let open = preview(&p.run, &flat_camp());
    let woods = preview(&p.run, &forest);
    assert!(woods["qualityPct"].as_u64() > open["qualityPct"].as_u64());
    p.pack
        .camp_action(
            &p.run,
            &json!({"op":"pitch","site":0,"id":"tarp-leger"}),
            false,
            Some(&forest),
        )
        .unwrap();
    for _ in 0..240 {
        p.pack.tick(&mut p.run);
    }
    let actual = p.pack.sleep_preview(&p.run);
    assert_eq!(actual["qualityPct"], woods["qualityPct"]);
    assert_eq!(actual["site"]["ground"], "Forêt");
    assert_eq!(actual["peakWindKmh"], 32);
}

#[test]
fn camp_wind_turns_after_resume_and_cannot_be_changed_by_transfer() {
    use crate::aventure::Journey;
    let mut p = night_player("tarp-leger", &["duvet-ete", "matelas-isolant"]);
    p.run.setup.weather = camp_wind(0., 32.);
    let mut j = Journey::default();
    j.begin_camp_sleep(&p.pack, "tarp-leger").unwrap();
    assert!(!j.rest_frame(&mut p.run, NIGHT / 2.));
    let mut changed = serde_json::to_value(&p.pack).unwrap();
    changed["camp"]["terrain"]["forest"] = json!(true);
    let alternative: Pack = serde_json::from_value(changed.clone()).unwrap();
    assert!(!p.pack.same_camp_activity(&alternative));
    assert!(!j.rest_matches(&alternative));
    changed["camp"]["terrain"]["slope"] = json!(16);
    assert!(serde_json::from_value::<Pack>(changed)
        .unwrap()
        .attach(&mut p.run)
        .is_err());
    p.resume();
    j = serde_json::from_value(serde_json::to_value(&j).unwrap()).unwrap();
    assert!(j.valid(&p.run) && j.rest_matches(&p.pack));
    p.run.setup.weather = camp_wind(180., 32.);
    assert_eq!(
        p.pack.sleep_preview(&p.run)["site"]["wind"],
        "Entrée face au vent"
    );
    assert!(j.rest_frame(&mut p.run, NIGHT / 2.));
    let report = j.history();
    let result = &report[0]["camp"];
    assert_eq!(result["site"]["wind"], "Vent variable");
    assert_eq!(result["site"]["deltaPoints"], 0);
    assert_eq!(result["qualityPct"], 81);
    assert_eq!(result["peakWindKmh"], 32);
}

#[test]
fn camp_without_terrain_keeps_legacy_sleep_and_history() {
    let mut p = night_player("tarp-leger", &["duvet-ete", "matelas-isolant"]);
    let mut saved = serde_json::to_value(&p.pack).unwrap();
    saved["camp"].as_object_mut().unwrap().remove("terrain");
    p.pack = serde_json::from_value(saved).unwrap();
    p.resume();
    p.run.setup.weather = camp_wind(0., 32.);
    let preview = p.pack.sleep_preview(&p.run);
    assert!(preview.get("site").is_none());
    assert_eq!(preview["qualityPct"], 81);
    let mut j = crate::aventure::Journey::default();
    j.begin_camp_sleep(&p.pack, "tarp-leger").unwrap();
    assert!(!j.rest_frame(&mut p.run, 60.));
    let mut legacy = serde_json::to_value(&j).unwrap();
    legacy["rest"].as_object_mut().unwrap().remove("clock");
    legacy["rest"]["remaining"] = json!(60.);
    let obs = legacy["rest"]["camp"]["observed"].as_object_mut().unwrap();
    obs.remove("reference_sum");
    obs.remove("exposure");
    j = serde_json::from_value(legacy).unwrap();
    assert!(j.valid(&p.run) && j.rest_matches(&p.pack));
    assert_eq!(j.rest_remaining(), Some(NIGHT - 60.));
    assert!(j.rest_frame(&mut p.run, NIGHT - 60.));
    assert_eq!(j.history()[0]["camp"], preview);
}

#[test]
fn navigation_depends_on_equipped_items_and_local_sheets() {
    let mut p = Player::new();
    assert!(!p.pack.tracks_enabled());
    assert!(p
        .at(Some(RENCLUSE), json!({"op":"buy","id":"carte-2"}))
        .is_err());
    p.buy("carte-1");
    assert_eq!(p.pack.charts().collect::<Vec<_>>(), ["way/220270171"]);
    p.buy("montre-gps");
    assert!(p.pack.tracks_enabled() && !p.pack.gps());
    p.ok(json!({"op":"move","id":"montre-gps","slot":"reserve"}));
    assert!(!p.pack.tracks_enabled());
    p.buy("gps-randonnee");
    assert!(p.pack.gps() && p.pack.tracks_enabled());
    p.ok(json!({"op":"move","id":"carte-1","slot":"reserve"}));
    assert_eq!(p.pack.charts().count(), 0);
}

#[test]
fn death_empties_all_drinks_without_replacing_gear_or_spent_food() {
    let mut p = Player::new();
    p.buy(BAG);
    p.buy(FLASK);
    let other = "hydrapak-softflask-speed-500";
    p.buy(other);
    p.ok(json!({"op":"fill"}));
    p.wait();
    let powder = "maurten-drink-mix-160";
    p.buy(powder);
    p.ok(json!({"op":"eat","id":powder}));
    p.buy(BAR);
    let gear = p.pack.visible();
    let mut j = crate::aventure::Journey::default();
    j.drops = 432;
    let pos = [0., 0., 2100.];
    assert!(!j.advance_distress(&p.run, 61.));
    p.run.rt.resilience.retired = Some(crate::physio::resilience::Cause::Exhaustion);
    assert!(!j.advance_distress(&p.run, 28.));
    assert!(j.respawn(&mut p.run, pos, &mut p.pack).is_err());
    p.resume();
    j = serde_json::from_value(json!(j)).unwrap();
    assert!(j.valid(&p.run));
    assert_eq!(j.distress(&p.run)["remaining"], 32.);
    assert_eq!(p.pack.load().water, 1000);
    assert!(j.advance_distress(&p.run, 32.));
    assert!(!j.rescue_free(&mut p.run, pos));
    j.respawn(&mut p.run, pos, &mut p.pack).unwrap();
    assert_eq!(j.drops, 0);
    assert_eq!(j.history()[0]["fee"], 432);
    assert_eq!(j.history()[0]["died"], true);
    assert_eq!(j.ui(&p.run)["rescues"], 0);
    assert!(j.valid(&p.run));
    assert!(j.distress(&p.run).is_null());
    assert!(j.respawn(&mut p.run, pos, &mut p.pack).is_err());
    p.resume();
    assert_eq!(p.pack.visible(), gear);
    assert_eq!(p.pack.load().water, 0);
    assert_eq!(p.pack.count(BAR), 1);
    assert_eq!(p.pack.count(powder), 0);
    assert_eq!(p.run.rt.fuel.mix_left_l(), 0.);
    p.ok(json!({"op":"fill"}));
    p.wait();
    assert_eq!(p.pack.load().water, 1000);
}

#[test]
fn preview_reads_the_same_sites_without_packing_or_pitching() {
    let mut p = night_player("tente-trek", &[]);
    let mut land = flat_camp();
    let preview = |pack: &Pack, site| pack.preview_site(&p.run, &land, "tente-trek", site);
    assert!(preview(&p.pack, 0).is_err());
    p.pack.clear_camp();
    let before = serde_json::to_value(&p.pack).unwrap();
    assert!(preview(&p.pack, 8).is_err());
    assert!(p.pack.preview_site(&p.run, &land, "tarp-leger", 0).is_err());
    let list = p.pack.camp_sites(&p.run, &land);
    for site in 0..8 {
        let (kit, row) = preview(&p.pack, site).unwrap();
        assert_eq!(kit.site, Some(site));
        assert_eq!(kit.progress, 1.);
        assert!(!kit.cooking && kit.lantern.is_none());
        let item = list["tente-trek"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["site"] == site)
            .unwrap();
        for (k, v) in item.as_object().unwrap() {
            assert_eq!(row[k], *v);
        }
        if site == 0 {
            assert_eq!(row["entrance"], "Sud");
        }
    }
    land.height = &|[x, _]| Some(1700. + x * 0.25);
    let (_, row) = p.pack.preview_site(&p.run, &land, "tente-trek", 0).unwrap();
    assert_eq!(row["error"], "Pente supérieure à 15 %.");
    assert!(row.get("qualityPct").is_none());
    assert_eq!(before, serde_json::to_value(&p.pack).unwrap());
    assert!(p.pack.camp_view().is_none());
}

#[test]
fn shorts_are_a_single_wearable_layer_with_real_insulation_and_mass() {
    let mut p = Player::new();
    p.drops = 300;
    let clo = |p: &Player| p.pack.comparison_stats(&p.run)["clo"].as_f64().unwrap();
    let bare = clo(&p);
    p.buy("short-trail");
    assert_eq!(p.drops, 300);
    assert_eq!(p.pack.busy_s(), 0);
    p.wait();
    let light = clo(&p);
    assert!(light > bare);
    p.ok(json!({"op":"buy","id":"short-double","replace":"short-trail"}));
    p.wait();
    let lined = clo(&p);
    assert!(lined > light);
    p.ok(json!({"op":"buy","id":"short-thermique","replace":"short-double"}));
    p.wait();
    assert_eq!(p.drops, 300);
    assert!(clo(&p) > lined);
    assert_eq!(p.pack.mass_g(), 210);
    assert_eq!(p.run.rt.thermal.as_ref().unwrap().worn().len(), 1);
    let saved = save(&p.run, &Default::default());
    let mut restored = restore(saved, p.run.scene_unix_s(), SimWeather::None).unwrap();
    p.pack.attach(&mut restored).unwrap();
    assert_eq!(p.pack.comparison_stats(&restored)["clo"], clo(&p));
}

#[test]
fn outdoor_actions_keep_their_timer_and_label_after_reload() {
    let mut p = Player::new();
    p.buy(BAG);
    p.buy(JACKET);
    p.buy(FLASK);
    p.ok(json!({"op":"save","name":"Pluie"}));
    p.at(None, json!({"op":"move","id":JACKET,"slot":"bag"}))
        .unwrap();
    assert_eq!(p.pack.busy_s(), 42);
    p.second();
    p.resume();
    assert_eq!(p.pack.busy_label(&p.run), Some("Retirer le sac"));
    for _ in 0..7 {
        p.second();
    }
    assert_eq!(p.pack.busy_label(&p.run), Some("Retirer la veste"));
    assert_eq!(p.pack.busy_s(), 34);
    p.wait();
    p.ok(json!({"op":"load","name":"Pluie"}));
    assert_eq!(p.pack.busy_label(&p.run), None);
    assert!(p.pack.worn("jacket").is_some());
    p.pack.fill_at_source(&mut p.run, false).unwrap();
    assert_eq!(p.pack.busy_s(), 20);
    assert_eq!(p.pack.busy_label(&p.run), Some("Remplissage d’eau"));
    assert!(p.at(None, json!({"op":"drink","id":FLASK})).is_err());
    p.second();
    p.resume();
    assert_eq!(p.pack.busy_s(), 19);
    p.wait();
    assert_eq!(p.pack.busy_label(&p.run), None);
}

#[test]
fn first_hut_kit_is_free_ready_and_never_replenished_on_reentry() {
    use crate::{aventure::Journey, aventure_atlas::FIRST_HUT};
    let mut p = Player::new();
    let mut j = Journey::new_adventure();
    assert!(!j
        .enter_hut(&mut p.run, &mut p.pack, "refuge:way/326817179")
        .unwrap());
    assert_eq!(p.pack.mass_g(), 0);
    assert!(j.enter_hut(&mut p.run, &mut p.pack, FIRST_HUT).unwrap());
    assert_eq!(j.drops, 300);
    for kind in ["top", "shorts", "jacket", "lamp", "shoes", "bag"] {
        assert!(p.pack.worn(kind).is_some(), "{kind}");
    }
    assert_eq!(p.pack.stock[FLASK].slot, Slot::Pocket);
    assert_eq!(p.pack.stock[FLASK].water_ml, 500);
    assert_eq!(p.pack.load().hands, 0);
    assert_eq!(p.pack.busy_s(), 0);
    p.mass();
    p.ok(json!({"op":"drink","id":FLASK}));
    p.ok(json!({"op":"eat","id":BAR}));
    p.resume();
    let mut j: Journey = serde_json::from_slice(&serde_json::to_vec(&j).unwrap()).unwrap();
    assert!(!j.enter_hut(&mut p.run, &mut p.pack, FIRST_HUT).unwrap());
    assert_eq!(p.pack.count(BAR), 0);
    assert_eq!(p.pack.stock[FLASK].water_ml, 350);
    assert_eq!(j.drops, 300);
}

#[test]
fn achievements_authorize_free_withdrawals_and_only_supplies_cost_drops() {
    use crate::aventure::Journey;
    let mut p = Player::new();
    let mut j = Journey::new_adventure();
    let cmd = json!({"op":"buy","id":"short-double","unlocked":true});
    assert!(p
        .pack
        .perform(&mut p.run, &mut j, None, Some(RENCLUSE), true, &cmd)
        .is_err());
    assert_eq!(j.drops, 300);
    assert_eq!(p.pack.count("short-double"), 0);
    j = serde_json::from_value({
        let mut save = serde_json::to_value(j).unwrap();
        save["achievements"] = json!(["Premier lac"]);
        save
    })
    .unwrap();
    j.drops = 0;
    p.pack
        .perform(&mut p.run, &mut j, None, Some(RENCLUSE), true, &cmd)
        .unwrap();
    assert_eq!(j.drops, 0);
    assert_eq!(p.pack.count("short-double"), 1);
    let shop = p.pack.catalogue(&p.run, Some(RENCLUSE), true, &j, None);
    assert_eq!(
        shop["shop"].as_array().unwrap().len(),
        catalog::products().len()
    );
    for r in shop["shop"].as_array().unwrap() {
        assert_eq!(r["price"].as_u64().unwrap() > 0, r["consumable"] == true);
        assert_eq!(r["requirement"].is_string(), r["consumable"] == false);
    }
    let mut p = Player::new();
    j.drops = 15;
    p.pack
        .perform(
            &mut p.run,
            &mut j,
            None,
            Some(RENCLUSE),
            false,
            &json!({"op":"buy","id":BAR}),
        )
        .unwrap();
    assert_eq!(j.drops, 0);
}

#[test]
fn verified_shop_waits_for_confirmed_expedition_goals_without_spending_or_losing_personal_rewards()
{
    let mut p = Player::new();
    let mut j = crate::aventure::Journey::new_adventure();
    j.observe(&p.run, "isard", "Isard");
    // A wildlife observation grants binoculars, not an early route planner.
    let gps = product("gps-randonnee").unwrap();
    assert!(!gps.unlocked(&j, None));
    let mut old = serde_json::to_value(&j).unwrap();
    old.as_object_mut().unwrap().remove("previous_unlocks");
    let mut resumed: crate::aventure::Journey = serde_json::from_value(old).unwrap();
    resumed.resume_progression();
    assert!(gps.unlocked(&resumed, None));
    assert!(!gps.unlocked(&resumed, Some(&BTreeSet::new())));
    let mut confirmed = BTreeSet::new();
    let cmd = json!({"op":"buy","id":"jumelles-8"});
    let shop = |p: &Player, j: &crate::aventure::Journey, badges: Option<&BTreeSet<String>>| {
        let view = p.pack.catalogue(&p.run, Some(RENCLUSE), true, j, badges);
        view["shop"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["id"] == "jumelles-8")
            .unwrap()
            .clone()
    };
    assert_eq!(shop(&p, &j, None)["available"], true);
    let locked = shop(&p, &j, Some(&confirmed));
    assert_eq!(locked["requirement"], "Premier col");
    assert_eq!(locked["available"], false);
    let before = j.drops;
    assert!(p
        .pack
        .perform(
            &mut p.run,
            &mut j,
            Some(&confirmed),
            Some(RENCLUSE),
            true,
            &cmd
        )
        .is_err());
    assert_eq!(p.pack.count("jumelles-8"), 0);
    assert_eq!(j.drops, before);
    assert_eq!(shop(&p, &j, None)["available"], true);
    let mut state = serde_json::to_value(&j).unwrap();
    state["achievements"] = json!(["Première espèce", "Premier col"]);
    j = serde_json::from_value(state).unwrap();
    assert_eq!(shop(&p, &j, Some(&confirmed))["available"], false);
    confirmed.insert("Premier col".to_owned());
    assert_eq!(shop(&p, &j, Some(&confirmed))["available"], true);
    p.pack
        .perform(
            &mut p.run,
            &mut j,
            Some(&confirmed),
            Some(RENCLUSE),
            true,
            &cmd,
        )
        .unwrap();
    assert_eq!(p.pack.count("jumelles-8"), 1);
    assert_eq!(j.drops, before);
}

#[test]
fn hospice_progression_uses_the_same_badges_for_display_and_withdrawal() {
    let mut p = Player::new();
    let mut j = crate::aventure::Journey::new_adventure();
    j.drops = 0;
    let mut badges = BTreeSet::new();
    for (goal, items) in [
        ("Premier refuge", &["montre-gps", "jumelles-4"][..]),
        ("1 km", &["short-thermique", "quechua-mh100-zip-h", BAG]),
        (
            "3 km",
            &[
                JACKET,
                "kiprun-trail-aluminium-110",
                "simond-makalu-12-semi-auto",
            ],
        ),
        ("5 km", &["forclaz-mt100-synthetique-h"]),
        (
            "500 m D+",
            &["simond-ocelot-hyperlight-60", "salomon-adv-skin-12"],
        ),
        ("Premier lac", &["katadyn-befree-0-6l"]),
        ("10 km", &["tarp-rando", "duvet-ete", "matelas-mousse"]),
        (
            "Premier col",
            &["gps-randonnee", "simond-makalu-12-auto", "casque-escalade"],
        ),
        (
            "Premier sommet",
            &[
                "sac-rando-20",
                "parapente-montagne",
                "baudrier-club",
                "corde-club",
                "longe-ferrata",
                "mousquetons-vis",
                "assureur-descendeur",
                "corde-escalade-40",
            ],
        ),
        (
            "3 sommets",
            &[
                "sac-alpinisme-35",
                "corde-legere",
                "chaussons-escalade",
                "degaines-6",
                "corde-escalade-60",
            ],
        ),
    ] {
        let mut save = serde_json::to_value(&j).unwrap();
        save["achievements"] = json!(badges
            .iter()
            .cloned()
            .chain([goal.to_owned()])
            .collect::<Vec<_>>());
        j = serde_json::from_value(save).unwrap();
        let shop = p
            .pack
            .catalogue(&p.run, Some(RENCLUSE), true, &j, Some(&badges));
        for id in items {
            let item = shop["shop"]
                .as_array()
                .unwrap()
                .iter()
                .find(|r| r["id"] == *id)
                .unwrap();
            assert_eq!(item["requirement"], goal, "{id}");
            assert_eq!(item["unlocked"], false, "{id}");
            let cmd = json!({"op":"buy","id":id,"slot":"reserve"});
            assert!(p
                .pack
                .perform(
                    &mut p.run,
                    &mut j,
                    Some(&badges),
                    Some(RENCLUSE),
                    true,
                    &cmd
                )
                .is_err());
        }
        badges.insert(goal.to_owned());
        if matches!(goal, "Premier refuge" | "1 km") {
            let count = crate::catalogue::game::products()
                .iter()
                .filter(|item| !item.consumable() && item.unlocked(&j, Some(&badges)))
                .count();
            assert_eq!(count, if goal == "Premier refuge" { 9 } else { 16 });
        }
        for id in items {
            let cmd = json!({"op":"buy","id":id,"slot":"reserve"});
            p.pack
                .perform(
                    &mut p.run,
                    &mut j,
                    Some(&badges),
                    Some(RENCLUSE),
                    true,
                    &cmd,
                )
                .unwrap();
        }
        assert_eq!(j.drops, 0);
    }
}

#[test]
fn outing_proposal_is_free_atomic_and_only_in_a_guarded_hut() {
    let mut p = Player::new();
    for id in [BAG, JACKET, BAR, BAR] {
        p.buy(id);
        p.ok(json!({"op":"move","id":id,"slot":"reserve"}));
    }
    let before = p.drops;
    let plan = p
        .pack
        .proposal(&p.run, &json!({}), &json!({"needG":80}), true, false, false);
    assert_eq!(p.pack.mass_g(), 0);
    let apply = json!({"op":"equip-plan","layout":plan["layout"]});
    assert!(p.at(None, apply.clone()).is_err());
    let mut forged = apply.clone();
    forged["layout"][BAR][1] = json!(3);
    assert!(p.at(Some(RENCLUSE), forged).is_err());
    assert_eq!(p.pack.mass_g(), 0);
    p.ok(apply);
    assert_eq!(p.pack.count(BAR), 2);
    assert_eq!(p.pack.count(JACKET), 1);
    assert_eq!(p.drops, before);
    assert!(p.pack.configs.is_empty());
}

#[test]
fn unlock_feed_respects_alternate_goals_and_items_already_owned() {
    let mut p = Player::new();
    let before = BTreeSet::from(["Premier refuge".to_owned()]);
    let mut after = before.clone();
    after.insert("1 km".into());
    let bag = product(BAG).unwrap().name.as_str();
    assert!(p
        .pack
        .newly_available(&before, &after, false)
        .contains(&bag));
    p.buy(BAG);
    assert!(!p
        .pack
        .newly_available(&before, &after, false)
        .contains(&bag));
    after.insert("Première espèce".into());
    let scope = product("jumelles-8").unwrap().name.as_str();
    assert!(p
        .pack
        .newly_available(&before, &after, false)
        .contains(&scope));
    assert!(!p
        .pack
        .newly_available(&before, &after, true)
        .contains(&scope));
    let mut later = after.clone();
    later.insert("Premier col".into());
    assert!(!p
        .pack
        .newly_available(&after, &later, false)
        .contains(&scope));
    assert!(p
        .pack
        .newly_available(&after, &later, true)
        .contains(&scope));
}

#[test]
fn choose_swap_and_restore_hands_without_duplicating_stock() {
    let mut p = Player::new();
    p.buy(BAG);
    p.buy(FLASK);
    p.buy(BAR);
    let take = |id: &str, side: &str| json!({"op":"move","id":id,"slot":"hand","side":side});
    p.ok(take(FLASK, "right"));
    p.ok(take(BAR, "left"));
    assert_eq!(p.pack.hands(), [Some(BAR), Some(FLASK)]);
    p.at(None, take(FLASK, "left")).unwrap();
    p.wait();
    p.resume();
    assert_eq!(p.pack.hands(), [Some(FLASK), Some(BAR)]);
    assert!(p.at(None, take(FLASK, "other")).is_err());
    p.ok(json!({"op":"buy","id":POLES,"slot":"bag"}));
    assert!(p.at(None, take(POLES, "left")).is_err());
    p.ok(json!({"op":"move","id":FLASK,"slot":"pocket"}));
    p.ok(json!({"op":"move","id":BAR,"slot":"bag"}));
    p.at(None, take(POLES, "left")).unwrap();
    p.wait();
    assert_eq!(p.pack.hands(), [Some(POLES); 2]);
    assert!(p.at(None, take(BAR, "right")).is_err());
    assert!(p.at(None, json!({"op":"eat","id":BAR})).is_err());
    p.ok(json!({"op":"move","id":POLES,"slot":"strap"}));
    p.at(None, take(BAR, "right")).unwrap();
    p.wait();
    assert_eq!(p.pack.hands(), [None, Some(BAR)]);
    assert_eq!(p.pack.count(POLES), 1);
}

#[test]
fn quick_hands_never_fetch_from_reserve() {
    let mut p = Player::new();
    p.ok(json!({"op":"buy","id":FLASK,"slot":"reserve"}));
    assert!(p
        .at(
            None,
            json!({"op":"move","id":FLASK,"slot":"hand","side":"right"})
        )
        .is_err());
    assert_eq!(p.pack.hands(), [None, None]);
    assert_eq!(p.pack.quick_gear()["items"], json!([]));
}

#[test]
fn quick_lamp_exposes_the_matching_spare_and_unrounded_charge_state() {
    let mut p = Player::new();
    p.buy("frontale-sprint");
    let gear = p.pack.quick_gear();
    assert_eq!(gear["items"][0]["spare"], "batterie-sprint");
    assert_eq!(gear["items"][0]["chargeFull"], true);
    p.ok(json!({"op":"light","mode":3}));
    p.pack.tick(&mut p.run);
    let gear = p.pack.quick_gear();
    assert_eq!(gear["items"][0]["chargePct"], 100);
    assert_eq!(gear["items"][0]["chargeFull"], false);
}

#[test]
fn quick_light_equips_a_carried_lamp_and_switches_it_on() {
    let mut p = Player::new();
    p.buy(BAG);
    p.ok(json!({"op":"buy","id":"frontale-compacte","slot":"bag"}));
    p.at(
        None,
        json!({"op":"move","id":"frontale-compacte","slot":"worn","switchOn":true}),
    )
    .unwrap();
    assert_eq!(p.pack.light(), 0);
    p.wait();
    assert_eq!(p.pack.light(), 2);
    p.at(None, json!({"op":"light","mode":0})).unwrap();
    assert_eq!(p.pack.light(), 0);
}

#[test]
fn climbing_kit_uses_carried_models_and_never_grants_party_rope() {
    let mut p = Player::new();
    p.buy("sac-expedition-50");
    for id in [
        "casque-escalade",
        "baudrier-club",
        "longe-ferrata",
        "assureur-descendeur",
        "mousquetons-vis",
        "degaines-6",
        "chaussons-escalade",
        "corde-escalade-40",
    ] {
        p.buy(id);
    }
    assert!(p.pack.climbing_kit(Technique::ViaFerrata, 0).ready);
    assert!(p.pack.climbing_kit(Technique::EquippedRock, 40).ready);
    assert_eq!(
        p.pack.climbing_kit(Technique::Rappel, 41).incompatible,
        ["climbingRope"]
    );
    assert!(!p.pack.has_rope());
    p.buy("corde-escalade-60");
    assert!(p.pack.climbing_kit(Technique::Rappel, 60).ready);
    assert!(!p.pack.climbing_kit(Technique::Rappel, 61).ready);
    p.ok(json!({"op":"move","id":"corde-escalade-60","slot":"reserve"}));
    p.ok(json!({"op":"move","id":"corde-escalade-40","slot":"reserve"}));
    p.buy("corde-30");
    assert!(p.pack.has_rope());
    assert_eq!(
        p.pack.climbing_kit(Technique::Rappel, 10).missing,
        ["climbingRope"]
    );
    p.ok(json!({"op":"move","id":"casque-escalade","slot":"bag"}));
    assert_eq!(
        p.pack.climbing_kit(Technique::ViaFerrata, 0).equip,
        ["helmet"]
    );
    let restored: Pack = serde_json::from_value(json!(p.pack)).unwrap();
    assert_eq!(
        restored.climbing_kit(Technique::ViaFerrata, 0).equip,
        ["helmet"]
    );
    assert!(p
        .at(
            Some(RENCLUSE),
            json!({"op":"move","id":"longe-ferrata","slot":"worn"})
        )
        .is_err());
}

#[test]
fn climbing_ice_requires_steep_models_in_active_slots() {
    let mut p = Player::new();
    for id in [
        "sac-alpinisme-35",
        "casque-escalade",
        "baudrier",
        "petzl-ride-45",
        "simond-makalu-12-auto",
    ] {
        p.buy(id);
    }
    assert_eq!(
        p.pack.climbing_kit(Technique::SteepIce, 0).incompatible,
        ["axe"]
    );
    p.ok(json!({"op":"buy","id":"petzl-summit-evo-52","slot":"bag"}));
    assert_eq!(p.pack.climbing_kit(Technique::SteepIce, 0).equip, ["axe"]);
    p.ok(json!({"op":"move","id":"petzl-ride-45","slot":"bag"}));
    p.ok(json!({"op":"move","id":"petzl-summit-evo-52","slot":"hand"}));
    assert!(p.pack.climbing_kit(Technique::SteepIce, 0).ready);
}

#[test]
fn only_connected_hose_is_hands_free_after_reload() {
    for bag in [BAG, "sac-rando-20"] {
        let mut p = Player::new();
        let hose = "hydrapak-contour-2l";
        for id in [bag, JACKET, BAR, BAR, FLASK, hose] {
            p.buy(id);
        }
        p.ok(json!({"op":"move","id":BAR,"slot":"jacket"}));
        p.ok(json!({"op":"fill"}));
        p.buy(POLES);
        p.resume();
        assert_eq!(p.pack.hands(), [Some(POLES); 2]);
        assert_eq!(p.pack.quick_gear()["snackCapacity"], 2);
        let before = p.pack.stock[hose].water_ml;
        p.at(None, json!({"op":"drink","id":hose})).unwrap();
        assert_eq!(p.pack.stock[hose].water_ml, before - 150);
        for cmd in [
            json!({"op":"drink","id":FLASK}),
            json!({"op":"eat","id":BAR}),
            json!({"op":"fill"}),
        ] {
            assert_eq!(p.at(None, cmd), Err("Libère une main."));
        }
        assert_eq!(p.pack.count(BAR), 2);
        assert_eq!(p.pack.stock[FLASK].water_ml, 500);
        p.ok(json!({"op":"move","id":JACKET,"slot":"bag"}));
        assert_eq!(p.pack.stock[BAR].slot, Slot::Bag);
        assert!(p.at(None, json!({"op":"eat","id":BAR})).is_err());
        assert_eq!(p.pack.hands(), [Some(POLES); 2]);
    }
}

#[test]
fn jacket_pocket_needs_space_and_never_discards_food() {
    let mut p = Player::new();
    p.buy(JACKET);
    p.buy(BAR);
    p.ok(json!({"op":"move","id":BAR,"slot":"jacket"}));
    assert!(p
        .at(
            Some(RENCLUSE),
            json!({"op":"move","id":JACKET,"slot":"reserve"})
        )
        .is_err());
    assert_eq!(p.pack.stock[BAR].slot, Slot::Jacket);
    assert_eq!(p.pack.stock[JACKET].slot, Slot::Worn);
    p.buy(BAR);
    assert!(p
        .at(Some(RENCLUSE), json!({"op":"buy","id":BAR,"slot":"jacket"}))
        .is_err());
    assert_eq!(p.pack.count(BAR), 2);
}

#[test]
fn legacy_rope_pair_can_resume_and_be_stowed() {
    let mut p = Player::new();
    p.buy("sac-rando-20");
    p.ok(json!({"op":"buy","id":"corde-30","slot":"bag"}));
    p.ok(json!({"op":"buy","id":BAR,"slot":"hand"}));
    p.pack.stock.get_mut("corde-30").unwrap().slot = Slot::Hand;
    p.resume();
    assert!(p.pack.hands().contains(&Some(BAR)));
    p.ok(json!({"op":"move","id":"corde-30","slot":"bag"}));
    assert!(p.pack.hands().contains(&None));
}

#[test]
fn rope_uses_both_hands_only_when_held() {
    let mut p = Player::new();
    p.buy("sac-rando-20");
    p.ok(json!({"op":"buy","id":"corde-30","slot":"bag"}));
    assert_eq!(p.pack.hands(), [None; 2]);
    p.ok(json!({"op":"move","id":"corde-30","slot":"hand","side":"left"}));
    p.resume();
    assert_eq!(p.pack.hands(), [Some("corde-30"); 2]);
    assert!(p
        .at(Some(RENCLUSE), json!({"op":"buy","id":BAR,"slot":"hand"}))
        .is_err());
    p.ok(json!({"op":"move","id":"corde-30","slot":"bag"}));
    assert_eq!(p.pack.hands(), [None; 2]);
}

#[test]
fn axe_blocks_only_its_hand_and_a_stowed_bottle_requires_a_free_hand() {
    let mut p = Player::new();
    p.buy(BAG);
    p.buy("petzl-summit-evo-52");
    p.buy(BAR);
    p.ok(json!({"op":"buy","id":FLASK,"slot":"bag"}));
    p.ok(json!({"op":"fill"}));
    assert!(p
        .at(
            None,
            json!({"op":"move","id":BAR,"slot":"hand","side":"right"})
        )
        .is_err());
    p.ok(json!({"op":"move","id":BAR,"slot":"hand","side":"left"}));
    assert!(p.at(None, json!({"op":"drink","id":FLASK})).is_err());
    assert_eq!(p.pack.stock[FLASK].water_ml, 500);
    p.ok(json!({"op":"eat","id":BAR}));
    p.ok(json!({"op":"drink","id":FLASK}));
    assert_eq!(p.pack.hands(), [None, Some("petzl-summit-evo-52")]);
}

#[test]
fn automatic_sip_distinguishes_empty_from_missing_containers() {
    use crate::physio::hydratation::{ERR_EMPTY, ERR_NO_CONTAINER};
    let mut p = Player::new();
    let sip = json!({"op":"drink"});
    assert_eq!(p.at(None, sip.clone()), Err(ERR_NO_CONTAINER));
    p.buy(BAG);
    p.buy(FLASK);
    assert_eq!(p.at(None, sip), Err(ERR_EMPTY));
    assert_eq!(p.pack.busy_s(), 0);
}

#[test]
fn pockets_are_model_specific_and_retrieval_survives_reload() {
    let mut p = Player::new();
    for id in ["sac-rando-20", JACKET, "short-trail", BAR, FLASK] {
        p.buy(id);
    }
    let view = p.pack.snapshot(&p.run, None, false, PackView::Inventory);
    assert_eq!(view["storage"].as_array().unwrap().len(), 3);
    assert!(view["storage"][0]["zones"]
        .as_array()
        .unwrap()
        .iter()
        .any(|z| z["slot"] == "rear" && z["seconds"] == 18));
    let bar = view["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|item| item["id"] == BAR)
        .unwrap();
    let moves = bar["moves"].as_array().unwrap();
    assert!(moves.contains(&json!({"slot":"shortleft","seconds":18})));
    assert!(!moves.iter().any(|m| m["slot"] == "shortback"));
    let put = |slot: &str| json!({"op":"move","id":BAR,"slot":slot});
    assert!(p.at(None, put("shortback")).is_err());
    p.at(None, put("shortleft")).unwrap();
    let taking = p.pack.access_action().unwrap();
    assert_eq!((taking.slot, taking.handling, taking.total), ("bag", 7, 18));
    assert!(!taking.consuming && !taking.stowing);
    assert_eq!(p.pack.busy_s(), 18);
    assert_eq!(p.pack.stock[BAR].slot, Slot::Bag);
    assert!(p.at(None, put("rear")).is_err());
    p.second();
    p.resume();
    p.wait();
    assert_eq!(p.pack.stock[BAR].slot, Slot::ShortLeft);
    p.at(None, put("coatright")).unwrap();
    assert_eq!(p.pack.busy_s(), 0);
    let snack = p.pack.quick_action(&json!({"op":"eat","id":BAR})).unwrap();
    assert!(snack.consuming && snack.slot == "coatright" && snack.total == 0);
    p.at(None, put("rear")).unwrap();
    assert!(p.pack.access_action().unwrap().stowing);
    p.wait();
    p.at(None, json!({"op":"eat","id":BAR})).unwrap();
    assert_eq!(p.pack.busy_s(), 18);
    p.second();
    p.resume();
    let saved = p.pack.access_action().unwrap();
    assert!(saved.consuming && saved.slot == "rear" && saved.id == BAR);
    assert_eq!(p.pack.count(BAR), 1);
    for _ in 0..11 {
        p.second();
    }
    assert_eq!(p.pack.busy_label(&p.run), Some("Remettre le sac"));
    p.wait();
    assert_eq!(p.pack.count(BAR), 0);
    p.mass();
}

#[test]
fn side_pockets_and_both_flask_holders_obey_the_carrier() {
    for (bag, delay) in [
        ("sac-rando-20", 0),
        ("sac-alpinisme-35", 22),
        ("sac-expedition-50", 28),
    ] {
        let mut p = Player::new();
        let other = "hydrapak-softflask-speed-500";
        for id in [bag, FLASK, other] {
            p.buy(id);
        }
        p.ok(json!({"op":"fill"}));
        assert_eq!(p.pack.stock[other].slot, Slot::FlaskRight);
        let sip = json!({"op":"drink","id":other});
        assert_eq!(p.pack.quick_action(&sip).unwrap().slot, "flaskright");
        assert!(p
            .at(None, json!({"op":"move","id":other,"slot":"pocket"}))
            .is_err());
        p.at(None, json!({"op":"move","id":other,"slot":"sideleft"}))
            .unwrap();
        assert_eq!(p.pack.busy_s(), delay);
        p.wait();
        p.at(None, sip).unwrap();
        assert_eq!(
            p.pack.access_action().map(|a| (a.slot, a.total)),
            (delay > 0).then_some(("sideleft", delay))
        );
        assert_eq!(p.pack.busy_s(), delay);
        p.wait();
        assert_eq!(p.pack.stock[other].water_ml, 350);
    }
}

#[test]
fn quick_gear_follows_belt_contents_and_accessible_straps() {
    let mut p = Player::new();
    let belt = "ceinture-trail-2";
    let watch = "montre-gps";
    let powder = "maurten-drink-mix-160";
    for id in [belt, BAR, powder, watch] {
        p.buy(id);
    }
    p.ok(json!({"op":"move","id":watch,"slot":"bag"}));
    let item = |pack: &Pack, id: &str| {
        pack.quick_gear()["items"]
            .as_array()
            .unwrap()
            .iter()
            .find(|i| i["id"] == id)
            .cloned()
            .unwrap_or_default()
    };
    for id in [BAR, powder, watch] {
        assert_eq!(item(&p.pack, id)["quick"], true, "{id}");
    }
    assert_eq!(item(&p.pack, powder)["powder"], true);
    p.ok(json!({"op":"buy","id":BAG,"replace":belt}));
    assert_eq!(item(&p.pack, BAR)["quick"], false);
    assert!(item(&p.pack, watch).is_null());
    p.buy(POLES);
    p.ok(json!({"op":"move","id":POLES,"slot":"strap"}));
    assert_eq!(item(&p.pack, POLES)["quick"], true);
    p.ok(json!({"op":"buy","id":"sac-rando-20","replace":BAG}));
    assert_eq!(item(&p.pack, POLES)["quick"], false);
}

#[test]
fn changing_from_a_belt_to_a_pack_keeps_the_shortcut_immediate() {
    let mut p = Player::new();
    let belt = "ceinture-trail-2";
    for id in [belt, "short-trail", PUREE, PUREE] {
        p.buy(id);
    }
    p.ok(json!({"op":"move","id":PUREE,"fromSlot":"bag","slot":"shortleft"}));
    assert_eq!(p.pack.stock[PUREE].slot, Slot::Bag);
    p.ok(json!({"op":"buy","id":BAG,"replace":belt}));
    assert_eq!(p.pack.stock[PUREE].slot, Slot::ShortLeft);
    // A save from before the belt change was handled can still list the bag first.
    let stack = p.pack.stock.get_mut(PUREE).unwrap();
    stack.slot = Slot::Bag;
    stack.extra = vec![(Slot::ShortLeft, 1)];
    p.resume();
    assert_eq!(p.pack.stock[PUREE].slot, Slot::ShortLeft);
    p.at(None, json!({"op":"eat","id":PUREE})).unwrap();
    assert_eq!(p.pack.busy_s(), 0);
    assert_eq!(p.pack.stock[PUREE].slot, Slot::Bag);
    assert_eq!(p.pack.count(PUREE), 1);
}

#[test]
fn quick_gear_separates_held_pocket_and_buried_portions() {
    let mut p = Player::new();
    for id in [BAG, PUREE, PUREE, PUREE] {
        p.buy(id);
    }
    for slot in ["waist", "hand"] {
        p.ok(json!({"op":"move","id":PUREE,"fromSlot":"bag","slot":slot}));
    }
    let gear = p.pack.quick_gear();
    let item = &gear["items"][0];
    assert_eq!(item["id"], PUREE);
    assert_eq!(item["qty"], 3);
    assert_eq!(
        item["portions"],
        json!([
            {"slot":"hand","qty":1,"quick":false},
            {"slot":"waist","qty":1,"quick":true},
            {"slot":"bag","qty":1,"quick":false}
        ])
    );
}

#[test]
fn reservoir_is_only_hands_free_when_connected_to_a_compatible_pack() {
    let mut p = Player::new();
    let hose = "hydrapak-contour-2l";
    p.buy("ceinture-trail-2");
    p.buy(hose);
    assert_eq!(p.pack.stock[hose].slot, Slot::Bag);
    let connect = json!({"op":"move","id":hose,"slot":"hose"});
    assert!(p.at(None, connect.clone()).is_err());
    p.ok(json!({"op":"buy","id":BAG,"replace":"ceinture-trail-2"}));
    p.at(None, connect).unwrap();
    assert_eq!(p.pack.busy_s(), 12);
    p.wait();
    p.resume();
    assert_eq!(p.pack.stock[hose].slot, Slot::Hose);
    let cue = p
        .pack
        .quick_action(&json!({"op":"drink","id":hose}))
        .unwrap();
    assert_eq!((cue.slot, cue.hand), ("hose", None));
    assert_eq!(p.pack.load().used, 2000);
    assert!(p.pack.quick_gear()["items"]
        .as_array()
        .unwrap()
        .iter()
        .any(|i| i["hose"] == true));
}

#[test]
fn storage_gestures_keep_the_correct_grip_through_the_last_serving() {
    let mut p = Player::new();
    for id in [BAG, FLASK, BAR] {
        p.buy(id);
    }
    p.ok(json!({"op":"fill"}));
    p.ok(json!({"op":"move","id":BAR,"slot":"hand","side":"left"}));
    let drink = json!({"op":"drink"});
    let cue = p.pack.quick_action(&drink).unwrap();
    // The flask is on the left strap but the left hand holds a snack.
    assert_eq!((cue.id, cue.slot, cue.hand), (FLASK, "pocket", Some(1)));
    assert_eq!(cue.gesture, StorageGesture::Drink);
    p.at(None, drink).unwrap();

    let grab = json!({"op":"move","id":FLASK,"slot":"hand","side":"right"});
    let cue = p.pack.quick_action(&grab).unwrap();
    assert_eq!(
        (cue.source, cue.target, cue.hand),
        ("pocket", "hand", Some(1))
    );
    p.at(None, grab).unwrap();
    let sip = p
        .pack
        .quick_action(&json!({"op":"drink","id":FLASK}))
        .unwrap();
    assert_eq!((sip.source, sip.hand), ("hand", Some(1)));
    let eat = json!({"op":"eat","id":BAR});
    let cue = p.pack.quick_action(&eat).unwrap();
    p.at(None, eat).unwrap();
    assert_eq!((cue.id, cue.source, cue.hand), (BAR, "hand", Some(0)));
    assert_eq!(p.pack.count(BAR), 0);
    assert_eq!(p.pack.hands(), [None, Some(FLASK)]);
    assert!(p.pack.quick_action(&json!({"op":"eat","id":BAR})).is_none());

    let put = json!({"op":"move","id":FLASK,"slot":"pocket"});
    let cue = p.pack.quick_action(&put).unwrap();
    p.at(None, put).unwrap();
    assert_eq!(
        (cue.source, cue.target, cue.hand),
        ("hand", "pocket", Some(1))
    );
    assert!(cue.stowing);
    assert_eq!(p.pack.hands(), [None, None]);
}

#[test]
fn storage_gestures_prioritize_the_worn_jacket_over_its_contents() {
    let mut p = Player::new();
    for id in [BAG, JACKET, BAR] {
        p.buy(id);
    }
    p.ok(json!({"op":"move","id":BAR,"slot":"jacket"}));
    p.at(None, json!({"op":"move","id":JACKET,"slot":"bag"}))
        .unwrap();
    p.resume();
    let cue = p.pack.access_action().unwrap();
    assert!(cue.stowing);
    assert_eq!((cue.id, cue.source, cue.target), (JACKET, "worn", "bag"));
    p.wait();
    assert_eq!(p.pack.stock[BAR].slot, Slot::Bag);
}

#[test]
fn storage_gestures_recover_a_timed_move_and_a_mix_after_reload() {
    let mut p = Player::new();
    let powder = "maurten-drink-mix-160";
    for id in [BAG, FLASK, powder] {
        p.buy(id);
    }
    p.ok(json!({"op":"fill"}));
    p.ok(json!({"op":"move","id":FLASK,"slot":"bag"}));
    p.at(
        None,
        json!({"op":"move","id":FLASK,"slot":"hand","side":"right"}),
    )
    .unwrap();
    p.second();
    p.resume();
    let take = p.pack.access_action().unwrap();
    assert_eq!(
        (take.source, take.target, take.hand),
        ("bag", "hand", Some(1))
    );
    p.wait();
    p.at(None, json!({"op":"move","id":FLASK,"slot":"bag"}))
        .unwrap();
    let put = p.pack.access_action().unwrap();
    assert!(put.stowing && put.slot == "bag");
    assert_eq!((put.source, put.target, put.hand), ("hand", "bag", Some(1)));
    p.wait();
    let mut implicit = p
        .pack
        .quick_action(&json!({"op":"eat","id":powder}))
        .unwrap();
    p.pack.resolve_mix(&mut implicit, &p.run);
    assert_eq!(
        (implicit.gesture, implicit.target),
        (StorageGesture::Mix, FLASK)
    );
    p.at(None, json!({"op":"eat","id":powder,"bottle":FLASK}))
        .unwrap();
    p.second();
    p.resume();
    let mix = p.pack.access_action().unwrap();
    assert_eq!(
        (mix.id, mix.target, mix.gesture),
        (powder, FLASK, StorageGesture::Mix)
    );
    assert!(!mix.consuming);
    p.wait();
    assert_eq!(p.pack.count(powder), 0);
    assert_eq!(p.pack.stock[FLASK].water_ml, 500);
}

#[test]
fn storage_gestures_resolve_the_worn_device_spare_and_remedy_without_writing_state() {
    use StorageGesture::*;
    let mut p = Player::new();
    for id in [
        BAG,
        FLASK,
        "frontale-compacte",
        "piles-aaa",
        "gps-randonnee",
        "jumelles-4",
        "pansement",
    ] {
        p.buy(id);
    }
    let before = json!(p.pack);
    for (op, gesture, expected) in [
        ("gps", Gps, "gps-randonnee"),
        ("sight", Sight, "jumelles-4"),
        ("light", Light, "frontale-compacte"),
        ("battery", Battery, "piles-aaa"),
        ("fill", Fill, FLASK),
    ] {
        let cue = p.pack.quick_action(&json!({"op":op})).unwrap();
        assert_eq!((cue.gesture, cue.id), (gesture, expected));
        assert!(!cue.consuming);
    }
    assert_eq!(before, json!(p.pack));
    let original = p.pack.clone();
    assert!(original.care_action(&p.pack).is_none());
    p.pack.consume(&mut p.run, "pansement").unwrap();
    let cue = original.care_action(&p.pack).unwrap();
    assert_eq!((cue.gesture, cue.id), (Care, "pansement"));
}

#[test]
fn hands_share_rules_across_inventory_field_and_technical_passages() {
    use HandContext::*;
    let mut p = Player::new();
    for id in [
        BAG,
        JACKET,
        BAR,
        FLASK,
        "hydrapak-contour-2l",
        "petzl-summit-evo-52",
    ] {
        p.buy(id);
    }
    p.ok(json!({"op":"move","id":BAR,"slot":"jacket"}));
    assert_eq!(p.pack.hands().iter().flatten().count(), 1);
    let check = |op, id, context| p.pack.hand_check(&json!({"op":op,"id":id}), context);
    for op in ["sight", "pitch", "cook", "blanket", "battery"] {
        assert_eq!(check(op, "", Walking), Err("Libère tes deux mains."));
    }
    for id in ["pansement", "trousse", "couverture"] {
        assert!(check("care", id, Walking).is_err());
    }
    for id in ["creme", "electrolytes"] {
        assert!(check("care", id, Walking).is_ok());
    }
    for op in ["light", "gps", "fill"] {
        assert!(check(op, "", Walking).is_ok());
    }
    for context in [Cable, Ice, Support, Optics, Rope] {
        let mut quick = p.pack.quick_gear();
        p.pack.describe_hands(&mut quick, context);
        assert!(quick["handActivity"].is_string());
        assert!(quick["handErrors"]["fill"].is_string());
        assert!(check("drink", "hydrapak-contour-2l", context).is_ok());
        assert!(check("eat", BAR, context).is_err());
        assert!(check("drink", FLASK, context).is_err());
        assert!(check("move", BAR, context).is_err());
    }
    assert!(p.pack.climb_hands_ready(Technique::SteepIce));
    assert!(!p.pack.climb_hands_ready(Technique::EquippedRock));
    p.ok(json!({"op":"move","id":BAR,"slot":"hand","side":"left"}));
    assert!(!p.pack.climb_hands_ready(Technique::ViaFerrata));
    assert!(!p.pack.climb_hands_ready(Technique::SteepIce));
    for (op, count) in [("sight", 2), ("light", 1)] {
        let moves = p
            .pack
            .hand_plan(&p.run, &json!({"op":op}), Walking)
            .unwrap();
        assert_eq!(moves.len(), count);
        if count == 2 {
            assert_ne!(moves[0]["id"], moves[1]["id"]);
        }
    }
    assert!(p
        .pack
        .hand_check(&json!({"op":"eat","id":BAR}), Walking)
        .is_ok());
    let held = p.pack.hands();
    p.ok(json!({"op":"fill"}));
    assert_eq!(p.pack.hands(), held);
}

#[test]
fn hand_plan_previews_then_replays_real_moves() {
    use HandContext::*;
    let mut p = Player::new();
    for id in [BAG, JACKET, BAR, POLES] {
        p.buy(id);
    }
    p.ok(json!({"op":"move","id":BAR,"slot":"jacket"}));
    if !p.pack.hands().contains(&Some(POLES)) {
        p.ok(json!({"op":"move","id":POLES,"slot":"hand"}));
    }
    let eat = json!({"op":"eat","id":BAR});
    assert!(p.pack.hand_plan(&p.run, &eat, Cable).is_none());
    let plan = p.pack.hand_plan(&p.run, &eat, Walking).unwrap();
    assert_eq!(plan.len(), 1);
    assert_eq!(p.pack.hands(), [Some(POLES); 2]);
    assert!(p.at(None, eat.clone()).is_err());
    p.at(None, json!({"op":"move","id":POLES,"slot":plan[0]["slot"]}))
        .unwrap();
    assert_eq!(plan[0]["seconds"], p.pack.busy_s());
    p.wait();
    assert!(p.pack.hand_plan(&p.run, &eat, Walking).is_none());
    p.at(None, eat).unwrap();
}

#[test]
fn paraglider_requires_pack_space_a_worn_helmet_and_free_hands() {
    let mut p = Player::new();
    let wing = "parapente-montagne";
    let item = product(wing).unwrap();
    assert_eq!(item.price(), 0);
    assert_eq!((item.g, item.ml), (3800, 16_000));
    p.buy(BAG);
    p.buy(wing);
    assert_eq!(p.pack.count(wing), 0);
    let take = json!({"op":"move","id":wing,"slot":"bag"});
    assert!(p.at(Some(RENCLUSE), take.clone()).is_err());
    p.ok(json!({"op":"buy","id":"sac-rando-20","replace":BAG}));
    p.buy("casque-escalade");
    assert!(p.pack.paraglider_ready().is_err());
    p.ok(take);
    p.resume();
    assert_eq!(p.pack.paraglider_ready(), Ok(()));
    p.ok(json!({"op":"move","id":"casque-escalade","slot":"bag"}));
    assert!(p.pack.paraglider_ready().is_err());
    p.ok(json!({"op":"move","id":"casque-escalade","slot":"worn"}));
    p.ok(json!({"op":"buy","id":FLASK,"slot":"hand"}));
    assert!(p.pack.paraglider_ready().is_err());
    p.at(None, json!({"op":"move","id":FLASK,"slot":"bag"}))
        .unwrap();
    assert_eq!(p.pack.paraglider_ready(), Err(BUSY));
    p.wait();
    assert_eq!(p.pack.paraglider_ready(), Ok(()));
}

#[test]
fn alpine_accessories_use_pack_space_only_when_carried() {
    for id in [
        "broches-glace",
        "sonde-neige",
        "kit-mouflage",
        "parapente-montagne",
        "raquettes-neige",
        "guetres-neige",
    ] {
        let mut p = Player::new();
        p.buy("sac-rando-20");
        p.buy(id);
        p.resume();
        let item = product(id).unwrap();
        assert_eq!(p.pack.mass_g(), 650 + item.g);
        assert_eq!(p.pack.load().used, item.ml);
        assert_eq!(p.pack.count(id), 1);
        p.ok(json!({"op":"move","id":id,"slot":"reserve"}));
        assert_eq!(p.pack.count(id), 0);
        assert_eq!(p.pack.mass_g(), 650);
    }
}

#[test]
fn split_fruit_puree_between_pockets_and_eat_quick_portions_first() {
    let mut p = Player::new();
    for id in [BAG, "short-trail", PUREE, PUREE, PUREE] {
        p.buy(id);
    }
    let transfer = |from: &str, to: &str| json!({"op":"move","id":PUREE,"fromSlot":from,"slot":to});
    let mass = p.pack.mass_g();
    for to in ["pocket", "flaskright"] {
        assert!(p.at(None, transfer("bag", to)).is_err());
    }
    p.at(None, transfer("bag", "waist")).unwrap();
    assert_eq!(p.pack.busy_s(), 12);
    p.resume();
    p.wait();
    assert!(p.at(None, transfer("bag", "waist")).is_err());
    p.at(None, transfer("bag", "shortleft")).unwrap();
    let cue = p.pack.access_action().unwrap();
    assert_eq!(
        (cue.slot, cue.source, cue.target),
        ("bag", "bag", "shortleft")
    );
    assert_eq!(p.pack.busy_s(), 12);
    p.wait();
    assert_eq!(p.pack.mass_g(), mass);
    assert_eq!(p.pack.load().used, 240);
    p.ok(json!({"op":"save","name":"purées"}));
    p.ok(transfer("shortleft", "bag"));
    p.ok(transfer("waist", "bag"));
    assert!(p.pack.stock[PUREE].extra.is_empty());
    p.ok(json!({"op":"load","name":"purées"}));
    p.resume();
    let view = p.pack.snapshot(&p.run, None, false, PackView::Inventory);
    let row = view["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["id"] == PUREE)
        .unwrap();
    assert_eq!(row["portions"].as_array().unwrap().len(), 3);
    for left in [2, 1] {
        p.at(None, json!({"op":"eat","id":PUREE})).unwrap();
        assert_eq!(p.pack.busy_s(), 0);
        assert_eq!(p.pack.count(PUREE), left);
    }
    assert_eq!(p.pack.stock[PUREE].slot, Slot::Bag);
}

#[test]
fn take_one_puree_in_the_chosen_hand_and_eat_it_first() {
    let mut p = Player::new();
    for id in [BAG, PUREE, PUREE, PUREE] {
        p.buy(id);
    }
    let mass = p.pack.mass_g();
    let view = p.pack.snapshot(&p.run, None, false, PackView::Inventory);
    let row = view["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["id"] == PUREE)
        .unwrap();
    let take = row["moves"]
        .as_array()
        .unwrap()
        .iter()
        .find(|m| m["slot"] == "hand")
        .unwrap();
    assert_eq!(take, &json!({"slot":"hand","seconds":12}));
    let grab = |side: &str| json!({"op":"move","id":PUREE,"slot":"hand","side":side});
    p.at(None, grab("right")).unwrap();
    assert_eq!(p.pack.busy_s(), 12);
    assert_eq!(p.pack.hands(), [None; 2]);
    p.resume();
    assert_eq!(p.pack.access_action().unwrap().hand, Some(1));
    p.wait();
    p.resume();
    assert_eq!(p.pack.mass_g(), mass);
    assert_eq!(p.pack.load().used, 240);
    assert_eq!(p.pack.load().hands, 1);
    assert_eq!(p.pack.hands(), [None, Some(PUREE)]);
    p.at(None, grab("left")).unwrap();
    assert_eq!(p.pack.hands(), [Some(PUREE), None]);
    p.at(None, json!({"op":"eat","id":PUREE})).unwrap();
    assert_eq!(p.pack.busy_s(), 0);
    assert_eq!(p.pack.hands(), [None; 2]);
    assert_eq!(p.pack.count(PUREE), 2);
    assert_eq!(p.pack.stock[PUREE].slot, Slot::Bag);
    assert_eq!(p.pack.load().used, 240);
}

#[test]
fn taking_a_second_puree_keeps_the_first_in_its_hand_during_access() {
    let mut p = Player::new();
    for id in [BAG, PUREE, PUREE] {
        p.buy(id);
    }
    let grab =
        |side: &str| json!({"op":"move","id":PUREE,"fromSlot":"bag","slot":"hand","side":side});
    p.ok(grab("right"));
    assert_eq!(p.pack.hands(), [None, Some(PUREE)]);
    p.at(None, grab("left")).unwrap();
    p.resume();
    assert_eq!(p.pack.hands(), [None, Some(PUREE)]);
    assert_eq!(p.pack.access_action().unwrap().hand, Some(0));
    p.wait();
    assert_eq!(p.pack.hands(), [Some(PUREE); 2]);
    p.ok(json!({"op":"move","id":PUREE,"slot":"bag"}));
    assert_eq!(p.pack.hands(), [None, Some(PUREE)]);
    assert_eq!(p.pack.load().used, 120);
}

#[test]
fn stowing_one_of_two_identical_servings_frees_the_dragged_hand() {
    for (side, index, slot) in [
        ("left", 0, "waist"),
        ("right", 1, "waist"),
        ("right", 1, "bag"),
    ] {
        let mut p = Player::new();
        for id in [BAG, PUREE, PUREE, PUREE] {
            p.buy(id);
        }
        let mass = p.pack.mass_g();
        for hand in ["left", "right"] {
            p.ok(json!({"op":"move","id":PUREE,"fromSlot":"bag","slot":"hand","side":hand}));
        }
        let stow = json!({"op":"move","id":PUREE,"fromSlot":"hand","side":side,"slot":slot});
        assert_eq!(p.pack.quick_action(&stow).unwrap().hand, Some(index));
        p.at(None, stow.clone()).unwrap();
        p.resume();
        if slot == "bag" {
            assert_eq!(p.pack.hands(), [Some(PUREE); 2]);
            assert_eq!(p.pack.access_action().unwrap().hand, Some(index));
            p.wait();
        }
        assert_eq!(p.pack.busy_s(), 0);
        let mut expected = [Some(PUREE); 2];
        expected[index] = None;
        assert_eq!(p.pack.hands(), expected);
        assert_eq!(p.pack.mass_g(), mass);
        assert_eq!(p.pack.count(PUREE), 3);
        let before = p.pack.layout();
        let mut wrong_hand = stow;
        wrong_hand["slot"] = json!("bag");
        assert!(p.at(None, wrong_hand).is_err());
        assert_eq!(p.pack.layout(), before);
        assert_eq!(p.pack.hands(), expected);
        let remaining = if index == 0 { "right" } else { "left" };
        p.at(
            None,
            json!({"op":"move","id":PUREE,"fromSlot":"hand","side":remaining,"slot":"bag"}),
        )
        .unwrap();
        p.resume();
        assert_eq!(p.pack.hands(), expected);
        assert_eq!(p.pack.access_action().unwrap().hand, Some(1 - index));
        p.wait();
        assert_eq!(p.pack.hands(), [None; 2]);
    }
}

#[test]
fn hand_transfers_preserve_other_pockets_and_respect_occupied_hands() {
    let mut p = Player::new();
    for id in [BAG, FLASK, PUREE, PUREE, PUREE] {
        p.buy(id);
    }
    p.ok(json!({"op":"move","id":PUREE,"fromSlot":"bag","slot":"waist"}));
    p.ok(json!({"op":"move","id":FLASK,"slot":"hand","side":"left"}));
    let grab =
        |side: &str| json!({"op":"move","id":PUREE,"fromSlot":"bag","slot":"hand","side":side});
    let before = p.pack.layout();
    assert!(p.at(None, grab("left")).is_err());
    assert_eq!(p.pack.layout(), before);
    p.at(None, grab("right")).unwrap();
    assert_eq!(p.pack.busy_s(), 12);
    p.wait();
    assert_eq!(p.pack.hands(), [Some(FLASK), Some(PUREE)]);
    assert_eq!(p.pack.load().hands, 2);
    assert_eq!(p.pack.load().used, 240);
    assert!(p.at(None, grab("right")).is_err());
    p.at(None, json!({"op":"move","id":PUREE,"slot":"bag"}))
        .unwrap();
    p.wait();
    assert_eq!(p.pack.layout(), before);
    p.at(
        None,
        json!({"op":"move","id":PUREE,"slot":"hand","side":"right"}),
    )
    .unwrap();
    assert_eq!(p.pack.busy_s(), 0);
    p.at(None, json!({"op":"eat","id":PUREE})).unwrap();
    assert_eq!(p.pack.hands(), [Some(FLASK), None]);
    assert_eq!(p.pack.stock[PUREE].slot, Slot::Bag);
}
