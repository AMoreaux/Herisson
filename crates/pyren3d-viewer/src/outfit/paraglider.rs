//! The complete wing is part of the local outfit. The two unused pole
//! joints move the wing and the harness without another mesh upload.
use super::*;

#[derive(Clone, Copy, PartialEq, Eq, Default, Debug)]
pub(crate) enum WingView {
    #[default]
    Folded,
    External,
    Pilot,
    Reserve,
    ReservePilot,
}

const RISER: Vec3 = Vec3::new(0., 1.8, 0.15);
const GLIDER: &[u8] = include_bytes!("../blender/paraglider.mesh");
// Two interior points give slack lines a bow. The reserve stays taut.
const LINE_STEPS: u8 = 3;
pub(super) const EQUIPMENT: f32 = -2.25;

// Unlike the small flat-shaded props, each skin needs shared smooth normals
// and per-vertex shading at the seams. Decode only on an outfit change.
fn point(bytes: &[u8]) -> Vec3 {
    Vec3::from([0, 2, 4].map(|i| i16::from_le_bytes([bytes[i], bytes[i + 1]]) as f32 * 0.001))
}

fn tint(rgb: &[u8], mask: f32) -> Color {
    let [r, g, b] = [0, 1, 2].map(|i| (f32::from(rgb[i]) / 255.).powi(2));
    [r, g, b, mask]
}

fn count(data: &mut &[u8]) -> usize {
    let (n, tail) = data.split_at(2);
    *data = tail;
    u16::from_le_bytes([n[0], n[1]]) as usize
}

// Invert section() in tools/paraglider.py once on upload. The two skins
// are offset along the rib normal, so x alone would shear the outer cells.
pub(crate) fn wing_station([x, y, z]: [f32; 3]) -> f32 {
    let radius = 5.25 / 1.13_f32.sin();
    let mut u = (x.clamp(-5.25, 5.25) / radius).asin() / 1.13;
    for _ in 0..3 {
        let a = u * u;
        let (s, c) = (1.13 * u).sin_cos();
        let dx = radius * 1.13 * c;
        let dy = -u * (3.48 + 4.26 * a * a);
        let chord = 2.95 * (1. - 0.963 * a).sqrt();
        let height =
            8.67 - 1.74 * a - 0.71 * a.powi(3) + 0.048 * (0.095 - 0.90 * a + chord * 0.45 - z);
        u = (u + ((x - radius * s) * dx + (y - height) * dy) / (dx * dx + dy * dy)).clamp(-1., 1.);
    }
    // Five mesh intervals per cell, rounded to undo millimetre quantization.
    (u * 110.).round() / 110.
}

/// The skins in Blender share a span station and a fore/aft coordinate.
/// Pair the actual baked points, including billow and duplicated seam vertices.
/// At the lip and trailing edge a lone point has no cavity to shine through.
pub(crate) fn wing_sections(points: &[[f32; 3]]) -> Vec<[f32; 3]> {
    let mut skins = std::collections::HashMap::with_capacity(points.len() / 2);
    let key = |u: f32, z: f32| ((u * 110.).round() as i16, (z * 1000.).round() as i16);
    let mut sections = Vec::with_capacity(points.len());
    for &p in points {
        let [_, y, z] = p;
        let u = wing_station(p);
        let (low, high) = skins.entry(key(u, z)).or_insert((p, p));
        if y < low[1] {
            *low = p;
        }
        if y > high[1] {
            *high = p;
        }
        sections.push([u, 0., 0.]);
    }
    for (&[x, y, z], [u, dx, dy]) in points.iter().zip(&mut sections) {
        let (low, high) = skins[&key(*u, z)];
        let other = if y == low[1] { high } else { low };
        *dx = other[0] - x;
        *dy = other[1] - y;
    }
    sections
}

impl Kit<'_> {
    fn panel(&mut self, data: &mut &[u8], joint: usize, mask: f32, visible: bool) {
        let vertices = count(data);
        let faces = count(data);
        let (points, tail) = data.split_at(vertices * 15);
        let (triangles, tail) = tail.split_at(faces * 6);
        *data = tail;
        if !visible {
            return;
        }
        let base = self.mesh.positions.len() as u32;
        self.joint = joint as u8;
        for v in points.chunks_exact(15) {
            let normal = Vec3::from([6, 7, 8].map(|i| v[i] as i8 as f32 / 127.));
            self.vertex(point(v), normal.normalize(), tint(&v[9..12], mask));
            // Rigid piece. The unused joint indices carry Blender roughness,
            // metallic and diffuse transmission in six bits each.
            self.mesh.joints.last_mut().unwrap()[1..].copy_from_slice(&v[12..15]);
        }
        self.mesh.indices.extend(
            triangles
                .chunks_exact(2)
                .map(|pair| base + u16::from_le_bytes([pair[0], pair[1]]) as u32),
        );
    }

    fn suspensions(&mut self, data: &mut &[u8], visible: bool, steps: u8) {
        let segments = count(data);
        let (lines, tail) = data.split_at(15 * segments);
        *data = tail;
        if !visible {
            return;
        }
        self.joint = LEFT as u8;
        for line in lines.chunks_exact(15) {
            let a = point(line);
            let b = point(&line[6..]);
            // Each ribbon retains the original attachment pair. The spare
            // joint slots identify its end and interval on the curved line.
            for step in 0..steps {
                let i = self.mesh.positions.len() as u32;
                for (end, p) in [(0, a), (1, b)] {
                    for edge in [-5., -6.] {
                        self.vertex(p, b - a, tint(&line[12..], edge));
                        self.mesh.joints.last_mut().unwrap()[1..]
                            .copy_from_slice(&[end, step, steps]);
                    }
                }
                self.mesh
                    .indices
                    .extend([i, i + 1, i + 2, i + 2, i + 1, i + 3]);
            }
        }
    }
}

impl Wardrobe {
    pub(super) fn paraglider(&self, mesh: &mut GlbMesh, view: WingView) {
        let external = matches!(view, WingView::External | WingView::Reserve);
        let reserve = matches!(view, WingView::Reserve | WingView::ReservePilot);
        if !external {
            // Keep the vertex offsets that the skin shader uses for the body.
            mesh.indices.clear();
        }
        let mut kit = Kit {
            mesh,
            joint: self.head,
        };
        let mut data = GLIDER;
        // Collection order and material masks match tools/paraglider.py.
        kit.panel(&mut data, self.head as usize, EQUIPMENT, external);
        kit.panel(&mut data, RIGHT, EQUIPMENT, external);
        kit.panel(&mut data, RIGHT, EQUIPMENT, true);
        kit.panel(&mut data, LEFT, -3., !reserve);
        kit.panel(&mut data, LEFT, -4., reserve);
        kit.suspensions(&mut data, !reserve, LINE_STEPS);
        kit.suspensions(&mut data, reserve, 1);
        debug_assert!(data.is_empty());
    }

    /// Keep the line attachment fixed while one tip loses height. Only
    /// switching to the round reserve changes the mesh.
    pub fn deflect(
        joints: &mut [[f32; 16]; JOINTS],
        collapse: f32,
        stalled: bool,
        reserve: bool,
        inflation: f32,
    ) {
        let shape = if reserve {
            let lift = inflation.clamp(0., 1.);
            let radius = 0.06 + 0.94 * lift;
            Mat4::from_rotation_x(-1.25 * (1. - lift))
                * Mat4::from_scale(Vec3::new(radius, 0.42 + 0.58 * lift, radius))
        } else if stalled {
            Mat4::from_rotation_x(-0.49) * Mat4::from_scale(Vec3::new(0.82, 0.8, 0.61))
        } else if collapse.abs() > 0.001 {
            let loss = collapse.abs().min(1.);
            let mut shape = Mat4::from_scale(Vec3::new(
                1. - 0.45 * loss,
                1. - 0.32 * loss,
                1. - 0.32 * loss,
            ));
            // +X in bind space is the pilot's left. A positive
            // collapse lowers the right tip and turns the glider right.
            shape.x_axis.y = 0.41 * collapse;
            shape.x_axis.z = 0.25 * collapse;
            shape.y_axis.x = 0.25 * collapse;
            shape
        } else {
            return;
        };
        joints[LEFT] = (Mat4::from_translation(RISER) * shape * Mat4::from_translation(-RISER))
            .to_cols_array();
    }

    /// Rotate about the risers using the simulator's inertial lift, without
    /// filtering its timing a second time. Individual ribs peel off the
    /// terrain in the vertex shader. Overshoot is applied by the flight pose.
    pub fn raise_wing(joints: &mut [[f32; 16]; JOINTS], inflation: f32, slope: f32) {
        let lift = inflation.clamp(0., 1.);
        let pitch = (1. - lift) * (slope.clamp(0., 0.85) - 1.75);
        let open = lift * lift * (3. - 2. * lift);
        joints[LEFT] = (Mat4::from_translation(RISER)
            * Mat4::from_rotation_x(pitch)
            * Mat4::from_scale(Vec3::new(1., 1., 0.18 + 0.82 * open))
            * Mat4::from_translation(-RISER))
        .to_cols_array();
        joints[RIGHT] = Mat4::IDENTITY.to_cols_array();
    }

    /// Apply the wing's inertial motion on top of the current elevation.
    /// Positive pitch advances the canopy, positive roll lowers pilot right.
    pub fn swing_wing(joints: &mut [[f32; 16]; JOINTS], pitch: f32, roll: f32) {
        joints[LEFT] = (Mat4::from_translation(RISER)
            * Mat4::from_rotation_z(roll)
            * Mat4::from_rotation_x(pitch)
            * Mat4::from_translation(-RISER)
            * Mat4::from_cols_array(&joints[LEFT]))
        .to_cols_array();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use pyren3d_terrain::trail_mode::glb::parse_glb;

    #[test]
    fn light_crosses_paired_skins_at_the_same_station() {
        use crate::outfit::{wing_sections, wing_station};
        let glb = parse_glb(include_bytes!("../../assets/runner.glb")).unwrap();
        let rig = Rig::from_glb(&glb).unwrap();
        let wardrobe = Wardrobe::new(&rig, &glb.meshes[0]).unwrap();
        let mut mesh = GlbMesh::default();
        wardrobe.paraglider(&mut mesh, WingView::Pilot);
        let sail = mesh
            .positions
            .iter()
            .zip(&mesh.colors)
            .filter_map(|(&p, color)| (color[3] == -3.).then_some(p))
            .collect::<Vec<_>>();
        let sections = wing_sections(&sail);
        let mut stations = std::collections::BTreeSet::new();
        let mut bottom = 0;
        let mut top = 0;
        for (&[x, y, z], &[u, dx, dy]) in sail.iter().zip(&sections) {
            if dy == 0. {
                assert_eq!(dx, 0.);
                continue;
            }
            assert_eq!(u, wing_station([x + dx, y + dy, z]));
            assert!(dx.hypot(dy) < 0.56);
            if dy > 0. {
                bottom += 1;
            } else {
                top += 1;
            }
            stations.insert((u * 110.).round() as i32);
        }
        assert!(bottom > 2000 && top > 2000);
        assert_eq!(stations.len(), 44 * 5 + 1);
    }

    #[test]
    fn wing_swing_pivots_about_the_risers_and_keeps_the_harness_fixed() {
        let mut joints = [Mat4::IDENTITY.to_cols_array(); JOINTS];
        Wardrobe::raise_wing(&mut joints, 0.65, 0.32);
        let before = Mat4::from_cols_array(&joints[LEFT]);
        let centre = RISER + Vec3::Y * 6.;
        let right = centre - Vec3::X * 4.;
        Wardrobe::swing_wing(&mut joints, 0.14, 0.2);
        let after = Mat4::from_cols_array(&joints[LEFT]);
        assert!(after.transform_point3(RISER).abs_diff_eq(RISER, 1e-5));
        assert_eq!(joints[RIGHT], Mat4::IDENTITY.to_cols_array());
        assert!(after.transform_point3(centre).z > before.transform_point3(centre).z);
        assert!(after.transform_point3(right).y < after.transform_point3(centre).y);
        assert!((after.transform_point3(centre).distance(RISER) - 6.).abs() < 1e-5);
        Wardrobe::raise_wing(&mut joints, 1.1, 0.32);
        assert_eq!(joints[LEFT], Mat4::IDENTITY.to_cols_array());
    }

    #[test]
    fn baked_airfoils_have_smooth_normals_and_no_loose_lines() {
        let glb = parse_glb(include_bytes!("../../assets/runner.glb")).unwrap();
        let rig = Rig::from_glb(&glb).unwrap();
        let wardrobe = Wardrobe::new(&rig, &glb.meshes[0]).unwrap();
        for (view, mask, lines_count, steps) in [
            (WingView::External, -3., 154, LINE_STEPS),
            (WingView::Reserve, -4., 18, 1),
        ] {
            let mut mesh = GlbMesh::default();
            wardrobe.paraglider(&mut mesh, view);
            let segments = lines_count * usize::from(steps);
            let surface = mesh.positions.len() - 4 * segments;
            assert!(mesh.positions.len() < 14000);
            assert!(mesh.normals[..surface]
                .iter()
                .all(|n| Vec3::from(*n).is_normalized()));
            let (shell, lines) = mesh.indices.split_at(mesh.indices.len() - 6 * segments);
            // A flat shader input must be independent of triangle winding.
            // Spare joint slots also have to remain safe for CPU skinning.
            let finishes = &mesh.joints[..surface];
            assert!(finishes.iter().any(|j| j[2] > 0));
            assert!(finishes.iter().any(|j| j[3] > 0));
            for triangle in shell.chunks_exact(3) {
                let finish = &finishes[triangle[0] as usize][1..];
                assert!(finish[0] > 0 && finish.iter().all(|&v| v < 64));
                let [a, b, c] = [0, 1, 2].map(|i| {
                    let vertex = triangle[i] as usize;
                    assert!(vertex < surface);
                    assert_eq!(&finishes[vertex][1..], finish);
                    assert_eq!(finish[2] > 0, mesh.colors[vertex][3] == mask);
                    Vec3::from(mesh.positions[vertex])
                });
                assert!((b - a).cross(c - a).length_squared() > 0.);
            }
            // Every line starts at a riser or a fork and ends at another
            // fork or an exact vertex on the canopy, including after baking.
            let cables = &mesh.positions[surface..];
            for (i, ribbon) in lines.chunks_exact(6).enumerate() {
                let first = surface + i * 4;
                assert_eq!(ribbon, [0, 1, 2, 2, 1, 3].map(|o| first as u32 + o));
                let a = mesh.positions[first];
                let b = mesh.positions[first + 2];
                assert_ne!(a, b);
                let step = i % usize::from(steps);
                assert_eq!(a, mesh.positions[first - 4 * step]);
                assert_eq!(b, mesh.positions[first - 4 * step + 2]);
                assert!(Vec3::from(mesh.normals[first])
                    .abs_diff_eq(Vec3::from(b) - Vec3::from(a), 1e-5));
                for j in 0..4 {
                    assert_eq!(
                        mesh.colors[first + j][3],
                        if j % 2 == 0 { -5. } else { -6. }
                    );
                    assert_eq!(
                        mesh.joints[first + j][1..],
                        [(j / 2) as u8, step as u8, steps]
                    );
                }
                assert!(
                    cables.chunks_exact(4).any(|line| line[2] == a)
                        || Vec3::from(a)
                            .abs()
                            .abs_diff_eq(RISER + Vec3::X * 0.31, 1e-5)
                );
                assert!(
                    cables.chunks_exact(4).any(|line| line[0] == b)
                        || mesh.positions[..surface]
                            .iter()
                            .zip(&mesh.colors)
                            .any(|(&p, c)| p == b && c[3] == mask)
                );
            }
        }
    }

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
        // Free flight from the home screen has no expedition outfit.
        look.adventure = None;
        let free = wardrobe.update(look, &mut joints, |_, _| 0.).unwrap();
        assert!(free.positions.iter().any(|point| point[1] > 8.));
        look.adventure = Some(Default::default());
        look.paraglider = WingView::Pilot;
        let eyes = wardrobe.update(look, &mut joints, |_, _| 0.).unwrap();
        assert!(eyes
            .indices
            .iter()
            .all(|i| (LEFT..=RIGHT).contains(&usize::from(eyes.joints[*i as usize][0]))));
        look.paraglider = WingView::Reserve;
        let reserve = wardrobe.update(look, &mut joints, |_, _| 0.).unwrap();
        assert!(reserve.positions.iter().flatten().all(|n| n.is_finite()));
        assert!(reserve
            .indices
            .iter()
            .all(|i| (*i as usize) < reserve.positions.len()));
        let tip = RISER + Vec3::new(3., 5., 0.);
        for inflation in [0., 0.5, 1.] {
            Wardrobe::deflect(&mut joints, 0., false, true, inflation);
            let m = Mat4::from_cols_array(&joints[LEFT]);
            assert!(m.transform_point3(RISER).abs_diff_eq(RISER, 1e-5));
            assert!((m.transform_point3(tip).x - 3. * (0.06 + 0.94 * inflation)).abs() < 1e-5);
        }
        Wardrobe::deflect(&mut joints, 0.7, false, false, 0.);
        let m = Mat4::from_cols_array(&joints[LEFT]);
        assert!(m.transform_point3(tip).y > m.transform_point3(tip - Vec3::X * 6.).y);
        look.paraglider = WingView::ReservePilot;
        let eyes = wardrobe.update(look, &mut joints, |_, _| 0.).unwrap();
        assert!(eyes
            .indices
            .iter()
            .all(|i| (LEFT..=RIGHT).contains(&usize::from(eyes.joints[*i as usize][0]))));
        look.paraglider = WingView::Folded;
        let landed = wardrobe.update(look, &mut joints, |_, _| 0.).unwrap();
        assert!(landed
            .joints
            .iter()
            .all(|j| !(LEFT..=RIGHT).contains(&usize::from(j[0]))));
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
