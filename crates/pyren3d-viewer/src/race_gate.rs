//! A terrain-anchored competition gate. Local X runs across the course, Z along it.
use glam::{vec3 as v, Mat3, Vec3};

mod arch;
pub use arch::ArchVertex;

#[cfg_attr(target_arch = "wasm32", derive(serde::Deserialize))]
#[derive(Clone, Copy, PartialEq, Debug)]
pub struct GatePosition {
    pub x: f32,
    pub z: f32,
    pub heading: f32,
    pub finish: bool,
}

const CROWD: usize = 28;

#[derive(Debug, PartialEq)]
pub struct Gate {
    center: Vec3,
    frame: Mat3,
    finish: bool,
    bases: [Vec3; 2],
    spectators: [Vec3; CROWD],
}

impl Gate {
    pub fn new(p: GatePosition, ground: impl Fn(f32, f32) -> f32) -> Self {
        let center = v(p.x, ground(p.x, p.z), p.z);
        let frame = Mat3::from_rotation_y(p.heading.to_radians());
        let feet = |x, z| {
            let at = center + frame * v(x, 0., z);
            v(at.x, ground(at.x, at.z), at.z)
        };
        let bases = [-3.8, 3.8].map(|x| feet(x, 0.));
        let spectators = std::array::from_fn(|i| {
            let side = if i < CROWD / 2 { -1. } else { 1. };
            let along = (i % (CROWD / 2)) as f32 - 6.5;
            feet(
                side * (4.2 + ((i * 13) % 9) as f32 * 0.064),
                along * 0.91 + along.signum() * 0.55,
            )
        });
        Self {
            center,
            frame,
            finish: p.finish,
            bases,
            spectators,
        }
    }
}

// Tapered octagonal prisms for the cheering spectators.
#[repr(C)]
#[derive(Clone, Copy)]
#[cfg_attr(target_arch = "wasm32", derive(bytemuck::Pod, bytemuck::Zeroable))]
pub struct Part {
    center: [f32; 3],
    x: [f32; 3],
    y: [f32; 3],
    z: [f32; 3],
    color: [u8; 4],
    shoulder: [f32; 3],
    focus: [f32; 3],
    taper: f32,
}

const ORANGE: u32 = 0xff581d;
const INK: u32 = 0x182535;
const WHITE: u32 = 0xfff8e9;

impl Gate {
    pub fn parts(&self) -> Vec<Part> {
        let mut scene = Builder {
            parts: Vec::with_capacity(CROWD * 18),
            focus: self.center + Vec3::Y * 1.15,
            origin: self.center,
            frame: self.frame,
            shoulder: Vec3::ZERO,
        };
        for (i, foot) in self.spectators.iter().enumerate() {
            scene.origin = *foot;
            let forward = ((self.center - foot) * v(1., 0., 1.)).normalize();
            let scale = 0.9 + (i * 3 % 7) as f32 * 0.027;
            scene.frame = Mat3::from_cols(Vec3::Y.cross(forward), Vec3::Y, forward) * scale;
            scene.spectator(i);
        }
        scene.parts
    }
}

struct Builder {
    parts: Vec<Part>,
    focus: Vec3,
    origin: Vec3,
    frame: Mat3,
    shoulder: Vec3,
}

impl Builder {
    fn prism(&mut self, center: Vec3, axes: Mat3, color: u32, corner: u8, taper: f32) {
        let axes = self.frame * axes;
        let [_, r, g, b] = color.to_be_bytes();
        self.parts.push(Part {
            center: (self.origin + self.frame * center).to_array(),
            x: axes.x_axis.to_array(),
            y: axes.y_axis.to_array(),
            z: axes.z_axis.to_array(),
            color: [r, g, b, corner],
            focus: self.focus.to_array(),
            shoulder: self.shoulder.to_array(),
            taper,
        });
    }

    fn panel(&mut self, c: Vec3, size: Vec3, color: u32) {
        self.prism(c, Mat3::from_diagonal(size * 0.5), color, 242, 0.);
    }

    fn limb(&mut self, a: Vec3, b: Vec3, radius: f32, color: u32) {
        let up = (b - a).normalize();
        let right = up.any_orthonormal_vector() * radius;
        let axes = Mat3::from_cols(right, (b - a) * 0.5 + up * (radius * 0.48), right.cross(up));
        self.prism((a + b) * 0.5, axes, color, 106, 0.13);
    }

    fn spectator(&mut self, i: usize) {
        let coat = [
            0x318e90, ORANGE, 0xffc33e, 0x5d75c4, WHITE, 0xa12758, 0x275885, 0xc14b33, 0x80b255,
        ][i % 9];
        let skin = [0xcf8e5e, 0xffbc8e, 0x83503b, 0xf0a575, 0xb06742][i % 5];
        let pants = [INK, 0x42566c, 0x36324a][i % 3];
        let hat = [INK, 0xf4bf49, WHITE, 0xe34923][i % 4];
        self.prism(
            v(0., 1.18, 0.),
            Mat3::from_diagonal(v(0.2, 0.295, 0.132)),
            coat,
            111,
            -0.07,
        );
        self.panel(v(0., 1.215, 0.134), v(0.02, 0.51, 0.012), pants);
        self.limb(v(0., 1.43, 0.), v(0., 1.55, 0.), 0.085, skin);
        self.prism(
            v(0., 1.615, 0.02),
            Mat3::from_diagonal(v(0.105, 0.126, 0.112)),
            skin,
            106,
            -0.09,
        );
        self.prism(
            v(0., 1.728, 0.008),
            Mat3::from_diagonal(v(0.123, 0.065, 0.133)),
            hat,
            106,
            0.12,
        );
        if i % 3 != 1 {
            self.panel(v(0., 1.693, 0.151), v(0.18, 0.02, 0.132), hat);
        }
        for side in [-1., 1.] {
            let step = (i % 3) as f32 * 0.045 * side;
            let knee = v(side * 0.12, 0.54, step + 0.04);
            self.limb(v(side * 0.101, 0.92, 0.), knee, 0.098, pants);
            self.limb(knee, v(side * 0.148, 0.09, step), 0.076, pants);
            self.panel(
                v(side * 0.148, 0.062, step + 0.046),
                v(0.129, 0.126, 0.294),
                INK,
            );
            let pivot = v(side * 0.20, 1.4, 0.);
            let (elbow, wrist) = match i % 4 {
                0 => (v(side * 0.20, 1.27, 0.245), v(side * 0.06, 1.51, 0.39)),
                1 if side < 0. => (v(-0.253, 1.11, 0.018), v(-0.18, 0.92, 0.20)),
                2 => (v(side * 0.26, 1.61, 0.18), v(side * 0.08, 1.83, 0.265)),
                _ => (v(side * 0.35, 1.65, 0.095), v(side * 0.399, 1.93, 0.16)),
            };
            self.shoulder = self.origin + self.frame * pivot;
            self.limb(pivot, elbow, 0.079, coat);
            self.limb(elbow, wrist, 0.066, coat);
            self.limb(
                wrist,
                wrist + (wrist - elbow).normalize() * 0.105,
                0.049,
                skin,
            );
        }
        self.shoulder = Vec3::ZERO;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const START: GatePosition = GatePosition {
        x: 100.,
        z: -30.,
        heading: 90.,
        finish: false,
    };

    #[test]
    fn feet_and_pillars_follow_the_slope_and_keep_the_lane_clear() {
        let hill = |x: f32, z: f32| 2000. + x * 0.1 - z * 0.25;
        let gate = Gate::new(START, hill);
        for p in gate.bases.iter().chain(&gate.spectators) {
            assert_eq!(p.y, hill(p.x, p.z));
            assert!((p.z - START.z).abs() >= 3.75);
        }
        assert!((gate.bases[0].x - START.x).abs() < 0.001);
        assert!(gate.bases[0].z > gate.bases[1].z);
        for pair in gate.spectators.windows(2) {
            assert!(pair[0].distance(pair[1]) > 0.7);
        }
    }

    #[test]
    fn crowd_leaves_the_lane_clear_and_has_raised_arms() {
        let gate = Gate::new(START, |_, _| 1700.);
        let parts = gate.parts();
        let mut raised = 0;
        for part in parts {
            let local = gate.frame.transpose() * (Vec3::from(part.center) - gate.center);
            assert!(local.x.abs() > 3.2);
            if part.shoulder != [0.; 3] && local.y > 1.8 {
                raised += 1;
            }
            for axis in [part.x, part.y, part.z] {
                let len = Vec3::from(axis).length();
                assert!(len.is_finite() && len > 0.);
            }
        }
        assert!(raised >= 10);
    }

    #[test]
    fn lettering_reads_left_to_right_on_both_faces_of_each_gate() {
        for finish in [false, true] {
            let gate = Gate::new(GatePosition { finish, ..START }, |_, _| 1700.);
            let mesh: Vec<ArchVertex> = gate.arch();
            let check = |point: Vec3, u: f32, v: f32| {
                let world = gate.center + gate.frame * point;
                assert!(
                    mesh.iter().any(|vertex| {
                        Vec3::from(vertex.pos).distance(world) < 0.001
                            && (vertex.uv[0] - u).abs() < 0.001
                            && (vertex.uv[1] - v).abs() < 0.001
                    }),
                    "missing {point:?} at {u}, {v}"
                );
            };
            let offset = if finish { 1. } else { 0. };
            for eye in [-1., 1.] {
                check(v(2.7 * eye, 3.81, 0.448 * eye), offset, 0.25);
                check(v(-2.7 * eye, 3.81, 0.448 * eye), offset + 1., 0.25);
                for side in [-1., 1.] {
                    check(
                        v(3.47782 * side, 3.48782, 0.44 * eye),
                        offset * 0.5 + 0.375,
                        0.75,
                    );
                    for right in [-1., 1.] {
                        check(
                            v(side * 3.8 - right * eye * 0.31113, 0.5, 0.31113 * eye),
                            offset * 0.5 + 0.125 + right * 0.0625,
                            0.90775,
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn smooth_tube_keeps_a_clear_opening_and_has_no_gaps_above_the_slope() {
        use std::collections::HashMap;
        let hill = |x: f32, z: f32| 1700. + 0.17 * x + 0.12 * z;
        let gate = Gate::new(
            GatePosition {
                heading: 42.,
                ..START
            },
            hill,
        );
        let mesh = gate.arch();
        assert!(!mesh.is_empty() && mesh.len() < 20_000 && mesh.len().is_multiple_of(3));
        let mut edges = HashMap::new();
        for tri in mesh.chunks_exact(3) {
            let [a, b, c] = [0, 1, 2].map(|i| Vec3::from(tri[i].pos));
            let outward = (b - a).cross(c - a).normalize();
            for (p, q) in [(a, b), (b, c), (c, a)] {
                let mut key = [p, q].map(|pt| pt.to_array().map(f32::to_bits));
                key.sort_unstable();
                *edges.entry(key).or_insert(0) += 1;
            }
            for vertex in tri {
                let n = Vec3::from(vertex.normal);
                assert!((n.length() - 1.).abs() < 0.001 && n.dot(outward) > 0.8);
                let local = gate.frame.transpose() * (Vec3::from(vertex.pos) - gate.center);
                assert!(local.y > 2.45 || local.x.abs() > 3.);
                assert_eq!(vertex.focus, (gate.center + Vec3::Y * 1.15).to_array());
            }
        }
        for ([key, _], count) in edges {
            let [x, y, z] = key.map(f32::from_bits);
            assert!(
                count == 2 || (count == 1 && y < hill(x, z)),
                "gap at {x},{y},{z}"
            );
        }
    }

    #[test]
    fn switching_ends_or_refining_a_tile_refreshes_the_gate() {
        let ground = |_: f32, _: f32| 1200.;
        let start = Gate::new(START, ground);
        assert_eq!(start, Gate::new(START, ground));
        assert_ne!(
            start,
            Gate::new(
                GatePosition {
                    finish: true,
                    ..START
                },
                ground
            )
        );
        assert_ne!(
            start,
            Gate::new(START, |_, z| if z > -27. { 1201. } else { 1200. })
        );
    }
}
