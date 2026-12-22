//! Local handholds. Keep a loaded hand in world space until the next reach.
use glam::{Mat4, Vec3};
use pyren3d_terrain::trail_mode::skeleton::gesture::{Gesture, Motion};
use pyren3d_terrain::vegetation::smoothstep;
use std::f32::consts::TAU;

#[derive(Default)]
pub struct Scramble {
    progress: f32,
    facing: Option<f32>,
    effort: Effort,
    holds: [Option<Vec3>; 2],
    cycles: [f32; 2],
}

/// Real-time animation only. Never feed these timers back into physiology.
#[derive(Default)]
struct Effort {
    load: f32,
    seconds: f32,
    work: f32,
    recovered: bool,
    shake: Option<f32>,
    hand: usize,
}

impl Effort {
    fn advance(&mut self, dt: f32, fatigue: f32, phase: f32, support: f32) {
        if support <= 0. {
            *self = Self::default();
            return;
        }
        self.load = smoothstep(0.12, 0.85, fatigue) * support;
        self.seconds += dt;
        if let Some(t) = self.shake {
            if t + dt >= 1.25 {
                self.shake = None;
                self.hand = 1 - self.hand;
            } else {
                self.shake = Some(t + dt);
            }
        } else {
            // Wait until the opposite hand has just taken the load.
            self.work += dt * smoothstep(0.32, 0.85, fatigue) * support;
            let free = (phase + if self.hand == 0 { 0.5 } else { 0. }).fract();
            let delay = if self.recovered { 4.5 } else { 1.6 };
            if self.work >= delay && support > 0.95 && (0.5..0.84).contains(&free) {
                self.shake = Some(0.);
                self.recovered = true;
                self.work = 0.;
            }
        }
    }

    fn release(&self) -> f32 {
        self.shake
            .map_or(0., |t| smoothstep(0., 0.28, t) - smoothstep(0.89, 1.25, t))
    }

    fn wrist(&self, i: usize, mut wrist: Vec3, lift: f32) -> Vec3 {
        let side = if i == 0 { 1. } else { -1. };
        // Fine tremor is strongest between holds, never displace a loaded palm.
        let tremor = self.load * lift * 0.012;
        wrist.x += tremor * (TAU * 6.1 * self.seconds + side).sin();
        wrist.y += tremor * (TAU * 4.7 * self.seconds).sin();
        if let Some(t) = self.shake.filter(|_| self.hand == i) {
            let wave = TAU * 3.2 * t;
            let loose = Vec3::new(
                side * (0.42 + 0.046 * wave.sin()),
                0.66 + 0.075 * wave.cos(),
                0.31 + 0.045 * wave.sin(),
            );
            wrist = wrist.lerp(loose, self.release());
        }
        wrist
    }
}

impl Scramble {
    pub fn strain(&mut self, dt: f32, fatigue: f32, phase: f32, support: f32) {
        self.effort.advance(dt, fatigue, phase, support);
    }

    pub fn airflow(&self) -> Option<f32> {
        let e = &self.effort;
        (e.load > 0.).then(|| {
            Motion {
                gesture: Gesture::Breath,
                seconds: e.seconds,
            }
            .airflow()
                * e.load
        })
    }

    pub fn chest(&self) -> f32 {
        let e = &self.effort;
        let t = e.seconds % 2.6;
        e.load * (smoothstep(0., 1., t) - smoothstep(1., 2.6, t))
    }

    /// Only turn the visual rig. A change of cable direction reverses the
    /// course instantly, so store a world bearing rather than a yaw offset.
    pub fn face_wall(&mut self, dt: f32, course: f32, descending: bool) {
        if !descending && self.facing.is_none() {
            return;
        }
        let desired = course + if descending { 180. } else { 0. };
        let facing = self.facing.unwrap_or(course);
        let delta = (desired - facing + 180.).rem_euclid(360.) - 180.;
        let step = 240. * dt;
        self.facing = if !descending && delta.abs() <= step {
            None
        } else {
            Some((facing + delta.clamp(-step, step)).rem_euclid(360.))
        };
    }

    pub fn bearing(&self, course: f32) -> f32 {
        self.facing.unwrap_or(course)
    }

    pub fn descent(&self, course: f32) -> f32 {
        let angle = (self.bearing(course) - course + 180.).rem_euclid(360.) - 180.;
        smoothstep(112., 176., angle.abs())
    }

    pub fn advance(&mut self, dt: f32, active: bool, poles: bool) {
        let target = if active { 1. } else { 0. };
        let step = dt / if poles { 0.92 } else { 0.42 };
        self.progress += (target - self.progress).clamp(-step, step);
        if self.progress == 0. {
            self.holds = [None; 2];
        }
    }

    pub fn folded(&self) -> f32 {
        smoothstep(0., 0.52, self.progress)
    }

    pub fn support(&self, poles: bool) -> f32 {
        smoothstep(if poles { 0.52 } else { 0. }, 1., self.progress)
    }

    pub fn targets(
        &mut self,
        model: Mat4,
        phase: f32,
        ground: impl Fn(f32, f32) -> f32,
    ) -> [Vec3; 2] {
        let inverse = model.inverse();
        [0, 1].map(|i| {
            let side = if i == 0 { 1. } else { -1. };
            let cycle = (phase + if i == 0 { 0.5 } else { 0. }).fract();
            // A slow frame can skip the instant the fingers touch down.
            let brace = self.effort.shake.is_some() && self.effort.hand != i;
            if !brace && cycle < self.cycles[i] {
                self.holds[i] = None;
            }
            self.cycles[i] = cycle;
            let swing = smoothstep(0.38, 0.98, cycle)
                * if brace {
                    1. - self.effort.release()
                } else {
                    1.
                };
            let lift = (swing * std::f32::consts::PI).sin().max(0.);
            // Prefer a high shelf without crossing the other arm.
            let mut next = Vec3::ZERO;
            let mut best = f32::NEG_INFINITY;
            for (width, reach) in [(0.23, 0.81), (0.34, 0.76), (0.17, 0.71)] {
                let x = width * side;
                let y = ground(x, reach);
                let score = y - (y - 0.72).abs() * 1.3;
                if score > best {
                    best = score;
                    next = Vec3::new(x, y + 0.085, reach - 0.04);
                }
            }
            let anchor = &mut self.holds[i];
            let plant = inverse
                .transform_point3(*anchor.get_or_insert_with(|| model.transform_point3(next)));
            // Release early on a sharp turn, a transfer or a new terrain tile.
            let valid = (0.04..0.54).contains(&(plant.x * side))
                && (0.32..1.).contains(&plant.z)
                && (plant.y - ground(plant.x, plant.z)).abs() < 0.32;
            if !valid {
                *anchor = None;
            }
            let mut wrist = if valid { plant.lerp(next, swing) } else { next };
            wrist.y += 0.16 * lift;
            wrist.x += side * 0.075 * lift;
            self.effort.wrist(i, wrist, lift)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fatigue_drives_breath_and_shakes_one_arm_at_a_time() {
        for fps in [15, 60] {
            let mut s = Scramble::default();
            let dt = 1. / fps as f32;
            let mut released = Vec::new();
            for frame in 0..(16 * fps) {
                let phase = (frame as f32 * dt * 0.7).fract();
                s.strain(dt, 0.9, phase, 1.);
                let hands = s.targets(Mat4::IDENTITY, phase, |_, z| z * 0.8);
                if s.effort.release() > 0.99 {
                    let i = s.effort.hand;
                    assert!(hands[i].z < 0.38 && hands[1 - i].z > 0.65);
                    if released.last() != Some(&i) {
                        released.push(i);
                    }
                }
                assert!(s.airflow().unwrap().abs() <= 1.);
                assert!((0. ..=1.).contains(&s.chest()));
            }
            assert!(released.starts_with(&[0, 1, 0]));
            s.strain(dt, 0.9, 0., 0.);
            assert!(s.airflow().is_none() && s.effort.shake.is_none());
        }
    }

    #[test]
    fn fresh_arms_and_loaded_palms_do_not_tremble() {
        let mut s = Scramble::default();
        let p = Vec3::ONE;
        s.strain(0.12, 0.05, 0., 1.);
        assert_eq!(s.effort.wrist(0, p, 1.), p);
        assert!(s.airflow().is_none());
        s.strain(0.05, 0.75, 0., 1.);
        assert_eq!(s.effort.wrist(0, p, 0.), p);
        let d = p.distance(s.effort.wrist(0, p, 1.));
        assert!(d > 0. && d < 0.018);
    }

    #[test]
    fn wall_turn_is_visual_and_survives_a_cable_reversal() {
        let mut s = Scramble::default();
        s.face_wall(0.25, 350., true);
        assert_eq!(s.bearing(350.), 290.);
        assert_eq!(s.descent(350.), 0.);
        s.face_wall(0.5, 350., true);
        assert_eq!(s.bearing(350.), 170.);
        assert_eq!(s.descent(350.), 1.);
        s.face_wall(0.1, 170., false);
        assert_eq!(s.bearing(170.), 170.);
        assert_eq!(s.descent(170.), 0.);
        s.face_wall(1., 15., true);
        s.face_wall(1., 15., false);
        assert_eq!(s.bearing(15.), 15.);
    }

    #[test]
    fn stow_before_loading_and_release_before_unfolding() {
        let mut s = Scramble::default();
        s.advance(0.3, true, true);
        assert!(s.folded() > 0. && s.support(true) == 0.);
        s.advance(0.7, true, true);
        assert_eq!(s.support(true), 1.);
        s.advance(0.2, false, true);
        assert_eq!(s.folded(), 1.);
        s.advance(1., false, true);
        assert_eq!(s.folded(), 0.);
    }

    #[test]
    fn support_stays_on_the_same_shelf_while_the_other_hand_searches() {
        let mut s = Scramble::default();
        let ground = |_: f32, z: f32| 0.8 * z;
        let start = s.targets(Mat4::IDENTITY, 0., ground);
        let model = Mat4::from_translation(Vec3::new(0., 0.12, 0.15));
        let next = s.targets(model, 0.19, ground);
        assert!(model.transform_point3(next[1]).distance(start[1]) < 0.001);
        assert!(next[0].y > start[0].y);
        let jump = s.targets(Mat4::from_translation(Vec3::X * 100.), 0.2, ground);
        assert!(jump.iter().all(|p| p.x.abs() < 0.5));
    }
}
