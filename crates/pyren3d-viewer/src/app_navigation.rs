//! A camera change never starts or ends a Trail session. Map and free view
//! borrow the terrain gestures while the same runner continues to advance.
use super::{app_map, App, Camera, CameraMode, MapState, Vec3, FLIGHT_FOV_DEG};
use pyren3d_terrain::trail_mode::{keys::SubMode, speed::runner_speed};

#[derive(Default, Clone, Copy, PartialEq, Eq)]
pub(super) enum View {
    #[default]
    Orbit,
    Chase,
    Drone,
    Free,
    Map,
}

#[derive(Default)]
pub(super) struct Navigation {
    pub view: View,
    back: Option<&'static str>,
    pub following: bool,
    pub destination: Option<Camera>,
    transition: Option<(Camera, f32)>,
    pub paused: bool,
    pub route: Vec<[f64; 2]>,
    pub name: String,
    pub revision: u64,
    // Cumulative remaining distance, ascent and time at each bend, end first.
    profile: Vec<[f64; 3]>,
}

impl Navigation {
    pub fn detached(&self) -> bool {
        matches!(self.view, View::Map | View::Free)
    }
    pub fn overview(&self) -> bool {
        self.view == View::Map
    }
    pub fn remaining(&self, distance: f64) -> (f64, f64) {
        let i = self.profile.partition_point(|p| p[0] < distance);
        let Some(&[d, h, t]) = self.profile.get(i) else {
            return self.profile.last().map_or((0., 0.), |p| (p[1], p[2]));
        };
        if i == 0 {
            return (0., 0.);
        }
        let [last, up, time] = self.profile[i - 1];
        let f = (distance - last) / (d - last).max(1e-6);
        (up + (h - up) * f, time + (t - time) * f)
    }
}

impl App {
    pub(super) fn nav_passable(&self, line: &[[f64; 2]], trail: bool) -> bool {
        use pyren3d_terrain::trail_mode::spec::MAX_SLOPE_DEG;
        let point = |[x, y]: [f64; 2]| glam::Vec2::new(x as f32, y as f32);
        line.windows(2).all(|pair| {
            let (a, b) = (point(pair[0]), point(pair[1]));
            let len = a.distance(b);
            if len < 0.001 {
                return true;
            }
            if !trail && self.waterways.crosses(a, b) {
                return false;
            }
            let n = (len / 5.).ceil() as usize;
            let mut last = None;
            for k in 0..=n {
                let q = a.lerp(b, k as f32 / n as f32);
                let (x, y) = (q.x as f64, q.y as f64);
                if !self.bounds.contains(x, y)
                    || self.trail_state.areas.as_ref().is_some_and(|areas| {
                        areas.in_water(x, y) && !(trail && self.trail_state.channels.in_water(x, y))
                    })
                {
                    return false;
                }
                let Some(z) = self.sampler()(x, y) else {
                    return false;
                };
                if last.is_some_and(|h: f32| {
                    ((z - h).abs() * n as f32 / len).atan().to_degrees() > MAX_SLOPE_DEG as f32
                }) {
                    return false;
                }
                last = Some(z);
            }
            true
        })
    }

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

    pub(super) fn nav_start(&mut self, line: Vec<[f64; 2]>, name: String) {
        let mut profile = vec![[0.; 3]];
        let (mut length, mut climb, mut seconds) = (0., 0., 0.);
        for pair in line.windows(2).rev() {
            let [x, y] = pair[0];
            let [u, v] = pair[1];
            let len = (x - u).hypot(y - v);
            let steps = (len / 10.).ceil().max(1.) as usize;
            let mut last = self.trail_ground_at(x, y);
            for k in 1..=steps {
                let f = k as f64 / steps as f64;
                let (a, b) = (x + (u - x) * f, y + (v - y) * f);
                let height = self.trail_ground_at(a, b);
                let delta = height - last;
                let ds = len / steps as f64;
                let ice = self
                    .trail_state
                    .areas
                    .as_ref()
                    .is_some_and(|p| p.in_glacier(a, b));
                seconds += ds / runner_speed(delta / ds.max(1e-6), false, ice, false);
                climb += delta.max(0.);
                last = height;
            }
            length += len;
            profile.push([length, climb, seconds]);
        }
        if self.mobile.is_some() {
            self.touch_map(&serde_json::json!({"reset":true}));
        }
        self.nav.profile = profile;
        self.nav.name = name;
        self.nav.paused = false;
        self.nav.revision += 1;
        self.trail.walk.start(&mut self.trail.free, line.clone());
        self.nav.route = line;
    }

    pub(super) fn nav_reset(&mut self) {
        self.nav = Navigation::default();
        if self.mobile.is_some() && self.trail.sub.keyboard() {
            self.mobile = Some(Default::default());
            self.nav_select("map");
            self.nav.transition = None;
            self.nav.destination = None;
            return;
        }
        self.nav.view = if self.trail.sub == SubMode::FreeRun {
            View::Orbit
        } else {
            View::Chase
        };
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
        if kind == "trail" {
            if !self.nav.overview() {
                return;
            }
            kind = self.nav.back.unwrap_or("orbit");
        }
        if kind == "center" && self.mobile.is_some() {
            self.touch_map(&serde_json::json!({"reset":true}));
            return;
        }
        if kind == "center" {
            kind = if self.nav.overview() { "map" } else { "orbit" };
        }
        let next = match kind {
            "map" => View::Map,
            "drone" if self.mobile.is_some() => View::Drone,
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
        self.nav.view = next;
        self.nav.following = matches!(next, View::Map | View::Drone);
        self.nav.destination = None;
        self.discover.descent = None;
        self.nav.transition =
            (self.mobile.is_none() && !app_map::reduced_motion()).then_some((self.camera, 0.));
        self.trail.eye_pitch = (kind == "eyes").then_some(0.);
        if let Some(view) = &mut self.mobile {
            view.recenter();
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
                (73_f32, 240_f32, 0_f32)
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

    // Keep an unblended camera for gestures, and blend only the rendered pose.
    pub(super) fn blend_view(&mut self, dt: f32) {
        if let Some((from, t)) = self.nav.transition {
            let t = (t + dt / 0.55).min(1.);
            let f = t * t * (3. - 2. * t);
            let to = self.camera;
            self.camera.position = from.position.lerp(to.position, f);
            self.camera.heading_deg = super::lerp_deg(from.heading_deg, to.heading_deg, f);
            self.camera.pitch_deg = from.pitch_deg + (to.pitch_deg - from.pitch_deg) * f;
            self.camera.fov_y_deg = from.fov_y_deg + (to.fov_y_deg - from.fov_y_deg) * f;
            let p = self.camera.position;
            self.camera.position.y = p.y.max(self.ground_at(p.x, p.z) + 1.);
            self.nav.transition = (t < 1.).then_some((from, t));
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
        } else if target == self.mode
            || !self.sortie_guard(super::app_sortie::Deferred::Mode(target))
        {
            self.switch_mode(target);
        }
    }
}
