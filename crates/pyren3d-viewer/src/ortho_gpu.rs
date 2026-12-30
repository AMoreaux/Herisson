//! PNOA orthophotos (US-17) on the GPU: one texture array of 256 px WMTS
//! tiles, one small uniform and bind group per drawn terrain tile, and the
//! fetches behind them. On the French side (US-17b) the IGN France tile of
//! the same key is fetched too and composited into the same layer.
//!
//! Tiles come from immutable JPEG ranges on CloudFront, with the original
//! WMTS endpoints as fallback (`fetch` with an
//! `AbortController`, at most `MAX_IN_FLIGHT` at once), are decoded with
//! `createImageBitmap`, read back through a 2D canvas, checked for the French
//! "no data" placeholder (coverage in alpha), mipmapped on the CPU, and
//! written into a layer. A layer is a whole texture, so clamping and mipmaps
//! never bleed between tiles and no gutter is needed. What to fetch, which
//! zoom, and what to evict are decided in `pyren3d_terrain::ortho`.
//!
//! IGN France (`pyren3d_terrain::ortho_fr`): only gaps in decoded PNOA tiles
//! reaching the French strip trigger a request for French imagery, with its
//! own pending map and `FetchHealth`, so its 404s and failures never pause
//! PNOA. A PNOA tile with no-data waits in `staged` for the French answer
//! (up to `FRENCH_WAIT_MS`, then it is shown alone and recomposited when the
//! French tile comes), and the composite (PNOA wins where it has photo)
//! fills the layer. A PNOA tile without no-data is uploaded at once.

use futures_util::future::{FutureExt, LocalBoxFuture, Shared};
use std::cell::RefCell;
use std::collections::{HashMap, HashSet, VecDeque};
use std::rc::Rc;

use pyren3d_terrain::vegetation::photo::{PhotoGridBuilder, PhotoGrids};
use pyren3d_terrain::vegetation::spec::{PLACEMENT_MAX_ZOOM, PLACEMENT_MIN_ZOOM};
use pyren3d_terrain::{
    composite_sources, detect_coverage, detect_french_coverage, downsample_rgba,
    french_credit_visible, french_url, mip_count, needs_french, ortho_label_halo, plan_frame,
    pnoa_credit_visible, tile_uniform, FetchHealth, FrenchResponse, GpuClass, LocalProjection,
    OrthoTileUniform, PlanParams, SlotCache, TerrainTileView, TileId, WmtsKey, WmtsRange, TILE_PX,
};
use wasm_bindgen::JsCast;
use wasm_bindgen_futures::JsFuture;

use crate::ortho;
use crate::ortho_archive::{mirrored_zoom, Archive, Entry, Photo, PhotoHealth, Source};

/// Requests in flight at once.
const MAX_IN_FLIGHT: usize = 6;
/// Decoded tiles written to the texture per frame.
const MAX_UPLOADS_PER_FRAME: usize = 4;
/// Texture budget, desktop and weaker GPUs.
const BUDGET_DESKTOP_BYTES: usize = 64 * 1024 * 1024;
const BUDGET_SMALL_BYTES: usize = 32 * 1024 * 1024;
/// Entry cap of the slot cache.
const MAX_ENTRIES: usize = 256;
/// A terrain tile's uniform is dropped after this many frames unseen.
const BINDING_TTL_FRAMES: u64 = 300;
/// A PNOA tile with no data waits this long for its French tile before it
/// is shown alone (and recomposited when the French tile comes).
const FRENCH_WAIT_MS: f64 = 1_500.0;
/// Decoded tiles kept on the CPU while their composite is incomplete.
const MAX_STAGED: usize = 64;
/// Uploaded tiles waiting for their classification (US-21).
const MAX_CLASSIFY_QUEUE: usize = 24;

/// A tile as uploaded, waiting to be classified for the vegetation.
struct ToClassify {
    key: WmtsKey,
    rgba: Vec<u8>,
    pnoa_alpha: Option<Vec<u8>>,
    builder: Option<PhotoGridBuilder>,
}

/// Rows of classification cells done between two budget checks.
const CLASSIFY_ROWS: usize = 8;

/// CDN failures only temporarily bypass the mirror. They never count against
/// the WMTS providers and stale requests never trigger a second download.
#[derive(Default)]
struct Mirror {
    index: Option<Shared<LocalBoxFuture<'static, Rc<Archive>>>>,
    retry_index_at: f64,
    health: [FetchHealth; 2],
    loaded: u32,
    failed: u32,
}

enum Outcome {
    Loaded {
        rgba: Vec<u8>,
        has_photo: bool,
        nodata_blocks: usize,
    },
    /// IGN France 404 « No data found »: outside its coverage.
    NoPhoto,
    Failed(String),
    Aborted,
}

/// A decoded PNOA tile, coverage in alpha.
struct PnoaPart {
    rgba: Vec<u8>,
    has_photo: bool,
}

/// A decoded PNOA tile with gaps that IGN France may fill.
struct Staged {
    pnoa: PnoaPart,
    /// `None`: no French answer yet. `Some(None)`: no French photo.
    french: Option<Option<Vec<u8>>>,
    /// When the PNOA part arrived (`performance.now()`).
    pnoa_at_ms: f64,
    /// The PNOA part is already in its layer, alone.
    uploaded: bool,
}

thread_local! {
    static MIRROR: RefCell<Mirror> = RefCell::new(Mirror::default());
    static INBOX: RefCell<Vec<(Source, WmtsKey, u64, Outcome)>> = const { RefCell::new(Vec::new()) };
    static CANVAS: RefCell<Option<web_sys::CanvasRenderingContext2d>> = const { RefCell::new(None) };
}

/// Bind group layout of group 1 of the terrain pipeline.
pub fn bind_group_layout(device: &wgpu::Device) -> wgpu::BindGroupLayout {
    device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
        label: Some("ortho"),
        entries: &[
            wgpu::BindGroupLayoutEntry {
                binding: 0,
                visibility: wgpu::ShaderStages::FRAGMENT,
                ty: wgpu::BindingType::Buffer {
                    ty: wgpu::BufferBindingType::Uniform,
                    has_dynamic_offset: false,
                    min_binding_size: None,
                },
                count: None,
            },
            wgpu::BindGroupLayoutEntry {
                binding: 1,
                visibility: wgpu::ShaderStages::FRAGMENT,
                ty: wgpu::BindingType::Texture {
                    sample_type: wgpu::TextureSampleType::Float { filterable: true },
                    view_dimension: wgpu::TextureViewDimension::D2Array,
                    multisampled: false,
                },
                count: None,
            },
            wgpu::BindGroupLayoutEntry {
                binding: 2,
                visibility: wgpu::ShaderStages::FRAGMENT,
                ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                count: None,
            },
        ],
    })
}

/// What the frame loop hands over once per frame.
pub struct OrthoFrame<'a> {
    pub projection: &'a LocalProjection,
    pub tiles: &'a [TerrainTileView],
    pub viewport_h_px: f64,
    pub fov_y_deg: f64,
    /// Frame clock of the shader (`params.x`), seconds.
    pub now_s: f32,
    /// `performance.now()`, for retries.
    pub now_ms: f64,
}

struct TileBinding {
    buffer: wgpu::Buffer,
    bind_group: wgpu::BindGroup,
    uniform: OrthoTileUniform,
    last_frame: u64,
}

pub struct OrthoGpu {
    layout: wgpu::BindGroupLayout,
    texture: wgpu::Texture,
    view: wgpu::TextureView,
    sampler: wgpu::Sampler,
    fallback: wgpu::BindGroup,
    bindings: HashMap<TileId, TileBinding>,
    cache: SlotCache,
    health: PhotoHealth,
    /// In flight, with the generation of the request.
    pending: HashMap<WmtsKey, (u64, web_sys::AbortController)>,
    generation: u64,
    /// Unbiased zoom per terrain tile, for hysteresis.
    zooms: HashMap<TileId, u8>,
    /// Grid drawn per terrain tile (may lag the wanted one on a zoom-out).
    shown: HashMap<TileId, WmtsRange>,
    /// Elevation range per terrain tile, for distances and culling.
    elevations: HashMap<TileId, (f32, f32)>,
    frame_no: u64,
    factor: f32,
    loaded_total: u64,
    nodata_tiles: u64,
    aborted: u64,
    last_error: Option<String>,
    bias: u8,
    wanted: usize,
    photo_on_screen: bool,
    class: GpuClass,
    /// IGN France requests in flight, and their own failure bookkeeping.
    fr_pending: HashMap<WmtsKey, (u64, web_sys::AbortController)>,
    fr_health: PhotoHealth,
    staged: HashMap<WmtsKey, Staged>,
    /// Layers whose composite takes some photo from IGN France.
    french_slots: HashSet<WmtsKey>,
    french_on_screen: bool,
    fr_loaded: u64,
    fr_nodata: u64,
    fr_aborted: u64,
    fr_last_error: Option<String>,
    /// US-21: classification of the photo layers the placement reads (the
    /// same composite the terrain shows), and the keys classified since the
    /// vegetation last asked.
    pub photo_grids: PhotoGrids,
    classify_queue: VecDeque<ToClassify>,
    classified: Vec<WmtsKey>,
}

impl OrthoGpu {
    pub fn new(device: &wgpu::Device, layout: wgpu::BindGroupLayout, class: GpuClass) -> Self {
        let narrow = web_sys::window()
            .and_then(|w| w.inner_width().ok())
            .and_then(|v| v.as_f64())
            .is_some_and(|w| w < 760.0);
        let small = narrow || matches!(class, GpuClass::Software | GpuClass::Integrated);
        let budget = if small {
            BUDGET_SMALL_BYTES
        } else {
            BUDGET_DESKTOP_BYTES
        };
        let mips = mip_count(TILE_PX);
        let bytes_per_slot = slot_bytes(mips);
        let max_layers = device.limits().max_texture_array_layers;
        let layers = (budget / bytes_per_slot)
            .min(MAX_ENTRIES)
            .min(max_layers as usize)
            .max(2) as u32;
        let texture = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("ortho-tiles"),
            size: wgpu::Extent3d {
                width: TILE_PX,
                height: TILE_PX,
                depth_or_array_layers: layers,
            },
            mip_level_count: mips,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            // Decode sRGB in the shader.
            format: wgpu::TextureFormat::Rgba8Unorm,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
        });
        let view = texture.create_view(&wgpu::TextureViewDescriptor {
            label: Some("ortho-tiles"),
            dimension: Some(wgpu::TextureViewDimension::D2Array),
            ..Default::default()
        });
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("ortho"),
            address_mode_u: wgpu::AddressMode::ClampToEdge,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            address_mode_w: wgpu::AddressMode::ClampToEdge,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            mipmap_filter: wgpu::MipmapFilterMode::Linear,
            // Ignored where the extension is missing.
            anisotropy_clamp: 8,
            ..Default::default()
        });
        let disabled = OrthoTileUniform::disabled();
        let buffer = uniform_buffer(device, &disabled);
        let fallback = bind_group(device, &layout, &buffer, &view, &sampler);
        let habillage = ortho::current();
        web_sys::console::log_1(
            &format!(
                "Orthophotos PNOA : {layers} couches 256 px ({} Mo), habillage « {} »",
                layers as usize * bytes_per_slot / (1024 * 1024),
                habillage.stored_value()
            )
            .into(),
        );
        Self {
            layout,
            texture,
            view,
            sampler,
            fallback,
            bindings: HashMap::new(),
            cache: SlotCache::new(layers, bytes_per_slot, budget, MAX_ENTRIES),
            health: PhotoHealth::default(),
            pending: HashMap::new(),
            generation: 0,
            zooms: HashMap::new(),
            shown: HashMap::new(),
            elevations: HashMap::new(),
            frame_no: 0,
            factor: habillage.factor(),
            loaded_total: 0,
            nodata_tiles: 0,
            aborted: 0,
            last_error: None,
            bias: 0,
            wanted: 0,
            photo_on_screen: false,
            class,
            fr_pending: HashMap::new(),
            fr_health: PhotoHealth::default(),
            staged: HashMap::new(),
            french_slots: HashSet::new(),
            french_on_screen: false,
            fr_loaded: 0,
            fr_nodata: 0,
            fr_aborted: 0,
            fr_last_error: None,
            photo_grids: PhotoGrids::new(),
            classify_queue: VecDeque::new(),
            classified: Vec::new(),
        }
    }

    /// Classifies the queued tiles a few rows at a time while `more()`
    /// allows (US-21). Returns the tiles finished.
    pub fn classify_pending(&mut self, more: &dyn Fn() -> bool) -> usize {
        let mut done = 0;
        while more() {
            let Some(item) = self.classify_queue.front_mut() else {
                break;
            };
            let builder = item
                .builder
                .get_or_insert_with(|| PhotoGridBuilder::new(item.key, TILE_PX as usize));
            if !builder.step(&item.rgba, item.pnoa_alpha.as_deref(), CLASSIFY_ROWS) {
                continue;
            }
            let Some(item) = self.classify_queue.pop_front() else {
                break;
            };
            let Some(builder) = item.builder else {
                continue;
            };
            if !self.cache.contains(item.key) {
                continue;
            }
            self.photo_grids.insert(builder.finish(&item.rgba));
            self.classified.push(item.key);
            done += 1;
        }
        done
    }

    /// Keys classified since the last call.
    pub fn take_classified(&mut self) -> Vec<WmtsKey> {
        std::mem::take(&mut self.classified)
    }

    /// Tiles waiting for their classification.
    /// US-33 (S-5): orthophoto requests in flight (PNOA and IGN France).
    pub fn in_flight(&self) -> usize {
        self.pending.len() + self.fr_pending.len()
    }

    pub fn classify_backlog(&self) -> usize {
        self.classify_queue.len()
    }

    /// Share of the photo for the current landscape style.
    pub fn factor(&self) -> f32 {
        self.factor
    }

    /// Group 1 of a terrain tile; the disabled one when it has no grid yet.
    pub fn bind_group(&self, id: TileId) -> &wgpu::BindGroup {
        // An older binding can reference a layer recycled while off screen.
        self.bindings
            .get(&id)
            .filter(|b| b.last_frame == self.frame_no)
            .map_or(&self.fallback, |b| &b.bind_group)
    }

    /// Elevation range of a terrain tile, computed once.
    pub fn elevation(&mut self, id: TileId, compute: impl FnOnce() -> (f32, f32)) -> (f32, f32) {
        *self.elevations.entry(id).or_insert_with(compute)
    }

    pub fn update(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, input: OrthoFrame<'_>) {
        self.factor = ortho::current().factor();
        self.frame_no += 1;
        let plan = plan_frame(
            input.projection,
            input.tiles,
            &PlanParams {
                viewport_h_px: input.viewport_h_px,
                fov_y_deg: input.fov_y_deg,
                capacity: self.cache.capacity(),
            },
            &|id| self.zooms.get(&id).copied(),
        );
        self.bias = plan.bias;
        self.wanted = plan.wanted.len();
        let wanted: HashSet<WmtsKey> = plan.wanted.iter().copied().collect();

        // A zoom-out keeps its finer grid while the coarser one loads.
        // Hidden terrain keeps its zoom history but owns no texture layers.
        for tile in &plan.tiles {
            self.zooms.insert(tile.id, tile.zoom);
        }
        for tile in plan.visible_tiles() {
            let range = match self.shown.get(&tile.id) {
                Some(prev) if prev.z > tile.range.z && !self.complete(tile.range, input.now_ms) => {
                    *prev
                }
                _ => tile.range,
            };
            self.shown.insert(tile.id, range);
        }

        let pinned = self.cache.upload_pins(&plan, &self.shown, input.now_s);
        let uploads = self.receive(queue, input.now_s, input.now_ms, &pinned);
        self.settle(
            queue,
            input.now_s,
            input.now_ms,
            &pinned,
            MAX_UPLOADS_PER_FRAME.saturating_sub(uploads),
        );
        self.prune_staged(&wanted, &pinned);

        // Uploads can reuse an old transition layer under pressure. Resolve
        // every visible cell against the final contents of the texture array.
        let publish = self.frame_no.is_multiple_of(15);
        let mut fallback = HashSet::new();
        self.photo_on_screen = false;
        self.french_on_screen = false;
        for tile in plan.visible_tiles() {
            let id = tile.id;
            let range = self.shown[&id];
            let mut cells = Vec::with_capacity(range.len());
            for key in range.keys() {
                let cell = self.cache.cell(key, input.now_s);
                if publish && cell.primary.is_some_and(|source| source.dz > 0) {
                    fallback.insert(key);
                }
                for source in [cell.primary, cell.fallback].into_iter().flatten() {
                    self.cache.touch(source.key, self.frame_no);
                    self.photo_on_screen |= self.cache.get(source.key).is_some_and(|e| e.has_photo);
                    self.french_on_screen |= self.french_slots.contains(&source.key);
                }
                cells.push(cell);
            }
            let Some(view) = input.tiles.iter().find(|t| t.id == id) else {
                continue;
            };
            let uniform = tile_uniform(
                input.projection,
                (view.rect.x0, view.rect.z0),
                range,
                &cells,
            );
            self.bind(device, queue, id, uniform);
        }

        // Abort what nobody wants any more.
        let stale: Vec<WmtsKey> = self
            .pending
            .keys()
            .filter(|k| !wanted.contains(k))
            .copied()
            .collect();
        for key in stale {
            if let Some((_, controller)) = self.pending.remove(&key) {
                controller.abort();
                self.aborted += 1;
            }
        }
        let stale: Vec<WmtsKey> = self
            .fr_pending
            .keys()
            .filter(|k| !wanted.contains(k))
            .copied()
            .collect();
        for key in stale {
            self.abort_french(key);
        }

        // New fetches, most urgent first. None in « Relief »: nothing shows.
        // Both services share the in-flight limit.
        if self.factor > 0.0 {
            for key in &plan.wanted {
                if self.pending.len() + self.fr_pending.len() >= MAX_IN_FLIGHT {
                    break;
                }
                // Only receive_pnoa can stage a tile. A pending Spanish
                // request tells us nothing yet about gaps in its coverage.
                let source = if let Some(staged) = self.staged.get(key) {
                    if staged.french.is_some()
                        || self.fr_pending.contains_key(key)
                        || !self.fr_health.can_fetch(*key, input.now_ms)
                    {
                        continue;
                    }
                    Source::French
                } else {
                    // On returning to a provisional layer whose CPU copy was
                    // dropped, restart the pair once the French service is ready.
                    if self.cache.get(*key).is_some_and(|entry| {
                        !entry.awaiting_french
                            || self.staged.len() >= MAX_STAGED
                            || !self.fr_health.can_fetch(*key, input.now_ms)
                    }) || self.pending.contains_key(key)
                        || !self.health.can_fetch(*key, input.now_ms)
                    {
                        continue;
                    }
                    Source::Pnoa
                };
                if !self.cache.contains(*key) && !self.cache.has_room(&|k| pinned.contains(&k)) {
                    break;
                }
                self.start_fetch(source, *key);
            }
        }

        let frame_no = self.frame_no;
        self.bindings
            .retain(|_, b| frame_no.saturating_sub(b.last_frame) < BINDING_TTL_FRAMES);
        if self.frame_no.is_multiple_of(600) {
            let live: HashSet<TileId> = self.bindings.keys().copied().collect();
            self.shown.retain(|id, _| live.contains(id));
            self.zooms.retain(|id, _| live.contains(id));
        }

        ortho::sync_credit(pnoa_credit_visible(self.factor, self.photo_on_screen));
        ortho::sync_french_credit(french_credit_visible(self.factor, self.french_on_screen));
        ortho::sync_halo(ortho_label_halo(
            self.factor,
            self.photo_on_screen || self.french_on_screen,
        ));
        if publish {
            let missing = wanted
                .iter()
                .filter(|&&key| !self.cache.contains(key))
                .count();
            let resident_pins = pinned
                .iter()
                .filter(|&&key| self.cache.contains(key))
                .count();
            self.publish(input.now_ms, missing, resident_pins, fallback.len());
        }
    }

    /// Every cell of `range` is loaded or left to the relief.
    fn complete(&self, range: WmtsRange, now_ms: f64) -> bool {
        range
            .keys()
            .all(|k| self.cache.contains(k) || !self.health.can_fetch(k, now_ms))
    }

    /// Settles what the fetches delivered. Returns the layers written.
    fn receive(
        &mut self,
        queue: &wgpu::Queue,
        now_s: f32,
        now_ms: f64,
        pinned: &HashSet<WmtsKey>,
    ) -> usize {
        let mut uploads = 0;
        let arrived: Vec<(Source, WmtsKey, u64, Outcome)> = INBOX.with(|inbox| {
            let mut inbox = inbox.borrow_mut();
            let mut keep = Vec::new();
            let mut take = Vec::new();
            for (source, key, generation, outcome) in inbox.drain(..) {
                let is_upload = matches!(outcome, Outcome::Loaded { .. });
                if is_upload && uploads >= MAX_UPLOADS_PER_FRAME {
                    keep.push((source, key, generation, outcome));
                } else {
                    uploads += usize::from(is_upload);
                    take.push((source, key, generation, outcome));
                }
            }
            *inbox = keep;
            take
        });
        let mut written = 0;
        for (source, key, generation, outcome) in arrived {
            // Only the current request of a key settles it; an older,
            // aborted one may still deliver a usable image.
            let pending = match source {
                Source::Pnoa => &mut self.pending,
                Source::French => &mut self.fr_pending,
            };
            let current = pending.get(&key).is_some_and(|(g, _)| *g == generation);
            if current {
                pending.remove(&key);
            } else if !matches!(outcome, Outcome::Loaded { .. } | Outcome::NoPhoto) {
                continue;
            }
            match source {
                Source::Pnoa => {
                    if self.receive_pnoa(queue, key, outcome, now_s, now_ms, pinned) {
                        written += 1;
                    }
                }
                Source::French => self.receive_french(key, outcome, now_ms),
            }
        }
        written
    }

    /// A PNOA tile: straight into its layer, or staged for the French tile
    /// when it has no-data on the French side. True when a layer was written.
    fn receive_pnoa(
        &mut self,
        queue: &wgpu::Queue,
        key: WmtsKey,
        outcome: Outcome,
        now_s: f32,
        now_ms: f64,
        pinned: &HashSet<WmtsKey>,
    ) -> bool {
        match outcome {
            Outcome::Loaded {
                rgba,
                has_photo,
                nodata_blocks,
            } => {
                self.health.for_key(key).record_success(key);
                if nodata_blocks > 0 && needs_french(key) {
                    self.staged.insert(
                        key,
                        Staged {
                            pnoa: PnoaPart { rgba, has_photo },
                            french: None,
                            pnoa_at_ms: now_ms,
                            uploaded: false,
                        },
                    );
                    self.count_loaded(nodata_blocks);
                    return false;
                }
                // Full PNOA photo: the French tile would add nothing.
                self.staged.remove(&key);
                self.abort_french(key);
                let placed = self.place(queue, key, rgba, None, has_photo, false, now_s, pinned);
                if placed {
                    self.count_loaded(nodata_blocks);
                }
                placed
            }
            Outcome::Failed(err) => {
                web_sys::console::warn_1(&format!("orthophoto {key}: {err}").into());
                self.last_error = Some(err);
                self.health.for_key(key).record_failure(key, now_ms);
                false
            }
            Outcome::NoPhoto | Outcome::Aborted => false,
        }
    }

    fn count_loaded(&mut self, nodata_blocks: usize) {
        self.loaded_total += 1;
        if nodata_blocks > 0 {
            self.nodata_tiles += 1;
        }
    }

    /// An IGN France answer. A 404 is "no French photo", never a failure.
    fn receive_french(&mut self, key: WmtsKey, outcome: Outcome, now_ms: f64) {
        let french = match outcome {
            Outcome::Loaded {
                rgba, has_photo, ..
            } => {
                self.fr_health.for_key(key).record_success(key);
                self.fr_loaded += 1;
                if has_photo {
                    Some(rgba)
                } else {
                    self.fr_nodata += 1;
                    None
                }
            }
            Outcome::NoPhoto => {
                self.fr_health.for_key(key).record_success(key);
                self.fr_nodata += 1;
                None
            }
            Outcome::Failed(err) => {
                web_sys::console::warn_1(&format!("orthophoto IGN France {key}: {err}").into());
                self.fr_last_error = Some(err);
                self.fr_health.for_key(key).record_failure(key, now_ms);
                return;
            }
            Outcome::Aborted => return,
        };
        // A late response must not recreate a tile that was dropped.
        if let Some(staged) = self.staged.get_mut(&key) {
            staged.french = Some(french);
        }
    }

    /// Writes the composites whose halves are both known, and shows alone a
    /// PNOA tile whose French tile is late or unavailable.
    fn settle(
        &mut self,
        queue: &wgpu::Queue,
        now_s: f32,
        now_ms: f64,
        pinned: &HashSet<WmtsKey>,
        mut budget: usize,
    ) {
        let mut keys: Vec<WmtsKey> = self.staged.keys().copied().collect();
        keys.sort_by(|a, b| {
            let at = |k: &WmtsKey| self.staged.get(k).map_or(0.0, |s| s.pnoa_at_ms);
            at(a).total_cmp(&at(b))
        });
        for key in keys {
            if budget == 0 {
                break;
            }
            let Some(staged) = self.staged.get(&key) else {
                continue;
            };
            if staged.french.is_some() {
                let Some(Staged {
                    pnoa,
                    french: Some(french),
                    ..
                }) = self.staged.remove(&key)
                else {
                    continue;
                };
                let mut rgba = pnoa.rgba;
                // PNOA coverage before the composite: which pixels the
                // classification reads as BD ORTHO (US-21).
                let pnoa_alpha = french
                    .is_some()
                    .then(|| rgba.chunks_exact(4).map(|p| p[3]).collect::<Vec<u8>>());
                let report = composite_sources(&mut rgba, french.as_deref());
                self.place(
                    queue,
                    key,
                    rgba,
                    pnoa_alpha,
                    pnoa.has_photo,
                    report.has_french,
                    now_s,
                    pinned,
                );
                budget -= 1;
                continue;
            }
            let late = now_ms - staged.pnoa_at_ms >= FRENCH_WAIT_MS;
            let can_come =
                self.fr_pending.contains_key(&key) || self.fr_health.can_fetch(key, now_ms);
            if staged.uploaded || (!late && can_come) {
                continue;
            }
            let pnoa = &staged.pnoa;
            if self.place(
                queue,
                key,
                pnoa.rgba.clone(),
                None,
                pnoa.has_photo,
                false,
                now_s,
                pinned,
            ) {
                self.cache.mark_awaiting_french(key);
                if let Some(staged) = self.staged.get_mut(&key) {
                    staged.uploaded = true;
                }
            }
            budget -= 1;
        }
    }

    /// Keeps the staging to what is wanted or drawn, within `MAX_STAGED`;
    /// tiles already shown alone go first.
    fn prune_staged(&mut self, wanted: &HashSet<WmtsKey>, pinned: &HashSet<WmtsKey>) {
        self.staged
            .retain(|k, _| wanted.contains(k) || pinned.contains(k));
        if self.staged.len() <= MAX_STAGED {
            return;
        }
        let mut order: Vec<(bool, f64, WmtsKey)> = self
            .staged
            .iter()
            .map(|(k, s)| (!s.uploaded, s.pnoa_at_ms, *k))
            .collect();
        order.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.total_cmp(&b.1)));
        let excess = self.staged.len() - MAX_STAGED;
        for (_, _, key) in order.into_iter().take(excess) {
            self.staged.remove(&key);
        }
    }

    fn abort_french(&mut self, key: WmtsKey) {
        if let Some((_, controller)) = self.fr_pending.remove(&key) {
            controller.abort();
            self.fr_aborted += 1;
        }
    }

    /// Puts a tile (composited or not) in its layer. False when every layer
    /// is pinned.
    #[allow(clippy::too_many_arguments)]
    fn place(
        &mut self,
        queue: &wgpu::Queue,
        key: WmtsKey,
        rgba: Vec<u8>,
        pnoa_alpha: Option<Vec<u8>>,
        has_photo: bool,
        has_french: bool,
        now_s: f32,
        pinned: &HashSet<WmtsKey>,
    ) -> bool {
        let frame_no = self.frame_no;
        let Some((layer, evicted)) = self
            .cache
            .allocate(key, frame_no, now_s, has_photo, &|k| pinned.contains(&k))
        else {
            return false;
        };
        if let Some(old) = evicted {
            self.photo_grids.remove(old);
            self.classify_queue.retain(|item| item.key != old);
            self.french_slots.remove(&old);
            if self.staged.get(&old).is_some_and(|s| s.uploaded) {
                self.staged.remove(&old);
            }
        }
        if has_french {
            self.french_slots.insert(key);
        } else {
            self.french_slots.remove(&key);
        }
        // US-21: the placement classifies this same composite later.
        self.classify_queue.retain(|item| item.key != key);
        if has_photo && (PLACEMENT_MIN_ZOOM..=PLACEMENT_MAX_ZOOM).contains(&key.z) {
            if self.classify_queue.len() >= MAX_CLASSIFY_QUEUE {
                self.classify_queue.pop_front();
            }
            self.classify_queue.push_back(ToClassify {
                key,
                rgba: rgba.clone(),
                pnoa_alpha,
                builder: None,
            });
        }
        self.upload(queue, layer, rgba);
        true
    }

    fn upload(&self, queue: &wgpu::Queue, layer: u32, rgba: Vec<u8>) {
        upload_mips(&self.texture, queue, layer, rgba);
    }

    fn bind(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        id: TileId,
        uniform: OrthoTileUniform,
    ) {
        let frame_no = self.frame_no;
        if let Some(binding) = self.bindings.get_mut(&id) {
            binding.last_frame = frame_no;
            if binding.uniform != uniform {
                queue.write_buffer(&binding.buffer, 0, bytemuck::bytes_of(&uniform));
                binding.uniform = uniform;
            }
            return;
        }
        let buffer = uniform_buffer(device, &uniform);
        let bind_group = bind_group(device, &self.layout, &buffer, &self.view, &self.sampler);
        self.bindings.insert(
            id,
            TileBinding {
                buffer,
                bind_group,
                uniform,
                last_frame: frame_no,
            },
        );
    }

    fn start_fetch(&mut self, source: Source, key: WmtsKey) {
        let Ok(controller) = web_sys::AbortController::new() else {
            return;
        };
        let signal = controller.signal();
        self.generation += 1;
        let generation = self.generation;
        let pending = match source {
            Source::Pnoa => &mut self.pending,
            Source::French => &mut self.fr_pending,
        };
        pending.insert(key, (generation, controller));
        wasm_bindgen_futures::spawn_local(async move {
            let outcome = match fetch_tile(source, key, &signal).await {
                Ok(None) => Outcome::NoPhoto,
                Ok(Some(mut rgba)) => {
                    let size = TILE_PX as usize;
                    let report = match source {
                        Source::Pnoa => detect_coverage(&mut rgba, size, size),
                        Source::French => detect_french_coverage(&mut rgba, size, size),
                    };
                    Outcome::Loaded {
                        rgba,
                        has_photo: report.has_photo,
                        nodata_blocks: report.nodata_blocks,
                    }
                }
                Err(_) if signal.aborted() => Outcome::Aborted,
                Err(err)
                    if source == Source::French
                        && err.status.map(FrenchResponse::from_status)
                            == Some(FrenchResponse::NoPhoto) =>
                {
                    Outcome::NoPhoto
                }
                Err(err) => Outcome::Failed(err.message),
            };
            INBOX.with(|inbox| inbox.borrow_mut().push((source, key, generation, outcome)));
        });
    }

    fn publish(&self, now_ms: f64, missing: usize, pinned: usize, fallback: usize) {
        let mut zooms: Vec<(u8, usize)> = Vec::new();
        for range in self.shown.values() {
            match zooms.iter_mut().find(|(z, _)| *z == range.z) {
                Some(entry) => entry.1 += 1,
                None => zooms.push((range.z, 1)),
            }
        }
        zooms.sort();
        let zooms: Vec<String> = zooms.iter().map(|(z, n)| format!("\"{z}\":{n}")).collect();
        let (cdn_loaded, cdn_failed) = MIRROR.with_borrow(|m| (m.loaded, m.failed));
        let json = serde_json::json!({
            "cdnLoaded": cdn_loaded,
            "cdnFailed": cdn_failed,
            "habillage": ortho::current().stored_value(),
            "factor": self.factor,
            "loaded": self.cache.len(),
            "loadedTotal": self.loaded_total,
            "noDataTiles": self.nodata_tiles,
            "pending": self.pending.len(),
            "failed": self.health.failed(),
            "givenUp": self.health.given_up(),
            "paused": self.health.paused(now_ms),
            "aborted": self.aborted,
            "evictions": self.cache.evictions,
            "atlasBytes": self.cache.bytes(),
            "capacity": self.cache.capacity(),
            "wanted": self.wanted,
            "missing": missing,
            "pinned": pinned,
            "fallback": fallback,
            "bias": self.bias,
            "bindings": self.bindings.len(),
            "photoOnScreen": self.photo_on_screen,
            "gpuClass": format!("{:?}", self.class),
            "lastError": self.last_error,
            "frenchLoaded": self.fr_loaded,
            "frenchNoData": self.fr_nodata,
            "frenchPending": self.fr_pending.len(),
            "frenchFailed": self.fr_health.failed(),
            "frenchGivenUp": self.fr_health.given_up(),
            "frenchPaused": self.fr_health.paused(now_ms),
            "frenchAborted": self.fr_aborted,
            "frenchStaged": self.staged.len(),
            "frenchSlots": self.french_slots.len(),
            "frenchOnScreen": self.french_on_screen,
            "frenchLastError": self.fr_last_error,
        });
        let mut text = json.to_string();
        // Zoom histogram of the drawn grids, e.g. "zooms":{"14":3,"17":12}.
        text.pop();
        text.push_str(&format!(",\"zooms\":{{{}}}}}", zooms.join(",")));
        ortho::publish_info(text);
    }
}

fn slot_bytes(mips: u32) -> usize {
    (0..mips)
        .map(|m| {
            let s = (TILE_PX >> m).max(1) as usize;
            s * s * 4
        })
        .sum()
}

fn uniform_buffer(device: &wgpu::Device, uniform: &OrthoTileUniform) -> wgpu::Buffer {
    use wgpu::util::DeviceExt;
    device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
        label: Some("ortho-tile"),
        contents: bytemuck::bytes_of(uniform),
        usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
    })
}

fn bind_group(
    device: &wgpu::Device,
    layout: &wgpu::BindGroupLayout,
    buffer: &wgpu::Buffer,
    view: &wgpu::TextureView,
    sampler: &wgpu::Sampler,
) -> wgpu::BindGroup {
    device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("ortho-tile"),
        layout,
        entries: &[
            wgpu::BindGroupEntry {
                binding: 0,
                resource: buffer.as_entire_binding(),
            },
            wgpu::BindGroupEntry {
                binding: 1,
                resource: wgpu::BindingResource::TextureView(view),
            },
            wgpu::BindGroupEntry {
                binding: 2,
                resource: wgpu::BindingResource::Sampler(sampler),
            },
        ],
    })
}

/// Why a tile did not load; `status` when the server answered.
pub(crate) struct FetchError {
    status: Option<u16>,
    message: String,
}

impl From<String> for FetchError {
    fn from(message: String) -> Self {
        Self {
            status: None,
            message,
        }
    }
}

impl From<&str> for FetchError {
    fn from(message: &str) -> Self {
        message.to_string().into()
    }
}

async fn load_archive() -> Rc<Archive> {
    async fn read() -> Option<Archive> {
        let url = crate::asset_url("assets/ortho-index.json");
        let init = web_sys::RequestInit::new();
        init.set_credentials(web_sys::RequestCredentials::Omit);
        init.set_signal(Some(&web_sys::AbortSignal::timeout_with_u32(2500)));
        let response: web_sys::Response =
            JsFuture::from(web_sys::window()?.fetch_with_str_and_init(&url, &init))
                .await
                .ok()?
                .dyn_into()
                .ok()?;
        if !response.ok() {
            return None;
        }
        let json = JsFuture::from(response.text().ok()?)
            .await
            .ok()?
            .as_string()?;
        serde_json::from_str(&json).ok()
    }
    if let Some(archive) = read().await {
        return Rc::new(archive);
    }
    MIRROR.with_borrow_mut(|m| {
        m.failed += 1;
        m.retry_index_at = js_sys::Date::now() + 30_000.;
    });
    Rc::new(Archive::default())
}

// All visible requests share one index, independent of camera cancellation.
// After an outage use WMTS for 30 seconds before trying the index again.
fn shared_archive() -> Shared<LocalBoxFuture<'static, Rc<Archive>>> {
    MIRROR.with_borrow_mut(|m| {
        if m.retry_index_at > 0. && js_sys::Date::now() >= m.retry_index_at {
            m.index = None;
            m.retry_index_at = 0.;
        }
        m.index
            .get_or_insert_with(|| load_archive().boxed_local().shared())
            .clone()
    })
}

// Combine the camera cancellation with an independent deadline for each
// attempt. A timeout must leave the original signal usable for WMTS.
fn deadline(signal: &web_sys::AbortSignal, ms: u32) -> web_sys::AbortSignal {
    let timeout = web_sys::AbortSignal::timeout_with_u32(ms);
    web_sys::AbortSignal::any(&js_sys::Array::of2(signal, &timeout))
}

async fn fetch_tile(
    source: Source,
    key: WmtsKey,
    signal: &web_sys::AbortSignal,
) -> Result<Option<Vec<u8>>, FetchError> {
    let entry = if mirrored_zoom(key) {
        let archive = shared_archive().await;
        if signal.aborted() {
            return Err("annulé".into());
        }
        archive.lookup(source, key)
    } else {
        Entry::Outside
    };
    match entry {
        Entry::NoPhoto => return Ok(None),
        Entry::Photo(photo)
            if MIRROR
                .with_borrow(|m| m.health[source as usize].can_fetch(key, js_sys::Date::now())) =>
        {
            let result =
                read_square(&photo.url, &deadline(signal, 2500), TILE_PX, Some(&photo)).await;
            if signal.aborted() {
                return Err("annulé".into());
            }
            if let Ok(pixels) = result {
                MIRROR.with_borrow_mut(|m| {
                    m.health[source as usize].record_success(key);
                    m.loaded += 1;
                });
                return Ok(Some(pixels));
            }
            MIRROR.with_borrow_mut(|m| {
                m.health[source as usize].record_failure(key, js_sys::Date::now());
                m.failed += 1;
            });
        }
        _ => {}
    }
    let url = match source {
        Source::Pnoa => key.url(),
        Source::French => french_url(key),
    };
    fetch_square(&url, &deadline(signal, 10000), TILE_PX)
        .await
        .map(Some)
}

pub(crate) async fn fetch_square(
    url: &str,
    signal: &web_sys::AbortSignal,
    side: u32,
) -> Result<Vec<u8>, FetchError> {
    read_square(url, signal, side, None).await
}

async fn read_square(
    url: &str,
    signal: &web_sys::AbortSignal,
    side: u32,
    photo: Option<&Photo>,
) -> Result<Vec<u8>, FetchError> {
    let window = web_sys::window().ok_or("no window")?;
    let init = web_sys::RequestInit::new();
    if let Some(photo) = photo {
        let headers = web_sys::Headers::new().map_err(|e| js_text(&e))?;
        headers
            .set("Range", &photo.range())
            .map_err(|e| js_text(&e))?;
        init.set_headers_headers(&headers);
    }
    init.set_signal(Some(signal));
    init.set_mode(web_sys::RequestMode::Cors);
    init.set_credentials(web_sys::RequestCredentials::Omit);
    let response = JsFuture::from(window.fetch_with_str_and_init(url, &init))
        .await
        .map_err(|err| format!("réseau : {}", js_text(&err)))?;
    let response: web_sys::Response = response
        .dyn_into()
        .map_err(|_| "réponse inattendue".to_string())?;
    // Reject whole rows before reading the body. An ignored Range could
    // otherwise decode the first JPEG in the row at unrelated coordinates.
    if photo.is_some() && response.status() != 206 {
        if let Some(body) = response.body() {
            let _ = JsFuture::from(body.cancel()).await;
        }
        return Err("plage indisponible".into());
    }
    if !response.ok() {
        return Err(FetchError {
            status: Some(response.status()),
            message: format!("HTTP {}", response.status()),
        });
    }
    let blob = JsFuture::from(response.blob().map_err(|err| js_text(&err))?)
        .await
        .map_err(|err| format!("lecture : {}", js_text(&err)))?;
    let blob: web_sys::Blob = blob.dyn_into().map_err(|_| "pas un blob".to_string())?;
    if photo.is_some_and(|p| blob.size() != f64::from(p.size)) {
        return Err("plage incomplète".into());
    }
    let bitmap = JsFuture::from(
        window
            .create_image_bitmap_with_blob(&blob)
            .map_err(|err| js_text(&err))?,
    )
    .await
    .map_err(|err| format!("décodage : {}", js_text(&err)))?;
    let bitmap: web_sys::ImageBitmap =
        bitmap.dyn_into().map_err(|_| "pas une image".to_string())?;
    if photo.is_some() && (bitmap.width() != side || bitmap.height() != side) {
        bitmap.close();
        return Err("dimensions inattendues".into());
    }
    let size = f64::from(side);
    let pixels = CANVAS.with(|slot| -> Result<Vec<u8>, String> {
        let mut slot = slot.borrow_mut();
        if slot
            .as_ref()
            .and_then(|ctx| ctx.canvas())
            .is_none_or(|canvas| canvas.width() != side)
        {
            *slot = Some(make_context(side)?);
        }
        let context = slot.as_ref().ok_or("no 2d context")?;
        context.clear_rect(0.0, 0.0, size, size);
        // Kept upright: row 0 of the image is the northern edge, as the
        // shader expects (WMTS rows grow south).
        context
            .draw_image_with_image_bitmap_and_dw_and_dh(&bitmap, 0.0, 0.0, size, size)
            .map_err(|err| js_text(&err))?;
        let data = context
            .get_image_data(0.0, 0.0, size, size)
            .map_err(|err| js_text(&err))?;
        Ok(data.data().0)
    });
    bitmap.close();
    let pixels = pixels?;
    if pixels.len() != (side * side * 4) as usize {
        return Err("taille inattendue".into());
    }
    Ok(pixels)
}

fn make_context(side: u32) -> Result<web_sys::CanvasRenderingContext2d, String> {
    let document = web_sys::window()
        .and_then(|w| w.document())
        .ok_or("no document")?;
    let canvas: web_sys::HtmlCanvasElement = document
        .create_element("canvas")
        .map_err(|err| js_text(&err))?
        .dyn_into()
        .map_err(|_| "no canvas".to_string())?;
    canvas.set_width(side);
    canvas.set_height(side);
    let options = js_sys::Object::new();
    let _ = js_sys::Reflect::set(&options, &"willReadFrequently".into(), &true.into());
    let _ = js_sys::Reflect::set(&options, &"alpha".into(), &false.into());
    canvas
        .get_context_with_context_options("2d", &options)
        .map_err(|err| js_text(&err))?
        .ok_or("no 2d context")?
        .dyn_into()
        .map_err(|_| "no 2d context".to_string())
}

fn js_text(value: &wasm_bindgen::JsValue) -> String {
    value
        .dyn_ref::<js_sys::Error>()
        .map(|e| String::from(e.message()))
        .or_else(|| value.as_string())
        .unwrap_or_else(|| format!("{value:?}"))
}

pub(crate) fn upload_mips(texture: &wgpu::Texture, queue: &wgpu::Queue, layer: u32, rgba: Vec<u8>) {
    let mut level = rgba;
    let mut size = texture.width() as usize;
    for mip in 0..texture.mip_level_count() {
        queue.write_texture(
            wgpu::TexelCopyTextureInfo {
                texture,
                mip_level: mip,
                origin: wgpu::Origin3d {
                    x: 0,
                    y: 0,
                    z: layer,
                },
                aspect: wgpu::TextureAspect::All,
            },
            &level,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(4 * size as u32),
                rows_per_image: Some(size as u32),
            },
            wgpu::Extent3d {
                width: size as u32,
                height: size as u32,
                depth_or_array_layers: 1,
            },
        );
        if size == 1 {
            break;
        }
        let (next, w, _) = downsample_rgba(&level, size, size);
        level = next;
        size = w;
    }
}
