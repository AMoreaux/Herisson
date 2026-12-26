//! Unit trees. Every twig starts on its parent. The two levels use the
//! same scaffold, independently of the random detail added to foliage.
use super::{rng_for, CandidateRng, Species, TreeLod, VegMesh, TRUNK_SINK};
use glam::Vec3;
use std::f32::consts::TAU;

const WOOD: f32 = -1.;
const LEAF: f32 = 1.;
const UP: Vec3 = Vec3::Y;

impl VegMesh {
    // Negative parts follow the measured crown. Zero is reserved for the
    // main trunk, whose girth is independent of the LiDAR diameter.
    fn branch(&mut self, a: Vec3, b: Vec3, start: f32, end: f32) {
        let axis = (b - a).normalize();
        let x = axis.any_orthonormal_vector();
        let y = axis.cross(x);
        let first = self.base();
        for i in 0..3 {
            let (s, c) = (TAU * i as f32 / 3.).sin_cos();
            let normal = x * c + y * s;
            self.push((a + normal * start).to_array(), WOOD);
            if end > 0. {
                self.push((b + normal * end).to_array(), WOOD);
            }
        }
        if end == 0. {
            let point = self.push(b.to_array(), WOOD);
            for i in 0..3 {
                self.tri(first + i, first + (i + 1) % 3, point);
            }
        } else {
            for i in 0..3 {
                let v = first + i * 2;
                let w = first + (i + 1) % 3 * 2;
                self.tri(v, w, v + 1);
                self.tri(w, w + 1, v + 1);
            }
        }
    }

    // A folded spray of needles. The two faces catch the light separately
    // and the underside remains solid when seen from the path.
    fn spray(&mut self, root: Vec3, tip: Vec3, wing: Vec3, rise: f32, full: bool) {
        let shoulder = root.lerp(tip, 0.54);
        let peak = self.push((root + UP * rise).to_array(), LEAF);
        let left = self.push((shoulder + wing).to_array(), LEAF);
        let right = self.push((shoulder - wing).to_array(), LEAF);
        let point = self.push(tip.to_array(), LEAF);
        self.tri(peak, left, point);
        self.tri(peak, point, right);
        if full {
            let back = self.push((root - UP * rise * 0.25).to_array(), LEAF);
            self.tri(back, point, left);
            self.tri(back, right, point);
            self.tri(back, left, peak);
            self.tri(back, peak, right);
        } else {
            self.tri(left, right, point);
            self.tri(left, peak, right);
        }
    }
}

fn radial(angle: f32) -> Vec3 {
    let (s, c) = angle.sin_cos();
    Vec3::new(c, 0., s)
}

fn conifer(fir: bool, variant: u8, lod: TreeLod) -> VegMesh {
    let full = lod == TreeLod::Full;
    let (base, radius, bend) = super::ridge_profile(fir, variant);
    let mut m = super::leader(fir, variant, lod);
    // Keep an inner leader in the shade. The crown outline is defined by
    // the outer sprays, not by a stack of cones.
    for v in m.vertices.iter_mut().filter(|v| v.part > 0.) {
        let h = v.position[1];
        v.position[0] = 0.54 * v.position[0] + 0.46 * bend * h * h;
        v.position[2] *= 0.54;
    }
    let mut rng = rng_for(321 + u64::from(variant) + 3 * u64::from(fir));
    // A spiral of twenty boughs. Fir boughs droop at the
    // tips. The mountain pine has a crooked leader and ascending fans.
    for i in 0..20 {
        let t = (i as f32 + rng.next_f32() * 0.72) / 22.;
        let ray = radial(i as f32 * 2.4 + rng.next_f32() * 0.54);
        let taper = if fir {
            1. - 0.93 * t
        } else {
            1. - 0.84 * t * t
        };
        let reach = radius * taper * (0.78 + 0.28 * rng.next_f32());
        let y = base + (1. - base) * (0.07 + 0.78 * t);
        let origin = Vec3::new(bend * 0.67 * y, y, 0.);
        let rise = (rng.next_f32() - 0.52) * 0.073 + if fir { -0.057 } else { 0.016 };
        let tip = origin + ray * reach + UP * rise;
        let wing = ray.cross(UP) * reach * 0.49;
        let fork = origin.lerp(tip, 0.46) - UP * 0.021;
        let height = (1. - base) * (0.18 - 0.09 * t);
        m.spray(origin, tip, wing, height, full);
        if full {
            m.branch(origin, fork, 0.009 - 0.005 * t, 0.004);
            m.branch(fork, tip, 0.004, 0.);
            for sign in [-1., 1.] {
                let side =
                    origin.lerp(tip, 0.78) + sign * wing * 0.89 + UP * (0.023 * sign - 0.016);
                m.branch(fork, side, 0.004, 0.);
                m.spray(
                    fork,
                    side,
                    wing * 0.53 - sign * ray * reach * 0.10,
                    height * 0.68,
                    true,
                );
            }
        }
    }
    m.finish(Some(([0., 0.55, 0.], 0.62)))
}

// A loose rosette around a fork. Tilt the planes through the whole solid
// angle so the crown also works in a flyover and from below. The shader
// cuts each plane into a group of leaves in its own local coordinates.
fn rosette(m: &mut VegMesh, tip: Vec3, radii: Vec3, count: u32, rng: &mut CandidateRng) {
    let turn = TAU * rng.next_f32();
    let coarse = count == 5;
    for i in 0..count {
        let y = (2. * i as f32 + 1.) / count as f32 - 1.;
        let ray = radial(turn + 2.4 * i as f32 + rng.next_f32() * 0.6);
        let axis = ray * (1. - y * y).sqrt() + UP * y;
        let side = ray.cross(UP);
        let rise = side.cross(axis);
        let (s, c) = (TAU * rng.next_f32()).sin_cos();
        let reach = if coarse { 0.38 } else { 0.61 };
        let centre = tip + radii * axis * (reach + 0.12 * rng.next_f32());
        let span = radii * (if coarse { 1.06 } else { 0.76 } + 0.14 * rng.next_f32());
        let right = span * (side * c + rise * s);
        let up = span * (rise * c - side * s);
        let shade = 0.14 + 0.11 * y + 0.32 * rng.next_f32();
        let first = m.base();
        for (corner, p) in [-right - up, right - up, up - right, up + right]
            .into_iter()
            .enumerate()
        {
            let mut point = centre + p;
            point.y = point.y.min(1.);
            m.push(point.to_array(), 2. + corner as f32 + shade);
        }
        m.tri(first, first + 2, first + 1);
        m.tri(first + 1, first + 2, first + 3);
    }
}

enum Crown {
    ScotsPine,
    Beech,
    Sprays,
}

/// Deciduous crowns grow on rising forks. Scots pines carry flatter,
/// separated pads above a long stretch of exposed trunk.
fn spreading(crown: Crown, variant: u8, lod: TreeLod) -> VegMesh {
    let pine = matches!(crown, Crown::ScotsPine);
    let sprays = matches!(crown, Crown::Sprays);
    let full = lod == TreeLod::Full;
    let v = f32::from(variant);
    let mut m = VegMesh::default();
    let mut shape = rng_for(423 + u64::from(variant));
    let mut detail = rng_for(996 + u64::from(variant));
    let base = if pine {
        0.47 + 0.045 * v
    } else {
        0.19 + 0.04 * v
    };
    let radius = if pine { 0.25 } else { 0.34 };
    let depth = if pine { 0.10 } else { 0.175 };
    let high = 1. - depth;
    m.frustum(
        [0.; 2],
        -TRUNK_SINK,
        0.019,
        high,
        0.005,
        if full { 7 } else { 3 },
        0.,
        0.,
        &mut detail,
    );
    for i in 0..8 {
        let t = i as f32 / 7.;
        let ray = radial(i as f32 * 2.4 + shape.next_f32() * 0.49 + v);
        let side = ray.cross(UP);
        let reach = radius * (0.6 + shape.next_f32() * 0.13) * (1. - 0.37 * t * t);
        let y = base + (high - base) * 0.63 * t;
        let root = UP * y;
        let lift = (high - base) * (0.42 + shape.next_f32() * 0.11);
        let fork = root + ray * reach * 0.52 + UP * lift * 0.41;
        let leader = i == 7;
        let tip = if leader {
            UP * high
        } else {
            root + ray * reach + UP * lift * (1. - 0.31 * t)
        };
        let width = radius * (0.44 + 0.12 * shape.next_f32());
        let r = Vec3::new(width, depth, width * 0.95);
        if full {
            if leader && !pine {
                // Continue the stem into a fork instead of leaving a cut
                // cylinder visible at the centre of a leafless crown.
                let bud = tip + UP * 0.058 + ray * 0.021;
                m.branch(tip, bud, 0.005, 0.0045);
                for sign in [-1., 1.] {
                    let end = bud + UP * (0.054 + sign * 0.012) + side * (0.039 * sign);
                    m.branch(bud, end, 0.0045, 0.0035);
                }
            } else if !leader {
                m.branch(root, fork, 0.014 - 0.007 * t, 0.007);
                m.branch(fork, tip, 0.008, 0.004);
            }
            // Stagger the secondary forks and allow light between lobes.
            for sign in [-1., 1.] {
                let start = if leader {
                    UP * (high - depth * 0.64)
                } else {
                    fork.lerp(tip, 0.26 + sign * 0.16)
                };
                let shoot = tip
                    + side * (sign * width * 0.75)
                    + ray * (width * 0.22)
                    + UP * depth * (sign * 0.47 - 0.31);
                let twig = shoot + (ray * width * 0.26 + UP * depth * 0.51);
                // A zero-radius cone breaks into dotted lines in winter.
                // Terminate exposed twigs with a narrow triangular section.
                // The permanent needle clusters hide the pine's fine tips.
                let (joint, end) = if pine { (0.0025, 0.) } else { (0.0048, 0.0038) };
                m.branch(start, shoot, 0.006, joint);
                m.branch(shoot, twig, joint, end);
                m.branch(
                    shoot,
                    shoot + (side * width * sign + UP * depth) * 0.46,
                    joint,
                    end,
                );
                if sprays {
                    rosette(&mut m, shoot, r * 0.68, 8, &mut detail);
                } else {
                    m.blob(
                        shoot.to_array(),
                        (r * 0.65).to_array(),
                        3,
                        6,
                        LEAF,
                        0.34,
                        &mut detail,
                    );
                }
            }
            if sprays {
                rosette(&mut m, tip, r, 13, &mut detail);
            } else {
                m.blob(tip.to_array(), r.to_array(), 4, 8, LEAF, 0.36, &mut detail);
            }
        } else {
            if !leader {
                m.branch(root, tip, 0.016, 0.);
            }
            // Combine the two highest side tufts with the leader. Spend
            // those faces on two staggered rings around each lower tuft:
            // a single equator turns every clump into the same diamond.
            if sprays {
                rosette(&mut m, tip, r * Vec3::new(1.34, 1., 1.34), 5, &mut detail);
            } else if i < 5 || leader {
                let segments = if leader { 3 } else { 4 };
                let spread = if leader { 1.8 } else { 1.45 };
                let start = m.vertices.len();
                m.blob(
                    tip.to_array(),
                    (r * Vec3::new(spread, 1., spread)).to_array(),
                    3,
                    segments,
                    LEAF,
                    0.26,
                    &mut detail,
                );
                let turn = detail.next_f32() * TAU;
                for vert in &mut m.vertices[start..] {
                    let delta = Vec3::from(vert.position) - tip;
                    let rotation = turn
                        + if delta.y > 0. {
                            TAU / (2 * segments) as f32
                        } else {
                            0.
                        };
                    let (s, c) = rotation.sin_cos();
                    vert.position = (tip
                        + Vec3::new(
                            c * delta.x - s * delta.z,
                            delta.y,
                            s * delta.x + c * delta.z,
                        ))
                    .to_array();
                }
            }
        }
    }
    m.finish(Some(([0., (base + 1.) * 0.5, 0.], 0.54)))
}

/// Same deciduous scaffold as the regular mesh. Parts 2..6 encode
/// the four corners and a shared fractional tint per leaf spray.
pub fn cinematic_beech(variant: u8, lod: TreeLod) -> VegMesh {
    spreading(Crown::Sprays, variant, lod)
}

pub fn tree_mesh(species: Species, variant: u8, lod: TreeLod) -> VegMesh {
    match species {
        Species::Fir | Species::HookPine => conifer(species == Species::Fir, variant, lod),
        Species::Beech => spreading(Crown::Beech, variant, lod),
        Species::ScotsPine => spreading(Crown::ScotsPine, variant, lod),
    }
}
