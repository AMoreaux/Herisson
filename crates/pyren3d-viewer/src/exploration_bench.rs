//! Deterministic work limits run in CI. Timings are for local comparisons
//! with the same build and machine and never decide whether a test passes.
use std::cell::Cell;
use std::time::Instant;

use pyren3d_terrain::{
    discover::{Graph, WayInput},
    physio::{model::Surface, params::Params},
    trail_mode::{
        exploration::{Exploration, Progress, WalkFrame},
        gps::{profile, Ascent},
        movement::{Following, FreeStats},
        snap::Snapper,
        speed::{FreeRunner, RunKeys, Terrain, WalkPath},
    },
    Difficulty,
};

use crate::gps_ribbon::GpsRibbon;

#[derive(Default)]
struct Flat {
    reads: Cell<usize>,
}

impl Terrain for Flat {
    fn height(&self, _: f64, _: f64) -> Option<f32> {
        self.reads.set(self.reads.get() + 1);
        Some(2000.)
    }
    fn in_bounds(&self, _: f64, _: f64) -> bool {
        true
    }
    fn in_water(&self, _: f64, _: f64) -> bool {
        false
    }
    fn in_glacier(&self, _: f64, _: f64) -> bool {
        false
    }
}

fn route() -> Vec<[f64; 2]> {
    (0..=5000).map(|i| [0., 2. * i as f64]).collect()
}

#[test]
fn dense_route_and_forecast_do_linear_terrain_work() {
    let terrain = Flat::default();
    let line = route();
    let ways = line
        .windows(501)
        .step_by(500)
        .enumerate()
        .map(|(way, points)| WayInput {
            way,
            points,
            difficulty: Difficulty::T1,
        })
        .collect::<Vec<_>>();
    let params = Params::v1();
    let t = Instant::now();
    let graph = Graph::build(
        &ways,
        |x, y| terrain.height(x, y).map(f64::from),
        |_, _| Surface::Normal,
        params,
    );
    let build = t.elapsed();
    let graph_reads = terrain.reads.replace(0);
    // One elevation sample per 25 m plus the two endpoints of each way.
    assert!(
        graph_reads <= 400 + 2 * ways.len(),
        "{graph_reads} graph samples"
    );
    let t = Instant::now();
    let path = graph.discovery_path([0., 0.], [0., 10000.], 50.).unwrap();
    let search = t.elapsed();
    assert!(path == line, "the route must preserve the dense way");
    let t = Instant::now();
    let forecast = profile(&path, &terrain, Ascent::Start);
    let estimate = t.elapsed();
    assert_eq!(forecast.len(), 10001);
    assert_eq!(forecast.last().unwrap()[0], 10000.);
    // Two slope probes and one altitude per metre, plus the origin.
    assert!(terrain.reads.get() <= 30001);
    eprintln!("10 km, 10 ways: graph {build:?}, route {search:?}, forecast {estimate:?}");
}

#[test]
fn walk_and_ribbon_scale_with_progress_not_route_length() {
    let line = route();
    let mut reference = None;
    for (fps, rate) in [(60, 1), (30, 50), (60, 50), (120, 50)] {
        let terrain = Flat::default();
        let mut frame = WalkFrame {
            runner: &mut FreeRunner::new(0., 0., 0.),
            walk: &mut WalkPath::default(),
            stats: &mut FreeStats::default(),
            paths: Following {
                snapper: &mut Snapper::default(),
                index: None,
                visible: true,
            },
        };
        frame.walk.start(frame.runner, line.clone());
        let mut ribbon = GpsRibbon::new(&line, 10000., |x, y| terrain.height(x, y).map(|h| (h, 0)));
        assert_eq!(terrain.reads.replace(0), line.len());
        let mut clock = Exploration::default();
        let mut drawn = ribbon.segments.clone();
        let mut last_write = 10000.;
        let mut writes = 0;
        let mut slots = 0;
        let dt = rate as f64 / fps as f64;
        let frames = 100 * fps / rate;
        let t = Instant::now();
        for _ in 0..frames {
            let state = frame.advance(&clock, RunKeys::default(), dt, &terrain, |_| unreachable!());
            assert_eq!(state, Progress::Active);
            let left = frame.walk.remaining(frame.runner).unwrap();
            if let Some(span) = ribbon.advance(left) {
                writes += 1;
                slots += span.len();
                last_write = left;
                drawn[span.clone()].copy_from_slice(&ribbon.segments[span]);
            } else {
                assert!((last_write - left).abs() < 2.);
            }
        }
        let elapsed = t.elapsed();
        let distance = frame.stats.distance;
        let reads = terrain.reads.get();
        eprintln!("x{rate} {fps} fps, {frames} frames in {elapsed:?}: {reads} height reads, {writes} writes, {slots} segments");
        assert!((frame.stats.time - 100.).abs() < 1e-7);
        assert!(distance > 270. && distance < 290.);
        assert!((distance - reference.unwrap_or(distance)).abs() < 1e-7);
        reference = Some(distance);
        // Four samples per normal substep plus probes when crossing a bend.
        let steps = frames * (dt * 10.).ceil() as usize;
        let legs = (distance / 2.).ceil() as usize;
        assert!(reads <= 4 * (steps + legs) + 1);
        // One write per 2 m bucket at most. Each spans the crossed legs
        // and the two slots adjacent to the moving split.
        assert!((1..=legs).contains(&writes));
        assert!(slots <= legs + 2 * writes);
        // A frame can end inside the same 2 m bucket as the last upload.
        let expected = GpsRibbon::new(&line, last_write, |_, _| Some((2000., 0)));
        assert!(
            drawn == expected.segments,
            "partial writes left stale segments"
        );
        // A paused trip keeps its course without resampling terrain or
        // uploading segments, even when the caller keeps delivering frames.
        clock.paused = true;
        for _ in 0..120 {
            assert_eq!(
                frame.advance(&clock, RunKeys::default(), dt, &terrain, |_| unreachable!()),
                Progress::Paused
            );
            assert!(ribbon
                .advance(frame.walk.remaining(frame.runner).unwrap())
                .is_none());
        }
        assert_eq!(frame.stats.distance, distance);
        assert_eq!(terrain.reads.get(), reads);
    }
}
