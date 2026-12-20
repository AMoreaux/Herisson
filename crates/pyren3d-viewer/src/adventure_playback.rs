//! Local Aventure playback. Only visible, stationary play counts towards
//! inactivity. Frame timestamps are monotonic and independent of game speed.
const IDLE_MS: f64 = 180_000.;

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
    use super::*;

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
