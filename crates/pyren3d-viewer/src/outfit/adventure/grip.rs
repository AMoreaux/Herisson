//! The runner has a single bone per hand. Wrap the fingers in bind space
//! once on an equipment change, then let the wrist carry the whole grip.
use super::*;
use pyren3d_terrain::vegetation::smoothstep;

fn grip_shape(look: &Outfit, i: usize) -> Option<(Vec3, f32)> {
    let anchor = Rig::grip_anchor(i == 0);
    let using = look.handling.map_or("", |d| {
        if i == d.hand || d.item.kind == "binoculars" {
            d.item.kind
        } else {
            d.second.kind
        }
    });
    let kind = if !matches!(using, "" | "hose") {
        using
    } else if let Some(a) = look.adventure {
        if !a.poles.is_empty() {
            // The extended pole has its own grip centre in Wardrobe::update.
            return Some((Vec3::new(anchor.x.signum() * 0.835, 1.399, -0.062), 0.021));
        }
        if i == 1 && !a.axe.is_empty() && a.hands[0].kind != "axe" {
            "axe"
        } else {
            a.hands[i].kind
        }
    } else if look.poles == Place::On || (look.axe == Place::On && i == 1) {
        "shaft"
    } else {
        ""
    };
    let radius = match kind {
        "" => return None,
        "bottle" | "trail-flask" => 0.040,
        "cup" => 0.047,
        "gps" | "binoculars" => 0.029,
        "food" | "tablet" | "battery" | "care" => 0.015,
        _ => 0.021,
    };
    Some((anchor, radius))
}

impl Wardrobe {
    pub(in crate::outfit) fn grip(&self, mesh: &mut GlbMesh, look: Outfit) {
        let grips = [0, 1].map(|i| grip_shape(&look, i));
        if grips == [None; 2] {
            return;
        }
        for (p, n) in mesh.positions.iter_mut().zip(&mut mesh.normals) {
            let x = p[0].abs();
            if x <= 0.755 {
                continue;
            }
            let Some((anchor, radius)) = grips[usize::from(p[0] < 0.)] else {
                continue;
            };
            let side = p[0].signum();
            let arc = (x - anchor.x.abs()).max(0.);
            let reach = smoothstep(0.755, anchor.x.abs(), x);
            // The thumb branches off towards +Z. Oppose it to the four
            // fingers rather than folding all five around the same edge.
            let thumb = smoothstep(-0.027, -0.009, p[2]) * (1. - smoothstep(1.405, 1.419, p[1]));
            let bend = reach * (1. - thumb);
            let angle = arc / (radius + 0.013).max(0.043);
            let (sin, cos) = angle.sin_cos();
            let r = radius + 0.013 + (p[1] - 1.434).max(-0.014);
            p[0] += side * (bend * (r * sin - arc) - reach * thumb * radius);
            p[1] += bend * (anchor.y + r * cos - p[1]);
            p[1] += thumb * smoothstep(0.805, 0.853, x) * (anchor.y - 1.376 - radius);
            // Keep the web between thumb and index outside the cylinder.
            let radial = Vec3::new(p[0] - anchor.x, p[1] - anchor.y, 0.);
            if radial.length_squared() < radius * radius {
                let surface = anchor + radial.normalize_or_zero() * radius;
                p[0] = surface.x;
                p[1] = surface.y;
            }
            *n = (Quat::from_rotation_z(-side * angle * bend) * Vec3::from_array(*n)).to_array();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use pyren3d_terrain::trail_mode::glb::parse_glb;

    #[test]
    fn fingers_follow_the_flask_and_tablet_independently_on_both_sides() {
        let glb = parse_glb(include_bytes!("../../../assets/runner.glb")).unwrap();
        let rig = Rig::from_glb(&glb).unwrap();
        let model = Wardrobe::new(&rig, &glb.meshes[0]).unwrap();
        for hand in [0, 1] {
            for (kind, second, radii) in [
                ("hose", "", [0., 0.]),
                ("trail-flask", "", [0.040, 0.]),
                ("tablet", "bottle", [0.015, 0.040]),
            ] {
                let mut look = Outfit::trail_vest();
                look.handling = Some(storage::Details {
                    item: Article {
                        kind,
                        ..Default::default()
                    },
                    second: Article {
                        kind: second,
                        ..Default::default()
                    },
                    hand,
                    opening: "",
                });
                let mut mesh = model.original.clone();
                model.grip(&mut mesh, look);
                let mut fingertips = [0; 2];
                for (i, &[x, ..]) in model.original.positions.iter().enumerate() {
                    let other = usize::from((x < 0.) != (hand == 1));
                    let radius = radii[other];
                    if x.abs() <= 0.755 || radius == 0. {
                        assert_eq!(mesh.positions[i], model.original.positions[i]);
                        assert_eq!(mesh.normals[i], model.original.normals[i]);
                    } else {
                        let anchor = Rig::grip_anchor(x > 0.);
                        let delta = Vec3::from_array(mesh.positions[i]) - anchor;
                        let r = delta.truncate().length();
                        assert!(r >= radius - 1e-5);
                        assert!(Vec3::from_array(mesh.normals[i]).is_finite());
                        if x.abs() > 0.925 {
                            assert!(r <= radius + 0.026 && delta.y < 0.);
                            fingertips[other] += 1;
                        }
                    }
                }
                assert_eq!(fingertips.map(|count| count > 0), radii.map(|r| r > 0.));
            }
        }
    }
}
