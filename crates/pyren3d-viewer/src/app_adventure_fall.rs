//! Real-time contact and recovery between the committed incident and its prompt.
//! A skid never earns metres, training credit or a GPS waypoint.
use super::App;
use glam::{DVec2, Quat, Vec3};
use pyren3d_terrain::{aventure::Fall, trail_mode::speed::Terrain, vegetation::smoothstep};

#[derive(Clone, Copy)]
pub(in crate::app) struct Motion {
    pub kind: Fall,
    t: f32,
    speed: f64,
    pub normal: Vec3,
    pub side: f32,
}

impl Motion {
    pub fn new(kind: Fall, speed: f64, side: f32) -> Self {
        Self {
            kind,
            t: 0.,
            speed: speed.min(2.5),
            normal: Vec3::Y,
            side,
        }
    }
    pub fn grounded(self) -> bool {
        self.kind == Fall::Slide && self.t >= 2.8
    }
    pub fn weight(self) -> f32 {
        let t = self.t;
        match self.kind {
            Fall::Stumble => smoothstep(0., 0.22, t) * (1. - smoothstep(0.26, 0.87, t)),
            Fall::Injury => smoothstep(0., 0.48, t) * (1. - smoothstep(1.05, 2.25, t)),
            Fall::Slide => smoothstep(0., 0.44, t),
        }
    }
    pub fn alignment(self) -> Quat {
        if self.kind == Fall::Stumble {
            return Quat::IDENTITY;
        }
        Quat::IDENTITY.slerp(Quat::from_rotation_arc(Vec3::Y, self.normal), self.weight())
    }
    pub fn impact(self) -> f32 {
        let elapsed = (self.t - 0.44).max(0.);
        (elapsed * 19.).sin() * (-elapsed * 5.).exp()
    }
    pub fn prone(self) -> f32 {
        smoothstep(0.38, 0.74, self.t) * self.weight()
    }
}

impl App {
    pub(super) fn animate_fall(&mut self, dt: f64) -> bool {
        let Some(a) = self.trail.adventure.as_ref() else {
            return false;
        };
        let Some(mut motion) = a.fall else {
            return false;
        };
        if motion.grounded() {
            if a.journey.distress_cause(&a.physio.run).is_none() {
                self.trail.adventure.as_mut().unwrap().fall = None;
            }
            return false;
        }
        if a.playback.paused() || super::ui::page_hidden() {
            return true;
        }
        let duration = match motion.kind {
            Fall::Stumble => 0.9,
            Fall::Injury => 2.3,
            Fall::Slide => 2.8,
        };
        let mut remaining = if self.weather.reduced {
            duration
        } else {
            dt.min(0.12)
        };
        let mut p = DVec2::new(self.trail.free.x, self.trail.free.y);
        let world = self.trail_world();
        while remaining > 0. && motion.t < duration as f32 {
            let h = remaining.min(1. / 60.);
            remaining -= h;
            motion.t += h as f32;
            if motion.kind == Fall::Stumble || motion.t < 0.14 {
                continue;
            }
            let height = |p: DVec2| world.height(p.x, p.y).map(f64::from);
            let gradient = |d: DVec2| Some((height(p - d)? - height(p + d)?) * 0.5);
            let (Some(dx), Some(dy)) = (gradient(DVec2::X), gradient(DVec2::Y)) else {
                continue;
            };
            let downhill = DVec2::new(dx, dy);
            motion.normal = Vec3::new(dx as f32, 1., dy as f32).normalize();
            let grade = downhill.length();
            let sliding = motion.kind == Fall::Slide;
            let friction = if sliding { 0.24 } else { 0.72 };
            let acceleration = 9.81 * (grade - friction) / (1. + grade * grade).sqrt();
            motion.speed =
                (motion.speed + acceleration * h).clamp(0., if sliding { 5. } else { 1.8 });
            if grade < 0.06
                || (!sliding && motion.t > 0.7)
                || a.orders.is_some()
                || a.party.size() > 1
            {
                continue;
            }
            let step = motion.speed * h / (1. + grade * grade).sqrt();
            let dest = p + downhill.normalize() * step;
            if !world.in_bounds(dest.x, dest.y)
                || world.in_water(dest.x, dest.y)
                || world.in_glacier(dest.x, dest.y) != world.in_glacier(p.x, p.y)
                || world.wall_hit(p.to_array(), dest.to_array()).is_some()
                || !matches!((height(p),height(dest)),(Some(from),Some(to)) if to<=from && from-to<0.35)
                || a.journey
                    .blocked(&a.physio.run, p.to_array(), dest.to_array())
                    .is_some()
            {
                motion.speed = 0.;
                continue;
            }
            p = dest;
        }
        let done = motion.t >= duration as f32;
        self.trail.adventure.as_mut().unwrap().fall =
            (!done || motion.grounded()).then_some(motion);
        self.trail.free.x = p.x;
        self.trail.free.y = p.y;
        self.trail.free.speed = 0.;
        self.trail_place_free();
        if done {
            self.adventure_checkpoint();
        }
        true
    }
}
