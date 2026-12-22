//! Ground lighting for the local walker and nearby public avatars. Distant
//! lenses use the depth-tested night lights even beyond the body mesh LOD.
use glam::{Mat4, Vec2, Vec3, Vec3Swizzles};

#[derive(Clone, Copy)]
pub struct Lamp {
    lens: Vec3,
    forward: Vec2,
    mode: f32,
}

impl Lamp {
    pub fn new(mode: u8, feet: Vec3, heading: f32, head: Option<Mat4>) -> Option<Self> {
        if !(1..=3).contains(&mode) {
            return None;
        }
        let (s, c) = heading.to_radians().sin_cos();
        let course = Vec2::new(s, c);
        // Same lens as Kit::front_light. Clear the glass by a few mm.
        let (lens, forward) = if let Some(head) = head {
            let at = head.transform_point3(Vec3::new(0., 1.708, 0.163));
            let dir = head.transform_vector3(Vec3::Z).xz();
            (at, dir.try_normalize().unwrap_or(course))
        } else {
            (feet + Vec3::new(s * 0.163, 1.708, c * 0.163), course)
        };
        Some(Self {
            lens,
            forward,
            mode: mode.into(),
        })
    }

    fn glow(self, eye: Vec3) -> [f32; 4] {
        let towards = (eye - self.lens).normalize_or_zero().xz();
        let facing = self.forward.dot(towards).max(0.);
        self.lens
            .extend((0.42 + 0.43 * self.mode) * (0.32 + 0.68 * facing))
            .to_array()
    }

    fn beam(self, ground: &impl Fn(Vec2) -> Option<f32>) -> Beam {
        // Aim a few steps up or down the actual trail, not at sea level.
        let reach = 4. + self.mode;
        let target = self.lens.xz() + self.forward * reach;
        let dy = ground(target).map_or(-1.7, |h| h - self.lens.y);
        let dir =
            Vec3::new(self.forward.x, (dy / reach).clamp(-1.5, 1.), self.forward.y).normalize();
        [
            self.lens.extend(6. + self.mode * 6.).to_array(),
            dir.extend(0.13 + self.mode * 0.14).to_array(),
        ]
    }
}

// Source xyz and range, then unit direction and intensity. A zero range
// terminates the packed list in the fragment shader.
type Beam = [[f32; 4]; 2];
pub type Beams = [Beam; 4];

pub fn prepare(
    local: Option<Lamp>,
    peers: &mut [Lamp],
    eye: Vec3,
    ground: impl Fn(Vec2) -> Option<f32>,
    lights: &mut Vec<[f32; 4]>,
) -> Beams {
    let distance = |lamp: &Lamp| lamp.lens.distance_squared(eye);
    peers.sort_unstable_by(|a, b| distance(a).total_cmp(&distance(b)));
    let mut beams = Beams::default();
    let mut slots = beams.iter_mut();
    for lamp in local.into_iter().chain(peers.iter().copied()) {
        // No billboard in front of the wearer's own eyes.
        if distance(&lamp) > 0.6 * 0.6 {
            lights.push(lamp.glow(eye));
        }
        if distance(&lamp) < 110. * 110. {
            if let Some(slot) = slots.next() {
                *slot = lamp.beam(&ground);
            }
        }
    }
    beams
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn switch_power_and_aim_follow_the_head_and_the_slope() {
        let at = Vec3::new(12., 2000., 34.);
        assert!(Lamp::new(0, at, 0., None).is_none());
        assert!(Lamp::new(4, at, 0., None).is_none());
        let head = Mat4::from_translation(at) * Mat4::from_rotation_y(std::f32::consts::FRAC_PI_2);
        let mut last = 0.;
        for mode in 1..=3 {
            let lamp = Lamp::new(mode, at, 0., Some(head)).unwrap();
            let [p, d] = lamp.beam(&|q| {
                assert!(q.x > 16. && (q.y - 34.).abs() < 0.001);
                Some(2003.)
            });
            assert!((p[0] - 12.163).abs() < 0.001);
            assert_eq!(p[3], 6. + 6. * mode as f32);
            assert!(d[0] > 0.9 && d[1] > 0. && d[3] > last);
            last = d[3];
            assert!(lamp.beam(&|_| None)[1][1] < 0.);
            assert!(lamp.glow(at + Vec3::X * 5.)[3] > lamp.glow(at - Vec3::X * 5.)[3]);
        }
    }

    #[test]
    fn keep_the_local_beam_and_nearest_peers_but_show_every_distant_lens() {
        let lamp = |x| Lamp::new(2, Vec3::X * x, 0., None).unwrap();
        let mut peers = [lamp(180.), lamp(5.), lamp(4.), lamp(2.), lamp(3.)];
        let mut lights = vec![];
        let beams = prepare(
            Some(lamp(0.)),
            &mut peers,
            Vec3::Y * 1.7,
            |_| Some(0.),
            &mut lights,
        );
        assert_eq!(beams.map(|b| b[0][0]), [0., 2., 3., 4.]);
        assert_eq!(lights.len(), 5);
        assert!(lights.iter().all(|l| (0.0..=2.).contains(&l[3])));
        assert_eq!(lights[4][0], 180.);
        lights.clear();
        let empty = prepare(None, &mut [], Vec3::ZERO, |_| None, &mut lights);
        assert_eq!(empty, Beams::default());
        assert!(lights.is_empty());
    }
}
