//! Binary triangle subdivision on the original elevation samples. Both sides
//! of an edge consult the same midpoint, including across sibling triangles.
use pyren3d_terrain::TerrainMesh;

/// One GPU index buffer per terrain tile. The two draw ranges overlap
/// on the skirts: [full surface | skirts | distant Diorama surface].
/// The shadow pass needs just the first range without its skirts.
pub enum TileIndices<'a> {
    Compact(Vec<u16>),
    Wide(std::borrow::Cow<'a, [u32]>),
}

pub fn tile_indices(mesh: &TerrainMesh) -> TileIndices<'_> {
    let distant = distant_surface(mesh).unwrap_or_default();
    if mesh.vertices.len() <= usize::from(u16::MAX) + 1 {
        // Both surfaces refer exclusively to vertices in this same mesh.
        let mut data = Vec::with_capacity(mesh.indices.len() + distant.len());
        data.extend(mesh.indices.iter().map(|&i| i as u16));
        data.extend(distant.iter().map(|&i| i as u16));
        TileIndices::Compact(data)
    } else {
        // Large LiDAR patches are already on their final topology.
        let mut data = std::borrow::Cow::from(mesh.indices.as_slice());
        if !distant.is_empty() {
            data.to_mut().extend_from_slice(&distant);
        }
        TileIndices::Wide(data)
    }
}

fn distant_surface(mesh: &TerrainMesh) -> Option<Vec<u32>> {
    let end = mesh.surface_count as usize;
    let n = (end / 6).isqrt();
    let row = n + 1;
    // Only complete regular grids. Keep holes, climbing patches and additional
    // near-field geometry on the original topology.
    if n < 8
        || !n.is_power_of_two()
        || end != 6 * n * n
        || mesh.vertices.len() != row * row + 4 * row
        || mesh.indices.len() != end + 24 * n
        || mesh.indices[..end].iter().any(|&i| i as usize >= row * row)
    {
        return None;
    }
    let h = |i: usize| mesh.vertices[i].position[1];
    let step = mesh.vertices[1].position[0] - mesh.vertices[0].position[0];
    // Merge shallow folds, but keep the absolute error threshold low on
    // coarse tiles where one split can span a whole ridge.
    let tolerance = (step * 0.85).clamp(1.0, 12.0);
    let mut split = vec![false; row * row];
    for (i, flag) in split.iter_mut().enumerate() {
        let boundary = i < row || i >= n * row || i % row == 0 || i % row == n;
        // Break ties by sample order so a flat summit keeps its first post.
        *flag = boundary
            || [i - 1, i + 1, i - row, i + row]
                .iter()
                .all(|&j| h(i) > h(j) || (i < j && h(i) == h(j)));
    }
    // Process equal-length edges together, shortest first. Each square's
    // centre depends on its four side midpoints. Each side in turn depends
    // on the centres of both adjacent smaller squares.
    let mut half = 1;
    while half <= n / 2 {
        let size = 2 * half;
        for y in (0..n).step_by(size) {
            for x in (0..n).step_by(size) {
                let m = (y + half) * row + x + half;
                let v = half * row;
                let error = |i: usize, delta| (h(i) - (h(i - delta) + h(i + delta)) * 0.5).abs();
                for (i, delta, child) in [
                    (m - v, half, v / 2),
                    (m + v, half, v / 2),
                    (m - half, v, half / 2),
                    (m + half, v, half / 2),
                ] {
                    // Each side has two child centres inside this square.
                    let inward = if i < m { i + child } else { i - child };
                    split[i] |= error(i, delta) > tolerance
                        || (half > 1 && (split[inward - delta / 2] || split[inward + delta / 2]));
                }
            }
        }
        // Both neighbours must have contributed before reading shared sides.
        for y in (0..n).step_by(size) {
            for x in (0..n).step_by(size) {
                let m = (y + half) * row + x + half;
                let v = half * row;
                let d = if (x / size + y / size) % 2 == 0 {
                    v + half
                } else {
                    v - half
                };
                split[m] |= (h(m) - (h(m - d) + h(m + d)) * 0.5).abs() > tolerance
                    || [m - v, m + v, m - half, m + half].iter().any(|&i| split[i]);
            }
        }
        half = size;
    }

    fn emit(out: &mut Vec<u32>, split: &[bool], row: usize, a: usize, b: usize, c: usize) {
        let m = (a + b) / 2;
        if (a % row).abs_diff(b % row).max((a / row).abs_diff(b / row)) > 1 && split[m] {
            emit(out, split, row, c, a, m);
            emit(out, split, row, b, c, m);
        } else {
            out.extend([a as u32, b as u32, c as u32]);
        }
    }
    let mut out = Vec::with_capacity(end / 2);
    let last = row * row - 1;
    emit(&mut out, &split, row, 0, last, n * row);
    emit(&mut out, &split, row, last, 0, n);
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use pyren3d_terrain::{build_mesh, LocalProjection, QuadtreeLayout, TileId};
    use std::collections::HashMap;

    #[test]
    fn keeps_peaks_and_every_border_edge_without_cracks() {
        let layout = QuadtreeLayout {
            projection: LocalProjection::local_equirectangular(0., 0.),
            origin_x: 0.,
            origin_y: 0.,
            root_size_m: 640.,
            max_level: 0,
            segments: 64,
        };
        let mut mesh = build_mesh(
            &layout,
            TileId {
                level: 0,
                x: 0,
                y: 0,
            },
            &[10000; 65 * 65],
        )
        .unwrap();
        let peaks = [15 * 65 + 12, 32 * 65 + 32, 23 * 65 + 49, 40 * 65 + 39];
        mesh.vertices[16 * 65 + 12].position[1] += 1.;
        for i in peaks {
            mesh.vertices[i].position[1] += 1.;
        }
        let TileIndices::Compact(data) = tile_indices(&mesh) else {
            panic!("regular 64 x 64 tile should fit u16");
        };
        let unpacked: Vec<u32> = data.into_iter().map(u32::from).collect();
        let (full, surface) = unpacked.split_at(mesh.indices.len());
        assert_eq!(full, mesh.indices);
        assert_eq!(surface, distant_surface(&mesh).unwrap());
        let far = &unpacked[mesh.surface_count as usize..];
        assert!(far.starts_with(&mesh.indices[mesh.surface_count as usize..]));
        assert!(surface.len() < mesh.surface_count as usize / 3);
        for i in peaks {
            assert!(surface.contains(&(i as u32)));
        }
        let mut edges = HashMap::new();
        let mut area = 0;
        for t in surface.chunks_exact(3) {
            let [a, b, c] = [t[0], t[1], t[2]].map(|i| i as i32);
            let cross =
                (b % 65 - a % 65) * (c / 65 - a / 65) - (c % 65 - a % 65) * (b / 65 - a / 65);
            assert!(cross > 0);
            area += cross;
            for (p, q) in [(a, b), (b, c), (c, a)] {
                *edges.entry((p.min(q), p.max(q))).or_insert(0) += 1;
            }
        }
        assert_eq!(area, 2 * 64 * 64);
        for i in 0..64 {
            for j in [i, i + 64 * 65] {
                assert_eq!(edges.remove(&(j, j + 1)), Some(1));
            }
            for j in [65 * i, 65 * i + 64] {
                assert_eq!(edges.remove(&(j, j + 65)), Some(1));
            }
        }
        assert!(edges.values().all(|&count| count == 2));
        mesh.surface_count -= 6;
        assert!(distant_surface(&mesh).is_none());
    }

    #[test]
    fn large_refinements_keep_every_index_across_the_u16_boundary() {
        let v = pyren3d_terrain::TerrainVertex {
            position: [0.; 3],
            normal: [0., 1., 0.],
        };
        let mut mesh = TerrainMesh {
            vertices: vec![v; 65_536],
            indices: vec![0, 1, 65_535],
            surface_count: 3,
        };
        let TileIndices::Compact(data) = tile_indices(&mesh) else {
            panic!("last valid u16 index");
        };
        assert_eq!(data, [0, 1, u16::MAX]);
        mesh.vertices.push(v);
        mesh.indices[2] += 1;
        let TileIndices::Wide(data) = tile_indices(&mesh) else {
            panic!("large refinement cannot fit u16");
        };
        assert_eq!(data.as_ref(), [0, 1, 65_536]);
    }

    #[test]
    #[ignore = "requires generated Maladeta tiles"]
    fn maladeta_summits() {
        let layout = QuadtreeLayout {
            projection: LocalProjection::local_equirectangular(0., 0.),
            origin_x: -9997.75036,
            origin_y: -9997.75036,
            root_size_m: 19995.50072,
            max_level: 6,
            segments: 64,
        };
        let mut tiles = 0;
        let mut total = 0;
        let mut kept = 0;
        let mut highest = 0;
        for x in 0..64 {
            for y in 0..64 {
                // The high-resolution pyramid covers only part of the massif.
                let path = format!("../../data/tiles/maladeta/6/{x}/{y}.u16");
                if !std::path::Path::new(&path).exists() {
                    continue;
                }
                let bytes = std::fs::read(path).unwrap();
                let heights: Vec<_> = bytes
                    .chunks_exact(2)
                    .map(|p| u16::from_le_bytes([p[0], p[1]]))
                    .collect();
                let mesh = build_mesh(&layout, TileId { level: 6, x, y }, &heights).unwrap();
                let Some(result) = distant_surface(&mesh) else {
                    continue;
                };
                tiles += 1;
                let count = result.len();
                let top = |ids: &[u32]| ids.iter().map(|&i| heights[i as usize]).max().unwrap();
                let peak = top(&result);
                assert_eq!(
                    peak,
                    top(&mesh.indices[..mesh.surface_count as usize]),
                    "{x}/{y}"
                );
                highest = highest.max(peak);
                total += mesh.surface_count as usize / 3;
                kept += count / 3;
            }
        }
        println!(
            "{tiles} tiles, {kept} of {total} triangles, highest {} m",
            highest as f32 / 10.
        );
        assert!(kept > 0 && kept < total);
    }
}
