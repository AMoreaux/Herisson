//! Small attachments in the original bind pose. They inherit the IK and
//! storage transforms and are only built on wardrobe changes.
use super::*;

impl Wardrobe {
    pub(super) fn finish_real(&self, mesh: &mut GlbMesh, look: Outfit) {
        let v = Vec3::new;
        let skin = (0..self.original.positions.len())
            .find(|&i| self.original.joints[i][0] == self.head && self.original.colors[i][0] > 0.05)
            .map_or([0.58, 0.32, 0.2, 0.], |i| mesh.colors[i]);
        let rubber = [0.018, 0.021, 0.024, 0.];
        let thread = [0.65, 0.65, 0.58, 0.];
        let mut kit = Kit {
            mesh,
            joint: self.head,
        };
        kit.pad(v(0., 1.642, 0.106), v(0.013, 0.023, 0.017), skin);
        if look.adventure.is_none() {
            let hair = [0.046, 0.023, 0.014, 0.];
            kit.pad(v(0., 1.689, -0.064), v(0.083, 0.069, 0.058), hair);
            kit.rod(
                v(-0.049, 1.713, -0.118),
                v(0.049, 1.713, -0.118),
                0.009,
                INK,
            );
            kit.pad(v(0.021, 1.713, -0.127), v(0.014, 0.01, 0.004), STEEL);
            if let Some(j) = self.names.iter().position(|name| name == "lowerarm_l") {
                kit.joint = j as u8;
                kit.rod(
                    v(0.648, 1.439, -0.066),
                    v(0.684, 1.439, -0.066),
                    0.049,
                    rubber,
                );
                kit.pad(v(0.667, 1.485, -0.063), v(0.026, 0.011, 0.027), STEEL);
                kit.pad(v(0.667, 1.492, -0.063), v(0.023, 0.009, 0.024), INK);
            }
        }
        for (i, s) in [1., -1.].into_iter().enumerate() {
            kit.joint = self.head;
            kit.pad(v(s * 0.08, 1.654, 0.005), v(0.014, 0.026, 0.016), skin);
            kit.rod(
                v(s * 0.019, 1.685, 0.106),
                v(s * 0.047, 1.686, 0.096),
                0.0035,
                rubber,
            );
            kit.pad(v(s * 0.031, 1.663, 0.105), v(0.008, 0.005, 0.005), INK);
            if look.cinema {
                kit.pad(v(s * 0.039, 1.646, 0.084), v(0.031, 0.027, 0.013), skin);
                kit.pad(v(s * 0.029, 1.665, 0.109), Vec3::splat(0.002), thread);
                kit.rod(
                    v(0., 1.618, 0.103),
                    v(s * 0.019, 1.619, 0.097),
                    0.0028,
                    [0.31, 0.092, 0.059, 0.],
                );
            }
            if look.detail_mask() & 2 != 0 {
                kit.joint = self.feet[i];
                let x = 0.096 * s;
                if look.cinema {
                    for j in 0..6 {
                        let z = 0.029 * j as f32 - 0.078;
                        kit.rod(
                            v(x - 0.033, 0.009, z),
                            v(x + 0.033, 0.009, z + 0.011),
                            0.008,
                            INK,
                        );
                    }
                }
                kit.pad(v(x, 0.025, -0.009), v(0.059, 0.023, 0.093), rubber);
                kit.rod(
                    v(x - 0.034, 0.05, -0.075),
                    v(x + 0.034, 0.05, -0.075),
                    0.008,
                    thread,
                );
                kit.rod(v(x, 0.053, -0.086), v(x, 0.098, -0.07), 0.006, INK);
                for k in 0..4 {
                    let z = 0.012 + 0.018 * k as f32;
                    let y = 0.117 - 0.49 * z;
                    let dx = if k % 2 == 0 { 0.029 } else { -0.029 };
                    kit.rod(
                        v(x + dx, y, z),
                        v(x - dx, y - 0.009, z + 0.018),
                        0.003,
                        thread,
                    );
                    kit.pad(v(x + dx, y, z), Vec3::splat(0.005), rubber);
                }
            }
            if look.pack && look.adventure.is_none() {
                kit.joint = BAG as u8;
                if look.cinema {
                    kit.rod(
                        v(s * 0.082, 1.31, 0.117),
                        v(s * 0.081, 1.46, 0.108),
                        0.004,
                        thread,
                    );
                    kit.pad(v(s * 0.081, 1.337, 0.121), v(0.012, 0.009, 0.006), STEEL);
                }
                let x = s * 0.086;
                kit.rod(v(x, 1.38, -0.247), v(x, 1.286, -0.264), 0.004, rubber);
                kit.rod(v(x, 1.286, -0.264), v(0., 1.241, -0.273), 0.003, thread);
                kit.pad(v(x, 1.289, -0.264), v(0.012, 0.016, 0.006), INK);
                if 1 - i < look.flasks {
                    let x = s * 0.107;
                    kit.rod(v(x, 1.46, 0.13), v(x, 1.478, 0.129), 0.009, rubber);
                    for y in [1.32, 1.358] {
                        kit.rod(v(x - 0.031, y, 0.136), v(x + 0.031, y, 0.136), 0.006, INK);
                    }
                }
            }
        }
    }
}
