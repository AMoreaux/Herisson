//! Attach accessories to the same virtual grips as the poles. The pack's
//! external loops and pockets are independent of its invisible interior.
use super::*;

#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::wasm_bindgen;

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen(raw_module = "/gear-models.js")]
extern "C" {
    #[wasm_bindgen(js_name = gripMesh)]
    fn grip_mesh(id: &str, kind: &str, capacity_ml: u32) -> js_sys::Float32Array;
}

impl Appearance {
    pub(super) fn flask_anchor(self, side: f32) -> Vec3 {
        if self.bag.capacity == 2000 {
            Vec3::new(0.126, 1.083, 0.098)
        } else {
            Vec3::new(0.114 * side, 1.334, 0.14)
        }
    }
}

impl Kit<'_> {
    pub(super) fn equipment(&mut self, a: &Appearance, feet: [u8; 2]) {
        if a.harness {
            self.band(0.99, 0.175, 0.136, 0.024, cloth("baudrier"));
            self.rod(
                Vec3::new(0., 0.912, 0.14),
                Vec3::new(0., 1.01, 0.14),
                0.015,
                STEEL,
            );
            for s in [-1., 1.] {
                self.rod(
                    Vec3::new(s * 0.17, 0.98, 0.),
                    Vec3::new(s * 0.156, 0.854, 0.048),
                    0.014,
                    INK,
                );
                self.rod(
                    Vec3::new(s * 0.156, 0.854, 0.048),
                    Vec3::new(s * 0.03, 0.927, 0.121),
                    0.018,
                    INK,
                );
            }
        }
        if !a.bag.id.is_empty() {
            let torso = self.joint;
            self.joint = BAG as u8;
            self.carrier(a);
            self.joint = torso;
        }
        if let Some(details) = a.handling.filter(|d| !d.item.id.is_empty()) {
            let prev = self.joint;
            self.joint = ITEM as u8;
            self.article(details.item, Vec3::ZERO);
            self.joint = prev;
        }
        if a.zoom != 0 {
            self.optics(a.zoom);
        }
        for (i, joint) in feet.into_iter().enumerate() {
            let x = if i == 0 { 0.096 } else { -0.096 };
            self.joint = joint;
            if !a.shoes.is_empty() {
                let trim = trim(a.shoes);
                for i in 0..3 {
                    let z = 0.024 + 0.024 * i as f32;
                    let y = 0.098 - 0.007 * i as f32;
                    self.rod(
                        Vec3::new(x - 0.038, y, z),
                        Vec3::new(x + 0.038, y, z + 0.012),
                        0.004,
                        trim,
                    );
                }
            }
            if !a.spikes.is_empty() {
                let start = self.mesh.positions.len();
                self.crampon(x);
                self.tint(start, YELLOW, cloth(a.spikes));
                if a.spikes.contains("12") || a.spikes.contains("vasak") {
                    for side in [-1., 1.] {
                        let edge = x + side * 0.045;
                        self.rod(
                            Vec3::new(edge, 0.018, 0.19),
                            Vec3::new(edge, -0.01, 0.239),
                            0.009,
                            STEEL,
                        );
                    }
                }
            }
            self.joint = (LEFT + i) as u8;
            let hand = a.hands[i];
            if !a.poles.is_empty() {
                let start = self.mesh.positions.len();
                self.pole();
                self.tint(start, LIME, cloth(a.poles));
                for p in &mut self.mesh.positions[start..] {
                    p[1] *= a.pole_drop() / 1.12;
                }
            } else if hand.kind == "axe"
                || (i == 1 && !a.axe.is_empty() && a.hands[0].kind != "axe")
            {
                self.ice_axe(a.axe, Vec3::ZERO, false);
            } else if !hand.id.is_empty() {
                self.article(hand, Vec3::ZERO);
            }
        }
    }

    fn tint(&mut self, start: usize, before: Color, after: Color) {
        for c in &mut self.mesh.colors[start..] {
            if *c == before {
                *c = after;
            }
        }
    }

    fn ice_axe(&mut self, id: &str, p: Vec3, packed: bool) {
        let start = self.mesh.positions.len();
        self.axe(p, packed);
        self.tint(start, RED, cloth(id));
        let scale = length(id, 0.6) / 0.6;
        for v in &mut self.mesh.positions[start..] {
            v[1] = p.y + (v[1] - p.y) * scale;
        }
    }

    fn band(&mut self, y: f32, rx: f32, rz: f32, w: f32, color: Color) {
        let point = |i: u32| {
            let (x, z) = (std::f32::consts::TAU * i as f32 / 12.).sin_cos();
            Vec3::new(rx * x, y, rz * z)
        };
        for i in 0..12 {
            self.rod(point(i), point(i + 1), w, color);
        }
    }

    fn carrier(&mut self, a: &Appearance) {
        let v = Vec3::new;
        let c = cloth(a.bag.id);
        let trim = trim(a.bag.id);
        if a.bag.capacity == 2000 {
            self.band(1.075, 0.149, 0.117, 0.035, INK);
            self.pad(v(0., 1.075, -0.138), v(0.16, 0.07, 0.065), c);
            self.rod(v(-0.109, 1.08, -0.18), v(0.109, 1.08, -0.18), 0.005, trim);
            self.flask(a, 0);
            return;
        }
        let litres = a.bag.capacity as f32 / 1000.;
        let height = a.bag.height();
        let width = 0.141 + litres * 0.0009;
        let depth = 0.074 + litres * 0.0016;
        let rear = -0.143 - depth;
        let opening = a.handling.map_or("", |d| d.opening);
        let straps = if opening.is_empty() { BAG } else { STRAPS } as u8;
        self.pad(v(0., 1.292, -0.147), v(width, height, depth), c);
        if matches!(opening, "rear" | "strap") {
            self.joint = FLAP as u8;
        }
        self.pad(
            v(0., 1.25, rear + 0.013),
            v(width * 0.83, height * 0.66, 0.05),
            trim,
        );
        self.pad(
            v(0., 1.208, rear - 0.01),
            v(width * 0.82, height * 0.4, 0.04),
            c,
        );
        self.joint = BAG as u8;
        if matches!(opening, "sideleft" | "sideright") {
            let x = if opening == "sideleft" { width } else { -width };
            self.joint = FLAP as u8;
            self.pad(v(x, 1.24, -0.15), v(0.045, 0.117, 0.073), trim);
            self.joint = BAG as u8;
        }
        if opening == "bag" {
            self.pad(
                v(0., a.bag.top() - 0.065, -0.147),
                v(width * 0.81, 0.023, depth * 0.87),
                INK,
            );
            self.joint = FLAP as u8;
            if litres < 20. {
                self.pad(
                    v(0., 1.276 + height, -0.147),
                    v(width * 0.79, 0.039, depth),
                    trim,
                );
            }
        }
        if litres >= 20. {
            self.pad(v(0., 1.26 + height, -0.175), v(width, 0.082, depth), INK);
            self.joint = straps;
            self.band(1.085, 0.147, 0.125, 0.025, INK);
        }
        for (i, s) in [1., -1.].into_iter().enumerate() {
            self.joint = straps;
            let x = 0.114 * s;
            let strap = 0.033;
            for (p, q) in [
                (v(x, 1.38, -0.165), v(x, 1.522, -0.046)),
                (v(x, 1.522, -0.046), v(x, 1.412, 0.122)),
                (v(x, 1.412, 0.122), v(0.152 * s, 1.193, 0.025)),
                (v(0.152 * s, 1.193, 0.025), v(x, 1.187, -0.16)),
            ] {
                self.rod(p, q, strap, INK);
            }
            self.pad(v(x, 1.303, 0.105), v(0.048, 0.108, 0.045), c);
            self.joint = BAG as u8;
            self.rod(
                v(x, 1.392, rear - 0.013),
                v(s * 0.041, 1.326, rear - 0.038),
                0.009,
                ICE,
            );
            self.rod(v(x, 1.3, rear - 0.04), v(-x, 1.22, rear - 0.05), 0.005, INK);
            self.joint = straps;
            self.flask(a, i);
        }
        self.rod(v(-0.114, 1.39, 0.15), v(0.114, 1.39, 0.15), 0.009, INK);
        self.joint = BAG as u8;
        let z = rear - 0.049;
        if !a.strapped_spikes.is_empty() {
            self.pad(
                v(0., 1.153, z),
                v(0.09, 0.062, 0.037),
                cloth(a.strapped_spikes),
            );
            self.rod(v(0., 1.1, z - 0.03), v(0., 1.216, z - 0.03), 0.01, INK);
        }
        if !a.strapped_axe.is_empty() {
            self.ice_axe(a.strapped_axe, v(-0.096, 1.01, z), true);
        }
        if !a.strapped_poles.is_empty() {
            let length = length(a.strapped_poles, 1.2) / 3.;
            for x in [0.09, 0.125] {
                self.rod(
                    v(x, 1.058, z),
                    v(x, 1.058 + length, z),
                    0.011,
                    cloth(a.strapped_poles),
                );
                self.rod(v(x, 1. + length, z), v(x, 1.151 + length, z), 0.016, INK);
            }
        }
        for (s, id) in [(1., a.strapped_poles), (-1., a.strapped_axe)] {
            if !id.is_empty() {
                for y in [1.209, 1.392] {
                    self.rod(
                        v(0.065 * s, y, z - 0.007),
                        v(0.154 * s, y, z - 0.014),
                        0.011,
                        c,
                    );
                }
            }
        }
    }

    fn flask(&mut self, a: &Appearance, i: usize) {
        let item = a.pockets[i];
        if !item.id.is_empty() && a.handling.is_none_or(|d| d.item.id != item.id) {
            self.article(item, a.flask_anchor([1., -1.][i]));
        }
    }

    /// The JS turntable uses unindexed flat faces. Preserve each material
    /// boundary when attaching them to a rigid grip, skipping collapsed caps.
    fn article(&mut self, item: Article, anchor: Vec3) {
        #[cfg(target_arch = "wasm32")]
        let faces = grip_mesh(item.id, item.kind, item.capacity).to_vec();
        #[cfg(not(target_arch = "wasm32"))]
        let faces = tests::grip_mesh(item);

        let mut last = None;
        for face in faces.chunks_exact(10) {
            let [a, b, c] = [0, 3, 6].map(|i| Vec3::from_slice(&face[i..]));
            let Some(normal) = (b - a).cross(c - a).try_normalize() else {
                continue;
            };
            let hex = face[9] as u32;
            let color = match last {
                Some((prev, color)) if prev == hex => color,
                _ => {
                    let color = rgb(hex);
                    last = Some((hex, color));
                    color
                }
            };
            let index = self.mesh.positions.len() as u32;
            for point in [a, b, c] {
                self.vertex(anchor + point, normal, color);
            }
            self.mesh.indices.extend([index, index + 1, index + 2]);
        }
    }

    fn optics(&mut self, zoom: u8) {
        let v = Vec3::new;
        let h = 0.078 + f32::from(zoom) * 0.004;
        let r = 0.018 + f32::from(zoom) * 0.0013;
        let y = 1.293 - h;
        for side in [-1., 1.] {
            let x = 0.034 * side;
            self.rod(
                v(0.082 * side, 1.464, 0.109),
                v(x, 1.264, 0.184),
                0.005,
                INK,
            );
            self.rod(v(x, y, 0.184), v(x, 1.293, 0.184), r, INK);
            self.rod(
                v(x, y - 0.004, 0.184),
                v(x, y + 0.013, 0.184),
                r + 0.003,
                TEAL,
            );
        }
        self.rod(
            v(-0.028, 1.261, 0.184),
            v(0.028, 1.261, 0.184),
            0.011,
            STEEL,
        );
    }
}
