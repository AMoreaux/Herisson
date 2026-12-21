//! Project journal geometry with the same camera as the terrain. No geometry
//! or DOM work in navigation mode. Reuse the paths while the camera is still.
use super::{project_css, App, Mat4, Vec3};
use serde_json::Value;
use std::fmt::Write;

#[derive(Default)]
pub(super) struct Layers {
    paths: Vec<(web_sys::Element, Vec<Vec<Vec3>>)>,
    last: Option<(Mat4, f32, f32)>,
}

impl Layers {
    pub fn is_empty(&self) -> bool {
        self.paths.is_empty()
    }

    pub fn draw(&mut self, matrix: Mat4, w: f32, h: f32) {
        let frame = (matrix, w, h);
        if self.paths.is_empty() || self.last == Some(frame) {
            return;
        }
        self.last = Some(frame);
        for (element, lines) in &self.paths {
            let mut path = String::new();
            for line in lines {
                let mut start = true;
                for &point in line {
                    if let Some((x, y)) = project_css(matrix, point, w, h) {
                        let op = if start { 'M' } else { 'L' };
                        let _ = write!(path, "{op}{x:.1} {y:.1}");
                        start = false;
                    } else {
                        start = true;
                    }
                }
            }
            let _ = element.set_attribute("d", &path);
        }
    }
}

impl App {
    pub(super) fn set_map_layers(&mut self, data: &Value) {
        self.nav.layers = Layers::default();
        let Some(doc) = web_sys::window().and_then(|w| w.document()) else {
            return;
        };
        for id in ["heat", "hot", "fauna", "trails", "past", "live", "daily"] {
            let Some(lines) = data[id].as_array() else {
                continue;
            };
            let Some(element) = doc.get_element_by_id(&format!("av-layer-{id}")) else {
                continue;
            };
            let geometry = lines
                .iter()
                .filter_map(Value::as_array)
                .map(|line| {
                    line.iter()
                        .filter_map(|p| {
                            let x = p[0].as_f64()? as f32;
                            let z = p[1].as_f64()? as f32;
                            Some(Vec3::new(x, self.ground_at(x, z) + 1., z))
                        })
                        .collect()
                })
                .collect();
            self.nav.layers.paths.push((element, geometry));
        }
    }
}

impl App {
    pub(super) fn focus_expedition(&mut self, bounds: [f64; 4]) {
        let [left, south, right, north] = bounds;
        let [x, _, z] = self.in_extent([(left + right) * 0.5, 0., (south + north) * 0.5]);
        let centre = [x as f32, z as f32];
        let span =
            ((right - left) as f32 / self.gpu_aspect().max(0.1)).max((north - south) as f32 / 0.62);
        let distance = (span * 1.5).clamp(280., 6200.);
        self.stop_motion();
        self.nav.manual_zoom = true;
        self.nav.following = false;
        if let Some(view) = &mut self.mobile {
            view.show_expedition(centre, distance);
        } else {
            let tilt = crate::adventure_camera::AERIAL_TILT;
            let [x, z] = centre;
            self.camera.heading_deg = 0.;
            self.camera.pitch_deg = -tilt;
            self.camera.position = Vec3::new(x, self.ground_at(x, z), z)
                - crate::project::camera_forward(0., -tilt) * distance;
        }
    }
}
