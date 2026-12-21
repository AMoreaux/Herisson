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

    pub(super) fn nav_profile(&self, line: &[[f64; 2]]) -> Vec<[f64; 3]> {
        match &self.trail.adventure {
            Some(a) => self.nav_profile_for(line, &a.physio.run).0,
            None => self.exploration_profile(line),
        }
    }

    pub(super) fn nav_profile_for(
        &self,
        line: &[[f64; 2]],
        run: &pyren3d_terrain::sortie::sim::Sortie,
    ) -> (Vec<[f64; 3]>, pyren3d_terrain::aventure::Supplies) {
        self.nav_profile_along(line, &mut run.clone(), |_, _, _, _| {})
    }

    pub(super) fn nav_profile_along(
        &self,
        line: &[[f64; 2]],
        run: &mut pyren3d_terrain::sortie::sim::Sortie,
        mut sample: impl FnMut(
            [f64; 2],
            bool,
            &mut pyren3d_terrain::sortie::sim::Sortie,
            &pyren3d_terrain::aventure::Supplies,
        ),
    ) -> (Vec<[f64; 3]>, pyren3d_terrain::aventure::Supplies) {
        let mut supplies = pyren3d_terrain::aventure::Supplies::new(run);
        // A known spring can already be within reach before the first step.
        if let Some(&[x, y]) = line.first() {
            let swimming = self
                .trail_state
                .areas
                .as_ref()
                .is_some_and(|areas| areas.flags_at(x, y).water);
            sample([x, y], swimming, run, &supplies);
        }
        let mut profile = vec![[0.; 3]];
        let (mut length, mut climb, mut seconds) = (0., 0., 0.);
        for pair in line.windows(2) {
            let [x, y] = pair[0];
            let [u, v] = pair[1];
            let len = (x - u).hypot(y - v);
            let heading = (u - x).atan2(v - y).to_degrees();
            let steps = (len / 3.).ceil().max(1.) as usize;
            let mut last = self.trail_ground_at(x, y);
            for k in 1..=steps {
                let f = k as f64 / steps as f64;
                let (a, b) = (x + (u - x) * f, y + (v - y) * f);
                let height = self.trail_ground_at(a, b);
                let delta = height - last;
                let ds = len / steps as f64;
                let flags = self
                    .trail_state
                    .areas
                    .as_ref()
                    .map(|areas| areas.flags_at(a, b))
                    .unwrap_or_default();
                let slope = pyren3d_terrain::trail_mode::speed::slope_along(
                    a - (u - x) / (2. * steps as f64),
                    b - (v - y) / (2. * steps as f64),
                    heading,
                    &|x, y| self.trail_surface(x, y),
                )
                .unwrap_or(delta / ds.max(1e-6));
                let wx = self.weather.at(height);
                let at = {
                    use pyren3d_terrain::{
                        physio::{
                            materiel::ground_at,
                            model::{m_tech, Conditions, Surface},
                            params::Params,
                        },
                        weather,
                    };
                    let surface = if flags.glacier {
                        Surface::Glacier
                    } else if flags.scree {
                        Surface::Scree
                    } else if flags.bare_rock {
                        Surface::Rock
                    } else {
                        Surface::Normal
                    };
                    let difficulty = self
                        .trail
                        .snap_index
                        .as_ref()
                        .and_then(|(_, index)| index.nearest([a, b], 3.))
                        .and_then(|c| self.trail_state.trails.get(c.way))
                        .map(|t| t.difficulty);
                    let base = weather::m_tech_with_grip(
                        Params::v1(),
                        weather::MeteoParams::v1(),
                        difficulty,
                        surface,
                        wx.map(|w| w.grip()).unwrap_or_default(),
                    );
                    let ground =
                        ground_at(a, b, &|x, y| Some(self.trail_ground_at(x, y)), flags, false);
                    let impact = run.gear_eval(ground, height);
                    let exempt = self
                        .trail
                        .adventure
                        .as_ref()
                        .and_then(|adventure| adventure.approach.as_ref())
                        .is_some_and(|path| path.allows([a, b], &impact));
                    supplies.gear.sample(impact, length + f * len, exempt);
                    run.rt.mods = weather::physio_modifiers(Default::default(), wx.as_ref());
                    run.rt.mods.trail = Some(
                        m_tech(Params::v1(), difficulty, surface) > 1.
                            || !matches!(difficulty, Some(pyren3d_terrain::Difficulty::Unrated)),
                    );
                    run.rt.mods.v_max_mps = impact.v_max;
                    run.rt.mods.walk_only = impact.walk_only;
                    run.apply_lighting();
                    run.rt.mods.wind_alignment = wx.map(|w| w.wind_alignment(heading));
                    if let Some(h) = run.rt.hydration.as_mut() {
                        h.apparent_c = wx.map(|w| w.apparent_c);
                    }
                    if let Some(t) = run.rt.thermal.as_mut() {
                        t.weather = wx
                            .as_ref()
                            .map(pyren3d_terrain::physio::thermique::ThermalWeather::of);
                    }
                    Conditions {
                        slope,
                        altitude_m: height,
                        moving: true,
                        m_tech: run.gear_tech(base, impact, surface, wx.is_some_and(|w| w.wet)),
                    }
                };
                seconds += supplies.project_leg(run, at, [a, b, height], ds);
                sample([a, b], flags.water, run, &supplies);
                climb += delta.max(0.);
                last = height;
            }
            length += len;
            profile.push([length, climb, seconds]);
        }
        // The GPS interpolates backwards from the destination.
        profile.reverse();
        for [d, h, t] in &mut profile {
            *d = length - *d;
            *h = climb - *h;
            *t = seconds - *t;
        }
        (profile, supplies)
    }

    pub(super) fn stop_walk(&mut self) {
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
        let start = self.nav.perf.as_ref().map(|_| super::now_ms());
        let profile = self.nav_profile(&line);
        if let (Some(perf), Some(t)) = (&mut self.nav.perf, start) {
            perf.profile.record(super::now_ms() - t);
            perf.route_points = line.len();
            perf.profile_samples = profile.len();
        }
        if self.mobile.is_some() {
            self.touch_map(&serde_json::json!({"reset":true}));
        }
        self.nav.profile = profile;
        self.nav.name = name;
        self.nav.exploration.paused = false;
        self.clear_gps_ribbon();
        self.trail.walk.start(&mut self.trail.free, line.clone());
        self.nav.route = line;
    }

    pub(super) fn nav_reset(&mut self) {
        self.nav = Navigation::default();
        if self.mobile.is_some() && self.trail.sub.keyboard() {
            self.mobile = Some(Default::default());
            self.nav_select(if self.trail.adventure.is_some() {
                "drone"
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
        self.nav_select(match self.nav_camera() {
            "orbit" => "chase",
            "chase" if self.trail.adventure.is_some() => "eyes",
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
        if self.trail.adventure.is_some() && kind == "free" {
            return;
        }
        let next = match kind {
            "map" => View::Map,
            "drone" if self.mobile.is_some() || self.trail.sub == SubMode::Realistic => View::Drone,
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
        self.nav_select(if self.mobile.is_some() {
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
