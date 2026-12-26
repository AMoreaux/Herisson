//! Small instanced meshes. The packed vertex stores metres in model space,
//! a signed normal and sRGB sampled from the original glTF diffuse map.
mod understory;
#[cfg(target_arch = "wasm32")]
pub use understory::{understory, Shade};

use glam::Vec3;
use pyren3d_terrain::vegetation::mesh::{VegMesh, VegVertex};

fn append(mesh: &mut VegMesh, data: &[u8]) {
    let count = u16::from_le_bytes([data[0], data[1]]);
    let start = mesh.vertices.len() as u16;
    let (verts, indices) = data[2..].split_at(18 * usize::from(count));
    for v in verts.chunks_exact(18) {
        let position = [0, 4, 8].map(|i| f32::from_le_bytes(v[i..i + 4].try_into().unwrap()));
        let normal = Vec3::from([12, 13, 14].map(|i| v[i] as i8 as f32))
            .normalize_or(Vec3::Y)
            .to_array();
        // Negative integers keep all 24 bits exact without a larger GPU stride.
        let rgb = u32::from_le_bytes([v[15], v[16], v[17], 0]);
        mesh.vertices.push(VegVertex {
            position,
            normal,
            part: -1. - rgb as f32,
        });
    }
    mesh.indices.extend(
        indices
            .chunks_exact(2)
            .map(|p| start + u16::from_le_bytes([p[0], p[1]])),
    );
}

pub fn roots(mesh: &mut VegMesh) {
    append(mesh, include_bytes!("nature/pine_roots.mesh"));
}

pub fn models() -> [VegMesh; 4] {
    let data: [&[u8]; 4] = [
        include_bytes!("nature/boulder_01.mesh"),
        include_bytes!("nature/rock_09.mesh"),
        include_bytes!("nature/dead_tree_trunk_02.mesh"),
        include_bytes!("nature/flower_ursinia.mesh"),
    ];
    let mut meshes = data.map(|bytes| {
        let mut mesh = VegMesh::default();
        append(&mut mesh, bytes);
        mesh
    });
    fern(&mut meshes[2]);
    meshes
}

// Decorative paint only. No arrows or fabricated destinations.
pub fn marker() -> VegMesh {
    let mut m = VegMesh::default();
    for (i, (y, w, h)) in [
        (0.064, 0.64, 0.44),
        (0.199, 0.46, 0.38),
        (0.296, 0.33, 0.27),
        (0.358, 0.22, 0.18),
    ]
    .into_iter()
    .enumerate()
    {
        let rot = glam::Quat::from_rotation_y(i as f32 * 2.4);
        let mut slab = crate::cinema::granite((i % 3) as u8);
        let first = m.vertices.len() as u16;
        for v in &mut slab.vertices {
            let scale = Vec3::new(w, h, w * 0.79);
            let p = Vec3::from(v.position) * scale;
            v.position = (rot * p + Vec3::new(0.055, y, 0.)).to_array();
            v.normal = (rot * (Vec3::from(v.normal) / scale).normalize()).to_array();
            v.part = packed([122 + i as u8 * 6, 117 + i as u8 * 6, 106 + i as u8 * 6]);
        }
        m.vertices.extend(slab.vertices);
        m.indices
            .extend(slab.indices.into_iter().map(|j| j + first));
    }
    let ring = |i: f32| {
        let (s, c) = (i * std::f32::consts::FRAC_PI_4).sin_cos();
        Vec3::new(s, 0., c)
    };
    let base = Vec3::new(-0.25, 0., 0.055);
    for (y, top, rgb) in [
        (-0.21, 0.72, [125, 97, 68]),
        (0.72, 0.78, [184, 48, 30]),
        (0.78, 0.84, [235, 220, 193]),
        (0.84, 0.935, [111, 86, 62]),
    ] {
        for j in 0..8 {
            let a = ring(j as f32);
            let b = ring((j + 1) as f32);
            let start = m.vertices.len() as u16;
            for (p, h) in [(a, y), (b, y), (a, top), (b, top)] {
                put(
                    &mut m,
                    base + p * 0.054 + Vec3::Y * h,
                    (a + b).normalize(),
                    rgb,
                );
            }
            m.indices.extend([0, 1, 2, 2, 1, 3].map(|n| start + n));
            if top > 0.9 {
                let j = m.vertices.len() as u16;
                for p in [Vec3::ZERO, a, b] {
                    put(
                        &mut m,
                        base + p * 0.054 + Vec3::Y * top,
                        Vec3::Y,
                        [160, 134, 95],
                    );
                }
                m.indices.extend([j, j + 1, j + 2]);
            }
        }
    }
    m
}

fn packed(rgb: [u8; 3]) -> f32 {
    -1. - u32::from_le_bytes([rgb[0], rgb[1], rgb[2], 0]) as f32
}

fn put(m: &mut VegMesh, p: Vec3, n: Vec3, rgb: [u8; 3]) {
    m.vertices.push(VegVertex {
        position: p.to_array(),
        normal: n.to_array(),
        part: packed(rgb),
    });
}

// A few arching fronds share the fallen trunk's draw and slope.
fn fern(m: &mut VegMesh) {
    for j in 0..8 {
        let (s, c) = (j as f32 * 2.4).sin_cos();
        let outward = Vec3::new(s, 0., c);
        let lateral = Vec3::new(-c, 0., s);
        let foot = Vec3::new(-0.22, -0.013, 0.106);
        let at = |t: f32| foot + outward * t * 0.184 + Vec3::Y * (0.39 * t - 0.278 * t * t);
        for k in 0..11 {
            let t = k as f32 / 11.;
            let p = at(t);
            let q = at(t + 0.094);
            let w = 0.005 + 0.026 * (1. - t);
            let n = (q - p).cross(lateral).normalize();
            for side in [-1., 1.] {
                let idx = m.vertices.len() as u16;
                for vertex in [
                    p - lateral * 0.001,
                    q + lateral * 0.001,
                    p + side * w * lateral + outward * 0.023,
                ] {
                    put(m, vertex, n, [62 + k * 3, 98 + k * 4, 32]);
                }
                m.indices.extend([idx, idx + 1, idx + 2]);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bounded_detail_and_valid_indices() {
        for m in models().into_iter().chain([marker()]) {
            assert!((100..=2000).contains(&(m.indices.len() / 3)));
            assert_eq!(m.indices.len() % 3, 0);
            assert!(m.indices.iter().all(|i| usize::from(*i) < m.vertices.len()));
            assert!(m
                .vertices
                .iter()
                .all(|v| Vec3::from(v.normal).is_normalized()
                    && (-16777216.0..=-1.0).contains(&v.part)
                    && Vec3::from(v.position).is_finite()));
        }
    }
}
