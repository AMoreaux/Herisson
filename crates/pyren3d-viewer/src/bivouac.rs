//! Camps in Discovery and Adventure. Reuse the instanced wildlife mesh
//! for canvas, fire bowls and flying silhouettes, outside the field journal.
mod bedtime;
mod breakfast;
pub mod christmas;
mod departure;
mod dinner;
mod emergence;
#[cfg(target_arch = "wasm32")]
pub use emergence::Emergence;
mod hearth;
mod installation;
pub use bedtime::Bedtime;
pub use breakfast::Coffee;
pub use departure::Departure;
pub use dinner::{Dinner, Evening};
pub use installation::Installation;
mod shelter;
pub use hearth::CampFire;
pub mod tales;
use crate::personal_camp::{Camp, FABRICS};
use glam::{vec3 as v, Mat3, Vec2, Vec3};
#[cfg(test)]
use pyren3d_terrain::aventure::pack::CampView;
use pyren3d_terrain::{
    fauna::{anatomy::Part, Scene},
    vegetation::smoothstep,
    LocalProjection,
};
#[cfg(target_arch = "wasm32")]
pub use shelter::CampClearance;
pub use shelter::Shelter;

pub fn sites(projection: &LocalProjection) -> [Vec2; 4] {
    [
        (0.64994, 42.67871),
        (0.650367, 42.669272),
        (0.66424, 42.660571),
        (0.623098, 42.693311),
    ]
    .map(|(lon, lat)| {
        let (x, z) = projection.to_local(lon, lat);
        Vec2::new(x as f32, z as f32)
    })
}

fn fire(scene: Scene) -> f32 {
    if scene.snow || scene.rain > 0. {
        return 0.;
    }
    (1. - smoothstep(-5., 4., scene.sun)) * (1. - smoothstep(3., 6., scene.wind.length()))
}

/// Translucent volumes shared by warm drinks and the walker's breath.
pub(crate) fn vapor(parts: &mut Vec<Part>, center: Vec3, size: Vec3, color: u32, opacity: f32) {
    Mesh(parts).ball(center, size, color, 13. + opacity);
}

// Negative tags reserve three instanced meshes outside the taper and
// effect ranges of the shared Part buffer. All three use a uniform scale.
pub(crate) const LANTERN: f32 = -11.;
pub(crate) const BURNER: f32 = -12.;
pub(crate) const PAN: f32 = -13.;

struct Mesh<'a>(&'a mut Vec<Part>);
impl Mesh<'_> {
    fn shape(&mut self, center: Vec3, axes: Mat3, color: u32, material: f32) {
        let channel = |shift: u32| ((color >> shift) & 255) as f32 / 255.;
        self.0.push(Part {
            origin: center.extend(material).to_array(),
            x: axes.x_axis.extend(channel(16)).to_array(),
            y: axes.y_axis.extend(channel(8)).to_array(),
            z: axes.z_axis.extend(channel(0)).to_array(),
        });
    }
    fn ball(&mut self, center: Vec3, size: Vec3, color: u32, material: f32) {
        self.shape(center, Mat3::from_diagonal(size), color, material);
    }
    fn rod(&mut self, a: Vec3, b: Vec3, r: f32, color: u32) {
        let d = b - a;
        let x = d.normalize().any_orthonormal_vector();
        self.shape(
            (a + b) * 0.5,
            Mat3::from_cols(x * r, d.normalize().cross(x) * r, d * 0.52),
            color,
            0.,
        );
    }

    fn tent(&mut self, base: Vec3, color: u32, yaw: f32) {
        let axes = Mat3::from_rotation_y(yaw);
        self.shape(
            base,
            axes * Mat3::from_diagonal(v(1.37, 1.28, 1.16)),
            color,
            4.,
        );
        // Two guy ropes and pegs on the front corners.
        for sign in [-1., 1.] {
            let peg = base + axes * v(1.78 * sign, 0.02, 0.96);
            self.rod(
                base + axes * v(0.76 * sign, 0.91, 0.49),
                peg,
                0.009,
                0xf2bc74,
            );
            self.rod(peg - Vec3::Y * 0.1, peg + Vec3::Y * 0.12, 0.024, 0x423e37);
        }
    }

    fn hearth(&mut self, base: Vec3, t: f32, wind: Vec3, power: f32) {
        for i in 0..11 {
            let (s, c) = (i as f32 * std::f32::consts::TAU / 11.).sin_cos();
            self.ball(
                base + v(c, 0.11, s) * 0.46,
                v(0.165, 0.162 + 0.03 * c, 0.17),
                0x726760,
                0.,
            );
        }
        for sign in [-1., 1.] {
            self.rod(
                base + v(-0.31, 0.09, 0.2 * sign),
                base + v(0.31, 0.12, -0.2 * sign),
                0.077,
                0x482619,
            );
        }
        if power < 0.01 {
            return;
        }
        for i in 0..7 {
            let k = i as f32;
            let (s, c) = (k * 2.4).sin_cos();
            let root = base + v(s, 0., c) * 0.079 * k.sqrt() + Vec3::Y * 0.17;
            let h =
                (0.76 - 0.063 * k + 0.098 * (t * 12. + k * 3.).sin() + 0.065 * (t * 19. + k).sin())
                    * power;
            let tip =
                v(0.068 * (8. * t + k).sin(), 1., 0.06 * (9. * t + k).cos()) * h + wind * h * 0.105;
            self.shape(
                root + tip * 0.48,
                Mat3::from_cols(Vec3::X * 0.096, Vec3::Z * 0.096, tip * 0.54),
                0xff8a26,
                3.,
            );
        }
        for i in 0..12 {
            let k = i as f32;
            let u = (t * (0.62 + 0.14 * k.sin()) + k * 0.618).fract();
            let swirl = v((k * 4. + u * 5.).sin(), 0., (k + u * 4.).cos());
            let p = base
                + Vec3::Y * (0.33 + u * (1.3 + 0.44 * k.cos()))
                + wind * u * u * 0.36
                + swirl * (0.14 + u * 0.19);
            self.ball(p, v(0.017, 0.037, 0.017) * (1. - u) * power, 0xff9a32, 5.);
        }
    }

    fn flock(&mut self, base: Vec3, t: f32, scene: Scene) {
        if scene.rain > 0. || scene.wind.length() > 10. || scene.sun < -16. {
            return;
        }
        let bats = scene.sun < 1.;
        if bats && scene.snow {
            return;
        }
        self.wings(base, t, bats, v(scene.wind.x, 0., scene.wind.y));
    }

    fn wings(&mut self, base: Vec3, t: f32, bats: bool, wind: Vec3) {
        let size = if bats { 0.39 } else { 1. };
        for i in 0..5 {
            let k = i as f32;
            let phase = t * (0.43 + 0.012 * k) / size + k * 0.42;
            let (s, c) = phase.sin_cos();
            let radius = (17. + k * 1.6) * size;
            let pos =
                base + v(
                    c * radius,
                    (11. + k * 1.2 + 2.7 * (phase * 1.8).sin()) * size,
                    s * radius,
                ) + wind * (0.65 + 0.28 * phase.sin());
            let side = v(c, 0., s);
            let dir = v(-s, 0., c);
            let dark = 0x282534;
            self.rod(
                pos - dir * 0.23 * size,
                pos + dir * 0.13 * size,
                0.063 * size,
                dark,
            );
            let beat = (t * 25. / size + k).sin()
                * if bats {
                    0.85
                } else {
                    0.55 * (t * 1.9 + k).sin().max(0.)
                };
            for sign in [-1., 1.] {
                let wing = side * sign;
                if bats {
                    let ear = pos + (dir * 0.116 + wing * 0.035) * size;
                    self.rod(
                        ear,
                        ear + (wing * 0.052 + Vec3::Y * 0.095) * size,
                        0.025 * size,
                        dark,
                    );
                } else {
                    self.rod(
                        pos - dir * 0.16,
                        pos - dir * 0.38 + wing * 0.093,
                        0.034,
                        dark,
                    );
                }
                let elbow =
                    pos + (wing * 0.22 + Vec3::Y * (0.05 + beat * 0.14 + sign * 0.055)) * size;
                let tip = elbow
                    + (wing * 0.27 - dir * 0.095 + Vec3::Y * (beat * 0.18 + sign * 0.06)) * size;
                for (a, b) in [(pos, elbow), (elbow, tip)] {
                    self.shape(
                        (a + b) * 0.5,
                        Mat3::from_cols(
                            dir * (if bats { 0.143 } else { 0.079 }) * size,
                            Vec3::Y * 0.026 * size,
                            (b - a) * 0.58,
                        ),
                        dark,
                        0.24,
                    );
                }
            }
        }
    }
}

pub fn bats(parts: &mut Vec<Part>, base: Vec3, t: f32) {
    Mesh(parts).wings(base, t, true, Vec3::ZERO);
}

// A pipistrelle crosses the glide path, dipping to hunt and banking away.
// The arc is fixed in world space even if the viewer turns the camera.
pub fn swoop(parts: &mut Vec<Part>, origin: Vec3, forward: Vec3, t: f32) {
    let mut m = Mesh(parts);
    let right = Vec3::Y.cross(forward);
    let turn = t * 0.68;
    let pos = origin
        + forward * (3.25 + 3.6 * t)
        + right * turn.sin() * 5.
        + Vec3::Y * (1.34 + 0.65 * t * t);
    let dir = (forward * 3.6 + right * turn.cos() * 3.4).normalize();
    let side = Vec3::Y.cross(dir);
    let beat = (t * 48.).sin();
    m.rod(pos - dir * 0.075, pos + dir * 0.055, 0.038, 0x21182b);
    for sign in [-1., 1.] {
        let span = side * sign;
        let elbow = pos + span * 0.12 + dir * 0.03 + Vec3::Y * (beat * 0.067 + sign * 0.032);
        let tip = elbow + span * 0.165 - dir * 0.119 + Vec3::Y * (beat * 0.095 + sign * 0.04);
        let ear = pos + dir * 0.046 + span * 0.019;
        m.rod(ear, ear + Vec3::Y * 0.054 + span * 0.01, 0.011, 0x24182c);
        for (a, b) in [(pos, elbow), (elbow, tip)] {
            m.shape(
                (a + b) * 0.5 - dir * 0.016,
                Mat3::from_cols(dir * 0.079, Vec3::Y * 0.009, (b - a) * 0.6),
                0x24192e,
                0.46,
            );
        }
    }
}

mod firefly;
pub use firefly::Firefly;

// The same person at rest on either side of the dream. Use the camp mesh
// so the fire illuminates the face, clothing and sleeping bag together.
pub fn dreamer(parts: &mut Vec<Part>, base: Vec3, seconds: f64) {
    use crate::parenthese::{
        dream::{RETURN, RISE},
        ease,
    };
    if (RISE..RETURN).contains(&seconds) {
        return;
    }
    let mut m = Mesh(parts);
    let skin = 0xca8660;
    let hair = 0x251e26;
    let coat = 0xbb4933;
    let pants = 0x263244;
    let breath = 0.012 * (seconds as f32 * 1.52).sin();
    if seconds >= RETURN {
        let p = base + v(0., 0.19, 0.);
        m.ball(p, v(0.39, 0.16, 1.04), 0x293950, 0.);
        m.ball(
            p + v(0., 0.04 + breath, -0.13),
            v(0.36, 0.22, 0.88),
            0x326974,
            0.,
        );
        for j in 0..5 {
            let z = j as f32 * 0.25 - 0.64;
            m.ball(
                p + v(0., 0.068 + breath, z),
                v(0.32 - 0.13 * z * z, 0.215, 0.25),
                0x36797e,
                0.,
            );
        }
        let head = p + v(-0.02, 0.16 + breath, 0.75);
        m.ball(head, v(0.22, 0.2, 0.24), coat, 0.);
        m.ball(head + v(-0.135, 0.07, 0.), v(0.14, 0.16, 0.16), skin, 0.);
        m.ball(head + v(-0.25, 0.1, 0.), v(0.04, 0.036, 0.035), skin, 0.);
        m.rod(
            head + v(-0.22, -0.05, -0.26),
            head + v(-0.18, -0.05, -0.03),
            0.075,
            coat,
        );
        m.ball(
            head + v(-0.19, -0.05, 0.01),
            v(0.081, 0.075, 0.08),
            skin,
            0.,
        );
        m.ball(head + v(-0.065, 0.07, 0.09), v(0.17, 0.16, 0.135), hair, 0.);
        return;
    }
    let rise = ease(seconds, RISE - 2.8, RISE) as f32;
    let hips = base + Vec3::Y * (0.2 + 0.69 * rise);
    let shoulders = hips + v(-0.1 * (1. - rise), 0.46 + breath, 0.);
    let head = shoulders + v(-0.025, 0.23, 0.);
    m.rod(hips, shoulders, 0.19, coat);
    m.ball(shoulders, v(0.14, 0.1, 0.205), coat, 0.);
    m.rod(shoulders, head, 0.074, skin);
    m.ball(head - v(0.122, 0., 0.), v(0.032, 0.036, 0.035), skin, 0.);
    m.ball(hips, v(0.17, 0.15, 0.185), pants, 0.);
    m.ball(head, v(0.13, 0.16, 0.12), skin, 0.);
    m.ball(head + v(0.04, 0.065, 0.), v(0.14, 0.13, 0.135), hair, 0.);
    for sign in [-1., 1.] {
        let hip = hips + v(0., 0., sign * 0.105);
        let knee = hip + v(-0.37, 0.27, sign * 0.06).lerp(v(-0.04, -0.41, 0.), rise);
        let foot = base + v(-0.59 * (1. - rise), 0.09, sign * 0.16);
        let shoulder = shoulders + v(0., 0., sign * 0.19);
        let elbow = shoulder + v(-0.19 * (1. - rise), -0.25, sign * 0.025);
        let hand = knee.lerp(hips + v(0., -0.13, sign * 0.21), rise) + v(-0.08, 0.04, 0.);
        m.rod(hip, knee, 0.1, pants);
        m.rod(knee, foot, 0.078, pants);
        m.ball(foot, v(0.15, 0.09, 0.079), hair, 0.);
        m.rod(shoulder, elbow, 0.082, coat);
        m.rod(elbow, hand, 0.068, coat);
        m.ball(hand, v(0.071, 0.063, 0.058), skin, 0.);
    }
}

#[cfg(test)]
#[test]
fn dreamer_yields_to_the_walking_rig() {
    for s in [0., 41., 43., 94., 275.] {
        let mut parts = vec![];
        dreamer(&mut parts, Vec3::ZERO, s);
        assert_eq!(parts.is_empty(), (43.0..218.0).contains(&s));
        assert!(parts.iter().all(|p| p.origin.iter().all(|n| n.is_finite())));
    }
}

/// Return the position and intensity of the local light and sound source.
pub fn draw(
    sites: &[Vec2],
    personal: Option<Camp>,
    eye: Vec3,
    land: impl Fn(Vec2) -> Option<f32>,
    scene: Scene,
    t: f32,
    parts: &mut Vec<Part>,
) -> [f32; 4] {
    let mut mesh = Mesh(parts);
    let mut light = [0.; 4];
    let ground = |q: Vec2| land(q).map(|h| v(q.x, h, q.y));
    let eye2 = Vec2::new(eye.x, eye.z);
    let mut nearest = 180.;
    for &p in sites {
        if personal.is_some_and(|c| c.hearth.distance(p) < 26.) {
            continue;
        }
        if p.distance_squared(Vec2::new(eye.x, eye.z)) > 450. * 450. {
            continue;
        }
        let Some(base) = ground(p) else {
            continue;
        };
        let Some(tent) = ground(p + Vec2::new(-2.2, -2.5)) else {
            continue;
        };
        if (tent.y - base.y).abs() > 1.4 {
            continue;
        }
        mesh.tent(tent, 0xed8732, 0.);
        if let Some(other) =
            ground(p + Vec2::new(2.4, -3.3)).filter(|q| (q.y - base.y).abs() < 1.25)
        {
            mesh.tent(other, 0x418c8b, 0.);
        }
        let power = fire(scene);
        mesh.hearth(base, t, v(scene.wind.x, 0., scene.wind.y), power);
        if eye.distance(base) < nearest {
            nearest = eye.distance(base);
            mesh.flock(base, t, scene);
            light = (base + Vec3::Y * 0.38).extend(power).to_array();
        }
    }
    if let Some(camp) = personal.filter(|c| c.hearth.distance(eye2) < 450.) {
        if let (Some(base), Some(tent)) = (ground(camp.hearth), ground(camp.tent)) {
            let facing = base - tent;
            mesh.tent(tent, FABRICS[camp.fabric], facing.x.atan2(facing.z));
            let power = if camp.lit { 1. } else { 0. };
            mesh.hearth(base, t, v(scene.wind.x, 0., scene.wind.y), power);
            if eye.distance(base) < nearest {
                mesh.flock(base, t, scene);
                light = (base + Vec3::Y * 0.38).extend(power).to_array();
            }
        }
    }
    light
}

#[cfg(test)]
mod tests {
    use super::*;
    fn clear() -> Scene {
        Scene {
            speed: 0.,
            adventure: false,
            cloud: 0.,
            runner: None,
            wind: Vec2::ZERO,
            rain: 0.,
            snow: false,
            sun: -10.,
        }
    }

    fn gear(shelter: &'static str, progress: f32) -> CampView {
        CampView {
            shelter,
            site: None,
            progress,
            duvet: None,
            cooking: false,
            lantern: None,
            pad: None,
        }
    }

    #[test]
    fn only_a_finished_pitch_lights_itself_and_weather_never_reignites_it() {
        use CampFire::*;
        let site = |progress| {
            Shelter::place(gear("tarp-leger", progress), false, Vec2::ZERO, 0., |_| {
                Some(1800.)
            })
            .unwrap()
        };
        let mut shelter = site(1.);
        shelter.preview = Some(true);
        assert_eq!(Off.update(Some(&shelter), true), Off);
        let mut parts = vec![];
        assert_eq!(
            shelter.draw_hearth(&mut parts, Lit, clear(), 0., 1.),
            [0.; 4]
        );
        assert!(parts.is_empty());
        shelter.preview = None;
        let mounted = Some(&shelter);
        assert_eq!(Off.update(Some(&site(0.98)), true), Building);
        assert!(Building.toggle().is_err());
        assert_eq!(Building.update(mounted, true), Lit);
        assert_eq!(Lit.toggle(), Ok(Off));
        assert_eq!(Off.update(mounted, true), Off);
        assert_eq!(Off.toggle(), Ok(Lit));
        assert_eq!(Lit.update(mounted, false), Weather);
        assert_eq!(Building.update(mounted, false), Weather);
        assert!(Weather.toggle().is_err());
        assert_eq!(Weather.update(mounted, true), Off);
        assert_eq!(Lit.update(None, true), Lit);
        assert_eq!(Lit.update(None, false), Weather);
        assert_eq!(Off.update(None, true), Off);
        shelter.sleeping = true;
        assert_eq!(Lit.update(Some(&shelter), true), Off);
        assert_eq!(shelter.draw_hearth(&mut parts, Lit, clear(), 0., 1.)[3], 0.);
    }

    #[test]
    fn fire_and_lantern_have_distinct_sources_and_follow_the_selected_site() {
        for site in 0..8 {
            let kit = CampView {
                site: Some(site),
                lantern: Some("lanterne-poche"),
                cooking: true,
                ..gear("tente-trek", 1.)
            };
            let land = |p: Vec2| Some(1700. + p.x * 0.1);
            let s = Shelter::place(kit, false, Vec2::ZERO, 0., land).unwrap();
            let mut parts = vec![];
            let [x, y, z, power] = s.draw_hearth(&mut parts, CampFire::Lit, clear(), 0., 1.);
            assert_eq!(power, 1.);
            assert!((y - land(Vec2::new(x, z)).unwrap() - 0.38).abs() < 0.001);
            assert!(s.light()[3] < 0.);
            assert!((s.light()[0] - x).hypot(s.light()[2] - z) > 0.9);
            assert!(parts.iter().any(|p| p.origin[3] == 3.));
            let (bearing, pitch) = s.fire_view(Vec2::ZERO, 1.6).unwrap();
            let (portrait, _) = s.fire_view(Vec2::ZERO, 0.46).unwrap();
            assert!((portrait.to_radians() - x.atan2(z)).cos() > 0.98);
            assert!(bearing.is_finite() && pitch < 0.);
            let mut cold = vec![];
            let unlit = s.draw_hearth(&mut cold, CampFire::Off, clear(), 0., 1.);
            assert_eq!(unlit, [x, y, z, 0.]);
            assert!(cold.len() < parts.len());
        }
    }

    #[test]
    fn missing_ground_under_the_ring_does_not_remove_the_shelter() {
        let kit = CampView {
            site: Some(0),
            ..gear("tente-trek", 1.)
        };
        let site =
            Shelter::place(kit, false, Vec2::ZERO, 0., |p| (p.y > 1.).then_some(1500.)).unwrap();
        assert_eq!(
            CampFire::Building.update(Some(&site), true),
            CampFire::Ground
        );
        assert!(CampFire::Ground.toggle().is_err());
        assert!(site.fire_view(Vec2::ZERO, 1.).is_none());
    }

    #[test]
    fn adventure_shelters_follow_land_and_avoid_missing_or_wet_corners() {
        let find = |land: fn(Vec2) -> Option<f32>| {
            Shelter::place(gear("tente-trek", 1.), false, Vec2::ZERO, 0., land)
        };
        assert!(find(|_| None).is_none());
        assert!(find(|_| Some(f32::NAN)).is_none());
        let site = find(|p| (p.x < 2.).then_some(1800. + p.x * 0.1)).unwrap();
        assert!(site.base.x < 0.);
        assert!(site.axes.y_axis.y > 0.99);
        assert!((site.base.y - 1800. - site.base.x * 0.1).abs() < 0.01);
    }

    #[test]
    fn bedroll_opens_in_order_and_retracts_before_fold() {
        let kit = CampView {
            pad: Some("matelas-mousse"),
            duvet: Some("duvet-ete"),
            ..gear("tente-trek", 1.)
        };
        let camp = Shelter::place(kit, false, Vec2::ZERO, 0., |_| Some(1600.)).unwrap();
        let sample = |unroll| {
            let mut parts = Vec::new();
            camp.draw_bedding(&mut parts, false, 0., unroll);
            parts
        };
        let empty = sample(0.);
        let pad = sample(0.39);
        let full = sample(1.);
        assert!(empty.len() < pad.len() && pad.len() < full.len());
        let depth = |parts: &[Part]| {
            Vec3::from_slice(&parts.iter().find(|p| p.origin[3] == 6.).unwrap().z).length()
        };
        assert!(depth(&pad) < depth(&full));
        let mut exit = Departure::new(camp).unwrap();
        let mut parts = Vec::new();
        exit.draw(&mut parts);
        assert_eq!(parts.len(), full.len());
        exit.advance(1.6);
        parts.clear();
        exit.draw(&mut parts);
        assert_eq!(parts.len(), empty.len());
    }

    #[test]
    fn preview_preserves_the_pitched_geometry_without_light_or_bedding() {
        for (id, tag) in [
            ("tente-trek", 11.),
            ("tente-altitude", 11.),
            ("tarp-leger", 9.),
            ("tarp-rando", 9.),
        ] {
            for allowed in [true, false] {
                let kit = CampView {
                    site: Some(3),
                    ..gear(id, 1.)
                };
                let mut s =
                    Shelter::place(kit, false, Vec2::ZERO, 0., |p| Some(1600. + 0.08 * p.x))
                        .unwrap();
                let mut actual = vec![];
                s.draw(&mut actual, false);
                s.preview = Some(allowed);
                let mut parts = vec![];
                s.draw(&mut parts, false);
                let surface = parts.iter().find(|p| p.origin[3] == tag).unwrap();
                assert!(actual.iter().any(|p| p.origin[..3] == surface.origin[..3]
                    && p.x[..3] == surface.x[..3]
                    && p.z[..3] == surface.z[..3]));
                assert!(parts
                    .iter()
                    .all(|p| p.origin[3] == tag || p.origin[3] == 10.));
                assert_eq!(surface.y[3] > surface.x[3], allowed);
                assert_eq!(s.light(), [0.; 4]);
            }
        }
    }

    #[test]
    fn chosen_sector_never_moves_with_the_camera_or_falls_back_to_another_site() {
        let kit = CampView {
            site: Some(2),
            ..gear("tarp-leger", 1.)
        };
        for heading in [0., 145., -78.] {
            let s = Shelter::place(kit, false, Vec2::ZERO, heading, |_| Some(1600.)).unwrap();
            assert!((s.base - v(3.6, 1600., 0.)).length() < 0.001);
            assert!(s.clearance.footprint.overlaps([3.6, 0.], 0.));
            // Same tree outside the pegs, first on level ground with
            // low branches through the roof, then above the roof.
            assert!(s.clearance.hides(0, [3.6, 1600., 2.5], 8., 0.));
            assert!(!s.clearance.hides(0, [3.6, 1602., 2.5], 8., 0.));
            assert!(!s.clearance.hides(0, [3.6, 1600., 2.5], 24., 0.));
            assert!(!s.clearance.hides(0, [3.6, 1600., 2.5], 8., 1.));
            assert!(s.clearance.hides(0, [3.6, 1600., 2.5], 8., 6.));
            assert!(!s.clearance.hides(0, [3.6, 1602., 2.5], 8., 6.));
            assert!(s.clearance.footprint.overlaps([1.55, 0.68], 0.));
            assert!(!s.clearance.footprint.overlaps([0., 0.], 0.));
            assert!(
                Shelter::place(kit, false, Vec2::ZERO, heading, |p| (p.x < 2.)
                    .then_some(1600.))
                .is_none()
            );
        }
    }

    #[test]
    fn bedtime_tracks_the_rest_clock_and_lies_flat_under_each_roof() {
        use pyren3d_terrain::trail_mode::{glb::parse_glb, skeleton::Rig};
        let rig =
            Rig::from_glb(&parse_glb(include_bytes!("../assets/runner.glb")).unwrap()).unwrap();
        let head = rig.names.iter().position(|name| name == "Head").unwrap();
        for (site, id) in ["tente-trek", "tarp-leger", "tente-altitude", "tarp-rando"]
            .into_iter()
            .enumerate()
        {
            let kit = CampView {
                site: Some(site as u8),
                ..gear(id, 1.)
            };
            let camp =
                Shelter::place(kit, true, Vec2::ZERO, 0., |p| Some(1700. + p.x * 0.09)).unwrap();
            let (eye, heading, _, tarp) = camp.interior();
            assert_eq!(tarp, id.starts_with("tarp-"));
            assert_eq!(camp.site(), kit.site);
            assert!((eye.y - (1700. + eye.x * 0.09) - 0.44).abs() < 0.005);
            let dir = Vec2::new(heading.to_radians().sin(), heading.to_radians().cos());
            assert!(dir.dot(-Vec2::new(eye.x, eye.z).normalize()) > 0.999);
            let sunset = 1_800_000_000_000.;
            let mut s = Bedtime::new(camp, sunset, CampFire::Lit).unwrap();
            let mut parts = vec![];
            let mut last = 1.;
            for i in 0..=136 {
                let elapsed = f64::from(i) / 8.;
                assert_eq!(s.advance(camp, true, elapsed), i == 136);
                let shot = Evening::Bedtime(s);
                let (feet, yaw) = shot.actor();
                let pose = shot.pose(&rig);
                assert!(shot.scene_ms() > sunset);
                let g = rig.globals(&pose);
                assert!(g.iter().all(|m| m.is_finite()));
                let (focus, _, range, _, pitch) = s.shot(0.46);
                assert!(focus.is_finite() && range > 2.);
                parts.clear();
                s.draw(&mut parts);
                let power = s.draw_hearth(&mut parts, Vec2::X)[3];
                assert!(power <= last);
                last = power;
                if elapsed == 2. {
                    assert!(power > 0. && power < 1.);
                    let solids = parts.len();
                    s.steam(&mut parts, Vec2::X);
                    assert!(parts.len() > solids);
                    s.advance(camp, true, elapsed);
                    assert_eq!(pose, Evening::Bedtime(s).pose(&rig));
                }
                if elapsed >= 3.25 {
                    assert_eq!(power, 0.);
                }
                if elapsed >= 8.5 {
                    let rotation = s.alignment() * glam::Quat::from_rotation_y(yaw.to_radians());
                    let local = |v: Vec3| {
                        camp.axes.transpose()
                            * (feet - camp.base + rotation * (v * Vec3::new(-1., 1., 1.)))
                    };
                    if camp.tarp {
                        for name in ["Head", "upperarm_l", "upperarm_r"] {
                            let joint = rig.names.iter().position(|n| n == name).unwrap();
                            let p = local(g[joint].w_axis.truncate());
                            let roof = camp.size.y - (camp.size.y - 0.23) * p.x.abs() / camp.size.x;
                            assert!(p.y + 0.12 < roof, "{id} {name} {elapsed} {p:?} {roof}");
                        }
                    }
                    if elapsed < 12.5 {
                        continue;
                    }
                    let at = local(g[head].w_axis.truncate());
                    assert!(at.z < -0.5 && (0.1..0.42).contains(&at.y), "{id} {at:?}");
                    for ankle in rig.ankles(&pose) {
                        let p = local(ankle);
                        assert!((0.55..camp.size.z).contains(&p.z) && p.y > 0., "{p:?}");
                    }
                }
                if elapsed >= 16. {
                    assert!(pitch > 25.);
                }
            }
        }
    }

    #[test]
    fn bedtime_skips_a_cold_fire_and_never_relights_after_rain() {
        let mut camp = Shelter::place(gear("tente-trek", 1.), false, Vec2::ZERO, 0., |_| {
            Some(1600.)
        })
        .unwrap();
        assert!(Bedtime::new(camp, 0., CampFire::Lit).is_none());
        camp.sleeping = true;
        let mut shot = Bedtime::new(camp, 0., CampFire::Lit).unwrap();
        let mut parts = vec![];
        assert_eq!(shot.draw_hearth(&mut parts, Vec2::ZERO)[3], 1.);
        for calm in [false, true] {
            shot.advance(camp, calm, 0.5);
            assert_eq!(shot.draw_hearth(&mut parts, Vec2::ZERO)[3], 0.);
        }
        for fire in [CampFire::Off, CampFire::Weather, CampFire::Ground] {
            let mut shot = Bedtime::new(camp, 0., fire).unwrap();
            assert!(!shot.advance(camp, true, 0.));
            assert_eq!(shot.draw_hearth(&mut parts, Vec2::ZERO)[3], 0.);
            assert!(shot.advance(camp, true, 12.));
        }
    }

    #[test]
    fn dinner_follows_the_stove_then_leaves_the_clock_alone_for_three_bites() {
        use glam::Mat4;
        use pyren3d_terrain::trail_mode::{glb::parse_glb, skeleton::Rig};
        let rig =
            Rig::from_glb(&parse_glb(include_bytes!("../assets/runner.glb")).unwrap()).unwrap();
        let hand = rig.names.iter().position(|name| name == "hand_r").unwrap();
        let head = rig.names.iter().position(|name| name == "Head").unwrap();
        for (recipe, id, duration) in [
            ("ration-soupe", "tente-trek", 120),
            ("ration-risotto", "tarp-leger", 240),
        ] {
            let kit = CampView {
                cooking: true,
                site: Some(3),
                ..gear(id, 1.)
            };
            let mut camp =
                Shelter::place(kit, false, Vec2::ZERO, 0., |p| Some(1700. + p.x * 0.06)).unwrap();
            let sunset = 1_800_000_000_000.;
            let mut s = Dinner::new(camp, sunset, recipe, duration).unwrap();
            let start = Evening::Dinner(s);
            assert!(start.scene_ms() > Evening::Pitch(Installation::new(camp, sunset)).scene_ms());
            let fire = camp.hearth.unwrap();
            assert!(!s.advance(camp, duration / 2, CampFire::Lit, 2.));
            let simmer = Evening::Dinner(s);
            assert!(simmer.scene_ms() > start.scene_ms());
            assert_eq!(simmer.actor(), start.actor());
            let mut parts = vec![];
            s.draw(&mut parts);
            let solids = parts.len();
            s.steam(Vec2::X, 5., &mut parts);
            assert!(parts.len() > solids);
            assert!(parts.iter().all(|p| p.origin.iter().all(|x| x.is_finite())));
            assert!(!s.advance(camp, 1, CampFire::Lit, 2.));
            assert_eq!(s.served, 0.);
            camp.kit.cooking = false;
            let mut bites = 0;
            let mut near = false;
            for step in 1..=144 {
                assert_eq!(s.advance(camp, 0, CampFire::Lit, 0.125), step == 144);
                let shot = Evening::Dinner(s);
                assert!(shot.bag(Mat4::IDENTITY).is_finite());
                let (focus, heading, distance, height, pitch) = s.shot(0.46);
                assert!(focus.is_finite() && heading.is_finite() && distance > 2. && height >= 0.);
                if step == 144 {
                    assert!(pitch > 20.);
                }
                let pose = rig.globals(&shot.pose(&rig));
                assert!(pose.iter().all(|m| m.is_finite()));
                if s.served >= 5. {
                    assert!((0.95..1.15).contains(&shot.actor().0.distance(fire)));
                    let close = pose[hand].w_axis.y > pose[head].w_axis.y - 0.17;
                    bites += i32::from(close && !near);
                    near = close;
                }
                assert_eq!(s.advance(camp, 0, CampFire::Lit, 0.), step == 144);
                assert_eq!(shot.scene_ms(), Evening::Dinner(s).scene_ms());
            }
            assert_eq!(bites, 3);
        }
    }

    #[test]
    fn dinner_needs_a_hot_meal_and_can_stay_by_the_shelter() {
        let kit = CampView {
            cooking: true,
            ..gear("tente-trek", 1.)
        };
        let mut camp = Shelter::place(kit, false, Vec2::ZERO, 0., |_| Some(1800.)).unwrap();
        assert!(Dinner::new(camp, 0., "ration-cafe", 60).is_none());
        assert!(Dinner::new(camp, 0., "ration-soupe", 0).is_none());
        let seat = |camp, fire| {
            let mut s = Dinner::new(camp, 0., "ration-soupe", 120).unwrap();
            s.advance(camp, 0, fire, 5.);
            let seat = Evening::Dinner(s).actor();
            s.advance(camp, 0, CampFire::Weather, 1.);
            assert_eq!(seat, Evening::Dinner(s).actor());
            seat
        };
        let door = seat(camp, CampFire::Off);
        assert_ne!(door, seat(camp, CampFire::Lit));
        assert_eq!(door, seat(camp, CampFire::Weather));
        camp.hearth = None;
        assert_eq!(door, seat(camp, CampFire::Ground));
        camp.kit.cooking = false;
        assert!(Dinner::new(camp, 0., "ration-risotto", 240).is_none());
    }

    #[test]
    fn pitch_follows_the_timer_and_leaves_the_pack_at_the_door() {
        use glam::Mat4;
        use pyren3d_terrain::trail_mode::{glb::parse_glb, skeleton::Rig};
        let rig =
            Rig::from_glb(&parse_glb(include_bytes!("../assets/runner.glb")).unwrap()).unwrap();
        let sunset = 1_800_000_000_000.;
        for (site, id) in ["tente-trek", "tente-altitude", "tarp-rando", "tarp-leger"]
            .into_iter()
            .enumerate()
        {
            let place = |progress| {
                let kit = CampView {
                    site: Some(site as u8),
                    ..gear(id, progress)
                };
                Shelter::place(kit, false, Vec2::new(2865., 2085.), 0., |p| {
                    Some(1700. + p.x * 0.06)
                })
                .unwrap()
            };
            let mut s = Installation::new(place(0.), sunset);
            let mut last = s.scene_ms();
            assert!(last < sunset);
            let pack = |s: Installation| {
                let (feet, yaw) = s.actor();
                let model = Mat4::from_translation(feet)
                    * Mat4::from_rotation_y(yaw.to_radians())
                    * Mat4::from_scale(v(-1., 1., 1.));
                (model * s.bag(Mat4::IDENTITY)).transform_point3(v(0., 1.29, -0.15))
            };
            let initial = pack(s);
            let mut ground = None;
            let mut parts = vec![];
            for tick in 1..=240 {
                let camp = place(tick as f32 / 240.);
                let dt = if tick == 240 { 0.05 } else { 0.3 };
                assert!(!s.advance(camp, true, dt));
                assert!(s.scene_ms() >= last);
                last = s.scene_ms();
                if tick < 240 {
                    assert_eq!(s.glow(), 0.);
                }
                if tick >= 20 {
                    let p = pack(s);
                    assert!(initial.y - p.y > 0.9);
                    assert!(p.distance(*ground.get_or_insert(p)) < 0.002);
                }
                let (focus, heading, distance) = s.shot(0.46);
                assert!(focus.is_finite() && heading.is_finite() && distance > 2.);
                let pose = s.pose(&rig);
                assert!(rig.globals(&pose).iter().all(|m| m.is_finite()));
                parts.clear();
                s.draw(&mut parts);
                assert!(parts.iter().all(|p| p.origin.iter().all(|x| x.is_finite())));
            }
            assert!(last > sunset);
            let camp = place(1.);
            let (feet, yaw) = s.actor();
            let fire = camp.hearth.unwrap();
            assert!(feet.distance(fire) > 0.9);
            let wrists = |s: Installation| {
                let pose = rig.globals(&s.pose(&rig));
                let facing = Mat3::from_rotation_y(yaw.to_radians());
                ["hand_l", "hand_r"].map(|name| {
                    let i = rig.names.iter().position(|n| n == name).unwrap();
                    let at = feet + facing * (pose[i].w_axis.truncate() * v(-1., 1., 1.));
                    ((at - fire) * v(1., 0., 1.)).length()
                })
            };
            let kindling = wrists(s);
            let glow = s.glow();
            assert!((0. ..1.).contains(&glow));
            assert!(!s.advance(camp, true, 0.));
            assert_eq!(s.glow(), glow);
            assert_eq!(s.scene_ms(), last);
            assert!(!s.advance(camp, true, 2.));
            assert_eq!(s.glow(), 1.);
            for (near, back) in kindling.into_iter().zip(wrists(s)) {
                assert!(
                    near < 0.48 && back > 0.46 && back > near + 0.12,
                    "{near} to {back}"
                );
            }
            assert!(s.advance(camp, true, 2.));
        }
    }

    #[test]
    fn ignition_never_overrides_an_unfinished_shelter_rain_or_unsafe_ground() {
        let place = |p| {
            Shelter::place(gear("tente-trek", p), false, Vec2::ZERO, 0., |_| {
                Some(1800.)
            })
            .unwrap()
        };
        let mut parts = Vec::new();
        let mut fire = CampFire::Off;
        for (progress, calm) in [(0.96, true), (1., false), (1., true)] {
            let camp = place(progress);
            fire = fire.update(Some(&camp), calm);
            assert_eq!(camp.draw_hearth(&mut parts, fire, clear(), 0., 1.)[3], 0.);
        }
        let mut camp = place(1.);
        camp.hearth = None;
        let mut s = Installation::new(place(0.), 0.);
        let at = s.actor();
        s.advance(camp, true, 1.);
        assert_eq!(s.actor(), at);
        assert_eq!(
            camp.draw_hearth(&mut parts, CampFire::Lit, clear(), 0., 1.),
            [0.; 4]
        );
    }

    #[test]
    fn departure_packs_the_shelter_and_walks_back_to_the_real_anchor() {
        use pyren3d_terrain::trail_mode::{glb::parse_glb, skeleton::Rig};
        let glb = parse_glb(include_bytes!("../assets/runner.glb")).unwrap();
        let rig = Rig::from_glb(&glb).unwrap();
        let feet = v(0., 1600., 0.);
        for id in ["tente-trek", "tente-altitude", "tarp-rando", "tarp-leger"] {
            let place = |kit| {
                Shelter::place(kit, false, Vec2::ZERO, 0., |p| Some(1600. + p.x * 0.06)).unwrap()
            };
            assert!(Departure::new(place(gear(id, 0.9))).is_none());
            assert!(Departure::new(place(CampView {
                cooking: true,
                ..gear(id, 1.)
            }))
            .is_none());
            let mut d = Departure::new(place(gear(id, 1.))).unwrap();
            let mut parts = Vec::new();
            let mut prev = d.actor(feet).0;
            assert!(prev.distance(feet) > 1.);
            for frame in 0..=96 {
                let (at, yaw) = d.actor(feet);
                assert!(yaw.is_finite() && at.distance(prev) < 0.21);
                prev = at;
                let (focus, heading, distance) = d.shot(feet, 0.46);
                assert!(focus.is_finite() && heading.is_finite() && distance > 2.);
                let pose = d.pose(&rig, feet);
                assert_eq!(
                    d.contact(&rig, feet).is_some(),
                    (8.7..11.75).contains(&d.elapsed)
                );
                assert!(rig.globals(&pose).iter().all(|m| m.is_finite()));
                if frame == 24 {
                    let ankles = rig.ankles(&pose);
                    let idle = rig.ankles(&rig.sample(0, 3.));
                    for (a, b) in ankles.into_iter().zip(idle) {
                        assert!(a.distance(b) < 0.005, "{a:?} {b:?}");
                    }
                }
                parts.clear();
                if d.shelter().is_some() {
                    d.draw(&mut parts);
                }
                assert_eq!(parts.is_empty(), d.elapsed >= 6.4);
                assert!(parts.iter().all(|p| p.origin.iter().all(|x| x.is_finite())));
                let bag = d.bag(glam::Mat4::IDENTITY);
                assert!(bag.is_finite());
                assert_eq!(bag == glam::Mat4::IDENTITY, d.elapsed >= 8.3);
                if frame < 96 {
                    assert_eq!(d.advance(0.125), frame == 95);
                }
            }
            assert_eq!(d.actor(feet).0, feet);
        }
    }

    #[test]
    fn coffee_steam_tracks_heat_cold_and_world_wind_above_the_stove() {
        let kit = CampView {
            cooking: true,
            site: Some(3),
            ..gear("tarp-leger", 1.)
        };
        let camp =
            Shelter::place(kit, false, Vec2::ZERO, 0., |p| Some(1600. + p.x * 0.08)).unwrap();
        let (focus, heading) = camp.breakfast_view();
        assert!(heading.is_finite() && focus.distance(camp.stove) < 0.4);
        let render = |progress, temperature, wind| {
            let mut parts = Vec::new();
            camp.draw(&mut parts, true);
            Coffee {
                progress,
                temperature,
                wind,
                seconds: 1.,
            }
            .steam(camp, &mut parts);
            assert_eq!(parts.iter().filter(|p| p.origin[3] == 12.).count(), 1);
            parts
                .into_iter()
                .filter(|p| p.origin[3] >= 13.)
                .map(|p| p.origin)
                .collect::<Vec<_>>()
        };
        let hot = render(1., 1., Vec2::ZERO);
        assert_eq!(hot.len(), 32);
        assert_eq!(hot, render(1., 1., Vec2::ZERO));
        let windy = render(1., 1., Vec2::X * 5.);
        let density = |w: &[[f32; 4]]| w.iter().map(|p| p[3] - 13.).sum::<f32>();
        assert!(density(&hot) > density(&render(0., 1., Vec2::ZERO)));
        assert!(density(&hot) > density(&render(1., 24., Vec2::ZERO)));
        assert!(windy
            .iter()
            .zip(hot)
            .any(|(a, b)| a[0] - b[0] > 0.2 && (a[2] - b[2]).abs() < 0.001));
    }

    #[test]
    fn assembly_and_sleep_change_geometry_without_relocating_or_lighting_it() {
        let mut sizes = Vec::new();
        for id in ["tente-trek", "tente-altitude", "tarp-rando", "tarp-leger"] {
            let draw = |kit, sleeping| {
                let site = Shelter::place(kit, sleeping, Vec2::ZERO, 0., |_| Some(1800.)).unwrap();
                let mut parts = Vec::new();
                site.draw(&mut parts, false);
                assert!(parts.iter().all(|p| !matches!(p.origin[3], 3. | 4. | 5.)
                    && p.origin
                        .iter()
                        .chain(&p.x)
                        .chain(&p.y)
                        .chain(&p.z)
                        .all(|x| x.is_finite())));
                assert!(parts.len() < 64);
                (site.base, parts)
            };
            let (base, rolled) = draw(gear(id, 0.), false);
            let (_, poles) = draw(gear(id, 0.4), false);
            let (done, bare) = draw(gear(id, 1.), false);
            assert_eq!(base, done);
            assert!(rolled.len() < poles.len() && poles.len() < bare.len());
            assert_eq!(
                bare.iter().any(|p| p.origin[3] == 4.25),
                id.starts_with("tente")
            );
            let kit = CampView {
                duvet: Some("duvet-ete"),
                pad: Some("matelas-mousse"),
                ..gear(id, 1.)
            };
            let (_, made) = draw(kit, false);
            let (cooking, prepared) = draw(
                CampView {
                    cooking: true,
                    ..kit
                },
                false,
            );
            assert_eq!(base, cooking);
            assert!(prepared.len() > made.len());
            for lamp in ["lanterne-poche", "lanterne-camp"] {
                let lit = CampView {
                    lantern: Some(lamp),
                    cooking: true,
                    ..kit
                };
                let (_, parts) = draw(lit, false);
                let site = Shelter::place(lit, false, Vec2::ZERO, 0., |_| Some(1800.)).unwrap();
                let source = site.light();
                assert!(source[3] < 0.);
                let bulb = parts.iter().find(|p| p.origin[3] == 7.).unwrap();
                assert_eq!(source[..3], bulb.origin[..3]);
            }
            let (asleep, occupied) = draw(kit, true);
            assert_eq!(base, asleep);
            assert!(bare.len() < made.len() && made.len() < occupied.len());
            sizes.push(
                bare.iter()
                    .find(|p| p.origin[3] == 4.25 || p.origin[3] == 6.25)
                    .unwrap()
                    .x,
            );
        }
        assert_ne!(sizes[0][..3], sizes[1][..3]);
        assert_ne!(sizes[2][..3], sizes[3][..3]);
    }

    #[test]
    fn fire_needs_a_calm_dry_evening() {
        let night = clear();
        assert_eq!(fire(night), 1.);
        assert_eq!(fire(Scene { sun: 15., ..night }), 0.);
        assert_eq!(fire(Scene { rain: 0.2, ..night }), 0.);
        assert_eq!(
            fire(Scene {
                snow: true,
                ..night
            }),
            0.
        );
        assert_eq!(
            fire(Scene {
                wind: Vec2::new(0., 7.),
                ..night
            }),
            0.
        );
        let dusk = fire(Scene { sun: 0., ..night });
        assert!(dusk > 0. && dusk < 1.);
    }

    #[test]
    fn dry_land_and_rendered_ground_anchor_the_camp() {
        let proj = LocalProjection::local_equirectangular(0.64994, 42.67871);
        let sites = sites(&proj);
        let mut parts = Vec::new();
        let eye = Vec3::Y * 1901.;
        for ground in [None, Some(1900.)] {
            let light = draw(&sites, None, eye, |_| ground, clear(), 0., &mut parts);
            if ground.is_none() {
                assert!(parts.is_empty());
                assert_eq!(light, [0.; 4]);
            } else {
                assert_eq!(light, [0., 1900.38, 0., 1.]);
                assert_eq!(parts.iter().filter(|p| p.origin[3] == 4.).count(), 2);
                assert!(parts.iter().any(|p| p.origin[3] == 3.));
                assert!(parts.iter().all(|p| p.origin.iter().all(|x| x.is_finite())));
            }
        }
        parts.clear();
        draw(
            &sites,
            None,
            eye,
            |q| Some(1900. + q.y),
            clear(),
            0.,
            &mut parts,
        );
        assert!(parts.is_empty());
    }

    #[test]
    fn flocks_change_with_light_and_shelter_in_bad_weather() {
        let altitude = |scene| {
            let mut parts = Vec::new();
            Mesh(&mut parts).flock(Vec3::ZERO, 1., scene);
            parts.iter().map(|p| p.origin[1]).fold(0., f32::max)
        };
        let dusk = clear();
        assert!(altitude(dusk) > 0.);
        assert!(altitude(Scene { sun: 20., ..dusk }) > altitude(dusk));
        assert_eq!(altitude(Scene { rain: 1., ..dusk }), 0.);
        assert_eq!(altitude(Scene { sun: -20., ..dusk }), 0.);
    }
}
