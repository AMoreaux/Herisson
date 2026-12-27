//! Local snapshots for scripts/bench-adventure-mobile.cjs, without account data.
use pyren3d_terrain::{
    aventure::{
        climbing::{Choice, Trial},
        pack::{Pack, PackView, Technique},
        start, Journey,
    },
    aventure_atlas::FIRST_HUT,
    sortie::sim::SimWeather,
};
use serde_json::json;

fn stacked_food() -> serde_json::Value {
    let mut run = start([0., 0., 1380.], 1_798_675_200., SimWeather::None);
    let mut pack = Pack::default();
    let mut drops = 50_000;
    let puree = "baouw-puree-energetique-mangue-passion-gingembre";
    for id in ["salomon-adv-skin-5", puree, puree, puree] {
        pack.apply(
            &mut run,
            &mut drops,
            Some(FIRST_HUT),
            false,
            &json!({"op":"buy","id":id}),
        )
        .unwrap();
    }
    let before = pack.snapshot(&run, None, false, PackView::Inventory);
    let take = json!({"op":"move","id":puree,"fromSlot":"bag","slot":"hand","side":"right"});
    pack.apply(&mut run, &mut drops, None, false, &take)
        .unwrap();
    for _ in 0..pack.busy_s() {
        pack.tick(&mut run);
    }
    let after = pack.snapshot(&run, None, false, PackView::Inventory);
    json!({"pack":before,"take":take,"after":after})
}

fn main() {
    let mut run = start([0., 0., 1380.], 1_798_675_200., SimWeather::None);
    let mut journey = Journey::new_adventure();
    let mut pack = Pack::default();
    journey.enter_hut(&mut run, &mut pack, FIRST_HUT).unwrap();
    let hut = Some(FIRST_HUT);
    let mut trial_pack = Pack::default();
    let mut trial_run = start([0., 0., 1380.], 1_798_675_200., SimWeather::None);
    let mut drops = 50_000;
    for id in [
        "sac-expedition-50",
        "casque-escalade",
        "baudrier-club",
        "longe-ferrata",
    ] {
        trial_pack
            .apply(
                &mut trial_run,
                &mut drops,
                Some("refuge:way/220270171"),
                false,
                &json!({"op":"buy","id":id}),
            )
            .unwrap();
    }
    let mut trial = Trial::new(&trial_run, &trial_pack, &journey, Technique::ViaFerrata).unwrap();
    let initial = trial.view().unwrap();
    let up = trial.play(trial_run.clock_s, Choice::Climb).unwrap();
    let down = trial
        .play(trial_run.clock_s + 60, Choice::Downclimb)
        .unwrap();
    println!(
        "{}",
        json!({
            "routes": Journey::rock_routes(),
            "climbing": {"inventory":trial_pack.snapshot(&trial_run,hut,true,PackView::Inventory),
              "initial":initial,"up":up,"down":down},
            "pack": pack.snapshot(&run, hut, true, PackView::Inventory),
            "stackedFood": stacked_food(),
            "shop": pack.catalogue(&run, hut, true, &journey, None),
        })
    );
}
