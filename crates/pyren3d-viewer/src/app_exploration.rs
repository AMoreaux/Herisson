//! Browser and rendering boundary of Contemplatif. The actual walk runs in
//! the native terrain engine, independently of saved or physiological runs.
use super::{now_ms, show_shore, App, World};
use pyren3d_terrain::trail_mode::exploration::{Progress, WalkFrame};
use pyren3d_terrain::trail_mode::gps;
use pyren3d_terrain::trail_mode::movement::Following;

impl App {
    pub(in crate::app) fn exploration_profile(&self, line: &[[f64; 2]]) -> Vec<[f64; 3]> {
        gps::profile(line, &self.trail_world(), self.trail.stats.climb)
    }

    pub(in crate::app) fn contemplative_active(&self) -> bool {
        self.walking_landscape() && self.trail.adventure.is_none()
    }

    pub(in crate::app) fn page_hidden(&self) -> bool {
        self.canvas.owner_document().is_some_and(|doc| doc.hidden())
    }

    pub(in crate::app) fn suspend_exploration(&mut self) {
        if !self.contemplative_active() {
            return;
        }
        self.nav
            .exploration
            .suspend(self.trail.free.target.is_some());
        self.release_trail_input();
    }

    pub(in crate::app) fn leave_exploration(&mut self) {
        if self.contemplative_active() {
            self.suspend_exploration();
            self.stand_up();
        }
    }

    pub(in crate::app) fn stand_up(&mut self) {
        if let Some(seat) = self.seat.take() {
            if self.dawn_offset_ms.is_some() {
                self.dawn_offset_ms = Some(seat.time_ms - js_sys::Date::now());
            }
            self.nav_select(seat.previous);
        }
    }

    pub(super) fn exploration_frame(&mut self, dt: f64) -> bool {
        let outside = self.canvas.has_attribute("data-home")
            || self.discover.planning
            || self.sortie.bilan_open;
        let hidden = outside || self.page_hidden();
        if outside {
            self.leave_exploration();
        } else if hidden {
            self.suspend_exploration();
        }
        if self.nav.exploration.skip_frame(hidden) {
            if let Some(perf) = &mut self.nav.perf {
                perf.suspended += 1;
            }
            return false;
        }
        if let Some(seat) = &mut self.seat {
            if let Some(perf) = &mut self.nav.perf {
                perf.seated += 1;
            }
            seat.time_ms += dt * 1000. * seat.rate;
            self.trail.free.speed = 0.;
            self.trail_place_free();
            return false;
        }

        let keys = self.trail_steer(dt);
        let elapsed = dt * self.trail_time_multiplier();
        let world = World {
            paths: self.trail_state.walking_paths(&self.layout),
            walls: &self.refuge_state.walls,
            layout: &self.layout,
            adventure: false,
            heights: &self.heights,
            bounds: &self.bounds,
            areas: self.trail_state.areas.as_deref(),
        };
        let trail = &mut self.trail;
        let mut frame = WalkFrame {
            runner: &mut trail.free,
            walk: &mut trail.walk,
            stats: &mut trail.stats,
            paths: Following {
                snapper: &mut trail.snapper,
                index: trail.snap_index.as_ref().map(|(_, index)| index),
                visible: self.trail_state.toggle.visible,
            },
        };
        let start = self.nav.perf.as_ref().map(|_| (frame.stats.time, now_ms()));
        let progress = frame.advance(&self.nav.exploration, keys, elapsed, &world, show_shore);
        if let (Some(perf), Some((before, t))) = (&mut self.nav.perf, start) {
            if progress == Progress::Paused {
                perf.paused += 1;
            } else {
                perf.step(now_ms() - t, dt, frame.stats.time - before);
            }
        }
        if progress != Progress::Paused {
            trail.snap_status = frame.paths.status();
        }
        // Camera and drawn terrain only need the final position of the frame.
        self.trail_place_free();
        if progress == Progress::RouteEnded {
            self.stop_walk();
        }
        progress != Progress::Paused
    }
}
