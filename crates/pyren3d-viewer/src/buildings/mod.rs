//! Refuge meshes in metres relative to the OSM point, X east, Y up, Z north.
//! The long axis of each wing is local X. Its eaves stay horizontal even
//! when the underlying terrain tile changes. The basement extends into it.
use glam::{vec2, vec3, Vec2, Vec3, Vec3Swizzles};

pub mod aid;
#[cfg(target_arch = "wasm32")]
pub mod gpu;
mod people;
mod sites;
pub use sites::model;

// RGB in sRGB, last byte selects the surface in buildings.wgsl.
type Finish = [u8; 4];
const STONE: Finish = [167, 155, 136, 1];
const SLATE: Finish = [64, 69, 78, 2];
const TIMBER: Finish = [150, 100, 64, 3];
const ZINC: Finish = [176, 184, 188, 4];
const WINDOW: Finish = [54, 80, 99, 5];
const SOLAR: Finish = [41, 57, 78, 6];
const TRIM: Finish = [59, 49, 44, 0];
const BASE: Finish = [123, 116, 105, 1];

#[repr(C)]
#[derive(Clone, Copy)]
#[cfg_attr(target_arch = "wasm32", derive(bytemuck::Pod, bytemuck::Zeroable))]
pub struct Vertex {
    position: [f32; 3],
    normal: [f32; 3],
    uv: [f32; 2],
    finish: Finish,
}

pub struct Model {
    pub shell: Vec<Vertex>,
    pub detail: Vec<Vertex>,
    pub top: f32,
    pub view: Vec2,
    pub span: f32,
    pub wings: Vec<Wing>,
}

impl Model {
    fn new(span: f32, bearing: f32) -> Self {
        let (east, north) = bearing.to_radians().sin_cos();
        Self {
            shell: Vec::new(),
            detail: Vec::new(),
            top: 0.,
            view: vec2(east, north),
            span,
            wings: Vec::new(),
        }
    }

    /// Keep a runner visible if the chase camera passes through a wall.
    /// The ray goes only as far as the runner, never through buildings behind.
    pub fn opacity(&self, eye: Vec3, runner: Option<Vec3>) -> f32 {
        let end = runner.unwrap_or(eye);
        self.wings
            .iter()
            .map(|w| {
                let a = w.local(eye);
                let d = w.local(end) - a;
                // Clip the segment against the three pairs of walls.
                let mut start = 0.0_f32;
                let mut stop = 1.0_f32;
                for (p, step, low, high) in [
                    (a.x, d.x, -w.x - 0.45, w.x + 0.45),
                    (a.z, d.z, -w.z - 0.45, w.z + 0.45),
                    (a.y, d.y, -12., w.eave + w.rise + 0.4),
                ] {
                    if step.abs() < 1e-5 {
                        if p < low || p > high {
                            return 1.;
                        }
                    } else {
                        let t = (low - p) / step;
                        let u = (high - p) / step;
                        start = start.max(t.min(u));
                        stop = stop.min(t.max(u));
                    }
                }
                if start > stop {
                    1.
                } else if start == 0. {
                    0.
                } else {
                    0.17
                }
            })
            .fold(1., f32::min)
    }
}

#[derive(Clone, Copy)]
pub struct Wing {
    pub center: Vec3,
    pub axis: Vec2,
    pub x: f32,
    pub z: f32,
    pub eave: f32,
    pub rise: f32,
}

impl Wing {
    fn new(center: Vec3, angle: f32, size: [f32; 2], eave: f32, rise: f32) -> Self {
        let (s, c) = angle.to_radians().sin_cos();
        Self {
            center,
            axis: vec2(c, s),
            x: size[0] * 0.5,
            z: size[1] * 0.5,
            eave,
            rise,
        }
    }

    fn rotate(self, p: Vec3) -> Vec3 {
        let q = self.axis * p.x + self.axis.perp() * p.z;
        vec3(q.x, p.y, q.y)
    }

    fn local(self, p: Vec3) -> Vec3 {
        let d = p - self.center;
        vec3(d.xz().dot(self.axis), d.y, d.xz().dot(self.axis.perp()))
    }

    /// A flat-shaded convex face. Use local metre coordinates for the
    /// masonry and roofing, and the complete unit square for each pane.
    fn face(self, out: &mut Vec<Vertex>, points: &[Vec3], outward: Vec3, finish: Finish) {
        let u = (points[1] - points[0]).normalize();
        let normal = u.cross(points[2] - points[0]).normalize();
        let v = normal.cross(u);
        let normal = self
            .rotate(normal * normal.dot(outward).signum())
            .to_array();
        let vertex = |i: usize| {
            let p = points[i];
            let uv = if finish == WINDOW {
                [[0., 0.], [1., 0.], [1., 1.], [0., 1.]][i]
            } else {
                [p.dot(u), p.dot(v)]
            };
            Vertex {
                position: (self.center + self.rotate(p)).to_array(),
                normal,
                uv,
                finish,
            }
        };
        for i in 2..points.len() {
            out.extend([vertex(0), vertex(i - 1), vertex(i)]);
        }
    }

    fn slab(self, out: &mut Vec<Vertex>, center: Vec3, size: Vec3, finish: Finish) {
        for axis in [Vec3::X, Vec3::Y, Vec3::Z] {
            let u = if axis == Vec3::X { Vec3::Z } else { Vec3::X } * size * 0.5;
            let v = if axis == Vec3::Y { Vec3::Z } else { Vec3::Y } * size * 0.5;
            for side in [-1., 1.] {
                let c = center + side * axis * size * 0.5;
                self.face(
                    out,
                    &[c - u - v, c + u - v, c + u + v, c - u + v],
                    side * axis,
                    finish,
                );
            }
        }
    }

    fn walls(self, m: &mut Model, finish: Finish) {
        m.wings.push(self);
        let bottom = -12.;
        let plinth = 0.30;
        self.slab(
            &mut m.shell,
            Vec3::Y * ((bottom + plinth) * 0.5),
            vec3(2. * self.x + 0.12, plinth - bottom, 2. * self.z + 0.12),
            BASE,
        );
        self.slab(
            &mut m.shell,
            Vec3::Y * ((plinth + self.eave) * 0.5),
            vec3(2. * self.x, self.eave - plinth, 2. * self.z),
            finish,
        );
    }

    /// hip is the setback of the ridge ends. A zero setback gives gables.
    fn house(self, m: &mut Model, wall: Finish, roof: Finish, overhang: f32, hip: f32) {
        self.walls(m, wall);
        let x = self.x + overhang;
        let z = self.z + overhang;
        let peak = self.eave + self.rise;
        let edge = self.eave - self.rise * overhang / self.z;
        let ridge = x - hip;
        for side in [-1., 1.] {
            let a = vec3(-x, edge, side * z);
            let b = vec3(x, edge, side * z);
            let c = vec3(ridge, peak, 0.);
            let d = vec3(-ridge, peak, 0.);
            self.face(&mut m.shell, &[a, b, c, d], Vec3::Y, roof);
            let lip = Vec3::Y * 0.15;
            self.face(
                &mut m.shell,
                &[a - lip, b - lip, b, a],
                Vec3::Z * side,
                TRIM,
            );
            if hip > 0. {
                self.face(
                    &mut m.shell,
                    &[
                        vec3(x * side, edge, -z),
                        vec3(x * side, edge, z),
                        vec3(ridge * side, peak, 0.),
                    ],
                    Vec3::Y,
                    roof,
                );
            } else {
                self.face(
                    &mut m.shell,
                    &[
                        vec3(self.x * side, self.eave, -self.z),
                        vec3(self.x * side, self.eave, self.z),
                        vec3(self.x * side, peak, 0.),
                    ],
                    Vec3::X * side,
                    wall,
                );
                for (p, q) in [(a, d), (b, c)] {
                    self.face(&mut m.shell, &[p - lip, q - lip, q, p], Vec3::X * p.x, TRIM);
                }
            }
        }
    }

    /// Place a panel on either a gable (±X) or an eaves wall (±Z).
    fn panel(
        self,
        m: &mut Model,
        side: Vec3,
        at: f32,
        bottom: f32,
        size: [f32; 2],
        finish: Finish,
    ) {
        let along = side.abs().zyx();
        let c = side * vec3(self.x + 0.045, 0., self.z + 0.045) + along * at + Vec3::Y * bottom;
        let u = along * (size[0] * 0.5);
        let v = Vec3::Y * size[1];
        self.face(
            &mut m.detail,
            &[c - u, c + u, c + u + v, c - u + v],
            side,
            finish,
        );
    }

    fn row(
        self,
        m: &mut Model,
        side: Vec3,
        y: f32,
        count: usize,
        size: [f32; 2],
        shutters: Option<Finish>,
    ) {
        // The available width narrows towards the ridge on gable ends.
        let half = if side.x == 0. {
            self.x
        } else {
            self.z * (1. - ((y + size[1] - self.eave) / self.rise).clamp(0., 1.))
        };
        for i in 0..count {
            let x = half * ((2 * i + 1) as f32 / count as f32 - 1.);
            self.panel(m, side, x, y, size, WINDOW);
            if let Some(color) = shutters {
                for sign in [-1., 1.] {
                    self.panel(
                        m,
                        side,
                        x + sign * size[0] * 0.74,
                        y,
                        [size[0] * 0.43, size[1]],
                        color,
                    );
                }
            }
        }
    }

    fn door(self, m: &mut Model, side: Vec3, at: f32, finish: Finish) {
        self.panel(m, side, at, 0.28, [1.15, 2.1], TRIM);
        let raised = Self {
            center: self.center + self.rotate(side) * 0.035,
            ..self
        };
        raised.panel(m, side, at, 0.29, [0.95, 1.98], finish);
        let p = side * vec3(self.x, 0., self.z) + side.abs().zyx() * at;
        self.steps(m, side, p + Vec3::Y * 0.24);
    }

    fn steps(self, m: &mut Model, side: Vec3, start: Vec3) {
        // The terrain itself clips the lower treads on level sites.
        let size = side.abs() * 0.31 + side.abs().zyx() * 1.55 + Vec3::Y * 6.;
        for i in 0..7 {
            let p = start + side * (0.155 + 0.31 * i as f32) - Vec3::Y * (3. + 0.18 * i as f32);
            self.slab(&mut m.detail, p, size, BASE);
        }
    }

    fn chimney(self, m: &mut Model, x: f32) {
        let y = self.eave + self.rise;
        self.slab(
            &mut m.detail,
            vec3(x, y, 0.34),
            vec3(0.64, 1.8, 0.68),
            STONE,
        );
        self.slab(
            &mut m.detail,
            vec3(x, y + 0.94, 0.34),
            vec3(0.84, 0.16, 0.88),
            SLATE,
        );
    }

    /// Inset skylights or collectors, parallel to the slope.
    fn skylights(self, m: &mut Model, side: f32, count: usize, coverage: f32) {
        let step = self.x * 1.8 / count as f32;
        let point = |x, f| {
            vec3(
                x,
                self.eave + self.rise * (1. - f) + 0.085,
                side * self.z * f,
            )
        };
        for i in 0..count {
            let mid = (i as f32 + 0.5) * step - self.x * 0.9;
            let a = mid - step * coverage * 0.5;
            let b = mid + step * coverage * 0.5;
            self.face(
                &mut m.detail,
                &[
                    point(a, 0.25),
                    point(b, 0.25),
                    point(b, 0.69),
                    point(a, 0.69),
                ],
                Vec3::Y,
                if coverage < 0.6 { WINDOW } else { SOLAR },
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_catalogue_point_has_a_finite_mesh_at_real_world_scale() {
        let sites =
            pyren3d_terrain::parse_refuges(include_str!("../../assets/refuges.geojson")).unwrap();
        for r in sites {
            let m = model(&r.id).unwrap_or_else(|| panic!("missing {}", r.name));
            assert!((3.0..14.).contains(&m.top));
            assert!((4.0..65.).contains(&m.span));
            assert!(m.view.is_normalized());
            assert!(!m.wings.is_empty() && m.wings.len() <= 6);
            for group in [&m.shell, &m.detail] {
                assert!(!group.is_empty() && group.len() % 3 == 0);
                for tri in group.chunks_exact(3) {
                    let p = |i: usize| Vec3::from(tri[i].position);
                    let n = (p(1) - p(0)).cross(p(2) - p(0)).normalize();
                    let normal = Vec3::from(tri[0].normal);
                    assert!(
                        normal.dot(n).abs() > 0.999,
                        "{} {:?}",
                        r.name,
                        tri[0].position
                    );
                    assert!(p(0).xz().length() < m.span);
                    assert!(Vec2::from(tri[0].uv).is_finite());
                }
            }
        }
        assert!(model("way/unknown").is_none());
    }

    #[test]
    fn gable_windows_stay_under_the_roof() {
        for id in ["way/390374444", "way/326817179", "way/188469292"] {
            let m = model(id).unwrap();
            for w in &m.wings {
                for vertex in m.detail.iter().filter(|v| v.finish == WINDOW) {
                    let p = w.local(Vec3::from(vertex.position));
                    if (p.x.abs() - w.x - 0.045).abs() < 0.002 {
                        let roof = w.eave + w.rise * (1. - p.z.abs() / w.z);
                        assert!(p.y < roof, "{id}: window {p:?} above roof {roof}");
                    }
                }
            }
        }
    }

    #[test]
    fn cutaway_respects_roofs_and_ends_at_the_runner() {
        let m = model("way/850069362").unwrap();
        let eye = vec3(0., 2., 9.);
        assert_eq!(m.opacity(eye, Some(vec3(0., 1., 5.))), 1.);
        assert!(m.opacity(eye, Some(vec3(0., 1., -5.))) < 0.25);
        // The broadcast drone follows from 36 m back and 22 m above.
        let drone = vec3(0., 23., 36.);
        assert!(m.opacity(drone, Some(Vec3::Y)) < 0.25);
        assert_eq!(m.opacity(Vec3::Y * 8., None), 1.);
        assert_eq!(m.opacity(Vec3::Y, None), 0.);
    }
}
