//! The complete wing is part of the local outfit. The two unused pole
//! joints move the wing and the harness without another mesh upload.
use super::*;

#[derive(Clone, Copy, PartialEq, Eq, Default, Debug)]
pub(crate) enum WingView {
    #[default]
    Folded,
    External,
    Pilot,
}

const ORANGE: Color = [1., 0.145, 0.016, 0.];
const PETROL: Color = [0.008, 0.092, 0.148, 0.];
const LINEN: Color = [1., 0.91, 0.69, 0.];
const RISER: Vec3 = Vec3::new(0., 1.8, 0.15);
const HALF_SPAN: f32 = 5.3;

// Span station (-1..1), chord station (0 = leading edge), profile height
// in fractions of the local chord. The tips are swept back and down.
fn canopy(u: f32, t: f32, h: f32) -> Vec3 {
    let a = u * u;
    let chord = 2.82 * (1. - 0.94 * a).sqrt();
    Vec3::new(
        u * HALF_SPAN,
        8.25 - 1.51 * a - 0.79 * a * a + chord * (h + 0.045 * t),
        0.15 - 0.88 * a + chord * (0.50 - t),
    )
}

impl Wardrobe {
    pub(super) fn paraglider(&self, mesh: &mut GlbMesh, view: WingView) {
        let v = Vec3::new;
        let mut kit = Kit {
            mesh,
            joint: self.head,
        };
        kit.pad(v(0., 1.721, -0.02), v(0.137, 0.106, 0.157), ORANGE);
        kit.pad(v(0., 1.691, -0.02), v(0.14, 0.061, 0.16), INK);
        kit.joint = RIGHT as u8;
        kit.pad(v(0., 0.9, -0.02), v(0.24, 0.12, 0.24), PETROL);
        kit.pad(v(0., 1.04, -0.16), v(0.217, 0.25, 0.11), INK);
        // The first-person camera still sees the wing when looking up.
        // Leave the original vertex indices intact for the runner shader.
        if view == WingView::Pilot {
            kit.mesh.indices.clear();
        }
        for side in [-1., 1.] {
            let buckle = v(side * 0.21, 1.19, 0.074);
            let riser = RISER + Vec3::X * side * 0.31;
            kit.rod(v(side * 0.16, 0.88, 0.1), buckle, 0.024, PETROL);
            kit.rod(v(side * 0.17, 0.96, -0.2), buckle, 0.024, INK);
            kit.rod(buckle, riser, 0.018, INK);
            kit.rod(buckle, buckle.lerp(riser, 0.12), 0.022, YELLOW);
        }

        kit.joint = LEFT as u8;
        // A rounded leading edge, a dark cell opening and a tapered tail.
        const PROFILE: [(f32, f32, Color); 22] = [
            (0., 0., ORANGE),
            (0.025, 0.056, YELLOW),
            (0.12, 0.096, YELLOW),
            (0.32, 0.11, ORANGE),
            (0.59, 0.073, ORANGE),
            (0.60, 0.071, LINEN),
            (0.69, 0.061, LINEN),
            (0.70, 0.060, ORANGE),
            (0.83, 0.041, ORANGE),
            (0.97, 0.008, ORANGE),
            (1., 0., PETROL),
            (0.97, -0.002, ORANGE),
            (0.83, -0.006, ORANGE),
            (0.70, -0.011, ORANGE),
            (0.69, -0.012, LINEN),
            (0.60, -0.016, LINEN),
            (0.59, -0.017, ORANGE),
            (0.32, -0.032, ORANGE),
            (0.12, -0.039, ORANGE),
            (0.04, -0.028, PETROL),
            (0.03, -0.024, INK),
            (0.01, -0.008, INK),
        ];
        let count = PROFILE.len() as u32;
        // Four intervals per cell. Recess each seam and sweep the linen
        // strip towards the leading edge on both surfaces.
        for i in -72_i32..=72 {
            let u = i as f32 / 72.;
            let bulge = (i as f32 * std::f32::consts::FRAC_PI_4).sin().abs();
            let start = kit.mesh.positions.len() as u32;
            for (j, (t, h, mut color)) in PROFILE.into_iter().enumerate() {
                let t = if (0.59..=0.83).contains(&t) {
                    t - 0.22 * u * u
                } else {
                    t
                };
                let top = if j <= 10 { 1. } else { -1. };
                let height = h + top * 0.039 * (t * (1. - t)).sqrt() * bulge;
                let normal = Vec3::new(
                    top * (0.57 * u + 0.6 * u.powi(3)),
                    top,
                    if j == 0 { 4. } else { (0.29 - t) * 0.58 },
                )
                .normalize();
                color = match i.abs() {
                    64.. => PETROL,
                    60.. => LINEN,
                    _ => color,
                };
                for channel in &mut color[..3] {
                    *channel *= 0.79 + 0.21 * bulge;
                }
                kit.vertex(canopy(u, t, height), normal, color);
            }
            if i > -72 {
                kit.stitch(start - count, count);
            }
            if i.abs() == 72 {
                for j in 1..count - 1 {
                    kit.mesh.indices.extend([start, start + j, start + j + 1]);
                }
            }
        }

        // Two chordwise rows of cascaded suspension lines on each side.
        for side in [-1., 1.] {
            let riser = RISER + Vec3::X * side * 0.31;
            for (t, h, color) in [(0.12, -0.039, TEAL), (0.70, -0.011, INK)] {
                for group in 0..3 {
                    let u = (group as f32 + 0.5) / 3.;
                    let fork = riser.lerp(canopy(side * u, t, h), 0.56);
                    kit.rod(riser, fork, 0.015, color);
                    for i in [-1., 0., 1.] {
                        let end = side * (u + i / 9.);
                        let chord = if t > 0.5 { t - 0.22 * end * end } else { t };
                        kit.rod(fork, canopy(end, chord, h), 0.011, color);
                    }
                }
            }
        }
    }

    /// The risers stay anchored above the shoulders during inflation.
    pub fn raise_wing(joints: &mut [[f32; 16]; JOINTS], inflation: f32, slope: f32) {
        let lift = inflation.clamp(0., 1.);
        let pitch = (1. - lift) * (slope.clamp(0., 0.85) - 1.72);
        joints[LEFT] = (Mat4::from_translation(RISER)
            * Mat4::from_rotation_x(pitch)
            * Mat4::from_scale(Vec3::new(1., 1., 0.15 + 0.85 * lift))
            * Mat4::from_translation(-RISER))
        .to_cols_array();
        joints[RIGHT] = Mat4::IDENTITY.to_cols_array();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use pyren3d_terrain::trail_mode::glb::parse_glb;

    #[test]
    fn canopy_rises_behind_the_pilot_without_remeshing() {
        let glb = parse_glb(include_bytes!("../../assets/runner.glb")).unwrap();
        let rig = Rig::from_glb(&glb).unwrap();
        let mut wardrobe = Wardrobe::new(&rig, &glb.meshes[0]).unwrap();
        let mut joints = [Mat4::IDENTITY.to_cols_array(); JOINTS];
        let mut look = Outfit {
            adventure: Some(Default::default()),
            paraglider: WingView::External,
            ..Default::default()
        };
        let mesh = wardrobe.update(look, &mut joints, |_, _| 0.).unwrap();
        assert!(mesh
            .indices
            .iter()
            .all(|i| (*i as usize) < mesh.positions.len()));
        assert!(mesh
            .positions
            .iter()
            .chain(&mesh.normals)
            .flatten()
            .all(|v| v.is_finite()));
        let mut previous = 0.;
        let mut span = 0_f32;
        for lift in [0., 0.25, 0.5, 0.75, 1.] {
            assert!(wardrobe.update(look, &mut joints, |_, _| 0.).is_none());
            Wardrobe::raise_wing(&mut joints, lift, 0.32);
            let transform = Mat4::from_cols_array(&joints[LEFT]);
            assert!(transform.transform_point3(RISER).abs_diff_eq(RISER, 1e-5));
            let mut height = 0_f32;
            for (p, j) in mesh.positions.iter().zip(&mesh.joints) {
                if j[0] as usize != LEFT {
                    continue;
                }
                let v = transform.transform_point3(Vec3::from_array(*p));
                if lift == 0. {
                    assert!(v.z < 0.25 && v.y > -v.z * 0.32);
                }
                height = height.max(v.y);
                span = span.max(v.x.abs());
            }
            assert!(height > previous);
            previous = height;
        }
        assert!(previous > 8. && span > 5.);
        look.paraglider = WingView::Pilot;
        let eyes = wardrobe.update(look, &mut joints, |_, _| 0.).unwrap();
        assert!(eyes
            .indices
            .iter()
            .all(|i| (eyes.joints[*i as usize][0] as usize) >= LEFT));
        look.paraglider = WingView::Folded;
        let landed = wardrobe.update(look, &mut joints, |_, _| 0.).unwrap();
        assert!(landed.joints.iter().all(|j| (j[0] as usize) < LEFT));
    }

    #[test]
    fn legs_tuck_and_only_the_inside_brake_drops_in_a_turn() {
        let glb = parse_glb(include_bytes!("../../assets/runner.glb")).unwrap();
        let rig = Rig::from_glb(&glb).unwrap();
        let mut pilot = rig.sample(0, 0.);
        let feet = rig.ankles(&pilot);
        rig.paraglide(&mut pilot, 1., 1., 0.);
        for (start, end) in feet.into_iter().zip(rig.ankles(&pilot)) {
            assert!(end.z > start.z + 0.35 && end.y > start.y + 0.22);
        }
        assert!(rig.palm(&pilot, 0).unwrap().y > rig.palm(&pilot, 1).unwrap().y + 0.22);
    }
}
