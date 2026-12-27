//! A local rolling take, independent of the verified adventure clock and log.
use glam::{Mat4, Vec3};
use pyren3d_terrain::trail_mode::skeleton::{Pose, Rig};
use std::collections::VecDeque;

pub(crate) mod highlights;
pub(crate) mod lens;

const FPS: usize = 24;
const SECONDS: usize = 30;
const LIMIT: usize = SECONDS * FPS + 1;

pub(crate) struct Film<T> {
    frames: VecDeque<(f64, T)>,
    clock: f64,
    next: f64,
    last: Option<Vec3>,
}

impl<T> Default for Film<T> {
    fn default() -> Self {
        Self {
            frames: VecDeque::new(),
            clock: 0.,
            next: 0.,
            last: None,
        }
    }
}

impl<T> Film<T> {
    /// Use the actual display times, even on a slow phone. Do not copy
    /// uniforms or keep a backlog on skipped frames.
    pub fn record(&mut self, dt: f64, feet: Vec3, frame: impl FnOnce() -> T) -> bool {
        if dt > 1. || self.last.is_some_and(|p| p.distance(feet) > 8.) {
            *self = Self::default();
        }
        self.clock += dt.max(0.);
        if self.clock < self.next {
            return false;
        }
        self.next = ((self.clock * FPS as f64).floor() + 1.) / FPS as f64;
        self.last = Some(feet);
        if self.frames.capacity() == 0 {
            self.frames.reserve_exact(LIMIT);
        }
        while self.frames.len() >= LIMIT
            || self
                .frames
                .front()
                .is_some_and(|(t, _)| self.clock - t > SECONDS as f64)
        {
            self.frames.pop_front();
        }
        self.frames.push_back((self.clock, frame()));
        true
    }

    pub fn latest_mut(&mut self) -> Option<&mut T> {
        self.frames.back_mut().map(|(_, frame)| frame)
    }

    pub fn duration(&self) -> f32 {
        self.frames
            .front()
            .map_or(0., |(t, _)| (self.frames.back().unwrap().0 - t) as f32)
    }

    pub fn at(&self, seconds: f32) -> Option<&T> {
        // duration() rounds an f64 interval to the slider's f32. Its
        // right endpoint must still select the very last recorded frame.
        if seconds >= self.duration() {
            return self.frames.back().map(|(_, f)| f);
        }
        let start = self.frames.front()?.0;
        let i = self
            .frames
            .partition_point(|(t, _)| *t <= start + f64::from(seconds.max(0.)));
        Some(&self.frames[i.saturating_sub(1)].1)
    }
}

#[derive(Clone, Copy, Default, PartialEq)]
pub(crate) enum Stance {
    #[default]
    Natural,
    Wave,
    Victory,
    Lookout,
}

impl Stance {
    pub fn parse(name: &str) -> Option<Self> {
        Some(match name {
            "natural" => Self::Natural,
            "wave" => Self::Wave,
            "victory" => Self::Victory,
            "lookout" => Self::Lookout,
            _ => return None,
        })
    }

    /// Keep the recorded foot placements, facial expression and finger
    /// articulation. Only hands free of props are allowed to change pose.
    pub fn apply(self, rig: &Rig, original: &Pose, joints: &mut [[f32; 16]; 64]) {
        let mut pose = original.clone();
        match self {
            Self::Natural => return,
            Self::Wave => rig.greet(&mut pose, 1., 1., 0.6, true),
            Self::Victory => {
                for (left, side) in [(true, 1.), (false, -1.)] {
                    // The hand's bind X points along the fingers. Open
                    // both palms towards the camera, fingers up and out.
                    rig.reach_turning_grip(
                        &mut pose,
                        left,
                        Vec3::new(side * 0.52, 1.94, 0.12),
                        -Vec3::Z,
                        1.,
                        0.72 * side,
                    );
                }
                rig.glance(&mut pose, 0., 0.13);
            }
            Self::Lookout => {
                rig.reach_grip(&mut pose, false, Vec3::new(-0.09, 1.72, 0.22), -Vec3::Y, 1.);
                rig.glance(&mut pose, -0.21, 0.05);
            }
        }
        let skin = rig.skin_matrices(&pose);
        // Keep the controls installed by outfit::{adventure::grip,portrait}
        // attached to the new wrists and head instead of resetting them.
        for (name, slots) in [("hand_l", 32..44), ("hand_r", 44..56), ("Head", 56..61)] {
            if let Some(i) = rig.names.iter().position(|n| n == name) {
                let delta =
                    Mat4::from_cols_array(&skin[i]) * Mat4::from_cols_array(&joints[i]).inverse();
                for m in &mut joints[slots] {
                    *m = (delta * Mat4::from_cols_array(m)).to_cols_array();
                }
            }
        }
        joints[..skin.len()].copy_from_slice(&skin);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use pyren3d_terrain::trail_mode::glb::parse_glb;

    #[test]
    fn bounded_rolling_take_with_real_time_seeking() {
        for hz in [10, 24, 60, 120] {
            let mut film = Film::default();
            for frame in 0..hz * 300 {
                film.record(1. / f64::from(hz), Vec3::ZERO, || frame);
            }
            assert!(film.frames.len() <= LIMIT);
            assert!((29.8..=30.).contains(&film.duration()));
            assert!(((*film.at(5.).unwrap() as f32 / hz as f32) - 275.).abs() < 0.3);
            assert_eq!(film.at(film.duration()), film.frames.back().map(|(_, f)| f));
            assert!(film.record(0., Vec3::X * 50., || -1));
            assert_eq!(film.duration(), 0.);
            assert_eq!(film.at(0.), Some(&-1));
            assert_eq!(film.latest_mut(), Some(&mut -1));
        }
    }

    #[test]
    fn poses_keep_feet_and_virtual_bones_attached() {
        let rig =
            Rig::from_glb(&parse_glb(include_bytes!("../../assets/runner.glb")).unwrap()).unwrap();
        let mut rest = [Mat4::IDENTITY.to_cols_array(); 64];
        let skin = rig.skin_matrices(&rig.rest);
        rest[..skin.len()].copy_from_slice(&skin);
        assert!(Stance::parse("unknown").is_none());
        for name in ["natural", "lookout", "wave", "victory"] {
            let mut joints = rest;
            Stance::parse(name)
                .unwrap()
                .apply(&rig, &rig.rest, &mut joints);
            assert!(joints.iter().flatten().all(|v| v.is_finite()));
            for foot in ["foot_l", "foot_r"] {
                let i = rig.names.iter().position(|n| n == foot).unwrap();
                assert_eq!(joints[i], rest[i]);
            }
            if name == "victory" {
                for (hand, side) in [("hand_l", 1.), ("hand_r", -1.)] {
                    let i = rig.names.iter().position(|n| n == hand).unwrap();
                    let fingers =
                        Mat4::from_cols_array(&joints[i]).transform_vector3(Vec3::X * side);
                    assert!(
                        fingers.y > 0.82 && fingers.x * side > 0.16,
                        "{hand} {fingers:?}"
                    );
                }
            }
            if name == "natural" {
                assert_eq!(joints, rest);
            } else {
                assert_ne!(joints[32..56], rest[32..56]);
                assert_ne!(joints[56], rest[56]);
            }
        }
    }
}
