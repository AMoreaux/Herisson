//! Turn toward the drop on a ledge. Keep looking ahead on a crest.
use glam::Vec2;
use pyren3d_terrain::trail_mode::{exposed::Exposure, skeleton::LedgeContacts};
use pyren3d_terrain::vegetation::smoothstep;

#[derive(Default)]
pub struct Ledge {
    elapsed: Option<f32>,
    strength: f32,
    blend: f32,
    crest: f32,
    candidate: f32,
    seconds: f32,
    pub contacts: LedgeContacts,
}

// The simulation already identified a wall and a drop. Only the displayed
// tread can tell us whether to stay facing forward on a cut trail.
pub fn traverse(
    course: f32,
    exposure: Exposure,
    tread: impl FnOnce(Vec2) -> Option<[f32; 2]>,
) -> Exposure {
    let Exposure::Ledge(direction) = exposure else {
        return exposure;
    };
    let (s, c) = course.to_radians().sin_cos();
    let across = Vec2::new(c, -s);
    const HALF_STANCE: f32 = 0.23;
    let Some([left, right]) = tread(across * HALF_STANCE) else {
        return exposure;
    };
    if f32::from(direction) * (left - right) < 2. * HALF_STANCE * 0.35 {
        return Exposure::None;
    }
    exposure
}

impl Ledge {
    pub fn advance(&mut self, dt: f32, exposure: Exposure) {
        let side = match exposure {
            Exposure::Ledge(side) => f32::from(side),
            _ => 0.,
        };
        if self.candidate != side {
            self.candidate = side;
            self.seconds = 0.;
        }
        self.seconds += dt;
        // Ignore small seams. Pass through a forward stance before changing sides.
        let target = if self.seconds < 0.18 {
            self.blend
        } else if side * self.blend < 0. {
            0.
        } else {
            side
        };
        let step = dt.min(0.1) / 0.82;
        self.blend += (target - self.blend).clamp(-step, step);
        let crest = if exposure == Exposure::Ridge { 1. } else { 0. };
        let step = dt.min(0.1) / 0.55;
        self.crest += (crest - self.crest).clamp(-step, step);
        if self.turn() == 0. {
            self.contacts = Default::default();
        }
    }

    pub fn crest(&self) -> f32 {
        smoothstep(0.20, 1., self.crest) * (1. - self.turn().abs())
    }

    /// Convert distance travelled on screen to a stride length and rate.
    /// Reserve part of the arm's reach for the push, shortening the
    /// horizontal step on steep ground as more of it becomes vertical.
    pub fn pace(
        &self,
        base_hz: f64,
        ordinary: (f64, f32),
        travel_mps: f64,
        slope_deg: f64,
        rock: f64,
    ) -> (f64, f32) {
        let ledge = f64::from(self.turn().abs());
        let crest = f64::from(self.crest());
        let weight = (ledge + crest + rock).min(1.);
        if base_hz == 0. || travel_mps == 0. || weight == 0. {
            return ordinary;
        }
        let (stride, max_hz) = if rock > 0. {
            ((0.76 * slope_deg.to_radians().cos()).clamp(0.12, 0.66), 1.2)
        } else if ledge > 0. {
            (0.66, 1.7)
        } else {
            (0.84, 1.75)
        };
        let rate = (travel_mps / stride).clamp(0.24, max_hz);
        let pace = ordinary.0 + weight * (rate / base_hz - ordinary.0);
        let step = (travel_mps / (base_hz * pace)).clamp(0.02, 1.22);
        (pace, step as f32)
    }

    // Latch the depth once. A tile seam must not replay the reaction.
    pub fn exposure(&mut self, dt: f32, measure: impl FnOnce(f32) -> (f32, f32, f32, u8)) {
        if self.blend == 0. && self.candidate == 0. && self.seconds > 1.5 {
            self.elapsed = None;
        }
        if let Some(t) = &mut self.elapsed {
            *t += dt;
        } else if self.turn().abs() > 0.45 && self.candidate * self.blend > 0. {
            let (drop, wind, fatigue, rank) = measure(self.candidate);
            if drop >= 6. {
                self.strength = (0.56
                    + 0.29 * smoothstep(6., 19., drop)
                    + 0.12 * smoothstep(3., 16., wind)
                    + 0.15 * fatigue
                    - 0.055 * f32::from(rank.saturating_sub(1)))
                .clamp(0.35, 1.);
                self.elapsed = Some(0.);
            }
        }
    }

    pub fn reaction(&self) -> (f32, f32, f32) {
        let t = self.elapsed.unwrap_or(0.);
        let w = self.strength * self.turn().abs();
        let brace = w * (smoothstep(0., 0.38, t) - smoothstep(0.55, 1.35, t));
        let look = w * (smoothstep(0.22, 1., t) - smoothstep(1.7, 2.65, t));
        let view = w * (smoothstep(0.38, 1.95, t) - smoothstep(2.15, 3.8, t));
        (brace, look, view)
    }

    pub fn airflow(&self) -> Option<f32> {
        let t = self.elapsed?;
        if self.turn().abs() < 0.1 || t >= 3.3 {
            return None;
        }
        let flow = if t < 0.52 {
            (std::f32::consts::PI * t / 0.52).sin()
        } else if t < 1.75 {
            0.
        } else {
            -(std::f32::consts::PI * (t - 1.75) / 1.55).sin()
        };
        Some(flow * self.strength * self.turn().abs())
    }

    pub fn turn(&self) -> f32 {
        self.blend.signum() * smoothstep(0.25, 1., self.blend.abs())
    }

    pub fn folded(&self) -> f32 {
        smoothstep(0., 0.42, self.blend.abs().max(self.crest))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use glam::{Mat4, Vec3};
    use pyren3d_terrain::trail_mode::{
        anim::adventure_stride,
        glb::parse_glb,
        skeleton::{Rig, WalkFrame},
    };

    #[test]
    fn both_ankles_hold_their_world_positions_during_a_crossing() {
        let rig =
            Rig::from_glb(&parse_glb(include_bytes!("../assets/runner.glb")).unwrap()).unwrap();
        let speed = 0.18;
        let travel = speed * pyren3d_terrain::aventure::SPEED;
        let (weights, _) = adventure_stride(speed, 0.);
        let base = rig.cycle_rate(weights, speed);
        for fps in [20, 60, 120] {
            let dt = 1. / f64::from(fps);
            for side in [-1, 1] {
                let mut ledge = Ledge::default();
                for _ in 0..2 * fps {
                    ledge.advance(dt as f32, Exposure::Ledge(side));
                }
                let (cadence, stride) = ledge.pace(base, (1., 0.), travel, 0., 0.);
                let mut phases = [0.; 4];
                let mut plants = [None; 2];
                let mut n = [0; 2];
                let grade = 60_f32.to_radians().tan();
                let rock = |_: f32, z: f32| -grade * z;
                let ground = |x, z| rock(x, z).clamp(-0.5, 0.5);
                for k in 0..3 * fps {
                    let phase = phases[1];
                    let z = (f64::from(k) * dt * travel) as f32;
                    let model = Mat4::from_translation(Vec3::Z * z)
                        * Mat4::from_rotation_y(ledge.turn() * std::f32::consts::FRAC_PI_2)
                        * Mat4::from_scale(Vec3::new(-1., 1., 1.));
                    let mut pose = rig.blend(weights, phases);
                    let frame = WalkFrame {
                        model,
                        phase,
                        stride,
                        dt: dt as f32,
                    };
                    let turn = ledge.turn();
                    ledge.contacts.fit(&rig, &mut pose, frame, turn, 0., ground);
                    rig.clear_slope(&mut pose, rock, 0.);
                    let boots = rig.ankles(&pose);
                    assert!(boots[0].x - boots[1].x >= 0.14);
                    for (i, foot) in boots.into_iter().enumerate() {
                        if (phase + i as f32 * 0.5).fract() >= 0.5 {
                            plants[i] = None;
                        } else {
                            let at = model.transform_point3(foot);
                            let start = plants[i].get_or_insert(at);
                            assert!(
                                at.distance(*start) < 0.003,
                                "{fps} {side} {phase} {at} {start}"
                            );
                            n[i] += 1;
                        }
                    }
                    rig.advance_phases(&mut phases, weights, speed, dt, cadence);
                }
                assert!(n.into_iter().all(|count| count > fps));
            }
        }
    }

    #[test]
    fn vertigo_braces_then_looks_then_reveals_and_releases_once() {
        for side in [-1, 1] {
            let mut l = Ledge::default();
            for _ in 0..70 {
                l.advance(1. / 60., Exposure::Ledge(side));
            }
            l.exposure(0., |_| (3., 10., 0., 1));
            assert_eq!(l.airflow(), None);
            l.exposure(0., |_| (15., 10., 0., 1));
            for i in 1..=50 {
                l.exposure(0.1, |_| panic!("repeated"));
                let (brace, look, view) = l.reaction();
                match i {
                    3 => assert!(brace > look && view == 0. && l.airflow().unwrap() > 0.),
                    12 => assert!(look > view && l.airflow() == Some(0.)),
                    23 => assert!(view > look && l.airflow().unwrap() < 0.),
                    45 => assert!(view == 0. && l.airflow().is_none()),
                    _ => {}
                }
            }
            for _ in 0..120 {
                l.advance(1. / 60., Exposure::None);
                l.exposure(1. / 60., |_| unreachable!());
            }
            assert!(l.elapsed.is_none());
        }
    }

    #[test]
    fn a_crest_closes_the_poles_without_turning_towards_either_drop() {
        let mut l = Ledge::default();
        for _ in 0..60 {
            l.advance(1. / 60., Exposure::Ridge);
            assert_eq!(l.turn(), 0.);
        }
        assert_eq!(l.crest(), 1.);
        assert_eq!(l.folded(), 1.);
        for _ in 0..120 {
            l.advance(1. / 60., Exposure::Ledge(1));
            assert!(l.crest() + l.turn() <= 1.);
        }
        assert_eq!(l.crest(), 0.);
        assert_eq!(l.turn(), 1.);
    }

    #[test]
    fn a_bench_keeps_the_walker_facing_forward_in_both_directions() {
        for heading in [0_f32, 37., 90., 155.] {
            let (s, c) = heading.to_radians().sin_cos();
            let downhill = Vec2::new(c, -s);
            for (course, side) in [(heading, 1_f32), (heading + 180., -1.)] {
                let ledge = Exposure::Ledge(side as i8);
                let pose = |grade: f32| {
                    traverse(course, ledge, |offset| {
                        assert!((offset - side * downhill * 0.23).length() < 1e-5);
                        Some([-offset, offset].map(|p| 2290. - grade * p.dot(downhill)))
                    })
                };
                assert_eq!(pose(0.10), Exposure::None);
                assert_eq!(pose(0.65), ledge);
                assert_eq!(traverse(course, ledge, |_| None), ledge);
            }
        }
    }

    #[test]
    fn stow_then_turn_ignore_a_seam_and_unfold_on_exit() {
        for fps in [20, 60] {
            let mut l = Ledge::default();
            let dt = 1. / fps as f32;
            for _ in 0..fps / 10 {
                l.advance(dt, Exposure::Ledge(1));
            }
            assert_eq!(l.folded(), 0.);
            for _ in 0..fps * 2 {
                l.advance(dt, Exposure::Ledge(1));
            }
            assert_eq!(l.turn(), 1.);
            l.advance(dt, Exposure::None);
            assert_eq!(l.turn(), 1.);
            for _ in 0..fps * 3 {
                l.advance(dt, Exposure::Ledge(-1));
            }
            assert_eq!(l.turn(), -1.);
            for _ in 0..fps * 2 {
                l.advance(dt, Exposure::None);
            }
            assert_eq!(l.folded(), 0.);
        }
    }
}
