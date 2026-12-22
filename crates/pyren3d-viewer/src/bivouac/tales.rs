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

    // The local forward axis follows each bone. Taper gives the ears,
    // cheek ruffs and brush a pointed silhouette against the night sky.
    fn wolf(
        &mut self,
        p: Vec3,
        yaw: f32,
        call: f32,
        stride: Option<f32>,
        fur: u32,
        land: &impl Fn(Vec2) -> Option<f32>,
    ) {
        let f = v(yaw.sin(), 0., yaw.cos());
        let y = Vec3::Y;
        let s = y.cross(f);
        let dark = 0x323346;
        let pale = 0xddd4bd;
        let nose = 0x171724;
        let mut muscle = |a: Vec3, b: Vec3, w: f32, h: f32, color, taper: f32| {
            let d = b - a;
            let axis = d.normalize();
            let up = axis.cross(s).normalize();
            self.shape(
                (a + b) * 0.5,
                Mat3::from_cols(up.cross(axis) * w, up * h, d * 0.55),
                color,
                17. + taper,
            );
        };
        let hip = p + y * 0.69 - f * 0.39;
        let chest = p + y * 0.73 + f * 0.33;
        muscle(hip - f * 0.17, chest + f * 0.14, 0.192, 0.219, fur, -0.12);
        muscle(
            hip + y * 0.132 - f * 0.08,
            chest + y * 0.14,
            0.16,
            0.111,
            dark,
            -0.1,
        );
        muscle(
            chest + y * 0.19,
            chest + f * 0.1 - y * 0.26,
            0.193,
            0.18,
            fur,
            0.18,
        );
        let h = chest + f * (0.36 - 0.18 * call) + y * (0.237 + 0.174 * call);
        muscle(chest - y * 0.055, h, 0.191, 0.202, fur, 0.29);
        muscle(
            chest + f * 0.17 - y * 0.164,
            h + f * 0.055,
            0.12,
            0.117,
            pale,
            0.28,
        );
        let angle = call * 1.04 - 0.08;
        let face = f * angle.cos() + y * angle.sin();
        let brow = y * angle.cos() - f * angle.sin();
        muscle(h - face * 0.161, h + face * 0.134, 0.147, 0.152, fur, 0.12);
        let snout = h + face * 0.296 - brow * 0.039;
        muscle(h + face * 0.05, snout, 0.085, 0.075, pale, 0.32);
        muscle(
            snout - face * 0.038,
            snout + face * 0.034,
            0.055,
            0.042,
            nose,
            0.05,
        );
        let jaw = snout - brow * (0.065 + 0.072 * call) - face * 0.021;
        muscle(h - brow * 0.082, jaw, 0.062, 0.032, pale, 0.33);
        muscle(h - brow * 0.051, jaw + brow * 0.03, 0.054, 0.03, nose, 0.4);
        let tail = hip - f * 0.47 - y * 0.27;
        muscle(hip - f * 0.075, tail, 0.091, 0.11, fur, -0.12);
        muscle(
            tail + f * 0.105 + y * 0.08,
            tail - f * 0.252 - y * 0.282,
            0.105,
            0.112,
            dark,
            0.49,
        );
        for sign in [-1., 1.] {
            let side = s * sign;
            let ear = h + side * 0.086 + brow * 0.073 - face * 0.058;
            let tip = ear + side * 0.06 + brow * 0.202 - face * 0.051;
            muscle(ear, tip, 0.059, 0.054, fur, 0.81);
            muscle(
                ear + face * 0.044,
                tip + face * 0.007 - brow * 0.031,
                0.035,
                0.021,
                dark,
                0.73,
            );
            muscle(
                h + side * 0.101,
                h + side * 0.179 - face * 0.1 - brow * 0.142,
                0.066,
                0.094,
                fur,
                0.68,
            );
            let eye = h + side * 0.088 + face * 0.105 + brow * 0.02;
            muscle(
                eye - face * 0.037,
                eye + face * 0.035,
                0.039,
                0.023,
                dark,
                0.2,
            );
            muscle(
                eye + face * 0.031,
                eye + face * 0.043,
                0.015,
                0.009,
                0xffbd51,
                0.1,
            );
            for fore in [false, true] {
                let root = if fore { chest } else { hip } + side * 0.113;
                let q = root + f * (if fore { 0.066 } else { -0.134 } + sign * 0.069);
                // Opposite diagonals advance together. Lift only the swinging paw.
                let cycle = stride.unwrap_or_default();
                let diagonal = if fore { sign } else { -sign };
                let q = q + f * (0.31 * cycle.sin() * diagonal);
                let lift = if stride.is_some() {
                    (diagonal * cycle.cos()).max(0.) * 0.16
                } else {
                    0.
                };
                let paw = v(q.x, land(q.xz()).unwrap_or(p.y) + 0.043 + lift, q.z);
                let knee = root.lerp(paw, 0.44) + f * if fore { -0.08 } else { 0.139 };
                let hock = knee.lerp(paw, 0.57) - f * if fore { 0.016 } else { 0.122 };
                muscle(
                    root + y * 0.105,
                    knee,
                    0.089,
                    if fore { 0.107 } else { 0.144 },
                    fur,
                    0.38,
                );
                muscle(knee, hock, 0.052, 0.065, fur, 0.29);
                muscle(hock, paw, 0.037, 0.042, pale, 0.15);
                muscle(paw - f * 0.05, paw + f * 0.104, 0.049, 0.043, dark, 0.05);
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
            // Follow the bird from behind as it leaves the thermal.
            if !reduced && (132. ..207.).contains(&t) {
                let shot = d.flight_view(k, t);
                let a = shot.bearing.to_radians() as f32;
                let b = shot.pitch.to_radians() as f32;
                let f = v(a.sin(), 0., a.cos());
                let side = Vec3::Y.cross(f);
                let ahead = f * b.cos() + Vec3::Y * b.sin();
                let u = (ease(t, 132., 155.) - ease(t, 178., 207.)) as f32;
                let bank = (tick * 0.24).sin() * 0.32;
                let center = eye
                    + ahead * (7. + 34. * (1. - u))
                    + side * (3. * bank + 55. * (1. - u).powi(3));
                m.rod(center - f * 0.46, center + f * 0.33, 0.12, 0x372d31);
                m.ball(center + f * 0.38, v(0.096, 0.103, 0.14), 0xd79453, 0.);
                for sign in [-1., 1.] {
                    let wing = side * sign + Vec3::Y * (sign * bank + 0.09 * (tick * 2.).sin());
                    let elbow = center + wing * 0.74 + f * 0.09;
                    let tip = center + wing * 1.35 - f * 0.09;
                    // Broad overlapping coverts carry the silhouette when the
                    // bird banks edge-on. Only the outer primaries separate.
                    for (a, b, chord) in [(center, elbow, 0.25), (elbow, tip, 0.18)] {
                        let span = b - a;
                        let normal = span.cross(f).normalize();
                        m.shape(
                            (a + b) * 0.5 - f * 0.11,
                            Mat3::from_cols(f * chord, normal * 0.058, span * 0.71),
                            0x302937,
                            0.12,
                        );
                    }
                    for j in 0..6 {
                        let x = j as f32 / 5.;
                        let root = elbow.lerp(tip, 0.32 + 0.61 * x) - f * 0.06;
                        let feather = wing * (0.14 + 0.21 * x) - f * (0.32 - 0.18 * x);
                        let normal = feather.cross(f).normalize();
                        m.shape(
                            root + feather * 0.5,
                            Mat3::from_cols(
                                normal.cross(feather).normalize() * 0.066,
                                normal * 0.024,
                                feather * 0.62,
                            ),
                            0x211e2c,
                            0.37,
                        );
                    }
                    m.rod(
                        center - f * 0.25 + side * sign * 0.09,
                        center - f * 0.84,
                        0.074,
                        0x30293b,
                    );
                }
            }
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
            // The two scouts overtake the camera and pull ahead on the climb.
            if (100. ..152.).contains(&t) && !reduced {
                for (i, side) in [-1., 1.].into_iter().enumerate() {
                    let lead = -7.
                        + 12. * ease(t, 101. + 5. * i as f64, 116. + 4. * i as f64)
                        + 63. * ease(t, 130., 152.);
                    let here = d.flight_view(k, t).point.as_vec2();
                    let dir =
                        (d.flight_view(k, t + 0.15).point.as_vec2() - here).normalize_or_zero();
                    let q = here
                        + dir * lead as f32
                        + Vec2::new(dir.y, -dir.x) * side * (1.55 + 0.43 * (tick * 0.68).sin());
                    if let Some(p) = at(q) {
                        m.wolf(
                            p,
                            dir.x.atan2(dir.y),
                            0.,
                            Some(tick * 15. + side),
                            [0x99979a, 0x737580][i],
                            &land,
                        );
                    }
                }
            }
            let end = d.flight_view(k, 180.).point.as_vec2();
            for (i, offset) in [(-1.6, -4.), (-4., -5.), (1., -6.), (-2.6, -7.)]
                .into_iter()
                .enumerate()
            {
                let q = end + Vec2::new(offset.0, offset.1);
                if let Some(p) = at(q).filter(|p| p.distance(eye) < 95.) {
                    let start = [165., 167., 170., 171.8][i];
                    let call = (ease(t, start - 0.6, start + 0.65)
                        - ease(t, start + 3.1, start + 4.9)) as f32;
                    m.wolf(
                        p,
                        [-0.55, 1.26, -0.83, 0.96][i] + 0.087 * (tick * 0.71 + i as f32).sin(),
                        call,
                        None,
                        [0x99979a, 0x737580, 0xb7afa2, 0x80828b][i],
                        &land,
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
