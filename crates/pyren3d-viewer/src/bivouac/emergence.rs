//! The last eleven seconds of CampWake. All motion is sampled from one
//! pausable clock. Only the rendered body travels, never the expedition.
use super::{v, Departure, Mat3, Mesh, Part, Shelter, Vec3};
use crate::{adventure_clock::CampWake, parenthese::ease};
use glam::{Mat4, Quat};
use pyren3d_terrain::trail_mode::skeleton::{Pose, Rig};

#[derive(Clone, Copy)]
pub struct Emergence {
    camp: Shelter,
    time: f64,
    turn: f32,
}

impl Emergence {
    pub fn new(camp: Shelter, wake: CampWake) -> Option<Self> {
        if wake.elapsed < CampWake::INSIDE || camp.preview.is_some() || camp.kit.cooking {
            return None;
        }
        let heading = camp.interior().1;
        let delta = (wake.heading - heading + 180.).rem_euclid(360.) - 180.;
        Some(Self {
            camp,
            time: wake.elapsed - CampWake::INSIDE,
            turn: delta.clamp(-55., 55.),
        })
    }

    fn ramp(self, a: f64, b: f64) -> f32 {
        ease(self.time, a, b) as f32
    }

    pub fn opening(self) -> Option<f32> {
        (!self.camp.tarp).then(|| self.ramp(1.05, 2.55))
    }

    fn crawl(self) -> f32 {
        self.ramp(if self.camp.tarp { 1.6 } else { 2.85 }, 5.65)
    }

    fn stand(self) -> f32 {
        self.ramp(5.4, 7.25)
    }

    fn local(self) -> Vec3 {
        let c = self.camp;
        let pad = match c.kit.pad {
            Some("matelas-isolant") => 0.09,
            Some(_) => 0.04,
            None => 0.,
        };
        let pull = self.opening().unwrap_or(0.);
        let from = v(
            if c.tarp { -0.27 } else { 0.07 },
            pad,
            0.27 + 0.31 * pull + (c.size.z - 1.45).max(0.),
        );
        // Slide past the centre pole, then plant both feet clear of the fly.
        from.lerp(
            v(if c.tarp { -0.27 } else { -0.1 }, 0., c.size.z + 1.02),
            self.crawl(),
        )
    }

    pub fn actor(self) -> (Vec3, f32) {
        let at = self.camp.base + self.camp.axes * self.local();
        let yaw = self.camp.interior().1 + self.turn * self.ramp(6.7, 8.45);
        (at, yaw)
    }

    pub fn alignment(self) -> Option<Quat> {
        let level = self.stand();
        (level < 1.).then(|| {
            let frame = Quat::from_mat3(&self.camp.axes)
                * Quat::from_rotation_y(-self.camp.interior().1.to_radians());
            frame.slerp(Quat::IDENTITY, level)
        })
    }

    pub fn bag(self, inverse_model: Mat4, back: Mat4) -> Mat4 {
        let mut door = Departure {
            camp: self.camp,
            elapsed: 0.,
        };
        door.camp.base += self.camp.axes.x_axis * 0.23;
        // Include the actual terrain correction used once the walker stands.
        inverse_model * door.bag_world(back)
    }

    // Follow the curved fly, not a straight segment through the tent.
    fn slider(self, opening: f32) -> Vec3 {
        let y = 0.56 - 0.38 * opening;
        self.camp.size * v(0., y, (1. - y * y).sqrt())
    }

    pub fn pose(self, rig: &Rig) -> Pose {
        let mut pose = rig.sample(0, self.time as f32 % rig.clips[0].duration);
        let low = 1. - self.stand();
        if low > 0. {
            rig.crawl_out(&mut pose, low, self.crawl(), 1. - self.ramp(0., 0.95));
        }
        let reach = self.ramp(0.38, 1.05) * (1. - self.ramp(2.55, 3.05));
        if let Some(opening) = self.opening().filter(|_| reach > 0.) {
            let wrist = self.slider(opening) - self.local() - v(0., 0.032, 0.043);
            rig.pull_zip(&mut pose, wrist * v(-1., 1., 1.), reach);
        }
        let breath = self.ramp(7.05, 8.9) - 0.72 * self.ramp(9., 10.8);
        rig.apply_posture(&mut pose, 0., 6. * breath);
        pose
    }

    pub fn draw(self, parts: &mut Vec<Part>) {
        let c = self.camp;
        let start = parts.len();
        c.draw_with_loft(parts, false, 1. - self.ramp(0.3, 3.7));
        let Some(opening) = self.opening() else {
            return;
        };
        if self.time >= 3.3 {
            return;
        }
        // The adventure dome's material carries the slider position to the
        // fragment shader. Only its entrance changes, never the whole batch.
        if let Some(fly) = parts[start..].iter_mut().find(|p| p.origin[3] == 4.25) {
            fly.origin[3] = 17. + opening;
        }
        let scale = (1. - self.ramp(2.9, 3.3)).max(0.01);
        let at = c.base + c.axes * self.slider(opening);
        let mut mesh = Mesh(parts);
        mesh.shape(
            at,
            c.axes * Mat3::from_diagonal(v(0.028, 0.044, 0.025) * scale),
            0x34333e,
            0.,
        );
        let end = at + c.axes * v(0., -0.085, 0.008) * scale;
        mesh.rod(at, end, 0.011 * scale, 0xffc15d);
        mesh.ball(end, Vec3::splat(0.022 * scale), 0xef7523, 0.);
    }

    pub fn shot(self, aspect: f32) -> (Vec3, f32, f32, f32, f32) {
        let (actor, heading) = self.actor();
        if self.time >= 7.75 {
            let look = self.ramp(7.75, 10.9);
            let focus = actor + Vec3::Y * 1.44;
            return (focus, heading, 2.35 + look * 0.45, 0.64, 18. + 6. * look);
        }
        let rise = self.stand();
        let move_out = self.ramp(2.25, 6.95);
        let height = 0.54 + 0.49 * rise;
        let focus = actor + Vec3::Y * height + self.camp.axes.z_axis * (0.72 * (1. - rise));
        let yaw = self.camp.interior().1 + 180. - 5. - 63. * move_out;
        let range = (1.95 + 1.85 * move_out).max((1.14 + 0.63 * move_out) / aspect.max(0.34));
        (focus, yaw, range, range * (0.085 + 0.03 * move_out), 0.)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use glam::Vec2;
    use pyren3d_terrain::{aventure::pack::CampView, trail_mode::glb::parse_glb};

    #[test]
    fn wake_keeps_the_bag_at_the_door_and_the_hand_on_the_zip() {
        let rig =
            Rig::from_glb(&parse_glb(include_bytes!("../../assets/runner.glb")).unwrap()).unwrap();
        let hand = rig.names.iter().position(|name| name == "hand_l").unwrap();
        let head = rig.names.iter().position(|name| name == "Head").unwrap();
        for (i, shelter) in ["tente-trek", "tente-altitude", "tarp-rando", "tarp-leger"]
            .into_iter()
            .enumerate()
        {
            let kit = CampView {
                site: Some(i as u8),
                shelter,
                progress: 1.,
                duvet: (i != 3).then_some("duvet-ete"),
                cooking: false,
                lantern: None,
                pad: (i % 2 == 0).then_some("matelas-isolant"),
            };
            let camp =
                Shelter::place(kit, false, Vec2::ZERO, 0., |p| Some(1650. + p.x * 0.08)).unwrap();
            assert_eq!(camp.has_duvet(), kit.duvet.is_some());
            let mut wake = CampWake::new(1_783_987_200_000., 42.67, 0.65, |_, _| None).unwrap();
            assert!(Emergence::new(camp, wake).is_none());
            let mut parts = vec![];
            let mut bag = None;
            let mut last_z = 0.;
            for k in 0..=110 {
                wake.elapsed = CampWake::INSIDE + k as f64 / 10.;
                let shot = Emergence::new(camp, wake).unwrap();
                let (at, yaw) = shot.actor();
                let model = Mat4::from_translation(at)
                    * Mat4::from_quat(shot.alignment().unwrap_or_default())
                    * Mat4::from_rotation_y(yaw.to_radians())
                    * Mat4::from_scale(v(-1., 1., 1.));
                let model = if k >= 74 {
                    Mat4::from_translation(Vec3::Y * 0.06) * model
                } else {
                    model
                };
                let pivot = (model * shot.bag(model.inverse(), Mat4::IDENTITY))
                    .transform_point3(v(0., 1.29, -0.15));
                assert!(pivot.distance(*bag.get_or_insert(pivot)) < 0.002);
                let pose = shot.pose(&rig);
                assert_eq!(pose, shot.pose(&rig));
                let g = rig.globals(&pose);
                assert!(g.iter().all(|m| m.is_finite()));
                let local = |index: usize| {
                    camp.axes.transpose()
                        * (model.transform_point3(g[index].w_axis.truncate()) - camp.base)
                };
                let p = local(head);
                let z = shot.local().z;
                assert!(z >= last_z);
                last_z = z;
                assert_eq!(shot.opening().is_none(), camp.tarp);
                if (1.05..=2.55).contains(&shot.time) && !camp.tarp {
                    let target = shot.slider(shot.opening().unwrap());
                    let wrist = local(hand);
                    assert!(
                        target.distance(wrist) < 0.105,
                        "{shelter} {k} {target:?} {wrist:?}"
                    );
                }
                if k >= 74 {
                    assert!(p.z > camp.size.z && p.y > 1.3, "{p:?}");
                }
                if camp.tarp && p.z < camp.size.z {
                    let roof = camp.size.y - (camp.size.y - 0.23) * p.x.abs() / camp.size.x;
                    assert!(p.y + 0.13 < roof, "{shelter} {k} {p:?} {roof}");
                }
                for aspect in [0.46, 1.6] {
                    let (focus, _, range, _, _) = shot.shot(aspect);
                    assert!(focus.is_finite() && range > 1.);
                }
                parts.clear();
                shot.draw(&mut parts);
                assert!(parts.iter().all(|p| p
                    .origin
                    .iter()
                    .chain(&p.x)
                    .chain(&p.y)
                    .chain(&p.z)
                    .all(|n| n.is_finite())));
                assert_eq!(
                    parts.iter().any(|p| p.origin[3] >= 17.),
                    !camp.tarp && k < 33
                );
            }
        }
    }
}
