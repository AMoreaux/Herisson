//! A camera and a performance driven by the existing pitch timer.
//! Only the last few seconds by the hearth run after the timer reaches zero.
use super::{smoothstep, v, Departure, Mat3, Part, Shelter, Vec3};
use glam::Mat4;
use pyren3d_terrain::trail_mode::{
    anim::AnimWeights,
    skeleton::{Pose, Rig},
};

#[derive(Clone, Copy)]
pub struct Installation {
    camp: Shelter,
    sunset_ms: f64,
    progress: f32,
    pub linger: f32,
    calm: bool,
}

impl Installation {
    pub const END: f32 = 4.;

    pub fn new(camp: Shelter, sunset_ms: f64) -> Self {
        Self {
            camp,
            sunset_ms,
            progress: 0.,
            linger: 0.,
            calm: false,
        }
    }

    pub fn advance(&mut self, camp: Shelter, calm: bool, dt: f32) -> bool {
        self.camp = camp;
        self.calm = calm;
        // Smooth the 1 s inventory ticks without anticipating completion.
        self.progress += (camp.kit.progress - self.progress) * (1. - (-6. * dt).exp());
        if camp.kit.progress >= 1. {
            self.linger += dt;
        }
        self.linger >= Self::END
    }

    pub(crate) fn progress(self) -> f32 {
        self.progress
    }

    /// The public channel never carries the actual pitch, kit or clock.
    /// Use a neutral reference shelter only for the existing arm contacts.
    pub(crate) fn companion_pose(rig: &Rig, phase: f32, folding: bool) -> Option<Pose> {
        let kit = pyren3d_terrain::aventure::pack::CampView {
            shelter: "tente-trek",
            site: Some(0),
            progress: if folding { 1. } else { phase },
            duvet: None,
            cooking: false,
            lantern: None,
            pad: None,
        };
        let camp = Shelter::place(kit, false, glam::Vec2::ZERO, 0., |_| Some(0.))?;
        if folding {
            let mut departure = Departure::new(camp)?;
            departure.elapsed = f64::from(phase) * Departure::DURATION;
            Some(departure.pose(rig, Vec3::ZERO))
        } else {
            let mut pitch = Self::new(camp, 0.);
            pitch.progress = phase;
            Some(pitch.pose(rig))
        }
    }

    pub fn scene_ms(self) -> f64 {
        // Only the scene crosses sunset. The actual adventure clock runs as usual.
        self.sunset_ms + (f64::from(self.progress()) * 106. - 90.) * 60_000.
    }

    fn ramp(self, start: f32, end: f32) -> f32 {
        smoothstep(start, end, self.progress)
    }

    // Follow the same shoulder strap in both directions. Once the pack
    // touches the ground it stays beside the door, even at the hearth.
    fn unpack(self) -> Departure {
        Departure {
            camp: self.camp,
            elapsed: 8.35 - 3.05 * f64::from(self.ramp(0., 0.065)),
        }
    }

    fn toward_fire(self) -> f32 {
        if self.camp.hearth.is_some() {
            self.ramp(0.88, 0.92)
        } else {
            0.
        }
    }

    pub fn actor(self) -> (Vec3, f32) {
        let start = self.unpack().door();
        let yaw = self.unpack().bearing();
        let Some(fire) = self.camp.hearth else {
            return (start, yaw);
        };
        let t = self.toward_fire();
        let at = fire + self.camp.axes * v(0.68, 0., 0.68);
        (start.lerp(at, t), yaw + 45. * t)
    }

    pub fn bag(self, back: Mat4) -> Mat4 {
        let (at, yaw) = self.actor();
        self.unpack().bag_at_door((at, yaw), back)
    }

    pub fn shot(self, aspect: f32) -> (Vec3, f32, f32) {
        let (at, _) = self.actor();
        let wide = self.ramp(0.04, 0.21) * (1. - self.ramp(0.76, 0.94));
        let fire = self.toward_fire();
        let focus = at
            .lerp(self.camp.base, 0.65 * wide)
            .lerp(self.camp.hearth.unwrap_or(at), 0.52 * fire);
        let height = 1.02 - 0.36 * self.bend() + 0.31 * wide;
        let yaw = self.unpack().bearing() + 92. - 134. * self.ramp(0.08, 0.94);
        let width = 2.65 + 2.8 * wide;
        let distance = (2.9 + 1.45 * wide).max(width / aspect.max(0.35));
        (focus + Vec3::Y * height, yaw, distance)
    }

    fn rise(self) -> f32 {
        self.ramp(0.24, 0.62)
    }

    fn bend(self) -> f32 {
        if self.progress < 0.065 {
            return self.unpack().bend();
        }
        let work = 1. - 0.85 * self.rise() + 0.85 * self.ramp(0.63, 0.76);
        // Keep knees outside the stone ring and lean back once the tinder catches.
        let kindle = self.toward_fire() * self.ramp(0.92, 0.96) * (1. - 0.19 * self.glow());
        work * (1. - self.ramp(0.82, 0.88)) + kindle
    }

    pub fn glow(self) -> f32 {
        smoothstep(0., 1.65, self.linger)
    }

    pub fn draw(self, parts: &mut Vec<Part>) {
        if self.progress < 0.065 {
            self.unpack().draw(parts);
            return;
        }
        let mut fly = self.camp;
        // Unroll from the seam in the hiker's hands, then tension the
        // fabric over the poles and finally attach the lines.
        let spread = self.ramp(0.065, 0.24);
        let depth = 0.075 + 0.925 * spread;
        fly.base += fly.axes.z_axis * fly.size.z * (1. - depth);
        fly.axes *= Mat3::from_diagonal(v(0.34 + 0.66 * spread, 0.09 + 0.91 * self.rise(), depth));
        if fly.kit.progress < 1. {
            fly.kit.progress = 0.72 + 0.15 * self.ramp(0.73, 0.81);
        }
        fly.draw_bedding(parts, false, 0., smoothstep(0., 3.2, self.linger));
    }

    pub fn pose(self, rig: &Rig) -> Pose {
        if self.progress < 0.065 {
            return self.unpack().pose(rig, self.unpack().door());
        }
        let fire = self.toward_fire();
        let walk = if self.camp.hearth.is_some() {
            self.ramp(0.87, 0.885) * (1. - self.ramp(0.915, 0.93))
        } else {
            0.
        };
        let phase = self.progress * 36. + self.linger * 0.33;
        let mut pose = rig.blend(
            AnimWeights {
                idle: 1. - f64::from(walk),
                walk: walk.into(),
                ..AnimWeights::IDLE
            },
            [phase, fire, fire, fire],
        );
        let reach = 1. - self.ramp(0.82, 0.88) + fire * self.ramp(0.92, 0.96);
        if reach > 0. {
            rig.pack_shelter(&mut pose, self.bend(), reach, |_| {
                [1., -1.].map(|side| {
                    let pull = (phase * 2.7 + side).sin();
                    if fire > 0. {
                        // Pull both hands back from the kindling as it catches.
                        let strike = if self.calm {
                            self.ramp(0.98, 1.) * (1. - smoothstep(0., 0.55, self.linger))
                        } else {
                            0.
                        };
                        let lift = smoothstep(0., 1.15, self.linger);
                        return v(
                            side * (0.12 - 0.065 * strike),
                            0.29 - 0.1 * strike + 0.24 * lift,
                            0.49 + 0.26 * strike - 0.05 * lift,
                        );
                    }
                    let height = 0.15
                        + (self.camp.size.y - 0.22) * self.rise() * (1. - self.ramp(0.63, 0.76));
                    v(
                        side * (0.18 + 0.08 * pull),
                        height + 0.065 * pull,
                        0.55 + 0.11 * pull,
                    )
                })
            });
        }
        pose
    }
}
