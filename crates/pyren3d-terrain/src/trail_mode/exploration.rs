//! Contemplatif has two separate stops. Hiding the world stops its clock,
//! while a GPS pause lasts until the player resumes or replaces the trip.

use super::gps::Ascent;
use super::movement::{Following, FreeStats};
use super::speed::{free_step, FreeRunner, RunKeys, Terrain, WalkPath};

#[derive(Default)]
pub struct Exploration {
    pub paused: bool,
    suspended: bool,
}

impl Exploration {
    pub fn suspend(&mut self, navigating: bool) {
        self.paused = navigating;
        self.suspended = true;
    }

    pub fn skip_frame(&mut self, hidden: bool) -> bool {
        // The first visible frame's delta can span the whole interruption.
        hidden || std::mem::take(&mut self.suspended)
    }
}

/// Only the local walker and its path can be changed by Contemplatif.
/// Camera state, saved adventures and physiology stay outside this step.
pub struct WalkFrame<'a> {
    pub runner: &'a mut FreeRunner,
    pub walk: &'a mut WalkPath,
    pub stats: &'a mut FreeStats,
    pub paths: Following<'a>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Progress {
    Paused,
    Active,
    /// Reached the destination or stopped at an obstacle or map edge.
    RouteEnded,
}

impl WalkFrame<'_> {
    pub fn advance(
        &mut self,
        clock: &Exploration,
        keys: RunKeys,
        elapsed: f64,
        world: &impl Terrain,
        shore: impl FnMut(bool),
    ) -> Progress {
        let navigating = self.runner.target.is_some();
        if clock.paused && navigating {
            self.runner.speed = 0.;
            return Progress::Paused;
        }
        self.move_for(keys, elapsed, world, shore);
        if navigating && self.runner.target.is_none() {
            Progress::RouteEnded
        } else {
            Progress::Active
        }
    }

    /// Elapsed time is already scaled. Sample bends, water and ascent at
    /// most 100 ms apart even when running at the highest multiplier.
    fn move_for(
        &mut self,
        keys: RunKeys,
        elapsed: f64,
        world: &impl Terrain,
        mut shore: impl FnMut(bool),
    ) {
        let moving = keys.axes() != (0., 0.) || self.runner.target.is_some();
        let stats = &mut *self.stats;
        let free = &mut *self.runner;
        if moving && matches!(stats.climb, Ascent::Start) && !free.swimming {
            stats
                .climb
                .push(world.height(free.x, free.y).map(f64::from));
        }
        let steps = if moving {
            (elapsed * 10.).ceil().max(1.) as usize
        } else {
            1
        };
        let dt = elapsed / steps as f64;
        let mut gps_block = None;
        for _ in 0..steps {
            [free.x, free.y] = world.outside_walls([free.x, free.y]);
            let was_swimming = free.swimming;
            let guide = self
                .paths
                .guide(free, world.in_water(free.x, free.y), keys, dt);
            let step = if free.target.is_some() {
                let distance = self.walk.advance(free, keys, dt, world);
                gps_block = free.blocked;
                distance
            } else {
                free_step(
                    free,
                    keys,
                    free.course_deg,
                    guide.map(|g| (g.tangent_deg, [0.; 2])),
                    dt,
                    world,
                )
            };
            let changed = was_swimming != free.swimming;
            self.paths.finish(free, keys, guide, step, changed);
            if changed {
                stats.low = None;
                shore(free.swimming);
            }
            // Standing still advances the clock, never the climb. An accepted
            // step has passed the coverage check on this same terrain.
            if step == 0. {
                stats.time += dt;
                continue;
            }
            let height = world.height(free.x, free.y).map(f64::from);
            stats.ascent += stats.climb.push(if free.swimming { None } else { height });
            stats.record(step, height, dt);
        }
        // Idle steps after a GPS stop refresh the surface and clear blocked.
        // Keep the reason until the viewer reads this frame.
        free.blocked = free.blocked.or(gps_block);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::trail_mode::snap::{SnapIndex, SnapStatus, Snapper};
    use crate::trail_mode::speed::{tests::Plane, Blocked};

    #[test]
    fn accelerated_gps_crosses_bends_and_both_shores_in_one_frame() {
        let mut frame = WalkFrame {
            runner: &mut FreeRunner::new(99., 0., 0.),
            walk: &mut WalkPath::default(),
            stats: &mut FreeStats::default(),
            paths: Following {
                snapper: &mut Snapper::default(),
                index: Some(&SnapIndex::new(&[vec![[99., 0.], [99., 50.]]])),
                visible: true,
            },
        };
        frame.walk.start(
            frame.runner,
            vec![[99., 0.], [101., 0.], [101., 1.], [99., 1.]],
        );
        let mut shores = vec![];
        let mut clock = Exploration {
            paused: true,
            ..Default::default()
        };
        let terrain = Plane { deg: 0. };
        let mut advance = |frame: &mut WalkFrame, clock: &Exploration| {
            frame.advance(clock, RunKeys::default(), 0.1 * 50., &terrain, |water| {
                shores.push(water)
            })
        };
        assert_eq!(advance(&mut frame, &clock), Progress::Paused);
        assert_eq!(frame.stats.time, 0.);
        assert_eq!(frame.walk.remaining(frame.runner), Some(5.));
        clock.paused = false;
        assert_eq!(advance(&mut frame, &clock), Progress::RouteEnded);
        assert_eq!(shores, [true, false]);
        assert_eq!(frame.runner.blocked, None);
        assert_eq!(frame.runner.target, None);
        assert_eq!([frame.runner.x, frame.runner.y], [99., 1.]);
        // The idle portion of the frame restores the surface at the goal.
        assert_eq!(frame.paths.status(), SnapStatus::On(0));
        assert!((frame.stats.distance - 5.).abs() < 1e-6);
        assert!((frame.stats.time - 5.).abs() < 1e-6);
        assert_eq!(frame.stats.ascent, 0.);
    }

    #[test]
    fn late_walls_recover_the_runner_before_an_accelerated_gps_step() {
        // A newly loaded wall behind the runner, a second one across the GPS route.
        struct Walls;
        impl Terrain for Walls {
            fn outside_walls(&self, [x, y]: [f64; 2]) -> [f64; 2] {
                [x.max(1.), y]
            }
            fn wall_hit(&self, a: [f64; 2], b: [f64; 2]) -> Option<f64> {
                (b[0] >= 3.).then(|| (3. - a[0]) / (b[0] - a[0]))
            }
            fn height(&self, _: f64, _: f64) -> Option<f32> {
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
        let mut frame = WalkFrame {
            runner: &mut FreeRunner::new(0., 0., 90.),
            walk: &mut WalkPath::default(),
            stats: &mut FreeStats::default(),
            paths: Following {
                snapper: &mut Snapper::default(),
                index: None,
                visible: false,
            },
        };
        frame.walk.start(frame.runner, vec![[0., 0.], [8., 0.]]);
        let result = frame.advance(
            &Exploration::default(),
            RunKeys::default(),
            5.,
            &Walls,
            |_| unreachable!(),
        );
        assert_eq!(result, Progress::RouteEnded);
        assert_eq!(frame.runner.blocked, Some(Blocked::Wall));
        assert!(frame.runner.x < 3.);
        assert!((frame.stats.distance - 2.).abs() < 1e-6);
        assert_eq!(frame.runner.target, None);
        assert_eq!(frame.runner.speed, 0.);
    }

    #[test]
    fn gps_reports_the_edge_only_on_the_frame_that_stops_the_trip() {
        let terrain = Plane { deg: 0. };
        let clock = Exploration::default();
        for rate in [1., 5., 50.] {
            for fps in [30., 60., 120.] {
                let dt = rate / fps;
                let mut frame = WalkFrame {
                    runner: &mut FreeRunner::new(0., 999.99, 0.),
                    walk: &mut WalkPath::default(),
                    stats: &mut FreeStats::default(),
                    paths: Following {
                        snapper: &mut Snapper::default(),
                        index: None,
                        visible: false,
                    },
                };
                frame
                    .walk
                    .start(frame.runner, vec![[0., 999.99], [0., 1001.]]);
                let advance = |frame: &mut WalkFrame| {
                    frame.advance(&clock, RunKeys::default(), dt, &terrain, |_| unreachable!())
                };
                assert_eq!(advance(&mut frame), Progress::RouteEnded);
                assert_eq!(
                    frame.runner.blocked,
                    Some(Blocked::Edge),
                    "×{rate} at {fps} fps"
                );
                assert_eq!(frame.runner.speed, 0.);
                assert_eq!(frame.stats.distance, 0.);
                assert_eq!(frame.stats.ascent, 0.);
                assert!((frame.stats.time - dt).abs() < 1e-9);

                assert_eq!(advance(&mut frame), Progress::Active);
                assert_eq!(frame.runner.blocked, None);
            }
        }
    }

    #[test]
    fn rest_counts_time_without_collecting_changes_to_the_terrain() {
        let mut frame = WalkFrame {
            runner: &mut FreeRunner::new(0., 0., 0.),
            walk: &mut WalkPath::default(),
            stats: &mut FreeStats::default(),
            paths: Following {
                snapper: &mut Snapper::default(),
                index: None,
                visible: false,
            },
        };
        let terrain = Plane { deg: 10. };
        let keys = RunKeys {
            forward: true,
            ..Default::default()
        };
        frame.move_for(keys, 40., &terrain, |_| unreachable!());
        let stats = frame.stats.clone();
        let climb = f64::from(terrain.height(0., frame.runner.y).unwrap()) - 2000.;
        assert!(climb > 5.);
        assert!((stats.ascent - climb).abs() < 1e-6);
        frame.move_for(
            RunKeys::default(),
            5.,
            &Plane { deg: 35. },
            |_| unreachable!(),
        );
        assert_eq!(frame.stats.time, stats.time + 5.);
        assert_eq!(frame.stats.distance, stats.distance);
        assert_eq!(frame.stats.ascent, stats.ascent);
        assert_eq!(frame.stats.history, stats.history);
    }

    #[test]
    fn manual_guidance_preserves_the_view_at_rest_and_releases_in_water() {
        let mut frame = WalkFrame {
            runner: &mut FreeRunner::new(99., 0., 90.),
            walk: &mut WalkPath::default(),
            stats: &mut FreeStats::default(),
            paths: Following {
                snapper: &mut Snapper::default(),
                index: Some(&SnapIndex::new(&[vec![[95., 0.], [115., 0.]]])),
                visible: true,
            },
        };
        let keys = RunKeys {
            forward: true,
            ..Default::default()
        };
        let terrain = Plane { deg: 0. };
        frame.move_for(keys, 0.1, &terrain, |_| unreachable!());
        assert_eq!(frame.paths.status(), SnapStatus::On(0));
        frame.runner.look_deg = 80.;
        frame.move_for(RunKeys::default(), 0.1, &terrain, |_| unreachable!());
        assert_eq!(frame.runner.look_deg, 80.);
        let mut shores = vec![];
        frame.move_for(keys, 1., &terrain, |water| shores.push(water));
        assert_eq!(shores, [true]);
        assert_eq!(frame.paths.status(), SnapStatus::Free);
        assert_eq!(frame.runner.look_deg, frame.runner.course_deg);
    }

    #[test]
    fn back_and_forward_without_a_frame_still_pause_the_trip() {
        let mut walk = Exploration::default();
        walk.suspend(true);
        assert!(walk.skip_frame(false));
        assert!(!walk.skip_frame(false));
        assert!(walk.paused);
    }

    #[test]
    fn repeated_hides_do_not_resume_or_charge_the_hidden_interval() {
        let mut walk = Exploration::default();
        for _ in 0..3 {
            walk.suspend(true);
            assert!(walk.skip_frame(true));
        }
        assert!(walk.skip_frame(false));
        assert!(walk.paused);
        assert!(!walk.skip_frame(false));
    }

    #[test]
    fn no_destination_means_no_latched_pause() {
        let mut walk = Exploration::default();
        walk.suspend(false);
        assert!(walk.skip_frame(true));
        assert!(walk.skip_frame(false));
        assert!(!walk.skip_frame(false));
        assert!(!walk.paused);
    }
}
