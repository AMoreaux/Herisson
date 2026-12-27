//! Refuge meshes in metres relative to the OSM point, X east, Y up, Z north.
//! The long axis of each wing is local X. Its eaves stay horizontal even
//! when the underlying terrain tile changes. The basement extends into it.
use glam::{vec2, vec3, Vec2, Vec3, Vec3Swizzles};

pub mod aid;
mod cave;
pub mod crossings;
pub mod fireflies;
#[cfg(target_arch = "wasm32")]
pub mod gpu;
pub mod night;
pub mod parking;
mod people;
mod sites;
pub mod walls;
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
    /// Camera offset per metre of horizontal distance from the refuge.
    pub view: Vec3,
    pub span: f32,
    pub doorstep: Option<Vec2>,
    pub entrance: Option<(Vec3, Vec3)>,
    floors: Vec<(Wing, Vec3, Vec3)>,
    clearance_points: Vec<Vec3>,
    /// Horizontal allowance for roof and trim beyond the walls.
    cutaway_margin: f32,
    /// Walkable structures stay visible when the camera cuts through the hut.
    pub terrace: Vec<Vertex>,
    /// Top rail segments, independent of the walls that hide the walker.
    barriers: Vec<[Vec3; 2]>,
    pub wings: Vec<Wing>,
}

impl Model {
    fn new(span: f32, bearing: f32) -> Self {
        let (east, north) = bearing.to_radians().sin_cos();
        Self {
            shell: Vec::new(),
            detail: Vec::new(),
            top: 0.,
            view: vec3(east, 0.42, north),
            span,
            doorstep: None,
            entrance: None,
            floors: Vec::new(),
            clearance_points: Vec::new(),
            cutaway_margin: 0.45,
            terrace: Vec::new(),
            barriers: Vec::new(),
            wings: Vec::new(),
        }
    }

    /// Keep a level forecourt above coarse or tilted terrain. The marker,
    /// doorway, collision floors and rendered vertices share this one base.
    pub fn base_height(&self, ground: f32, sample: impl Fn(Vec2) -> Option<f32>) -> f32 {
        self.clearance_points
            .iter()
            .filter_map(|p| sample(p.xz()).map(|y| y - p.y))
            .fold(ground, f32::max)
    }

    /// Highest walkable tread or landing, relative to the OSM anchor.
    pub fn floor(&self, at: Vec2) -> Option<f32> {
        self.floors
            .iter()
            .filter_map(|&(wing, center, size)| {
                let offset = wing.local(vec3(at.x, 0., at.y)) - center;
                (offset.xz().abs().cmple(size.xz() * 0.5 + 0.002).all())
                    .then_some(wing.center.y + center.y + size.y * 0.5)
            })
            .max_by(f32::total_cmp)
    }

    /// Only keep a terrace for a walker using it. Seen from below, its
    /// retaining wall could hide the walker just like the building itself.
    fn on_terrace(&self, runner: Option<Vec3>) -> bool {
        runner.is_some_and(|p| self.floor(p.xz()).is_some())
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
                let x = w.x + self.cutaway_margin;
                let z = w.z + self.cutaway_margin;
                // Clip the segment against the three pairs of walls.
                let mut start = 0.0_f32;
                let mut stop = 1.0_f32;
                for (p, step, low, high) in [
                    (a.x, d.x, -x, x),
                    (a.z, d.z, -z, z),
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

/// Three facets per corner, in plan. The four long faces stay on the
/// surveyed outline. Group the points by eave, then by gable.
fn outline(x: f32, z: f32, r: f32) -> [Vec3; 16] {
    let a = r * 0.134; // 1 - cos(30°)
    let corner = [
        vec3(x, 0., z - r),
        vec3(x - a, 0., z - r * 0.5),
        vec3(x - r * 0.5, 0., z - a),
        vec3(x - r, 0., z),
    ];
    std::array::from_fn(|i| match i / 4 {
        0 => corner[i],
        1 => corner[7 - i] * vec3(-1., 1., 1.),
        2 => -corner[i - 8],
        _ => corner[15 - i] * vec3(1., 1., -1.),
    })
}

impl Wing {
    fn furnish(self, m: &mut Model, offset: Vec3, data: &[u8]) {
        for ([a, b, c], finish) in crate::blender::triangles(data) {
            let n = (b - a).cross(c - a).normalize();
            // The same planar projection on both halves of a board.
            let u = if n.y.abs() > 0.95 {
                Vec3::X
            } else {
                Vec3::Y.cross(n).normalize()
            };
            let v = n.cross(u);
            let normal = self.rotate(n).to_array();
            m.detail.extend([a, b, c].map(|p| Vertex {
                position: (self.center + self.rotate(p + offset)).to_array(),
                normal,
                uv: [p.dot(u), p.dot(v)],
                finish,
            }));
        }
    }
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

    /// Join two corresponding outlines. Keep a separate end material for
    /// buildings with stone gables and clad flanks, such as Vénasque.
    fn band<const N: usize>(
        self,
        out: &mut Vec<Vertex>,
        lo: &[Vec3; N],
        hi: &[Vec3; N],
        finishes: [Finish; 2],
    ) {
        for i in 0..N {
            let j = (i + 1) % N;
            let side = Vec3::Y.cross(lo[j] - lo[i]);
            let end = side.x.abs() > side.z.abs();
            self.face(
                out,
                &[lo[i], lo[j], hi[j], hi[i]],
                side,
                finishes[usize::from(end)],
            );
        }
    }

    /// Round the vertical edges and chamfer the upper lip of a solid.
    fn block(self, out: &mut Vec<Vertex>, center: Vec3, size: Vec3, finish: Finish) {
        let half = size * 0.5;
        let r = (half.x.min(half.z) * 0.4).min(0.48);
        let lip = (r * 0.42).min(half.y * 0.7);
        let bottom = outline(half.x, half.z, r).map(|p| center + p - Vec3::Y * half.y);
        let rim = bottom.map(|p| p + Vec3::Y * (size.y - lip));
        let top =
            outline(half.x - lip, half.z - lip, r - lip).map(|p| center + p + Vec3::Y * half.y);
        self.band(out, &bottom, &rim, [finish; 2]);
        self.band(out, &rim, &top, [finish; 2]);
        self.face(out, &top, Vec3::Y, finish);
        self.face(out, &bottom, -Vec3::Y, finish);
    }

    fn walls(self, m: &mut Model, finishes: [Finish; 2], height: impl Fn(Vec3) -> f32) {
        m.wings.push(self);
        let bottom = -12.;
        let plinth = 0.30;
        let base = self.outline(0.06);
        let low = base.map(|p| p + Vec3::Y * bottom);
        let rim = base.map(|p| p + Vec3::Y * (plinth - 0.06));
        let wall = self.outline(0.);
        let sill = wall.map(|p| p + Vec3::Y * plinth);
        let eave = wall.map(|p| p + Vec3::Y * height(p));
        self.band(&mut m.shell, &low, &rim, [BASE; 2]);
        self.band(&mut m.shell, &rim, &sill, [BASE; 2]);
        self.band(&mut m.shell, &sill, &eave, finishes);
    }

    fn outline(self, offset: f32) -> [Vec3; 16] {
        let radius = (self.x.min(self.z) * 0.18).min(0.48);
        outline(self.x + offset, self.z + offset, radius + offset)
    }

    /// The ridge is clipped to a narrow flat cap between the two slopes.
    fn ridge_height(self) -> f32 {
        self.eave + self.rise * (1. - Self::HALF_RIDGE / self.z)
    }

    const HALF_RIDGE: f32 = 0.16;

    /// hip is the setback of the ridge ends. A zero setback gives gables.
    fn house(self, m: &mut Model, wall: Finish, roof: Finish, overhang: f32, hip: f32) {
        self.pitched(m, [wall; 2], roof, overhang, hip);
    }

    fn pitched(self, m: &mut Model, walls: [Finish; 2], roof: Finish, overhang: f32, hip: f32) {
        let pitch = self.rise / self.z;
        let height = |p: Vec3| self.eave + (self.z - p.z.abs()) * pitch;
        let gabled = hip == 0.;
        let eave = self.eave - overhang * pitch;
        let lip = 0.16;
        self.walls(
            m,
            walls,
            |p| {
                if gabled {
                    height(p) - lip
                } else {
                    eave - lip
                }
            },
        );
        let flat = Self::HALF_RIDGE;
        let peak = self.ridge_height();
        let edge = self.outline(overhang);
        let inset = self.outline(overhang - 0.09);
        let out = &mut m.shell;
        if gabled {
            let corner = self.outline(0.)[0];
            for s in [-1., 1.] {
                let x = s * self.x;
                let end = corner.z;
                let y = height(corner) - lip;
                self.face(
                    out,
                    &[
                        vec3(x, y, -end),
                        vec3(x, y, end),
                        vec3(x, peak - lip, flat),
                        vec3(x, peak - lip, -flat),
                    ],
                    Vec3::X * s,
                    walls[1],
                );
            }
            // Clip the ridge and fold the same outline down to the eaves.
            let profile = |ring: [Vec3; 16], drop: f32| {
                let mut p = [Vec3::ZERO; 20];
                for (eave, slope) in ring.chunks_exact(8).zip(p.chunks_exact_mut(10)) {
                    let z = flat * eave[0].z.signum();
                    slope[0] = vec3(eave[0].x, peak - drop, z);
                    slope[9] = vec3(eave[7].x, peak - drop, z);
                    for (dst, &src) in slope[1..9].iter_mut().zip(eave) {
                        *dst = src + Vec3::Y * (height(src) - drop);
                    }
                }
                p
            };
            let underside = profile(edge, lip);
            let rim = profile(edge, 0.09);
            let top = profile(inset, 0.);
            let fascia = if overhang >= 0.1 { TRIM } else { roof };
            self.band(out, &underside, &rim, [fascia; 2]);
            self.band(out, &rim, &top, [roof; 2]);
            for (mut p, normal) in [(top, Vec3::Y), (underside, -Vec3::Y)] {
                self.face(out, &[p[0], p[9], p[10], p[19]], normal, roof);
                for slope in p.chunks_exact_mut(10) {
                    // Align slates or standing seams with the ridge.
                    slope.rotate_right(1);
                    self.face(out, slope, normal, roof);
                }
            }
        } else {
            let base = edge.map(|p| p + Vec3::Y * (eave - lip));
            let top = inset.map(|p| p + Vec3::Y * eave);
            self.band(out, &base, &top, [roof; 2]);
            self.face(out, &base, -Vec3::Y, TRIM);
            let ridge = self.x + overhang - hip;
            let cap = [
                vec3(ridge, peak, flat),
                vec3(-ridge, peak, flat),
                vec3(-ridge, peak, -flat),
                vec3(ridge, peak, -flat),
            ];
            self.face(out, &cap, Vec3::Y, roof);
            for i in 0..4 {
                let next = (i + 1) % 4;
                for j in i * 4..i * 4 + 3 {
                    self.face(out, &[top[j], top[j + 1], cap[i]], Vec3::Y, roof);
                }
                self.face(
                    out,
                    &[top[4 * i + 3], top[4 * next], cap[next], cap[i]],
                    Vec3::Y,
                    roof,
                );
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
        let sill = self.doorway(m, side, at, finish);
        self.stepped_landing(m, side, sill, [0.31, 1.55], 12, STONE);
    }

    fn doorway(self, m: &mut Model, side: Vec3, at: f32, finish: Finish) -> Vec3 {
        self.panel(m, side, at, 0.28, [1.15, 2.1], TRIM);
        let raised = Self {
            center: self.center + self.rotate(side) * 0.035,
            ..self
        };
        raised.panel(m, side, at, 0.29, [0.95, 1.98], finish);
        let p = side * vec3(self.x, 0., self.z) + side.abs().zyx() * at;
        m.entrance = Some((
            self.center + self.rotate(p + side * 0.09 + Vec3::Y * 1.55),
            self.rotate(side),
        ));
        m.doorstep = Some((self.center + self.rotate(p + side * 1.3)).xz());
        p + Vec3::Y * 0.24
    }

    fn landing(self, m: &mut Model, center: Vec3, size: Vec3, finish: Finish) {
        m.floors.push((self, center, size));
        self.slab(&mut m.terrace, center, size, finish);
    }

    /// Concentric courses wrap around the jambs and any exposed corners.
    /// The ground hides the lower courses on flatter sites.
    fn stepped_landing(
        self,
        m: &mut Model,
        side: Vec3,
        sill: Vec3,
        [depth, width]: [f32; 2],
        count: usize,
        finish: Finish,
    ) {
        for i in 0..count {
            let run = i as f32 * 0.25;
            let center = sill + side * (depth * 0.5) - Vec3::Y * (0.09 + 0.18 * i as f32);
            let size =
                side.abs() * depth + side.abs().zyx() * width + vec3(2. * run, 0.18, 2. * run);
            self.landing(m, center, size, if i == 0 { finish } else { BASE });
        }
    }

    fn chimney(self, m: &mut Model, x: f32) {
        let y = self.eave + self.rise;
        self.block(
            &mut m.detail,
            vec3(x, y, 0.34),
            vec3(0.64, 1.8, 0.68),
            STONE,
        );
        self.block(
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
    fn tilted_ground_cannot_bury_the_renclusa_forecourt() {
        let m = model("way/220270171").unwrap();
        assert_eq!(m.base_height(100., |_| None), 100.);
        assert_eq!(m.base_height(100., |_| Some(99.)), 100.);
        let terrain = |p: Vec2| 100. + 0.06 * p.x - 0.1 * p.y;
        let base = m.base_height(100., |p| Some(terrain(p)));
        let frame = Wing::new(Vec3::ZERO, 61.5, [1., 1.], 0., 0.);
        for x in [-12.67, -10.8, -7.5, -4.15, -0.8] {
            for z in [3., 5.4, 7.4] {
                let p = frame.rotate(vec3(x, 0., z)).xz();
                assert!(base + m.floor(p).unwrap() > terrain(p));
            }
        }
        let other = model("way/63820853").unwrap();
        assert_eq!(other.base_height(100., |_| Some(102.)), 100.);
    }

    #[test]
    fn renclusa_forecourt_keeps_the_stair_axis_clear() {
        let m = model("way/220270171").unwrap();
        let (door, outward) = m.entrance.unwrap();
        let right = outward.cross(Vec3::Y);
        // Follow the centre line from the exterior steps into the recess.
        // Include shell triangles so a closed porch fails this test.
        for tri in m
            .detail
            .chunks_exact(3)
            .chain(m.shell.chunks_exact(3))
            .chain(m.terrace.chunks_exact(3))
        {
            let outside = |axis: Vec3, limit: f32| {
                tri.iter()
                    .all(|v| (Vec3::from(v.position) - door).dot(axis) < limit)
            };
            assert!(
                outside(outward, -1.95)
                    || outside(-outward, -5.2)
                    || outside(right, -0.775)
                    || outside(-right, -0.775)
                    || outside(Vec3::Y, -1.25)
                    || outside(-Vec3::Y, -0.8)
            );
        }
    }

    #[test]
    fn renclusa_steps_join_the_forecourt_above_the_terrain() {
        let m = model("way/220270171").unwrap();
        let (door, normal) = m.entrance.unwrap();
        let at = |depth: f32| m.floor((door + normal * (depth - 0.09)).xz()).unwrap();
        for depth in [-1.85, -1., -0.15] {
            assert!((at(depth) - 0.24).abs() < 0.001);
        }
        assert!((at(0.45) - 0.06).abs() < 0.001);
        assert!((at(0.75) + 0.12).abs() < 0.001);
        assert!((at(1.3) + 0.32).abs() < 0.001);
        assert!(m.floor(Vec2::splat(100.)).is_none());
    }

    #[test]
    fn each_catalogue_point_has_a_finite_mesh_at_real_world_scale() {
        let sites =
            pyren3d_terrain::parse_refuges(include_str!("../../assets/refuges.geojson")).unwrap();
        for r in sites {
            let m = model(&r.id).unwrap_or_else(|| panic!("missing {}", r.name));
            if r.kind == pyren3d_terrain::RefugeKind::Garde {
                let step = m.doorstep.unwrap();
                let (door, normal) = m.entrance.unwrap();
                assert!(m.floor(step).is_some(), "{}", r.name);
                assert_eq!(
                    m.opacity(door + normal * 4. + Vec3::Y, Some(door + normal * 0.45)),
                    1.,
                    "{}",
                    r.name
                );
            }
            assert!((3.0..14.).contains(&m.top));
            assert!((4.0..65.).contains(&m.span));
            assert!(m.view.xz().is_normalized() && m.view.y > 0.);
            assert!(!m.wings.is_empty() && m.wings.len() <= 6);
            assert!(!m.shell.is_empty() && !m.detail.is_empty());
            for group in [&m.shell, &m.detail, &m.terrace] {
                assert_eq!(group.len() % 3, 0);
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
                    assert!(p(0).xz().length() < m.span, "{} at {:?}", r.name, p(0));
                    assert!(Vec2::from(tri[0].uv).is_finite());
                }
            }
        }
        assert!(model("way/unknown").is_none());
    }

    #[test]
    fn bevels_leave_the_facades_and_chimney_within_their_bounds() {
        let w = Wing::new(Vec3::ZERO, 0., [12., 6.], 4., 2.);
        let mut m = Model::new(12., 0.);
        w.house(&mut m, STONE, SLATE, 0.3, 0.);
        w.chimney(&mut m, 0.);
        for (mesh, center, half) in [
            (&m.shell, Vec2::ZERO, vec2(w.x, w.z)),
            (&m.detail, vec2(0., 0.34), vec2(0.32, 0.34)),
        ] {
            let mut extent = Vec2::ZERO;
            let mut corner = false;
            for v in mesh.iter().filter(|v| v.finish == STONE) {
                let p = (Vec3::from(v.position).xz() - center).abs();
                extent = extent.max(p);
                assert!(p.x < half.x - 0.01 || p.y < half.y - 0.01);
                let n = Vec3::from(v.normal).abs();
                corner |= n.x > 0.6 && n.z > 0.6;
            }
            assert!(extent.distance(half) < 0.001 && corner);
        }
    }

    #[test]
    fn bevelled_roof_edges_join_both_slopes_and_the_underside() {
        use std::collections::HashMap;
        let w = Wing::new(Vec3::ZERO, 24., [12., 6.], 4., 2.);
        for (overhang, hip) in [(0., 0.), (0.3, 0.), (0.3, 1.8)] {
            let mut m = Model::new(12., 0.);
            w.house(&mut m, STONE, SLATE, overhang, hip);
            let mut edges = HashMap::new();
            let mut cap = false;
            for tri in m
                .shell
                .chunks_exact(3)
                .filter(|t| matches!(t[0].finish, SLATE | TRIM))
            {
                cap |= tri
                    .iter()
                    .all(|v| (v.position[1] - w.ridge_height()).abs() < 0.001);
                for i in 0..3 {
                    let mut edge = [tri[i], tri[(i + 1) % 3]].map(|v| v.position.map(f32::to_bits));
                    edge.sort_unstable();
                    *edges.entry(edge).or_insert(0) += 1;
                }
            }
            assert!(cap);
            assert!(edges.values().all(|&n| n == 2));
        }
    }

    #[test]
    fn barrel_roofs_cover_the_full_width_at_the_eaves() {
        for id in ["way/850069362", "way/701745128"] {
            let m = model(id).unwrap();
            let w = m.wings[0];
            let mut extent = Vec2::ZERO;
            for v in m.shell.iter().filter(|v| v.normal[1] < -0.99) {
                let p = w.local(Vec3::from(v.position));
                if (p.y - w.eave).abs() < 0.001 {
                    extent = extent.max(p.xz().abs());
                }
            }
            assert!(extent.x >= w.x - 0.001 && extent.y > w.z);
        }
    }

    #[test]
    fn portillon_windows_fit_inside_both_dormers() {
        let m = model("way/326817179").unwrap();
        let mut panes = 0;
        for tri in m.detail.chunks_exact(3).filter(|t| t[0].finish == WINDOW) {
            let points = [0, 1, 2].map(|i| m.wings[0].local(Vec3::from(tri[i].position)));
            if (points[0].z.abs() - 4.645).abs() < 0.001 {
                assert!(points.iter().all(|p| p.x.abs() < 5.52 && p.y < 6.43));
                panes += 1;
            }
        }
        assert_eq!(panes, 2 * 3 * 2);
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
    fn maupas_cutaway_keeps_the_stairs_but_hides_the_roof() {
        let m = model("node/11190742937").unwrap();
        let w = m.wings[0];
        let eye = w.rotate(vec3(3., 1.8, 4.));
        let runner = w.rotate(vec3(-1.5, 0.8, 7.7));
        assert_eq!(m.opacity(eye, Some(runner)), 0.);
        let floor = m.floor(runner.xz()).unwrap();
        assert!(m.on_terrace(Some(runner)));
        let access = &m.terrace;
        assert!(access.iter().any(|v| (v.position[1] - floor).abs() < 0.001));
        assert!(access.iter().all(|v| v.position[1] < w.eave));
        assert!(!m.on_terrace(Some(w.rotate(vec3(3., -2., 12.)))));
        assert!(!m.on_terrace(None));
    }

    #[test]
    fn maupas_stairs_stay_visible_when_the_camera_skims_the_gable() {
        let m = model("node/11190742937").unwrap();
        let w = m.wings[0];
        // Chase view as the walker turns onto the steps. The sightline
        // clears the roof edge by a few centimetres at the near corner.
        let runner = w.rotate(vec3(5.12, -0.3, -4.11));
        let eye = w.rotate(vec3(4.13, 1.6, -9.57));
        assert_eq!(m.opacity(eye, Some(runner)), 1.);
        let behind_wall = w.rotate(vec3(0., 1.6, -9.57));
        assert!(m.opacity(behind_wall, Some(runner)) < 0.25);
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
