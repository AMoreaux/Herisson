//! Close-range geometry for Réaliste. Same local coordinates, seeds and
//! proportions as tools/massif/alpine.mjs and world.mjs. No simulation data.
use crate::lidar::{noise, Detail};

/// Keep the far edge and the regulator's last tiers intact. Values are
/// transition centres, not hard cutoffs.
pub fn tree_bands(detail: Detail, tier: u8, mut bands: [f32; 3]) -> [f32; 3] {
    match (detail, tier) {
        (Detail::Ultra, 0..=1) => {
            bands[0] *= 1.125;
            bands[1] *= 1.10;
        }
        (Detail::Cinema, 0..=1) => {
            bands[0] = 96.;
            bands[1] *= 1.20;
        }
        (Detail::Cinema, 2) => bands[0] = 72.,
        (Detail::Cinema, _) => bands[0] = 42.,
        _ => return bands,
    }
    bands[1] = bands[1].min(bands[2]);
    bands[0] = bands[0].min(bands[1] * 0.75);
    bands
}

pub fn grass_range(detail: Detail, tier: u8) -> f32 {
    match (detail, tier) {
        (Detail::Cinema, 0..=1) => 28.,
        (Detail::Cinema, 2) => 21.,
        (Detail::Cinema, 3) => 17.,
        (Detail::Cinema, _) => 13.,
        (Detail::Ultra, 0..=1) => 21.,
        (Detail::Ultra, 2) => 14.,
        (_, 0) => 16.,
        (_, 1) => 14.,
        _ => 11.,
    }
}

/// The same crescent as the laid-out fabric in runner.wgsl, with a little
/// clearance for folds. Stored in world coordinates throughout a flight.
#[derive(Clone, Copy, PartialEq)]
pub struct LaunchStrip {
    pilot: glam::Vec2,
    forward: glam::Vec2,
}

impl LaunchStrip {
    pub fn new([x, z, _]: [f64; 3], heading: f64) -> Self {
        let (east, north) = (heading as f32).to_radians().sin_cos();
        Self {
            pilot: glam::Vec2::new(x as f32, z as f32),
            forward: glam::Vec2::new(east, north),
        }
    }

    /// Signed clearance in metres. The tips lie closer to the pilot.
    pub fn clearance(self, [x, _, z]: [f32; 3]) -> f32 {
        let delta = glam::Vec2::new(x, z) - self.pilot;
        let side = delta.perp_dot(self.forward).abs();
        let back = 6.35 - 1.65 * (side / 5.).min(1.).powi(2);
        (side - 5.2).max((delta.dot(self.forward) + back).abs() - 1.65)
    }
}

/// Centre the existing contact atlas and the dense grass on the strip
/// between a chase camera and the pilot. Leave at least 7.5 m at the eye.
pub fn launch_focus(eye: glam::Vec2, pilot: glam::Vec2, mobile: bool) -> glam::Vec2 {
    if mobile {
        // In portrait, the lens can be almost 30 m from the pilot. Keep the
        // small mobile patch over the wing without widening the draw range.
        pilot + (eye - pilot).clamp_length_max(6.)
    } else {
        eye + (pilot - eye).clamp_length_max(16.) * 0.5
    }
}

/// A stable, progressively sparser outer meadow leaves capacity for the
/// next close-up. All candidates in the inner 15 m survive this filter.
pub fn keep_grass(d2: f32, x: i32, z: i32) -> bool {
    d2 <= 225. || noise(x, z, 388) < (225. / d2).powi(2)
}

use glam::Vec3;
use pyren3d_terrain::vegetation::mesh::{VegMesh, VegVertex};

fn vertex(mesh: &mut VegMesh, position: Vec3, normal: Vec3, part: f32) {
    mesh.vertices.push(VegVertex {
        position: position.to_array(),
        normal: normal.to_array(),
        part,
    });
}

/// A curved blade has a broad root, a bend and a tip. Five blades carry an ear.
pub fn meadow() -> VegMesh {
    let mut mesh = VegMesh::default();
    for i in 0..22 {
        let (s, c) = (2.4 * i as f32).sin_cos();
        let width = 0.018 + noise(i, 3, 0) * 0.016;
        let h = 0.43 + 0.76 * noise(i, 13, 0);
        let lean = 0.14 + noise(i, 31, 0) * 0.72;
        let start = mesh.vertices.len() as u16;
        let mut blade = |radius: f32, w: f32, y: f32, light: f32| {
            let at = Vec3::new(c * radius + s * w + y * 0.09, y, s * radius - c * w);
            vertex(&mut mesh, at, Vec3::new(c, 0.65, s).normalize(), light);
        };
        blade(lean * 0.49, -width, -0.09, 0.24);
        blade(lean * 0.49, width, -0.09, 0.24);
        blade(lean * 0.63, -width * 0.6, h * 0.64, 1.);
        blade(lean * 0.63, width * 0.6, h * 0.64, 1.);
        blade(lean, 0., h, 1.58);
        if i % 5 == 1 {
            blade(lean, -width * 0.52, h * 0.99, 1.75);
            blade(lean, width * 0.52, h * 0.99, 1.75);
            blade(lean + 0.04, 0., h * 1.14, 2.);
        }
        mesh.indices
            .extend([0, 1, 3, 0, 3, 2, 2, 3, 4].map(|n| start + n));
        if i % 5 == 1 {
            mesh.indices.extend([start + 5, start + 6, start + 7]);
        }
    }
    mesh
}

/// Two crossed planes per spray. The integer part of the material encodes
/// the four corners, its fraction stores the branch tint. Zero is the
/// trunk, 0.25 tags woody branches that scale with their sprays.
pub fn pine(seed: i32, distant: bool) -> VegMesh {
    build_pine(seed, distant, false)
}
pub fn mountain_pine(seed: i32) -> VegMesh {
    build_pine(seed, false, true)
}

fn spray(mesh: &mut VegMesh, base: Vec3, tip: Vec3, width: f32, roll: f32, shade: f32) {
    let axis = tip - base;
    let across = axis.cross(Vec3::Y).normalize();
    for tilt in [-0.62 + roll, 0.53 + roll] {
        let w = (across + Vec3::Y * tilt) * width;
        let n = w.cross(axis).normalize();
        let start = mesh.vertices.len() as u16;
        for (j, p) in [base - w, base + w, tip - w, tip + w]
            .into_iter()
            .enumerate()
        {
            vertex(mesh, p, n, 1. + j as f32 + shade * 0.5);
        }
        mesh.indices.extend([0, 1, 2, 1, 3, 2].map(|n| start + n));
    }
}

fn build_pine(seed: i32, distant: bool, woody: bool) -> VegMesh {
    let mut mesh = VegMesh::default();
    let ring = |a: f32, r: f32, y: f32| Vec3::new(a.cos() * r + 0.032 * y, y, a.sin() * r);
    for i in 0..8 {
        let angle = i as f32 * std::f32::consts::FRAC_PI_4;
        let start = mesh.vertices.len() as u16;
        for a in [angle, angle + std::f32::consts::FRAC_PI_4] {
            let n = Vec3::new(a.cos(), 0., a.sin());
            let bark = if woody {
                0.016 + 0.003 * (a * 3. + seed as f32).sin()
            } else {
                0.015
            };
            vertex(&mut mesh, ring(a, bark, -0.08), n, 0.);
            vertex(&mut mesh, ring(a, 0.004, 0.97), n, 0.);
        }
        mesh.indices.extend([0, 2, 1, 2, 3, 1].map(|n| start + n));
    }
    if !distant {
        crate::nature::roots(&mut mesh);
    }
    // Both LODs share 36 main axes in nine loose whorls. Up close, fill
    // the gaps with 23 more axes and 116 forks, within the same 175 sprays.
    for i in 0..if distant { 36 } else { 59 } {
        let rand = |salt| noise(i, seed, salt);
        let t = if i < 36 {
            ((i / 4) as f32 + 0.13 + 0.74 * rand(4)) / 9.
        } else {
            ((i - 36) as f32 + 0.12 + 0.8 * rand(4)) / 23.
        };
        let a = i as f32 * 2.399 + seed as f32 + 0.63 * (rand(3) - 0.5);
        let y = 0.191 + t * 0.795;
        let len = (0.17 + 0.119 * rand(0)) * (1. - t).powf(0.66);
        let shade = (0.56 + rand(7) * 0.43) * (0.86 + t * 0.46);
        let root = ring(a, 0., y);
        let end = ring(a, len, y - len * (0.15 + 0.38 * rand(12) - 0.46 * t));
        let lateral = Vec3::new(-a.sin(), 0., a.cos());
        let fork = root.lerp(end, 0.31 + rand(9) * 0.22);
        let tip = root.lerp(end, 0.68 + rand(10) * 0.27)
            + (lateral * (0.20 + rand(11) * 0.22) + Vec3::Y * (0.19 * rand(14) - 0.06)) * len;
        if woody {
            // Tapered stems extend through the cut-out sprays. Asymmetric
            // forks prevent bare gaps when looking up into the crown.
            let girth = len * 0.02;
            for (from, to, r) in [(root, end, girth), (fork, tip, girth * 0.44)] {
                let base = mesh.vertices.len() as u16;
                for normal in [
                    lateral,
                    -lateral * 0.5 + Vec3::Y * 0.866,
                    -lateral * 0.5 - Vec3::Y * 0.866,
                ] {
                    vertex(&mut mesh, from + normal * r, normal, 0.25);
                }
                vertex(&mut mesh, to, Vec3::Y, 0.25);
                mesh.indices
                    .extend([0, 1, 3, 1, 2, 3, 2, 0, 3].map(|j| base + j));
            }
        }
        let width = len * (0.27 + 0.091 * rand(16));
        let roll = (rand(17) - 0.5) * 0.47;
        spray(
            &mut mesh,
            root,
            end,
            if distant { len * 0.51 } else { width },
            roll,
            shade,
        );
        if !distant {
            spray(&mut mesh, fork, tip, width * 0.49, -roll, shade * 1.08);
            if i < 57 {
                let other = root.lerp(end, 0.27 + rand(18) * 0.35);
                let side_tip = root.lerp(end, 0.68 + rand(19) * 0.30)
                    + (Vec3::Y * (0.25 * rand(20) - 0.09) - lateral * (0.22 + 0.19 * rand(21)))
                        * len;
                spray(
                    &mut mesh,
                    other,
                    side_tip,
                    width * 0.52,
                    roll * 1.3,
                    shade * 0.92,
                );
            }
        }
    }
    mesh
}

/// Blender exports each triangle as a flat normal and three positions,
/// all signed 16-bit components in viewer coordinates (tools/granite-blocks.py).
pub fn granite(variant: u8) -> VegMesh {
    let blocks: [&[u8]; 3] = [
        include_bytes!("granite/0.bin"),
        include_bytes!("granite/1.bin"),
        include_bytes!("granite/2.bin"),
    ];
    let data = blocks[usize::from(variant)];
    let vector = |bytes: &[u8]| {
        let component = |i: usize| i16::from_le_bytes([bytes[i], bytes[i + 1]]) as f32 / 32767.;
        Vec3::new(component(0), component(2), component(4))
    };
    let mut mesh = VegMesh::default();
    for face in data.chunks_exact(24) {
        let normal = vector(face).normalize();
        for point in face[6..].chunks_exact(6) {
            mesh.indices.push(mesh.vertices.len() as u16);
            vertex(&mut mesh, vector(point), normal, 0.);
        }
    }
    mesh
}

/// Height and sRGB colour vary in patches independently of the camera.
pub fn clump(x: f32, z: f32, size: f32, rank: f32, gap: f32) -> (f32, [u8; 4]) {
    let patch = (x * 0.98 + z * 0.51).sin() * (z * 1.42 + x * 0.33).cos();
    let height = (0.17 + 1.28 * (size - 0.27)) * (gap - 0.42).clamp(0., 1.) * (0.98 + patch * 0.33);
    let gold = (rank + patch * 0.32).clamp(0., 1.);
    let lum = 0.76 + noise((x * 4.).floor() as i32, (z * 4.).floor() as i32, 8) * 0.45;
    (
        height,
        [
            ((86. + gold * 58.) * lum) as u8,
            ((108. + gold * 32.) * lum) as u8,
            ((32. + gold * 25.) * lum) as u8,
            255,
        ],
    )
}

pub fn stone_chance(gap: f32, cover: u8, height: f32, distance: f32) -> f32 {
    if gap < 1.6 {
        if distance < 12. {
            0.92
        } else {
            0.34
        }
    } else if cover == 2 || height > 2320. {
        0.105
    } else {
        0.045
    }
}

/// Focal length in drawing-buffer pixels for the stone LOD. The projection's
/// vertical scale is the length of the rotated up row. Send the same value
/// to the camera and local shadow passes, even though their matrices differ.
pub fn stone_focal_px(view_proj: glam::Mat4, height_px: u32) -> f32 {
    0.5 * height_px as f32 * view_proj.row(1).truncate().length()
}

/// Width in metres. Only gravel and small stones on the central tread.
pub fn stone_width(gap: f32, bump: f32, rank: f32, seed: f32) -> f32 {
    let w = if gap < 1.6 && seed < 0.7 {
        0.028 + 0.108 * rank * rank
    } else if gap < 1.6 {
        0.078 + 0.52 * rank.powi(3)
    } else {
        0.11 + 0.87 * rank.powi(3) + bump.max(0.) * 1.6
    };
    w.min(0.13 + 0.36 * gap * gap)
}

/// The red channel is stone contact. Green stores a local crown footprint,
/// projected in the direction of sunlight by the shader.
pub fn canopy(pixels: &mut [u8], offset: [f32; 2], height: f32, diameter: f32, yaw: f32) {
    let side = crate::illustration::CONTACT_SIDE;
    let [x, z] = offset.map(|v| v * 8. + side as f32 * 0.5 - 0.5);
    // The local contact map has eight pixels per metre.
    let radius = if diameter > 0. {
        diameter * 4.
    } else {
        (height * 1.65).clamp(1., 38.)
    };
    let bounds = |v: f32| ((v - radius).max(0.) as usize)..((v + radius + 1.) as usize).min(side);
    let columns = bounds(x);
    if columns.is_empty() {
        return;
    }
    // Let light leak through uneven gaps between boughs. Sample every
    // 75 cm in tree space so the pattern follows the tree when the
    // contact map recentres. Preserve the dense core and measured edge.
    let seed = yaw.to_bits();
    for j in bounds(z) {
        let dz = j as f32 - z;
        let v = dz / 6.;
        let row = v.floor() as i32;
        for i in columns.clone() {
            let dx = i as f32 - x;
            let t = (dx * dx + dz * dz) / (radius * radius);
            if t < 1. {
                let k = 2 * (j * side + i) + 1;
                let u = dx / 6.;
                let col = u.floor() as i32;
                let sample = |r| {
                    let a = noise(col, r, seed);
                    a + (noise(col + 1, r, seed) - a) * (u - u.floor())
                };
                let low = sample(row);
                let gap = low + (sample(row + 1) - low) * (v - v.floor());
                let light = (7. * t).min(1.) * (gap * 1.33 - 0.36).clamp(0., 0.79);
                pixels[k] = pixels[k].max(((1. - t) * (1. - light) * 255.).max(1.) as u8);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn longer_bands_keep_the_near_field_and_the_far_limit() {
        let input = [80., 250., 1500.];
        assert_eq!(tree_bands(Detail::Standard, 0, input), input);
        let ultra = tree_bands(Detail::Ultra, 0, input);
        let cinema = tree_bands(Detail::Cinema, 0, input);
        assert_eq!(ultra, [90., 275., 1500.]);
        assert_eq!(cinema, [96., 300., 1500.]);
        assert_eq!(
            tree_bands(Detail::Ultra, 5, [0., 170., 400.]),
            [0., 170., 400.]
        );
        assert_eq!(
            tree_bands(Detail::Cinema, 5, [0., 170., 400.]),
            [42., 170., 400.]
        );
        assert!(grass_range(Detail::Cinema, 0) > grass_range(Detail::Ultra, 0));
        assert!(grass_range(Detail::Cinema, 4) < grass_range(Detail::Cinema, 0));
        assert!((0..100).all(|x| keep_grass(225., x, 4)));
        let far = (0..1000).filter(|x| keep_grass(784., *x, 4)).count();
        assert!((45..120).contains(&far));
    }

    #[test]
    fn launch_focus_keeps_both_the_camera_and_the_run_in_dense_grass() {
        let eye = glam::Vec2::new(610., -90.);
        let pilot = eye + glam::Vec2::new(9.6, 12.8);
        let focus = launch_focus(eye, pilot, false);
        assert!(focus.distance(eye) < 8.001 && focus.distance(pilot) < 8.001);
        assert!(launch_focus(eye, eye + 100., false).distance(eye) < 8.001);
        assert_eq!(launch_focus(eye, eye, false), eye);
        let portrait = launch_focus(pilot - glam::Vec2::Y * 30., pilot, true);
        assert_eq!(portrait, pilot - glam::Vec2::Y * 6.);
        assert_eq!(launch_focus(eye, eye, true), eye);
    }

    #[test]
    fn strip_covers_the_centre_and_both_laid_tips_in_any_heading() {
        for heading in [0_f64, 24., 93., 182., 294.] {
            let strip = LaunchStrip::new([730., 651., 2210.], heading);
            let dir = strip.forward;
            let gap = |side: f32, back: f32| {
                let p = strip.pilot - back * dir + side * dir.perp();
                strip.clearance([p.x, 2210., p.y])
            };
            for i in -22..=22 {
                let u = i as f32 / 22.;
                let side = 0.94 * 5.25 * (1.13 * u).sin() / 1.13_f32.sin();
                let chord = 2.95 * (1. - 0.963 * u * u).sqrt();
                for edge in [0., 1.] {
                    let back = 6.62 - 2.06 * u * u - chord * (edge - 0.35) * 0.72;
                    assert!(gap(side, back) < 0.);
                }
            }
            assert!(gap(0., 0.) > 1. && gap(0., 10.) > 1.);
            assert!(gap(7., 6.) > 1. && gap(-7., 6.) > 1.);
        }
    }

    #[test]
    fn stone_projection_tracks_zoom_and_resolution_without_turning_with_the_camera() {
        for (height, fov) in [(720, 55.), (1440, 55.), (1080, 32.)] {
            for (yaw, pitch) in [(0., 0.), (234., -15.), (110., 62.)] {
                let vp = crate::project::camera_view_proj(
                    Vec3::new(2800., 2000., -5900.),
                    yaw,
                    pitch,
                    fov,
                    1.6,
                    0.5,
                    80000.,
                );
                let focal = stone_focal_px(vp, height);
                let expected = 0.5 * height as f32 / (0.5 * fov.to_radians()).tan();
                assert!((focal - expected).abs() < 0.001);
            }
        }
    }

    #[test]
    fn edges_grow_taller_and_only_gravel_crosses_the_center() {
        let tuft = |gap| clump(0., 0., 0.44, 0.5, gap).0;
        assert!(tuft(0.7) < tuft(1.7));
        assert!(stone_width(0., 0.35, 1., 1.) <= 0.13);
        assert!(stone_width(2., 0.35, 1., 1.) > 1.);
        assert!(stone_chance(0., 0, 1900., 5.) > stone_chance(2., 0, 1900., 5.));
    }
    #[test]
    fn crown_never_overwrites_rock_contact() {
        let mut pixels = vec![0; 2 * crate::illustration::CONTACT_SIDE.pow(2)];
        canopy(&mut pixels, [0., 0.], 6., 0., 1.);
        assert!(pixels.chunks_exact(2).any(|p| p[1] > 200));
        assert!(pixels.chunks_exact(2).all(|p| p[0] == 0));
    }
    #[test]
    fn contact_uses_measured_crown_diameter_in_metres() {
        let side = crate::illustration::CONTACT_SIDE;
        for diameter in [1, 6, 12, 24] {
            let mut pixels = vec![0; 2 * side.pow(2)];
            canopy(&mut pixels, [0., 0.], 15., diameter as f32, 1.);
            let line = &pixels[side * side..side * side + 2 * side];
            assert_eq!(
                line.chunks_exact(2).filter(|p| p[1] > 0).count(),
                diameter * 8
            );
        }
    }
    #[test]
    fn dappled_light_tracks_the_tree_across_contact_map_updates() {
        let side = crate::illustration::CONTACT_SIDE;
        let shade = |x, yaw| {
            let mut pixels = vec![0; 2 * side.pow(2)];
            canopy(&mut pixels, [x, 0.], 15., 8., yaw);
            pixels
        };
        let original = shade(0., 0.57);
        assert_ne!(original, shade(0., 1.75));
        let moved = shade(-0.5, 0.57);
        for (a, b) in original
            .chunks_exact(2 * side)
            .zip(moved.chunks_exact(2 * side))
        {
            assert_eq!(&a[8..], &b[..2 * side - 8]);
        }
    }

    #[test]
    fn both_pine_lods_share_the_main_axes_and_forks_attach_to_them() {
        let sprays = |mesh: VegMesh| {
            let foliage: Vec<_> = mesh.vertices.iter().filter(|v| v.part > 0.5).collect();
            foliage
                .chunks_exact(8)
                .map(|planes| {
                    let point = |k: usize| {
                        (Vec3::from(planes[k].position) + Vec3::from(planes[k + 1].position)) * 0.5
                    };
                    let (a, b) = (point(0), point(2));
                    assert!(a.distance(point(4)) < 1e-6 && b.distance(point(6)) < 1e-6);
                    assert!(a.is_finite() && b.is_finite() && a.distance(b) > 0.);
                    assert!(planes.iter().all(|v| Vec3::from(v.normal).is_normalized()));
                    (a, b)
                })
                .collect::<Vec<_>>()
        };
        for seed in [3, 9] {
            let close = sprays(mountain_pine(seed));
            let distant = sprays(pine(seed, true));
            assert_eq!(close.len(), 175);
            assert_eq!(distant.len(), 36);
            for (i, (a, b)) in distant.into_iter().enumerate() {
                let (from, to) = close[i * 3];
                assert!(from.distance(a) < 1e-6 && to.distance(b) < 1e-6);
                for (start, _) in &close[i * 3 + 1..i * 3 + 3] {
                    let t = (*start - a).dot(b - a) / a.distance_squared(b);
                    assert!((0.2..0.7).contains(&t));
                    assert!(start.distance(a.lerp(b, t)) < 1e-6);
                }
            }
        }
    }
    #[test]
    fn granite_faces_survive_quantization_and_point_outward() {
        for variant in 0..3 {
            let mesh = granite(variant);
            assert!((100..=320).contains(&(mesh.indices.len() / 3)));
            for face in mesh.vertices.chunks_exact(3) {
                let [a, b, c] = [0, 1, 2].map(|i| Vec3::from(face[i].position));
                let normal = Vec3::from(face[0].normal);
                assert!((b - a).cross(c - a).dot(normal) > 0.);
                assert!(normal.dot(a) > 0.);
            }
        }
    }

    #[test]
    fn cinema_models_are_repeatable_and_indexed() {
        for make in [
            meadow,
            || pine(3, false),
            || pine(9, false),
            || granite(0),
            || granite(1),
            || granite(2),
        ] {
            let m = make();
            assert_eq!(m, make());
            assert!(m.vertices.iter().all(|v| Vec3::from(v.position).is_finite()
                && (Vec3::from(v.normal).length() - 1.).abs() < 1e-4));
            assert!(m.indices.iter().all(|i| usize::from(*i) < m.vertices.len()));
            assert_eq!(m.indices.len() % 3, 0);
        }
        assert_eq!(meadow().indices.len() / 3, 71);
        assert!(mountain_pine(3).indices.len() > pine(3, false).indices.len());
        assert_eq!(pine(3, false).indices.len() / 3, 1496);
        assert_eq!(pine(3, true).indices.len() / 3, 160);
        assert_ne!(pine(3, false), pine(9, false));
    }
}
