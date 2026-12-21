//! Film-only geometry, batched with the camp props. These characters never
//! enter the expedition journal or the network roster.
use super::*;
use crate::parenthese::{ease, Journey, Tale};
use glam::Vec3Swizzles;

impl Mesh<'_> {
    fn hiker(&mut self, base: Vec3, dir: Vec2, phase: f32, coat: u32, lamp: bool) {
        let front = v(dir.x, 0., dir.y);
        let side = v(dir.y, 0., -dir.x);
        let hips = base + Vec3::Y * (0.89 + 0.039 * (2. * phase).cos());
        let shoulder = hips + front * 0.14 + Vec3::Y * 0.49;
        let head = shoulder + front * 0.055 + Vec3::Y * 0.21;
        self.rod(hips, shoulder, 0.18, coat);
        self.ball(shoulder, v(0.19, 0.115, 0.19), coat, 0.);
        self.ball(
            shoulder - Vec3::Y * 0.16 - front * 0.16,
            v(0.155, 0.24, 0.155),
            0x212733,
            0.,
        );
        self.ball(head, v(0.119, 0.15, 0.119), 0xba825c, 0.);
        self.ball(head + Vec3::Y * 0.08, v(0.14, 0.095, 0.14), 0x232836, 0.);
        if lamp {
            self.ball(
                head + front * 0.134 + Vec3::Y * 0.049,
                Vec3::splat(0.044),
                0xddefff,
                7.,
            );
        }
        for sign in [-1., 1.] {
            let stride = sign * phase.sin();
            let rise = if phase == 0. {
                0.
            } else {
                (phase.cos() * sign).max(0.)
            };
            let hip = hips + side * 0.1 * sign;
            let knee = hip + front * (0.15 + 0.22 * stride) - Vec3::Y * (0.41 - 0.18 * rise);
            let foot = base
                + side * 0.11 * sign
                + front * (0.37 * stride - 0.12)
                + Vec3::Y * (0.095 + 0.31 * rise);
            self.rod(hip, knee, 0.093, 0x29354a);
            self.rod(knee, foot, 0.066, 0x39435c);
            self.rod(foot, foot + front * 0.17, 0.073, 0xc0ad8e);
            let top = shoulder + side * 0.185 * sign;
            let elbow = top - front * (0.11 + 0.15 * stride) - Vec3::Y * 0.27;
            let hand = elbow + front * 0.264 + Vec3::Y * (0.108 - 0.14 * stride);
            self.rod(top, elbow, 0.074, coat);
            self.rod(elbow, hand, 0.055, coat);
            self.ball(hand, Vec3::splat(0.057), 0xc68a64, 0.);
            self.rod(
                hand + Vec3::Y * 0.06,
                hand - front * (0.55 + stride * 0.28) - Vec3::Y * 1.08,
                0.014,
                0x949eab,
            );
        }
    }

    fn wolf(&mut self, p: Vec3, yaw: f32, call: f32, fur: u32) {
        let f = v(yaw.sin(), 0., yaw.cos());
        let s = v(f.z, 0., -f.x);
        let hip = p + Vec3::Y * 0.64 - f * 0.39;
        let shoulder = p + Vec3::Y * 0.73 + f * 0.35;
        self.rod(hip, shoulder, 0.202, fur);
        let head = shoulder + f * (0.245 - 0.14 * call) + Vec3::Y * (0.24 + call * 0.19);
        self.rod(shoulder - Vec3::Y * 0.07, head, 0.178, fur);
        self.ball(head, Vec3::splat(0.159), fur, 0.);
        let muzzle = head + f * (0.26 - 0.11 * call) + Vec3::Y * (-0.059 + call * 0.28);
        self.rod(head, muzzle, 0.086, 0x959daa);
        self.ball(muzzle, Vec3::splat(0.052), 0x181921, 0.);
        self.rod(hip, hip - f * 0.48 - Vec3::Y * 0.38, 0.085, fur);
        for sign in [-1., 1.] {
            let side = s * sign * 0.125;
            self.rod(
                head + side * 0.64,
                head + side + Vec3::Y * 0.24 - f * 0.075,
                0.063,
                fur,
            );
            self.ball(
                head + side * 0.69 + f * 0.13,
                Vec3::splat(0.017),
                0xffb040,
                7.,
            );
            for (root, bend) in [(hip, 0.14), (shoulder, -0.05)] {
                let knee = root + side + f * bend - Vec3::Y * 0.29;
                let foot = root + side + f * (sign * 0.079);
                let paw = v(foot.x, p.y + 0.048, foot.z);
                self.rod(root + side, knee, 0.084, fur);
                self.rod(knee, paw, 0.041, 0xa8aab0);
                self.rod(paw, paw + f * 0.105, 0.042, fur);
            }
        }
    }
}

pub fn scenery(
    parts: &mut Vec<Part>,
    d: &Journey,
    k: Tale,
    eye: Vec3,
    land: impl Fn(Vec2) -> Option<f32>,
    reduced: bool,
) {
    let mut m = Mesh(parts);
    let at = |q: Vec2| land(q).map(|h| v(q.x, h, q.y));
    let t = d.seconds();
    let tick = if reduced { 0. } else { t as f32 };
    let coats = [0xee542e, 0xffbd30, 0x369ed8, 0x45b48f];
    match k {
        Tale::Christmas => m.christmas(d, &land, reduced),
        Tale::Race => {
            for (i, (p, dir, phase)) in d.procession().enumerate() {
                if p.as_vec2().distance(eye.xz()) > 155. {
                    continue;
                }
                if let Some(base) = at(p.as_vec2()) {
                    m.hiker(base, dir.as_vec2(), phase, coats[i % 4], true);
                }
            }
            let p = d.position_at(121., 0.).as_vec2();
            if let Some(base) = at(p).filter(|x| x.distance(eye) < 380.) {
                for sign in [-1., 1.] {
                    let b = base + Vec3::X * sign * 3.4;
                    m.tent(b, 0xf77427, 0.);
                    m.rod(b, b + Vec3::Y * 3., 0.07, 0xffeecc);
                    for i in 0..6 {
                        let q = b + Vec3::Z * (i as f32 * 1.4 - 3.5);
                        m.ball(q + Vec3::Y * 3., Vec3::splat(0.19), 0xffbf57, 7.);
                        if let Some(h) = at(q.xz() + Vec2::X * sign * 2.) {
                            m.hiker(h, -Vec2::X * sign, 0., coats[i % 4], false);
                        }
                    }
                }
            }
        }
        Tale::Bird => {
            let mut last = None;
            for i in 0..7 {
                let q = d.flight_view(k, 218. + i as f64 * 0.22).point.as_vec2();
                if let Some(base) = at(q).filter(|p| p.distance(eye) < 320.) {
                    m.hiker(
                        base,
                        Vec2::new(0.6, -0.8),
                        tick * 4. + i as f32,
                        coats[i % 4],
                        false,
                    );
                    let belt = base + Vec3::Y * 0.96;
                    if let Some(a) = last {
                        m.rod(a, belt, 0.038, 0xff7130);
                    }
                    last = Some(belt);
                }
            }
        }
        Tale::Wolf => {
            let end = d.flight_view(k, 180.).point.as_vec2();
            for (i, offset) in [(-1.6, -4.), (-4., -5.), (1., -6.), (-2.6, -7.)]
                .into_iter()
                .enumerate()
            {
                let q = end + Vec2::new(offset.0, offset.1);
                if let Some(p) = at(q).filter(|p| p.distance(eye) < 95.) {
                    let call =
                        (ease(t, 164. + i as f64, 167. + i as f64) - ease(t, 174., 179.)) as f32;
                    m.wolf(
                        p,
                        0.41 + 0.35 * (tick * 0.71 + i as f32).sin(),
                        call,
                        [0xb6b8bf, 0x818794, 0xd8d7ce, 0x9293a1][i],
                    );
                }
            }
            if (100. ..138.).contains(&t) {
                let q = d.flight_view(k, 117.).point.as_vec2();
                for i in -28..=28 {
                    if let Some(p) =
                        at(q + Vec2::new(i as f32 * 0.95, 2. * (i as f32 * 0.22).sin()))
                    {
                        m.ball(p + Vec3::Y * 0.035, v(1.45, 0.11, 3.4), 0x68a1bd, 8.);
                        m.ball(
                            p + v(0., 0.153, 0.7 * (tick * 2. + i as f32).sin()),
                            v(0.46, 0.024, 0.16),
                            0xb8e6ff,
                            0.,
                        );
                    }
                }
            }
        }
        Tale::Years => {
            let q = d.refuge().as_vec2();
            if (37. ..99.).contains(&t) {
                for i in 0..6 {
                    let p = q + Vec2::new(-16. + (t - 37.) as f32 * 0.82 - i as f32 * 2., 20.);
                    if let Some(h) = at(p) {
                        m.hiker(h, Vec2::X, tick * 5. + i as f32, coats[i % 4], false);
                    }
                }
            }
            // Fresh growth around the abandoned forecourt in the last spring.
            for i in 0..90 {
                let a = i as f32 * 2.4;
                let p = q + Vec2::new(a.sin(), a.cos()) * (23. + (i % 19) as f32);
                let size = ease(t, 196. + (i % 20) as f64, 234.) as f32;
                if size > 0.01 {
                    if let Some(b) = at(p) {
                        let h = (1.5 + (i % 6) as f32) * size;
                        m.rod(b, b + Vec3::Y * h, 0.15 * size, 0x543222);
                        for j in 0..3 {
                            let r = h * (0.3 - 0.05 * j as f32);
                            m.ball(
                                b + Vec3::Y * h * (0.42 + j as f32 * 0.26),
                                v(r, 0.36 * h, r),
                                0x275443,
                                0.44,
                            );
                        }
                    }
                }
            }
        }
        Tale::Aurora | Tale::Mirror | Tale::Lantern => {
            let q = d.flight_view(k, 0.).point.as_vec2() + Vec2::new(6., 0.12);
            if let Some(p) = at(q).filter(|p| p.distance(eye) < 120.) {
                dreamer(m.0, p, crate::parenthese::dream::RETURN + t);
            }
        }
        Tale::Ember => {
            let q = if t < 90. {
                d.flight_view(k, 0.).point.as_vec2() + Vec2::new(1.7, -0.58)
            } else {
                d.flight_view(k, 173.).point.as_vec2() + Vec2::new(-2., -0.6)
            };
            if let Some(p) = at(q).filter(|p| p.distance(eye) < 165.) {
                dreamer(m.0, p + v(1.65, 0., 0.), 0.);
                dreamer(m.0, p + v(1.35, 0., 1.24), 0.);
                for i in 0..120 {
                    let a = i as f32 * 2.4 + tick * 1.34;
                    let h = (i as f32 * 0.183 + tick * 1.73) % 12.;
                    let r = 0.16 + 0.09 * h;
                    m.ball(
                        p + v(r * a.sin(), h, r * a.cos()),
                        v(0.014, 0.039, 0.014),
                        0xff8421,
                        7.,
                    );
                }
            }
        }
        Tale::Drop if (27. ..183.).contains(&t) => {
            // Project a ribbon of foam on the same spline as the falling water.
            let step = 0.12;
            let start = (t / step).floor() as i32;
            let ribbon = |s: f64| {
                let shot = d.flight_view(k, s);
                at(shot.point.as_vec2())
            };
            for i in (start - 44)..(start + 149) {
                let s = i as f64 * step;
                if !(32. ..175.).contains(&s) {
                    continue;
                }
                if let (Some(p), Some(q)) = (ribbon(s), ribbon(s + step)) {
                    let flow = q - p;
                    let across = flow.cross(Vec3::Y).normalize_or_zero();
                    let width = (0.89 + ease(s, 40., 115.) as f32 * 1.52)
                        * (1. + 0.19 * (s as f32 * 1.8).sin());
                    let mid = (p + q) * 0.5;
                    m.shape(
                        mid,
                        Mat3::from_cols(across * width, Vec3::Y * 0.23, flow * 1.15),
                        0x468eaa,
                        8.,
                    );
                    // Break foam into streaks aligned with the current. Avoid
                    // two regular rows along the banks even while paused.
                    let seed = i as f32 * 2.39996;
                    for lane in 0..3 {
                        let j = seed + lane as f32 * 2.07;
                        let shift = (tick * 1.72 + j * 4.8).sin();
                        let u = (tick * 1.8 + j.sin()).rem_euclid(1.);
                        let r = (0.03 + 0.053 * j.cos().abs())
                            * (0.2 + 0.8 * (std::f32::consts::PI * u).sin());
                        let center = mid
                            + across * (0.77 * width * j.sin() + 0.13 * shift)
                            + Vec3::Y * 0.213
                            + flow * (u - 0.5);
                        m.shape(
                            center,
                            Mat3::from_cols(across * r, Vec3::Y * r * 0.64, flow * (r * 2.3)),
                            0xd0f4ff,
                            0.,
                        );
                    }
                }
            }
        }
        _ => (),
    }
}
