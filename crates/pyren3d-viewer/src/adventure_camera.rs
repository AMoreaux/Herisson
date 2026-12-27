//! Reversible framing relative to the live trail camera. Nothing here
//! changes the player's heading, zoom, destination or simulation clock.

mod details;
pub(crate) mod director;
mod ridge;
pub(crate) mod studio;
#[cfg(target_arch = "wasm32")]
pub(crate) use details::Details;
pub(crate) use ridge::{Ridge, Shot};

pub(crate) fn next_view(current: &str) -> &'static str {
    match current {
        "eyes" => "chase",
        "chase" => "drone",
        "drone" => "map",
        _ => "eyes",
    }
}

/// Keep the drone facing the same way when the walker turns toward a destination.
/// Keep manual rotation relative to the frame visible at the first click.
#[derive(Default)]
pub(crate) struct DroneBearing(Option<f32>);

impl DroneBearing {
    pub fn hold(&mut self, displayed: f32, yaw: f32) {
        self.0.get_or_insert(displayed - yaw);
    }

    pub fn heading(&self, automatic: f32, yaw: f32) -> f32 {
        self.0.unwrap_or(automatic) + yaw
    }
}

#[derive(Default)]
pub(crate) struct DroneOrbit {
    pub bearing: DroneBearing,
    yaw: f32,
    pitch: f32,
    zoom_steps: f32,
}

impl DroneOrbit {
    pub fn rotate(&mut self, yaw: f32, pitch: f32) {
        self.yaw = (self.yaw + yaw).rem_euclid(360.);
        self.pitch = (self.pitch - pitch).clamp(-40., 22.);
    }

    pub fn zoom(&mut self, steps: f32) {
        self.zoom_steps = (self.zoom_steps + steps).clamp(-6., 5.);
    }

    pub fn pose(&self) -> (f32, f32, f32) {
        (self.yaw, self.pitch, 1.2_f32.powf(-self.zoom_steps))
    }
}

/// Height above the focus, independent of screen size.
pub(crate) const AERIAL_HEIGHT: f32 = 240.;
pub(crate) const AERIAL_TILT: f32 = 75.;
/// Keep a nonzero horizontal direction for look_to_lh.
pub(crate) const MAX_TILT: f32 = 89.9;

/// Frame the next stretch without allocating a copy of the GPS path on every tick.
/// The distance profile runs in the opposite direction to the route.
pub(crate) fn aerial_frame(
    runner: [f32; 2],
    route: &[[f64; 2]],
    profile: &[[f64; 4]],
    remaining: Option<f64>,
    aspect: f32,
    screen: [f32; 2],
    fov: f32,
) -> ([f32; 2], f32) {
    let mut lo = glam::Vec2::from(runner);
    let mut hi = lo;
    if let Some(left) = remaining.filter(|_| route.len() == profile.len()) {
        let n = profile.partition_point(|p| p[0] < left);
        let mut last = lo;
        let mut budget = 180.;
        for &[x, z] in &route[route.len() - n..] {
            let end = glam::Vec2::new(x as f32, z as f32);
            let length = end.distance(last);
            let point = last + (end - last) * (budget / length.max(0.001)).min(1.);
            lo = lo.min(point);
            hi = hi.max(point);
            budget -= length;
            if budget <= 0. {
                break;
            }
            last = end;
        }
    }
    let [top, bottom] = screen;
    let height = (bottom - top).max(0.10);
    let span = hi - lo;
    let tangent = (fov * 0.5).to_radians().tan();
    let tilt = AERIAL_TILT.to_radians();
    let distance = (AERIAL_HEIGHT / tilt.sin())
        .max((span.x / aspect.max(0.1)).max(span.y / height) / (1.45 * tangent));
    // Move the optical axis south when a bottom panel covers the terrain.
    let offset = (1. - top - bottom) * tangent;
    let mut focus = (lo + hi) * 0.5;
    focus.y -= distance * offset / (tilt.sin() - offset * tilt.cos());
    (focus.into(), distance)
}

// Frame the van and exit from the car park, then the terrace.
// Keep the full approach in frame and ease out on the way to the trail.
pub(crate) fn courtyard(x: f32, z: f32) -> f32 {
    use pyren3d_terrain::aventure_atlas::records::{HOSPICE_ACCESS, HOSPICE_POS};
    let proximity = |[east, north]: [f64; 2]| {
        let distance = (x - east as f32).hypot(z - north as f32);
        let t = ((30. - distance) / 22.).clamp(0., 1.);
        t * t * (3. - 2. * t)
    };
    (0.55 * proximity(HOSPICE_POS)).max(0.9 * proximity(*HOSPICE_ACCESS.last().unwrap()))
}

/// Fraction of the slope adjustment. Never feed the offset back into the orbit.
#[derive(Default)]
pub(crate) struct SlopeFraming(f32);

impl SlopeFraming {
    pub fn advance(&mut self, dt: f32, grade_deg: f32, moving: bool, enabled: bool) -> f32 {
        if !enabled {
            self.0 = 0.;
            return 0.;
        }
        // Ignore small undulations. Ease back to neutral when standing still.
        let target = if moving {
            grade_deg.signum() * ((grade_deg.abs() - 1.) / 14.).clamp(0., 1.)
        } else {
            0.
        };
        self.0 += (target - self.0) * (1. - (-dt / 0.95).exp());
        self.0
    }
}

#[derive(Default)]
pub(crate) struct Panorama {
    progress: f32,
}

impl Panorama {
    /// Ease into the view over eight seconds. Input returns control on the
    /// first frame, while the framing settles back over half a second.
    pub fn advance(&mut self, dt: f32, looking: bool, enabled: bool) -> f32 {
        if !enabled {
            self.progress = 0.;
        } else {
            let rate = if looking { 1. / 8. } else { -2. };
            self.progress = (self.progress + dt * rate).clamp(0., 1.);
        }
        let t = self.progress;
        t * t * (3. - 2. * t)
    }
}

/// Only damp the extra height of the rendered mesh. Following the whole
/// elevation with a delay would sink the eye into a sustained climb.
#[derive(Default)]
pub(crate) struct GroundFollow {
    last: Option<[f64; 2]>,
    offset: f64,
}

impl GroundFollow {
    pub fn advance(&mut self, feet: [f64; 3], surface: Option<f32>, dt: f64) -> f64 {
        let [x, y, z] = feet;
        let delta = surface.map_or(0., |h| f64::from(h) - y);
        let snap = self.last.is_none_or(|[u, v]| (x - u).hypot(z - v) > 3.) || dt > 0.5;
        self.last = Some([x, z]);
        if snap {
            self.offset = delta;
        } else {
            self.offset += (delta - self.offset) * (1. - (-dt / 0.22).exp());
        }
        y + self.offset
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detail_eases_in_and_out_without_delaying_the_climb() {
        let mut results = Vec::new();
        for fps in [30, 60, 120] {
            let mut view = GroundFollow::default();
            let dt = 1. / f64::from(fps);
            assert_eq!(view.advance([0., 1800., 0.], None, dt), 1800.);
            let mut h = 0.;
            for step in 1..=fps / 2 {
                let y = 1800. + f64::from(step) / 8.;
                h = view.advance([0., y, 0.], Some(y as f32 + 0.25), dt) - y;
                if step == 1 {
                    assert!((0. ..0.04).contains(&h));
                }
            }
            assert!((0.22..0.23).contains(&h));
            results.push(h);
            let back = view.advance([0., 1810., 0.], None, dt) - 1810.;
            assert!(back > 0.18 && back < h);
            assert_eq!(view.advance([100., 2010., 5.], Some(2009.75), dt), 2009.75);
        }
        assert!((results[0] - results[2]).abs() < 1e-8);
    }

    #[test]
    fn alternating_stones_do_not_rock_the_camera() {
        let mut view = GroundFollow::default();
        view.advance([0.; 3], None, 0.);
        for i in 0..90 {
            let rock = if i % 2 == 0 { 0.25 } else { -0.25 };
            let eye = view.advance([0.05 * f64::from(i), 0., 0.], Some(rock), 1. / 60.);
            assert!(eye.abs() < 0.02);
        }
    }

    #[test]
    fn adventure_cycle_and_drone_controls() {
        let views = ["eyes", "chase", "drone", "map", "eyes"];
        for pair in views.windows(2) {
            assert_eq!(next_view(pair[0]), pair[1]);
        }
        let mut orbit = DroneOrbit::default();
        assert_eq!(orbit.pose(), (0., 0., 1.));
        orbit.rotate(-20., -50.);
        orbit.zoom(20.);
        let (yaw, pitch, scale) = orbit.pose();
        assert_eq!((yaw, pitch), (340., 22.));
        assert!((0.4..1.).contains(&scale));
    }

    #[test]
    fn drone_keeps_the_view_across_turns_until_recentered() {
        let mut orbit = DroneOrbit::default();
        orbit.rotate(-20., 12.);
        orbit.zoom(2.);
        let pose = orbit.pose();
        let displayed = orbit.bearing.heading(40., pose.0);
        orbit.bearing.hold(displayed, pose.0);
        assert_eq!(orbit.bearing.heading(220., pose.0), displayed);
        assert_eq!(orbit.pose(), pose);

        // A drag across north still works, even after another destination.
        orbit.rotate(35., 0.);
        let yaw = orbit.pose().0;
        assert_eq!(orbit.bearing.heading(220., yaw), 55.);
        orbit.bearing.hold(55., yaw);
        assert_eq!(orbit.bearing.heading(160., yaw), 55.);
        orbit = DroneOrbit::default();
        assert_eq!(orbit.bearing.heading(160., orbit.pose().0), 160.);
        assert_eq!(orbit.pose(), (0., 0., 1.));
    }

    #[test]
    fn slope_framing_is_gentle_symmetric_and_frame_rate_independent() {
        let run = |hz: usize, slope| {
            let mut view = SlopeFraming::default();
            for _ in 0..hz {
                view.advance(1. / hz as f32, slope, true, true);
            }
            view.0
        };
        assert_eq!(run(30, -0.9), 0.);
        let up = run(30, 8.);
        assert!((0.3..0.35).contains(&up));
        assert!((up + run(120, -8.)).abs() < 0.0001);
        assert_eq!(run(60, 15.), run(60, 65.));
    }

    #[test]
    fn crest_and_stop_ease_out_but_disabling_clears_the_offset() {
        let mut view = SlopeFraming::default();
        let up = view.advance(1., 15., true, true);
        let crest = view.advance(0.016, -15., true, true);
        assert!(crest > 0. && crest < up);
        assert!(view.advance(1., -15., true, true) < 0.);
        assert!(view.advance(6., -15., false, true).abs() < 0.003);
        view.advance(1., 15., true, true);
        assert_eq!(view.advance(0., 15., true, false), 0.);
        assert_eq!(view.advance(1., 0., true, true), 0.);
    }

    #[test]
    fn aerial_centres_in_the_clear_area_and_limits_long_routes() {
        let [top, bottom] = [0.15, 0.52];
        let ([x, z], distance) = aerial_frame([0.; 2], &[], &[], None, 0.46, [top, bottom], 52.);
        assert_eq!(x, 0.);
        let tilt = AERIAL_TILT.to_radians();
        let y =
            0.5 + z * tilt.sin() / (2. * (distance - z * tilt.cos()) * 26_f32.to_radians().tan());
        assert!((y - (top + bottom) * 0.5).abs() < 0.001);
        let (centre, zoom) = aerial_frame(
            [0.; 2],
            &[[-20., 0.], [0., 0.], [800., 0.]],
            &[[0.; 4], [800., 0., 0., 0.], [820., 0., 0., 0.]],
            Some(800.),
            0.46,
            [0., 1.],
            52.,
        );
        assert_eq!(centre, [90., 0.]);
        assert!(zoom > distance);
    }

    #[test]
    fn aerial_focus_stays_centered_even_at_maximum_tilt() {
        use crate::project::{camera_forward, camera_view_proj, project_css};
        let focus = glam::Vec3::new(2927., 2140., 1035.);
        for tilt in [AERIAL_TILT, MAX_TILT] {
            for heading in [0., 90., 215.] {
                let eye = focus
                    - camera_forward(heading, -tilt) * (AERIAL_HEIGHT / tilt.to_radians().sin());
                for (w, h) in [(390., 844.), (1280., 720.)] {
                    let matrix = camera_view_proj(eye, heading, -tilt, 55., w / h, 1., 80000.);
                    let (x, y) = project_css(matrix, focus, w, h).unwrap();
                    assert!((x - w / 2.).abs() < 0.1 && (y - h / 2.).abs() < 0.1);
                }
            }
        }
    }

    #[test]
    fn courtyard_keeps_the_door_visible_and_restores_the_trail_camera() {
        let [x, z] = pyren3d_terrain::aventure_atlas::records::HOSPICE_POS.map(|v| v as f32);
        assert_eq!(courtyard(x, z), 0.55);
        let [dx, dz] = pyren3d_terrain::aventure_atlas::records::HOSPICE_ACCESS[8];
        assert_eq!(courtyard(dx as f32, dz as f32), 0.9);
        assert_eq!(courtyard(x + 19., z), 0.275);
        assert_eq!(courtyard(x, z - 30.), 0.);
    }

    #[test]
    fn framing_tracks_elapsed_time_and_never_orbits_or_accumulates() {
        for hz in [24, 30, 60, 120] {
            let mut view = Panorama::default();
            let mut amount = 0.;
            for frame in 1..=12 * hz {
                amount = view.advance(1. / hz as f32, true, true);
                if frame == 4 * hz {
                    assert!((amount - 0.5).abs() < 0.001);
                }
            }
            assert_eq!(amount, 1.);
            assert!(view.advance(0.1, false, true) < 1.);
            for _ in 0..hz {
                amount = view.advance(1. / hz as f32, false, true);
            }
            assert_eq!(amount, 0.);
        }
    }

    #[test]
    fn switching_views_or_reducing_motion_clears_the_offset_immediately() {
        let mut view = Panorama::default();
        for _ in 0..40 {
            view.advance(0.1, true, true);
        }
        assert_eq!(view.advance(0., true, false), 0.);
        assert_eq!(view.advance(0.1, false, true), 0.);
    }
}
