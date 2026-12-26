//! Small upper-body motions layered on top of the current stride.
//! Grip points are in the same bind space as the pack and jacket.
use super::{Pose, Rig};
use glam::{Mat3, Quat, Vec3};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Gesture {
    Straps,
    Brow,
    Collar,
    Breath,
}

impl Gesture {
    pub fn duration(self) -> f32 {
        match self {
            Self::Straps => 2.65,
            Self::Brow => 2.35,
            Self::Collar => 2.15,
            Self::Breath => 5.2,
        }
    }
}

fn ramp(t: f32, from: f32, to: f32) -> f32 {
    let u = ((t - from) / (to - from)).clamp(0., 1.);
    u * u * (3. - 2. * u)
}

#[derive(Clone, Copy, Debug)]
pub struct Motion {
    pub gesture: Gesture,
    pub seconds: f32,
}

impl Motion {
    /// Strap tension for the animated hand on this side (+1 left, -1 right).
    pub fn pull(self, side: f32) -> f32 {
        let t = self.seconds - if side > 0. { 0. } else { 0.34 };
        ramp(t, 0.6, 0.98) - ramp(t, 1.18, 1.9)
    }

    pub fn bag_lift(self) -> f32 {
        if self.gesture == Gesture::Straps {
            0.017 * (self.pull(1.) + self.pull(-1.))
        } else {
            0.
        }
    }

    pub fn collar_lift(self) -> f32 {
        if self.gesture == Gesture::Collar {
            ramp(self.seconds, 0.64, 1.26)
        } else {
            0.
        }
    }

    /// Two breaths. Signed airflow distinguishes the short intake from
    /// the longer release. The chest is still at the top of each inhale.
    pub fn airflow(self) -> f32 {
        if self.gesture != Gesture::Breath {
            return 0.;
        }
        let t = self.seconds % 2.6;
        if t < 1. {
            (t * std::f32::consts::PI).sin()
        } else {
            -((t - 1.) / 1.6 * std::f32::consts::PI).sin()
        }
    }

    pub fn apply(self, rig: &Rig, pose: &mut Pose) {
        self.apply_weighted(rig, pose, 1.);
    }

    /// Yield to a handhold without dropping a gesture in a single frame.
    pub fn apply_weighted(self, rig: &Rig, pose: &mut Pose, strength: f32) {
        use Gesture::*;
        let t = self.seconds;
        let weight = strength
            * (ramp(t, 0., 0.62)
                - ramp(t, self.gesture.duration() - 0.63, self.gesture.duration()));
        if weight <= 0. {
            return;
        }
        let (lean, nod, rise) = match self.gesture {
            Straps => (-4. * weight, 0.2 * weight, 0.),
            Brow => (-1.6 * weight, 0.1 * weight, 0.),
            Collar => (-3. * weight, 0.22 * weight, 0.),
            Breath => {
                let cycle = t % 2.6;
                let inhale = ramp(cycle, 0., 1.) - ramp(cycle, 1., 2.6);
                (
                    (-9. + 8. * inhale) * weight,
                    (0.25 - 0.21 * inhale) * weight,
                    0.018 * inhale * weight,
                )
            }
        };
        rig.apply_posture(pose, 0., lean);
        let g = rig.globals(pose);
        rig.rotate_global(pose, &g, rig.neck, Quat::from_rotation_x(nod));
        if self.gesture == Breath {
            pose.t[rig.spine] += rig.parent_rotation(&g, rig.spine).inverse() * Vec3::Y * rise;
            return;
        }
        let find = |name| rig.names.iter().position(|n| n == name);
        let Some(back) = find("spine_03") else {
            return;
        };
        let chest = g[back] * rig.inverse_bind[back];
        let anchor = if self.gesture == Brow {
            rig.globals(pose)[rig.head] * rig.inverse_bind[rig.head]
        } else {
            chest
        };
        for (i, side) in [1., -1.].into_iter().enumerate() {
            if i == 0 && self.gesture == Brow {
                continue;
            }
            let Some(wrist) = find(["hand_l", "hand_r"][i]) else {
                continue;
            };
            let [upper, lower] = rig.arms[i];
            let (target, pole, fingers) = match self.gesture {
                Straps => {
                    let pull = self.pull(side);
                    (
                        Vec3::new(
                            side * (0.152 + 0.025 * pull),
                            1.345 - 0.1 * pull,
                            0.179 + 0.028 * pull,
                        ),
                        Vec3::new(side * 0.63, -1., -0.18),
                        Vec3::new(-side * 0.36, 1., -0.26),
                    )
                }
                Brow => {
                    let sweep = ramp(t, 0.54, 1.75);
                    (
                        Vec3::new(
                            -0.032 - 0.25 * sweep,
                            1.745 + 0.012 * (sweep * std::f32::consts::PI).sin(),
                            0.161,
                        ),
                        Vec3::new(-1., -0.28, 0.55),
                        Vec3::new(1., 0.09, -0.05),
                    )
                }
                Collar => {
                    let lift = self.collar_lift();
                    (
                        Vec3::new(
                            side * (0.145 - 0.039 * lift),
                            1.36 + 0.094 * lift,
                            0.166 - 0.019 * lift,
                        ),
                        Vec3::new(side * 0.9, -1., 0.15),
                        Vec3::new(-side * 0.28, 1., -0.37),
                    )
                }
                Breath => unreachable!(),
            };
            rig.reach_for(
                pose,
                [upper, lower, wrist],
                anchor.transform_point3(target),
                pole,
                weight,
            );

            // The clip leaves the palms open. In bind space the fingers
            // extend along ±X, the back of the hand along +Y. Keep palms
            // against the fabric or brow as the elbows change direction.
            let g = rig.globals(pose);
            let current = Quat::from_mat4(&(g[wrist] * rig.inverse_bind[wrist])).normalize();
            let x = fingers.normalize() * side;
            let z = x.cross(Vec3::Z).normalize();
            let grip = Quat::from_mat3(&Mat3::from_cols(x, z.cross(x), z));
            let desired = Quat::from_mat4(&anchor).normalize() * grip;
            let turn = Quat::IDENTITY.slerp(desired * current.inverse(), weight);
            rig.rotate_global(pose, &g, wrist, turn);
        }
    }
}

/// Balance response in real seconds. Contact indices use the walking clip's
/// left/right order. The clip continues underneath the recovery.
#[derive(Default)]
pub struct IceBalance {
    damp_steps: u8,
    strength: f32,
    steps: u8,
    cooldown: f32,
    slip: Option<(usize, f32)>,
    brace: f32,
}

impl IceBalance {
    pub fn advance(&mut self, dt: f32, contact: Option<usize>, ice: bool, spikes: bool) {
        self.advance_surface(dt, contact, ice, spikes, false);
    }

    /// Wet descents are less treacherous than ice. Count successive
    /// landings, not frames. The recovery never moves the player's route.
    pub fn advance_surface(
        &mut self,
        dt: f32,
        contact: Option<usize>,
        ice: bool,
        spikes: bool,
        wet: bool,
    ) {
        let dt = dt.clamp(0., 0.15);
        self.cooldown = (self.cooldown - dt).max(0.);
        self.brace = (self.brace + if ice && spikes { dt * 4. } else { -dt * 4. }).clamp(0., 1.);
        if let Some((_, age)) = &mut self.slip {
            *age += dt;
            if *age >= 0.94 {
                self.slip = None;
            }
        }
        if !ice || spikes || self.cooldown > 0. {
            self.steps = 0;
        } else if let Some(foot) = contact {
            self.steps += 1;
            if self.steps == 3 {
                self.slip = Some((foot, 0.));
                self.strength = 1.;
                self.cooldown = 8.;
                self.steps = 0;
            }
        }
        if !wet || ice || spikes || self.cooldown > 0. {
            self.damp_steps = 0;
        } else if let Some(foot) = contact {
            self.damp_steps += 1;
            if self.damp_steps == 11 {
                self.slip = Some((foot, 0.));
                self.strength = 0.36;
                self.cooldown = 14.;
                self.damp_steps = 0;
            }
        }
    }

    pub fn recovering(&self) -> bool {
        self.slip.is_some()
    }

    pub fn apply(&self, rig: &Rig, pose: &mut Pose) {
        if self.slip.is_none_or(|(_, t)| t == 0.) && self.brace == 0. {
            return;
        }
        let (foot, t) = self.slip.unwrap_or((0, 1.));
        let side = if foot == 0 { 1. } else { -1. };
        // The leg slides first. The chest recoils and the arms stay out
        // through the next support while the sliding foot comes back.
        let slide = self.strength * (ramp(t, 0., 0.14) - ramp(t, 0.16, 0.38));
        let catch = self.strength * (ramp(t, 0.035, 0.24) - ramp(t, 0.28, 0.74));
        let arms = self.strength * (ramp(t, 0.055, 0.27) - ramp(t, 0.39, 0.94));
        let before = rig.globals(pose);
        rig.apply_posture(
            pose,
            -0.062 * catch - 0.022 * self.brace,
            11. * catch - 3. * self.brace,
        );
        rig.rotate_global(
            pose,
            &before,
            rig.spine,
            Quat::from_rotation_z(side * 0.19 * catch),
        );
        for (i, leg) in rig.legs.iter().enumerate() {
            let sign = if i == 0 { 1. } else { -1. };
            let mut ankle = before[leg.foot].w_axis.truncate();
            ankle.x += sign * 0.035 * self.brace;
            if i == foot {
                ankle += Vec3::new(side * 0.16, 0., 0.13) * slide;
            }
            let g = rig.globals(pose);
            rig.two_bone(pose, &g, *leg, ankle);
            let g = rig.globals(pose);
            let restore = rig.parent_rotation(&before, leg.foot)
                * rig.parent_rotation(&g, leg.foot).inverse();
            rig.rotate_global(pose, &g, leg.foot, restore);
            if arms > 0. {
                if let Some(hand) = rig
                    .names
                    .iter()
                    .position(|name| name == ["hand_l", "hand_r"][i])
                {
                    let [upper, lower] = rig.arms[i];
                    let shoulder = g[upper].w_axis.truncate();
                    rig.reach_for(
                        pose,
                        [upper, lower, hand],
                        shoulder + Vec3::new(sign * 0.55, -0.12 + sign * side * 0.12, 0.16),
                        Vec3::new(sign * 0.2, -1., -0.5),
                        arms,
                    );
                }
            }
        }
    }
}

#[test]
fn wet_rock_recovery_is_a_shorter_rare_slide_and_dry_steps_reset_the_count() {
    let mut b = IceBalance::default();
    for _ in 0..10 {
        b.advance_surface(0.1, Some(0), false, false, true);
    }
    b.advance_surface(0.1, Some(0), false, false, false);
    for _ in 0..10 {
        b.advance_surface(0.1, Some(0), false, false, true);
    }
    assert!(!b.recovering());
    b.advance_surface(0.1, Some(1), false, false, true);
    assert_eq!(b.slip, Some((1, 0.)));
    assert!(b.strength > 0. && b.strength < 0.5);
    for _ in 0..30 {
        b.advance_surface(0.1, Some(1), false, false, true);
    }
    assert!(!b.recovering());
}
