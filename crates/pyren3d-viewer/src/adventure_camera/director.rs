//! All shots are functions of the film cursor. Scrubbing back, pausing
//! or rendering the same take at a different frame rate keeps the framing.
use pyren3d_terrain::trail_mode::daylight::sun_times;

#[derive(Clone, Copy, PartialEq, Debug)]
pub(crate) enum Shot {
    Classic,
    Drone,
    Ridge,
    Low,
}

impl Shot {
    pub fn parse(key: &str) -> Option<Self> {
        Some(match key {
            "classic" => Self::Classic,
            "drone" => Self::Drone,
            "ridge" => Self::Ridge,
            "low" => Self::Low,
            _ => return None,
        })
    }

    pub fn key(self) -> &'static str {
        match self {
            Self::Classic => "classic",
            Self::Drone => "drone",
            Self::Ridge => "ridge",
            Self::Low => "low",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Framing {
    pub heading: f32,
    pub range: f32,
    pub lift: f32,
    pub fov: f32,
}

impl Framing {
    pub fn orbit(heading: f32, distance: f32, elevation: f32) -> Self {
        let (sin, cos) = elevation.to_radians().sin_cos();
        Self {
            heading,
            range: distance * cos,
            lift: distance * sin,
            fov: 48.,
        }
    }
}

pub(crate) struct Director {
    pub shot: Shot,
    pub timelapse: bool,
    initial: f32,
    across: f32,
    daylight: Option<(f64, f64)>,
}

impl Director {
    pub fn new(
        initial: f32,
        now_ms: f64,
        lat: f64,
        lon: f64,
        height: impl Fn(f32, f32) -> Option<f32>,
    ) -> Self {
        // Find the local crest by looking for the biggest two-sided drop
        // relative to the perpendicular section. Freeze this axis for the
        // take so that incoming tiles cannot flip the camera mid-travel.
        let mut across = initial + 90.;
        let mut best = 0.5;
        let section = |bearing: f32| {
            let (x, z) = bearing.to_radians().sin_cos();
            let at = |d: f32| height(x * d, z * d);
            Some((at(16.)? + at(48.)?) * 0.5)
        };
        for i in 0..12 {
            let bearing = initial + 15. * i as f32;
            let (Some(a), Some(b), Some(left), Some(right)) = (
                section(bearing),
                section(bearing + 180.),
                section(bearing - 90.),
                section(bearing + 90.),
            ) else {
                continue;
            };
            let score = (a + b) * 0.5 - left.max(right);
            if score > best {
                best = score;
                // The camera is behind its heading, over the lower flank.
                across = bearing + if left < right { 90. } else { -90. };
            }
        }
        Self {
            shot: Shot::Classic,
            timelapse: false,
            initial,
            across,
            daylight: sun_times(now_ms, lat, lon),
        }
    }

    pub fn sun_ms(&self, cursor: f32, duration: f32) -> Option<f64> {
        if !self.timelapse || duration <= 0. {
            return None;
        }
        let (rise, set) = self.daylight?;
        Some(rise + (set - rise) * f64::from((cursor / duration).clamp(0., 1.)))
    }

    pub fn framing(&self, cursor: f32, duration: f32, reduced: bool) -> Framing {
        let t = (cursor / duration.max(1.)).clamp(0., 1.);
        let pan = t * t * (3. - 2. * t);
        // Limit the sweep of short films. A one-second clip should never
        // whip through the full arc. Reduced motion keeps a fixed offset.
        let span = if reduced {
            0.
        } else {
            (duration / 15.).min(1.)
        };
        let phase = (2. * pan - 1.) * span;
        match self.shot {
            Shot::Classic => {
                let t = if reduced { 0. } else { pan };
                Framing::orbit(self.initial + 104. - 86. * t, 3.3 + 5.2 * t, 8. + 20. * t)
            }
            Shot::Drone => Framing {
                heading: self.initial + 65. * phase,
                range: 14. + 6. * phase,
                lift: 12. + 9. * phase,
                fov: 54.,
            },
            Shot::Ridge => {
                // Cartesian travel parallel to the crest. Aim at the walker
                // while keeping the perpendicular distance constant.
                let lateral = 24. * phase;
                Framing {
                    heading: self.across - lateral.atan2(18.).to_degrees(),
                    range: lateral.hypot(18.),
                    lift: 5.5,
                    fov: 51.,
                }
            }
            Shot::Low => Framing {
                heading: self.initial + 146. + 16. * phase,
                range: 3.2,
                lift: -0.5,
                fov: 46.,
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const NOON: f64 = 1784030400000.;

    #[test]
    fn seeking_preserves_framing_and_reduced_motion_removes_the_sweep() {
        let mut d = Director::new(0., NOON, 42.64, 0.65, |_, _| None);
        assert!(Shot::parse("unknown").is_none());
        for key in ["classic", "drone", "ridge", "low"] {
            d.shot = Shot::parse(key).unwrap();
            assert_eq!(d.shot.key(), key);
            let start = d.framing(0., 30., false);
            let end = d.framing(30., 30., false);
            assert_ne!(start, end);
            assert_eq!(start, d.framing(0., 30., false));
            assert_eq!(d.framing(30., 30., true), d.framing(0., 30., true));
            assert!(start.range > 0. && end.range > 0.);
            match d.shot {
                Shot::Drone => {
                    assert!(end.lift > 20. && start.lift < 4.);
                    let short = |t| d.framing(t, 1., false).heading;
                    assert!(short(1.) - short(0.) < 10.);
                }
                Shot::Low => assert!(start.lift < 0. && end.lift < 0.),
                Shot::Ridge => assert_eq!(d.framing(15., 30., false).heading, 90.),
                Shot::Classic => assert_eq!(start, Framing::orbit(104., 3.3, 8.)),
            }
        }
    }

    #[test]
    fn ridge_camera_tracks_parallel_to_crest_from_the_lower_flank() {
        let mut d = Director::new(0., NOON, 42.64, 0.65, |x, _| {
            Some(2300. - x.abs() + 0.2 * x)
        });
        d.shot = Shot::Ridge;
        let eye = |t| {
            let f = d.framing(t, 30., false);
            -crate::project::camera_forward(f.heading, 0.) * f.range
        };
        for time in [0., 5., 15., 25., 30.] {
            assert!((eye(time).x + 18.).abs() < 0.001);
        }
        assert!((eye(0.).z - eye(30.).z).abs() > 47.);
    }

    #[test]
    fn time_lapse_follows_the_cursor_in_both_directions() {
        let mut d = Director::new(42., NOON, 42.64, 0.65, |_, _| None);
        assert_eq!(d.sun_ms(10., 30.), None);
        d.timelapse = true;
        let (rise, set) = sun_times(NOON, 42.64, 0.65).unwrap();
        assert_eq!(d.sun_ms(30., 30.), Some(set));
        assert_eq!(d.sun_ms(15., 30.), Some((rise + set) * 0.5));
        assert_eq!(d.sun_ms(0., 30.), Some(rise));
        assert_eq!(d.sun_ms(0., 0.), None);
        d.timelapse = false;
        assert_eq!(d.sun_ms(12., 30.), None);
    }
}
