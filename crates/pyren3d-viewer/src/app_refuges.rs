//! Refuges, gîtes and cabanes inside the app (US-20): the DOM markers placed
//! above their 3D buildings, hidden behind ridges like the summit labels,
//! the refuge card, and the flight from the search.
//!
//! Child module of `app`, so it reads the camera and the heightmap directly.
//! Parsing, icons and the card markup are `pyren3d_terrain::refuges`; the
//! DOM is `crate::refuges`.

use std::cell::OnceCell;

use glam::{Mat4, Vec3, Vec3Swizzles};
use pyren3d_terrain::{
    marker_on_screen, marker_visible, occluded_by_ridge, refuge_card_markup, CameraMode, Refuge,
    MARKER_LIFT_M, MARKER_MARGIN_PX,
};

use super::{app_trail::drawn_ground, App, Camera, EYE_CLEARANCE_M, FLIGHT_FOV_DEG};
use crate::buildings::{
    aid,
    gpu::Site,
    parking,
    walls::{Wall, Walls},
    Model,
};
use crate::project::project_css;
use crate::refuges::{self, MarkerInfo, RefugeAction};

/// Occlusion is refreshed when the eye moves, and at
/// least this often (fine tiles come and go).
const REFRESH_FRAMES: u32 = 30;

pub(super) fn sites(gpu: Option<&crate::gpu::Gpu>) -> &[Option<Site>] {
    gpu.map_or(&[], |gpu| gpu.buildings.sites.as_slice())
}

pub(super) struct RefugeState {
    pub refuges: Vec<Refuge>,
    /// Anchor in the viewer frame (X east, Y up, Z north): above the roof.
    pub(super) world: Vec<Vec3>,
    pub(super) walls: Walls,
    fallback_models: OnceCell<Vec<Option<Model>>>,
    nodes: Vec<web_sys::Element>,
    /// Ridge test per marker; `None` once the eye has moved (re-tested
    /// when the marker is on screen).
    occluded: Vec<Option<bool>>,
    markers: Vec<MarkerInfo>,
    occlusion_eye: Vec3,
    frames: u32,
    pub loaded: bool,
    pub failed: bool,
    pub selected: Option<usize>,
    ui_dirty: bool,
}

impl RefugeState {
    pub fn new() -> Self {
        Self {
            refuges: Vec::new(),
            world: Vec::new(),
            walls: Walls::default(),
            fallback_models: OnceCell::new(),
            nodes: Vec::new(),
            occluded: Vec::new(),
            markers: Vec::new(),
            occlusion_eye: Vec3::splat(f32::NAN),
            frames: 0,
            loaded: false,
            failed: false,
            selected: None,
            ui_dirty: true,
        }
    }

    // Keep stairs, doors and walls available without WebGPU, including after
    // a device loss. Only the renderer needs the mesh vertices.
    fn model<'a>(&'a self, sites: &'a [Option<Site>], i: usize) -> Option<&'a Model> {
        if let Some(site) = sites.get(i) {
            return site.as_ref().map(|s| &s.model);
        }
        self.fallback_models
            .get_or_init(|| {
                self.refuges
                    .iter()
                    .map(|r| {
                        let mut model = crate::buildings::model(&r.id)?;
                        model.shell = Vec::new();
                        model.terrace = Vec::new();
                        model.detail = Vec::new();
                        Some(model)
                    })
                    .collect()
            })
            .get(i)?
            .as_ref()
    }

    pub(super) fn surface(&self, sites: &[Option<Site>], x: f32, z: f32, terrain: f32) -> f32 {
        let at = glam::vec2(x, z);
        for (i, anchor) in self.world.iter().enumerate() {
            let offset = at - anchor.xz();
            if offset.length_squared() > 65. * 65. {
                continue;
            }
            if let Some(model) = self.model(sites, i) {
                if let Some(h) = model.floor(offset) {
                    return terrain.max(anchor.y - model.top - MARKER_LIFT_M + h);
                }
            }
        }
        terrain
    }

    fn index_of(&self, id: &str) -> Option<usize> {
        self.refuges.iter().position(|r| r.matches_id(id))
    }
}

impl App {
    /// Both the main scene and the broadcast camera select their own tiles.
    pub(super) fn refuge_terrain(&mut self) {
        if let Some(result) = refuges::take_loaded() {
            match result {
                Ok(list) => self.install_refuges(list),
                Err(_) => self.refuge_state.failed = true,
            }
            self.refuge_state.ui_dirty = true;
        }
        self.refresh_refuge_heights();
    }

    pub(super) fn refuges_frame(&mut self, view_proj: Mat4) {
        self.refuge_terrain();
        for action in refuges::take_actions() {
            self.apply_refuge_action(action);
        }
        self.place_refuge_markers(view_proj);
        if self.trail.adventure.is_some() {
            refuges::paint_entrance(self.entrance_position(view_proj));
        }
        if self.refuge_state.ui_dirty {
            self.refuge_state.ui_dirty = false;
            let state = &self.refuge_state;
            let card = state
                .selected
                .and_then(|i| state.refuges.get(i))
                .map(refuge_card_markup);
            refuges::paint_card(card.as_deref());
            refuges::paint_credit(state.loaded && !state.refuges.is_empty());
        }
        let state = &self.refuge_state;
        refuges::set_info(state.loaded, state.failed, state.selected, &state.markers);
    }

    fn entrance_position(&self, vp: Mat4) -> Option<(f32, f32)> {
        if self.nav.overview() || self.mode != CameraMode::Trail {
            return None;
        }
        let f = &self.trail.free;
        let p = [f.x, f.y];
        let hut = self.trail.adventure.as_ref()?.nearby_door(p)?;
        if !hut.at_door(p) {
            return None;
        }
        let i = self
            .refuge_state
            .index_of(hut.id.strip_prefix("refuge:")?)?;
        let model = self.refuge_state.model(sites(self.gpu.as_ref()), i)?;
        let base = self.refuge_state.world[i] - Vec3::Y * (model.top + MARKER_LIFT_M);
        let (door, normal) = model.entrance?;
        let eye = self.camera.position - base;
        if (eye - door).dot(normal) <= 0. || model.opacity(eye, Some(door + normal * 0.45)) < 1. {
            return None;
        }
        let w = self.canvas.client_width() as f32;
        let h = self.canvas.client_height() as f32;
        let (x, y) = project_css(vp, base + door, w, h)?;
        (x >= 78. && x <= w - 78. && y >= 70. && y <= h - 68.).then_some((x, y))
    }

    fn install_refuges(&mut self, list: Vec<Refuge>) {
        crate::overlay::set_search_refuges(&list);
        if let Some(gpu) = &mut self.gpu {
            gpu.install_buildings(&list);
        }
        let state = &mut self.refuge_state;
        state.nodes = refuges::create_markers(&list);
        state.world = list
            .iter()
            .map(|r| {
                let (east, north) = self.layout.projection.to_local(r.lon, r.lat);
                Vec3::new(east as f32, self.elevation_min, north as f32)
            })
            .collect();
        state.refuges = list;
        state.fallback_models = OnceCell::new();
        state.occluded = vec![None; state.refuges.len()];
        state.markers = vec![MarkerInfo::default(); state.refuges.len()];
        state.occlusion_eye = Vec3::splat(f32::NAN);
        state.loaded = true;
    }

    /// Use the actual triangles under the site, including the coarser tile
    /// while a finer tile or its siblings are still downloading.
    fn refresh_refuge_heights(&mut self) {
        let stride = self.relief.stride();
        let sample = |at: glam::Vec2| {
            drawn_ground(
                &self.layout,
                &self.heights,
                &self.trail.drawn,
                stride,
                at.x.into(),
                at.y.into(),
            )
        };
        let sites = sites(self.gpu.as_ref());
        let state = &mut self.refuge_state;
        let mut refresh_walls = state.walls.0.is_empty() && !state.world.is_empty();
        for i in 0..state.world.len() {
            let at = state.world[i].xz();
            if let Some(ground) = sample(at) {
                let roof = state.model(sites, i).map_or(ground, |model| {
                    model.base_height(ground, |offset| sample(at + offset)) + model.top
                });
                let height = roof + MARKER_LIFT_M;
                if state.world[i].y != height {
                    state.world[i].y = height;
                    refresh_walls = true;
                    state.occluded[i] = None;
                }
            }
        }
        if !refresh_walls {
            return;
        }

        let mut walls = Walls::default();
        if state.refuges.iter().any(|r| r.id == "way/63820853") {
            walls.0.extend(
                parking::vehicles().map(|(wing, _)| Wall::new(parking::origin().as_dvec2(), wing)),
            );
        }
        for (i, anchor) in state.world.iter().enumerate() {
            if let Some(model) = state.model(sites, i) {
                let base = anchor.y - MARKER_LIFT_M - model.top;
                walls.0.extend(model.walls(anchor.xz().as_dvec2(), |p| {
                    sample(anchor.xz() + p).map(|height| height - base)
                }));
            }
        }
        if state.walls.0 == walls.0 {
            return;
        }
        state.walls = walls;
        // Cover both a restored GPS and a rail newly exposed by a tile change.
        if let Some(line) = self.trail.walk.resume_line(&self.trail.free) {
            let route = state.walls.route(line.clone());
            if route != line {
                let paused = self.nav.exploration.paused;
                self.nav_start(route, self.nav.name.clone());
                self.nav.exploration.paused = paused;
            }
        }
    }

    fn race_station(&self) -> Option<(aid::Trace, bool)> {
        if let Some(race) = &self.race {
            return Some((race.station?, race.fruit));
        }
        if !self.sortie_running() || self.dest_active() {
            return None;
        }
        let run = self.trail_run()?;
        let route = run.route.as_ref()?;
        let (m, fruit) = if route.circuit {
            // Same five-kilometre restocks as Sortie::step. No stand at the finish.
            ((run.cursor_d / 5000.).round() * 5000., false)
        } else {
            run.station_site()?
        };
        if m <= 0. || m >= route.total_m() || (run.cursor_d - m).abs() > 350. {
            return None;
        }
        let trace = [-8., -4., 0., 4., 8.].map(|d| route.render_pose(m + d).0.map(|x| x as f32));
        Some((trace, fruit))
    }

    pub(super) fn buildings_frame(&mut self, view_proj: Mat4, runner: Option<Vec3>) {
        if self.gpu.is_none() {
            return;
        }
        let station = runner.and_then(|foot| {
            let (trace, fruit) = self.race_station()?;
            if foot.xz().distance(trace[2].into()) >= 240. {
                return None;
            }
            aid::Layout::new(trace, fruit, |p| {
                self.trail_ground_at(p.x.into(), p.y.into()) as f32
            })
        });
        let cave = self
            .dawn
            .as_ref()
            .and_then(|d| d.passage())
            .filter(|p| (-7.2..3.5).contains(&p.seconds))
            .map(|p| {
                let at = p.mouth();
                let base = Vec3::new(
                    p.anchor.x as f32,
                    self.trail_ground_at(at.x, at.y) as f32,
                    p.anchor.y as f32,
                );
                (p, base, Vec3::from_array(self.trail.feet.map(|x| x as f32)))
            });
        let Some(gpu) = &mut self.gpu else { return };
        gpu.set_station(station);
        let stride = self.relief.stride();
        let ground = |p: glam::Vec2| {
            drawn_ground(
                &self.layout,
                &self.heights,
                &self.trail.drawn,
                stride,
                p.x.into(),
                p.y.into(),
            )
        };
        gpu.set_parking(self.camera.position, ground);
        if let Some(areas) = &self.trail_state.areas {
            gpu.set_crossings(self.camera.position, &areas.crossings, |p| {
                self.relief.contact_height(p).or_else(|| ground(p))
            });
        }
        gpu.set_cave(cave);
        gpu.buildings.prepare(
            &gpu.queue,
            view_proj,
            self.camera.position,
            // The film camera may look past the walker. Only chase cameras
            // should cut through a refuge between the lens and the runner.
            runner.filter(|_| self.dawn.is_none()),
            &self.refuge_state.world,
        );
        gpu.headlamps = Default::default();
        if gpu.lighting.elevation_deg < 2.3 && self.race.is_none() && !gpu.overview {
            let still = gpu.cover[3] == 0.;
            let eye = self.camera.position;
            let mut lights = Vec::new();
            self.headlamps(eye, &mut lights);
            if let Some(d) = self.dawn.as_ref().filter(|d| {
                d.story == crate::parenthese::Story::Tale(crate::parenthese::Tale::Race)
            }) {
                for (p, dir, phase) in d.procession() {
                    if p.as_vec2().distance(eye.xz()) > 5500. {
                        continue;
                    }
                    let h = self.trail_ground_at(p.x, p.y) as f32;
                    let head = p + dir * 0.23;
                    lights.push([
                        head.x as f32,
                        h + 1.62 + 0.045 * (phase * 2.).cos(),
                        head.y as f32,
                        1.76 + 0.2 * phase.sin(),
                    ]);
                }
                let p = d.position_at(121., 0.);
                let y = self.trail_ground_at(p.x, p.y) as f32;
                for x in [-4., -2., 0., 2., 4.] {
                    lights.push([p.x as f32 + x, y + 3., p.y as f32, -1.7]);
                }
            } else if let Some(d) = self
                .dawn
                .as_ref()
                .filter(|d| d.story == crate::parenthese::Story::Firefly)
            {
                if let Some(insect) = self.firefly() {
                    lights.push(insect.glow());
                }
                for p in d.firefly_lamps() {
                    let distance = p.as_vec2().distance(eye.xz());
                    if (18. ..1600.).contains(&distance) {
                        let fade =
                            ((distance - 18.) / 50.).min(1.) * ((1600. - distance) / 600.).min(1.);
                        let y = self.trail_ground_at(p.x, p.y) as f32;
                        lights.push([p.x as f32, y + 1.65, p.y as f32, 1.55 * fade]);
                    }
                }
            } else if let Some(d) = self
                .dawn
                .as_ref()
                .filter(|d| d.story == crate::parenthese::Story::Storm)
            {
                for runner in d.team() {
                    let p = runner.point + runner.direction * 0.18;
                    let h = self.trail_ground_at(runner.point.x, runner.point.y);
                    lights.push([p.x as f32, h as f32 + 1.65, p.y as f32, 1.3]);
                }
            } else if let Some(d) = self
                .dawn
                .as_ref()
                .filter(|d| !matches!(d.story, crate::parenthese::Story::Tale(_)))
            {
                let [x, y, z] = self.trail.feet.map(|a| a as f32);
                let angle = self.trail.heading.to_radians() as f32;
                lights.push([x + 0.18 * angle.sin(), y + 1.65, z + 0.18 * angle.cos(), 1.]);
                for gap in [119., 131., 152.] {
                    let p = d.position(gap);
                    if p.distance(d.position(0.)) > 60. && p.distance(d.position(10000.)) > 1. {
                        lights.push([
                            p.x as f32,
                            self.trail_ground_at(p.x, p.y) as f32 + 1.6,
                            p.y as f32,
                            0.93,
                        ]);
                    }
                }
            }
            // A second sky, anchored to the relief so ridges hide distant fires.
            if let Some(d) = self.dawn.as_ref().filter(|d| {
                d.story == crate::parenthese::Story::Tale(crate::parenthese::Tale::Ember)
            }) {
                use crate::parenthese::ease;
                let t = d.seconds();
                if (107. ..166.).contains(&t) {
                    let center = d.flight_view(crate::parenthese::Tale::Ember, 173.).point;
                    for i in 1..=240 {
                        let a = i as f64 * 2.399963 + 0.18 * (i as f64 * 13.7).sin();
                        let r = 9. + (i as f64 / 240.).powf(1.6) * 1570.;
                        let p = center + glam::DVec2::new(a.sin(), a.cos()) * r;
                        let fade = ease(t, 107. + (i % 14) as f64, 127.) - ease(t, 149., 166.);
                        let gain = fade * (1.65 + 0.31 * (a + t * 2.2).sin());
                        if gain > 0.001 {
                            lights.push([
                                p.x as f32,
                                self.trail_ground_at(p.x, p.y) as f32 + 1.2,
                                p.y as f32,
                                -gain as f32,
                            ]);
                        }
                    }
                }
            }
            if self.discovery_active() {
                let time = if still {
                    0.
                } else {
                    (self.last_time / 1000.) as f32
                };
                let time = self
                    .dawn
                    .as_ref()
                    .filter(|d| d.story == crate::parenthese::Story::Firefly && time > 0.)
                    .map_or(time, |d| d.seconds() as f32);
                for party in &self.trail_state.parties {
                    party.lamps(
                        time,
                        eye,
                        &|p| self.trail_surface(p.x.into(), p.y.into()),
                        &mut lights,
                    );
                }
                self.meadow_lights(time, &mut lights);
            }
            if let Some(gpu) = &mut self.gpu {
                gpu.buildings.night_lights(&gpu.queue, eye, &mut lights);
            }
        }
    }

    fn headlamps(&mut self, eye: Vec3, lights: &mut Vec<[f32; 4]>) {
        let walking = self.walking_landscape();
        let Some(gpu) = &mut self.gpu else { return };
        if let Some(a) = self.trail.adventure.as_ref().filter(|a| {
            walking && self.dawn.is_none() && !a.book.indoors && a.tent_seconds().is_none()
        }) {
            // Aim at the surface the boots stand on. The terrain mesh can be
            // several metres below a bridge or dam, even on a level crossing.
            let support = |p| {
                gpu.buildings
                    .deck_height(p)
                    .or_else(|| self.relief.contact_height(p))
            };
            let eyes = self.trail.eye_pitch.is_some();
            let local = if self.trail.free.swimming
                || self.trail.swim.blend > 0.1
                || a.journey.resting()
                || a.evening.is_some()
                || a.departure.is_some()
                || a.wake.is_some()
            {
                None
            } else {
                let head = if eyes { None } else { a.head };
                let mut feet = Vec3::from_array(self.trail.feet.map(|x| x as f32));
                if head.is_none() {
                    feet.y = support(feet.xz()).unwrap_or(feet.y);
                }
                crate::adventure_headlamps::Lamp::new(
                    a.pack.light(),
                    feet,
                    if eyes {
                        self.camera.heading_deg
                    } else {
                        self.trail.heading as f32
                    },
                    head,
                )
            };
            gpu.headlamps = crate::adventure_headlamps::prepare(
                local,
                &mut self.mp.lamps,
                eye,
                |p| {
                    support(p).or_else(|| {
                        drawn_ground(
                            &self.layout,
                            &self.heights,
                            &self.trail.drawn,
                            self.relief.stride(),
                            p.x.into(),
                            p.y.into(),
                        )
                    })
                },
                lights,
            );
        }
    }

    fn meadow_lights(&self, time: f32, lights: &mut Vec<[f32; 4]>) {
        use crate::buildings::fireflies;
        let (Some(weather), Some(areas)) = (&self.weather.conditions, &self.trail_state.areas)
        else {
            return;
        };
        let stamp = self
            .seat
            .as_ref()
            .map_or_else(|| self.scene_unix_ms(), |s| s.time_ms);
        let activity = fireflies::activity(stamp, self.sun_light().elevation_deg, weather);
        let meadow = |p: glam::Vec2| {
            let (x, z) = (p.x as f64, p.y as f64);
            let flags = areas.flags_at(x, z);
            if flags.water || flags.glacier || flags.scree || flags.bare_rock || flags.forest {
                return None;
            }
            let y = self.trail_surface(x, z)?;
            let dx = self.trail_surface(x + 1., z)? - y;
            let dz = self.trail_surface(x, z + 1.)? - y;
            (y < 2200. && crate::illustration::grass_growth(y, dx, dz, 0.45) > 0.).then_some(y)
        };
        fireflies::swarm(self.camera.position, time, activity, meadow, lights);
    }

    /// Frame the building from its characteristic side, leaving room for
    /// the refuge card. Use the normal interruptible flight from search.
    pub(super) fn refuge_view(&self, index: usize) -> Camera {
        let anchor = self.refuge_state.world[index];
        let Some(m) = self.refuge_state.model(sites(self.gpu.as_ref()), index) else {
            return super::viewpoint_for(anchor);
        };
        // On wide screens the 356 px card opens on the right. Aim a
        // little to that side. Narrow screens put it below the building.
        let wide = self.canvas.client_width() >= 960;
        let offset = if wide { 9. } else { 0. };
        let aspect = self.gpu_aspect().clamp(0.5, 1.3);
        let distance = (m.span * (if wide { 1.64 } else { 1.52 }) / aspect).max(18.);
        let focus = anchor - Vec3::Y * (0.56 * m.top + MARKER_LIFT_M);
        let mut eye = focus + m.view * distance;
        let clearance = if self.mode == CameraMode::Flight {
            EYE_CLEARANCE_M
        } else {
            6.
        };
        eye.y = eye.y.max(self.ground_at(eye.x, eye.z) + clearance);
        Camera {
            position: eye,
            heading_deg: (-m.view.x).atan2(-m.view.z).to_degrees() + offset,
            pitch_deg: (focus.y - eye.y).atan2(distance).to_degrees(),
            fov_y_deg: FLIGHT_FOV_DEG,
        }
    }

    fn apply_refuge_action(&mut self, action: RefugeAction) {
        match action {
            RefugeAction::Select(id) => {
                if let Some(index) = self.refuge_state.index_of(&id) {
                    self.open_refuge(Some(index));
                }
            }
            // Keep the runner on the ground during an active simulation.
            RefugeAction::Fly(_)
                if self.trail_realiste_active() || self.trail.adventure.is_some() => {}
            RefugeAction::Fly(id) => {
                if let Some(index) = self.refuge_state.index_of(&id) {
                    self.leave_ground();
                    self.fly_to_view(self.refuge_view(index), Some(index));
                }
            }
            RefugeAction::CloseCard => self.open_refuge(None),
        }
    }

    /// Opens the card of a refuge (closing the other right-side cards), or
    /// closes it.
    pub(super) fn open_refuge(&mut self, index: Option<usize>) {
        if index.is_some() {
            crate::overlay::request_select(None);

            self.open_track(None);
            self.open_trail(None);
        }
        if self.refuge_state.selected == index {
            return;
        }
        self.refuge_state.selected = index;
        self.refuge_state.ui_dirty = true;
    }

    /// Projects the markers; behind a ridge (same test and camera as the
    /// summit labels) or off screen, a marker is hidden. A marker's ridge
    /// test is redone only once the eye has moved (or every
    /// `REFRESH_FRAMES` frames), and only while it is on screen.
    fn place_refuge_markers(&mut self, view_proj: Mat4) {
        if self.refuge_state.refuges.is_empty() {
            return;
        }
        let css_w = self.canvas.client_width().max(1) as f32;
        let css_h = self.canvas.client_height().max(1) as f32;
        let eye = self.camera.position;
        self.refuge_state.frames += 1;
        // The first eye is NaN: the distance is NaN, never "unchanged".
        let moved = eye.distance(self.refuge_state.occlusion_eye);
        let refresh = self.refuge_state.frames >= REFRESH_FRAMES || moved.is_nan() || moved > 0.5;
        if refresh {
            self.refuge_state.frames = 0;
            self.refuge_state.occlusion_eye = eye;
            self.refuge_state.occluded.fill(None);
        }
        let state = &mut self.refuge_state;
        for i in 0..state.refuges.len() {
            let world = state.world[i];
            let projected = project_css(view_proj, world, css_w, css_h);
            let on_screen = marker_on_screen(projected, (css_w, css_h), MARKER_MARGIN_PX);
            if on_screen && state.occluded[i].is_none() {
                let layout = &self.layout;
                let heights = &self.heights;
                state.occluded[i] = Some(occluded_by_ridge(
                    [eye.x, eye.y, eye.z],
                    f64::from(world.x),
                    f64::from(world.z),
                    world.y,
                    |sx, sy| layout.sample_elevation(heights, sx, sy),
                ));
            }
            let occluded = on_screen && state.occluded[i] == Some(true);
            let visible = marker_visible(on_screen, occluded)
                && self.trail.adventure.as_ref().is_none_or(|a| {
                    let id = format!("refuge:{}", state.refuges[i].id);
                    !self.nav.overview() && a.book.knows(&id)
                });
            let (x, y) = projected.unwrap_or((0.0, 0.0));
            state.markers[i] = MarkerInfo {
                x,
                y,
                on_screen,
                occluded,
                visible,
            };
            if let Some(node) = state.nodes.get(i) {
                let at = visible.then_some((x, y));
                refuges::paint_marker(node, at, state.selected == Some(i));
            }
        }
    }
}
