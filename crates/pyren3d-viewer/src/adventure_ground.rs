//! Local pose contacts only. Never change the trail's height or speed.
//! Stones come from the same instance lists as the draw calls.
use glam::{Mat4, Vec2, Vec3};

#[derive(Clone, Copy)]
pub struct Stone {
    pub base: Vec3,
    pub size: f32,
    pub rise: f32,
}

impl Stone {
    pub fn block(base: Vec3, size: f32, variant: usize, noise: f32, detailed: bool) -> Self {
        // Unit diameter and top of the flattened icosphere in block_mesh.
        // Match the vertical stretch of vegetation.wgsl, ignoring facet noise.
        let stretch = if detailed {
            0.36 + 0.66 * noise
        } else {
            0.8 + 0.4 * noise
        };
        Self {
            base,
            size,
            rise: 0.68 * (0.6 + 0.08 * variant.min(2) as f32) * size * stretch,
        }
    }
    fn centre(self) -> Vec2 {
        Vec2::new(self.base.x, self.base.z)
    }
}

pub fn tread(stones: &[Stone], at: Vec2, ground: f32) -> f32 {
    let mut top = ground;
    for stone in stones {
        if stone.size > 0.38 {
            continue;
        }
        let d2 = at.distance_squared(stone.centre());
        let r2 = (0.45 * stone.size).powi(2);
        if d2 >= r2 || (ground - stone.base.y).abs() > stone.size * 0.55 {
            continue;
        }
        let crest = stone.base.y + stone.rise * (1. - d2 / r2).sqrt();
        top = top.max(crest);
    }
    top.min(ground + 0.19)
}

/// Local X is the long axis of dead_tree_trunk_02.mesh.
#[derive(Clone, Copy)]
pub struct Log {
    pub base: Vec3,
    pub length: f32,
    pub yaw: f32,
    pub slope: Vec2,
}
impl Log {
    pub fn clearance(self, at: Vec2, ground: f32) -> f32 {
        let (s, c) = self.yaw.sin_cos();
        let axis = Vec2::new(c, s);
        let d = at - Vec2::new(self.base.x, self.base.z);
        let side = d - axis * d.dot(axis).clamp(-0.49 * self.length, 0.49 * self.length);
        let r = 0.11 * self.length;
        let w = 1. - pyren3d_terrain::vegetation::smoothstep(r * 0.75, r + 0.16, side.length());
        let lift = self.base.y + self.slope.dot(d) + 0.16 * self.length + 0.035 - ground;
        ground + w * lift.clamp(0., 0.35)
    }
}

/// A nearby top must support the heel as well as the forefoot. Leave high
/// boulders and the smallest loose pebbles out of the landing targets.
pub fn ford_step(stones: &[Stone], at: Vec2) -> Vec2 {
    let mut best = None;
    let mut avoid = Vec2::ZERO;
    for stone in stones {
        let delta = stone.centre() - at;
        let d = delta.length();
        if (0.25..=0.38).contains(&stone.size) && stone.rise <= 0.19 && d < 0.205 {
            if best.is_none_or(|(dist, _)| d < dist) {
                best = Some((d, delta));
            }
        } else if stone.size > 0.38 || stone.size < 0.25 {
            let radius = 0.12 + 0.46 * stone.size;
            if d < radius {
                avoid -= delta.normalize_or_zero() * (radius - d);
            }
        }
    }
    best.map_or(avoid, |(_, delta)| delta)
        .clamp_length_max(0.14)
}

/// Return the height and setback of a reachable seat under the hips.
/// Avoid isolated steep edges, the standing boots and inaccessible summits.
pub fn seat(stones: &[Stone], inverse: Mat4) -> Option<(f32, f32)> {
    stones.iter().find_map(|s| {
        let c = inverse.transform_point3(s.base);
        let back = (-c.z).clamp(0.28, 0.43);
        let d = Vec2::new(c.x, c.z + back).length();
        let radius = s.size * 0.47;
        if s.size < 0.65 || d > 0.75 * radius || -c.z < radius + 0.035 {
            return None;
        }
        let y = c.y + s.rise * (1. - (d / radius).powi(2)).sqrt();
        (0.34..0.59).contains(&y).then_some((y, back))
    })
}

#[derive(Default)]
pub struct Brace {
    anchor: Option<Vec3>,
    amount: f32,
}

impl Brace {
    // A hand stays on one world-space point through the support. A turn
    // or a teleport releases it instead of reaching across the torso.
    pub fn advance(
        &mut self,
        dt: f32,
        model: Mat4,
        stones: &[Stone],
        rock: bool,
        relative: impl Fn(f32, f32) -> f32,
    ) -> Option<(Vec3, f32)> {
        let inverse = model.inverse();
        let reachable = |p: Vec3| {
            (0.24..0.67).contains(&p.x.abs())
                && (-0.17..0.54).contains(&p.z)
                && (0.78..1.35).contains(&p.y)
                && (p - Vec3::new(0.18 * p.x.signum(), 1.39, 0.)).length() < 0.66
        };
        if let Some(at) = self.anchor {
            let p = inverse.transform_point3(at);
            if reachable(p) {
                let fade = (p.z + 0.17).min(0.67 - p.x.abs()) * 9.;
                self.amount = (self.amount + dt * 7.).min(fade).min(1.);
                return Some((p, self.amount));
            }
            *self = Self::default();
        }
        let mut candidate = None;
        for stone in stones.iter().filter(|s| s.size > 1.3) {
            let centre = inverse.transform_point3(stone.base);
            let dir = Vec2::new(centre.x, centre.z);
            // Keep the walk corridor clear. Only a shoulder of a visible
            // block can support the hand, never the top of a hidden rock.
            if dir.length() - 0.6 * stone.size < 0.13 {
                continue;
            }
            let edge = dir - dir.normalize_or_zero() * (stone.size * 0.4);
            let p = Vec3::new(edge.x, centre.y + stone.rise * 0.74, edge.y);
            if reachable(p) && p.z > 0. {
                candidate = Some(p);
                break;
            }
        }
        if candidate.is_none() && rock {
            'side: for x in [0.46, -0.46, 0.56, -0.56] {
                for z in [0.31, 0.12] {
                    let p = Vec3::new(x, relative(x, z) + 0.029, z);
                    if reachable(p) {
                        candidate = Some(p);
                        break 'side;
                    }
                }
            }
        }
        let p = candidate?;
        self.anchor = Some(model.transform_point3(p));
        self.amount = (dt * 7.).clamp(0., 1.);
        Some((p, self.amount))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn log_ford_and_rock_use_rendered_geometry() {
        let log = Log {
            base: Vec3::ZERO,
            length: 1.75,
            yaw: 0.,
            slope: Vec2::ZERO,
        };
        assert!(log.clearance(Vec2::new(0.5, 0.), 0.) > 0.25);
        assert_eq!(log.clearance(Vec2::Y, 0.), 0.);
        let at = Vec2::new(0.11, 0.);
        let step = Stone::block(Vec3::ZERO, 0.33, 1, 0.6, true);
        assert_eq!(ford_step(&[step], at), -at);
        assert_eq!(ford_step(&[step], Vec2::Y), Vec2::ZERO);
        let rock = Stone {
            base: Vec3::new(0., 0., -0.64),
            size: 1.1,
            rise: 0.51,
        };
        assert!(seat(&[rock], Mat4::IDENTITY).is_some());
        assert!(seat(&[rock], Mat4::from_rotation_y(std::f32::consts::PI)).is_none());
    }
    #[test]
    fn one_shoe_can_rest_on_a_block_but_not_through_snow_or_across_a_ledge() {
        let b = Stone::block(Vec3::new(0.12, 1., 0.), 0.25, 1, 0.5, false);
        assert!(tread(&[b], b.centre(), 1.) > 1.1);
        assert_eq!(tread(&[b], Vec2::new(-0.12, 0.), 1.), 1.);
        assert_eq!(tread(&[b], b.centre(), 1.3), 1.3);
        assert_eq!(tread(&[b], b.centre(), 0.), 0.);
    }
    #[test]
    fn palm_tracks_a_fixed_point_until_the_body_passes_it() {
        let mut b = Brace::default();
        let step = |z, arm: &mut Brace, rock| {
            arm.advance(
                0.06,
                Mat4::from_translation(Vec3::Z * z),
                &[],
                rock,
                |x, _| if x > 0. { 1.06 } else { 0. },
            )
        };
        assert!(step(0., &mut b, false).is_none());
        let (p, a) = step(0., &mut b, true).unwrap();
        let (q, w) = step(0.18, &mut b, true).unwrap();
        assert!(w > a && (p - q - Vec3::Z * 0.18).length() < 1e-5);
        assert!(step(1., &mut b, false).is_none());
        // The shoulder of the first block lies 75 cm from the arm root.
        // A closer block higher on the slope is within reach.
        let far = Stone::block(Vec3::new(-1.5, 0.34, 0.45), 2.1, 1, 0.62, true);
        assert!(b
            .advance(0.06, Mat4::IDENTITY, &[far], false, |_, _| 0.)
            .is_none());
        let rock = Stone {
            base: Vec3::new(-1.355, 0.505, 0.39),
            ..far
        };
        assert!(
            b.advance(0.06, Mat4::IDENTITY, &[rock], false, |_, _| 0.)
                .unwrap()
                .0
                .x
                < 0.
        );
    }
}
