//! Local handholds. Keep a loaded hand in world space until the next reach.
use glam::{Mat4, Vec3};
use pyren3d_terrain::vegetation::smoothstep;

#[derive(Default)]
pub struct Scramble {
    progress: f32,
    holds: [Option<Vec3>; 2],
    cycles: [f32; 2],
}

impl Scramble {
    pub fn advance(&mut self, dt: f32, uphill: bool, poles: bool) {
        let target = if uphill { 1. } else { 0. };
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
            if cycle < self.cycles[i] {
                self.holds[i] = None;
            }
            self.cycles[i] = cycle;
            let swing = smoothstep(0.38, 0.98, cycle);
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
            wrist
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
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
