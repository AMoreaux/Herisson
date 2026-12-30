//! « Végétation et rochers » (US-21) in the frame loop: which tiles to
//! generate, the generation itself (main thread, about 1 ms per frame: the
//! app has no worker), snapping onto the drawn terrain, the LOD lists, the
//! regulator and the tree range, and `pyren3dVegetationInfo`.
//!
//! Child module of `app`: it reads the camera, the heights, the drawn tiles,
//! the trails, refuges and tracks (exclusions) and the OSM areas
//! loaded with the trails. It never moves the camera and is invisible to
//! picking and to « Voler jusqu'ici » (both read the heightmap only).
//!
//! The placement rules are `pyren3d_terrain::vegetation`; the pipeline is
//! `vegetation_gpu`; the density and the hooks are `vegetation`.

use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::hash::{Hash, Hasher};

use crate::bivouac::CampClearance;
use glam::Mat4;
use pyren3d_terrain::vegetation::lod::{
    fade_width, height_visibility, initial_state, layer_visible, lod_distances, update_state,
    HeightGroup, LodDistances,
};
use pyren3d_terrain::vegetation::photo::PhotoGrids;
use pyren3d_terrain::vegetation::place::{
    is_path_like, kind_of_model, photo_rule, ExclusionField, ExclusionKind, JobKind, PhotoRule,
    PlacementEnv, TileJob, VegKind, MODEL_BLOCK, MODEL_SNAG,
};
use pyren3d_terrain::vegetation::regulator::{Regulator, TreeRange};
use pyren3d_terrain::vegetation::spec::*;
use pyren3d_terrain::vegetation::SIMPLIFIED_MESSAGE;
use pyren3d_terrain::{
    box_in_frustum, mercator_to_lonlat, mesh_height, sample_tile_lenient, tile_bounds, AreaFlags,
    AreaKind, AreaRaster, CameraMode, LocalProjection, OsmAreas, QuadtreeLayout, TileId,
};

use super::{now_ms, App};
use crate::vegetation as page;
use crate::vegetation_gpu::{
    DrawCall, DrawKind, DrawUniform, VegInstance, MESH_BLOCK, MESH_CLAST, MESH_CLIFF, MESH_FLOWER,
    MESH_IMPOSTOR, MESH_NEVE, MESH_OUTCROP, MESH_SHRUB, MESH_SNAG_FULL, MESH_SNAG_SIMPLE,
    MESH_TALUS, MESH_TREE_FULL, MESH_TREE_SIMPLE, MESH_TUFT,
};

/// Lists are rebuilt when the camera moved this far or turned this much.
const REBIN_MOVE_M: f32 = 2.0;
const REBIN_TURN_DEG: f32 = 3.0;
/// An instance joins a neighbouring band this far before its fade window.
const BIN_MARGIN_M: f32 = 6.0;
/// Placement analysis: base heights cached every 4 m, areas every 4 m.
const GRID_STEP_M: f64 = 4.0;
const CONTEXT_MARGIN_M: f64 = 32.0;
/// Trees kept on the CPU, nearest tiles first (about twice what can be
/// drawn; the farther tiles wait or are dropped).
const TREE_KEEP: usize = 2 * MAX_INSTANCES;
/// Tiles kept this much beyond the distance that needs them.
const EVICT_FACTOR: f64 = 1.25;
/// The plan of what to generate is redone at most this often (frames) or
/// after this much camera travel.
const PLAN_FRAMES: u64 = 20;
const PLAN_MOVE_M: f32 = 32.0;
/// Draw slots: trees full (12), simplified (12), impostors, snags (2),
/// blocks (3), clasts, névés.
const TUFT_RANGE_M: f32 = 16.0;
// Only Relief instantiates snow slabs. Detailed Photo uses their slot for ferns.
const UNDERSTORY_SLOT: usize = 31;
const TUFT_SLOT: usize = 32;
const CLIFF_SLOT: usize = TUFT_SLOT + 1;
const FLOWER_SLOT: usize = CLIFF_SLOT + 1;
const SHRUB_SLOT: usize = FLOWER_SLOT + 1;
const PEBBLE_SLOT: usize = SHRUB_SLOT + 1;
const BOULDER: usize = PEBBLE_SLOT + 1;
const SLAB: usize = BOULDER + 1;
const LOG: usize = SLAB + 1;
// The detailed scatter replaces the illustrated flowers and shrubs.
const SLOTS: usize = LOG + 1;
const _: () = assert!(SLOTS <= crate::vegetation_gpu::MAX_DRAWS);

use crate::relief::detailed_landscape;

type RecKey = (JobKind, i32, i32);

/// One generated kind of one tile (or one scree sub-tile).
struct Record {
    items: Vec<VegInstance>,
    keys: Vec<f32>,
    states: Vec<u8>,
    rule: PhotoRule,
    photo_zoom_min: Option<u8>,
    missing_photo: bool,
    snap_sig: u64,
    lo: f32,
    hi: f32,
}

/// A regeneration waiting: when, and whether a nearby camera defers it
/// (photo arrivals; not a habillage or exclusion change).
#[derive(Clone, Copy)]
struct Regen {
    due_ms: f64,
    deferrable: bool,
}

/// Heights of the GLO-30 base (always loaded, the same in every session),
/// cached every 4 m around a job, computed on demand.
struct LazyGrid {
    min: [f64; 2],
    cols: usize,
    rows: usize,
    values: RefCell<Vec<f32>>,
}

impl LazyGrid {
    fn new(min: [f64; 2], size: f64) -> Self {
        let n = (size / GRID_STEP_M).ceil() as usize + 1;
        Self {
            min,
            cols: n,
            rows: n,
            values: RefCell::new(vec![f32::NAN; n * n]),
        }
    }

    fn post(&self, c: usize, r: usize, base: &dyn Fn(f64, f64) -> Option<f32>) -> Option<f32> {
        let i = r * self.cols + c;
        let v = self.values.borrow()[i];
        let v = if v.is_nan() {
            let h = base(
                self.min[0] + c as f64 * GRID_STEP_M,
                self.min[1] + r as f64 * GRID_STEP_M,
            )
            .unwrap_or(f32::NEG_INFINITY);
            self.values.borrow_mut()[i] = h;
            h
        } else {
            v
        };
        v.is_finite().then_some(v)
    }

    fn sample(&self, x: f64, y: f64, base: &dyn Fn(f64, f64) -> Option<f32>) -> Option<f32> {
        let fx = (x - self.min[0]) / GRID_STEP_M;
        let fy = (y - self.min[1]) / GRID_STEP_M;
        if fx < 0.0 || fy < 0.0 || fx >= (self.cols - 1) as f64 || fy >= (self.rows - 1) as f64 {
            return base(x, y);
        }
        let (c, r) = (fx as usize, fy as usize);
        let (tx, ty) = ((fx - c as f64) as f32, (fy - r as f64) as f32);
        let a = self.post(c, r, base)?;
        let b = self.post(c + 1, r, base)?;
        let d = self.post(c, r + 1, base)?;
        let e = self.post(c + 1, r + 1, base)?;
        Some((a * (1.0 - tx) + b * tx) * (1.0 - ty) + (d * (1.0 - tx) + e * tx) * ty)
    }
}

struct JobContext {
    heights: LazyGrid,
    areas: Option<AreaRaster>,
    field: ExclusionField,
}

struct ActiveJob {
    key: RecKey,
    job: TileJob,
    ctx: JobContext,
}

struct JobEnv<'a> {
    ctx: &'a JobContext,
    base: &'a dyn Fn(f64, f64) -> Option<f32>,
    grids: &'a PhotoGrids,
    projection: &'a LocalProjection,
}

impl PlacementEnv for JobEnv<'_> {
    fn maladeta_canopy(&self) -> bool {
        true
    }

    fn ground(&self, x: f64, y: f64) -> Option<f32> {
        self.ctx.heights.sample(x, y, self.base)
    }

    fn photo(&self, x: f64, y: f64) -> Option<pyren3d_terrain::vegetation::photo::PhotoSample> {
        let (lon, lat) = self.projection.to_wgs84(x, y);
        self.grids.sample(lon, lat)
    }

    fn areas(&self, x: f64, y: f64) -> AreaFlags {
        self.ctx
            .areas
            .as_ref()
            .map_or_else(AreaFlags::default, |r| r.flags_at(x, y))
    }

    fn exclusion(&self, x: f64, y: f64) -> f32 {
        self.ctx.field.factor(x, y)
    }
}

/// One instance list of the frame.
#[derive(Clone, Copy, Default)]
struct Slot {
    casters: u32,
    first: u32,
    count: u32,
}

#[derive(Clone, Copy, PartialEq)]
struct BinView {
    pos: [f32; 3],
    heading: f32,
    pitch: f32,
}

pub(super) struct VegetationState {
    pub(super) trail_stones: Vec<crate::adventure_ground::Stone>,
    pub(super) river_stones: Vec<crate::adventure_ground::Stone>,
    pub(super) logs: Vec<crate::adventure_ground::Log>,
    camp: Option<CampClearance>,
    strip: Option<crate::cinema::LaunchStrip>,
    records: HashMap<RecKey, Record>,
    job: Option<ActiveJob>,
    queue: Vec<RecKey>,
    regen: HashMap<RecKey, Regen>,
    rule: Option<PhotoRule>,
    exclusion_sig: u64,
    regulator: Regulator,
    range: TreeRange,
    off_since_ms: Option<f64>,
    released: bool,
    drawn_sig: u64,
    drawn: Vec<TileId>,
    resnap: Vec<RecKey>,
    /// Bumped whenever the stored elements change.
    generation: u64,
    binned: Option<(BinView, u64, u64)>,
    slots: [Slot; SLOTS],
    instances: usize,
    tree_reach_m: f32,
    planned_at: Option<([f32; 3], u64)>,
    frame_no: u64,
    lod: Option<LodDistances>,
    reduced_motion: bool,
    gen_ms: f64,
    jobs_done: u64,
    published_sig: u64,
}

impl VegetationState {
    /// Short rays for the naturalist journal. Test trunk cylinders and the
    /// dense crown of trees in the intersected cells.
    pub(super) fn tree_on_ray(&self, eye: glam::Vec3, to: glam::Vec3) -> bool {
        if !page::current().enabled || self.instances == 0 {
            return false;
        }
        use glam::Vec3Swizzles;
        let delta = to - eye;
        let len = delta.xz().length_squared().max(0.001);
        // The largest surveyed crown has a 24 m diameter.
        let margin = glam::Vec3::splat(12.);
        let lo = eye.min(to) - margin;
        let hi = eye.max(to) + margin;
        let cell = |v: f32| (v / TILE_M as f32).floor() as i32;
        for x in cell(lo.x)..=cell(hi.x) {
            for z in cell(lo.z)..=cell(hi.z) {
                let Some(rec) = self.records.get(&(JobKind::Trees, x, z)) else {
                    continue;
                };
                for item in &rec.items {
                    let foot = glam::Vec3::from(item.pos);
                    if foot.x < lo.x || foot.z < lo.z || foot.x > hi.x || foot.z > hi.z {
                        continue;
                    }
                    if self
                        .camp
                        .is_some_and(|c| c.hides(item.b[3] as u8, item.pos, item.a[0], item.b[0]))
                    {
                        continue;
                    }
                    let t = (foot - eye).xz().dot(delta.xz()) / len;
                    if !(0.0..1.0).contains(&t) {
                        continue;
                    }
                    let d = eye + delta * t - foot;
                    let h = item.a[0];
                    if d.y < 0. || d.y > h {
                        continue;
                    }
                    let r = crate::crown::sight_radius(
                        h,
                        d.y,
                        item.b[0],
                        item.b[3] as u8 == MODEL_SNAG,
                    );
                    if d.xz().length_squared() < r * r {
                        return true;
                    }
                }
            }
        }
        false
    }

    pub fn new() -> Self {
        Self {
            trail_stones: Vec::new(),
            river_stones: Vec::new(),
            logs: Vec::new(),
            camp: None,
            strip: None,
            records: HashMap::new(),
            job: None,
            queue: Vec::new(),
            regen: HashMap::new(),
            rule: None,
            exclusion_sig: 0,
            regulator: Regulator::new(),
            range: TreeRange::new(),
            off_since_ms: None,
            released: false,
            drawn_sig: 0,
            drawn: Vec::new(),
            resnap: Vec::new(),
            generation: 0,
            binned: None,
            slots: [Slot::default(); SLOTS],
            instances: 0,
            tree_reach_m: 0.0,
            planned_at: None,
            frame_no: 0,
            lod: None,
            reduced_motion: super::app_map::reduced_motion(),
            gen_ms: 0.0,
            jobs_done: 0,
            published_sig: 0,
        }
    }

    fn clear_elements(&mut self) {
        self.records.clear();
        self.job = None;
        self.queue.clear();
        self.regen.clear();
        self.resnap.clear();
        self.binned = None;
        self.slots = [Slot::default(); SLOTS];
        self.instances = 0;
        self.generation += 1;
    }
}

fn record_size(kind: JobKind) -> f64 {
    if kind == JobKind::Clasts {
        SCREE_SUBTILE_M
    } else {
        TILE_M
    }
}

fn record_rect(key: RecKey) -> ([f64; 2], [f64; 2]) {
    let s = record_size(key.0);
    let min = [f64::from(key.1) * s, f64::from(key.2) * s];
    (min, [min[0] + s, min[1] + s])
}

fn rect_distance(rect: ([f64; 2], [f64; 2]), x: f64, y: f64) -> f64 {
    let dx = (rect.0[0] - x).max(0.0).max(x - rect.1[0]);
    let dy = (rect.0[1] - y).max(0.0).max(y - rect.1[1]);
    dx.hypot(dy)
}

/// Height under `(x, z)` on the GLO-30 base only.
fn base_height(
    layout: &QuadtreeLayout,
    heights: &HashMap<TileId, Vec<u16>>,
    base_max: u32,
    x: f64,
    y: f64,
) -> Option<f32> {
    let (ox, oy) = (layout.origin_x, layout.origin_y);
    for level in (0..=base_max.min(layout.max_level)).rev() {
        let n = layout.tiles_per_side(level);
        let size = layout.tile_size(level);
        let tx = (((x - ox) / size).floor().max(0.0) as u32).min(n - 1);
        let ty = (((y - oy) / size).floor().max(0.0) as u32).min(n - 1);
        let id = TileId {
            level,
            x: tx,
            y: ty,
        };
        if let Some(h) = heights
            .get(&id)
            .and_then(|tile| sample_tile_lenient(layout, tile, id, x, y))
        {
            return Some(h);
        }
    }
    None
}

/// The drawn terrain tile under a point, and the height of its mesh there.
fn drawn_height(
    layout: &QuadtreeLayout,
    heights: &HashMap<TileId, Vec<u16>>,
    drawn: &HashSet<TileId>,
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
        let id = TileId {
            level,
            x: tx,
            y: ty,
        };
        if drawn.contains(&id) {
            return heights
                .get(&id)
                .and_then(|tile| mesh_height(layout, id, tile, stride, x, y));
        }
    }
    pyren3d_terrain::ground_height(layout, heights, x, y)
}

fn hash_of<T: Hash>(value: &T) -> u64 {
    let mut h = std::collections::hash_map::DefaultHasher::new();
    value.hash(&mut h);
    h.finish()
}

/// Draw slot of a model in a band.
fn slot_of(model: u8, band: u8) -> Option<usize> {
    match kind_of_model(model) {
        VegKind::Tree => match band {
            0 => Some(usize::from(model)),
            1 => Some(12 + usize::from(model)),
            2 => Some(24),
            _ => None,
        },
        VegKind::Snag => match band {
            0 => Some(25),
            1 => Some(26),
            _ => None,
        },
        VegKind::Block => (band == 0).then(|| 27 + usize::from(model - MODEL_BLOCK)),
        VegKind::Clast => (band == 0).then_some(30),
        VegKind::Neve => (band == 0).then_some(31),
    }
}

/// Mesh, kind and band of a slot.
fn slot_info(slot: usize, illustrated: bool) -> (usize, DrawKind, u8) {
    use crate::vegetation_gpu::{MESH_DISTANT_PINE, MESH_GRANITE, MESH_MEADOW, MESH_PINE};
    match slot {
        6..=8 if crate::relief::cinematic() || crate::relief::school_detail() => (
            crate::vegetation_gpu::MESH_BEECH + slot - 6,
            DrawKind::Tree,
            0,
        ),
        18..=20 if crate::relief::cinematic() => (
            crate::vegetation_gpu::MESH_DISTANT_BEECH + slot - 18,
            DrawKind::Tree,
            1,
        ),
        0..=5 | 9..=11 if crate::relief::cinematic() => (
            crate::vegetation_gpu::MESH_MOUNTAIN_PINE + slot % 2,
            DrawKind::Tree,
            0,
        ),
        0..=5 | 9..=11 if detailed_landscape() => (MESH_PINE + slot % 2, DrawKind::Tree, 0),
        12..=17 | 21..=23 if detailed_landscape() => {
            (MESH_DISTANT_PINE + slot % 2, DrawKind::Tree, 1)
        }
        27..=29 if detailed_landscape() => (MESH_GRANITE + slot - 27, DrawKind::Block, 0),
        UNDERSTORY_SLOT if detailed_landscape() => {
            (crate::vegetation_gpu::MESH_UNDERSTORY, DrawKind::Tuft, 0)
        }
        TUFT_SLOT if detailed_landscape() => (MESH_MEADOW, DrawKind::Tuft, 0),
        BOULDER..=LOG => (
            crate::vegetation_gpu::MESH_NATURE + slot - BOULDER,
            DrawKind::Block,
            0,
        ),
        FLOWER_SLOT if detailed_landscape() => {
            (crate::vegetation_gpu::MESH_NATURE + 3, DrawKind::Tuft, 0)
        }
        SHRUB_SLOT if detailed_landscape() => {
            (crate::vegetation_gpu::MESH_NATURE + 4, DrawKind::Block, 0)
        }
        PEBBLE_SLOT => (MESH_CLAST, DrawKind::Block, 0),
        27..=29 if illustrated => (MESH_OUTCROP + slot - 27, DrawKind::Block, 0),
        0..=11 => (MESH_TREE_FULL + slot, DrawKind::Tree, 0),
        12..=23 => (MESH_TREE_SIMPLE + slot - 12, DrawKind::Tree, 1),
        24 => (MESH_IMPOSTOR, DrawKind::Impostor, 2),
        25 => (MESH_SNAG_FULL, DrawKind::Snag, 0),
        26 => (MESH_SNAG_SIMPLE, DrawKind::Snag, 1),
        27..=29 => (MESH_BLOCK + slot - 27, DrawKind::Block, 0),
        30 if illustrated => (MESH_TALUS, DrawKind::Clast, 0),
        30 => (MESH_CLAST, DrawKind::Clast, 0),
        CLIFF_SLOT => (MESH_CLIFF, DrawKind::Block, 0),
        FLOWER_SLOT => (MESH_FLOWER, DrawKind::Tuft, 0),
        SHRUB_SLOT => (MESH_SHRUB, DrawKind::Tuft, 0),
        TUFT_SLOT if !illustrated => (crate::vegetation_gpu::MESH_BLADES, DrawKind::Tuft, 0),
        TUFT_SLOT => (MESH_TUFT, DrawKind::Tuft, 0),
        _ => (MESH_NEVE, DrawKind::Neve, 0),
    }
}

/// Thresholds of a model (and the instance's size, for blocks).
fn thresholds(lod: &LodDistances, model: u8, size: f32) -> ([f32; 3], usize) {
    match kind_of_model(model) {
        VegKind::Tree => (lod.trees, 3),
        VegKind::Snag => ([lod.snags[0], lod.snags[1], 0.0], 2),
        VegKind::Block => {
            let t = if size >= BIG_BLOCK_M {
                lod.big_blocks
            } else {
                lod.small_blocks
            };
            ([t, 0.0, 0.0], 1)
        }
        VegKind::Clast => ([lod.clasts[1], 0.0, 0.0], 1),
        VegKind::Neve => ([lod.neves[1], 0.0, 0.0], 1),
    }
}

fn group_of(model: u8) -> HeightGroup {
    match kind_of_model(model) {
        VegKind::Tree | VegKind::Snag => HeightGroup::Trees,
        VegKind::Block | VegKind::Clast => HeightGroup::Rocks,
        VegKind::Neve => HeightGroup::Neves,
    }
}

/// Local rectangle of a WMTS tile.
fn wmts_rect(projection: &LocalProjection, key: pyren3d_terrain::WmtsKey) -> ([f64; 2], [f64; 2]) {
    let b = tile_bounds(key);
    let (lon0, lat0) = mercator_to_lonlat(b[0], b[1]);
    let (lon1, lat1) = mercator_to_lonlat(b[2], b[3]);
    let (x0, y0) = projection.to_local(lon0, lat0);
    let (x1, y1) = projection.to_local(lon1, lat1);
    ([x0.min(x1), y0.min(y1)], [x0.max(x1), y0.max(y1)])
}

impl App {
    /// Once per frame, after the lighting and before drawing.
    pub(super) fn vegetation_frame(
        &mut self,
        drawn: &[TileId],
        view_proj: Mat4,
        frame_ms: f64,
        dt: f32,
    ) {
        let start = now_ms();
        self.vegetation.frame_no += 1;
        let settings = page::current();
        let habillage = crate::ortho::current();
        let cam = self.camera.position;
        let ground = self.ground_at(cam.x, cam.z);
        let height = if self.mode == CameraMode::Ground {
            pyren3d_terrain::EYE_HEIGHT_M
        } else {
            (cam.y - ground).max(0.0)
        };
        crate::trails::set_vegetation_credit(settings.enabled || crate::ortho::illustrated());

        // Classification of the photos the terrain shows (one tile per
        // frame at most).
        // One 1 ms budget per frame (no worker in the app): classification
        // of the photos the terrain shows first (a third of it while tiles
        // wait to be generated), then the generation.
        let deadline = start + GENERATION_BUDGET_MS;
        let generating = self.vegetation.job.is_some() || !self.vegetation.queue.is_empty();
        let classify_until = if generating {
            start + GENERATION_BUDGET_MS / 3.0
        } else {
            deadline
        };
        let Some(gpu) = &mut self.gpu else { return };
        gpu.ortho.classify_pending(&|| now_ms() < classify_until);
        let classified = gpu.ortho.take_classified();

        if !settings.enabled {
            gpu.vegetation.active = false;
            gpu.understory = [0.0; 4];
            let off = *self.vegetation.off_since_ms.get_or_insert(start);
            if !self.vegetation.released && start - off >= RELEASE_AFTER_MS {
                gpu.vegetation.release();
                self.vegetation.clear_elements();
                self.vegetation.released = true;
            }
            self.vegetation.regulator.reset();
            self.publish_vegetation(settings, height, false);
            return;
        }
        self.vegetation.off_since_ms = None;
        self.vegetation.released = false;

        // Regulator and tree range (decisions 18 and 19).
        let state = &mut self.vegetation;
        let sample = if self.mobile.is_some() {
            self.mobile_frames.foliage_sample()
        } else {
            frame_ms
        };
        if state.regulator.push(sample) {
            web_sys::console::info_1(
                &format!(
                    "Végétation : palier {} du régulateur{}",
                    state.regulator.step(),
                    if state.regulator.floor_range() {
                        " (éléments jusqu’à 400 m)"
                    } else {
                        ""
                    }
                )
                .into(),
            );
        }
        state.range.update(
            f64::from(dt),
            self.mode == CameraMode::Ground,
            state.regulator.step(),
            state.regulator.p90(),
        );
        let deg = state.regulator.degradation();
        let immersive = self.mobile.is_some()
            && self.race.as_ref().map_or(
                self.mode == CameraMode::Trail && self.trail.eye_pitch.is_some(),
                |s| s.eyes,
            );
        let mut lod = lod_distances(self.mode, state.range.range_m(), &deg);
        if immersive {
            // Keep the immediate trail intact and use fading impostors sooner.
            lod.trees[0] = lod.trees[0].min(48.);
            lod.trees[1] = lod.trees[1].min(150.);
            lod.trees[2] = lod.trees[2].min(600.);
            lod.snags = [lod.trees[0], lod.trees[1]];
        }
        if self.mobile.is_none()
            && !crate::ortho::illustrated()
            && height < 45.
            && self.mode != CameraMode::Map
        {
            lod.trees = crate::cinema::tree_bands(
                crate::relief::detail(),
                state.regulator.step(),
                lod.trees,
            );
        }
        if crate::relief::cinematic() && height < 45. && self.mode != CameraMode::Map {
            let r = crate::relief::range();
            lod.trees = r.trees();
            lod.big_blocks = f32::from(r.metres());
            lod.small_blocks = lod.big_blocks.min(lod.small_blocks.max(r.gravel()));
        }
        let lod_changed = state.lod != Some(lod);
        if lod_changed {
            state.planned_at = None;
        }
        state.lod = Some(lod);

        // Habillage rule and exclusions: regenerate everything on a change.
        let rule = photo_rule(habillage);
        let exclusion_sig = self.exclusion_signature();
        let state = &mut self.vegetation;
        let mut force = Vec::new();
        if state.rule != Some(rule) {
            state.rule = Some(rule);
            state.planned_at = None;
            force.extend(state.records.keys().copied());
            state.job = None;
        }
        if state.exclusion_sig != exclusion_sig {
            state.exclusion_sig = exclusion_sig;
            force.extend(state.records.keys().copied());
            state.job = None;
        }
        for key in force {
            state.regen.insert(
                key,
                Regen {
                    due_ms: start,
                    deferrable: false,
                },
            );
        }
        // A photo arrived over a tile placed without it (or coarser): again
        // in 600 ms, later while the camera is within 150 m.
        for key in classified {
            let rect = wmts_rect(&self.layout.projection, key);
            for (rec_key, rec) in &state.records {
                if rec.rule != PhotoRule::FollowPhoto
                    || !(rec.missing_photo || rec.photo_zoom_min.is_some_and(|z| z < key.z))
                {
                    continue;
                }
                let (lo, hi) = record_rect(*rec_key);
                if hi[0] < rect.0[0] || lo[0] > rect.1[0] || hi[1] < rect.0[1] || lo[1] > rect.1[1]
                {
                    continue;
                }
                state.regen.entry(*rec_key).or_insert(Regen {
                    due_ms: start + REGENERATE_DELAY_MS,
                    deferrable: true,
                });
            }
        }

        // Wait for the same shoreline result as the river atlas. Otherwise
        // trees seeded in a lake remain visible until their tile regenerates.
        // A failed download also resolves the request and permits placement.
        let visible = self.trail_state.areas_resolved && layer_visible(self.mode, height);
        if visible {
            self.plan_vegetation(&lod, height);
            self.track_drawn(drawn);
            self.run_vegetation_jobs(deadline);
            self.resnap_vegetation(deadline);
        }
        let generation_ms = now_ms() - start;
        self.vegetation.gen_ms = self.vegetation.gen_ms * 0.95 + generation_ms * 0.05;

        // Lists and draws.
        let density = settings.density.factor() * deg.density_factor;
        if !visible {
            let Some(gpu) = &mut self.gpu else { return };
            gpu.vegetation.active = false;
            gpu.understory = [0.0; 4];
        } else {
            let view = BinView {
                pos: cam.to_array(),
                heading: self.camera.heading_deg,
                pitch: self.camera.pitch_deg,
            };
            // Leave room for the arch, the crowd and the camera orbit.
            // Filter draw lists only, so the terrain returns unchanged.
            let clearing = self
                .race
                .as_ref()
                .and_then(|race| race.gate)
                .map(|p| [p.x, p.z])
                .or_else(|| {
                    self.sortie.finishing_run().map(|_| {
                        let [x, _, z] = self.trail.feet;
                        [x as f32, z as f32]
                    })
                });
            let pass = self.nearby_pass();
            let Some(gpu) = &self.gpu else { return };
            let key = hash_of(&(
                self.relief.lidar.revision,
                pass.map(|(_, center)| {
                    (
                        center.to_array().map(f32::to_bits),
                        self.relief.stride(),
                        self.trail_state.world.len(),
                        self.vegetation_tier(),
                    )
                }),
                clearing.map(|at| at.map(f32::to_bits)),
                density.to_bits(),
                gpu.buildings
                    .station
                    .as_ref()
                    .map(|(a, _)| [a.center.x.to_bits(), a.center.z.to_bits()]),
                (
                    self.tufts_enabled(height),
                    self.vegetation_tier(),
                    crate::relief::school_cover(),
                ),
                gpu.vegetation.runner_fade[3] > 2.,
                self.mode as u8,
                ((height / 50.0) as i32).min(40),
            ));
            // The approved sector stays fixed when photos, density or LOD
            // change. Clear only the drawing lists, never the source tiles.
            let camp = self
                .trail
                .adventure
                .as_ref()
                .and(self.fauna.shelter)
                .filter(|s| s.preview.is_none())
                .map(|s| s.clearance);
            // Capture the stationary launch once. Never drag a clearing
            // under the moving pilot or regrow the grass as the sail rises.
            let strip = if self.trail.school.is_some() {
                self.paraglider_pose().and_then(|f| {
                    if f.distance_m == 0. {
                        Some(crate::cinema::LaunchStrip::new(f.position, f.heading_deg))
                    } else {
                        self.vegetation.strip
                    }
                })
            } else {
                None
            };
            if camp != self.vegetation.camp || strip != self.vegetation.strip {
                self.vegetation.camp = camp;
                self.vegetation.strip = strip;
                self.vegetation.binned = None;
            }
            let stale = match self.vegetation.binned {
                None => true,
                Some((last, gen, k)) => {
                    gen != self.vegetation.generation
                        || k != key
                        || lod_changed
                        || glam::Vec3::from(last.pos).distance(cam) > REBIN_MOVE_M
                        || (last.heading - view.heading).abs() > REBIN_TURN_DEG
                        || (last.pitch - view.pitch).abs() > REBIN_TURN_DEG
                }
            };
            if stale {
                self.rebin_vegetation(&lod, density, height, view_proj, clearing);
                self.vegetation.binned = Some((view, self.vegetation.generation, key));
            }
            self.vegetation_draws(&lod, height, density, view_proj);
        }
        self.publish_vegetation(settings, height, visible);
    }

    /// Exclusions in force: trails (also hidden), roads, refuges, lakes,
    /// loaded GPX tracks. A change regenerates the tiles.
    fn exclusion_signature(&self) -> u64 {
        let tracks: Vec<&str> = self
            .track_state
            .tracks
            .iter()
            .map(|t| t.stored.id.as_str())
            .collect();
        hash_of(&(
            self.trail_state.world.len(),
            self.trail_state.areas.is_some(),
            self.refuge_state.refuges.len(),
            tracks,
        ))
    }

    /// What to generate (nearest first) and what to drop.
    fn plan_vegetation(&mut self, lod: &LodDistances, height: f32) {
        let cam = self.camera.position;
        let state = &mut self.vegetation;
        let replan = match state.planned_at {
            None => true,
            Some((pos, frame)) => {
                glam::Vec3::from(pos).distance(cam) > PLAN_MOVE_M
                    || state.frame_no - frame >= PLAN_FRAMES
            }
        };
        if !replan {
            return;
        }
        state.planned_at = Some((cam.to_array(), state.frame_no));
        let (cx, cy) = (f64::from(cam.x), f64::from(cam.z));
        let ground = self.mode == CameraMode::Ground;
        let vis = |g: HeightGroup| height_visibility(g, self.mode, height) > 0.0;
        let trees_r = f64::from(lod.trees[2] + fade_width(lod.trees[2]));
        let blocks_r = f64::from(lod.big_blocks.max(lod.small_blocks) * 1.1);
        let neves_r = f64::from(lod.neves[1] * 1.1);
        let scree_r = SCREE_RADIUS_M;
        let mut wanted: Vec<(f64, RecKey)> = Vec::new();
        let add = |kind: JobKind, r: f64, wanted: &mut Vec<(f64, RecKey)>| {
            let s = record_size(kind);
            let n = (r / s).ceil() as i32 + 1;
            let (c0, r0) = ((cx / s).floor() as i32, (cy / s).floor() as i32);
            for col in c0 - n..=c0 + n {
                for row in r0 - n..=r0 + n {
                    let key = (kind, col, row);
                    let d = rect_distance(record_rect(key), cx, cy);
                    if d <= r {
                        wanted.push((d, key));
                    }
                }
            }
        };
        if vis(HeightGroup::Trees) {
            add(JobKind::Trees, trees_r, &mut wanted);
        }
        if vis(HeightGroup::Rocks) {
            add(JobKind::Blocks, blocks_r, &mut wanted);
            if ground || height < ROCKS_HEIGHT_M.1 {
                add(JobKind::Clasts, scree_r, &mut wanted);
            }
        }
        // Hérisson already paints the snow line, glaciers and fresh snow
        // directly on the DEM. Raised slabs can hide the runner and rocks.
        if state.rule == Some(PhotoRule::Relief) && vis(HeightGroup::Neves) {
            add(JobKind::Neves, neves_r, &mut wanted);
        }
        wanted.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)));
        // Trees: nearest tiles first, up to the CPU budget.
        let mut trees = 0usize;
        let mut keep: HashSet<RecKey> = HashSet::new();
        let mut keep_r: HashMap<JobKind, f64> = HashMap::new();
        for (d, key) in &wanted {
            if key.0 == JobKind::Trees {
                if trees > TREE_KEEP {
                    continue;
                }
                trees += state.records.get(key).map_or(0, |r| r.items.len());
            }
            keep.insert(*key);
            let entry = keep_r.entry(key.0).or_insert(0.0);
            *entry = entry.max(*d);
        }
        // Drop what is no longer needed (with some slack).
        let before = state.records.len();
        state.records.retain(|key, _| {
            keep.contains(key)
                || keep_r
                    .get(&key.0)
                    .is_some_and(|r| rect_distance(record_rect(*key), cx, cy) <= r * EVICT_FACTOR)
        });
        let now = now_ms();
        let records = &state.records;
        let regen = &state.regen;
        let mut queue: Vec<RecKey> = Vec::new();
        for (_, key) in &wanted {
            if !keep.contains(key) {
                continue;
            }
            match regen.get(key) {
                _ if !records.contains_key(key) => queue.push(*key),
                Some(r) if r.due_ms <= now => {
                    let near = rect_distance(record_rect(*key), cx, cy) < REGENERATE_NEAR_M;
                    if !(r.deferrable && near) {
                        queue.push(*key);
                    }
                }
                _ => {}
            }
        }
        // Missing first, then regenerations; nearest first within each.
        queue.sort_by_key(|k| records.contains_key(k));
        state.regen.retain(|k, _| records.contains_key(k));
        state.queue = queue;
        if state.records.len() != before {
            state.generation += 1;
        }
    }

    /// Re-snaps the tiles whose drawn terrain changed.
    fn track_drawn(&mut self, drawn: &[TileId]) {
        let mut sorted = drawn.to_vec();
        sorted.sort_by_key(|id| (id.level, id.x, id.y));
        let sig = hash_of(&sorted);
        if sig == self.vegetation.drawn_sig {
            return;
        }
        // Ford stones and tufts sample the drawn ground directly, even
        // where every placement record is empty. Keep them on the new
        // surface at rest. A new record alone can also reset drawn_sig.
        if self.vegetation.drawn != sorted {
            self.vegetation.binned = None;
            self.vegetation.drawn = sorted;
        }
        self.vegetation.drawn_sig = sig;
        let layout = &self.layout;
        let rects: Vec<(TileId, [f64; 4])> = self
            .vegetation
            .drawn
            .iter()
            .map(|id| {
                let (x0, y0) = layout.tile_origin(*id);
                let s = layout.tile_size(id.level);
                (*id, [x0, y0, x0 + s, y0 + s])
            })
            .collect();
        let state = &mut self.vegetation;
        for (key, rec) in state.records.iter_mut() {
            if rec.items.is_empty() {
                continue;
            }
            let (lo, hi) = record_rect(*key);
            let ids: Vec<&TileId> = rects
                .iter()
                .filter(|(_, r)| r[2] >= lo[0] && r[0] <= hi[0] && r[3] >= lo[1] && r[1] <= hi[1])
                .map(|(id, _)| id)
                .collect();
            let s = hash_of(&ids);
            if s != rec.snap_sig {
                rec.snap_sig = s;
                if !state.resnap.contains(key) {
                    state.resnap.push(*key);
                }
            }
        }
    }

    fn resnap_vegetation(&mut self, deadline: f64) {
        if self.vegetation.resnap.is_empty() {
            return;
        }
        let cam = self.camera.position;
        let drawn = self.drawn_set();
        let stride = self.relief.stride();
        let state = &mut self.vegetation;
        state.resnap.sort_by(|a, b| {
            let da = rect_distance(record_rect(*a), f64::from(cam.x), f64::from(cam.z));
            let db = rect_distance(record_rect(*b), f64::from(cam.x), f64::from(cam.z));
            db.total_cmp(&da)
        });
        while now_ms() < deadline {
            let Some(key) = state.resnap.pop() else {
                break;
            };
            let Some(rec) = state.records.get_mut(&key) else {
                continue;
            };
            snap_record(rec, &self.layout, &self.heights, &drawn, stride);
            state.generation += 1;
        }
    }

    fn drawn_set(&self) -> HashSet<TileId> {
        self.vegetation.drawn.iter().copied().collect()
    }

    /// Runs the generation jobs until the frame's budget is spent.
    fn run_vegetation_jobs(&mut self, deadline: f64) {
        loop {
            if now_ms() >= deadline {
                return;
            }
            if self.vegetation.job.is_none() {
                let Some(key) = self.next_job_key() else {
                    return;
                };
                let rule = self.vegetation.rule.unwrap_or(PhotoRule::FollowPhoto);
                let job = TileJob::with_mapped_canopy(key.0, key.1, key.2, rule);
                if job.done() {
                    self.finish_job(key, job);
                    continue;
                }
                let ctx = self.job_context(key);
                self.vegetation.job = Some(ActiveJob { key, job, ctx });
            }
            let base_max = self.relief.base_max();
            let layout = &self.layout;
            let heights = &self.heights;
            let base = move |x: f64, y: f64| base_height(layout, heights, base_max, x, y);
            let Some(active) = self.vegetation.job.as_mut() else {
                return;
            };
            let Some(gpu) = &self.gpu else { return };
            let env = JobEnv {
                ctx: &active.ctx,
                base: &base,
                grids: &gpu.ortho.photo_grids,
                projection: &self.layout.projection,
            };
            // At least one row per frame, whatever the classification took.
            let mut done = false;
            loop {
                if active.job.step(&env, 1) {
                    done = true;
                    break;
                }
                if now_ms() >= deadline {
                    break;
                }
            }
            if !done {
                return;
            }
            let Some(active) = self.vegetation.job.take() else {
                return;
            };
            self.finish_job(active.key, active.job);
        }
    }

    fn next_job_key(&mut self) -> Option<RecKey> {
        let state = &mut self.vegetation;
        while !state.queue.is_empty() {
            let key = state.queue.remove(0);
            let missing = !state.records.contains_key(&key);
            if missing || state.regen.contains_key(&key) {
                return Some(key);
            }
        }
        None
    }

    fn finish_job(&mut self, key: RecKey, job: TileJob) {
        let rule = job.rule;
        let zoom = job.photo_zoom_min;
        let missing = job.missing_photo;
        let mut placed = job.finish();
        placed.retain(|p| !p.in_pasture(&self.fauna.pop.meadows));
        let mut rec = Record {
            items: Vec::with_capacity(placed.len()),
            keys: Vec::with_capacity(placed.len()),
            states: vec![u8::MAX; placed.len()],
            rule,
            photo_zoom_min: zoom,
            missing_photo: missing,
            snap_sig: 0,
            lo: f32::INFINITY,
            hi: f32::NEG_INFINITY,
        };
        for p in placed {
            // Upright trees need neither slope component. Keep the two
            // signed hundredths losslessly in a single exact f32 integer.
            let surface = if kind_of_model(p.model) == VegKind::Tree {
                [
                    p.crown_diameter,
                    f32::from(u16::from_le_bytes(p.habit.map(|v| v as u8))),
                ]
            } else {
                p.grad
            };
            rec.items.push(VegInstance {
                pos: [p.x as f32, p.z, p.y as f32],
                a: [p.size, p.yaw, p.shape, 0.0],
                b: [
                    surface[0],
                    surface[1],
                    f32::from(p.rand) / 255.0,
                    f32::from(p.model),
                ],
                tint: [p.tint[0], p.tint[1], p.tint[2], 255],
            });
            rec.keys.push(p.key);
        }
        let populated = !rec.items.is_empty();
        if populated {
            let drawn = self.drawn_set();
            snap_record(
                &mut rec,
                &self.layout,
                &self.heights,
                &drawn,
                self.relief.stride(),
            );
        }
        let state = &mut self.vegetation;
        state.regen.remove(&key);
        let previous = state.records.insert(key, rec);
        state.jobs_done += 1;
        // A newly discovered empty tile changes no instance. A regeneration
        // that removed the last item must still refresh the GPU lists.
        if populated || previous.is_some_and(|r| !r.items.is_empty()) {
            state.generation += 1;
            state.drawn_sig = 0;
        }
    }

    /// Everything a job reads around its tile: base heights, OSM areas,
    /// exclusion corridors.
    fn job_context(&self, key: RecKey) -> JobContext {
        let (lo, hi) = record_rect(key);
        let size = hi[0] - lo[0];
        let min = [lo[0] - CONTEXT_MARGIN_M, lo[1] - CONTEXT_MARGIN_M];
        let span = size + 2.0 * CONTEXT_MARGIN_M;
        let areas = self.trail_state.areas.as_deref();
        let raster = areas.map(|a: &OsmAreas| {
            let pad = 8.0;
            let n = ((size + 2.0 * pad) / GRID_STEP_M).ceil() as usize;
            a.rasterize([lo[0] - pad, lo[1] - pad], GRID_STEP_M, n, n)
        });
        let mut field = ExclusionField::new(lo, hi);
        // Trails, even when the layer is hidden (L), and the ways of the
        // trails extract that are roads or tracks.
        let trails = &self.trail_state;
        for (index, bounds) in trails.footprints.iter().enumerate() {
            if !bounds.near(lo, hi) {
                continue;
            }
            let trail = &trails.trails[index];
            let points = &trails.world[index];
            let line: Vec<[f64; 2]> = points
                .iter()
                .map(|p| [f64::from(p[0]), f64::from(p[2])])
                .collect();
            let kind = if is_path_like(&trail.highway) {
                ExclusionKind::Trail
            } else {
                ExclusionKind::Road
            };
            field.add_polyline(kind, &line);
        }
        if let Some(areas) = areas {
            for (highway, line) in &areas.roads {
                let kind = if is_path_like(highway) {
                    ExclusionKind::Trail
                } else {
                    ExclusionKind::Road
                };
                field.add_polyline(kind, line);
            }
            for lake in areas.polygons_near(AreaKind::Water, lo, hi, 40.0) {
                field.add_lake(lake);
            }
        }
        for refuge in &self.refuge_state.refuges {
            let (x, y) = self.layout.projection.to_local(refuge.lon, refuge.lat);
            field.add_point(ExclusionKind::Refuge, [x, y]);
        }
        for track in &self.track_state.tracks {
            for part in &track.world {
                let line: Vec<[f64; 2]> = part
                    .iter()
                    .map(|p| [f64::from(p[0]), f64::from(p[2])])
                    .collect();
                field.add_polyline(ExclusionKind::Gpx, &line);
            }
        }
        JobContext {
            heights: LazyGrid::new(min, span),
            areas: raster,
            field,
        }
    }

    fn nearby_pass(&self) -> Option<(&'static crate::proximity::Pass, glam::Vec2)> {
        let cam = self.camera.position;
        crate::proximity::PASSES.iter().find_map(|pass| {
            let (x, z) = self.layout.projection.to_local(pass.lon, pass.lat);
            let center = glam::Vec2::new(x as f32, z as f32);
            (center.distance_squared(glam::Vec2::new(cam.x, cam.z)) < 180. * 180.)
                .then_some((pass, center))
        })
    }

    /// Builds the instance lists: tiles in view, nearest first; per
    /// instance its LOD band (hysteresis) and the neighbouring band while it
    /// is in a fade window.
    fn rebin_vegetation(
        &mut self,
        lod: &LodDistances,
        density: f32,
        height: f32,
        view_proj: Mat4,
        clearing: Option<[f32; 2]>,
    ) {
        let cam = self.camera.position;
        let Some(gpu) = &self.gpu else { return };
        let stand = gpu.buildings.station.as_ref().map(|(a, _)| a.center);
        let fit_rocks = gpu.vegetation.runner_fade[3] > 2.;
        let matrix = view_proj.to_cols_array_2d();
        let mode = self.mode;
        let vis = [
            height_visibility(HeightGroup::Trees, mode, height),
            height_visibility(HeightGroup::Rocks, mode, height),
            height_visibility(HeightGroup::Neves, mode, height),
        ];
        let mut lists: Vec<Vec<VegInstance>> = vec![Vec::new(); SLOTS];
        let mut total = 0usize;
        if vis[1] > 0. && !self.trail_state.world.is_empty() {
            if let Some((pass, center)) = self.nearby_pass() {
                self.trail_snap_index();
                let stride = self.relief.stride();
                let ground = |x, z| {
                    super::app_trail::drawn_ground(
                        &self.layout,
                        &self.heights,
                        &self.trail.drawn,
                        stride,
                        x,
                        z,
                    )
                };
                let tier = self.vegetation_tier();
                let mut place = |stone: crate::proximity::Stone| {
                    let p = center + stone.at;
                    let (x, z) = (p.x as f64, p.y as f64);
                    let size = stone.width;
                    if self.trail.adventure.is_some() && self.waterways.obstructs_ford(p, size) {
                        return;
                    }
                    if total >= MAX_INSTANCES
                        || clearing.is_some_and(|c| p.distance(glam::Vec2::from(c)) < 12. + size)
                        || self
                            .vegetation
                            .camp
                            .is_some_and(|c| c.footprint.intersects(VegKind::Block, [x, z], size))
                        || self.trail_state.lakes.in_water(x, z)
                        || self.trail.snap_index.as_ref().is_some_and(|(_, idx)| {
                            if stone.variant.is_some() {
                                let clearance = if pass.ridge { 0.64 } else { 0.92 };
                                return idx
                                    .nearest([x, z], clearance + 0.69 * f64::from(size))
                                    .is_some();
                            }
                            // Cover the complete slab with overlapping clearance discs.
                            let axis = glam::Vec2::from_angle(stone.yaw) * size;
                            (-2..=2).any(|i| {
                                let q = p + axis * (i as f32 * 0.25);
                                idx.nearest([q.x as f64, q.y as f64], 0.92 + 0.40 * f64::from(size))
                                    .is_some()
                            })
                        })
                    {
                        return;
                    }
                    let Some(y) = ground(x, z) else {
                        return;
                    };
                    let r = f64::from(size) * 0.4;
                    let slope = |dx, dz| {
                        ((ground(x + dx, z + dz).unwrap_or(y)
                            - ground(x - dx, z - dz).unwrap_or(y))
                            / (2. * r as f32))
                            .clamp(-1., 1.)
                    };
                    let large = stone.variant.is_none() && size >= 7.;
                    let shear = if large { 0.52 } else { 1. };
                    let burial = if large { 0.12 } else { 0.045 };
                    let shade = stone.shade;
                    let grey = 105 + (shade * 36.) as u8;
                    lists[stone.variant.map_or(CLIFF_SLOT, |v| 27 + v)].push(VegInstance {
                        pos: [p.x, y - size * burial, p.y],
                        a: [size, stone.yaw, shade, 0.],
                        // Negative model IDs encode the vertical scale for these blocks only.
                        b: [
                            shear * slope(r, 0.),
                            shear * slope(0., r),
                            shade,
                            -stone.stretch,
                        ],
                        tint: [grey + 5, grey, grey + 12, 255],
                    });
                    total += 1;
                };
                pass.visit(tier, &mut place);
                pass.cornices(tier, place);
            }
        }
        let state = &mut self.vegetation;
        let mut order: Vec<(f64, RecKey)> = state
            .records
            .iter()
            .filter(|(key, rec)| {
                let (lo, hi) = record_rect(**key);
                !rec.items.is_empty()
                    && box_in_frustum(
                        &matrix,
                        [lo[0] as f32 - 30.0, rec.lo - 40.0, lo[1] as f32 - 30.0],
                        [hi[0] as f32 + 30.0, rec.hi + 40.0, hi[1] as f32 + 30.0],
                    )
            })
            .map(|(key, _)| {
                (
                    rect_distance(record_rect(*key), f64::from(cam.x), f64::from(cam.z)),
                    *key,
                )
            })
            .collect();
        order.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)));
        let mut reach = lod.trees[2];
        let h = HYSTERESIS;
        let cinema = crate::relief::cinematic() && height < 45.;
        let distant_cap = if cinema {
            MAX_INSTANCES.saturating_sub(20000)
        } else {
            MAX_INSTANCES
        };
        'tiles: for (_, key) in order {
            let Some(rec) = state.records.get_mut(&key) else {
                continue;
            };
            for i in 0..rec.items.len() {
                if rec.keys[i] >= density {
                    break;
                }
                let mut inst = rec.items[i];
                let model = inst.b[3] as u8;
                let group = match group_of(model) {
                    HeightGroup::Trees => 0,
                    HeightGroup::Rocks => 1,
                    HeightGroup::Neves => 2,
                };
                let inside = |x, z, radius: f32| {
                    let dx = inst.pos[0] - x;
                    let dz = inst.pos[2] - z;
                    dx * dx + dz * dz < radius * radius
                };
                if inst.b[2] >= vis[group]
                    || state
                        .camp
                        .is_some_and(|c| c.hides(model, inst.pos, inst.a[0], inst.b[0]))
                    || (group != 2
                        && (crate::buildings::parking::clearing(inst.pos[0], inst.pos[2])
                            || clearing.is_some_and(|[x, z]| inside(x, z, 9.))
                            || stand.is_some_and(|p| inside(p.x, p.z, 8.))))
                {
                    continue;
                }
                // A rapid descent from the phone's drone can bring the lens
                // right up to a rock before the background tile has snapped.
                // Fit only the foreground draw instances to the live mesh.
                if group == 1 && fit_rocks && inside(cam.x, cam.z, 32.) {
                    let Some(h) = super::app_trail::drawn_ground(
                        &self.layout,
                        &self.heights,
                        &self.trail.drawn,
                        self.relief.stride(),
                        f64::from(inst.pos[0]),
                        f64::from(inst.pos[2]),
                    ) else {
                        continue;
                    };
                    inst.pos[1] = h;
                }
                let d = glam::Vec3::from(inst.pos).distance(cam);
                if cinema && d > 250. && group == 0 && rec.keys[i] > density * (250. / d).powi(2) {
                    continue;
                }
                let (t, n) = thresholds(lod, model, inst.a[0]);
                let t = &t[..n];
                let s = match rec.states[i] {
                    u8::MAX => initial_state(d, t),
                    prev => update_state(d, prev, t),
                };
                rec.states[i] = s;
                inst.a[3] = f32::from(s);
                let mut bands: [Option<u8>; 2] = [None, None];
                if usize::from(s) < n {
                    bands[0] = Some(s);
                    let k = usize::from(s);
                    let w = fade_width(t[k]);
                    if k + 1 < n && d >= t[k] * (1.0 + h) - w - BIN_MARGIN_M {
                        bands[1] = Some(s + 1);
                    }
                }
                if s > 0 {
                    let k = usize::from(s - 1);
                    if d <= t[k] * (1.0 - h) + BIN_MARGIN_M {
                        bands[1] = bands[1].or(Some(s - 1));
                    }
                }
                if self.trail.adventure.is_some()
                    && kind_of_model(model) == VegKind::Block
                    && self
                        .waterways
                        .obstructs_ford(glam::Vec2::new(inst.pos[0], inst.pos[2]), inst.a[0])
                {
                    continue;
                }
                // Align attached rock to the visible triangle after LOD snapping.
                if rec.rule == PhotoRule::Cretes
                    && kind_of_model(model) == VegKind::Block
                    && inst.a[0] > 5.
                {
                    if bands[0].is_none() || inst.b[0] * inst.b[0] + inst.b[1] * inst.b[1] < 0.81 {
                        continue;
                    }
                    inst.a[1] = inst.b[1].atan2(inst.b[0])
                        + std::f32::consts::FRAC_PI_2
                        + (inst.a[2] - 0.5) * 0.22;
                    inst.b[3] = -(0.82 + 0.56 * inst.a[2]);
                    inst.pos[1] -= 0.1 * inst.a[0];
                    inst.b[0] *= 0.48;
                    inst.b[1] *= 0.48;
                    lists[CLIFF_SLOT].push(inst);
                    total += 1;
                } else {
                    for band in bands.into_iter().flatten() {
                        if let Some(slot) = slot_of(model, band) {
                            lists[slot].push(inst);
                            total += 1;
                        }
                    }
                }
                if total >= distant_cap {
                    if kind_of_model(model) == VegKind::Tree {
                        reach = reach.min(d);
                    }
                    break 'tiles;
                }
            }
        }
        state.river_stones.clear();
        // Reuse the three rock meshes and their LOD and instance budget.
        if vis[1] > 0. && total < MAX_INSTANCES {
            let stride = self.relief.stride();
            let steps = if self.trail.adventure.is_some() && !fit_rocks {
                let [x, _, z] = self.trail.feet;
                self.waterways
                    .stepping_stones(glam::vec2(x as f32, z as f32))
            } else {
                Vec::new()
            };
            let banks = self.waterways.rocks(glam::Vec2::new(cam.x, cam.z));
            for (step, (p, size, seed)) in steps
                .into_iter()
                .map(|r| (true, r))
                .chain(banks.into_iter().map(|r| (false, r)))
            {
                if total >= MAX_INSTANCES {
                    break;
                }
                let (x, z) = (p.x as f64, p.y as f64);
                if state
                    .camp
                    .is_some_and(|c| c.footprint.intersects(VegKind::Block, [x, z], size))
                    || self.trail_state.lakes.in_water(x, z)
                {
                    continue;
                }
                if !step
                    && self.trail.snap_index.as_ref().is_some_and(|(_, idx)| {
                        idx.nearest([x, z], 1. + 0.5 * size as f64).is_some()
                    })
                {
                    continue;
                }
                let Some(y) = super::app_trail::drawn_ground(
                    &self.layout,
                    &self.heights,
                    &self.trail.drawn,
                    stride,
                    x,
                    z,
                ) else {
                    continue;
                };
                // Keep the mesh and the foot placement on the same small cobbles.
                let size = if !step
                    && self.trail.adventure.is_some()
                    && self.waterways.obstructs_ford(p, size)
                {
                    0.14 + 0.10 * seed
                } else {
                    size
                };
                let variant = (seed * 3.) as usize % 3;
                let [fx, _, fz] = self.trail.feet;
                if p.distance_squared(glam::vec2(fx as f32, fz as f32)) < 36. {
                    state
                        .river_stones
                        .push(crate::adventure_ground::Stone::block(
                            glam::vec3(p.x, y, p.y),
                            size,
                            variant,
                            seed,
                            detailed_landscape(),
                        ));
                }
                lists[27 + variant].push(VegInstance {
                    pos: [p.x, y, p.y],
                    a: [size, seed * 25., seed, 0.],
                    b: [0., 0., seed, (MODEL_BLOCK + variant as u8) as f32],
                    tint: [113, 118, 123, 255],
                });
                total += 1;
            }
        }
        let mut stones = 0;
        if !crate::ortho::illustrated() && height < 45. && vis[1] > 0. {
            // Align previously generated blocks and stems with the visual surface,
            // without mutating placement records used for gameplay.
            for inst in lists.iter_mut().flatten() {
                let [x, _, z] = inst.pos;
                if let Some((h, _)) = self.relief.refined_sample(glam::Vec2::new(x, z)) {
                    inst.pos[1] += h - super::app_trail::drawn_ground(
                        &self.layout,
                        &self.heights,
                        &self.trail.drawn,
                        self.relief.stride(),
                        x.into(),
                        z.into(),
                    )
                    .unwrap_or(h);
                }
            }
            stones = self.scatter_gravel(&mut lists, MAX_INSTANCES.saturating_sub(total), clearing);
            total += stones;
        }
        self.relief.lidar.stones = stones;
        // Fill only the remaining instance budget, after all existing layers.
        if self.tufts_enabled(height) && total < MAX_INSTANCES {
            total += self.add_tufts(&mut lists, density, MAX_INSTANCES - total);
        }
        // Clear only decorative draw instances under the fabric. The DEM,
        // terrain flags, tree survey and source tile records remain intact.
        if let Some(strip) = self.vegetation.strip {
            // A crown on the uphill side can hide the entire wing. Clear
            // the same fixed strip in every tree LOD, including impostors.
            for trees in &mut lists[..27] {
                let before = trees.len();
                trees.retain(|v| {
                    let radius = (0.5 * v.b[0]).max(0.16 * v.a[0]);
                    strip.clearance(v.pos) > radius + 1.5
                });
                total -= before - trees.len();
            }
            for slot in [27, 28, 29, 30, CLIFF_SLOT, PEBBLE_SLOT, SHRUB_SLOT, LOG] {
                let items = &mut lists[slot];
                let before = items.len();
                items.retain(|v| strip.clearance(v.pos) > 0.75 * v.a[0]);
                total -= before - items.len();
            }
            for slot in [TUFT_SLOT, FLOWER_SLOT, UNDERSTORY_SLOT] {
                for plant in &mut lists[slot] {
                    let gap = strip.clearance(plant.pos);
                    plant.a[0] *= 0.025 + 0.975 * gap.clamp(0., 1.);
                }
            }
        }
        // Re-bin only substantial foreground stones. Geometry changes neither
        // their coordinates nor the collision and trail records.
        if detailed_landscape() && self.mobile.is_none() {
            let (base, detail) = lists.split_at_mut(BOULDER);
            for group in &mut base[27..30] {
                group.retain(|stone| {
                    let [x, _, z] = stone.pos;
                    if stone.a[0] < 0.25
                        || (x - cam.x).powi(2) + (z - cam.z).powi(2)
                            > self.relief.lidar.budget.radius.min(40.).powi(2)
                    {
                        return true;
                    }
                    let pick = crate::lidar::noise((x * 32.) as i32, (z * 32.) as i32, 97);
                    if pick > 0.63 {
                        return true;
                    }
                    detail[usize::from(pick > 0.37)].push(*stone);
                    false
                });
            }
        }
        let state = &mut self.vegetation;
        state.trail_stones.clear();
        state.logs.clear();
        if self.trail.adventure.is_some() && vis[1] > 0. && !fit_rocks {
            let [x, _, z] = self.trail.feet;
            let at = glam::Vec2::new(x as f32, z as f32);
            let detailed = detailed_landscape();
            let distance = |p: glam::Vec3| at.distance_squared(glam::Vec2::new(p.x, p.z));
            for item in &lists[LOG] {
                let base = glam::Vec3::from(item.pos);
                if distance(base) < 36. {
                    state.logs.push(crate::adventure_ground::Log {
                        base,
                        length: item.a[0],
                        yaw: item.a[1],
                        slope: glam::vec2(item.b[0], item.b[1]),
                    });
                }
            }
            for slot in [27, 28, 29, PEBBLE_SLOT, BOULDER, SLAB] {
                for item in &lists[slot] {
                    let size = item.a[0];
                    let base = glam::Vec3::from(item.pos);
                    if !((0.045..=0.38).contains(&size) || (0.65..=3.1).contains(&size))
                        || distance(base) > 36.
                        || item.b[3] < 0.
                    {
                        continue;
                    }
                    state
                        .trail_stones
                        .push(crate::adventure_ground::Stone::block(
                            base,
                            size,
                            (item.b[3] as u8).saturating_sub(MODEL_BLOCK) as usize,
                            item.a[2],
                            detailed && slot != PEBBLE_SLOT,
                        ));
                }
            }
            // Bound the per-step search even in dense scree.
            state
                .trail_stones
                .sort_unstable_by(|a, b| distance(a.base).total_cmp(&distance(b.base)));
            state.trail_stones.truncate(80);
        }
        let mut flat: Vec<VegInstance> = Vec::with_capacity(total);
        for (slot, list) in lists.iter().enumerate() {
            let first = flat.len();
            // The local light pass needs only nearby instances. Keep its
            // prefix contiguous so no second copy of the scene is needed.
            let casters = if cinema
                && (slot < 12 || (27..=29).contains(&slot) || (BOULDER..=LOG).contains(&slot))
            {
                let near = |item: &&VegInstance| {
                    glam::Vec3::from(item.pos).distance_squared(cam) < 65. * 65.
                };
                flat.extend(list.iter().filter(near).copied());
                let n = flat.len() - first;
                flat.extend(list.iter().filter(|item| !near(item)).copied());
                n
            } else {
                flat.extend_from_slice(list);
                0
            };
            state.slots[slot] = Slot {
                casters: casters as u32,
                first: first as u32,
                count: list.len() as u32,
            };
        }
        state.instances = total;
        state.tree_reach_m = reach;
        let center = self
            .ground_focus()
            .to_array()
            .map(|v| (v * 2.).round() * 0.5);
        let Some(gpu) = &mut self.gpu else { return };
        gpu.set_vegetation_instances(&flat);
        let detailed = detailed_landscape();
        let range = if detailed {
            15.5
        } else {
            lod.block_shadow.min(58.)
        };
        if vis[1] > 0. && range > 0. {
            let mut pixels = vec![0; 2 * crate::illustration::CONTACT_SIDE.pow(2)];
            let mut active = false;
            for slot in [27, 28, 29, CLIFF_SLOT, PEBBLE_SLOT, BOULDER, SLAB, LOG] {
                for stone in &lists[slot] {
                    if stone.b[2] >= vis[1]
                        || stone.a[0]
                            < if detailed {
                                0.05
                            } else if crate::ortho::illustrated() {
                                0.65
                            } else {
                                0.25
                            }
                        || glam::Vec3::from(stone.pos).distance_squared(cam) > (range + 12.).powi(2)
                    {
                        continue;
                    }
                    let scale = if detailed { 4. } else { 1. };
                    crate::illustration::stamp_contact(
                        &mut pixels,
                        [
                            (stone.pos[0] - center[0]) * scale,
                            (stone.pos[2] - center[1]) * scale,
                        ],
                        stone.a[0] * scale,
                        stone.a[1],
                        slot == CLIFF_SLOT,
                    );
                    active = true;
                }
            }
            if detailed {
                // In photo mode green is free for the canopy mask.
                pixels.iter_mut().skip(1).step_by(2).for_each(|p| *p = 0);
                for tree in lists[..12].iter().flatten() {
                    if tree.b[2] < vis[0] {
                        crate::cinema::canopy(
                            &mut pixels,
                            [tree.pos[0] - center[0], tree.pos[2] - center[1]],
                            tree.a[0],
                            tree.b[0],
                            tree.a[1],
                        );
                        active = true;
                    }
                }
            }
            gpu.set_contacts(center, if active { range } else { 0. }, &pixels, detailed);
        } else {
            gpu.set_contacts(center, 0., &[], false);
        }
    }

    fn scatter_gravel(
        &self,
        lists: &mut [Vec<VegInstance>],
        budget: usize,
        clearing: Option<[f32; 2]>,
    ) -> usize {
        use crate::lidar::{noise, width};
        use glam::Vec2;
        let stream = &self.relief.lidar;
        let limit = budget.min(stream.budget.stones);
        if limit == 0 {
            return 0;
        }
        let cam = self.camera.position;
        let center = Vec2::new(cam.x, cam.z);
        let cinema = crate::relief::cinematic();
        let radius = if cinema {
            crate::relief::range().gravel()
        } else {
            stream.budget.radius
        };
        let mut segments = Vec::new();
        if let Some((_, idx)) = &self.trail.snap_index {
            for hit in idx.near([cam.x.into(), cam.z.into()], radius as f64 + 3.) {
                let s = idx.segment(hit.segment);
                let a = Vec2::new(s.a[0] as f32, s.a[1] as f32);
                let ab = Vec2::new(s.b[0] as f32, s.b[1] as f32) - a;
                segments.push((a, ab, ab.length_squared().max(0.0001).recip()));
            }
        }
        let mut added = 0;
        let detailed = detailed_landscape();
        let scale = if detailed && crate::relief::detail() == crate::lidar::Detail::Cinema {
            4.
        } else {
            2.
        };
        let cx = (center.x * scale).round() as i32;
        let cz = (center.y * scale).round() as i32;
        let edge = (radius * scale) as i32;
        // Walk square rings from the camera outward. A tight budget never
        // empties the foreground or draws only one side of the trail.
        for ring in 0..=edge {
            let step = if !cinema || ring <= 64 {
                1
            } else if ring > 224 {
                12
            } else if ring > 120 {
                6
            } else {
                3
            };
            if (cx - ring) % step != 0
                && (cx + ring) % step != 0
                && (cz - ring) % step != 0
                && (cz + ring) % step != 0
            {
                continue;
            }
            for offset in 0..(8 * ring).max(1) {
                let side = (ring * 2).max(1);
                let t = offset % side - ring;
                let (dx, dz) = match offset / side {
                    0 => (t, -ring),
                    1 => (ring, t),
                    2 => (-t, ring),
                    _ => (-ring, -t),
                };
                let x = cx + dx;
                let z = cz + dz;
                if x % step != 0 || z % step != 0 {
                    continue;
                }
                let rand = |seed| noise(x, z, seed);
                let p = Vec2::new(
                    x as f32 + rand(1) * 0.84 - 0.42,
                    z as f32 + rand(2) * 0.84 - 0.42,
                ) / scale;
                if p.distance_squared(center) > radius * radius {
                    continue;
                }
                let mut gap2 = 9.0_f32;
                for &(a, ab, inv) in &segments {
                    let ap = p - a;
                    gap2 = gap2.min((ap - ab * (ap.dot(ab) * inv).clamp(0., 1.)).length_squared());
                }
                let gap = gap2.sqrt();
                let (bump, cover) = stream
                    .patch_at(p)
                    .map_or((0., 0), |patch| (patch.detail(p), patch.at(p).1));
                // The tread uses the density of the selected preset. Thin out the rest of the
                // lattice before querying the LiDAR residual and water masks.
                let chance = if detailed {
                    crate::cinema::stone_chance(gap, cover, cam.y, p.distance(center))
                } else if gap < 1.3 {
                    0.68
                } else if cover == 2 || cam.y > 2320. {
                    0.32
                } else {
                    0.095
                };
                if cover >= 3
                    || (rand(3) > chance && (bump < 0.13 || (detailed && rand(11) > 0.16)))
                {
                    continue;
                }
                let at = [p.x as f64, p.y as f64];
                let Some((h, normal)) = self.rendered_surface(at[0], at[1]) else {
                    continue;
                };
                if normal.y < 0.52 {
                    continue;
                }
                // Occasional embedded stones within a boot's reach of the centre.
                // Keep their density independent of the gravel lattice resolution.
                let foothold = (0.08..0.49).contains(&gap)
                    && (cover == 2 || h > 2100.)
                    && rand(13) < 0.62 / (scale * scale);
                let size = if foothold {
                    0.25 + 0.11 * rand(4)
                } else if detailed {
                    crate::cinema::stone_width(gap, bump, rand(4), rand(10))
                } else {
                    width(gap, bump, rand(4))
                };
                if crate::buildings::parking::clearing(p.x, p.y)
                    || clearing.is_some_and(|c| p.distance(Vec2::from(c)) < 12. + size)
                    || self
                        .vegetation
                        .camp
                        .is_some_and(|c| c.footprint.overlaps(at, size as f64))
                    || self.waterways.obstructs_ford(p, size)
                    || self.trail_state.lakes.in_water(at[0], at[1])
                    || self
                        .trail_state
                        .areas
                        .as_ref()
                        .is_some_and(|a| a.flags_at(at[0], at[1]).glacier)
                {
                    continue;
                }
                let variant = (rand(5) * 3.) as u8;
                let tone = 85 + (rand(6) * 87.) as u8;
                let pebble = detailed && size < 0.14;
                let slot = if pebble {
                    PEBBLE_SLOT
                } else {
                    27 + variant as usize
                };
                let mut stone = VegInstance {
                    pos: [p.x, h - size * 0.055, p.y],
                    a: [size, rand(7) * std::f32::consts::TAU, rand(8), 0.],
                    b: [0., 0., rand(9), (MODEL_BLOCK + variant) as f32],
                    tint: [tone + 7, tone + 3, tone, 255],
                };
                if detailed {
                    stone.pos[1] = h + size * if pebble { -0.025 } else { 0.036 };
                    stone.b[0] = -normal.x / normal.y * 0.55;
                    stone.b[1] = -normal.z / normal.y * 0.55;
                    stone.tint = [
                        tone + 26,
                        tone + 23,
                        tone + 12 + (rand(12) * 25.) as u8,
                        255,
                    ];
                }
                if foothold {
                    // The same exposed crown is used by the adventure pose solver.
                    stone.a[2] *= 0.6;
                    stone.pos[1] = h - size * 0.055;
                }
                lists[slot].push(stone);
                added += 1;
                if added >= limit {
                    return added;
                }
            }
        }
        added
    }

    fn tufts_enabled(&self, height: f32) -> bool {
        (self.mode == CameraMode::Trail
            || (!crate::ortho::illustrated()
                && matches!(self.mode, CameraMode::Ground | CameraMode::Flight)))
            && (height < 14.
                || (crate::relief::school_cover()
                    && self.paraglider_pose().is_some_and(|f| f.clearance_m < 5.)))
            && (self.vegetation_tier() < 3 || detailed_landscape())
            && self.relief.level > 0
    }

    fn ground_focus(&self) -> glam::Vec2 {
        let cam = self.camera.position;
        let eye = glam::Vec2::new(cam.x, cam.z);
        if crate::relief::school_cover() {
            let [x, _, z] = self.trail.feet;
            let pilot = glam::Vec2::new(x as f32, z as f32);
            crate::cinema::launch_focus(eye, pilot, self.mobile.is_some())
        } else {
            eye
        }
    }

    fn tuft_range(&self) -> f32 {
        if crate::relief::cinematic() {
            return crate::relief::range().grass();
        }
        if !crate::ortho::illustrated() && self.mobile.is_none() {
            return crate::cinema::grass_range(crate::relief::detail(), self.vegetation_tier());
        }
        match self.vegetation_tier() {
            0 => TUFT_RANGE_M,
            1 => 14.,
            _ => 11.,
        }
    }

    /// World-anchored clumps clipped by distance in the shader. Include a margin
    /// for movement until the next rebin. Sample the *drawn* DEM triangles.
    fn add_tufts(&self, lists: &mut [Vec<VegInstance>], density: f32, budget: usize) -> usize {
        use crate::illustration::{meadow_plant, Plant};
        let mut added = 0;
        let density = if self.vegetation_tier() == 2 && !detailed_landscape() {
            density * 0.68
        } else {
            density
        };
        // Preserve the regulator's range and density. Even its small
        // patches must cover the pilot as the chase camera pulls away.
        let focus = self.ground_focus();
        let cam = glam::Vec3::new(focus.x, self.camera.position.y, focus.y);
        if cam.y > 2650. {
            return 0;
        }
        let drawn = self.drawn_set();
        let stride = self.relief.stride();
        let height = |x: f32, z: f32| {
            drawn_height(
                &self.layout,
                &self.heights,
                &drawn,
                stride,
                x as f64,
                z as f64,
            )
        };
        let edge = (self.tuft_range() + REBIN_MOVE_M).ceil() as i32;
        let (cx, cz) = (cam.x.floor() as i32, cam.z.floor() as i32);
        let realistic = !crate::ortho::illustrated();
        let detailed = detailed_landscape();
        let shade = (detailed && self.mobile.is_none()).then(|| {
            crate::nature::Shade::from_crowns(
                glam::Vec2::new(cam.x, cam.z),
                edge,
                lists[..12]
                    .iter()
                    .flatten()
                    .map(|tree| (glam::Vec2::new(tree.pos[0], tree.pos[2]), tree.b[0])),
            )
        });
        let factor = if !detailed {
            1
        } else if crate::relief::detail() == crate::lidar::Detail::Cinema {
            4
        } else {
            2
        };
        let (cx, cz, edge) = (cx * factor, cz * factor, edge * factor);
        let mut segments = Vec::new();
        if realistic {
            if let Some((_, idx)) = &self.trail.snap_index {
                for hit in idx.near([cam.x.into(), cam.z.into()], self.tuft_range() as f64 + 5.) {
                    let s = idx.segment(hit.segment);
                    let a = glam::Vec2::new(s.a[0] as f32, s.a[1] as f32);
                    let ab = glam::Vec2::new(s.b[0] as f32, s.b[1] as f32) - a;
                    segments.push((a, ab, ab.length_squared().max(0.0001).recip()));
                }
            }
        }
        let cinema = crate::relief::cinematic();
        let launch = crate::relief::school_detail();
        for (x, z) in crate::cinema_range::meadow(cx, cz, edge, cinema) {
            if detailed && (!cinema || (x - cx).abs().max((z - cz).abs()) <= 88) {
                let dx = (x as f32 + 0.5) / factor as f32 - focus.x;
                let dz = (z as f32 + 0.5) / factor as f32 - focus.y;
                if !crate::cinema::keep_grass(dx * dx + dz * dz, x, z) {
                    continue;
                }
            }
            let Some([x, z, size, yaw, rank]) =
                crate::illustration::tuft_at(x, z, if detailed { density * 0.95 } else { density })
            else {
                continue;
            };
            let (x, z) = (x / factor as f32, z / factor as f32);
            if (x - cam.x).powi(2) + (z - cam.z).powi(2) > (edge * edge / (factor * factor)) as f32
                || crate::buildings::parking::clearing(x, z)
            {
                continue;
            }
            if self
                .vegetation
                .camp
                .is_some_and(|c| c.footprint.overlaps([x as f64, z as f64], size as f64))
            {
                continue;
            }
            let p = glam::Vec2::new(x, z);
            let gap = segments
                .iter()
                .map(|&(a, ab, inv)| {
                    let ap = p - a;
                    (ap - ab * (ap.dot(ab) * inv).clamp(0., 1.)).length_squared()
                })
                .fold(9.0_f32, f32::min)
                .sqrt();
            if gap
                < (if detailed {
                    0.68 + 0.12 * rank
                } else {
                    0.72 + 0.29 * rank
                })
            {
                continue;
            }
            if realistic
                && self
                    .relief
                    .lidar
                    .patch_at(glam::Vec2::new(x, z))
                    .is_some_and(|p| p.at(glam::Vec2::new(x, z)).1 >= 2)
            {
                continue;
            }
            if detailed {
                let Some((y, n)) = self.rendered_surface(x.into(), z.into()) else {
                    continue;
                };
                if n.y < 0.58
                    || y > 2220. + 330. * rank
                    || self.trail_state.lakes.in_water(x.into(), z.into())
                    || self
                        .trail_state
                        .areas
                        .as_ref()
                        .is_some_and(|a| a.flags_at(x.into(), z.into()).glacier)
                {
                    continue;
                }
                let (mut h, mut tint) = crate::cinema::clump(x, z, size, rank, gap);
                let cover = shade.as_ref().map_or(0., |grid| grid.at(x, z));
                if cover > 0. {
                    h *= 1. - 0.54 * cover;
                    for (ch, target) in tint[..3].iter_mut().zip([47., 85., 43.]) {
                        *ch = (f32::from(*ch) * (1. - 0.82 * cover) + target * 0.82 * cover) as u8;
                    }
                }
                if launch {
                    // Short alpine turf leaves the spread canopy visible.
                    h *= 0.75;
                } else if cinema {
                    h *= 1. + 0.65 * ((x - cam.x).hypot(z - cam.z) / 50.).min(1.);
                }
                let species = crate::lidar::noise((x * 40.) as i32, (z * 40.) as i32, 18);
                let marker = self.mobile.is_none()
                    && (1.3..1.85).contains(&gap)
                    && n.y > 0.89
                    && species > 0.998
                    && self.vegetation.camp.is_none();
                let fern = cover > 0.34
                    && y < 2140.
                    && n.y > 0.72
                    && gap > 1.3
                    && species < (0.008 + 0.026 * cover)
                    && self.vegetation.camp.is_none();
                let stump = fern && species < 0.005 && gap > 1.6 && n.y > 0.82;
                let (slot, h) = if marker {
                    (SHRUB_SLOT, 0.91 + 0.12 * rank)
                } else if self.mobile.is_none()
                    && species < 0.0015 + 0.001 * cover
                    && gap > 2.2
                    && n.y > 0.88
                    && y < 2140.
                    && self.vegetation.camp.is_none()
                {
                    (LOG, 1.15 + 0.93 * rank)
                } else if fern {
                    (UNDERSTORY_SLOT, 0.84 + 0.54 * rank)
                } else if self.mobile.is_none() && species < 0.018 && gap > 0.96 && y < 2350. {
                    (FLOWER_SLOT, 0.12 + 0.13 * rank)
                } else {
                    (TUFT_SLOT, h)
                };
                lists[slot].push(VegInstance {
                    pos: [x, y - 0.012, z],
                    a: [h, yaw, f32::from(slot == UNDERSTORY_SLOT && stump), 0.],
                    b: [-n.x / n.y, -n.z / n.y, 0., 0.],
                    tint,
                });
                added += 1;
                if added == budget {
                    return added;
                }
                continue;
            }
            let Some(y) = height(x, z) else {
                continue;
            };
            if y > 2600. {
                continue;
            }
            let (Some(hx), Some(hz)) = (height(x + 1., z), height(x, z + 1.)) else {
                continue;
            };
            let (dx, dz) = (hx - y, hz - y);
            let growth = crate::illustration::grass_growth(y, dx, dz, rank);
            if growth <= 0. {
                continue;
            }
            let (slot, scale, tint) = if realistic {
                let gold = (rank * 48.) as u8;
                (
                    TUFT_SLOT,
                    0.72,
                    [104 + gold, 122 + gold / 2, 50 + gold / 2, 255],
                )
            } else {
                match meadow_plant(x, z, y, dx * dx + dz * dz) {
                    Plant::Grass => (TUFT_SLOT, 1.32, [171, 183, 83, 255]),
                    Plant::Flower(color) => (FLOWER_SLOT, 1.32, color),
                    Plant::Shrub => (SHRUB_SLOT, 1.85, [62, 113, 70, 255]),
                }
            };
            lists[slot].push(VegInstance {
                pos: [
                    x,
                    self.relief
                        .lidar
                        .sample(glam::Vec2::new(x, z))
                        .map_or(y, |s| s.0),
                    z,
                ],
                a: [size * growth * scale, yaw, 0., 0.],
                b: [dx, dz, 0., 0.],
                tint,
            });
            added += 1;
            if added == budget {
                return added;
            }
        }
        added
    }

    /// The regulator's degradation tier (US-30 turns the wind off from 2).
    pub(super) fn vegetation_tier(&self) -> u8 {
        self.vegetation.regulator.step()
    }

    /// Per-frame uniforms of the draws, and the understory of the terrain.
    fn vegetation_draws(&mut self, lod: &LodDistances, height: f32, density: f32, view_proj: Mat4) {
        let mode = self.mode;
        let vis = |g| height_visibility(g, mode, height);
        // US-30: the wind widens the sway (1 when calm, and from the
        // regulator's tier 2 on).
        let sway = if self.vegetation.reduced_motion {
            0.0
        } else {
            self.weather_sway(self.vegetation.regulator.step())
        };
        let illustrated = crate::ortho::illustrated();
        let tuft_range = self.tuft_range();
        let focus = self.ground_focus();
        let Some(gpu) = &mut self.gpu else { return };
        let rock_focal = if illustrated {
            0.
        } else {
            crate::cinema::stone_focal_px(view_proj, gpu.height_px())
        };
        let mut draws = Vec::with_capacity(SLOTS);
        for (slot, s) in self.vegetation.slots.iter().enumerate() {
            // The GPU assigns uniform offsets in draw order. An empty list
            // has no shadow casters either, so it needs no uniform upload.
            if s.count == 0 {
                continue;
            }
            let (mesh, kind, band) = slot_info(slot, illustrated);
            let (thresholds, count, group, shadow, flatten) = match kind {
                DrawKind::Tree | DrawKind::Impostor => {
                    (lod.trees, 3.0, HeightGroup::Trees, lod.tree_shadow, 0.0)
                }
                DrawKind::Tuft => (
                    [tuft_range, focus.x, focus.y],
                    1.0,
                    HeightGroup::Trees,
                    0.0,
                    0.0,
                ),
                DrawKind::Snag => (
                    [lod.snags[0], lod.snags[1], 0.0],
                    2.0,
                    HeightGroup::Trees,
                    lod.tree_shadow,
                    0.0,
                ),
                DrawKind::Block => (
                    // The same pipeline also draws fallen logs and markers.
                    [
                        lod.big_blocks,
                        if matches!(slot, LOG | SHRUB_SLOT) {
                            0.
                        } else {
                            rock_focal
                        },
                        0.0,
                    ],
                    1.0,
                    HeightGroup::Rocks,
                    lod.block_shadow,
                    0.0,
                ),
                DrawKind::Clast => (
                    [lod.clasts[1], rock_focal, 0.0],
                    1.0,
                    HeightGroup::Rocks,
                    0.0,
                    lod.clasts[0],
                ),
                DrawKind::Neve => (
                    [lod.neves[1], 0.0, 0.0],
                    1.0,
                    HeightGroup::Neves,
                    0.0,
                    lod.neves[0],
                ),
            };
            draws.push(DrawCall {
                mesh,
                casters: s.casters,
                first: s.first,
                count: s.count,
                uniform: DrawUniform {
                    info: [kind as u8 as f32, f32::from(band), count, sway],
                    thresholds: [
                        thresholds[0],
                        thresholds[1],
                        thresholds[2],
                        if detailed_landscape() {
                            match slot {
                                0..=5 | 9..=17 | 21..=23 => 1.,
                                27..=29 | BOULDER | SLAB => 2.,
                                LOG => 5.,
                                FLOWER_SLOT => 6.,
                                SHRUB_SLOT => 7.,
                                UNDERSTORY_SLOT => 8.,
                                TUFT_SLOT => 3.,
                                PEBBLE_SLOT => 4.,
                                _ => 0.,
                            }
                        } else {
                            0.
                        },
                    ],
                    params: [vis(group), shadow, flatten, lod.small_blocks],
                    pad: [0.0; 4],
                },
            });
        }
        gpu.set_vegetation_draws(draws);
        gpu.vegetation.active = self.vegetation.instances > 0;
        // Understory: the photographed canopy darkens where 3D trees stand.
        let range = lod.trees[2].min(self.vegetation.tree_reach_m.max(lod.trees[1]));
        let strength = vis(HeightGroup::Trees) * density.min(1.0);
        gpu.understory = if strength > 0.0 && self.vegetation.instances > 0 {
            [strength, range, fade_width(range), 0.0]
        } else {
            [0.0; 4]
        };
    }

    fn publish_vegetation(
        &mut self,
        settings: pyren3d_terrain::vegetation::VegetationSettings,
        height: f32,
        visible: bool,
    ) {
        let sig = hash_of(&(
            settings.enabled,
            settings.density.key(),
            crate::ortho::current().stored_value(),
            visible,
        ));
        if !self.vegetation.frame_no.is_multiple_of(15) && sig == self.vegetation.published_sig {
            return;
        }
        self.vegetation.published_sig = sig;
        let state = &self.vegetation;
        let count =
            |slots: std::ops::Range<usize>| -> u32 { slots.map(|i| state.slots[i].count).sum() };
        let Some(gpu) = &self.gpu else { return };
        let active = gpu.vegetation.active;
        let (draw_calls, triangles) = if active {
            gpu.vegetation.stats()
        } else {
            (0, 0)
        };
        let mut kinds: HashMap<&str, usize> = HashMap::new();
        let mut stored = 0usize;
        for (key, rec) in &state.records {
            stored += rec.items.len();
            let name = match key.0 {
                JobKind::Trees => "trees",
                JobKind::Blocks => "blocks",
                JobKind::Neves => "neves",
                JobKind::Clasts => "scree",
            };
            *kinds.entry(name).or_default() += 1;
        }
        let snags_stored: usize = state
            .records
            .values()
            .flat_map(|r| r.items.iter())
            .filter(|i| i.b[3] as u8 == MODEL_SNAG)
            .count();
        let lod = state.lod;
        let json = serde_json::json!({
            "cinemaDistanceM": crate::relief::cinematic().then(||crate::relief::range().metres()),
            "enabled": settings.enabled,
            "density": settings.density.key(),
            "densityFactor": settings.density.factor(),
            "habillage": crate::ortho::current().stored_value(),
            "rule": match state.rule { Some(PhotoRule::Relief) => "relief", Some(PhotoRule::Cretes) => "cretes", _ => "photo" },
            "mode": self.mode.as_str(),
            "heightAboveGroundM": height,
            "visible": visible && active,
            "instances": {
                "trees": {
                    "full": if active { count(0..12) } else { 0 },
                    "simplified": if active { count(12..24) } else { 0 },
                    "impostor": if active { count(24..25) } else { 0 },
                },
                "snags": if active { count(25..27) } else { 0 },
                "blocks": if active { count(27..30) + count(BOULDER..LOG) + state.slots[CLIFF_SLOT].count + state.slots[PEBBLE_SLOT].count } else { 0 },
                "pebbles": if active { state.slots[PEBBLE_SLOT].count } else { 0 },
                "clasts": if active { count(30..31) } else { 0 },
                "neves": if active && !detailed_landscape() { count(31..32) } else { 0 },
                "understory": if active && detailed_landscape() {state.slots[UNDERSTORY_SLOT].count} else {0},
                "logs": if active { state.slots[LOG].count } else { 0 },
                "flowers": if active { state.slots[FLOWER_SLOT].count } else { 0 },
                "markers": if active && detailed_landscape() {state.slots[SHRUB_SLOT].count} else {0},
                "shrubs": if active && !detailed_landscape() { state.slots[SHRUB_SLOT].count } else { 0 },
                "grass": if active { state.slots[TUFT_SLOT].count } else { 0 },
                "total": if active { state.instances } else { 0 },
                "stored": stored,
                "snagsStored": snags_stored,
            },
            "drawCalls": draw_calls,
            "triangles": triangles,
            "tiles": {
                "generated": state.records.len(),
                "byKind": kinds,
                "pending": state.queue.len() + usize::from(state.job.is_some()),
                "regenerating": state.regen.len(),
                "resnapPending": state.resnap.len(),
                "jobsDone": state.jobs_done,
            },
            "treeRangeM": if crate::relief::cinematic() {lod.map_or(0.,|l|l.trees[2])}else{state.range.range_m()},
            "treeRangeExtended": if crate::relief::cinematic() {lod.is_some_and(|l|l.trees[2]>1500.)}else{state.range.extended()},
            "distances": lod.map(|l| serde_json::json!({
                "trees": l.trees, "snags": l.snags, "bigBlocks": l.big_blocks,
                "smallBlocks": l.small_blocks, "clasts": l.clasts, "neves": l.neves,
                "treeShadow": l.tree_shadow, "blockShadow": l.block_shadow,
            })),
            "treeReachM": state.tree_reach_m,
            "regulator": {
                "step": state.regulator.step(),
                "p90Ms": state.regulator.p90(),
                "floor400": state.regulator.floor_range(),
                "message": state.regulator.simplified().then_some(SIMPLIFIED_MESSAGE),
            },
            "understory": gpu.understory,
            "photoGrids": gpu.ortho.photo_grids.len(),
            "photoGridBytes": gpu.ortho.photo_grids.bytes(),
            "classifyBacklog": gpu.ortho.classify_backlog(),
            "osmAreas": self.trail_state.areas.as_ref().map(|a| serde_json::json!({
                "water": a.count(AreaKind::Water),
                "glacier": a.count(AreaKind::Glacier),
                "scree": a.count(AreaKind::Scree),
                "bareRock": a.count(AreaKind::BareRock),
                "forest": a.count(AreaKind::Forest) + a.count(AreaKind::Wood),
                "roads": a.roads.len(),
            })),
            "gpuBytes": gpu.vegetation.bytes(),
            "cpuMsAvg": state.gen_ms,
            "reducedMotion": state.reduced_motion,
        });
        page::publish_info(json.to_string());
    }
}

/// Sets every instance on the drawn terrain surface (no element floats).
fn snap_record(
    rec: &mut Record,
    layout: &QuadtreeLayout,
    heights: &HashMap<TileId, Vec<u16>>,
    drawn: &HashSet<TileId>,
    stride: u32,
) {
    rec.lo = f32::INFINITY;
    rec.hi = f32::NEG_INFINITY;
    for inst in &mut rec.items {
        let (x, z) = (f64::from(inst.pos[0]), f64::from(inst.pos[2]));
        if let Some(h) = drawn_height(layout, heights, drawn, stride, x, z) {
            inst.pos[1] = h;
            // The coarse placement gradient can leave a satellite stone
            // hanging above the finer DEM. Tilt the entire cluster to the
            // drawn triangles at its footprint, only when tiles change.
            if rec.rule == PhotoRule::Cretes && kind_of_model(inst.b[3] as u8) == VegKind::Block {
                let r = f64::from(inst.a[0]) * 0.5;
                let sample = |dx, dz| {
                    drawn_height(layout, heights, drawn, stride, x + dx, z + dz).unwrap_or(h)
                };
                inst.b[0] = (sample(r, 0.) - sample(-r, 0.)) / inst.a[0];
                inst.b[1] = (sample(0., r) - sample(0., -r)) / inst.a[0];
            }
        }
        rec.lo = rec.lo.min(inst.pos[1]);
        rec.hi = rec.hi.max(inst.pos[1] + inst.a[0]);
    }
}
