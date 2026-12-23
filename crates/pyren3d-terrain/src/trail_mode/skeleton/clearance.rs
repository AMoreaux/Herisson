//! Contact correction after the walking, climbing and recovery clips have
//! been combined. All points here are in metres in the runner's frame.
use super::{Pose, Rig};
use crate::vegetation::smoothstep;
use glam::{Quat, Vec3};

impl Rig {
    /// Keep a crouch from pushing the skeleton through a steep surface.
    /// The route, world origin and animation clock are left untouched.
    pub fn clear_slope(&self, pose: &mut Pose, ground: impl Fn(f32, f32) -> f32, support: f32) {
        let gradient = |p: Vec3, r: f32| {
            Vec3::new(
                ground(p.x + r, p.z) - ground(p.x - r, p.z),
                0.,
                ground(p.x, p.z + r) - ground(p.x, p.z - r),
            ) / (2. * r)
        };
        let hill = gradient(Vec3::ZERO, 0.4);
        let steep = smoothstep(0.22, 0.68, hill.length());
        if steep == 0. {
            return;
        }
        let uphill = hill.normalize_or_zero();
        let before = self.globals(pose);
        let at = |i: usize| before[i].w_axis.truncate();

        // Leave room between the knees and the slope. The walking clip can
        // lower the hips a second time when the climbing posture blends in.
        let pelvis = at(self.pelvis);
        let shift = -uphill * (0.18 * steep) + Vec3::Y * ((0.73 - pelvis.y).max(0.) * steep);
        pose.t[self.pelvis] += self.parent_rotation(&before, self.pelvis).inverse() * shift;

        // Test the skull, not the neck pivot. Uncurl the spine before
        // resolving the arms so an extended palm can stay on its hold.
        let skull = (before[self.head] * self.inverse_bind[self.head])
            .transform_vector3(Vec3::new(0., 0.14, 0.04));
        let head = at(self.head) + skull + shift;
        let front = head + uphill * 0.15;
        let overlap = ground(front.x, front.z) + 0.13 - head.y;
        if overlap > 0. {
            let axis = uphill.cross(Vec3::Y);
            let angle = (overlap / 0.65).min(1.05) * steep;
            self.rotate_global(
                pose,
                &before,
                self.spine,
                Quat::from_axis_angle(axis, angle),
            );
        }

        let lifts = self.legs.map(|leg| {
            let a = at(leg.foot);
            (a.y - ground(a.x, a.z) - 0.10).max(0.)
        });
        let planted = lifts[0].min(lifts[1]);
        for (i, leg) in self.legs.iter().enumerate() {
            let side = if i == 0 { 1. } else { -1. };
            let ankle = at(leg.foot);
            // Fit a sole, not just the ankle. Preserve the swing clearance
            // and keep both the heel and toe on the visible side of the mesh.
            let slope = gradient(ankle, 0.09);
            let normal = (Vec3::Y - slope.clamp_length_max(1.6)).normalize();
            let tilt = Quat::from_rotation_arc(Vec3::Y, normal);
            let lift = (lifts[i] - planted).min(0.12);
            let mut height = f32::NEG_INFINITY;
            for z in [-0.065, 0.07, 0.235] {
                let p = ankle + tilt * Vec3::new(0., -0.10, z);
                height = height.max(ground(p.x, p.z) + ankle.y - p.y);
            }
            let target = Vec3::new(ankle.x, height + lift, ankle.z);
            let pole = Vec3::new(side, 0., 0.24) - uphill * 0.42;
            self.reach_for(pose, [leg.thigh, leg.calf, leg.foot], target, pole, steep);
            let g = self.globals(pose);
            let foot = Quat::from_mat4(&(g[leg.foot] * self.inverse_bind[leg.foot])).normalize();
            self.rotate_global(
                pose,
                &g,
                leg.foot,
                Quat::IDENTITY.slerp(tilt * foot.inverse(), steep),
            );
        }
        if support <= 0. {
            return;
        }
        for (i, [upper, lower]) in self.arms.into_iter().enumerate() {
            let Some(hand) = self.names.iter().position(|n| n == ["hand_l", "hand_r"][i]) else {
                continue;
            };
            let side = if i == 0 { 1. } else { -1. };
            let mut wrist = at(hand);
            let normal = (Vec3::Y - gradient(wrist, 0.09)).normalize();
            let gap = (wrist.y - ground(wrist.x, wrist.z)) * normal.y;
            wrist += normal * (0.084 - gap).clamp(0., 0.26);
            self.reach_for(
                pose,
                [upper, lower, hand],
                wrist,
                Vec3::new(side, 0.2, -0.8),
                steep * support,
            );
            // The fingers, thumb and outer edge of the palm can each
            // touch the rock first as the wrist turns.
            let g = self.globals(pose);
            let palm = g[hand].w_axis.truncate();
            let skin = g[hand] * self.inverse_bind[hand];
            let mut turn = Quat::IDENTITY;
            for offset in [
                Vec3::new(0.233 * side, 0., 0.),
                Vec3::new(0.125 * side, -0.09, 0.09),
                Vec3::new(0.105 * side, -0.085, -0.055),
            ] {
                let finger = turn * skin.transform_vector3(offset);
                let tip = palm + finger;
                let depth = ground(tip.x, tip.z) + 0.065 - tip.y;
                if depth > 0. {
                    let axis = finger.cross(normal).normalize_or_zero();
                    if axis != Vec3::ZERO {
                        let length = finger.length();
                        let start = finger.dot(normal);
                        let end = start + depth * normal.y;
                        let angle = (end / length).clamp(-1., 1.).asin()
                            - (start / length).clamp(-1., 1.).asin();
                        turn = Quat::from_axis_angle(axis, angle) * turn;
                    }
                }
            }
            self.rotate_global(pose, &g, hand, Quat::IDENTITY.slerp(turn, steep * support));
        }
    }
}
