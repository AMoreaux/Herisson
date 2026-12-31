//! Reconstruct only visible motion from the interpolated public position.
//! Contact history follows a person, never a mesh slot.
use super::*;
use crate::adventure_gestures::PackMotion;
use pyren3d_terrain::{
    aventure::SPEED,
    trail_mode::anim::{AdventureGait, WeightBlender},
    vegetation::smoothstep,
};

#[derive(Default)]
pub(crate) struct Companion {
    blender: WeightBlender,
    gait: AdventureGait,
    contacts: WalkContacts,
    posture: (f64, f64),
    poles: adventure_poles::Poles,
    foot: Option<usize>,
    pack: PackMotion,
    swing: f32,
    tips: Option<([Vec3; 2], f32)>,
}

pub(crate) struct Step {
    pub model: Mat4,
    pub heading: f64,
    pub speed: f64,
    pub dt: f64,
    pub reduced: bool,
    pub cue: Option<(crate::adventure_motion::cue::Cue, bool)>,
}

impl Companion {
    pub fn pose(
        &mut self,
        rig: &Rig,
        phases: &mut [f32; 4],
        step: Step,
        actor: Option<&Actor>,
        ground: impl Fn(f32, f32) -> f32 + Copy,
    ) -> Pose {
        let Step {
            model,
            heading,
            speed,
            dt,
            reduced,
            cue,
        } = step;
        // The query is in mirrored model space, forward is always +Z.
        let slope = f64::from((ground(0., 0.5) - ground(0., -0.5)).atan().to_degrees());
        let stride = Stride::new(speed, slope, true);
        let weights = if reduced {
            self.gait = Default::default();
            self.blender.update(stride.target, dt)
        } else {
            self.blender.current = self
                .gait
                .advance(self.blender.current, stride.target, dt, 0.);
            self.blender.current
        };
        let (pace, length) = stride.pace(
            rig,
            SPEED,
            &EffortPose::default(),
            weights.walk + weights.climb,
        );
        rig.advance_phases(phases, weights, speed, dt, pace);
        stride.posture(&mut self.posture, dt);
        let motion = actor.and_then(|a| a.motion);
        let cue = cue.filter(|_| !reduced && motion.is_none() && speed <= 0.1);
        let occupied = actor.is_some_and(|a| a.look.gesture_gear().occupied);
        let quick = motion.is_none_or(|m| m.quick());
        let (weight, activity) = weights.walk_contacts(quick);
        let walk = Walk {
            weight,
            activity,
            phase: phases[1],
            slope: slope as f32,
            dt: dt as f32,
        };
        let mut pose = rig.blend(weights, *phases);
        self.swing = if reduced || motion.is_some() {
            0.
        } else {
            weight * activity
        };
        walk.swing(
            rig,
            &mut pose,
            &mut self.contacts,
            heading,
            self.swing,
            occupied,
        );
        rig.apply_posture(&mut pose, self.posture.0 as f32, self.posture.1 as f32);
        if !reduced && motion.is_none() && cue.is_none() {
            rig.slope_stride(
                &mut pose,
                walk.phase,
                walk.slope,
                weights,
                1.,
                walk.weight >= 1.,
            );
        }
        if let Some(actor) = actor {
            actor.before_ik(rig, &mut pose, ground);
        }
        // A pitch bends the knees. Fit the resulting pose to the same
        // sampled ground as a walking companion, before applying foot IK.
        if let Some((cue, large_head)) = cue {
            cue.pose(rig, &mut pose, large_head);
        }
        let target = walk.fit(rig, &mut pose, &mut self.contacts, model, length, ground);
        if weight < 1. {
            let normal = |x, z| crate::lidar::surface_normal(x, z, 0.12, ground);
            rig.foot_ik_with_lift(
                &mut pose,
                &ground,
                &normal,
                1.,
                weights.climb_lift(stride.tempo),
            );
        }
        if let Some(target) = target {
            rig.blend_walk(&mut pose, &target, weight);
        }
        if !reduced && motion.is_none() && cue.is_none() && !occupied {
            balance(rig, &mut pose, self.posture.1, weights, 1.);
        }
        let poles = actor
            .and_then(|a| a.look.pole_length())
            .filter(|_| quick && !reduced);
        self.tips = if let Some(length) = poles {
            let foot = (speed > 0.).then_some(usize::from(phases[1] >= 0.5));
            let contact = foot.filter(|_| foot != self.foot);
            self.foot = foot;
            let step = PoleStep {
                model,
                length,
                stride: adventure_poles::Stride {
                    phase: phases[1],
                    slope: slope as f32,
                    fatigue: 0.,
                    rough: false,
                    powder: 0.,
                    reverse: false,
                    ford: 0.,
                },
                contact,
                rest: smoothstep(0., 1., weights.idle as f32),
            };
            Some((step.plant(rig, &mut pose, &mut self.poles, ground), length))
        } else {
            self.foot = None;
            self.poles = Default::default();
            None
        };
        pose
    }

    pub fn gear(&mut self, look: Outfit, joints: &mut [[f32; 16]; JOINTS], dt: f32) {
        if let Some((tips, length)) = self.tips {
            Wardrobe::aim_poles(joints, tips, length);
        }
        let bag = &mut joints[super::super::BAG];
        let follow = if look.gesture_gear().straps {
            self.swing
        } else {
            0.
        };
        *bag = self
            .pack
            .follow(Mat4::from_cols_array(bag), follow, dt)
            .to_cols_array();
    }
}
