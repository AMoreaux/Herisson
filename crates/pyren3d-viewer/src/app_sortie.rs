//! US-32 in the frame loop: the run's lifecycle around the Réaliste, the
//! accumulator loop by hand and in the autoplay (the same 1 s step of
//! `pyren3d_terrain::sortie::sim`), the guard dialog and the actions it
//! defers until the bilan closes, the pause on alert, the auto-pauses, the
//! bilan screen and its single `localStorage` slot, the scene time, the
//! multiplayer's « autoplay » mode, and the ghost popover with its
//! time-sliced simulation (≈ 8 ms per frame, the main thread never
//! blocked).
//!
//! Child module of `app`. The page side is `crate::sortie`.

use pyren3d_terrain::fantome::generate::{
    gear_to_add, ghost_gear, ghost_weather, points, summary, GhostRun, Summary,
};
use pyren3d_terrain::fantome::gpx_out::{
    file_name, write_gpx_with, GhostMeta, GhostMode, GhostPoint, GhostWeather, ProfileOrigin,
};
use pyren3d_terrain::fantome::tz::{paris_civil, paris_to_utc};
use pyren3d_terrain::fantome::ui::{popover_markup, PopState, PopoverView};
use pyren3d_terrain::physio::params::Params;
use pyren3d_terrain::sortie::bilan::{build, worth_keeping, BilanContext, StoredBilan};
use pyren3d_terrain::sortie::clock::{
    fallback_text, multiplier_index, step_index, Accumulator, FrameSteps,
};
use pyren3d_terrain::sortie::route::{snap_after_manual, GraphTech, RouteInput, RouteProfile};
use pyren3d_terrain::sortie::sim::{
    realiste_for_with, AlertKind, EventKind, Gestion, ManualInput, Motion, Phase, Setup,
    SimWeather, Sortie,
};
use pyren3d_terrain::sortie::text::alert_question;
use pyren3d_terrain::sortie::ui::{
    bilan_markup, decision_markup, esc, far_text, guard_markup, Axis, Export, INTERRUPTED_PILL,
    NO_ROUTE_PILL, PAUSED_PILL, SUNSET_PILL,
};
use pyren3d_terrain::trail_mode::daylight::{daylight_clamp, sun_times};
use pyren3d_terrain::trail_mode::keys::TrailKey;
use pyren3d_terrain::trail_mode::speed::RunKeys;
use pyren3d_terrain::weather::series::{LocalGeo, WeatherSeries};
use pyren3d_terrain::weather::{Choice, ScenarioId};
use pyren3d_terrain::{ground_height, CameraMode};
use std::sync::Arc;

use super::app_trail::Card;
use super::App;
use crate::sortie::{self as page, SortieAction};
use crate::trail_mode as ui;

/// The automatic-action pills (3 s), grouped at ×20 and beyond.
const ACTION_PILL_S: f64 = 3.0;
/// US-36: a direction key ended the stop at a refuge.
const REFUGE_INTERRUPTED: &str = "Arrêt au refuge interrompu · eau versée gardée, achats non faits";
const READY_PILL_S: f64 = 6.0;
/// The ghost's time slice per frame, ms.
const SLICE_MS: f64 = 8.0;
/// Popover: « Calcul du fantôme… » beyond this, ms; recompute debounce.
const COMPUTING_AFTER_MS: f64 = 300.0;
const DEBOUNCE_MS: f64 = 150.0;
/// The scene's sun moves in steps of this much simulated time.
const SUN_STEP_S: f64 = 300.0;

fn now_s() -> f64 {
    super::now_ms() / 1_000.0
}

fn sp() -> &'static pyren3d_terrain::physio::params::Sortie {
    &Params::v1().sortie
}

/// The route the run follows (« Partir en Réaliste », or the active track).
#[derive(Clone, Debug, PartialEq)]
pub(super) struct RouteChoice {
    pub key: String,
    pub name: String,
    /// `itineraire` or `trace`.
    pub source: &'static str,
    pub estimate_s: Option<f64>,
    pub track_id: Option<String>,
}

/// The last played run, kept in memory for « Exporter le fantôme (GPX) »
/// until the next run or a reload (D32-26).
struct Played {
    run: Sortie,
    name: Option<String>,
    weather: GhostWeather,
}

/// The ghost popover.
struct GhostUi {
    /// `discover:<rank>`, `sac` or `bilan`.
    source: String,
    name: String,
    route: Option<RouteProfile>,
    weather: String,
    start_unix_s: i64,
    zone: u8,
    include_hr: bool,
    all_alerts: bool,
    run: Option<GhostRun>,
    started_ms: f64,
    dirty_at: Option<f64>,
    summary: Option<Summary>,
    points: Vec<GhostPoint>,
    bytes: usize,
    step_ms: Option<f64>,
    error: Option<String>,
    /// US-35: the series frozen for this popover `(weather key, start day,
    /// series)`: the live forecast at the opening (D35-3), a scenario per
    /// chosen day.
    frozen: Option<(String, i64, SimWeather)>,
}

pub(super) struct SortieState {
    acc: Accumulator,
    render_from_m: Option<f64>,
    pub camera_heading: Option<f64>,
    /// Remembered autoplay preference. The current solo speed lives on the run.
    pub mult_index: usize,
    pub gestion: Gestion,
    pub route: Option<RouteChoice>,
    profiles: Vec<(String, RouteProfile)>,
    guard: bool,
    home_after_bilan: bool,
    /// Scoped to the current planner run and its immediate report.
    pub(super) demo: bool,
    pub(super) retry: Option<serde_json::Value>,
    pub bilan: Option<StoredBilan>,
    pub(super) bilan_open: bool,
    /// Real time at the finish. The report is already saved while the shot plays.
    finish_at: Option<f64>,
    axis: Axis,
    played: Option<Played>,
    auto_paused: bool,
    resume_at: Option<f64>,
    hidden_seen: bool,
    ghost: Option<GhostUi>,
    ghost_waits_profile: Option<String>,
    dry: bool,
    grouped: u32,
    grouped_until: f64,
    entered: bool,
    interrupted_pill: bool,
    far: Option<f64>,
    move_pill: bool,
    sun_frozen: bool,
    /// The autoplay holds the weather fetches.
    pub hold_weather: bool,
    /// « Prêt · … » (or « Dernière sortie interrompue ») to show.
    ready_due: bool,
    provisional_at: f64,
}

impl SortieState {
    /// The one-second recording exists only until a reload or a new outing.
    pub fn replay_run(&self) -> Option<&Sortie> {
        self.played
            .as_ref()
            .filter(|_| self.bilan_open)
            .map(|p| &p.run)
    }

    pub fn finishing_run(&self) -> Option<&Sortie> {
        self.finish_at?;
        self.replay_run()
    }

    fn reset_clock(&mut self) {
        self.acc.reset();
        self.render_from_m = None;
        self.camera_heading = None;
    }

    pub(super) fn restore_solo(&mut self, run: &Sortie, retry: Option<serde_json::Value>) {
        self.reset_clock();
        self.demo = false;
        self.retry = retry;
        self.gestion = run.setup.gestion;
        self.mult_index = run.mult_index;
        self.hold_weather = run.auto;
        self.auto_paused = false;
        self.resume_at = None;
        self.ready_due = false;
        self.interrupted_pill = false;
        self.far = None;
        page::take_hidden();
        if let (Some(choice), Some(profile)) = (&self.route, &run.route) {
            self.profiles.retain(|(key, _)| key != &choice.key);
            self.profiles.push((choice.key.clone(), profile.clone()));
        }
    }

    pub fn new() -> Self {
        let p = sp();
        let ready_due = false;
        let mult = page::load_multiplier().unwrap_or(p.multiplicateur_defaut);
        let bilan = page::load_bilan();
        let interrupted = bilan.as_ref().is_some_and(|b| b.interrupted);
        Self {
            acc: Accumulator::default(),
            render_from_m: None,
            camera_heading: None,
            mult_index: multiplier_index(p, mult),
            gestion: page::load_gestion()
                .as_deref()
                .and_then(Gestion::parse)
                .unwrap_or_default(),
            route: None,
            profiles: Vec::new(),
            guard: false,
            home_after_bilan: false,
            demo: false,
            retry: None,
            bilan,
            bilan_open: false,
            finish_at: None,
            axis: Axis::Distance,
            played: None,
            auto_paused: false,
            resume_at: None,
            hidden_seen: false,
            ghost: None,
            ghost_waits_profile: None,
            dry: false,
            grouped: 0,
            grouped_until: 0.0,
            entered: false,
            interrupted_pill: interrupted,
            far: None,
            move_pill: false,
            sun_frozen: false,
            hold_weather: false,
            ready_due,
            provisional_at: 0.0,
        }
    }
}

fn multiplier(i: usize) -> f64 {
    sp().multiplicateurs.get(i).copied().unwrap_or(1.0)
}

impl App {
    // --- accessors ----------------------------------------------------------

    /// US-35 (35.1 A): a run is under way (by hand or in the autoplay):
    /// no weather fetch, its series is frozen.
    pub(super) fn sortie_running(&self) -> bool {
        self.trail_run()
            .is_some_and(|r| matches!(r.phase, Phase::Running | Phase::Paused))
    }

    pub(super) fn trail_run(&self) -> Option<&Sortie> {
        self.trail
            .physio
            .as_ref()
            .filter(|_| self.trail_realiste_active())
            .map(|p| &p.run)
    }

    pub(super) fn trail_run_mut(&mut self) -> Option<&mut Sortie> {
        if !self.trail_realiste_active() {
            return None;
        }
        self.trail.physio.as_mut().map(|p| &mut p.run)
    }

    /// A run started and not over (the guard, `beforeunload`).
    fn run_in_progress(&self) -> bool {
        self.trail_run()
            .is_some_and(|r| matches!(r.phase, Phase::Running | Phase::Paused))
    }

    /// The current simulation rate, including local exploration.
    pub(super) fn trail_time_multiplier(&self) -> f64 {
        if self.trail.adventure.is_some() {
            return pyren3d_terrain::aventure::SPEED;
        }
        if self.discovery_active() {
            return multiplier(self.nav.speed_index);
        }
        match self.trail_run() {
            Some(r) if r.phase == Phase::Running => multiplier(r.mult_index),
            _ => 1.0,
        }
    }

    /// Solo simulation beyond ×1: no position broadcast (PO 32.2).
    pub(super) fn trail_simulation_fast(&self) -> bool {
        if self.discovery_active() {
            return self.nav.speed_index > 0;
        }
        self.trail_run()
            .is_some_and(|r| matches!(r.phase, Phase::Running | Phase::Paused) && r.mult_index > 0)
    }

    // --- the guard ---------------------------------------------------------------

    pub(super) fn sortie_guard_open(&self) -> bool {
        self.sortie.guard
    }

    /// Navigation cannot change the run. Confirming ends it at the menu.
    pub(super) fn sortie_guard(&mut self) -> bool {
        if self.sortie.bilan_open {
            return true;
        }
        self.sortie.guard = self.run_in_progress();
        self.sortie.guard
    }

    pub(super) fn request_home(&mut self) {
        if self.sortie_guard() {
            return;
        }
        self.leave_exploration();
        if let Some(window) = web_sys::window() {
            let _ = window.location().set_hash("accueil");
        }
    }

    fn guard_close(&mut self, end: bool) {
        if std::mem::take(&mut self.sortie.guard) && end {
            self.finish_with_bilan();
        }
    }

    /// Keep the final pose until the report closes. A history report does
    /// not count as a new finish.
    fn finish_with_bilan(&mut self) {
        self.sortie.home_after_bilan = true;
        self.trail_realiste_end();
        if !self.sortie.bilan_open {
            self.return_after_bilan();
        }
    }

    fn return_after_bilan(&mut self) {
        self.sortie.retry = None;
        if std::mem::take(&mut self.sortie.demo) {
            self.sortie.bilan = page::load_bilan();
            self.sortie.played = None;
        }
        if std::mem::take(&mut self.sortie.home_after_bilan) {
            self.switch_mode(CameraMode::Flight);
            self.request_home();
        }
    }

    // --- keys --------------------------------------------------------------

    /// Space, X and J / K of the Réaliste (US-32 first; `false`: the US-26
    /// meaning applies).
    pub(super) fn sortie_key(&mut self, key: TrailKey) -> bool {
        let now = now_s();
        if self.sortie.guard {
            match key {
                TrailKey::EndRun => self.guard_close(true),
                TrailKey::Pause => {}
                _ => return true,
            }
            return true;
        }
        if self.sortie.bilan_open {
            return true;
        }
        let Some(phase) = self.trail_run().map(|r| r.phase) else {
            return false;
        };
        let auto = self.trail_run().is_some_and(|r| r.auto);
        match key {
            TrailKey::Pause => {
                match phase {
                    Phase::Ready => self.sortie_autoplay_start(now),
                    Phase::Paused => {
                        self.trail_run_mut().expect("run").resume(false);
                        self.sortie.auto_paused = false;
                        self.sortie.resume_at = None;
                        self.sortie.far = None;
                    }
                    Phase::Running => self.trail_run_mut().expect("run").pause(),
                    Phase::Ended => {}
                }
                true
            }
            TrailKey::Autoplay => {
                if phase == Phase::Ready {
                    self.sortie_autoplay_start(now);
                }
                true
            }
            TrailKey::EndRun => {
                if matches!(phase, Phase::Running | Phase::Paused) {
                    self.sortie.guard = true;
                }
                true
            }
            TrailKey::ZoneDown | TrailKey::ZoneUp if auto && phase != Phase::Ready => {
                let i = step_index(sp(), self.sortie.mult_index, key == TrailKey::ZoneUp);
                self.sortie_set_multiplier(i, false);
                true
            }
            _ => false,
        }
    }

    fn trail_feet_xyz(&self) -> [f64; 3] {
        let [x, h, z] = self.trail.feet;
        [x, z, h]
    }

    fn sortie_set_multiplier(&mut self, i: usize, fallback: bool) {
        let i = i.min(sp().multiplicateurs.len() - 1);
        let Some(run) = self.trail_run_mut() else {
            return;
        };
        if !run.started() || run.mult_index == i {
            return;
        }
        let from = multiplier(run.mult_index);
        let to = multiplier(i);
        run.mult_index = i;
        run.note(if fallback {
            EventKind::Fallback { from, to }
        } else {
            EventKind::Multiplier { from, to }
        });
        if run.auto {
            self.sortie.mult_index = i;
            if !fallback {
                page::save_multiplier(to);
            }
        }
    }

    /// The same time budget and overload protection for both solo controls.
    fn sortie_frame_steps(&mut self, dt: f64) -> FrameSteps {
        let index = self.trail_run().expect("active run").mult_index;
        let speed = multiplier(index);
        let frame = self.sortie.acc.frame(sp(), dt, speed, false);
        if frame.fallback && index > 0 {
            self.sortie_set_multiplier(index - 1, true);
            ui::show_pill(
                &fallback_text(speed, multiplier(index - 1)),
                4.,
                false,
                now_s(),
            );
        }
        frame
    }

    /// Start following the route (US-27 first, else the active
    /// track), the raccrochage, the weather fetched once, then ×m.
    fn sortie_autoplay_start(&mut self, now: f64) {
        // US-37 (D37-13): the destination first, its route recomputed from
        // the runner (no raccrochage, no teleport).
        if self.dest_active() {
            self.dest_recompute();
            return;
        }
        let Some(key) = self.sortie_route_key() else {
            // D32-6 since the US-37: the message, Découvrir is not opened.
            self.dest_nothing_pill();
            return;
        };
        let Some(profile) = self.sortie_profile(&key) else {
            ui::show_pill(NO_ROUTE_PILL, 6.0, false, now);
            return;
        };
        let pos = self.trail_feet_xyz();
        let (sunset, start_unix) = self.sortie_sun();
        // US-35: a run already started keeps its frozen series.
        let start_for_weather = self
            .trail_run()
            .filter(|r| r.started())
            .map_or(start_unix, |r| r.setup.start_unix_s);
        let weather = self.sim_weather(None, start_for_weather);
        let mult = self.sortie.mult_index;
        let gestion = self.sortie.gestion;
        let plan = self.sac_plan_g_h(&crate::sac::current());
        let Some(run) = self.trail_run_mut() else {
            return;
        };
        if run.route.as_ref().map(|r| r.pts.len()) != Some(profile.pts.len()) || !run.started() {
            run.follow_route(Some(profile));
        }
        let route = run.route.as_ref().expect("route");
        let last_auto = run
            .samples
            .iter()
            .rev()
            .find(|s| s.auto)
            .map_or(0., |s| s.d);
        let manual_m = run.samples.last().map_or(0., |s| s.d - last_auto);
        match snap_after_manual(sp(), route, [pos[0], pos[1]], run.cursor_d, manual_m) {
            Ok(d) => {
                run.cursor_d = d;
                let q = route.at(d);
                let heading = route.heading_at(d);
                run.setup.gestion = gestion;
                run.setup.plan_g_h = plan;
                run.setup.zone = run.rt.control.target;
                run.mult_index = mult;
                if run.phase == Phase::Ready {
                    // A tab switch during preparation belongs to no active run.
                    page::take_hidden();
                    run.setup.start_unix_s = start_unix;
                    run.setup.sunset_unix_s = sunset;
                    run.freeze_weather(weather.clone());
                    run.start(true, [q.x, q.y, q.h]);
                    run.freeze_weather(weather);
                } else {
                    run.freeze_weather(weather);
                    run.set_auto(true, multiplier(mult));
                    if run.phase == Phase::Paused {
                        run.resume(false);
                    }
                }
                self.trail.reset_runner(q.x, q.y, heading);
                self.trail.heading = heading;
                self.sortie.reset_clock();
                self.sortie.far = None;
                self.sortie.hold_weather = true;
            }
            Err(off) => {
                let started = run.started();
                ui::show_pill(&far_text(off), 6.0, false, now);
                if !started {
                    self.sortie.far = Some(off);
                }
            }
        }
    }

    /// US-37: follows a destination's profile (it starts at the runner)
    /// and starts the autoplay — the run in « Prête » starts — or keeps it,
    /// at the multiplier the caller chose.
    pub(super) fn sortie_follow_profile(&mut self, profile: RouteProfile, _now: f64) {
        let pos = self.trail_feet_xyz();
        let (sunset, start_unix) = self.sortie_sun();
        let start_for_weather = self
            .trail_run()
            .filter(|r| r.started())
            .map_or(start_unix, |r| r.setup.start_unix_s);
        let weather = self.sim_weather(None, start_for_weather);
        let mult = self.sortie.mult_index;
        let gestion = self.sortie.gestion;
        let plan = self.sac_plan_g_h(&crate::sac::current());
        let heading = profile.heading_at(0.0);
        let Some(run) = self.trail_run_mut() else {
            return;
        };
        run.follow_route(Some(profile));
        run.setup.plan_g_h = plan;
        run.setup.gestion = gestion;
        run.setup.zone = run.rt.control.target;
        run.mult_index = mult;
        if run.phase == Phase::Ready {
            page::take_hidden();
            run.setup.start_unix_s = start_unix;
            run.setup.sunset_unix_s = sunset;
            run.freeze_weather(weather.clone());
            run.start(true, pos);
            run.freeze_weather(weather);
        } else {
            run.freeze_weather(weather);
            run.set_auto(true, multiplier(mult));
            if run.phase == Phase::Paused {
                run.resume(false);
            }
        }
        self.trail.reset_runner(pos[0], pos[1], heading);
        self.trail.heading = heading;
        self.sortie.reset_clock();
        self.sortie.far = None;
        self.sortie.auto_paused = false;
        self.sortie.resume_at = None;
        self.sortie.hold_weather = true;
    }

    /// US-37: the destination cancelled during the autoplay, a US-27
    /// itinerary or a track to go back to (raccrochage at 30 m, else the
    /// message).
    pub(super) fn sortie_follow_fallback(&mut self, now: f64) {
        if let Some(run) = self.trail_run_mut() {
            run.follow_route(None);
        }
        self.sortie_autoplay_start(now);
    }

    /// US-37: « ⋯ › Générer un fantôme (GPX) » of the preview card (Prête
    /// only): the ghost of the destination's route.
    pub(super) fn sortie_ghost_destination(&mut self, profile: RouteProfile) {
        if crate::profil::active_profile().is_none() {
            crate::profil::open();
            return;
        }
        let name = profile.name.clone().unwrap_or_else(|| "Destination".into());
        self.ghost_open_with("destination", name, profile);
    }

    /// « Placer au départ » (the run not started).
    fn sortie_place_at_start(&mut self) {
        let Some(key) = self.sortie_route_key() else {
            return;
        };
        let Some(profile) = self.sortie_profile(&key) else {
            return;
        };
        let q = profile.pts[0];
        let heading = profile.heading_at(0.0);
        self.trail.reset_runner(q.x, q.y, heading);
        self.trail.camera.heading = heading;
        self.trail.camera.snap();
        self.sortie.far = None;
    }

    // --- the route profile ----------------------------------------------------

    /// The followed route: « Partir en Réaliste » (US-27) first, else the
    /// active track of the Traces panel (in its recording direction).
    fn sortie_route_key(&self) -> Option<String> {
        if let Some(r) = &self.sortie.route {
            return Some(r.key.clone());
        }
        self.sortie_active_track().map(|id| format!("track:{id}"))
    }

    /// The Sac's ghost button: a route of « Partir en Réaliste », the route
    /// in focus in Découvrir, or an active track.
    pub(super) fn sortie_ghost_ready(&self) -> bool {
        self.sortie.route.is_some()
            || self.discover_focus().is_some()
            || self.sortie_active_track().is_some()
    }

    /// The active track: the one open in the Traces panel, else the
    /// Rejeu's, if visible.
    pub(super) fn sortie_active_track(&self) -> Option<String> {
        let visible = |id: &str| {
            self.track_state
                .tracks
                .iter()
                .any(|t| t.stored.id == id && t.stored.visible)
        };
        self.track_state
            .selected
            .clone()
            .filter(|id| visible(id))
            .or_else(|| self.trail.track_id.clone().filter(|id| visible(id)))
    }

    /// The followed track's id (hiding it asks the guard).
    pub(super) fn sortie_followed_track(&self) -> Option<String> {
        let run = self.trail_run()?;
        if !run.started() || run.route.is_none() {
            return None;
        }
        match &self.sortie.route {
            Some(r) => r.track_id.clone(),
            None => self.sortie_active_track(),
        }
    }

    /// US-35: the profile of `key` for the Sac's band (built once, kept).
    pub(super) fn sortie_profile_cached(&mut self, key: &str) -> Option<RouteProfile> {
        self.sortie_profile(key)
    }

    /// The profile of `key`, built once (D32-16).
    fn sortie_profile(&mut self, key: &str) -> Option<RouteProfile> {
        if let Some((_, p)) = self.sortie.profiles.iter().find(|(k, _)| k == key) {
            return Some(p.clone());
        }
        // A track, in its recording direction (US-27 routes are built by
        // `sortie_route_profile`).
        let id = key.strip_prefix("track:")?;
        let track = self.track_state.tracks.iter().find(|t| t.stored.id == id)?;
        let parts: Vec<Vec<[f64; 2]>> = track
            .draped
            .parts
            .iter()
            .map(|p| p.iter().map(|q| [q.x, q.y]).collect())
            .collect();
        let name = track.stored.name.clone();
        let profile = self.build_profile(Some(name), &parts, None, false);
        let p = profile.filter(|p| !p.pts.is_empty())?;
        self.sortie.profiles.push((key.to_string(), p.clone()));
        Some(p)
    }

    /// The profile of a US-27 route (« Partir en Réaliste » or the card's
    /// ghost): built from the graph's legs and kept.
    pub(super) fn sortie_route_profile(
        &mut self,
        key: &str,
        name: &str,
        line: &[[f64; 2]],
        tech: &GraphTech,
        is_loop: bool,
        circuit: bool,
    ) -> Option<RouteProfile> {
        if let Some((_, p)) = self.sortie.profiles.iter().find(|(k, _)| k == key) {
            return Some(p.clone());
        }
        let mut p = self
            .build_profile(
                Some(name.to_string()),
                &[line.to_vec()],
                Some(tech),
                is_loop,
            )
            .filter(|p| !p.pts.is_empty())?;
        p.circuit = circuit;
        self.sortie.profiles.push((key.to_string(), p.clone()));
        Some(p)
    }

    pub(super) fn build_profile(
        &self,
        name: Option<String>,
        parts: &[Vec<[f64; 2]>],
        graph: Option<&GraphTech>,
        is_loop: bool,
    ) -> Option<RouteProfile> {
        let layout = &self.layout;
        let heights = &self.heights;
        let bounds = &self.bounds;
        let ground = |x: f64, y: f64| {
            bounds
                .contains(x, y)
                .then(|| ground_height(layout, heights, x, y).map(f64::from))
                .flatten()
        };
        let areas = self.trail_state.areas.as_deref();
        let tech = |x: f64, y: f64, d: f64| {
            use pyren3d_terrain::physio::model::Surface;
            let flags = areas.map(|a| a.flags_at(x, y));
            let surface = match flags {
                Some(f) if f.glacier => Surface::Glacier,
                Some(f) if f.scree => Surface::Scree,
                Some(f) if f.bare_rock => Surface::Rock,
                _ => Surface::Normal,
            };
            match graph {
                Some(g) => {
                    let (diff, s) = g.at(d);
                    (diff, if s == Surface::Normal { surface } else { s })
                }
                None => (None, surface),
            }
        };
        let (water, potable) = self.water_points_local();
        let sites = self.ravit.sites.clone();
        let mut profile = RouteProfile::build(
            sp(),
            &RouteInput {
                name,
                parts,
                ground: &ground,
                tech: &tech,
                water: &water,
                potable: &potable,
                water_radius_m: Params::v1().hydratation.remplir_m,
                is_loop,
            },
        );
        // US-34 (D32-16): the winter class and θ of every metre, once.
        let t0 = super::now_ms();
        let height = |x: f64, y: f64| ground(x, y);
        profile.enrich_ground(&|x, y, surface| {
            let flags = areas.map(|a| a.flags_at(x, y)).unwrap_or_default();
            pyren3d_terrain::physio::materiel::ground_at(
                x,
                y,
                &height,
                flags,
                surface == pyren3d_terrain::physio::model::Surface::Snow,
            )
        });
        super::app_materiel::note_profile_ms(super::now_ms() - t0, profile.pts.len());
        // US-36 (D32-16): the refuges within 30 m, one entry per passage.
        profile.enrich_refuges(&Params::v1().refuges, &sites);
        Some(profile)
    }

    // --- weather and sun -------------------------------------------------------

    /// The weather a run (or a ghost) reads, fixed now: `key` `live` or a
    /// scenario (`None`: the Habillage choice). No network call. US-35: the
    /// hourly series — the cached forecasts of the cells (start cell first,
    /// the others for the bilinear interpolation) or the scenario replayed
    /// from the local midnight of `start_unix_s`'s day.
    pub(super) fn sim_weather(&self, key: Option<&str>, start_unix_s: f64) -> SimWeather {
        // US-34, tests only: `pyren3dMaterielSet({ weather })`.
        if let Some(values) = self.gear.forced {
            return SimWeather::Fixed {
                values,
                source: pyren3d_terrain::weather::Source::Scenario(
                    pyren3d_terrain::weather::ScenarioId::BeauFroid,
                ),
            };
        }
        // US-35, tests only: `pyren3dMeteoSeriesSet({ rows })`.
        if key.is_none_or(|k| k == "live") {
            if let Some(ws) = self.weather.injected_series.as_ref() {
                return SimWeather::Series(Arc::clone(ws));
            }
        }
        let choice = match key {
            Some("live") => Choice::Live,
            Some(k) => ScenarioId::from_key(k).map_or(Choice::Live, Choice::Scenario),
            None => self.weather.meteo.choice,
        };
        match choice {
            Choice::Scenario(id) => SimWeather::Series(Arc::new(WeatherSeries::scenario(
                id,
                local_midnight(start_unix_s),
            ))),
            Choice::Live => {
                let cache = &self.weather.meteo.cache;
                let entry = self
                    .weather
                    .cell
                    .and_then(|c| cache.get(c))
                    .or(cache.latest());
                if let Some(e) = entry {
                    let others: Vec<_> =
                        cache.entries.iter().map(|x| (x.cell, &x.reading)).collect();
                    if let Some(ws) =
                        WeatherSeries::live((e.cell, &e.reading, e.fetched_at_ms), &others)
                    {
                        let p = self.weather.point;
                        let projection = self.layout.projection;
                        let geo = LocalGeo::around(p[0], p[1], &|x, y| projection.to_wgs84(x, y));
                        return SimWeather::Series(Arc::new(ws.with_geo(geo)));
                    }
                }
                // Nothing cached: the US-30 fallback values, constant.
                match self
                    .weather
                    .resolved
                    .filter(|r| !matches!(r.source, pyren3d_terrain::weather::Source::Scenario(_)))
                {
                    Some(r) => SimWeather::Fixed {
                        values: r.values,
                        source: r.source,
                    },
                    None => SimWeather::None,
                }
            }
        }
    }

    /// US-35: the ghost's frozen weather (computed once per key and day).
    fn ghost_sim_weather(&mut self) -> SimWeather {
        let Some((key, start)) = self
            .sortie
            .ghost
            .as_ref()
            .map(|g| (g.weather.clone(), g.start_unix_s))
        else {
            return SimWeather::None;
        };
        let day = local_midnight(start as f64);
        let live = ScenarioId::from_key(&key).is_none();
        if let Some((k, d, w)) = self.sortie.ghost.as_ref().and_then(|g| g.frozen.as_ref()) {
            if *k == key && (live || *d == day) {
                return w.clone();
            }
        }
        let w = self.sim_weather(Some(&key), start as f64);
        if matches!(w, SimWeather::Series(_)) {
            if let Some(g) = self.sortie.ghost.as_mut() {
                g.frozen = Some((key, day, w.clone()));
            }
        }
        w
    }

    /// `(sunset, scene time now)`, Unix s.
    pub(super) fn sortie_sun(&self) -> (Option<f64>, f64) {
        // US-36, test hook: `pyren3dRefugeSet({ time })` forces the start.
        let start = self
            .refuge_start_override()
            .unwrap_or(self.scene_unix_ms() / 1_000.0);
        let lat = self.layout.projection.center_lat_deg;
        let lon = self.layout.projection.center_lon_deg;
        (
            sun_times(start * 1_000.0, lat, lon).map(|(_, set)| set / 1_000.0),
            start,
        )
    }

    fn water_points_local(&self) -> (Vec<[f64; 2]>, Vec<bool>) {
        (self.water.local.clone(), self.water.potable.clone())
    }

    // --- the frame ----------------------------------------------------------

    /// Early in the frame: the page's actions.
    pub(super) fn sortie_actions(&mut self) {
        for action in page::take_actions() {
            self.sortie_action(action);
        }
        if page::take_forget() {
            self.sortie_forget_bilan();
        }
        // A ghost waiting for the profile form.
        if let Some(source) = self.sortie.ghost_waits_profile.clone() {
            if crate::profil::active_profile().is_some() {
                self.sortie.ghost_waits_profile = None;
                self.ghost_open(&source);
            } else if !crate::profil::is_open() {
                self.sortie.ghost_waits_profile = None;
            }
        }
    }

    fn sortie_action(&mut self, action: SortieAction) {
        match action {
            SortieAction::Bar(key, value) => match key.as_str() {
                "mult" => {
                    if let Ok(i) = value.parse::<usize>() {
                        self.sortie_set_multiplier(i, false);
                    }
                }
                "pause" => {
                    self.sortie_key(TrailKey::Pause);
                }
                "end" => {
                    self.sortie_key(TrailKey::EndRun);
                }
                "zone" => self.dest_effort(&value),
                "gestion" => {
                    if let Some(g) = Gestion::parse(&value) {
                        self.sortie.gestion = g;
                        page::save_gestion(g.key());
                        if let Some(run) = self.trail_run_mut() {
                            run.setup.gestion = g;
                        }
                    }
                }
                "autoplay" => {
                    if !self.trail_run().is_some_and(|r| r.auto && r.started()) {
                        self.sortie_key(TrailKey::Autoplay);
                    }
                }
                "place-start" => self.sortie_place_at_start(),
                "far-close" => self.sortie.far = None,
                _ => {}
            },
            SortieAction::Guard(end) => self.guard_close(end),
            SortieAction::Alert(choice) => {
                if let Some(run) = self.trail_run_mut() {
                    match choice.as_str() {
                        "apply" => run.resume(true),
                        "continue" => run.resume(false),
                        _ => {}
                    }
                }
            }
            SortieAction::ShowBilan => {
                if self.sortie.bilan.is_some() {
                    self.trail_candidates();
                    self.sortie.bilan_open = true;
                }
            }
            SortieAction::CloseBilan => {
                if self.sortie.bilan_open {
                    self.sortie.bilan_open = false;
                    self.return_after_bilan();
                }
            }
            SortieAction::DeleteBilan => {
                if !self.sortie.demo {
                    page::delete_bilan();
                }
                self.sortie.bilan = None;
                self.sortie.bilan_open = false;
                self.sortie.played = None;
                self.return_after_bilan();
            }
            SortieAction::Export => self.ghost_open("bilan"),
            SortieAction::Axis(v) => {
                self.sortie.axis = if v == "temps" {
                    Axis::Time
                } else {
                    Axis::Distance
                };
            }
            SortieAction::GhostOpen(source) => self.ghost_open(&source),
            SortieAction::Ghost(key, value) => self.ghost_control(&key, &value),
            SortieAction::Debug(json) => self.sortie_debug(&json),
        }
    }

    /// Entering the Réaliste: « Prête » and its pills.
    pub(super) fn sortie_entered(&mut self) {
        let now = now_s();
        self.sortie.entered = true;
        self.sortie.reset_clock();
        let _ = now;
        // Shown at the end of this frame (after the Trail's own pills).
        self.sortie.ready_due = true;
    }

    /// Leaving the Réaliste: the scene time and the weather fetches back.
    pub(super) fn sortie_left(&mut self) {
        self.sortie.entered = false;
        self.sortie.hold_weather = false;
        self.sortie.guard = false;
        self.sortie.far = None;
        self.sortie.auto_paused = false;
        self.sortie.resume_at = None;
        self.sortie.sun_frozen = false;
        self.trail.sun = None;
    }

    /// The autoplay's frame (`true`: it drove the runner this frame).
    pub(super) fn sortie_autoplay_frame(&mut self, dt: f64) -> bool {
        let Some(run) = self.trail_run() else {
            return false;
        };
        if !run.auto || !matches!(run.phase, Phase::Running | Phase::Paused) {
            return false;
        }
        self.sortie_auto_pause(dt);
        let now = now_s();
        let running = self.trail_run().is_some_and(|r| r.phase == Phase::Running);
        let held = self.sortie.guard || self.sortie.bilan_open;
        if !running || held {
            // Preserve the fraction of the current stride across a pause.
            self.trail.speed = 0.0;
            return true;
        }
        let f = self.sortie_frame_steps(dt);
        for _ in 0..f.steps {
            let Some(physio) = self.trail.physio.as_mut() else {
                break;
            };
            self.sortie.render_from_m = Some(physio.run.cursor_d);
            physio.readings.record(&physio.run);
            let out = physio.run.step(Motion::Route);
            if let Some(frame) = out.frame {
                physio.frame = Some(frame);
            }
            let running = physio.run.phase == Phase::Running;
            self.sortie_step_pills(&out, now);
            if !running {
                break;
            }
        }
        if let Some(run) = self.trail_run_mut() {
            run.real_played_s += dt;
        }
        self.sortie_place_interpolated(f.alpha);
        true
    }

    /// Pills of a step: grouped automatic actions and alerts.
    fn sortie_step_pills(&mut self, out: &pyren3d_terrain::sortie::sim::StepOut, now: f64) {
        if let Some(run) = self.trail_run() {
            let state = &run.rt.resilience;
            if state.recovery_s == 300. {
                ui::show_pill("Récupération imposée · 5 min", 5., true, now);
            }
        }
        if let Some(a) = out.alert {
            ui::show_pill(alert_question(a.kind), 4.0, true, now);
            if a.kind == AlertKind::Sunset {
                ui::show_pill(SUN_SET_TEXT, 4.0, true, now);
            }
        }
        // US-37: the locked Relance notch ended (Souffle vide).
        if out.relance_ended {
            let z = self.trail_run().map_or(2, |r| r.rt.control.target);
            self.dest_relance_ended(z);
        }
        // US-35: the single « Au-delà de la prévision » pill.
        if let (Some(h), None) = (out.beyond, out.alert) {
            ui::show_pill(
                &pyren3d_terrain::sortie::meteo::beyond_text(h),
                6.0,
                false,
                now,
            );
        }
        if out.actions.is_empty() || out.alert.is_some() {
            return;
        }
        if multiplier(self.sortie.mult_index) >= sp().pastilles_groupees_des {
            if now > self.sortie.grouped_until {
                self.sortie.grouped = 0;
            }
            self.sortie.grouped += out.actions.len() as u32;
            self.sortie.grouped_until = now + ACTION_PILL_S;
            let text = if self.sortie.grouped == 1 {
                pyren3d_terrain::sortie::text::event_label(&out.actions[0])
                    .unwrap_or_else(|| "1 action automatique".into())
            } else {
                format!("{} actions automatiques", self.sortie.grouped)
            };
            ui::show_pill(&text, ACTION_PILL_S, false, now);
        } else {
            // The action bar already names the active stop and counts it down.
            // Still report an unrelated action from the same simulation step.
            let stopped = self.trail_run().is_some_and(|run| run.rt.standing_still());
            let action = out.actions.iter().rfind(|event| {
                !stopped
                    || !matches!(
                        event,
                        EventKind::Gesture { .. }
                            | EventKind::Layer { .. }
                            | EventKind::Refill { .. }
                            | EventKind::RefugeSupply { .. }
                            | EventKind::RefugeWater { .. }
                    )
            });
            if let Some(text) = action.and_then(pyren3d_terrain::sortie::text::event_label) {
                ui::show_pill(&text, ACTION_PILL_S, false, now);
            }
        }
    }

    /// The runner drawn between the last two steps.
    fn sortie_place_interpolated(&mut self, alpha: f64) {
        let Some(run) = self.trail_run() else {
            return;
        };
        let Some(b) = run.samples.last().copied().or(run.origin) else {
            return;
        };
        let ([x, y], heading, camera_heading) =
            if let Some(route) = run.route.as_ref().filter(|_| run.auto || run.arrived) {
                // The route cursor is local to this track. Sample distances
                // also count manual kilometres and any previous destinations.
                let from = self.sortie.render_from_m.unwrap_or(run.cursor_d);
                let d = if run.phase == Phase::Running {
                    from + (run.cursor_d - from) * alpha
                } else {
                    run.cursor_d
                };
                route.render_pose(d)
            } else {
                ([b.x, b.y], self.trail.heading, self.trail.heading)
            };
        let settled = alpha >= 1.0 || run.phase != Phase::Running;
        let speed = if run.phase == Phase::Running {
            b.speed_mps
        } else {
            0.0
        };
        let slope = b.slope.atan().to_degrees();
        if settled {
            self.sortie.render_from_m = None;
        }
        self.sortie.camera_heading = Some(camera_heading);
        let h = self.trail_ground_at(x, y);
        self.trail.feet = [x, h, y];
        self.trail.heading = heading;
        self.trail.speed = speed;
        self.trail.slope = slope;
        self.trail.reset_runner(x, y, heading);
    }

    /// Advance the manual solo runner and its 1 Hz model on the same clock.
    /// Returns ground distance and simulated time, independent of wall time.
    pub(super) fn sortie_manual_frame(&mut self, dt: f64, keys: RunKeys) -> (f64, f64) {
        self.sortie_auto_pause(dt);
        if self.sortie.guard || self.sortie.bilan_open {
            return (0., 0.);
        }
        let moving_keys = keys.forward || keys.back || keys.left || keys.right;
        let now = now_s();
        // US-36: a direction key interrupts the stop at a refuge (the
        // water poured is kept, the purchases are not made).
        if moving_keys {
            if let Some(physio) = self.trail.physio.as_mut() {
                if physio.run.phase == Phase::Running && physio.run.refuge_interrupt() {
                    ui::show_pill(REFUGE_INTERRUPTED, 3.0, false, now);
                }
            }
        }
        let Some(phase) = self.trail_run().map(|run| run.phase) else {
            return (0., 0.);
        };
        if phase == Phase::Paused {
            if moving_keys && !self.sortie.move_pill {
                ui::show_pill(PAUSED_PILL, 3.0, false, now);
            }
            self.sortie.move_pill = moving_keys;
            self.trail_physio_substep(keys, dt);
            return (0., 0.);
        }
        self.sortie.move_pill = false;
        // A first movement can start a manual run. Keep the clock stopped
        // while waiting for input or facing impassable terrain.
        let mut distance = 0.;
        if phase == Phase::Ready {
            let origin = self.trail_feet_xyz();
            distance = self.trail_physio_substep(keys, dt);
            if distance <= 0. {
                return (0., 0.);
            }
            let start = self
                .refuge_start_override()
                .unwrap_or_else(|| self.scene_unix_ms() / 1_000.);
            let run = self.trail_run_mut().expect("manual run");
            run.setup.start_unix_s = start;
            run.start(false, origin);
        } else if phase != Phase::Running {
            return (0., 0.);
        }
        let run = self.trail_run_mut().expect("manual run");
        run.real_played_s += dt;
        if !run.weather_frozen {
            let start = run.setup.start_unix_s;
            let weather = self.sim_weather(None, start);
            self.trail_run_mut()
                .expect("manual run")
                .freeze_weather(weather);
        }
        let frame = self.sortie_frame_steps(dt);
        let mut elapsed = 0.;
        for (seconds, tick) in frame.manual_intervals() {
            if phase != Phase::Ready {
                // Keep terrain and junction checks at normal frame resolution.
                let n = (seconds / sp().image_max_s).ceil().max(1.) as u32;
                for _ in 0..n {
                    distance += self.trail_physio_substep(keys, seconds / f64::from(n));
                }
            }
            elapsed += seconds;
            if tick && !self.sortie_manual_tick(now) {
                break;
            }
        }
        (distance, elapsed)
    }

    fn sortie_manual_tick(&mut self, now: f64) -> bool {
        let pos = self.trail_feet_xyz();
        let physio = self.trail.physio.as_mut().expect("manual run");
        let moved = std::mem::take(&mut physio.pending_m);
        let boost = std::mem::take(&mut physio.boost);
        physio.readings.record(&physio.run);
        let out = physio.run.step(Motion::Manual(ManualInput {
            pos,
            moved_m: moved,
            slope: physio.slope,
            difficulty: physio.difficulty,
            surface: physio.surface,
            boost,
        }));
        if let Some(mut frame) = out.frame {
            frame.readout.speed_mps = self.trail.speed;
            physio.frame = Some(frame);
        }
        // US-35: « Orage annoncé dans 30 min » (pill by hand) and the
        // single « Au-delà de la prévision » pill.
        if let Some(m) = out.storm {
            ui::show_pill(
                &pyren3d_terrain::sortie::text::storm_text(m),
                8.0,
                true,
                now,
            );
        }
        if let Some(h) = out.beyond {
            ui::show_pill(
                &pyren3d_terrain::sortie::meteo::beyond_text(h),
                6.0,
                false,
                now,
            );
        }
        // US-37: the locked Relance notch ended (Souffle vide).
        if out.relance_ended {
            ui::show_pill(
                &pyren3d_terrain::destination::actions::relance_ended_text(
                    physio.run.rt.control.target,
                ),
                3.0,
                false,
                now,
            );
        }
        physio.run.phase == Phase::Running
    }

    pub(super) fn resume_for_list_choice(&mut self) {
        // Only release a pause owned by the fast-play list. Never bypass
        // a manual pause, a hidden tab or a pending decision.
        if self.dest.list_open
            && self.sortie.auto_paused
            && !ui::page_hidden()
            && !super::app_map::help_open()
            && !ui::search_open()
            && !crate::sac::is_open()
            && !self.dest_choosing()
            && self
                .trail_run()
                .is_some_and(|r| r.phase == Phase::Paused && r.pending.is_none())
        {
            self.sortie.auto_paused = false;
            self.sortie.resume_at = None;
            if let Some(run) = self.trail_run_mut() {
                run.resume(false);
            }
        }
    }

    /// Only the window presenting the canvas must remain visible. Mobile already
    /// suspends frames while hidden. Help / search resume after 0.5 s, the Sac
    /// beyond ×1 in solo play.
    fn sortie_auto_pause(&mut self, _dt: f64) {
        let now = now_s();
        let Some((phase, fast)) = self.trail_run().map(|r| (r.phase, r.mult_index > 0)) else {
            return;
        };
        if !matches!(phase, Phase::Running | Phase::Paused) {
            return;
        }
        if self.mobile.is_none() && (ui::page_hidden() || page::take_hidden()) {
            if phase == Phase::Running {
                self.trail_run_mut().expect("run").pause();
            }
            self.sortie.auto_paused = false;
            self.sortie.resume_at = None;
            if !self.sortie.hidden_seen {
                self.sortie.hidden_seen = true;
                self.sortie_write_interrupted();
            }
            return;
        }
        self.sortie.hidden_seen = false;
        let cause = super::app_map::help_open()
            || ui::search_open()
            || (fast && crate::sac::is_open())
            // US-37: the choice view; a ▾ list of the rail beyond ×1.
            || self.dest_choosing()
            || (fast && self.dest.list_open);
        let running = phase == Phase::Running;
        if cause {
            if running {
                self.trail_run_mut().expect("run").pause();
                self.sortie.auto_paused = true;
            }
            self.sortie.resume_at = None;
        } else if self.sortie.auto_paused {
            match self.sortie.resume_at {
                None => {
                    self.sortie.resume_at =
                        Some(now + pyren3d_terrain::trail_mode::spec::RESUME_DELAY_S)
                }
                Some(at) if now >= at => {
                    if let Some(run) = self.trail_run_mut() {
                        run.resume(false);
                    }
                    self.sortie.auto_paused = false;
                    self.sortie.resume_at = None;
                }
                _ => {}
            }
        }
    }

    /// The provisional « Interrompue » bilan (hidden tab).
    fn sortie_write_interrupted(&mut self) {
        if self.sortie.demo {
            return;
        }
        let Some(b) = self.sortie_bilan_of_run(true) else {
            return;
        };
        if worth_keeping(Params::v1(), &b.totals) {
            page::save_bilan(&b);
            self.sortie.bilan = Some(b);
        }
    }

    fn sortie_bilan_of_run(&self, interrupted: bool) -> Option<StoredBilan> {
        let physio = self.trail.physio.as_ref()?;
        let run = &physio.run;
        let (name, source, estimate) = match (&self.sortie.route, &run.route) {
            (Some(r), Some(p)) if !self.dest_active() && p.name.as_ref() == Some(&r.name) => {
                (Some(r.name.clone()), r.source, r.estimate_s)
            }
            (Some(_), Some(p)) => (p.name.clone(), "destination", None),
            (None, Some(p)) => (p.name.clone(), "trace", None),
            _ => (None, "libre", None),
        };
        let weather = match &run.setup.weather {
            SimWeather::None => None,
            SimWeather::Fixed {
                source: pyren3d_terrain::weather::Source::Scenario(id),
                ..
            } => Some(format!("scénario {}", id.scenario().label)),
            SimWeather::Series(ws) => match ws.origin {
                pyren3d_terrain::weather::SeriesOrigin::Scenario { id, .. } => {
                    Some(format!("scénario {}", id.scenario().label))
                }
                _ => Some("du jour".to_string()),
            },
            _ => Some("du jour".to_string()),
        };
        build(
            run,
            &BilanContext {
                name,
                source,
                estimated_s: estimate,
                weather,
                interrupted,
            },
        )
        .map(|mut b| {
            b.run_id = Some(physio.run_id.clone());
            b.wildlife = self.fauna.seen;
            b.with_destination(self.dest.guide.bilan())
        })
    }

    /// The run is over (X, the guard, leaving the Réaliste): its bilan
    /// (kept when worth it, shown until closed), the 1 s recording kept for
    /// the export. Called by `trail_realiste_end` before the Réaliste resets.
    pub(super) fn sortie_finish(&mut self) {
        // Even a voluntary stop before the first full second has no resume.
        if !self.sortie.demo
            && self.trail.adventure.is_none()
            && self.race.is_none()
            && self
                .sortie
                .route
                .as_ref()
                .is_some_and(|r| r.source == "itineraire")
        {
            if let Some(p) = &self.trail.physio {
                page::solo_event("solo-ended", Some(&p.run_id));
            }
        }
        let Some(b) = self.sortie_bilan_of_run(false) else {
            return;
        };
        let weather = ghost_weather(&self.trail.physio.as_ref().expect("physio").run);
        let physio = self.trail.physio.as_mut().expect("physio");
        physio.run.end();
        self.sortie.played = Some(Played {
            run: physio.run.clone(),
            name: b.name.clone(),
            weather,
        });
        if !self.sortie.demo && worth_keeping(Params::v1(), &b.totals) {
            page::save_bilan(&b);
        }
        page::set_provisional(None);
        self.sortie.bilan = Some(b);
        self.sortie.bilan_open = true;
        self.sortie.hold_weather = false;
        // US-37: the destination ends with the run.
        self.dest_reset();
        self.sortie.sun_frozen = false;
        self.sortie.reset_clock();
        self.trail.sun = None;
        self.trail.card = Card::Hidden;
    }

    /// A new run in « Prête » after the end (same route kept).
    pub(super) fn sortie_fresh_run(&mut self) {
        let route = self.sortie.route.clone();
        let profile = route.and_then(|r| {
            self.sortie
                .profiles
                .iter()
                .find(|(k, _)| *k == r.key)
                .map(|(_, p)| p.clone())
        });
        let gestion = self.sortie.gestion;
        if let Some(physio) = self.trail.physio.as_mut() {
            let rt = physio.run.rt.clone();
            let zone = rt.control.target;
            physio.run_id = crate::tracks::new_uuid();
            physio.actions = Default::default();
            physio.readings = Default::default();
            physio.run = Sortie::new(
                rt,
                profile,
                Setup {
                    gestion,
                    zone,
                    ..Setup::default()
                },
            );
            physio.pending_m = 0.0;
        }
    }

    pub(super) fn solo_finish_camera(&mut self) {
        let Some(start) = self.sortie.finish_at else {
            return;
        };
        let progress = crate::race_camera::progress(now_s() - start);
        if let Some(t) = progress.filter(|_| {
            self.sortie.bilan_open
                && self.canvas.has_attribute("data-solo-finish")
                && !self.canvas.has_attribute("data-home")
        }) {
            let [x, y, z] = self.trail.feet;
            let target = glam::Vec3::new(x as f32, y as f32 + 1.15, z as f32);
            self.camera = self.race_shot(
                target,
                self.trail.heading as f32,
                crate::race_camera::finish(t),
            );
            // An eye-level view normally suppresses the local body.
            if let Some(gpu) = &mut self.gpu {
                gpu.runner.visible = gpu.runner.loaded();
            }
        } else {
            self.canvas.remove_attribute("data-solo-finish").ok();
            self.sortie.finish_at = None;
            self.trail.sun = None;
        }
    }

    /// Late in the frame: the scene time, the bar, the overlays, the bilan,
    /// the ghost, `beforeunload`, `pyren3dSortieInfo`.
    pub(super) fn sortie_paint(&mut self) {
        // Autoplay pauses on arrival. The final sample has now been placed.
        if self.trail_run().is_some_and(|r| {
            (r.arrived && !r.partial || r.rt.resilience.retired.is_some()) && r.pending.is_none()
        }) && !self.sortie.bilan_open
            && !self.sortie.guard
        {
            let sun = self.trail.sun;
            self.finish_with_bilan();
            if let Some(b) = self.sortie.bilan.as_ref().filter(|b| {
                self.sortie.bilan_open && b.completed() && !super::app_map::reduced_motion()
            }) {
                self.trail.sun = sun;
                self.sortie.finish_at = Some(now_s());
                let result = serde_json::json!({
                    "time": b.totals.total_s,
                    "meters": b.totals.distance_m,
                    "ascent": b.totals.ascent_m,
                });
                self.canvas
                    .set_attribute("data-solo-finish", &result.to_string())
                    .ok();
            }
        }
        self.ghost_frame();
        let realistic = self.trail_realiste_active();
        if std::mem::take(&mut self.sortie.ready_due)
            && realistic
            && std::mem::take(&mut self.sortie.interrupted_pill)
        {
            ui::show_pill(INTERRUPTED_PILL, READY_PILL_S, false, now_s());
        }
        // Scene time = start + simulated time, the light frozen 1 h before
        // sunset (decision 25).
        if let Some(run) = self.trail_run().filter(|r| r.started()) {
            let t =
                run.setup.start_unix_s + (f64::from(run.clock_s) / SUN_STEP_S).floor() * SUN_STEP_S;
            let lat = self.layout.projection.center_lat_deg;
            let lon = self.layout.projection.center_lon_deg;
            let ms = daylight_clamp(t * 1_000.0, lat, lon);
            self.sortie.sun_frozen = ms < t * 1_000.0 - 1.0;
            self.trail.sun = Some(ms);
        }
        let overlay = if !realistic {
            None
        } else if self.sortie.guard {
            let total = self.trail_run().map_or(0, |r| r.clock_s);
            Some(guard_markup(total))
        } else if let Some(a) = self
            .trail_run()
            .and_then(|r| r.pending.filter(|_| r.phase == Phase::Paused))
        {
            Some(decision_markup(a.kind, a.t_s, self.trail_run()))
        } else {
            self.sortie.far.filter(|_| self.trail_run().is_some_and(|r| !r.started())).map(|off| {
                format!(
                    r#"<div class="so-guard" role="dialog" aria-labelledby="so-far-t"><p class="so-guard-t" id="so-far-t">{}</p><div class="so-guard-b"><button type="button" class="so-btn so-primary" data-so="place-start">Placer au départ</button><button type="button" class="so-btn" data-so="far-close">Fermer</button></div></div>"#,
                    esc(&far_text(off))
                )
            })
        };
        page::paint_overlay(overlay.as_deref());
        let bilan =
            if self.sortie.bilan_open && self.sortie.finish_at.is_none() {
                self.sortie.bilan.as_ref().map(|b| {
                    let cands: Vec<pyren3d_terrain::physio::realiste_ui::Candidate<'_>> =
                        self.trail
                            .candidates
                            .iter()
                            .map(|(id, name, color)| {
                                pyren3d_terrain::physio::realiste_ui::Candidate { id, name, color }
                            })
                            .collect();
                    let export = if self.sortie.played.is_some() {
                        Export::Ready
                    } else {
                        Export::Gone
                    };
                    bilan_markup(b, &cands, export, self.sortie.axis)
                })
            } else {
                None
            };
        page::paint_bilan(bilan.as_deref());
        // The provisional « Interrompue » bilan, every 5 s (the hidden-tab
        // listener writes it: a hidden tab gets no frame).
        let now = now_s();
        if now >= self.sortie.provisional_at {
            self.sortie.provisional_at = now + 5.0;
            let json = if !self.sortie.demo && self.run_in_progress() {
                self.sortie_bilan_of_run(true)
                    .filter(|b| worth_keeping(Params::v1(), &b.totals))
                    .map(|b| b.to_json())
            } else {
                None
            };
            page::set_provisional(json);
        }
        let guard = self.trail_run().is_some_and(|r| {
            matches!(r.phase, Phase::Running | Phase::Paused)
                && f64::from(r.samples.iter().filter(|s| s.moving).count() as u32)
                    > sp().avertissement_fermeture_s
        });
        page::set_unload_guard(guard);
        self.publish_sortie_info();
    }

    /// Sign-out or profile removed: the bilan goes (6.3).
    pub(super) fn sortie_forget_bilan(&mut self) {
        self.sortie.retry = None;
        self.sortie.demo = false;
        page::delete_bilan();
        self.sortie.bilan = None;
        self.sortie.bilan_open = false;
        self.sortie.home_after_bilan = false;
        self.sortie.played = None;
    }

    // --- the ghost -------------------------------------------------------------

    fn ghost_open(&mut self, source: &str) {
        let now_ms = super::now_ms();
        if source == "bilan" {
            let Some(played) = &self.sortie.played else {
                return;
            };
            let start = played.run.setup.start_unix_s as i64;
            let g = GhostUi {
                source: "bilan".into(),
                name: played.name.clone().unwrap_or_else(|| "Sortie libre".into()),
                route: None,
                weather: "live".into(),
                start_unix_s: start,
                zone: played.run.setup.zone,
                include_hr: false,
                all_alerts: false,
                run: Some(GhostRun {
                    sortie: played.run.clone(),
                    done: true,
                }),
                started_ms: now_ms,
                dirty_at: None,
                summary: None,
                points: Vec::new(),
                bytes: 0,
                step_ms: None,
                error: None,
                frozen: None,
            };
            self.sortie.ghost = Some(g);
            self.ghost_finish();
            return;
        }
        // No profile: the form; the generation resumes after « Enregistrer ».
        if crate::profil::active_profile().is_none() {
            self.sortie.ghost_waits_profile = Some(source.to_string());
            crate::profil::open();
            return;
        }
        let (key, name, profile) = if let Some(rank) = source.strip_prefix("discover:") {
            let Ok(rank) = rank.parse::<usize>() else {
                return;
            };
            match self.discover_route_profile(rank) {
                Some(x) => x,
                None => return,
            }
        } else if let Some(rank) = self
            .discover_focus()
            .map(|f| f.0)
            .filter(|_| self.sortie.route.is_none())
        {
            // The Sac's route: the one in focus in Découvrir.
            match self.discover_route_profile(rank) {
                Some(x) => x,
                None => return,
            }
        } else {
            let Some(key) = self.sortie_route_key() else {
                return;
            };
            let Some(p) = self.sortie_profile(&key) else {
                return;
            };
            let name = self
                .sortie
                .route
                .as_ref()
                .map(|r| r.name.clone())
                .or_else(|| p.name.clone())
                .unwrap_or_default();
            (key, name, p)
        };
        let _ = key;
        self.ghost_open_with(source, name, profile);
    }

    fn ghost_open_with(&mut self, source: &str, name: String, profile: RouteProfile) {
        let now_ms = super::now_ms();
        let weather = match self.weather.meteo.choice {
            Choice::Live => "live".to_string(),
            Choice::Scenario(id) => id.key().to_string(),
        };
        // US-35: from the Sac, the start chosen on its hourly band.
        let start = match self.sac.depart_s.filter(|_| source == "sac") {
            Some(t) => (t / 60.0).floor() as i64 * 60,
            None => self.ghost_default_start(&weather),
        };
        let zone = self
            .trail
            .physio
            .as_ref()
            .map_or(2, |p| p.run.rt.control.target);
        self.sortie.ghost = Some(GhostUi {
            source: source.to_string(),
            name,
            route: Some(profile),
            weather,
            start_unix_s: start,
            zone,
            include_hr: false,
            all_alerts: false,
            run: None,
            started_ms: now_ms,
            dirty_at: Some(0.0),
            summary: None,
            points: Vec::new(),
            bytes: 0,
            step_ms: None,
            error: None,
            frozen: None,
        });
    }

    /// Scene time at the minute with today's weather; a scenario's own
    /// hour otherwise.
    fn ghost_default_start(&self, weather: &str) -> i64 {
        match ScenarioId::from_key(weather) {
            // US-35: a dynamic scenario starts at its source hour as
            // labelled in the archive (local hour of the replay).
            Some(id) if id.dynamic() => {
                let u = id.scenario().utc;
                let (y, mo, d, h) = (
                    u[0..4].parse::<i32>().unwrap_or(2025),
                    u[5..7].parse::<u32>().unwrap_or(1),
                    u[8..10].parse::<u32>().unwrap_or(1),
                    u[11..13].parse::<u32>().unwrap_or(9),
                );
                paris_to_utc(y, mo, d, (h + 1).min(23), 0)
            }
            Some(id) => parse_iso_utc(id.scenario().utc).unwrap_or(0),
            None => ((self.scene_unix_ms() / 1_000.0) / 60.0).floor() as i64 * 60,
        }
    }

    fn ghost_control(&mut self, key: &str, value: &str) {
        let now_ms = super::now_ms();
        let Some(g) = self.sortie.ghost.as_mut() else {
            return;
        };
        match key {
            "close" => {
                self.sortie.ghost = None;
                return;
            }
            "hr" => {
                g.include_hr = !g.include_hr;
                self.ghost_finish();
                return;
            }
            "all-alerts" => g.all_alerts = true,
            "weather" => {
                g.weather = value.to_string();
                if g.source != "bilan" {
                    g.dirty_at = Some(now_ms);
                }
            }
            "zone" => {
                if let Ok(z) = value.parse::<u8>() {
                    g.zone = z.clamp(1, 5);
                    g.dirty_at = Some(now_ms);
                }
            }
            "start" => {
                if let Some(t) = parse_local(value) {
                    g.start_unix_s = t;
                    if g.source == "bilan" {
                        self.ghost_finish();
                    } else {
                        g.dirty_at = Some(now_ms);
                    }
                }
            }
            "download" => self.ghost_download(),
            _ => {}
        }
        if key == "weather" {
            if let Some(g) = self.sortie.ghost.as_mut() {
                if g.source == "bilan" {
                    return;
                }
                // A scenario starts at its own hour by default.
                if ScenarioId::from_key(value).is_some() {
                    let w = value.to_string();
                    let start = self.ghost_default_start(&w);
                    if let Some(g) = self.sortie.ghost.as_mut() {
                        g.start_unix_s = start;
                    }
                }
            }
        }
    }

    /// The simulation of the popover, time-sliced (≈ 8 ms per frame).
    fn ghost_frame(&mut self) {
        let now_ms = super::now_ms();
        let start_new = self
            .sortie
            .ghost
            .as_ref()
            .and_then(|g| g.dirty_at)
            .is_some_and(|at| now_ms - at >= DEBOUNCE_MS);
        if start_new {
            self.ghost_start_run();
        }
        let mut finished = false;
        if let Some(g) = self.sortie.ghost.as_mut() {
            if let Some(run) = g.run.as_mut().filter(|r| !r.done) {
                let t0 = super::now_ms();
                let before = run.sortie.clock_s;
                while !run.done && super::now_ms() - t0 < SLICE_MS {
                    run.run(400);
                }
                let spent = super::now_ms() - t0;
                let steps = run.sortie.clock_s - before;
                if steps > 0 {
                    g.step_ms = Some(spent / f64::from(steps));
                }
                finished = run.done;
            }
        }
        if finished {
            self.ghost_finish();
        }
        self.ghost_paint();
    }

    fn ghost_start_run(&mut self) {
        let weather = self.ghost_sim_weather();
        let Some(profile) = crate::profil::active_profile() else {
            return;
        };
        let sac = crate::sac::current();
        let plan = self.sac_plan_g_h(&sac);
        let lat = self.layout.projection.center_lat_deg;
        let lon = self.layout.projection.center_lon_deg;
        // US-36: the refuges and a copy of the Sac's « au refuge » articles.
        let sites = self.refuge_sites();
        let au_refuge = crate::sac::au_refuge().articles;
        let Some(g) = self.sortie.ghost.as_mut() else {
            return;
        };
        g.dirty_at = None;
        let Some(route) = g.route.clone() else {
            return;
        };
        // US-34: the Sac's gear too (a copy: the ghost changes nothing).
        let mut rt = realiste_for_with(&profile, &sac, &crate::sac::materiel());
        rt.control
            .set_intensity(pyren3d_terrain::fantome::generate::preset(g.zone));
        let start = g.start_unix_s as f64;
        let setup = Setup {
            start_unix_s: start,
            sunset_unix_s: sun_times(start * 1_000.0, lat, lon).map(|(_, s)| s / 1_000.0),
            weather,
            plan_g_h: plan,
            gestion: Gestion::Auto,
            zone: g.zone,
            ghost: true,
        };
        g.run = Some(GhostRun::with_refuges(rt, route, setup, sites, au_refuge));
        g.started_ms = super::now_ms();
        g.summary = None;
        g.points.clear();
        g.bytes = 0;
    }

    /// The Sac's plan, g/h (the planned duration typed, or the route's).
    /// Passe réalisme: capped at the physiological caps and 0 for a short
    /// run (`autoplay_plan_g_h`) — no more « Sac vide » after 13 min.
    pub(super) fn sac_plan_g_h(&self, sac: &pyren3d_terrain::physio::sac::Sac) -> Option<f64> {
        let duration = self.sac.route_s.map(|s| s / 3_600.0).or(sac.duree_prevue_h);
        pyren3d_terrain::physio::sac::autoplay_plan_g_h(
            &Params::v1().alimentation,
            sac.carbs_g(),
            duration,
            sac.has_multi(),
        )
    }

    /// Passe réalisme: the ghost's physiology for `pyren3dPhysioInfo`
    /// (`null` without a ghost run).
    pub(super) fn ghost_physio_json(&self) -> serde_json::Value {
        let Some(run) = self.sortie.ghost.as_ref().and_then(|g| g.run.as_ref()) else {
            return serde_json::Value::Null;
        };
        let s = &run.sortie;
        match s.last_readout.as_ref() {
            Some(r) => {
                let mut v = s.rt.physio_info(r, s.plan_target_g_h());
                if let Some(o) = v.as_object_mut() {
                    o.insert("clockS".into(), s.clock_s.into());
                    o.insert("done".into(), run.done.into());
                    o.insert(
                        "sacEmptyAlerts".into(),
                        s.alerts
                            .iter()
                            .filter(|a| a.kind == pyren3d_terrain::sortie::sim::AlertKind::SacEmpty)
                            .count()
                            .into(),
                    );
                    o.insert("portionsEaten".into(), s.rt.fuel.portions.into());
                }
                v
            }
            None => serde_json::json!({ "clockS": s.clock_s, "done": run.done }),
        }
    }

    /// The summary and the file (size, points) of a finished run.
    fn ghost_finish(&mut self) {
        let projection = self.layout.projection;
        let meta = self.ghost_meta();
        let Some(g) = self.sortie.ghost.as_mut() else {
            return;
        };
        let Some(run) = g.run.as_ref().filter(|r| r.done) else {
            return;
        };
        let s = summary(run);
        let to_lonlat = |x: f64, y: f64| projection.to_wgs84(x, y);
        g.points = points(&run.sortie, &to_lonlat);
        if let Some(meta) = meta {
            let gear = ghost_gear(&run.sortie);
            g.bytes = write_gpx_with(&meta, gear.as_ref(), &g.points).len();
        }
        g.summary = Some(s);
    }

    fn ghost_meta(&self) -> Option<GhostMeta> {
        let g = self.sortie.ghost.as_ref()?;
        let run = g.run.as_ref()?;
        let s = summary(run);
        let from_bilan = g.source == "bilan";
        let played_start = run.sortie.setup.start_unix_s as i64;
        let profile = crate::profil::active_profile();
        let account = profile.is_some() && crate::account::signed_in();
        let origin = if account {
            ProfileOrigin::Account {
                modified_unix_s: None,
            }
        } else {
            ProfileOrigin::Local {
                modified_unix_s: None,
            }
        };
        let weather = if from_bilan {
            self.sortie
                .played
                .as_ref()
                .map_or(GhostWeather::Aucune, |p| p.weather.clone())
        } else {
            ghost_weather(&run.sortie)
        };
        let mode = if from_bilan {
            let mut labels = Vec::new();
            let r = &run.sortie;
            if r.mode_s[0] > 0 {
                labels.push("manuel".to_string());
            }
            for (i, m) in sp().multiplicateurs.iter().enumerate() {
                if r.mode_s.get(1 + i).copied().unwrap_or(0) > 0 {
                    labels.push(pyren3d_terrain::sortie::clock::multiplier_text(*m));
                }
            }
            GhostMode::Sortie(labels)
        } else {
            GhostMode::Instantane
        };
        let route_name = if from_bilan {
            self.sortie.played.as_ref().and_then(|p| p.name.clone())
        } else {
            Some(g.name.clone())
        };
        Some(GhostMeta {
            route_name,
            partial: run.sortie.partial,
            mode,
            start_unix_s: g.start_unix_s,
            played_start_unix_s: (from_bilan && g.start_unix_s != played_start)
                .then_some(played_start),
            profile: origin,
            weather,
            initial_intensity: run.sortie.trace.initial,
            zone: g.zone,
            alerts: s.unresolved,
            model_rev: Params::revision().to_string(),
            include_hr: g.include_hr,
            generated_unix_s: (js_sys::Date::now() / 1_000.0) as i64,
        })
    }

    fn ghost_download(&mut self) {
        let Some(meta) = self.ghost_meta() else {
            return;
        };
        let Some(g) = self.sortie.ghost.as_ref() else {
            return;
        };
        if g.summary.is_none() {
            return;
        }
        let gear = g.run.as_ref().and_then(|r| ghost_gear(&r.sortie));
        let text = write_gpx_with(&meta, gear.as_ref(), &g.points);
        let name = file_name(meta.route_name.as_deref(), meta.start_unix_s);
        page::download(&name, &text, self.sortie.dry);
        if !self.sortie.dry {
            self.sortie.ghost = None;
        }
    }

    fn ghost_paint(&mut self) {
        let Some(g) = self.sortie.ghost.as_ref() else {
            page::paint_ghost(None);
            return;
        };
        let now_ms = super::now_ms();
        let computing = g.run.as_ref().is_some_and(|r| !r.done) || g.dirty_at.is_some();
        let live = ScenarioId::from_key(&g.weather).is_none();
        let preparing = live && self.weather.resolved.is_none();
        let state = if let Some(e) = &g.error {
            PopState::Error(e.clone())
        } else if preparing && g.summary.is_none() {
            PopState::Preparing
        } else if computing && now_ms - g.started_ms > COMPUTING_AFTER_MS {
            PopState::Computing
        } else {
            PopState::Ready
        };
        // US-35: every scenario with its source day.
        let labels: Vec<(&str, String)> = std::iter::once(("live", "Du jour".to_string()))
            .chain(ScenarioId::EVERY.iter().map(|id| {
                (
                    id.key(),
                    pyren3d_terrain::weather::ui::scenario_with_day(*id),
                )
            }))
            .collect();
        let menu: Vec<(&str, &str)> = labels.iter().map(|(k, l)| (*k, l.as_str())).collect();
        let from_bilan = g.source == "bilan";
        let ghost_weather_now = if from_bilan {
            SimWeather::None
        } else {
            self.ghost_sim_weather()
        };
        let Some(g) = self.sortie.ghost.as_ref() else {
            return;
        };
        let values = if from_bilan {
            None
        } else {
            ghost_weather_now
                .at(
                    g.start_unix_s as f64,
                    g.route
                        .as_ref()
                        .and_then(|r| r.pts.first())
                        .map_or(2_000.0, |q| q.h),
                )
                .map(|c| {
                    format!(
                        "{} · {:.0}\u{a0}°C · vent {:.0}\u{202f}km/h",
                        c.label(),
                        c.t_c,
                        c.wind_kmh()
                    )
                })
        };
        // US-35: with the weather of the day, the start window is now →
        // +24 h (in the 48 h forecast); « Hors de la fenêtre de prévision »
        // outside it.
        let (bounds, out) = if live && g.source != "bilan" {
            let now = (js_sys::Date::now() / 1_000.0).floor() as i64;
            let from = now - now.rem_euclid(60);
            let to = from
                + (pyren3d_terrain::weather::MeteoParams::v1()
                    .evolution
                    .fenetre_depart_h
                    * 3_600.0) as i64;
            (
                Some((local_value(from), local_value(to))),
                g.start_unix_s < from || g.start_unix_s > to,
            )
        } else {
            (None, false)
        };
        let summary_ready = g.summary.as_ref().filter(|_| !computing);
        let view = PopoverView {
            route_name: &g.name,
            summary: summary_ready,
            state: if summary_ready.is_some() {
                PopState::Ready
            } else {
                state
            },
            from_bilan: g.source == "bilan",
            weather: &g.weather,
            weather_menu: &menu,
            weather_values: values,
            start_local: local_value(g.start_unix_s),
            bounds,
            out_of_window: out,
            zone: g.zone,
            include_hr: g.include_hr,
            points: g.points.len(),
            bytes: g.bytes,
            all_alerts: g.all_alerts,
        };
        // US-34: « Ajouter au Sac : crampons, piolet » when the gear stopped
        // the ghost.
        let html = popover_markup(&view);
        let add = g
            .run
            .as_ref()
            .filter(|r| r.done)
            .map(|r| {
                pyren3d_terrain::physio::materiel_ui::ghost_add_markup(&gear_to_add(&r.sortie))
            })
            .unwrap_or_default();
        let html = match html.rfind("<footer") {
            Some(at) if !add.is_empty() => format!("{}{}{}", &html[..at], add, &html[at..]),
            _ => html,
        };
        page::paint_ghost(Some(&html));
    }

    // --- hooks ------------------------------------------------------------------

    /// `pyren3dSortieSet({...})`: `autoplay`, `multiplier`,
    /// `advance` (N simulated seconds now; `space`: alerts resolved by
    /// Space), `pause`, `end`, `confirm` (X twice), `guard` (`continue` /
    /// `end`), `openBilan`, `closeBilan`, `deleteBilan`, `gestion`,
    /// `hideTab` (the hidden-tab path), `ghost: { source, hr, weather,
    /// start, zone }`, `ghostRunAll`, `ghostDownload: { dry }`, `closeGhost`.
    fn sortie_debug(&mut self, json: &str) {
        let Ok(v) = serde_json::from_str::<serde_json::Value>(json) else {
            return;
        };
        if let Some(g) = v["gestion"].as_str() {
            self.sortie_action(SortieAction::Bar("gestion".into(), g.into()));
        }
        if let Some(m) = v["multiplier"].as_f64() {
            let i = multiplier_index(sp(), m);
            if self.trail_run().is_some_and(|r| r.started()) {
                self.sortie_set_multiplier(i, false);
            } else {
                self.sortie.mult_index = i;
            }
        }
        if v["autoplay"].as_bool() == Some(true) {
            self.sortie_key(TrailKey::Autoplay);
        }
        if let Some(p) = v["pause"].as_bool() {
            let paused = self.trail_run().is_some_and(|r| r.phase == Phase::Paused);
            if p != paused {
                self.sortie_key(TrailKey::Pause);
            }
        }
        if let Some(n) = v["advance"].as_u64() {
            let space = v["space"].as_bool().unwrap_or(true);
            for _ in 0..n.min(200_000) {
                let Some(physio) = self.trail.physio.as_mut() else {
                    break;
                };
                if physio.run.phase == Phase::Paused && space && physio.run.pending.is_some() {
                    physio.run.resume(false);
                }
                if physio.run.phase != Phase::Running {
                    break;
                }
                let motion = if physio.run.auto {
                    Motion::Route
                } else {
                    let [x, h, z] = self.trail.feet;
                    Motion::Manual(ManualInput {
                        pos: [x, z, h],
                        moved_m: 0.0,
                        slope: physio.slope,
                        difficulty: physio.difficulty,
                        surface: physio.surface,
                        boost: false,
                    })
                };
                physio.readings.record(&physio.run);
                let out = physio.run.step(motion);
                if let Some(f) = out.frame {
                    physio.frame = Some(f);
                }
                if out.arrived {
                    break;
                }
            }
            self.sortie_place_interpolated(1.0);
        }
        if v["hideTab"].as_bool() == Some(true) {
            if self.mobile.is_none() {
                if let Some(run) = self.trail_run_mut() {
                    run.pause();
                }
            }
            self.sortie_write_interrupted();
        }
        if v["end"].as_bool() == Some(true) {
            self.sortie.guard = true;
            self.guard_close(true);
        }
        if v["confirm"].as_bool() == Some(true) {
            self.sortie_key(TrailKey::EndRun);
        }
        if let Some(g) = v["guard"].as_str() {
            self.guard_close(g == "end");
        }
        if v["openBilan"].as_bool() == Some(true) {
            self.sortie_action(SortieAction::ShowBilan);
        }
        if v["closeBilan"].as_bool() == Some(true) {
            self.sortie_action(SortieAction::CloseBilan);
        }
        if v["deleteBilan"].as_bool() == Some(true) {
            self.sortie_action(SortieAction::DeleteBilan);
        }
        if let Some(g) = v["ghost"].as_object() {
            let source = g.get("source").and_then(|s| s.as_str()).unwrap_or("sac");
            self.ghost_open(source);
            for (k, key) in [("weather", "weather"), ("zone", "zone"), ("start", "start")] {
                if let Some(val) = g.get(k) {
                    let text = val
                        .as_str()
                        .map(str::to_string)
                        .unwrap_or_else(|| val.to_string());
                    self.ghost_control(key, &text);
                }
            }
            if g.get("hr").and_then(|h| h.as_bool()) == Some(true) {
                self.ghost_control("hr", "");
            }
        }
        if v["ghostRunAll"].as_bool() == Some(true) {
            if self
                .sortie
                .ghost
                .as_ref()
                .is_some_and(|g| g.dirty_at.is_some())
            {
                self.ghost_start_run();
            }
            let mut done = false;
            if let Some(g) = self.sortie.ghost.as_mut() {
                if let Some(run) = g.run.as_mut() {
                    let t0 = super::now_ms();
                    let before = run.sortie.clock_s;
                    run.run_all();
                    let steps = (run.sortie.clock_s - before).max(1);
                    g.step_ms = Some((super::now_ms() - t0) / f64::from(steps));
                    done = true;
                }
            }
            if done {
                self.ghost_finish();
            }
        }
        if let Some(d) = v["ghostDownload"].as_object() {
            self.sortie.dry = d.get("dry").and_then(|x| x.as_bool()).unwrap_or(false);
            self.ghost_download();
            self.sortie.dry = false;
        }
        if v["closeGhost"].as_bool() == Some(true) {
            self.sortie.ghost = None;
        }
    }

    pub(super) fn publish_sortie_info(&self) {
        let run = self.trail_run();
        let ghost = self.sortie.ghost.as_ref().map(|g| {
            serde_json::json!({
                "source": g.source,
                "name": g.name,
                "weather": g.weather,
                "start": local_value(g.start_unix_s),
                "zone": g.zone,
                "includeHr": g.include_hr,
                "computing": g.run.as_ref().is_some_and(|r| !r.done) || g.dirty_at.is_some(),
                "steps": g.run.as_ref().map(|r| r.sortie.clock_s),
                "points": g.points.len(),
                "bytes": g.bytes,
                "stepMs": g.step_ms,
                "partial": g.run.as_ref().is_some_and(|r| r.sortie.partial),
                "alerts": g.summary.as_ref().map(|s| s.alerts.iter().map(|(_, l)| l.clone()).collect::<Vec<_>>()),
                "vigilance": g.summary.as_ref().map(|s| s.vigilance.iter().map(|(_, l)| l.clone()).collect::<Vec<_>>()),
                "refugeEvents": g.run.as_ref().map(|r| r.sortie.events.iter().filter_map(|e| {
                    let k = pyren3d_terrain::sortie::bilan::event_key(&e.kind);
                    k.starts_with("refuge").then(|| serde_json::json!({"tS": e.t_s, "key": k}))
                }).collect::<Vec<_>>()),
                "totals": g.summary.as_ref().map(|s| serde_json::json!({
                    "totalS": s.totals.total_s, "movingS": s.totals.moving_s,
                    "distanceM": s.totals.distance_m, "ascentM": s.totals.ascent_m,
                    "hrAvg": s.totals.hr_avg,
                })),
                "classes": g.summary.as_ref().map(|s| s.classes.iter().map(|c| serde_json::json!({
                    "movingS": c.moving_s, "distanceM": c.distance_m,
                })).collect::<Vec<_>>()),
            })
        });
        let json = serde_json::json!({
            "active": self.trail_realiste_active(),
            "phase": run.map(|r| r.phase.key()),
            "auto": run.map(|r| r.auto),
            "multiplier": multiplier(run.filter(|r| r.started()).map_or(self.sortie.mult_index, |r| r.mult_index)),
            "gestion": self.sortie.gestion.key(),
            "clockS": run.map(|r| r.clock_s),
            "samples": run.map(|r| r.samples.len()),
            "movingS": run.map(|r| r.samples.iter().filter(|s| s.moving).count()),
            "distanceM": run.and_then(|r| r.samples.last()).map(|s| s.d),
            "cursorD": run.map(|r| r.cursor_d),
            "routeM": run.and_then(|r| r.route.as_ref()).map(|p| p.total_m()),
            "routeName": run.and_then(|r| r.route.as_ref()).and_then(|p| p.name.clone()),
            "events": run.map(|r| r.events.len()),
            "alerts": run.map(|r| r.alerts.iter().map(|a| serde_json::json!({"tS": a.t_s, "kind": a.kind.key()})).collect::<Vec<_>>()),
            "pendingAlert": run.and_then(|r| r.pending).map(|a| a.kind.key()),
            "arrived": run.map(|r| r.arrived),
            "realPlayedS": run.map(|r| r.real_played_s),
            "sceneUnixS": run.filter(|r| r.started()).map(|r| r.scene_unix_s()),
            "sunFrozen": self.sortie.sun_frozen,
            "weatherHeld": self.sortie.hold_weather,
            "guardOpen": self.sortie.guard,
            // The navigation guard covers the entire transition to the report.
            "bilanOpen": self.sortie.bilan_open,
            "exportReady": self.sortie.played.is_some(),
            "mpMode": if self.mode == CameraMode::Trail && self.trail_simulation_fast() { "trail-autoplay" } else { "" },
            "routeChoice": self.sortie.route.as_ref().map(|r| r.key.clone()),
            "lastFile": page::last_file_name(),
            "activeTrack": self.sortie_active_track(),
            "bilan": self.sortie.bilan.as_ref().map(|b| serde_json::json!({
                "interrupted": b.interrupted,
                "name": b.name,
                "totalS": b.totals.total_s,
                "movingS": b.totals.moving_s,
                "distanceM": b.totals.distance_m,
                "ascentM": b.totals.ascent_m,
                "zoneS": b.totals.zone_s,
                "series": b.series.len(),
                "events": b.events.len(),
                "estimate": b.estimate.as_ref().map(|e| e.gap_pct),
                "stored": page::load_bilan().is_some(),
                "refuges": b.refuges,
            })),
            "ghost": ghost,
        });
        page::publish_info(json.to_string());
    }
}

const SUN_SET_TEXT: &str = SUNSET_PILL;

/// `2022-01-24T12:00Z` → Unix s.
fn parse_iso_utc(text: &str) -> Option<i64> {
    let t = text.trim_end_matches('Z');
    let (date, time) = t.split_once('T')?;
    let mut d = date.split('-');
    let y: i32 = d.next()?.parse().ok()?;
    let mo: u32 = d.next()?.parse().ok()?;
    let day: u32 = d.next()?.parse().ok()?;
    let mut h = time.split(':');
    let hh: i64 = h.next()?.parse().ok()?;
    let mm: i64 = h.next()?.parse().ok()?;
    // The UTC wall time: the instant Paris shows it, shifted by the offset.
    let paris = paris_to_utc(y, mo, day, hh as u32, mm as u32);
    Some(paris + pyren3d_terrain::fantome::tz::paris_offset_s(paris))
}

/// `datetime-local` value (Europe/Paris) of a Unix second.
/// US-35: Unix s of 00:00 (Europe/Paris) of the day of `unix_s`.
fn local_midnight(unix_s: f64) -> i64 {
    let c = paris_civil(unix_s.floor() as i64);
    paris_to_utc(c.y, c.mo, c.d, 0, 0)
}

fn local_value(unix_s: i64) -> String {
    let c = paris_civil(unix_s);
    format!("{:04}-{:02}-{:02}T{:02}:{:02}", c.y, c.mo, c.d, c.h, c.mi)
}

/// A `datetime-local` value (Europe/Paris) → Unix s.
fn parse_local(text: &str) -> Option<i64> {
    let (date, time) = text.split_once('T')?;
    let mut d = date.split('-');
    let y: i32 = d.next()?.parse().ok()?;
    let mo: u32 = d.next()?.parse().ok()?;
    let day: u32 = d.next()?.parse().ok()?;
    let mut h = time.split(':');
    let hh: u32 = h.next()?.parse().ok()?;
    let mm: u32 = h.next()?.parse().ok()?;
    Some(paris_to_utc(y, mo, day, hh, mm))
}
