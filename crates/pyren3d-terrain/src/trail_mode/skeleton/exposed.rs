//! Short lateral steps on a ledge, forward balance on a crest.
use super::{Pose, Rig, WalkFrame};
use crate::vegetation::smoothstep;
use glam::{Quat, Vec3};
use std::f32::consts::TAU;

#[derive(Default)]
pub struct LedgeContacts {
    anchors: [Option<Vec3>; 2],
}

impl LedgeContacts {
    /// Face the drop. During stance cancel motion along the path in world
    /// coordinates. Transfer both feet before releasing the trailing one.
    pub fn fit(
        &mut self,
        rig: &Rig,
        pose: &mut Pose,
        frame: WalkFrame,
        turn: f32,
        gust: f32,
        ground: impl Fn(f32, f32) -> f32,
    ) {
        let inverse = frame.model.inverse();
        let stride = frame.stride.clamp(0., 0.72);
        let ankles = [0, 1].map(|i| {
            let t = (frame.phase + 0.5 * i as f32).fract();
            let side = if i == 0 { 1. } else { -1. };
            let forward = (0.25 - t + smoothstep(0.52, 1., t)) * stride;
            let width = 0.14 + 0.17 * stride;
            let x = side * width + turn.signum() * forward;
            let mut base = Vec3::new(x, 0., 0.035);
            let plant = &mut self.anchors[i];
            if turn.abs() < 0.9 || stride == 0. || t > 0.78 {
                *plant = None;
            } else if let Some(point) = *plant {
                let delta = (inverse.transform_point3(point) - base).with_y(0.);
                // Yield on a sharp turn or a position correction, never
                // stretching a planted leg through the supporting leg.
                base += delta.clamp_length_max(0.07) * (1. - smoothstep(0.52, 0.78, t));
            } else if t <= 0.52 {
                *plant = Some(frame.model.transform_point3(base));
            }
            base.x = side * (side * base.x).clamp(0.075, 0.45);
            let swing = (smoothstep(0.52, 0.75, t) - smoothstep(0.75, 1., t)) * (1. - gust);
            base.z += 0.035 * swing;
            base.y = ground(base.x, base.z) + 0.115 + 0.085 * swing;
            base
        });
        rig.side_step(pose, turn, frame.phase, gust, ankles);
    }
}

impl Rig {
    /// Stay facing along the crest. Lower the centre of mass, shift onto
    /// each planted shoe and lift the opposite arm to keep the torso level.
    /// The normal walking solver fits both soles after this adjustment.
    pub fn ridge_balance(&self, pose: &mut Pose, phase: f32, weight: f32, gust: f32) {
        let wave = TAU * phase;
        let loaded = wave.sin();
        self.apply_posture(
            pose,
            -weight * (0.072 + 0.018 * loaded.abs() + 0.10 * gust),
            weight * (5. + 4. * gust),
        );
        let g = self.globals(pose);
        pose.t[self.pelvis] +=
            self.parent_rotation(&g, self.pelvis).inverse() * Vec3::X * (0.041 * loaded * weight);
        self.rotate_global(
            pose,
            &g,
            self.spine,
            Quat::from_rotation_z(0.052 * loaded * weight),
        );
        self.glance(pose, -0.10 * wave.cos() * weight, -0.38 * weight);
        for (i, [upper, lower]) in self.arms.into_iter().enumerate() {
            let Some(hand) = self.names.iter().position(|n| n == ["hand_l", "hand_r"][i]) else {
                continue;
            };
            let side = if i == 0 { 1. } else { -1. };
            let wrist = Vec3::new(
                side * (0.60 + 0.065 * gust - 0.035 * side * loaded),
                1.07 - 0.104 * loaded * side + 0.06 * gust,
                0.17 - 0.12 * side * wave.cos(),
            );
            self.reach_for(
                pose,
                [upper, lower, hand],
                wrist,
                Vec3::new(side, -1., -0.25),
                weight,
            );
        }
    }
}
