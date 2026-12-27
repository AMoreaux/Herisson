//! Shared pose and clothing pass. The caller owns the clock, terrain samples,
//! inventory and GPU mesh slot. An observed player only supplies public props.
mod companion;
use super::{Expression, Handling, Outfit, Wardrobe, JOINTS};
use crate::{adventure_poles, effort_pose::EffortPose};
pub(crate) use companion::{Companion, Step};
use glam::{Mat4, Vec3};
use pyren3d_terrain::trail_mode::{
    anim::{adventure_stride, cadence_factor, descent_posture, target_weights, AnimWeights},
    skeleton::{Pose, Rig, WalkContacts, WalkFrame},
    spec::{ANIM_BLEND_S, CADENCE_MULT_CAP, DESCENT_TORSO_DEG},
};

/// Use simulated m/s throughout. Only the position interpolator works in
/// wall seconds. The local hiker and the recorded ghost already use game time.
pub(crate) fn peer_speed(display_speed: f64) -> f64 {
    display_speed / pyren3d_terrain::aventure::SPEED
}

pub(crate) struct Stride {
    pub target: AnimWeights,
    pub tempo: f64,
    speed: f64,
    slope: f64,
}

impl Stride {
    pub fn new(speed: f64, slope: f64, adventure: bool) -> Self {
        let (target, tempo) = if adventure {
            adventure_stride(speed, slope)
        } else {
            (target_weights(speed, slope), 1.)
        };
        Self {
            target,
            tempo,
            speed,
            slope,
        }
    }

    /// Cadence and displacement must agree before fitting either boot.
    pub fn pace(
        &self,
        rig: &Rig,
        multiplier: f64,
        effort: &EffortPose,
        walking: f64,
    ) -> (f64, f32) {
        let cadence =
            (cadence_factor(multiplier) * effort.cadence()).min(CADENCE_MULT_CAP) * self.tempo;
        if walking <= 0. || self.target.idle > 0. {
            return (cadence, 0.);
        }
        let (walk, stride) = effort.walk_pace(rig, self.speed, self.slope, multiplier);
        (cadence + (walk - cadence) * walking, stride)
    }

    pub fn posture(&self, current: &mut (f64, f64), dt: f64) {
        let (pelvis, torso) = descent_posture(self.slope, self.target.idle == 0.);
        let k = (dt / ANIM_BLEND_S).min(1.);
        current.0 += (pelvis - current.0) * k;
        current.1 += (torso - current.1) * k;
    }
}

/// Keep the eased descent and the knee push off occupied hands.
pub(crate) fn balance(rig: &Rig, pose: &mut Pose, torso: f64, weights: AnimWeights, ease: f32) {
    rig.downhill_balance(pose, (torso / DESCENT_TORSO_DEG) as f32 * ease);
    rig.uphill_push(pose, weights.climb as f32 * ease);
}

pub(crate) fn breathing(speed: f64) -> f32 {
    (speed as f32 * 0.17).min(0.85)
}

/// Weight of the planted pose, including the last step into idle.
pub(crate) struct Walk {
    pub weight: f32,
    pub activity: f32,
    pub phase: f32,
    pub slope: f32,
    pub dt: f32,
}

impl Walk {
    pub fn swing(
        &self,
        rig: &Rig,
        pose: &mut Pose,
        contacts: &mut WalkContacts,
        heading: f64,
        amount: f32,
        occupied: bool,
    ) {
        contacts.momentum.advance(heading, amount, self.dt);
        rig.walk_swing_with_momentum(
            pose,
            self.phase,
            self.slope,
            amount,
            occupied,
            &contacts.momentum,
        );
    }

    /// A partial fit is blended only after the remaining IK pass, so a walk
    /// into a run or a technical stance never applies the same correction twice.
    pub fn fit(
        &self,
        rig: &Rig,
        pose: &mut Pose,
        contacts: &mut WalkContacts,
        model: Mat4,
        stride: f32,
        ground: impl Fn(f32, f32) -> f32,
    ) -> Option<Pose> {
        if self.weight <= 0. {
            *contacts = Default::default();
            return None;
        }
        let mut target = (self.weight < 1.).then(|| pose.clone());
        contacts.fit_transition(
            rig,
            target.as_mut().unwrap_or(pose),
            WalkFrame {
                model,
                phase: self.phase,
                dt: self.dt,
                stride,
            },
            self.activity,
            ground,
        );
        target
    }
}

pub(crate) struct PoleStep {
    pub model: Mat4,
    pub length: f32,
    pub stride: adventure_poles::Stride,
    pub contact: Option<usize>,
    pub rest: f32,
}

impl PoleStep {
    pub fn plant(
        self,
        rig: &Rig,
        pose: &mut Pose,
        poles: &mut adventure_poles::Poles,
        ground: impl Fn(f32, f32) -> f32 + Copy,
    ) -> [Vec3; 2] {
        let slope = self.stride.slope;
        let fatigue = self.stride.fatigue;
        let tips = if self.rest >= 1. {
            // Drop old anchors before a new start or a turn in place.
            *poles = Default::default();
            [Vec3::ZERO; 2]
        } else {
            poles.swing(self.model, self.contact, self.stride, ground)
        };
        let tips = crate::effort_pose::rest_tips(tips, self.rest, slope, ground);
        rig.plant_poles(pose, tips, self.length, slope, fatigue);
        tips
    }
}

impl Outfit {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn styled(mut self, mobile: bool) -> Self {
        self.diorama = crate::relief::diorama();
        self.realistic = !crate::ortho::illustrated() && !mobile;
        self.cinema = self.realistic && crate::relief::cinematic();
        self
    }
}

/// Keep the same prop, grip and clothing geometry from the first reach until
/// the face and the virtual joints have been updated, even on a mesh cache hit.
pub(crate) struct Actor {
    pub look: Outfit,
    motion: Option<Handling>,
}

impl Actor {
    pub fn new(mut look: Outfit, motion: Option<Handling>) -> Self {
        if let Some(action) = motion {
            action.prepare(&mut look);
        }
        Self { look, motion }
    }

    pub fn before_ik(&self, rig: &Rig, pose: &mut Pose, ground: impl Fn(f32, f32) -> f32) {
        if let Some(action) = self.motion.filter(|m| !m.quick()) {
            action.pose(rig, pose, self.look, ground(0.035, 0.615));
        }
    }

    pub fn contact(&self, rig: &Rig, pose: &mut Pose) {
        if let Some(action) = self.motion {
            action.contact(rig, pose, self.look);
        }
    }

    pub fn finish(
        &self,
        wardrobe: &Wardrobe,
        joints: &mut [[f32; 16]; JOINTS],
        ground: impl Fn(f32, f32) -> f32,
        expression: Option<Expression>,
    ) {
        if let Some(action) = self.motion {
            action.equipment(wardrobe, self.look, joints, ground);
        }
        if let Some(expression) = expression {
            wardrobe.face(self.look, joints, expression.handling(self.motion));
        }
    }
}

pub(crate) fn skin(rig: &Rig, pose: &Pose) -> [[f32; 16]; JOINTS] {
    let mut joints = [[0.; 16]; JOINTS];
    for (slot, matrix) in joints.iter_mut().zip(rig.skin_matrices(pose)) {
        *slot = matrix;
    }
    joints
}

#[cfg(test)]
mod tests;
