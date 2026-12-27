//! Static menu portraits use the walking rig once per look, not once per
//! rotation. Hut animations keep their own hand and boot contacts.
use super::*;
use pyren3d_terrain::vegetation::smoothstep;

impl Outfit {
    /// Try a reference without buying, equipping or ticking the real inventory.
    pub(crate) fn fitting(mut self, id: &str, slot: &str) -> Option<Self> {
        let (id, kind, capacity) = Pack::public_model(id)?;
        let mut a = self.adventure?;
        let mut hands = [None; 2];
        match (slot, kind) {
            ("worn", "binoculars") => {
                a.zoom = Pack::binocular_zoom(id)?;
                self.adventure = Some(a);
                return Some(self);
            }
            ("worn", "jacket" | "middle" | "top") => {
                // Expose the layer under inspection, even under a worn jacket.
                let catalog = pyren3d_terrain::catalogue::bundled();
                let layer = catalog.get(id)?.to_couche(&catalog.revision)?;
                self.top = Some(layer.type_couche);
                self.waterproof = layer.impermeable;
            }
            ("hand", _) if a.hands.iter().any(|h| h.id == id) => return Some(self),
            ("hand", _) => {
                let both = matches!(kind, "rope" | "poles");
                if both || a.hands.iter().any(|h| h.kind == "rope") {
                    a.hands = Default::default();
                    a.axe = "";
                    self.axe = Place::Absent;
                }
                if both {
                    hands = [Some(id); 2];
                } else {
                    let preferred = usize::from(kind == "axe");
                    let i = a
                        .hands
                        .iter()
                        .position(|h| h.kind == kind)
                        .unwrap_or_else(|| {
                            if a.hands[preferred].id.is_empty()
                                || !a.hands[1 - preferred].id.is_empty()
                            {
                                preferred
                            } else {
                                1 - preferred
                            }
                        });
                    if a.hands[i].kind == "axe" {
                        a.axe = "";
                        self.axe = Place::Absent;
                    }
                    hands[i] = Some(id);
                }
                self.poles = Place::Absent;
                a.poles = "";
            }
            ("pocket" | "flaskright", "bottle") if a.bag.id.is_empty() => return None,
            _ => {}
        }
        if !self.attach_visible(&mut a, Article { id, kind, capacity }, slot, hands) {
            return None;
        }
        self.adventure = Some(a);
        Some(self)
    }
}

pub(crate) struct Preview {
    pub positions: Vec<[f32; 3]>,
    pub indices: Vec<u32>,
    pub colors: Vec<u32>,
}

fn srgb(c: f32) -> u32 {
    let c = c.clamp(0., 1.);
    let s = if c <= 0.0031308 {
        c * 12.92
    } else {
        1.055 * c.powf(1. / 2.4) - 0.055
    };
    (s * 255.).round() as u32
}

impl Outfit {
    // Resolve the runner.wgsl scalp mask before deformation. A negative alpha is
    // the hair swatch, including the forehead vertices below the hairline.
    pub(crate) fn preview_color(&self, [mut r, mut g, mut b, mask]: Color, p: Vec3) -> u32 {
        if mask == -1. {
            let p = if self.diorama && !self.realistic {
                portrait::ORIGIN + (p - portrait::ORIGIN) / portrait::SCALE
            } else {
                p
            };
            let hairline = 1.695 + 0.063 * smoothstep(0.052, 0.115, p.z)
                - 0.046 * (1. - smoothstep(-0.09, 0.005, p.z))
                + 0.006 * smoothstep(0.006, 0.052, p.x.abs());
            if p.y < hairline && !(p.y >= 1.656 && (p.z - 0.037).abs() <= 0.011) {
                [r, g, b, _] = self.complexion();
            }
        }
        (srgb(r) << 16) | (srgb(g) << 8) | srgb(b)
    }
}

impl Wardrobe {
    pub(crate) fn preview(
        &mut self,
        rig: &Rig,
        mut look: Outfit,
        head: Option<bool>,
    ) -> Option<Preview> {
        let mut joints = if let Some(asleep) = head {
            // The room supplies the moving neck frame. Keep the head in bind
            // space and omit any gear already resting on the entrance bench.
            let mut style = look.adventure?.style;
            if asleep {
                style[6] = 0;
            }
            look = Outfit {
                adventure: Some(Appearance {
                    style,
                    ..Default::default()
                }),
                female: style[0] != 0,
                ..Default::default()
            };
            [Mat4::IDENTITY.to_cols_array(); JOINTS]
        } else {
            actor::skin(rig, &rig.sample(0, 0.))
        };
        // A separate slot cannot steal or invalidate the trail's last mesh.
        let mesh = self.for_slot(&mut Outfit::default(), look, &mut joints)?;
        if head == Some(true) {
            self.face(look, &mut joints, Expression::asleep());
        }
        let matrices = joints.map(|m| Mat4::from_cols_array(&m));
        let mut remap = vec![u32::MAX; mesh.positions.len()];
        let mut out = Preview {
            positions: vec![],
            indices: vec![],
            colors: vec![],
        };
        for face in mesh.indices.chunks_exact(3) {
            if head.is_some()
                && !face.iter().any(|&i| {
                    let j = mesh.joints[i as usize][0];
                    j == self.head || (portrait::EYES..=portrait::TAIL).contains(&j)
                })
            {
                continue;
            }
            for &i in face {
                let i = i as usize;
                if remap[i] == u32::MAX {
                    let p = Vec3::from_array(mesh.positions[i]);
                    let q = deformed(&mesh, i, &matrices);
                    remap[i] = out.positions.len() as u32;
                    out.positions.push(q.to_array());
                    out.colors.push(look.preview_color(mesh.colors[i], p));
                }
                out.indices.push(remap[i]);
            }
        }
        Some(out)
    }
}

pub(super) fn deformed(mesh: &GlbMesh, i: usize, matrices: &[Mat4; JOINTS]) -> Vec3 {
    let p = Vec3::from_array(mesh.positions[i]);
    let mut q = Vec3::ZERO;
    for (&j, &weight) in mesh.joints[i].iter().zip(&mesh.weights[i]) {
        if weight > 0. {
            q += matrices[j as usize].transform_point3(p) * weight;
        }
    }
    q
}

/// A posed copy of the real pilot for lighting in Blender. Export only
/// the body and clothes. The editable flight kit already lives there.
#[test]
fn export_blender_pilot() {
    use pyren3d_terrain::{
        hex_to_linear_rgba,
        trail_mode::{glb::parse_glb, spec::TEE_FREE_RUN},
    };
    let glb = parse_glb(include_bytes!("../../../assets/runner.glb")).unwrap();
    let rig = Rig::from_glb(&glb).unwrap();
    let mut wardrobe = Wardrobe::new(&rig, &glb.meshes[0]).unwrap();
    let mut pose = rig.sample(0, 0.);
    rig.paraglide(&mut pose, 1., 0., 0.);
    let mut joints = actor::skin(&rig, &pose);
    let mut look = Outfit {
        realistic: true,
        paraglider: WingView::External,
        ..Default::default()
    };
    look.free_hands();
    let mesh = wardrobe.update(look, &mut joints, |_, _| 0.).unwrap();
    let n = mesh
        .colors
        .iter()
        .position(|c| c[3] == paraglider::EQUIPMENT)
        .unwrap();
    let matrices = joints.map(|m| Mat4::from_cols_array(&m));
    let positions: Vec<_> = (0..n)
        .map(|i| deformed(&mesh, i, &matrices).to_array())
        .collect();
    let faces: Vec<_> = mesh
        .indices
        .chunks_exact(3)
        .filter(|face| face.iter().all(|i| (*i as usize) < n))
        .collect();
    assert!(n >= wardrobe.body_vertices() && !faces.is_empty());
    assert!(positions.iter().flatten().all(|v| v.is_finite()));
    if let Some(path) = std::env::var_os("PYREN3D_PILOT_JSON") {
        let data = serde_json::json!({
            "positions":positions, "faces":faces, "colors":&mesh.colors[..n],
            "bind":&mesh.positions[..n], "body_vertices":wardrobe.body_vertices(),
            "head":joints[wardrobe.head as usize], "garment":look.garment(),
            "tee":hex_to_linear_rgba(TEE_FREE_RUN, 1.)
        });
        std::fs::write(path, data.to_string()).unwrap();
    }
}
