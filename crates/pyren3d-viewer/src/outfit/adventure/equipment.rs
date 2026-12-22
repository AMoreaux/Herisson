//! Attach accessories to the same virtual grips as the poles. The pack's
//! external loops and pockets are independent of its invisible interior.
use super::*;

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
                match hand.kind {
                    "bottle" => self.bottle(hand, Vec3::ZERO),
                    "rope" => self.rope(),
                    _ => self.packet(hand),
                }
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
            if let Some(item) = a.pockets.iter().find(|p| !p.id.is_empty()) {
                self.bottle(*item, v(0.126, 1.083, 0.098));
            }
            return;
        }
        let litres = a.bag.capacity as f32 / 1000.;
        let height = a.bag.height();
        let width = 0.141 + litres * 0.0009;
        let depth = 0.074 + litres * 0.0016;
        let rear = -0.143 - depth;
        self.pad(v(0., 1.292, -0.147), v(width, height, depth), c);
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
        if litres >= 20. {
            self.pad(v(0., 1.26 + height, -0.175), v(width, 0.082, depth), INK);
            self.band(1.085, 0.147, 0.125, 0.025, INK);
        }
        for (i, s) in [1., -1.].into_iter().enumerate() {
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
            self.rod(
                v(x, 1.392, rear - 0.013),
                v(s * 0.041, 1.326, rear - 0.038),
                0.009,
                ICE,
            );
            self.rod(v(x, 1.3, rear - 0.04), v(-x, 1.22, rear - 0.05), 0.005, INK);
            if !a.pockets[i].id.is_empty() {
                self.bottle(a.pockets[i], v(x, 1.334, 0.14));
            }
        }
        self.rod(v(-0.114, 1.39, 0.15), v(0.114, 1.39, 0.15), 0.009, INK);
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

    fn bottle(&mut self, item: Article, p: Vec3) {
        let narrow = item.id.ends_with("-28");
        let filtered = item.id.starts_with("katadyn");
        let rigid = item.id.starts_with("quechua");
        let h = 0.068 + 0.045 * (item.capacity as f32 / 500.).min(2.);
        let r = if narrow {
            0.032
        } else if rigid {
            0.047
        } else {
            0.04
        };
        let blue = rgb(0x5abada);
        if rigid {
            self.rod(p - Vec3::Y * h, p + Vec3::Y * h, r, blue);
        } else {
            self.pad(p, Vec3::new(r, h, r), blue);
        }
        let y = |k: f32| p + Vec3::Y * k;
        self.rod(y(-0.013), y(0.006), r + 0.001, ICE);
        self.rod(y(h * 0.75), y(h), r * 0.77, INK);
        let top = h + if filtered { 0.068 } else { 0.027 };
        let c = if item.id.ends_with("-42") {
            rgb(0xff9346)
        } else {
            cloth(item.id)
        };
        self.rod(y(h), y(top), if narrow { 0.014 } else { 0.021 }, c);
        if !rigid {
            self.rod(y(top), y(top + 0.017), 0.009, ICE);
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

    fn rope(&mut self) {
        for i in -2..=2 {
            let point = |k: u32| {
                let (s, c) = (std::f32::consts::TAU * k as f32 / 14.).sin_cos();
                Vec3::new(i as f32 * 0.014, 0.157 * (c - 1.), 0.103 * s)
            };
            for k in 0..14 {
                self.rod(
                    point(k),
                    point(k + 1),
                    0.008,
                    if i % 2 == 0 {
                        YELLOW
                    } else {
                        cloth("corde-30")
                    },
                );
            }
        }
        self.rod(
            Vec3::new(-0.041, -0.01, 0.),
            Vec3::new(0.041, -0.01, 0.),
            0.019,
            INK,
        );
    }

    fn packet(&mut self, item: Article) {
        let v = Vec3::new;
        let color = cloth(item.id);
        if item.id == "piles-aaa" {
            for n in [-1., 0., 1.] {
                self.rod(
                    v(n * 0.014, -0.023, 0.),
                    v(n * 0.014, 0.023, 0.),
                    0.006,
                    color,
                );
            }
        } else {
            let h = if item.kind == "care" { 0.07 } else { 0.058 };
            self.pad(Vec3::ZERO, v(0.034, h, 0.024), color);
            self.rod(
                v(-0.03, 0.015, 0.),
                v(0.03, 0.015, 0.),
                0.017,
                trim(item.id),
            );
            self.rod(v(-0.032, h, 0.), v(0.032, h, 0.), 0.008, STEEL);
        }
    }
}
