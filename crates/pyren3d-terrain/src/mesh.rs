//! Triangle mesh for one height tile, plus a vertical skirt.
//!
//! The skirt is generated at mesh-build time from the shared border samples,
//! so the file format stays a plain height grid. Back-face culling is left off
//! in the viewer: skirt winding is then visible from either side.

use crate::encoding::{u16_to_meters, NODATA_U16};
use crate::quadtree::{QuadtreeLayout, TileId};

#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq, bytemuck::Pod, bytemuck::Zeroable)]
pub struct TerrainVertex {
    pub position: [f32; 3],
    pub normal: [f32; 3],
}

pub struct TerrainMesh {
    /// Index prefix before the vertical skirts, including any refined cells.
    pub surface_count: u32,
    pub vertices: Vec<TerrainVertex>,
    pub indices: Vec<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MeshError {
    Length { expected: usize, actual: usize },
    UnknownTile,
}

impl std::fmt::Display for MeshError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            MeshError::Length { expected, actual } => {
                write!(f, "mesh source has {actual} samples, expected {expected}")
            }
            MeshError::UnknownTile => write!(f, "tile is outside the quadtree"),
        }
    }
}

impl std::error::Error for MeshError {}

pub fn build_mesh(
    layout: &QuadtreeLayout,
    id: TileId,
    heights: &[u16],
) -> Result<TerrainMesh, MeshError> {
    build_mesh_strided(layout, id, heights, 1)
}

/// Actual grid stride used by `build_mesh_strided`, including full-resolution
/// contact tiles. Refinements must use the same row length as the base mesh.
pub fn mesh_stride(layout: &QuadtreeLayout, id: TileId, stride: u32) -> u32 {
    let mut stride = crate::ridges::stride(layout, id, stride).clamp(1, layout.segments.max(1));
    while stride > 1 && (layout.segments / stride) * stride != layout.segments {
        stride -= 1;
    }
    stride
}

fn mesh_skirt(layout: &QuadtreeLayout, size: f64) -> f32 {
    // A level-six contact group can border a regional tile in Eco.
    // The highest measured seam is 145.03 m at Aiguille Morin. Extend
    // both sides since either survey can be higher. Skirts are excluded
    // from surface_count, height sampling and the shadow pass.
    if crate::ridges::matches(layout) {
        skirt_depth(size).max(160.)
    } else {
        skirt_depth(size)
    }
}

/// Vertical bounds for regional LOD selection before the first GPU upload.
/// Include the same border skirts and missing heights as build_mesh_strided.
/// Refined cells above level four get their bounds from the actual mesh.
pub fn regional_elevation_range(
    layout: &QuadtreeLayout,
    id: TileId,
    heights: &[u16],
    stride: u32,
) -> Option<(f32, f32)> {
    let n = layout.segments as usize;
    if id.level > 4 || heights.len() != (n + 1) * (n + 1) {
        return None;
    }
    let stride = mesh_stride(layout, id, stride) as usize;
    let (mut lo, mut hi, mut edge) = (u16::MAX, 0, u16::MAX);
    for row in (0..=n).step_by(stride) {
        for col in (0..=n).step_by(stride) {
            let raw = heights[row * (n + 1) + col];
            let h = if raw == NODATA_U16 { 0 } else { raw };
            lo = lo.min(h);
            hi = hi.max(h);
            if row == 0 || row == n || col == 0 || col == n {
                edge = edge.min(h);
            }
        }
    }
    let floor = u16_to_meters(edge)? - mesh_skirt(layout, layout.tile_size(id.level));
    Some((u16_to_meters(lo)?.min(floor), u16_to_meters(hi)?))
}

/// Like [`build_mesh`], keeping one post in `stride` along each axis (US-15,
/// the « Détail du relief » mesh density). A stride that does not divide the
/// segment count is lowered until it does, so the tile still ends on its edge
/// posts and shares them with its neighbours.
pub fn build_mesh_strided(
    layout: &QuadtreeLayout,
    id: TileId,
    heights: &[u16],
    stride: u32,
) -> Result<TerrainMesh, MeshError> {
    if !layout.contains_tile(id) {
        return Err(MeshError::UnknownTile);
    }
    let full_samples = layout.samples();
    let expected_full = (full_samples * full_samples) as usize;
    if heights.len() != expected_full {
        return Err(MeshError::Length {
            expected: expected_full,
            actual: heights.len(),
        });
    }
    let stride = mesh_stride(layout, id, stride);
    let segments = layout.segments / stride;
    let samples = segments + 1;
    let expected = (samples * samples) as usize;
    let (origin_x, origin_y) = layout.tile_origin(id);
    let size = layout.tile_size(id.level);
    let step = (size / f64::from(segments)) as f32;
    let skirt = mesh_skirt(layout, size);

    let mut height_m = vec![None; expected];
    for row in 0..samples {
        for col in 0..samples {
            let source = (row * stride * full_samples + col * stride) as usize;
            height_m[(row * samples + col) as usize] = u16_to_meters(heights[source]);
        }
    }

    let mut vertices = Vec::with_capacity(expected + (samples as usize) * 4);
    for row in 0..samples {
        for col in 0..samples {
            let h = height_m[(row * samples + col) as usize].unwrap_or(0.0);
            let position = [
                origin_x as f32 + col as f32 * step,
                h,
                origin_y as f32 + size as f32 - row as f32 * step,
            ];
            vertices.push(TerrainVertex {
                position,
                normal: grid_normal(&height_m, samples, col, row, step),
            });
        }
    }

    let mut indices = Vec::with_capacity((segments * segments * 6) as usize);
    let ridge = crate::mahomet::Ridge::for_tile(layout, id, step);
    let vid = |col: u32, row: u32| row * samples + col;
    for row in 0..segments {
        for col in 0..segments {
            let a = vid(col, row);
            let b = vid(col + 1, row);
            let c = vid(col, row + 1);
            let d = vid(col + 1, row + 1);
            if cell_is_real(&height_m, samples, col, row) {
                let nw = northwest_diagonal(heights, full_samples, stride, col, row);
                let [x, _, z] = vertices[a as usize].position;
                if let Some(patch) = ridge.filter(|r| r.touches(x, z, step)) {
                    let corners = [a, b, c, d].map(|i| vertices[i as usize]);
                    refine_cell(&mut vertices, &mut indices, patch, corners, nw, step);
                } else if nw {
                    indices.extend_from_slice(&[a, b, d, a, d, c]);
                } else {
                    indices.extend_from_slice(&[a, b, c, b, d, c]);
                }
            }
        }
    }

    let surface_count = indices.len() as u32;
    // Skirts. Each edge gets its own lowered vertices so corners are not shared
    // across two outward normals.
    let edge_real = |ids: &[u32]| -> Vec<bool> {
        ids.iter()
            .map(|index| height_m[*index as usize].is_some())
            .collect()
    };
    let south: Vec<u32> = (0..samples).map(|col| vid(col, segments)).collect();
    let north: Vec<u32> = (0..samples).map(|col| vid(col, 0)).collect();
    let west: Vec<u32> = (0..samples).map(|row| vid(0, row)).collect();
    let east: Vec<u32> = (0..samples).map(|row| vid(segments, row)).collect();
    add_skirt(
        &mut vertices,
        &mut indices,
        skirt,
        &south,
        &edge_real(&south),
        [0.0, 0.35, -1.0],
    );
    add_skirt(
        &mut vertices,
        &mut indices,
        skirt,
        &north,
        &edge_real(&north),
        [0.0, 0.35, 1.0],
    );
    add_skirt(
        &mut vertices,
        &mut indices,
        skirt,
        &west,
        &edge_real(&west),
        [-1.0, 0.35, 0.0],
    );
    add_skirt(
        &mut vertices,
        &mut indices,
        skirt,
        &east,
        &edge_real(&east),
        [1.0, 0.35, 0.0],
    );

    Ok(TerrainMesh {
        vertices,
        indices,
        surface_count,
    })
}

/// Choose between NW-SE (a-d) and NE-SW (b-c). Their midpoints are
/// the two possible centre heights. A higher inner mean than the eight
/// surrounding posts suggests a crest, so connect the higher pair. In
/// a hollow connect the lower pair. Use raw decimetres to keep CPU and
/// GPU geometry identical, including on nearly planar cells.
fn northwest_diagonal(heights: &[u16], samples: u32, stride: u32, col: u32, row: u32) -> bool {
    let at = |x: u32, y: u32| heights[((y * samples + x) * stride) as usize];
    let [a, b, c, d] = [
        at(col, row),
        at(col + 1, row),
        at(col, row + 1),
        at(col + 1, row + 1),
    ]
    .map(u32::from);
    if a + d == b + c {
        return false;
    }
    let last = (samples - 1) / stride;
    if col > 0 && row > 0 && col + 1 < last && row + 1 < last {
        let ring = [
            at(col, row - 1),
            at(col + 1, row - 1),
            at(col, row + 2),
            at(col + 1, row + 2),
            at(col - 1, row),
            at(col - 1, row + 1),
            at(col + 2, row),
            at(col + 2, row + 1),
        ];
        if !ring.contains(&NODATA_U16) {
            let outer: u32 = ring.into_iter().map(u32::from).sum();
            let inner = 2 * (a + b + c + d);
            if inner != outer {
                return (inner > outer) == (a + d > b + c);
            }
        }
    }
    // On tile boundaries or incomplete neighbourhoods use the shorter edge.
    a.abs_diff(d) < b.abs_diff(c)
}

/// Height on the exact triangles emitted by [`build_mesh_strided`].
/// Outside the tile and on nodata cells there is no surface.
pub fn mesh_height(
    layout: &QuadtreeLayout,
    id: TileId,
    heights: &[u16],
    stride: u32,
    x: f64,
    y: f64,
) -> Option<f32> {
    let full_samples = layout.samples();
    if !layout.contains_tile(id) || heights.len() != (full_samples * full_samples) as usize {
        return None;
    }
    let stride = mesh_stride(layout, id, stride);
    let segments = layout.segments / stride;
    let (ox, oy) = layout.tile_origin(id);
    let size = layout.tile_size(id.level);
    // Shared tile borders can differ by a rounding unit after addition.
    let (east, north) = layout.sample_world(id, layout.segments, 0);
    if size <= 0.0 || x < ox - 1e-9 || y < oy - 1e-9 || x > east + 1e-9 || y > north + 1e-9 {
        return None;
    }
    let step = size / f64::from(segments);
    let fx = ((x - ox) / step).clamp(0.0, f64::from(segments));
    let fr = ((oy + size - y) / step).clamp(0.0, f64::from(segments));
    let col = (fx.floor() as u32).min(segments - 1);
    let row = (fr.floor() as u32).min(segments - 1);
    let tx = (fx - f64::from(col)) as f32;
    let ty = (fr - f64::from(row)) as f32;
    let at = |c: u32, r: u32| -> Option<f32> {
        let source = (r * stride * full_samples + c * stride) as usize;
        u16_to_meters(heights[source])
    };
    let (a, b, c, d) = (
        at(col, row)?,
        at(col + 1, row)?,
        at(col, row + 1)?,
        at(col + 1, row + 1)?,
    );
    let nw = northwest_diagonal(heights, full_samples, stride, col, row);
    let base = triangle_height([a, b, c, d], nw, tx, ty);
    let step = step as f32;
    let x0 = ox as f32 + col as f32 * step;
    let z0 = oy as f32 + size as f32 - row as f32 * step;
    if let Some(patch) =
        crate::mahomet::Ridge::for_tile(layout, id, step).filter(|r| r.touches(x0, z0, step))
    {
        let n = patch.divisions as f32;
        let u = (tx * n).floor().min(n - 1.);
        let v = (ty * n).floor().min(n - 1.);
        let drops = [[u, v], [u + 1., v], [u, v + 1.], [u + 1., v + 1.]]
            .map(|[i, j]| patch.drop(x0 + i / n * step, z0 - j / n * step));
        return Some(base - triangle_height(drops, nw, tx * n - u, ty * n - v));
    }
    Some(base)
}

fn triangle_height([a, b, c, d]: [f32; 4], nw: bool, tx: f32, ty: f32) -> f32 {
    if nw {
        if tx >= ty {
            a + tx * (b - a) + ty * (d - b)
        } else {
            a + ty * (c - a) + tx * (d - c)
        }
    } else if tx + ty <= 1. {
        a + tx * (b - a) + ty * (c - a)
    } else {
        d + (1. - tx) * (c - d) + (1. - ty) * (b - d)
    }
}

fn refine_cell(
    vertices: &mut Vec<TerrainVertex>,
    indices: &mut Vec<u32>,
    patch: crate::mahomet::Ridge,
    corners: [TerrainVertex; 4],
    nw: bool,
    step: f32,
) {
    let start = vertices.len() as u32;
    let n = patch.divisions;
    let [x0, _, z0] = corners[0].position;
    let heights = corners.map(|v| v.position[1]);
    let normals = corners.map(|v| glam::Vec3::from(v.normal));
    for j in 0..=n {
        for i in 0..=n {
            let u = i as f32 / n as f32;
            let v = j as f32 / n as f32;
            let (x, z) = (x0 + step * u, z0 - step * v);
            let y = triangle_height(heights, nw, u, v) - patch.drop(x, z);
            let mut normal = normals[0]
                .lerp(normals[1], u)
                .lerp(normals[2].lerp(normals[3], u), v);
            normal.x += normal.y * (patch.drop(x + 0.5, z) - patch.drop(x - 0.5, z));
            normal.z += normal.y * (patch.drop(x, z + 0.5) - patch.drop(x, z - 0.5));
            vertices.push(TerrainVertex {
                position: [x, y, z],
                normal: normal.normalize_or_zero().to_array(),
            });
            if i < n && j < n {
                let a = start + j * (n + 1) + i;
                let (b, c, d) = (a + 1, a + n + 1, a + n + 2);
                if nw {
                    indices.extend_from_slice(&[a, b, d, a, d, c]);
                } else {
                    indices.extend_from_slice(&[a, b, c, b, d, c]);
                }
            }
        }
    }
}

fn cell_is_real(heights: &[Option<f32>], samples: u32, col: u32, row: u32) -> bool {
    let at = |c: u32, r: u32| heights[(r * samples + c) as usize].is_some();
    at(col, row) && at(col + 1, row) && at(col, row + 1) && at(col + 1, row + 1)
}

fn grid_normal(heights: &[Option<f32>], samples: u32, col: u32, row: u32, step: f32) -> [f32; 3] {
    // Scharr weights reduce directional bias on diagonal ridges. At holes
    // and tile edges retain the measured side, never a zero-height sample.
    let at = |dx: i32, dy: i32| {
        let x = (col as i32 + dx) as u32;
        let y = (row as i32 + dy) as u32;
        if x < samples && y < samples {
            heights[(y * samples + x) as usize]
        } else {
            None
        }
    };
    let Some(center) = at(0, 0) else {
        return [0., 1., 0.];
    };
    let derivative = |dx: i32, dy: i32| {
        let left = at(-dx, -dy);
        let right = at(dx, dy);
        let (Some(a), Some(b)) = (left, right) else {
            // Limited second-order one-sided derivative for curved borders.
            let (sign, first) = match (left, right) {
                (Some(h), None) => (-1, h),
                (None, Some(h)) => (1, h),
                _ => return 0.,
            };
            let delta = first - center;
            let limit = 0.5 * delta.abs();
            let correction = at(2 * sign * dx, 2 * sign * dy).map_or(0., |second| {
                (0.5 * (delta - (second - first))).clamp(-limit, limit)
            });
            return sign as f32 * (delta + correction);
        };
        let mut sum = 10. * (b - a);
        let mut weight = 10.;
        for side in [-1, 1] {
            let (x, y) = (side * dy, side * dx);
            if let (Some(l), Some(r)) = (at(x - dx, y - dy), at(x + dx, y + dy)) {
                sum += 3. * (r - l);
                weight += 3.;
            }
        }
        sum / (2. * weight)
    };
    // Row indices increase southward, Z points north.
    normalize([-derivative(1_i32, 0_i32), step, derivative(0, 1)])
}

fn add_skirt(
    vertices: &mut Vec<TerrainVertex>,
    indices: &mut Vec<u32>,
    skirt: f32,
    edge: &[u32],
    real: &[bool],
    outward: [f32; 3],
) {
    let normal = normalize(outward);
    let base = vertices.len() as u32;
    for source in edge.iter().copied() {
        let mut position = vertices[source as usize].position;
        position[1] -= skirt;
        vertices.push(TerrainVertex { position, normal });
    }
    for i in 0..edge.len() - 1 {
        if !real[i] || !real[i + 1] {
            continue;
        }
        let s0 = edge[i];
        let s1 = edge[i + 1];
        let l0 = base + i as u32;
        let l1 = base + i as u32 + 1;
        indices.extend_from_slice(&[s0, l0, s1, s1, l0, l1]);
    }
}

pub fn skirt_depth(tile_size_m: f64) -> f32 {
    (tile_size_m * 0.05).clamp(40.0, 500.0) as f32
}

fn normalize(v: [f32; 3]) -> [f32; 3] {
    let len = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt();
    if len < 1e-8 {
        [0.0, 1.0, 0.0]
    } else {
        [v[0] / len, v[1] / len, v[2] / len]
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::encoding::meters_to_u16;
    use crate::projection::LocalProjection;
    use crate::quadtree::{QuadtreeLayout, TileId};

    fn flat_layout() -> QuadtreeLayout {
        QuadtreeLayout {
            projection: LocalProjection::local_equirectangular(0.0, 0.0),
            origin_x: 0.0,
            origin_y: 0.0,
            root_size_m: 640.0,
            max_level: 0,
            segments: 4,
        }
    }

    #[test]
    fn normals_follow_oblique_planes_at_edges_and_missing_posts() {
        let mut h: Vec<_> = (0..25)
            .map(|i| Some(2200. + (i % 5) as f32 * 3. - (i / 5) as f32 * 4.))
            .collect();
        h[11] = None;
        let expected = glam::Vec3::new(-3., 5., -4.).normalize();
        for (x, y) in [(0, 0), (4, 4), (2, 2), (1, 1), (3, 2)] {
            let n = glam::Vec3::from(grid_normal(&h, 5, x, y, 5.));
            assert!(n.distance(expected) < 1e-5, "{x},{y}: {n:?}");
        }
    }

    #[test]
    fn neighbouring_tiles_agree_on_a_curved_join() {
        let patch = |start: i32| {
            (0..25)
                .map(|i| Some(2000. + (start + i % 5).pow(2) as f32))
                .collect::<Vec<_>>()
        };
        let left = grid_normal(&patch(0), 5, 4, 2, 5.);
        let right = grid_normal(&patch(4), 5, 0, 2, 5.);
        assert_eq!(left, right);
    }

    #[test]
    fn mahomet_crest_and_flanks_match_the_drawn_triangles() {
        let layout = QuadtreeLayout {
            projection: LocalProjection::local_equirectangular(0.615, 42.66),
            origin_x: -9997.75036,
            origin_y: -9997.75036,
            root_size_m: 19995.50072,
            max_level: 6,
            segments: 64,
        };
        let (x, z) = layout
            .projection
            .to_local(crate::MAHOMET_START.0, crate::MAHOMET_START.1);
        for id in [
            TileId {
                level: 5,
                x: 21,
                y: 10,
            },
            TileId {
                level: 6,
                x: 42,
                y: 21,
            },
        ] {
            let heights = vec![meters_to_u16(3390.); 65 * 65];
            let h = |dx| mesh_height(&layout, id, &heights, 1, x + 1.64 + dx, z - 10.).unwrap();
            assert_eq!(h(0.), 3390.);
            assert!(h(6.) < 3385. && h(-6.) < 3385.);
            assert_eq!(h(18.), 3390.);
            let mesh = build_mesh(&layout, id, &heights).unwrap();
            assert!(mesh.indices.len() / 3 < 30000);
            assert_eq!(mesh.indices.len() - mesh.surface_count as usize, 4 * 64 * 6);
            let mut checked = 0;
            for tri in mesh.indices.chunks_exact(3).filter(|t| t[0] >= 65 * 65) {
                let [a, b, c] = [tri[0], tri[1], tri[2]].map(|i| {
                    glam::DVec3::from_array(mesh.vertices[i as usize].position.map(f64::from))
                });
                let mid = (a + b + c) / 3.;
                if (mid.x - x).abs() > 30. || (mid.z - z).abs() > 45. {
                    continue;
                }
                let sample = mesh_height(&layout, id, &heights, 1, mid.x, mid.z).unwrap();
                assert!((sample as f64 - mid.y).abs() < 0.004);
                checked += 1;
            }
            assert!(checked > 3000);
        }
    }

    #[test]
    fn a_flat_tile_points_up_and_the_skirt_drops() {
        let layout = flat_layout();
        let n = layout.samples();
        let heights = vec![meters_to_u16(2_000.0); (n * n) as usize];
        let mesh = build_mesh(
            &layout,
            TileId {
                level: 0,
                x: 0,
                y: 0,
            },
            &heights,
        )
        .unwrap();
        let grid = (n * n) as usize;
        for vertex in &mesh.vertices[..grid] {
            assert!((vertex.position[1] - 2_000.0).abs() < 1e-3);
            assert!(vertex.normal[1] > 0.99, "{:?}", vertex.normal);
        }
        let skirt = skirt_depth(layout.root_size_m);
        assert!(mesh.vertices.len() > grid);
        for vertex in &mesh.vertices[grid..] {
            assert!((vertex.position[1] - (2_000.0 - skirt)).abs() < 1e-2);
        }
        let surface_tris = layout.segments * layout.segments * 2;
        assert!(mesh.indices.len() > (surface_tris * 3) as usize);
    }

    #[test]
    fn an_eastward_slope_leans_the_normal_west() {
        let layout = flat_layout();
        let n = layout.samples();
        let mut heights = Vec::with_capacity((n * n) as usize);
        for _row in 0..n {
            for col in 0..n {
                heights.push(meters_to_u16(1_000.0 + col as f32 * 50.0));
            }
        }
        let mesh = build_mesh(
            &layout,
            TileId {
                level: 0,
                x: 0,
                y: 0,
            },
            &heights,
        )
        .unwrap();
        let centre = (2 * n + 2) as usize;
        assert!(
            mesh.vertices[centre].normal[0] < -0.05,
            "{:?}",
            mesh.vertices[centre].normal
        );
        assert!(mesh.vertices[centre].normal[1] > 0.5);
    }

    #[test]
    fn a_stride_halves_the_grid_and_keeps_the_corners() {
        let layout = flat_layout();
        let n = layout.samples();
        let mut heights = Vec::with_capacity((n * n) as usize);
        for row in 0..n {
            for col in 0..n {
                heights.push(meters_to_u16(1_000.0 + (col * 10 + row) as f32));
            }
        }
        let id = TileId {
            level: 0,
            x: 0,
            y: 0,
        };
        let full = build_mesh(&layout, id, &heights).unwrap();
        let half = build_mesh_strided(&layout, id, &heights, 2).unwrap();
        let grid = |m: &TerrainMesh, side: u32| m.vertices[..(side * side) as usize].to_vec();
        let f = grid(&full, 5);
        let h = grid(&half, 3);
        assert_eq!(h.len(), 9);
        // The four corners of the tile are the same posts.
        for (hi, fi) in [(0usize, 0usize), (2, 4), (6, 20), (8, 24)] {
            assert_eq!(h[hi].position, f[fi].position);
        }
        assert!(half.indices.len() < full.indices.len());
        // A stride that does not divide the segments is lowered to 2, not 3.
        let odd = build_mesh_strided(&layout, id, &heights, 3).unwrap();
        assert_eq!(odd.vertices.len(), half.vertices.len());
        // Stride 1 is the plain mesh.
        let one = build_mesh_strided(&layout, id, &heights, 1).unwrap();
        assert_eq!(one.indices, full.indices);
    }

    #[test]
    fn nodata_cells_are_not_drawn() {
        let layout = flat_layout();
        let n = layout.samples();
        let heights = vec![crate::encoding::NODATA_U16; (n * n) as usize];
        let mesh = build_mesh(
            &layout,
            TileId {
                level: 0,
                x: 0,
                y: 0,
            },
            &heights,
        )
        .unwrap();
        assert!(mesh.indices.is_empty());
    }

    #[test]
    fn mesh_height_follows_the_drawn_triangles() {
        let layout = flat_layout();
        let n = layout.samples();
        let id = TileId {
            level: 0,
            x: 0,
            y: 0,
        };
        // A bumpy tile.
        let heights: Vec<u16> = (0..n * n)
            .map(|i| meters_to_u16(2_000.0 + ((i * 37) % 11) as f32 * 3.0))
            .collect();
        for stride in [1, 2] {
            let mesh = build_mesh_strided(&layout, id, &heights, stride).unwrap();
            // Every vertex and every triangle's centroid lie on mesh_height.
            let surface = crate::mesh::TerrainMesh {
                surface_count: mesh.surface_count,
                vertices: mesh.vertices.clone(),
                indices: mesh.indices.clone(),
            };
            let grid = ((layout.segments / stride) + 1).pow(2) as usize;
            for tri in surface.indices.chunks(3) {
                if tri.iter().any(|&i| i as usize >= grid) {
                    continue;
                }
                let p: Vec<[f32; 3]> = tri
                    .iter()
                    .map(|&i| surface.vertices[i as usize].position)
                    .collect();
                for w in [
                    [1.0, 0.0, 0.0],
                    [1.0 / 3.0, 1.0 / 3.0, 1.0 / 3.0],
                    [0.5, 0.5, 0.0],
                ] {
                    let q: [f32; 3] =
                        std::array::from_fn(|k| p[0][k] * w[0] + p[1][k] * w[1] + p[2][k] * w[2]);
                    let h = mesh_height(
                        &layout,
                        id,
                        &heights,
                        stride,
                        f64::from(q[0]),
                        f64::from(q[2]),
                    )
                    .expect("inside");
                    assert!((h - q[1]).abs() < 0.05, "stride {stride}: {h} vs {}", q[1]);
                }
            }
        }
        assert!(mesh_height(&layout, id, &heights, 1, -1.0, 10.0).is_none());
    }

    #[test]
    fn ridge_and_gully_follow_the_surrounding_slope() {
        let mut h = [100; 25];
        h[6] = 200;
        h[12] = 200;
        assert!(northwest_diagonal(&h, 5, 1, 1, 1));
        for v in &mut h {
            if *v == 100 {
                *v = 300;
            }
        }
        assert!(northwest_diagonal(&h, 5, 1, 1, 1));
        h[6] = 300;
        h[12] = 300;
        h[7] = 200;
        h[11] = 200;
        assert!(!northwest_diagonal(&h, 5, 1, 1, 1));
    }
}

#[test]
fn regional_ranges_match_mesh_extrema_for_every_stride() {
    let mut layout = QuadtreeLayout {
        origin_x: -10_000.,
        origin_y: -10_000.,
        root_size_m: 20_000.,
        segments: 64,
        max_level: 6,
        projection: crate::LocalProjection::local_equirectangular(0.615, 42.66),
    };
    let mut grid: Vec<_> = (0..65 * 65)
        .map(|p| (1000 + (p * 7369) % 26435) as u16)
        .collect();
    for level in 0..=4 {
        let id = TileId { level, x: 0, y: 0 };
        for stride in [1, 2, 3, 4] {
            let mesh = build_mesh_strided(&layout, id, &grid, stride).unwrap();
            let limits = mesh
                .vertices
                .iter()
                .fold((f32::INFINITY, f32::NEG_INFINITY), |(lo, hi), v| {
                    (lo.min(v.position[1]), hi.max(v.position[1]))
                });
            assert_eq!(
                regional_elevation_range(&layout, id, &grid, stride),
                Some(limits)
            );
        }
        layout.root_size_m = crate::ridges::ROOT_SIZE_M;
        layout.origin_x = -layout.root_size_m / 2.;
        layout.origin_y = layout.origin_x;
        grid[if level == 1 { 70 } else { 42 }] = NODATA_U16;
    }
}
