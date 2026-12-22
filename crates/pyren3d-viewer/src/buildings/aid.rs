//! Temporary aid stands along an active race. All distances in metres.
use super::*;
use crate::race_gate::ArchVertex;

/// Route positions at -8, -4, 0, +4 and +8 m from the official stop.
pub type Trace = [[f32; 2]; 5];

const ORANGE: Finish = [249, 95, 33, 7];
const INK: Finish = [14, 41, 67, 14];
const BLUE: Finish = [46, 85, 121, 14];
const WHITE: Finish = [255, 247, 233, 14];
const POLE: Finish = [191, 200, 201, 7];
const X: Vec3 = Vec3::X;
const Y: Vec3 = Vec3::Y;
const Z: Vec3 = Vec3::Z;

/// In the local frame +X points from the track into the tent.
/// Foot positions use the rendered terrain, not the GPX elevations.
#[derive(Debug, PartialEq)]
pub struct Layout {
    pub center: Vec3,
    pub axis: Vec2,
    fruit: bool,
    deck: f32,
    feet: [f32; 4],
    fans: [Option<Vec3>; 10],
    flag: Option<Vec3>,
}

fn clearance(p: Vec2, trace: &Trace) -> f32 {
    trace
        .windows(2)
        .map(|w| {
            let a = Vec2::from(w[0]);
            let d = Vec2::from(w[1]) - a;
            let t = ((p - a).dot(d) / d.length_squared().max(0.0001)).clamp(0., 1.);
            p.distance(a + d * t)
        })
        .fold(f32::INFINITY, f32::min)
}

const POSTS: [(f32, f32); 4] = [(2.4, -2.14), (2.4, 2.14), (5.38, -2.14), (5.38, 2.14)];

impl Layout {
    pub fn new(trace: Trace, fruit: bool, ground: impl Fn(Vec2) -> f32) -> Option<Self> {
        let middle = Vec2::from(trace[2]);
        let approach = (middle - Vec2::from(trace[1])).try_normalize()?;
        let center = vec3(middle.x, ground(middle), middle.y);
        // Prefer the outside of a bend. On straights choose the flatter
        // side, favouring the downhill side for the service counter.
        let candidate = |axis: Vec2| {
            let at = |x, z| middle + axis * x + axis.perp() * z;
            let feet = POSTS.map(|(x, z)| ground(at(x, z)) - center.y);
            let deck = feet.iter().copied().fold(f32::NEG_INFINITY, f32::max) + 0.06;
            let rise = deck - feet.iter().copied().fold(f32::INFINITY, f32::min);
            let free = [-2., 0., 2.]
                .map(|z| clearance(at(2.4, z), &trace))
                .into_iter()
                .fold(2.4_f32, f32::min);
            let score = (2.4 - free).max(0.) * 12. + rise + 0.6 * deck.abs();
            (score, axis, feet, deck)
        };
        let right = candidate(-approach.perp());
        let left = candidate(approach.perp());
        let (_, axis, feet, deck) = if right.0 <= left.0 { right } else { left };
        let position = |(x, z)| {
            let p = middle + axis * x + axis.perp() * z;
            (clearance(p, &trace) >= 1.9).then(|| vec3(p.x, ground(p), p.y))
        };
        let fans = [
            (-2.53, -5.7),
            (-2.83, -4.55),
            (-2.38, -3.45),
            (-2.64, -1.37),
            (-2.41, 0.),
            (-2.8, 1.26),
            (-2.54, 3.8),
            (2.62, -4.55),
            (2.45, 3.38),
            (2.96, 4.7),
        ]
        .map(position);
        Some(Self {
            center,
            axis,
            fruit,
            deck,
            feet,
            fans,
            flag: position((-2.32, 2.48)),
        })
    }

    #[cfg(target_arch = "wasm32")]
    pub fn shadows(&self, full: bool) -> [[f32; 4]; 6] {
        let mut shadows = [[100.; 4]; 6];
        shadows[0] = [self.center.x, self.center.z, self.axis.x, self.axis.y];
        if !full {
            return shadows;
        }
        for (i, p) in self.fans.iter().enumerate() {
            let q = p.map_or(Vec2::splat(100.), |p| p.xz() - self.center.xz());
            let j = (i % 2) * 2;
            shadows[i / 2 + 1][j..j + 2].copy_from_slice(&q.to_array());
        }
        shadows
    }

    pub fn model(&self) -> Model {
        let mut m = Model::new(9., 0.);
        let w = Wing {
            axis: self.axis,
            ..Wing::new(Vec3::ZERO, 0., [1., 1.], 0., 0.)
        };
        let platform = Wing {
            center: Y * self.deck,
            ..w
        };
        // Timber piers below each inflatable post follow the slope independently.
        // Leave daylight under the deck on the downhill side.
        for ((x, z), foot) in POSTS.into_iter().zip(self.feet) {
            let bottom = foot - self.deck - 0.24;
            platform.block(
                &mut m.shell,
                vec3(x, (bottom - 0.08) * 0.5, z),
                vec3(0.31, -bottom - 0.08, 0.31),
                [119, 87, 60, 3],
            );
        }
        for x in [2.4, 5.38] {
            platform.slab(
                &mut m.shell,
                vec3(x, -0.21, 0.),
                vec3(0.21, 0.19, 4.28),
                TIMBER,
            );
        }
        platform.block(
            &mut m.shell,
            vec3(3.89, -0.075, 0.),
            vec3(3.55, 0.15, 4.92),
            TIMBER,
        );
        canopy(platform, &mut m);
        m.wings.push(Wing {
            center: platform.center + w.rotate(vec3(3.89, 0., 0.)),
            axis: self.axis,
            x: 1.7,
            z: 2.37,
            eave: 2.71,
            rise: 0.67,
        });
        counter(platform, &mut m, self.fruit);
        if let Some(flag) = self.flag {
            w.slab(
                &mut m.shell,
                w.local(flag - self.center) + Y * 1.52,
                vec3(0.048, 3.34, 0.048),
                INK,
            );
        }
        for (i, p) in self.fans.iter().enumerate() {
            if let Some(p) = p {
                let facing = (self.center.xz() - p.xz()).normalize();
                people::person(&mut m.detail, *p - self.center, facing, i, false);
            }
        }
        for (i, z) in [-0.88, 0.95].into_iter().enumerate() {
            people::person(
                &mut m.detail,
                platform.center + w.rotate(vec3(3.15, 0., z)),
                -self.axis,
                i,
                true,
            );
        }
        m
    }

    // The same fabric atlas and lighting as the inflatable race gates.
    // The fascia and counter have plain backing while the badge loads.
    pub fn print(&self) -> Vec<ArchVertex> {
        let w = Wing {
            axis: self.axis,
            ..Wing::new(self.center + Y * self.deck, 0., [1., 1.], 0., 0.)
        };
        let mut mesh = Vec::new();
        let mut panel =
            |origin: Vec3, n: Vec3, corners: [Vec3; 4], [x, y, width, height]: [f32; 4]| {
                let normal = w.rotate(n).to_array();
                // The arch shader maps a 1024 x 512 design grid to half of the atlas.
                let uv = [
                    [x, y],
                    [x + width, y],
                    [x + width, y + height],
                    [x, y + height],
                ];
                for i in [0, 1, 2, 0, 2, 3] {
                    mesh.push(ArchVertex {
                        pos: (origin + w.rotate(corners[i])).to_array(),
                        normal,
                        uv: [uv[i][0] / 1024., uv[i][1] / 512.],
                        focus: (self.center + Y * 1.15).to_array(),
                    });
                }
            };
        for n in [X, -X, Z, -Z] {
            let top = X * 3.89 + Y * 2.67 + n * if n.x == 0. { 2.384 } else { 1.714 };
            let r = n.cross(Y) * if n.x == 0. { 1.44 } else { 1.80 };
            let low = top - Y * 0.57;
            panel(
                w.center,
                n,
                [top - r, top + r, low + r, low - r],
                [1026., 258., 764., 140.],
            );
        }
        let edge = |z, y| vec3(2.269, y, z);
        panel(
            w.center,
            -X,
            [
                edge(1.64, 0.78),
                edge(-1.64, 0.78),
                edge(-1.64, 0.115),
                edge(1.64, 0.115),
            ],
            [1026., 402., 764., 108.],
        );
        if let Some(flag) = self.flag {
            // A feather banner, printed on both sides. The top curves back to the mast.
            let at = |t: f32| {
                let arc = (1. - (t * 5.).min(1.)).powi(2);
                vec3(-0.74 + 0.6 * arc, 3.12 - 2.14 * t, 0.075 * (6. * t).sin())
            };
            for i in 0..10 {
                let t = i as f32 * 0.1;
                let (p, q) = (at(t), at(t + 0.1));
                let mast = |v: Vec3| Y * v.y;
                panel(
                    flag,
                    -Z,
                    [p, mast(p), mast(q), q],
                    [1794., 258. + 252. * t, 252., 25.2],
                );
            }
        }
        mesh
    }
}

// Horizontal sections of a padded sleeve. The straight parts meet the corner
// arcs tangentially. The same sweep with a zero-length straight makes a post.
fn sleeve(
    w: Wing,
    out: &mut Vec<Vertex>,
    base: Vec3,
    sections: &[(f32, f32, f32, f32, f32, Finish)],
) {
    const STEPS: usize = 6;
    const N: usize = 4 * (STEPS + 1);
    let mut previous: Option<[Vertex; N]> = None;
    for (level, &(height, x, z, radius, elevation, color)) in sections.iter().enumerate() {
        let (up, side) = elevation.to_radians().sin_cos();
        let ring = std::array::from_fn(|i| {
            let quadrant = i / (STEPS + 1);
            let corner = [X + Z, -X + Z, -X - Z, X - Z][quadrant];
            let step = (quadrant * STEPS + i % (STEPS + 1)) % (4 * STEPS);
            let angle = step as f32 * std::f32::consts::FRAC_PI_2 / STEPS as f32;
            let (s, c) = angle.sin_cos();
            let radial = vec3(c, 0., s);
            let local =
                base + corner * vec3(x - radius, 0., z - radius) + radial * radius + Y * height;
            Vertex {
                position: (w.center + w.rotate(local)).to_array(),
                normal: w.rotate(side * radial + up * Y).to_array(),
                uv: [0.; 2],
                finish: color,
            }
        });
        if level == 0 || level + 1 == sections.len() {
            let normal = if level == 0 { -Y } else { Y }.to_array();
            let center = Vertex {
                position: (w.center + w.rotate(base) + Y * height).to_array(),
                normal,
                ..ring[0]
            };
            for i in 0..N {
                let j = (i + 1) % N;
                if ring[i].position != ring[j].position {
                    let a = Vertex { normal, ..ring[i] };
                    let b = Vertex { normal, ..ring[j] };
                    out.extend(if level == 0 {
                        [center, a, b]
                    } else {
                        [center, b, a]
                    });
                }
            }
        }
        if let Some(old) = &previous {
            for i in 0..N {
                let j = (i + 1) % N;
                if old[i].position == old[j].position {
                    continue;
                }
                let a = Vertex {
                    finish: color,
                    ..old[i]
                };
                let b = Vertex {
                    finish: color,
                    ..old[j]
                };
                out.extend([a, ring[i], ring[j], a, ring[j], b]);
            }
        }
        previous = Some(ring);
    }
}

fn canopy(w: Wing, m: &mut Model) {
    // Height, half spans, corner radius, normal elevation and the colour of
    // the strip below this ring. A rolled hem turns into the crowned fly.
    let roof = [
        (2.015, 1.60, 2.27, 0.18, -85., INK),
        (2.04, 1.67, 2.34, 0.22, -42., INK),
        (2.09, 1.70, 2.37, 0.245, 0., INK),
        (2.13, 1.70, 2.37, 0.245, 0., WHITE),
        (2.65, 1.70, 2.37, 0.245, 0., WHITE),
        (2.68, 1.70, 2.37, 0.245, 0., WHITE),
        (2.715, 1.70, 2.37, 0.245, 0., INK),
        (2.755, 1.695, 2.365, 0.248, 15., ORANGE),
        (2.81, 1.67, 2.34, 0.26, 32., BLUE),
        (2.875, 1.61, 2.28, 0.285, 53., BLUE),
        (2.94, 1.49, 2.16, 0.32, 65., BLUE),
        (3.23, 0.79, 1.46, 0.45, 69., INK),
        (3.34, 0.45, 1.12, 0.39, 77., INK),
        (3.37, 0.28, 0.95, 0.26, 86., INK),
        (3.38, 0.10, 0.77, 0.08, 90., INK),
    ];
    sleeve(w, &mut m.shell, X * 3.89, &roof);
    for (x, z) in POSTS {
        let post = [
            (-0.08, 0.205, -45., INK),
            (0.06, 0.206, 0., INK),
            (0.14, 0.202, 10., BLUE),
            (0.28, 0.16, 14., BLUE),
            (0.32, 0.15, 5., WHITE),
            (0.36, 0.15, 0., INK),
            (1.69, 0.15, 0., INK),
            (1.75, 0.15, 0., BLUE),
            (1.82, 0.153, -5., WHITE),
            (2., 0.21, -25., BLUE),
            (2.14, 0.26, -37., INK),
        ]
        .map(|(h, r, a, c)| (h, r, r, r, a, c));
        sleeve(w, &mut m.shell, vec3(x, 0., z), &post);
    }
    // A lower windbreak leaves a view of the mountains behind the volunteers.
    for (lo, hi, color) in [(0., 0.83, INK), (0.83, 0.93, BLUE), (0.93, 0.97, WHITE)] {
        let p = |y, z| vec3(5.34, y, z);
        w.face(
            &mut m.shell,
            &[p(lo, -2.14), p(lo, 2.14), p(hi, 2.14), p(hi, -2.14)],
            -X,
            color,
        );
    }
}

fn counter(w: Wing, m: &mut Model, fruit: bool) {
    let out = &mut m.detail;
    for z in [-1.4, 1.4] {
        for x in [2.41, 2.93] {
            w.slab(out, vec3(x, 0.4, z), vec3(0.06, 0.8, 0.06), POLE);
        }
    }
    w.slab(
        &mut m.shell,
        vec3(2.67, 0.83, 0.),
        vec3(0.78, 0.08, 3.34),
        WHITE,
    );
    w.slab(
        &mut m.shell,
        vec3(2.3, 0.45, 0.),
        vec3(0.035, 0.70, 3.32),
        INK,
    );

    // Water coolers with lids and taps, rows of cups and a crate of fruit.
    for (z, color) in [(-1.36, ORANGE), (1.36, [38, 123, 192, 7])] {
        let jug = [
            (0.87, 0.19, -32., WHITE),
            (0.91, 0.21, 0., WHITE),
            (1.33, 0.21, 0., color),
            (1.38, 0.23, 0., WHITE),
            (1.43, 0.225, 39., WHITE),
            (1.45, 0.17, 89., WHITE),
        ]
        .map(|(h, r, a, c)| (h, r, r, r, a, c));
        sleeve(w, out, vec3(2.73, 0., z), &jug);
        w.slab(out, vec3(2.47, 0.99, z), vec3(0.11, 0.07, 0.08), INK);
    }
    for i in 0..7 {
        for z in [-0.99, 0.31] {
            let c = vec3(2.44, 0.87, z + 0.115 * i as f32);
            for j in 0..8 {
                let rim = |n| {
                    let (s, c) = (n as f32 * std::f32::consts::FRAC_PI_4).sin_cos();
                    vec3(c, 0., s)
                };
                let (a, b) = (rim(j), rim(j + 1));
                w.face(
                    out,
                    &[
                        c + a * 0.032,
                        c + b * 0.032,
                        c + b * 0.046 + Y * 0.115,
                        c + a * 0.046 + Y * 0.115,
                    ],
                    a,
                    WHITE,
                );
            }
        }
    }
    if !fruit {
        return;
    }
    w.slab(out, vec3(2.65, 0.925, 0.), vec3(0.54, 0.11, 0.45), TIMBER);
    for i in 0..4 {
        for j in 0..3 {
            let p = vec3(2.46 + 0.125 * i as f32, 1., -0.13 + 0.13 * j as f32);
            let fruit = if (i + j) % 3 == 0 {
                ORANGE
            } else {
                [255, 197, 47, 7]
            };
            w.slab(out, p, vec3(0.098, 0.092, 0.105), fruit);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const NORTH: Trace = [[0., -8.], [0., -4.], [0., 0.], [0., 4.], [0., 8.]];

    #[test]
    fn cylinders_have_closed_caps_and_no_zero_area_seams() {
        let w = Wing::new(Vec3::ZERO, 0., [1., 1.], 0., 0.);
        let mut mesh = Vec::new();
        sleeve(
            w,
            &mut mesh,
            Vec3::ZERO,
            &[(0., 0.2, 0.2, 0.2, 0., BLUE), (1., 0.2, 0.2, 0.2, 0., BLUE)],
        );
        let mut area = [0.; 2];
        for tri in mesh.chunks_exact(3) {
            let [p, q, r] = [0, 1, 2].map(|i| Vec3::from(tri[i].position));
            let normal = (q - p).cross(r - p);
            assert!(normal.dot(Vec3::from(tri[0].normal)) > 1e-6);
            area[p.y as usize] += 0.5 * normal.y.abs();
        }
        for cap in area {
            assert!((cap - std::f32::consts::PI * 0.2_f32.powi(2)).abs() < 0.002);
        }
    }

    #[test]
    fn fabric_uses_the_free_quadrant_of_the_gate_print_and_faces_the_road() {
        let a = Layout::new(NORTH, true, |_| 1500.).unwrap();
        let cloth = a.print();
        let mut faces = [false; 4];
        for tri in cloth.chunks_exact(3) {
            let [p, q, r] = [0, 1, 2].map(|i| Vec3::from(tri[i].pos));
            let n = Vec3::from(tri[0].normal);
            assert!((q - p).cross(r - p).normalize().dot(n) > 0.9);
            for v in tri {
                // vs_arch halves the horizontal texture coordinate.
                assert!((1.0..2.0).contains(&v.uv[0]));
                assert!((0.5..1.).contains(&v.uv[1]));
                assert!(v.pos[0].abs() > 1.65);
            }
            if tri[0].uv[0] < 1.75 && tri[0].uv[1] < 400. / 512. {
                let i = [X, -X, Z, -Z]
                    .iter()
                    .position(|dir| dir.dot(n) > 0.9)
                    .unwrap();
                faces[i] = true;
                let text_right = (q - p) * (tri[1].uv[0] - tri[0].uv[0]);
                assert!(text_right.dot(n.cross(Y)) >= 0.);
            }
        }
        assert!(faces.into_iter().all(|face| face));
        let roof = a.model();
        assert!(roof
            .shell
            .iter()
            .any(|v| v.normal[1] > 0.1 && v.normal[1] < 0.8 && v.position[1] > 2.6));
    }

    #[test]
    fn mast_meets_the_flag_when_the_approach_is_rotated() {
        let west = NORTH.map(|[x, z]| [120. - z, 350. + x]);
        let layout = Layout::new(west, true, |p| 1700. + p.x * 0.1).unwrap();
        let flag = layout.flag.unwrap();
        let tip = flag + Y * 3.19;
        assert!(layout
            .model()
            .shell
            .iter()
            .any(|v| { (layout.center + Vec3::from(v.position)).distance(tip) < 0.04 }));
        assert!(layout
            .print()
            .iter()
            .any(|v| { Vec3::from(v.pos).distance(flag + Y * 3.12) < 0.001 }));
    }

    #[test]
    fn approach_controls_the_stand_even_at_a_turnaround() {
        let back = [[0., -8.], [0., -4.], [0., 0.], [0., -4.], [0., -8.]];
        let flat = |_: Vec2| 1200.;
        let a = Layout::new(NORTH, true, flat).unwrap();
        assert_eq!(Layout::new(back, true, flat).unwrap(), a);
        assert!(Layout::new([[0., 0.]; 5], false, flat).is_none());
        assert_eq!(a.fans.iter().flatten().count(), 10);
        let mesh = a.model();
        let water_only = Layout::new(NORTH, false, flat).unwrap().model();
        assert!(water_only.detail.len() < mesh.detail.len());
        let eye = vec3(5.4, 2.8, 0.);
        assert_eq!(mesh.opacity(eye, Some(Y)), 0.);
        assert_eq!(mesh.opacity(vec3(0., 2.8, -5.4), Some(Y)), 1.);
        assert!(mesh.shell.len() > 150 && mesh.detail.len() > 1000);
        assert!(mesh
            .detail
            .iter()
            .any(|v| (8..=13).contains(&v.finish[3]) && v.uv != [0., 0.]));
        for v in mesh.shell.iter().chain(&mesh.detail) {
            assert!(Vec3::from(v.position).is_finite());
            assert!(Vec3::from(v.normal).is_normalized());
            assert!(
                v.position[0].abs() > 1.45,
                "lane obstructed by {:?}",
                v.position
            );
        }
    }

    #[test]
    fn bends_leave_room_and_people_stand_on_sloping_ground() {
        let turn = [[0., -8.], [0., -4.], [0., 0.], [4., 0.], [8., 0.]];
        let slope = |p: Vec2| 2300. + 0.35 * p.y + 0.2 * p.x;
        let a = Layout::new(turn, false, slope).unwrap();
        assert!(a.axis.x < 0.);
        for p in a.fans.iter().flatten() {
            assert!((slope(p.xz()) - p.y).abs() < 0.001);
            assert!(clearance(p.xz(), &turn) >= 1.9);
        }
        assert!(a.fans.iter().flatten().count() >= 5);
    }
}
