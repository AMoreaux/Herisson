//! Local Aventure playback. Only visible, stationary play counts towards
//! inactivity. Frame timestamps are monotonic and independent of game speed.
const IDLE_MS: f64 = 180_000.;

/// Wall-clock seconds. A visible pause can keep drawing frames for hours.
/// Settle it once on return, including a device wake without visibility events.
#[derive(Debug)]
pub(crate) struct Absence {
    accounted_s: f64,
    frame_s: f64,
}

impl Absence {
    pub fn new(now_s: f64) -> Self {
        Self {
            accounted_s: now_s,
            frame_s: now_s,
        }
    }

    pub fn take(&mut self, now_s: f64, suspended: bool) -> f64 {
        let frame_gap = now_s - self.frame_s;
        self.frame_s = now_s;
        if suspended && (0. ..pyren3d_terrain::aventure::MIN_ABSENCE_S).contains(&frame_gap) {
            return 0.;
        }
        let previous = self.accounted_s;
        self.accounted_s = previous.max(now_s);
        if previous > 0. {
            (now_s - previous).max(0.)
        } else {
            0.
        }
    }
}

/// Real seconds between local writes. A nap or a night compresses a much
/// longer recovery into a short session. Network sync has its own cadence.
pub(crate) fn save_delay(resting: bool) -> f64 {
    if resting {
        5.
    } else {
        15.
    }
}

/// Wall time survives device sleep. Keep the unprocessed interval across
/// callbacks, including when a hidden tab becomes visible again.
#[derive(Default, Debug)]
pub(crate) struct BackgroundWalk {
    cursor_ms: Option<f64>,
}

impl BackgroundWalk {
    pub fn start(&mut self, now_ms: f64) {
        self.cursor_ms.get_or_insert(now_ms);
    }

    pub fn stop(&mut self) {
        self.cursor_ms = None;
    }

    pub fn pending(&self) -> bool {
        self.cursor_ms.is_some()
    }

    /// Bound work per callback, never the total duration of the walk.
    pub fn batch(
        &mut self,
        now_ms: f64,
        hidden: bool,
        max_step_s: f64,
    ) -> impl Iterator<Item = (f64, f64)> {
        let start = self.cursor_ms.unwrap_or(now_ms);
        let elapsed = (now_ms - start).clamp(0., 10_000.);
        let end = start + elapsed;
        self.cursor_ms = (hidden || end < now_ms).then_some(end.min(now_ms));
        let steps = (elapsed / (1000. * max_step_s)).ceil() as u32;
        (1..=steps).map(move |i| {
            let dt = elapsed / 1000. / f64::from(steps);
            (dt, start / 1000. + f64::from(i) * dt)
        })
    }
}

#[derive(Default, Clone, Copy, PartialEq, Debug)]
pub(crate) enum Playback {
    #[default]
    Active,
    Still(f64),
    Paused,
    Idle,
}

impl Playback {
    pub fn paused(self) -> bool {
        matches!(self, Self::Paused | Self::Idle)
    }

    pub fn toggle(&mut self) {
        *self = if self.paused() {
            Self::Active
        } else {
            Self::Paused
        };
    }

    /// Movement and trusted user input reset the timer but never resume play.
    pub fn activity(&mut self) {
        if !self.paused() {
            *self = Self::Active;
        }
    }

    pub fn background(&mut self, mobile: bool, moving: bool) {
        if mobile || moving {
            self.activity();
        } else if !self.paused() {
            *self = Self::Paused;
        }
    }

    /// True only when entering idle pause, so we save once at the boundary.
    pub fn check_idle(&mut self, now_ms: f64, suspended: bool) -> bool {
        if suspended {
            self.activity();
        } else {
            match *self {
                Self::Active => *self = Self::Still(now_ms),
                Self::Still(start) if now_ms - start >= IDLE_MS => {
                    *self = Self::Idle;
                    return true;
                }
                _ => {}
            }
        }
        false
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn shorter_save_interval_during_rest_only() {
        assert_eq!(super::save_delay(false), 15.);
        assert_eq!(super::save_delay(true), 5.);
    }

    use super::*;

    #[test]
    fn account_only_unplayed_time_once_across_pause_sleep_and_background_walk() {
        let mut absence = Absence::new(0.);
        assert_eq!(absence.take(1000., false), 0.);
        for now in 1001..1300 {
            assert_eq!(absence.take(now as f64, true), 0.);
        }
        assert_eq!(absence.take(1300., false), 300.);
        assert_eq!(absence.take(1300., false), 0.);
        assert_eq!(absence.take(1900., true), 600.);
        assert_eq!(absence.take(1800., false), 0.);
        assert_eq!(absence.take(2400., false), 500.);
        // A guided walk consumed the first 300 seconds before stopping.
        absence = Absence::new(2700.);
        assert_eq!(absence.take(3300., false), 600.);
    }

    #[test]
    fn catch_up_keeps_all_elapsed_time_across_visibility_changes() {
        let mut walk = BackgroundWalk::default();
        walk.start(1000.);
        let mut total = 0.;
        let mut advance = |walk: &mut BackgroundWalk, now, hidden| {
            for (dt, time) in walk.batch(now, hidden, 0.1) {
                assert!(dt > 0. && dt <= 0.1);
                total += dt;
                assert!((time - 1. - total).abs() < 1e-6);
            }
        };
        advance(&mut walk, 1260., true);
        advance(&mut walk, 361_000., true);
        advance(&mut walk, 361_000., false);
        assert!(walk.pending());
        walk.start(362_000.);
        while walk.pending() {
            advance(&mut walk, 7_201_123., false);
        }
        assert!((total - 7200.123).abs() < 1e-6);
    }

    #[test]
    fn stopped_walk_does_not_transfer_backlog_to_the_next_route() {
        let mut walk = BackgroundWalk::default();
        walk.start(0.);
        assert_eq!(walk.batch(360_000., false, 0.1).count(), 100);
        walk.stop();
        assert!(!walk.pending());
        walk.start(400_000.);
        assert_eq!(walk.batch(400_200., false, 0.1).count(), 2);
        assert!(!walk.pending());
    }

    #[test]
    fn idle_pauses_once_after_three_real_minutes_until_explicit_resume() {
        let mut play = Playback::default();
        assert!(!play.check_idle(600_000., false));
        assert!(!play.check_idle(779_999., false));
        assert!(play.check_idle(780_000., false));
        assert!(play.paused());
        play.activity();
        assert!(!play.check_idle(990_000., false));
        assert_eq!(play, Playback::Idle);
        play.toggle();
        assert!(!play.paused());
        assert!(!play.check_idle(990_001., false));
        assert!(play.check_idle(1_170_001., false));
    }

    #[test]
    fn background_preserves_motion_and_existing_pauses() {
        let mut play = Playback::Still(0.);
        play.background(false, true);
        assert!(!play.check_idle(900_000., false));
        assert!(play.check_idle(1_080_000., false));
        play.background(false, true);
        assert_eq!(play, Playback::Idle);

        play.toggle();
        play.background(true, false);
        assert_eq!(play, Playback::Active);
        play.background(false, false);
        assert_eq!(play, Playback::Paused);
        play.background(false, true);
        assert_eq!(play, Playback::Paused);
    }

    #[test]
    fn walking_or_interacting_restarts_the_full_delay() {
        let mut play = Playback::default();
        for second in 0..400 {
            assert!(!play.check_idle(1000. * second as f64, false));
            play.activity();
        }
        assert!(!play.check_idle(400_000., false));
        assert!(!play.check_idle(579_999., false));
        play.activity();
        assert!(!play.check_idle(580_000., false));
        assert!(play.check_idle(760_000., false));
    }

    #[test]
    fn suspensions_reset_the_timer_and_preserve_manual_pause() {
        let mut play = Playback::default();
        play.check_idle(0., false);
        assert!(!play.check_idle(179_000., true));
        assert!(!play.check_idle(900_000., false));
        assert!(!play.paused());
        play.toggle();
        play.activity();
        assert!(!play.check_idle(1_200_000., true));
        assert!(!play.check_idle(1_500_000., false));
        assert_eq!(play, Playback::Paused);
    }
}
