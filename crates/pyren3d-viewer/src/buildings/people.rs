//! Aid station staff and supporters. Local +Z faces the course.
use super::{Finish, Vertex};
use glam::{vec2, vec3 as v, Mat3, Vec2, Vec3, Vec3Swizzles};

const INK: u32 = 0x182338;
const WHITE: u32 = 0xfff5e2;
const JACKETS: [u32; 10] = [
    0x14888a, 0xf25232, 0x4365cc, 0xeda328, 0xae3363, 0x487357, 0x1397d4, 0xcf4935, 0x8260ac,
    0xebe4d6,
];

struct Figure<'a> {
    mesh: &'a mut Vec<Vertex>,
    foot: Vec3,
    frame: Mat3,
    motion: u8,
}

impl Figure<'_> {
    // A bevelled hexagonal section. Size X/Z are the starting radii and
    // Y scales the far end. Sway is each end's lateral travel in metres.
    fn part(&mut self, a: Vec3, b: Vec3, size: Vec3, tint: u32, sway: Vec2) {
        let axis = b - a;
        let up = axis.normalize();
        let front = Vec3::X.cross(up).normalize();
        let x = self.frame * up.cross(front) * size.x;
        let z = self.frame * front * size.z;
        let [_, r, g, b] = tint.to_be_bytes();
        let kind = if sway == Vec2::ZERO { 7 } else { self.motion };
        let finish: Finish = [r, g, b, kind];
        let bevel = (0.4 * size.x.min(size.z) / axis.length()).min(0.28);
        let ring = |t: f32, scale: f32| {
            let center = self.foot + self.frame * (a + t * axis);
            let radius = scale * (1. + t * (size.y - 1.));
            let uv = self.frame.x_axis.xz() * (sway.x + t * (sway.y - sway.x));
            [x, x * 0.5 + z, z - x * 0.5, -x, -x * 0.5 - z, x * 0.5 - z].map(|p| Vertex {
                position: (center + radius * p).to_array(),
                normal: [0.; 3],
                uv: uv.to_array(),
                finish,
            })
        };
        let mut tri = |a: Vertex, b: Vertex, c: Vertex| {
            let [p, q, r] = [a, b, c].map(|v| Vec3::from(v.position));
            let normal = (q - p).cross(r - p).normalize().to_array();
            self.mesh.extend([a, b, c].map(|v| Vertex { normal, ..v }));
        };
        let bottom = ring(0., 0.68);
        let mut lo = bottom;
        for hi in [ring(bevel, 1.), ring(1. - bevel, 1.), ring(1., 0.68)] {
            for i in 0..6 {
                let j = (i + 1) % 6;
                tri(lo[i], hi[i], hi[j]);
                tri(lo[i], hi[j], lo[j]);
            }
            lo = hi;
        }
        for i in 1..5 {
            tri(bottom[0], bottom[i], bottom[i + 1]);
            tri(lo[0], lo[i + 1], lo[i]);
        }
    }

    fn oval(&mut self, c: Vec3, r: Vec3, color: u32) {
        let dy = Vec3::Y * r.y;
        self.part(c - dy, c + dy, v(r.x, 1., r.z), color, Vec2::ZERO);
    }

    fn face(&mut self, seed: usize, skin: u32, hat: u32) {
        let hair = [0x422923, 0x302627, 0x874737, 0xc98e49, 0x6e625b][seed % 5];
        self.oval(v(0., 1.515, 0.), v(0.063, 0.07, 0.062), skin);
        self.oval(v(0., 1.632, 0.015), v(0.102, 0.126, 0.103), skin);
        self.oval(v(0., 1.69, -0.028), v(0.109, 0.089, 0.101), hair);
        for s in [-1., 1.] {
            self.oval(v(s * 0.099, 1.609, 0.), v(0.017, 0.032, 0.023), skin);
            let eye = if seed % 3 == 1 {
                v(0.042, 0.024, 0.018)
            } else {
                v(0.011, 0.014, 0.009)
            };
            self.oval(v(s * 0.039, 1.64, 0.118), eye, INK);
        }
        self.oval(v(0., 1.612, 0.12), v(0.015, 0.021, 0.018), skin);
        self.oval(v(0., 1.57, 0.119), v(0.03, 0.008, 0.006), 0x6d332d);
        match seed % 4 {
            0 | 3 => {
                self.oval(v(0., 1.73, 0.01), v(0.124, 0.061, 0.131), hat);
                self.oval(v(0., 1.689, 0.129), v(0.112, 0.012, 0.084), hat);
            }
            1 => {
                self.oval(v(0., 1.747, 0.008), v(0.119, 0.081, 0.131), hat);
                self.oval(v(0., 1.69, 0.008), v(0.124, 0.019, 0.136), WHITE);
            }
            _ => {
                self.oval(v(0., 1.692, 0.), v(0.115, 0.021, 0.127), hat);
                self.oval(v(0., 1.612, -0.138), v(0.056, 0.116, 0.048), hair);
            }
        }
    }
}

pub(super) fn person(
    mesh: &mut Vec<Vertex>,
    foot: Vec3,
    facing: Vec2,
    seed: usize,
    volunteer: bool,
) {
    let front = v(facing.x, 0., facing.y);
    let scale = [0.96, 1.025, 0.92, 1.045, 0.985, 0.95, 1.01][seed % 7];
    let mut body = Figure {
        mesh,
        foot,
        frame: Mat3::from_cols(Vec3::Y.cross(front), Vec3::Y, front) * scale,
        motion: 8 + (seed % 6) as u8,
    };
    let skin = [0xf2bb94, 0x9e5e3d, 0xd89063, 0xf0af87, 0x754331, 0xc7865d][seed % 6];
    let pants = [0x263855, 0x47424b, 0x2d4143][seed % 3];
    let jacket = if volunteer {
        0xf4ee36
    } else {
        JACKETS[seed % JACKETS.len()]
    };
    let sleeve = if volunteer { INK } else { jacket };
    let accent = [INK, 0xef7532, WHITE, 0x166782, 0xefa128][seed % 5];
    body.oval(v(0., 0.915, 0.), v(0.186, 0.112, 0.124), pants);
    body.part(
        v(0., 0.948, 0.),
        v(0., 1.474, 0.),
        v(0.189, 1.14, 0.13),
        jacket,
        Vec2::ZERO,
    );
    if volunteer {
        for y in [1.08, 1.31] {
            body.oval(v(0., y, 0.), v(0.218, 0.026, 0.151), 0xe6f4f3);
        }
    }
    body.oval(v(0., 1.214, 0.143), v(0.01, 0.23, 0.012), INK);
    body.oval(v(0., 1.469, 0.), v(0.123, 0.043, 0.108), sleeve);
    body.face(seed, skin, accent);
    for s in [-1., 1.] {
        let stride = s * (0.035 + (seed % 3) as f32 * 0.026);
        let knee = v(s * 0.117, 0.515, 0.04 + stride * 0.6);
        let ankle = v(s * 0.141, 0.1, stride);
        body.part(
            v(s * 0.092, 0.925, 0.),
            knee - Vec3::Y * 0.04,
            v(0.101, 0.76, 0.107),
            pants,
            Vec2::ZERO,
        );
        body.part(
            knee + Vec3::Y * 0.042,
            ankle,
            v(0.082, 0.72, 0.083),
            pants,
            Vec2::ZERO,
        );
        let boot = ankle + v(0., -0.032, 0.046);
        body.oval(boot, v(0.077, 0.067, 0.141), INK);
        body.oval(boot - Vec3::Y * 0.049, v(0.078, 0.019, 0.142), accent);

        // The elbow stays anchored. Carry the entire palm with the wrist,
        // so the two hands meet on the same beat without stretching.
        let shoulder = v(s * 0.192, 1.391, 0.);
        let lead = if volunteer { seed } else { seed / 4 };
        let active = (s < 0.) == lead.is_multiple_of(2);
        let (elbow, wrist, palm, swing) = if volunteer && active {
            let wrist = v(s * 0.159, 1.123, 0.455);
            let cup = wrist + v(0., 0.025, 0.104);
            body.part(
                cup,
                cup + Vec3::Y * 0.11,
                v(0.037, 1.27, 0.037),
                WHITE,
                Vec2::ZERO,
            );
            (v(s * 0.22, 1.152, 0.18), wrist, v(0., 0., 0.13), 0.)
        } else if volunteer || (seed % 4 == 1 && !active) {
            (
                v(s * 0.252, 1.085, 0.01),
                v(s * 0.241, 0.863, 0.139),
                v(0., -0.106, 0.05),
                0.,
            )
        } else if seed.is_multiple_of(2) {
            let high = seed % 4 == 2;
            let elbow = v(s * 0.236, if high { 1.636 } else { 1.203 }, 0.207);
            let wrist = v(
                s * 0.11,
                if high { 1.85 } else { 1.399 },
                if high { 0.269 } else { 0.38 },
            );
            (elbow, wrist, v(0., 0.134, 0.029), s * 0.072)
        } else {
            (
                v(s * 0.336, 1.643, 0.115),
                v(s * 0.37, 1.901, 0.16),
                v(0., 0.13, 0.02),
                0.103,
            )
        };
        let dir = (elbow - shoulder).normalize();
        body.part(
            shoulder - dir * 0.045,
            elbow + dir * 0.04,
            v(0.091, 0.81, 0.09),
            sleeve,
            Vec2::ZERO,
        );
        body.part(elbow, wrist, v(0.075, 0.77, 0.074), sleeve, vec2(0., swing));
        body.part(
            wrist - palm * 0.14,
            wrist + palm,
            v(0.039, 0.97, 0.051),
            skin,
            Vec2::splat(swing),
        );
    }
}
