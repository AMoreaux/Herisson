use super::*;

pub const DURATION: f64 = 20.;
pub const SPEED: f64 = 3.2;
const RUN_OUT: f64 = 14.;
pub const COUNT: usize = 30;

// Trail, start in metres (negative from the end), minutes from the
// landscape's time of day, then the high point of the camera movement
// [bearing, range, rise, tilt]. Each row includes its share of the passage.
type Scene = (usize, f64, f64, [f64; 4]);
const SCENES: [Scene; COUNT] = [
    // The valley wakes up. A cold wind reaches the water.
    (0, 175., 0., [95., 33., 15., 3.]),
    (1, 25., -125., [302., 9., 3., 12.]),
    (2, -74., -385., [60., 21., 10., 2.]),
    (0, 234., 90., [16., 14., 4., 7.]),
    (4, -90., -50., [136., 40., 25., 4.]),
    (1, 117., 10., [262., 15., 4., 19.]),
    // Rain on the approach to the hut, snow above it.
    (5, -126., -175., [346., 22., 14., 1.]),
    (2, -105., 65., [24., 10., 3., 0.]),
    (3, 695., 0., [167., 17., 6., 8.]),
    (1, 228., 70., [61., 12., 3., 16.]),
    (3, 756., 50., [286., 30., 22., 2.]),
    (4, -70., 30., [195., 47., 29., 11.]),
    // A thaw. Clear lake, then a second squall.
    (2, -68., 12., [13., 7., 2., 1.]),
    (0, 108., 350., [111., 26., 12., 5.]),
    (1, 81., 300., [334., 10., 2., 23.]),
    (5, -171., -125., [308., 18., 5., 7.]),
    (3, 470., 113., [226., 20., 12., 8.]),
    (2, -90., 215., [55., 24., 13., 3.]),
    // Last light travels down the ridge.
    (4, -84., 5., [-63., 38., 24., 4.]),
    (3, 620., 315., [321., 22., 8., 10.]),
    (0, 194., 680., [24., 20., 10., 0.]),
    (4, -67., 47., [63., 42., 28., 9.]),
    (5, -78., 5., [296., 15., 6., 1.]),
    (1, 146., 425., [271., 13., 6., 14.]),
    (2, -67., 350., [70., 11., 2., 8.]),
    // The windows go out. Follow the Perseids home.
    (5, -70., 64., [320., 9., 2., 4.]),
    (6, -158., 10., [96., 12., 4., 36.]),
    (4, -92., 188., [162., 18., 9., 42.]),
    (6, -110., 130., [28., 9., 3., 57.]),
    (6, -(RUN_OUT * SPEED + 3.), 200., [90., 7., 2., 0.]),
];

impl Journey {
    pub fn chapter(&self) -> (usize, f64) {
        Self::chapter_at(self.seconds())
    }
    pub(super) fn chapter_at(s: f64) -> (usize, f64) {
        let i = ((s / DURATION) as usize).min(COUNT - 1);
        (i, (s - i as f64 * DURATION) / DURATION)
    }
    pub(super) fn crossing_track(i: usize) -> usize {
        SCENES[i].0
    }
    pub(super) fn crossing_distance(i: usize, progress: f64, length: f64) -> f64 {
        let start = SCENES[i].1;
        let start = if start < 0. { length + start } else { start };
        let run = if i == COUNT - 1 { RUN_OUT } else { DURATION };
        start.clamp(0., length - run * SPEED) + (progress * DURATION).min(run) * SPEED
    }
    pub fn crossing_landscape(&self) -> usize {
        Self::crossing_track(self.chapter().0)
    }
    pub fn crossing_rain(&self) -> bool {
        matches!(self.chapter().0, 6 | 7 | 15)
    }
    pub fn tunnel(&self) -> f64 {
        self.passage().map_or(0., |p| p.depth())
    }
    pub(super) fn crossing_clock(&self) -> f64 {
        let (i, u) = self.chapter();
        let ms = [
            1779082200000.,
            1791986400000.,
            1789042800000.,
            1768730400000.,
            1786557000000.,
            1786562700000.,
            1786566900000.,
        ][self.crossing_landscape()];
        ms + (SCENES[i].2 + u * 22.) * 60000.
    }

    pub fn scene_bearing(&self) -> f64 {
        SCENES[self.chapter().0].3[0]
    }
    pub fn flight(&self) -> [f64; 4] {
        let (i, u) = self.chapter();
        let mut shot = SCENES[i].3;
        let t = u * DURATION;
        if i == 0 {
            let f = ease(t, 0., 10.);
            shot[1] += 39. * (1. - f);
            shot[2] += 30. * (1. - f);
        } else if i == COUNT - 1 {
            let f = ease(t, 14., 20.);
            shot[1] += 24. * f;
            shot[2] += 16. * f;
        } else {
            shot[0] += (ease(t, 4., 16.) - 0.5) * if i % 2 == 0 { 38. } else { -32. };
        }
        shot
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn journey() -> Journey {
        let trails =
            pyren3d_terrain::parse_trails(include_str!("../../assets/trails.geojson")).unwrap();
        Journey::from_trails(
            Story::Crossing,
            &trails,
            LocalProjection::local_equirectangular(0.615, 42.66),
        )
        .unwrap()
    }

    #[test]
    fn thirty_scenes_preload_the_next_exit_and_end_at_camp() {
        let mut d = journey();
        assert_eq!(COUNT as f64 * DURATION, d.story.duration());
        assert!((15.0..=20.).contains(&DURATION));
        d.paused = false;
        for i in 0..COUNT {
            let t = i as f64 * DURATION;
            d.seek(t + 10.);
            assert_eq!(d.chapter(), (i, 0.5));
            assert_eq!(d.tunnel(), 0.);
            assert!(d.walking());
            assert!(d.flight().iter().all(|v| v.is_finite()));
            assert_eq!(d.scene_bearing(), d.flight()[0]);
            assert_eq!(d.crossing_rain(), matches!(i, 6 | 7 | 15));
            let next = d.ahead();
            if i + 1 < COUNT {
                d.seek(t + DURATION + 4.);
                assert!(d.position(0.).distance(next) < 0.001);
            }
        }
        d.seek(595.);
        assert!(!d.walking());
        assert!(d.passage().is_none());
        d.seek(600.);
        assert!(d.paused);
        assert_eq!(d.chapter(), (COUNT - 1, 1.));
        assert!(d.position(0.).distance(d.legs[6].last().unwrap().1) < 3.01);
    }

    #[test]
    fn runner_and_lens_take_the_same_bend_on_both_sides_of_every_cut() {
        let mut d = journey();
        for gate in 1..COUNT {
            let at = gate as f64 * DURATION;
            for delta in [-4., 4.] {
                d.seek(at + delta);
                let p = d.passage().unwrap();
                assert!(p.inside());
                assert_eq!(p.follow(), 1.);
                assert!(p.mouth().distance(d.position(0.)) <= 6.41);
                assert!((p.anchor + p.runner().0).distance(d.position(0.)) < 0.001);
            }
            let mut last = None;
            for step in -96i32..=96 {
                d.seek(at + step as f64 / 24.);
                let p = d.passage().unwrap();
                assert_eq!(p.gate, gate);
                let (runner, yaw) = p.runner();
                let view = runner - p.eye();
                assert!((3.2..3.56).contains(&view.length()));
                let angle = yaw - view.x.atan2(view.y);
                let facing = glam::DVec2::new(angle.sin(), angle.cos());
                if let Some((old, dir)) = last {
                    assert!(facing.distance(dir) < 0.06);
                    assert!(runner.distance(old) < 0.14 || step == 0);
                }
                last = Some((runner, facing));
                if step.abs() <= 12 {
                    assert_eq!(p.depth(), 1.);
                }
            }
        }
    }
}
