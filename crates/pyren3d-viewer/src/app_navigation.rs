//! A camera change never starts or ends a Trail session. Map and free view
//! borrow the terrain gestures while the same runner continues to advance.
use super::{app_map, App, Camera, CameraMode, MapState, Vec3, FLIGHT_FOV_DEG};
use pyren3d_terrain::trail_mode::keys::SubMode;

#[derive(Default, Clone, Copy, PartialEq, Eq)]
pub(super) enum View {
    #[default]
    Orbit,
    Chase,
    Drone,
    Free,
    Map,
}

struct ViewTransition {
    from: Camera,
    progress: f32,
    target_heading: f32,
}

#[derive(Default)]
pub(super) struct Navigation {
    pub view: View,
    pub drone: crate::adventure_camera::DroneOrbit,
    pub details: crate::adventure_camera::Details,
    back: Option<&'static str>,
    pub following: bool,
    pub manual_zoom: bool,
    pub layers: super::app_map_layers::Layers,
    pub destination: Option<Camera>,
    transition: Option<ViewTransition>,
    pub perf: Option<Box<crate::exploration_perf::ExplorationPerf>>,
    pub exploration: pyren3d_terrain::trail_mode::exploration::Exploration,
    /// Local to this outing. Camera changes and new targets keep the rate.
    pub speed_index: usize,
    pub route: Vec<[f64; 2]>,
    pub name: String,
    // Cumulative remaining distance, ascent, time and descent at each bend, end first.
    profile: Vec<[f64; 4]>,
}

impl Navigation {
    pub fn cut(&mut self) {
        self.transition = None;
    }

    pub fn detached(&self) -> bool {
        matches!(self.view, View::Map | View::Free)
    }
    pub fn overview(&self) -> bool {
        self.view == View::Map
    }
    pub fn route_length(&self) -> Option<f64> {
        self.profile.last().map(|point| point[0])
    }

    pub fn remaining(&self, distance: f64) -> (f64, f64, f64) {
        let i = self.profile.partition_point(|p| p[0] < distance);
        let Some(&[d, h, t, descent]) = self.profile.get(i) else {
            return self
                .profile
                .last()
                .map_or((0., 0., 0.), |p| (p[1], p[2], p[3]));
        };
        if i == 0 {
            return (0., 0., 0.);
        }
        let [last, up, time, down] = self.profile[i - 1];
        let f = (distance - last) / (d - last).max(1e-6);
        (
            up + (h - up) * f,
            time + (t - time) * f,
            down + (descent - down) * f,
        )
    }
}

impl pyren3d_terrain::aventure::ForecastTerrain for App {
    fn elevation(&self, x: f64, y: f64) -> f64 {
        self.adventure_ground(x, y)
    }

    fn surface_height(&self, x: f64, y: f64) -> Option<f32> {
        pyren3d_terrain::aventure::reference_height(&self.layout, &self.heights, x, y)
            .map(|h| h as f32)
    }

    fn trail_bed(&self, x: f64, y: f64) -> Option<pyren3d_terrain::trail_mode::tread::Bed> {
        self.trail_state.walking_paths(&self.layout).bed(x, y)
    }

    fn flags(&self, x: f64, y: f64) -> pyren3d_terrain::AreaFlags {
        self.trail_state
            .areas
            .as_ref()
            .map(|areas| areas.footing(x, y))
            .unwrap_or_default()
    }

    fn difficulty(&self, point: [f64; 2]) -> Option<pyren3d_terrain::Difficulty> {
        self.trail
            .snap_index
            .as_ref()
            .and_then(|(_, index)| index.nearest(point, 3.))
            .and_then(|c| self.trail_state.trails.get(c.way))
            .map(|t| t.difficulty)
    }

    fn weather(&self, height: f64) -> Option<pyren3d_terrain::weather::Conditions> {
        self.weather.at(height)
    }

    fn first_approach(&self) -> Option<&pyren3d_terrain::aventure_atlas::FirstApproach> {
        self.trail.adventure.as_ref()?.approach.as_ref()
    }
}

impl App {
    /// Test the projected body before the terrain. A double click on the
    /// runner must not issue two tiny GPS trips or cancel the current one.
    pub(super) fn nav_hit_runner(&self, x: f32, y: f32) -> bool {
        if self.trail.eye_pitch.is_some() || self.nav.detached() {
            return false;
        }
        let eye = self.camera.position;
        let (vp, _) = self
            .camera
            .matrices(self.gpu_aspect(), self.ground_at(eye.x, eye.z));
        let [a, h, b] = self.trail.feet;
        let centre = Vec3::new(a as f32, h as f32 + 0.9, b as f32);
        let height = self.canvas.client_height() as f32;
        let scale = height
            / (2.
                * (0.5 * self.camera.fov_y_deg.to_radians()).tan()
                * eye.distance(centre).max(1.));
        crate::project::project_css(vp, centre, self.canvas.client_width() as f32, height)
            .is_some_and(|(u, v)| (x - u).abs() < 0.26 * scale && (y - v).abs() < 0.87 * scale)
    }

    pub(super) fn refresh_adventure_eta(&mut self) {
        if self.trail.free.target.is_some() {
            self.nav.profile = self.nav_profile(&self.nav.route);
        }
    }

    pub(super) fn nav_profile(&self, line: &[[f64; 2]]) -> Vec<[f64; 4]> {
        match &self.trail.adventure {
            Some(a) => self.nav_profile_for(line, &a.physio.run).0,
            None => self
                .exploration_profile(line)
                .into_iter()
                .map(|[d, up, seconds]| [d, up, seconds, 0.])
                .collect(),
        }
    }

    pub(super) fn nav_profile_for(
        &self,
        line: &[[f64; 2]],
        run: &pyren3d_terrain::sortie::sim::Sortie,
    ) -> (Vec<[f64; 4]>, pyren3d_terrain::aventure::Supplies) {
        self.nav_profile_along(line, &mut run.clone(), |_, _, _, _| {})
    }

    pub(super) fn nav_profile_along(
        &self,
        line: &[[f64; 2]],
        run: &mut pyren3d_terrain::sortie::sim::Sortie,
        sample: impl FnMut(
            [f64; 2],
            bool,
            &mut pyren3d_terrain::sortie::sim::Sortie,
            &pyren3d_terrain::aventure::Supplies,
        ),
    ) -> (Vec<[f64; 4]>, pyren3d_terrain::aventure::Supplies) {
        pyren3d_terrain::aventure::forecast_profile(self, line, run, sample)
    }

    pub(super) fn stop_walk(&mut self) {
        if let Some(a) = &mut self.trail.adventure {
            a.follow = None;
            a.rendezvous = None;
        }
        self.clear_gps_ribbon();
        self.trail.free.target = None;
        self.trail.walk = Default::default();
        self.nav.exploration.paused = false;
        self.nav.name.clear();
        self.nav.route.clear();
        self.nav.profile.clear();
    }

    pub(super) fn aerial_frame(&self, fov: f32) -> ([f32; 2], f32) {
        let [x, _, z] = self.trail.feet;
        let bounds = if self.mobile.is_some() {
            self.canvas
                .get_attribute("data-map-window")
                .and_then(|v| {
                    let (top, bottom) = v.split_once(',')?;
                    Some([top.parse().ok()?, bottom.parse().ok()?])
                })
                .unwrap_or([0.16, 0.82])
        } else {
            [0.14, 0.68]
        };
        crate::adventure_camera::aerial_frame(
            [x as f32, z as f32],
            &self.nav.route,
            &self.nav.profile,
            self.trail.walk.remaining(&self.trail.free),
            self.gpu_aspect(),
            bounds,
            fov,
        )
    }

    pub(super) fn frame_adventure_map(&mut self) {
        let ([x, z], distance) = self.aerial_frame(FLIGHT_FOV_DEG);
        let tilt = crate::adventure_camera::AERIAL_TILT.to_radians();
        let y = self.trail.feet[1] as f32;
        self.camera.position = Vec3::new(x, y + distance * tilt.sin(), z - distance * tilt.cos());
    }

    pub(super) fn nav_start(&mut self, line: Vec<[f64; 2]>, name: String) {
        self.nav_start_walk(line, name, false);
    }

    pub(super) fn nav_start_walk(&mut self, line: Vec<[f64; 2]>, name: String, to_point: bool) {
        if let Some(a) = &mut self.trail.adventure {
            a.follow = None;
            a.rendezvous = None;
        }
        if to_point && self.nav.view == View::Drone {
            let displayed = self.camera.heading_deg;
            if let Some(view) = &mut self.mobile {
                view.drone_bearing.hold(displayed, view.drone_orbit().0);
            } else {
                let drone = &mut self.nav.drone;
                drone.bearing.hold(displayed, drone.pose().0);
            }
        } else if self.mobile.is_some() {
            self.touch_map(&serde_json::json!({"reset":true}));
        } else {
            self.nav.drone.bearing = Default::default();
        }
        self.nav.name = name;
        self.nav.exploration.paused = false;
        self.replace_walk_line(line);
    }

    // Updates from a moving player must not reset the map or the camera.
    pub(super) fn replace_walk_line(&mut self, line: Vec<[f64; 2]>) {
        let start = self.nav.perf.as_ref().map(|_| super::now_ms());
        let profile = self.nav_profile(&line);
        if let (Some(perf), Some(t)) = (&mut self.nav.perf, start) {
            perf.profile.record(super::now_ms() - t);
            perf.route_points = line.len();
            perf.profile_samples = profile.len();
        }
        self.nav.profile = profile;
        self.clear_gps_ribbon();
        self.trail.walk.start(&mut self.trail.free, line.clone());
        self.nav.route = line;
    }

    // trail_enter runs before switch_mode enables camera selection.
    pub(super) fn start_adventure_camera(&mut self) {
        self.nav_select("drone");
        self.nav.transition = None;
    }

    pub(super) fn nav_reset(&mut self) {
        self.nav = Navigation::default();
        if self.mobile.is_some() && self.trail.sub.keyboard() {
            self.mobile = Some(Default::default());
            self.nav_select(if self.trail.adventure.is_some() {
                "chase"
            } else {
                "map"
            });
            self.nav.transition = None;
            self.nav.destination = None;
            return;
        }
        self.nav.view = View::Chase;
        self.trail.eye_pitch = None;
        self.map = MapState::new();
        crate::overlay::sync_view_buttons(CameraMode::Trail);
    }

    pub(super) fn nav_camera(&self) -> &'static str {
        if self.trail.eye_pitch.is_some() {
            return "eyes";
        }
        match self.nav.view {
            View::Orbit => "orbit",
            View::Chase => "chase",
            View::Drone => "drone",
            View::Map => "map",
            View::Free => "free",
        }
    }

    pub(super) fn nav_cycle(&mut self) {
        if self.trail.adventure.is_some() {
            self.nav_select(crate::adventure_camera::next_view(self.nav_camera()));
            return;
        }
        self.nav_select(match self.nav_camera() {
            "orbit" => "chase",
            "chase" => "free",
            "free" => "eyes",
            _ => "orbit",
        });
    }

    pub(super) fn nav_select(&mut self, mut kind: &str) {
        if self.mode != CameraMode::Trail || !self.trail.sub.keyboard() {
            return;
        }
        self.interrupt_shot();
        let adventure = self.trail.adventure.is_some();
        if kind == "trail" {
            if !self.nav.overview() {
                return;
            }
            kind = self
                .nav
                .back
                .unwrap_or(if adventure { "chase" } else { "orbit" });
        }
        if kind == "center" && self.mobile.is_some() {
            self.touch_map(&serde_json::json!({"reset":true}));
            return;
        }
        if kind == "center" {
            kind = if self.nav.overview() {
                "map"
            } else if adventure && self.nav.view == View::Drone {
                "drone"
            } else if adventure {
                "chase"
            } else {
                "orbit"
            };
        }
        if adventure && kind == "orbit" {
            kind = "chase";
        }
        if adventure && kind == "free" {
            return;
        }
        let next = match kind {
            "map" => View::Map,
            "drone"
                if adventure || self.mobile.is_some() || self.trail.sub == SubMode::Realistic =>
            {
                View::Drone
            }
            "free" => View::Free,
            "orbit" => View::Orbit,
            "chase" | "eyes" => View::Chase,
            _ => return,
        };
        let prev = self.nav.view;
        if next == View::Map && prev != View::Map {
            self.nav.back = Some(self.nav_camera());
        }
        self.stop_motion();
        self.flight = None;
        self.map = MapState::new();
        self.nav.manual_zoom = false;
        if next != View::Map {
            self.nav.layers = Default::default();
        }
        self.nav.view = next;
        if next == View::Drone {
            self.nav.drone = Default::default();
        }
        self.nav.following = matches!(next, View::Map | View::Drone);
        self.nav.destination = None;
        self.discover.descent = None;
        self.nav.transition = ((self.mobile.is_none()
            || (self.trail.adventure.is_some() && (next == View::Map || prev == View::Map)))
            && !app_map::reduced_motion())
        .then_some(ViewTransition {
            from: self.camera,
            progress: 0.,
            target_heading: self.camera.heading_deg,
        });
        self.trail.eye_pitch = (kind == "eyes").then_some(0.);
        if let Some(view) = &mut self.mobile {
            view.recenter();
            if next == View::Map && self.trail.adventure.is_some() {
                view.aerial();
            }
        }
        let camera = &mut self.trail.camera;
        if matches!(next, View::Chase | View::Drone) {
            camera.heading = self.trail.heading;
            camera.yaw_offset = 0.;
        } else if next == View::Orbit && prev == View::Chase {
            camera.heading = f64::from(self.camera.heading_deg);
            camera.yaw_offset = 0.;
        }
        camera.snap();
        crate::overlay::sync_view_buttons(if next == View::Map {
            CameraMode::Flight
        } else {
            CameraMode::Trail
        });
        if self.nav.detached() {
            let (pitch, height, heading) = if next == View::Map {
                if self.trail.adventure.is_some() {
                    (
                        crate::adventure_camera::AERIAL_TILT,
                        crate::adventure_camera::AERIAL_HEIGHT,
                        0_f32,
                    )
                } else {
                    (73_f32, 240_f32, 0_f32)
                }
            } else {
                (38., 48., self.camera.heading_deg)
            };
            let back = height / pitch.to_radians().tan();
            let a = heading.to_radians();
            let [x, y, z] = self.trail.feet;
            self.camera = Camera {
                position: Vec3::new(
                    x as f32 - back * a.sin(),
                    y as f32 + height,
                    z as f32 - back * a.cos(),
                ),
                heading_deg: heading,
                pitch_deg: -pitch,
                fov_y_deg: FLIGHT_FOV_DEG,
            };
            self.camera = self.map_entry_camera(self.camera);
        }
    }

    pub(super) fn return_from_teleport(&mut self) {
        self.nav_select(if self.trail.adventure.is_some() {
            "chase"
        } else if self.mobile.is_some() {
            "drone"
        } else {
            "orbit"
        });
        self.nav.transition = None;
    }

    // Keep an unblended camera for gestures, and blend only the rendered pose.
    pub(super) fn blend_view(&mut self, dt: f32) {
        if let Some(mut transition) = self.nav.transition.take() {
            let from = transition.from;
            let t = (transition.progress + dt / 0.55).min(1.);
            let f = t * t * (3. - 2. * t);
            let to = self.camera;
            self.camera.position = from.position.lerp(to.position, f);
            // Unwrap the moving target from its last bearing. Recomputing the
            // shortest arc from the start would flip sides at a half turn.
            transition.target_heading =
                super::lerp_deg(transition.target_heading, to.heading_deg, 1.);
            self.camera.heading_deg =
                from.heading_deg + (transition.target_heading - from.heading_deg) * f;
            self.camera.pitch_deg = from.pitch_deg + (to.pitch_deg - from.pitch_deg) * f;
            self.camera.fov_y_deg = from.fov_y_deg + (to.fov_y_deg - from.fov_y_deg) * f;
            let p = self.camera.position;
            let ground = self.trail_ground_at(p.x.into(), p.z.into()) as f32;
            self.camera.position.y = p.y.max(ground + 1.);
            transition.progress = t;
            self.nav.transition = (t < 1.).then_some(transition);
            self.nav.destination = (t < 1.).then_some(to);
        }
    }

    pub(super) fn request_view(&mut self, target: CameraMode) {
        if self.mode == CameraMode::Trail && self.trail.sub.keyboard() {
            match target {
                CameraMode::Trail if self.nav.overview() => self.nav_select("trail"),
                CameraMode::Flight if !self.nav.overview() => self.nav_select("map"),
                _ => {}
            }
        } else if target == self.mode || !self.sortie_guard() {
            self.switch_mode(target);
        }
    }
}
