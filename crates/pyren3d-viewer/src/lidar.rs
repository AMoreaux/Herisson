//! Near-field detail in the game's east / north frame. Keep the simulation DEM
//! immutable. Only add short-wavelength relief to the triangles used for drawing.
use glam::{IVec2, Vec2, Vec3};
use pyren3d_terrain::{TerrainMesh, TerrainVertex};
use std::collections::HashMap;

mod tread;
pub use tread::Tread;

const SIDE: usize = 513;
const COUNT: usize = SIDE * SIDE;
pub type Key = (i32, i32);

pub fn key(p: Vec2) -> Key {
    snap(p, 128.)
}

fn snap(p: Vec2, step: f32) -> Key {
    // WMTS and the prototype use south-positive rows, the game faces north.
    let snap = |v: f32| (v / step).round() as i32 * step as i32;
    (snap(p.x), snap(-p.y))
}

pub fn massif_key(p: Vec2) -> Key {
    snap(p, 256.)
}

pub fn offset(key: Key, p: Vec2) -> Vec2 {
    Vec2::new(p.x - key.0 as f32, -p.y - key.1 as f32)
}

/// Radius <= 100 m, so at most one extra column and one extra row.
/// Fetch only if the residual actually crosses the overlap.
pub fn neighbours(p: Vec2, r: f32) -> impl Iterator<Item = Key> {
    let k = massif_key(p);
    let v = offset(k, p);
    let axis = |x: f32| {
        if x.abs() + r > 165. {
            x.signum() as i32 * 256
        } else {
            0
        }
    };
    let (a, b) = (axis(v.x), axis(v.y));
    [(a, 0), (0, b), (a, b)]
        .into_iter()
        .enumerate()
        .filter(move |(i, (x, y))| {
            if *i == 2 {
                *x != 0 && *y != 0
            } else {
                *x != 0 || *y != 0
            }
        })
        .map(move |(_, (x, y))| (k.0 + x, k.1 + y))
        .filter(|&(x, y)| x.abs() <= 37 * 256 && y.abs() <= 39 * 256)
}

#[test]
fn diagonal_streaming_stays_in_bounds() {
    assert_eq!(neighbours(Vec2::ZERO, 100.).count(), 0);
    assert_eq!(
        neighbours(Vec2::splat(127.), 100.).collect::<Vec<_>>(),
        [(256, 0), (0, -256), (256, -256)]
    );
    assert_eq!(neighbours(Vec2::new(105., 0.), 100.).count(), 1);
    assert_eq!(
        neighbours(Vec2::new(37. * 256. + 100., 0.), 100.).count(),
        0
    );
}

/// At most one neighbour, in the direction of travel. Never speculate on
/// jumps, on a stationary camera or outside the surveyed rectangle.
pub fn ahead(p: Vec2, previous: Vec2, mobile: bool) -> Option<Key> {
    let delta = p - previous;
    if !(0.000001..=256.).contains(&delta.length_squared()) {
        return None;
    }
    let current = massif_key(p);
    let next = massif_key(p + delta.normalize() * if mobile { 16. } else { 30. });
    (next != current && next.0.abs() <= 37 * 256 && next.1.abs() <= 39 * 256).then_some(next)
}

/// Only request static files that shipped with this viewer. The manifest
/// stays in the binary, so remote areas incur no extra round trip.
pub fn pilot_url(key: Key) -> Option<String> {
    let name = format!("{}_{}.bin", key.0, key.1);
    include_str!("../assets/renclusa/tiles.txt")
        .lines()
        .filter_map(|row| row.split_once("  "))
        .find(|(_, file)| *file == name)
        .map(|(hash, _)| format!("assets/renclusa/{name}?v={hash}"))
}

pub struct Patch {
    pub key: Key,
    bytes: Vec<u8>,
    side: usize,
    scale: f32,
    mask_start: usize,
}

impl Patch {
    pub fn decode(key: Key, bytes: Vec<u8>) -> Option<Self> {
        (bytes.len() == COUNT * 3).then_some(Self {
            key,
            bytes,
            side: SIDE,
            scale: 2.,
            mask_start: COUNT * 2,
        })
    }
    pub fn compact(key: Key, bytes: &[u8], mobile: bool) -> Option<Self> {
        let step = if mobile { 2 } else { 1 };
        let side = 672 / step + 1;
        let size = 13 + 2 * side * side;
        let bytes = miniz_oxide::inflate::decompress_to_vec_zlib_with_limit(bytes, size).ok()?;
        if bytes.len() != size
            || &bytes[..4] != b"HLD1"
            || bytes[4..8] != key.0.to_le_bytes()
            || bytes[8..12] != key.1.to_le_bytes()
            || bytes[12] != step as u8
        {
            return None;
        }
        Some(Self {
            key,
            bytes,
            side,
            scale: 2. / step as f32,
            mask_start: 13 + side * side,
        })
    }
    fn uv(&self, p: Vec2) -> Vec2 {
        offset(self.key, p) * self.scale + Vec2::splat((self.side / 2) as f32)
    }
    fn mask(&self, i: usize) -> u8 {
        self.bytes[self.mask_start + i]
    }
    pub fn at(&self, p: Vec2) -> (u8, u8) {
        let uv = self.uv(p).round();
        if uv.min_element() < 0. || uv.max_element() >= self.side as f32 {
            return (0, 0);
        }
        let m = self.mask(uv.y as usize * self.side + uv.x as usize);
        (m & 7, m >> 3)
    }
    fn height(&self, i: usize) -> f32 {
        f32::from(u16::from_le_bytes([
            self.bytes[2 * i],
            self.bytes[2 * i + 1],
        ])) * 0.1
    }
    fn residual(&self, i: usize) -> f32 {
        let m = self.mask(i);
        if m & 7 == 0 || m >> 3 >= 3 {
            return 0.;
        }
        if self.side != SIDE {
            return (self.bytes[13 + i] as i8 as f32 * 0.025).clamp(-0.26, 0.35);
        }
        let mut sum = 0.;
        for j in [i - 3, i + 3, i - 3 * SIDE, i + 3 * SIDE] {
            if self.mask(j) & 7 == 0 {
                return 0.;
            }
            sum += self.height(j);
        }
        // Remove the local datum and slope. This keeps coarse DEMs and
        // surveyed trails aligned, including at the cross-border seam.
        (self.height(i) - 0.25 * sum).clamp(-0.26, 0.35)
    }
    pub fn detail(&self, p: Vec2) -> f32 {
        let uv = self.uv(p);
        let pad = if self.side == SIDE { 3. } else { 0. };
        if uv.min_element() < pad || uv.max_element() >= self.side as f32 - 1. - pad {
            return 0.;
        }
        let i = uv.y as usize * self.side + uv.x as usize;
        let v = uv.fract();
        let row = |i| self.residual(i) * (1. - v.x) + self.residual(i + 1) * v.x;
        row(i) * (1. - v.y) + row(i + self.side) * v.y
    }

    /// Two oblique joint sets cut through the rock. Use world coordinates so
    /// that a change of window or of the camera's grid cannot move the cuts.
    /// Only the refined drawing mesh sees this weathering, not the survey.
    pub fn bedrock(&self, p: Vec2, height: f32, up: f32, relief: f32) -> f32 {
        // Ease in between 38 and 58 degrees. Restrict to measured bare
        // rock/scree, excluding water, ice, woods and unclassified ground.
        if up >= 0.79 || !matches!(self.at(p), (1..=5, 2)) {
            return relief;
        }
        let t = ((0.79 - up) / 0.26).clamp(0., 1.);
        let steep = t * t * (3. - 2. * t);
        let gap = |v: f32| (v - v.round()).abs();
        let bed = 0.123 * p.x - 0.182 * p.y + 0.302 * height;
        let split = -0.224 * p.x - 0.136 * p.y + 0.043 * height;
        let ledge = gap(bed + 0.45 * gap(split * 0.36));
        let seam = gap(split + 0.32 * gap(bed * 0.21));
        // Broad crowns and narrow grooves. Taper extra cuts where a strong
        // LiDAR residual already supplies relief and keep the original bounds.
        let face = (ledge * 5.).min(seam * 7.).min(1.);
        let offset = steep * (0.17 * face - 0.115) * (1. - 2.5 * relief.abs());
        (relief + offset).clamp(-0.26, 0.35)
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Default)]
pub enum Detail {
    #[default]
    Standard,
    Ultra,
    Cinema,
}
impl Detail {
    pub fn budget(self, mobile: bool, constrained: bool) -> Budget {
        let (radius, spacing, stones) = match (mobile, self) {
            (false, Self::Ultra) if constrained => (28., self.spacing(), 2100),
            (false, Self::Cinema) if constrained => (36., self.spacing(), 4800),
            (false, _) => (self.radius(), self.spacing(), self.stones()),
            (true, Self::Standard) => (14., 1., 360),
            (true, Self::Ultra) => (19., 0.75, 850),
            (true, Self::Cinema) => (23., 0.5, 1600),
        };
        if mobile && constrained {
            Budget {
                radius: radius * 0.8,
                spacing: spacing.max(0.85),
                stones: stones / 2,
            }
        } else {
            Budget {
                radius,
                spacing,
                stones,
            }
        }
    }
    pub fn radius(self) -> f32 {
        match self {
            Self::Standard => 18.,
            Self::Ultra => 34.,
            Self::Cinema => 40.,
        }
    }
    fn spacing(self) -> f32 {
        match self {
            Self::Standard => 0.75,
            Self::Ultra => 0.5,
            Self::Cinema => 0.25,
        }
    }
    pub fn stones(self) -> usize {
        match self {
            Self::Standard => 650,
            Self::Ultra => 2600,
            Self::Cinema => 5600,
        }
    }
}

#[derive(Clone, Copy, PartialEq, Default)]
pub struct Budget {
    pub radius: f32,
    pub spacing: f32,
    pub stones: usize,
}

// Every stored cell describes exactly the grid and diagonal sent to WebGPU.
struct Cell {
    nw: bool,
    heights: Vec<f32>,
}
pub struct Surface {
    origin: Vec2,
    step: f32,
    divisions: usize,
    cells: HashMap<(i32, i32), Cell>,
}

fn triangle([a, b, c, d]: [f32; 4], nw: bool, x: f32, y: f32) -> (f32, f32, f32) {
    let (h, dx, dy) = if nw {
        if x >= y {
            (a, b - a, d - b)
        } else {
            (a, d - c, c - a)
        }
    } else if x + y <= 1. {
        (a, b - a, c - a)
    } else {
        (b + c - d, d - c, d - b)
    };
    (h + x * dx + y * dy, dx, dy)
}

impl Surface {
    pub fn sample(&self, p: Vec2) -> Option<(f32, Vec3)> {
        let uv = (p - self.origin) * Vec2::new(1., -1.) / self.step;
        let k = uv.floor();
        let cell = self.cells.get(&(k.x as i32, k.y as i32))?;
        let n = self.divisions;
        let xy = (uv - k) * n as f32;
        let (x, y) = ((xy.x as usize).min(n - 1), (xy.y as usize).min(n - 1));
        let i = x + y * (n + 1);
        let (h, dx, dy) = triangle(
            [i, i + 1, i + n + 1, i + n + 2].map(|idx| cell.heights[idx]),
            cell.nw,
            xy.x - x as f32,
            xy.y - y as f32,
        );
        Some((h, Vec3::new(-dx, self.step / n as f32, dy).normalize()))
    }
}

// Replace complete regular quads only. Leave cliffs, skirts, missing cells
// and the bespoke Mahomet crossing intact. Unshared edges get zero offset.
pub fn refine(
    mesh: &mut TerrainMesh,
    segments: u32,
    center: Vec2,
    budget: Budget,
    paths: &Tread,
    displacement: Option<&dyn Fn(Vec2, f32, f32) -> f32>,
) -> Option<Surface> {
    let [x, _, z] = mesh.vertices[0].position;
    let origin = Vec2::new(x, z);
    let step = mesh.vertices[1].position[0] - x;
    if !(1.0..=45.).contains(&step) {
        return None;
    }
    // Standard relief can step over the whole bed. Keep at least two
    // intervals across a narrow tread, sharing one lattice with the survey.
    let target = if paths.is_empty() {
        budget.spacing
    } else {
        budget.spacing.min(0.35)
    };
    let n = ((step / target).ceil() as usize).clamp(2, 80);
    let spacing = step / n as f32;
    let mut surface = Surface {
        origin,
        step,
        divisions: n,
        cells: HashMap::new(),
    };
    let side = segments + 1;
    let end = mesh.surface_count as usize;
    let mut output = Vec::with_capacity(mesh.indices.len());
    let mut quads = Vec::new();
    let (mut lo, mut hi) = (IVec2::MAX, IVec2::MIN);
    let mut i = 0;
    while i < end {
        let a = mesh.indices[i];
        let b = a + 1;
        let c = a + side;
        let d = c + 1;
        let nw = mesh.indices.get(i..i + 6) == Some(&[a, b, d, a, d, c]);
        if d < side * side && i + 6 <= end && (nw || mesh.indices[i..i + 6] == [a, b, c, b, d, c]) {
            let [u, _, v] = mesh.vertices[a as usize].position;
            let start = Vec2::new(u, v);
            let mid = start + Vec2::new(0.5, -0.5) * step;
            if (mid - center).abs().max_element() <= budget.radius + step * 0.5 {
                let paths = paths.cell(mid, step);
                // Without a survey, spend triangles only on the trail corridor.
                if displacement.is_none() && paths.is_empty() {
                    output.extend_from_slice(&mesh.indices[i..i + 6]);
                    i += 6;
                    continue;
                }
                let key = ((a % side) as i32, (a / side) as i32);
                lo = lo.min(key.into());
                hi = hi.max(key.into());
                surface.cells.insert(
                    key,
                    Cell {
                        nw,
                        heights: Vec::new(),
                    },
                );
                quads.push((
                    key,
                    start,
                    paths,
                    [a, b, c, d].map(|idx| mesh.vertices[idx as usize]),
                ));
                i += 6;
                continue;
            }
        }
        output.extend_from_slice(&mesh.indices[i..i + 3]);
        i += 3;
    }
    if quads.is_empty() {
        return None;
    }
    // The DEM already has smooth normals. Differentiate only the added relief
    // on one shared lattice so adjacent cells use the same centred stencil.
    // A one-sample margin also covers unshared edges, where the normal stays
    // that of the original triangle.
    let size = (hi - lo + IVec2::ONE).as_uvec2();
    let pitch = size.x as usize * n + 3;
    let mut offsets = vec![0.; pitch * (size.y as usize * n + 3)];
    let index = |key, i, j| {
        let d = (IVec2::from(key) - lo).as_uvec2();
        (d.y as usize * n + j + 1) * pitch + d.x as usize * n + i + 1
    };
    let mut first = mesh.vertices.len();
    for &((cx, cy), start, ref paths, corners) in &quads {
        let base = corners.map(|v| v.position[1]);
        let open = |dx, dy| !surface.cells.contains_key(&(cx + dx, cy + dy));
        let edges = [open(-1, 0), open(1, 0), open(0, -1), open(0, 1)];
        let cell = &surface.cells[&(cx, cy)];
        let mut heights = Vec::with_capacity((n + 1).pow(2));
        for j in 0..=n {
            for i in 0..=n {
                let u = i as f32 / n as f32;
                let v = j as f32 / n as f32;
                let p = start + Vec2::new(u, -v) * step;
                let mut fade = ((budget.radius - p.distance(center)) / 6.).clamp(0., 1.);
                for (gap, outer) in [i, n - i, j, n - j].into_iter().zip(edges) {
                    if outer {
                        fade = fade.min(gap as f32 * spacing);
                    }
                }
                let y = triangle(base, cell.nw, u, v).0;
                let normal = std::array::from_fn(|axis| {
                    triangle(corners.map(|c| c.normal[axis]), cell.nw, u, v).0
                });
                let relief = displacement.map_or(0., |sample| sample(p, y, normal[1]));
                let offset = fade
                    * paths.shape(p, Vec3::from(normal), relief, |center| {
                        let uv = (center - origin) * Vec2::new(1., -1.) / step;
                        let k = uv.floor();
                        let other = surface.cells.get(&(k.x as i32, k.y as i32))?;
                        let a = k.y as u32 * side + k.x as u32;
                        let corners = [a, a + 1, a + side, a + side + 1]
                            .map(|idx| mesh.vertices[idx as usize].position[1]);
                        Some(triangle(corners, other.nw, uv.x - k.x, uv.y - k.y).0 - y)
                    });
                offsets[index((cx, cy), i, j)] = offset;
                let h = y + offset;
                heights.push(h);
                mesh.vertices.push(TerrainVertex {
                    position: [p.x, h, p.y],
                    normal,
                });
            }
        }
        surface.cells.get_mut(&(cx, cy))?.heights = heights;
    }
    let row = n + 1;
    for (key, _, _, _) in quads {
        let cell = &surface.cells[&key];
        let open = |dx, dy| !surface.cells.contains_key(&(key.0 + dx, key.1 + dy));
        let [west, east, north, south] = [open(-1, 0), open(1, 0), open(0, -1), open(0, 1)];
        for j in 0..=n {
            for i in 0..=n {
                let a = first + i + j * row;
                let base = Vec3::from_array(mesh.vertices[a].normal);
                let border =
                    (i == 0 && west) || (i == n && east) || (j == 0 && north) || (j == n && south);
                let k = index(key, i, j);
                let dx = offsets[k + 1] - offsets[k - 1];
                let dz = offsets[k - pitch] - offsets[k + pitch];
                let tilt = if border { 0. } else { base.y / (2. * spacing) };
                mesh.vertices[a].normal =
                    (base - Vec3::new(dx, 0., dz) * tilt).normalize().to_array();
                if i == n || j == n {
                    continue;
                }
                let a = a as u32;
                let c = a + row as u32;
                let ids = if cell.nw {
                    [a, a + 1, c + 1, a, c + 1, c]
                } else {
                    [a, a + 1, c, a + 1, c + 1, c]
                };
                output.extend_from_slice(&ids);
            }
        }
        first += row * row;
    }
    mesh.surface_count = output.len() as u32;
    output.extend_from_slice(&mesh.indices[end..]);
    mesh.indices = output;
    Some(surface)
}

/// Deterministic world lattice, so stepping back or changing quality never
/// re-rolls the gravel. Integer arithmetic also works on negative coordinates.
pub fn noise(x: i32, z: i32, seed: u32) -> f32 {
    let mut bits = (x as u32).wrapping_mul(1597334677)
        ^ (z as u32).wrapping_mul(3812015801)
        ^ seed.wrapping_mul(1103515245);
    bits = (bits ^ (bits >> 16)).wrapping_mul(0x7feb352d);
    bits = (bits ^ (bits >> 15)).wrapping_mul(0x846ca68b);
    ((bits ^ (bits >> 16)) >> 8) as f32 / 16777216.
}

pub fn width(distance: f32, bump: f32, rank: f32) -> f32 {
    let size = 0.045 + rank.powi(3) * 0.34 + (bump - 0.045).max(0.) * 2.35;
    size.min(0.10 + 0.29 * distance * distance)
}

/// Average the slope over the contact footprint, including across tile edges.
pub fn surface_normal(x: f32, z: f32, radius: f32, height: impl Fn(f32, f32) -> f32) -> Vec3 {
    let dx = height(x + radius, z) - height(x - radius, z);
    let dz = height(x, z + radius) - height(x, z - radius);
    Vec3::new(-dx, 2. * radius, -dz).normalize()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn coverage_includes_all_four_extremes_and_prefetch_respects_direction() {
        for x in [-1, 1] {
            for y in [-1, 1] {
                let edge = Vec2::new(9429. * x as f32, 9997. * y as f32);
                assert_eq!(massif_key(edge), (x * 37 * 256, -y * 39 * 256));
                assert_eq!(ahead(edge, edge - Vec2::X, true), None);
            }
        }
        let p = Vec2::new(-104., 0.);
        assert_eq!(ahead(p, p + Vec2::X, false), Some((-256, 0)));
        assert_eq!(ahead(p, p + Vec2::X, true), None);
        assert_eq!(ahead(p, p - Vec2::X, false), None);
        assert_eq!(ahead(p, p, false), None);
        assert_eq!(ahead(p, Vec2::ZERO, false), None);
        assert_eq!(ahead(Vec2::Y * 120., Vec2::Y * 119., true), Some((0, -256)));
    }

    #[test]
    fn desktop_radius_respects_the_pack_overlap_and_regulator() {
        let mut previous = 0.;
        for detail in [Detail::Standard, Detail::Ultra, Detail::Cinema] {
            let b = detail.budget(false, false);
            let low = detail.budget(false, true);
            assert!(b.radius > previous && b.radius <= (336. - 256.) / 2.);
            assert!(low.radius <= b.radius && low.stones <= b.stones);
            assert_eq!(b.spacing, low.spacing);
            previous = b.radius;
        }
        assert_eq!(Detail::Standard.budget(false, false).radius, 18.);
    }
    #[test]
    fn mobile_keeps_distinct_detail_levels_and_bounds_cost_under_load() {
        for d in [Detail::Standard, Detail::Ultra, Detail::Cinema] {
            let desktop = d.budget(false, false);
            let mobile = d.budget(true, false);
            let slow = d.budget(true, true);
            assert!(desktop.radius > mobile.radius && mobile.radius > slow.radius);
            assert!(desktop.stones > mobile.stones && mobile.stones > slow.stones);
            assert!(desktop.spacing < mobile.spacing && mobile.spacing <= slow.spacing);
        }
    }

    #[test]
    fn packed_windows_validate_keys_scales_size_and_mask() {
        for mobile in [true, false] {
            let mut raw = b"HLD1".to_vec();
            raw.extend(256i32.to_le_bytes());
            raw.extend((-512i32).to_le_bytes());
            raw.push(if mobile { 2 } else { 1 });
            let n = if mobile { 337 * 337 } else { 673 * 673 };
            raw.resize(13 + n, (-4i8) as u8);
            raw.resize(13 + 2 * n, 5);
            raw[13 + n + n / 2 + 1] = 1 | (4 << 3);
            let pack = |data: &[u8]| miniz_oxide::deflate::compress_to_vec_zlib(data, 1);
            let buf = pack(&raw);
            let k = (256, -512);
            let p = Patch::compact(k, &buf, mobile).unwrap();
            let origin = Vec2::new(256., 512.);
            assert_eq!(p.at(origin), (5, 0));
            assert!((p.detail(origin) + 0.1).abs() < 0.00001);
            let east = origin + Vec2::X * if mobile { 1. } else { 0.5 };
            assert_eq!(p.at(east), (1, 4));
            assert_eq!(p.detail(east), 0.);
            assert!(Patch::compact((256, 512), &buf, mobile).is_none());
            assert!(Patch::compact(k, &buf, !mobile).is_none());
            assert!(Patch::compact(k, &buf[..buf.len() - 3], mobile).is_none());
            raw.push(0);
            assert!(Patch::compact(k, &pack(&raw), mobile).is_none());
        }
    }

    #[test]
    fn static_coverage_is_limited_to_the_exported_corridor() {
        let path = pilot_url(key(Vec2::new(3130., 1603.))).unwrap();
        assert!(path.starts_with("assets/renclusa/3072_-1664.bin?v="));
        assert!(pilot_url((3072, -1536)).is_some());
        assert!(pilot_url((0, 0)).is_none());
        assert!(pilot_url((3072, 1664)).is_none());
    }

    #[test]
    fn sole_follows_a_local_ramp_without_tilting_the_whole_shadow() {
        let h = |x: f32, z: f32| {
            if x.abs() <= 0.2 && z.abs() <= 0.2 {
                1900. + 0.25 * x - 0.1 * z
            } else {
                1900.
            }
        };
        let n = surface_normal(0., 0., 0.12, h);
        assert!(n.distance(Vec3::new(-0.25, 1., 0.1).normalize()) < 0.001);
        assert_eq!(surface_normal(0., 0., 1., h), Vec3::Y);
    }

    fn patch() -> Patch {
        let mut bytes = vec![0; COUNT * 3];
        for pair in bytes[..COUNT * 2].chunks_exact_mut(2) {
            pair.copy_from_slice(&19500u16.to_le_bytes());
        }
        bytes[COUNT * 2..].fill(2);
        let middle = COUNT / 2;
        bytes[middle * 2..middle * 2 + 2].copy_from_slice(&19502u16.to_le_bytes());
        bytes[COUNT * 2 + middle - SIDE] = 4 | (3 << 3);
        Patch::decode((0, 0), bytes).unwrap()
    }
    #[test]
    fn north_is_a_decreasing_row_and_missing_measurements_are_neutral() {
        let mut p = patch();
        assert_eq!(key(Vec2::new(3129.98, 1603.73)), (3072, -1664));
        assert_eq!(p.at(Vec2::new(0., 0.5)), (4, 3));
        assert_eq!(p.at(Vec2::new(0., -0.5)), (2, 0));
        assert_eq!(p.at(Vec2::new(129., 0.)), (0, 0));
        assert!(Patch::decode((0, 0), vec![1; 10]).is_none());
        assert!((p.detail(Vec2::ZERO) - 0.2).abs() < 0.001);
        assert_eq!(p.detail(Vec2::splat(127.)), 0.);
        p.bytes[2 * COUNT + COUNT / 2 + 3] = 0;
        assert_eq!(p.detail(Vec2::ZERO), 0.);
    }
    #[test]
    fn joints_only_cut_steep_surveyed_rock_within_the_residual_budget() {
        let mut tile = patch();
        let point = Vec2::ZERO;
        let sample = tile.mask_start + COUNT / 2;
        for class in [0, 1, 3, 4] {
            tile.bytes[sample] = 2 | (class << 3);
            assert_eq!(tile.bedrock(point, 2950., 0.1, 0.15), 0.15);
        }
        tile.bytes[sample] = 2 << 3;
        assert_eq!(tile.bedrock(point, 2950., 0.1, 0.15), 0.15);
        tile.bytes[sample] |= 1;
        assert_eq!(tile.bedrock(point, 2950., 0.85, 0.15), 0.15);
        let mut cuts = false;
        let mut ledges = false;
        for i in 0..100 {
            let h = 2950. + i as f32 * 0.13;
            let value = tile.bedrock(point, h, 0.4, 0.);
            cuts |= value < -0.07;
            ledges |= value > 0.04;
            for raw in [-0.26, 0.35] {
                assert!((-0.26..=0.35).contains(&tile.bedrock(point, h, 0.4, raw)));
            }
        }
        assert!(cuts && ledges);
    }

    #[test]
    fn refined_triangles_preserve_skirts_edges_and_the_drawn_contact() {
        let p = patch();
        assert_eq!(p.key, (0, 0));
        for diag in [[0, 1, 3, 0, 3, 2], [0, 1, 2, 1, 3, 2]] {
            let mut mesh = TerrainMesh {
                surface_count: 6,
                indices: diag.into_iter().chain([0, 2, 1]).collect(),
                vertices: [[-2., 2.], [2., 2.], [-2., -2.], [2., -2.]]
                    .map(|[x, z]| TerrainVertex {
                        position: [x, 100. + x + z, z],
                        normal: Vec3::Y.to_array(),
                    })
                    .to_vec(),
            };
            let surface = refine(
                &mut mesh,
                1,
                Vec2::ZERO,
                Detail::Ultra.budget(false, false),
                &Tread::default(),
                Some(&|point, _, _| p.detail(point)),
            )
            .unwrap();
            assert_eq!(mesh.surface_count, 8 * 8 * 6);
            assert_eq!(&mesh.indices[mesh.surface_count as usize..], &[0, 2, 1]);
            assert_eq!(surface.sample(Vec2::new(-2., 0.)).unwrap().0, 98.);
            assert!(surface.sample(Vec2::new(3., 0.)).is_none());
            let (h, n) = surface.sample(Vec2::ZERO).unwrap();
            assert!((h - 100.2).abs() < 0.001);
            assert!(n.y > 0. && n.is_normalized());
            for ids in mesh.indices[..mesh.surface_count as usize].chunks_exact(3) {
                let a = Vec3::from(mesh.vertices[ids[0] as usize].position);
                let b = Vec3::from(mesh.vertices[ids[1] as usize].position);
                let c = Vec3::from(mesh.vertices[ids[2] as usize].position);
                let center = (a + b + c) / 3.;
                let (h, n) = surface.sample(Vec2::new(center.x, center.z)).unwrap();
                assert!((h - center.y).abs() < 0.0001);
                assert!(n.dot((b - a).cross(c - a).normalize()) > 0.999);
            }
        }
    }

    #[test]
    fn refined_shading_follows_the_original_diagonal_and_open_edges() {
        let corners = [[-2., 2.], [2., 2.], [-2., -2.], [2., -2.]].map(|[x, z]| TerrainVertex {
            position: [x, 100. + x * z, z],
            normal: Vec3::new(x * z, 4., -x).normalize().into(),
        });
        for nw in [true, false] {
            let mut mesh = TerrainMesh {
                surface_count: 6,
                indices: if nw {
                    vec![0, 1, 3, 0, 3, 2]
                } else {
                    vec![0, 1, 2, 1, 3, 2]
                },
                vertices: corners.to_vec(),
            };
            refine(
                &mut mesh,
                1,
                Vec2::ZERO,
                Detail::Ultra.budget(false, false),
                &Tread::default(),
                Some(&|_, _, _| 0.2),
            )
            .unwrap();
            for v in &mesh.vertices[4..] {
                let [x, _, z] = v.position;
                if x.abs() == 2. || z.abs() == 2. {
                    let base = Vec3::new(x * z, 4., -x).normalize();
                    assert!(Vec3::from(v.normal).distance(base) < 1e-5);
                }
            }
            let center = Vec3::from(mesh.vertices[4 + 4 * 9 + 4].normal);
            let diagonal = Vec3::new(if nw { -4. } else { 4. }, 4., 0.).normalize();
            assert!(center.distance(diagonal) < 1e-5);
        }
    }

    #[test]
    fn neighbouring_cells_share_the_residual_gradient_on_both_axes() {
        let mut mesh = TerrainMesh {
            surface_count: 24,
            indices: vec![
                0, 1, 4, 0, 4, 3, 1, 2, 4, 2, 5, 4, 3, 4, 6, 4, 7, 6, 4, 5, 8, 4, 8, 7,
            ],
            vertices: (0..9)
                .map(|i| {
                    let x = (i % 3) as f32 * 4. - 4.;
                    let z = 4. - (i / 3) as f32 * 4.;
                    TerrainVertex {
                        position: [x, 100. + x.abs() + z.abs(), z],
                        normal: Vec3::Y.to_array(),
                    }
                })
                .collect(),
        };
        let surface = refine(
            &mut mesh,
            2,
            Vec2::ZERO,
            Detail::Ultra.budget(false, false),
            &Tread::default(),
            Some(&|p, _, _| 0.02 * p.length_squared() + 0.04 * p.x - 0.03 * p.y),
        )
        .unwrap();
        let mut checked = 0;
        for v in &mesh.vertices[9..] {
            let [x, y, z] = v.position;
            if (x == 0. || z == 0.) && x.abs().max(z.abs()) <= 2. {
                let expected = Vec3::new(-0.04 * x - 0.04, 1., 0.03 - 0.04 * z).normalize();
                assert!(Vec3::from(v.normal).distance(expected) < 1e-5);
                assert_eq!(surface.sample(Vec2::new(x, z)).unwrap().0, y);
                checked += 1;
            }
        }
        assert_eq!(checked, 36);
    }

    #[test]
    fn repeatable_gravel_preserves_the_central_tread() {
        assert_eq!(noise(40, -13, 1), noise(40, -13, 1));
        assert_ne!(noise(40, -13, 1), noise(40, -13, 2));
        assert!(width(0., 0.35, 1.) <= 0.1);
        assert!(width(2., 0.35, 1.) > 0.9);
        assert!(Detail::Standard.stones() < Detail::Ultra.stones());
        assert!(Detail::Cinema.stones() > Detail::Ultra.stones());
    }
}
