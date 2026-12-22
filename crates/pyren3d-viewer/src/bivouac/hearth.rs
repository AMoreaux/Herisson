//! A local effect only. Neither the inventory nor a verified trip stores a fire.
use super::{v, Mesh, Part, Scene, Shelter, Vec2, Vec3};

#[derive(Clone, Copy, Default, PartialEq, Debug)]
#[cfg_attr(
    target_arch = "wasm32",
    derive(serde::Serialize),
    serde(rename_all = "lowercase")
)]
pub enum CampFire {
    #[default]
    Off,
    Building,
    Ground,
    Weather,
    Lit,
}

impl CampFire {
    /// Only completion of a new pitch can light a fire automatically. After
    /// rain, sleep or a reload it takes a deliberate action to light it again.
    pub fn update(self, shelter: Option<&Shelter>, calm: bool) -> Self {
        // The map and unloaded tiles have no mesh. A change of camera alone
        // must not extinguish the fire or relight one the player put out.
        if shelter.is_some_and(|s| s.preview.is_some() || s.sleeping) {
            Self::Off
        } else if shelter.is_some_and(|s| s.kit.progress < 1.) {
            Self::Building
        } else if shelter.is_some_and(|s| s.hearth.is_none()) {
            Self::Ground
        } else if !calm {
            Self::Weather
        } else if matches!(self, Self::Building | Self::Lit) {
            Self::Lit
        } else {
            Self::Off
        }
    }

    pub fn toggle(self) -> Result<Self, &'static str> {
        match self {
            Self::Off => Ok(Self::Lit),
            Self::Lit => Ok(Self::Off),
            Self::Weather => Err("La météo empêche d’allumer le feu."),
            Self::Ground => Err("Il manque un coin de sol plat pour le feu."),
            Self::Building => Err("Termine le montage de l’abri."),
        }
    }
}

impl Shelter {
    // The stove occupies the left side of the entrance. Check the centre
    // and rim of the stone circle against the same drawn terrain as the tent.
    pub(super) fn hearth_at(
        center: Vec2,
        ahead: Vec2,
        side: Vec2,
        ground: impl Fn(Vec2) -> Option<Vec3>,
    ) -> Option<Vec3> {
        let p = center - ahead * 2.28 - side * 1.12;
        let base = ground(p)?;
        for dir in [ahead, -ahead, side, -side] {
            if (ground(p + dir * 0.6)?.y - base.y).abs() > 0.17 {
                return None;
            }
        }
        Some(base)
    }

    pub fn fire_view(&self, feet: Vec2, aspect: f32) -> Option<(f32, f32)> {
        let fire = self.hearth?;
        // Keep the fire in frame in portrait, with the entrance at the edge.
        let weight = 0.26 + 0.24 * super::smoothstep(0.45, 1., aspect);
        let toward = (Vec2::new(fire.x, fire.z) - feet).normalize().lerp(
            (Vec2::new(self.base.x, self.base.z) - feet).normalize(),
            weight,
        );
        Some((toward.x.atan2(toward.y).to_degrees(), -14.))
    }

    pub fn draw_hearth(
        &self,
        parts: &mut Vec<Part>,
        fire: CampFire,
        scene: Scene,
        t: f32,
        ignition: f32,
    ) -> [f32; 4] {
        let Some(base) = self
            .hearth
            .filter(|_| self.preview.is_none() && self.kit.progress >= 0.93)
        else {
            return [0.; 4];
        };
        let power = f32::from(fire == CampFire::Lit && !self.sleeping && self.kit.progress >= 1.)
            * ignition;
        if power > 0. && power < 1. {
            // A short spray of sparks from the tinder before the first full flames.
            let mut mesh = Mesh(parts);
            let u = power.sqrt();
            for i in 0..8 {
                let (s, c) = (i as f32 * 2.4).sin_cos();
                let drift = v(s * 0.20, 0.45 + 0.18 * c, c * 0.20) * u;
                mesh.ball(
                    base + Vec3::Y * 0.18 + drift,
                    v(0.015, 0.036, 0.015) * (1. - u),
                    0xffc460,
                    5.,
                );
            }
        }
        Mesh(parts).hearth(base, t, v(scene.wind.x, 0., scene.wind.y), power);
        (base + Vec3::Y * 0.38).extend(power).to_array()
    }
}
