//! A tiny articulated foreground subject. Keep its angular size as the
//! near plane moves out over deep valleys, using the same basis as the lens.
use super::*;

pub struct Firefly {
    tail: Vec3,
    right: Vec3,
    up: Vec3,
    forward: Vec3,
    beat: f32,
    power: f32,
}

impl Firefly {
    pub fn new(eye: Vec3, forward: Vec3, clearance: f32, fov: f32, t: f32) -> Self {
        let right = Vec3::Y.cross(forward).normalize();
        let up = forward.cross(right);
        let depth = (clearance * 0.055).clamp(1.05, 70.);
        let scale = depth * (0.5 * fov.to_radians()).tan();
        let sway = (t * 1.17).sin() * 0.10 + (t * 0.52).sin() * 0.07;
        let rise = 0.052 * (t * 1.81).sin() - 0.29;
        let tail = eye + forward * depth + (right * sway + up * rise) * scale;
        Self {
            tail,
            right: right * scale,
            up: up * scale,
            forward: forward * scale,
            beat: (t * 38.).sin(),
            power: 0.66 + 0.32 * (t * 3.4).sin(),
        }
    }

    pub fn glow(&self) -> [f32; 4] {
        self.tail.extend(3. + self.power).to_array()
    }

    pub fn light(&self) -> [f32; 4] {
        self.tail.extend(-self.power * 0.7).to_array()
    }

    pub fn draw(&self, parts: &mut Vec<Part>) {
        let mut m = Mesh(parts);
        let thorax = self.tail + self.up * 0.027 + self.forward * 0.04;
        m.rod(
            self.tail,
            thorax + self.up * 0.012,
            0.012 * self.up.length(),
            0x51371e,
        );
        // Vary the abdomen smoothly along with the halo and ground light.
        let bulb = 0xff0030 + (((165. + 80. * self.power) as u32) << 8);
        m.ball(self.tail, Vec3::splat(0.016 * self.up.length()), bulb, 7.);
        for sign in [-1., 1.] {
            let wing = self.right * sign * 0.052 + self.up * (0.018 + self.beat * 0.031)
                - self.forward * 0.017;
            m.shape(
                thorax + wing * 0.9,
                Mat3::from_cols(self.forward * 0.019, self.up * 0.006, wing),
                0xa19165,
                7.,
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn wings_bats_and_light_follow_the_film_clock() {
        for clearance in [1., 70., 1600.] {
            let eye = Vec3::new(2200., 3450., -3010.);
            let insect = crate::bivouac::Firefly::new(eye, Vec3::Z, clearance, 61., 1.);
            assert!((insect.tail - eye).z > (clearance * 0.04).clamp(0.4, 50.));
            assert!(insect.glow()[3] > 3. && insect.light()[3] < 0.);
            let mut parts = Vec::new();
            insect.draw(&mut parts);
            assert_eq!(parts.len(), 4);
            super::super::swoop(&mut parts, eye, Vec3::Z, 0.);
            assert_eq!(parts.len(), 11);
            super::super::bats(&mut parts, eye, 1.);
            assert!(parts.len() > 20);
        }
    }
}
