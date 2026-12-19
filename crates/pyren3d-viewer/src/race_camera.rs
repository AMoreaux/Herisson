//! Race shots use real time, independent of the simulation or playback rate.

pub struct Shot {
    pub turn: f32,
    pub range: f32,
    pub lift: f32,
    pub tilt: f32,
    pub fov: f32,
}

pub fn start(aspect: f32) -> Shot {
    // Leave room for both posts in portrait, and for the countdown below.
    let fov = 56_f32;
    let range = (5.25 / aspect).max(3.65) / (fov * 0.5).to_radians().tan();
    Shot {
        turn: 180.,
        range,
        lift: 0.75,
        tilt: (0.65 / range).atan().to_degrees(),
        fov,
    }
}

pub fn progress(elapsed_s: f64) -> Option<f32> {
    (elapsed_s < 4.).then_some((elapsed_s.max(0.) / 4.) as f32)
}

pub fn finish(t: f32) -> Shot {
    let ease = |from: f32, to: f32| {
        let u = ((t - from) / (to - from)).clamp(0., 1.);
        u * u * (3. - 2. * u)
    };
    // Move inside the posts while passing the runner, then lift away to
    // show the last stretch of trail over their shoulder.
    let close = ease(0., 0.4);
    let wide = ease(0.57, 1.);
    Shot {
        turn: 145. * ease(0.08, 0.75),
        range: 5.4 - 2.5 * close + 16. * wide,
        lift: 1.65 - 1.25 * close + 9. * wide,
        tilt: -1. - 4. * wide,
        fov: 56.,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn start_frames_the_full_gate_from_in_front_even_in_portrait() {
        for aspect in [16. / 9., 9. / 19.5] {
            let shot = start(aspect);
            assert_eq!(shot.turn, 180.);
            assert!(shot.tilt > 0.);
            let half_height = shot.range * (shot.fov * 0.5).to_radians().tan();
            assert!(half_height * aspect > 5.0);
            assert!(half_height > 3.2);
        }
    }

    #[test]
    fn finish_turns_inside_the_gate_before_pulling_up_and_back() {
        let first = finish(0.);
        let last = finish(1.);
        assert_eq!(first.turn, 0.);
        assert!((125. ..155.).contains(&last.turn));
        assert!(last.lift > 8. && last.range > 15.);
        let mut previous = first;
        for frame in 1..=240 {
            let shot = finish(frame as f32 / 240.);
            assert!((0. ..=1.6).contains(&(shot.turn - previous.turn)));
            if (75. ..105.).contains(&shot.turn) {
                assert!(shot.range < 3.3, "the camera would pass through a post");
            }
            previous = shot;
        }
    }

    #[test]
    fn solo_cut_ends_after_four_wall_clock_seconds() {
        assert_eq!(progress(0.), Some(0.));
        assert_eq!(progress(2.), Some(0.5));
        assert_eq!(progress(4.), None);
        assert_eq!(progress(60.), None);
    }
}
