//! Split only edges shared by two eligible faces. Tile boundaries, skirts,
//! path corridors and the pre-refined Mahomet surface remain untouched.
use glam::{IVec2, Vec2, Vec3, Vec3Swizzles};
use pyren3d_terrain::{vegetation::smoothstep, TerrainMesh, TerrainVertex};
use std::collections::HashMap;

pub const RANGE: f32 = 72.;

#[derive(Default)]
struct Edge {
    uses: u8,
    midpoint: Option<u32>,
}

fn edges([a, b, c]: [u32; 3]) -> [[u32; 2]; 3] {
    [[a, b], [b, c], [c, a]].map(|[a, b]| [a.min(b), a.max(b)])
}

// Coherent inclined beds, with varying exposure along the same fold.
fn shelf(p: Vec3) -> f32 {
    let band = (p.x * 0.52 - p.z * 0.32 + p.y * 0.67).sin();
    let grain = (p.x * 0.32 + p.z * 0.41 - band).cos();
    (0.13 + 0.19 * band + 0.13 * grain).max(0.)
}

pub fn refine(
    mesh: &mut TerrainMesh,
    grid_vertices: u32,
    eye: Vec3,
    protected: impl Fn(Vec3) -> bool,
) -> usize {
    let end = mesh.surface_count as usize;
    let mut links = HashMap::<[u32; 2], Edge>::new();
    let mut faces = Vec::new();
    for (index, t) in mesh.indices[..end].chunks_exact(3).enumerate() {
        let ids = [t[0], t[1], t[2]];
        if ids.iter().any(|&i| i >= grid_vertices) {
            continue;
        }
        let p = ids.map(|i| Vec3::from(mesh.vertices[i as usize].position));
        let mid = (p[0] + p[1] + p[2]) / 3.;
        if mid.distance_squared(eye) >= RANGE * RANGE {
            continue;
        }
        let face = (p[1] - p[0]).cross(p[2] - p[0]).normalize_or_zero();
        if !(0.16..0.9).contains(&face.y) || protected(mid) {
            continue;
        }
        faces.push((index * 3, ids));
        for key in edges(ids) {
            links.entry(key).or_default().uses += 1;
        }
    }
    let mut extra = Vec::new();
    for (index, ids) in faces {
        let mids = edges(ids).map(|key| {
            let e = links.get_mut(&key).unwrap();
            if e.uses != 2 {
                return None;
            }
            if e.midpoint.is_some() {
                return e.midpoint;
            }
            let [a, b] = key.map(|i| mesh.vertices[i as usize]);
            let p = (Vec3::from(a.position) + Vec3::from(b.position)) * 0.5;
            let n = (Vec3::from(a.normal) + Vec3::from(b.normal)).normalize_or_zero();
            let strength =
                (1. - smoothstep(0.47, 0.87, n.y)) * (1. - smoothstep(42., RANGE, p.distance(eye)));
            let h = strength * shelf(p);
            if h < 0.018 {
                return None;
            }
            let gradient = Vec3::new(
                shelf(p + Vec3::X) - shelf(p - Vec3::X),
                0.,
                shelf(p + Vec3::Z) - shelf(p - Vec3::Z),
            ) * 0.5;
            let normal = (n - gradient * strength * n.y).normalize_or_zero();
            e.midpoint = Some(mesh.vertices.len() as u32);
            mesh.vertices.push(TerrainVertex {
                position: (p + Vec3::Y * h).into(),
                normal: normal.into(),
            });
            e.midpoint
        });
        let Some(k) = (0..3)
            .find(|&i| mids[i].is_some() && mids[(i + 2) % 3].is_none())
            .or_else(|| mids[0].map(|_| 0))
        else {
            continue;
        };
        let [a, b, c] = [ids[k], ids[(k + 1) % 3], ids[(k + 2) % 3]];
        let ab = mids[k].unwrap();
        let first = match (mids[(k + 1) % 3], mids[(k + 2) % 3]) {
            (Some(bc), Some(ca)) => {
                extra.extend_from_slice(&[ab, b, bc, bc, c, ca, ab, bc, ca]);
                [a, ab, ca]
            }
            (Some(bc), None) => {
                extra.extend_from_slice(&[ab, b, bc, ab, bc, c]);
                [a, ab, c]
            }
            _ => {
                extra.extend_from_slice(&[ab, b, c]);
                [a, ab, c]
            }
        };
        mesh.indices[index..index + 3].copy_from_slice(&first);
    }
    let added = extra.len() / 3;
    mesh.surface_count += extra.len() as u32;
    mesh.indices.splice(end..end, extra);
    added
}

// Only the split triangles differ from the regular height grid. Keep them
// with their tile, grouped by the original cell, for local rig contacts.
pub struct Surface {
    origin: Vec2,
    step: f32,
    cells: HashMap<IVec2, Vec<[Vec3; 3]>>,
}

impl Surface {
    pub fn from_mesh(mesh: &TerrainMesh, first_new: usize) -> Self {
        let origin = Vec3::from(mesh.vertices[0].position).xz();
        let mut surface = Self {
            origin,
            step: mesh.vertices[1].position[0] - origin.x,
            cells: HashMap::new(),
        };
        for face in mesh.indices[..mesh.surface_count as usize].chunks_exact(3) {
            if face.iter().all(|&i| (i as usize) < first_new) {
                continue;
            }
            let triangle =
                [face[0], face[1], face[2]].map(|i| Vec3::from(mesh.vertices[i as usize].position));
            let [a, b, c] = triangle;
            let key = surface.cell((a + b + c).xz() / 3.);
            surface.cells.entry(key).or_default().push(triangle);
        }
        surface
    }

    fn cell(&self, p: Vec2) -> IVec2 {
        ((p - self.origin) / self.step).floor().as_ivec2()
    }

    pub fn height(&self, p: Vec2) -> Option<f32> {
        self.cells
            .get(&self.cell(p))?
            .iter()
            .find_map(|&[a, b, c]| {
                let (ab, ac, ap) = ((b - a).xz(), (c - a).xz(), p - a.xz());
                let det = ab.perp_dot(ac);
                let u = ap.perp_dot(ac) / det;
                let v = ab.perp_dot(ap) / det;
                (u >= -1e-5 && v >= -1e-5 && u + v <= 1.00001)
                    .then_some(a.y + u * (b.y - a.y) + v * (c.y - a.y))
            })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn slope() -> TerrainMesh {
        TerrainMesh {
            vertices: [[-2., -2., 2.], [2., 2., 2.], [-2., -2., -2.], [2., 2., -2.]]
                .map(|position| TerrainVertex {
                    position,
                    normal: Vec3::new(-1., 1., 0.).normalize().into(),
                })
                .to_vec(),
            indices: vec![0, 1, 2, 1, 3, 2, 2, 1, 0],
            surface_count: 6,
        }
    }
    #[test]
    fn subdivision_shares_one_edge_and_preserves_winding_and_skirt() {
        let mut m = slope();
        let old = m.vertices.clone();
        assert_eq!(refine(&mut m, 4, Vec3::ZERO, |_| false), 2);
        assert_eq!(&m.vertices[..4], old.as_slice());
        assert_eq!(m.vertices.len(), 5);
        assert_eq!(m.surface_count, 12);
        assert_eq!(&m.indices[12..], &[2, 1, 0]);
        let mut area = 0.;
        for t in m.indices[..12].chunks_exact(3) {
            assert!(t.contains(&4));
            let [a, b, c] = [t[0], t[1], t[2]].map(|i| Vec3::from(m.vertices[i as usize].position));
            let twice = (b - a).cross(c - a).y;
            assert!(twice > 0.);
            area += twice;
        }
        assert!((area - 32.).abs() < 0.001);
        // A 45 degree slope attenuates the 26 cm shelf at the origin.
        let expected = 0.26 * (1. - smoothstep(0.47, 0.87, std::f32::consts::FRAC_1_SQRT_2));
        assert!((m.vertices[4].position[1] - expected).abs() < 1e-5);
        assert!(Vec3::from(m.vertices[4].normal).is_normalized());
    }
    #[test]
    fn contact_height_matches_the_split_faces_without_using_the_skirt() {
        let mut m = slope();
        let first = m.vertices.len();
        refine(&mut m, 4, Vec3::ZERO, |_| false);
        let surface = Surface::from_mesh(&m, first);
        let crest = m.vertices[first].position[1];
        assert!((surface.height(Vec2::ZERO).unwrap() - crest).abs() < 1e-5);
        for face in m.indices[..m.surface_count as usize].chunks_exact(3) {
            let [a, b, c] =
                [face[0], face[1], face[2]].map(|i| Vec3::from(m.vertices[i as usize].position));
            let p = (a + b + c) / 3.;
            assert!((surface.height(p.xz()).unwrap() - p.y).abs() < 1e-5);
        }
        assert!(surface.height(Vec2::splat(3.)).is_none());
        assert!(Surface::from_mesh(&slope(), first)
            .height(Vec2::ZERO)
            .is_none());
    }

    #[test]
    fn bypasses_distant_paths_flat_and_custom_geometry() {
        let mut m = slope();
        assert_eq!(refine(&mut m, 4, Vec3::ZERO, |p| p.x > 0.), 0);
        assert_eq!(refine(&mut m, 4, Vec3::X * 90., |_| false), 0);
        assert_eq!(refine(&mut m, 3, Vec3::ZERO, |_| false), 0);
        for v in &mut m.vertices {
            v.position[1] = 0.;
        }
        assert_eq!(refine(&mut m, 4, Vec3::ZERO, |_| false), 0);
        assert_eq!(m.indices, slope().indices);
    }
}
