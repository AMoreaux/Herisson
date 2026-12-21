//! A single serving on the camp stove, drawn only for the coffee recipe.
use super::{smoothstep, v, Mesh, Part, Shelter, Vec2, Vec3};

pub struct Coffee {
    pub progress: f32,
    pub wind: Vec2,
    pub temperature: f32,
    pub seconds: f32,
}

impl Shelter {
    /// Look in from outside the entrance, clear of the walker and guy ropes.
    pub fn breakfast_view(self) -> (Vec3, f32) {
        let forward = -self.axes.z_axis - self.axes.x_axis * 0.36;
        let focus = self.stove + self.axes * v(-0.09, 0.36, 0.);
        (focus, forward.x.atan2(forward.z).to_degrees())
    }
}

impl Coffee {
    pub(super) fn draw(mesh: &mut Mesh, base: Vec3) {
        let at = |h| base + Vec3::Y * h;
        mesh.ball(at(0.018), v(0.079, 0.011, 0.079), 0x8c9497, 0.);
        mesh.ball(at(0.15), v(0.049, 0.014, 0.049), 0xb7b5af, 0.);
        mesh.ball(at(0.183), v(0.078, 0.014, 0.078), 0x273440, 0.);
        mesh.ball(at(0.205), v(0.092, 0.019, 0.092), 0x287eff, 7.);
        for i in 0..12 {
            let (x, z) = (i as f32 * std::f32::consts::TAU / 12.).sin_cos();
            mesh.ball(
                at(0.218) + v(x, 0., z) * 0.083,
                v(0.011, 0.021, 0.011),
                0x83dcff,
                7.,
            );
        }
        // Enamel, rolled lip and coffee share one cylindrical material.
        mesh.ball(at(0.327), v(0.103, 0.095, 0.103), 0xf6dbac, 12.);
        let handle = |i: u8| {
            let (s, c) = (f32::from(i) * std::f32::consts::PI / 20.).sin_cos();
            at(0.327) + v(0.093 + 0.071 * s, 0.061 * c, 0.)
        };
        for i in 0..=20 {
            mesh.ball(handle(i), Vec3::splat(0.014), 0x20515a, 0.);
        }

        let board = base + v(-0.31, 0.025, 0.01);
        mesh.ball(board, v(0.178, 0.019, 0.143), 0xab673a, 6.);
        for side in [-1., 1.] {
            let toast = board + v(0.08 * side, 0.037, 0.);
            mesh.ball(toast, v(0.069, 0.021, 0.1), 0xbd6022, 6.);
            mesh.ball(toast + Vec3::Y * 0.02, v(0.06, 0.006, 0.09), 0xffd791, 6.);
            if side < 0. {
                mesh.ball(toast + Vec3::Y * 0.025, v(0.052, 0.01, 0.078), 0xb81e28, 0.);
            } else {
                mesh.ball(toast + Vec3::Y * 0.035, v(0.04, 0.01, 0.032), 0xffeb81, 6.);
            }
        }
    }

    pub fn steam(self, camp: Shelter, parts: &mut Vec<Part>) {
        self.steam_at(camp, camp.stove + camp.axes.y_axis * 0.433, parts);
    }

    pub(super) fn steam_at(self, camp: Shelter, source: Vec3, parts: &mut Vec<Part>) {
        let mut mesh = Mesh(parts);
        // Buoyancy is vertical in world space even on sloping campsites.
        let wind = v(self.wind.x, 0., self.wind.y).clamp_length_max(6.);
        let heat = smoothstep(0., 0.46, self.progress);
        let chill = 1. - smoothstep(-3., 22., self.temperature);
        for strand in [-1., 1.] {
            for i in 0..16 {
                let t = (i as f32 / 16. + self.seconds * (0.42 + strand * 0.04)).fract();
                let phase = 10. * t - self.seconds * 2. + strand;
                let lift = t * (0.25 + 0.22 * heat + 0.12 * chill);
                let drift = Vec3::Y * lift + wind * (0.065 * t * t);
                let curl = v(
                    0.032 * strand + (0.018 + t * 0.06) * phase.sin(),
                    0.,
                    0.032 * phase.cos(),
                );
                let opacity = (0.13 + heat * 0.32 + chill * 0.18)
                    * smoothstep(0., 0.14, t)
                    * (1. - t).powi(2);
                let r = 0.022 + t * 0.07;
                mesh.ball(
                    source + drift + camp.axes * curl,
                    v(r, 0.056, r),
                    0xfff6e5,
                    13. + opacity,
                );
            }
        }
    }
}
