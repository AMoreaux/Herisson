//! Contact correction after the walking, climbing and recovery clips have
//! been combined. All points here are in metres in the runner's frame.
use super::{
    footholds::{lower_step, sole_tilt, Boot, TOE},
    slope::Motion,
    Footholds, Pose, Rig,
};
use crate::vegetation::smoothstep;
use glam::{Mat3, Mat4, Quat, Vec3};

/// One ascending stride, in the same phase as the climbing clip.
#[derive(Clone, Copy)]
pub struct ClimbStep {
    pub phase: f32,
    pub weight: f32,
    pub focus: Option<(Vec3, f32)>,
}

/// On descent the leg on the same side as the reaching hand is free.
#[derive(Clone, Copy)]
pub enum RockStep {
    Up(ClimbStep),
    Down { phase: f32, weight: f32 },
}

impl RockStep {
    pub(super) fn weight(self) -> f32 {
        match self {
            Self::Up(s) => s.weight,
            Self::Down { weight, .. } => weight,
        }
    }

    pub(super) fn stance(self) -> f32 {
        match self {
            Self::Up(s) => s.phase,
            Self::Down { phase, .. } => (phase + 0.5).fract(),
        }
    }
}

impl ClimbStep {
    // Reserve the end of the swing for testing the hold. The next pull
    // starts at the phase wrap, after a short interval of stillness.
    pub const TOUCH: f32 = 0.885;

    fn probe(self, hand: usize) -> (f32, f32) {
        let t = (self.phase + if hand == 0 { 0.5 } else { 0. }).fract();
        // Brush the near edge, feel outwards, then centre on the chosen lip.
        let outward = smoothstep(0.71, 0.79, t);
        let inward = smoothstep(0.63, 0.71, t) - outward;
        let sweep = outward - smoothstep(0.79, Self::TOUCH, t) - 0.68 * inward;
        let press = smoothstep(Self::TOUCH, 0.925, t) - smoothstep(0.925, 0.97, t);
        (sweep * self.weight, press * self.weight)
    }
}

impl Rig {
    // The hand starts its swing before the leg pushes. Keep turning through
    // touchdown, then unwind as the elbow takes the load.
    fn turn_to_hold(
        &self,
        pose: &mut Pose,
        before: &[Mat4],
        shift: Vec3,
        step: ClimbStep,
        steep: f32,
        boots: Option<[Boot; 2]>,
    ) {
        let phase = (step.phase - 0.12).rem_euclid(1.);
        let i = usize::from(phase >= 0.5);
        let t = (phase * 2.).fract();
        let side = if i == 0 { 1. } else { -1. };
        let [upper, lower] = self.arms[i];
        let Some(hand) = self.names.iter().position(|n| n == ["hand_l", "hand_r"][i]) else {
            return;
        };
        let at = |j: usize| before[j].w_axis.truncate();
        let length = at(upper).distance(at(lower)) + at(lower).distance(at(hand));
        let reach = at(hand) - (at(upper) + shift);
        let amount = smoothstep(0.72, 0.99, reach.length() / length)
            * smoothstep(0.12, 0.36, reach.z)
            * step.weight
            * steep;
        if amount <= 0. {
            return;
        }

        // +X is left. A negative yaw brings the left hip towards the wall.
        // Twist around the inclined spine so the head stays over the chest.
        let hip = smoothstep(0., 0.42, t) - smoothstep(0.59, 1., t);
        let shoulder = smoothstep(0.09, 0.58, t) - smoothstep(0.71, 1., t);
        // Yield at the hip before an almost straight leg would drag the
        // toe forward. The spine can still complete the reach.
        let room = boots.map_or(1., |boots| {
            let leg = self.legs[i];
            let length = at(leg.thigh).distance(at(leg.calf)) + at(leg.calf).distance(at(leg.foot));
            let extension = (at(leg.thigh) + shift).distance(boots[i].ankle) / length;
            1. - boots[i].lock * smoothstep(0.94, 0.98, extension)
        });
        let yaw = Quat::from_rotation_y(-side * 0.15 * hip * amount * room);
        let axis = (at(self.neck) - at(self.spine)).normalize_or(Vec3::Y);
        let twist = Quat::from_axis_angle(axis, -side * 0.38 * shoulder * amount);
        // All rotations use the same pre-turn parent frames. Cancel the
        // inherited rotation at the neck to preserve the independent gaze.
        self.rotate_global(pose, before, self.pelvis, yaw);
        self.rotate_global(pose, before, self.spine, yaw.inverse() * twist);
        self.rotate_global(pose, before, self.neck, twist.inverse());
        // The opposite shoulder can roll forward on the rib cage while
        // its hand carries weight. Don't pull that palm off the rock.
        let brace = self.arms[1 - i][0];
        if let Some(clavicle) = self.parent[brace] {
            self.rotate_global(pose, before, clavicle, twist.inverse());
        }
    }

    /// Keep a crouch from pushing the skeleton through a steep surface.
    /// The route, world origin and animation clock are left untouched.
    pub fn clear_slope(&self, pose: &mut Pose, ground: impl Fn(f32, f32) -> f32, support: f32) {
        self.clear_slope_with_step(pose, ground, support, None);
    }

    /// Return the actual weight shift in model space for the backpack.
    pub fn clear_slope_with_step(
        &self,
        pose: &mut Pose,
        ground: impl Fn(f32, f32) -> f32,
        support: f32,
        step: Option<ClimbStep>,
    ) -> Vec3 {
        self.clear_slope_with_contacts(pose, ground, support, step, None)
    }

    /// Keep a pair of footholds across frames while the model moves uphill.
    pub fn clear_slope_with_contacts(
        &self,
        pose: &mut Pose,
        ground: impl Fn(f32, f32) -> f32,
        support: f32,
        step: Option<ClimbStep>,
        contacts: Option<(&mut Footholds, Mat4)>,
    ) -> Vec3 {
        self.clear_slope_with_grips(
            pose,
            ground,
            support,
            step.map(RockStep::Up),
            contacts,
            None,
        )
    }

    /// Keep the requested palm contacts through the hip and shoulder turn.
    /// The first arm solve may have stopped short before the body moved.
    pub fn clear_slope_with_grips(
        &self,
        pose: &mut Pose,
        ground: impl Fn(f32, f32) -> f32,
        support: f32,
        stride: Option<RockStep>,
        contacts: Option<(&mut Footholds, Mat4)>,
        wrists: Option<[Vec3; 2]>,
    ) -> Vec3 {
        let gradient = |p: Vec3, r: f32| {
            Vec3::new(
                ground(p.x + r, p.z) - ground(p.x - r, p.z),
                0.,
                ground(p.x, p.z + r) - ground(p.x, p.z - r),
            ) / (2. * r)
        };
        let hill = gradient(Vec3::ZERO, 0.4);
        let steep = smoothstep(0.22, 0.68, hill.length());
        // Keep the ankle aligned while pausing to breathe or free a hand,
        // even when the climbing stride and its anchors are inactive.
        let brace = if contacts.is_some() {
            support * smoothstep(0.35, 0.68, hill.z)
        } else {
            0.
        };
        let step = match stride {
            Some(RockStep::Up(step)) => Some(step),
            _ => None,
        };
        let mut contacts = contacts.and_then(|(feet, model)| {
            if let Some(step) = stride.filter(|_| steep > 0.) {
                Some((feet, model, step))
            } else {
                *feet = Footholds::default();
                None
            }
        });
        if steep == 0. {
            return Vec3::ZERO;
        }
        let uphill = hill.normalize_or_zero();
        let before = self.globals(pose);
        let at = |i: usize| before[i].w_axis.truncate();

        let mut boots = contacts.as_mut().map(|(feet, model, step)| {
            feet.place(
                *step,
                *model,
                self.legs.map(|leg| at(leg.foot)),
                &ground,
                gradient,
            )
        });

        // Leave room between the knees and the slope. The walking clip can
        // lower the hips a second time when the climbing posture blends in.
        let pelvis = at(self.pelvis);
        let wall = stride.map_or(0., RockStep::weight) * smoothstep(0.92, 1.75, hill.z);
        let height = 0.73 + 0.06 * wall;
        let shift = -uphill * (0.18 * steep) + Vec3::Y * ((height - pelvis.y).max(0.) * steep);
        let mut turned = None;
        let mut transfer = Vec3::ZERO;
        if let Some(stride) = stride {
            let motion = match stride {
                RockStep::Up(step) => {
                    let i = usize::from(step.phase >= 0.5);
                    let foot = boots.map_or_else(|| at(self.legs[i].foot), |b| b[i].ankle);
                    Motion::climb(step.phase, step.weight * steep, foot.x - pelvis.x - shift.x)
                }
                RockStep::Down { phase, weight } => Motion::downclimb(phase, weight * steep),
            };
            transfer = motion.shift;
            motion.lean(self, pose, &before);
            // The scramble crouch reaches low shelves. On a wall the holds
            // are higher and folding at the waist buries the face in the arms.
            let trunk = at(self.neck) - at(self.spine);
            let straighten = (trunk.z.atan2(trunk.y) - 0.59).max(0.) * wall;
            self.rotate_global(
                pose,
                &before,
                self.spine,
                Quat::from_rotation_x(-straighten),
            );
            if let RockStep::Up(step) = stride {
                self.turn_to_hold(pose, &before, shift + transfer, step, steep, boots);
                self.glance(pose, 0., 0.32 * step.weight * steep);
                if let Some((hold, focus)) = step.focus {
                    let to = hold - (at(self.head) + shift + transfer);
                    let turn = focus * step.weight * steep;
                    self.glance(
                        pose,
                        to.x.atan2(to.z).clamp(-0.48, 0.48) * turn,
                        to.y.atan2(to.x.hypot(to.z)).clamp(-0.18, 0.24) * turn,
                    );
                }
            }
            turned = Some(self.globals(pose));
        }
        let body = turned.as_deref().unwrap_or(&before);
        let lengths = self.legs.map(|leg| {
            let knee = at(leg.calf);
            [at(leg.thigh).distance(knee), knee.distance(at(leg.foot))]
        });
        let reach = lengths.map(|[a, b]| 0.985 * (a + b));
        if let (Some(boots), Some((feet, _, step))) = (&mut boots, contacts) {
            // Soften the knees at each handover. Both toes can be planted
            // together, so apply the stricter height limit to the whole rig.
            let t = (step.stance() * 2.).fract();
            let settle = 1. - smoothstep(0., 0.32, t) + smoothstep(0.65, 1., t);
            let mut drop = 0.03 * settle * step.weight();
            for (i, boot) in boots.iter_mut().enumerate() {
                let hip = body[self.legs[i].thigh].w_axis.truncate() + shift + transfer;
                drop = drop.max(boot.hip_drop(hip, reach[i]));
            }
            transfer.y -= feet.settle(drop, step.weight()) * steep;
        }
        let shift = shift + transfer;
        pose.t[self.pelvis] += self.parent_rotation(&before, self.pelvis).inverse() * shift;

        // Test the skull, not the neck pivot. Uncurl the spine before
        // resolving the arms so an extended palm can stay on its hold.
        let head_frame = body[self.head];
        let skull = (head_frame * self.inverse_bind[self.head])
            .transform_vector3(Vec3::new(0., 0.14, 0.04));
        let head = head_frame.w_axis.truncate() + skull + shift;
        let front = head + uphill * 0.15;
        let overlap = ground(front.x, front.z) + 0.13 - head.y;
        if overlap > 0. {
            let axis = uphill.cross(Vec3::Y);
            let angle = (overlap / 0.65).min(1.05) * steep;
            self.rotate_global(pose, body, self.spine, Quat::from_axis_angle(axis, angle));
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
            let boot = boots.map(|b| b[i]);
            let lock = boot.map_or(0., |b| b.lock);
            // Finish the horizontal search slightly above the hold,
            // then settle vertically without scuffing the toe.
            let swing = (lifts[i] - planted).min(0.12) * (1. - lock);
            let lift = swing.max(boot.map_or(0., |b| b.lift));
            let sole = |ankle: Vec3, tilt: Quat| {
                let mut height = f32::NEG_INFINITY;
                let sole_y = -0.10 + (TOE.y + 0.10) * lock;
                for z in [-0.065, 0.07, TOE.z] {
                    let p = ankle + tilt * Vec3::new(0., sole_y, z);
                    height = height.max(ground(p.x, p.z) + ankle.y - p.y);
                }
                Vec3::new(ankle.x, height + lift + 0.003 * lock, ankle.z)
            };
            let mut tilt = boot.map_or_else(|| sole_tilt(gradient(ankle, 0.09)), |b| b.tilt);
            let mut target = sole(boot.map_or(ankle, |b| b.ankle), tilt);
            let hip = body[leg.thigh].w_axis.truncate() + shift;
            // Open the knee as the climbing pose takes over from walking.
            let weight = brace.max(
                stride
                    .filter(|_| boot.is_some())
                    .map_or(0., RockStep::weight),
            );
            let spread = side * (0.26 + 0.86 * weight + boot.map_or(0., |b| b.knee_spread));
            if weight > 0. {
                let mut toe = target + tilt * TOE;
                if boot.is_none() {
                    toe = toe.lerp(lower_step(toe, &ground), weight);
                    toe.y = ground(toe.x, toe.z) + lift;
                }
                let pitch = boot.map_or(0., |b| b.pitch);
                let roll = ankle_roll(hip, toe, tilt, pitch, spread, lengths[i]);
                let angle = toe_box_limit(toe, tilt, roll * weight, side, &ground);
                tilt *= Quat::from_rotation_x(angle);
                target = sole(toe - tilt * TOE, tilt);
            }
            // Shorten an unreachable stride along the slope before the knee locks.
            let reach = reach[i];
            if hip.distance(target) > reach {
                let closer = shorten_step(hip, target, tilt * Vec3::Y, reach);
                if boot.is_none() {
                    tilt = sole_tilt(gradient(closer, 0.09));
                }
                target = sole(closer, tilt);
            }
            // Bend in the direction of the toes even when the pelvis shifts sideways.
            let pole = knee_pole(hip, target, spread);
            self.reach_for(pose, [leg.thigh, leg.calf, leg.foot], target, pole, steep);
            let mut g = self.globals(pose);
            let rotation = knee_clearance(
                hip,
                g[leg.calf].w_axis.truncate(),
                g[leg.foot].w_axis.truncate(),
                side,
                &ground,
            );
            if let Some(turn) = rotation {
                self.rotate_global(pose, &g, leg.thigh, Quat::IDENTITY.slerp(turn, steep));
                g = self.globals(pose);
            }
            let foot = Quat::from_mat4(&(g[leg.foot] * self.inverse_bind[leg.foot])).normalize();
            self.rotate_global(
                pose,
                &g,
                leg.foot,
                Quat::IDENTITY.slerp(tilt * foot.inverse(), steep),
            );
        }
        if support <= 0. {
            return transfer;
        }
        for (i, [upper, lower]) in self.arms.into_iter().enumerate() {
            let Some(hand) = self.names.iter().position(|n| n == ["hand_l", "hand_r"][i]) else {
                continue;
            };
            let side = if i == 0 { 1. } else { -1. };
            let load = wrists.map_or(0., |_| steep * support);
            let mut wrist = wrists.map_or(at(hand), |targets| at(hand).lerp(targets[i], load));
            let (sweep, press) = step.map_or((0., 0.), |s| s.probe(i));
            // Feel along the lip without changing either world anchor.
            // Sample the rock at the displaced hand before fitting the palm.
            wrist.x += side * 0.038 * sweep * load;
            let normal = (Vec3::Y - gradient(wrist, 0.09)).normalize();
            let gap = (wrist.y - ground(wrist.x, wrist.z)) * normal.y;
            wrist += normal * (0.084 - gap).clamp(0., 0.26);
            // Rock back on the fingertips, then settle the heel of the
            // hand against the wall before putting weight on it.
            wrist += normal * (0.024 * press * load);
            if load > 0. {
                // Roll the shoulder towards a distant hold, then leave a
                // little bend in the elbow even at the limit of reach.
                let g = self.globals(pose);
                let mut shoulder = g[upper].w_axis.truncate();
                let span = at(upper).distance(at(lower)) + at(lower).distance(at(hand));
                if let Some(clavicle) = self.parent[upper] {
                    let reach = wrist - shoulder;
                    let roll = smoothstep(0.82, 1.08, reach.length() / span) * load;
                    let bone = shoulder - g[clavicle].w_axis.truncate();
                    let follow = bone + reach.normalize_or_zero() * (0.055 * roll);
                    let turn = Quat::from_rotation_arc(bone.normalize(), follow.normalize());
                    self.rotate_global(pose, &g, clavicle, turn);
                    shoulder += turn * bone - bone;
                }
                let delta = wrist - shoulder;
                wrist = wrist.lerp(shoulder + delta.clamp_length_max(0.985 * span), load);
            }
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
            if load > 0. {
                // Fit the whole palm to the wall before testing individual
                // fingers. In bind space the fingers point along +/-X.
                let tangent = Vec3::new(side * (0.16 + 0.18 * sweep), 0., 1.);
                let across = tangent.cross(normal).normalize() * side;
                let basis = Mat3::from_cols(normal.cross(across), normal, across);
                let rock = Quat::from_axis_angle(across, -side * 0.18 * press);
                let align =
                    rock * Quat::from_mat3(&basis) * Quat::from_mat4(&skin).normalize().inverse();
                turn = Quat::IDENTITY.slerp(align, load);
            }
            // The fitted palm needs less clearance than a loose wrist.
            // Retain the full safety margin when folding or releasing.
            let margin = 0.068 - 0.044 * smoothstep(0.85, 1., load);
            for offset in [
                Vec3::new(0.233 * side, 0., 0.),
                Vec3::new(0.125 * side, -0.09, 0.09),
                Vec3::new(0.105 * side, -0.085, -0.055),
            ] {
                let finger = turn * skin.transform_vector3(offset);
                let tip = palm + finger;
                let depth = ground(tip.x, tip.z) + margin - tip.y;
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
            // The arm blends away from the hold, but the edge of the palm
            // still needs the full correction until it clears the surface.
            self.rotate_global(pose, &g, hand, Quat::IDENTITY.slerp(turn, steep));
        }
        transfer
    }
}

/// Keep the sole close to level before the heel presses or lifts. On a
/// high step the shin can still fold against the boot. Predict the knee
/// with the same two-bone solve as the final pose, pivoting only about
/// the toe until the shin makes at least 59 degrees with the sole.
fn ankle_roll(
    hip: Vec3,
    toe: Vec3,
    base: Quat,
    gesture: f32,
    spread: f32,
    lengths: [f32; 2],
) -> f32 {
    let fits = |roll: f32| {
        let tilt = base * Quat::from_rotation_x(roll);
        let ankle = toe - tilt * TOE;
        let pole = knee_pole(hip, ankle, spread);
        let knee = Rig::joint_target(hip, ankle, pole, lengths);
        (knee - ankle).normalize_or(Vec3::Y).dot(tilt * Vec3::Z) <= 0.54_f32.sin()
    };
    let pitch = (base * Vec3::Z).y.clamp(-1., 1.).asin();
    let mut lo = (pitch + gesture - 0.08).max(0.);
    if fits(lo) {
        return lo;
    }
    let mut hi = (pitch + 0.85).max(lo);
    for _ in 0..8 {
        let mid = 0.5 * (lo + hi);
        if fits(mid) {
            hi = mid;
        } else {
            lo = mid;
        }
    }
    hi
}

/// The rounded toe box extends beyond the sole. Stop the heel before
/// the inner edge of the shoe on runner.glb crosses a steep lip.
fn toe_box_limit(
    toe: Vec3,
    tilt: Quat,
    roll: f32,
    side: f32,
    ground: &impl Fn(f32, f32) -> f32,
) -> f32 {
    let cap = Vec3::new(-side * 0.018, -0.067, 0.247) - TOE;
    let clears = |angle| {
        let p = toe + tilt * (Quat::from_rotation_x(angle) * cap);
        p.y >= ground(p.x, p.z)
    };
    if clears(roll) {
        return roll;
    }
    let (mut lo, mut hi) = (0., roll);
    for _ in 0..7 {
        let mid = 0.5 * (lo + hi);
        if clears(mid) {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    lo
}

fn knee_pole(hip: Vec3, target: Vec3, spread: f32) -> Vec3 {
    let axis = (target - hip).normalize_or(-Vec3::Y);
    let forward = axis.cross(Vec3::X).normalize_or(Vec3::Z);
    let space = smoothstep(0.14, 0.32, hip.distance(target));
    let spread = spread.clamp(-0.4, 0.4) * (1. - space) + spread * space;
    let outward = forward.cross(axis) * spread;
    forward + outward
}

/// Project the reachable part of the leg onto the local shoe plane.
fn shorten_step(hip: Vec3, target: Vec3, normal: Vec3, reach: f32) -> Vec3 {
    let delta = hip - target;
    let height = delta.dot(normal);
    let tangent = delta - normal * height;
    let limit = (reach * reach - height * height).max(0.).sqrt();
    let step = (tangent.length() - limit).clamp(0., 0.30);
    target + tangent.normalize_or_zero() * step
}

/// Open the knee only as far as the rock requires. Rotating around the
/// hip-to-ankle line leaves the planted boot in place.
fn knee_clearance(
    hip: Vec3,
    knee: Vec3,
    ankle: Vec3,
    side: f32,
    ground: &impl Fn(f32, f32) -> f32,
) -> Option<Quat> {
    // On a concave ledge even a full turn may not clear the rock. Ease
    // into the correction instead of snapping through 60 degrees at once.
    let gap = |p: Vec3| p.y - ground(p.x, p.z);
    let weight = 1. - smoothstep(0.15, 0.18, gap(knee));
    if weight == 0. {
        return None;
    }
    let axis = (ankle - hip).try_normalize()?;
    let turn = |angle: f32| Quat::from_axis_angle(axis, -side * angle);
    let (mut lo, mut hi) = (0., std::f32::consts::FRAC_PI_3);
    for _ in 0..6 {
        let mid = 0.5 * (lo + hi);
        if gap(hip + turn(mid) * (knee - hip)) >= 0.18 {
            hi = mid;
        } else {
            lo = mid;
        }
    }
    Some(turn(hi * weight))
}
