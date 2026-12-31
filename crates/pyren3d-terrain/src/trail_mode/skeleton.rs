//! The runner's skeleton: clip sampling, blending, the procedural climb and
//! descent adjustments, two-bone foot IK on the DEM, and the joint matrices
//! the vertex shader skins with.
//!
//! Model space is the glTF one: Y up, the runner faces +Z, its left is +X,
//! feet on y = 0, metres.

use glam::{Mat4, Quat, Vec3};

mod clearance;
pub use clearance::{ClimbStep, RockStep};
mod exposed;
pub use exposed::LedgeContacts;
mod footholds;
pub use footholds::Footholds;
pub mod gesture;
pub mod habit;
mod slope;
mod walking;
pub use walking::{WalkContacts, WalkFrame, WalkMomentum};

use super::anim::AnimWeights;
use super::glb::{Glb, Track, Trs};
use super::spec::FOOT_TILT_MAX_DEG;

/// The four clips the runner uses, in the order of [`AnimWeights`].
pub const CLIP_NAMES: [&str; 4] = ["Idle_Loop", "Walk_Loop", "Climb_Loop", "Jog_Fwd_Loop"];

#[derive(Clone, Debug)]
pub struct Clip {
    pub name: String,
    pub duration: f32,
    pub speed_mps: f32,
    rot: Vec<Option<Track>>,
    tr: Vec<Option<Track>>,
}

/// A local pose: per joint translation and rotation (scale is 1).
#[derive(Clone, Debug, PartialEq)]
pub struct Pose {
    pub t: Vec<Vec3>,
    pub r: Vec<Quat>,
}

#[derive(Clone, Copy, Debug)]
struct Leg {
    thigh: usize,
    calf: usize,
    foot: usize,
    toe: Option<usize>,
}

/// The same stroke clock and entry blend are used by local and remote bodies.
#[derive(Clone, Copy, Debug, Default)]
pub struct Swim {
    pub blend: f32,
    phase: f32,
    travel: f32,
}

impl Swim {
    pub fn update(&mut self, water: bool, speed: f64, dt: f64) {
        let dt = dt.clamp(0., 0.15) as f32;
        self.blend = (self.blend + if water { dt * 1.9 } else { -dt * 2.5 }).clamp(0., 1.);
        let travel = (speed as f32 / 0.6).clamp(0., 1.);
        self.travel += (travel - self.travel).clamp(-dt * 2., dt * 2.);
        self.phase = (self.phase + dt * (0.36 + 0.28 * speed.min(1.7) as f32)).fract();
    }
}

/// Skeleton and clips of the runner.
#[derive(Clone, Debug)]
pub struct Rig {
    pub names: Vec<String>,
    pub parent: Vec<Option<usize>>,
    pub rest: Pose,
    /// Transform of the nodes above the skeleton (the armature).
    pub base: Mat4,
    pub inverse_bind: Vec<Mat4>,
    /// Clips in [`CLIP_NAMES`] order.
    pub clips: Vec<Clip>,
    mirror: Vec<usize>,
    order: Vec<usize>,
    pelvis: usize,
    spine: usize,
    legs: [Leg; 2],
    arms: [[usize; 2]; 2],
    neck: usize,
    head: usize,
}

fn trs_to(trs: &Trs) -> (Vec3, Quat) {
    (Vec3::from(trs.t), Quat::from_array(trs.r).normalize())
}

fn sample_track(track: &Track, time: f32, quat: bool) -> [f32; 4] {
    let n = track.times.len();
    if n == 0 {
        return [0.0, 0.0, 0.0, 1.0];
    }
    if n == 1 || time <= track.times[0] {
        return track.values[0];
    }
    if time >= track.times[n - 1] {
        return track.values[n - 1];
    }
    let i = track
        .times
        .partition_point(|&t| t <= time)
        .saturating_sub(1)
        .min(n - 2);
    let (t0, t1) = (track.times[i], track.times[i + 1]);
    let u = if t1 > t0 {
        (time - t0) / (t1 - t0)
    } else {
        0.0
    };
    let (a, b) = (track.values[i], track.values[i + 1]);
    if quat {
        Quat::from_array(a)
            .normalize()
            .slerp(Quat::from_array(b).normalize(), u)
            .to_array()
    } else {
        [
            a[0] + (b[0] - a[0]) * u,
            a[1] + (b[1] - a[1]) * u,
            a[2] + (b[2] - a[2]) * u,
            0.0,
        ]
    }
}

impl Rig {
    pub fn from_glb(glb: &Glb) -> Result<Self, String> {
        let joint_of = |node: usize| glb.joints.iter().position(|&j| j == node);
        let n = glb.joints.len();
        let mut names = Vec::with_capacity(n);
        let mut parent = Vec::with_capacity(n);
        let mut rest = Pose {
            t: Vec::with_capacity(n),
            r: Vec::with_capacity(n),
        };
        let mut base = Mat4::IDENTITY;
        for &node in &glb.joints {
            let gn = glb.nodes.get(node).ok_or("runner.glb: joint node")?;
            names.push(gn.name.clone());
            let p = gn.parent.and_then(joint_of);
            if p.is_none() {
                // Root of the skeleton: what is above it is the armature.
                let mut m = Mat4::IDENTITY;
                let mut up = gn.parent;
                while let Some(a) = up {
                    let node = &glb.nodes[a];
                    let (t, r) = trs_to(&node.trs);
                    m = Mat4::from_scale_rotation_translation(Vec3::from(node.trs.s), r, t) * m;
                    up = node.parent;
                }
                base = m;
            }
            parent.push(p);
            let (t, r) = trs_to(&gn.trs);
            rest.t.push(t);
            rest.r.push(r);
        }
        // Parents before children.
        let mut order = Vec::with_capacity(n);
        let mut placed = vec![false; n];
        while order.len() < n {
            let before = order.len();
            for j in 0..n {
                if !placed[j] && parent[j].is_none_or(|p| placed[p]) {
                    placed[j] = true;
                    order.push(j);
                }
            }
            if order.len() == before {
                return Err("runner.glb: joint cycle".into());
            }
        }
        let find = |name: &str| {
            names
                .iter()
                .position(|n| n == name)
                .ok_or_else(|| format!("runner.glb: joint {name} missing"))
        };
        let leg = |side: &str| -> Result<Leg, String> {
            Ok(Leg {
                thigh: find(&format!("thigh_{side}"))?,
                calf: find(&format!("calf_{side}"))?,
                foot: find(&format!("foot_{side}"))?,
                toe: find(&format!("ball_{side}")).ok(),
            })
        };
        let mut clips = Vec::new();
        for name in CLIP_NAMES {
            let c = glb
                .clips
                .iter()
                .find(|c| c.name == name)
                .ok_or_else(|| format!("runner.glb: clip {name} missing"))?;
            clips.push(Clip {
                name: c.name.clone(),
                duration: c.duration.max(1e-3),
                speed_mps: c.speed_mps,
                rot: glb.joints.iter().map(|&j| c.rotations[j].clone()).collect(),
                tr: glb
                    .joints
                    .iter()
                    .map(|&j| c.translations[j].clone())
                    .collect(),
            });
        }
        let mirror = names
            .iter()
            .enumerate()
            .map(|(i, name)| {
                if let Some(prefix) = name.strip_suffix("_l") {
                    find(&format!("{prefix}_r"))
                } else if let Some(prefix) = name.strip_suffix("_r") {
                    find(&format!("{prefix}_l"))
                } else {
                    Ok(i)
                }
            })
            .collect::<Result<Vec<_>, _>>()?;
        Ok(Rig {
            mirror,
            pelvis: find("pelvis")?,
            spine: find("spine_01")?,
            legs: [leg("l")?, leg("r")?],
            arms: [
                [find("upperarm_l")?, find("lowerarm_l")?],
                [find("upperarm_r")?, find("lowerarm_r")?],
            ],
            neck: find("neck_01")?,
            head: find("Head")?,
            inverse_bind: glb.inverse_bind.iter().map(Mat4::from_cols_array).collect(),
            names,
            parent,
            rest,
            base,
            clips,
            order,
        })
    }

    pub fn joint_count(&self) -> usize {
        self.names.len()
    }

    /// Local pose of clip `c` at `time` (looped).
    pub fn sample(&self, c: usize, time: f32) -> Pose {
        let clip = &self.clips[c];
        let time = time.rem_euclid(clip.duration);
        let mut pose = self.rest.clone();
        for j in 0..self.joint_count() {
            if let Some(track) = &clip.rot[j] {
                pose.r[j] = Quat::from_array(sample_track(track, time, true)).normalize();
            }
            if let Some(track) = &clip.tr[j] {
                let v = sample_track(track, time, false);
                pose.t[j] = Vec3::new(v[0], v[1], v[2]);
            }
        }
        pose
    }

    /// Walk, climb and jog all start on the left foot. Blend cadence instead
    /// of letting two independent clocks drift into opposite contacts.
    pub fn advance_phases(
        &self,
        phases: &mut [f32; 4],
        weights: AnimWeights,
        speed: f64,
        dt: f64,
        cadence: f64,
    ) {
        phases[0] = (phases[0] + dt as f32 / self.clips[0].duration).rem_euclid(1.);
        let rate = self.cycle_rate(weights, speed);
        if rate > 0. {
            let phase = (phases[1] + (dt * cadence * rate) as f32).rem_euclid(1.);
            phases[1..].fill(phase);
        }
    }

    /// Full strides per second at unit cadence, including the walk-run blend.
    pub fn cycle_rate(&self, weights: AnimWeights, speed: f64) -> f64 {
        let hz = |i: usize| {
            let clip = &self.clips[i];
            super::anim::clip_rate(speed.max(0.01), f64::from(clip.speed_mps))
                / f64::from(clip.duration)
        };
        let moving = weights.walk + weights.climb + weights.run;
        if moving > 0. {
            hz(1) + (hz(3) - hz(1)) * weights.run / moving
        } else {
            0.
        }
    }

    /// Weighted blend of the four clips at their own phases (0..1).
    pub fn blend(&self, weights: AnimWeights, phases: [f32; 4]) -> Pose {
        let w = weights.as_array();
        let mut out = Pose {
            t: vec![Vec3::ZERO; self.joint_count()],
            r: vec![Quat::from_xyzw(0.0, 0.0, 0.0, 0.0); self.joint_count()],
        };
        let mut total = 0.0f32;
        for (c, &wc) in w.iter().enumerate() {
            let wc = wc as f32;
            if wc <= 1e-4 {
                continue;
            }
            total += wc;
            let duration = self.clips[c].duration;
            let mut pose = self.sample(c, phases[c] * duration);
            // The rig's local frames mirror across X. Pair each joint with
            // the opposite stride before fitting the feet to uneven terrain.
            if c != 0 {
                let other = self.sample(c, (phases[c] + 0.5) * duration);
                for (j, &k) in self.mirror.iter().enumerate() {
                    let q = other.r[k];
                    pose.r[j] = pose.r[j]
                        .slerp(Quat::from_xyzw(q.x, -q.y, -q.z, q.w), 0.5)
                        .normalize();
                    pose.t[j] = (pose.t[j] + other.t[k] * Vec3::new(-1., 1., 1.)) * 0.5;
                }
            }
            for j in 0..self.joint_count() {
                out.t[j] += pose.t[j] * wc;
                let q = if out.r[j].dot(pose.r[j]) < 0.0 {
                    -pose.r[j]
                } else {
                    pose.r[j]
                };
                out.r[j] += q * wc;
            }
        }
        if total <= 1e-6 {
            return self.sample(0, 0.0);
        }
        for j in 0..self.joint_count() {
            out.t[j] /= total;
            out.r[j] = out.r[j].normalize();
        }
        out
    }

    /// Model-space matrices of every joint.
    pub fn globals(&self, pose: &Pose) -> Vec<Mat4> {
        let mut g = vec![Mat4::IDENTITY; self.joint_count()];
        for &j in &self.order {
            let local = Mat4::from_rotation_translation(pose.r[j], pose.t[j]);
            g[j] = match self.parent[j] {
                Some(p) => g[p] * local,
                None => self.base * local,
            };
        }
        g
    }

    fn parent_rotation(&self, g: &[Mat4], j: usize) -> Quat {
        let m = self.parent[j].map_or(self.base, |p| g[p]);
        Quat::from_mat4(&m).normalize()
    }

    /// Rotates joint `j` by `rot` in model space.
    fn rotate_global(&self, pose: &mut Pose, g: &[Mat4], j: usize, rot: Quat) {
        let pr = self.parent_rotation(g, j);
        pose.r[j] = (pr.inverse() * rot * pr * pose.r[j]).normalize();
    }

    /// Descent posture: pelvis moved by `pelvis_m` along model Y, torso
    /// rotated back by `torso_deg` around the model's lateral axis.
    pub fn apply_posture(&self, pose: &mut Pose, pelvis_m: f32, torso_deg: f32) {
        let g = self.globals(pose);
        if pelvis_m != 0.0 {
            let pr = self.parent_rotation(&g, self.pelvis);
            pose.t[self.pelvis] += pr.inverse() * Vec3::new(0.0, pelvis_m, 0.0);
        }
        if torso_deg != 0.0 {
            // +X is the left: a negative angle around it leans back.
            let back = Quat::from_axis_angle(Vec3::X, -torso_deg.to_radians());
            self.rotate_global(pose, &g, self.spine, back);
        }
    }

    /// Open both upper arms around the direction of travel. The existing
    /// walk/jog clip still drives the alternating swing and elbow flexion.
    pub fn downhill_balance(&self, pose: &mut Pose, weight: f32) {
        if weight <= 0. {
            return;
        }
        let g = self.globals(pose);
        for ([upper, _], side) in self.arms.into_iter().zip([1., -1.]) {
            let spread = Quat::from_rotation_z(side * 0.54 * weight.min(1.));
            self.rotate_global(pose, &g, upper, spread);
        }
    }

    /// In a steep power hike the hand comes onto the rising thigh.
    /// Sample the actual knee after terrain adaptation. Keep the planted
    /// ankle and pelvis untouched and release on the trailing half-stride.
    pub fn uphill_push(&self, pose: &mut Pose, weight: f32) {
        if weight <= 0. {
            return;
        }
        let g = self.globals(pose);
        for (i, leg) in self.legs.iter().enumerate() {
            let hip = g[leg.thigh].w_axis.truncate();
            let knee = g[leg.calf].w_axis.truncate();
            let lead = ((knee.z - hip.z - 0.06) / 0.20).clamp(0., 1.);
            if lead > 0. {
                let w = lead * lead * (3. - 2. * lead) * weight.min(1.);
                let side = if i == 0 { 1. } else { -1. };
                let target = knee.lerp(hip, 0.32) + Vec3::new(0.035 * side, 0.078, 0.062);
                self.reach_pocket(pose, i == 0, target, w);
            }
        }
    }

    /// Catch a missed footfall. Bend the loaded knee and counterbalance with
    /// the opposite arm. The ground pass plants the support foot afterwards.
    pub fn catch_balance(&self, pose: &mut Pose, weight: f32, side: f32) {
        self.apply_posture(pose, -0.19 * weight, -32. * weight);
        let g = self.globals(pose);
        self.rotate_global(
            pose,
            &g,
            self.spine,
            Quat::from_rotation_z(side * weight * 0.26),
        );
        for (i, [upper, lower]) in self.arms.iter().copied().enumerate() {
            let sign = if i == 0 { 1. } else { -1. };
            let arm = Quat::from_rotation_z(sign * weight * 0.98)
                * Quat::from_rotation_x(-weight * (0.62 + 0.38 * side * sign));
            self.rotate_global(pose, &self.globals(pose), upper, arm);
            self.rotate_global(
                pose,
                &self.globals(pose),
                lower,
                Quat::from_rotation_x(-weight * 0.34),
            );
        }
    }

    /// Squat with planted feet and reach for equipment in model space.
    /// The normal ground correction still runs afterwards on slopes.
    pub fn pack_shelter(
        &self,
        pose: &mut Pose,
        bend: f32,
        reach: f32,
        targets: impl FnOnce(Mat4) -> [Vec3; 2],
    ) {
        let joint = |name| self.names.iter().position(|n| n == name);
        let (Some(back), Some(left), Some(right)) =
            (joint("spine_03"), joint("hand_l"), joint("hand_r"))
        else {
            return;
        };
        let standing = self.globals(pose);
        self.apply_posture(pose, -0.5 * bend, -54. * bend);
        let wrists = targets(self.globals(pose)[back] * self.inverse_bind[back]);
        for (i, leg) in self.legs.iter().enumerate() {
            let side = if i == 0 { 1. } else { -1. };
            let ankle = standing[leg.foot].w_axis.truncate();
            self.reach_for(
                pose,
                [leg.thigh, leg.calf, leg.foot],
                ankle,
                Vec3::new(side * 0.2, 0., 1.),
                reach,
            );
            let g = self.globals(pose);
            let restore = self.parent_rotation(&standing, leg.foot)
                * self.parent_rotation(&g, leg.foot).inverse();
            self.rotate_global(pose, &g, leg.foot, restore);

            let [upper, lower] = self.arms[i];
            self.reach_for(
                pose,
                [upper, lower, [left, right][i]],
                wrists[i],
                Vec3::new(side * 0.6, -1., -0.8),
                reach,
            );
        }
    }

    /// Kneel, crawl head first, then rest with the head turned to the side.
    /// The caller aligns this pose with the bedding instead of planting feet.
    pub fn settle_in(&self, pose: &mut Pose, lower: f32, crawl: f32, settle: f32) {
        self.ground_pose(pose, lower, crawl, settle, false);
    }

    /// The outward crawl bears weight on the knees and looks through the door.
    pub fn crawl_out(&self, pose: &mut Pose, lower: f32, crawl: f32, settle: f32) {
        self.ground_pose(pose, lower, crawl, settle, true);
    }

    fn ground_pose(&self, pose: &mut Pose, lower: f32, crawl: f32, settle: f32, leaving: bool) {
        let lift = if leaving { 1. - settle } else { 0. };
        let g = self.globals(pose);
        let hips = g[self.pelvis].w_axis.truncate();
        let delta = Vec3::Y * ((0.405 - hips.y - 0.155 * settle + 0.092 * lift) * lower);
        pose.t[self.pelvis] += self.parent_rotation(&g, self.pelvis).inverse() * delta;
        self.rotate_global(
            pose,
            &g,
            self.pelvis,
            Quat::from_rotation_x(lower * (1.49 + 0.08 * settle - 0.14 * lift)),
        );
        let head = Quat::from_rotation_y(0.65 * settle)
            * Quat::from_rotation_x(-lower * (0.4 * (1. - settle) + 0.57 * lift));
        self.rotate_global(pose, &self.globals(pose), self.neck, head);
        let stride = (crawl * std::f32::consts::TAU * 2.).sin() * (1. - settle);
        for (i, leg) in self.legs.iter().enumerate() {
            let side = if i == 0 { 1. } else { -1. };
            let swing = side * stride;
            let foot = Vec3::new(
                side * 0.15,
                0.15 + 0.09 * swing.max(0.) + 0.05 * lift,
                -0.69 - 0.20 * settle - 0.14 * swing,
            );
            self.reach_for(
                pose,
                [leg.thigh, leg.calf, leg.foot],
                g[leg.foot].w_axis.truncate().lerp(foot, lower * lower),
                Vec3::new(side * 0.68, -1., 1.),
                1.,
            );
            let Some(hand) = self
                .names
                .iter()
                .position(|name| name == ["hand_l", "hand_r"][i])
            else {
                continue;
            };
            let [upper, forearm] = self.arms[i];
            let palm = Vec3::new(
                side * 0.22,
                0.09 + 0.12 * (-swing).max(0.) + 0.08 * settle,
                0.62 - 0.19 * swing + 0.09 * settle,
            );
            self.reach_for(
                pose,
                [upper, forearm, hand],
                palm,
                Vec3::new(side, 0., -0.7),
                lower,
            );
        }
    }

    /// Keep the supporting arm planted while the other follows the zip.
    pub fn pull_zip(&self, pose: &mut Pose, wrist: Vec3, weight: f32) {
        let Some(hand) = self.names.iter().position(|name| name == "hand_l") else {
            return;
        };
        let [upper, forearm] = self.arms[0];
        self.reach_for(
            pose,
            [upper, forearm, hand],
            wrist,
            Vec3::new(1., -0.45, -0.35),
            weight,
        );
    }

    /// Choose a clear spot for each boot before the usual terrain IK.
    /// The hips stay on the route and the foot keeps its original pitch.
    pub fn ford(&self, pose: &mut Pose, weight: f32, clearance: impl Fn(Vec3) -> Vec3) {
        self.lower_over_boots(pose, weight, -Vec3::Y * 0.035, 7., clearance);
    }

    pub fn brace_wind(&self, pose: &mut Pose, weight: f32) {
        self.lower_over_boots(pose, weight, -Vec3::Y * 0.16, 16., |_| Vec3::ZERO);
    }

    /// Deflect the hips towards the supporting foot in model space.
    /// Preserve the contact point and the roll of both boots.
    pub fn load_stance(&self, pose: &mut Pose, lateral: f32, drop: f32, lean: f32) {
        let shift = Vec3::new(lateral, -drop, 0.);
        self.lower_over_boots(pose, 1., shift, lean, |_| Vec3::ZERO);
    }

    fn lower_over_boots(
        &self,
        pose: &mut Pose,
        weight: f32,
        shift: Vec3,
        lean: f32,
        clearance: impl Fn(Vec3) -> Vec3,
    ) {
        let before = self.globals(pose);
        pose.t[self.pelvis] +=
            self.parent_rotation(&before, self.pelvis).inverse() * (shift * weight);
        if lean != 0. {
            self.rotate_global(
                pose,
                &before,
                self.spine,
                Quat::from_rotation_x((lean * weight).to_radians()),
            );
        }
        for leg in &self.legs {
            let ankle = before[leg.foot].w_axis.truncate();
            let offset = clearance(ankle + Vec3::Z * 0.075).clamp_length_max(0.14);
            let g = self.globals(pose);
            self.two_bone(pose, &g, *leg, ankle + offset * weight);
            let g = self.globals(pose);
            let restore = self.parent_rotation(&before, leg.foot)
                * self.parent_rotation(&g, leg.foot).inverse();
            self.rotate_global(pose, &g, leg.foot, restore);
        }
    }

    /// Lower the hips without displacing either boot. The wrists then
    /// take the load from opposite sides, within the rig's arm span.
    pub fn scramble(&self, pose: &mut Pose, wrists: [Vec3; 2], support: f32, stow: f32) {
        self.scramble_with_knee(pose, wrists, support, stow, None, 0.);
    }

    pub fn recover_grip(&self, pose: &mut Pose, wrists: [Vec3; 2], shift: f32) {
        self.recover_grip_with_support(pose, wrists, shift, 1.);
    }

    pub fn recover_grip_with_support(
        &self,
        pose: &mut Pose,
        wrists: [Vec3; 2],
        shift: f32,
        support: f32,
    ) {
        let shift = shift * support;
        self.scramble_with_knee(pose, wrists, support, 0., None, shift);
        self.glance(pose, -shift * 0.38, -0.23 * shift.abs());
    }

    pub fn palm(&self, pose: &Pose, i: usize) -> Option<Vec3> {
        let name = ["hand_l", "hand_r"].get(i)?;
        let j = self.names.iter().position(|n| n == name)?;
        Some(self.globals(pose)[j].w_axis.truncate())
    }

    fn scramble_with_knee(
        &self,
        pose: &mut Pose,
        wrists: [Vec3; 2],
        support: f32,
        stow: f32,
        knee: Option<(usize, Vec3, f32)>,
        balance: f32,
    ) {
        if support > 0. {
            let before = self.globals(pose);
            let bend = (1. - (wrists[0].y + wrists[1].y) * 0.5).clamp(0., 0.6);
            self.apply_posture(
                pose,
                -(0.11 + bend * 0.31) * support,
                -(32. + bend * 40.) * support,
            );
            let shift =
                Vec3::Z * (0.12 * support) + Vec3::new(0.11 * balance, -0.085 * balance.abs(), 0.);
            pose.t[self.pelvis] += self.parent_rotation(&before, self.pelvis).inverse() * shift;
            // Bring the shelf within thigh length before solving the other
            // three contacts. Limit corrections on discontinuous terrain.
            if let Some((i, shelf, weight)) = knee {
                let leg = self.legs[i];
                let g = self.globals(pose);
                let hip = g[leg.thigh].w_axis.truncate();
                let length = hip.distance(g[leg.calf].w_axis.truncate());
                let delta = shelf - hip;
                let shift = (delta - delta.normalize_or(-Vec3::Y) * length).clamp_length_max(0.26);
                self.apply_posture(pose, 0., -7. * weight);
                pose.t[self.pelvis] +=
                    self.parent_rotation(&g, self.pelvis).inverse() * shift * weight;
            }
            for (i, leg) in self.legs.iter().enumerate() {
                let side = if i == 0 { 1. } else { -1. };
                self.reach_for(
                    pose,
                    [leg.thigh, leg.calf, leg.foot],
                    before[leg.foot].w_axis.truncate(),
                    Vec3::new(side * 0.22, 0., 1.),
                    1.,
                );
                let g = self.globals(pose);
                let restore = self.parent_rotation(&before, leg.foot)
                    * self.parent_rotation(&g, leg.foot).inverse();
                self.rotate_global(pose, &g, leg.foot, restore);
            }
            self.glance(
                pose,
                (wrists[0].y - wrists[1].y) * support * 0.45,
                0.18 * support,
            );
        }
        for (i, wrist) in wrists.into_iter().enumerate() {
            let side = if i == 0 { 1. } else { -1. };
            let Some(hand) = self
                .names
                .iter()
                .position(|name| name == ["hand_l", "hand_r"][i])
            else {
                continue;
            };
            let [upper, lower] = self.arms[i];
            let chain = [upper, lower, hand];
            if stow > 0. {
                self.reach_for(
                    pose,
                    chain,
                    Vec3::new(side * 0.265, 1.41, -0.15),
                    Vec3::new(side, -0.6, 0.4),
                    stow,
                );
            }
            if support > 0. {
                self.reach_for(pose, chain, wrist, Vec3::new(side, 0.2, -0.8), support);
            }
        }
    }

    /// Bring the lead knee onto the shelf, then tuck the boot under the hips.
    /// The hands and trailing leg have already been solved by scramble.
    pub fn mantle(
        &self,
        pose: &mut Pose,
        wrists: [Vec3; 2],
        support: f32,
        side: usize,
        t: f32,
        ground: impl Fn(f32, f32) -> f32,
    ) {
        use crate::vegetation::smoothstep;
        let weight = smoothstep(0.14, 0.54, t) - smoothstep(0.93, 1.34, t);
        let leg = self.legs[side];
        let sign = if side == 0 { 1. } else { -1. };
        let stand = smoothstep(0.67, 1.08, t);
        let x = sign * 0.19;
        let z = 0.48 - 0.24 * stand;
        let shelf = Vec3::new(x, ground(x, z) + 0.085, z);
        self.scramble_with_knee(
            pose,
            wrists,
            support,
            0.,
            Some((side, shelf, weight * (1. - stand))),
            0.,
        );
        if weight <= 0. {
            return;
        }
        let g = self.globals(pose);
        let hip = g[leg.thigh].w_axis.truncate();
        let knee = g[leg.calf].w_axis.truncate();
        let aim = (shelf - hip).normalize_or(-Vec3::Y);
        self.rotate_global(
            pose,
            &g,
            leg.thigh,
            Quat::IDENTITY.slerp(
                Quat::from_rotation_arc((knee - hip).normalize(), aim),
                weight,
            ),
        );
        let g = self.globals(pose);
        let behind = Vec3::new(x, ground(x, z - 0.4) + 0.13, z - 0.4);
        let boot = behind.lerp(shelf, stand);
        let shin = g[leg.calf].w_axis.truncate();
        let dir = g[leg.foot].w_axis.truncate() - shin;
        let target = (boot - shin).normalize_or(-Vec3::Y);
        self.rotate_global(
            pose,
            &g,
            leg.calf,
            Quat::IDENTITY.slerp(Quat::from_rotation_arc(dir.normalize(), target), weight),
        );
        self.reach_for(
            pose,
            [leg.thigh, leg.calf, leg.foot],
            shelf,
            Vec3::new(sign * 0.25, 0., 1.),
            stand * weight,
        );
        self.glance(pose, sign * 0.16 * weight, -0.28 * weight);
    }

    /// Face outwards. The mirrored model's +X points along the path when
    /// the drop is on the right. Plant, bring the trailing foot in, repeat.
    pub fn traverse(
        &self,
        pose: &mut Pose,
        turn: f32,
        phase: f32,
        gust: f32,
        ground: impl Fn(f32, f32) -> f32,
    ) {
        LedgeContacts::default().fit(
            self,
            pose,
            WalkFrame {
                model: Mat4::IDENTITY,
                dt: 0.,
                phase,
                stride: 0.332,
            },
            turn,
            gust,
            ground,
        );
    }

    fn side_step(&self, pose: &mut Pose, turn: f32, phase: f32, gust: f32, ankles: [Vec3; 2]) {
        let w = turn.abs();
        let direction = turn.signum();
        let brace = w * gust;
        let wave = std::f32::consts::TAU * phase;
        let idle = self.sample(0, 0.);
        for (t, rest) in pose.t.iter_mut().zip(idle.t) {
            *t = t.lerp(rest, w);
        }
        for (r, rest) in pose.r.iter_mut().zip(idle.r) {
            *r = r.slerp(rest, w);
        }
        // Shift over the supporting boot and counterbalance with the shoulders.
        let load = wave.sin() * w * (1. - 0.8 * brace);
        self.apply_posture(
            pose,
            -w * (0.095 + 0.025 * wave.sin().abs()) - 0.17 * brace,
            6. * w + 5. * brace,
        );
        let g = self.globals(pose);
        pose.t[self.pelvis] += self.parent_rotation(&g, self.pelvis).inverse()
            * (Vec3::X * (0.063 * load) - Vec3::Z * (0.14 * brace));
        self.rotate_global(
            pose,
            &g,
            self.spine,
            Quat::from_rotation_z(0.085 * load - 0.06 * turn),
        );
        self.glance(pose, turn * 0.88, -w * (0.28 + 0.14 * wave.sin().abs()));
        self.glance(pose, -turn * 0.52 * brace, -0.49 * brace);
        for (i, leg) in self.legs.iter().enumerate() {
            let side = if i == 0 { 1. } else { -1. };
            let lift = (-side * wave.sin()).max(0.) * (1. - brace);
            let before = self.globals(pose);
            self.reach_for(
                pose,
                [leg.thigh, leg.calf, leg.foot],
                ankles[i],
                Vec3::new(side * 0.32, 0., 1.),
                w,
            );
            let g = self.globals(pose);
            let restore = self.parent_rotation(&before, leg.foot)
                * self.parent_rotation(&g, leg.foot).inverse();
            self.rotate_global(pose, &g, leg.foot, restore);
            if let Some(hand) = self
                .names
                .iter()
                .position(|name| name == ["hand_l", "hand_r"][i])
            {
                let [upper, lower] = self.arms[i];
                let reach = Vec3::new(
                    side * (0.70 - 0.062 * lift),
                    1.10 + 0.10 * side * direction + 0.075 * side * wave.sin(),
                    -0.205 + 0.045 * lift,
                );
                let reach = reach.lerp(Vec3::new(side * 0.49, 0.98, -0.38), brace);
                self.reach_for(
                    pose,
                    [upper, lower, hand],
                    reach,
                    Vec3::new(side, -1., 0.15),
                    w,
                );
            }
        }
    }

    /// Follow the free boot with the eyes, then feel for a lower ledge.
    /// The other leg and both loaded hands keep their solved positions.
    pub fn downclimb(
        &self,
        pose: &mut Pose,
        phase: f32,
        weight: f32,
        ground: impl Fn(f32, f32) -> f32,
    ) {
        let i = usize::from(phase >= 0.5);
        let side = if i == 0 { 1. } else { -1. };
        let t = (phase * 2.).fract();
        let probe = (std::f32::consts::PI * t).sin() * weight;
        self.glance(pose, side * 0.34 * probe, -0.18 * weight - 0.28 * probe);
        if probe <= 0. {
            return;
        }
        let leg = self.legs[i];
        let before = self.globals(pose);
        let ankle = before[leg.foot].w_axis.truncate();
        let x = side * (0.17 + 0.045 * (t * std::f32::consts::TAU).sin());
        let z = -0.09 - 0.14 * t;
        // Sample below the forefoot, not the heel. Pitch down until the
        // toe finds support, then flatten the boot for the weight transfer.
        let y = ground(x, z + 0.13) + 0.105 + 0.12 * (1. - t);
        let target = Vec3::new(x, y, z);
        self.reach_for(
            pose,
            [leg.thigh, leg.calf, leg.foot],
            ankle.lerp(target, probe),
            Vec3::new(0.44 * side, 0., 1.),
            1.,
        );
        let g = self.globals(pose);
        let restore =
            self.parent_rotation(&before, leg.foot) * self.parent_rotation(&g, leg.foot).inverse();
        self.rotate_global(
            pose,
            &g,
            leg.foot,
            Quat::from_rotation_x(0.54 * probe) * restore,
        );
    }

    /// Drive the wrists above each tip, pushing back uphill and reaching
    /// ahead downhill. Fatigue shortens the forward sweep.
    pub fn plant_poles(
        &self,
        pose: &mut Pose,
        tips: [Vec3; 2],
        length: f32,
        slope: f32,
        fatigue: f32,
    ) {
        let hill = (slope / 22.).clamp(-1., 1.);
        let strength = 1. - 0.44 * fatigue.clamp(0., 1.);
        for (i, tip) in tips.into_iter().enumerate() {
            let side = if i == 0 { 1. } else { -1. };
            let [upper, lower] = self.arms[i];
            let Some(hand) = self
                .names
                .iter()
                .position(|name| name == ["hand_l", "hand_r"][i])
            else {
                continue;
            };
            let z = ((0.29 + 0.52 * tip.z - 0.06 * hill) * strength).clamp(-0.24, 0.46);
            let x = side * 0.29;
            let dy = (length * length - (tip.x - x).powi(2) - (tip.z - z).powi(2))
                .max(0.36)
                .sqrt();
            let wrist = Vec3::new(x, (tip.y + dy + 0.045).clamp(0.89, 1.37), z - 0.045);
            self.reach_for(
                pose,
                [upper, lower, hand],
                wrist,
                Vec3::new(side * 0.42, -1., -0.8),
                1.,
            );
            // In bind space the thumb points along +Z. Align it with the
            // shaft so the palm stays on the grip throughout the swing.
            let g = self.globals(pose);
            let current = Quat::from_mat4(&(g[hand] * self.inverse_bind[hand])).normalize();
            let up = (wrist - tip).normalize_or(Vec3::Y);
            let fingers = (side * Vec3::X).cross(up).normalize_or(side * Vec3::Z);
            let grip = Quat::from_mat3(&glam::Mat3::from_cols(fingers, up.cross(fingers), up));
            self.rotate_global(pose, &g, hand, grip * current.inverse());
        }
    }

    /// The pilot keeps running until lift-off. Tuck both legs forward in
    /// the harness as clearance grows, then lower the feet on final approach.
    pub fn paraglide(&self, pose: &mut Pose, seated: f32, turn: f32, brake: f32) {
        if seated > 0. {
            self.apply_posture(pose, 0., 15. * seated);
            for leg in self.legs {
                let g = self.globals(pose);
                let hip = g[leg.thigh].w_axis.truncate();
                self.reach_for(
                    pose,
                    [leg.thigh, leg.calf, leg.foot],
                    hip + Vec3::new(0., -0.45, 0.59),
                    Vec3::Z,
                    seated,
                );
            }
        }
        for side in [1_f32, -1.] {
            // The inside hand pulls its brake line in a coordinated turn.
            let pull = (brake + (-side * turn).max(0.)).min(1.);
            self.reach_pocket(
                pose,
                side > 0.,
                Vec3::new(0.31 * side, 1.65 - pull * 0.38, 0.19),
                1.,
            );
        }
    }

    /// Lean away from the face. Keep the brake hand low while paying out
    /// rope with the upper hand, preserving both foot contacts.
    pub fn rappel(&self, pose: &mut Pose, phase: f32, weight: f32) {
        let feed = (std::f32::consts::TAU * phase).sin();
        self.apply_posture(pose, 0., -16. * weight);
        self.reach_pocket(
            pose,
            true,
            Vec3::new(0.10, 1.38 + 0.09 * feed, 0.28),
            weight,
        );
        self.reach_pocket(
            pose,
            false,
            Vec3::new(-0.25, 0.91 - 0.04 * feed, 0.12),
            weight,
        );
    }

    /// Place the runner around explicit shelter contacts (left, right).
    /// Positions are metres from the midpoint of the two hips, in model
    /// axes. Return that pivot for placement on the seat, floor or bed.
    pub fn contact_pose(
        &self,
        lean: f32,
        lying: f32,
        hands: [Vec3; 2],
        ankles: [Vec3; 2],
    ) -> (Pose, Vec3) {
        use std::f32::consts::FRAC_PI_2;
        let mut pose = self.rest.clone();
        let g = self.globals(&pose);
        let torso = Quat::from_rotation_x(lean.clamp(-FRAC_PI_2, 1.2));
        let lying = lying.clamp(0., 1.);
        let soles = Quat::from_rotation_x(-FRAC_PI_2 * lying);
        self.rotate_global(&mut pose, &g, self.pelvis, torso);
        let g = self.globals(&pose);
        // A seated reach to the laces needs the spine to round as well as
        // the hips to hinge. Leave the seat and the feet in place.
        let low = -hands[0].y.min(hands[1].y);
        let bend = crate::vegetation::smoothstep(0.65, 1.12, lean)
            * crate::vegetation::smoothstep(0.26, 0.55, low);
        if bend > 0. {
            self.rotate_global(
                &mut pose,
                &g,
                self.spine,
                Quat::from_rotation_x(0.69 * bend),
            );
        }
        let hips = self.legs.map(|leg| g[leg.thigh].w_axis.truncate());
        let pivot = (hips[0] + hips[1]) * 0.5;
        for (i, leg) in self.legs.iter().enumerate() {
            self.reach_for(
                &mut pose,
                [leg.thigh, leg.calf, leg.foot],
                pivot + ankles[i],
                soles * Vec3::Z,
                1.,
            );
            // Turn the fingers down for a low grip, leaving the thumb up
            // on a cup. Both arm and leg solvers respect the bone lengths.
            // On the bunk the palms settle beside the hips, fingers pointing
            // along the mattress. Only the soles follow the torso's roll.
            let low = (-hands[i].y * 3.).clamp(0., 1.) * (1. - lying);
            self.reach_grip(
                &mut pose,
                i == 0,
                pivot + hands[i],
                Vec3::Y.lerp(Vec3::Z, low),
                1.,
            );
        }
        let g = self.globals(&pose);
        for leg in self.legs {
            let shoe = Quat::from_mat4(&(g[leg.foot] * self.inverse_bind[leg.foot])).normalize();
            self.rotate_global(&mut pose, &g, leg.foot, soles * shoe.inverse());
        }
        (pose, pivot)
    }

    /// The point just in front of the runner's lips, after neck and head motion.
    pub fn mouth(&self, pose: &Pose) -> Vec3 {
        let head = self.globals(pose)[self.head] * self.inverse_bind[self.head];
        head.transform_point3(Vec3::new(0., 1.614, 0.115))
    }

    /// Centre of a handheld item in the runner's bind pose (left is +X).
    pub fn grip_anchor(left: bool) -> Vec3 {
        Vec3::new(if left { 0.815 } else { -0.815 }, 1.416, -0.062)
    }

    /// Place the palm around an item in model space. The thumb follows the
    /// item's axis (e.g. towards the bottle cap), with the fingers turned
    /// slightly inwards. Solve for the wrist *after* orienting the grip so
    /// tipping a bottle does not displace its mouthpiece.
    pub fn reach_grip(&self, pose: &mut Pose, left: bool, target: Vec3, up: Vec3, weight: f32) {
        self.reach_turning_grip(pose, left, target, up, weight, 0.);
    }

    /// Roll the wrist around a handle's axis in radians, solving the arm
    /// after the rotation so the palm stays centred on the handle.
    pub fn reach_turning_grip(
        &self,
        pose: &mut Pose,
        left: bool,
        target: Vec3,
        up: Vec3,
        weight: f32,
        roll: f32,
    ) {
        if weight <= 0. {
            return;
        }
        let i = usize::from(!left);
        let Some(hand) = self.names.iter().position(|n| n == ["hand_l", "hand_r"][i]) else {
            return;
        };
        let side = if left { 1. } else { -1. };
        let weight = weight.min(1.);
        let up = up.normalize_or(Vec3::Y);
        let fingers = Quat::from_axis_angle(up, roll - 0.36 * side)
            * (side * Vec3::X).cross(up).normalize_or(side * Vec3::Z);
        let grip = Quat::from_mat3(&glam::Mat3::from_cols(fingers, up.cross(fingers), up));
        let bind = self.inverse_bind[hand];
        let turn = grip * Quat::from_mat4(&bind).normalize().inverse();
        let wrist = target - turn * bind.transform_point3(Self::grip_anchor(left));
        let [upper, lower] = self.arms[i];
        self.reach_for(
            pose,
            [upper, lower, hand],
            wrist,
            Vec3::new(side * 0.68, -1., -0.43),
            weight,
        );
        let parent = self.parent_rotation(&self.globals(pose), hand);
        pose.r[hand] = pose.r[hand]
            .slerp(parent.inverse() * turn, weight)
            .normalize();
    }

    /// Reach with one hand while retaining the current stride and the other arm.
    /// The hand axes in the bind pose point out along +/-X.
    pub fn reach_pocket(&self, pose: &mut Pose, left: bool, palm: Vec3, weight: f32) {
        let i = usize::from(!left);
        let side = if left { 1. } else { -1. };
        let Some(hand) = self.names.iter().position(|n| n == ["hand_l", "hand_r"][i]) else {
            return;
        };
        let [upper, lower] = self.arms[i];
        let fingers = Vec3::new(-side * 0.75, (palm.y - 1.22).clamp(-0.4, 0.5), 0.35).normalize();
        self.reach_for(
            pose,
            [upper, lower, hand],
            palm - fingers * 0.065,
            Vec3::new(side * 0.85, -1., -0.38),
            weight,
        );
        let g = self.globals(pose);
        let current = Quat::from_mat4(&(g[hand] * self.inverse_bind[hand])).normalize();
        let desired = Quat::from_rotation_arc(Vec3::X * side, fingers);
        self.rotate_global(
            pose,
            &g,
            hand,
            Quat::IDENTITY.slerp(desired * current.inverse(), weight),
        );
    }

    fn joint_target(a: Vec3, target: Vec3, pole: Vec3, [upper, lower]: [f32; 2]) -> Vec3 {
        let axis = (target - a).normalize_or(-Vec3::Y);
        let distance = a
            .distance(target)
            .clamp((upper - lower).abs() + 1e-4, upper + lower);
        let along = (upper * upper - lower * lower + distance * distance) / (2. * distance);
        let outward = (pole - axis * pole.dot(axis)).normalize_or(Vec3::X);
        a + axis * along + outward * (upper * upper - along * along).max(0.).sqrt()
    }

    /// The pole points towards the outside of a bent elbow or knee. Solve
    /// the triangle explicitly for the deep flexion needed near the ground.
    fn reach_for(&self, pose: &mut Pose, chain: [usize; 3], target: Vec3, pole: Vec3, blend: f32) {
        let g = self.globals(pose);
        let [a, b, c] = chain.map(|j| g[j].w_axis.truncate());
        let (upper, lower) = (a.distance(b), b.distance(c));
        let joint = Self::joint_target(a, target, pole, [upper, lower]);
        for (bones, point) in chain.windows(2).zip([joint, target]) {
            let g = self.globals(pose);
            let origin = g[bones[0]].w_axis.truncate();
            let from = (g[bones[1]].w_axis.truncate() - origin).normalize_or(-Vec3::Y);
            let to = (point - origin).normalize_or(from);
            let rotation = Quat::IDENTITY.slerp(Quat::from_rotation_arc(from, to), blend);
            self.rotate_global(pose, &g, bones[0], rotation);
        }
    }

    /// Turn the face without steering the pelvis or moving the shoulders.
    /// The mesh has no separate eye joints. Split the turn between the
    /// neck and head, with most of the upward movement at the skull.
    pub fn glance(&self, pose: &mut Pose, yaw: f32, pitch: f32) {
        if yaw == 0. && pitch == 0. {
            return;
        }
        let g = self.globals(pose);
        let turn = Quat::from_rotation_y(yaw) * Quat::from_rotation_x(-pitch);
        let neck = Quat::from_rotation_y(yaw * 0.62) * Quat::from_rotation_x(-pitch * 0.36);
        self.rotate_global(pose, &g, self.head, neck.inverse() * turn);
        self.rotate_global(pose, &g, self.neck, neck);
    }

    /// Turn towards a passing walker, nod and optionally raise the near hand.
    /// Positive side is anatomical left. The walking clip keeps both legs.
    pub fn greet(&self, pose: &mut Pose, side: f32, look: f32, nod: f32, hand: bool) {
        if look <= 0. && nod <= 0. {
            return;
        }
        let g = self.globals(pose);
        let turn = if hand { 0.97 } else { 0.43 };
        self.rotate_global(
            pose,
            &g,
            self.neck,
            Quat::from_rotation_y(side * turn * look) * Quat::from_rotation_x(0.19 * nod),
        );
        if !hand {
            return;
        }
        let wrist = if side > 0. { "hand_l" } else { "hand_r" };
        if let Some(wrist) = self.names.iter().position(|name| name == wrist) {
            let [upper, lower] = self.arms[usize::from(side < 0.)];
            let shoulder = g[upper].w_axis.truncate();
            self.reach_for(
                pose,
                [upper, lower, wrist],
                shoulder + Vec3::new(side * (0.28 + 0.045 * nod), 0.21, 0.21),
                Vec3::new(side * 0.5, -1., -0.3),
                look,
            );
        }
    }

    /// Symmetric breaststroke: pull, recover the heels, kick, glide.
    /// The local waterline is Y=0, forward is +Z. At rest the swimmer
    /// stays upright and sculls with both forearms.
    pub fn swim_pose(&self, pose: &mut Pose, swim: Swim) {
        if swim.blend <= 0. {
            return;
        }
        let wave = |centre: f32, width: f32| {
            let d = (swim.phase - centre).abs();
            let x = (1. - d.min(1. - d) / width).max(0.);
            x * x * (3. - 2. * x)
        };
        let pull = wave(0.26, 0.24);
        let recover = wave(0.46, 0.23);
        let kick = wave(0.63, 0.15);
        let glide = swim.travel;
        let bob = (swim.phase * std::f32::consts::TAU).sin();
        let tilt = 0.25 + glide * (0.98 - 0.22 * pull);
        let mut target = self.rest.clone();
        let g = self.globals(&target);
        self.rotate_global(&mut target, &g, self.pelvis, Quat::from_rotation_x(tilt));
        let height = -0.54 + glide * (0.415 + 0.015 * pull) + bob * 0.022;
        target.t[self.pelvis] += self.parent_rotation(&g, self.pelvis).inverse()
            * (Vec3::new(0., height, 0.) - g[self.pelvis].w_axis.truncate());
        target.r[self.neck] *= Quat::from_rotation_x(-tilt * 0.43);
        target.r[self.head] *= Quat::from_rotation_x(-tilt * 0.31);
        // Aim the long bones in model space. Solve parents first so a
        // bent elbow or knee does not change the intended distal direction.
        for distal in [false, true] {
            let g = self.globals(&target);
            let mut aim = |j: usize, dir: Vec3| {
                let from = g[j].y_axis.truncate().normalize();
                self.rotate_global(
                    &mut target,
                    &g,
                    j,
                    Quat::from_rotation_arc(from, dir.normalize()),
                );
            };
            for (i, side) in [1., -1.].into_iter().enumerate() {
                let leg = self.legs[i];
                let arm = self.arms[i];
                if !distal {
                    aim(
                        arm[0],
                        Vec3::new(side * (0.75 + 0.18 * bob), -0.48, 0.18).lerp(
                            Vec3::new(
                                side * (0.18 + 0.92 * pull + 0.45 * recover),
                                -0.12 - 0.22 * recover,
                                1. - 1.4 * pull - 0.92 * recover,
                            ),
                            glide,
                        ),
                    );
                    aim(
                        leg.thigh,
                        Vec3::new(side * 0.28, -1., 0.25 + 0.2 * bob).lerp(
                            Vec3::new(
                                side * (0.06 + 0.46 * recover + 0.26 * kick),
                                -0.12 - 0.5 * recover,
                                -1. + 0.58 * recover,
                            ),
                            glide,
                        ),
                    );
                } else {
                    aim(
                        arm[1],
                        Vec3::new(side * 0.4 * bob, 0.2, 0.9).lerp(
                            Vec3::new(
                                side * (-0.15 - 0.69 * pull - 0.62 * recover),
                                0.03 - 0.29 * pull + 0.15 * recover,
                                1. - 0.65 * pull,
                            ),
                            glide,
                        ),
                    );
                    aim(
                        leg.calf,
                        Vec3::new(side * 0.12, -1., -0.38).lerp(
                            Vec3::new(
                                side * (0.33 * recover + 0.5 * kick),
                                -0.1 + 0.52 * recover,
                                -1. + 0.43 * recover,
                            ),
                            glide,
                        ),
                    );
                }
            }
        }
        for leg in self.legs {
            target.r[leg.foot] *= Quat::from_rotation_x(0.9 * glide * (1. - recover));
        }
        for j in 0..self.joint_count() {
            pose.t[j] = pose.t[j].lerp(target.t[j], swim.blend);
            pose.r[j] = pose.r[j].slerp(target.r[j], swim.blend).normalize();
        }
    }

    /// Ankle heights of the pose, model space (left, right).
    pub fn ankles(&self, pose: &Pose) -> [Vec3; 2] {
        let g = self.globals(pose);
        [0, 1].map(|i| g[self.legs[i].foot].w_axis.truncate())
    }

    /// Foot IK. `ground(x, z)` is the DEM height under a model-space point
    /// relative to the runner's feet plane, `normal(x, z)` the DEM normal in
    /// model space; `amount` fades the IK in and out (0..1). The pelvis is
    /// lowered by the lower foot's offset, each leg solved with two bones,
    /// each foot tilted onto the normal within ±30°.
    pub fn foot_ik(
        &self,
        pose: &mut Pose,
        ground: &impl Fn(f32, f32) -> f32,
        normal: &impl Fn(f32, f32) -> Vec3,
        amount: f32,
    ) {
        self.foot_ik_with_lift(pose, ground, normal, amount, 0.);
    }

    /// Increase clearance only on the swinging leg, before fitting both feet
    /// to the slope. The ankle height difference comes from the walking clip.
    pub fn foot_ik_with_lift(
        &self,
        pose: &mut Pose,
        ground: &impl Fn(f32, f32) -> f32,
        normal: &impl Fn(f32, f32) -> Vec3,
        amount: f32,
        lift: f32,
    ) {
        if amount <= 0.0 {
            return;
        }
        let g = self.globals(pose);
        let ankles = [0, 1].map(|i| g[self.legs[i].foot].w_axis.truncate());
        let offsets = ankles.map(|a| ground(a.x, a.z) * amount);
        let drop = offsets[0].min(offsets[1]).clamp(-0.4, 0.1);
        let pr = self.parent_rotation(&g, self.pelvis);
        pose.t[self.pelvis] += pr.inverse() * Vec3::new(0.0, drop, 0.0);
        for (i, leg) in self.legs.iter().enumerate() {
            let g = self.globals(pose);
            let swing = ((ankles[i].y - ankles[1 - i].y) / 0.08).clamp(0., 1.);
            let target = ankles[i] + Vec3::Y * (offsets[i] + lift * amount * swing);
            self.two_bone(pose, &g, *leg, target);
            let g = self.globals(pose);
            let n = normal(target.x, target.z).normalize_or(Vec3::Y);
            let angle = Vec3::Y.angle_between(n);
            let max = FOOT_TILT_MAX_DEG.to_radians() as f32;
            if angle > 1e-4 {
                let axis = Vec3::Y.cross(n).normalize_or_zero();
                let tilt = Quat::from_axis_angle(axis, angle.min(max) * amount);
                self.rotate_global(pose, &g, leg.foot, tilt);
            }
        }
    }

    /// Analytic two-bone IK (hip, knee, ankle) toward `target`, keeping the
    /// knee in its current bending plane.
    fn two_bone(&self, pose: &mut Pose, g: &[Mat4], leg: Leg, target: Vec3) {
        let a = g[leg.thigh].w_axis.truncate();
        let b = g[leg.calf].w_axis.truncate();
        let c = g[leg.foot].w_axis.truncate();
        let lab = (b - a).length();
        let lcb = (c - b).length();
        if lab < 1e-4 || lcb < 1e-4 {
            return;
        }
        let eps = 1e-3;
        let lat = (target - a).length().clamp(eps, lab + lcb - eps);
        let acos = |x: f32| x.clamp(-1.0, 1.0).acos();
        let ac_ab_0 = acos((c - a).normalize().dot((b - a).normalize()));
        let ba_bc_0 = acos((a - b).normalize().dot((c - b).normalize()));
        let ac_at_0 = acos((c - a).normalize().dot((target - a).normalize()));
        let ac_ab_1 = acos((lcb * lcb - lab * lab - lat * lat) / (-2.0 * lab * lat));
        let ba_bc_1 = acos((lat * lat - lab * lab - lcb * lcb) / (-2.0 * lab * lcb));
        // Bending plane: from the knee's forward bend (+Z) when straight.
        let mut axis0 = (c - a).cross(b - a);
        if axis0.length_squared() < 1e-8 {
            axis0 = (c - a).cross(Vec3::Z);
        }
        let axis0 = axis0.normalize_or(Vec3::X);
        let axis1 = (c - a).cross(target - a).normalize_or(axis0);
        let a_gr = Quat::from_mat4(&g[leg.thigh]).normalize();
        let b_gr = Quat::from_mat4(&g[leg.calf]).normalize();
        let r0 = Quat::from_axis_angle(a_gr.inverse() * axis0, ac_ab_1 - ac_ab_0);
        let r1 = Quat::from_axis_angle(b_gr.inverse() * axis0, ba_bc_1 - ba_bc_0);
        let r2 = Quat::from_axis_angle(a_gr.inverse() * axis1, ac_at_0);
        pose.r[leg.thigh] = (pose.r[leg.thigh] * (r0 * r2)).normalize();
        pose.r[leg.calf] = (pose.r[leg.calf] * r1).normalize();
    }

    /// Joint matrices for the shader: global × inverse bind, column-major.
    pub fn skin_matrices(&self, pose: &Pose) -> Vec<[f32; 16]> {
        self.globals(pose)
            .iter()
            .zip(&self.inverse_bind)
            .map(|(g, ib)| (*g * *ib).to_cols_array())
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::super::anim::target_weights;
    use super::super::glb::{parse_glb, GlbMesh};
    use super::*;

    const RUNNER: &[u8] = include_bytes!("../../../pyren3d-viewer/assets/runner.glb");

    fn rig() -> (Glb, Rig) {
        let glb = parse_glb(RUNNER).expect("runner.glb parses");
        let rig = Rig::from_glb(&glb).expect("rig");
        (glb, rig)
    }

    fn skinned_vertex(mesh: &GlbMesh, skin: &[Mat4], i: usize) -> Vec3 {
        let p = Vec3::from_array(mesh.positions[i]);
        let mut q = Vec3::ZERO;
        for (&j, &w) in mesh.joints[i].iter().zip(&mesh.weights[i]) {
            q += skin[j as usize].transform_point3(p) * w;
        }
        assert!(q.is_finite());
        q
    }

    #[test]
    fn drinking_keeps_the_nozzle_at_the_lips_on_either_side_and_through_the_stride() {
        let (_, rig) = rig();
        let hands =
            ["hand_l", "hand_r"].map(|name| rig.names.iter().position(|n| n == name).unwrap());
        for (speed, slope) in [(0., 0.), (1.1, 0.), (0.7, 27.), (3.67, -16.)] {
            for frame in 0..12 {
                let mut start = rig.blend(target_weights(speed, slope), [frame as f32 / 12.; 4]);
                rig.glance(&mut start, 0.09, 0.18);
                let mouth = rig.mouth(&start);
                for (i, &hand) in hands.iter().enumerate() {
                    let left = i == 0;
                    let up = Vec3::new(if left { -0.2 } else { 0.2 }, 0.12, -1.).normalize();
                    let mut pose = start.clone();
                    let target = mouth - up * 0.137;
                    rig.reach_grip(&mut pose, left, target, up, 0.);
                    assert_eq!(pose, start);
                    rig.reach_grip(&mut pose, left, target, up, 1.);
                    let skin = rig.skin_matrices(&pose);
                    let grip = Mat4::from_cols_array(&skin[hand]);
                    let cap = grip.transform_point3(Rig::grip_anchor(left) + Vec3::Z * 0.137);
                    assert!(
                        mouth.distance(cap) < 0.001,
                        "speed {speed} frame {frame} hand {i}, {mouth} vs {cap}"
                    );
                    assert!(grip.transform_vector3(Vec3::Z).abs_diff_eq(up, 0.001));
                    assert_eq!(rig.ankles(&pose), rig.ankles(&start));
                    assert_eq!(rig.mouth(&pose), mouth);
                    let other = hands[1 - i];
                    assert_eq!(skin[other], rig.skin_matrices(&start)[other]);
                }
            }
        }
    }

    #[test]
    fn shelter_contacts_follow_the_table_and_bunk_without_stretching() {
        use std::f32::consts::FRAC_PI_2;
        let (_, rig) = rig();
        // refuge-actors.js, table and bunk in the actor's local frame.
        let table = [
            Vec3::new(0.158, 0.316, 0.366),
            Vec3::new(-0.169, 0.312, 0.385),
        ];
        let sides = [1., -1.];
        let seated = sides.map(|side| Vec3::new(0.108 * side, -0.49, 0.352));
        let resting = sides.map(|side| Vec3::new(0.212 * side, 0.002, 0.068));
        let bunk = sides.map(|side| Vec3::new(0.105 * side, -0.019, 0.852));
        for (lean, lying, hands, ankles) in
            [(0.108, 0., table, seated), (-FRAC_PI_2, 1., resting, bunk)]
        {
            let (pose, pivot) = rig.contact_pose(lean, lying, hands, ankles);
            assert_eq!(pose.t, rig.rest.t);
            assert!(pose.r.iter().all(|q| q.is_normalized()));
            let g = rig.globals(&pose);
            let up = Quat::from_rotation_x(-FRAC_PI_2 * lying) * Vec3::Y;
            for (i, leg) in rig.legs.iter().enumerate() {
                let skin = |j: usize| g[j] * rig.inverse_bind[j];
                let hand = rig
                    .names
                    .iter()
                    .position(|n| n == ["hand_l", "hand_r"][i])
                    .unwrap();
                let grip = skin(hand).transform_point3(Rig::grip_anchor(i == 0));
                assert!(grip.distance(pivot + hands[i]) < 0.001);
                if lying == 1. {
                    let fingers = skin(hand).transform_vector3(Vec3::X * sides[i]);
                    assert!(fingers.z > 0.9 && fingers.y.abs() < 0.001);
                }
                // The bed is 2.4 cm longer than the fully extended leg.
                let ankle = g[leg.foot].w_axis.truncate();
                assert!(ankle.distance(pivot + ankles[i]) < 0.001 + 0.025 * lying);
                assert!(skin(leg.foot)
                    .transform_vector3(Vec3::Y)
                    .abs_diff_eq(up, 0.001));
                let knee = g[leg.calf].w_axis.truncate() - pivot;
                if lying == 0. {
                    assert!(knee.z > 0.32);
                }
            }
        }
    }

    #[test]
    fn shelter_entrance_and_boot_reach_stay_finite_at_full_extension() {
        let (_, rig) = rig();
        for (lean, height, forward, hand) in [
            (0., -0.842, 0., Vec3::new(0.23, -0.103, 0.14)),
            (1.143, -0.643, 0.406, Vec3::new(0.11, -0.557, 0.446)),
        ] {
            let feet = [1., -1.].map(|s| Vec3::new(s * 0.11, height, forward));
            let (pose, pivot) =
                rig.contact_pose(lean, 0., [hand, hand * Vec3::new(-1., 1., 1.)], feet);
            assert!(pose.r.iter().all(|q| q.is_normalized()));
            assert_eq!(pose.t, rig.rest.t);
            if lean > 1. {
                let left = rig.names.iter().position(|n| n == "hand_l").unwrap();
                let grip = Mat4::from_cols_array(&rig.skin_matrices(&pose)[left]);
                let palm = grip.transform_point3(Rig::grip_anchor(true));
                assert!(palm.distance(pivot + hand) < 0.001, "palm {palm:?}");
            }
            for (ankle, target) in rig.ankles(&pose).into_iter().zip(feet) {
                assert!(ankle.distance(pivot + target) < 0.02);
            }
        }
    }

    #[test]
    fn grip_reaches_the_open_bag_and_never_stretches_for_inaccessible_targets() {
        let (_, rig) = rig();
        let mut pose = rig.sample(0, 0.2);
        rig.pack_shelter(&mut pose, 0.88, 1., |_| [Vec3::new(0., 0.54, 0.61); 2]);
        let hand = rig.names.iter().position(|n| n == "hand_r").unwrap();
        let target = Vec3::new(-0.1, 0.59, 0.57);
        rig.reach_grip(&mut pose, false, target, Vec3::Y, 1.);
        let grip = Mat4::from_cols_array(&rig.skin_matrices(&pose)[hand]);
        let palm = grip.transform_point3(Rig::grip_anchor(false));
        assert!(palm.distance(target) < 0.001, "{palm} vs {target}");

        for axis in [Vec3::X, Vec3::NEG_X, Vec3::ZERO] {
            let before = pose.t.clone();
            rig.reach_grip(&mut pose, false, Vec3::Y * 10., axis, 1.);
            assert_eq!(pose.t, before);
            assert!(pose.r.iter().all(|q| q.is_normalized()));
            let g = rig.globals(&pose);
            let shoulder = g[rig.arms[1][0]].w_axis.truncate();
            assert!(shoulder.distance(g[hand].w_axis.truncate()) < 0.55);
        }
    }

    #[test]
    fn steep_hiking_tracks_alternate_thighs_without_moving_the_feet() {
        let (_, rig) = rig();
        let mut reached = [false; 2];
        for frame in 0..24 {
            let mut pose = rig.blend(target_weights(0.8, 27.), [frame as f32 / 24.; 4]);
            let feet = rig.ankles(&pose);
            let start = rig.skin_matrices(&pose);
            rig.uphill_push(&mut pose, 0.);
            assert_eq!(start, rig.skin_matrices(&pose));
            let g = rig.globals(&pose);
            let palms = [0, 1].map(|i| rig.palm(&pose, i).unwrap());
            rig.uphill_push(&mut pose, 1.);
            assert_eq!(feet, rig.ankles(&pose));
            for (i, leg) in rig.legs.iter().enumerate() {
                let knee = g[leg.calf].w_axis.truncate();
                let hip = g[leg.thigh].w_axis.truncate();
                let palm = rig.palm(&pose, i).unwrap();
                assert!(palm.is_finite());
                if knee.z <= hip.z + 0.06 {
                    assert_eq!(palm, palms[i]);
                } else if palm.distance(knee) < palms[i].distance(knee) - 0.02 {
                    reached[i] = true;
                }
            }
        }
        assert_eq!(reached, [true, true]);
    }

    #[test]
    fn descent_widens_the_stride_gesture_without_changing_foot_contacts() {
        let (_, rig) = rig();
        for speed in [1.5, 3.] {
            for step in 0..8 {
                let mut pose = rig.blend(target_weights(speed, -22.), [step as f32 / 8.; 4]);
                let feet = rig.ankles(&pose);
                let width =
                    |pose: &Pose| rig.palm(pose, 0).unwrap().x - rig.palm(pose, 1).unwrap().x;
                let start = width(&pose);
                rig.downhill_balance(&mut pose, 0.);
                assert_eq!(width(&pose), start);
                rig.downhill_balance(&mut pose, 1.);
                assert!(width(&pose) > start + 0.1);
                assert_eq!(rig.ankles(&pose), feet);
            }
        }
    }

    #[test]
    fn both_palms_feel_the_edge_then_settle_before_the_pull() {
        let (_, rig) = rig();
        let ground = |_: f32, z: f32| 0.96 * z;
        let normal = Vec3::new(0., 1., -0.96).normalize();
        let holds = [0.23, -0.23].map(|x| Vec3::new(x, ground(x, 0.64) + 0.085, 0.64));
        let mut start = rig.blend(target_weights(1., 42.), [0.4; 4]);
        rig.foot_ik_with_lift(&mut start, &ground, &|_, _| normal, 1., 0.08);
        rig.scramble(&mut start, holds, 1., 0.);
        for (name, side, offset) in [("hand_l", 1., 0.5), ("hand_r", -1., 0.)] {
            let hand = rig.names.iter().position(|n| n == name).unwrap();
            let at = |t: f32| {
                let mut pose = start.clone();
                let step = ClimbStep {
                    phase: (t + offset).fract(),
                    weight: 1.,
                    focus: None,
                };
                rig.clear_slope_with_grips(
                    &mut pose,
                    ground,
                    1.,
                    Some(RockStep::Up(step)),
                    None,
                    Some(holds),
                );
                let wrist = rig.globals(&pose)[hand];
                let fingers = (wrist * rig.inverse_bind[hand]).transform_vector3(Vec3::X * side);
                (wrist.w_axis.truncate(), fingers)
            };
            let (inner, _) = at(0.71);
            let (outer, _) = at(0.79);
            let (contact, flat) = at(ClimbStep::TOUCH);
            let (test, tipped) = at(0.925);
            assert!((contact.x - inner.x) * side > 0.015);
            assert!((outer.x - contact.x) * side > 0.025);
            assert!((test - contact).dot(normal) > 0.012);
            assert!((flat - tipped).dot(normal) > 0.12);
            for t in [0.975, 0.999, 0.04] {
                let (locked, direction) = at(t);
                assert!(locked.distance(contact) < 0.001, "{name} at {t}");
                assert!(direction.distance(flat) < 0.001, "{name} at {t}");
            }
        }
    }

    #[test]
    fn climber_turns_the_near_hip_and_shoulder_only_for_a_long_reach() {
        let (_, rig) = rig();
        let ground = |_: f32, z: f32| 0.96 * z;
        for i in 0..2 {
            let phase = 0.39 + 0.5 * i as f32;
            let mut start = rig.blend(target_weights(1., 42.), [phase; 4]);
            let normal = Vec3::new(0., 1., -0.96).normalize();
            rig.foot_ik_with_lift(&mut start, &ground, &|_, _| normal, 1., 0.08);
            let reach = |z: f32| {
                let mut pose = start.clone();
                let mut holds = [0.24, -0.24].map(|x| Vec3::new(x, 0.78, 0.55));
                holds[i].z = z;
                rig.scramble(&mut pose, holds, 1., 0.);
                let step = ClimbStep {
                    phase,
                    weight: 1.,
                    focus: None,
                };
                rig.clear_slope_with_step(&mut pose, ground, 1., Some(step));
                rig.globals(&pose)
            };
            let near = reach(0.52);
            let far = reach(0.81);
            let offset = |j: usize| (far[j].w_axis - near[j].w_axis).truncate();
            let hip = offset(rig.legs[i].thigh);
            let shoulder = offset(rig.arms[i][0]);
            assert!(hip.z > 0.005 && hip.z < 0.025, "{i} hip {hip}");
            assert!(shoulder.z > hip.z + 0.012, "{i} shoulder {shoulder}");
            assert!(offset(rig.legs[i].foot).length() < 0.002);
            assert!(far[rig.head].z_axis.distance(near[rig.head].z_axis) < 0.01);
            let other = rig
                .names
                .iter()
                .position(|s| s == ["hand_r", "hand_l"][i])
                .unwrap();
            assert!(
                offset(other).length() < 0.003,
                "{i} brace {}",
                offset(other)
            );
        }
    }

    #[test]
    fn loaded_toe_stays_on_the_rock_as_the_heel_rises() {
        let (_, rig) = rig();
        let ground = |_: f32, z: f32| 0.96 * z;
        let normal = Vec3::new(0., 1., -0.96).normalize();
        for (i, leg) in rig.legs.iter().enumerate() {
            let mut feet = Footholds::default();
            let mut planted = None;
            let mut heights = Vec::new();
            for frame in -14..=48 {
                let t = frame as f32 * 0.01;
                let phase = (t + i as f32 * 0.5).rem_euclid(1.);
                let model = Mat4::from_translation(Vec3::new(0., 0.96, 1.) * (t * 0.84));
                let mut pose = rig.blend(target_weights(1., 42.), [phase; 4]);
                rig.foot_ik_with_lift(&mut pose, &ground, &|_, _| normal, 1., 0.08);
                let holds = [0.26, -0.26].map(|x| Vec3::new(x, 0.78, 0.72));
                rig.scramble(&mut pose, holds, 1., 0.);
                let step = ClimbStep {
                    phase,
                    weight: 1.,
                    focus: None,
                };
                rig.clear_slope_with_contacts(
                    &mut pose,
                    ground,
                    1.,
                    Some(step),
                    Some((&mut feet, model)),
                );
                let g = rig.globals(&pose);
                let ankle = g[leg.foot].w_axis.truncate();
                let skin = g[leg.foot] * rig.inverse_bind[leg.foot];
                let sole = |z| {
                    model.transform_point3(ankle + skin.transform_vector3(Vec3::new(0., -0.103, z)))
                };
                let toe = sole(0.235);
                let heel = sole(-0.065);
                if frame >= 0 {
                    heights.push(normal.dot(heel));
                }
                if (0..=42).contains(&frame) {
                    assert!(normal.dot(toe).abs() < 0.005);
                    let start = *planted.get_or_insert(toe);
                    assert!(toe.distance(start) < 0.003, "{frame} {toe} vs {start}");
                }
            }
            assert!(heights[0] > heights[6] + 0.03);
            assert!(heights[9] > heights[6] + 0.01);
            assert!(heights[15] < heights[9] - 0.01);
            assert!(
                heights[43] > heights[30] + 0.06,
                "heel rise {}",
                heights[43] - heights[30]
            );
        }
    }

    #[test]
    fn loaded_knee_drives_towards_the_wall_while_the_free_leg_opens() {
        let (_, rig) = rig();
        let ground = |_: f32, z: f32| 0.96 * z;
        let normal = Vec3::new(0., 1., -0.96).normalize();
        for loaded in 0..2 {
            let mut feet = Footholds::default();
            for frame in -10..=25 {
                let t = frame as f32 * 0.01;
                let phase = (t + loaded as f32 * 0.5).rem_euclid(1.);
                let model = Mat4::from_translation(Vec3::new(0., 0.96, 1.) * (t * 0.84));
                let mut pose = rig.blend(target_weights(1., 42.), [phase; 4]);
                rig.foot_ik_with_lift(&mut pose, &ground, &|_, _| normal, 1., 0.08);
                let holds = [0.26, -0.26].map(|x| Vec3::new(x, 0.78, 0.72));
                rig.scramble(&mut pose, holds, 1., 0.);
                let step = ClimbStep {
                    phase,
                    weight: 1.,
                    focus: None,
                };
                rig.clear_slope_with_contacts(
                    &mut pose,
                    ground,
                    1.,
                    Some(step),
                    Some((&mut feet, model)),
                );
                if frame < 23 {
                    continue;
                }
                let g = rig.globals(&pose);
                for (i, leg) in rig.legs.iter().enumerate() {
                    let [hip, knee, ankle] =
                        [leg.thigh, leg.calf, leg.foot].map(|j| g[j].w_axis.truncate());
                    let axis = (ankle - hip).normalize();
                    let forward = axis.cross(Vec3::X).normalize();
                    let out = forward.cross(axis) * if i == 0 { 1. } else { -1. };
                    let bend = knee - hip;
                    let opening = bend.dot(out).atan2(bend.dot(forward)).to_degrees();
                    assert!(normal.dot(knee) > 0.105, "knee in rock at {phase}");
                    if i == loaded {
                        assert!(opening < 41., "support knee at {phase}: {opening}");
                    } else {
                        assert!(opening > 52., "free knee at {phase}: {opening}");
                    }
                }
            }
        }
    }

    #[test]
    fn steep_footholds_leave_room_for_the_shin_even_when_paused() {
        let (_, rig) = rig();
        let ground = |_: f32, z: f32| 1.45 * z;
        let normal = Vec3::new(0., 1., -1.45).normalize();
        for climbing in [true, false] {
            let mut feet = Footholds::default();
            for frame in 0..=50 {
                let t = frame as f32 * 0.02;
                let phase = t.fract();
                let model = Mat4::from_translation(Vec3::new(0., 1.45, 1.) * (t * 0.76));
                let mut pose = rig.blend(target_weights(1., 52.), [phase; 4]);
                rig.foot_ik_with_lift(&mut pose, &ground, &|_, _| normal, 1., 0.08);
                let holds = [0.26, -0.26].map(|x| Vec3::new(x, 0.95, 0.63));
                rig.scramble(&mut pose, holds, 1., 0.);
                let step = climbing.then_some(ClimbStep {
                    phase,
                    weight: 1.,
                    focus: None,
                });
                rig.clear_slope_with_contacts(
                    &mut pose,
                    ground,
                    1.,
                    step,
                    Some((&mut feet, model)),
                );
                let g = rig.globals(&pose);
                for (i, leg) in rig.legs.iter().enumerate() {
                    let [hip, knee, ankle] =
                        [leg.thigh, leg.calf, leg.foot].map(|j| g[j].w_axis.truncate());
                    let skin = g[leg.foot] * rig.inverse_bind[leg.foot];
                    let cap = ankle
                        + skin.transform_vector3(Vec3::new(
                            if i == 0 { -0.018 } else { 0.018 },
                            -0.067,
                            0.247,
                        ));
                    assert!(normal.dot(cap) > -0.007, "cap in rock at {phase}: {cap}");
                    let shin = knee - ankle;
                    let angle = shin
                        .angle_between(skin.transform_vector3(Vec3::Z))
                        .to_degrees();
                    assert!(angle > 54., "climbing {climbing} at {phase}, ankle {angle}");
                    assert!(
                        hip.y > ankle.y && shin.y > 0.,
                        "climbing {climbing} at {phase}, hip {hip}, knee {knee}, ankle {ankle}"
                    );
                }
            }
        }
    }

    #[test]
    fn hips_yield_before_a_long_step_can_drag_the_loaded_toe() {
        let (_, rig) = rig();
        let ground = |_: f32, z: f32| 0.96 * z;
        let normal = Vec3::new(0., 1., -0.96).normalize();
        for i in 0..2 {
            let mut feet = Footholds::default();
            let mut anchors = [None; 2];
            let mut low = 0_f32;
            let mut last = 0.;
            for frame in -10..=60 {
                let t = frame as f32 * 0.01;
                let phase = (t + i as f32 * 0.5).rem_euclid(1.);
                let model = Mat4::from_translation(Vec3::new(0., 0.96, 1.) * (t * 1.06));
                let mut pose = rig.blend(target_weights(1., 42.), [phase; 4]);
                rig.foot_ik_with_lift(&mut pose, &ground, &|_, _| normal, 1., 0.08);
                let holds = [0.26, -0.26].map(|x| Vec3::new(x, 0.78, 0.72));
                rig.scramble(&mut pose, holds, 1., 0.);
                let step = ClimbStep {
                    phase,
                    weight: 1.,
                    focus: None,
                };
                let delta = rig.clear_slope_with_contacts(
                    &mut pose,
                    ground,
                    1.,
                    Some(step),
                    Some((&mut feet, model)),
                );
                let g = rig.globals(&pose);
                low = low.min(delta.y);
                if frame > 50 {
                    assert!(delta.y - last < 0.011, "hips spring up at {phase}");
                }
                last = delta.y;
                for (j, leg) in rig.legs.iter().enumerate() {
                    let ankle = g[leg.foot].w_axis.truncate();
                    let skin = g[leg.foot] * rig.inverse_bind[leg.foot];
                    let toe = model.transform_point3(
                        ankle + skin.transform_vector3(Vec3::new(0., -0.103, 0.235)),
                    );
                    let shin = (g[leg.calf].w_axis.truncate() - ankle).normalize();
                    let sole = skin.transform_vector3(Vec3::Z).normalize();
                    let angle = shin.angle_between(sole).to_degrees();
                    assert!(
                        (54.0..=135.0).contains(&angle),
                        "foot {j}, phase {phase}, ankle {angle}"
                    );
                    let gap = normal.dot(toe);
                    if j != i && (37..=44).contains(&frame) {
                        assert!(gap > 0.015, "search toe scrapes the slab: {gap}");
                    }
                    if (i == j && (0..=50).contains(&frame)) || (i != j && frame >= 48) {
                        let start = *anchors[j].get_or_insert(toe);
                        assert!(
                            gap.abs() < 0.005 && toe.distance(start) < 0.004,
                            "foot {j}, phase {phase}, gap {gap}, drift {}",
                            toe.distance(start)
                        );
                    }
                }
            }
            assert!((-0.14..-0.02).contains(&low), "vertical transfer {low}");
        }
    }

    #[test]
    fn climber_loads_each_boot_then_pushes_without_sliding_it() {
        let (_, rig) = rig();
        let ground = |_: f32, z: f32| 0.96 * z;
        for (i, leg) in rig.legs.iter().enumerate() {
            for t in [0., 0.12, 0.30] {
                let phase = i as f32 * 0.5 + t;
                let mut pose = rig.blend(target_weights(1., 42.), [phase; 4]);
                rig.foot_ik_with_lift(
                    &mut pose,
                    &ground,
                    &|_, _| Vec3::new(0., 1., -0.96),
                    1.,
                    0.08,
                );
                let holds = [0.26, -0.26].map(|x| Vec3::new(x, 0.78, 0.72));
                rig.scramble(&mut pose, holds, 1., 0.);
                let mut neutral = pose.clone();
                rig.clear_slope(&mut neutral, ground, 1.);
                let step = ClimbStep {
                    phase,
                    weight: 1.,
                    focus: Some((holds[1 - i], 1.)),
                };
                let delta = rig.clear_slope_with_step(&mut pose, ground, 1., Some(step));
                let at = |pose: &Pose, j: usize| rig.globals(pose)[j].w_axis.truncate();
                let ankle = at(&pose, leg.foot);
                assert!(
                    ankle.distance(at(&neutral, leg.foot)) < 0.002,
                    "{phase}: {ankle}"
                );
                if t == 0. {
                    assert_eq!(delta, Vec3::ZERO);
                    continue;
                }
                let gap = |p| (at(p, rig.pelvis).x - ankle.x).abs();
                assert!(gap(&pose) < gap(&neutral) * 0.2, "{phase}: {}", gap(&pose));
                if t < 0.2 {
                    assert!(delta.y < 0.001);
                } else {
                    let length = |p| at(p, leg.thigh).distance(ankle);
                    assert!(length(&pose) > length(&neutral) + 0.035);
                    assert!(at(&pose, leg.calf).z > (ankle.z + at(&pose, leg.thigh).z) * 0.5);
                }
            }
        }
    }

    #[test]
    fn steep_contacts_keep_the_skinned_body_outside_the_rock() {
        let (asset, rig) = rig();
        let mesh = &asset.meshes[0];
        for cross in [-0.55, 0., 0.55] {
            let ground = |x: f32, z: f32| cross * x + 0.96 * z;
            let n = Vec3::new(-cross, 1., -0.96).normalize();
            for frame in 0..32 {
                let phase = (frame % 16) as f32 / 16.;
                let mut pose = rig.sample(1, phase);
                rig.foot_ik(
                    &mut pose,
                    &|x, z| ground(x, z).clamp(-0.5, 0.5),
                    &|_, _| n,
                    1.,
                );
                let wrists = [-0.26, 0.26].map(|x| Vec3::new(-x, ground(-x, 0.72) + 0.085, 0.72));
                rig.scramble(&mut pose, wrists, 1., 0.);
                if frame < 16 && frame % 2 == 1 {
                    rig.downclimb(&mut pose, phase, 1., ground);
                }
                let step = (frame >= 16).then_some(ClimbStep {
                    phase,
                    weight: 1.,
                    focus: Some((wrists[usize::from(phase < 0.5)], 1.)),
                });
                rig.clear_slope_with_step(&mut pose, ground, 1., step);
                if cross == 0. {
                    let g = rig.globals(&pose);
                    for leg in rig.legs {
                        let [hip, knee, ankle] =
                            [leg.thigh, leg.calf, leg.foot].map(|j| g[j].w_axis.truncate());
                        let bend = knee - (hip + ankle) * 0.5;
                        assert!(bend.z > 0.025, "locked or reversed knee at {phase}: {bend}");
                        assert!(bend.x.abs() < 0.20, "splayed knee at {phase}: {bend}");
                    }
                }
                let skin = rig
                    .skin_matrices(&pose)
                    .iter()
                    .map(Mat4::from_cols_array)
                    .collect::<Vec<_>>();
                let mut closest = f32::INFINITY;
                for i in 0..mesh.positions.len() {
                    closest = closest.min(skinned_vertex(mesh, &skin, i).dot(n));
                }
                assert!(
                    closest > -0.035 && closest < 0.08,
                    "{cross} at {phase}: {closest}"
                );
            }
        }
    }

    #[test]
    fn hands_clear_the_rock_while_releasing_a_hold() {
        let (asset, rig) = rig();
        let mesh = &asset.meshes[0];
        let hands = ["hand_l", "hand_r"].map(|name| {
            let joint = rig.names.iter().position(|n| n == name).unwrap();
            mesh.joints
                .iter()
                .enumerate()
                .filter_map(|(i, joints)| (joints[0] as usize == joint).then_some(i))
                .collect::<Vec<_>>()
        });
        for cross in [-0.75, 0., 0.75] {
            let ground = |x: f32, z: f32| cross * x + 1.45 * z;
            let n = Vec3::new(-cross, 1., -1.45).normalize();
            let wrists = [0.26, -0.26].map(|x| Vec3::new(x, ground(x, 0.62) + 0.085, 0.62));
            for step in 0..=16 {
                let support = 1. - step as f32 / 16.;
                for frame in 0..8 {
                    let mut pose = rig.sample(1, frame as f32 / 8.);
                    rig.foot_ik(
                        &mut pose,
                        &|x, z| ground(x, z).clamp(-0.5, 0.5),
                        &|_, _| n,
                        1.,
                    );
                    rig.scramble(&mut pose, wrists, support, 0.);
                    for grips in [None, Some(wrists)] {
                        let mut pose = pose.clone();
                        rig.clear_slope_with_grips(&mut pose, ground, support, None, None, grips);
                        let skin = rig
                            .skin_matrices(&pose)
                            .iter()
                            .map(Mat4::from_cols_array)
                            .collect::<Vec<_>>();
                        for (side, vertices) in hands.iter().enumerate() {
                            let gap = vertices
                                .iter()
                                .map(|&i| skinned_vertex(mesh, &skin, i).dot(n))
                                .fold(f32::INFINITY, f32::min);
                            if grips.is_some() && cross == 0. && support == 1. {
                                assert!(gap < 0.025, "floating palm {side} at {frame}: {gap}");
                            }
                            assert!(
                                gap.is_finite() && gap >= 0.,
                                "hand {side}, cross {cross}, support {support}, frame {frame}: {gap}"
                            );
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn level_paths_keep_the_original_gait() {
        let (_, rig) = rig();
        let mut pose = rig.sample(1, 0.4);
        let before = rig.skin_matrices(&pose);
        rig.clear_slope(&mut pose, |_, _| 0., 0.);
        assert_eq!(before, rig.skin_matrices(&pose));
    }

    #[test]
    fn gust_braces_both_boots_and_moves_the_hips_back() {
        let (_, rig) = rig();
        let mut walk = rig.sample(1, 0.25);
        let boots = rig.ankles(&walk);
        rig.brace_wind(&mut walk, 1.);
        for (before, after) in boots.into_iter().zip(rig.ankles(&walk)) {
            assert!(before.distance(after) < 0.02);
        }
        for side in [-1., 1.] {
            let frame = |gust| {
                let mut pose = rig.sample(1, 0.25);
                rig.traverse(&mut pose, side, 0.25, gust, |_, _| 0.);
                rig.globals(&pose)
            };
            let normal = frame(0.);
            let low = frame(1.);
            assert!(low[rig.pelvis].w_axis.z < normal[rig.pelvis].w_axis.z - 0.1);
            assert!(low[rig.head].w_axis.y < normal[rig.head].w_axis.y - 0.1);
            for leg in rig.legs {
                assert!((low[leg.foot].w_axis.y - 0.115).abs() < 0.02);
            }
        }
    }

    #[test]
    fn ridge_balance_dips_and_counterbalances_each_planted_foot() {
        let (_, rig) = rig();
        let hands =
            ["hand_l", "hand_r"].map(|name| rig.names.iter().position(|n| n == name).unwrap());
        for (phase, side) in [(0.25, 1.), (0.75, -1.)] {
            let mut pose = rig.sample(1, phase * rig.clips[1].duration);
            let before = rig.globals(&pose);
            rig.ridge_balance(&mut pose, phase, 1., 0.);
            let after = rig.globals(&pose);
            let hips = after[rig.pelvis].w_axis - before[rig.pelvis].w_axis;
            assert!(hips.y < -0.07 && side * hips.x > 0.03);
            let [left, right] = hands.map(|i| after[i].w_axis);
            assert!(left.x - right.x > 1.);
            assert!((right.y - left.y) * side > 0.1);
        }
    }

    #[test]
    fn traverse_keeps_the_feet_apart_and_alternates_support() {
        let (_, rig) = rig();
        for turn in [-1., 1.] {
            for phase in [0., 0.25, 0.5, 0.75] {
                let mut pose = rig.sample(1, phase);
                rig.traverse(&mut pose, turn, phase, 0., |_, _| 0.);
                let g = rig.globals(&pose);
                assert!(g.iter().all(|m| m.is_finite()));
                let [left, right] = rig.ankles(&pose);
                assert!(left.x - right.x > 0.14);
                if phase == 0.25 {
                    assert!(right.y - left.y > 0.06);
                }
                if phase == 0.75 {
                    assert!(left.y - right.y > 0.06);
                }
                // Measure the reach from the moving shoulder, not the trail centre.
                for (i, name) in ["hand_l", "hand_r"].into_iter().enumerate() {
                    let hand = rig.names.iter().position(|n| n == name).unwrap();
                    let shoulder = g[rig.arms[i][0]].w_axis.x;
                    let side = if i == 0 { 1. } else { -1. };
                    assert!((g[hand].w_axis.x - shoulder) * side > 0.34);
                }
            }
        }
    }

    #[test]
    fn mantle_moves_one_knee_forward_and_keeps_both_grips() {
        let (_, rig) = rig();
        let mut pose = rig.sample(1, 0.35);
        let wrists = [Vec3::new(0.28, 0.31, 0.64), Vec3::new(-0.28, 0.31, 0.64)];
        let initial = pose.clone();
        rig.scramble(&mut pose, wrists, 1., 0.);
        let before = rig.globals(&pose);
        for i in 0..2 {
            let mut probe = initial.clone();
            rig.mantle(&mut probe, wrists, 1., i, 0.6, |_, z| z * 0.4);
            let g = rig.globals(&probe);
            assert!(g.iter().all(|m| m.is_finite()));
            let leg = rig.legs[i];
            assert!((g[leg.calf].w_axis.y - 0.277).abs() < 0.015);
            assert!(g[leg.calf].w_axis.z > g[leg.foot].w_axis.z);
            let foot = rig.legs[1 - i].foot;
            assert!(before[foot].w_axis.distance(g[foot].w_axis) < 0.035);
            for name in ["hand_l", "hand_r"] {
                let j = rig.names.iter().position(|n| n == name).unwrap();
                let target = wrists[usize::from(name == "hand_r")];
                assert!(target.distance(g[j].w_axis.truncate()) < 0.06);
            }
        }
    }

    #[test]
    fn descending_alternates_the_searching_boot_and_keeps_the_other_contacts() {
        let (_, rig) = rig();
        let mut pose = rig.sample(1, 0.35);
        rig.scramble(
            &mut pose,
            [Vec3::new(0.24, 0.67, 0.72), Vec3::new(-0.25, 0.76, 0.68)],
            1.,
            0.,
        );
        let before = rig.globals(&pose);
        for (i, phase) in [0.25, 0.75].into_iter().enumerate() {
            let mut probe = pose.clone();
            rig.downclimb(&mut probe, phase, 1., |_, z| 0.75 * z);
            let mut rappel = probe.clone();
            rig.rappel(&mut rappel, phase, 1.);
            assert_eq!(rig.ankles(&probe), rig.ankles(&rappel));
            let hanging = rig.globals(&rappel);
            assert!(hanging.iter().all(|m| m.is_finite()));
            let palm = |name| {
                hanging[rig.names.iter().position(|n| n == name).unwrap()]
                    .w_axis
                    .y
            };
            assert!(palm("hand_l") > palm("hand_r"));
            let g = rig.globals(&probe);
            assert!(g.iter().all(|m| m.is_finite()));
            assert_ne!(before[rig.head], g[rig.head]);
            assert_eq!(before[rig.legs[1 - i].foot], g[rig.legs[1 - i].foot]);
            assert!(rig.ankles(&probe)[i].z < -0.1);
            for name in ["hand_l", "hand_r"] {
                let j = rig.names.iter().position(|n| n == name).unwrap();
                assert_eq!(g[j], before[j]);
            }
        }
    }

    #[test]
    fn climbing_reaches_with_both_wrists_and_keeps_the_boot_contacts() {
        let (_, rig) = rig();
        let mut pose = rig.sample(1, 0.35);
        let feet = rig.ankles(&pose);
        let targets = [Vec3::new(0.24, 0.67, 0.72), Vec3::new(-0.25, 0.76, 0.68)];
        rig.scramble(&mut pose, targets, 1., 0.);
        let g = rig.globals(&pose);
        for (i, name) in ["hand_l", "hand_r"].iter().enumerate() {
            let j = rig.names.iter().position(|n| n == name).unwrap();
            let delta = g[j].w_axis.truncate().distance(targets[i]);
            assert!(delta < 0.13, "wrist {i}: {delta}");
            assert!(rig.ankles(&pose)[i].distance(feet[i]) < 0.015);
        }
    }

    #[test]
    fn spontaneous_gestures_keep_the_stride_and_return_to_the_walking_clip() {
        use gesture::{Gesture::*, Motion};
        let (_, rig) = rig();
        let walking = rig.sample(1, 0.35);
        let sample = |gesture, seconds| {
            let mut pose = walking.clone();
            Motion { gesture, seconds }.apply(&rig, &mut pose);
            assert_eq!(rig.ankles(&walking), rig.ankles(&pose));
            assert!(rig.globals(&pose).iter().all(|m| m.is_finite()));
            pose
        };
        for gesture in [Straps, Brow, Collar, Breath] {
            let mut loaded = walking.clone();
            Motion {
                gesture,
                seconds: 1.,
            }
            .apply_weighted(&rig, &mut loaded, 0.);
            assert_eq!(loaded, walking);
            assert_eq!(sample(gesture, 0.), walking);
            assert_eq!(sample(gesture, gesture.duration()), walking);
            assert_ne!(sample(gesture, 1.), walking);
        }

        let joint = |name| rig.names.iter().position(|n| n == name).unwrap();
        let wrist = |gesture, t, hand, anchor: usize| {
            let g = rig.globals(&sample(gesture, t));
            let skin = g[anchor] * rig.inverse_bind[anchor];
            skin.inverse()
                .transform_point3(g[joint(hand)].w_axis.truncate())
        };
        let back = joint("spine_03");
        for hand in ["hand_l", "hand_r"] {
            let grip = wrist(Straps, 1.25, hand, back);
            assert!((1.23..1.31).contains(&grip.y), "{grip:?}");
            let g = rig.globals(&sample(Straps, 1.25));
            let skin = g[joint(hand)] * rig.inverse_bind[joint(hand)];
            let side = grip.x.signum();
            let fingers = skin.transform_vector3(Vec3::X * side * 0.21);
            let palm = grip
                + (g[back] * rig.inverse_bind[back])
                    .inverse()
                    .transform_vector3(fingers);
            assert!(palm.x * side > 0.04 && palm.y > grip.y, "{palm:?}");
            let collar = wrist(Collar, 1.3, hand, back);
            assert!(collar.y > 1.44 && collar.x.abs() < 0.12, "{collar:?}");
        }
        let start = wrist(Brow, 0.65, "hand_r", rig.head);
        let end = wrist(Brow, 1.7, "hand_r", rig.head);
        assert!(start.x - end.x > 0.2 && start.y > 1.68 && end.y > 1.68);
        let flow = |seconds| {
            Motion {
                gesture: Breath,
                seconds,
            }
            .airflow()
        };
        for start in [0., 2.6] {
            assert!(flow(start + 0.5) > 0.9);
            assert!(flow(start + 1.8) < -0.9);
        }
    }

    #[test]
    fn a_glance_turns_only_the_neck_and_head() {
        let (_, rig) = rig();
        let walk = rig.sample(1, 0.35);
        let mut pose = walk.clone();
        rig.glance(&mut pose, 0., 0.);
        assert_eq!(pose, walk);
        rig.glance(&mut pose, -0.78, 0.41);
        let before = rig.globals(&walk);
        let after = rig.globals(&pose);
        for i in 0..rig.joint_count() {
            if i != rig.neck && i != rig.head {
                assert_eq!(before[i], after[i], "{}", rig.names[i]);
            }
        }
        let turn = after[rig.head] * before[rig.head].inverse();
        let forward = turn.transform_vector3(Vec3::Z);
        assert!(forward.x < -0.6 && forward.y > 0.39 && forward.z > 0.6);
    }

    #[test]
    fn greeting_lifts_only_the_near_hand_without_changing_the_stride() {
        let (_, rig) = rig();
        let walking = rig.sample(1, 0.35);
        let before = rig.globals(&walking);
        for side in [-1., 1.] {
            let mut pose = walking.clone();
            rig.greet(&mut pose, side, 0., 0., true);
            assert_eq!(pose, walking);
            rig.greet(&mut pose, side, 1., 1., true);
            let after = rig.globals(&pose);
            assert_eq!(rig.ankles(&walking), rig.ankles(&pose));
            assert_ne!(before[rig.head], after[rig.head]);
            for (name, left) in [("hand_l", true), ("hand_r", false)] {
                let i = rig.names.iter().position(|n| n == name).unwrap();
                if left == (side > 0.) {
                    assert!(after[i].w_axis.y > after[rig.neck].w_axis.y);
                } else {
                    assert_eq!(before[i], after[i]);
                }
            }
        }
    }

    #[test]
    fn swimming_keeps_the_head_above_the_lake_and_blends_back_to_land() {
        let (_, rig) = rig();
        let mut swim = Swim::default();
        for v in [0., 0.85, 1.25, 0.] {
            for _ in 0..90 {
                swim.update(true, v, 1. / 30.);
                let mut pose = rig.rest.clone();
                rig.swim_pose(&mut pose, swim);
                let g = rig.globals(&pose);
                assert!(g.iter().all(|m| m.is_finite()));
                if swim.blend >= 1. {
                    let head = g[rig.head].w_axis.y;
                    assert!(head > 0.02 && head < 0.6, "head {head} {swim:?}");
                    assert!(rig.ankles(&pose).iter().all(|p| p.y < 0.1));
                }
            }
        }
        for _ in 0..20 {
            swim.update(false, 2., 1. / 30.);
        }
        assert_eq!(swim.blend, 0.);
    }

    #[test]
    fn asset_fits_the_budget() {
        let (glb, rig) = rig();
        assert!(RUNNER.len() < 1_500_000, "{} bytes", RUNNER.len());
        assert!(rig.joint_count() <= 48, "{}", rig.joint_count());
        assert_eq!(rig.joint_count(), 25);
        let lod0 = glb.meshes.iter().find(|m| m.name == "Mannequin").unwrap();
        let lod1 = glb
            .meshes
            .iter()
            .find(|m| m.name == "Mannequin_LOD1")
            .unwrap();
        assert!(
            lod0.triangles() <= 8_000 && lod0.triangles() >= 6_000,
            "{}",
            lod0.triangles()
        );
        assert!(lod1.triangles() <= 2_600, "{}", lod1.triangles());
        assert_eq!(rig.clips.len(), 4);
        for name in CLIP_NAMES {
            assert!(glb.clips.iter().any(|c| c.name == name), "{name}");
        }
        // Four influences, normalised.
        for w in &lod0.weights {
            assert!((w.iter().sum::<f32>() - 1.0).abs() < 1e-3);
        }
        let walk = &rig.clips[1];
        assert!(
            walk.speed_mps > 0.5 && walk.speed_mps < 1.5,
            "{}",
            walk.speed_mps
        );
        let jog = &rig.clips[3];
        assert!(
            jog.speed_mps > 2.6 && jog.speed_mps < 5.0,
            "{}",
            jog.speed_mps
        );
    }

    #[test]
    fn rest_pose_is_the_bind_pose() {
        let (_, rig) = rig();
        for m in rig.skin_matrices(&rig.rest) {
            let m = Mat4::from_cols_array(&m);
            assert!(m.abs_diff_eq(Mat4::IDENTITY, 1e-3), "{m:?}");
        }
    }

    #[test]
    fn adventure_steps_alternate_on_steep_ground_even_below_the_gps_cutoff() {
        use super::super::anim::{adventure_stride, cadence_factor};
        let (_, rig) = rig();
        let slope = 0.48_f64.atan().to_degrees();
        assert_eq!(adventure_stride(0., slope).0, AnimWeights::IDLE);
        assert_eq!(adventure_stride(3., 0.).0.run, 1.);
        for speed in [0.03, 0.15, 0.9 / 3.6] {
            let (weights, tempo) = adventure_stride(speed, slope);
            assert_eq!(weights.climb, 1.);
            let mut phases = [0.; 4];
            let mut clearance = [0_f32; 2];
            for _ in 0..180 {
                rig.advance_phases(
                    &mut phases,
                    weights,
                    speed,
                    1. / 60.,
                    cadence_factor(crate::aventure::SPEED) * tempo,
                );
                let mut pose = rig.blend(weights, phases);
                rig.foot_ik_with_lift(
                    &mut pose,
                    &|_, z| 0.48 * z,
                    &|_, _| Vec3::new(0., 1., -0.48),
                    1.,
                    weights.climb_lift(tempo),
                );
                let feet = rig.ankles(&pose).map(|p| p.y - 0.48 * p.z);
                for i in 0..2 {
                    clearance[i] = clearance[i].max(feet[i] - feet[1 - i]);
                }
            }
            assert!(
                clearance.iter().all(|h| *h > 0.08),
                "{speed}: {clearance:?}"
            );
        }
    }

    #[test]
    fn walking_stops_with_both_soles_on_the_cross_slope() {
        let (_, rig) = rig();
        for cross in [-0.8, 0., 0.8] {
            let ground = |x: f32, _: f32| cross * x;
            let mut walk = WalkContacts::default();
            let mut resting = [None; 2];
            for frame in 0..60 {
                let t = frame as f32 / 60.;
                let mut pose = rig.blend(AnimWeights::IDLE, [t; 4]);
                walk.fit_transition(
                    &rig,
                    &mut pose,
                    WalkFrame {
                        model: Mat4::IDENTITY,
                        dt: 1. / 60.,
                        phase: t,
                        stride: 0.94,
                    },
                    (1. - 4. * t).max(0.),
                    ground,
                );
                if frame < 24 {
                    continue;
                }
                let skin = rig.skin_matrices(&pose);
                let ankles = rig.ankles(&pose);
                for (i, leg) in rig.legs.iter().enumerate() {
                    let tilt = Mat4::from_cols_array(&skin[leg.foot]);
                    assert!(tilt.x_axis.y.abs() < 0.22);
                    let edge = walking::TOE + Vec3::X * (0.05 * cross.signum());
                    let toe = ankles[i] + tilt.transform_vector3(edge);
                    assert!(toe.distance(*resting[i].get_or_insert(toe)) < 0.0001);
                    assert!((toe.y - ground(toe.x, toe.z)).abs() < 0.005);
                    assert!(ankles[i].y - ground(ankles[i].x, ankles[i].z) < 0.205);
                }
            }
        }
    }

    #[test]
    fn walking_leans_into_bends_without_steering_the_feet_or_the_head() {
        let (_, rig) = rig();
        let base = rig.blend(target_weights(1., 0.), [0.25; 4]);
        let mut straight = WalkMomentum::default();
        straight.advance(0., 1., 1.);
        let sample = |momentum: &WalkMomentum| {
            let mut pose = base.clone();
            rig.walk_swing_with_momentum(&mut pose, 0.25, 0., 1., false, momentum);
            assert_eq!(rig.ankles(&pose), rig.ankles(&base));
            rig.globals(&pose)
        };
        let level = sample(&straight);
        for side in [-1., 1.] {
            let mut results = Vec::new();
            for fps in [30, 60, 120] {
                let mut m = WalkMomentum::default();
                let mut heading = 0.;
                for i in 0..=fps {
                    // Cross north in both directions.
                    heading = (side * (30. - 80. * i as f64 / fps as f64)).rem_euclid(360.);
                    m.advance(heading, 1., 1. / fps as f32);
                }
                let bend = sample(&m);
                let lean = bend[rig.neck].w_axis.x - level[rig.neck].w_axis.x;
                assert!(lean * side as f32 > 0.018);
                assert!(bend[rig.head]
                    .z_axis
                    .abs_diff_eq(level[rig.head].z_axis, 0.00001));
                results.push(lean);
                m.advance(heading + 180., 1., 1. / fps as f32);
                assert_eq!(sample(&m), level);
            }
            assert!(results
                .iter()
                .all(|lean| (lean - results[0]).abs() < 0.0001));
        }
    }

    #[test]
    fn walking_starts_forward_and_brakes_before_coming_to_rest() {
        let (_, rig) = rig();
        let base = rig.blend(target_weights(1., 0.), [0.25; 4]);
        let impact = |m: &WalkMomentum, weight| {
            let mut pose = base.clone();
            rig.walk_swing_with_momentum(&mut pose, 0.25, 0., weight, false, m);
            rig.globals(&pose)[rig.neck].w_axis.z
        };
        let mut m = WalkMomentum::default();
        m.advance(0., 0.5, 1. / 60.);
        let launch = impact(&m, 0.5);
        m.advance(0., 0.5, 1.);
        let neutral = impact(&m, 0.5);
        m.advance(0., 1., 1.);
        m.advance(0., 0.5, 1. / 60.);
        assert!(launch > neutral + 0.01);
        assert!(impact(&m, 0.5) < neutral - 0.01);
        m.advance(0., 0., 1. / 60.);
        assert_eq!(impact(&m, 0.), rig.globals(&base)[rig.neck].w_axis.z);
    }

    #[test]
    fn walking_shoulders_lead_the_free_hands_and_preserve_gaze_and_footing() {
        let (_, rig) = rig();
        let hand =
            ["hand_l", "hand_r"].map(|name| rig.names.iter().position(|n| n == name).unwrap());
        for slope in [-25., 0., 25.] {
            let weights = target_weights(1., slope);
            for frame in 0..60 {
                let t = frame as f32 / 60.;
                let mut pose = rig.blend(weights, [t; 4]);
                let base = pose.clone();
                let before = rig.globals(&pose);
                rig.walk_swing(&mut pose, t, slope as f32, 0., false);
                assert_eq!(pose, base);
                rig.walk_swing(&mut pose, t, slope as f32, 1., true);
                for [upper, lower] in rig.arms {
                    assert_eq!(pose.r[upper], base.r[upper]);
                    assert_eq!(pose.r[lower], base.r[lower]);
                }
                pose = base.clone();
                rig.walk_swing(&mut pose, t, slope as f32, 1., false);
                let after = rig.globals(&pose);
                assert_eq!(rig.ankles(&pose), rig.ankles(&base));
                assert!(after[rig.head]
                    .z_axis
                    .abs_diff_eq(before[rig.head].z_axis, 0.00001));
                for (i, &wrist) in hand.iter().enumerate() {
                    let side = if i == 0 { 1. } else { -1. };
                    let at = after[wrist].w_axis;
                    assert!(at.x * side > 0.18);
                    if slope < 0. {
                        assert!((at.x - before[wrist].w_axis.x) * side > 0.035);
                    }
                    if frame == 15 || frame == 45 {
                        let sign = if frame == 15 { side } else { -side };
                        let shoulder = rig.arms[i][0];
                        let lead = after[shoulder].w_axis.z - before[shoulder].w_axis.z;
                        assert!(lead * sign > 0.004);
                        let lag = at.z
                            - after[shoulder].w_axis.z
                            - (before[wrist].w_axis.z - before[shoulder].w_axis.z);
                        if slope == 0. {
                            assert!(lag * sign < -0.012);
                        }
                    }
                    if frame == i * 30 {
                        assert!(after[hand[1 - i]].w_axis.z > at.z + 0.2);
                        if slope > 0. {
                            let other = hand[1 - i];
                            assert!(after[other].w_axis.z > before[other].w_axis.z + 0.04);
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn walking_rolls_from_heel_to_toe_without_sliding_or_locking_the_knee() {
        use super::super::anim::descent_posture;
        let (asset, rig) = rig();
        let mesh = &asset.meshes[0];
        let shoes = mesh
            .joints
            .iter()
            .enumerate()
            .filter_map(|(i, j)| {
                let name = &rig.names[j[0] as usize];
                (name.starts_with("foot_") || name.starts_with("ball_")).then_some(i)
            })
            .collect::<Vec<_>>();
        assert!(!shoes.is_empty());
        for (slope, cross) in [(0_f64, 0_f32), (25., 0.), (-25., 0.), (0., 25.), (0., -25.)] {
            // One metre of visible travel per second on the real Aventure clock.
            let speed = 1. / crate::aventure::SPEED;
            let (pace, stride) = WalkFrame::pace(&rig, speed, slope, crate::aventure::SPEED);
            let weights = target_weights(speed, slope);
            let ground =
                |x: f32, z: f32| cross.to_radians().tan() * x + slope.to_radians().tan() as f32 * z;
            let (drop, lean) = descent_posture(slope, true);
            for fps in [30, 60, 120] {
                let mut walk = WalkContacts::default();
                let mut phases = [0.; 4];
                let mut contact = [None; 2];
                let mut last = [None; 2];
                let dt = 1. / fps as f32;
                for frame in 0..2 * fps {
                    let z = frame as f32 * dt;
                    let model = Mat4::from_translation(Vec3::new(0., ground(0., z), z));
                    let phase = phases[1];
                    let mut pose = rig.blend(weights, phases);
                    rig.advance_phases(&mut phases, weights, speed, dt.into(), pace);
                    rig.apply_posture(&mut pose, drop as f32, lean as f32);
                    rig.slope_stride(&mut pose, phase, slope as f32, weights, 1., true);
                    walk.fit(
                        &rig,
                        &mut pose,
                        WalkFrame {
                            model,
                            phase,
                            dt,
                            stride,
                        },
                        ground,
                    );
                    let g = rig.globals(&pose);
                    let skin = rig
                        .skin_matrices(&pose)
                        .iter()
                        .map(Mat4::from_cols_array)
                        .collect::<Vec<_>>();
                    let gap = shoes
                        .iter()
                        .map(|&i| {
                            let p = skinned_vertex(mesh, &skin, i);
                            p.y - ground(p.x, p.z)
                        })
                        .fold(f32::INFINITY, f32::min);
                    assert!(
                        (-0.005..0.025).contains(&gap),
                        "sole {gap} at {slope}/{cross}, {phase}"
                    );
                    for (i, leg) in rig.legs.iter().enumerate() {
                        let t = (phase + 0.5 * i as f32).fract();
                        let [hip, knee, ankle] =
                            [leg.thigh, leg.calf, leg.foot].map(|j| g[j].w_axis.truncate());
                        let tilt = skin[leg.foot];
                        let flex = (knee - ankle)
                            .angle_between(tilt.transform_vector3(Vec3::Z))
                            .to_degrees();
                        let bend = (hip - knee).angle_between(ankle - knee).to_degrees();
                        assert!(
                            (60.0..120.).contains(&flex),
                            "ankle {flex} at {slope}/{cross}, {t}"
                        );
                        assert!(
                            (72.0..163.).contains(&bend),
                            "knee {bend} at {slope}/{cross}, {t}"
                        );
                        let bank = tilt.transform_vector3(Vec3::X).y.abs();
                        assert!(bank < 0.212 && (!(0.71..0.77).contains(&t) || bank < 0.05));
                        if let Some(old) = last[i].replace(knee) {
                            assert!(
                                knee.distance(old) < dt * 3.8,
                                "knee jump at {slope}/{cross}, {t}"
                            );
                        }
                        let pivot = if (0.22..0.49).contains(&t) {
                            Some(walking::TOE)
                        } else if slope == 0. && cross == 0. && t < 0.12 {
                            Some(walking::HEEL)
                        } else {
                            None
                        };
                        if let Some(point) = pivot {
                            let planted =
                                model.transform_point3(ankle + tilt.transform_vector3(point));
                            let fixed = contact[i].get_or_insert(planted);
                            assert!(
                                planted.distance(*fixed) < 0.002,
                                "drift at {slope}/{cross}, {t}: {}",
                                planted.distance(*fixed)
                            );
                        } else {
                            contact[i] = None;
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn walking_down_a_steep_ledge_keeps_the_trailing_knee_forward() {
        let (_, rig) = rig();
        let (drop, lean) = super::super::anim::descent_posture(-25., true);
        for side in [-1., 1.] {
            let mut walk = WalkContacts::default();
            for frame in 0..72 {
                let t = frame as f32 / 60.;
                let phase = (1.75 * t).fract();
                let mut pose = rig.blend(target_weights(1.3, -25.), [phase; 4]);
                rig.apply_posture(&mut pose, drop as f32, lean as f32);
                walk.fit(
                    &rig,
                    &mut pose,
                    WalkFrame {
                        model: Mat4::from_translation(Vec3::new(0., -4.4 * t, 4. * t)),
                        phase,
                        dt: 1. / 60.,
                        stride: 1.22,
                    },
                    |x, z| (0.25 * side * x - 1.1 * z).clamp(-0.5, 0.5),
                );
                let g = rig.globals(&pose);
                for leg in rig.legs {
                    let [hip, knee, ankle] =
                        [leg.thigh, leg.calf, leg.foot].map(|j| g[j].w_axis.truncate());
                    let angle = (hip - knee).angle_between(ankle - knee).to_degrees();
                    assert!(angle > 34., "knee {angle} at {phase}");
                    assert!(knee.z > hip.z.min(ankle.z) - 0.01);
                }
            }
        }
    }

    #[test]
    fn walking_shortens_the_landing_on_a_local_ledge() {
        let (_, rig) = rig();
        let mut walk = WalkContacts::default();
        let mut last = None;
        // The large-scale trail slope is 25 degrees, but the next shoe
        // lands on a much steeper patch of the displayed terrain.
        for frame in 0..96 {
            let z = frame as f32 / 60.;
            let phase = (z / 0.94).fract();
            let model = Mat4::from_translation(Vec3::new(0., z, z));
            let mut pose = rig.blend(target_weights(1., 25.), [phase; 4]);
            walk.fit(
                &rig,
                &mut pose,
                WalkFrame {
                    model,
                    phase,
                    dt: 1. / 60.,
                    stride: 0.94,
                },
                |x, z| (z + 0.25 * x).clamp(-0.5, 0.5),
            );
            let g = rig.globals(&pose);
            let leg = rig.legs[0];
            let [hip, knee, ankle] =
                [leg.thigh, leg.calf, leg.foot].map(|j| g[j].w_axis.truncate());
            let angle = (hip - knee).angle_between(ankle - knee).to_degrees();
            assert!(angle > 50., "knee {angle} at {phase}");
            if let Some(old) = last.replace(ankle) {
                assert!(ankle.distance(old) < 0.085, "ankle jump at {phase}");
            }
            if phase < 0.015 {
                assert!(ankle.z < 0.15, "overreach {ankle:?}");
            }
        }
    }

    #[test]
    fn walking_releases_old_contacts_on_a_jump_or_turn() {
        let (_, rig) = rig();
        for model in [
            Mat4::from_translation(Vec3::X * 100.),
            Mat4::from_rotation_y(1.6),
        ] {
            let mut walk = WalkContacts::default();
            let solve = |walk: &mut WalkContacts, model, phase| {
                let mut pose = rig.sample(1, phase);
                walk.fit(
                    &rig,
                    &mut pose,
                    WalkFrame {
                        model,
                        phase,
                        dt: 0.016,
                        stride: 1.,
                    },
                    |x, z| 0.32 * x - 0.28 * z,
                );
                pose
            };
            solve(&mut walk, Mat4::IDENTITY, 0.2);
            let fresh = solve(&mut WalkContacts::default(), model, 0.21);
            assert_eq!(solve(&mut walk, model, 0.21), fresh);
        }
    }

    #[test]
    fn mirrored_steps_share_one_cycle() {
        let (_, rig) = rig();
        for (speed, slope) in [(1.4, 0.), (1.2, 28.), (2.4, 15.), (3.7, 0.)] {
            let w = target_weights(speed, slope);
            let mut phases = [0.; 4];
            for _ in 0..96 {
                rig.advance_phases(&mut phases, w, speed, 1. / 60., 1.);
                assert_eq!(phases[1], phases[3]);
                let a = rig.globals(&rig.blend(w, phases));
                let b = rig.globals(&rig.blend(w, phases.map(|p| p + 0.5)));
                for (j, &k) in rig.mirror.iter().enumerate() {
                    let error = a[j]
                        .w_axis
                        .truncate()
                        .distance(b[k].w_axis.truncate() * Vec3::new(-1., 1., 1.));
                    assert!(error < 0.001, "{}: {error}", rig.names[j]);
                }
            }
        }
    }

    #[test]
    fn clips_stand_on_the_ground_facing_z() {
        let (glb, rig) = rig();
        let head = rig.names.iter().position(|n| n == "Head").unwrap();
        for c in 0..4 {
            for k in 0..8 {
                let pose = rig.sample(c, rig.clips[c].duration * k as f32 / 8.0);
                let g = rig.globals(&pose);
                let ankles = rig.ankles(&pose);
                let low = ankles[0].y.min(ankles[1].y);
                // A jog has a flight phase: both feet up a moment.
                assert!(low > -0.05 && low < 0.3, "{} {low}", rig.clips[c].name);
                let h = g[head].w_axis.y;
                assert!(h > 1.3 && h < 1.75, "{} {h}", rig.clips[c].name);
            }
        }
        // Toes ahead of the heels: the model faces +Z.
        let mesh = &glb.meshes[0];
        let zmax = mesh.positions.iter().map(|p| p[2]).fold(f32::MIN, f32::max);
        assert!(zmax > 0.15);
        // The climb leans the torso forward compared with the walk.
        let neck = rig.names.iter().position(|n| n == "neck_01").unwrap();
        let walk = rig.globals(&rig.sample(1, 0.0))[neck].w_axis.z;
        let climb = rig.globals(&rig.sample(2, 0.0))[neck].w_axis.z;
        assert!(climb > walk + 0.1, "{walk} {climb}");
    }

    #[test]
    fn blending_and_posture() {
        let (_, rig) = rig();
        let w = target_weights(2.4, 0.0);
        let pose = rig.blend(w, [0.0, 0.3, 0.3, 0.3]);
        assert!(pose.r.iter().all(|q| (q.length() - 1.0).abs() < 1e-4));
        let idle = rig.blend(AnimWeights::IDLE, [0.0; 4]);
        assert_eq!(idle, rig.sample(0, 0.0));
        let mut low = idle.clone();
        rig.apply_posture(&mut low, -0.03, 6.0);
        let pelvis = rig.names.iter().position(|n| n == "pelvis").unwrap();
        let dy = rig.globals(&low)[pelvis].w_axis.y - rig.globals(&idle)[pelvis].w_axis.y;
        assert!((dy + 0.03).abs() < 1e-4, "{dy}");
    }

    #[test]
    fn ford_keeps_the_free_boot_and_bounds_the_detour_around_a_stone() {
        let (_, rig) = rig();
        let mut pose = rig.sample(0, 0.);
        let before = rig.ankles(&pose);
        rig.ford(
            &mut pose,
            1.,
            |p| if p.x > 0. { Vec3::X } else { Vec3::ZERO },
        );
        let after = rig.ankles(&pose);
        assert!((0.08..0.17).contains(&(after[0].x - before[0].x)));
        assert!(after[1].distance(before[1]) < 0.03);
        assert!(rig.globals(&pose).iter().all(|m| m.is_finite()));
    }

    #[test]
    fn hiking_pole_grips_follow_the_shaft_without_changing_the_stride() {
        let (_, rig) = rig();
        let walking = rig.sample(1, 0.28);
        let tips = [Vec3::new(0.44, 0.08, -0.5), Vec3::new(-0.4, -0.13, 0.32)];
        let wrists = |fatigue| {
            let mut pose = walking.clone();
            rig.plant_poles(&mut pose, tips, 1.15, -14., fatigue);
            assert_eq!(rig.ankles(&pose), rig.ankles(&walking));
            let g = rig.globals(&pose);
            let mut forward = 0.;
            for (i, name) in ["hand_l", "hand_r"].into_iter().enumerate() {
                let j = rig.names.iter().position(|n| n == name).unwrap();
                let wrist = g[j].w_axis.truncate();
                let thumb = (g[j] * rig.inverse_bind[j]).transform_vector3(Vec3::Z);
                assert!(thumb.dot((wrist - tips[i]).normalize()) > 0.97);
                forward += wrist.z;
            }
            forward
        };
        assert!(wrists(0.) > wrists(1.));
    }

    #[test]
    fn ice_recovery_slides_only_the_planted_foot_then_releases_both_arms() {
        let (_, rig) = rig();
        for foot in 0..2 {
            let mut balance = gesture::IceBalance::default();
            let walk = rig.sample(1, if foot == 0 { 0.14 } else { 0.64 });
            let sample = |balance: &gesture::IceBalance| {
                let mut pose = walk.clone();
                balance.apply(&rig, &mut pose);
                assert!(rig.globals(&pose).iter().all(|m| m.is_finite()));
                pose
            };
            for i in [foot, 1 - foot, foot] {
                balance.advance(0.1, Some(i), true, false);
            }
            assert!(balance.recovering());
            assert_eq!(sample(&balance), walk);
            balance.advance(0.15, None, true, false);
            let before = rig.ankles(&walk);
            let after = rig.ankles(&sample(&balance));
            assert!((after[foot].x - before[foot].x).abs() > 0.11);
            assert!(after[1 - foot].distance(before[1 - foot]) < 0.03);
            balance.advance(0.13, None, true, false);
            let g = rig.globals(&sample(&balance));
            for name in ["hand_l", "hand_r"] {
                let hand = rig.names.iter().position(|s| s == name).unwrap();
                assert!(g[hand].w_axis.x.abs() > 0.46);
            }
            for i in 0..12 {
                balance.advance(0.1, Some(i % 2), true, false);
            }
            assert!(!balance.recovering());
            assert_eq!(sample(&balance), walk);
        }
    }

    #[test]
    fn crampons_widen_the_stance_and_dry_contacts_do_not_accumulate() {
        let (_, rig) = rig();
        let mut balance = gesture::IceBalance::default();
        for i in 0..60 {
            balance.advance(0.1, Some(i % 2), i % 3 != 0, false);
            assert!(!balance.recovering());
        }
        let idle = rig.sample(0, 0.);
        let mut pose = idle.clone();
        balance.apply(&rig, &mut pose);
        assert_eq!(idle, pose);
        for i in 0..120 {
            balance.advance(0.1, Some(i % 2), true, true);
            assert!(!balance.recovering());
        }
        balance.apply(&rig, &mut pose);
        let width = |p| {
            let [l, r] = rig.ankles(p);
            l.x - r.x
        };
        assert!(width(&pose) > width(&idle) + 0.05);
    }

    #[test]
    fn foot_ik_reaches_the_ground() {
        let (_, rig) = rig();
        let idle = rig.sample(0, 0.0);
        let before = rig.ankles(&idle);
        // Ground 10 cm higher under the left foot (+X), 5 cm lower under the right.
        let ground = |x: f32, _z: f32| if x > 0.0 { 0.10 } else { -0.05 };
        let normal = |_x: f32, _z: f32| Vec3::Y;
        let mut pose = idle.clone();
        rig.foot_ik(&mut pose, &ground, &normal, 1.0);
        let after = rig.ankles(&pose);
        assert!(
            (after[0].y - (before[0].y + 0.10)).abs() < 0.03,
            "{before:?} {after:?}"
        );
        assert!(
            (after[1].y - (before[1].y - 0.05)).abs() < 0.03,
            "{before:?} {after:?}"
        );
        // Off: unchanged.
        let mut same = idle.clone();
        rig.foot_ik(&mut same, &ground, &normal, 0.0);
        assert_eq!(same, idle);
        // A tilted normal is followed up to 30°.
        let steep = |_x: f32, _z: f32| Vec3::new(0.0, 1.0, -1.0).normalize();
        let mut tilted = idle.clone();
        rig.foot_ik(&mut tilted, &|_, _| 0.0, &steep, 1.0);
        assert!(tilted.r.iter().all(|q| q.is_finite()));
    }

    #[test]
    fn the_trail_outfit_is_baked_in_the_vertex_colours() {
        // US-23: tools/build_runner_glb.mjs writes COLOR_0 (linear RGB, u8)
        // with the tee-shirt mask in the alpha, and a cap skinned to Head.
        let (glb, rig) = rig();
        let head = rig.names.iter().position(|n| n == "Head").unwrap();
        let linear = |hex: u32| {
            let channel = |shift: u32| {
                let c = ((hex >> shift) & 0xFF) as f32 / 255.0;
                let l = if c <= 0.04045 {
                    c / 12.92
                } else {
                    ((c + 0.055) / 1.055).powf(2.4)
                };
                (l * 255.0).round() / 255.0
            };
            [channel(16), channel(8), channel(0)]
        };
        let same = |c: [f32; 4], rgb: [f32; 3]| (0..3).all(|k| (c[k] - rgb[k]).abs() < 1e-3);
        let (skin, shorts, shoe, sole, cap) = (
            linear(0xC99A7A),
            linear(0x2B3440),
            linear(0xE6E9EE),
            linear(0x22C7E0),
            linear(0x1E2630),
        );
        for mesh in &glb.meshes {
            assert_eq!(mesh.colors.len(), mesh.positions.len(), "{}", mesh.name);
            let count = |rgb: [f32; 3]| {
                mesh.colors
                    .iter()
                    .filter(|c| c[3] == 0.0 && same(**c, rgb))
                    .count()
            };
            let tee = mesh.colors.iter().filter(|c| c[3] == 1.0).count();
            assert!(tee * 10 > mesh.colors.len(), "{}: tee {tee}", mesh.name);
            assert!(mesh.colors.iter().all(|c| c[3] == 0.0 || c[3] == 1.0));
            for (name, rgb) in [
                ("skin", skin),
                ("shorts", shorts),
                ("shoe", shoe),
                ("sole", sole),
            ] {
                assert!(count(rgb) > 10, "{}: {name}", mesh.name);
            }
            // The cap: rigidly on the head, above the skull.
            let top_of_body = mesh
                .positions
                .iter()
                .zip(&mesh.colors)
                .filter(|(_, c)| !same(**c, cap))
                .map(|(p, _)| p[1])
                .fold(0.0f32, f32::max);
            let caps: Vec<usize> = (0..mesh.positions.len())
                .filter(|&i| same(mesh.colors[i], cap))
                .collect();
            assert!(caps.len() >= 30, "{}: cap {}", mesh.name, caps.len());
            for &i in &caps {
                assert_eq!(usize::from(mesh.joints[i][0]), head, "{}", mesh.name);
                assert_eq!(mesh.weights[i], [1.0, 0.0, 0.0, 0.0]);
            }
            let cap_top = caps
                .iter()
                .map(|&i| mesh.positions[i][1])
                .fold(0.0f32, f32::max);
            assert!(
                cap_top > top_of_body,
                "{}: {cap_top} {top_of_body}",
                mesh.name
            );
            // Shoes low, shorts around the hips.
            for (i, c) in mesh.colors.iter().enumerate() {
                let y = mesh.positions[i][1];
                if c[3] == 0.0 && (same(*c, shoe) || same(*c, sole)) {
                    assert!(y < 0.25, "{} shoe at {y}", mesh.name);
                }
                if c[3] == 0.0 && same(*c, shorts) {
                    assert!(y > 0.6 && y < 1.15, "{} shorts at {y}", mesh.name);
                }
            }
        }
    }
}
