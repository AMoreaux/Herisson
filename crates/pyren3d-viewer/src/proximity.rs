//! Small, authored high-mountain passages. Distances are in local metres.
//! These silhouettes are illustrative and never change navigation or heights.
use glam::Vec2;
use pyren3d_terrain::vegetation::CandidateRng;

pub struct Pass {
    pub lon: f64,
    pub lat: f64,
    // Centreline from the local OSM trail, north approach to south exit.
    axis: &'static [[f32; 2]],
    // Along-path distance, signed lateral offset, width and vertical scale.
    faces: &'static [[f32; 4]],
    seed: u64,
    pub ridge: bool,
}

pub const PASSES: &[Pass] = &[
    Pass {
        lon: 0.64119,
        lat: 42.69266,
        axis: &[
            [-14.76, 17.77],
            [-7.38, 11.11],
            [-2.46, 4.44],
            [0., 0.],
            [-0.82, -3.33],
            [-2.46, -6.67],
            [-2.46, -10.],
            [-1.64, -11.11],
            [2.46, -13.33],
            [4.10, -15.55],
            [4.10, -18.88],
        ],
        faces: &[
            [5., -7.5, 6.8, 1.3],
            [10., -7., 8., 1.9],
            [14., -5., 5.6, 2.4],
            [17., -4.2, 4.5, 3.1],
            [20., -3.4, 3.4, 3.5],
            [22., -3., 2.8, 2.8],
            [25., -4.4, 4.6, 2.4],
            [29., -6., 6.4, 1.6],
            [33., -6.2, 5.2, 1.1],
            [8., 7., 6.2, 1.2],
            [12., 5.6, 6., 1.7],
            [16., 4.7, 5.2, 2.1],
            [19., 3.8, 4., 2.9],
            [22., 3.3, 3.1, 3.6],
            [25., 4., 4., 2.7],
            [28., 5.4, 5.6, 2.1],
            [32., 7., 7.6, 1.4],
            [39., 6., 5., 1.2],
        ],
        seed: 0x56454e41,
        ridge: false,
    },
    Pass {
        lon: pyren3d_terrain::MAHOMET_START.0,
        lat: pyren3d_terrain::MAHOMET_START.1,
        axis: pyren3d_terrain::MAHOMET_AXIS,
        // Offset pairs leave alternating gaps to the two valleys.
        faces: &[
            [1.6, -3.3, 3.3, 1.1],
            [4.8, 2.55, 2.2, 0.84],
            [7.6, -2.85, 2.7, 1.12],
            [9.1, 3.9, 4.1, 1.26],
            [11.4, -3.7, 3.8, 1.04],
            [14.5, 2.36, 2., 0.93],
            [16.4, -2.55, 2.3, 0.82],
            [19., 3.55, 3.6, 1.34],
            [22., -3.95, 4.25, 1.21],
            [24., 2.8, 2.5, 0.97],
            [26.8, -2.65, 2.4, 1.23],
            [29.5, 3.9, 4., 1.16],
        ],
        seed: 0x4d41484f,
        ridge: true,
    },
];

#[derive(Debug, PartialEq)]
pub struct Stone {
    pub at: Vec2,
    pub width: f32,
    pub stretch: f32,
    pub yaw: f32,
    pub shade: f32,
    pub variant: Option<usize>, // None uses the connecting cliff mesh.
}

impl Pass {
    fn anchor(&self, mut along: f32, offset: f32) -> Vec2 {
        for pair in self.axis.windows(2) {
            let a = Vec2::from(pair[0]);
            let delta = Vec2::from(pair[1]) - a;
            let length = delta.length();
            if along <= length {
                let dir = delta / length;
                return a + dir * along + dir.perp() * offset;
            }
            along -= length;
        }
        unreachable!("pass station beyond centreline")
    }

    // A second course behind each bank, interrupted at the drainage
    // notches. Leave the exposed crest open on the Mahomet crossing.
    pub fn cornices(&self, tier: u8, mut emit: impl FnMut(Stone)) {
        let rows: &[(f32, f32, f32, f32)] = if self.ridge {
            &[
                (7., -7.5, 8., 1.),
                (14., -8., 8.5, 1.15),
                (22., 8., 8.5, 1.),
                (28., 7.5, 7., 0.9),
            ]
        } else {
            &[
                (6., -11., 10., 1.35),
                (13., -9., 9., 1.85),
                (20., -7., 8., 2.15),
                (29., -10., 9., 1.45),
                (36., -11., 9., 1.1),
                (8., 11., 10., 1.4),
                (15., 9., 9., 1.75),
                (21., 7.5, 8., 2.1),
                (31., 10., 10., 1.35),
                (38., 11., 9., 1.1),
            ]
        };
        for &(along, side, width, stretch) in rows {
            let at = self.anchor(along, side);
            // Average the centreline over a full slab. Offset curves can
            // reverse direction at a hairpin on the inside bank.
            let tangent =
                (self.anchor(along + 2., 0.) - self.anchor(along - 2., 0.)).normalize_or_zero();
            let dir = -side.signum() * tangent;
            let yaw = dir.y.atan2(dir.x);
            emit(Stone {
                at,
                width,
                stretch,
                yaw,
                shade: 0.32 + 0.12 * (along * 0.72).sin(),
                variant: None,
            });
            if tier < 2 {
                emit(Stone {
                    at: at + dir * width * 0.23 + dir.perp() * width * 0.17,
                    width: width * 0.77,
                    stretch: stretch * 0.83,
                    yaw: yaw + 0.26 * (along * 0.63).sin(),
                    shade: 0.58,
                    variant: None,
                });
            }
        }
    }

    pub fn visit(&self, tier: u8, mut emit: impl FnMut(Stone)) {
        let mut rng = CandidateRng::new(self.seed, 0, 0);
        for &[along, offset, width, stretch] in self.faces {
            emit(Stone {
                at: self.anchor(along, if self.ridge { offset * 0.88 } else { offset }),
                width,
                stretch: if self.ridge { stretch * 1.52 } else { stretch },
                yaw: (if offset > 0. { 1.57 } else { -1.57 }) + rng.next_f32() * 0.55,
                shade: rng.next_f32(),
                variant: Some(2),
            });
        }
        if self.ridge {
            // Low, embedded shards on the shoulders. Keep the highest
            // silhouette broken, never connect the two sides over the path.
            for i in 0..[56, 36, 18][usize::from(tier.min(2))] {
                let along = 30. * rng.next_f32();
                let width = 0.36 + 1.38 * rng.next_f32();
                let side = if i % 2 == 0 { 1. } else { -1. };
                let offset = side * (0.85 + 0.65 * width + 1.8 * rng.next_f32());
                emit(Stone {
                    at: self.anchor(along, offset),
                    width,
                    stretch: 0.66 + 0.46 * rng.next_f32(),
                    yaw: rng.next_f32() * 6.,
                    shade: rng.next_f32(),
                    variant: Some(i % 3),
                });
            }
            return;
        }
        // Bridge successive stations on the same bank. The ends extend
        // inside the outcrops and the buried skirt hides changes of slope.
        for pair in self.faces.windows(2) {
            let [a, side, w, h] = pair[0];
            let [b, next, w2, h2] = pair[1];
            if side * next <= 0. {
                continue;
            }
            let start = self.anchor(a, side);
            let end = self.anchor(b, next);
            let delta = end - start;
            let width = delta.length();
            if !(0.5..=9.).contains(&width) {
                continue;
            }
            emit(Stone {
                at: (start + end) * 0.5,
                width,
                stretch: 0.76 * (w * h).min(w2 * h2) / width,
                yaw: delta.y.atan2(delta.x),
                shade: 0.36 + 0.12 * side.signum(),
                variant: None,
            });
        }
        // Stable prefixes across quality changes. Chips cluster at the feet
        // of the walls, with the smallest stones closest to the trail.
        for i in 0..[144, 80, 32][usize::from(tier.min(2))] {
            let along = rng.next_f32() * 40.;
            let r = rng.next_f32();
            let width = 0.16 + r * r * 1.35;
            let offset =
                (1.03 + width * 0.74 + rng.next_f32() * 2.9) * if i % 2 == 0 { 1. } else { -1. };
            emit(Stone {
                at: self.anchor(along, offset),
                width,
                stretch: 0.66 + rng.next_f32() * 0.6,
                yaw: rng.next_f32() * std::f32::consts::TAU,
                shade: rng.next_f32(),
                variant: Some(i % 3),
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cornices_have_embedded_courses_and_bounded_cost() {
        for pass in PASSES {
            let mut all = Vec::new();
            pass.cornices(0, |s| all.push(s));
            assert!(!all.is_empty() && all.len() <= 20);
            let mut low = Vec::new();
            pass.cornices(2, |s| low.push(s));
            assert!(all.iter().step_by(2).eq(low.iter()));
            for pair in all.chunks_exact(2) {
                assert!(pair[0].at.distance(pair[1].at) < 0.4 * pair[0].width);
                assert!(pair[0].yaw.is_finite());
            }
        }
    }
    #[test]
    fn lower_tiers_preserve_pass_silhouette_and_positions() {
        for pass in PASSES {
            assert!(pass.lon.is_finite() && pass.lat.is_finite());
            let stones = |tier| {
                let mut all = Vec::new();
                pass.visit(tier, |s| all.push(s));
                all
            };
            let full = stones(0);
            let walls: Vec<_> = full.iter().filter(|s| s.variant.is_none()).collect();
            assert_eq!(
                walls.len(),
                if pass.ridge { 0 } else { pass.faces.len() - 2 }
            );
            for wall in walls {
                let half = Vec2::from_angle(wall.yaw) * wall.width * 0.5;
                for end in [wall.at - half, wall.at + half] {
                    assert!(full
                        .iter()
                        .any(|s| s.variant.is_some() && s.at.distance(end) < 0.001));
                }
            }
            assert!(full.len() <= 180);
            assert!(full.starts_with(&stones(1)));
            assert!(stones(1).starts_with(&stones(2)));
            assert!(full
                .iter()
                .all(|s| s.at.length() < 32. && s.width > 0. && s.variant.is_none_or(|v| v < 3)));
        }
    }
}
