//! One terrain camera for touch exploration, solo runs and live races.
use super::{App, Camera, CameraMode, Vec3};
use pyren3d_terrain::trail_mode::keys::SubMode;
use serde_json::Value;

pub(super) struct MobileMap {
    centre: Option<[f32; 2]>,
    heading: f32,
    tilt: f32,
    distance: f32,
}

impl Default for MobileMap {
    fn default() -> Self {
        Self {
            centre: None,
            heading: 0.,
            tilt: 60.,
            distance: 125.,
        }
    }
}

impl App {
    pub(super) fn touch_map(&mut self, v: &Value) {
        let race = self
            .race
            .as_ref()
            .filter(|s| s.overview)
            .and_then(|s| s.riders.first());
        if self.mobile.is_none()
            || (race.is_none() && (self.mode != CameraMode::Trail || !self.nav.overview()))
        {
            return;
        }
        let number = |key: &str| v[key].as_f64().unwrap_or_default() as f32;
        if v["tap"] == true {
            if self.race.is_none() && self.trail.sub == SubMode::FreeRun {
                self.trail_click(number("x"), number("y"));
            }
            return;
        }
        let [x, _, z] = self.trail.feet;
        let runner = race.map_or([x as f32, z as f32], |r| [r.x, r.z]);
        let Some(view) = &mut self.mobile else { return };
        if v["reset"] == true {
            view.centre = None;
        } else if v["scale"].is_number() {
            view.distance = (view.distance / number("scale").clamp(0.5, 2.)).clamp(18., 3200.);
            view.heading = (view.heading - number("rotation")).rem_euclid(360.);
            view.tilt = (view.tilt - number("dy") * 0.22).clamp(32., 82.);
        } else {
            // Convert CSS pixels at the focal plane to local east/north metres.
            let metres = 2. * view.distance * (MOBILE_FOV / 2.).to_radians().tan()
                / self.canvas.client_height().max(1) as f32;
            let right = -number("dx") * metres;
            let forward = number("dy") * metres / view.tilt.to_radians().sin();
            let (s, c) = view.heading.to_radians().sin_cos();
            let [x, z] = view.centre.unwrap_or(runner);
            view.centre = Some([x + c * right + s * forward, z - s * right + c * forward]);
        }
        self.nav.following = view.centre.is_none();
    }

    pub(super) fn mobile_camera(&self, x: f32, z: f32) -> Camera {
        let view = self.mobile.as_ref().expect("touch camera");
        let [x, z] = view.centre.unwrap_or([x, z]);
        let [x, _, z] = self.in_extent([x as f64, 0., z as f64]);
        let (x, z) = (x as f32, z as f32);
        let target = Vec3::new(x, self.ground_at(x, z), z);
        let mut eye =
            target - crate::project::camera_forward(view.heading, -view.tilt) * view.distance;
        // A ridge between the camera and focus must not hide the runner.
        for i in 1..=8 {
            let t = i as f32 / 8.;
            let p = target.lerp(eye, t);
            eye.y = eye
                .y
                .max(target.y + (self.ground_at(p.x, p.z) + 0.4 - target.y) / t);
        }
        let run = (eye.x - target.x).hypot(eye.z - target.z);
        // Keep the focus above the expanded bottom sheet, without moving
        // the eye or changing the terrain point used for picking.
        let shift = if self.canvas.has_attribute("data-sheet") {
            11.
        } else {
            0.
        };
        Camera {
            position: eye,
            heading_deg: view.heading,
            pitch_deg: ((target.y - eye.y).atan2(run).to_degrees() - shift).max(-88.),
            fov_y_deg: MOBILE_FOV,
        }
    }
}

const MOBILE_FOV: f32 = 52.;
