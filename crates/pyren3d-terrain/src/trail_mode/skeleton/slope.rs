//! Additive actions from Blender. A single step is mirrored about the
//! sagittal plane. The leg IK and the hands still target the actual terrain.
use super::{AnimWeights, Pose, Rig};
use crate::vegetation::smoothstep;
use glam::{Mat4, Quat, Vec3};

mod curves;
type Curve = [[i16; 5]; 25];

pub(super) struct Motion {
    pub shift: Vec3,
    chest: Quat,
}

fn sample(curve: &Curve, phase: f32, weight: f32) -> Motion {
    let side = if phase < 0.5 { 1. } else { -1. };
    let frame = (phase * 2.).fract() * (curve.len() - 1) as f32;
    let i = frame as usize;
    let [x, y, z, pitch, roll] = std::array::from_fn(|j| {
        let a = f32::from(curve[i][j]);
        let b = f32::from(curve[i + 1][j]);
        (a + (b - a) * frame.fract()) * 0.001 * weight
    });
    Motion {
        shift: Vec3::new(side * x, y, z),
        chest: Quat::from_rotation_x(pitch) * Quat::from_rotation_z(side * roll),
    }
}

impl Motion {
    pub fn climb(phase: f32, weight: f32, across: f32) -> Self {
        let mut motion = sample(&curves::CLIMB, phase, weight);
        // Scale the authored transfer by the distance to the planted boot.
        motion.shift.x = motion.shift.x.abs() * (across / 0.1).clamp(-1.15, 1.15);
        motion
    }

    pub fn downclimb(phase: f32, weight: f32) -> Self {
        sample(&curves::DOWNCLIMB, phase, weight)
    }

    pub fn lean(&self, rig: &Rig, pose: &mut Pose, g: &[Mat4]) {
        rig.rotate_global(pose, g, rig.spine, self.chest);
        // Keep the headlamp and gaze independent of the shoulder roll.
        rig.rotate_global(pose, g, rig.neck, self.chest.inverse());
    }
}

impl Rig {
    /// Shift over the stance leg before fitting poles and reaching the knee.
    /// The jog has a shorter contact and much less time to load each leg.
    pub fn slope_stride(
        &self,
        pose: &mut Pose,
        phase: f32,
        slope_deg: f32,
        weights: AnimWeights,
        ease: f32,
        fitted: bool,
    ) {
        let weight = ease
            * smoothstep(12., 32., slope_deg.abs())
            * (weights.walk + weights.climb + 0.55 * weights.run) as f32;
        if weight <= 0. {
            return;
        }
        let curve = if slope_deg > 0. {
            &curves::ASCENT
        } else {
            &curves::DESCENT
        };
        let motion = sample(curve, phase, weight);
        let g = self.globals(pose);
        motion.lean(self, pose, &g);
        // Look up the trail on a climb, down towards the landing on a descent.
        let look = Quat::from_rotation_x(-0.27 * slope_deg.signum() * weight);
        self.rotate_global(pose, &g, self.head, look);
        if fitted {
            // The walk plans both shoes independently of the clip.
            pose.t[self.pelvis] += self.parent_rotation(&g, self.pelvis).inverse() * motion.shift;
        } else {
            // Generic IK starts from the clip's ankles. Keep them in place.
            self.lower_over_boots(pose, 1., motion.shift, 0., |_| Vec3::ZERO);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::trail_mode::{
        anim::{descent_posture, target_weights},
        glb::parse_glb,
        skeleton::{footholds::TOE, Footholds, RockStep, WalkFrame},
    };

    fn rig() -> Rig {
        Rig::from_glb(
            &parse_glb(include_bytes!(
                "../../../../pyren3d-viewer/assets/runner.glb"
            ))
            .unwrap(),
        )
        .unwrap()
    }

    #[test]
    fn both_halves_meet_and_mirror_the_loaded_shoulder() {
        for curve in [
            &curves::ASCENT,
            &curves::DESCENT,
            &curves::CLIMB,
            &curves::DOWNCLIMB,
        ] {
            assert_eq!(curve[0], curve[24]);
            assert_eq!((curve[0][0], curve[0][4]), (0, 0));
            for i in 0..48 {
                let t = i as f32 / 96.;
                let a = sample(curve, t, 1.);
                let b = sample(curve, t + 0.5, 1.);
                let mirror = |p: Vec3| p.with_x(-p.x);
                assert!(mirror(a.shift).distance(b.shift) < 1e-5);
                assert!(mirror(a.chest * Vec3::Y).distance(b.chest * Vec3::Y) < 1e-5);
            }
        }
    }

    #[test]
    fn steep_steps_drive_up_or_absorb_the_landing_before_foot_ik() {
        let rig = rig();
        for slope in [-32., 32.] {
            let weights = target_weights(1., slope);
            for (phase, side) in [(0.1, 1.), (0.6, -1.)] {
                let start = rig.blend(weights, [phase; 4]);
                let delta = |angle, mix, ease| {
                    let mut pose = start.clone();
                    rig.slope_stride(&mut pose, phase, angle, mix, ease, true);
                    if ease == 0. || angle == 0. || mix == AnimWeights::IDLE {
                        assert_eq!(start, pose);
                    }
                    (rig.globals(&pose)[rig.pelvis].w_axis - rig.globals(&start)[rig.pelvis].w_axis)
                        .truncate()
                };
                delta(0., weights, 1.);
                delta(slope as f32, weights, 0.);
                delta(slope as f32, AnimWeights::IDLE, 1.);
                let shift = delta(slope as f32, weights, 1.);
                assert!(shift.x * side > 0.01);
                if slope > 0. {
                    assert!(shift.z > 0.01 && shift.y > -0.03);
                } else {
                    assert!(shift.z < -0.04 && shift.y < -0.04);
                }
                assert!(
                    delta(slope as f32, target_weights(3., slope), 1.).length() < shift.length()
                );
            }
        }
    }

    #[test]
    fn steep_steps_get_shorter_without_losing_travel() {
        let rig = rig();
        for sign in [-1., 1.] {
            let mut last = 1.;
            for angle in [25., 30., 35., 40., 45.] {
                let slope = sign * angle;
                let (cadence, stride) = WalkFrame::pace(&rig, 0.8, slope, 1.);
                let rate = rig.cycle_rate(target_weights(0.8, slope), 0.8) * cadence;
                assert!((rate * f64::from(stride) - 0.8).abs() < 1e-5);
                assert!(stride < last);
                assert!(f64::from(stride) * 0.5 * angle.to_radians().tan() < 0.30);
                last = stride;
            }
        }
    }

    #[test]
    fn downclimb_faces_the_wall_and_pivots_on_the_opposite_toe() {
        let rig = rig();
        let ground = |_: f32, z: f32| 1.24 * z;
        let normal = Vec3::new(0., 1., -1.24).normalize();
        let (drop, lean) = descent_posture(-51., true);
        let mut contacts = Footholds::default();
        let mut anchors = [None; 2];
        for frame in -48..48 {
            let cycle = frame as f32 / 48.;
            let phase = cycle.rem_euclid(1.);
            let model = Mat4::from_translation(Vec3::new(0., 1.24, 1.) * (-0.48 * cycle));
            let mut pose = rig.blend(target_weights(0.5, 51.), [(1. - phase).fract(); 4]);
            rig.apply_posture(&mut pose, drop as f32, lean as f32);
            rig.foot_ik_with_lift(&mut pose, &ground, &|_, _| normal, 1., 0.08);
            let wrists = [0.26, -0.26].map(|x| Vec3::new(x, 0.96, 0.71));
            rig.scramble(&mut pose, wrists, 1., 0.);
            rig.downclimb(&mut pose, phase, 1., ground);
            let transfer = rig.clear_slope_with_grips(
                &mut pose,
                ground,
                1.,
                Some(RockStep::Down { phase, weight: 1. }),
                Some((&mut contacts, model)),
                Some(wrists),
            );
            if frame < 0 {
                continue;
            }
            let g = rig.globals(&pose);
            let gaze = g[rig.head] * rig.inverse_bind[rig.head];
            assert!(
                gaze.z_axis.z > 0.18 && gaze.z_axis.y < -0.35,
                "gaze at {phase}"
            );
            let support = usize::from(phase < 0.5);
            let leg = rig.legs[support];
            let skin = g[leg.foot] * rig.inverse_bind[leg.foot];
            let toe =
                model.transform_point3(g[leg.foot].w_axis.truncate() + skin.transform_vector3(TOE));
            let t = (phase * 2.).fract();
            if t > 0.35 && t < 0.75 {
                let side = if support == 0 { 1. } else { -1. };
                assert!(transfer.x * side > 0.03 && transfer.y < -0.02);
            }
            if t < 0.8 {
                let drift = toe.distance(*anchors[support].get_or_insert(toe));
                assert!(
                    drift < 0.005 && normal.dot(toe).abs() < 0.005,
                    "phase {phase}, toe {toe}, drift {drift}"
                );
            }
        }
    }
}
