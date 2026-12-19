//! A single inflated tube, swept across the span, around two quarter circles
//! and down to each foot. Split only the UVs at the printed panel boundaries.
use super::Gate;
use glam::{vec3 as v, Vec3};
use std::f32::consts::{FRAC_PI_2, PI};

#[repr(C)]
#[derive(Clone, Copy)]
#[cfg_attr(target_arch = "wasm32", derive(bytemuck::Pod, bytemuck::Zeroable))]
pub struct ArchVertex {
    pub pos: [f32; 3],
    pub normal: [f32; 3],
    pub uv: [f32; 2],
    pub focus: [f32; 3],
}

const RADIUS: f32 = 0.44;
const BEND: f32 = 1.10;
const HALF_SPAN: f32 = 3.8 - BEND;
const HALF_STEPS: usize = 16;

// A cross-section perpendicular to the centreline. The third profile
// coordinate is dr/ds, used to round the normals over welds and flared feet.
struct Ring {
    center: Vec3,
    outward: Vec3,
    normal_offset: Vec3,
    radius: f32,
    along: f32,
}

impl Gate {
    pub fn arch(&self) -> Vec<ArchVertex> {
        let mut mesh = Vec::with_capacity(14_000);
        // Keep the lintel level and the uphill post tall enough to run through.
        let uphill = self.bases[0].y.max(self.bases[1].y) - self.center.y;
        let join = 4.25 - RADIUS - BEND + (uphill - 0.85).max(0.);
        let offset = if self.finish { 0.5 } else { 0. };
        let span = HALF_SPAN;
        let r = RADIUS;
        let lintel = [
            (-span, r + 0.008, 0.),
            (-span + 0.013, r + 0.004, -0.46),
            (-span + 0.026, r, 0.),
            (span - 0.026, r, 0.),
            (span - 0.013, r + 0.004, 0.46),
            (span, r + 0.008, 0.),
        ];
        self.sweep(
            &mut mesh,
            1.,
            lintel.into_iter().map(|(x, radius, slope)| Ring {
                center: v(x, join + BEND, 0.),
                outward: Vec3::Y,
                normal_offset: -Vec3::X * slope,
                radius,
                along: x / (2. * span),
            }),
            |eye, x, t| [2. * offset + 0.5 - eye * x, t * 0.5],
        );

        for (foot, side) in self.bases.iter().zip([-1., 1.]) {
            // Carry the 8 mm raised weld around each end of the elbow.
            let elbow = (0..=20).map(|i| {
                let (angle, radius, slope) = match i {
                    0 => (0., r + 0.008, 0.),
                    1 => (0.013 / BEND, r + 0.004, -0.46),
                    2 => (0.026 / BEND, r, 0.),
                    18 => (FRAC_PI_2 - 0.026 / BEND, r, 0.),
                    19 => (FRAC_PI_2 - 0.013 / BEND, r + 0.004, 0.46),
                    20 => (FRAC_PI_2, r + 0.008, 0.),
                    _ => (FRAC_PI_2 * (i - 2) as f32 / 16., r, 0.),
                };
                let (sin, cos) = angle.sin_cos();
                let outward = v(side * sin, cos.max(0.), 0.);
                Ring {
                    // Use exactly the same endpoint as the post, including after
                    // f32 rounding of the bend radius and half-span.
                    center: if i == 20 {
                        v(side * 3.8, join, 0.)
                    } else {
                        v(side * span, join, 0.) + outward * BEND
                    },
                    outward,
                    normal_offset: v(-side * cos, sin, 0.) * slope,
                    radius,
                    along: angle / FRAC_PI_2,
                }
            });
            self.sweep(&mut mesh, side, elbow, |_, along, t| {
                [offset + 0.25 + 0.25 * t, 0.5 + 0.5 * along]
            });

            // Flare into a rolled rim. Extend the skirt below the sampled
            // ground so there is no daylight under the downhill edge.
            let h = join - (foot.y - self.center.y);
            let post = [
                (0., r + 0.008, 0.),
                (0.013, r + 0.004, -0.46),
                (0.026, r, 0.),
                (h - 0.50, r, 0.),
                (h - 0.42, r + 0.009, 0.20),
                (h - 0.18, r + 0.078, 0.24),
                (h - 0.13, r + 0.085, 0.),
                (h - 0.11, r + 0.096, 0.60),
                (h - 0.08, r + 0.111, 0.),
                (h - 0.045, r + 0.099, -0.55),
                (h - 0.025, r + 0.081, -0.25),
                (h, r + 0.075, 0.),
                (h + 0.38, r + 0.075, 0.),
            ];
            self.sweep(
                &mut mesh,
                side,
                post.into_iter().map(|(d, radius, slope)| Ring {
                    center: v(side * 3.8, join - d, 0.),
                    outward: Vec3::X * side,
                    normal_offset: Vec3::Y * slope,
                    radius,
                    along: (d / h).min(1.),
                }),
                |eye, along, t| {
                    let u = if eye == side { t } else { 1. - t };
                    [offset + 0.25 * u, 0.5 + 0.5 * along]
                },
            );
        }
        mesh
    }

    fn sweep(
        &self,
        mesh: &mut Vec<ArchVertex>,
        side: f32,
        profile: impl Iterator<Item = Ring> + Clone,
        uv: impl Fn(f32, f32, f32) -> [f32; 2],
    ) {
        // Split every ring into two semicircles. Each face has its own print
        // direction, and t measures fabric arc length, not projected height.
        let focus = (self.center + Vec3::Y * 1.15).to_array();
        for eye in [-1., 1.] {
            let mut previous: Option<[ArchVertex; HALF_STEPS + 1]> = None;
            for ring in profile.clone() {
                let next: [_; HALF_STEPS + 1] = std::array::from_fn(|i| {
                    let t = i as f32 / HALF_STEPS as f32;
                    let (sin, cos) = (t * PI).sin_cos();
                    let radial = ring.outward * cos + Vec3::Z * (eye * sin.max(0.));
                    let normal = (radial + ring.normal_offset).normalize();
                    ArchVertex {
                        pos: (self.center + self.frame * (ring.center + radial * ring.radius))
                            .to_array(),
                        normal: (self.frame * normal).to_array(),
                        uv: uv(eye, ring.along, t),
                        focus,
                    }
                });
                if let Some(prev) = previous {
                    for i in 0..HALF_STEPS {
                        let (a, b) = if eye == side { (i, i + 1) } else { (i + 1, i) };
                        mesh.extend_from_slice(&[
                            prev[a], prev[b], next[a], next[a], prev[b], next[b],
                        ]);
                    }
                }
                previous = Some(next);
            }
        }
    }
}
