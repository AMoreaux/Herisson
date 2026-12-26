//! Static parts baked by tools/renclusa.py. All data is embedded at build
//! time. Decode directly into the existing building or skinned vertex buffer.
use glam::Vec3;

pub const PORCH: &[u8] = include_bytes!("blender/porch.mesh");
pub const WINDOW_FRAME: &[u8] = include_bytes!("blender/window.mesh");
pub const BENCH: &[u8] = include_bytes!("blender/bench.mesh");
pub const GARDEN: &[u8] = include_bytes!("blender/garden.mesh");
pub const PACK: &[u8] = include_bytes!("blender/pack.mesh");

pub fn triangles(data: &[u8]) -> impl Iterator<Item = ([Vec3; 3], [u8; 4])> + '_ {
    let count = u16::from_le_bytes([data[0], data[1]]) as usize;
    let (vertices, faces) = data[2..].split_at(6 * count);
    faces.chunks_exact(10).map(|face| {
        let points = [0, 2, 4].map(|i| {
            let start = 6 * u16::from_le_bytes([face[i], face[i + 1]]) as usize;
            Vec3::from(
                [start, start + 2, start + 4]
                    .map(|j| i16::from_le_bytes([vertices[j], vertices[j + 1]]) as f32 * 0.001),
            )
        });
        (points, face[6..10].try_into().unwrap())
    })
}

#[test]
fn baked_parts_have_complete_faces_and_fit_their_budgets() {
    for data in [PORCH, WINDOW_FRAME, BENCH, GARDEN, PACK] {
        let n = u16::from_le_bytes([data[0], data[1]]) as usize;
        assert_eq!((data.len() - 2 - 6 * n) % 10, 0);
        let mut count = 0;
        for ([a, b, c], finish) in triangles(data) {
            assert!((b - a).cross(c - a).length_squared() > 0.);
            assert!(finish[3] <= 4);
            count += 1;
        }
        assert!((1..=1200).contains(&count));
    }
}
