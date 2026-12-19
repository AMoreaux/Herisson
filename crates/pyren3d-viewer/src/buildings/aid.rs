//! Temporary aid stands along an active race. All distances in metres.
use super::*;

/// Route positions at -8, -4, 0, +4 and +8 m from the official stop.
pub type Trace = [[f32; 2]; 5];

const ORANGE: Finish = [249, 95, 33, 7];
const INK: Finish = [22, 43, 62, 7];
const AQUA: Finish = [18, 163, 165, 7];
const WHITE: Finish = [252, 248, 226, 7];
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
        // Short independent legs keep the deck level even across a slope.
        for ((x, z), foot) in POSTS.into_iter().zip(self.feet) {
            let bottom = foot - self.deck - 0.18;
            platform.slab(
                &mut m.shell,
                vec3(x, (2.43 + bottom) * 0.5, z),
                vec3(0.085, 2.43 - bottom, 0.085),
                POLE,
            );
        }
        platform.slab(
            &mut m.shell,
            vec3(3.88, -0.1, 0.),
            vec3(3.16, 0.2, 4.49),
            TIMBER,
        );
        canopy(platform, &mut m);
        m.wings.push(Wing {
            center: platform.center + w.rotate(vec3(3.89, 0., 0.)),
            axis: self.axis,
            x: 1.7,
            z: 2.37,
            eave: 2.58,
            rise: 0.88,
        });
        counter(platform, &mut m, self.fruit);
        if let Some(flag) = self.flag {
            banner(
                Wing {
                    center: flag - self.center,
                    ..w
                },
                &mut m,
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
}

fn canopy(w: Wing, m: &mut Model) {
    // Orange flysheet with a short ridge, dark fascia and white piping.
    let center = vec3(3.89, 2.58, 0.);
    for side in [X, -X, Z, -Z] {
        let along = side.cross(Y);
        let width = if side.x == 0. { 1.7 } else { 2.37 };
        let lip = center + side * if side.x == 0. { 2.37 } else { 1.7 };
        let edge = |u: f32, h: f32| lip + along * u + Y * h;
        let a = edge(-width, 0.);
        let b = edge(width, 0.);
        let top = center + Y * 0.88;
        if side.z == 0. {
            w.face(
                &mut m.shell,
                &[a, b, top + along * 0.68, top - along * 0.68],
                Y,
                ORANGE,
            );
        } else {
            w.face(&mut m.shell, &[a, b, top + side * 0.68], Y, ORANGE);
        }
        for (lo, hi, color) in [
            (-0.49, -0.44, ORANGE),
            (-0.44, -0.045, INK),
            (-0.045, 0., WHITE),
        ] {
            w.face(
                &mut m.shell,
                &[
                    edge(-width, lo),
                    edge(width, lo),
                    edge(width, hi),
                    edge(-width, hi),
                ],
                side,
                color,
            );
        }
        lettering(w, &mut m.detail, lip + side * 0.009 - Y * 0.39, side);
    }
    // Back wall and a high-contrast water stripe. Both ends are open.
    for (lo, hi, color) in [(0., 0.38, INK), (0.38, 0.54, AQUA), (0.54, 2.41, WHITE)] {
        let p = |y, z| vec3(5.34, y, z);
        w.face(
            &mut m.shell,
            &[p(lo, -2.1), p(lo, 2.1), p(hi, 2.1), p(hi, -2.1)],
            -X,
            color,
        );
    }
}

/// Stroke lettering remains legible from either direction. No font atlas.
fn lettering(w: Wing, mesh: &mut Vec<Vertex>, base: Vec3, normal: Vec3) {
    let along = normal.cross(Y);
    // Each pair of digits denotes the end points of a stroke on a 3x3 grid.
    let glyphs: &[&[u8]] = &[
        &[6, 68, 85, 53, 42],
        &[7, 72, 35],
        &[61, 18],
        &[68, 71, 2],
        &[68, 71],
        &[6, 68, 82, 2],
    ];
    for (i, glyph) in glyphs.iter().enumerate() {
        let point = |n: u8| {
            base + along * ((i as f32 - 2.5) * 0.35 + (f32::from(n % 3) - 1.) * 0.105)
                + Y * (f32::from(n / 3) * 0.14)
        };
        for &line in *glyph {
            let (a, b) = (point(line / 10), point(line % 10));
            let u = (b - a).normalize() * 0.023;
            let v = normal.cross(u);
            w.face(
                mesh,
                &[a - u - v, b + u - v, b + u + v, a - u + v],
                normal,
                WHITE,
            );
        }
    }
}

fn banner(w: Wing, m: &mut Model) {
    w.slab(&mut m.shell, Y * 1.52, vec3(0.055, 3.36, 0.055), INK);
    for (lo, hi, color) in [
        (0.92, 1.08, ORANGE),
        (1.08, 2.32, AQUA),
        (2.32, 2.44, WHITE),
        (2.44, 3.12, ORANGE),
    ] {
        let p = |x: f32, y| vec3(-x, y, 0.);
        w.face(
            &mut m.shell,
            &[p(0., lo), p(0.74, lo), p(0.74, hi), p(0., hi)],
            -Z,
            color,
        );
    }
    // White drop, readable from both sides of the flag.
    let c = vec3(-0.37, 1.61, -0.01);
    for i in 0..8 {
        let rim = |j| {
            let (s, c) = (j as f32 * std::f32::consts::PI / 8.).sin_cos();
            vec3(c, -s, 0.) * 0.225
        };
        w.face(
            &mut m.detail,
            &[c + rim(i), c + rim(i + 1), c + Y * 0.52],
            -Z,
            WHITE,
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
        vec3(2.3, 0.48, 0.),
        vec3(0.035, 0.66, 3.32),
        AQUA,
    );
    w.slab(out, vec3(2.29, 0.74, 0.), vec3(0.045, 0.09, 3.32), ORANGE);
    // Water coolers with lids and taps, rows of cups and a crate of fruit.
    for (z, color) in [(-1.36, ORANGE), (1.36, [38, 123, 192, 7])] {
        w.slab(out, vec3(2.73, 1.13, z), vec3(0.45, 0.52, 0.43), color);
        w.slab(out, vec3(2.73, 1.405, z), vec3(0.47, 0.065, 0.45), WHITE);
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
