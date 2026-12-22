//! A local shot after a successful fold. Only the rendered hiker travels
//! from the door back to the player's actual position.
use super::{v, Mat3, Mesh, Part, Shelter, Vec3};
use crate::parenthese::ease;
use glam::{Mat4, Quat};
use pyren3d_terrain::trail_mode::{
    anim::AnimWeights,
    skeleton::{Pose, Rig},
};

#[derive(Clone, Copy)]
pub struct Departure {
    pub(super) camp: Shelter,
    pub elapsed: f64,
}

impl Departure {
    pub const DURATION: f64 = 12.;

    pub fn new(mut camp: Shelter) -> Option<Self> {
        if camp.preview.is_some() || camp.sleeping || camp.kit.progress < 1. || camp.kit.cooking {
            return None;
        }
        camp.kit.lantern = None;
        camp.kit.pad = None;
        camp.kit.duvet = None;
        camp.hearth = None;
        Some(Self { camp, elapsed: 0. })
    }

    pub fn advance(&mut self, dt: f64) -> bool {
        self.elapsed += dt;
        self.elapsed >= Self::DURATION
    }

    fn ramp(self, start: f64, end: f64) -> f32 {
        ease(self.elapsed, start, end) as f32
    }

    fn gather(self) -> f32 {
        self.ramp(3., 5.3)
    }

    fn lift(self) -> f32 {
        self.ramp(6.3, 8.3)
    }

    fn turn(self) -> f32 {
        self.ramp(8.35, 9.85)
    }

    fn walk(self) -> f32 {
        self.ramp(9.55, 12.)
    }

    pub(super) fn door(self) -> Vec3 {
        self.camp.base + self.camp.axes.z_axis * (self.camp.size.z + 0.46)
    }

    pub(super) fn bearing(self) -> f32 {
        let ahead = -self.camp.axes.z_axis;
        ahead.x.atan2(ahead.z).to_degrees()
    }

    pub fn actor(self, feet: Vec3) -> (Vec3, f32) {
        (
            self.door().lerp(feet, self.walk()),
            self.bearing() - 180. * self.turn(),
        )
    }

    pub fn shot(self, feet: Vec3, aspect: f32) -> (Vec3, f32, f32) {
        let (actor, _) = self.actor(feet);
        let focus = actor.lerp(self.camp.base, 0.61 * (1. - self.gather()));
        let height = 0.94 - 0.38 * self.bend() + 0.55 * self.turn();
        let heading = self.bearing() + 63. + 28. * self.ramp(0., 8.) + 46. * self.ramp(8., 12.);
        let width = 4.85 - 2.75 * self.gather() + self.turn();
        let range = (3.85 - 1.5 * self.gather() + 1.4 * self.turn()).max(width / aspect.max(0.35));
        (focus + Vec3::Y * height, heading, range)
    }

    pub(super) fn bend(self) -> f32 {
        self.ramp(0.35, 1.7) * (1. - self.ramp(6.3, 8.))
    }

    pub fn shelter(self) -> Option<Shelter> {
        (self.elapsed < 6.4).then_some(self.camp)
    }

    pub fn draw(self, parts: &mut Vec<Part>) {
        let mut fly = self.camp;
        let gather = self.gather();
        // The near seam stays at the walker's hands as the poles come
        // down and the far end of the fly is drawn up to the entrance.
        if gather < 1. {
            let flat = self.ramp(1.2, 3.5);
            let depth = 1. - 0.93 * gather;
            fly.base += fly.axes.z_axis * fly.size.z * (1. - depth);
            fly.axes *= Mat3::from_diagonal(v(1. - 0.74 * gather, 1. - 0.94 * flat, depth));
            fly.draw(parts, false);
        }
        let roll = self.ramp(4.4, 5.25) * (1. - self.ramp(5.95, 6.4));
        if roll <= 0. {
            return;
        }
        let carry = self.ramp(5.2, 6.3);
        let center = self.door()
            + fly.axes.x_axis.normalize() * (0.44 * carry)
            + self.camp.axes * v(0., 0.11 + 0.44 * carry, -0.54 + 0.46 * carry);
        let mut mesh = Mesh(parts);
        let shape = |x| self.camp.axes * Mat3::from_diagonal(v(x, 0.11, 0.11) * roll);
        mesh.shape(center, shape(0.42), fly.color, 0.);
        for side in [-1., 1.] {
            mesh.shape(
                center + self.camp.axes.x_axis * (side * 0.22 * roll),
                shape(0.03),
                0x243849,
                0.,
            );
        }
    }

    // Swing the actual equipped pack around the left shoulder, then hand
    // it back to the spine joint before the first step.
    pub fn bag(self, back: Mat4) -> Mat4 {
        let lift = self.lift();
        if lift >= 1. {
            return back;
        }
        let pivot = v(0., 1.29, -0.15);
        let arc = (lift * std::f32::consts::PI).sin();
        let pos = v(0.47, 0.28, 0.08).lerp(back.transform_point3(pivot), lift)
            + v(0.22, 0.26, -0.29) * arc;
        let rot = Quat::from_rotation_y(-0.75 * (1. - lift))
            * Quat::from_rotation_z(-0.4 * arc)
            * Quat::IDENTITY.slerp(Quat::from_mat4(&back).normalize(), lift);
        Mat4::from_rotation_translation(rot, pos - rot * pivot)
    }

    pub(super) fn bag_at_door(self, (at, yaw): (Vec3, f32), back: Mat4) -> Mat4 {
        let model = Mat4::from_translation(at)
            * Mat4::from_rotation_y(yaw.to_radians())
            * Mat4::from_scale(v(-1., 1., 1.));
        model.inverse() * self.bag_world(back)
    }

    pub(super) fn bag_world(self, back: Mat4) -> Mat4 {
        Mat4::from_translation(self.door())
            * Mat4::from_rotation_y(self.bearing().to_radians())
            * Mat4::from_scale(v(-1., 1., 1.))
            * self.bag(back)
    }

    fn phase(self, rig: &Rig, feet: Vec3) -> f32 {
        let walked = self.door().distance(feet) * self.walk();
        let stride = &rig.clips[1];
        (walked + 0.65 * self.turn()) / (stride.speed_mps * stride.duration).max(0.5)
    }

    pub fn contact(self, rig: &Rig, feet: Vec3) -> Option<u8> {
        (8.7..11.75)
            .contains(&self.elapsed)
            .then(|| u8::from(self.phase(rig, feet).fract() >= 0.5))
    }

    pub fn pose(self, rig: &Rig, feet: Vec3) -> Pose {
        let phase = self.phase(rig, feet);
        let walk = self.ramp(8.35, 8.85) * (1. - self.ramp(11.45, 12.));
        let mut pose = rig.blend(
            AnimWeights {
                idle: 1. - f64::from(walk),
                walk: walk.into(),
                ..AnimWeights::IDLE
            },
            [
                self.elapsed as f32 / rig.clips[0].duration,
                phase,
                phase,
                phase,
            ],
        );
        let reach = self.ramp(0.25, 1.3) * (1. - self.ramp(8., 8.75));
        if reach > 0. {
            let carry = self.ramp(5.2, 6.3);
            rig.pack_shelter(&mut pose, self.bend(), reach, |back| {
                let bag = self.bag(back);
                [1., -1.].map(|side| {
                    let pull = (self.elapsed as f32 * 5. + side).sin();
                    let cloth = v(
                        side * (0.18 + 0.07 * pull),
                        0.15 + 0.35 * (1. - self.ramp(1.4, 3.4)),
                        0.53 + 0.1 * pull,
                    );
                    // Follow the moving loop with the near hand. The other
                    // hand meets its strap at the chest as the pack settles.
                    let grip = v(0.114 * side, 1.41, 0.122);
                    let mut strap = bag.transform_point3(grip);
                    if side < 0. {
                        strap = strap.lerp(back.transform_point3(grip), self.ramp(6.3, 7.25));
                    }
                    cloth.lerp(strap, carry)
                })
            });
        }
        pose
    }
}
