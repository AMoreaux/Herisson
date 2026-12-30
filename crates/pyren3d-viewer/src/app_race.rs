//! A remote race is read-only for the renderer. The camera, bodies and light
//! borrow the normal terrain pipeline without moving or broadcasting a solo run.
use super::{App, Camera};
use crate::race_camera;
use crate::race_gate::{Gate, GatePosition};
use glam::Vec3;
use pyren3d_terrain::weather::{
    conditions_at, Conditions, MeteoParams, ScenarioId, Source, WeatherSeries,
};
use serde::Deserialize;

#[derive(Deserialize)]
pub(super) struct Rider {
    pub bib: usize,
    pub x: f32,
    pub z: f32,
    pub heading: f32,
    pub speed: f32,
    pub jacket: bool,
    pub poles: bool,
    pub flasks: usize,
    pub gesture: Option<serde_json::Value>,
}

#[derive(Deserialize)]
pub(super) struct Broadcast {
    pub riders: Vec<Rider>,
    pub station: Option<crate::buildings::aid::Trace>,
    #[serde(default)]
    pub fruit: bool,
    pub drone: bool,
    #[serde(default)]
    pub overview: bool,
    #[serde(default)]
    pub eyes: bool,
    #[serde(rename = "cameraHeading")]
    camera_heading: Option<f32>,
    pub ceremony: bool,
    #[serde(default, rename = "startShot")]
    start_shot: bool,
    #[serde(rename = "finishShot")]
    finish_shot: Option<f32>,
    pub(super) gate: Option<GatePosition>,
    #[serde(skip)]
    guide: Vec<[f64; 2]>,
    pub at: f64,
    pub elapsed: f64,
    pub evolving: bool,
    #[serde(default)]
    pub solo: bool,
    pub weather: Option<String>,
}

impl Broadcast {
    pub fn weather(&self, elevation: f64) -> Conditions {
        let p = MeteoParams::v1();
        let id = if self.evolving {
            ScenarioId::AverseOrageuse
        } else if self.weather.as_deref() == Some("heat") {
            ScenarioId::Chaud
        } else {
            ScenarioId::BeauFroid
        };
        let values = if self.evolving {
            thread_local! { static SERIES: WeatherSeries = WeatherSeries::scenario(ScenarioId::AverseOrageuse, -40500); }
            SERIES.with(|series| series.sample(&p.evolution, self.elapsed, None).values())
        } else {
            id.scenario().values
        };
        conditions_at(p, &values, Source::Scenario(id), elevation)
    }
}

impl App {
    fn race_labels(&self, vp: glam::Mat4, scene: &Broadcast) {
        use std::fmt::Write;
        let Some(labels) = self
            .canvas
            .owner_document()
            .and_then(|doc| doc.get_element_by_id("aneto-labels"))
        else {
            return;
        };
        let w = self.canvas.client_width() as f32;
        let h = self.canvas.client_height() as f32;
        let mut visible: Vec<(f32, f32)> = Vec::new();
        let mut style = String::new();
        for r in scene.riders.iter().skip(usize::from(scene.eyes)) {
            let head = Vec3::new(r.x, self.ground_at(r.x, r.z) + 1.98, r.z);
            if !scene.overview && self.camera.position.distance(head) > 95. {
                continue;
            }
            let Some((x, mut y)) = crate::project::project_css(vp, head, w, h) else {
                continue;
            };
            let overlaps = |y: f32| {
                visible
                    .iter()
                    .any(|(a, b)| (x - a).abs() < 102. && (y - b).abs() < 29.)
            };
            if scene.overview {
                // Keep neighbouring bibs legible when the pack starts together.
                let Some(row) = [y, y - 30., y + 30., y - 60., y + 60.]
                    .into_iter()
                    .find(|pos| !overlaps(*pos))
                else {
                    continue;
                };
                y = row;
            }
            if x < 46. || x > w - 46. || y < 90. || y > h - 125. || overlaps(y) {
                continue;
            }
            visible.push((x, y));
            let _ = write!(style, "--bib-{}:translate({x:.0}px,{y:.0}px);", r.bib);
        }
        labels.set_attribute("style", &style).ok();
    }
    // Use the same oblique tracking shot for broadcasts and local runners.
    pub(super) fn drone_camera(&self, target: Vec3, heading: f32, slope_frame: f32) -> Camera {
        let (bearing, (yaw, pitch, zoom)) = match &self.mobile {
            Some(view) => (&view.drone_bearing, view.drone_orbit()),
            None => (&self.nav.drone.bearing, self.nav.drone.pose()),
        };
        let courtyard = if self.trail.adventure.is_some() && self.mobile.is_some() {
            crate::adventure_camera::courtyard(target.x, target.z)
        } else {
            0.
        };
        // Keep the van and the entrance below the mobile HUD and above the sheet.
        let framing = (courtyard / 0.55).min(1.);
        let zoom = zoom * (1. - 0.83 * courtyard);
        // Rotate around the walker, keeping the zoom and the manual orbit intact.
        let tilt = 5. * slope_frame * (34. + yaw).to_radians().cos() * (1. - framing);
        let (s, c) = (pitch + tilt + 15. * courtyard).to_radians().sin_cos();
        let range = (36. * c + 22. * s) * zoom;
        let lift = (22. * c - 36. * s) * zoom;
        let shift = if self.mobile.is_some() && self.canvas.has_attribute("data-sheet") {
            -11. + 6. * framing
        } else {
            0.
        };
        let automatic = heading + 34. - 48. * framing + 8. * ((courtyard - 0.55) / 0.35).max(0.);
        self.follow_camera(
            target,
            bearing.heading(automatic, yaw),
            range,
            lift,
            shift,
            51.,
        )
    }

    pub(super) fn race_shot(&self, target: Vec3, heading: f32, shot: race_camera::Shot) -> Camera {
        self.follow_camera(
            target,
            heading + shot.turn,
            shot.range,
            shot.lift,
            shot.tilt,
            shot.fov,
        )
    }

    pub(super) fn follow_camera(
        &self,
        target: Vec3,
        heading: f32,
        range: f32,
        lift: f32,
        pitch: f32,
        fov_y_deg: f32,
    ) -> Camera {
        let direction = crate::project::camera_forward(heading, 0.);
        let mut eye = target - direction * range + Vec3::Y * lift;
        // Keep the eye above intervening rock on a steep descent.
        for i in 1..=8 {
            let t = i as f32 / 8.;
            let pt = target.lerp(eye, t);
            let above = self.trail_ground_at(pt.x.into(), pt.z.into()) as f32 + 0.65;
            eye.y = eye.y.max(target.y + (above - target.y) / t);
        }
        Camera {
            position: eye,
            heading_deg: heading,
            pitch_deg: ((target.y - eye.y) / range).atan().to_degrees() + pitch,
            fov_y_deg,
        }
    }

    pub(super) fn broadcast_frame(&mut self, dt: f32, frame_ms: f64) -> bool {
        let Some(gpu) = &mut self.gpu else {
            if self.canvas.has_attribute("data-filming") {
                self.canvas.remove_attribute("data-filming").ok();
            }
            return false;
        };
        let Some(raw) = self.canvas.get_attribute("data-aneto") else {
            if self.race.take().is_some() {
                self.canvas.remove_attribute("data-filming").ok();
                gpu.ground_mask(None, None, [0., 0.], 0., false, 0.);
                gpu.set_race_gate(None);
                gpu.runner.visible = false;
                for o in &mut gpu.runner.others {
                    o.visible = false;
                }
            }
            return false;
        };
        let Ok(mut scene) = serde_json::from_str::<Broadcast>(&raw) else {
            return false;
        };
        // The route is constant across frames. Decode it once per camera session.
        scene.guide = if let Some(previous) = &mut self.race {
            std::mem::take(&mut previous.guide)
        } else {
            gpu.invalidate_ground_mask();
            self.canvas
                .get_attribute("data-route")
                .and_then(|json| serde_json::from_str(&json).ok())
                .unwrap_or_default()
        };
        let Some(focus) = scene.riders.first() else {
            return false;
        };
        if self.race.is_none() {
            self.leave_exploration();
        }
        let previous = self.camera;
        let ground = self.trail_ground_at(focus.x.into(), focus.z.into()) as f32;
        let target = Vec3::new(focus.x, ground + 1.15, focus.z);
        let heading = scene.camera_heading.unwrap_or(focus.heading);
        if let Some(view) = self
            .mobile
            .as_mut()
            .filter(|_| scene.overview || scene.eyes || scene.drone)
        {
            if self
                .race
                .as_ref()
                .and_then(|r| r.riders.first())
                .map(|r| r.bib)
                != Some(focus.bib)
            {
                *view = Default::default();
            } else if self
                .race
                .as_ref()
                .is_some_and(|r| r.eyes != scene.eyes || r.drone != scene.drone)
            {
                view.recenter();
            }
        }
        self.camera = if scene.start_shot {
            self.race_shot(target, focus.heading, race_camera::start(self.gpu_aspect()))
        } else if let Some(t) = scene.finish_shot {
            self.race_shot(target, focus.heading, race_camera::finish(t))
        } else if self.mobile.is_some() && scene.eyes {
            let position = Vec3::new(focus.x, ground + super::EYE_HEIGHT_M, focus.z);
            self.mobile_eyes(position, heading)
        } else if self.mobile.is_some() && scene.overview {
            self.mobile_camera(focus.x, focus.z)
        } else if scene.ceremony {
            self.follow_camera(target, heading + 180., 4.5, 0.6, -6., 56.)
        } else if scene.drone {
            self.drone_camera(target, heading, 0.)
        } else {
            self.follow_camera(target, heading, 5.4, 1.65, -1., 56.)
        };
        let eye = self.camera.position;
        self.race = Some(scene);
        let ground = self.ground_at(eye.x, eye.z);
        let (vp, sky_rays) = self.camera.matrices(self.gpu_aspect(), ground);
        let selected = self.select_for_draw();
        self.trail_note_drawn(&selected);
        self.refuge_terrain();
        self.buildings_frame(vp, Some(target));
        if let Some(gpu) = &mut self.gpu {
            gpu.atlas = 0.;
        }
        self.ortho_frame(&selected, vp);
        self.lighting_frame(frame_ms);
        self.weather_frame();
        if let (Some(gpu), Some(areas)) = (&mut self.gpu, self.trail_state.areas.as_deref()) {
            gpu.ensure_land_cover(&self.layout, areas);
        }
        self.flow_frame();
        self.vegetation_frame(&selected, vp, frame_ms, dt);
        let scene = self.race.as_ref().expect("broadcast");
        let gate = scene.gate.filter(|_| !scene.solo).map(|p| {
            Gate::new(p, |x, z| {
                self.trail_surface(x.into(), z.into())
                    .unwrap_or_else(|| self.ground_at(x, z))
            })
        });
        self.race_labels(vp, scene);
        if let Some(gpu) = &mut self.gpu {
            gpu.set_race_gate(gate);
            gpu.trails.view = crate::illustration::TrailView::Map;
            gpu.ground_mask(
                crate::illustration::GroundPath::select(&scene.guide, None),
                self.trail_state.areas.as_deref(),
                [target.x as f64, target.z as f64],
                if scene.overview {
                    heading
                } else {
                    self.camera.heading_deg
                } as f64,
                false,
                0.,
            );
        }
        self.mp_bodies(f64::from(dt) * 1000., super::now_ms());
        let meshes: Vec<_> = selected
            .iter()
            .filter_map(|id| self.meshes.get(id).map(|m| (*id, m)))
            .collect();
        if self.gpu.as_mut().is_some_and(|gpu| {
            gpu.render(
                vp,
                sky_rays,
                eye,
                &meshes,
                [0.; 4],
                self.render_ratio as f32,
            ) && gpu.runner.loaded()
        }) && !self.canvas.has_attribute("data-filming")
        {
            self.canvas.set_attribute("data-filming", "").ok();
        }
        self.camera = previous;
        true
    }
}
