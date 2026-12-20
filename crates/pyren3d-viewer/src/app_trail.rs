//! « Mode Trail » (US-22) in the frame loop: entering and leaving, the two
//! sub-modes (Rejeu along a visible track, Course libre on the keyboard),
//! the runner's animation and its GPU uniform, the chase camera, the fades
//! of the vegetation around the runner, the dock, the replay sun, the
//! auto-pauses and `pyren3dTrailInfo`.
//!
//! Child module of `app`. The arithmetic is `pyren3d_terrain::trail_mode`;
//! the page side is `crate::trail_mode`, the GPU side `crate::runner_gpu`.

use std::cell::RefCell;
use std::collections::{HashMap, VecDeque};

use glam::{Mat4, Vec3};
use pyren3d_terrain::physio::compare::{compare, Comparison, RefTrack};
use pyren3d_terrain::physio::hydratation_ui::hud_hydration;
use pyren3d_terrain::physio::materiel::{step_allowed, Impact};
use pyren3d_terrain::physio::model::{m_tech, Conditions, Surface};
use pyren3d_terrain::physio::params::Params;
use pyren3d_terrain::physio::realiste_ui::{compare_markup, gauges, pause_markup};
use pyren3d_terrain::physio::session::{Bilan, Frame, Realiste};
use pyren3d_terrain::physio::thermique::ThermalWeather;
use pyren3d_terrain::physio::thermique_ui::hud_thermal;
use pyren3d_terrain::sortie::sim::{
    realiste_for_with, GearBlock, ManualInput, Motion, Setup, Sortie,
};
use pyren3d_terrain::trail_mode::anim::{
    animated_track_speed, cadence_factor, clip_rate, descent_posture, ik_enabled, target_weights,
    AnimWeights, WeightBlender,
};
use pyren3d_terrain::trail_mode::camera::{ChaseCamera, Recentre};
use pyren3d_terrain::trail_mode::daylight::daylight_clamp;
use pyren3d_terrain::trail_mode::glb::parse_glb;
use pyren3d_terrain::trail_mode::gps::{self, Ascent};
use pyren3d_terrain::trail_mode::hud::{
    arrival_message, format_alt, format_multiplier, format_pace, format_progress, format_slope,
    format_time, gap_message, stop_message, TrailPrefs, ESTIMATED_LABEL, NO_TRACK_MESSAGE,
    OUTSIDE_MESSAGE, RUNNER_CREDIT, SUN_MESSAGE,
};
use pyren3d_terrain::trail_mode::keys::{Steering, SubMode, TrailKey, UNAVAILABLE_MESSAGE};
use pyren3d_terrain::trail_mode::replay::{
    cumulative, step_multiplier, PartTimes, Playback, ReplayEvent, Timeline,
};
use pyren3d_terrain::trail_mode::skeleton::{Rig, Swim};
use pyren3d_terrain::trail_mode::snap::{SnapIndex, SnapStatus, Snapper};
use pyren3d_terrain::trail_mode::spec::*;
use pyren3d_terrain::trail_mode::speed::{
    find_start, free_step, free_step_with, wrap_deg, Blocked, FreeRunner, RunKeys, Terrain,
    WalkPath,
};
use pyren3d_terrain::{
    ground_height, hex_to_linear_rgba, AreaBounds, CameraMode, DrapedPoint, OsmAreas,
    QuadtreeLayout, TileId, EYE_HEIGHT_M, GROUND_FOV_DEG,
};

use super::{now_ms, App, Camera, FLIGHT_FOV_DEG};
use crate::runner_gpu::{self, RunnerUniform, MAX_JOINTS};
use crate::trail_mode::{self as ui, DockView, TrailAction};

#[path = "app_adventure.rs"]
pub(super) mod adventure;

const ASSET_URL: &str = "assets/runner.glb";
/// Opacity of the runner's shadow on the ground.
const SHADOW_OPACITY: f64 = 0.42;
/// The replay sun moves in steps of this much track time (the shadow map is
/// redrawn when the sun moves).
const SUN_STEP_S: f64 = 300.0;
/// The remaining part of the active track is redrawn when the runner moved
/// this far along it, metres.
const SPLIT_STEP_M: f64 = 2.0;
/// Course libre: the altitude profile keeps this much distance, metres.
const LAST_KM_M: f64 = 1_000.0;

thread_local! {
    static ASSET: RefCell<Option<Result<Vec<u8>, String>>> = const { RefCell::new(None) };
}

/// The terrain as the free run sees it.
struct World<'a> {
    walls: &'a crate::buildings::walls::Walls,
    layout: &'a QuadtreeLayout,
    heights: &'a HashMap<TileId, Vec<u16>>,
    bounds: &'a AreaBounds,
    areas: Option<&'a OsmAreas>,
}

impl Terrain for World<'_> {
    fn wall_hit(&self, a: [f64; 2], b: [f64; 2]) -> Option<f64> {
        self.walls.hit(a.into(), b.into())
    }
    fn height(&self, x: f64, y: f64) -> Option<f32> {
        ground_height(self.layout, self.heights, x, y)
    }
    fn in_bounds(&self, x: f64, y: f64) -> bool {
        self.bounds.contains(x, y)
    }
    fn in_water(&self, x: f64, y: f64) -> bool {
        self.areas.is_some_and(|a| a.in_water(x, y))
    }
    fn in_glacier(&self, x: f64, y: f64) -> bool {
        self.areas.is_some_and(|a| a.in_glacier(x, y))
    }
}

/// Distance, D+ and time of the Course libre (↺ resets them).
#[derive(Clone, Default, serde::Serialize, serde::Deserialize)]
struct FreeStats {
    distance: f64,
    ascent: f64,
    time: f64,
    /// Only Contemplatif uses the live GPS filter. Keep Adventure saves unchanged.
    #[serde(skip)]
    climb: Ascent,
    /// Lowest height since the last counted climb (5 m hysteresis, US-11).
    low: Option<f64>,
    /// (distance, altitude) of the last kilometre.
    history: VecDeque<(f64, f64)>,
}

impl FreeStats {
    fn push(&mut self, step: f64, h: f64, dt: f64) {
        let low = self.low.get_or_insert(h);
        if h < *low {
            *low = h;
        } else if h - *low > pyren3d_terrain::ELEVATION_THRESHOLD_M {
            self.ascent += h - *low;
            *low = h;
        }
        self.record(step, h, dt);
    }

    fn record(&mut self, step: f64, h: f64, dt: f64) {
        self.time += dt;
        self.distance += step;
        if self
            .history
            .back()
            .is_none_or(|(d, _)| self.distance - d >= 5.0)
        {
            self.history.push_back((self.distance, h));
        }
        while self
            .history
            .front()
            .is_some_and(|(d, _)| self.distance - d > LAST_KM_M)
        {
            self.history.pop_front();
        }
    }
}

/// The Réaliste sub-mode (US-25, US-26): the engine of the active profile,
/// its state, the effort control, the pause and the session since the
/// sub-mode was entered (or the last bilan). US-32: all of it lives in the
/// run ([`Sortie`]: Prête → En cours → En pause → Terminée), whose single
/// 1 s step advances the model, by hand as in the autoplay.
pub(super) struct Physio {
    /// `profil::version()` the engine was built from.
    pub(super) version: u64,
    pub(super) run: Sortie,
    pub(super) run_id: String,
    pub(super) readings: pyren3d_terrain::sortie::vitals::Readings,
    pub(super) frame: Option<Frame>,
    grade: Option<&'static str>,
    pub(super) surface: Surface,
    /// US-32, by hand: the trail grade under the runner, the slope, the
    /// metres moved since the last 1 s step and Maj held meanwhile.
    pub(super) difficulty: Option<pyren3d_terrain::Difficulty>,
    pub(super) slope: f64,
    pub(super) pending_m: f64,
    pub(super) boost: bool,
    /// US-34: the matrix at the runner this frame (by hand).
    pub(super) gear_here: Option<Impact>,
}

impl Physio {
    fn new(version: u64, profile: &pyren3d_terrain::physio::profile::Profile) -> Self {
        // US-28 / 29 / 31: the run carries the Sac's food, water and layers
        // (a snapshot of it), the profile's sweat rate.
        // US-34: and the gear of the Sac's « Matériel technique ».
        let mut rt = realiste_for_with(profile, &crate::sac::current(), &crate::sac::materiel());
        rt.control.set_intensity(65);
        Self::from_run(version, Sortie::new(rt, None, Setup::default()))
    }

    fn from_run(version: u64, run: Sortie) -> Self {
        Self {
            version,
            run,
            run_id: crate::tracks::new_uuid(),
            readings: Default::default(),
            frame: None,
            grade: None,
            surface: Surface::Normal,
            difficulty: None,
            slope: 0.0,
            pending_m: 0.0,
            boost: false,
            gear_here: None,
        }
    }
}

/// What the Réaliste card shows.
#[derive(Clone, Debug, PartialEq)]
pub(super) enum Card {
    Hidden,
    /// The comparison with a track. (US-32: the bilan is the screen of
    /// `app_sortie`, no longer an 8 s card.)
    Compare(String),
}

/// Test hook (dev only): the runner driven along a track polyline with the
/// real model step.
struct Drive {
    /// `(x, y)` of the polyline and the distance along it.
    pts: Vec<[f64; 2]>,
    /// Steps per frame (simulated time).
    time_scale: u32,
    /// Index of the segment reached.
    seg: usize,
}

impl Drive {
    /// Tangent (degrees, 0 = north, clockwise) and a pull back onto the
    /// polyline for the point `p`; `None` past the end.
    fn guide(&mut self, p: [f64; 2]) -> Option<(f64, [f64; 2])> {
        let n = self.pts.len();
        let mut best: Option<(f64, usize, [f64; 2], f64)> = None;
        for i in self.seg..(self.seg + 20).min(n.saturating_sub(1)) {
            let (a, b) = (self.pts[i], self.pts[i + 1]);
            let (vx, vy) = (b[0] - a[0], b[1] - a[1]);
            let len2 = (vx * vx + vy * vy).max(1e-9);
            let u = (((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / len2).clamp(0.0, 1.0);
            let q = [a[0] + u * vx, a[1] + u * vy];
            let dist = (q[0] - p[0]).hypot(q[1] - p[1]);
            if best.is_none_or(|b| dist < b.0 - 1e-6) {
                best = Some((dist, i, q, u));
            }
        }
        let (_, i, q, u) = best?;
        self.seg = i;
        if i + 2 >= n && u >= 0.999 {
            return None;
        }
        let (a, b) = (self.pts[i], self.pts[i + 1]);
        let heading = wrap_deg((b[0] - a[0]).atan2(b[1] - a[1]).to_degrees());
        Some((heading, [(q[0] - p[0]) * 0.3, (q[1] - p[1]) * 0.3]))
    }
}

pub(super) struct TrailModeState {
    pub(super) prefs: TrailPrefs,
    pub sub: SubMode,
    pub(super) previous: CameraMode,
    pub(super) rig: Option<Rig>,
    pub(super) wardrobe: Option<crate::outfit::Wardrobe>,
    pub(super) asset_requested: bool,
    pub(super) asset_error: Option<String>,
    /// Active track of the Rejeu.
    pub(super) track_id: Option<String>,
    pub(super) timeline: Option<(String, usize, Timeline)>,
    pub(super) playback: Playback,
    /// Last playhead of each track during the session.
    pub(super) session_t: HashMap<String, f64>,
    pub(super) free: FreeRunner,
    pub(super) walk: WalkPath,
    stats: FreeStats,
    pub(super) physio: Option<Physio>,
    pub(super) adventure: Option<adventure::Adventure>,
    /// Last bilan of the Réaliste (memory only, PO 6.6 A).
    pub(super) bilan: Option<Bilan>,
    /// Visible tracks the last bilan matches: `(id, name, colour)`.
    pub(super) candidates: Vec<(String, String, String)>,
    pub(super) comparison: Option<(String, String, String, Comparison)>,
    pub(super) card: Card,
    /// U in the Réaliste: gauges and dock hidden.
    pub(super) hud_hidden: bool,
    /// Simulated Maj of `pyren3dRealisteSet({ boost })` until this time.
    pub(super) boost_until: f64,
    drive: Option<Drive>,
    steering: Steering,
    pub(super) snapper: Snapper,
    pub(super) snap_index: Option<(usize, SnapIndex)>,
    pub(super) snap_status: SnapStatus,
    pub(super) camera: ChaseCamera,
    pub(super) eye_pitch: Option<f32>,
    pub(super) blender: WeightBlender,
    pub(super) phases: [f32; 4],
    pub(super) swim: Swim,
    pub(super) posture: (f64, f64),
    pub(super) ik: f64,
    /// Feet of the runner, `[east, up, north]`, and its body heading.
    pub(super) feet: [f64; 3],
    pub(super) heading: f64,
    pub(super) speed: f64,
    pub(super) slope: f64,
    pub(super) fade: f64,
    pub(super) blocked_shown: Option<&'static str>,
    pub(super) resume_at: Option<f64>,
    pub(super) auto_paused: bool,
    /// Instant lighting the replay (Unix ms), decision 25.
    pub sun: Option<f64>,
    pub(super) sun_announced: bool,
    pub(super) held: Vec<String>,
    pub(super) held_until: f64,
    /// « Rejouer »: play once the entry transition is over.
    pub(super) autoplay: bool,
    pub(super) split_d: f64,
    pub(super) profile_d: f64,
    pub(super) dock_estimated: bool,
    /// Terrain tiles drawn last frame, sorted: the runner stands on their
    /// mesh, not on the bilinear DEM (a coarse mesh would hide its legs).
    pub(super) drawn: Vec<(u32, u32, u32)>,
    /// « Partir en Réaliste » (US-27): where the runner enters, `(east,
    /// north, heading)`, read by the next `trail_enter` only.
    pub(super) enter_at: Option<(f64, f64, f64)>,
    /// Home requests discovery even when the last activity was a race.
    enter_valley: bool,
}

impl TrailModeState {
    pub(super) fn reset_runner(&mut self, x: f64, y: f64, heading: f64) {
        self.snapper.release();
        self.steering = Steering::default();
        self.free = FreeRunner::new(x, y, heading);
    }

    pub fn new() -> Self {
        let prefs = ui::load_prefs();
        let replay = prefs.sub_mode() == SubMode::Replay;
        Self {
            sub: prefs.sub_mode(),
            previous: CameraMode::Flight,
            eye_pitch: None,
            rig: None,
            wardrobe: None,
            asset_requested: false,
            asset_error: None,
            track_id: None,
            timeline: None,
            playback: Playback {
                multiplier_index: prefs.multiplier_index,
                ..Playback::default()
            },
            session_t: HashMap::new(),
            free: FreeRunner::new(0.0, 0.0, 0.0),
            walk: WalkPath::default(),
            stats: FreeStats::default(),
            physio: None,
            adventure: None,
            bilan: None,
            candidates: Vec::new(),
            comparison: None,
            card: Card::Hidden,
            hud_hidden: false,
            boost_until: 0.0,
            drive: None,
            steering: Steering::default(),
            snapper: Snapper::new(prefs.snap),
            snap_index: None,
            snap_status: SnapStatus::Free,
            camera: ChaseCamera::new(replay, prefs.camera_distance_m),
            blender: WeightBlender::default(),
            phases: [0.0; 4],
            swim: Swim::default(),
            posture: (0.0, 0.0),
            ik: 0.0,
            feet: [0.0; 3],
            heading: 0.0,
            speed: 0.0,
            slope: 0.0,
            fade: 0.0,
            blocked_shown: None,
            resume_at: None,
            auto_paused: false,
            sun: None,
            sun_announced: false,
            held: Vec::new(),
            held_until: 0.0,
            autoplay: false,
            split_d: f64::NAN,
            profile_d: f64::NAN,
            dock_estimated: false,
            drawn: Vec::new(),
            prefs,
            enter_at: None,
            enter_valley: false,
        }
    }

    /// After a re-drape of part `part` of track `track_id` over the point
    /// indices `changed` (US-23): when it is the replayed track, the metre
    /// samples there take the new heights. The playhead, direction and speed
    /// are not touched. Returns whether the timeline changed.
    pub(super) fn refresh_track_heights(
        &mut self,
        track_id: &str,
        parts: &[Vec<DrapedPoint>],
        part: usize,
        changed: std::ops::RangeInclusive<usize>,
    ) -> bool {
        let Some((id, _, timeline)) = self.timeline.as_mut() else {
            return false;
        };
        let Some(points) = parts.get(part).filter(|p| !p.is_empty()) else {
            return false;
        };
        if id != track_id {
            return false;
        }
        // The timeline leaves out empty parts.
        let index = parts[..part].iter().filter(|p| !p.is_empty()).count();
        timeline.refresh_heights(index, points, changed) > 0
    }

    fn save(&mut self) {
        if self.adventure.is_some() {
            return;
        }
        self.prefs.set_sub_mode(self.sub);
        self.prefs.multiplier_index = self.playback.multiplier_index;
        self.prefs.snap = self.snapper.enabled;
        self.prefs.camera_distance_m = Some(self.camera.distance);
        ui::save_prefs(&self.prefs);
    }
}

fn now_s() -> f64 {
    now_ms() / 1_000.0
}

fn request_asset() {
    wasm_bindgen_futures::spawn_local(async {
        let result = super::fetch_bytes(ASSET_URL).await;
        ASSET.with(|slot| *slot.borrow_mut() = Some(result));
    });
}

fn esc(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

impl App {
    fn trail_world(&self) -> World<'_> {
        World {
            walls: &self.refuge_state.walls,
            layout: &self.layout,
            heights: &self.heights,
            bounds: &self.bounds,
            areas: self.trail_state.areas.as_deref(),
        }
    }

    pub(super) fn exploration_profile(&self, line: &[[f64; 2]]) -> Vec<[f64; 3]> {
        gps::profile(line, &self.trail_world(), self.trail.stats.climb)
    }

    /// The drawn ground under `(x, y)` (the runner's feet).
    pub(super) fn trail_ground_at(&self, x: f64, y: f64) -> f64 {
        self.trail_ground(x, y)
    }

    fn trail_ground(&self, x: f64, y: f64) -> f64 {
        self.trail_surface(x, y)
            .map_or(f64::from(self.elevation_min), f64::from)
    }

    pub(super) fn trail_surface(&self, x: f64, y: f64) -> Option<f32> {
        drawn_ground(
            &self.layout,
            &self.heights,
            &self.trail.drawn,
            self.relief.stride(),
            x,
            y,
        )
    }

    fn trail_camera_pose(
        &mut self,
        feet: [f64; 3],
        heading: f64,
        recentre: Recentre,
        reduced: bool,
        dt: f64,
    ) -> ([f64; 3], f64, f64) {
        // Test the same triangles that support the feet. A finer tile may
        // already be loaded without being visible at this detail level.
        let stride = self.relief.stride();
        let sample =
            |x, z| drawn_ground(&self.layout, &self.heights, &self.trail.drawn, stride, x, z);
        self.trail
            .camera
            .update(feet, heading, recentre, reduced, dt, &sample)
    }

    /// The tiles drawn this frame (called after the LOD selection).
    pub(super) fn trail_note_drawn(&mut self, drawn: &[TileId]) {
        let mut keys: Vec<(u32, u32, u32)> = drawn.iter().map(|t| (t.level, t.x, t.y)).collect();
        keys.sort_unstable();
        self.trail.drawn = keys;
    }

    /// Visible tracks, the selected one first, then the most recent.
    pub(super) fn trail_tracks(&self) -> Vec<&super::app_tracks::LoadedTrack> {
        let selected = self.track_state.selected.as_deref();
        let mut list: Vec<_> = self
            .track_state
            .tracks
            .iter()
            .filter(|t| t.stored.visible && t.draped.stats.distance_m > 1.0)
            .collect();
        list.sort_by_key(|t| Some(t.stored.id.as_str()) != selected);
        list
    }

    fn trail_track(&self) -> Option<&super::app_tracks::LoadedTrack> {
        let id = self.trail.track_id.as_deref()?;
        self.track_state
            .tracks
            .iter()
            .find(|t| t.stored.id == id && t.stored.visible)
    }

    /// The timeline of the active track, rebuilt when it changed.
    fn trail_timeline(&mut self) -> bool {
        let Some(track) = self.trail_track() else {
            self.trail.timeline = None;
            return false;
        };
        let points: usize = track.draped.parts.iter().map(Vec::len).sum();
        let id = track.stored.id.clone();
        if self
            .trail
            .timeline
            .as_ref()
            .is_some_and(|(tid, n, _)| *tid == id && *n == points)
        {
            return true;
        }
        let local = track.stored.local_parts(&self.layout.projection);
        let times: Vec<PartTimes> = local
            .iter()
            .zip(&track.draped.parts)
            .enumerate()
            .filter(|(_, (_, draped))| !draped.is_empty())
            .map(|(i, (part, draped))| PartTimes {
                d: cumulative(part, draped[0].d),
                t: (0..part.len())
                    .map(|k| track.stored.point_time(i, k))
                    .collect(),
            })
            .collect();
        let timeline = Timeline::build(&track.draped.parts, &times);
        self.trail.timeline = Some((id, points, timeline));
        true
    }

    // --- entering and leaving ------------------------------------------

    pub(super) fn join_valley(&mut self) {
        self.clear_guide();
        self.trail.autoplay = false;
        if self.mode == CameraMode::Trail {
            self.trail_set_sub(SubMode::FreeRun);
            return;
        }

        // Land on the valley floor at La Besurta, facing Aneto.
        let projection = self.layout.projection;
        let (x, y) = projection.to_local(super::DEFAULT_LANDING_LON, super::DEFAULT_LANDING_LAT);
        let (east, north) =
            projection.to_local(super::DEFAULT_FACING_LON, super::DEFAULT_FACING_LAT);
        let heading = (east - x).atan2(north - y).to_degrees();
        self.trail.enter_at = Some((x, y, heading));
        self.trail.enter_valley = true;
        self.switch_mode(CameraMode::Trail);
    }

    /// Camera of the transition into the Trail; sets the runner up.
    pub(super) fn trail_enter(&mut self, from: CameraMode) -> Camera {
        if from != CameraMode::Trail {
            self.trail.previous = from.view();
            self.trail.eye_pitch = None;
        }
        if !self.trail.asset_requested {
            self.trail.asset_requested = true;
            request_asset();
        }
        ui::set_active(true);
        self.trail.fade = 0.0;
        self.trail.swim = Swim::default();
        self.trail.sun_announced = false;
        self.trail.stats = FreeStats::default();
        let tracks = self.trail_tracks();
        let wanted = self
            .trail
            .track_id
            .clone()
            .filter(|id| tracks.iter().any(|t| t.stored.id == *id))
            .or_else(|| tracks.first().map(|t| t.stored.id.clone()));
        let can_replay = wanted.is_some();
        let enter_at = self.trail.enter_at.take();
        let sub = if std::mem::take(&mut self.trail.enter_valley) || !self.discover.guide.is_empty()
        {
            SubMode::FreeRun
        } else if enter_at.is_some() {
            // US-27 « Partir en Réaliste »: the runner on its feet at the
            // route start (the form opens afterwards without a profile).
            if crate::profil::active_profile().is_some() {
                SubMode::Realistic
            } else {
                SubMode::FreeRun
            }
        } else if can_replay && self.trail.autoplay {
            SubMode::Replay
        } else {
            SubMode::FreeRun
        };
        self.trail.track_id = wanted;
        self.trail.sub = sub;
        self.nav_reset();
        match sub {
            SubMode::Replay => {
                self.trail_timeline();
                let id = self.trail.track_id.clone().unwrap_or_default();
                let t = self.trail.session_t.get(&id).copied().unwrap_or(0.0);
                if let Some((_, _, tl)) = &self.trail.timeline {
                    self.trail.playback.seek(tl, t);
                }
                self.trail.playback.playing = false;
                self.trail_place_replay(0.0);
            }
            SubMode::FreeRun | SubMode::Realistic => {
                if sub == SubMode::Realistic {
                    self.trail_physio_reset();
                    // US-32: « Prête » and its pill.
                    self.sortie_entered();
                }
                let start = if let Some((x, y, _)) = enter_at {
                    (x, y)
                } else if from == CameraMode::Ground {
                    self.walker.unwrap_or((
                        f64::from(self.camera.position.x),
                        f64::from(self.camera.position.z),
                    ))
                } else {
                    self.centre_target().map(|p| (p[0], p[2])).unwrap_or((
                        f64::from(self.camera.position.x),
                        f64::from(self.camera.position.z),
                    ))
                };
                let (x, y) = if sub == SubMode::FreeRun {
                    self.bounds.clamp(start.0, start.1)
                } else {
                    self.trail_valid_start(start)
                };
                let heading = enter_at.map_or(f64::from(self.camera.heading_deg), |e| e.2);
                self.trail.reset_runner(x, y, heading);
                self.trail_place_free();
            }
        }
        let replay = sub == SubMode::Replay;
        self.trail.camera = ChaseCamera::new(replay, self.trail.prefs.camera_distance_m);
        let (eye, heading, pitch) = self.trail_camera_pose(
            self.trail.feet,
            self.trail.heading,
            Recentre::None,
            false,
            0.0,
        );
        self.trail.save();
        Camera {
            position: Vec3::new(eye[0] as f32, eye[1] as f32, eye[2] as f32),
            heading_deg: heading as f32,
            pitch_deg: self.chase_pitch(pitch),
            fov_y_deg: TRAIL_FOV_DEG as f32,
        }
    }

    /// Start point: as asked when valid, else within 50 m, else the nearest
    /// trail point, else as asked.
    fn trail_valid_start(&mut self, (x, y): (f64, f64)) -> (f64, f64) {
        let (x, y) = self.bounds.clamp(x, y);
        if let Some(p) = find_start(&self.trail_world(), x, y) {
            return p;
        }
        self.trail_snap_index();
        self.trail
            .snap_index
            .as_ref()
            .and_then(|(_, index)| index.nearest([x, y], 3_000.0))
            .map_or((x, y), |c| (c.point[0], c.point[1]))
    }

    /// Leave space for the skyline. At close zoom keep the runner in frame.
    fn chase_pitch(&self, pitch: f64) -> f32 {
        if crate::ortho::illustrated() {
            pitch as f32 + (self.trail.camera.distance as f32 * 3.0 - 8.0).clamp(0.0, 11.0)
        } else {
            pitch as f32
        }
    }

    /// Duration of the entry transition.
    pub(super) fn trail_enter_s(&self) -> f32 {
        if super::app_map::reduced_motion() {
            ENTER_REDUCED_S as f32
        } else {
            ENTER_S as f32
        }
    }

    /// Camera when leaving the Trail for `target`. Map: an orbit centred on
    /// the runner; legacy ground: the runner's place and
    /// heading, eye at 1.7 m.
    pub(super) fn trail_exit_camera(&mut self, target: CameraMode) -> Camera {
        let [x, y, z] = self.trail.feet;
        match target {
            CameraMode::Ground => {
                self.eye.reset();
                self.walker = Some((x, z));
                let ground = self.walk_ground(x as f32, z as f32);
                Camera {
                    position: Vec3::new(x as f32, ground + EYE_HEIGHT_M, z as f32),
                    heading_deg: self.trail.heading as f32,
                    pitch_deg: 0.0,
                    fov_y_deg: GROUND_FOV_DEG,
                }
            }
            CameraMode::Map | CameraMode::Flight => {
                let heading = f64::from(self.camera.heading_deg);
                let (pitch, distance) = (-40.0f64, 900.0);
                let h = heading.to_radians();
                let back = distance * pitch.to_radians().cos();
                Camera {
                    position: Vec3::new(
                        (x - h.sin() * back) as f32,
                        (y + distance * (-pitch).to_radians().sin()) as f32,
                        (z - h.cos() * back) as f32,
                    ),
                    heading_deg: heading as f32,
                    pitch_deg: pitch as f32,
                    fov_y_deg: FLIGHT_FOV_DEG,
                }
            }
            _ => Camera {
                fov_y_deg: FLIGHT_FOV_DEG,
                ..self.camera
            },
        }
    }

    /// The mode left the Trail: hide everything, restore the sun.
    pub(super) fn trail_left(&mut self) {
        // Mode changes outside the home router (e.g. a search flight).
        if self.trail.adventure.is_some() {
            self.save_adventure();
            self.detach_adventure();
        }
        self.clear_trail_controls();
        self.nav = Default::default();
        self.clear_guide();
        if self.trail.sub == SubMode::Realistic {
            self.trail_realiste_end();
            self.sortie_left();
            self.sortie.route = None;
            self.sac.route_s = None;
            self.sac.route_water = None;
        }
        self.trail.drive = None;
        ui::set_active(false);
        ui::set_live_hud(false);
        ui::paint_dock(None);
        ui::hide_pill();
        self.trail.sun = None;
        self.trail.autoplay = false;
        self.trail.playback.playing = false;
        self.trail.auto_paused = false;
        self.trail.resume_at = None;
        self.gpu.runner.visible = false;
        self.gpu.vegetation.runner_fade = [0.0; 4];
        self.track_state.trail_split = None;
        self.track_state.ribbons_dirty = true;
        self.trail.split_d = f64::NAN;
        if let Some(id) = &self.trail.track_id {
            self.trail
                .session_t
                .insert(id.clone(), self.trail.playback.t);
        }
        self.publish_trail_info();
    }

    /// Meet on walkable ground. The normal Trail entry selects the
    /// athlete's profile if available, without requiring one from a guest.
    pub(super) fn duo_start(&mut self, x: f64, y: f64, heading: f64, beside: bool) -> bool {
        use pyren3d_terrain::trail_mode::speed::valid_start;
        if self.trail.adventure.is_some() || self.duo_protected() || self.pending_mode.is_some() {
            return false;
        }
        let world = self.trail_world();
        let start = if beside {
            pyren3d_terrain::multiplayer::duo::beside(x, y, heading)
                .into_iter()
                .find(|&(a, b)| valid_start(&world, a, b))
                .or_else(|| {
                    find_start(&world, x, y)
                        .filter(|&(a, b)| (1.0..=10.).contains(&(a - x).hypot(b - y)))
                })
        } else {
            find_start(&world, x, y)
        };
        let Some((a, b)) = start else { return false };
        if self.mode != CameraMode::Trail {
            self.trail.enter_at = Some((a, b, heading));
            self.switch_mode(CameraMode::Trail);
        } else {
            if !self.trail.sub.keyboard() {
                return false;
            }
            // Keep the distance, time and ascent earned before the meeting.
            // A change of valley must not count as a climb or a profile segment.
            self.trail.stats.low = None;
            self.trail.stats.climb = Ascent::Start;
            self.trail.stats.history.clear();
            self.trail.reset_runner(a, b, heading);
            self.trail_place_free();
            self.trail.camera.heading = heading;
            self.trail.camera.yaw_offset = 0.;
            self.trail.camera.snap();
        }
        true
    }

    /// « Partir en Réaliste » from the discovery (US-27): into the Trail
    /// (or staying there), the runner at `(x, y)` facing `heading`, in the
    /// Réaliste. A session under way ends first (its bilan). Without a
    /// profile the US-25 behaviour applies: the form opens, and the
    /// Réaliste starts there once it is saved.
    pub(super) fn trail_start_realiste_at(&mut self, x: f64, y: f64, heading: f64) {
        if self.mode != CameraMode::Trail {
            self.trail.enter_at = Some((x, y, heading));
            self.switch_mode(CameraMode::Trail);
            self.trail.enter_at = None;
        }
        if self.trail.sub == SubMode::Realistic {
            self.trail_realiste_end();
        }
        if !self.trail.sub.keyboard() {
            self.trail_set_sub(SubMode::FreeRun);
        }
        let (x, y) = self.trail_valid_start((x, y));
        self.trail.reset_runner(x, y, heading);
        self.trail_place_free();
        self.trail.camera.heading = heading;
        self.trail.camera.yaw_offset = 0.0;
        self.trail.camera.snap();
        self.trail_set_sub(SubMode::Realistic);
    }

    /// Feet of the runner, `[east, up, north]` (US-27 « position actuelle »).
    pub(super) fn trail_feet(&self) -> [f64; 3] {
        self.trail.feet
    }

    /// In the Réaliste (US-30: the weather pill and the hook's readout).
    pub(super) fn trail_realiste_active(&self) -> bool {
        self.mode == CameraMode::Trail && self.trail.sub == SubMode::Realistic
    }

    /// U pressed in the Réaliste (everything hidden, the water markers too).
    pub(super) fn trail_realiste_hidden(&self) -> bool {
        self.trail.hud_hidden
    }

    /// The Réaliste with its gauges shown (U not pressed): the weather pill.
    pub(super) fn trail_realiste_hud_visible(&self) -> bool {
        self.trail_realiste_active() && !self.trail.hud_hidden
    }

    /// US-28: the running Réaliste (its fuel, its pause).
    pub(super) fn trail_realiste_mut(&mut self) -> Option<&mut Realiste> {
        if !self.trail_realiste_active() {
            return None;
        }
        self.trail.physio.as_mut().map(|p| &mut p.run.rt)
    }

    /// US-28: the Réaliste's engine, active or not (the Sac's changes).
    pub(super) fn trail_physio_mut(&mut self) -> Option<&mut Realiste> {
        self.trail.physio.as_mut().map(|p| &mut p.run.rt)
    }

    pub(super) fn trail_physio_rt(&self) -> Option<&Realiste> {
        self.trail.physio.as_ref().map(|p| &p.run.rt)
    }

    /// US-28: the glycogen share of the last frame and whether the reserves
    /// are low (« Réserves basses »).
    pub(super) fn trail_realiste_frame(&self) -> Option<(f64, bool)> {
        if !self.trail_realiste_active() {
            return None;
        }
        let f = self.trail.physio.as_ref()?.frame?;
        Some((f.readout.glycogen_frac, f.readout.refuel_needed))
    }

    /// The mode the Trail returns to.
    pub(super) fn trail_previous(&self) -> CameraMode {
        self.trail.previous
    }

    // --- sub-modes ---------------------------------------------------------

    fn trail_set_sub(&mut self, sub: SubMode) {
        if self.trail.adventure.is_some() || sub == self.trail.sub {
            return;
        }
        match sub {
            SubMode::Replay => {
                if self.trail.track_id.is_none() || self.trail_track().is_none() {
                    self.trail.track_id = self.trail_tracks().first().map(|t| t.stored.id.clone());
                }
                if self.trail_track().is_none() {
                    ui::show_pill(NO_TRACK_MESSAGE, TOAST_NO_TRACK_S, false, now_s());
                    return;
                }
                self.trail_realiste_leave();
                self.clear_guide();
                self.clear_trail_controls();
                self.trail.sub = SubMode::Replay;
                self.nav_reset();
                self.trail_timeline();
                self.trail.playback.playing = false;
                self.trail.fade = 0.0;
                self.trail_place_replay(0.0);
                self.trail.camera.snap();
            }
            SubMode::FreeRun | SubMode::Realistic => {
                if sub == SubMode::Realistic && !self.trail_physio_reset() {
                    // No complete profile: the form opens; the Réaliste
                    // starts once it is saved.
                    crate::profil::open();
                    return;
                }
                if sub == SubMode::FreeRun {
                    self.trail_realiste_leave();
                    self.trail.physio = None;
                }
                self.clear_trail_controls();
                if sub == SubMode::Realistic {
                    self.clear_guide();
                }
                let keep = self.trail.sub.keyboard();
                self.trail.sub = sub;
                self.nav_reset();
                if sub == SubMode::Realistic {
                    self.sortie_entered();
                }
                if keep {
                    // Course libre ↔ Réaliste: the runner stays where it is.
                    self.trail.stats = FreeStats::default();
                    self.trail.save();
                    return;
                }
                let [x, _, z] = self.trail.feet;
                let (x, z) = self.trail_valid_start((x, z));
                self.trail.reset_runner(x, z, self.trail.heading);
                self.trail.sun = None;
                self.trail.stats = FreeStats::default();
                self.trail_place_free();
            }
        }
        self.trail.save();
    }

    fn trail_choose_track(&mut self, id: String) {
        if !self.track_state.tracks.iter().any(|t| t.stored.id == id) {
            return;
        }
        if let Some(old) = &self.trail.track_id {
            self.trail
                .session_t
                .insert(old.clone(), self.trail.playback.t);
        }
        self.trail.track_id = Some(id);
        self.trail.timeline = None;
        self.trail.sun_announced = false;
        self.trail.playback.t = 0.0;
        self.trail.playback.playing = false;
        self.trail.playback.ended = false;
        if self.trail.sub == SubMode::Replay {
            self.trail_timeline();
            self.trail_place_replay(0.0);
            self.trail.camera.snap();
        } else {
            self.trail_set_sub(SubMode::Replay);
        }
    }

    /// « Rejouer » ▶: shows the track, opens its Rejeu, plays at the end of
    /// the transition (from the profile cursor if it was just hovered).
    fn trail_replay_track(&mut self, id: String) {
        let Some(track) = self
            .track_state
            .tracks
            .iter_mut()
            .find(|t| t.stored.id == id)
        else {
            return;
        };
        if !track.stored.visible {
            track.stored.visible = true;
            track.stored.updated_at_ms = js_sys::Date::now();
            crate::store::persist(track.stored.clone());
            self.track_state.ribbons_dirty = true;
            self.track_state.ui_dirty = true;
        }
        let hovered = crate::tracks::profile_hover()
            .filter(|_| self.track_state.selected.as_deref() == Some(id.as_str()));
        self.trail.autoplay = true;
        self.trail.track_id = Some(id.clone());
        self.trail.timeline = None;
        self.trail.session_t.remove(&id);
        if self.mode == CameraMode::Trail {
            self.trail_choose_track(id);
            self.trail_set_sub(SubMode::Replay);
        } else {
            self.trail.prefs.set_sub_mode(SubMode::Replay);
            self.switch_mode(CameraMode::Trail);
        }
        if self.trail_timeline() {
            if let Some((_, _, tl)) = &self.trail.timeline {
                let t = hovered.map_or(0.0, |d| tl.time_at_distance(d));
                self.trail.playback.seek(tl, t);
            }
            self.trail_place_replay(0.0);
        }
    }

    // --- Réaliste (US-25) --------------------------------------------------

    /// A fresh engine and state from the active profile; `false` without
    /// one.
    fn trail_physio_reset(&mut self) -> bool {
        match crate::profil::active_profile() {
            Some(profile) => {
                self.trail.physio = Some(Physio::new(crate::profil::version(), &profile));
                true
            }
            None => {
                self.trail.physio = None;
                false
            }
        }
    }

    /// The model readout for `pyren3dTrailInfo` and `pyren3dProfilInfo`
    /// (never broadcast).
    fn trail_physio_json(&self) -> serde_json::Value {
        let Some(p) = self
            .trail
            .physio
            .as_ref()
            .filter(|_| self.mode == CameraMode::Trail && self.trail.sub == SubMode::Realistic)
        else {
            return serde_json::Value::Null;
        };
        let rt = &p.run.rt;
        let effort = rt.effort(false).0.vo2r;
        let Some(f) = p.frame else {
            return serde_json::json!({
                "effortVo2r": effort,
                "targetZone": rt.control.intensity.is_none().then_some(rt.control.target), "intensity":rt.control.intensity,
                "paused": rt.paused,
            });
        };
        let r = f.readout;
        // US-31: the thermal balance (never broadcast).
        let thermal = rt.thermal.as_ref().map(|t| {
            let v = &rt.engine.params.vetements;
            serde_json::json!({
                "active": t.active(),
                "state": t.state().key(),
                "stateS": t.state_s,
                "layers": t.layers.iter().map(|l| serde_json::json!({
                    "nom": l.nom, "clo": l.clo, "masseG": l.masse_g,
                    "impermeable": l.impermeable, "worn": l.worn,
                })).collect::<Vec<_>>(),
                "mWm2": t.last.map(|b| b.m_w_m2),
                "vAr": t.last.map(|b| b.v_ar),
                "ireqMinClo": t.last.map(|b| b.ireq_min_clo),
                "ireqNeutralClo": t.last.map(|b| b.ireq_neutral_clo),
                "inDomain": t.last.map(|b| b.in_domain),
                "wornClo": t.last.map(|b| b.worn_clo),
                "effectiveClo": t.last.map(|b| b.effective_clo),
                "wetted": t.last.map(|b| b.wetted),
                "raw": t.last.map(|b| b.raw.key()),
                "gV": t.g_v(v),
                "changeLeftS": t.change_left_s,
                "changes": t.changes,
                "froidS": t.froid_s,
                "confortS": t.confort_s,
                "chaudS": t.chaud_s,
                "bandS": t.band_s,
                "carriedG": t.carried_g(),
                "coldMessageDue": t.cold_message_due(),
                "events": t.events.iter().map(|e| serde_json::json!({
                    "tS": e.t_s, "index": e.index, "worn": e.worn,
                })).collect::<Vec<_>>(),
            })
        });
        serde_json::json!({
            "effortVo2r": rt.effort(f.boost_active).0.vo2r,
            "targetZone": rt.control.intensity.is_none().then_some(rt.control.target), "intensity":rt.control.intensity,
            "askedZone": f.zone,
            "boost": f.boost_active,
            "paused": rt.paused,
            "souffleEmpty": rt.state.souffle_empty,
            "limit": r.limit.map(|l| format!("{l:?}")),
            "speedMps": r.speed_mps,
            "gait": r.gait.label(),
            "vo2r": r.vo2r,
            "vo2": r.vo2,
            "vo2maxAlt": r.vo2max_alt,
            "vo2maxRatio": r.vo2max_ratio,
            "altitudeExtrapolated": r.altitude_extrapolated,
            "slopeOutOfDomain": r.slope_out_of_domain,
            "descentCapped": r.descent_capped,
            "hrModel": r.hr_model,
            "hr": r.hr,
            "drift": r.drift,
            "zone": r.zone,
            "glycogenG": r.glycogen_g,
            "glycogenFrac": r.glycogen_frac,
            "refuelNeeded": r.refuel_needed,
            "souffle": r.souffle,
            "mTech": r.m_tech,
            "grade": p.grade,
            "surface": p.surface.key(),
            "elapsedS": rt.state.elapsed_s,
            "movingS": rt.state.moving_s,
            "session": session_json(&rt.session),
            "carriedKg": rt.mods_now().carried_kg,
            "fluidDeficit": rt.mods_now().fluid_deficit,
            "driftScale": rt.mods_now().drift_scale,
            "refilling": rt.refilling(),
            "souffleRefillScale": rt.mods_now().souffle_refill_scale,
            "thermal": thermal,
        })
    }

    /// Leaving the Réaliste for another sub-mode: the session ends.
    fn trail_realiste_leave(&mut self) {
        if self.trail.sub == SubMode::Realistic {
            self.clear_guide();
            self.trail_realiste_end();
            self.sortie_left();
            self.sortie.route = None;
            self.sac.route_s = None;
            self.sac.route_water = None;
            self.trail.drive = None;
            self.trail.hud_hidden = false;
        }
    }

    /// Ends the Réaliste session: its bilan (if any) replaces the last one,
    /// shown for 8 s, then in the dock (« Dernière sortie »). A new session
    /// starts from a rested state.
    pub(super) fn trail_realiste_end(&mut self) {
        if self.trail.physio.is_none() {
            return;
        }
        // US-32: the run's bilan screen, before the Réaliste resets.
        if self.trail.physio.as_ref().is_some_and(|p| p.run.started()) {
            self.sortie_finish();
        }
        let Some(physio) = self.trail.physio.as_mut() else {
            return;
        };
        physio.frame = None;
        self.trail.drive = None;
        let bilan = physio.run.rt.finish();
        // US-28: the next session carries the Sac as it is now; the route
        // duration was this session's. US-29: its water too.
        let sac = crate::sac::current();
        physio.run.rt.fuel.load(&sac);
        if let Some(h) = physio.run.rt.hydration.as_mut() {
            h.load(&sac.contenants);
        }
        // US-31: its layers too.
        if let Some(t) = physio.run.rt.thermal.as_mut() {
            t.load(&Params::v1().vetements, &sac.vetements);
        }
        if let Some(bilan) = bilan {
            // US-26 « Comparer à cette trace » reads its breadcrumb; the
            // bilan itself is the US-32 screen (no 8 s card any more).
            self.trail.bilan = Some(bilan);
            self.trail.comparison = None;
            self.trail_candidates();
        }
        self.sortie_fresh_run();
    }

    /// A visible track as the comparison needs it.
    fn trail_ref_track(&self, track: &super::app_tracks::LoadedTrack) -> RefTrack {
        let local = track.stored.local_parts(&self.layout.projection);
        let times: Vec<PartTimes> = local
            .iter()
            .zip(&track.draped.parts)
            .enumerate()
            .filter(|(_, (_, draped))| !draped.is_empty())
            .map(|(i, (part, draped))| PartTimes {
                d: cumulative(part, draped[0].d),
                t: (0..part.len())
                    .map(|k| track.stored.point_time(i, k))
                    .collect(),
            })
            .collect();
        RefTrack::from_parts(&track.draped.parts, &times)
    }

    /// Visible tracks the last bilan matches (once per bilan or opening).
    pub(super) fn trail_candidates(&mut self) {
        let Some(bilan) = &self.trail.bilan else {
            self.trail.candidates.clear();
            return;
        };
        let list: Vec<(String, String, String)> = self
            .trail_tracks()
            .into_iter()
            // US-32: a ghost is never a comparison reference.
            .filter(|t| pyren3d_terrain::fantome::tracks::comparable(&t.stored))
            .filter(|t| {
                pyren3d_terrain::physio::compare::match_track(
                    &bilan.crumbs,
                    &self.trail_ref_track(t),
                )
                .is_some()
            })
            .map(|t| {
                (
                    t.stored.id.clone(),
                    t.stored.name.clone(),
                    t.stored.color.clone(),
                )
            })
            .collect();
        self.trail.candidates = list;
    }

    /// « Comparer à cette trace ».
    fn trail_realiste_compare(&mut self, id: &str) {
        let Some(bilan) = &self.trail.bilan else {
            return;
        };
        let Some(track) = self
            .trail_tracks()
            .into_iter()
            .find(|t| t.stored.id == id && pyren3d_terrain::fantome::tracks::comparable(&t.stored))
        else {
            return;
        };
        let reference = self.trail_ref_track(track);
        let (name, color) = (track.stored.name.clone(), track.stored.color.clone());
        match compare(&bilan.crumbs, &reference) {
            Some(c) => {
                self.trail.comparison = Some((id.to_string(), name, color, c));
                self.trail.card = Card::Compare(id.to_string());
            }
            None => {
                ui::show_pill(
                    "Cette trace ne suit pas le parcours de la sortie",
                    TOAST_UNAVAILABLE_S,
                    false,
                    now_s(),
                );
            }
        }
    }

    /// Once per frame in every mode: the bilan card's 8 s, the overlays and
    /// `pyren3dRealisteInfo`.
    pub(super) fn trail_realiste_overlays(&mut self) {
        let realistic = self.mode == CameraMode::Trail && self.trail.sub == SubMode::Realistic;
        // US-32: the pause on alert and the guard have their own card.
        let paused = realistic
            && !self.sortie_guard_open()
            && !self.dest_choosing()
            && self.trail.physio.as_ref().is_some_and(|p| {
                p.run.rt.paused
                    && p.run.pending.is_none()
                    && p.run.phase == pyren3d_terrain::sortie::sim::Phase::Paused
            });
        let pause = paused.then(pause_markup);
        let hidden = realistic && self.trail.hud_hidden;
        let card = match (&self.trail.card, &self.trail.bilan) {
            _ if hidden => None,
            (Card::Compare(id), _) => self
                .trail
                .comparison
                .as_ref()
                .filter(|(cid, ..)| cid == id)
                .map(|(_, name, color, c)| compare_markup(c, name, color)),
            _ => None,
        };
        ui::paint_realiste(pause.as_deref(), card.as_deref());
        let bilan = self.trail.bilan.as_ref().map(|b| {
            serde_json::json!({
                "totalS": b.total_s,
                "movingS": b.moving_s,
                "distanceM": b.distance_m,
                "ascentM": b.ascent_m,
                "descentM": b.descent_m,
                "zoneS": b.zone_s,
                "glycogenStartG": b.glycogen_start_g,
                "glycogenEndG": b.glycogen_end_g,
                "glycogenUsedG": b.glycogen_used_g,
                "avgPaceSPerKm": b.avg_pace_s_per_km,
                "carbIntakeG": b.carb_intake_g,
                "waterL": b.water_l,
                "hydration": b.hydration.map(|h| serde_json::json!({
                    "drunkL": h.drunk_l,
                    "lostL": h.lost_l,
                    "endDeficitPct": h.end_deficit * 100.0,
                    "maxDeficitPct": h.max_deficit * 100.0,
                    "refills": h.refills,
                    "beyondS": h.beyond_s,
                })),
                "thermal": b.thermal.map(|t| serde_json::json!({
                    "froidS": t.froid_s,
                    "confortS": t.confort_s,
                    "chaudS": t.chaud_s,
                    "bandS": t.band_s,
                    "changes": t.changes,
                })),
                "crumbs": b.crumbs.len(),
            })
        });
        let comparison = self.trail.comparison.as_ref().map(|(id, name, _, c)| {
            serde_json::json!({
                "trackId": id,
                "trackName": name,
                "reversed": c.reversed,
                "coverage": c.coverage,
                "runM": c.run_m,
                "trackM": c.track_m,
                "runTimeS": c.run_time_s,
                "trackTimeS": c.track_time_s,
                "gapS": c.gap_s,
                "runAscentM": c.run_ascent_m,
                "trackAscentM": c.track_ascent_m,
                "runPaceSPerKm": c.run_pace_s_per_km,
                "trackPaceSPerKm": c.track_pace_s_per_km,
                "timed": c.timed,
                "samples": c.profile.len(),
            })
        });
        let json = serde_json::json!({
            "active": realistic,
            "paused": paused,
            "hudHidden": self.trail.hud_hidden,
            "physio": self.trail_physio_json(),
            "lastBilan": bilan,
            "candidates": self.trail.candidates.iter().map(|(id, ..)| id).collect::<Vec<_>>(),
            "card": match &self.trail.card {
                Card::Hidden => serde_json::Value::Null,
                Card::Compare(_) => "compare".into(),
            },
            "comparison": comparison,
            "driving": self.trail.drive.is_some(),
        });
        ui::publish_realiste_info(json.to_string());
        // Passe réalisme: `pyren3dPhysioInfo()`.
        let live = self
            .trail
            .physio
            .as_ref()
            .filter(|_| realistic)
            .and_then(|p| {
                let r = p.frame.map(|f| f.readout).or(p.run.last_readout)?;
                Some(p.run.rt.physio_info(&r, p.run.plan_target_g_h()))
            });
        let ghost = self.ghost_physio_json();
        let mut physio = live.clone().unwrap_or(serde_json::Value::Null);
        let mut top = serde_json::json!({
            "active": realistic && live.is_some(),
            "live": live,
            "ghost": ghost,
        });
        if let (Some(o), Some(l)) = (top.as_object_mut(), physio.as_object_mut()) {
            for (k, v) in std::mem::take(l) {
                o.entry(k).or_insert(v);
            }
        }
        ui::publish_physio_info(top.to_string());
    }

    /// `pyren3dRealisteSet({...})`.
    fn trail_realiste_debug(&mut self, json: &str) {
        let Ok(v) = serde_json::from_str::<serde_json::Value>(json) else {
            return;
        };
        if self.mode != CameraMode::Trail || self.trail.sub != SubMode::Realistic {
            return;
        }
        // US-28: a Sac change made just before reaches the run first.
        self.sac_follow_changes();
        if let Some(h) = v["hud"].as_bool() {
            self.trail.hud_hidden = !h;
        }
        if v["closeCard"].as_bool() == Some(true) {
            self.trail.card = Card::Hidden;
        }
        if v["boost"].as_bool() == Some(true) {
            self.trail.boost_until = now_s() + v["seconds"].as_f64().unwrap_or(1.0);
        }
        // US-29, tests only: the runner placed `offset_m` (default 5 m)
        // south of water point `goto_water` (index in the extract), facing
        // it, so « Remplir » is in reach.
        if let Some(i) = v["goto_water"].as_u64() {
            if let Some(&[x, y]) = self.water.local.get(i as usize) {
                let off = v["offset_m"].as_f64().unwrap_or(5.0);
                self.trail.reset_runner(x, y - off, 0.0);
                self.trail_place_free();
                self.trail.camera.heading = 0.0;
                self.trail.camera.snap();
            }
        }
        let here = self.weather.at(self.trail.feet[1]);
        let apparent = here.map(|c| c.apparent_c);
        let thermal_weather = here.as_ref().map(ThermalWeather::of);
        let drive = v["drive"].as_object().cloned();
        // US-35: the hook's steps read the run's frozen series too (frozen
        // here when the run starts through it).
        let scene_s = self.scene_unix_ms() / 1_000.0;
        let hook_weather = self
            .trail
            .physio
            .as_ref()
            .filter(|p| v["advance_s"].as_f64().is_some() && !p.run.weather_frozen)
            .map(|p| {
                let start = if p.run.started() {
                    p.run.setup.start_unix_s
                } else {
                    scene_s
                };
                self.sim_weather(None, start)
            });
        let Some(physio) = self.trail.physio.as_mut() else {
            return;
        };
        if let Some(z) = v["zone"].as_u64() {
            physio.run.rt.control.set(z.min(5) as u8);
        }
        if let Some(p) = v["pause"].as_bool() {
            if p {
                physio.run.pause();
            } else {
                physio.run.resume(false);
            }
        }
        // US-28, tests only: `advance_s` steps the model at 1 s with the
        // current effort, altitude and technicity (`moving` or standing),
        // the runner kept in place, so a headless script sees 45 min pass.
        // US-32: through the run's single step (the run starts if it was
        // « Prête »).
        if let Some(n) = v["advance_s"].as_f64().filter(|n| *n > 0.0) {
            let moving = v["moving"].as_bool().unwrap_or(true);
            let tech = self.weather.realiste.map_or(1.0, |w| w.m_tech);
            let altitude = self.trail.feet[1];
            let pos = [self.trail.free.x, self.trail.free.y, altitude];
            let slope = self.trail.slope.to_radians().tan();
            let _ = (apparent, thermal_weather);
            if physio.run.phase == pyren3d_terrain::sortie::sim::Phase::Ready {
                physio.run.setup.start_unix_s = scene_s;
                physio.run.start(false, pos);
            }
            if let Some(w) = hook_weather {
                physio.run.freeze_weather(w);
            }
            for _ in 0..(n.round() as u32).min(86_400) {
                let at = Conditions {
                    slope,
                    altitude_m: altitude,
                    m_tech: tech,
                    moving,
                };
                let rt = &physio.run.rt;
                let moved = if moving && !rt.paused {
                    rt.speed(rt.effort(false).0, at)
                } else {
                    0.0
                };
                let out = physio.run.step(Motion::Manual(ManualInput {
                    pos,
                    moved_m: moved,
                    slope,
                    difficulty: physio.difficulty,
                    surface: physio.surface,
                    boost: false,
                }));
                if let Some(frame) = out.frame {
                    physio.frame = Some(frame);
                }
            }
        }
        let Some(drive) = drive else {
            return;
        };
        let id = drive
            .get("track")
            .and_then(|t| t.as_str())
            .unwrap_or_default();
        let from = drive.get("fromM").and_then(|t| t.as_f64()).unwrap_or(0.0);
        let metres = drive
            .get("metres")
            .and_then(|t| t.as_f64())
            .unwrap_or(400.0);
        let scale = drive
            .get("timeScale")
            .and_then(|t| t.as_u64())
            .unwrap_or(1)
            .clamp(1, 60) as u32;
        let Some(track) = self.trail_tracks().into_iter().find(|t| t.stored.id == id) else {
            return;
        };
        let mut pts = Vec::new();
        let mut last_d = f64::NEG_INFINITY;
        for p in track.draped.parts.iter().flatten() {
            if p.d >= from && p.d <= from + metres && p.d - last_d >= 0.5 {
                pts.push([p.x, p.y]);
                last_d = p.d;
            }
        }
        if pts.len() < 2 {
            return;
        }
        let start = pts[0];
        let heading = wrap_deg(
            (pts[1][0] - start[0])
                .atan2(pts[1][1] - start[1])
                .to_degrees(),
        );
        // The driven run is a session of its own, from the track's point.
        if let Some(physio) = self.trail.physio.as_mut() {
            let target = physio.run.rt.control;
            // A fresh run (its water and layers reloaded), same zone.
            let mut rt = physio.run.rt.clone();
            let _ = rt.finish();
            let setup = physio.run.setup.clone();
            physio.run_id = crate::tracks::new_uuid();
            physio.run = Sortie::new(rt, None, setup);
            physio.run.rt.control = target;
            physio.frame = None;
        }
        self.trail.reset_runner(start[0], start[1], heading);
        self.trail_place_free();
        self.trail.camera.heading = heading;
        self.trail.camera.yaw_offset = 0.0;
        self.trail.camera.snap();
        self.trail.stats = FreeStats::default();
        self.trail.drive = Some(Drive {
            pts,
            time_scale: scale,
            seg: 0,
        });
    }

    /// Once per frame, in every mode: the profile module follows the
    /// account; a profile saved from the Réaliste starts it; a changed or
    /// removed profile rebuilds or leaves it.
    pub(super) fn profil_frame(&mut self) {
        let in_trail = self.mode == CameraMode::Trail;
        let altitude = if in_trail {
            Some(self.trail.feet[1])
        } else {
            let (x, z) = (
                f64::from(self.camera.position.x),
                f64::from(self.camera.position.z),
            );
            ground_height(&self.layout, &self.heights, x, z).map(f64::from)
        };
        let sub = if in_trail { self.trail.sub.key() } else { "" };
        crate::profil::frame(altitude, self.trail_physio_json(), sub);
        if in_trail && self.trail.sub == SubMode::Realistic {
            let version = crate::profil::version();
            let changed = self.trail.physio.as_ref().map(|p| p.version) != Some(version);
            if changed {
                self.trail_realiste_end();
            }
            if changed && !self.trail_physio_reset() {
                self.trail_set_sub(SubMode::FreeRun);
            }
            // A ready runner can adopt a new history. Freeze it at the start.
            if let Some(profile) = self
                .trail
                .physio
                .as_mut()
                .filter(|p| !p.run.started())
                .and_then(|p| p.run.rt.profile.as_mut())
            {
                crate::profil::refresh_snapshot(profile);
            }
        }
    }

    // --- actions and keys ------------------------------------------------

    pub(super) fn trail_actions(&mut self) {
        for action in ui::take_actions() {
            if self.trail.adventure.is_some()
                && matches!(
                    action,
                    TrailAction::Debug(_)
                        | TrailAction::RealisteDebug(_)
                        | TrailAction::ResetStats
                        | TrailAction::ShowBilan
                )
            {
                continue;
            }
            let in_trail = self.mode == CameraMode::Trail;
            if in_trail && self.trail.sub.keyboard() && matches!(action, TrailAction::Toggle) {
                self.nav_select(if self.nav.overview() { "trail" } else { "map" });
                continue;
            }
            if in_trail
                && self.trail.sub.keyboard()
                && matches!(action, TrailAction::ChooseTrack(_) | TrailAction::Replay(_))
            {
                continue;
            }
            let guarded = in_trail && matches!(action, TrailAction::Exit);
            if guarded && self.sortie_guard() {
                continue;
            }
            match action {
                TrailAction::Toggle => {
                    if in_trail {
                        let back = self.trail.previous;
                        self.switch_mode(back);
                    } else {
                        self.switch_mode(CameraMode::Trail);
                    }
                }
                TrailAction::Exit if self.trail.adventure.is_some() => self.request_home(),
                TrailAction::Exit if in_trail => {
                    let back = self.trail.previous;
                    self.switch_mode(back);
                }
                TrailAction::Key(key) if in_trail => self.trail_key(key),
                TrailAction::Seek(f) if in_trail => {
                    if let Some((_, _, tl)) = &self.trail.timeline {
                        let t = f * tl.duration();
                        self.trail.playback.seek(tl, t);
                        self.trail.camera.snap();
                    }
                }
                TrailAction::SeekDistance(d) if in_trail => self.trail_seek_distance(d),
                TrailAction::ChooseTrack(id) if in_trail => self.trail_choose_track(id),
                TrailAction::Replay(id) => self.trail_replay_track(id),
                TrailAction::ResetStats => {
                    self.trail.stats = FreeStats::default();
                    if self.trail.sub == SubMode::Realistic {
                        self.trail_physio_reset();
                    }
                }
                TrailAction::Debug(json) => self.trail_debug(&json),
                TrailAction::EndSession if in_trail && self.trail.sub == SubMode::Realistic => {
                    self.sortie_key(TrailKey::EndRun);
                }
                TrailAction::ShowBilan => {
                    crate::sortie::push(crate::sortie::SortieAction::ShowBilan);
                }
                TrailAction::CloseBilan => {
                    crate::sortie::push(crate::sortie::SortieAction::CloseBilan);
                }
                TrailAction::Compare(id) => self.trail_realiste_compare(&id),
                TrailAction::CloseCompare(back) => {
                    self.trail.card = Card::Hidden;
                    if back {
                        crate::sortie::push(crate::sortie::SortieAction::ShowBilan);
                    }
                }
                TrailAction::RealisteDebug(json) => self.trail_realiste_debug(&json),
                _ => {}
            }
        }
    }

    fn trail_seek_distance(&mut self, d: f64) {
        if self.trail.sub != SubMode::Replay {
            return;
        }
        if let Some((_, _, tl)) = &self.trail.timeline {
            let t = tl.time_at_distance(d);
            self.trail.playback.seek(tl, t);
            self.trail.camera.snap();
        }
    }

    fn trail_key(&mut self, key: TrailKey) {
        let now = now_s();
        // Space, X and J / K control the active run.
        if self.trail.sub == SubMode::Realistic && self.sortie_key(key) {
            return;
        }
        match key {
            TrailKey::PlayPause => {
                self.trail.playback.toggle();
                self.trail.auto_paused = false;
                self.trail.resume_at = None;
            }
            TrailKey::Slower | TrailKey::Faster => {
                let i = step_multiplier(
                    self.trail.playback.multiplier_index,
                    key == TrailKey::Faster,
                );
                self.trail.playback.multiplier_index = i;
                self.trail.save();
            }
            TrailKey::Back | TrailKey::Forward => {
                if let Some((_, _, tl)) = &self.trail.timeline {
                    self.trail.playback.step(tl, key == TrailKey::Forward);
                    self.trail.camera.snap();
                }
            }
            TrailKey::Start => {
                if let Some((_, _, tl)) = &self.trail.timeline {
                    self.trail.playback.seek(tl, 0.0);
                    self.trail.camera.snap();
                }
            }
            TrailKey::ToggleSnap => {
                if self.trail_state.toggle.visible {
                    self.trail.snapper.toggle();
                    self.trail.save();
                } else {
                    ui::show_pill("Sentiers masqués (L)", TOAST_UNAVAILABLE_S, false, now);
                }
            }
            TrailKey::ZoomIn => self.trail_wheel(-1.),
            TrailKey::ZoomOut => self.trail_wheel(1.),
            TrailKey::ToggleCamera if self.trail.sub.keyboard() => self.nav_cycle(),
            TrailKey::ToggleCamera => self.trail_point_of_view(),
            TrailKey::Unavailable => {
                ui::show_pill(UNAVAILABLE_MESSAGE, TOAST_UNAVAILABLE_S, false, now);
            }
            TrailKey::ZoneDown | TrailKey::ZoneUp => {
                if let Some(p) = self.trail.physio.as_mut() {
                    if key == TrailKey::ZoneUp {
                        p.run.rt.control.up();
                    } else {
                        p.run.rt.control.down();
                    }
                }
            }
            TrailKey::Pause => {
                if let Some(p) = self.trail.physio.as_mut() {
                    p.run.rt.toggle_pause();
                }
            }
            TrailKey::ToggleHud => self.trail.hud_hidden = !self.trail.hud_hidden,
            TrailKey::Move | TrailKey::Autoplay | TrailKey::EndRun => {}
        }
    }

    // Looking from the runner's eyes changes only the camera. The same
    // route, current run, equipment and controls remain active.
    fn trail_point_of_view(&mut self) {
        if self.dest_choosing() {
            return;
        }
        self.trail.eye_pitch = if self.trail.eye_pitch.is_some() {
            None
        } else {
            Some(0.)
        };
        self.trail.camera.yaw_offset = 0.;
        self.trail.camera.snap();
    }

    pub(super) fn trail_manual(&self) -> bool {
        self.trail.sub == SubMode::FreeRun
    }

    fn trail_turn(&mut self, yaw_deg: f64) {
        let st = &mut self.trail;
        // Steer from the view the player actually sees, even in a bend.
        if self.nav.view != super::app_navigation::View::Chase {
            st.free.course_deg = wrap_deg(st.free.course_deg + yaw_deg);
            st.free.look_deg = st.free.course_deg;
            st.snapper.leave();
            return;
        }
        let course = wrap_deg(st.camera.heading + st.camera.yaw_offset + yaw_deg);
        st.free.course_deg = course;
        st.free.look_deg = course;
        st.camera.heading = course;
        st.camera.yaw_offset = 0.;
        st.snapper.leave();
    }

    pub(super) fn trail_look(&mut self, yaw_deg: f32, pitch_deg: f32) {
        if self.trail_manual()
            && self.trail.free.target.is_none()
            && self.nav.view == super::app_navigation::View::Chase
        {
            if yaw_deg != 0. {
                self.trail_turn(f64::from(yaw_deg));
            }
            self.trail_orbit(0., pitch_deg);
        } else {
            self.trail_orbit(yaw_deg, pitch_deg);
        }
    }

    pub(super) fn trail_orbit(&mut self, yaw_deg: f32, pitch_deg: f32) {
        if let Some(pitch) = &mut self.trail.eye_pitch {
            *pitch = (*pitch - pitch_deg).clamp(-85., 85.);
            self.trail.camera.orbit(yaw_deg as f64, 0.);
        } else {
            self.trail.camera.orbit(yaw_deg as f64, pitch_deg as f64);
        }
    }

    pub(super) fn trail_wheel(&mut self, delta_y: f64) {
        if self.nav.detached() {
            self.key_zoom(-delta_y.signum() * 0.16);
            return;
        }
        if delta_y == 0. {
            return;
        }
        if self.trail.eye_pitch.is_some() {
            if delta_y > 0. {
                self.trail_point_of_view();
            }
        } else if delta_y < 0.
            && self.nav.view == super::app_navigation::View::Chase
            && self.trail.camera.distance <= pyren3d_terrain::trail_mode::camera::clamp_distance(0.)
        {
            self.trail_point_of_view();
        } else {
            self.trail.camera.zoom(-delta_y.signum());
            self.trail.save();
        }
    }

    /// N or the compass: north-up, then the recentring resumes.
    pub(super) fn trail_north(&mut self) {
        let heading = if self.trail_manual() {
            self.trail.free.look_deg
        } else {
            self.trail.heading
        };
        self.trail.camera.north(heading);
    }

    /// Free walks use clicks as destinations. Rejeu keeps its seek gesture.
    pub(super) fn trail_click(&mut self, x: f32, y: f32) {
        if self.nav.detached() && self.trail.sub != SubMode::FreeRun {
            return;
        }
        if self.trail.sub == SubMode::FreeRun {
            if self.nav_hit_runner(x, y) {
                return;
            }
            let Some([east, _, north]) = self.terrain_under(f64::from(x), f64::from(y)) else {
                ui::show_pill("Clique sur le terrain pour avancer", 2., false, now_s());
                return;
            };
            self.trail_walk_to([east, north]);
            return;
        } else if self.trail.sub == SubMode::Replay {
            if let Some(d) = self.trail_pick_active(x, y) {
                self.trail_seek_distance(d);
                return;
            }
        }
        self.trail.camera.recentre();
    }

    pub(super) fn teleport_to_marker(&mut self, marker: crate::overlay::Marker) {
        use crate::overlay::Marker;
        let projection = self.layout.projection;
        let (x, y, heading) = match marker {
            Marker::Peak(id) => {
                let Some(p) = self.peaks.iter().find(|p| p.id == id) else {
                    return;
                };
                let (x, y) = projection.to_local(p.lon, p.lat);
                (x, y, self.trail.heading)
            }
            Marker::Refuge(id) => {
                let Some(r) = self.refuge_state.refuges.iter().find(|r| r.matches_id(&id)) else {
                    return;
                };
                let (x, y) = projection.to_local(r.lon, r.lat);
                // Face the hut from outside its footprint.
                (x, y - 18., 0.)
            }
        };
        let Some((x, y)) = find_start(&self.trail_world(), x, y) else {
            ui::show_pill("Terrain inaccessible près de ce repère", 3., false, now_s());
            return;
        };
        self.stop_walk();
        self.clear_guide();
        self.trail.swim = Swim::default();
        self.trail.reset_runner(x, y, heading);
        self.trail_place_free();
        self.trail.camera.heading = heading;
        self.trail.camera.yaw_offset = 0.;
        self.return_from_teleport();
        crate::overlay::request_select(None);
        self.open_refuge(None);
    }

    pub(super) fn trail_walk_to(&mut self, goal: [f64; 2]) {
        if self.mode != CameraMode::Trail || self.trail.sub != SubMode::FreeRun {
            return;
        }
        let (line, name) = match self.discovery_path(goal) {
            Ok(line) => line,
            Err(reason) => {
                ui::show_pill(reason, 3., false, now_s());
                return;
            }
        };
        if let Err(message) = self.start_walk(line, name) {
            ui::show_pill(message, 4., true, now_s());
        }
    }

    fn trail_pick_active(&self, x: f32, y: f32) -> Option<f64> {
        let track = self.trail_track()?;
        let css_w = self.canvas.client_width().max(1) as f32;
        let css_h = self.canvas.client_height().max(1) as f32;
        let view_proj = self.track_state.view_proj;
        let mut best: Option<(f32, f64)> = None;
        for (part, draped) in track.world.iter().zip(&track.draped.parts) {
            let projected: Vec<Option<[f32; 2]>> = part
                .iter()
                .map(|p| {
                    crate::project::project_css(view_proj, Vec3::from(*p), css_w, css_h)
                        .map(|(a, b)| [a, b])
                })
                .collect();
            if let Some((dist, i)) = pyren3d_terrain::distance_to_projected(&projected, [x, y]) {
                if dist <= pyren3d_terrain::PICK_RADIUS_PX && best.is_none_or(|(b, _)| dist < b) {
                    best = draped.get(i).map(|p| (dist, p.d));
                }
            }
        }
        best.map(|(_, d)| d)
    }

    /// `pyren3dTrailSet({...})`: enter / exit, sub-mode, track, multiplier,
    /// play, seek, snapping, camera distance, and held keys for N seconds.
    fn trail_debug(&mut self, json: &str) {
        let Ok(v) = serde_json::from_str::<serde_json::Value>(json) else {
            return;
        };
        if v["enter"].as_bool() == Some(true) && self.mode != CameraMode::Trail {
            self.switch_mode(CameraMode::Trail);
        }
        if v["exit"].as_bool() == Some(true) && self.mode == CameraMode::Trail {
            let back = self.trail.previous;
            self.switch_mode(back);
            return;
        }
        if let Some(id) = v["track"].as_str() {
            self.trail_choose_track(id.to_string());
        }
        if let Some(m) = v["multiplier"].as_f64() {
            if let Some(i) = MULTIPLIERS.iter().position(|&x| (x - m).abs() < 1e-9) {
                self.trail.playback.multiplier_index = i;
            }
        }
        if let Some(f) = v["seek"].as_f64() {
            if let Some((_, _, tl)) = &self.trail.timeline {
                self.trail.playback.seek(tl, f * tl.duration());
            }
        }
        if let Some(play) = v["play"].as_bool() {
            self.trail.playback.playing = play;
            self.trail.playback.ended = false;
        }
        if let Some(snap) = v["snap"].as_bool() {
            if snap != self.trail.snapper.enabled {
                self.trail.snapper.toggle();
            }
        }
        if v["toggleCamera"].as_bool() == Some(true) {
            self.trail_point_of_view();
        }
        if let Some(d) = v["distance"].as_f64() {
            self.trail.camera.distance = pyren3d_terrain::trail_mode::camera::clamp_distance(d);
        }
        if let Some(keys) = v["keys"].as_array() {
            self.trail.held = keys
                .iter()
                .filter_map(|k| k.as_str().map(str::to_string))
                .collect();
            self.trail.held_until = now_s() + v["seconds"].as_f64().unwrap_or(1.0);
        }
        if let (Some(x), Some(y)) = (v["lon"].as_f64(), v["lat"].as_f64()) {
            if self.trail.sub.keyboard() {
                let (px, pz) = self.layout.projection.to_local(x, y);
                let (px, pz) = self.trail_valid_start((px, pz));
                self.trail
                    .reset_runner(px, pz, v["heading"].as_f64().unwrap_or(0.0));
                self.trail_place_free();
                self.trail.camera.snap();
            }
        }
        if let Some(h) = v["heading"].as_f64() {
            self.trail.snapper.release();
            self.trail.free.heading = wrap_deg(h);
            self.trail.free.course_deg = wrap_deg(h);
            self.trail.free.look_deg = wrap_deg(h);
            self.trail.camera.heading = wrap_deg(h);
            self.trail.camera.yaw_offset = 0.0;
            self.trail.camera.snap();
            self.trail.heading = wrap_deg(h);
        }
    }

    // --- the frame -----------------------------------------------------

    /// Once per frame, before drawing. `changing_mode`: the entry or exit
    /// transition is flying the camera.
    pub(super) fn trail_frame(&mut self, dt: f32, changing_mode: bool) {
        self.trail_realiste_overlays();
        if self.mode != CameraMode::Trail {
            return;
        }
        let dt = f64::from(dt);
        let now = now_s();
        self.trail_asset();
        if self.trail.autoplay && !changing_mode {
            self.trail.autoplay = false;
            if self.trail.sub == SubMode::Replay {
                self.trail.playback.playing = true;
                self.trail.playback.ended = false;
            }
        }
        // Simulated keys of `pyren3dTrailSet`.
        if !self.trail.held.is_empty() && now >= self.trail.held_until {
            self.trail.held.clear();
        }
        self.trail_snap_index();
        match self.trail.sub {
            SubMode::Replay => {
                if self.trail_track().is_none() {
                    // The active track was hidden: Course libre, in place.
                    self.trail_set_sub(SubMode::FreeRun);
                    self.trail_free_frame(dt);
                } else {
                    self.trail_auto_pause(now);
                    self.trail_replay_frame(dt, now);
                }
            }
            SubMode::FreeRun | SubMode::Realistic => self.trail_free_frame(dt),
        }
        self.trail.fade = (self.trail.fade + dt / RUNNER_FADE_S).min(1.0);
        self.trail.swim.update(
            self.trail.sub.keyboard() && self.trail.free.swimming,
            self.trail.speed,
            dt,
        );
        self.trail_animate(dt);
        // US-37: the choice view drives the camera itself (US-16 gestures).
        if !changing_mode && !self.dest_choosing() && !self.nav.detached() {
            // US-32: the autoplay recentres like the Rejeu (drag still
            // orbits without leaving it).
            let autoplay = self
                .trail_run()
                .is_some_and(|r| r.auto && r.phase == pyren3d_terrain::sortie::sim::Phase::Running);
            let manual = self.trail_manual();
            let reduced = super::app_map::reduced_motion();
            let free = &self.trail.free;
            let recentre = if self.nav.view == super::app_navigation::View::Orbit {
                Recentre::Orbit
            } else if manual {
                Recentre::Manual {
                    speed: self.trail.speed,
                    grade_deg: if free.reversing {
                        -free.slope_deg()
                    } else {
                        free.slope_deg()
                    },
                    dragging: self.dragging,
                }
            } else if autoplay || (self.trail.sub == SubMode::Replay && self.trail.playback.playing)
            {
                Recentre::Replay
            } else {
                Recentre::None
            };
            let target = if autoplay {
                self.sortie.camera_heading.unwrap_or(self.trail.heading)
            } else if !manual {
                self.trail.heading
            } else if reduced {
                free.course_deg
            } else {
                free.look_deg
            };
            let (eye, heading, pitch) = self.trail_camera_pose(
                [
                    self.trail.feet[0],
                    self.trail.feet[1] - 0.75 * f64::from(self.trail.swim.blend),
                    self.trail.feet[2],
                ],
                target,
                recentre,
                reduced,
                dt,
            );
            self.camera = if let Some(pitch_deg) = self.trail.eye_pitch {
                self.gpu.runner.visible = false;
                let [x, y, z] = self.trail.feet;
                let position = Vec3::new(
                    x as f32,
                    y as f32 + EYE_HEIGHT_M - self.trail.swim.blend * (EYE_HEIGHT_M - 0.32),
                    z as f32,
                );
                if self.mobile.is_some() {
                    self.mobile_eyes(position, heading as f32)
                } else {
                    Camera {
                        position,
                        heading_deg: if manual {
                            heading
                        } else {
                            self.trail.heading + self.trail.camera.yaw_offset
                        } as f32,
                        pitch_deg,
                        fov_y_deg: GROUND_FOV_DEG,
                    }
                }
            } else if self.nav.view == super::app_navigation::View::Drone {
                let [x, y, z] = self.trail.feet;
                self.drone_camera(
                    Vec3::new(x as f32, y as f32 + 1.15, z as f32),
                    heading as f32,
                )
            } else {
                Camera {
                    position: Vec3::new(eye[0] as f32, eye[1] as f32, eye[2] as f32),
                    heading_deg: heading as f32,
                    pitch_deg: self.chase_pitch(pitch),
                    fov_y_deg: TRAIL_FOV_DEG as f32,
                }
            };
        }
        let [x, y, z] = self.trail.feet;
        if let Some(a) = self.trail.adventure.as_mut().filter(|a| a.sight.is_some()) {
            if self.trail.eye_pitch.is_some() && a.pack.zoom() > 0 {
                let rad = self.camera.fov_y_deg.to_radians() * 0.5;
                self.camera.fov_y_deg =
                    2. * (rad.tan() / f32::from(a.pack.zoom())).atan().to_degrees();
            } else {
                a.sight = None;
            }
        }
        self.gpu.vegetation.runner_fade = [
            x as f32,
            (y + AIM_HEIGHT_M) as f32,
            z as f32,
            if self.trail.fade > 0.0 { 1.0 } else { 0.0 },
        ];
        ui::tick_pill(now);
        self.trail_paint_dock();
        self.trail_ribbon_split();
        self.publish_trail_info();
    }

    /// What US-24 broadcasts in the Trail: the runner's feet (east, north),
    /// its heading and, in the Rejeu, the multiplier index.
    pub(super) fn trail_broadcast(&self) -> (f64, f64, f64, Option<u8>) {
        let st = &self.trail;
        let replay =
            (st.sub == SubMode::Replay).then_some(st.playback.multiplier_index.min(7) as u8);
        (st.feet[0], st.feet[2], st.heading, replay)
    }

    /// The runner's rig, lent to draw other players (US-24): the asset is
    /// requested on first use, outside the Trail as well. Give it back with
    /// [`App::return_runner_rig`].
    pub(super) fn borrow_runner_rig(&mut self) -> Option<Rig> {
        if !self.trail.asset_requested {
            self.trail.asset_requested = true;
            request_asset();
        }
        self.trail_asset();
        self.trail.rig.take()
    }

    pub(super) fn return_runner_rig(&mut self, rig: Rig) {
        self.trail.rig = Some(rig);
    }

    fn trail_asset(&mut self) {
        if self.trail.rig.is_some() || self.trail.asset_error.is_some() {
            return;
        }
        let Some(result) = ASSET.with(|slot| slot.borrow_mut().take()) else {
            return;
        };
        let parsed = result.and_then(|bytes| {
            let glb = parse_glb(&bytes)?;
            let rig = Rig::from_glb(&glb)?;
            if rig.joint_count() > MAX_JOINTS {
                return Err(format!("runner.glb: {} joints", rig.joint_count()));
            }
            Ok((glb, rig))
        });
        match parsed {
            Ok((glb, rig)) => {
                let mesh = |name: &str| glb.meshes.iter().find(|m| m.name == name);
                let lod0 = mesh("Mannequin").or(glb.meshes.first());
                let lod1 = mesh("Mannequin_LOD1").or(lod0);
                if let (Some(lod0), Some(lod1)) = (lod0, lod1) {
                    self.trail.wardrobe = crate::outfit::Wardrobe::new(&rig, lod0);
                    let v0 = runner_gpu::vertices(lod0);
                    let v1 = runner_gpu::vertices(lod1);
                    self.gpu
                        .upload_runner((&v0, &lod0.indices), (&v1, &lod1.indices));
                }
                self.trail.rig = Some(rig);
            }
            Err(err) => {
                web_sys::console::error_1(&format!("Coureur : {err}").into());
                self.trail.asset_error = Some(err);
            }
        }
    }

    fn trail_snap_index(&mut self) {
        let count = self.trail_state.world.len();
        if self
            .trail
            .snap_index
            .as_ref()
            .is_some_and(|(n, _)| *n == count)
        {
            return;
        }
        let ways: Vec<Vec<[f64; 2]>> = self
            .trail_state
            .world
            .iter()
            .map(|w| {
                w.iter()
                    .map(|p| [f64::from(p[0]), f64::from(p[2])])
                    .collect()
            })
            .collect();
        self.trail.snapper.release();
        self.trail.snap_index = Some((count, SnapIndex::new(&ways)));
    }

    /// Auto-pauses: help or search (resume 0.5 s after they
    /// close if it was playing); hidden desktop tab (no resume).
    fn trail_auto_pause(&mut self, now: f64) {
        let st = &mut self.trail;
        if ui::page_hidden() {
            if st.playback.playing {
                st.playback.playing = false;
            }
            st.auto_paused = false;
            st.resume_at = None;
            return;
        }
        let cause = super::app_map::help_open() || ui::search_open();
        if cause {
            if st.playback.playing {
                st.playback.playing = false;
                st.auto_paused = true;
            }
            st.resume_at = None;
        } else if st.auto_paused {
            match st.resume_at {
                None => st.resume_at = Some(now + RESUME_DELAY_S),
                Some(at) if now >= at => {
                    st.playback.playing = true;
                    st.auto_paused = false;
                    st.resume_at = None;
                }
                _ => {}
            }
        }
    }

    fn trail_place_replay(&mut self, dt: f64) {
        let Some((_, _, tl)) = &self.trail.timeline else {
            return;
        };
        let t = self.trail.playback.t;
        let p = tl.point(t);
        let h = drawn_ground(
            &self.layout,
            &self.heights,
            &self.trail.drawn,
            self.relief.stride(),
            p.x,
            p.y,
        )
        .map_or(p.h, f64::from);
        self.trail.feet = [p.x, h, p.y];
        self.trail.heading = tl.heading_at(t, self.trail.heading);
        self.trail.speed = if self.trail.playback.playing && dt > 0.0 {
            animated_track_speed(tl.speed_at(t))
        } else {
            0.0
        };
        self.trail.slope = tl.slope_deg(t);
    }

    fn trail_replay_frame(&mut self, dt: f64, now: f64) {
        if !self.trail_timeline() {
            return;
        }
        let events = {
            let st = &mut self.trail;
            let (_, _, tl) = st.timeline.as_ref().expect("timeline");
            st.playback.advance(tl, dt)
        };
        let estimated = self
            .trail
            .timeline
            .as_ref()
            .is_some_and(|(_, _, tl)| !tl.timed);
        for event in events {
            match event {
                ReplayEvent::StopCompressed(s) => {
                    ui::show_pill(&stop_message(s), TOAST_STOP_S, false, now)
                }
                ReplayEvent::Gap(m) => ui::show_pill(&gap_message(m), TOAST_DEFAULT_S, false, now),
                ReplayEvent::OutsideSkipped => {
                    ui::show_pill(OUTSIDE_MESSAGE, TOAST_DEFAULT_S, false, now)
                }
                ReplayEvent::Arrived => {
                    let total = self
                        .trail
                        .timeline
                        .as_ref()
                        .map_or(0.0, |(_, _, tl)| tl.duration());
                    ui::show_pill(
                        &arrival_message(total, estimated),
                        TOAST_NO_TRACK_S,
                        false,
                        now,
                    );
                }
            }
        }
        self.trail_place_replay(dt);
        if let Some(id) = &self.trail.track_id {
            self.trail
                .session_t
                .insert(id.clone(), self.trail.playback.t);
        }
        // Decision 25: the sun of the recording, within daylight.
        let start = self
            .trail
            .timeline
            .as_ref()
            .and_then(|(_, _, tl)| tl.start_unix_s);
        self.trail.sun = start.map(|s| {
            let t = (self.trail.playback.t / SUN_STEP_S).floor() * SUN_STEP_S;
            daylight_clamp(
                (s + t) * 1_000.0,
                self.layout.projection.center_lat_deg,
                self.layout.projection.center_lon_deg,
            )
        });
        if self.trail.sun.is_some() && !self.trail.sun_announced {
            self.trail.sun_announced = true;
            if ui::pill_text().is_none() {
                ui::show_pill(SUN_MESSAGE, TOAST_STOP_S, false, now);
            }
        }
        // The panel's profile cursor follows the runner.
        let d = self
            .trail
            .timeline
            .as_ref()
            .map(|(_, _, tl)| tl.locate(self.trail.playback.t).1);
        if let Some(d) = d {
            if self.track_state.selected == self.trail.track_id
                && crate::tracks::profile_hover().is_none()
                && nan_or_ge((d - self.trail.profile_d).abs(), 1.0)
            {
                self.trail.profile_d = d;
                self.paint_profile_cursor(Some(d));
            }
        }
    }

    pub(super) fn trail_place_free(&mut self) {
        let f = self.trail.free;
        let h = self.trail_ground(f.x, f.y);
        self.trail.feet = [f.x, h, f.y];
        self.trail.heading = f.heading;
        self.trail.speed = f.speed;
        self.trail.slope = f.slope_deg();
    }

    pub(super) fn contemplative_active(&self) -> bool {
        self.discovery_active() && self.trail.adventure.is_none() && self.race.is_none()
    }

    pub(super) fn page_hidden(&self) -> bool {
        self.canvas.owner_document().is_some_and(|doc| doc.hidden())
    }

    fn release_trail_input(&mut self) {
        self.keys.clear();
        self.trail.held.clear();
        self.trail.steering = Steering::default();
        self.trail.free.speed = 0.;
        self.trail.speed = 0.;
    }

    fn clear_trail_controls(&mut self) {
        self.seat = None;
        self.personal_camp = None;
        self.dawn_offset_ms = None;
        self.release_trail_input();
        self.stop_walk();
    }

    pub(super) fn suspend_exploration(&mut self) {
        if !self.contemplative_active() {
            return;
        }
        self.nav
            .exploration
            .suspend(self.trail.free.target.is_some());
        self.release_trail_input();
    }

    pub(super) fn leave_exploration(&mut self) {
        if self.contemplative_active() {
            self.suspend_exploration();
            self.stand_up();
        }
    }

    pub(super) fn stand_up(&mut self) {
        if let Some(seat) = self.seat.take() {
            if self.dawn_offset_ms.is_some() {
                self.dawn_offset_ms = Some(seat.time_ms - js_sys::Date::now());
            }
            self.nav_select(seat.previous);
        }
    }

    fn trail_free_frame(&mut self, dt: f64) {
        if self.contemplative_active() {
            let outside = self.canvas.has_attribute("data-home")
                || self.discover.planning
                || self.sortie.bilan_open;
            let hidden = outside || self.page_hidden();
            if outside {
                self.leave_exploration();
            } else if hidden {
                self.suspend_exploration();
            }
            if self.nav.exploration.skip_frame(hidden) {
                return;
            }
        }
        if let Some(seat) = &mut self.seat {
            seat.time_ms += dt * 1000. * seat.rate;
            self.trail.free.speed = 0.;
            self.trail_place_free();
            return;
        }
        let realistic = self.trail.sub == SubMode::Realistic && self.trail.physio.is_some();
        // The configured route owns movement even while paused or at the
        // finish. Only the internal test drive simulates manual strides.
        if realistic && self.trail.drive.is_none() {
            self.sortie_autoplay_frame(dt);
            self.trail.snapper.release();
            return;
        }
        let choosing = self.dest_choosing();
        let (mut keys, yaw) = self.trail.steering.read(
            self.keys
                .iter()
                .chain(&self.trail.held)
                .filter(|_| !choosing)
                .map(String::as_str),
            self.trail.snapper.fork,
            dt,
        );
        let manual_input = yaw != 0. || keys.forward || keys.back || keys.left || keys.right;
        if manual_input && self.trail.free.target.is_some() {
            self.stop_walk();
        }
        if self.trail.adventure.is_none()
            && !realistic
            && self.nav.exploration.paused
            && self.trail.free.target.is_some()
        {
            self.trail.free.speed = 0.;
            self.trail_place_free();
            return;
        }
        if yaw != 0. {
            self.trail_turn(yaw);
        }
        if realistic {
            if now_s() < self.trail.boost_until {
                keys.run = true;
            }
            if self.trail.drive.is_some() {
                keys = RunKeys {
                    forward: true,
                    run: keys.run,
                    ..RunKeys::default()
                };
            }
        }
        if self.trail.adventure.is_some() {
            self.adventure_frame(dt, keys);
        } else if realistic {
            // The test drive repeats complete frames, including the model.
            let drive = self.trail.drive.as_ref().map(|d| d.time_scale);
            let mut total = (0., 0.);
            for _ in 0..drive.unwrap_or(1) {
                let (distance, seconds) = self.sortie_manual_frame(dt, keys);
                total.0 += distance;
                total.1 += seconds;
                if drive.is_some() && self.trail.drive.is_none() {
                    break;
                }
            }
            if !self.trail.physio.as_ref().is_some_and(|p| p.run.rt.paused) {
                self.record_trail_step(total.0, total.1);
            }
        } else {
            // Keep camera and steering in real time. Sample bends, water and
            // ascent at most 100 ms apart, even at the highest speed.
            let elapsed = dt * self.trail_time_multiplier();
            let navigating = self.trail.free.target.is_some();
            let moving = keys.axes() != (0., 0.) || navigating;
            if moving
                && matches!(self.trail.stats.climb, Ascent::Start)
                && !self.trail.free.swimming
            {
                let free = &self.trail.free;
                let start = self.trail_world().height(free.x, free.y).map(f64::from);
                self.trail.stats.climb.push(start);
            }
            let steps = if moving {
                (elapsed * 10.).ceil().max(1.) as usize
            } else {
                1
            };
            let interval = elapsed / steps as f64;
            for _ in 0..steps {
                let step = self.trail_free_substep(keys, false, interval);
                // Keep the outing clock running at rest. Only movement on
                // the DEM, never a camera mesh refinement, can earn ascent.
                if step == 0. {
                    self.trail.stats.time += interval;
                    continue;
                }
                let free = &self.trail.free;
                let height = self.trail_world().height(free.x, free.y).map(f64::from);
                let stats = &mut self.trail.stats;
                stats.ascent += stats.climb.push(if free.swimming { None } else { height });
                stats.record(step, height.unwrap_or(self.trail.feet[1]), interval);
            }
            if navigating && self.trail.free.target.is_none() {
                self.stop_walk();
            }
        }
        let now = now_s();
        let blocked = self.trail.free.blocked.map(Blocked::key);
        if blocked != self.trail.blocked_shown {
            self.trail.blocked_shown = blocked;
            if let Some(b) = self.trail.free.blocked {
                ui::show_pill(&b.message(), TOAST_STOP_S, true, now);
            }
        }
    }

    fn record_trail_step(&mut self, step: f64, elapsed: f64) {
        // Refined tiles at rest and the rough lake DEM do not count as climbs.
        if self.trail.free.swimming || self.trail.stats.distance == 0. {
            self.trail.stats.low = None;
        }
        self.trail.stats.push(step, self.trail.feet[1], elapsed);
    }

    /// One movement step of the free run; in the Réaliste, the speed of the
    /// model at the effort of the chosen zone (US-26), and the session.
    pub(super) fn trail_free_substep(&mut self, keys: RunKeys, realistic: bool, dt: f64) -> f64 {
        // Old saves and late-loaded buildings can place the runner indoors.
        let f = &mut self.trail.free;
        [f.x, f.y] = self
            .refuge_state
            .walls
            .outside(glam::DVec2::new(f.x, f.y))
            .to_array();
        // A camera orbit or a sideways step must never rotate the input axis.
        let adventure = self.trail.adventure.is_some();
        let camped = self
            .trail
            .adventure
            .as_ref()
            .is_some_and(|a| a.pack.camped());
        let gps = self
            .trail
            .adventure
            .as_ref()
            .is_some_and(|a| {
                !camped
                    && !a.party.paused()
                    && a.pack.busy_s() == 0
                    && !a.journey.stopped(&a.physio.run)
            })
            .then(|| self.trail.walk.steering(&self.trail.free))
            .flatten();
        let mut keys = keys;
        let course = if let Some((heading, _)) = gps {
            keys.forward = true;
            self.trail.free.course_deg = heading;
            heading
        } else {
            self.trail.free.course_deg
        };
        let visible = self.trail_state.toggle.visible;
        let p = [self.trail.free.x, self.trail.free.y];
        let swimming = self.trail_world().in_water(p[0], p[1]);
        if swimming {
            self.trail.snapper.release();
        }
        let guidance = match &self.trail.snap_index {
            _ if swimming || self.trail.free.target.is_some() => None,
            Some((_, index)) => self
                .trail
                .snapper
                .navigate(index, visible, p, course, keys, dt),
            None => None,
        };
        let mut guide = guidance.map(|g| (g.tangent_deg, [0.0; 2]));
        self.trail.snap_status = self.trail.snapper.status(visible);
        if realistic {
            if let Some(drive) = self.trail.drive.as_mut() {
                match drive.guide(p) {
                    Some(g) => guide = Some(g),
                    None => {
                        self.trail.drive = None;
                        return 0.0;
                    }
                }
            }
        }
        let world = World {
            walls: &self.refuge_state.walls,
            layout: &self.layout,
            heights: &self.heights,
            bounds: &self.bounds,
            areas: self.trail_state.areas.as_deref(),
        };
        let mut free = self.trail.free;
        let (physio, conditions, approach) = if let Some(a) = self.trail.adventure.as_mut() {
            (
                Some(&mut a.physio),
                Some((&a.journey, &mut a.notice, &a.party)),
                a.approach.as_ref(),
            )
        } else {
            (self.trail.physio.as_mut().filter(|_| realistic), None, None)
        };
        let step = match physio {
            None if !realistic && free.target.is_some() => {
                self.trail.walk.advance(&mut free, keys, dt, &world)
            }
            None => free_step(&mut free, keys, course, guide, dt, &world),
            Some(physio) => {
                // Réaliste: the speed of the model at the effort of the
                // chosen HR zone (J / K, Maj relance), with the slope of the
                // DEM, the altitude, and the technicity of the snapped trail
                // and of the ground. Paused: nothing moves, nothing advances.
                let flags = world.areas.map(|a| a.flags_at(free.x, free.y));
                physio.surface = match flags {
                    _ if swimming => Surface::Water,
                    Some(f) if f.glacier => Surface::Glacier,
                    Some(f) if f.scree => Surface::Scree,
                    Some(f) if f.bare_rock => Surface::Rock,
                    _ => Surface::Normal,
                };
                // Adventure evaluates the path underfoot independently of the
                // camera, the trail overlay and the steering method.
                let difficulty = if adventure {
                    self.trail
                        .snap_index
                        .as_ref()
                        .and_then(|(_, index)| index.nearest(p, 3.))
                        .and_then(|c| self.trail_state.trails.get(c.way))
                        .map(|t| t.difficulty)
                } else {
                    match self.trail.snap_status {
                        SnapStatus::On(way) => {
                            self.trail_state.trails.get(way).map(|t| t.difficulty)
                        }
                        _ => None,
                    }
                };
                physio.grade = difficulty.map(|d| d.grade().unwrap_or("non coté"));
                let altitude = self.trail.feet[1];
                // US-30: the weather at the runner's altitude — grip on the
                // technicity (wet rock and scree, fresh snow), heat on the
                // drift (displayed HR only; Ḗ unchanged).
                let weather = self.weather.at(altitude);
                let grip = weather.map(|c| c.grip()).unwrap_or_default();
                let tech_dry = m_tech(Params::v1(), difficulty, physio.surface);
                let tech = pyren3d_terrain::weather::m_tech_with_grip(
                    Params::v1(),
                    pyren3d_terrain::weather::MeteoParams::v1(),
                    difficulty,
                    physio.surface,
                    grip,
                );
                physio.run.rt.mods = pyren3d_terrain::weather::physio_modifiers(
                    pyren3d_terrain::physio::model::Modifiers::default(),
                    weather.as_ref(),
                );
                physio.run.rt.mods.trail = Some(
                    tech_dry > 1.
                        || !matches!(difficulty, Some(pyren3d_terrain::Difficulty::Unrated)),
                );
                physio.run.rt.mods.wind_alignment = weather.filter(|_| !swimming).and_then(|c| {
                    keys.direction(course)
                        .map(|dir| c.wind_alignment(guide.map_or(dir, |g| g.0)))
                });
                // US-29: the apparent temperature at the runner drives g_T.
                if let Some(h) = physio.run.rt.hydration.as_mut() {
                    h.apparent_c = weather.map(|c| c.apparent_c);
                }
                // US-31: the thermal balance reads t, RH, wind and rain at
                // the runner.
                if let Some(t) = physio.run.rt.thermal.as_mut() {
                    t.weather = weather.as_ref().map(ThermalWeather::of);
                }
                // US-34: the matrix at the runner (class and θ of its 2 m
                // cell, frozen state of the weather now): the « sans
                // matériel » malus, the caps, the walking gait.
                let t_gear = super::now_ms();
                let layout = world.layout;
                let heights = world.heights;
                let height = |x: f64, y: f64| ground_height(layout, heights, x, y).map(f64::from);
                let areas = world.areas;
                let flags = |x: f64, y: f64| areas.map(|a| a.flags_at(x, y)).unwrap_or_default();
                let sampler =
                    |x: f64, y: f64| super::app_materiel::sample(&height, &flags, x, y, false);
                let ground_here = self.gear.cache.get(free.x, free.y, &sampler);
                let here_imp = physio
                    .run
                    .rt
                    .gear
                    .is_some()
                    .then(|| physio.run.gear_eval(ground_here, altitude));
                let here_imp = here_imp.filter(|_| !swimming);
                physio.run.rt.mods.swimming = swimming;
                let tech = if swimming {
                    1.
                } else {
                    here_imp.map_or(tech, |i| {
                        physio.run.gear_tech(
                            tech,
                            i,
                            physio.surface,
                            weather.is_some_and(|w| w.wet),
                        )
                    })
                };
                if let Some(i) = here_imp {
                    physio.run.rt.mods.v_max_mps = i.v_max;
                    physio.run.rt.mods.walk_only = i.walk_only;
                }
                physio.run.apply_lighting();
                physio.run.manual_ground = Some(ground_here);
                physio.gear_here = here_imp;
                self.weather.realiste = Some(super::app_weather::RealisteWeather {
                    m_tech: tech,
                    m_tech_dry: tech_dry,
                    grip,
                    drift_scale: physio.run.rt.mods.drift_scale,
                });
                let boost = keys.run;
                let before = free;
                let mut step = if physio.run.rt.paused || camped {
                    free.speed = 0.0;
                    free.blocked = None;
                    0.0
                } else {
                    let target = physio.run.rt.control;
                    let clipped = physio.run.apply_solo_limit(boost);
                    let rt = &physio.run.rt;
                    let (effort, _, _) = rt.effort(boost && clipped.is_none());
                    let distance = free_step_with(
                        &mut free,
                        keys,
                        course,
                        guide,
                        dt,
                        &world,
                        |s, _shift, _glacier, back| {
                            let at = Conditions {
                                slope: s,
                                altitude_m: altitude,
                                m_tech: tech,
                                moving: true,
                            };
                            let v = rt.speed(effort, at);
                            if let Some((_, remaining)) = gps {
                                return v.min(remaining / dt);
                            }
                            if back {
                                v * BACK_FACTOR
                            } else {
                                v
                            }
                        },
                    );
                    physio.run.rt.control = target;
                    distance
                };
                // US-34: the step into a point whose gear is missing is
                // refused (after the US-22 50° rule, which stays first);
                // the runner stands, may turn and go back.
                if let Some(hi) = here_imp.filter(|_| step > 0.0 && !free.swimming) {
                    let tg = self.gear.cache.get(free.x, free.y, &sampler);
                    let th = height(free.x, free.y).unwrap_or(altitude);
                    let ti = physio.run.gear_eval(tg, th);
                    match ti.missing.filter(|_| {
                        !step_allowed(&hi, &ti)
                            && !approach.is_some_and(|path| path.allows([free.x, free.y], &ti))
                    }) {
                        Some(missing) => {
                            free.x = before.x;
                            free.y = before.y;
                            free.speed = 0.0;
                            step = 0.0;
                            let in_sac = physio.run.rt.gear.as_ref().is_some_and(|g| {
                                g.passage(missing, ti.class, ti.theta_deg).is_ok()
                            });
                            let block = GearBlock {
                                t_s: physio.run.clock_s,
                                d_m: physio.run.samples.last().map_or(0.0, |q| q.d),
                                x: before.x,
                                y: before.y,
                                h: altitude,
                                missing,
                                class: ti.class,
                                label: ti.label,
                                theta_deg: ti.theta_deg,
                                in_sac,
                            };
                            if adventure && physio.run.gear_block.is_none() {
                                ui::show_pill(
                                    &pyren3d_terrain::physio::materiel::block_title(
                                        missing,
                                        ti.class,
                                        ti.label,
                                        ti.theta_deg,
                                    ),
                                    5.,
                                    true,
                                    now_s(),
                                );
                            }
                            physio.run.note_block(Some(block));
                        }
                        None => physio.run.note_block(None),
                    }
                }
                if let Some((journey, notice, party)) = conditions.filter(|_| step > 0.) {
                    let start = [before.x, before.y];
                    let delta = [free.x - before.x, free.y - before.y];
                    let scale = party.scale(start, delta);
                    free.x = before.x + delta[0] * scale;
                    free.y = before.y + delta[1] * scale;
                    free.speed *= scale;
                    step *= scale;
                    let dest = [free.x, free.y];
                    if let Some(reason) = party
                        .blocked(start, dest)
                        .or_else(|| journey.blocked(&physio.run, start, dest))
                    {
                        free = before;
                        free.speed = 0.;
                        free.target = None;
                        step = 0.;
                        if *notice != reason || gps.is_some() {
                            ui::show_pill(&reason, 5., true, now_s());
                            *notice = reason;
                        }
                    }
                }
                self.gear.frame_us = (super::now_ms() - t_gear) * 1_000.0;
                // US-32: the position integrates every frame (ZQSD stays
                // reactive); the model advances at 1 Hz in the run's step
                // (`sortie_manual_tick`), fed with what moved meanwhile.
                let _ = tech;
                physio.pending_m += step;
                physio.boost |= boost && step > 0.0;
                physio.slope = free.slope.value();
                physio.difficulty = difficulty;
                if let Some(frame) = physio.frame.as_mut() {
                    frame.readout.speed_mps = free.speed;
                }
                step
            }
        };
        if gps.is_some() {
            if self
                .trail
                .adventure
                .as_ref()
                .is_some_and(|a| a.physio.run.gear_block.is_some())
            {
                free.target = None;
            } else {
                self.trail.walk.commit_step(&mut free, step);
            }
        }
        if self.trail.free.swimming != free.swimming {
            self.trail.snapper.release();
            self.trail.snap_status = self.trail.snapper.status(visible);
            self.trail.stats.low = None;
            ui::show_pill(
                if free.swimming {
                    "Nage · Maj pour accélérer"
                } else {
                    "Retour sur la berge"
                },
                2.5,
                false,
                now_s(),
            );
        }
        // Preserve the view when pausing in a bend. Dropping the preview
        // on key-up would rotate it back and forth on every restart.
        if keys.axes() != (0., 0.) || !matches!(self.trail.snap_status, SnapStatus::On(_)) {
            free.look_deg = guidance
                .filter(|_| step > 0. && !free.swimming)
                .map_or(free.course_deg, |g| g.look_deg);
        }
        self.trail.free = free;
        self.trail_place_free();
        step
    }

    // --- animation and GPU ---------------------------------------------

    fn trail_animate(&mut self, dt: f64) {
        let Some(rig) = self.trail.rig.take() else {
            self.gpu.runner.visible = false;
            return;
        };
        self.trail_pose(&rig, dt);
        self.trail.rig = Some(rig);
    }

    fn trail_pose(&mut self, rig: &Rig, dt: f64) {
        // US-32: the autoplay takes the Rejeu's rules (IK off from ×4,
        // cadence ×2 at most).
        let auto = self.trail_time_multiplier();
        let st = &mut self.trail;
        let replay = st.sub == SubMode::Replay;
        let multiplier = if replay {
            st.playback.multiplier()
        } else {
            auto
        };
        let v = st.speed;
        let weights = st.blender.update(target_weights(v, st.slope), dt);
        let cadence = if replay || auto > 1.0 {
            cadence_factor(multiplier)
        } else {
            1.0
        };
        for (c, clip) in rig.clips.iter().enumerate() {
            let rate = if c == 0 {
                1.0
            } else {
                clip_rate(v.max(0.01), f64::from(clip.speed_mps)) * cadence
            };
            let rate = if c != 0 && !replay && st.free.reversing {
                -rate
            } else {
                rate
            };
            st.phases[c] = (st.phases[c] + (dt * rate) as f32 / clip.duration).rem_euclid(1.);
        }
        // The climb is the walk re-posed: same steps, same phase.
        st.phases[2] = st.phases[1];
        let (pelvis, torso) = descent_posture(st.slope, v >= IDLE_BELOW_MPS);
        let k = (dt / ANIM_BLEND_S).min(1.0);
        st.posture.0 += (pelvis - st.posture.0) * k;
        st.posture.1 += (torso - st.posture.1) * k;
        let idle = weights.idle > 0.5;
        let ik_target = if ik_enabled(multiplier, idle, st.camera.distance) {
            1.0
        } else {
            0.0
        };
        st.ik += (ik_target - st.ik).clamp(-k, k);
        let mut pose = rig.blend(weights, st.phases);
        rig.apply_posture(&mut pose, st.posture.0 as f32, st.posture.1 as f32);
        let feet = Vec3::new(st.feet[0] as f32, st.feet[1] as f32, st.feet[2] as f32);
        let model = Mat4::from_translation(feet)
            * Mat4::from_rotation_y(st.heading.to_radians() as f32)
            * Mat4::from_scale(Vec3::new(-1.0, 1.0, 1.0));
        let inverse = model.inverse();
        let layout = &self.layout;
        let heights = &self.heights;
        let drawn = &st.drawn;
        let stride = self.relief.stride();
        let height = |x: f32, z: f32| {
            drawn_ground(layout, heights, drawn, stride, f64::from(x), f64::from(z))
                .unwrap_or(feet.y)
        };
        let normal_at = |x: f32, z: f32| {
            let e = 1.0;
            let gx = (height(x + e, z) - height(x - e, z)) / (2.0 * e);
            let gz = (height(x, z + e) - height(x, z - e)) / (2.0 * e);
            Vec3::new(-gx, 1.0, -gz).normalize()
        };
        let ground = |mx: f32, mz: f32| {
            let w = model.transform_point3(Vec3::new(mx, 0.0, mz));
            (height(w.x, w.z) - feet.y).clamp(-0.5, 0.5)
        };
        if st.ik > 0.0 && st.swim.blend < 1.0 {
            let normal = |mx: f32, mz: f32| {
                let w = model.transform_point3(Vec3::new(mx, 0.0, mz));
                inverse.transform_vector3(normal_at(w.x, w.z)).normalize()
            };
            rig.foot_ik(&mut pose, &ground, &normal, st.ik as f32);
        }
        rig.swim_pose(&mut pose, st.swim);
        let mut joints = [[0.0f32; 16]; MAX_JOINTS];
        for (slot, m) in joints.iter_mut().zip(rig.skin_matrices(&pose)) {
            *slot = m;
        }
        if let Some(wardrobe) = &mut st.wardrobe {
            let mut look = match st.sub {
                SubMode::Replay | SubMode::FreeRun => crate::outfit::Outfit::default(),
                SubMode::Realistic => st.physio.as_ref().map_or_else(crate::sac::outfit, |p| {
                    // Saving the result resets the live pack before the camera cuts.
                    let run = self.sortie.finishing_run().unwrap_or(&p.run);
                    crate::outfit::Outfit::current(&run.rt, st.swim.blend > 0.1)
                }),
            };
            if let Some(a) = &st.adventure {
                let v = &a.avatar;
                look = crate::outfit::Outfit::adventure(
                    &a.physio.run.rt,
                    st.swim.blend > 0.1,
                    [
                        v.female as u8,
                        v.skin,
                        v.hair,
                        v.style,
                        v.beard as u8,
                        v.shorts,
                        v.cap as u8,
                    ],
                    &a.pack,
                );
            } else {
                look.female = crate::profil::female_runner();
            }
            if let Some(mesh) = wardrobe.update(look, &mut joints, ground) {
                self.gpu.dress_runner(&mesh);
            }
        }
        let tee = match st.sub {
            SubMode::Replay => self
                .track_state
                .tracks
                .iter()
                .find(|t| Some(&t.stored.id) == st.track_id.as_ref())
                .map_or(TEE_FREE_RUN.to_string(), |t| t.stored.color.clone()),
            SubMode::FreeRun | SubMode::Realistic => TEE_FREE_RUN.to_string(),
        };
        let n = normal_at(feet.x, feet.z);
        let light = &self.gpu.lighting;
        let sun_up = ((light.elevation_deg - 2.0) / 6.0).clamp(0.0, 1.0);
        let shadow = SHADOW_OPACITY as f32 * sun_up * st.fade as f32 * (1. - st.swim.blend);
        let uniform = RunnerUniform {
            model: model.to_cols_array(),
            tee: hex_to_linear_rgba(&tee, 1.0),
            params: [st.fade as f32, shadow, 0.0, 0.0],
            plane: [n.x, n.y, n.z, n.dot(feet)],
            joints,
        };
        self.gpu.write_runner(&uniform);
        self.gpu.runner.visible = self.gpu.runner.loaded();
        self.gpu.runner.shadow_on = shadow > 0.01 && light.casts_shadows;
    }

    /// Played part of the active track at full opacity, the rest at 50 %.
    fn trail_ribbon_split(&mut self) {
        let split = match (&self.trail.sub, &self.trail.timeline) {
            (SubMode::Replay, Some((id, _, tl))) => {
                Some((id.clone(), tl.locate(self.trail.playback.t).1))
            }
            _ => None,
        };
        match split {
            Some((id, d)) => {
                if nan_or_ge((d - self.trail.split_d).abs(), SPLIT_STEP_M)
                    || self.track_state.trail_split.as_ref().map(|(i, _)| i) != Some(&id)
                {
                    self.trail.split_d = d;
                    self.track_state.trail_split = Some((id, d));
                    self.track_state.ribbons_dirty = true;
                }
            }
            None => {
                if self.track_state.trail_split.take().is_some() {
                    self.track_state.ribbons_dirty = true;
                }
                self.trail.split_d = f64::NAN;
            }
        }
    }

    // --- dock and info -------------------------------------------------

    pub(super) fn discovery_active(&self) -> bool {
        self.mode == CameraMode::Trail && self.trail.sub == SubMode::FreeRun
    }

    pub(super) fn discovery_metrics(&self) -> (f64, f64, f64) {
        let s = &self.trail.stats;
        if let Some(a) = &self.trail.adventure {
            let session = &a.physio.run.rt.session;
            return (
                s.time,
                session.distance_m + a.physio.pending_m,
                session.ascent_m,
            );
        }
        (s.time, s.distance, s.ascent)
    }

    fn trail_paint_dock(&mut self) {
        let st = &self.trail;
        let replay = st.sub == SubMode::Replay;
        ui::set_live_hud(!replay && !(st.sub == SubMode::Realistic && st.hud_hidden));
        if !replay {
            if ui::replay_visible() {
                ui::paint_dock(None);
                self.trail.dock_estimated = false;
            }
            return;
        }
        let has_track = !self.trail_tracks().is_empty();
        let seg = |active: bool, key: &str, label: &str, disabled: bool| {
            format!(
                r#"<button type="button" class="td-opt" role="radio" data-ta="{key}" aria-checked="{active}"{dis}>{label}</button>"#,
                dis = if disabled {
                    r#" disabled title="Aucune trace affichée (T)""#
                } else {
                    ""
                }
            )
        };
        let switch = format!(
            r#"<div class="td-seg" role="radiogroup" aria-label="Activité Trail">{}{}{}</div><button type="button" class="td-close" data-ta="close" aria-label="Quitter le Trail (R)" title="Quitter le Trail (R)">×</button>"#,
            seg(replay, "rejeu", "Rejeu", !has_track),
            seg(st.sub == SubMode::FreeRun, "libre", "Contemplatif", false),
            seg(st.sub == SubMode::Realistic, "realiste", "Course", false)
        );
        let credit = format!(r#"<p class="td-credit">{RUNNER_CREDIT}</p>"#);
        let cell = |i: usize, k: &str, sub: &str| {
            format!(
                r#"<div class="td-cell"><span class="td-k">{k}</span><span class="td-v" id="td-c{i}"></span>{}</div>"#,
                if sub.is_empty() {
                    String::new()
                } else {
                    format!(r#"<span class="td-sub">{sub}</span>"#)
                }
            )
        };
        let mut fields = Vec::new();
        let mut attrs = Vec::new();
        let Some(track) = self.trail_track() else {
            ui::paint_dock(None);
            return;
        };
        let Some((_, _, tl)) = &self.trail.timeline else {
            return;
        };
        let st = &self.trail;
        let estimated = !tl.timed;
        let options: String = self
            .trail_tracks()
            .iter()
            .map(|t| {
                format!(
                    r#"<option value="{id}"{sel}>{name}</option>"#,
                    id = esc(&t.stored.id),
                    sel = if t.stored.id == track.stored.id {
                        " selected"
                    } else {
                        ""
                    },
                    // US-32: « Fantôme · » before a re-imported ghost.
                    name = if t.stored.ghost {
                        format!("Fantôme · {}", esc(&t.stored.name))
                    } else {
                        esc(&t.stored.name)
                    }
                )
            })
            .collect();
        let duration = tl.duration().max(1e-6);
        let dmax = tl.distance_m.max(1.0);
        let profile = &track.draped.profile;
        let (lo, hi) = profile
            .iter()
            .fold((f32::MAX, f32::MIN), |(l, h), s| (l.min(s.h), h.max(s.h)));
        let span = (hi - lo).max(1.0);
        let mut path = String::from("M0,40");
        for s in profile {
            path.push_str(&format!(
                " L{:.1},{:.1}",
                s.d / dmax * 400.0,
                40.0 - f64::from((s.h - lo) / span) * 34.0
            ));
        }
        path.push_str(" L400,40 Z");
        let mut marks = String::new();
        for stop in &tl.stops {
            let x = tl.locate(stop.t0).1 / dmax * 400.0;
            marks.push_str(&format!(
                    r##"<rect class="td-stop" x="{x:.1}" y="22" width="2" height="18" fill="#8592A3"/>"##
                ));
        }
        let color = esc(&track.stored.color);
        let structure = format!(
            r##"<div class="td-head"><span class="td-swatch" style="background:{color}"></span><select id="td-track" class="td-track" aria-label="Trace rejouée">{options}</select>{ghost}<span class="td-state" id="td-state"></span>{est}{switch}</div><div class="td-play"><button type="button" class="td-btn" data-ta="play" id="td-play" aria-label="Lecture ou pause (Espace)"></button><span class="td-time" id="td-time"></span><div id="td-scrub" class="td-scrub" role="slider" aria-label="Tête de lecture (← →, Début)" tabindex="-1"><svg viewBox="0 0 400 40" preserveAspectRatio="none" aria-hidden="true"><defs><clipPath id="td-clip"><rect id="td-clip-rect" x="0" y="0" width="0" height="40"/></clipPath></defs><path d="{path}" fill="{color}" fill-opacity="0.3"/><path d="{path}" fill="{color}" fill-opacity="0.8" clip-path="url(#td-clip)"/>{marks}</svg><span class="td-head-mark" id="td-playhead"></span></div><span class="td-total" id="td-total"></span><div class="td-mult"><button type="button" data-ta="slower" aria-label="Plus lent (J)">‹</button><span id="td-mult"></span><button type="button" data-ta="faster" aria-label="Plus rapide (K)">›</button></div></div><div class="td-stats td-stats-5">{c0}{c1}{c2}{c3}{c4}</div>{credit}"##,
            ghost = if track.stored.ghost {
                r#"<span class="tp-badge is-ghost" title="Trace simulée (fantôme)">Fantôme</span>"#
            } else {
                ""
            },
            est = if estimated {
                format!(r#"<span class="td-est">{ESTIMATED_LABEL}</span>"#)
            } else {
                String::new()
            },
            c0 = cell(0, "Distance", ""),
            c1 = cell(1, "Altitude", ""),
            c2 = cell(2, "D+", ""),
            c3 = cell(3, "Allure", ""),
            c4 = cell(4, "Pente", ""),
        );
        let t = st.playback.t;
        let (_, d) = tl.locate(t);
        let f = (t / duration).clamp(0.0, 1.0);
        let state = if st.playback.ended {
            "Arrivée"
        } else if st.playback.playing {
            "Lecture"
        } else {
            "En pause"
        };
        fields.push(("td-state".into(), state.to_string()));
        let play = if st.playback.ended {
            "↺ Rejouer"
        } else if st.playback.playing {
            "❚❚"
        } else {
            "▶"
        };
        fields.push(("td-play".into(), play.to_string()));
        fields.push(("td-time".into(), format_time(t, estimated)));
        fields.push(("td-total".into(), format_time(duration, estimated)));
        fields.push((
            "td-mult".into(),
            format_multiplier(st.playback.multiplier()),
        ));
        fields.push(("td-c0".into(), format_progress(d, tl.distance_m)));
        fields.push(("td-c1".into(), format_alt(st.feet[1])));
        fields.push(("td-c2".into(), format_alt(tl.ascent_at(d))));
        fields.push(("td-c3".into(), format_pace(tl.pace_s_per_km(t))));
        fields.push(("td-c4".into(), format_slope(st.slope)));
        attrs.push(("td-clip-rect".into(), "width", format!("{:.1}", f * 400.0)));
        attrs.push((
            "td-playhead".into(),
            "style",
            format!("left:{:.2}%", f * 100.0),
        ));
        attrs.push((
            "td-scrub".into(),
            "aria-valuenow",
            format!("{:.0}", f * 100.0),
        ));
        ui::paint_dock(Some(&DockView {
            structure,
            fields,
            attrs,
        }));
        self.trail.dock_estimated = estimated;
    }

    /// The live HUD reads a snapshot directly, without mounting the replay UI.
    pub(super) fn trail_metrics(&self) -> serde_json::Value {
        let st = &self.trail;
        let snap = self.trail_state.toggle.visible && !st.free.swimming;
        let mut metrics = serde_json::json!({
            "snapAvailable":snap, "snapped":snap && st.snapper.enabled,
            "replay":!self.trail_tracks().is_empty(), "report":self.sortie.bilan.is_some()
        });
        if st.sub == SubMode::FreeRun {
            let terrain = match st.snap_status {
                _ if st.free.swimming => "Nage libre".into(),
                SnapStatus::On(way) => {
                    let grade = self
                        .trail_state
                        .trails
                        .get(way)
                        .and_then(|t| t.difficulty.grade())
                        .unwrap_or("NC");
                    format!("Sur sentier · {grade}")
                }
                SnapStatus::Free => "Hors sentier".into(),
                SnapStatus::Off => "Accrochage désactivé".into(),
                SnapStatus::TrailsHidden => "Sentiers masqués (L)".into(),
            };
            let pace_or_slope = if !st.free.swimming {
                format_slope(st.slope)
            } else if st.speed > 0.0 {
                let t = (100.0 / st.speed).round() as u32;
                format!("{}′{:02}″", t / 60, t % 60)
            } else {
                "Sur place".into()
            };
            let hist = &st.stats.history;
            let points = match (hist.front(), hist.back()) {
                (Some(&(d0, _)), Some(&(d1, _))) if hist.len() > 1 => {
                    let (lo, hi) = hist
                        .iter()
                        .fold((f64::MAX, f64::MIN), |(l, h), &(_, a)| (l.min(a), h.max(a)));
                    let span = (hi - lo).max(10.0);
                    let run = (d1 - d0).max(1.0);
                    hist.iter()
                        .map(|&(d, a)| {
                            format!(
                                "{:.1},{:.1}",
                                (d - d0) / run * 200.0,
                                36.0 - (a - lo) / span * 32.0
                            )
                        })
                        .collect::<Vec<_>>()
                        .join(" ")
                }
                _ => String::new(),
            };
            metrics["terrain"] = terrain.into();
            metrics["history"] = points.into();
            metrics["paceOrSlope"] = pace_or_slope.into();
            return metrics;
        }
        let Some(p) = st.physio.as_ref() else {
            return metrics;
        };
        let rt = &p.run.rt;
        let frame = p.frame.unwrap_or_else(|| {
            let (effort, zone, _) = rt.effort(false);
            let at = Conditions {
                slope: 0.0,
                altitude_m: st.feet[1],
                m_tech: 1.0,
                moving: false,
            };
            Frame {
                readout: rt.engine.instant(&rt.state, effort, at, &rt.mods_now()),
                zone,
                boost_active: false,
            }
        });
        let r = frame.readout;
        let g = gauges(
            &r,
            rt.control.target,
            frame.zone,
            frame.boost_active,
            rt.paused,
        );
        let equipment = rt.gear.as_ref().map(|gear| {
            let imp = p.gear_here.or(p.run.gear_impact).unwrap_or_default();
            let (a, t, b) = pyren3d_terrain::physio::materiel::status_parts(&imp, gear);
            [a, t, b].join(" ")
        });
        let thermal = rt.thermal.as_ref().filter(|t| t.has_layers()).map(|t| {
            let text = hud_thermal(t.state(), t.change_left_s);
            if t.active() {
                text
            } else {
                text.replacen("confort", "indisponible", 1)
            }
        });
        let ground = pyren3d_terrain::physio::ui::readout_line(
            &r,
            st.feet[1],
            st.slope.to_radians().tan(),
            p.grade,
            p.surface,
        );
        let (destination, _, night) = self.dest_line_fields();
        metrics["course"] = serde_json::json!({
            "pace":g.pace,"limit":g.zone_sub,"equipment":equipment,"thermal":thermal,
            "hydration":rt.hydration.as_ref().map(|h| hud_hydration(h.deficit())),
            "ground":ground,"moving":p.run.samples.iter().filter(|s| s.moving).count(),
            "choosing":self.dest_choosing(),"destination":self.dest_active().then_some(destination),"night":night
        });
        metrics
    }

    fn publish_trail_info(&self) {
        let st = &self.trail;
        let active = self.mode == CameraMode::Trail;
        let [x, y, z] = st.feet;
        let (lon, lat) = self.layout.projection.to_wgs84(x, z);
        let track = st.timeline.as_ref().map(|(id, _, tl)| {
            let name = self
                .track_state
                .tracks
                .iter()
                .find(|t| &t.stored.id == id)
                .map(|t| t.stored.name.clone())
                .unwrap_or_default();
            let (part, d) = tl.locate(st.playback.t);
            serde_json::json!({
                "id": id,
                "name": name,
                "timed": tl.timed,
                "t": st.playback.t,
                "duration": tl.duration(),
                "progress": if tl.duration() > 0.0 { st.playback.t / tl.duration() } else { 0.0 },
                "distanceM": d,
                "totalM": tl.distance_m,
                "ascentM": tl.ascent_at(d),
                "part": part,
                "stops": tl.stops.len(),
                "gaps": tl.gaps.len(),
            })
        });
        let (snapped, sac) = match st.snap_status {
            SnapStatus::On(way) => (
                true,
                self.trail_state
                    .trails
                    .get(way)
                    .and_then(|t| t.sac_scale.clone()),
            ),
            _ => (false, None),
        };
        let w = st.blender.current;
        let json = serde_json::json!({
            "active": active,
            "submode": if st.adventure.is_some() { "aventure" } else { st.sub.key() },
            "previous": st.previous.as_str(),
            "multiplier": if self.discovery_active() { self.trail_time_multiplier() } else { st.playback.multiplier() },
            "playing": st.playback.playing,
            "ended": st.playback.ended,
            "runner": { "lon": lon, "lat": lat, "alt": y, "x": x, "z": z, "heading": st.heading },
            "swimming": st.sub.keyboard() && st.free.swimming,
            "target": st.free.target,
            "view":self.nav_camera(),"gpsPaused":st.adventure.as_ref().map_or(self.nav.exploration.paused, |a| a.paused) && st.free.target.is_some(),
            "walkRemaining":st.walk.remaining(&st.free),
            "speedMps": st.speed,
            "slopeDeg": st.slope,
            "courseHeading": st.free.course_deg,
            "cameraHeading": self.camera.heading_deg,
            "cameraPitch": self.camera.pitch_deg,
            "fork": st.snapper.fork,
            "way": match st.snap_status {SnapStatus::On(way)=>Some(way), _=>None},
            "snapEnabled": st.snapper.enabled,
            "snapStatus": match st.snap_status {
                SnapStatus::On(_) => "on",
                SnapStatus::Free => "free",
                SnapStatus::Off => "off",
                SnapStatus::TrailsHidden => "trails-hidden",
            },
            "snapped": snapped,
            "sacScale": sac,
            "blocked": st.free.blocked.filter(|_| st.sub.keyboard()).map(Blocked::key),
            "glacier": st.free.on_glacier && st.sub == SubMode::FreeRun,
            "anim": weights_json(w),
            "ik": st.ik,
            "cameraDistance": st.camera.distance,
            "firstPerson":st.eye_pitch.is_some(),
            "cameraYawOffset": st.camera.yaw_offset,
            "fade": st.fade,
            "modelLoaded": st.rig.is_some(),
            "modelError": st.asset_error,
            "joints": st.rig.as_ref().map(Rig::joint_count),
            "track": track,
            "free": {
                "distanceM": st.stats.distance,
                "ascentM": st.stats.ascent,
                "timeS": st.stats.time,
            },
            "sunOverrideMs": st.sun,
            "pill": ui::pill_text(),
            "estimated": st.dock_estimated,
            "layout": ui::layout().key(),
            "physio": self.trail_physio_json(),
        });
        ui::set_sub(st.sub);
        ui::publish_info(json.to_string());
    }
}

/// Height of the drawn terrain mesh under `(x, y)`: the finest drawn tile
/// with the same triangles as the GPU (`mesh_height`), else the DEM.
pub(super) fn drawn_ground(
    layout: &QuadtreeLayout,
    heights: &HashMap<TileId, Vec<u16>>,
    drawn: &[(u32, u32, u32)],
    stride: u32,
    x: f64,
    y: f64,
) -> Option<f32> {
    let (ox, oy) = (layout.origin_x, layout.origin_y);
    for level in (0..=layout.max_level).rev() {
        let n = layout.tiles_per_side(level);
        let size = layout.tile_size(level);
        let tx = (((x - ox) / size).floor().max(0.0) as u32).min(n - 1);
        let ty = (((y - oy) / size).floor().max(0.0) as u32).min(n - 1);
        if drawn.binary_search(&(level, tx, ty)).is_ok() {
            let id = TileId {
                level,
                x: tx,
                y: ty,
            };
            if let Some(h) = heights
                .get(&id)
                .and_then(|tile| pyren3d_terrain::mesh_height(layout, id, tile, stride, x, y))
            {
                return Some(h);
            }
        }
    }
    ground_height(layout, heights, x, y)
}

/// Running totals of the Réaliste session, for the hooks.
fn session_json(s: &pyren3d_terrain::physio::session::Session) -> serde_json::Value {
    serde_json::json!({
        "totalS": s.total_s,
        "movingS": s.moving_s,
        "distanceM": s.distance_m,
        "ascentM": s.ascent_m,
        "descentM": s.descent_m,
        "zoneS": s.zone_s,
        "glycogenStartG": s.glycogen_start_g,
        "glycogenEndG": s.glycogen_end_g,
        "crumbs": s.crumbs.len(),
    })
}

fn weights_json(w: AnimWeights) -> serde_json::Value {
    serde_json::json!({ "idle": w.idle, "walk": w.walk, "climb": w.climb, "run": w.run })
}

/// `NaN`-tolerant « at least » (nothing drawn yet counts as moved).
fn nan_or_ge(value: f64, other: f64) -> bool {
    value.is_nan() || value >= other
}
