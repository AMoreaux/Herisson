// One local corridor is transported from the entrance valley to the exit.
// Distances are arc lengths, shared by the runner, the lens and the rock mesh.
use super::{
    crossing::{COUNT, DURATION, SPEED},
    *,
};

pub const EDGE: f64 = 4. * SPEED;
pub const MOUTH: f64 = 6.4;

#[derive(Clone, Copy, Debug)]
pub struct Passage {
    pub gate: usize,
    pub seconds: f64,
    pub anchor: DVec2,
    pub rotation: f64,
}

fn forward(a: f64) -> DVec2 {
    DVec2::new(a.sin(), a.cos())
}

impl Passage {
    // A shallow turn off the path followed by a blind bend inside the rock.
    // The change of valley happens while the outside is occluded on both sides.
    fn local(gate: usize, s: f64) -> (DVec2, f64) {
        let sign = if gate % 4 < 2 { 1. } else { -1. };
        let turn = sign * (0.68 + 0.07 * (gate % 4) as f64);
        let elbow = sign * (2.28 + 0.05 * (gate % 3) as f64);
        let mut p = DVec2::ZERO;
        let mut heading = 0.;
        let mut last = -EDGE;
        for (end, angle) in [(-11., 0.), (-6.8, turn), (-3.6, 0.), (3.6, elbow)] {
            let len = end - last;
            let d = (s - last).min(len);
            if angle == 0. {
                p += forward(heading) * d;
            } else {
                let a = angle * d / len;
                p += forward(heading + 0.5 * a) * (2. * (0.5 * a).sin() * len / angle);
                heading += a;
            }
            if s <= end {
                return (p, heading);
            }
            last = end;
        }
        (p + forward(heading) * (s - last), heading)
    }
    pub fn pose(self, s: f64) -> (DVec2, f64) {
        let (pos, a) = Self::local(self.gate, s);
        let (sin, cos) = self.rotation.sin_cos();
        (
            DVec2::new(cos * pos.x + sin * pos.y, cos * pos.y - sin * pos.x),
            a + self.rotation,
        )
    }
    pub fn mouth(self) -> DVec2 {
        self.anchor + self.pose(MOUTH * self.seconds.signum()).0
    }
    pub fn runner(self) -> (DVec2, f64) {
        self.pose(self.seconds * SPEED)
    }
    pub fn eye(self) -> DVec2 {
        self.pose(self.seconds * SPEED - 3.55).0
    }
    pub fn depth(self) -> f64 {
        1. - ease(self.seconds.abs(), 0.55, 2.6)
    }
    pub fn follow(self) -> f64 {
        1. - ease(self.seconds.abs(), 4., 9.2)
    }
    pub fn inside(self) -> bool {
        self.seconds.abs() <= 4.
    }
}

impl Journey {
    pub fn passage(&self) -> Option<Passage> {
        if self.story != Story::Crossing {
            return None;
        }
        let t = self.seconds();
        let gate = (t / DURATION).round() as usize;
        let cut = gate as f64 * DURATION;
        let seconds = t - cut;
        if gate == 0 || gate >= COUNT || seconds.abs() > 9.2 {
            return None;
        }
        let start = if seconds < 0. { -4. } else { 4. };
        let at = cut + start;
        let anchor = self.position_at(at, 0.);
        let tangent = self.position_at(at, 2.) - self.position_at(at, -2.);
        let (p, a) = Passage::local(gate, start * SPEED);
        let rotation = tangent.x.atan2(tangent.y) - a;
        let (sin, cos) = rotation.sin_cos();
        Some(Passage {
            gate,
            seconds,
            anchor: anchor - DVec2::new(cos * p.x + sin * p.y, cos * p.y - sin * p.x),
            rotation,
        })
    }
}
