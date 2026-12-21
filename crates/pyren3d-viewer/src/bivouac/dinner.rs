//! The simmer follows the inventory timer. Only the shot after the last
//! cooking tick has its own clock. The scene never edits the pack.
use super::{smoothstep, v, CampFire, Coffee, Departure, Installation, Mesh, Part, Shelter, Vec3};
use glam::Mat4;
use pyren3d_terrain::trail_mode::{
    anim::AnimWeights,
    skeleton::{Pose, Rig},
};

#[derive(Clone, Copy)]
pub enum Evening {
    Pitch(Installation),
    Dinner(Dinner),
    Bedtime(super::Bedtime),
}

impl Evening {
    pub fn actor(self) -> (Vec3, f32) {
        match self {
            Self::Pitch(s) => s.actor(),
            Self::Bedtime(s) => s.actor(),
            Self::Dinner(s) => s.actor(),
        }
    }

    pub fn scene_ms(self) -> f64 {
        match self {
            Self::Pitch(s) => s.scene_ms(),
            Self::Bedtime(s) => s.scene_ms(),
            Self::Dinner(s) => s.scene_ms(),
        }
    }

    pub fn pose(self, rig: &Rig) -> Pose {
        match self {
            Self::Pitch(s) => s.pose(rig),
            Self::Bedtime(s) => s.pose(rig),
            Self::Dinner(s) => s.pose(rig),
        }
    }

    pub fn bag(self, back: Mat4) -> Mat4 {
        match self {
            Self::Pitch(s) => s.bag(back),
            Self::Bedtime(s) => s.bag(back),
            Self::Dinner(s) => {
                // Leave room for the burner beside the entrance.
                let mut door = s.door();
                door.camp.base -= door.camp.axes * v(0.35, 0., 0.17);
                door.bag_at_door(s.actor(), back)
            }
        }
    }
}

#[derive(Clone, Copy)]
pub struct Dinner {
    camp: Shelter,
    soup: bool,
    sunset_ms: f64,
    duration: u32,
    progress: f32,
    seconds: f32,
    hearth: Option<Vec3>,
    pub served: f32,
}

struct Utensils {
    pot: Vec3,
    grip: Vec3,
    spoon: Vec3,
    tip: Vec3,
}

impl Dinner {
    pub const END: f32 = 18.;

    pub fn new(camp: Shelter, sunset_ms: f64, recipe: &str, duration: u32) -> Option<Self> {
        if duration == 0 || !camp.kit.cooking || camp.sleeping || camp.preview.is_some() {
            return None;
        }
        let soup = match recipe {
            "ration-soupe" => true,
            "ration-risotto" => false,
            _ => return None,
        };
        Some(Self {
            camp,
            soup,
            sunset_ms,
            duration,
            progress: 0.,
            seconds: 0.,
            hearth: None,
            served: 0.,
        })
    }

    pub fn advance(&mut self, mut camp: Shelter, remaining: u32, fire: CampFire, dt: f32) -> bool {
        if remaining == 0 {
            // Keep the stove on its sampled patch of ground after the meal
            // leaves the inventory. Choose a seat once, even if it starts raining.
            camp.stove = self.camp.stove;
            if self.served == 0. && fire == CampFire::Lit {
                self.hearth = camp.hearth;
            }
            self.served += dt;
        }
        self.camp = camp;
        self.seconds += dt;
        let done = 1. - remaining as f32 / self.duration as f32;
        self.progress += (done - self.progress) * (1. - (-5. * dt).exp());
        self.served >= Self::END
    }

    fn scene_ms(self) -> f64 {
        // Pick up where the pitch ended. The normal sky renderer supplies
        // the stars, the Moon and any obscuring clouds for this site and date.
        self.sunset_ms
            + (16. + 98. * f64::from(self.progress)) * 60_000.
            + f64::from(self.served) * 1000.
    }

    fn door(self) -> Departure {
        Departure {
            camp: self.camp,
            elapsed: 0.,
        }
    }

    fn travel(self) -> f32 {
        smoothstep(1.35, 3.65, self.served)
    }

    fn actor(self) -> (Vec3, f32) {
        let start = self.camp.stove + self.camp.axes.z_axis * 0.57;
        let t = self.travel();
        let (end, turn) = match self.hearth {
            Some(fire) => (fire + self.camp.axes * v(0.74, 0., 0.74), 45.),
            None => (self.door().door() + self.camp.axes * v(-0.17, 0., 0.65), 0.),
        };
        (start.lerp(end, t), self.door().bearing() + turn * t)
    }

    fn bend(self) -> f32 {
        0.94 * (1. - smoothstep(0.38, 1.55, self.served))
            + 0.65 * smoothstep(3.55, 4.85, self.served)
    }

    fn lift(self) -> f32 {
        smoothstep(0., 1.25, self.served)
    }

    fn bite(self) -> f32 {
        let t = (self.served - 5.).clamp(0., 9.9) % 3.3;
        smoothstep(0.3, 1.43, t) * (1. - smoothstep(1.74, 2.95, t))
    }

    // Work in the same mirrored model coordinates as the skeleton. The
    // left hand steadies the handle while the right stirs, lifts and tastes.
    fn utensils(self) -> Utensils {
        let (sin, cos) = (self.seconds * 2.45).sin_cos();
        let lift = self.lift();
        let pot = v(0., 0.30, 0.57).lerp(
            v(
                0.042,
                1.04 - 0.58 * self.bend() - 0.11 * smoothstep(3.55, 4.85, self.served),
                0.53,
            ),
            lift,
        );
        let grip = pot + v(0.17, 0.02, -0.05);
        let stir = v(0.060 * cos, 0.071 + 0.013 * sin, 0.060 * sin);
        let bite = self.bite();
        let tip = (pot + stir).lerp(v(-0.012, 1.04, 0.445), bite);
        let spoon = tip + v(-0.143, 0.19, -0.052).lerp(v(-0.162, -0.071, 0.115), bite);
        Utensils {
            pot,
            grip,
            spoon,
            tip,
        }
    }

    fn pose(self, rig: &Rig) -> Pose {
        let walk = smoothstep(1.2, 1.7, self.served) * (1. - smoothstep(3.3, 3.8, self.served));
        let phase = self.travel();
        let mut pose = rig.blend(
            AnimWeights {
                idle: 1. - f64::from(walk),
                walk: walk.into(),
                ..AnimWeights::IDLE
            },
            [self.seconds / rig.clips[0].duration, phase, phase, phase],
        );
        let u = self.utensils();
        // The rig targets the wrist, a palm short of the handle.
        rig.pack_shelter(&mut pose, self.bend(), 1., |_| {
            [u.grip - Vec3::Z * 0.066, u.spoon - Vec3::Z * 0.075]
        });
        pose
    }

    // The camera skims the rim, follows the pot, then looks up beyond the fire.
    pub fn shot(self, aspect: f32) -> (Vec3, f32, f32, f32, f32) {
        let (feet, _) = self.actor();
        let lift = self.lift();
        let wide = smoothstep(0.50, 0.98, self.progress);
        let sky = smoothstep(12.4, 17.7, self.served);
        let meal = smoothstep(1.25, 5., self.served) * (1. - sky);
        let seat = self.hearth.unwrap_or(feet);
        let focus = self.camp.stove.lerp(feet, lift).lerp(seat, 0.33 * meal)
            + self.camp.axes.z_axis * (0.18 * (1. - lift))
            + Vec3::Y * (0.54 + lift * (0.66 - 0.68 * self.bend()));
        let yaw = self.door().bearing() - 78. + 24. * self.progress - 24. * meal + 20. * sky;
        let range =
            (1.65 + 1.18 * wide + 2.95 * sky).max((1.35 + wide + 1.1 * sky) / aspect.max(0.35));
        (
            focus,
            yaw,
            range,
            range * (0.34 - 0.12 * lift) * (1. - sky),
            -1. + 33. * sky,
        )
    }

    fn world(self, point: Vec3) -> Vec3 {
        let (feet, yaw) = self.actor();
        let carried =
            feet + glam::Mat3::from_rotation_y(yaw.to_radians()) * (point * v(-1., 1., 1.));
        let on_stove = self.camp.stove + self.camp.axes * v(point.x, point.y, 0.57 - point.z);
        on_stove.lerp(carried, self.lift())
    }

    pub fn draw(self, parts: &mut Vec<Part>) {
        let mut shelter = self.camp;
        shelter.kit.cooking = false;
        shelter.draw(parts, false);
        let mut mesh = Mesh(parts);
        Shelter::burner(&mut mesh, self.camp.stove);
        let rim = self.camp.stove + Vec3::Y * 0.183;
        mesh.ball(rim, v(0.081, 0.015, 0.081), 0x879ea5, 0.);
        for radial in [Vec3::X, -Vec3::X, Vec3::Z, -Vec3::Z] {
            mesh.rod(
                rim + radial * 0.04,
                rim + radial * 0.112 + Vec3::Y * 0.046,
                0.014,
                0x5b6468,
            );
        }
        if self.served == 0. {
            mesh.ball(
                self.camp.stove + Vec3::Y * 0.211,
                v(0.093, 0.022, 0.091),
                0x51baff,
                7.,
            );
        }
        let u = self.utensils();
        let at = self.world(u.pot);
        let stew = if self.soup { 0xd66427 } else { 0xffd183 };
        mesh.ball(at, v(0.135, 0.073, 0.135), 0x819899, 12.);
        mesh.rod(
            at + Vec3::Y * 0.005,
            self.world(u.grip).lerp(at, -0.35),
            0.022,
            0xb38450,
        );
        let top = at + Vec3::Y * 0.076;
        mesh.ball(top, v(0.113, 0.009, 0.113), stew, 0.);
        for i in 0..14 {
            let k = i as f32;
            let (s, c) = (k * 2.4 + self.seconds * 0.38 * (1. - self.lift())).sin_cos();
            let tint = if i % 3 == 0 {
                0x51713a
            } else if self.soup {
                0x903b1b
            } else {
                0x955532
            };
            mesh.ball(
                top + v(s, 0., c) * k.sqrt() * 0.026 + Vec3::Y * 0.009,
                v(0.012, 0.006, 0.009),
                tint,
                0.,
            );
        }
        let tip = self.world(u.tip);
        let handle = self.world(u.spoon);
        mesh.rod(handle.lerp(tip, -0.37), tip, 0.013, 0xffcd86);
        mesh.ball(tip, v(0.034, 0.012, 0.024), 0xbb824a, 0.);
        if self.bite() > 0.05 {
            mesh.ball(tip + Vec3::Y * 0.011, v(0.025, 0.009, 0.019), stew, 0.);
        }
    }

    pub fn steam(self, wind: super::Vec2, temperature: f32, parts: &mut Vec<Part>) {
        let steam = Coffee {
            progress: self.progress,
            wind,
            temperature,
            seconds: self.seconds,
        };
        steam.steam_at(
            self.camp,
            self.world(self.utensils().pot) + Vec3::Y * 0.085,
            parts,
        );
    }
}
