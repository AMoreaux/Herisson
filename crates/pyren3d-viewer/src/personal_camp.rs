//! One local pitch per Discovery session, independent of races and saves.
use glam::Vec2;
use pyren3d_terrain::trail_mode::daylight::sun_times;

pub const FABRICS: [u32; 3] = [0xed8732, 0x29978e, 0xbd4555];

#[derive(Clone, Copy)]
pub struct Camp {
    pub hearth: Vec2,
    pub tent: Vec2,
    pub fabric: usize,
    pub lit: bool,
}

impl Camp {
    pub fn nearby(self, feet: Vec2) -> bool {
        feet.distance(self.hearth) <= 10.
    }

    pub fn facing(self, feet: Vec2) -> f32 {
        // Bisect the two bearings so portrait screens frame both objects.
        let d = (self.hearth - feet).normalize() + (self.tent - feet).normalize();
        d.x.atan2(d.y).to_degrees()
    }
}

/// Search either side of the sight line. Leave the centre of the view
/// open beyond the fire and check the whole footprint against the mesh.
pub fn pitch(
    feet: Vec2,
    heading: f32,
    fabric: usize,
    ground: impl Fn(Vec2) -> Option<f32>,
) -> Option<Camp> {
    FABRICS.get(fabric)?;
    let height = ground(feet)?;
    for turn in [0., 25., -25., 55., -55., 90., -90., 135., -135., 180.] {
        let (s, c) = (heading + turn).to_radians().sin_cos();
        let ahead = Vec2::new(s, c);
        let right = Vec2::new(c, -s);
        let hearth = feet + ahead * 3.2;
        let Some(y) = ground(hearth) else {
            continue;
        };
        let flat = |p: Vec2, h: f32, r: f32, limit: f32| {
            (0..8).all(|i| {
                let (s, c) = (i as f32 * std::f32::consts::FRAC_PI_4).sin_cos();
                ground(p + Vec2::new(s, c) * r).is_some_and(|z| (z - h).abs() <= limit)
            })
        };
        if (height - y).abs() > 0.95 || !flat(hearth, y, 0.55, 0.17) {
            continue;
        }
        for side in [-1., 1.] {
            let tent = hearth + ahead * 1.65 + right * side * 2.35;
            let Some(z) = ground(tent) else {
                continue;
            };
            if (z - y).abs() < 0.85 && flat(tent, z, 1.35, 0.36) {
                return Some(Camp {
                    tent,
                    hearth,
                    fabric,
                    lit: false,
                });
            }
        }
    }
    None
}

pub fn sunrise(now: f64, lat: f64, lon: f64) -> Option<f64> {
    let (rise, _) = sun_times(now, lat, lon)?;
    if rise > now {
        Some(rise)
    } else {
        sun_times(now + 86_400_000., lat, lon).map(|p| p.0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pitch_avoids_missing_ground_and_checks_fabric() {
        let camp = pitch(Vec2::ZERO, 0., 2, |p| (p.x > -3.).then_some(1000.)).unwrap();
        assert!(camp.tent.x > 0.);
        assert_eq!(camp.fabric, 2);
        assert!(!camp.lit);
        assert!(camp.nearby(Vec2::ZERO));
        assert!(!camp.nearby(Vec2::Y * 15.));
        assert!((12.0..14.0).contains(&camp.facing(Vec2::ZERO)));
        assert!(pitch(Vec2::ZERO, 0., 3, |_| Some(0.)).is_none());
    }

    #[test]
    fn refuses_steep_or_submerged_ground() {
        assert!(pitch(Vec2::ZERO, 0., 0, |p| Some(p.x)).is_none());
        assert!(pitch(Vec2::ZERO, 0., 0, |_| None).is_none());
    }

    #[test]
    fn sleep_always_advances_to_the_next_sunrise() {
        let midnight = 1783987200000.;
        let dawn = |now| sunrise(now, 42.679, 0.65).unwrap();
        let today = dawn(midnight);
        assert!((4.0..5.0).contains(&((today - midnight) / 3600000.)));
        assert_eq!(dawn(today), dawn(midnight + 43200000.));
        assert!(dawn(today) > midnight + 86400000.);
    }
}
