//! Voluntary gestures are layered after the feet have found their supports.
//! Coordinates are in the same +X left, +Z forward space as the walking rig.
use super::*;
use crate::vegetation::smoothstep;
use glam::vec3 as v;
use std::f32::consts::TAU;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Habit {
    Scratch,
    Cap,
    Watch,
    Sleeve,
    Laces,
    Brush,
    View,
}

#[derive(Clone, Copy, Debug)]
pub struct Action {
    pub kind: Habit,
    /// Fraction of a complete gesture, from approach to release.
    pub t: f32,
}

impl Action {
    pub fn weight(self) -> f32 {
        smoothstep(0., 0.26, self.t) - smoothstep(0.74, 1., self.t)
    }

    /// The fabric and both hands share the same two short pulls.
    pub fn pull(self) -> f32 {
        let p = |t| smoothstep(t, t + 0.10, self.t) - smoothstep(t + 0.14, t + 0.235, self.t);
        p(0.25) + p(0.505)
    }

    pub fn pose(self, rig: &Rig, pose: &mut Pose, large_head: bool) {
        use Habit::*;
        let t = self.t;
        let w = self.weight();
        if w <= 0. {
            return;
        }
        let wave = (TAU * 5. * t).sin();
        let pull = self.pull();
        let skin = |pose: &Pose, i: usize| rig.globals(pose)[i] * rig.inverse_bind[i];
        let head = |pose: &Pose, p: Vec3| {
            let neck = v(0., 1.56, 0.);
            let p = if large_head {
                neck + (p - neck) * v(1.39, 1.25, 1.30)
            } else {
                p
            };
            skin(pose, rig.head).transform_point3(p)
        };
        match self.kind {
            Scratch | Cap => {
                let cap = self.kind == Cap;
                rig.glance(pose, if cap { -0.07 } else { 0.19 } * w, -0.13 * w);
                let target = if cap {
                    head(pose, v(-0.066, 1.733 + 0.013 * pull, 0.189))
                } else {
                    head(pose, v(-0.105, 1.691 + 0.019 * wave, -0.032))
                };
                rig.reach_pocket(pose, false, target, w);
            }
            Watch | Sleeve => {
                let watch = self.kind == Watch;
                rig.glance(pose, 0.16 * w, -0.49 * w);
                let chest = skin(pose, rig.spine);
                let lifted = chest.transform_point3(if watch {
                    v(-0.028, 1.371, 0.338)
                } else {
                    v(0.082, 1.261, 0.448)
                });
                rig.reach_pocket(pose, true, lifted, w);
                // Track the actual left forearm even when the elbow has to
                // yield to its reach limit. The right thumb taps the face or
                // catches the cuff and pushes the fabric up the forearm.
                let wrist = skin(pose, rig.arms[0][1]);
                let tip = wrist.transform_point3(if watch {
                    v(0.667, 1.49 + 0.015 * (1. - pull), -0.064)
                } else {
                    v(0.698 - 0.132 * pull, 1.479, -0.054)
                });
                let touch = smoothstep(0.13, 0.32, t) - smoothstep(0.69, 0.86, t);
                rig.reach_pocket(pose, false, tip, touch);
            }
            Laces | Brush => {
                let tie = self.kind == Laces;
                let side = if tie {
                    1.
                } else {
                    1. - 2. * smoothstep(0.39, 0.61, t)
                };
                // Stagger the boots before folding. Preserve both sole
                // heights and avoid sending the knees through one another.
                let boots = rig.ankles(pose);
                let before = rig.globals(pose);
                let forward = if tie {
                    boots[0].z
                } else {
                    0.5 * (boots[0] + boots[1]).z
                };
                let shift = v(side * 0.097, 0., forward.clamp(-0.18, 0.12) - 0.115) * w;
                pose.t[rig.pelvis] += rig.parent_rotation(&before, rig.pelvis).inverse() * shift;
                rig.apply_posture(pose, -0.534 * w, -71. * w);
                for (i, leg) in rig.legs.iter().enumerate() {
                    let target = boots[i] + Vec3::Z * w * if i == 0 || !tie { 0.12 } else { -0.03 };
                    // Refine after the first rotation changes the bending
                    // plane. Restore the original ground normal at the end.
                    for _ in 0..3 {
                        rig.two_bone(pose, &rig.globals(pose), *leg, target);
                    }
                    let g = rig.globals(pose);
                    let restore = rig.parent_rotation(&before, leg.foot)
                        * rig.parent_rotation(&g, leg.foot).inverse();
                    rig.rotate_global(pose, &g, leg.foot, restore);
                }
                rig.glance(pose, 0.11 * side * w, -0.21 * w);
                let shoes = rig.ankles(pose);
                let near = smoothstep(0.09, 0.3, t) - smoothstep(0.70, 0.91, t);
                for (i, s) in [1., -1.].into_iter().enumerate() {
                    let target = if tie {
                        let cross = (t * TAU * 2.).sin() * 0.015;
                        shoes[0]
                            + v(
                                s * (0.041 + 0.085 * pull),
                                0.04 + 0.054 * pull,
                                0.056 + s * cross,
                            )
                    } else {
                        let knee = rig.globals(pose)[rig.legs[i].calf].w_axis.truncate()
                            + v(s * 0.045, 0.06, 0.018);
                        let scrub = shoes[i] + v(s * 0.049, 0.041, 0.09 + 0.08 * wave);
                        knee.lerp(scrub, smoothstep(-0.55, 0.55, side * s))
                    };
                    rig.reach_grip(pose, i == 0, target, Vec3::Y, near);
                }
            }
            View => {
                let look = 0.5 - smoothstep(0.25, 0.77, t);
                rig.glance(pose, look * 0.92 * w, w * (0.18 - 0.14 * look));
                rig.apply_posture(pose, 0., 2.8 * w);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::trail_mode::glb::parse_glb;
    fn runner() -> Rig {
        Rig::from_glb(
            &parse_glb(include_bytes!(
                "../../../../pyren3d-viewer/assets/runner.glb"
            ))
            .unwrap(),
        )
        .unwrap()
    }
    fn resting(rig: &Rig) -> Pose {
        let mut pose = rig.sample(0, 0.);
        WalkContacts::default().fit_transition(
            rig,
            &mut pose,
            WalkFrame {
                model: Mat4::IDENTITY,
                phase: 0.,
                dt: 0.016,
                stride: 0.,
            },
            0.,
            |_, _| 0.,
        );
        pose
    }
    #[test]
    fn both_soles_stay_on_the_ground_and_every_habit_releases() {
        let rig = runner();
        let stand = resting(&rig);
        let boots = rig.ankles(&stand);
        use Habit::*;
        for kind in [Scratch, Cap, Watch, Sleeve, Laces, Brush, View] {
            for t in [0., 0.17, 0.35, 0.5, 0.63, 0.85, 1.] {
                let mut pose = stand.clone();
                Action { kind, t }.pose(&rig, &mut pose, false);
                if t == 0. || t == 1. {
                    assert_eq!(pose, stand);
                } else {
                    assert_ne!(pose, stand);
                }
                assert!(rig
                    .skin_matrices(&pose)
                    .iter()
                    .flatten()
                    .all(|n| n.is_finite()));
                for (foot, original) in rig.ankles(&pose).iter().zip(boots) {
                    assert!(
                        (foot.y - original.y).abs() < 0.025,
                        "{kind:?} {t} {foot:?} original {original:?}"
                    );
                }
            }
        }
    }
    #[test]
    fn fingers_approach_the_correct_shoe_and_separate_on_the_pull() {
        let rig = runner();
        let at = |kind, t| {
            let mut pose = resting(&rig);
            Action { kind, t }.pose(&rig, &mut pose, false);
            let foot = rig.ankles(&pose)[usize::from(kind == Habit::Brush && t > 0.5)];
            ["hand_l", "hand_r"].map(|name| {
                let j = rig.names.iter().position(|n| n == name).unwrap();
                (rig.globals(&pose)[j] * rig.inverse_bind[j])
                    .transform_point3(Rig::grip_anchor(name == "hand_l"))
                    - foot
            })
        };
        let loose = at(Habit::Laces, 0.5);
        let tight = at(Habit::Laces, 0.38);
        assert!(
            loose[0].distance(loose[1]) + 0.06 < tight[0].distance(tight[1]),
            "{loose:?} {tight:?}"
        );
        for d in [
            loose[0],
            loose[1],
            at(Habit::Brush, 0.35)[0],
            at(Habit::Brush, 0.65)[1],
        ] {
            assert!(d.distance(v(0., 0.02, 0.08)) < 0.108, "{d:?}");
        }
    }
}
