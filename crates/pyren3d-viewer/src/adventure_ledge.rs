//! A visual traverse inferred from the drawn relief, never a walking permission.
use glam::Vec2;
use pyren3d_terrain::vegetation::smoothstep;

#[derive(Default)]
pub struct Ledge {
    elapsed: Option<f32>,
    strength: f32,
    blend: f32,
    candidate: f32,
    seconds: f32,
}

// Positive means the drop is on the walker's right. A ridge, a gully,
// an isolated cliff edge or a missing tile cannot supply both sides.
pub fn traverse(course: f32, height: impl Fn(Vec2) -> Option<f32>) -> f32 {
    let (s, c) = course.to_radians().sin_cos();
    let along = Vec2::new(s, c);
    let cross = Vec2::new(c, -s) * 2.;
    let Some(h) = height(Vec2::ZERO) else {
        return 0.;
    };
    if ![along, -along]
        .into_iter()
        .all(|p| height(p).is_some_and(|y| (y - h).abs() < 0.38))
    {
        return 0.;
    }
    let (Some(left), Some(right)) = (height(-cross), height(cross)) else {
        return 0.;
    };
    if left - h > 1.35 && h - right > 1.7 {
        1.
    } else if right - h > 1.35 && h - left > 1.7 {
        -1.
    } else {
        0.
    }
}

impl Ledge {
    pub fn advance(&mut self, dt: f32, side: f32) {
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
        smoothstep(0., 0.42, self.blend.abs())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn vertigo_braces_then_looks_then_reveals_and_releases_once() {
        for side in [-1., 1.] {
            let mut l = Ledge::default();
            for _ in 0..70 {
                l.advance(1. / 60., side);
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
                l.advance(1. / 60., 0.);
                l.exposure(1. / 60., |_| unreachable!());
            }
            assert!(l.elapsed.is_none());
        }
    }

    #[test]
    fn only_a_cross_slope_has_a_wall_and_a_drop() {
        let h = |p: Vec2| Some(-p.x);
        assert_eq!(traverse(0., h), 1.);
        assert_eq!(traverse(180., h), -1.);
        assert_eq!(traverse(90., h), 0.);
        assert_eq!(traverse(0., |p| Some(-p.x.abs())), 0.);
        assert_eq!(traverse(0., |p| Some(-p.x.max(0.))), 0.);
        assert_eq!(traverse(0., |p| (p.x < 1.).then_some(-p.x)), 0.);
        assert_eq!(traverse(0., |p| Some(-0.4 * p.x)), 0.);
    }

    #[test]
    fn stow_then_turn_ignore_a_seam_and_unfold_on_exit() {
        for fps in [20, 60] {
            let mut l = Ledge::default();
            let dt = 1. / fps as f32;
            for _ in 0..fps / 10 {
                l.advance(dt, 1.);
            }
            assert_eq!(l.folded(), 0.);
            for _ in 0..fps * 2 {
                l.advance(dt, 1.);
            }
            assert_eq!(l.turn(), 1.);
            l.advance(dt, 0.);
            assert_eq!(l.turn(), 1.);
            for _ in 0..fps * 3 {
                l.advance(dt, -1.);
            }
            assert_eq!(l.turn(), -1.);
            for _ in 0..fps * 2 {
                l.advance(dt, 0.);
            }
            assert_eq!(l.folded(), 0.);
        }
    }
}
