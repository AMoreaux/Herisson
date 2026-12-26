//! Calibrate a measured crown against the actual, unit-height mesh used
//! in a draw. Different variants and detail levels have different spans.
use pyren3d_terrain::vegetation::mesh::VegMesh;

/// The upper trunk ring's offset along X and the inverse mean foliage span.
/// The trunk bends with the crown, but its cross-section stays unchanged.
/// The lower ring stays rooted. All tree meshes lean along local X.
pub fn profile(mesh: &VegMesh, sprays: bool) -> [f32; 2] {
    let mut top_x = 0.;
    let mut count = 0;
    for v in &mesh.vertices {
        if v.part == 0. && v.position[1] > 0. {
            top_x += v.position[0];
            count += 1;
        }
    }

    // Average projected diameters over half a turn. A single longest
    // branch or the orientation of a low-poly skirt would bias one axis.
    const SAMPLES: usize = 16;
    let mut total = 0.;
    for i in 0..SAMPLES {
        let (s, c) = (std::f32::consts::PI * i as f32 / SAMPLES as f32).sin_cos();
        let (mut lo, mut hi) = (f32::INFINITY, f32::NEG_INFINITY);
        let project = |p: [f32; 3]| p[0] * c + p[2] * s;
        if sprays {
            // Transparent corners of the leaf cards are not the crown.
            // Project the shader's mean ellipse (squared UV radius 0.74).
            for quad in mesh.vertices.windows(4).filter(|q| q[0].part.floor() == 2.) {
                let a = project(quad[0].position);
                let centre = (a + project(quad[3].position)) * 0.5;
                let u = (project(quad[1].position) - a) * 0.5;
                let v = (project(quad[2].position) - a) * 0.5;
                let radius = (0.74 * (u * u + v * v)).sqrt();
                lo = lo.min(centre - radius);
                hi = hi.max(centre + radius);
            }
        } else {
            for v in mesh.vertices.iter().filter(|v| v.part > 0.5) {
                let x = project(v.position);
                lo = lo.min(x);
                hi = hi.max(x);
            }
        }
        total += hi - lo;
    }
    debug_assert!(total > 0. && count > 0);
    [top_x / count as f32, SAMPLES as f32 / total]
}

/// The journal tests a tapered, opaque part of the crown above the trunk.
/// Preserve the procedural envelope if no diameter was measured.
pub fn sight_radius(h: f32, y: f32, diameter: f32, snag: bool) -> f32 {
    if y < h * 0.39 || snag {
        h * 0.018
    } else if diameter > 0. {
        diameter * 0.5 * (h - y) / (h * 0.61)
    } else {
        (h - y) * 0.21
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use pyren3d_terrain::vegetation::{
        mesh::{tree_mesh, TreeLod},
        place::{Species, VARIANTS},
    };

    // Sample at finer and offset angles than the upload-time estimator.
    fn check(mesh: VegMesh) {
        let [top, inverse] = profile(&mesh, false);
        assert!(top.abs() < 0.1);
        assert!((1.0..5.).contains(&inverse));
        let target = 6.5;
        let mut sum = 0.;
        for i in 0..180 {
            let (s, c) = (i as f32 + 0.5).to_radians().sin_cos();
            let (mut lo, mut hi) = (f32::INFINITY, f32::NEG_INFINITY);
            for v in mesh.vertices.iter().filter(|v| v.part > 0.5) {
                let p = (v.position[0] * s + v.position[2] * c) * target * inverse;
                lo = lo.min(p);
                hi = hi.max(p);
            }
            sum += hi - lo;
        }
        assert!((sum / 180. - target).abs() < 0.01 * target);
    }

    #[test]
    fn all_variants_and_detail_levels_keep_measured_mean_diameter() {
        for lod in [TreeLod::Full, TreeLod::Simplified] {
            for variant in 0..VARIANTS {
                for species in Species::ALL {
                    check(tree_mesh(species, variant, lod));
                }
            }
            for seed in [3, 9] {
                check(crate::cinema::pine(seed, lod == TreeLod::Simplified));
            }
        }
        for seed in [3, 9] {
            check(crate::cinema::mountain_pine(seed));
        }
    }

    #[test]
    fn beech_width_follows_the_visible_leaf_edges() {
        for lod in [TreeLod::Full, TreeLod::Simplified] {
            for variant in 0..VARIANTS {
                let tree = pyren3d_terrain::vegetation::mesh::cinematic_beech(variant, lod);
                let [_, inverse] = profile(&tree, true);
                // Sample the perimeter independently of the analytic projection.
                let mut rim = Vec::new();
                for card in tree.vertices.windows(4).filter(|q| q[0].part.floor() == 2.) {
                    let [a, b, c, d] = [0, 1, 2, 3].map(|i| glam::Vec3::from(card[i].position));
                    for j in 0..40 {
                        let (s, cosa) = (std::f32::consts::TAU * j as f32 / 40.).sin_cos();
                        rim.push((a + d + 0.74_f32.sqrt() * ((b - a) * s + (c - a) * cosa)) * 0.5);
                    }
                }
                let mut total = 0.;
                for j in 0..90 {
                    let (s, c) = (j as f32 * 2. + 0.5).to_radians().sin_cos();
                    let (mut lo, mut hi) = (f32::INFINITY, f32::NEG_INFINITY);
                    for p in &rim {
                        let x = p.x * c + p.z * s;
                        lo = lo.min(x);
                        hi = hi.max(x);
                    }
                    total += hi - lo;
                }
                assert!((total * inverse / 90. - 1.).abs() < 0.01);
            }
        }
    }

    #[test]
    fn visible_crown_tapers_independently_of_trunk_and_height() {
        assert_eq!(sight_radius(10., 2., 8., false), 10. * 0.018);
        assert_eq!(sight_radius(10., 5., 8., true), 10. * 0.018);
        assert_eq!(sight_radius(10., 5., 0., false), 5. * 0.21);
        assert_eq!(sight_radius(10., 10., 8., false), 0.);
        for h in [4., 15., 30.] {
            assert!((sight_radius(h, h * 0.39, 8., false) - 4.).abs() < 1e-5);
        }
    }
}
