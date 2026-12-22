//! The walker reacts in real seconds. Nothing here changes the simulated
//! effort, clothing, route, or the state restored on the next visit.
use pyren3d_terrain::trail_mode::skeleton::gesture::{Gesture, Motion};
use Gesture::*;

#[derive(Default, Clone, Copy)]
pub struct Gear {
    pub straps: bool,
    pub jacket: bool,
    pub occupied: bool,
}

#[derive(Default, Clone, Copy)]
pub struct Walk {
    pub gear: Gear,
    pub moving: bool,
    pub slope_deg: f32,
    pub effort: f32,
    pub sweat_l_h: f32,
    pub wind: f32,
    pub gust: f32,
    pub greeting: bool,
}

#[derive(Default)]
pub struct Gestures {
    pub balance: pyren3d_terrain::trail_mode::skeleton::gesture::IceBalance,
    pub gaze: crate::adventure_gaze::Gaze,
    pub motion: Option<Motion>,
    pub collar: f32,
    rest: f32,
    windy: f32,
    climb: f32,
    straps: f32,
    sweat: f32,
}

impl Gestures {
    pub fn footing(&mut self, dt: f32, contact: Option<usize>, ice: bool, spikes: bool) {
        self.balance.advance(dt, contact, ice, spikes);
        if self.balance.recovering() {
            if self.motion.is_some_and(|m| m.gesture == Collar) && self.collar < 1. {
                self.collar = 0.;
            }
            self.motion = None;
            self.rest = 2.;
        }
    }

    pub fn advance(&mut self, dt: f32, walk: Walk) {
        if dt <= 0. {
            return;
        }
        let dt = dt.min(0.15);
        let hands_near_face = self
            .motion
            .is_some_and(|m| matches!(m.gesture, Brow | Collar));
        self.gaze
            .advance(dt, walk.moving && !walk.greeting && !hands_near_face);
        let gear = walk.gear;
        // A gust can lift the collar once. Wait for a real lull before
        // letting it sink back, even if wind hovers around the threshold.
        if !gear.jacket {
            self.windy = 0.;
            self.collar = 0.;
        } else if walk.wind >= 5.5 || walk.gust >= 9.5 {
            self.windy = (self.windy + dt).min(3.);
        } else if walk.wind < 4. && walk.gust < 7. {
            self.windy = (self.windy - dt).max(0.);
            if self.windy == 0. {
                self.collar = (self.collar - dt * 0.4).max(0.);
            }
        }

        self.rest = (self.rest - dt).max(0.);
        if !gear.straps {
            self.straps = 0.;
        } else if walk.moving {
            self.straps += dt;
        }
        let climbing = walk.moving && walk.slope_deg >= 6.;
        if climbing {
            self.climb += dt * (0.55 + walk.effort + (walk.slope_deg / 30.).min(0.6));
        } else if self.climb > 0. {
            self.climb = (self.climb - 2. * dt).max(0.);
        }
        // Accumulate the model's actual sweat rate rather than a timer
        // that would also wipe a dry forehead during a cold descent.
        if walk.moving {
            self.sweat += dt * walk.sweat_l_h;
        } else if self.sweat > 0. {
            self.sweat = (self.sweat - dt * 0.3).max(0.);
        }

        if let Some(m) = &mut self.motion {
            m.seconds += dt;
            let lost_gear = match m.gesture {
                Straps => !gear.straps || gear.occupied,
                Collar => !gear.jacket || gear.occupied,
                Brow => gear.occupied,
                Breath => false,
            };
            if m.gesture == Collar && !lost_gear {
                self.collar = self.collar.max(m.collar_lift());
            }
            if m.seconds >= m.gesture.duration() || lost_gear || walk.greeting {
                if m.gesture == Collar && self.collar < 1. {
                    self.collar = 0.;
                }
                self.motion = None;
                self.rest = 5.;
            }
            return;
        }
        if !walk.moving || walk.greeting || self.rest > 0. {
            return;
        }
        let gesture = if !gear.occupied && self.windy >= 2. && self.collar == 0. {
            Collar
        } else if climbing && self.climb >= 9. {
            self.climb = -34.;
            Breath
        } else if !gear.occupied && self.straps >= 3.5 {
            self.straps = -85.;
            Straps
        } else if !gear.occupied && self.sweat >= 10. && walk.sweat_l_h >= 0.4 {
            self.sweat = -32.;
            Brow
        } else {
            return;
        };
        self.motion = Some(Motion {
            gesture,
            seconds: 0.,
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn walk() -> Walk {
        Walk {
            moving: true,
            ..Default::default()
        }
    }

    fn play(state: &mut Gestures, walk: Walk, tenths: usize) -> Option<Gesture> {
        for _ in 0..tenths {
            state.advance(0.1, walk);
        }
        state.motion.map(|m| m.gesture)
    }

    #[test]
    fn balance_frees_both_hands_and_releases_a_half_raised_collar() {
        let mut state = Gestures::default();
        let mut w = walk();
        w.gear.jacket = true;
        w.wind = 8.;
        assert_eq!(play(&mut state, w, 30), Some(Collar));
        assert!(state.collar > 0. && state.collar < 1.);
        for foot in [0, 1, 0] {
            state.footing(0.1, Some(foot), true, false);
        }
        assert!(state.balance.recovering());
        assert_eq!(state.collar, 0.);
        assert_eq!(play(&mut state, w, 10), None);
    }

    #[test]
    fn straps_wait_for_free_hands_and_yield_to_greetings() {
        let mut state = Gestures::default();
        let mut w = walk();
        w.gear.straps = true;
        w.gear.occupied = true;
        assert_eq!(play(&mut state, w, 80), None);
        w.gear.occupied = false;
        assert_eq!(play(&mut state, w, 10), Some(Straps));
        let phase = state.motion.unwrap().seconds;
        state.advance(0., w);
        assert_eq!(state.motion.unwrap().seconds, phase);
        w.greeting = true;
        assert_eq!(play(&mut state, w, 1), None);
        w.greeting = false;
        assert_eq!(play(&mut state, w, 80), None);
    }

    #[test]
    fn the_collar_stays_up_until_a_lull_or_a_change_of_clothes() {
        let mut state = Gestures::default();
        let mut w = Walk {
            gust: 10.,
            ..walk()
        };
        assert_eq!(play(&mut state, w, 60), None);
        w.gear.jacket = true;
        assert_eq!(play(&mut state, w, 15), None);
        assert_eq!(play(&mut state, w, 15), Some(Collar));
        assert!(state.collar > 0. && state.collar < 1.);
        play(&mut state, w, 20);
        for _ in 0..100 {
            assert_eq!(play(&mut state, w, 1), None);
            assert_eq!(state.collar, 1.);
        }
        w.gust = 0.;
        play(&mut state, w, 40);
        assert!(state.collar > 0. && state.collar < 1.);
        play(&mut state, w, 20);
        assert_eq!(state.collar, 0.);
        w.wind = 6.;
        assert_eq!(play(&mut state, w, 30), Some(Collar));
        w.gear.jacket = false;
        assert_eq!(play(&mut state, w, 1), None);
        assert_eq!(state.collar, 0.);
    }

    #[test]
    fn uphill_effort_brings_the_breath_forward_even_with_poles() {
        let mut state = Gestures::default();
        let mut w = Walk {
            effort: 0.85,
            ..walk()
        };
        w.gear.occupied = true;
        assert_eq!(play(&mut state, w, 100), None);
        w.slope_deg = 12.;
        w.moving = false;
        assert_eq!(play(&mut state, w, 100), None);
        w.moving = true;
        assert_eq!(play(&mut state, w, 55), Some(Breath));
        w.effort = 0.1;
        let mut easy = Gestures::default();
        assert_eq!(play(&mut easy, w, 55), None);
        assert_eq!(play(&mut easy, w, 40), Some(Breath));
    }

    #[test]
    fn wiping_requires_sweat_and_a_stop_does_not_reset_the_delay() {
        let mut state = Gestures::default();
        let mut w = walk();
        assert_eq!(play(&mut state, w, 200), None);
        w.sweat_l_h = 1.;
        assert_eq!(play(&mut state, w, 105), Some(Brow));
        w.moving = false;
        play(&mut state, w, 90);
        w.moving = true;
        assert_eq!(play(&mut state, w, 110), None);
    }
}
