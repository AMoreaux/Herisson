//! Contact at the toe of the boot when scrambling up or down.
use super::RockStep;
use crate::vegetation::smoothstep;
use glam::{Mat4, Quat, Vec3};

pub(super) const TOE: Vec3 = Vec3::new(0., -0.103, 0.235);

#[derive(Default)]
pub struct Footholds {
    // Rock coordinates survive the translation of the runner between frames.
    anchors: [Option<Vec3>; 2],
    last_phase: Option<f32>,
    drop: f32,
}

#[derive(Clone, Copy)]
pub(super) struct Boot {
    pub ankle: Vec3,
    pub tilt: Quat,
    pub lock: f32,
    pub lift: f32,
    pub pitch: f32,
    pub knee_spread: f32,
}

impl Boot {
    /// Share a long reach between the heel and hips, keeping the toe fixed.
    pub(super) fn hip_drop(&mut self, hip: Vec3, reach: f32) -> f32 {
        if self.lock == 0. {
            return 0.;
        }
        let excess = |ankle: Vec3| {
            let d = hip - ankle;
            d.y - (reach * reach - d.x * d.x - d.z * d.z).max(0.).sqrt()
        };
        let roll = 0.32 * smoothstep(0.02, 0.20, excess(self.ankle)) * self.lock;
        let tilt = self.tilt * Quat::from_rotation_x(roll);
        self.ankle += self.tilt * TOE - tilt * TOE;
        self.tilt = tilt;
        let gap = excess(self.ankle);
        (gap + 0.014).max(0.) * smoothstep(-0.04, 0., gap) * self.lock
    }
}

pub(super) fn sole_tilt(slope: Vec3) -> Quat {
    let normal = (Vec3::Y - slope.clamp_length_max(1.6)).normalize();
    Quat::from_rotation_arc(Vec3::Y, normal)
}

// Reserve room for the lifted sole and bent knee. Move the search
// downhill along the slab instead of clamping the height in mid-rock.
pub(super) fn lower_step(mut toe: Vec3, ground: &impl Fn(f32, f32) -> f32) -> Vec3 {
    for _ in 0..3 {
        let y = ground(toe.x, toe.z);
        if y <= 0.34 {
            break;
        }
        let rise = (y - ground(toe.x, toe.z - 0.1)) * 10.;
        toe.z -= ((y - 0.34) / rise.max(0.7)).min(0.13);
    }
    toe
}

// Prefer a shallow patch wide enough for the toe, with a lip below it.
// On an unbroken slab the distance penalty keeps the original line.
fn ledge(p: Vec3, ground: &impl Fn(f32, f32) -> f32) -> Vec3 {
    let mut best = f32::INFINITY;
    let mut hold = p;
    for dx in [0., -0.045, 0.045] {
        for dz in [0., 0.05, -0.05] {
            let (x, z) = (p.x + dx, p.z + dz);
            let y = ground(x, z);
            let across = (ground(x - 0.035, z) - ground(x + 0.035, z)).abs();
            let rise = (ground(x, z + 0.04) - y).abs();
            let lip = (y - ground(x, z - 0.05)).clamp(0., 0.08);
            let cost = across + rise - lip + 0.4 * dx.hypot(dz);
            if cost < best {
                best = cost;
                hold = Vec3::new(x, y, z);
            }
        }
    }
    hold
}

impl Footholds {
    // Keep the rise gradual as the trailing foot unloads, even at low fps.
    pub(super) fn settle(&mut self, required: f32, weight: f32) -> f32 {
        self.drop = self.drop.max(required).min(0.13 * weight);
        self.drop
    }

    pub(super) fn place(
        &mut self,
        step: RockStep,
        model: Mat4,
        ankles: [Vec3; 2],
        ground: &impl Fn(f32, f32) -> f32,
        gradient: impl Fn(Vec3, f32) -> Vec3,
    ) -> [Boot; 2] {
        let inverse = model.inverse();
        let phase = step.stance();
        let weight = step.weight();
        let direction = if matches!(step, RockStep::Down { .. }) {
            -1.
        } else {
            1.
        };
        let previous = self.last_phase.replace(phase);
        let advance = previous.map_or(0., |p| (phase - p).rem_euclid(1.));
        self.drop = (self.drop - 0.9 * advance).max(0.);
        [0, 1].map(|i| {
            let side = if i == 0 { 1. } else { -1. };
            let cycle = |phase: f32| (phase + i as f32 * 0.5).fract();
            let t = cycle(phase);
            let ankle = ankles[i];
            let flat = sole_tilt(gradient(ankle, 0.09));
            let toe = lower_step(ankle + flat * TOE, ground);

            // Sweep out, touch toe first and make a short second press
            // before loading the leg. Roll over the same toe at push-off.
            let search = smoothstep(0.70, 0.84, t) - smoothstep(0.84, 0.94, t);
            // Lift clear before sweeping across the rock. Descend onto
            // the new lip before the other toe leaves its foothold.
            let lift = smoothstep(0.50, 0.60, t) - smoothstep(0.91, 0.98, t);
            let feel = smoothstep(0.78, 0.94, t) + 1. - smoothstep(0., 0.06, t);
            let press = smoothstep(0.06, 0.09, t) - smoothstep(0.09, 0.14, t);
            let roll = smoothstep(0.30, 0.45, t) - smoothstep(0.50, 0.64, t);
            let pitch = (0.19 * feel + 0.11 * press + 0.59 * roll) * weight;
            let turn = Quat::from_rotation_x(pitch);
            // After the toe test, bring this knee towards the wall. The
            // opposite knee opens to clear the rock during its own swing.
            let drive = smoothstep(0.10, 0.20, t) - smoothstep(0.21, 0.32, t);
            let open = smoothstep(0.52, 0.69, t) - smoothstep(0.83, 0.98, t);

            // Start looking only on approach. A slow frame may skip the
            // touchdown, but must never carry an old hold across a swing.
            let anchor = &mut self.anchors[i];
            if (0.58..0.90).contains(&t) || advance > 0.3 {
                *anchor = None;
            }
            if anchor.is_none() && !(0.07..0.90).contains(&t) {
                // Aim at touchdown. Backing down the wall reverses the lead.
                let lead = if t >= 0.90 {
                    direction * 1.1 * (1. - t)
                } else {
                    0.
                };
                let p = ledge(toe + Vec3::Z * lead, ground);
                *anchor = Some(model.transform_point3(p));
            }
            let mut pivot = toe + Vec3::X * (side * 0.04 * search * weight);
            let mut tilt = flat;
            let mut lock = 0.;
            if let Some(world) = *anchor {
                let p = inverse.transform_point3(world);
                let drift = (p.x - toe.x).hypot(p.z - toe.z);
                let surface = ground(p.x, p.z);
                if drift > 0.32 || (p.y - surface).abs() > 0.24 {
                    self.drop = 0.;
                    *anchor = None;
                } else {
                    let contact = smoothstep(0.90, 0.97, t) + 1. - smoothstep(0.50, 0.58, t);
                    lock = weight * contact * (1. - smoothstep(0.22, 0.32, drift));
                    // Follow a tile that refines under the boot without
                    // shifting the planted toe along the rock.
                    pivot = pivot.lerp(p.with_y(surface), lock);
                    // On a convex lip the heel can hit a second rock.
                    // Tip the boot about the toe instead of lifting it off.
                    // Aim uphill across a sloping lip so the heel hangs
                    // over the lower side. Turn in the tangent plane about
                    // the planted toe as the knee comes in.
                    let slope = gradient(p, 0.09);
                    let edge = (0.50 * slope.x.atan2(slope.z.max(0.45))).clamp(-0.25, 0.25);
                    let yaw = (edge - side * 0.20 * drive).clamp(-0.32, 0.32);
                    let base = sole_tilt(slope) * Quat::from_rotation_y(yaw);
                    let up = base * Vec3::Y;
                    let mut clearance = 0_f32;
                    for length in [0.165, 0.30] {
                        let rear = p - base * Vec3::Z * length;
                        let overlap = ground(rear.x, rear.z) - rear.y;
                        clearance = clearance.max(overlap * up.y / length);
                    }
                    let fitted = base * Quat::from_rotation_x(clearance.min(0.30));
                    tilt = flat.slerp(fitted, lock);
                }
            }
            let tilt = tilt * turn;
            Boot {
                ankle: pivot - tilt * TOE,
                tilt,
                lock,
                pitch,
                lift: 0.07 * lift * weight,
                knee_spread: 0.38 * open * weight - 0.46 * drive * lock,
            }
        })
    }
}

#[cfg(test)]
mod tests {
    use super::super::ClimbStep;
    use super::*;

    #[test]
    fn toe_prefers_a_wide_lip_and_stays_centred_on_a_slab() {
        let slab = |_: f32, z: f32| 0.8 * z;
        assert_eq!(ledge(Vec3::ZERO, &slab), Vec3::ZERO);
        for side in [-1., 1.] {
            let rock = |x: f32, z: f32| {
                if side * x > 0.005 && z >= 0.04 {
                    0.075
                } else {
                    slab(x, z)
                }
            };
            assert_eq!(
                ledge(Vec3::ZERO, &rock),
                Vec3::new(side * 0.045, 0.075, 0.05)
            );
        }
    }

    #[test]
    fn boot_turns_with_the_ledge_without_dragging_the_toe() {
        for cross in [-0.38, 0., 0.38] {
            let mut feet = Footholds::default();
            let slope = Vec3::new(cross, 0., 0.96);
            let ground = |x: f32, z: f32| cross * x + 0.96 * z;
            let mut planted = None;
            for phase in [0., 0.12, 0.24, 0.34] {
                let step = ClimbStep {
                    phase,
                    weight: 1.,
                    focus: None,
                };
                let boot = feet.place(
                    RockStep::Up(step),
                    Mat4::IDENTITY,
                    [Vec3::ZERO; 2],
                    &ground,
                    |_, _| slope,
                )[0];
                let toe = boot.ankle + boot.tilt * TOE;
                assert!(toe.distance(*planted.get_or_insert(toe)) < 0.001);
                if phase == 0. {
                    let aim = sole_tilt(slope).inverse() * boot.tilt * Vec3::Z;
                    if cross == 0. {
                        assert!(aim.x.abs() < 0.001);
                    } else {
                        assert!(
                            cross.signum() * aim.x > 0.08,
                            "cross slope {cross}, shoe {aim}"
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn slow_touchdown_and_teleport_do_not_drag_the_boot() {
        let mut holds = Footholds::default();
        let ankles = [Vec3::new(0.1, 0.25, 0.1), Vec3::new(-0.1, 0., -0.1)];
        let mut sample = |phase, model| {
            let step = ClimbStep {
                phase,
                weight: 1.,
                focus: None,
            };
            holds.place(RockStep::Up(step), model, ankles, &|_, z| z, |_, _| Vec3::Z)[0]
        };
        let sweep = sample(0.87, Mat4::IDENTITY);
        assert!(sweep.ankle.x > ankles[0].x + 0.03);
        assert_eq!(sweep.lock, 0.);
        let planted = sample(0.03, Mat4::IDENTITY);
        assert_eq!(planted.lock, 1.);
        let moved = sample(0.16, Mat4::from_translation(Vec3::Z * 10.));
        assert_eq!(moved.lock, 0.);
        assert!(moved.ankle.distance(ankles[0]) < 0.001);
    }
}
