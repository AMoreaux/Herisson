//! Local snapshots for scripts/bench-adventure-mobile.cjs, without account data.
use pyren3d_terrain::{
    aventure::{
        pack::{Pack, PackView},
        start, Journey,
    },
    aventure_atlas::FIRST_HUT,
    sortie::sim::SimWeather,
};
use serde_json::json;

fn main() {
    let mut run = start([0., 0., 1380.], 1_798_675_200., SimWeather::None);
    let mut journey = Journey::new_adventure();
    let mut pack = Pack::default();
    journey.enter_hut(&mut run, &mut pack, FIRST_HUT).unwrap();
    let hut = Some(FIRST_HUT);
    println!(
        "{}",
        json!({
            "pack": pack.snapshot(&run, hut, true, PackView::Inventory),
            "shop": pack.catalogue(&run, hut, true, &journey, None),
        })
    );
}
