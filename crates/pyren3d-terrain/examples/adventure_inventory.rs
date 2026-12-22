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
use std::{
    hint::black_box,
    time::{Duration, Instant},
};

fn measure(label: &str, max_bytes: usize, build: impl Fn() -> Value) -> Duration {
    let payload = || serde_json::to_vec(&build()).unwrap();
    for _ in 0..5 {
        black_box(payload());
    }
    let mut samples = [Duration::ZERO; 31];
    for sample in &mut samples {
        let start = Instant::now();
        black_box(payload());
        *sample = start.elapsed();
    }
    samples.sort_unstable();
    let bytes = payload().len();
    let median = samples[samples.len() / 2];
    println!("{label}: {bytes} B, median {} us", median.as_micros());
    assert!(
        bytes <= max_bytes,
        "{label}: {bytes} B exceeds {max_bytes} B"
    );
    median
}

fn main() {
    let check = std::env::args().any(|arg| arg == "--check");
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
        let count = pack.view(&run, None, false)["items"]
            .as_array()
            .unwrap()
            .len();
        println!("{count} references");
        if check {
            assert_eq!(count, if loaded { 20 } else { 8 });
        }
        let budget = |starter, extended| {
            if !check {
                usize::MAX
            } else if loaded {
                extended
            } else {
                starter
            }
        };
        let inventory = measure("inventory", budget(6500, 15000), || {
            pack.snapshot(&run, hut, true, PackView::Inventory)
        });
        let kitchen = measure("kitchen", budget(6000, 11000), || {
            pack.snapshot(&run, hut, true, PackView::Kitchen)
        });
        let summary = measure("summary", budget(4500, 9500), || {
            pack.snapshot(&run, hut, true, PackView::Summary)
        });
        let shop = measure("shop", budget(75000, 80000), || {
            pack.catalogue(&run, hut, true, &journey, None)
        });
        let remote = measure("remote", budget(75000, 80000), || {
            pack.catalogue(&run, Some(RENCLUSE), false, &journey, None)
        });
        if check {
            // Compare on this runner. Millisecond limits would depend on its CPU.
            let full = measure("local reference", usize::MAX, || pack.view(&run, hut, true));
            for (name, median) in [
                ("summary", summary),
                ("kitchen", kitchen),
                ("inventory", inventory),
            ] {
                assert!(
                    median * 2 < full,
                    "{name} {median:?} too close to full view {full:?}"
                );
            }
            assert!(
                remote * 2 < shop * 3,
                "remote {remote:?} too slow vs shop {shop:?}"
            );
        }
    }
}
