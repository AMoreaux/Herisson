//! Hospice de France. Paved edges traced from IGN orthophotography.
//! Horizontal coordinates are local metres, heights follow the displayed DEM.
use super::*;
use pyren3d_terrain::aventure_atlas::records::{HOSPICE_ACCESS, HOSPICE_ANCHOR};

pub fn origin() -> Vec2 {
    Vec2::from(HOSPICE_ANCHOR.map(|x| x as f32))
}

const TAR: Finish = [126, 126, 122, 14];
const GRAVEL: Finish = [166, 158, 143, 14];
const WHITE: Finish = [241, 234, 213, 14];
const RUBBER: Finish = [31, 36, 42, 14];
const GLASS: Finish = [44, 73, 88, 14];
mod camper;
const POPPY: Finish = [232, 82, 36, 14];

// Pairs of edges across the lot, from the road bend to the driveway.
const LOT: [[Vec2; 2]; 5] = [
    [vec2(-127., 62.), vec2(-121., 66.)],
    [vec2(-129., 39.), vec2(-114., 57.)],
    [vec2(-122., 28.), vec2(-97., 41.)],
    [vec2(-104., 15.), vec2(-80., 31.)],
    [vec2(-85., 4.), vec2(-71., 26.)],
];

fn driveway() -> [Vec2; 9] {
    HOSPICE_ACCESS.map(|p| Vec2::from(p.map(|v| v as f32)) - origin())
}

pub fn clearing(x: f32, z: f32) -> bool {
    let p = vec2(x, z) - origin();
    if p.x < -135. || p.x > 23. || p.y.abs() > 72. {
        return false;
    }
    if p.distance_squared(Vec2::ZERO) < 25. * 25. || p.distance_squared(vec2(-32., 10.)) < 14. * 14.
    {
        return true;
    }
    // Keep the meadow between the car park and the west gable open.
    if (-80. ..-30.).contains(&p.x) && (p.y + 0.29 * p.x).abs() < 9. {
        return true;
    }
    let along = p.dot(vec2(0.707, -0.707));
    let across = p.dot(vec2(0.707, 0.707));
    ((-138. ..-53.).contains(&along) && (-70. ..-29.).contains(&across))
        || driveway().windows(2).any(|w| {
            let d = w[1] - w[0];
            let t = ((p - w[0]).dot(d) / d.length_squared()).clamp(0., 1.);
            p.distance_squared(w[0] + t * d) < 5. * 5.
        })
}

/// Contact surface of the displayed pavement, in the same local coordinates
/// as the lot. Only the small set of triangles under a boot needs testing.
/// Paint and vehicle shadows have a drawing bias, not a physical thickness.
pub struct Pavement {
    base: f32,
    cells: std::collections::HashMap<glam::IVec2, Vec<[Vec3; 3]>>,
}

impl Pavement {
    fn cell(at: Vec2) -> glam::IVec2 {
        (at / 3.).floor().as_ivec2()
    }

    pub fn new(model: &Model, base: f32) -> Self {
        let mut surface = Self {
            base,
            cells: Default::default(),
        };
        for face in model.shell.chunks_exact(3) {
            if !matches!(face[0].finish, TAR | GRAVEL) {
                continue;
            }
            let tri = [0, 1, 2].map(|i| Vec3::from(face[i].position));
            let [a, b, c] = tri.map(|p| p.xz());
            let lo = Self::cell(a.min(b).min(c));
            let hi = Self::cell(a.max(b).max(c));
            for x in lo.x..=hi.x {
                for z in lo.y..=hi.y {
                    surface
                        .cells
                        .entry(glam::ivec2(x, z))
                        .or_default()
                        .push(tri);
                }
            }
        }
        surface
    }

    pub fn height(&self, world: Vec2) -> Option<f32> {
        let p = world - origin();
        self.cells
            .get(&Self::cell(p))?
            .iter()
            .filter_map(|&[a, b, c]| {
                let ab = (b - a).xz();
                let ac = (c - a).xz();
                let d = p - a.xz();
                let area = ab.perp_dot(ac);
                if area.abs() < 1e-7 {
                    return None;
                }
                let u = d.perp_dot(ac) / area;
                let v = ab.perp_dot(d) / area;
                (u >= -1e-5 && v >= -1e-5 && u + v <= 1.00001)
                    .then_some(self.base + a.y + u * (b.y - a.y) + v * (c.y - a.y))
            })
            .max_by(f32::total_cmp)
    }
}

// The same rectangular footprints are used by the walker and the renderer.
pub fn vehicles() -> impl Iterator<Item = (Wing, Finish)> {
    [
        (-81.85, 29.15, 157., POPPY),
        (-96., 39., 226., [133, 57, 51, 14]),
        (-113., 54., 226., WHITE),
        (-108., 37., 46., [70, 91, 117, 14]),
        (-102., 31., 46., ZINC),
        (-117., 28., 46., [66, 84, 72, 14]),
        (-93., 12., 46., WHITE),
    ]
    .into_iter()
    .map(|(x, z, angle, paint)| {
        let size = if paint == POPPY {
            [4.9, 1.94]
        } else {
            [4.18, 1.8]
        };
        (Wing::new(vec3(x, 0., z), angle, size, 0., 0.), paint)
    })
}

pub fn model(height: impl Fn(Vec2) -> f32) -> Model {
    let mut m = Model::new(155., 0.);
    let flat = Wing::new(Vec3::ZERO, 0., [1., 1.], 0., 0.);
    // Interpolate across small cells so the road follows changes of slope.
    let mut strip = |edges: &[[Vec2; 2]], material: Finish, lift: f32| {
        for pair in edges.windows(2) {
            let [a, b] = pair[0];
            let [c, d] = pair[1];
            let nx = (a.distance(b).max(c.distance(d)) / 1.4).ceil() as usize;
            let nz = (a.distance(c).max(b.distance(d)) / 1.4).ceil() as usize;
            let point = |i: usize, j: usize| {
                let t = i as f32 / nx as f32;
                let p = a.lerp(b, t).lerp(c.lerp(d, t), j as f32 / nz as f32);
                vec3(p.x, height(p) + lift, p.y)
            };
            for i in 0..nx {
                let mut left = point(i, 0);
                let mut right = point(i + 1, 0);
                for j in 1..=nz {
                    let l = point(i, j);
                    let r = point(i + 1, j);
                    flat.face(&mut m.shell, &[left, right, l], Vec3::Y, material);
                    flat.face(&mut m.shell, &[right, r, l], Vec3::Y, material);
                    (left, right) = (l, r);
                }
            }
        }
    };
    strip(&LOT, TAR, 0.075);
    // Bay separators along the central row.
    for i in 0..15 {
        let p = vec2(-115., 45.) + vec2(2., -1.88) * i as f32;
        let edge = vec2(0.041, -0.041);
        let end = p + vec2(3.35, 3.55);
        strip(
            &[[p - edge, p + edge], [end - edge, end + edge]],
            WHITE,
            0.115,
        );
    }
    let path = driveway();
    let edges: Vec<_> = (1..path.len())
        .map(|i| {
            let prev = path[i - 1];
            let next = path[(i + 1).min(path.len() - 1)];
            let delta = (next - prev).normalize().perp() * 2.5;
            [path[i] - delta, path[i] + delta]
        })
        .collect();
    strip(&edges, TAR, 0.10);
    strip(
        &[
            [vec2(-31., -7.), vec2(-30., 0.)],
            [vec2(-22., -15.), vec2(-20., -0.5)],
            [vec2(-15., -19.), vec2(-11., -5.)],
            [vec2(-8., -18.), vec2(-3., -11.)],
            [vec2(-3., -18.), vec2(-1., -15.)],
        ],
        GRAVEL,
        0.135,
    );
    for (wing, paint) in vehicles() {
        let forward = wing.axis * wing.x;
        let side = wing.axis.perp() * wing.z;
        let ends = [wing.center.xz() - forward, wing.center.xz() + forward];
        strip(&ends.map(|p| [p - side, p + side]), [67, 70, 72, 14], 0.125);
        let start = m.detail.len();
        vehicle(&mut m.detail, wing, paint);
        // Keep the entire body rigid on the slope, including both axles.
        let p = wing.center.xz();
        let slope = |d: Vec2| (height(p + d) - height(p - d)) * 0.5;
        let grade = vec2(slope(Vec2::X), slope(Vec2::Y));
        let y = height(p) + 0.085;
        for v in &mut m.detail[start..] {
            v.position[1] += y + grade.dot(Vec3::from(v.position).xz() - p);
            let n = Vec3::from(v.normal);
            v.normal = (n - vec3(grade.x, 0., grade.y) * n.y)
                .normalize()
                .to_array();
        }
    }
    m
}

fn vehicle(out: &mut Vec<Vertex>, w: Wing, paint: Finish) {
    if paint == POPPY {
        camper::body(out, w);
    } else {
        car(out, w, paint);
    }
    wheels(out, w);
}

fn car(out: &mut Vec<Vertex>, w: Wing, paint: Finish) {
    let (x, z) = (w.x, w.z);
    let roof = 1.54;
    let mut slab = |p, size, finish| w.slab(out, p, size, finish);
    slab(vec3(0., 0.64, 0.), vec3(2. * x, 0.68, 2. * z), paint);
    slab(
        vec3(0., 0.34, 0.),
        vec3(2. * x + 0.12, 0.18, 2. * z + 0.03),
        RUBBER,
    );
    let rear = -x + 0.48;
    let front = x - 0.8;
    let mid = (front + rear) * 0.5;
    let len = front - rear;
    slab(
        vec3(mid, (roof + 0.94) * 0.5, 0.),
        vec3(len, roof - 0.94, 1.92 * z),
        paint,
    );
    slab(
        vec3(rear - 0.02, 1.22, 0.),
        vec3(0.06, 0.46, 1.68 * z),
        GLASS,
    );
    slab(vec3(x + 0.02, 0.64, 0.), vec3(0.08, 0.33, 0.9), RUBBER);
    for sign in [-1., 1.] {
        let side = sign * z;
        slab(
            vec3(x + 0.02, 0.76, side * 0.72),
            vec3(0.09, 0.19, 0.37),
            WHITE,
        );
        slab(
            vec3(-x - 0.02, 0.76, side * 0.84),
            vec3(0.09, 0.32, 0.17),
            [201, 60, 37, 14],
        );
        slab(
            vec3(front - 0.2, 1.15, side * 1.08),
            vec3(0.18, 0.21, 0.32),
            RUBBER,
        );
        for i in 0..2 {
            let width = len / 2.;
            slab(
                vec3(front - width * (i as f32 + 0.5), 1.23, side * 0.97),
                vec3(width - 0.16, 0.42, 0.04),
                GLASS,
            );
        }
        slab(
            vec3(front - 1., 0.88, side),
            vec3(0.24, 0.06, 0.045),
            RUBBER,
        );
    }
    let glass_top = 1.48;
    let lower = vec3(x - 0.18, 0.98, 0.);
    let upper = vec3(front + 0.01, glass_top, 0.);
    let half = Vec3::Z * z * 0.94;
    w.face(
        out,
        &[lower - half, lower + half, upper + half, upper - half],
        Vec3::X,
        GLASS,
    );
    for sign in [-1., 1.] {
        let edge = half * sign;
        w.face(
            out,
            &[lower + edge, upper + edge, vec3(front, 0.98, edge.z)],
            edge,
            paint,
        );
    }
}

fn wheels(out: &mut Vec<Vertex>, w: Wing) {
    let (x, z) = (w.x, w.z);
    for axle in [-x * 0.65, x * 0.65] {
        for side in [-1., 1.] {
            let center = vec3(axle, 0.36, side * z);
            for (radius, depth, color) in [(0.36, 0.08, RUBBER), (0.19, 0.09, ZINC)] {
                let point = |i: usize, d: f32| {
                    let (s, c) = (i as f32 * std::f32::consts::TAU / 12.).sin_cos();
                    center + vec3(c * radius, s * radius, side * d)
                };
                for i in 0..12 {
                    let a = point(i, depth);
                    let b = point(i + 1, depth);
                    w.face(
                        out,
                        &[center + Vec3::Z * side * depth, a, b],
                        Vec3::Z * side,
                        color,
                    );
                    if color == RUBBER {
                        w.face(
                            out,
                            &[a, b, point(i + 1, -0.19), point(i, -0.19)],
                            a - center,
                            color,
                        );
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::walls::{Wall, Walls};
    use super::*;
    #[test]
    fn both_boots_and_the_open_pack_follow_the_displayed_pavement() {
        let slope = |p: Vec2| 0.06 * p.x - 0.12 * p.y;
        let paved = Pavement::new(&model(slope), 1380.);
        let start = driveway()[0];
        for offset in [vec2(0.12, 0.), vec2(-0.12, 0.), vec2(0.035, 0.615)] {
            let at = start + offset;
            let actual = paved.height(origin() + at).unwrap();
            assert!((actual - (1380. + slope(at) + 0.075)).abs() < 0.001);
        }
        for (at, lift) in [(driveway()[4], 0.10), (vec2(-18., -9.), 0.135)] {
            let actual = paved.height(origin() + at).unwrap();
            assert!((actual - (1380. + slope(at) + lift)).abs() < 0.001);
        }
        assert_eq!(paved.height(origin() + vec2(-80., 6.)), None);
        assert_eq!(paved.height(origin() + vec2(-45., 17.)), None);
    }

    #[test]
    fn camper_has_a_compact_rounded_body_and_stays_within_its_bay() {
        let (w, paint) = vehicles().next().unwrap();
        let mut mesh = Vec::new();
        vehicle(&mut mesh, w, paint);
        let mut curved = false;
        for v in &mesh {
            let p = w.local(v.position.into());
            assert!(p.x.abs() <= w.x + 0.12 && p.z.abs() <= w.z + 0.19);
            assert!((-0.01..2.6).contains(&p.y));
            let n = w.local(w.center + Vec3::from(v.normal));
            if p.y > 0.85 && p.y < 1.2 && n.x > 0.25 && n.z.abs() > 0.25 {
                curved = true;
            }
        }
        assert!(curved);
        assert!(mesh.len() < 8000);
    }
    #[test]
    fn van_and_hospice_leave_the_whole_driveway_clear() {
        let hut = super::super::model("way/63820853").unwrap();
        let path = driveway();
        assert!(hut.doorstep.unwrap().distance(path[8]) < 0.01);
        let van = vehicles().next().unwrap().0;
        let local = van.local(vec3(path[0].x, 0., path[0].y)).xz();
        let gap = (local.abs() - vec2(van.x, van.z)).max(Vec2::ZERO).length();
        assert!((1.0..3.0).contains(&gap));
        let walls = Walls(
            hut.wings
                .into_iter()
                .chain(vehicles().map(|(w, _)| w))
                .map(|w| Wall::new(glam::DVec2::ZERO, w))
                .collect(),
        );
        let route = path.map(|p| p.as_dvec2().to_array()).to_vec();
        assert_eq!(walls.route(route.clone()), route);
        for p in path {
            let world = p + origin();
            assert!(clearing(world.x, world.y));
        }
        let m = model(|p| 0.15 * p.x - 0.05 * p.y);
        assert!(m.shell.len() > 100 && m.detail.len() > 100);
        for v in m.shell.iter().chain(&m.detail) {
            assert!(Vec3::from(v.normal).is_normalized());
            assert!(Vec3::from(v.position).is_finite());
        }
    }
}
