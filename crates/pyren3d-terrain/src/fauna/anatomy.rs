//! Articulated volumes. X is anatomical right, Y up, Z forward.
//! Each local basis maps a shared unit mesh to one tapered muscle or feather.
use super::{Animal, Species::*};
use glam::{vec3 as v, Mat3, Vec3};

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
pub struct Part {
    pub origin: [f32; 4],
    pub x: [f32; 4],
    pub y: [f32; 4],
    pub z: [f32; 4],
}
struct Body<'a> {
    root: Vec3,
    frame: Mat3,
    parts: &'a mut Vec<Part>,
    tint: f32,
    detail: bool,
    close: bool,
    cinema: bool,
}
impl Body<'_> {
    fn volume(&mut self, center: Vec3, basis: Mat3, color: u32, taper: f32) {
        let m = self.frame * basis;
        let c = self.root + self.frame * center;
        self.parts.push(Part {
            origin: c.extend(taper).to_array(),
            x: m.x_axis
                .extend(((color >> 16) & 255) as f32 / 255. * self.tint)
                .to_array(),
            y: m.y_axis
                .extend(((color >> 8) & 255) as f32 / 255. * self.tint)
                .to_array(),
            z: m.z_axis
                .extend((color & 255) as f32 / 255. * self.tint)
                .to_array(),
        });
    }
    fn ball(&mut self, c: Vec3, r: Vec3, color: u32) {
        self.volume(c, Mat3::from_diagonal(r), color, 0.);
    }
    // Rounded endpoints and an elliptical cross section. Positive taper
    // narrows the distal end along the longitudinal axis.
    fn link(&mut self, a: Vec3, b: Vec3, w: f32, h: f32, color: u32, taper: f32) {
        let d = b - a;
        let z = d.normalize_or(Vec3::Z);
        let x = if z.x.abs() > 0.96 {
            Vec3::Y.cross(z)
        } else {
            Vec3::X - z * z.x
        }
        .normalize();
        let m = Mat3::from_cols(
            x * w,
            z.cross(x) * h,
            z * (0.5 * d.length() + 0.46 * w.min(h)),
        );
        self.volume((a + b) * 0.5, m, color, taper);
    }
    fn raptor(&mut self, a: &Animal, t: f32) {
        let beard = a.species == Bearded;
        let dark = if beard { 0x292c33 } else { 0x382d28 };
        let mantle = if beard { 0x4a4b51 } else { 0xab8157 };
        let breast = if beard { 0xc0793d } else { 0xb69062 };
        let head = if beard { 0xe7b575 } else { 0xe2d6be };
        self.link(
            v(0., 0., -0.28),
            v(0., 0.03, 0.31),
            0.117,
            0.115,
            breast,
            -0.16,
        );
        self.link(
            v(0., 0.05, -0.28),
            v(0., 0.08, 0.24),
            0.108,
            0.085,
            mantle,
            0.,
        );
        self.link(
            v(0., 0.01, 0.22),
            v(0., 0.025, 0.435),
            0.072,
            0.068,
            head,
            0.24,
        );
        self.link(
            v(0., 0.03, 0.405),
            v(0., 0.006, 0.516),
            0.033,
            0.036,
            dark,
            0.7,
        );
        // Hooked bill, pale griffon collar and a swept, forked primary fan.
        self.link(
            v(0., 0.018, 0.489),
            v(0., -0.037, 0.512),
            0.023,
            0.026,
            dark,
            0.64,
        );
        if !beard {
            self.ball(v(0., 0.039, 0.255), v(0.126, 0.117, 0.073), 0xebe0cb);
        }
        let span = if beard { 1.43 } else { 1.34 };
        let stroke = a.gait.sin() * a.moving * 0.36;
        for side in [-1., 1.] {
            let wrist = v(side * 0.69, 0.09 + stroke * 0.56, 0.18);
            // The primaries trail the wrist on each downstroke. In a glide
            // the two tips make small, opposite corrections in the thermal.
            let flex = if self.cinema {
                -0.079 * a.gait.cos() * a.moving
                    + side * 0.045 * (t * 1.32 + a.seed * 8.).sin() * (1. - a.moving)
            } else {
                0.
            };
            let tip = v(
                side * span,
                0.195 + stroke + flex,
                if beard { -0.148 } else { 0.034 },
            );
            let width = if beard { 0.204 } else { 0.282 };
            self.link(
                v(0., 0., 0.026),
                wrist - v(0., 0., 0.15),
                width,
                0.063,
                mantle,
                0.,
            );
            self.link(
                wrist - v(side * 0.18, 0., 0.13),
                tip,
                0.177,
                0.04,
                dark,
                0.54,
            );
            let count = if self.detail { 17 } else { 6 };
            for i in 0..count {
                let t = i as f32 / count as f32;
                let base = if t < 0.56 {
                    v(0., 0.01, 0.13).lerp(wrist, t / 0.56)
                } else {
                    wrist.lerp(tip, (t - 0.56) / 0.44)
                };
                let spread = ((t - 0.58) * 2.35).max(0.);
                let end = base
                    + v(
                        side * (0.07 + 0.17 * spread),
                        -0.04 - 0.07 * spread,
                        -width * (1.9 - spread * 1.72 + 0.24 * (t * std::f32::consts::PI).sin()),
                    );
                if self.cinema {
                    let lift = Vec3::Y * (0.028 + 0.012 * (a.gait + t * 9.).sin());
                    self.link(
                        base + lift,
                        base.lerp(end, 0.41) + lift,
                        0.054,
                        0.014,
                        breast,
                        0.29,
                    );
                }
                if self.close {
                    // A shorter overlapping row of coverts and a pale shaft
                    // follow each primary as the wing folds around the wrist.
                    let lift = Vec3::Y * 0.022;
                    self.link(
                        base + lift,
                        base.lerp(end, 0.61) + lift,
                        0.064,
                        0.013,
                        mantle,
                        0.34,
                    );
                    self.link(
                        base + lift * 0.8,
                        end + lift * 0.3,
                        0.003,
                        0.004,
                        0x897864,
                        0.54,
                    );
                }
                self.link(base, end, 1.08 / count as f32, 0.016, dark, 0.30);
            }
            if self.close {
                for j in 0..5 {
                    let fan = (j as f32 + 0.5) * 0.20;
                    let span = if beard {
                        0.72 - 0.18 * fan
                    } else {
                        0.45 - 0.038 * fan
                    };
                    self.link(
                        v(side * 0.038, 0.055, -0.13),
                        v(side * fan * 0.19, 0.016, -span),
                        0.042,
                        0.012,
                        dark,
                        0.22,
                    );
                }
            }
            let tail = if beard { 0.66 } else { 0.43 };
            self.link(
                v(0., 0.02, -0.16),
                v(side * 0.096, 0., -tail),
                0.109,
                0.026,
                dark,
                if beard { 0.13 } else { -0.31 },
            );
            if self.detail {
                self.ball(
                    v(side * 0.055, 0.045, 0.399),
                    v(0.011, 0.011, 0.018),
                    0x171210,
                );
                if beard {
                    self.link(
                        v(side * 0.06, 0.047, 0.36),
                        v(side * 0.025, 0.026, 0.467),
                        0.013,
                        0.018,
                        dark,
                        0.,
                    );
                    self.link(
                        v(0., -0.012, 0.439),
                        v(0., -0.085, 0.408),
                        0.012,
                        0.01,
                        dark,
                        0.6,
                    );
                }
            }
        }
        if beard {
            self.link(v(0., 0., -0.24), v(0., 0., -0.75), 0.101, 0.022, dark, 0.59);
        }
    }

    fn mammal(&mut self, a: &Animal, t: f32) {
        let kind = a.species;
        let bear = kind == Bear;
        let marmot = kind == Marmot;
        let sheep = kind == Sheep;
        let cow = kind == Cow;
        let isard = kind == Isard;
        let (coat, face, legs) = match kind {
            Bear => (0x59402d, 0x966d49, 0x37291f),
            Marmot => (0x93704c, 0xc0a37a, 0x574437),
            Isard => (0x996039, 0xe9c89b, 0x362a23),
            Sheep => (0xe4ddca, 0x59463a, 0x49392e),
            _ => (
                if a.seed < 0.44 { 0x935336 } else { 0xbe8355 },
                0xe4c197,
                0x804830,
            ),
        };
        let dark = 0x251d19;
        // Dimensions are proportional to withers height.
        let (length, width, depth, hip, thigh) = if marmot {
            (2.42, 0.59, 0.63, 0.77, 0.33)
        } else if bear {
            (1.63, 0.40, 0.44, 0.74, 0.216)
        } else if sheep {
            (1.46, 0.344, 0.362, 0.73, 0.147)
        } else if cow {
            (1.64, 0.32, 0.344, 0.735, 0.135)
        } else {
            (1.31, 0.226, 0.261, 0.77, 0.113)
        };
        let cycle = a.gait;
        let step = a.moving;
        let sentry = a.vigilance * (1. - step);
        let stand = if marmot { sentry } else { 0. };
        let breath = 0.012 * (t * 2.7 + a.seed * 8.).sin();
        let bob = breath + 0.031 * step * (cycle * 2.).sin();
        let back = v(0., hip + bob, -length * 0.285 + stand * 0.4);
        let front = v(
            0.,
            hip + bob + stand * 0.93,
            length * (0.288 - 0.35 * stand),
        );
        self.link(
            back - v(0., 0., length * 0.18),
            front + v(0., 0., length * 0.155),
            width,
            depth * (1. + breath),
            coat,
            0.,
        );
        self.ball(back, v(width * 0.98, depth * 1.01, length * 0.225), coat);
        self.ball(
            front,
            v(
                width,
                depth * (if bear { 1.23 } else { 1. }),
                length * 0.204,
            ),
            coat,
        );
        // Species landmarks stay legible even when the small details drop out.
        if bear {
            self.link(
                back + Vec3::Y * 0.17,
                front + Vec3::Y * 0.31,
                0.34,
                0.288,
                coat,
                -0.23,
            );
            self.ball(front - Vec3::Y * 0.15, v(0.37, 0.35, 0.31), legs);
        } else if marmot {
            self.link(
                back - Vec3::Y * 0.19,
                front + Vec3::Z * stand * 0.34,
                0.49,
                0.46,
                0xb18b63,
                0.21,
            );
        } else if isard {
            self.link(
                back + Vec3::Y * 0.19,
                front + Vec3::Y * 0.24,
                0.063,
                0.052,
                legs,
                0.19,
            );
            self.ball(back - Vec3::Z * 0.19, v(0.184, 0.174, 0.133), 0xedd3a8);
        } else if sheep {
            self.ball(front + Vec3::Y * 0.09, v(0.384, 0.341, 0.349), 0xf4ebd6);
        }
        if cow {
            // Fill the ribcage behind the shoulder and taper the dewlap.
            self.ball(v(0., hip - 0.058 + bob, 0.), v(0.356, 0.367, 0.69), coat);
            self.link(
                front + Vec3::Z * 0.15,
                front + v(0., -0.39, 0.23),
                0.116,
                0.089,
                0xb57b52,
                0.56,
            );
            self.ball(back - v(0., 0.314, 0.), v(0.14, 0.115, 0.15), 0xc69379);
        }
        if self.detail && sheep {
            for j in 0..13 {
                let p = j as f32 * 2.4;
                self.ball(
                    v(
                        p.cos() * 0.11,
                        0.79 + 0.13 * p.sin() + bob,
                        (j as f32 - 6.) * 0.07,
                    ),
                    v(0.242, 0.231, 0.206),
                    coat,
                );
            }
        }
        let graze = if bear || marmot {
            0.
        } else if self.cinema && (sheep || cow) {
            // Grazing spreads through the herd. Each head keeps a different
            // rhythm and gives priority to the simulation's alert response.
            let phase = t * 0.33 + a.group as f32 * 2.4 + a.home.x * 0.055 + a.home.y * 0.035;
            let pause = (t * 0.74 + a.seed * 72.).sin();
            (0.66 + 0.58 * phase.sin() + 0.35 * pause).clamp(0., 1.)
                * (1. - step)
                * (1. - a.vigilance)
        } else {
            (0.5 + 0.69 * (t * 0.59 + a.seed * 72.).sin()).clamp(0., 1.)
                * (1. - step)
                * (1. - a.vigilance)
        };
        let tilt = (t * 1.07 + a.seed * 29.).sin() * (0.049 + sentry * 0.11);
        let head = front
            + if marmot {
                v(tilt, 0.154 + 0.69 * stand, 0.60 - 0.47 * stand)
            } else if bear {
                v(tilt, 0.125 + 0.165 * sentry, 0.42)
            } else {
                v(
                    tilt,
                    (if cow { 0.21 } else { 0.33 }) + 0.097 * a.vigilance
                        - (if cow { 0.645 } else { 0.81 }) * graze,
                    0.343 + 0.102 * graze,
                )
            };
        let skull = if marmot {
            0.36
        } else if bear {
            0.217
        } else if cow {
            0.15
        } else {
            0.123
        };
        self.link(
            front - v(0., 0.04, 0.),
            head,
            width * 0.71,
            depth * 0.84,
            coat,
            0.28,
        );
        self.ball(
            head,
            v(skull, skull * 1.1, skull * 1.26),
            if bear || marmot { coat } else { face },
        );
        let scan = if self.cinema && (isard || marmot) {
            sentry * 0.26 * (t * 1.52 + a.seed * 13.).sin()
        } else {
            0.
        };
        let muzzle = head
            + v(
                scan * skull,
                -skull
                    * (if bear || marmot {
                        0.4
                    } else {
                        1.1 + graze * 0.42
                    }),
                skull * (if cow { 1.64 } else { 1.41 }) * (1. - graze * 0.48),
            );
        self.link(head, muzzle, skull * 0.77, skull * 0.78, face, 0.28);
        self.ball(
            muzzle,
            v(skull * 0.54, skull * 0.405, skull * 0.457),
            if cow { 0xb48474 } else { dark },
        );
        let tail = back - v(0., 0., length * 0.155);
        if marmot {
            self.link(tail, tail + v(0.28, 0.03, -0.83), 0.17, 0.145, legs, 0.22);
        } else if !bear {
            let end = tail
                + v(
                    (t * 3. + a.seed * 33.).sin() * 0.119,
                    -if cow { 0.54 } else { 0.19 },
                    -0.066,
                );
            self.link(tail, end, 0.034, 0.04, coat, 0.36);
            if cow {
                self.ball(end, v(0.033, 0.073, 0.035), dark);
            }
        }
        for side in [-1., 1.] {
            let flick = if self.close {
                let phase = t * 3.1 + a.seed * 12. + side * 0.69;
                phase.sin().max(0.).powi(10) * 0.052
            } else {
                0.
            };
            if self.cinema {
                let chew = (t * 4.8 + a.seed * 3.).sin() * (1. - a.moving);
                let jaw = muzzle + v(side * 0.22, -0.36 + 0.048 * chew, 0.06) * skull;
                self.link(
                    head - v(0., skull * 0.27, 0.),
                    jaw,
                    skull * 0.31,
                    skull * 0.19,
                    face,
                    0.24,
                );
                for i in 0..3 {
                    let hair = v(side * (0.62 + 0.09 * i as f32), -0.14, 0.28);
                    self.link(jaw, jaw + hair * skull, 0.002, 0.002, 0xc0ad94, 0.56);
                }
            }
            let ear = head + v(side * skull * 0.68, skull * 0.69, -0.04);
            if self.close {
                let brow = head + v(side * 0.89, 0.29, 0.49) * skull;
                self.link(
                    brow,
                    brow + v(-side * 0.18, -0.04, 0.38) * skull,
                    0.087 * skull,
                    0.07 * skull,
                    face,
                    0.32,
                );
                if bear || marmot {
                    self.ball(
                        ear + v(0., 0.04, 0.22) * skull,
                        v(0.25, 0.31, 0.11) * skull,
                        0x56372b,
                    );
                } else {
                    let inset = ear + v(0., 0., 0.032);
                    self.link(
                        inset,
                        inset
                            + v(
                                side * 0.11,
                                if isard { 0.103 } else { 0.024 + 0.032 * tilt },
                                -0.039 + flick * 0.78,
                            ),
                        0.029,
                        0.019,
                        0x976956,
                        0.56,
                    );
                }
                let shoulder = front + v(side * width * 0.68, depth * 0.12, 0.);
                self.link(
                    shoulder,
                    front.lerp(head, 0.74) + v(side * skull * 0.58, 0., 0.),
                    thigh * 0.76,
                    thigh * 0.9,
                    coat,
                    0.49,
                );
            }
            if bear || marmot {
                self.ball(ear, v(skull * 0.38, skull * 0.45, skull * 0.31), legs);
            } else {
                self.link(
                    ear,
                    ear + v(
                        side * 0.139,
                        if isard { 0.13 } else { 0.031 + 0.04 * tilt },
                        -0.04 + flick,
                    ),
                    0.048,
                    0.043,
                    legs,
                    0.52,
                );
            }
            if isard {
                let base = head + v(side * 0.055, 0.093, 0.);
                let peak = base + v(side * 0.049, 0.257, 0.031);
                self.link(base, peak, 0.019, 0.019, dark, 0.36);
                self.link(peak, peak - v(0., 0.046, 0.067), 0.013, 0.013, dark, 0.45);
                self.link(
                    peak - v(0., 0.015, 0.054),
                    peak - v(0., 0.075, 0.063),
                    0.009,
                    0.009,
                    dark,
                    0.68,
                );
                self.link(
                    ear,
                    muzzle + v(side * 0.05, 0., 0.),
                    0.041,
                    0.033,
                    legs,
                    0.26,
                );
            } else if cow {
                self.link(
                    ear,
                    ear + v(side * 0.15, 0.111, 0.043),
                    0.027,
                    0.026,
                    0xe6d7ae,
                    0.69,
                );
            }
            if self.detail {
                let eye = head + v(side * 0.884, 0.15, 0.64) * skull;
                let open = if self.cinema {
                    1. - 0.92 * (t * 1.25 + a.seed * 19.).cos().max(0.).powi(180)
                } else {
                    1.
                };
                let eyelid = v(1., open, 1.);
                self.ball(eye, eyelid * (skull * 0.126), 0x110e0b);
                self.ball(
                    eye + v(side * 0.065, 0.055 * open, 0.077) * skull,
                    eyelid * (skull * 0.032),
                    0xfff5dc,
                );
                self.ball(
                    muzzle + v(side * 0.268, 0.12, 0.366) * skull,
                    Vec3::splat(skull * 0.095),
                    0x191514,
                );
            }
            for fore in [false, true] {
                let top = if fore { front } else { back } + Vec3::X * side * width * 0.58;
                let phase = cycle
                    + if side < 0. { std::f32::consts::PI } else { 0. }
                    + if fore { 2.14 } else { 0. };
                let swing = step * phase.sin();
                let lift = step * phase.cos().max(0.) * (if cow { 0.088 } else { 0.15 });
                let paw = if marmot && fore { stand } else { 0. };
                let foot = v(
                    top.x,
                    lift + 0.053 + paw * 1.09,
                    top.z + swing * 0.259 + 0.044 + paw * 0.32,
                );
                let joint = top.lerp(foot, 0.52)
                    + v(
                        0.,
                        0.,
                        if fore {
                            0.021 + lift * 0.48
                        } else {
                            -0.122 - lift * 0.35
                        },
                    );
                let ankle = joint.lerp(foot, 0.8) - v(0., 0., 0.04);
                self.link(
                    top + v(0., thigh, 0.),
                    joint,
                    thigh,
                    thigh * 1.29,
                    coat,
                    0.45,
                );
                if self.detail {
                    self.ball(joint, v(thigh * 0.61, thigh * 0.72, thigh * 0.72), legs);
                    self.ball(ankle, Vec3::splat(thigh * 0.435), legs);
                }
                self.link(joint, ankle, thigh * 0.46, thigh * 0.53, legs, 0.23);
                self.link(ankle, foot, thigh * 0.415, thigh * 0.43, legs, 0.);
                if self.detail && (bear || marmot) {
                    self.ball(foot, v(thigh * 0.58, 0.06, thigh * 0.75), legs);
                    for toe in [-1., 0., 1.] {
                        self.ball(
                            foot + v(toe * thigh * 0.26, 0., thigh * 0.56),
                            v(thigh * 0.17, 0.045, thigh * 0.29),
                            dark,
                        );
                    }
                } else if self.close {
                    for toe in [-1., 1.] {
                        self.ball(
                            foot + v(toe * thigh * 0.228, 0., 0.006),
                            v(thigh * 0.221, 0.052, thigh * 0.66),
                            dark,
                        );
                    }
                } else {
                    self.ball(foot, v(thigh * 0.48, 0.055, thigh * 0.65), dark);
                }
            }
        }
        if (sheep || cow) && a.seed < 0.28 && self.detail {
            let bell = front.lerp(head, 0.46) - v(0., width * 0.84, 0.);
            let angle = if self.cinema {
                0.41 * (cycle - 0.65).sin() * step
            } else {
                0.
            };
            let (s, c) = angle.sin_cos();
            self.link(
                bell,
                bell - v(s, c, 0.) * 0.094,
                0.047,
                0.042,
                0xa67636,
                -0.38,
            );
        }
    }
}

pub fn pose(a: &Animal, root: Vec3, normal: Vec3, t: f32, detail: bool, parts: &mut Vec<Part>) {
    build(a, root, normal, t, (detail, false, false), parts);
}

/// Additional articulated surfaces for the nearest realistic batch only.
pub fn close_pose(a: &Animal, root: Vec3, normal: Vec3, t: f32, parts: &mut Vec<Part>) {
    build(a, root, normal, t, (true, true, false), parts);
}
pub fn cinema_pose(a: &Animal, root: Vec3, normal: Vec3, t: f32, parts: &mut Vec<Part>) {
    build(a, root, normal, t, (true, true, true), parts);
}

fn build(
    a: &Animal,
    root: Vec3,
    normal: Vec3,
    t: f32,
    (detail, close, cinema): (bool, bool, bool),
    parts: &mut Vec<Part>,
) {
    let f = Vec3::new(a.yaw.sin(), 0., a.yaw.cos());
    let right = normal.cross(f).normalize();
    let mut frame = Mat3::from_cols(right, normal, right.cross(normal));
    let bird = a.species.bird();
    let scale = if bird {
        1.
    } else {
        match a.species {
            Marmot => 0.184,
            Isard => 0.803,
            Cow => 1.35,
            Sheep => 0.756,
            _ => 1.07,
        }
    };
    if bird {
        frame *= Mat3::from_rotation_z(-a.bank + a.gait.sin() * 0.025);
    }
    let mut body = Body {
        parts,
        frame: frame * (scale * (0.89 + 0.17 * a.seed)),
        root,
        tint: 0.87 + 0.17 * a.seed,
        detail,
        close,
        cinema,
    };
    if bird {
        body.raptor(a, t)
    } else {
        let shadow = body.parts.len();
        body.ball(v(0., 0.024, 0.), v(0.36, 0.009, 0.68), 0);
        body.parts[shadow].origin[3] = 2.;
        body.mammal(a, t);
    }
}
