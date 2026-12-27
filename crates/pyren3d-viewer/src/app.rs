//! Load the quadtree, move the camera (map, flight or walk), draw, and place
//! summit labels.
//!
//! This file keeps the canvas, the labels, the summit card, desktop search,
//! the Map mode wiring (US-16, gestures in `app_map.rs`), the ground mode
//! (US-05), the mandatory attribution, and a readable failure
//! state, and the imported GPX tracks (US-11, in `app_tracks.rs`). The walking
//! arithmetic lives in `pyren3d_terrain::ground`. The catalogue is
//! compiled in from `data/peaks.geojson`, so the Vercel build does not grow a
//! second step.

use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::rc::Rc;

use futures_util::future::join_all;
use glam::{Mat4, Vec3};
use pyren3d_terrain::{
    anchor_metres, apply_mode_command, build_mesh_strided, cancels_flight, choose_landing,
    clamp_ground_pitch, decode_u16_le, ease_in_out, ground_height, ground_hud_lines, is_walk_key,
    key_closes_card, key_zoom_amount, mode_command, occluded_by_ridge, peaks_from_geojson,
    slope_at, walk_step, AreaBounds, CameraMode, EyeFollower, GotoFlight, LabelInput, LabelLayout,
    ModeCommand, Peak, QuadtreeLayout, Tier, TileChange, TileId, TileIndex, WalkKeys,
    DEFAULT_FACING_LAT, DEFAULT_FACING_LON, DEFAULT_LANDING_LAT, DEFAULT_LANDING_LON,
    ENCODING_U16_DECIMETERS, EYE_HEIGHT_M, FLIGHT_LIFT_M, FLIGHT_RETURN_PITCH_DEG, FORMAT_NAME,
    FORMAT_VERSION, GROUND_FOV_DEG,
};
use wasm_bindgen::prelude::*;
use wasm_bindgen::JsCast;
use web_sys::{HtmlCanvasElement, KeyboardEvent, PointerEvent, WheelEvent};

use crate::account;
use crate::gpu::{self, Gpu, GpuMesh};
use crate::overlay;
use crate::project::project_css;
use crate::refuges::{self, RefugeAction};
use crate::relief;
use crate::tracks::{self, TrackAction};
use crate::trails::{self, TrailAction};

#[path = "app_account.rs"]
mod app_account;
// « Découvrir » (US-27): routes on the trail graph, the left panel.
#[path = "app_ascent.rs"]
mod app_ascent;
#[path = "app_discover.rs"]
mod app_discover;
// « Destination au clic et panneau d'actions » (US-37).
#[path = "app_destination.rs"]
mod app_destination;
#[path = "app_lidar.rs"]
mod app_lidar;
#[path = "app_lighting.rs"]
mod app_lighting;
#[path = "app_map.rs"]
mod app_map;
#[path = "app_map_layers.rs"]
mod app_map_layers;
#[path = "app_mobile.rs"]
mod app_mobile;
#[path = "app_multiplayer.rs"]
mod app_multiplayer;
#[path = "app_navigation.rs"]
mod app_navigation;
#[path = "app_ortho.rs"]
mod app_ortho;
#[path = "app_parenthese.rs"]
mod app_parenthese;
#[path = "app_portrait.rs"]
mod app_portrait;
#[path = "app_race.rs"]
mod app_race;
#[path = "app_redrape.rs"]
mod app_redrape;
#[path = "app_refuges.rs"]
mod app_refuges;
#[path = "app_relief.rs"]
mod app_relief;
#[path = "app_room_actor.rs"]
mod app_room_actor;
#[path = "app_tracks.rs"]
mod app_tracks;
#[path = "app_trail.rs"]
mod app_trail;
// US-32: the run, the autoplay, the bilan and the ghost.
#[path = "app_sortie.rs"]
mod app_sortie;
// « Sac et alimentation » (US-28): the Sac panel (O), food in the Réaliste.
#[path = "app_sac.rs"]
mod app_sac;
// « Météo évolutive » (US-35): the Sac's hourly weather band.
#[path = "app_band.rs"]
mod app_band;
// « Matériel d'alpinisme » (US-34): gear, pills, refusal by hand.
#[path = "app_materiel.rs"]
mod app_materiel;
// « Ravitaillement aux refuges » (US-36): markers, card, stops.
#[path = "app_ravitaillement.rs"]
mod app_ravitaillement;
#[path = "app_trails.rs"]
mod app_trails;
// « Hydratation » (US-29): water points in the Réaliste.
#[path = "app_fauna.rs"]
mod app_fauna;
#[path = "app_vegetation.rs"]
mod app_vegetation;
#[path = "app_water.rs"]
mod app_water;
// « Météo » (US-30): live weather or scenario, in the scene and the model.
#[path = "app_weather.rs"]
mod app_weather;
// « Passe UX globale » (US-33): the loading bar, the HUD flag.
#[path = "app_ux.rs"]
mod app_ux;
use app_discover::DiscoverState;
use app_map::MapState;
use app_multiplayer::MpState;
use app_redrape::RedrapeCounters;
use app_refuges::RefugeState;
use app_relief::ReliefState;
use app_sac::SacAppState;
use app_tracks::TrackState;
use app_trail::TrailModeState;
use app_trails::TrailState;
use app_vegetation::VegetationState;
use app_water::WaterState;
use app_weather::WeatherState;

const PEAKS_GEOJSON: &str = include_str!("../../../data/peaks.geojson");

const EYE_CLEARANCE_M: f32 = 25.0;
const FLIGHT_FOV_DEG: f32 = 55.0;
const MAX_FLIGHT_ALTITUDE_M: f32 = 7_000.0;
/// Flight → ground: descent onto the terrain under the camera.
const LANDING_S: f32 = 1.5;
/// Ground → flight: vertical lift to `FLIGHT_LIFT_M` above the ground.
const TAKE_OFF_S: f32 = 1.2;
/// Mouse look under pointer lock, degrees per pixel.
const LOOK_DEG_PER_PX: f32 = 0.12;
/// Flight ↔ map: a short glide when the pitch has to change.
const MAP_SWITCH_S: f32 = 0.6;

#[derive(Clone, Copy, PartialEq)]
struct Camera {
    position: Vec3,
    heading_deg: f32,
    pitch_deg: f32,
    fov_y_deg: f32,
}

#[derive(PartialEq)]
struct LabelView {
    matrix: Mat4,
    size: (i32, i32),
    hover: Option<u64>,
    selected: Option<u64>,
    blocked: Vec<[f32; 4]>,
}

struct Seat {
    previous: &'static str,
    heading: f32,
    pitch: f32,
    time_ms: f64,
    rate: f64,
}

struct App {
    dawn: Option<crate::parenthese::Journey>,
    seat: Option<Seat>,
    personal_camp: Option<crate::personal_camp::Camp>,
    dawn_offset_ms: Option<f64>,
    nav: app_navigation::Navigation,
    mobile: Option<app_mobile::MobileMap>,
    race: Option<app_race::Broadcast>,
    canvas: HtmlCanvasElement,
    render_ratio: f64,
    mobile_frames: crate::graphics::MobileFrames,
    last_camera: Option<Camera>,
    idle_render: crate::graphics::IdleRender,
    gpu: Option<Gpu>,
    layout: QuadtreeLayout,
    camera: Camera,
    home: Camera,
    reference_elevation: f64,
    heights: HashMap<TileId, Vec<u16>>,
    meshes: HashMap<TileId, GpuMesh>,
    keys: HashSet<String>,
    dragging: bool,
    last_x: f32,
    last_y: f32,
    wheel: f32,
    last_time: f64,
    backgrounded: bool,
    presented: bool,
    elevation_min: f32,
    peaks: Vec<Peak>,
    anchors: Vec<f32>,
    label_layout: LabelLayout,
    label_view: Option<LabelView>,
    label_nodes: HashMap<u64, web_sys::Element>,
    pointer_moved: bool,
    press_x: f32,
    press_y: f32,
    flight: Option<SummitFlight>,
    mode: CameraMode,
    pending_mode: Option<ModeCommand>,
    bounds: AreaBounds,
    eye: EyeFollower,
    /// Walker position in f64 local metres (X east, Y north). The f32 camera
    /// would round a 2 cm step at 9 km from the origin.
    walker: Option<(f64, f64)>,
    refused_deg: Option<f32>,
    /// Imported tracks, the open one, and the Traces panel (US-11).
    track_state: TrackState,
    /// « Détail du relief » and the fine MDT05 tiles (US-15).
    relief: ReliefState,
    /// Height tiles loaded or dropped since the last re-drape pass (US-23).
    tile_changes: Vec<TileChange>,
    /// Counters of the incremental re-drape, for the debug hook (US-23).
    redrape: RedrapeCounters,
    /// Card of the view restored after sign-in, waiting for its item.
    restore: Option<app_account::PendingRestore>,
    /// Map gestures, inertia, compass (US-16).
    map: MapState,
    /// OpenStreetMap trails, the « Sentiers » layer (US-19).
    trail_state: TrailState,
    /// Refuges, gîtes and cabanes: markers and card (US-20).
    refuge_state: RefugeState,
    /// Trees, blocks, scree and névés (US-21).
    fauna: app_fauna::Fauna,
    waterways: pyren3d_terrain::waterways::Waterways,
    vegetation: VegetationState,
    /// The Trail mode: runner, replay, free run, chase camera (US-22).
    trail: TrailModeState,
    /// Resolved during posing, after fall, climbing and hand constraints.
    /// Camera and sound must describe the very same frame as the mesh.
    handling: Option<crate::outfit::Handling>,
    /// « Multijoueur simple »: the channel, the other players (US-24).
    mp: MpState,
    /// « Découvrir »: routes from a start, filters, sort (US-27).
    discover: DiscoverState,
    /// « Météo »: live weather or a scenario (US-30).
    weather: WeatherState,
    sac: SacAppState,
    water: WaterState,
    /// « Sortie, autoplay, bilan, fantôme » (US-32).
    sortie: app_sortie::SortieState,
    /// « Matériel d'alpinisme » (US-34).
    gear: app_materiel::GearAppState,
    /// « Ravitaillement aux refuges » (US-36).
    ravit: app_ravitaillement::RavitState,
    /// « Destination au clic et panneau d'actions » (US-37).
    dest: app_destination::DestState,
    /// US-37: the largest pointer travel since the press, CSS px.
    press_max_px: f32,
}

/// Animated camera move: a summit flight from search, or a mode change.
#[derive(Clone, Copy)]
struct SummitFlight {
    from: Camera,
    to: Camera,
    /// Progress; a cancelled clock stops the flight where the camera is.
    clock: GotoFlight,
    kind: FlightKind,
    /// Point the flight goes to see (double-click): in Map mode the eye keeps
    /// it in sight over the ridges on the way.
    focus: Option<[f64; 3]>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum FlightKind {
    /// A refuge keeps its index so the camera can track finer tiles on approach.
    Search { refuge: Option<usize> },
    /// Landing or take-off between modes. Not interruptible; the camera is
    /// kept above the terrain throughout.
    Mode,
    /// Double-click flight to a terrain point (US-16). Interruptible.
    Goto,
}

fn adventure_only() -> bool {
    web_sys::window()
        .and_then(|w| w.document())
        .and_then(|d| d.body())
        .is_some_and(|b| b.has_attribute("data-adventure-only"))
}

pub async fn run() {
    if let Err(err) = boot().await {
        show_fatal(&err);
        web_sys::console::error_1(&JsValue::from_str(&err));
    }
}

async fn boot() -> Result<(), String> {
    let canvas = canvas()?;
    let solo = adventure_only();
    // On a direct planner link the trail graph is on the critical path.
    // Start its inputs alongside the terrain, leaving exploration unchanged.
    let planning = web_sys::window()
        .and_then(|w| w.location().hash().ok())
        .is_some_and(|h| h == "#course" || h.starts_with("#course/"));
    if planning {
        crate::discover::load();
        trails::load();
        refuges::load();
    }
    set_status("Démarrage du moteur 3D…");
    let pack_url = format!("terrain-v2.bin?v={TERRAIN_REVISION}");
    let (index, packed, gpu) = futures_util::join!(
        load_index(),
        fetch_bytes(&pack_url),
        gpu::init(canvas.clone())
    );
    let mut gpu = gpu.inspect_err(|reason| device_failed(reason)).ok();
    let index = index?;
    set_status("Chargement de la Maladeta…");
    if index.format != FORMAT_NAME || index.format_version != FORMAT_VERSION {
        return Err(format!(
            "unsupported tile index {} v{}",
            index.format, index.format_version
        ));
    }
    if index.encoding != ENCODING_U16_DECIMETERS {
        return Err(format!("unsupported height encoding {}", index.encoding));
    }
    let layout = index.layout();
    let bounds = AreaBounds::for_layout(&layout, index.bounds_wgs84);
    let (renderer, class) = gpu.as_ref().map_or_else(
        || ("Carte 2D".into(), pyren3d_terrain::GpuClass::Software),
        |gpu| (gpu.renderer.clone(), gpu.gpu_class),
    );
    let relief_state = ReliefState::new(&index, renderer, class);
    let (heights, meshes) = load_tiles(
        gpu.as_ref(),
        &layout,
        index.samples,
        relief_state.base_max(),
        relief_state.stride(),
        packed.ok(),
    )
    .await?;
    if DEVICE_FAILED.get() {
        gpu = None;
    } else if let Some(gpu) = &mut gpu {
        gpu.set_lake_relief(&layout, &heights, relief_state.base_max().min(4));
    }
    let mut home = initial_camera(&layout);
    let mut at_ground = false;
    if let Some(posed) = camera_from_hash(&layout) {
        home = posed;
        at_ground = !solo
            && !planning
            && relief::parameter("vue").as_deref() == Some("sol")
            && bounds.contains(posed.position.x.into(), posed.position.z.into());
    }
    // A ground link may look towards the horizon. Only the map home pose
    // needs the steeper map pitch limit.
    let ground_pitch = clamp_ground_pitch(home.pitch_deg);
    home.pitch_deg = app_map::map_entry_pitch(home.pitch_deg);
    let peaks =
        peaks_from_geojson(PEAKS_GEOJSON).map_err(|err| format!("peaks catalogue: {err}"))?;
    let anchors = peaks
        .iter()
        .map(|peak| anchor_for(&layout, &heights, peak.lon, peak.lat, index.elevation_min_m))
        .collect();
    let reference = f64::from((index.elevation_min_m + index.elevation_max_m) * 0.5);
    // Tracks are kept in IndexedDB (memory only if the browser refuses it).
    let storage = if solo {
        Ok(())
    } else {
        crate::store::open().await
    };
    set_status(&format!(
        "Maladeta · {:.0}–{:.0} m · glisser : déplacer · clic droit ou Maj : tourner · molette : zoomer · ? : commandes",
        index.elevation_min_m, index.elevation_max_m
    ));
    let mut meteo_choice = pyren3d_terrain::weather::Choice::Live;
    if let Some(document) = web_sys::window().and_then(|window| window.document()) {
        overlay::wire(&document);
        if !solo {
            overlay::wire_search(&document, &peaks);
        }
        overlay::wire_mode_switch(&document);
        overlay::sync_mode(CameraMode::Flight);
        app_map::wire(&document);
        relief::wire(
            &document,
            relief_state.quality,
            relief_state.level,
            canvas.has_attribute("data-mobile-map"),
        );
        crate::ortho::wire(&document);
        crate::lighting::wire(&document);
        if !solo {
            tracks::wire(&document);
        }
        trails::wire(&document);
        refuges::wire(&document);
        crate::vegetation::wire();
        meteo_choice = crate::weather::wire(&document);
        crate::trail_mode::wire(&document);
        if !solo {
            crate::multiplayer::wire(&document);
            crate::discover::wire(&document);
            account::wire(&document);
            crate::profil::wire(&document);
            crate::sac::wire(&document);
        }
        if let Some(window) = web_sys::window() {
            app_ux::expose_hooks(&window);
        }
        if !solo {
            crate::sortie::wire(&document);
        }
        if let Err(err) = storage {
            tracks::toast_error(
                "Stockage local",
                "indisponible",
                Some(&format!("Le navigateur n’ouvre pas IndexedDB ({err}) : les modifications locales seront perdues à la fermeture de l’onglet.")),
            );
        }
    }
    let mut app = App {
        nav: Default::default(),
        mobile: canvas
            .has_attribute("data-mobile-map")
            .then(Default::default),
        race: None,
        waterways: Default::default(),
        fauna: app_fauna::Fauna::new(&layout.projection),
        canvas,
        render_ratio: 1.,
        mobile_frames: Default::default(),
        last_camera: None,
        idle_render: Default::default(),
        gpu,
        layout,
        camera: home,
        home,
        reference_elevation: reference,
        heights,
        meshes,
        keys: HashSet::new(),
        dragging: false,
        last_x: 0.0,
        last_y: 0.0,
        wheel: 0.0,
        last_time: now_ms(),
        backgrounded: crate::trail_mode::page_hidden(),
        presented: false,
        elevation_min: index.elevation_min_m,
        peaks,
        anchors,
        label_layout: LabelLayout::new(),
        label_view: None,
        label_nodes: HashMap::new(),
        pointer_moved: false,
        press_x: 0.0,
        press_y: 0.0,
        flight: None,
        dawn: None,
        seat: None,
        personal_camp: None,
        dawn_offset_ms: None,
        mode: CameraMode::Flight,
        pending_mode: None,
        bounds,
        eye: EyeFollower::new(),
        walker: None,
        refused_deg: None,
        track_state: TrackState::new(),
        relief: relief_state,
        tile_changes: Vec::new(),
        redrape: RedrapeCounters::default(),
        restore: None,
        map: MapState::new(),
        trail_state: TrailState::new(),
        refuge_state: RefugeState::new(),
        vegetation: VegetationState::new(),
        trail: TrailModeState::new(),
        handling: None,
        mp: MpState::new(),
        discover: DiscoverState::new(),
        weather: WeatherState::new(meteo_choice),
        sac: SacAppState::default(),
        sortie: app_sortie::SortieState::new(),
        gear: app_materiel::GearAppState::default(),
        ravit: app_ravitaillement::RavitState::default(),
        water: WaterState::default(),
        dest: app_destination::DestState::default(),
        press_max_px: 0.0,
    };
    if at_ground {
        app.camera.pitch_deg = ground_pitch;
        app.set_mode(CameraMode::Ground);
    }
    start_loop(app);
    // US-33 (S-3b): the first visit shows the « Bienvenue » card of
    // `ux.js` (four gestures, non-modal) instead of opening the Commandes;
    // they stay one « ? » away.
    if !solo {
        app_tracks::load_stored();
    }
    if !planning {
        trails::load();
        refuges::load();
    }
    // Restore the verified session and pull the account's data.
    if !solo {
        wasm_bindgen_futures::spawn_local(account::boot());
    }
    Ok(())
}

fn initial_camera(layout: &QuadtreeLayout) -> Camera {
    // North of the Besurta, looking south toward the Aneto. See the UI spec.
    let (x, z) = layout.projection.to_local(0.660, 42.712);
    Camera {
        position: Vec3::new(x as f32, 4_100.0, z as f32),
        heading_deg: 185.0,
        pitch_deg: -10.0,
        fov_y_deg: FLIGHT_FOV_DEG,
    }
}

fn camera_from_hash(layout: &QuadtreeLayout) -> Option<Camera> {
    let hash = web_sys::window()?.location().hash().ok()?;
    let rest = hash.strip_prefix("#cam=")?;
    let mut nums = rest.split(',');
    let lon: f64 = nums.next()?.parse().ok()?;
    let lat: f64 = nums.next()?.parse().ok()?;
    let height: f32 = nums.next()?.parse().ok()?;
    let heading: f32 = nums.next()?.parse().ok()?;
    let pitch: f32 = nums.next()?.parse().ok()?;
    if ![lon, lat].iter().all(|value| value.is_finite()) || !height.is_finite() {
        return None;
    }
    let (x, z) = layout.projection.to_local(lon, lat);
    Some(Camera {
        position: Vec3::new(x as f32, height, z as f32),
        heading_deg: heading,
        pitch_deg: pitch,
        fov_y_deg: FLIGHT_FOV_DEG,
    })
}

fn anchor_for(
    layout: &QuadtreeLayout,
    heights: &HashMap<TileId, Vec<u16>>,
    lon: f64,
    lat: f64,
    fallback: f32,
) -> f32 {
    let (east, north) = layout.projection.to_local(lon, lat);
    anchor_metres(east, north, |x, y| layout.sample_elevation(heights, x, y)).unwrap_or(fallback)
}

fn occlusion_matters(tier: Tier, distance: f32) -> bool {
    match tier {
        Tier::A => true,
        Tier::B => distance < 19_500.0,
        Tier::C => distance < 11_500.0,
        Tier::D => distance < 3_500.0,
    }
}

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_namespace = window, js_name = pyren3dMobileFrameDue)]
    fn mobile_frame_due(timestamp: f64) -> bool;

    #[wasm_bindgen(js_namespace = window, js_name = pyren3dStartFrames)]
    fn start_frames(callback: &js_sys::Function);
}

// The phone benchmark polls this counter, never the animation scheduler.
// Skipped mobile ticks and failed surface acquisitions submit no frame.
thread_local! {
    static ADVENTURE_FRAMES: std::cell::Cell<Option<u32>> = const { std::cell::Cell::new(None) };
}

#[wasm_bindgen(js_name = adventureFrames)]
pub fn adventure_frames(enabled: bool) -> u32 {
    let count = ADVENTURE_FRAMES.get().unwrap_or_default();
    ADVENTURE_FRAMES.set(enabled.then_some(count));
    count
}

fn start_loop(app: App) {
    let state = Rc::new(RefCell::new(app));
    WORLD.with(|world| *world.borrow_mut() = Rc::downgrade(&state));
    if DEVICE_FAILED.get() {
        state.borrow_mut().use_map();
    }
    app_discover::wire_course(&state);
    app_materiel::wire(&state);
    listen(&state);
    if !adventure_only() {
        app_multiplayer::install_background(&state);
    }

    // Mobile throttling, hidden views and surface retries can skip a tick.
    // Only a presentation counts towards diagnostics and pixel sampling.
    let frame = Closure::<dyn FnMut(f64) -> bool>::new(move |time| {
        let mut app = state.borrow_mut();
        app.frame(time);
        app.gpu
            .as_mut()
            .is_some_and(|gpu| std::mem::take(&mut gpu.presented_frame))
    });
    start_frames(frame.as_ref().unchecked_ref());
    frame.forget();
}

fn listen(state: &Rc<RefCell<App>>) {
    let window = web_sys::window().expect("window");
    let canvas = state.borrow().canvas.clone();

    let keys = state.clone();
    let keydown = Closure::wrap(Box::new(move |event: KeyboardEvent| {
        // Letters typed in the search field (or any other text field) must
        // not move the camera. Outside it, keys stay on KeyboardEvent.code.
        if overlay::keyboard_in_text_field(&event) {
            return;
        }
        if keys.borrow().seat.is_some() || keys.borrow().dawn.is_some() {
            return;
        }
        let code = event.code();
        if (adventure_only() && keys.borrow().trail.adventure.is_none())
            || (keys.borrow().trail.adventure.is_some()
                && matches!(code.as_str(), "KeyP" | "KeyT" | "KeyO" | "KeyR" | "Slash"))
        {
            return;
        }
        let plain = !event.ctrl_key() && !event.meta_key() && !event.alt_key();
        // US-16: a navigation key stops an animated flight where the camera
        // is, including the keys handled early below (N, modes, Escape).
        if cancels_flight(&code) && plain {
            keys.borrow_mut().cancel_flight();
        }
        // US-32: the guard dialog (Échap / Entrée continue, X ends) and the
        // bilan screen (Échap closes) come first.
        if plain && !event.repeat() {
            if crate::sortie::bilan_open() && code == "Escape" {
                event.prevent_default();
                crate::sortie::push(crate::sortie::SortieAction::CloseBilan);
                return;
            }
            if keys.borrow().sortie_guard_open() {
                match code.as_str() {
                    "Escape" | "Enter" | "NumpadEnter" => {
                        event.prevent_default();
                        crate::sortie::push(crate::sortie::SortieAction::Guard(false));
                        return;
                    }
                    "KeyX" => {
                        event.prevent_default();
                        crate::sortie::push(crate::sortie::SortieAction::Guard(true));
                        return;
                    }
                    _ => {}
                }
            }
        }
        if code == "KeyX" {
            let in_text = overlay::keyboard_in_text_field(&event);
            let (ctrl, meta, alt) = (event.ctrl_key(), event.meta_key(), event.alt_key());
            let realistic = {
                let app = keys.borrow();
                app.mode == CameraMode::Trail
                    && app.trail.sub == pyren3d_terrain::trail_mode::keys::SubMode::Realistic
            };
            if !realistic
                && pyren3d_terrain::trail_mode::keys::key_needs_realistic(
                    &code, ctrl, meta, alt, in_text,
                )
            {
                if !event.repeat() {
                    crate::trail_mode::show_pill(
                        pyren3d_terrain::sortie::ui::UNAVAILABLE_PILL,
                        3.0,
                        false,
                        crate::app::now_ms() / 1_000.0,
                    );
                }
                return;
            }
        }
        if (plain && event.key() == "/")
            || (code == "KeyK"
                && (event.ctrl_key() || event.meta_key())
                && !event.alt_key()
                && !event.shift_key())
        {
            if !event.repeat()
                && !crate::sortie::bilan_open()
                && !keys.borrow().sortie_guard_open()
                && !app_map::help_open()
                && !crate::profil::is_open()
                && !crate::sac::is_open()
            {
                event.prevent_default();
                overlay::focus_search();
            }
            return;
        }
        if event.key() == "?" {
            if !event.repeat() && plain {
                event.prevent_default();
                if app_map::help_open() {
                    app_map::close_help();
                } else {
                    app_map::open_help();
                }
            }
            return;
        }
        // Use the printed M on both AZERTY and QWERTY.
        if plain && !event.shift_key() && event.key().eq_ignore_ascii_case("m") {
            if !event.repeat() {
                event.prevent_default();
                keys.borrow_mut().pending_mode = Some(ModeCommand::Cycle);
            }
            return;
        }
        // US-24: P opens or closes « En ligne », in every mode (Trail too);
        // Ctrl+P stays Imprimer.
        if code == "KeyP" {
            if !event.repeat() && plain && keys.borrow().trail.adventure.is_none() {
                event.prevent_default();
                crate::multiplayer::push(crate::multiplayer::MpAction::TogglePanel);
            }
            return;
        }
        if code == "KeyO" {
            if crate::trail_mode::in_discovery() {
                return;
            }
            let in_text = overlay::keyboard_in_text_field(&event);
            let (ctrl, meta, alt) = (event.ctrl_key(), event.meta_key(), event.alt_key());
            if pyren3d_terrain::physio::sac::key_toggles_sac(
                &code,
                event.repeat(),
                ctrl,
                meta,
                alt,
                in_text,
            ) {
                event.prevent_default();
                if app_map::help_open() {
                    app_map::close_help();
                }
                crate::sac::toggle();
            }
            return;
        }
        // US-22: R enters the Trail from every mode and goes back.
        crate::trail_mode::observe_key(&code, &event.key());
        if code == "KeyR" {
            let in_text = overlay::keyboard_in_text_field(&event);
            let (ctrl, meta, alt) = (event.ctrl_key(), event.meta_key(), event.alt_key());
            if pyren3d_terrain::trail_mode::keys::key_toggles_trail(
                &code,
                event.repeat(),
                ctrl,
                meta,
                alt,
                in_text,
            ) {
                event.prevent_default();
                crate::trail_mode::push(crate::trail_mode::TrailAction::Toggle);
            }
            return;
        }
        // In the Trail: Space, J, K, ←, →, Home, I, + and −, and the
        // keys neutralised there.
        let trail_sub = {
            let app = keys.borrow();
            (app.mode == CameraMode::Trail).then_some(app.trail.sub)
        };
        if let Some(sub) = trail_sub.filter(|_| plain) {
            if code == "Space" && sub == pyren3d_terrain::trail_mode::keys::SubMode::FreeRun {
                let mut app = keys.borrow_mut();
                if app.trail.adventure.is_some() {
                    event.prevent_default();
                    if !event.repeat() {
                        app.toggle_adventure_pause();
                    }
                } else if app.trail.free.target.is_some() && !event.repeat() {
                    event.prevent_default();
                    app.nav.exploration.paused = !app.nav.exploration.paused;
                }
                return;
            }
            use pyren3d_terrain::trail_mode::keys::{trail_key, TrailKey};
            match trail_key(&code, sub) {
                Some(TrailKey::Move) => {
                    event.prevent_default();
                    // Even a tap between two frames cancels a Discovery GPS target.
                    let mut app = keys.borrow_mut();
                    if !matches!(code.as_str(), "ShiftLeft" | "ShiftRight") {
                        app.interrupt_walk();
                    }
                    app.keys.insert(code);
                    return;
                }
                Some(key) => {
                    event.prevent_default();
                    let repeats = matches!(
                        key,
                        TrailKey::Back | TrailKey::Forward | TrailKey::ZoomIn | TrailKey::ZoomOut
                    );
                    if !event.repeat() || repeats {
                        crate::trail_mode::push(crate::trail_mode::TrailAction::Key(key));
                    }
                    return;
                }
                None => {}
            }
        }
        // + / −: zoom toward the cursor in Map mode.
        if let Some(amount) = key_zoom_amount(&code) {
            let mut app = keys.borrow_mut();
            if plain && app.mode.view() == CameraMode::Flight {
                event.prevent_default();
                app.key_zoom(amount);
                return;
            }
        }
        // The « Commandes » overlay closes first.
        if code == "Escape" && app_map::help_open() {
            event.prevent_default();
            app_map::close_help();
            return;
        }
        // N: back to north, like a click on the compass.
        if code == "KeyN" {
            if !event.repeat() && plain {
                event.prevent_default();
                app_map::request_compass();
            }
            return;
        }
        if let Some(command) = mode_command(&code) {
            if !event.repeat() && !event.ctrl_key() && !event.meta_key() && !event.alt_key() {
                event.prevent_default();
                keys.borrow_mut().pending_mode = Some(command);
            }
            return;
        }
        if key_closes_card(&code) {
            event.prevent_default();
            keys.borrow_mut().interrupt_walk();
            if keys.borrow().label_layout.selected().is_some() {
                overlay::request_select(None);
            }
            tracks::push(TrackAction::Escape);
            trails::push(TrailAction::CloseCard);
            refuges::push(RefugeAction::CloseCard);
            crate::multiplayer::push(crate::multiplayer::MpAction::ClosePanel);
            crate::discover::push(crate::discover::DiscoverAction::Close);
            return;
        }
        // T opens or closes the Traces panel (physical key, AZERTY too).
        if code == "KeyT" {
            if !event.repeat() && !event.ctrl_key() && !event.meta_key() && !event.alt_key() {
                event.prevent_default();
                tracks::push(TrackAction::TogglePanel);
            }
            return;
        }
        // L shows or hides the trails (US-19), in every mode.
        if code == "KeyL" {
            let (ctrl, meta, alt) = (event.ctrl_key(), event.meta_key(), event.alt_key());
            if pyren3d_terrain::key_toggles_trails(&code, event.repeat(), ctrl, meta, alt) {
                event.prevent_default();
                trails::push(TrailAction::Toggle);
            }
            return;
        }
        if is_flight_key(&code) {
            event.prevent_default();
        }
        keys.borrow_mut().keys.insert(code);
    }) as Box<dyn FnMut(_)>);
    let _ = window.add_event_listener_with_callback("keydown", keydown.as_ref().unchecked_ref());
    keydown.forget();

    let keys = state.clone();
    let keyup = Closure::wrap(Box::new(move |event: KeyboardEvent| {
        keys.borrow_mut().keys.remove(&event.code());
    }) as Box<dyn FnMut(_)>);
    let _ = window.add_event_listener_with_callback("keyup", keyup.as_ref().unchecked_ref());
    keyup.forget();

    // Capture input inside the journal and hut as well, even when they stop
    // propagation. Synthetic HUD clicks and held keys are not activity.
    let player = state.clone();
    let activity = Closure::<dyn FnMut(web_sys::Event)>::new(move |event: web_sys::Event| {
        if !event.is_trusted()
            || event
                .dyn_ref::<KeyboardEvent>()
                .is_some_and(|key| key.repeat())
        {
            return;
        }
        if let Ok(mut app) = player.try_borrow_mut() {
            if let Some(a) = app.trail.adventure.as_mut() {
                a.playback.activity();
            }
        }
    });
    for name in ["pointerdown", "keydown", "wheel", "input"] {
        let _ = window.add_event_listener_with_callback_and_bool(
            name,
            activity.as_ref().unchecked_ref(),
            true,
        );
    }
    activity.forget();

    // Animation frames stop in hidden tabs, including offline adventures
    // where the multiplayer timer isn't installed.
    let background = state.clone();
    let tick = Closure::<dyn FnMut()>::new(move || {
        if let Ok(mut app) = background.try_borrow_mut() {
            if app.backgrounded && app.trail.adventure.is_some() {
                app.advance_background_walk(true);
            }
        }
    });
    let _ = window.set_interval_with_callback_and_timeout_and_arguments_0(
        tick.as_ref().unchecked_ref(),
        1_000,
    );
    tick.forget();

    let playback = state.clone();
    let visibility = Closure::<dyn FnMut(web_sys::Event)>::new(move |event: web_sys::Event| {
        let Ok(mut app) = playback.try_borrow_mut() else {
            return;
        };
        let hidden = event.type_() == "pagehide" || crate::trail_mode::page_hidden();
        if app.backgrounded == hidden {
            return;
        }
        let now = now_ms();
        if !hidden && app.trail.adventure.is_some() {
            app.advance_background_walk(false);
        }
        app.backgrounded = hidden;
        let mobile = app.mobile.is_some();
        if hidden {
            app.keys.clear();
            let moving = app.trail.free.speed > 0.;
            if let Some(adventure) = app.trail.adventure.as_mut() {
                adventure.playback.background(mobile, moving);
                if moving && !adventure.playback.paused() {
                    adventure.background_walk.start(js_sys::Date::now());
                }
                app.save_adventure();
            } else {
                // A hidden page may not get another frame before it returns.
                app.suspend_exploration();
            }
        } else if mobile || app.trail.adventure.is_some() {
            app.last_time = now;
        }
    });
    let callback = visibility.as_ref().unchecked_ref();
    for event in ["pagehide", "pageshow"] {
        let _ = window.add_event_listener_with_callback(event, callback);
    }
    if let Some(document) = window.document() {
        for event in ["visibilitychange", "course-pip-change"] {
            let _ = document.add_event_listener_with_callback(event, callback);
        }
    }
    visibility.forget();

    // A key released while the tab is in the background never sends keyup.
    let keys = state.clone();
    let blur = Closure::wrap(Box::new(move |_event: web_sys::Event| {
        keys.borrow_mut().keys.clear();
    }) as Box<dyn FnMut(_)>);
    let _ = window.add_event_listener_with_callback("blur", blur.as_ref().unchecked_ref());
    blur.forget();

    if let Some(document) = window.document() {
        let lock_canvas = canvas.clone();
        let lock = Closure::wrap(Box::new(move |_event: web_sys::Event| {
            let locked = overlay::pointer_locked_to(&lock_canvas);
            if let Some(body) = web_sys::window()
                .and_then(|window| window.document())
                .and_then(|document| document.body())
            {
                let _ = body.set_attribute("data-pointer", if locked { "locked" } else { "free" });
            }
        }) as Box<dyn FnMut(_)>);
        let _ = document
            .add_event_listener_with_callback("pointerlockchange", lock.as_ref().unchecked_ref());
        lock.forget();
    }

    let pointer = state.clone();
    let down = Closure::wrap(Box::new(move |event: PointerEvent| {
        let button = event.button();
        // Middle button: no autoscroll on the canvas.
        if button == 1 {
            event.prevent_default();
            let mut app = pointer.borrow_mut();
            if app.mode == CameraMode::Trail && app.trail.sub.keyboard() && !app.nav.detached() {
                app.nav_select("free");
            } else if !app.nav.detached() {
                return;
            }
        }
        if !matches!(button, 0..=2) {
            return;
        }
        if button == 2 {
            event.prevent_default();
        }
        let mut app = pointer.borrow_mut();
        // US-16: on foot, dragging looks around without capturing the
        // pointer (a lock taken earlier still works until Escape).
        app.dragging = true;
        app.pointer_moved = false;
        app.press_max_px = 0.0;
        app.press_x = event.client_x() as f32;
        app.press_y = event.client_y() as f32;
        app.last_x = app.press_x;
        app.last_y = app.press_y;
        let (x, y) = (f64::from(app.press_x), f64::from(app.press_y));
        app.drag_begin(button, event.shift_key(), event.alt_key(), x, y);
        let _ = app.canvas.set_pointer_capture(event.pointer_id());
    }) as Box<dyn FnMut(_)>);
    let _ = canvas.add_event_listener_with_callback("pointerdown", down.as_ref().unchecked_ref());
    down.forget();

    let pointer = state.clone();
    let move_cb = Closure::wrap(Box::new(move |event: PointerEvent| {
        let mut app = pointer.borrow_mut();
        app_map::set_pointer(Some((event.client_x() as f32, event.client_y() as f32)));
        if overlay::pointer_locked_to(&app.canvas) {
            let dx = event.movement_x() as f32;
            let dy = event.movement_y() as f32;
            app.look(dx * LOOK_DEG_PER_PX, dy * LOOK_DEG_PER_PX);
            return;
        }
        if !app.dragging {
            // Only Découverte shows a terrain destination cursor.
            if app.mode == CameraMode::Trail {
                app.dest_cursor(event.client_x() as f32, event.client_y() as f32, false);
            }
            return;
        }
        let x = event.client_x() as f32;
        let y = event.client_y() as f32;
        let dx = x - app.last_x;
        let dy = y - app.last_y;
        app.last_x = x;
        app.last_y = y;
        let travel = (x - app.press_x).hypot(y - app.press_y);
        app.press_max_px = app.press_max_px.max(travel);
        if travel > 5.0 {
            app.pointer_moved = true;
            if app.mode == CameraMode::Trail {
                app.dest_cursor(x, y, true);
            }
        }
        let time_s = event.time_stamp() / 1000.0;
        app.drag_move(
            f64::from(x),
            f64::from(y),
            f64::from(dx),
            f64::from(dy),
            time_s,
        );
    }) as Box<dyn FnMut(_)>);
    let _ =
        canvas.add_event_listener_with_callback("pointermove", move_cb.as_ref().unchecked_ref());
    move_cb.forget();

    let leave = Closure::wrap(Box::new(move |_event: PointerEvent| {
        app_map::set_pointer(None);
    }) as Box<dyn FnMut(_)>);
    let _ = canvas.add_event_listener_with_callback("pointerleave", leave.as_ref().unchecked_ref());
    leave.forget();

    let pointer = state.clone();
    let up = Closure::wrap(Box::new(move |event: PointerEvent| {
        let mut app = pointer.borrow_mut();
        let moved = app.pointer_moved;
        let release_distance =
            (event.client_x() as f32 - app.press_x).hypot(event.client_y() as f32 - app.press_y);
        let press_max = app.press_max_px.max(release_distance);
        let stopped_inertia = std::mem::take(&mut app.map.press_inertia);
        let walking = app.mode == CameraMode::Ground;
        let pressed_on_canvas = app.dragging;
        if pressed_on_canvas {
            app.drag_end(
                f64::from(event.client_x()),
                f64::from(event.client_y()),
                event.time_stamp() / 1000.0,
            );
        }
        app.dragging = false;
        app.pointer_moved = false;
        // Clicks are left clicks that started on the canvas; a right click
        // only rotates (its menu is suppressed).
        if !pressed_on_canvas || event.button() != 0 {
            return;
        }
        // The three Trail modes share the same canvas click exclusions.
        if app.mode == CameraMode::Trail {
            if !overlay::pointer_on_mode_ui(&event)
                && !app_map::pointer_on_nav_ui(&event)
                && !overlay::pointer_on_label(&event)
                && !overlay::pointer_on_card(&event)
                && !overlay::pointer_on_search(&event)
                && !tracks::pointer_on_track_ui(&event)
                && !trails::pointer_on_trail_ui(&event)
                && !refuges::pointer_on_refuge_ui(&event)
                && !crate::trail_mode::pointer_on_trail_ui(&event)
                && !crate::sortie::pointer_on_ui(&event)
                && !app_destination::pointer_on_ui(&event)
            {
                let release = pyren3d_terrain::destination::click::Release {
                    button: event.button(),
                    moved_px: f64::from(press_max),
                    ctrl: event.ctrl_key(),
                    alt: event.alt_key(),
                    meta: event.meta_key(),
                    other_buttons: event.buttons() != 0,
                    stopped_inertia,
                    hud_hidden: app.trail_realiste_active() && app.trail_realiste_hidden(),
                };
                let (x, y) = (event.client_x() as f32, event.client_y() as f32);
                if app.trail_realiste_active() {
                    app.course_click(release);
                } else if app.trail.sub == pyren3d_terrain::trail_mode::keys::SubMode::Replay {
                    if !moved {
                        app.trail_click(x, y);
                    }
                } else {
                    use pyren3d_terrain::destination::click::{classify, Gesture};
                    let params = pyren3d_terrain::physio::params::Params::v1();
                    if classify(&params.destination, &release) == Gesture::Click {
                        app.trail_click(x, y);
                    }
                }
            }
            app.dest_cursor(event.client_x() as f32, event.client_y() as f32, false);
            return;
        }
        // On foot a click on the terrain does not close the card (it used to
        // capture the pointer; dragging now looks around). Escape still does.
        if !moved
            && !walking
            && !overlay::pointer_on_mode_ui(&event)
            && !app_map::pointer_on_nav_ui(&event)
            && !overlay::pointer_on_label(&event)
            && !overlay::pointer_on_card(&event)
            && !overlay::pointer_on_search(&event)
            && !tracks::pointer_on_track_ui(&event)
            && !trails::pointer_on_trail_ui(&event)
            && !refuges::pointer_on_refuge_ui(&event)
        {
            // Summit labels are DOM and were handled above;
            // then a track within 8 px, then a trail (US-19); otherwise the
            // click closes the cards.
            let (x, y) = (event.client_x() as f32, event.client_y() as f32);
            match app.pick_track(x, y) {
                Some(id) => tracks::push(TrackAction::Select(id)),
                None => match app.pick_trail(x, y) {
                    Some(index) => app.open_trail(Some(index)),
                    None => {
                        overlay::request_select(None);
                        if app.track_is_open() {
                            tracks::push(TrackAction::CloseCard);
                        }
                        trails::push(TrailAction::CloseCard);
                        refuges::push(RefugeAction::CloseCard);
                    }
                },
            }
        }
        drop(app);
    }) as Box<dyn FnMut(_)>);
    // Pointer capture keeps the release on the canvas, even when the canvas
    // moves to Picture in Picture and events no longer bubble to this window.
    let _ = canvas.add_event_listener_with_callback("pointerup", up.as_ref().unchecked_ref());
    up.forget();

    let wheel_state = state.clone();
    let wheel = Closure::wrap(Box::new(move |event: WheelEvent| {
        // Also ctrl + wheel (a trackpad pinch): the page must not zoom.
        event.prevent_default();
        wheel_state.borrow_mut().wheel_event(&event);
    }) as Box<dyn FnMut(_)>);
    let options = web_sys::AddEventListenerOptions::new();
    options.set_passive(false);
    let _ = canvas.add_event_listener_with_callback_and_add_event_listener_options(
        "wheel",
        wheel.as_ref().unchecked_ref(),
        &options,
    );
    wheel.forget();

    // Right-drag rotates: no context menu on the canvas.
    let menu = Closure::wrap(Box::new(move |event: web_sys::Event| {
        event.prevent_default();
    }) as Box<dyn FnMut(_)>);
    let _ = canvas.add_event_listener_with_callback("contextmenu", menu.as_ref().unchecked_ref());
    let _ = canvas.add_event_listener_with_callback("auxclick", menu.as_ref().unchecked_ref());
    menu.forget();

    let dbl_state = state.clone();
    let dbl = Closure::wrap(Box::new(move |event: web_sys::MouseEvent| {
        if event.button() != 0 {
            return;
        }
        event.prevent_default();
        dbl_state
            .borrow_mut()
            .double_click(f64::from(event.client_x()), f64::from(event.client_y()));
    }) as Box<dyn FnMut(_)>);
    let _ = canvas.add_event_listener_with_callback("dblclick", dbl.as_ref().unchecked_ref());
    dbl.forget();
}

// One world per document. A device can be lost before the world is wired,
// between frames, or while the animation loop is suspended in the background.
thread_local! {
    static DEVICE_FAILED: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
    static WORLD: RefCell<std::rc::Weak<RefCell<App>>> = const { RefCell::new(std::rc::Weak::new()) };
}

pub(crate) fn device_failed(reason: &str) {
    if DEVICE_FAILED.replace(true) {
        return;
    }
    web_sys::console::warn_1(&format!("Passage en carte 2D · {reason}").into());
    // Also cover a synchronous surface validation error inside App::frame.
    wasm_bindgen_futures::spawn_local(async {
        if let Some(state) = WORLD.with(|world| world.borrow().upgrade()) {
            state.borrow_mut().use_map();
        }
        if let Some(window) = web_sys::window() {
            if let Some(root) = window.document().and_then(|d| d.document_element()) {
                let _ = root.set_attribute("data-render-mode", "2d");
            }
            if let Ok(event) = web_sys::Event::new("pyren3d-render-mode") {
                let _ = window.dispatch_event(&event);
            }
        }
    });
}

impl App {
    fn use_map(&mut self) {
        self.gpu = None;
        self.meshes.clear();
        self.race = None;
        let _ = self.canvas.set_attribute("data-backend", "2d");
    }

    fn frame(&mut self, time_ms: f64) {
        if self.backgrounded && self.trail.adventure.is_some() {
            return;
        }
        let saver = self.canvas.has_attribute("data-battery-saver");
        if (self.mobile.is_some() && self.backgrounded)
            || ((self.mobile.is_some() || saver) && !mobile_frame_due(time_ms))
        {
            return;
        }
        let frame_ms = time_ms - self.last_time;
        let dt = (frame_ms / 1000.0).clamp(0.0, 0.1) as f32;
        self.last_time = time_ms;
        if let Some(gpu) = &mut self.gpu {
            gpu.time_s = ((time_ms / 1000.0) % 3600.0) as f32;
        }
        self.relief_frame_start(frame_ms);
        let initial_camera = self.camera;
        let unchanged = self.last_camera.replace(initial_camera) == Some(initial_camera);
        self.resize_if_needed(frame_ms, !saver && unchanged);
        self.receive_areas();
        if self.presented && self.broadcast_frame(dt, frame_ms) {
            self.set_immersive(false);
            // A solo replay borrows the broadcast camera. Keep the report
            // responsive without advancing the simulation behind it.
            if crate::sortie::bilan_open() {
                self.trail_actions();
                self.sortie_actions();
                self.sortie_paint();
            }
            return;
        }
        // US-32: during a run, leaving asks first (after the bilan).
        if let Some(command) = self.pending_mode.take() {
            let view = if self.nav.overview() {
                CameraMode::Flight
            } else {
                self.mode
            };
            self.request_view(apply_mode_command(view, command));
        }
        if let Some(mode) = overlay::take_mode_request() {
            self.request_view(mode);
        }
        // US-28: the Sac's changes reach the run before anything ticks it.
        self.sac_follow_changes();
        self.trail_actions();
        self.sortie_actions();
        self.sac_actions();
        if let Some(marker) = overlay::MARKER_HIT.take() {
            if self.contemplative_active() && self.nav.overview() {
                self.teleport_to_marker(marker);
            } else {
                match marker {
                    overlay::Marker::Peak(id) => overlay::request_select(Some(id)),
                    overlay::Marker::Refuge(id) => refuges::push(refuges::RefugeAction::Select(id)),
                }
            }
        }
        if let Some(id) = overlay::take_fly()
            .filter(|_| !self.trail_realiste_active() && self.trail.adventure.is_none())
        {
            if !self.sortie_guard() {
                self.start_summit_flight(id);
            }
        }
        if let Some(to) = self.nav.destination.take() {
            self.camera = to;
        }
        if !self.contemplative_active() {
            self.dawn = None;
            if self.trail.adventure.is_none() {
                self.seat = None;
            }
            self.personal_camp = None;
            self.dawn_offset_ms = None;
        } else if self.discover.open {
            self.seat = None;
        }
        self.nav_frame();
        self.mp_flight_frame();
        self.advance_summit_flight(dt);
        let changing_mode = self
            .flight
            .is_some_and(|flight| flight.kind == FlightKind::Mode);
        if !changing_mode {
            match self.mode {
                CameraMode::Map => self.map_frame(dt),
                CameraMode::Flight => {
                    self.glide(dt.into());
                    self.fly(dt);
                }
                CameraMode::Ground => self.walk(dt),
                // US-37: « Choisir sur la carte » uses the US-16 gestures.
                CameraMode::Trail
                    if (self.nav.detached() || self.dest_choosing()) && self.flight.is_none() =>
                {
                    self.map_frame(dt)
                }
                CameraMode::Trail => {}
            }
        }
        let previous = self.trail.feet;
        if self.dawn.is_some() {
            self.dawn_frame(frame_ms / 1000.);
        }
        self.handling = None;
        self.trail_frame(dt, changing_mode);
        // A group keeps the normal simulation and network clock running.
        // Its local film replaces only the final visual pose.
        if self.group_studio() {
            self.cinema_frame(dt, changing_mode);
        }
        relief::flight_style(if self.trail.school.is_some() {
            relief::FlightStyle::School {
                mobile: self.mobile.is_some(),
            }
        } else if self.paraglider_pose().is_some() {
            relief::FlightStyle::Adventure
        } else {
            relief::FlightStyle::Off
        });
        if self
            .trail
            .adventure
            .as_ref()
            .is_some_and(|a| a.studio.active())
        {
            self.draw_scene(frame_ms, dt);
            // Snapshot this presented canvas before the browser discards
            // the WebGPU drawing buffer. The callback never re-enters wasm.
            if self.canvas.has_attribute("data-studio-capture") {
                self.canvas.remove_attribute("data-studio-capture").ok();
                if let Ok(event) = web_sys::Event::new("herisson-photo") {
                    let _ = self.canvas.dispatch_event(&event);
                }
            }
            return;
        }
        if self.mode == CameraMode::Trail {
            if self.nav.following && self.nav.overview() {
                let [x, y, z] = self.trail.feet;
                self.camera.position += Vec3::new(
                    (x - previous[0]) as f32,
                    (y - previous[1]) as f32,
                    (z - previous[2]) as f32,
                );
            }
            if self.mobile.is_none()
                && self.nav.overview()
                && self.nav.following
                && !self.nav.manual_zoom
                && self.trail.adventure.is_some()
            {
                self.frame_adventure_map();
            }
            if self.mobile.is_some() && self.nav.overview() {
                let [x, _, z] = self.trail.feet;
                self.camera = self.mobile_camera(x as f32, z as f32);
            }
            self.blend_view(dt);
        }
        self.descend_to_runner(dt);
        self.solo_finish_camera();
        if self.gpu.is_none() {
            self.draw_scene(frame_ms, dt);
            return;
        }
        if let Some((shelter, _)) = self.tent_view() {
            let previous = self.camera;
            let (mut position, heading_deg, _, _) = shelter.interior();
            let floor = self.trail_ground_at(position.x.into(), position.z.into()) as f32;
            position.y = position.y.max(floor + 0.40);
            self.camera = Camera {
                position,
                heading_deg,
                pitch_deg: 7.,
                fov_y_deg: 56.,
            };
            if let Some(gpu) = &mut self.gpu {
                gpu.runner.visible = false;
                gpu.runner.shadow_on = false;
            }
            self.draw_scene(frame_ms, dt);
            self.camera = previous;
            return;
        }
        // Borrow the Parenthèses renderer only after simulation and navigation.
        // A dream must never drive dawn_frame, which moves the actual walker.
        if let Some(dream) = self
            .trail
            .adventure
            .as_mut()
            .and_then(|a| a.take_camp_dream())
        {
            let camp = self.camera;
            self.dawn = Some(dream);
            self.draw_scene(frame_ms, dt);
            self.camera = camp;
            let dream = self.dawn.take();
            if let Some(a) = self.trail.adventure.as_mut() {
                a.dream = dream;
            }
        } else if let Some(shot) = self.walking_shot(dt) {
            let previous = self.camera;
            self.camera = shot;
            self.draw_scene(frame_ms, dt);
            self.camera = previous;
        } else if let Some((mut focus, heading, range, lift, pitch)) =
            self.interaction_detail().or_else(|| {
                let a = self.trail.adventure.as_ref()?;
                let aspect = self.gpu_aspect();
                use crate::bivouac::Evening;
                let (focus, heading, range) = match a.evening {
                    Some(Evening::Dinner(s)) => return Some(s.shot(aspect)),
                    Some(Evening::Bedtime(s)) => return Some(s.shot(aspect)),
                    Some(Evening::Pitch(s)) => s.shot(aspect),
                    None => {
                        let feet = Vec3::from_array(self.trail.feet.map(|p| p as f32));
                        a.departure?.shot(feet, aspect)
                    }
                };
                Some((focus, heading, range, range * 0.23, -2.))
            })
        {
            let previous = self.camera;
            // follow_camera needs its aim above the ground clearance.
            let floor = self.trail_ground_at(focus.x.into(), focus.z.into()) as f32;
            focus.y = focus.y.max(floor + 0.72);
            self.camera = self.follow_camera(focus, heading, range, lift, pitch, 49.);
            self.draw_scene(frame_ms, dt);
            self.camera = previous;
        } else if let Some(wake) = self.trail.adventure.as_ref().and_then(|a| a.wake) {
            let previous = self.camera;
            let feet = Vec3::from_array(self.trail.feet.map(|p| p as f32));
            let camp = self.fauna.shelter.map_or(feet, |s| s.base.lerp(feet, 0.37));
            let t = if app_map::reduced_motion() {
                0.5
            } else {
                wake.progress() as f32
            };
            // Frame both the standing walker and the outer guy lines in portrait.
            let range = 6.5_f32.max(6.1 / self.gpu_aspect().max(0.32));
            self.camera = if let Some(shelter) = self.fauna.shelter.filter(|_| {
                self.trail
                    .adventure
                    .as_ref()
                    .is_some_and(|a| a.pack.coffee_progress().is_some())
            }) {
                let (focus, heading) = shelter.breakfast_view();
                let distance = 0.93_f32.max(0.84 / self.gpu_aspect().max(0.32));
                let mut eye = focus - crate::project::camera_forward(heading, 0.) * distance;
                let floor = self.trail_ground_at(eye.x.into(), eye.z.into()) as f32;
                eye.y = (focus.y + distance * 0.37).max(floor + 0.48);
                Camera {
                    position: eye,
                    heading_deg: heading,
                    pitch_deg: (focus.y - eye.y).atan2(distance).to_degrees(),
                    fov_y_deg: 48.,
                }
            } else if let Some(exit) = self.tent_exit() {
                let (focus, heading, distance, lift, pitch) = exit.shot(self.gpu_aspect());
                // Keep the lens above the grass without raising the point of
                // interest. The zipper is below normal follow-camera clearance.
                let mut eye = focus - crate::project::camera_forward(heading, 0.) * distance;
                let floor = self.trail_ground_at(eye.x.into(), eye.z.into()) as f32;
                eye.y = (focus.y + lift).max(floor + 0.56);
                Camera {
                    position: eye,
                    heading_deg: heading,
                    pitch_deg: (focus.y - eye.y).atan2(distance).to_degrees() + pitch,
                    fov_y_deg: 51.,
                }
            } else {
                self.follow_camera(
                    camp + Vec3::Y * 0.75,
                    wake.heading - 3. + 4. * t,
                    range + t,
                    range * (0.14 + 0.06 * t),
                    11. + t * 4. + wake.elevation * 0.20,
                    58.,
                )
            };
            self.draw_scene(frame_ms, dt);
            self.camera = previous;
        } else {
            // Keep simulation, input and adaptive quality on the active clock.
            let stationary = saver
                && self.race.is_none()
                && self.dawn.is_none()
                && unchanged
                && initial_camera == self.camera
                && self.trail.feet == previous
                && self.trail.free.speed == 0.;
            if let Some(elapsed) = self.idle_render.advance(frame_ms, stationary) {
                self.draw_scene(frame_ms, (elapsed / 1000.).clamp(0., 0.1) as f32);
            }
        }
    }

    fn tent_exit(&self) -> Option<crate::bivouac::Emergence> {
        let wake = self.trail.adventure.as_ref()?.wake?;
        if app_map::reduced_motion() {
            return None;
        }
        crate::bivouac::Emergence::new(self.fauna.shelter?, wake)
    }

    fn tent_view(&self) -> Option<(crate::bivouac::Shelter, f64)> {
        let time = self.trail.adventure.as_ref()?.tent_seconds()?;
        Some((self.fauna.shelter?, time))
    }

    fn draw_scene(&mut self, frame_ms: f64, dt: f32) {
        self.dawn_camera();
        if self.mode == CameraMode::Ground {
            self.update_ground_hud();
        }
        let aspect = self.gpu_aspect();
        let ground = self.ground_at(self.camera.position.x, self.camera.position.z);
        // Keep landscape materials at altitude in Adventure and night stories.
        let aerial = self.nav.overview() && self.trail.adventure.is_some();
        let paragliding = !aerial && self.paraglider_pose().is_some();
        if let Some(gpu) = &mut self.gpu {
            gpu.atlas = if aerial
                || paragliding
                || self.dawn.as_ref().is_some_and(|d| {
                    matches!(
                        d.story,
                        crate::parenthese::Story::Firefly | crate::parenthese::Story::Tale(_)
                    )
                }) {
                0.
            } else {
                ((self.camera.position.y - ground - 40.) / 600.).clamp(0., 1.)
            };
        }
        // Keep nearby airborne subjects in front of the near plane even
        // when the valley floor is hundreds of metres below the camera.
        let (view_proj, inv_view_proj) = if self.body_camera() {
            self.camera.matrices_near(aspect, 0.055)
        } else if paragliding && self.trail.eye_pitch.is_some() {
            // The risers pass either side of the pilot's face. A 40 cm
            // near plane would cut the lines off when looking straight up.
            self.camera.matrices_near(aspect, 0.075)
        } else if paragliding
            || self.dawn.as_ref().is_some_and(|d| {
                d.christmas.is_some()
                    || d.story == crate::parenthese::Story::Tale(crate::parenthese::Tale::Bird)
            })
        {
            self.camera.matrices_near(aspect, 0.4)
        } else {
            self.camera.matrices(aspect, ground)
        };
        // The simulation samples the triangles of the selected tiles, even
        // when there is no 3D pass. An empty selection changes the elevation.
        let selected = self.select_for_draw();
        self.trail_note_drawn(&selected);
        if let Some(id) = overlay::take_selection() {
            if id.is_some() {
                // A summit card replaces the track and trail cards.
                self.open_track(None);
                self.open_trail(None);
                self.open_refuge(None);
            }
            self.label_layout.select(id);
            overlay::publish(&self.peaks, id);
            overlay::sync_card(&self.peaks, id);
        }
        if !self.tile_changes.is_empty() {
            self.label_view = None;
        }
        self.redrape_frame();
        let solo = adventure_only();
        if !solo {
            self.tracks_frame();
            self.account_frame();
            self.profil_frame();
        }
        let hidden = self.discover.planning || self.canvas.has_attribute("data-home");
        self.track_state.view_proj = view_proj;
        let immersive = (paragliding || self.trail.school.is_some() || crate::relief::immersive())
            && self.gpu.is_some()
            && self.mode != CameraMode::Map
            && !self.nav.overview()
            && !self.trail_realiste_active()
            && self.race.is_none()
            && self.dawn.is_none()
            && !self.discover.open
            && !self.dest_choosing()
            && !hidden;
        self.set_immersive(immersive);
        if hidden || immersive {
            self.label_view = None;
        } else {
            self.place_labels(view_proj, overlay::hover());
            self.place_track_markers(view_proj);
        }
        overlay::sync_search_eye(
            self.camera.position.x,
            self.camera.position.z,
            &self.layout.projection,
        );
        self.trails_frame(view_proj);
        self.refuges_frame(view_proj);
        self.water_frame(view_proj);
        self.ravit_frame(view_proj);
        if !solo {
            self.multiplayer_frame(view_proj);
        } else if self.trail.adventure.is_some() {
            self.mp_bodies(f64::from(dt) * 1000., now_ms());
        }
        if let Some(d) = self
            .dawn
            .as_ref()
            .filter(|d| d.story == crate::parenthese::Story::Storm)
        {
            self.ascent_team(d.team());
        }
        self.discover_frame(view_proj);
        let ring = self.selection_ring();
        self.ortho_frame(&selected, view_proj);
        self.lighting_frame(frame_ms);
        self.weather_frame();
        self.gear_frame();
        if !solo {
            self.sac_frame();
        }
        self.dest_frame(view_proj);
        self.sortie_paint();
        self.ux_frame();
        if self.gpu.is_none() {
            self.world_ready();
            return;
        }
        // The full-screen planner still needs the terrain data, profile
        // and weather. Skip the hidden 3D draw once the world is ready.
        if self.presented && hidden {
            return;
        }
        let overview = self.nav.overview() || self.mode == CameraMode::Map;
        let free_camera =
            matches!(self.mode, CameraMode::Flight | CameraMode::Ground) && self.race.is_none();
        let show_lakes = overview || self.walking_landscape() || free_camera;
        let Some(gpu) = &mut self.gpu else { return };
        gpu.overview = overview;
        gpu.contemplation = self.mode == CameraMode::Ground && self.race.is_none();
        gpu.landscape_lakes = show_lakes && (!overview || aerial);
        if crate::ortho::illustrated() || show_lakes {
            if let Some(areas) = self.trail_state.areas.as_deref() {
                gpu.ensure_land_cover(&self.layout, areas);
                if show_lakes {
                    gpu.ensure_map_lakes(&self.layout, areas);
                }
            }
        }
        let restore_sky = self.apply_studio_light();
        self.flow_frame();
        let studio_feet = self
            .trail
            .adventure
            .as_ref()
            .and_then(|a| a.studio.displayed_feet());
        let runner = (self.mode == CameraMode::Trail).then(|| {
            if let Some(at) = studio_feet {
                return at + Vec3::Y;
            }
            let [x, y, z] = self.trail_feet();
            Vec3::new(x as f32, y as f32 + 1., z as f32)
        });
        self.buildings_frame(view_proj, runner);
        if !crate::ortho::illustrated() && self.camera.position.y - ground < 65. {
            self.trail_snap_index();
        }
        if self.mobile.is_none()
            && self.mode != CameraMode::Map
            && self.camera.position.y - ground < 45.
        {
            crate::relief::adapt_distance(frame_ms);
        }
        // On foot, paint all local ways even when an itinerary is selected.
        let exploring = self.mode == CameraMode::Trail
            && !self.nav.overview()
            && self.trail.sub == pyren3d_terrain::trail_mode::keys::SubMode::FreeRun
            && !self.discover.open
            && !self.dest_choosing();
        let trail_view = crate::illustration::TrailView::select(self.dawn.is_some(), exploring);
        // Omit both the cartographic lines and the painted tread while
        // framing the ridge. Keep the network available to GPS and snapping.
        let ridge_view = exploring
            && self
                .trail
                .adventure
                .as_ref()
                .is_some_and(|a| a.ridge.is_some())
            && self.canvas.has_attribute("data-panorama");
        let illustrated = crate::ortho::illustrated();
        let local_paths = trail_view != crate::illustration::TrailView::Map;
        let free_paths = !illustrated && free_camera && self.camera.position.y - ground < 65.;
        let on_trail = self.mode == CameraMode::Trail
            && self.trail.sub.keyboard()
            && !self.dest_active()
            && !self.dest_choosing();
        let network = free_paths
            || (on_trail
                && !ridge_view
                && trail_view.ground(self.trail_state.toggle.visible)
                && (local_paths || self.discover.guide.len() < 2));
        let sculpt =
            network && !illustrated && self.mobile.is_none() && self.trail_state.areas.is_some();
        self.update_lidar(&selected, ground, sculpt);
        self.update_nearby(&selected, ground, sculpt);
        self.vegetation_frame(&selected, view_proj, frame_ms, dt);
        self.fauna_frame(view_proj, dt);
        // The illustrated terrain paints its own contact shadow. Follow
        // the rendered body during sleep and the walk from the tent.
        let [east, _, north] = if let Some(at) = studio_feet {
            at.as_dvec3().to_array()
        } else if let Some(shot) = self.trail.adventure.as_ref().and_then(|a| a.evening) {
            shot.actor().0.as_dvec3().to_array()
        } else if let Some(shot) = self.trail.adventure.as_ref().and_then(|a| a.departure) {
            shot.actor(Vec3::from_array(self.trail.feet.map(|p| p as f32)))
                .0
                .as_dvec3()
                .to_array()
        } else {
            self.fauna
                .shelter
                .filter(|s| self.mode == CameraMode::Trail && s.sleeping)
                .map_or(self.trail.feet, |s| s.base.as_dvec3().to_array())
        };
        let Some(gpu) = &mut self.gpu else { return };
        gpu.trails.view = if ridge_view {
            crate::illustration::TrailView::Story
        } else if immersive {
            crate::illustration::TrailView::Immersive
        } else {
            trail_view
        };
        let path = if network {
            crate::illustration::GroundPath::select(
                &[],
                self.trail.snap_index.as_ref().map(|(_, idx)| idx),
            )
        } else if ridge_view {
            // Keep the illustrated contact shadow on the actual terrain.
            // A projected silhouette can float above the lip of a steep pass.
            illustrated.then_some(crate::illustration::GroundPath::Unmarked)
        } else if on_trail && !local_paths {
            crate::illustration::GroundPath::select(&self.discover.guide, None)
        } else {
            None
        };
        // The illustrated ground shader already paints the runner's shadow.
        let Some(gpu) = &mut self.gpu else { return };
        gpu.runner.shadow_on &= !illustrated || path.is_none();
        if self.seat.is_some()
            || self.dawn.as_ref().is_some_and(|d| {
                use crate::parenthese::{dream, Story};
                match d.story {
                    Story::Dream => !(dream::RISE..dream::TAKEOFF).contains(&d.seconds()),
                    Story::Crossing | Story::Storm => false,
                    Story::Firefly => true,
                    Story::Tale(k) => k != crate::parenthese::Tale::Eclipse,
                    _ => d.time >= crate::parenthese::ARRIVAL + 8.,
                }
            })
        {
            gpu.runner.visible = false;
            gpu.runner.shadow_on = false;
        }
        gpu.dawn_lamp = self.dawn.as_ref().is_some_and(|d| {
            if d.story == crate::parenthese::Story::Dream {
                (crate::parenthese::dream::RISE..crate::parenthese::dream::TAKEOFF)
                    .contains(&d.seconds())
            } else {
                !matches!(
                    d.story,
                    crate::parenthese::Story::Firefly | crate::parenthese::Story::Tale(_)
                ) && !d.in_firefly_meadow()
            }
        });
        gpu.ground_mask(
            path,
            if self.mode == CameraMode::Trail || free_camera {
                self.trail_state.areas.as_deref()
            } else {
                None
            },
            if free_camera {
                [self.camera.position.x.into(), self.camera.position.z.into()]
            } else {
                [east, north]
            },
            self.trail.heading,
            !free_camera && self.trail.sub.keyboard() && self.trail.free.swimming,
            self.trail.speed,
        );

        let meshes: Vec<(TileId, &GpuMesh)> = selected
            .iter()
            .filter_map(|id| {
                self.relief
                    .nearby_mesh(id)
                    .or_else(|| self.meshes.get(id))
                    .map(|mesh| (*id, mesh))
            })
            .collect();
        let exploration = self
            .trail
            .adventure
            .as_ref()
            .filter(|_| self.nav.overview());
        if let Some(a) = exploration {
            if let Some(doc) = web_sys::window().and_then(|w| w.document()) {
                let from = [self.trail.free.x, self.trail.free.y];
                let width = self.canvas.client_width() as f32;
                let height = self.canvas.client_height() as f32;
                use crate::adventure_labels::{self, Tier};
                self.nav.layers.draw(view_proj, width, height);
                let exploring = !self.nav.layers.is_empty();
                let mut targets: Vec<_> = a
                    .people
                    .map_pins()
                    .map(|(id, point)| (Tier::Active, id, point))
                    .collect();
                for site in &a.atlas.sites {
                    let tier = Tier::site(site, a.journey.objective());
                    if tier == Tier::Landmark
                        || a.journey.visited(&site.id)
                        || (exploring && a.visible(&site.id))
                    {
                        targets.push((tier, format!("av-visit-{}", site.id), site.target(from)));
                    }
                }
                if exploring {
                    for (xy, source) in self.water.local.iter().zip(&self.water.points) {
                        let id = format!("eau:{}", source.id);
                        if a.book.known.contains(&id) {
                            targets.push((Tier::Detail, format!("av-visit-{id}"), *xy));
                        }
                    }
                }
                use pyren3d_terrain::aventure::Journey;
                targets.push((
                    Tier::Detail,
                    "av-visit-sacs".to_owned(),
                    Journey::SACS_START,
                ));
                targets.extend(Journey::rock_pins().map(|(id, point)| (Tier::Detail, id, point)));
                let scale = self.map_metres_per_pixel().unwrap_or(f64::INFINITY);
                adventure_labels::draw(&doc, [width, height], scale, targets, |point| {
                    let [x, y] = point.map(|v| v as f32);
                    let world = Vec3::new(x, self.ground_at(x, y) + 2., y);
                    project_css(view_proj, world, width, height)
                });
            }
        }
        let Some(gpu) = &mut self.gpu else { return };
        gpu.exploration(
            exploration.map(|a| (&a.atlas, &a.book, [self.trail.free.x, self.trail.free.y])),
        );
        let rendered = gpu.render(
            view_proj,
            inv_view_proj,
            self.camera.position,
            &meshes,
            ring,
            self.render_ratio as f32,
        );
        if let Some(restore) = restore_sky {
            restore(gpu);
        }
        if rendered && self.trail.adventure.is_some() {
            if let Some(count) = ADVENTURE_FRAMES.get() {
                ADVENTURE_FRAMES.set(Some(count + 1));
            }
        }
        if rendered {
            self.world_ready();
        }
    }

    fn world_ready(&mut self) {
        if !self.presented {
            self.presented = true;
            if let Some(window) = web_sys::window() {
                let _ = js_sys::Reflect::set(&window, &"__pyren3dReady".into(), &JsValue::TRUE);
                // The home screen can now enter the valley. Dispatch after the
                // frame releases its mutable borrow of the game.
                let ready_window = window.clone();
                wasm_bindgen_futures::spawn_local(async move {
                    if let Ok(event) = web_sys::Event::new("pyren3d-world-ready") {
                        let _ = ready_window.dispatch_event(&event);
                    }
                });
                // Optional swim start at the Boums du Port, facing the refuge.
                if window.location().hash().as_deref() == Ok("#nage")
                    && self.mode == CameraMode::Flight
                    && !self.discover.planning
                {
                    let (x, z) = self.layout.projection.to_local(0.6385, 42.69744);
                    self.trail.enter_at = Some((x, z, 48.));
                    self.switch_mode(CameraMode::Trail);
                }
            }
        }
    }

    /// Follow the live chase pose as finer tiles arrive and the runner moves.
    fn start_descent(&mut self) {
        self.flight = None;
        self.discover.descent = (!app_map::reduced_motion()).then_some(0.0);
    }

    fn descend_to_runner(&mut self, dt: f32) {
        let Some(t) = self.discover.descent else {
            return;
        };
        if self.mode != CameraMode::Trail || self.dest_choosing() {
            self.discover.descent = None;
            return;
        }
        // Exponential zoom spends most of the transition near the ground.
        let (lift, pitch) = crate::illustration::descent(t, self.camera.pitch_deg);
        self.camera.position.y += lift;
        self.camera.pitch_deg = pitch;
        self.discover.descent = (t < 1.).then_some((t + dt / 2.5).min(1.));
    }

    fn resize_if_needed(&mut self, frame_ms: f64, stationary: bool) {
        let native = web_sys::window().map_or(1., |w| w.device_pixel_ratio());
        let css_width = f64::from(self.canvas.client_width());
        let css_height = f64::from(self.canvas.client_height());
        let area = css_width * css_height;
        let ceiling = self.relief.quality.render_ratio(native, self.relief.level);
        self.render_ratio = if self.mobile.is_some() {
            self.mobile_frames.update(
                frame_ms,
                stationary && self.race.is_none(),
                self.relief.quality,
                self.relief.level,
                native,
                area,
            )
        } else if let Some((_, frames)) = &self.relief.story {
            ceiling.min(frames.ratio(native, area))
        } else if crate::relief::diorama() {
            self.relief.quality.diorama_ratio(ceiling, area)
        } else {
            ceiling
        };
        let width = ((css_width * self.render_ratio).round() as u32).max(1);
        let height = ((css_height * self.render_ratio).round() as u32).max(1);
        if self.canvas.width() != width {
            self.canvas.set_width(width);
        }
        if self.canvas.height() != height {
            self.canvas.set_height(height);
        }
        let filter = self.relief.level > 0
            && self.render_ratio >= 1.
            && u64::from(width) * u64::from(height) <= 4_200_000;
        if let Some(gpu) = &mut self.gpu {
            gpu.resize(width, height, filter);
        }
    }

    fn gpu_aspect(&self) -> f32 {
        self.canvas.width() as f32 / self.canvas.height().max(1) as f32
    }

    fn start_summit_flight(&mut self, id: u64) {
        let Some(index) = self.peaks.iter().position(|peak| peak.id == id) else {
            return;
        };
        let peak = &self.peaks[index];
        let anchor = self
            .anchors
            .get(index)
            .copied()
            .unwrap_or(self.elevation_min);
        let (east, north) = self.layout.projection.to_local(peak.lon, peak.lat);
        self.fly_to_point(Vec3::new(east as f32, anchor, north as f32));
    }

    /// Animated flight to the viewpoint of a summit or a refuge (US-20),
    /// interrupted by any flight input.
    fn fly_to_point(&mut self, summit: Vec3) {
        self.leave_ground();
        self.fly_to_view(viewpoint_for(summit), None);
    }

    fn fly_to_view(&mut self, to: Camera, refuge: Option<usize>) {
        let distance = self.camera.position.distance(to.position);
        self.map.compass_stop();
        self.flight = Some(SummitFlight {
            from: self.camera,
            to,
            clock: GotoFlight::new(f64::from((distance / 1_200.0).clamp(1.15, 3.4))),
            kind: FlightKind::Search { refuge },
            focus: None,
        });
        set_fly_state("going");
    }

    fn advance_summit_flight(&mut self, dt: f32) {
        if self.flight.is_none() {
            return;
        }
        if self.flight_interrupted() {
            self.flight = None;
            set_fly_state("idle");
            return;
        }
        let (from, to, eased, done, kind, focus) = {
            let flight = self.flight.as_mut().expect("flight");
            let t = flight.clock.advance(f64::from(dt));
            (
                flight.from,
                flight.to,
                ease_in_out(t) as f32,
                flight.clock.done(),
                flight.kind,
                flight.focus,
            )
        };
        let to = match kind {
            FlightKind::Search {
                refuge: Some(index),
            } => self.refuge_view(index),
            _ => to,
        };
        self.camera.position = from.position.lerp(to.position, eased);
        self.camera.heading_deg = lerp_deg(from.heading_deg, to.heading_deg, eased);
        self.camera.pitch_deg = from.pitch_deg + (to.pitch_deg - from.pitch_deg) * eased;
        self.camera.fov_y_deg = from.fov_y_deg + (to.fov_y_deg - from.fov_y_deg) * eased;
        if done {
            self.camera = to;
            self.flight = None;
        }
        match kind {
            FlightKind::Search { .. } if done => set_fly_state("done"),
            FlightKind::Search { .. } | FlightKind::Goto => {}
            FlightKind::Mode => {}
        }
        match kind {
            // In Map mode every animated step keeps the eye above the ground
            // and, for a double-click, in sight of the point over the ridges.
            _ if self.mode == CameraMode::Map => self.constrain_map_step(focus, true),
            // Double-click in flight: same 5 m clearance and ridge check.
            FlightKind::Goto => self.constrain_map_step(focus, false),
            FlightKind::Search { .. } => {}
            FlightKind::Mode => {
                // The straight line may graze a slope: never below the eye.
                let floor =
                    self.walk_ground(self.camera.position.x, self.camera.position.z) + EYE_HEIGHT_M;
                self.camera.position.y = self.camera.position.y.max(floor);
            }
        }
    }

    fn flight_interrupted(&self) -> bool {
        let summit = self.flight.is_some_and(|flight| {
            matches!(flight.kind, FlightKind::Search { .. } | FlightKind::Goto)
        });
        summit
            && (self.dragging
                || self.wheel.abs() > 0.0
                || self.keys.iter().any(|code| is_flight_key(code)))
    }

    /// Yaw and pitch from a mouse delta, in degrees. Pitch limits depend on
    /// the mode: flight keeps its −85…80°, on foot ±85°.
    fn look(&mut self, yaw_deg: f32, pitch_deg: f32) {
        // A captured pointer steers like a left drag in manual Trail.
        if self.mode == CameraMode::Trail {
            self.trail_look(yaw_deg, pitch_deg);
            return;
        }
        // Mouse right turns right: clockwise seen from above, heading grows.
        // With the left-handed camera this turns toward screen right.
        self.camera.heading_deg += yaw_deg;
        let pitch = self.camera.pitch_deg - pitch_deg;
        self.camera.pitch_deg = match self.mode {
            CameraMode::Map => pyren3d_terrain::clamp_map_pitch(f64::from(pitch)) as f32,
            CameraMode::Flight => pitch.clamp(-85.0, 80.0),
            CameraMode::Ground => clamp_ground_pitch(pitch),
            CameraMode::Trail => pitch,
        };
    }

    /// Records the mode and mirrors it into the page.
    fn set_mode(&mut self, mode: CameraMode) {
        if self.mode == CameraMode::Trail && mode != CameraMode::Trail {
            self.mode = mode;
            self.trail_left();
        }
        self.mode = mode;
        if mode != CameraMode::Ground {
            overlay::release_pointer_lock();
            self.walker = None;
            self.refused_deg = None;
        }
        // Gestures, inertia and the compass belong to the previous mode.
        self.map = MapState::new();
        overlay::sync_mode(mode);
    }

    /// A flight to a point (summit, track) starts in the air: on foot,
    /// switch to the map first.
    fn leave_ground(&mut self) {
        // A search result leaves the Trail for the previous mode first.
        if self.mode == CameraMode::Trail {
            let back = self.trail_previous();
            self.set_mode(back);
        }
        if self.mode == CameraMode::Ground {
            self.set_mode(CameraMode::Flight);
        }
    }

    /// Flight or map → ground lands on the terrain under the camera (clamped
    /// into the tileset box), pitch level, field of view 70°. Ground → flight
    /// or map lifts straight up to 300 m above the ground, pitch −20°, field
    /// of view 55°. Flight → map keeps the eye and brings the pitch below the
    /// horizon; map → flight keeps the pose.
    fn switch_mode(&mut self, target: CameraMode) {
        let target = target.view();
        if target == self.mode {
            return;
        }
        if self
            .flight
            .is_some_and(|flight| matches!(flight.kind, FlightKind::Search { .. }))
        {
            set_fly_state("idle");
        }
        let from_mode = self.mode;
        let position = self.camera.position;
        let to = match target {
            // US-22: into the Trail, the chase camera behind the runner…
            CameraMode::Trail => self.trail_enter(from_mode),
            // …and out of it, as the spec asks for each mode.
            _ if from_mode == CameraMode::Trail => self.trail_exit_camera(target),
            CameraMode::Ground => {
                let projection = &self.layout.projection;
                let layout = &self.layout;
                let heights = &self.heights;
                let landing = choose_landing(
                    (f64::from(position.x), f64::from(position.z)),
                    projection.to_local(DEFAULT_LANDING_LON, DEFAULT_LANDING_LAT),
                    projection.to_local(DEFAULT_FACING_LON, DEFAULT_FACING_LAT),
                    &self.bounds,
                    |sx, sy| ground_height(layout, heights, sx, sy),
                );
                let (x, z) = (landing.x, landing.y);
                let ground = self.walk_ground(x as f32, z as f32);
                self.eye.reset();
                self.walker = Some((x, z));
                Camera {
                    position: Vec3::new(x as f32, ground + EYE_HEIGHT_M, z as f32),
                    heading_deg: landing.heading_deg.unwrap_or(self.camera.heading_deg),
                    pitch_deg: 0.0,
                    fov_y_deg: GROUND_FOV_DEG,
                }
            }
            CameraMode::Flight | CameraMode::Map if from_mode == CameraMode::Ground => {
                let ground = self.walk_ground(position.x, position.z);
                let y = (ground + FLIGHT_LIFT_M)
                    .max(position.y)
                    .min(MAX_FLIGHT_ALTITUDE_M);
                Camera {
                    position: Vec3::new(position.x, y, position.z),
                    heading_deg: self.camera.heading_deg,
                    pitch_deg: FLIGHT_RETURN_PITCH_DEG,
                    fov_y_deg: FLIGHT_FOV_DEG,
                }
            }
            CameraMode::Flight => Camera {
                fov_y_deg: FLIGHT_FOV_DEG,
                ..self.camera
            },
            CameraMode::Map => Camera {
                pitch_deg: app_map::map_entry_pitch(self.camera.pitch_deg),
                fov_y_deg: FLIGHT_FOV_DEG,
                ..self.camera
            },
        };
        // Into the map: the transition ends near the tiles, under the cap.
        let to = match target {
            CameraMode::Map => self.map_entry_camera(to),
            _ => to,
        };
        let duration = match (from_mode, target) {
            (_, CameraMode::Trail) | (CameraMode::Trail, _) => self.trail_enter_s(),
            (_, CameraMode::Ground) => LANDING_S,
            (CameraMode::Ground, _) => TAKE_OFF_S,
            _ => MAP_SWITCH_S,
        };
        self.set_mode(target);
        let same = to.position == self.camera.position
            && to.heading_deg == self.camera.heading_deg
            && to.pitch_deg == self.camera.pitch_deg
            && to.fov_y_deg == self.camera.fov_y_deg;
        if same {
            self.flight = None;
            return;
        }
        self.flight = Some(SummitFlight {
            from: self.camera,
            to,
            clock: GotoFlight::new(f64::from(duration)),
            kind: FlightKind::Mode,
            focus: None,
        });
    }

    /// Ground under `(x, z)` for walking: finest loaded tile, nodata posts
    /// skipped, then the last ground the walker stood on, then the DEM minimum.
    fn walk_ground(&self, x: f32, z: f32) -> f32 {
        let sampled = self
            .deck_height(x.into(), z.into())
            .or_else(|| ground_height(&self.layout, &self.heights, f64::from(x), f64::from(z)));
        self.eye.resolve_ground(sampled, self.elevation_min)
    }

    fn walk(&mut self, dt: f32) {
        if self.keys.contains("KeyH") {
            // Opening view is a flight pose.
            self.set_mode(CameraMode::Flight);
            self.camera = self.home;
            return;
        }
        let keys = WalkKeys::from_codes(self.keys.iter().map(String::as_str));
        let (x, z) = match self.walker {
            Some((x, z))
                if (x as f32 - self.camera.position.x).abs() < 0.05
                    && (z as f32 - self.camera.position.z).abs() < 0.05 =>
            {
                (x, z)
            }
            _ => (
                f64::from(self.camera.position.x),
                f64::from(self.camera.position.z),
            ),
        };
        // Ignore the slope of the valley under a span, including the small
        // step up at its entrance. The eye follows the visible deck below.
        let sample = |sx, sy| {
            if self
                .trail_state
                .areas
                .as_ref()
                .is_some_and(|a| a.crossings.contains(sx, sy))
            {
                None
            } else {
                ground_height(&self.layout, &self.heights, sx, sy)
            }
        };
        let step = walk_step(
            x,
            z,
            keys,
            self.camera.heading_deg,
            dt,
            &self.bounds,
            sample,
        );
        let h = self
            .deck_height(step.x, step.y)
            .or_else(|| ground_height(&self.layout, &self.heights, step.x, step.y));
        self.refused_deg = step.refused_deg;
        self.walker = Some((step.x, step.y));
        let eye = self.eye.update(h, self.elevation_min, dt);
        self.camera.position = Vec3::new(step.x as f32, eye, step.y as f32);
        self.camera.pitch_deg = clamp_ground_pitch(self.camera.pitch_deg);
        self.camera.fov_y_deg = GROUND_FOV_DEG;
        self.wheel = 0.0;
    }

    /// Position, ground altitude, slope and pace, also during the landing.
    fn update_ground_hud(&self) {
        let (x, z) = self.walker.unwrap_or((
            f64::from(self.camera.position.x),
            f64::from(self.camera.position.z),
        ));
        let layout = &self.layout;
        let heights = &self.heights;
        let sample = |sx: f64, sy: f64| ground_height(layout, heights, sx, sy);
        let (lon, lat) = layout.projection.to_wgs84(x, z);
        let slope = slope_at(x, z, self.camera.heading_deg, sample);
        let ground = self.eye.resolve_ground(sample(x, z), self.elevation_min);
        let run = WalkKeys::from_codes(self.keys.iter().map(String::as_str)).run;
        let lines = ground_hud_lines(lon, lat, ground, slope, run, self.refused_deg);
        overlay::sync_hud(&lines);
    }

    fn fly(&mut self, dt: f32) {
        if self.keys.contains("KeyH") {
            self.camera = self.home;
        }
        let heading = self.camera.heading_deg.to_radians();
        let pitch = self.camera.pitch_deg.to_radians();
        let forward = Vec3::new(
            heading.sin() * pitch.cos(),
            pitch.sin(),
            heading.cos() * pitch.cos(),
        );
        let right = Vec3::new(heading.cos(), 0.0, -heading.sin());
        let mut wish = Vec3::ZERO;
        if self.down("KeyW") || self.down("ArrowUp") {
            wish += forward;
        }
        if self.down("KeyS") || self.down("ArrowDown") {
            wish -= forward;
        }
        if self.down("KeyD") || self.down("ArrowRight") {
            wish += right;
        }
        if self.down("KeyA") || self.down("ArrowLeft") {
            wish -= right;
        }
        if self.down("KeyE") || self.down("Space") {
            wish += Vec3::Y;
        }
        if self.down("KeyQ") || self.down("KeyC") {
            wish -= Vec3::Y;
        }
        let ground = self.ground_at(self.camera.position.x, self.camera.position.z);
        let clearance = (self.camera.position.y - ground).max(1.0);
        let mut speed = (0.5 * clearance).clamp(20.0, 1_200.0);
        if self.down("ShiftLeft") || self.down("ShiftRight") {
            speed *= 3.0;
        }
        if self.down("AltLeft") || self.down("AltRight") {
            speed *= 0.25;
        }
        if wish.length_squared() > 1e-8 {
            self.camera.position += wish.normalize() * speed * dt;
        }
        if self.wheel.abs() > 0.0 {
            let step = (clearance * 0.02).clamp(6.0, 250.0);
            self.camera.position += forward * (-self.wheel) * step * 0.01;
            self.wheel = 0.0;
        }
        let ground = self.ground_at(self.camera.position.x, self.camera.position.z);
        let floor = ground + EYE_CLEARANCE_M;
        if self.camera.position.y < floor {
            self.camera.position.y = floor;
        }
        if self.camera.position.y > MAX_FLIGHT_ALTITUDE_M {
            self.camera.position.y = MAX_FLIGHT_ALTITUDE_M;
        }
    }

    fn down(&self, code: &str) -> bool {
        self.keys.contains(code)
    }

    fn ground_at(&self, x: f32, z: f32) -> f32 {
        self.layout
            .sample_elevation(&self.heights, f64::from(x), f64::from(z))
            .unwrap_or(self.elevation_min)
    }

    fn place_labels(&mut self, view_proj: Mat4, hover: Option<u64>) {
        let view = LabelView {
            matrix: view_proj,
            size: (
                self.canvas.client_width().max(1),
                self.canvas.client_height().max(1),
            ),
            hover,
            selected: self.label_layout.selected(),
            blocked: app_map::blocked_rects(),
        };
        if !self.label_layout.waiting_for_text() && self.label_view.as_ref() == Some(&view) {
            return;
        }
        let (css_w, css_h) = (view.size.0 as f32, view.size.1 as f32);
        let eye = self.camera.position;
        let mut inputs = Vec::with_capacity(self.peaks.len());
        for (peak, &anchor) in self.peaks.iter().zip(self.anchors.iter()) {
            if self.trail.adventure.as_ref().is_some_and(|a| {
                self.nav.overview() || !a.book.known.contains(&format!("sommet:node/{}", peak.id))
            }) {
                continue;
            }
            let (east, north) = self.layout.projection.to_local(peak.lon, peak.lat);
            let world = Vec3::new(east as f32, anchor, north as f32);
            let distance = eye.distance(world);
            let (x, y, on_screen) = match project_css(view_proj, world, css_w, css_h) {
                Some((px, py))
                    if px > -80.0 && py > -80.0 && px < css_w + 80.0 && py < css_h + 80.0 =>
                {
                    (px, py, true)
                }
                Some((px, py)) => (px, py, false),
                None => (0.0, 0.0, false),
            };
            let occluded = on_screen && occlusion_matters(peak.tier, distance) && {
                let sample = |sx: f64, sy: f64| self.layout.sample_elevation(&self.heights, sx, sy);
                occluded_by_ridge([eye.x, eye.y, eye.z], east, north, anchor, sample)
            };
            inputs.push(LabelInput::from_peak(
                peak, x, y, distance, occluded, on_screen,
            ));
        }
        // Keep clear of every open panel, card, banner and control.
        self.label_layout.set_blocked(&view.blocked);
        let placed = self
            .label_layout
            .place(&inputs, (css_w, css_h), now_ms() as f32, hover);
        let selected = self.label_layout.selected();
        overlay::sync(&placed, selected, &mut self.label_nodes, view.size);
        self.label_view = Some(view);
    }

    fn selection_ring(&self) -> [f32; 4] {
        if let Some([east, north]) = self.trail.free.target {
            return [east as f32, north as f32, 0.85, 1.0];
        }
        let Some(id) = self
            .label_layout
            .selected()
            .filter(|_| !self.trail_state.immersive)
        else {
            return [0.0, 0.0, 150.0, 0.0];
        };
        let Some(peak) = self.peaks.iter().find(|peak| peak.id == id) else {
            return [0.0, 0.0, 150.0, 0.0];
        };
        let (east, north) = self.layout.projection.to_local(peak.lon, peak.lat);
        [east as f32, north as f32, 150.0, 1.0]
    }
}

impl Camera {
    fn matrices(&self, aspect: f32, ground: f32) -> (Mat4, Mat4) {
        let clearance = (self.position.y - ground).max(1.0);
        self.matrices_near(aspect, (clearance * 0.04).clamp(0.4, 50.0))
    }

    fn matrices_near(&self, aspect: f32, near: f32) -> (Mat4, Mat4) {
        let view_proj = crate::project::camera_view_proj(
            self.position,
            self.heading_deg,
            self.pitch_deg,
            self.fov_y_deg,
            aspect.max(0.05),
            near,
            80_000.0,
        );
        (view_proj, view_proj.inverse())
    }
}

// Index and heights share a cache revision because the new bounds
// change the ground coordinates of every tile, including the fine levels.
const TERRAIN_REVISION: &str = "4275";

fn tile_url(id: TileId) -> String {
    format!(
        "tiles/{}/{}/{}.u16?v={TERRAIN_REVISION}",
        id.level, id.x, id.y
    )
}

async fn load_index() -> Result<TileIndex, String> {
    let bytes = fetch_bytes(&format!("tiles/index.json?v={TERRAIN_REVISION}")).await?;
    serde_json::from_slice(&bytes).map_err(|err| {
        format!("tiles/index.json is missing or invalid ({err}). Generate it with pyren3d-dem, then restart trunk serve.")
    })
}

async fn load_tiles(
    gpu: Option<&Gpu>,
    layout: &QuadtreeLayout,
    samples: u32,
    base_max: u32,
    stride: u32,
    packed: Option<Vec<u8>>,
) -> Result<(HashMap<TileId, Vec<u16>>, HashMap<TileId, GpuMesh>), String> {
    // Only the GLO-30 base is loaded up front; the fine levels come on demand.
    let ids: Vec<TileId> = layout
        .all_tiles()
        .into_iter()
        .filter(|id| id.level <= base_max)
        .collect();
    let total = ids.len();
    let mut heights = HashMap::with_capacity(total);
    let sample_count = (samples * samples) as usize;
    if let Some(tiles) = packed
        .as_deref()
        .and_then(|bytes| crate::terrain_pack::tiles(bytes, total, samples as usize))
    {
        heights.extend(ids.iter().copied().zip(tiles));
    } else {
        // Support a missing or truncated pack and old, unpacked sites.
        let mut done = 0usize;
        for chunk in ids.chunks(24) {
            let futs = chunk.iter().copied().map(|id| async move {
                let url = tile_url(id);
                let bytes = fetch_bytes(&url).await?;
                let decoded =
                    decode_u16_le(&bytes, sample_count).map_err(|err| format!("{url}: {err}"))?;
                Ok::<_, String>((id, decoded))
            });
            for item in join_all(futs).await {
                let (id, decoded) = item?;
                heights.insert(id, decoded);
            }
            done += chunk.len();
            set_status(&format!("Chargement du relief {done}/{total}"));
        }
    }
    set_status("Construction du relief…");
    let mut meshes = HashMap::with_capacity(total);
    let Some(gpu) = gpu else {
        return Ok((heights, meshes));
    };
    let mut slice_start = now_ms();
    for id in &ids {
        if now_ms() - slice_start > 10. {
            // Give the browser a chance to paint progress and handle input.
            let next_task = js_sys::Promise::new(&mut |resolve, _| {
                if let Some(window) = web_sys::window() {
                    if window
                        .set_timeout_with_callback_and_timeout_and_arguments_0(&resolve, 0)
                        .is_ok()
                    {
                        return;
                    }
                }
                let _ = resolve.call0(&JsValue::UNDEFINED);
            });
            let _ = wasm_bindgen_futures::JsFuture::from(next_task).await;
            slice_start = now_ms();
        }
        if DEVICE_FAILED.get() {
            meshes.clear();
            break;
        }
        let tile = heights
            .get(id)
            .ok_or_else(|| format!("missing tile {id}"))?;
        let cpu = build_mesh_strided(layout, *id, tile, stride)
            .map_err(|err| format!("mesh {id}: {err}"))?;
        meshes.insert(*id, gpu.upload_mesh(&cpu));
    }
    Ok((heights, meshes))
}

async fn fetch_bytes(url: &str) -> Result<Vec<u8>, String> {
    let window = web_sys::window().ok_or_else(|| "no window".to_string())?;
    let value = wasm_bindgen_futures::JsFuture::from(window.fetch_with_str(&crate::asset_url(url)))
        .await
        .map_err(|err| format!("fetch {url}: {err:?}"))?;
    let response: web_sys::Response = value
        .dyn_into()
        .map_err(|_| format!("fetch {url}: response was not a Response"))?;
    if !response.ok() {
        return Err(format!("GET {url} returned HTTP {}", response.status()));
    }
    let buffer = wasm_bindgen_futures::JsFuture::from(
        response
            .array_buffer()
            .map_err(|err| format!("read {url}: {err:?}"))?,
    )
    .await
    .map_err(|err| format!("read {url}: {err:?}"))?;
    Ok(js_sys::Uint8Array::new(&buffer).to_vec())
}

fn canvas() -> Result<HtmlCanvasElement, String> {
    let document = web_sys::window()
        .and_then(|window| window.document())
        .ok_or_else(|| "no document".to_string())?;
    let element = document
        .get_element_by_id("viewport")
        .ok_or_else(|| "missing #viewport canvas".to_string())?;
    element
        .dyn_into::<HtmlCanvasElement>()
        .map_err(|_| "#viewport is not a canvas".to_string())
}

fn now_ms() -> f64 {
    web_sys::window()
        .and_then(|window| window.performance())
        .map(|performance| performance.now())
        .unwrap_or(0.0)
}

fn set_status(text: &str) {
    if let Some(element) = web_sys::window()
        .and_then(|window| window.document())
        .and_then(|document| document.get_element_by_id("status"))
    {
        if let Ok(Some(message)) = element.query_selector("p") {
            message.set_text_content(Some(text));
        }
    }
}

fn show_fatal(text: &str) {
    set_status("");
    let Some(document) = web_sys::window().and_then(|window| window.document()) else {
        return;
    };
    if let Some(element) = document.get_element_by_id("fatal") {
        element.set_text_content(Some(text));
        let _ = element.remove_attribute("hidden");
    }
}

fn viewpoint_for(summit: Vec3) -> Camera {
    // North-west of the summit, looking at the anchor, so the peak sits clear
    // of the card on the right.
    let eye = Vec3::new(summit.x - 260.0, summit.y + 340.0, summit.z + 980.0);
    let toward = summit - eye;
    let heading = toward.x.atan2(toward.z).to_degrees();
    let horizontal = (toward.x * toward.x + toward.z * toward.z).sqrt().max(1.0);
    let pitch = toward.y.atan2(horizontal).to_degrees().clamp(-32.0, -6.0);
    Camera {
        position: eye,
        heading_deg: heading,
        pitch_deg: pitch,
        fov_y_deg: FLIGHT_FOV_DEG,
    }
}

fn lerp_deg(from: f32, to: f32, t: f32) -> f32 {
    let mut delta = (to - from) % 360.0;
    if delta > 180.0 {
        delta -= 360.0;
    } else if delta < -180.0 {
        delta += 360.0;
    }
    from + delta * t
}

fn set_fly_state(state: &str) {
    if let Some(body) = web_sys::window()
        .and_then(|window| window.document())
        .and_then(|document| document.body())
    {
        let _ = body.set_attribute("data-fly", state);
    }
}

fn is_flight_key(code: &str) -> bool {
    is_walk_key(code)
        || matches!(
            code,
            "KeyW"
                | "KeyA"
                | "KeyS"
                | "KeyD"
                | "KeyQ"
                | "KeyE"
                | "KeyC"
                | "KeyH"
                | "Space"
                | "ArrowUp"
                | "ArrowDown"
                | "ArrowLeft"
                | "ArrowRight"
        )
}
