//! Contemplatif has two separate stops. Hiding the world stops its clock,
//! while a GPS pause lasts until the player resumes or replaces the trip.
#[derive(Default)]
pub(crate) struct Exploration {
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

#[cfg(test)]
mod tests {
    use super::*;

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
