use super::*;
use crate::parenthese::{ease, Journey};
use glam::Vec3Swizzles;

const RED: u32 = 0xf82934;
const GOLD: u32 = 0xffb737;
const FUR: u32 = 0xfff3d9;
const BOOT: u32 = 0x251923;

impl Mesh<'_> {
    fn gift(&mut self, p: Vec3) {
        self.ball(p, v(0.27, 0.22, 0.24), 0x07926b, 6.);
        for axis in [Vec3::X, Vec3::Z] {
            self.rod(
                p - axis * 0.27 + Vec3::Y * 0.23,
                p + axis * 0.27 + Vec3::Y * 0.23,
                0.026,
                GOLD,
            );
            for sign in [-1., 1.] {
                let edge = p + axis * sign * 0.255;
                self.rod(edge - Vec3::Y * 0.2, edge + Vec3::Y * 0.22, 0.027, GOLD);
            }
        }
        for sign in [-1., 1.] {
            self.ball(
                p + v(sign * 0.058, 0.274, 0.),
                v(0.067, 0.041, 0.046),
                GOLD,
                7.,
            );
        }
    }

    fn santa(&mut self, feet: Vec3, f: Vec3, sit: f32, step: f32, bend: f32, carry: bool) {
        let y = Vec3::Y;
        let side = y.cross(f);
        let hip = feet + y * (0.69 - sit * 0.25 - bend * 0.22);
        let chest = hip + y * (0.43 - bend * 0.1) + f * bend * 0.23;
        self.ball(hip + y * 0.12, v(0.35, 0.34, 0.35), RED, 0.);
        self.ball(hip + y * 0.18, v(0.36, 0.07, 0.36), BOOT, 0.);
        self.ball(hip + y * 0.18 + f * 0.35, Vec3::splat(0.07), GOLD, 0.);
        self.rod(hip, chest, 0.335, RED);
        self.ball(chest, v(0.31, 0.24, 0.31), RED, 0.);
        let head = chest + y * 0.34 + f * (0.055 + bend * 0.1);
        self.ball(head, Vec3::splat(0.207), 0xffb37b, 0.);
        self.ball(
            head - y * 0.166 + f * 0.115,
            v(0.222, 0.234, 0.222),
            FUR,
            0.,
        );
        self.ball(head + f * 0.209, Vec3::splat(0.066), 0xf08b60, 0.);
        self.ball(head + y * 0.14, v(0.244, 0.072, 0.244), FUR, 0.);
        self.ball(head + y * 0.24, v(0.222, 0.155, 0.222), RED, 0.);
        let tip = head + y * 0.235 - f * 0.335;
        self.rod(head + y * 0.32, tip, 0.11, RED);
        self.ball(tip, Vec3::splat(0.094), FUR, 0.);
        for sign in [-1., 1.] {
            let s = side * sign;
            self.ball(
                head + f * 0.183 + s * 0.085 + y * 0.052,
                Vec3::splat(0.023),
                BOOT,
                0.,
            );
            let knee = hip + s * 0.143 + f * (0.14 + sit * 0.22 + step * sign * 0.12)
                - y * (0.31 - sit * 0.21);
            let foot = feet + s * 0.14 + f * (0.35 * sit + step * sign * 0.23) + y * 0.085;
            self.rod(hip + s * 0.14, knee, 0.127, RED);
            self.rod(knee, foot, 0.112, BOOT);
            self.rod(foot, foot + f * 0.21, 0.106, BOOT);
            let shoulder = chest + s * 0.23;
            let hand = chest + s * 0.312 + f * (if carry { 0.46 } else { 0.32 })
                - y * (0.11 + 0.46 * bend);
            self.rod(shoulder, hand, 0.106, RED);
            self.ball(hand - f * 0.065, Vec3::splat(0.105), FUR, 0.);
            self.ball(hand, Vec3::splat(0.098), BOOT, 0.);
        }
        if carry {
            self.gift(chest + f * 0.48 - y * (0.11 + 0.46 * bend));
        }
    }

    fn reindeer(&mut self, p: Vec3, f: Vec3, phase: f32, air: f32, lead: bool) {
        let y = Vec3::Y;
        let side = y.cross(f);
        let body = p + y * (0.88 + 0.055 * phase.sin() * air);
        self.rod(body - f * 0.62, body + f * 0.52, 0.262, 0xa86339);
        self.ball(body + f * 0.31, v(0.26, 0.337, 0.26), 0xb47148, 0.);
        self.rod(
            body + f * 0.47 - y * 0.16,
            body + f * 0.68 + y * 0.35,
            0.147,
            FUR,
        );
        self.ball(body - f * 0.52 + y * 0.08, Vec3::splat(0.118), FUR, 0.);
        let head = body + f * 0.72 + y * (0.54 + 0.046 * phase.cos());
        self.rod(body + f * 0.31, head, 0.182, 0xc17b4b);
        self.rod(
            body + f * 0.43 + y * 0.14,
            body + f * 0.57 + y * 0.32,
            0.209,
            RED,
        );
        self.ball(body + f * 0.699 + y * 0.132, Vec3::splat(0.065), GOLD, 7.);
        self.ball(head, Vec3::splat(0.208), 0xbf7547, 0.);
        let muzzle = head + f * 0.265 - y * 0.08;
        self.rod(head, muzzle, 0.128, 0xecc496);
        self.ball(
            muzzle,
            Vec3::splat(0.073),
            if lead { RED } else { BOOT },
            if lead { 7. } else { 0. },
        );
        for sign in [-1., 1.] {
            let s = side * sign;
            self.ball(
                head + s * 0.148 + f * 0.118 + y * 0.039,
                Vec3::splat(0.04),
                BOOT,
                0.,
            );
            self.rod(head + s * 0.12, head + s * 0.36 + y * 0.18, 0.069, 0x985737);
            let root = head + s * 0.091 + y * 0.12;
            let fork = root + s * 0.27 + y * 0.31 - f * 0.235;
            self.rod(root, fork, 0.038, 0xeabd82);
            self.rod(fork, fork + y * 0.317 + f * 0.083, 0.029, 0xeabd82);
            for j in [0., 0.14] {
                self.rod(
                    fork + y * j,
                    fork + y * (j + 0.16) + f * 0.17,
                    0.023,
                    0xffdb9c,
                );
            }
            for end in [-1., 1.] {
                let stride = sign * end * air * phase.sin();
                let hip = body + f * (0.354 * end) + s * 0.154;
                let knee = hip - y * 0.37 + f * (stride * 0.18 + 0.09 * end);
                let hoof = p
                    + f * (0.36 * end + stride * 0.42)
                    + s * 0.154
                    + y * (0.063 + air * (0.2 + 0.156 * sign * end * phase.cos()));
                self.rod(hip, knee, 0.086, 0x945339);
                self.rod(knee, hoof, 0.051, 0x633939);
                self.ball(hoof, v(0.072, 0.072, 0.088), BOOT, 0.);
            }
        }
    }

    pub(super) fn christmas(
        &mut self,
        d: &Journey,
        land: &impl Fn(Vec2) -> Option<f32>,
        reduced: bool,
    ) {
        let height = |p| land(p).unwrap_or_default();
        let pose = d.sleigh(height);
        let p = pose.base;
        let f = pose.forward;
        let s = Vec3::Y.cross(f);
        let y = Vec3::Y;
        let air = pose.airborne;
        let t = if reduced { 0. } else { d.seconds() as f32 };
        let on_ground = |q: Vec3| v(q.x, height(q.xz()), q.z);
        let contact = |q: Vec3| on_ground(q).lerp(q, air);
        // The dust leaves both runners, thinning out as it falls behind.
        if air > 0.02 {
            for i in 0..96 {
                let seed = i as f32 * 2.39996;
                let u = (seed + t * 0.69).fract();
                let spread = 0.12 + u * 0.65;
                let center = p - f * (1.15 + u * 7.5)
                    + s * (0.39 * if i % 2 == 0 { 1. } else { -1. } + spread * seed.cos())
                    + y * (0.19 + spread * seed.sin() - 0.45 * u * u);
                let r = air * (1. - u) * (0.03 + 0.019 * (seed + t * 3.).sin());
                let color = if i % 3 == 0 { 0xffcc55 } else { 0xffefb8 };
                self.ball(center, Vec3::splat(r), color, 7.);
                if i % 5 == 0 {
                    self.ball(center, v(r * 0.4, r * 3.4, r * 0.4), color, 7.);
                    self.ball(center, v(r * 2.2, r * 0.4, r * 2.2), color, 7.);
                }
            }
        }
        let first = self.0.len();
        for sign in [-1., 1.] {
            let rail = p + s * 0.49 * sign;
            let a = contact(rail - f * 1.24) + y * 0.06;
            let b = contact(rail + f * 1.24) + y * 0.06;
            self.rod(a, b, 0.071, GOLD);
            self.rod(b, b + f * 0.22 + y * 0.28, 0.062, GOLD);
            for end in [-1., 1.] {
                let pin = rail + f * end * 0.72;
                self.rod(contact(pin), pin + y * 0.49, 0.067, GOLD);
            }
            self.rod(
                rail - f * 1.19 + y * 0.92,
                rail + f * 1.16 + y * 0.52,
                0.158,
                RED,
            );
            self.rod(
                rail - f * 1.21 + y * 1.07,
                rail + f * 1.16 + y * 0.68,
                0.046,
                GOLD,
            );
            self.ball(rail + f * 1.16 + y * 0.68, Vec3::splat(0.081), GOLD, 7.);
        }
        self.shape(
            p + y * 0.41,
            Mat3::from_cols(s * 0.61, y * 0.186, f * 1.21),
            RED,
            6.,
        );
        self.ball(p - f * 0.68 + y * 0.94, v(0.484, 0.56, 0.484), 0xb36539, 0.);
        self.gift(p - f * 0.68 + y * 1.43);
        for i in 0..3 {
            let q = contact(p + f * (2.52 + i as f32 * 1.97));
            self.reindeer(q, f, t * 7. + i as f32 * 2., air, i == 2);
            for sign in [-1., 1.] {
                let collar = q + f * 0.43 + y * 1.1 + s * 0.235 * sign;
                let back = if i == 0 {
                    p + f * 1.16 + y * 0.68 + s * 0.49 * sign
                } else {
                    contact(q - f * 1.97) + y * 0.91 + s * 0.31 * sign
                };
                self.rod(back, collar, 0.021, GOLD);
            }
        }
        let stop = pose.stop;
        let n = v(stop.normal.x, 0., stop.normal.y);
        let dest =
            on_ground(v(stop.site.x, 0., stop.site.y) + n * if stop.camp { 1.35 } else { 0.42 });
        let local = pose.local as f64;
        let walk = (ease(local, -7., -1.) - ease(local, 2., 7.)) as f32;
        let down = (ease(local, -8., -6.) - ease(local, 7., 8.)) as f32;
        let bend = (ease(local, -1., 0.) - ease(local, 0.6, 1.6)) as f32;
        let sit = p + f * 0.35 + y * 0.31;
        let start = on_ground(p + f * 0.35 - n * 1.1);
        let end = dest + n * 0.71;
        let standing = on_ground(start.lerp(end, walk)).lerp(end, bend);
        let turn = (ease(local, 1., 2.) - ease(local, 6., 7.)) as f32;
        let facing =
            glam::Quat::from_rotation_y((2. * turn - down) * std::f32::consts::FRAC_PI_2) * f;
        self.santa(
            sit.lerp(standing, down),
            facing,
            1. - down,
            (walk * 19.).sin(),
            bend,
            (-8. ..0.).contains(&local),
        );
        if local >= 0. {
            self.gift(dest + y * 0.225);
        }
        // Give the travelling party a moonlit fill without changing other wildlife.
        for part in &mut self.0[first..] {
            if part.origin[3] == 0. {
                part.origin[3] = 15.;
            }
            if part.origin[3] == 6. {
                part.origin[3] = 16.;
            }
        }
        if stop.camp && pose.local.abs() < 20. {
            for sign in [-1., 1.] {
                let bed = on_ground(v(stop.site.x + 1.85 * sign, 0., stop.site.y));
                super::dreamer(self.0, bed, crate::parenthese::dream::RETURN + t as f64);
            }
        }
    }
}

/// Hang each strand just outside the surveyed walls, below the eaves.
pub fn garlands(parts: &mut Vec<Part>, base: Vec3, model: &crate::buildings::Model) {
    let mut m = Mesh(parts);
    for wing in &model.wings {
        let x = v(wing.axis.x, 0., wing.axis.y);
        let z = x.cross(Vec3::Y);
        let top = base + wing.center + Vec3::Y * (wing.eave - 0.18);
        for sign in [-1., 1.] {
            for (along, out, half, depth) in [(x, z, wing.x, wing.z), (z, x, wing.z, wing.x)] {
                let count = (half * 4.).ceil() as usize;
                let spans = (half / 1.9).round().max(1.);
                let mut last = None;
                for i in 0..=count {
                    let u = i as f32 / count as f32;
                    let sag = (u * spans * std::f32::consts::PI).sin().abs() * 0.32;
                    let point = top + along * ((2. * u - 1.) * half) + out * sign * (depth + 0.14)
                        - Vec3::Y * sag;
                    if let Some(prev) = last {
                        m.rod(prev, point, 0.016, 0x263031);
                    }
                    last = Some(point);
                    let color = [0xffc054, 0xffe6aa, 0xff673a, 0xffde86, 0x65efce][i % 5];
                    m.ball(point - Vec3::Y * 0.055, v(0.063, 0.085, 0.063), color, 7.);
                }
            }
        }
    }
}

#[test]
fn both_huts_have_lamps_and_the_team_uses_opaque_materials() {
    for id in ["way/220270171", "way/1190012180"] {
        let model = crate::buildings::model(id).unwrap();
        let mut parts = Vec::new();
        garlands(&mut parts, Vec3::ZERO, &model);
        assert!(parts.iter().filter(|p| p.origin[3] == 7.).count() > 30);
        assert!(parts.len() < 2048);
    }
    use crate::parenthese::{Story, Tale};
    let projection = LocalProjection::local_equirectangular(0.615, 42.66);
    let mut journey = Journey::from_trails(Story::Tale(Tale::Christmas), &[], projection).unwrap();
    let mut parts = Vec::new();
    for time in [10., 42., 68., 162.] {
        journey.seek(time);
        parts.clear();
        Mesh(&mut parts).christmas(&journey, &|_| Some(2000.), false);
        assert!(parts.iter().all(|p| !(13. ..=14.).contains(&p.origin[3])));
        assert!(parts.iter().any(|p| p.origin[3] == 15.));
        assert!(parts.iter().any(|p| p.origin[3] == 16.));
        let stars = parts.iter().filter(|p| p.origin[3] == 7.).count();
        assert_eq!(stars > 90, time == 10. || time == 68.);
    }
}
