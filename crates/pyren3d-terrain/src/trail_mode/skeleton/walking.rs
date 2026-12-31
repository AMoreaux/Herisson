//! Grounded walking in Aventure. The clip supplies cadence and body motion.
//! Plan both shoes first so the two legs share a single reachable pelvis.
use super::{Pose, Rig};
use crate::vegetation::smoothstep;
use glam::{Mat4, Quat, Vec3};

#[derive(Clone, Copy)]
pub struct WalkFrame {
    pub model: Mat4,
    pub phase: f32,
    pub dt: f32,
    /// Expected horizontal travel per full gait cycle, in metres.
    pub stride: f32,
}

#[derive(Default)]
pub struct WalkContacts {
    pub momentum: WalkMomentum,
    previous: Option<WalkFrame>,
    plants: [Option<Plant>; 2],
    drop: f32,
}

#[derive(Clone, Copy)]
struct Plant {
    origin: Vec3,
    forward: Vec3,
    grade: f32,
    bank: f32,
    retreat: f32,
}

#[derive(Clone, Copy)]
struct Shoe {
    ankle: Vec3,
    tilt: Quat,
}

pub(super) const HEEL: Vec3 = Vec3::new(0., -0.106, -0.05);
pub(super) const TOE: Vec3 = Vec3::new(0., -0.106, 0.236);

impl WalkContacts {
    fn shoe(
        &mut self,
        i: usize,
        frame: WalkFrame,
        inverse: Mat4,
        activity: f32,
        ground: &impl Fn(f32, f32) -> f32,
    ) -> Shoe {
        let t = (frame.phase + 0.5 * i as f32).fract();
        let side = if i == 0 { 1. } else { -1. };
        // Heel strike at zero, roll over the toe, then swing to the next heel.
        let swing = smoothstep(0.50, 1., t);
        let travel = (0.22 - t) * frame.stride;
        let mut base = Vec3::new(side * 0.098, 0., travel);
        let mut yaw = 0.;
        let mut lock = 0.;
        let plant = &mut self.plants[i];
        if activity == 0. {
            *plant = None;
        }
        if let Some(p) = *plant {
            let at = inverse.transform_point3(p.origin);
            let dir = inverse.transform_vector3(p.forward);
            let delta = (at - base).with_y(0.);
            // On accelerated traversals the body may outrun the foot.
            // Yield gradually beyond six centimetres of correction. Keep
            // the same anchor until lift-off instead of repeatedly replanting.
            lock = 1. - smoothstep(0.50, 0.79, t);
            let extra = (delta.length() - 0.06).max(0.);
            let limit = 0.06 + 0.035 * (1. - (-extra / 0.035).exp());
            base += delta.clamp_length_max(limit) * lock;
            yaw = dir.x.atan2(dir.z).clamp(-0.45, 0.45) * lock;
            if lock == 0. {
                *plant = None;
            }
        }
        base.z += swing * frame.stride;
        // Settle into a slightly staggered stance before sampling the sole.
        // At rest neither the previous swing nor the idle clip steers a boot.
        let walking = base;
        if activity < 1. {
            // Give the uphill knee room by setting its foot a little ahead.
            let x = side * 0.115;
            let rise = ground(x, 0.) - ground(-x, 0.);
            let rest = Vec3::new(x, 0., 0.02 + (0.65 * rise).clamp(-0.06, 0.12));
            base = rest.lerp(walking, activity);
        }
        let heading = Quat::from_rotation_y(yaw * activity + side * 0.08 * (1. - activity));
        let sample = move |x, z| {
            let p = base + heading * Vec3::new(x, 0., z);
            ground(p.x, p.z)
        };
        let front = sample(0., TOE.z);
        let back = sample(0., HEEL.z);
        let fly = activity * (smoothstep(0.50, 0.74, t) - smoothstep(0.74, 1., t));
        let rise = (front - back) / (TOE.z - HEEL.z);
        let mut grade = rise.atan();
        let mut bank = ((sample(0.09, 0.08) - sample(-0.09, 0.08)) / 0.18).atan();
        // A short, steep ledge can be much higher than the path slope.
        // Pull the landing back uphill, or bring the trailing heel forward
        // downhill, before the knee folds up against the hip.
        // Ease out the correction when the trailing leg runs out of reach.
        let room = 0.225 - 0.14 * fly;
        let shorten = |height: f32, slope: f32| {
            ((height - room) / slope.max(0.6)).clamp(0., 0.26) * smoothstep(0.6, 0.8, slope)
        };
        let mut retreat = shorten(front, rise) - shorten(back, -rise);
        if let Some(p) = *plant {
            lock *= activity;
            retreat += (p.retreat - retreat) * lock * (1. - smoothstep(0.20, 0.53, t));
            grade += (p.grade - grade) * lock;
            bank += (p.bank - bank) * lock;
        } else if t < 0.50 && activity > 0. {
            *plant = Some(Plant {
                origin: frame.model.transform_point3(walking),
                forward: frame.model.transform_vector3(Vec3::Z),
                grade,
                bank,
                retreat,
            });
        }
        base -= heading * Vec3::Z * retreat;
        let climb = smoothstep(0., 0.55, grade);
        let roll = (0.49 + 0.06 * climb - 0.04 * smoothstep(0., 0.5, -grade))
            * smoothstep(0.18, 0.55, t)
            * (1. - smoothstep(0.66, 0.94, t));
        let heel = (0.16 - 0.13 * climb) * (1. - smoothstep(0., 0.13, t) + smoothstep(0.86, 1., t));
        let support = heading
            * Quat::from_rotation_z(bank.clamp(-0.21, 0.21) * (1. - 0.87 * fly))
            * Quat::from_rotation_x((-grade).clamp(-0.13, 0.46) * (1. - fly));
        let tilt = support * Quat::from_rotation_x((roll - heel) * activity);
        let heel_weight = 1. - smoothstep(0.14, 0.18, t) + smoothstep(0.7, 0.95, t);
        let pivot = TOE.lerp(HEEL, heel_weight);
        let mut ankle = base + support * pivot - tilt * pivot;
        // Test the edges as well as the centre. On a cross slope the shoe
        // can rest on its uphill edge without twisting the ankle to match it.
        ankle.y = f32::NEG_INFINITY;
        for z in [HEEL.z, 0.09, TOE.z] {
            for x in [-0.05, 0., 0.05] {
                let edge = tilt * Vec3::new(x, HEEL.y, z);
                ankle.y = ankle
                    .y
                    .max(ground(ankle.x + edge.x, ankle.z + edge.z) - edge.y);
            }
        }
        // Probe ahead of the *swinging* boot only. Subtract the tangent
        // of the current tread, so neither a steady slope nor the other
        // leg acquires an extra bounce. Ease off before heel strike.
        let mut obstacle = 0_f32;
        if fly > 0. && t < 0.95 {
            for dz in [0.09, 0.19] {
                obstacle = obstacle.max(sample(0., TOE.z + dz) - front - dz * rise.max(0.));
            }
            obstacle = obstacle.min(0.135) * (1. - smoothstep(0.78, 0.95, t));
        }
        ankle.y += (0.068 + 0.034 * climb + obstacle) * fly;
        Shoe { ankle, tilt }
    }

    pub fn fit(
        &mut self,
        rig: &Rig,
        pose: &mut Pose,
        frame: WalkFrame,
        ground: impl Fn(f32, f32) -> f32,
    ) {
        self.fit_transition(rig, pose, frame, 1., ground);
    }

    /// Blend the two foot targets before solving the legs. Interpolating
    /// already-solved knees and ankles can put the soles through the slope.
    pub fn fit_transition(
        &mut self,
        rig: &Rig,
        pose: &mut Pose,
        mut frame: WalkFrame,
        activity: f32,
        ground: impl Fn(f32, f32) -> f32,
    ) {
        let inverse = frame.model.inverse();
        if let Some(old) = self.previous {
            let delta = inverse * old.model;
            if delta.w_axis.truncate().length() > 0.6
                || delta.z_axis.z < 0.7
                || (frame.phase - old.phase).rem_euclid(1.) > 0.35
            {
                *self = Self::default();
            } else if frame.stride == 0. {
                frame.stride = old.stride;
            } else {
                // In particular, do not stretch the last stride when speed
                // drops to zero before the walking clip has blended out.
                frame.stride =
                    old.stride + (frame.stride - old.stride) * (1. - (-12. * frame.dt).exp());
            }
        }
        let shoes = [0, 1].map(|i| self.shoe(i, frame, inverse, activity, &ground));
        let g = rig.globals(pose);
        let at = |i: usize| g[i].w_axis.truncate();
        // Transfer weight over the planted shoe. Limit lowering by the
        // longer reach, and ease the return after the trailing toe lifts.
        let uphill = smoothstep(0., 0.58, ground(0., 0.5) - ground(0., -0.5));
        let mut shift = Vec3::new(0., 0.082 * uphill, 0.055 * uphill)
            + Vec3::X * (0.012 * activity * (frame.phase * std::f32::consts::TAU).sin());
        let mut drop = 0f32;
        for (leg, shoe) in rig.legs.iter().zip(shoes) {
            let hip = at(leg.thigh);
            let knee = at(leg.calf);
            let reach = 0.969 * (hip.distance(knee) + knee.distance(at(leg.foot)));
            let d = hip + shift - shoe.ankle;
            let height = (reach * reach - d.x * d.x - d.z * d.z).max(0.).sqrt();
            drop = drop.max(d.y - height);
        }
        let wanted = drop.min(0.2);
        self.drop =
            (self.drop + (wanted - self.drop) * (1. - (-6. * frame.dt).exp())).max(wanted - 0.008);
        shift.y -= self.drop;
        pose.t[rig.pelvis] += rig.parent_rotation(&g, rig.pelvis).inverse() * shift;
        for (i, (leg, mut shoe)) in rig.legs.iter().zip(shoes).enumerate() {
            let side = if i == 0 { 1. } else { -1. };
            let pole = Vec3::new(side * 0.11, 0., 1.);
            let hip = at(leg.thigh) + shift;
            let knee = at(leg.calf);
            let lengths = [at(leg.thigh).distance(knee), knee.distance(at(leg.foot))];
            // Keep the shin-to-shoe angle roughly between 63 and 117 degrees.
            // Re-evaluate the knee as the heel moves around the same toe.
            let pivot = shoe.ankle + shoe.tilt * TOE;
            for _ in 0..3 {
                let knee = Rig::joint_target(hip, shoe.ankle, pole, lengths);
                let angle = (knee - shoe.ankle).angle_between(shoe.tilt * Vec3::Z);
                let turn = angle.clamp(1.10, 2.05) - angle;
                if turn.abs() < 0.001 {
                    break;
                }
                shoe.tilt *= Quat::from_rotation_x(turn);
                shoe.ankle = pivot - shoe.tilt * TOE;
            }
            rig.reach_for(pose, [leg.thigh, leg.calf, leg.foot], shoe.ankle, pole, 1.);
            let solved = rig.globals(pose);
            let foot =
                Quat::from_mat4(&(solved[leg.foot] * rig.inverse_bind[leg.foot])).normalize();
            rig.rotate_global(pose, &solved, leg.foot, shoe.tilt * foot.inverse());
            // The rigid boot already rolls around its sole. Applying the
            // clip's toe bend again would lift the forefoot off the ground.
            if let Some(toe) = leg.toe {
                pose.r[toe] = rig.rest.r[toe];
            }
        }
        self.previous = Some(frame);
    }
}

impl WalkFrame {
    /// Match the visible travel at walking speed, including the Adventure
    /// clock. Cap the cycle rate before the feet start to flicker at speed.
    pub fn pace(rig: &Rig, speed: f64, slope: f64, multiplier: f64) -> (f64, f32) {
        let travel = speed * multiplier;
        let rate = (travel / Self::stride(slope)).clamp(0.36, 1.75);
        let clip = &rig.clips[1];
        let base = super::super::anim::clip_rate(speed, f64::from(clip.speed_mps))
            / f64::from(clip.duration);
        (rate / base, (travel / rate).clamp(0.06, 1.22) as f32)
    }

    pub(super) fn stride(slope: f64) -> f64 {
        // Above 25°, keep the vertical step near 25–30 cm. The stride
        // spans both feet. Cadence takes up the difference at walking speed.
        let steep = super::super::anim::smoothstep(25., 45., slope.abs());
        1.15 - 0.21 * (slope.abs() / 25.).min(1.) - 0.36 * steep
    }
}

/// Short-lived response to the displayed heading and the walk/idle blend.
/// Positive yaw is left on the mirrored character, opposite compass bearings.
#[derive(Default)]
pub struct WalkMomentum {
    bearing: Option<f64>,
    turn: f32,
    pace: f32,
}

impl WalkMomentum {
    /// A pause or a discontinuous heading change discards the old turn.
    /// Filter only the animation, never the heading used for navigation.
    pub fn advance(&mut self, heading: f64, activity: f32, dt: f32) {
        let last = self.bearing.replace(heading).unwrap_or(heading);
        let change = super::super::speed::delta_deg(heading, last) as f32;
        if activity <= 0. || dt <= 0. || dt > 0.2 || change.abs() > 45. {
            self.turn = 0.;
            self.pace = activity;
            self.bearing = None;
            return;
        }
        let rate = (change / (dt * 100.)).clamp(-1., 1.);
        self.turn += (rate - self.turn) * (1. - (-dt / 0.11).exp());
        self.pace += (activity - self.pace) * (1. - (-dt / 0.16).exp());
    }
}

impl Rig {
    /// The clip already swings each arm opposite its leg. Lead that swing
    /// with the chest, then let the forearms catch up after the weight shifts.
    pub fn walk_swing(
        &self,
        pose: &mut Pose,
        phase: f32,
        slope_deg: f32,
        weight: f32,
        occupied: bool,
    ) {
        let steady = WalkMomentum {
            pace: weight,
            ..Default::default()
        };
        self.walk_swing_with_momentum(pose, phase, slope_deg, weight, occupied, &steady);
    }

    /// Keep a live walk responsive to starts, stops and turns.
    pub fn walk_swing_with_momentum(
        &self,
        pose: &mut Pose,
        phase: f32,
        slope_deg: f32,
        weight: f32,
        occupied: bool,
        momentum: &WalkMomentum,
    ) {
        if weight <= 0. {
            return;
        }
        let (shift, strike) = (phase * std::f32::consts::TAU).sin_cos();
        let uphill = smoothstep(0., 25., slope_deg);
        let downhill = smoothstep(0., 25., -slope_deg);
        let lead = weight * if occupied { 0.55 } else { 1. };
        // The chest starts the turn, the inside shoulder drops. Lean into
        // the first step and rock back slightly as the last foot settles.
        let curve = weight * momentum.turn;
        let drive = weight - momentum.pace;
        let chest = Quat::from_rotation_y(-0.049 * shift * lead + 0.12 * curve)
            * Quat::from_rotation_z((0.022 * strike - 0.018 * shift) * lead - 0.082 * curve)
            * Quat::from_rotation_x(0.18 * drive * weight);

        // Work from the wrists up in the original model frame. Counter the
        // chest at the neck to keep the gaze and headlamp direction steady.
        let g = self.globals(pose);
        if !occupied {
            for (i, [upper, lower]) in self.arms.into_iter().enumerate() {
                let side = if i == 0 { 1. } else { -1. };
                let forward = 0.5 * (1. - side * strike);
                let bend = (0.055 + 0.14 * uphill) * forward + 0.065 * uphill;
                let elbow = 0.088 * side * shift - bend;
                let outside = (-side * curve).max(0.);
                // Open the arm opposite the supporting leg a little wider.
                let counter = smoothstep(15., 35., -slope_deg) * (0.17 - side * shift * 0.09);
                let arm = Quat::from_rotation_z(
                    side * ((downhill * 0.13 + counter) * weight + 0.115 * outside),
                ) * Quat::from_rotation_x(side * 0.038 * shift * weight);
                self.rotate_global(pose, &g, lower, Quat::from_rotation_x(elbow * weight));
                self.rotate_global(pose, &g, upper, arm);
            }
        }
        self.rotate_global(pose, &g, self.neck, chest.inverse());
        self.rotate_global(pose, &g, self.spine, chest);
    }

    /// Preserve the independent head, arms and pack during a gait transition.
    pub fn blend_walk(&self, pose: &mut Pose, target: &Pose, weight: f32) {
        pose.t[self.pelvis] = pose.t[self.pelvis].lerp(target.t[self.pelvis], weight);
        for leg in self.legs {
            for j in [leg.thigh, leg.calf, leg.foot].into_iter().chain(leg.toe) {
                pose.r[j] = pose.r[j].slerp(target.r[j], weight);
            }
        }
    }
}

#[test]
fn a_stone_beyond_the_left_toe_does_not_lift_the_supporting_right_boot() {
    let frame = WalkFrame {
        model: Mat4::IDENTITY,
        phase: 0.75,
        dt: 0.016,
        stride: 1.,
    };
    let stone = |x: f32, z: f32| {
        if x > 0. && (z - (TOE.z + 0.16)).abs() < 0.035 {
            0.11
        } else {
            0.
        }
    };
    let ankle = |i, ground: &dyn Fn(f32, f32) -> f32| {
        WalkContacts::default()
            .shoe(i, frame, Mat4::IDENTITY, 1., &ground)
            .ankle
    };
    assert!(ankle(0, &stone).y - ankle(0, &|_, _| 0.).y > 0.09);
    assert_eq!(ankle(1, &stone), ankle(1, &|_, _| 0.));
}
