//! Native benchmark of the Aventure inventory payload, excluding the rest of the UI.
use pyren3d_terrain::{
    aventure::{
        pack::{Pack, PackView},
        start, Journey,
    },
    aventure_atlas::{FIRST_HUT, RENCLUSE},
    sortie::sim::SimWeather,
};
use serde_json::{json, Value};
use std::{hint::black_box, time::Instant};

fn measure(label: &str, build: impl Fn() -> Value) {
    let payload = || serde_json::to_vec(&build()).unwrap();
    for _ in 0..5 {
        black_box(payload());
    }
    let mut samples = [0; 31];
    for sample in &mut samples {
        let start = Instant::now();
        black_box(payload());
        *sample = start.elapsed().as_micros();
    }
    samples.sort_unstable();
    println!(
        "{label}: {} B, median {} us",
        payload().len(),
        samples[samples.len() / 2]
    );
}

fn main() {
    let mut run = start([0., 0., 1380.], 1_798_675_200., SimWeather::None);
    let mut journey = Journey::new_adventure();
    let mut pack = Pack::default();
    journey.enter_hut(&mut run, &mut pack, FIRST_HUT).unwrap();
    let hut = Some(FIRST_HUT);
    for loaded in [false, true] {
        if loaded {
            // Fixed fixture independent of the player's progress.
            let mut credit = 10000;
            for id in [
                "jumelles-4",
                "short-thermique",
                "pansement",
                "jumelles-8",
                "tarp-rando",
                "matelas-mousse",
                "duvet-ete",
                "rechaud-trek",
                "briquet",
                "short-double",
                "gps-randonnee",
                "corde-club",
            ] {
                pack.apply(
                    &mut run,
                    &mut credit,
                    hut,
                    false,
                    &json!({"op":"buy","id":id}),
                )
                .unwrap_or_else(|e| panic!("{id}: {e}"));
            }
        }
        println!(
            "{} references",
            pack.view(&run, None, false)["items"]
                .as_array()
                .unwrap()
                .len()
        );
        measure("inventory", || {
            pack.snapshot(&run, hut, true, PackView::Inventory)
        });
        measure("kitchen", || {
            pack.snapshot(&run, hut, true, PackView::Kitchen)
        });
        measure("summary", || {
            pack.snapshot(&run, hut, true, PackView::Summary)
        });
        measure("shop", || pack.catalogue(&run, hut, true, &journey, None));
        measure("remote", || {
            pack.catalogue(&run, Some(RENCLUSE), false, &journey, None)
        });
    }
}
