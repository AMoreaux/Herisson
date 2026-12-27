//! The local shelter is reconstructed from the pack each frame. Its position
//! depends on the stationary walker and the drawn ground, never on the camera.
use super::{v, Mat3, Mesh, Part, Vec2, Vec3, FABRICS};
use pyren3d_terrain::{
    aventure::pack::{shelter_size, CampFootprint, CampView, CAMP_DISTANCE},
    vegetation::{
        place::{kind_of_model, tree_model, Species, VegKind},
        smoothstep,
    },
};

/// The reference survey handles trunks. Only the renderer knows the
/// actual vertical offset of the crown relative to the drawn roof.
#[derive(Clone, Copy, PartialEq)]
pub struct CampClearance {
    pub footprint: CampFootprint,
    roof: f32,
}

impl CampClearance {
    pub fn hides(&self, model: u8, [x, y, z]: [f32; 3], size: f32, crown_diameter: f32) -> bool {
        let kind = kind_of_model(model);
        let point = [f64::from(x), f64::from(z)];
        if kind == VegKind::Tree {
            // Low conifer skirts start much closer to the ground than
            // broadleaf crowns. Leave high canopies over the shelter.
            let fraction = if model < tree_model(Species::Beech, 0) {
                0.10
            } else {
                0.28
            };
            if y + fraction * size <= self.roof {
                let radius = if crown_diameter > 0. {
                    (0.5 * crown_diameter).max(size * 0.03)
                } else {
                    size * 0.27
                };
                return self.footprint.overlaps(point, f64::from(radius));
            }
        }
        self.footprint.intersects(kind, point, size)
    }
}

#[derive(Clone, Copy)]
pub struct Shelter {
    pub base: Vec3,
    pub clearance: CampClearance,
    pub(super) axes: Mat3,
    pub(super) kit: CampView,
    pub hearth: Option<Vec3>,
    pub(super) stove: Vec3,
    pub sleeping: bool,
    /// None for a real camp, otherwise the survey verdict.
    pub preview: Option<bool>,
    pub(super) tarp: bool,
    pub(super) size: Vec3,
    pub(super) color: u32,
}

impl Shelter {
    pub fn has_duvet(self) -> bool {
        self.kit.duvet.is_some()
    }

    pub fn place(
        kit: CampView,
        sleeping: bool,
        feet: Vec2,
        heading: f32,
        land: impl Fn(Vec2) -> Option<f32>,
    ) -> Option<Self> {
        if !heading.is_finite() || !feet.is_finite() {
            return None;
        }
        let [w, l] = shelter_size(kit.shelter)?;
        let (tarp, h, color) = match kit.shelter {
            "tente-trek" => (false, 1.35, FABRICS[0]),
            "tente-altitude" => (false, 1.09, FABRICS[2]),
            "tarp-rando" => (true, 1.49, 0x29867d),
            "tarp-leger" => (true, 1.22, 0x437ec5),
            _ => return None,
        };
        let size = v(w, h, l);
        let point = |p: Vec2| land(p).filter(|h| h.is_finite()).map(|h| v(p.x, h, p.y));
        // Only camps saved before site selection search around the heading.
        let legacy = [25., -25., 65., -65., 110., -110., 180.].map(|turn| heading + turn);
        let selected = kit.site.map(|n| f32::from(n) * 45.);
        let bearings = if selected.is_some() {
            selected.as_slice()
        } else {
            &legacy
        };
        for bearing in bearings {
            let (s, c) = bearing.to_radians().sin_cos();
            let ahead = Vec2::new(s, c);
            let side = Vec2::new(-c, s);
            let center = feet + ahead * CAMP_DISTANCE as f32;
            let Some(base) = point(center) else { continue };
            let corner = |x, z| point(center + side * (size.x * x) - ahead * (size.z * z));
            let (Some(fl), Some(fr), Some(bl), Some(br)) = (
                corner(-1., 1.),
                corner(1., 1.),
                corner(-1., -1.),
                corner(1., -1.),
            ) else {
                continue;
            };
            let x = ((fr - fl) + (br - bl)).normalize();
            let y = ((fl - bl) + (fr - br)).cross(x).normalize();
            let axes = Mat3::from_cols(x, y, x.cross(y));
            let mut stove = base + axes * v(0.68, 0., size.z + 0.65);
            if kit.cooking {
                stove = point(Vec2::new(stove.x, stove.z)).unwrap_or(stove);
            }
            let hearth = if kit.progress >= 0.84 {
                Self::hearth_at(center, ahead, side, point)
            } else {
                None
            };
            return Some(Self {
                hearth,
                stove,
                base,
                clearance: CampClearance {
                    roof: base.y + h + 0.20,
                    footprint: CampFootprint::new(
                        center.as_dvec2().to_array(),
                        ahead.as_dvec2().to_array(),
                        [w, l],
                    ),
                },
                axes,
                kit,
                sleeping,
                preview: None,
                tarp,
                size,
                color,
            });
        }
        None
    }

    pub fn site(self) -> Option<u8> {
        self.kit.site
    }

    pub fn interior(self) -> (Vec3, f32, u32, bool) {
        let door = self.axes.z_axis;
        let pillow = self.base - door * (self.size.z * 0.53) + Vec3::Y * 0.44;
        (
            pillow,
            door.x.atan2(door.z).to_degrees(),
            self.color,
            self.tarp,
        )
    }

    pub fn draw(self, parts: &mut Vec<Part>, coffee: bool) {
        self.draw_with_loft(parts, coffee, f32::from(self.sleeping));
    }

    pub(super) fn draw_with_loft(self, parts: &mut Vec<Part>, coffee: bool, loft: f32) {
        self.draw_bedding(parts, coffee, loft, 1.);
    }

    pub(super) fn draw_bedding(self, parts: &mut Vec<Part>, coffee: bool, loft: f32, unroll: f32) {
        let start = parts.len();
        let mut mesh = Mesh(parts);
        let size = self.size;
        let progress = self.kit.progress;
        // A contact shadow and the folded fly appear as soon as setup starts.
        let shadow = if progress < 0.6 {
            v(0.82, 0.015, 0.29)
        } else {
            v(size.x, 0.015, size.z)
        };
        if self.preview.is_none() {
            mesh.ball(v(0., 0.023, 0.), shadow, 0, 2.);
        }
        if progress < 0.6 {
            mesh.ball(v(0., 0.14, 0.), v(0.69, 0.14, 0.18), self.color, 0.);
            for sign in [-1., 1.] {
                mesh.ball(
                    v(0.37 * sign, 0.14, 0.),
                    v(0.046, 0.135, 0.17),
                    0x263346,
                    0.,
                );
            }
        }
        // The poles lift before the fly is stretched and guy lines secured.
        if progress >= 0.2 {
            let height = size.y * (0.14 + 0.86 * smoothstep(0.2, 0.72, progress));
            if self.tarp {
                self.ridge(&mut mesh, height);
            } else {
                self.arcs(&mut mesh, height);
            }
        }
        if progress >= 0.8 {
            for sign in [-1., 1.] {
                let peg = v(sign * (size.x + 0.43), 0.025, size.z * 0.88);
                let guy = if self.tarp {
                    v(sign * size.x, 0.23, size.z * 0.9)
                } else {
                    size * v(sign * 0.59, 0.57, 0.57)
                };
                mesh.rod(guy, peg, 0.012, 0xffcf61);
                mesh.rod(peg - Vec3::Y * 0.08, peg + Vec3::Y * 0.1, 0.022, 0x293244);
            }
        }
        if self.preview.is_some() {
            // Chevron on the entrance side points into the shelter.
            let tip = v(0., 0.09, size.z + 0.10);
            for sign in [-1., 1.] {
                mesh.rod(tip, tip + v(0.31 * sign, 0., 0.32), 0.042, 0xffffff);
            }
        } else if progress >= 1. {
            self.bedding(&mut mesh, loft, unroll);
            if let Some((at, scale)) = self.lantern() {
                let y = Vec3::Y * scale;
                mesh.ball(at - y * 0.145, v(0.13, 0.012, 0.13) * scale, 0, 2.);
                mesh.ball(at, Vec3::splat(scale), 0xe57927, super::LANTERN);
                mesh.ball(at, v(0.096, 0.144, 0.096) * scale, 0xffe6ac, 7.);
            }
            if self.kit.cooking {
                let at = self.axes.transpose() * (self.stove - self.base);
                Self::burner(&mut mesh, at);
                if coffee {
                    super::Coffee::draw(&mut mesh, at);
                } else {
                    Self::pan(&mut mesh, at);
                }
            }
        }
        // Build in shelter space, then align every piece with the same slope.
        for p in &mut mesh.0[start..] {
            let transform = |a: [f32; 4], offset: Vec3| {
                (offset + self.axes * Vec3::from_slice(&a))
                    .extend(a[3])
                    .to_array()
            };
            if let Some(allowed) = self.preview {
                // Preview materials in fauna.wgsl: dome, tarp and frame.
                p.origin[3] = if p.origin[3] == 4.25 {
                    11.
                } else if p.origin[3] == 6.25 {
                    9.
                } else {
                    10.
                };
                let tint = if allowed {
                    [0.21, 0.98, 0.69]
                } else {
                    [1., 0.31, 0.27]
                };
                [p.x[3], p.y[3], p.z[3]] = tint;
            }
            p.origin = transform(p.origin, self.base);
            p.x = transform(p.x, Vec3::ZERO);
            p.y = transform(p.y, Vec3::ZERO);
            p.z = transform(p.z, Vec3::ZERO);
        }
    }

    fn lantern(self) -> Option<(Vec3, f32)> {
        let scale = match self.kit.lantern? {
            "lanterne-poche" => 0.74,
            _ => 1.,
        };
        // Keep the lens clear of the walker in the portrait drone view and
        // away from the stove on the other side of the entrance.
        Some((v(0.04, 0.16 * scale, self.size.z + 0.40), scale))
    }

    /// Steady light, independent of the animated fire outside.
    pub fn light(self) -> [f32; 4] {
        let Some((at, scale)) = self.lantern() else {
            return [0.; 4];
        };
        (self.base + self.axes * at)
            .extend(-1.35 * scale)
            .to_array()
    }

    pub(super) fn burner(mesh: &mut Mesh, base: Vec3) {
        let at = |h| base + Vec3::Y * h;
        mesh.ball(at(0.012), v(0.18, 0.012, 0.18), 0, 2.);
        mesh.ball(base, Vec3::ONE, 0xeb581c, super::BURNER);
    }

    fn pan(mesh: &mut Mesh, base: Vec3) {
        let at = |h| base + Vec3::Y * h;
        mesh.ball(at(0.216), v(0.082, 0.018, 0.082), 0x48ceff, 0.);
        mesh.ball(base, Vec3::ONE, 0xb85b33, super::PAN);
    }

    fn arcs(self, mesh: &mut Mesh, height: f32) {
        let radii = v(self.size.x, height, self.size.z);
        if self.kit.progress >= 0.6 {
            if self.preview.is_none() {
                mesh.ball(v(0., 0.018, 0.), v(radii.x, 0.023, radii.z), 0x36333b, 0.);
            }
            mesh.shape(Vec3::ZERO, Mat3::from_diagonal(radii), self.color, 4.25);
        }
        for sign in [-1., 1.] {
            let point = |i| {
                let (s, c) = (i as f32 * std::f32::consts::PI / 10.).sin_cos();
                radii * v(c * sign * 0.74, s, c * 0.68) * 1.02
            };
            for i in 0..10 {
                mesh.rod(point(i), point(i + 1), 0.022, 0x303947);
            }
        }
    }

    fn ridge(self, mesh: &mut Mesh, height: f32) {
        let x = self.size.x;
        let z = self.size.z;
        let top = Vec3::Y * height;
        mesh.rod(top - Vec3::Z * z, top + Vec3::Z * z, 0.025, 0xe6b956);
        for sign in [-1., 1.] {
            let foot = Vec3::Z * (sign * z * 0.94);
            mesh.rod(foot, foot + top, 0.026, 0x303947);
            if self.kit.progress >= 0.6 {
                let edge = v(x * sign, 0.23, 0.);
                let across = (edge - top) * sign;
                let normal = Vec3::Z.cross(across).normalize();
                mesh.shape(
                    (top + edge) * 0.5,
                    Mat3::from_cols(across * 0.5, normal * 0.018, Vec3::Z * z),
                    self.color,
                    6.25,
                );
                mesh.rod(edge - Vec3::Z * z, edge + Vec3::Z * z, 0.02, 0x263644);
            }
        }
    }

    fn bedding(self, mesh: &mut Mesh, fullness: f32, unroll: f32) {
        if unroll <= 0. {
            return;
        }
        let mut y = 0.045;
        if let Some(pad) = self.kit.pad {
            let (thickness, tint) = if pad == "matelas-isolant" {
                (0.09, 0xe4ae42)
            } else {
                (0.04, 0x53bbaa)
            };
            let reach = smoothstep(0., 0.54, unroll);
            if reach < 1. {
                let r = 0.11 * (1. - reach).sqrt();
                mesh.ball(
                    v(0., y + thickness + r, 1.08 - 2.16 * reach),
                    v(0.38, r, r),
                    tint,
                    0.,
                );
            }
            mesh.shape(
                v(0., y + thickness * 0.5, 1.08 * (1. - reach)),
                Mat3::from_diagonal(v(0.38, thickness * 0.5, 1.08 * reach.max(0.001))),
                tint,
                6.,
            );
            y += thickness;
        }
        if let Some(duvet) = self.kit.duvet {
            let tint = if duvet == "duvet-montagne" {
                0x218fa2
            } else {
                0xe57743
            };
            let start = if self.kit.pad.is_some() { 0.48 } else { 0. };
            if unroll <= start {
                return;
            }
            let reach = smoothstep(start, 1., unroll);
            let loft = 0.09 + 0.10 * fullness;
            if reach < 1. {
                let r = 0.16 * (1. - reach).sqrt();
                mesh.ball(
                    v(0., y + r + loft, 0.82 - reach * 1.52),
                    v(0.34, r, r),
                    tint,
                    0.,
                );
            }
            for i in 0..8 {
                let t = i as f32 / 7.;
                if t > reach {
                    break;
                }
                mesh.ball(
                    v(0., y + loft, 0.81 - t * 1.52),
                    v(0.23 + t * 0.12, loft, 0.21),
                    tint,
                    0.,
                );
            }
            y += loft;
        } else if self.sleeping {
            for sign in [-1., 1.] {
                mesh.rod(
                    v(0.12 * sign, y + 0.1, 0.86),
                    v(0.11 * sign, y + 0.1, -0.06),
                    0.104,
                    0x273652,
                );
            }
            mesh.ball(v(0., y + 0.14, -0.33), v(0.29, 0.15, 0.5), 0x455b70, 0.);
            y += 0.12;
        }
        if self.sleeping {
            mesh.ball(v(0., y, -0.87), v(0.14, 0.13, 0.16), 0x372f30, 0.);
        }
    }
}
