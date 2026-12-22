//! The first seconds of an actual night at camp. The rest clock drives
//! every gesture, including the last embers and the cut to the dream.
use super::{smoothstep, v, CampFire, Departure, Mat3, Mesh, Part, Shelter, Vec2, Vec3};
use glam::{Mat4, Quat};
use pyren3d_terrain::trail_mode::{
    anim::AnimWeights,
    skeleton::{Pose, Rig},
};

#[derive(Clone, Copy)]
pub struct Bedtime {
    camp: Shelter,
    night_ms: f64,
    by_fire: bool,
    quenched: bool,
    pub time: f32,
}

impl Bedtime {
    pub const END: f32 = 17.;

    pub fn new(camp: Shelter, sunset: f64, fire: CampFire) -> Option<Self> {
        if !camp.sleeping || camp.preview.is_some() || camp.kit.progress < 1. {
            return None;
        }
        let by_fire = fire == CampFire::Lit && camp.hearth.is_some();
        Some(Self {
            camp,
            night_ms: sunset + 125. * 60_000.,
            by_fire,
            quenched: !by_fire,
            time: 0.,
        })
    }

    pub fn advance(&mut self, camp: Shelter, calm: bool, elapsed: f64) -> bool {
        self.camp = camp;
        self.quenched |= !calm || camp.hearth.is_none();
        self.time = elapsed as f32 + if self.by_fire { 0. } else { 5. };
        self.time >= Self::END
    }

    pub(super) fn scene_ms(self) -> f64 {
        self.night_ms + f64::from(self.time) * 1000.
    }

    fn ramp(self, start: f32, end: f32) -> f32 {
        smoothstep(start, end, self.time)
    }

    fn door(self) -> Departure {
        Departure {
            camp: self.camp,
            elapsed: 0.,
        }
    }

    pub fn draw(self, parts: &mut Vec<Part>) {
        let mut camp = self.camp;
        camp.sleeping = false;
        camp.draw_with_loft(parts, false, self.ramp(10.2, 12.4));
    }

    pub(crate) fn inside(self) -> f32 {
        self.ramp(8.1, 12.35)
    }

    pub(super) fn actor(self) -> (Vec3, f32) {
        let c = self.camp;
        let door = self.door();
        let fire = c.hearth.unwrap_or(c.base) + c.axes * v(0.78, 0., 0.78);
        let from_fire = self.ramp(4.3, 6.6);
        // Keep to one side of the lantern and the tarp's centre pole.
        let offset = if c.tarp { -0.265 } else { -0.18 };
        let entry = door.door() + c.axes * v(offset, 0., 0.55);
        let approach = if self.by_fire {
            fire.lerp(entry, from_fire)
        } else {
            entry
        };
        let crawl = self.inside();
        let pad = match c.kit.pad {
            Some("matelas-isolant") => 0.09,
            Some(_) => 0.04,
            None => 0.,
        };
        let bed = c.base
            + c.axes
                * v(
                    offset * (1. - self.ramp(10.2, 12.4)),
                    pad * self.ramp(10., 12.4),
                    -0.02,
                );
        let yaw = door.bearing()
            + if self.by_fire {
                45. * (1. - self.ramp(3.9, 5.6))
            } else {
                0.
            };
        (approach.lerp(bed, crawl), yaw)
    }

    pub(super) fn bag(self, back: Mat4) -> Mat4 {
        let mut door = self.door();
        door.camp.base += self.camp.axes.x_axis * 0.23;
        // Undo the slope correction of the body for the stationary bag.
        let actor = self.actor();
        let basis = Mat4::from_rotation_y(actor.1.to_radians()) * Mat4::from_scale(v(-1., 1., 1.));
        basis.transpose()
            * Mat4::from_quat(self.alignment().inverse())
            * basis
            * door.bag_at_door(actor, back)
    }

    fn lower(self) -> f32 {
        self.ramp(6.5, 8.35)
    }

    pub fn alignment(self) -> Quat {
        Quat::IDENTITY.slerp(
            Quat::from_rotation_arc(Vec3::Y, self.camp.axes.y_axis),
            self.lower(),
        )
    }

    fn pour(self) -> f32 {
        self.ramp(0.7, 1.9) * (1. - self.ramp(3.15, 4.2))
    }

    fn cup(self) -> Vec3 {
        v(-0.09, 0.93, 0.39).lerp(v(-0.04, 0.72, 0.73), self.pour())
    }

    pub(super) fn pose(self, rig: &Rig) -> Pose {
        let walk = if self.by_fire {
            self.ramp(4., 4.7) * (1. - self.ramp(6., 6.6))
        } else {
            0.
        };
        let step = self.ramp(4.3, 6.6);
        let mut pose = rig.blend(
            AnimWeights {
                idle: 1. - f64::from(walk),
                walk: walk.into(),
                ..AnimWeights::IDLE
            },
            [
                self.time.min(12.4) / rig.clips[0].duration,
                step,
                step,
                step,
            ],
        );
        if self.by_fire && self.time < 4.7 {
            let reach = 1. - self.ramp(3.9, 4.7);
            rig.pack_shelter(
                &mut pose,
                (0.53 + 0.29 * self.pour()) * reach,
                reach,
                |_| [1., -1.].map(|side| self.cup() + v(side * 0.095, -0.025, -0.09)),
            );
        }
        if self.lower() > 0. {
            rig.settle_in(
                &mut pose,
                self.lower(),
                self.inside(),
                self.ramp(10.7, 12.45),
            );
        }
        pose
    }

    pub fn shot(self, aspect: f32) -> (Vec3, f32, f32, f32, f32) {
        let c = self.camp;
        let at = self.actor().0;
        let hearth = if self.by_fire {
            1. - self.ramp(3.4, 6.4)
        } else {
            0.
        };
        let entry = self.ramp(4.4, 10.6);
        let sky = self.ramp(12.5, 16.9);
        let focus = at
            .lerp(c.hearth.unwrap_or(at), 0.42 * hearth)
            .lerp(c.base, 0.48 * entry)
            + Vec3::Y * (0.78 + 0.23 * self.ramp(3.7, 5.6) - 0.58 * self.lower());
        let yaw = self.door().bearing() - 72.
            + 53. * entry
            + 13. * sky
            + if c.tarp {
                0.
            } else {
                14. * self.ramp(9.3, 12.4) * (1. - sky)
            };
        let range = (2.65 + 0.95 * entry + 2.6 * sky)
            .max((1.85 + 1.25 * entry + 1.4 * sky) / aspect.max(0.35));
        (
            focus,
            yaw,
            range,
            range * (0.26 - 0.18 * entry) * (1. - sky),
            -2. + 40. * sky,
        )
    }

    // Only the captured glow survives the start of sleep. The real fire is
    // already out, so skipping, reloading or a change in weather is safe.
    pub fn draw_hearth(self, parts: &mut Vec<Part>, wind: Vec2) -> [f32; 4] {
        let Some(fire) = self.camp.hearth else {
            return [0.; 4];
        };
        let power = if self.quenched {
            0.
        } else {
            1. - self.ramp(1.45, 3.2)
        };
        let mut mesh = Mesh(parts);
        mesh.hearth(fire, self.time, v(wind.x, 0., wind.y), power);
        if self.by_fire && self.time < 4.6 {
            let (feet, yaw) = self.actor();
            let facing = Mat3::from_rotation_y(yaw.to_radians());
            let cup = feet + facing * (self.cup() * v(-1., 1., 1.));
            let tilt = facing * Mat3::from_rotation_x(self.pour() * 1.85);
            let scale = 1. - self.ramp(4., 4.6);
            mesh.shape(
                cup,
                tilt * Mat3::from_diagonal(v(0.092, 0.088, 0.092) * scale),
                0x92c1be,
                12.,
            );
            let lip = cup + tilt.y_axis * 0.092;
            for i in 0..24 {
                let t = (i as f32 / 24. + self.time * 2.7).fract();
                let release = self.time - 0.37 * t;
                if (1.36..3.12).contains(&release) {
                    let splash =
                        lip.lerp(fire + Vec3::Y * 0.17, t) + Vec3::Y * (0.56 * t * (1. - t));
                    mesh.ball(splash, v(0.016, 0.025, 0.016), 0x688195, 7.);
                }
            }
        }
        (fire + Vec3::Y * 0.38).extend(power).to_array()
    }

    pub fn steam(self, parts: &mut Vec<Part>, wind: Vec2) {
        let Some(fire) = self.camp.hearth else { return };
        if !self.by_fire || !(1.6..5.5).contains(&self.time) {
            return;
        }
        let mut mesh = Mesh(parts);
        for i in 0..28 {
            let k = i as f32;
            let t = (self.time - 1.6 - k * 0.055) / 2.4;
            if (0. ..1.).contains(&t) {
                let (s, c) = (k * 2.4).sin_cos();
                let p = fire
                    + v(0.17 * s, 0.23 + t * 1.14, 0.17 * c)
                    + v(wind.x, 0., wind.y) * t * t * 0.23;
                mesh.ball(
                    p,
                    Vec3::splat(0.06 + t * 0.16),
                    0xe2e6ef,
                    13. + 0.46 * (1. - t).powi(2),
                );
            }
        }
    }
}
