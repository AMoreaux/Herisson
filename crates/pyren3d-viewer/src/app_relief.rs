//! « Détail du relief » (US-15) in the frame loop: which fine tiles to fetch,
//! when to drop them, the mesh density, and the slow-GPU guard.
//!
//! Levels 0 to 4 (GLO-30) are loaded at start and never leave. Levels 5 and 6
//! (MDT05) are fetched one by one while the camera is near and dropped when it
//! leaves or when the quality decreases. A fine tile is drawn only once all
//! four siblings are loaded, so the base shows through until then.
//!
//! Every height tile that arrives or leaves is noted in `App::tile_changes`
//! for the incremental re-drape of the trails and tracks (US-23).

use std::cell::RefCell;
use std::collections::{HashMap, HashSet};

use pyren3d_terrain::{
    build_mesh_strided, decode_u16_le, fine_credit_visible, relief_detail, select_by_elevation,
    select_gated, step_down, DetailMeta, FrameGovernor, GpuClass, Selection, SplitPolicy,
    TileChange, TileId, TileIndex, ATTRIBUTION_MDT05, RELIEF_LEVELS,
};

use super::{fetch_bytes, App};
use crate::{graphics::Quality, lidar, relief};

/// Fine tiles kept in memory. About 200 KB of GPU buffers each.
const FINE_CACHE_MAX: usize = 420;
/// Fine tiles in flight at once.
const MAX_PENDING: usize = 10;
/// Fine tiles meshed per frame, so a burst of arrivals does not stall one.
const MAX_UPLOADS_PER_FRAME: usize = 6;

type Arrival = (TileId, Result<Vec<u16>, String>);

thread_local! {
    static INBOX: RefCell<Vec<Arrival>> = const { RefCell::new(Vec::new()) };
}

struct NearTile {
    eye: glam::Vec3,
    ways: usize,
    trail_budget: Option<lidar::Budget>,
    trails: Option<lidar::Surface>,
    added: usize,
    mesh: Option<super::GpuMesh>,
    surface: Option<crate::near_relief::Surface>,
}

pub(super) struct ReliefState {
    pub level: u8,
    pub quality: Quality,
    governor: FrameGovernor,
    pub story: Option<(u8, crate::graphics::StoryFrames)>,
    detail: Option<DetailMeta>,
    base_max: u32,
    fine_min: u32,
    stride: u32,
    renderer: String,
    pub(super) class: GpuClass,
    pending: HashSet<TileId>,
    failed: HashSet<TileId>,
    last_used: HashMap<TileId, u64>,
    frame_no: u64,
    wanted: usize,
    pub(super) lidar: super::app_lidar::Stream,
    nearby: HashMap<TileId, NearTile>,
}

impl ReliefState {
    pub fn new(index: &TileIndex, renderer: String, class: GpuClass) -> Self {
        let quality = relief::quality();
        let level = quality.level(class);
        let (base_max, fine_min) = match &index.detail {
            Some(detail) => (detail.min_level - 1, detail.min_level),
            None => (index.max_level, u32::MAX),
        };
        web_sys::console::log_1(
            &format!(
                "Détail du relief: {} ({}), GPU « {renderer} » classé {class:?}",
                RELIEF_LEVELS[usize::from(level)].label,
                quality.key()
            )
            .into(),
        );
        Self {
            level,
            quality,
            governor: FrameGovernor::new(),
            story: None,
            detail: index.detail.clone(),
            base_max,
            fine_min,
            stride: relief_detail(level).effective_stride(index.segments),
            renderer,
            class,
            pending: HashSet::new(),
            failed: HashSet::new(),
            last_used: HashMap::new(),
            frame_no: 0,
            wanted: 0,
            lidar: Default::default(),
            nearby: HashMap::new(),
        }
    }

    pub(super) fn nearby_mesh(&self, id: &TileId) -> Option<&super::GpuMesh> {
        self.lidar
            .mesh(id)
            .or_else(|| self.nearby.get(id)?.mesh.as_ref())
    }

    fn clear_nearby(&mut self) {
        if self.nearby.values().any(|tile| tile.trails.is_some()) {
            self.lidar.revision += 1;
        }
        self.nearby.clear();
    }

    pub(super) fn refined_sample(&self, p: glam::Vec2) -> Option<(f32, glam::Vec3)> {
        self.lidar.sample(p).or_else(|| {
            self.nearby
                .values()
                .find_map(|tile| tile.trails.as_ref()?.sample(p))
        })
    }

    pub(super) fn contact_height(&self, p: glam::Vec2) -> Option<f32> {
        self.refined_sample(p).map(|s| s.0).or_else(|| {
            self.nearby
                .values()
                .find_map(|tile| tile.surface.as_ref()?.height(p))
        })
    }

    pub fn base_max(&self) -> u32 {
        self.base_max
    }

    pub fn stride(&self) -> u32 {
        self.stride
    }
}

impl App {
    /// At most one replacement upload per frame. Never rebuild the resident
    /// DEM cache on a style change or a quality downgrade.
    pub(super) fn update_nearby(&mut self, selected: &[TileId], ground: f32, sculpt: bool) {
        let eye = self.camera.position;
        let level = self.relief_cap();
        let span = self.layout.tile_size(level) as f32;
        let stride = self.relief.stride;
        let segments = self.layout.segments / stride;
        let step = span / segments as f32;
        let shelves = self.relief.level >= 2 && stride == 1 && (4.0..=10.).contains(&step);
        let trail_budget = (sculpt && eye.y - ground < 65. && step <= 45.).then(|| {
            // Refine only quads bordering a path on the regional DEM.
            let mut budget = self.relief.lidar.budget;
            budget.radius = budget.radius.min(34.);
            budget
        });
        if self.relief.lidar.patch().is_some()
            || (!shelves && trail_budget.is_none())
            || eye.y - ground > 85.
            || span < 200.
        {
            self.relief.clear_nearby();
            return;
        }
        // The visible leaf can be coarser than the requested level, e.g.
        // outside MDT05 coverage or while a sibling is still downloading.
        let eligible = |id: TileId| {
            (shelves && id.level == level)
                || (trail_budget.is_some()
                    && self.layout.tile_size(id.level) <= 45. * segments as f64)
        };
        let distance = |id: TileId| {
            let span = self.layout.tile_size(id.level) as f32;
            let (x, z) = self.layout.tile_origin(id);
            let dx = eye.x - x as f32;
            let dz = eye.z - z as f32;
            (dx - dx.clamp(0., span)).powi(2) + (dz - dz.clamp(0., span)).powi(2)
        };
        let ways = self.trail_state.world.len();
        let mut removed_trails = false;
        self.relief.nearby.retain(|id, t| {
            let keep = eligible(*id)
                && selected.contains(id)
                && distance(*id) < 95. * 95.
                && t.ways == ways
                && t.trail_budget == trail_budget;
            removed_trails |= !keep && t.trails.is_some();
            keep
        });
        if removed_trails {
            self.relief.lidar.revision += 1;
        }
        let refresh = if trail_budget.is_some() { 8. } else { 16. };
        let Some(id) = selected
            .iter()
            .copied()
            .filter(|id| {
                eligible(*id)
                    && distance(*id) < 82. * 82.
                    && self
                        .relief
                        .nearby
                        .get(id)
                        .is_none_or(|t| t.eye.distance_squared(eye) > refresh * refresh)
            })
            .min_by(|a, b| distance(*a).total_cmp(&distance(*b)))
        else {
            return;
        };
        self.trail_snap_index();
        let Some(heights) = self.heights.get(&id) else {
            return;
        };
        let Ok(mut cpu) = build_mesh_strided(&self.layout, id, heights, stride) else {
            return;
        };
        let first_new = cpu.vertices.len();
        let shelves_added = if shelves && id.level == level {
            crate::near_relief::refine(&mut cpu, (segments + 1).pow(2), eye, |p| {
                let (x, z) = (p.x as f64, p.z as f64);
                self.trail_state.lakes.in_water(x, z)
                    || self.trail.snap_index.as_ref().is_some_and(|(_, idx)| {
                        idx.nearest([x, z], f64::from(step * 0.75 + 1.25)).is_some()
                    })
            })
        } else {
            0
        };
        let surface =
            (shelves_added > 0).then(|| crate::near_relief::Surface::from_mesh(&cpu, first_new));
        let before = cpu.surface_count;
        let trails = trail_budget.and_then(|budget| {
            let center = glam::vec2(eye.x, eye.z);
            let (_, index) = self.trail.snap_index.as_ref()?;
            let areas = self.trail_state.areas.as_deref()?;
            let paths = lidar::Tread::new(index, areas, center, budget.radius);
            if paths.is_empty() {
                return None;
            }
            lidar::refine(&mut cpu, segments, center, budget, &paths, None)
        });
        let count = shelves_added + ((cpu.surface_count - before) / 3) as usize;
        let Some(gpu) = &self.gpu else { return };
        let mesh = (count > 0).then(|| gpu.upload_mesh(&cpu));
        if trails.is_some()
            || self
                .relief
                .nearby
                .get(&id)
                .is_some_and(|t| t.trails.is_some())
        {
            self.relief.lidar.revision += 1;
        }
        self.relief.nearby.insert(
            id,
            NearTile {
                eye,
                ways,
                added: count,
                trail_budget,
                trails,
                surface,
                mesh,
            },
        );
    }

    fn relief_cap(&self) -> u32 {
        relief_detail(self.relief.level)
            .effective_max_level(self.relief.base_max, self.layout.max_level)
    }

    /// US-33 (S-5): fine relief tiles requested and not arrived yet.
    pub(super) fn relief_in_flight(&self) -> usize {
        self.relief.pending.len()
    }

    fn fine_loaded(&self) -> usize {
        self.heights
            .keys()
            .filter(|id| id.level >= self.relief.fine_min)
            .count()
    }

    /// Update the graphics level before selecting the visible tiles.
    pub(super) fn relief_frame_start(&mut self, frame_ms: f64) {
        self.relief.frame_no += 1;
        if let Some(request) = relief::take_request() {
            let level = match request {
                relief::Request::Quality(quality) => {
                    self.relief.quality = quality;
                    quality.level(self.relief.class)
                }
                relief::Request::Detail(level) => level,
            };
            self.relief.story = None;
            self.set_relief_level(level);
        }
        let mobile = self.mobile.is_some();
        let mut can_reduce_mesh = true;
        if self.dawn.is_some() && !mobile && self.relief.quality == Quality::Auto {
            if let Some((_, frames)) = &mut self.relief.story {
                frames.observe(frame_ms);
                can_reduce_mesh = frames.at_floor();
            } else {
                let previous = self.relief.level;
                self.relief.story = Some((previous, Default::default()));
                // Give the fine elevation data a chance on integrated GPUs.
                // Keep software rendering and already reduced levels at Eco.
                self.set_relief_level(if previous == 1 { 2 } else { previous });
                can_reduce_mesh = false;
            }
        } else if let Some((previous, _)) = self.relief.story.take() {
            self.set_relief_level(previous);
        }
        // A coarser mesh can raise the ground through the pilot just after
        // takeoff. Let resolution and vegetation adapt, keep the same slope.
        if can_reduce_mesh
            && self.paraglider_pose().is_none()
            && (mobile || self.relief.quality == Quality::Auto)
            && self.relief.level > 0
            && if mobile {
                // Let resolution respond first. Normal 30 Hz jitter is not overload.
                self.relief.governor.push_with_budget(frame_ms, 1000. / 25.)
            } else {
                self.relief.governor.push(frame_ms)
            }
        {
            self.set_relief_level(step_down(self.relief.level));
        }
        if let Some(gpu) = &mut self.gpu {
            gpu.ultra_terrain = self.relief.level == Quality::Ultra.level(self.relief.class);
        }
        self.receive_fine_tiles();
    }

    fn set_relief_level(&mut self, level: u8) {
        self.relief.governor.reset();
        relief::publish_level(level);
        if level == self.relief.level {
            return;
        }
        self.relief.level = level;
        self.relief.clear_nearby();
        let cap = self.relief_cap();
        // Tiles deeper than the cap go: the walker's height and the picking
        // then follow what is drawn, and the memory comes back.
        let too_deep: Vec<TileId> = self
            .heights
            .keys()
            .copied()
            .filter(|id| id.level > cap)
            .collect();
        for id in too_deep {
            self.meshes.remove(&id);
            if self.heights.remove(&id).is_some() {
                self.tile_changes.push(TileChange::Unloaded(id));
            }
            self.relief.last_used.remove(&id);
        }
        let stride = relief_detail(level).effective_stride(self.layout.segments);
        if stride != self.relief.stride {
            self.relief.stride = stride;
            self.rebuild_meshes();
            // The same leaves now use different triangles, including Eco.
            self.redrape.trail_queued += pyren3d_terrain::mark_lines(
                self.trail_state.lines.iter_mut(),
                &self.layout,
                TileChange::Unloaded(TileId {
                    level: 0,
                    x: 0,
                    y: 0,
                }),
            );
        }
    }

    fn rebuild_meshes(&mut self) {
        let ids: Vec<TileId> = self.meshes.keys().copied().collect();
        for id in ids {
            let Some(tile) = self.heights.get(&id) else {
                continue;
            };
            if let Ok(cpu) = build_mesh_strided(&self.layout, id, tile, self.relief.stride) {
                let Some(gpu) = &self.gpu else { return };
                self.meshes.insert(id, gpu.upload_mesh(&cpu));
            }
        }
    }

    fn receive_fine_tiles(&mut self) {
        let arrived: Vec<Arrival> = INBOX.with(|inbox| {
            let mut inbox = inbox.borrow_mut();
            let take = inbox.len().min(MAX_UPLOADS_PER_FRAME);
            inbox.drain(..take).collect()
        });
        let cap = self.relief_cap();
        for (id, result) in arrived {
            self.relief.pending.remove(&id);
            if id.level > cap {
                continue;
            }
            match result {
                Ok(heights) => {
                    if let Some(gpu) = &self.gpu {
                        match build_mesh_strided(&self.layout, id, &heights, self.relief.stride) {
                            Ok(cpu) => {
                                self.meshes.insert(id, gpu.upload_mesh(&cpu));
                            }
                            Err(err) => {
                                web_sys::console::warn_1(&format!("tuile fine {id}: {err}").into());
                                self.relief.failed.insert(id);
                                continue;
                            }
                        }
                    }
                    self.heights.insert(id, heights);
                    self.tile_changes.push(TileChange::Loaded(id));
                    self.relief.last_used.insert(id, self.relief.frame_no);
                }
                Err(err) => {
                    web_sys::console::warn_1(&format!("tuile fine {id}: {err}").into());
                    self.relief.failed.insert(id);
                }
            }
        }
    }

    // Measure clearance to the height interval already computed at upload.
    // While planning a missing tile, its resident parent is a conservative
    // estimate. No extra DEM sampling or per-frame scan of vertices.
    fn local_elevation(&self, mut id: TileId, eye: f64) -> f64 {
        // The map has no perspective or GPU bounding boxes. Use horizontal
        // distance so a high mountain still gets the selected ground detail.
        if self.gpu.is_none() {
            return eye;
        }
        loop {
            if let Some(mesh) = self.meshes.get(&id) {
                return eye.clamp(f64::from(mesh.lo[1]), f64::from(mesh.hi[1]));
            }
            if id.level == 0 {
                return self.reference_elevation;
            }
            id = TileId {
                level: id.level - 1,
                x: id.x / 2,
                y: id.y / 2,
            };
        }
    }

    /// Tiles to draw this frame, and the fetches and evictions that go with it.
    pub(super) fn select_for_draw(&mut self) -> Vec<TileId> {
        let step = relief_detail(self.relief.level);
        let cap = self.relief_cap();
        let policy = SplitPolicy {
            max_level: cap,
            fine_min_level: self.relief.fine_min,
            split_factor: step.split_factor,
            fine_split_factor: step.fine_split_factor,
        };
        let camera = [
            f64::from(self.camera.position.x),
            f64::from(self.camera.position.y),
            f64::from(self.camera.position.z),
        ];
        let mut drawn = {
            let heights = &self.heights;
            select_by_elevation(
                &self.layout,
                camera,
                &|id| self.local_elevation(id, camera[1]),
                policy,
                &|id| heights.contains_key(&id),
            )
        };
        if cap >= self.relief.fine_min && self.relief.detail.is_some() {
            if self.walking_landscape() || self.trail_realiste_active() {
                let [x, _, y] = self.trail_feet();
                // Include the widest local switchback (24 m) and the slope probes.
                drawn.match_ground_levels(&self.layout, [x, y], 30., self.relief.base_max);
            }
            self.plan_fine_tiles(camera, policy);
        } else {
            self.relief.wanted = 0;
        }
        for id in &drawn.leaves {
            if id.level >= self.relief.fine_min {
                self.relief.last_used.insert(*id, self.relief.frame_no);
            }
        }
        self.evict_fine_tiles();
        self.publish_relief(&drawn);
        drawn.leaves
    }

    fn plan_fine_tiles(&mut self, camera: [f64; 3], policy: SplitPolicy) {
        let Some(detail) = self.relief.detail.clone() else {
            return;
        };
        let base_max = self.relief.base_max;
        let wanted: Selection = {
            let failed = &self.relief.failed;
            select_by_elevation(
                &self.layout,
                camera,
                &|id| self.local_elevation(id, camera[1]),
                policy,
                &|id| id.level <= base_max || (detail.has_tile(id) && !failed.contains(&id)),
            )
        };
        let mut missing = Vec::new();
        let mut count = 0usize;
        for id in &wanted.visited {
            if id.level < self.relief.fine_min {
                continue;
            }
            count += 1;
            self.relief.last_used.insert(*id, self.relief.frame_no);
            if !self.heights.contains_key(id) && !self.relief.pending.contains(id) {
                missing.push(*id);
            }
        }
        self.relief.wanted = count;
        // Only use spare bandwidth. A tunnel can cut to a distant valley:
        // prime its central tiles, without changing the current draw selection.
        if missing.is_empty()
            && self.relief.pending.is_empty()
            && self.relief.frame_no.is_multiple_of(8)
        {
            if let Some(story) = self.dawn.as_ref().filter(|s| !s.paused) {
                let next = story.ahead();
                let distant = next.distance(story.position(0.)) > 300.;
                let preview = select_gated(
                    &self.layout,
                    [
                        next.x,
                        if distant {
                            self.reference_elevation
                        } else {
                            camera[1]
                        },
                        next.y,
                    ],
                    self.reference_elevation,
                    if distant {
                        SplitPolicy {
                            fine_split_factor: 1.1,
                            ..policy
                        }
                    } else {
                        policy
                    },
                    &|id| {
                        id.level <= base_max
                            || (detail.has_tile(id) && !self.relief.failed.contains(&id))
                    },
                );
                let spare = FINE_CACHE_MAX.saturating_sub(count);
                for id in preview
                    .visited
                    .into_iter()
                    .filter(|id| {
                        id.level > base_max
                            && self.relief.last_used.get(id) != Some(&self.relief.frame_no)
                    })
                    .take(spare)
                {
                    if !self.heights.contains_key(&id) {
                        missing.push(id);
                    }
                }
            }
        }
        // Shallow tiles first: a parent must be there before its children matter.
        // Within a level, finish the sibling quartet nearest the camera
        // first. A lone child cannot improve the visible surface.
        missing.sort_by_cached_key(|id| {
            let parent = TileId {
                level: id.level - 1,
                x: id.x / 2,
                y: id.y / 2,
            };
            let (x, z) = self.layout.tile_origin(parent);
            let half = self.layout.tile_size(parent.level) * 0.5;
            let d2 = (x + half - camera[0]).powi(2) + (z + half - camera[2]).powi(2);
            (id.level, d2 as u64, parent.x, parent.y)
        });
        for id in missing {
            if self.relief.pending.len() >= MAX_PENDING {
                break;
            }
            self.relief.pending.insert(id);
            let samples = (self.layout.samples() * self.layout.samples()) as usize;
            wasm_bindgen_futures::spawn_local(async move {
                let url = super::tile_url(id);
                let result = match fetch_bytes(&url).await {
                    Ok(bytes) => {
                        decode_u16_le(&bytes, samples).map_err(|err| format!("{url}: {err}"))
                    }
                    Err(err) => Err(err),
                };
                INBOX.with(|inbox| inbox.borrow_mut().push((id, result)));
            });
        }
    }

    /// Past the cache size, the fine tiles unused for longest go first. A tile
    /// used this frame stays.
    fn evict_fine_tiles(&mut self) {
        let fine_min = self.relief.fine_min;
        let mut loaded: Vec<(u64, TileId)> = self
            .heights
            .keys()
            .filter(|id| id.level >= fine_min)
            .map(|id| (self.relief.last_used.get(id).copied().unwrap_or(0), *id))
            .collect();
        if loaded.len() <= FINE_CACHE_MAX {
            return;
        }
        loaded.sort_by_key(|(used, _)| *used);
        let excess = loaded.len() - FINE_CACHE_MAX;
        for (used, id) in loaded.into_iter().take(excess) {
            if used >= self.relief.frame_no {
                break;
            }
            self.meshes.remove(&id);
            if self.heights.remove(&id).is_some() {
                self.tile_changes.push(TileChange::Unloaded(id));
            }
            self.relief.last_used.remove(&id);
        }
    }

    fn publish_relief(&mut self, drawn: &Selection) {
        let cap = self.relief_cap();
        let loaded = self.fine_loaded();
        let has_fine = self.relief.detail.is_some();
        let visible = has_fine && fine_credit_visible(cap, self.relief.fine_min, loaded);
        let text = self
            .relief
            .detail
            .as_ref()
            .map_or(ATTRIBUTION_MDT05, |detail| detail.attribution.as_str());
        relief::sync_credit(visible, text);
        let drawn_fine = drawn
            .leaves
            .iter()
            .filter(|id| id.level >= self.relief.fine_min)
            .count();
        if self.relief.frame_no & 15 == 0 {
            relief::publish_info(format!(
                "{{\"level\":{},\"label\":\"{}\",\"chosen\":{},\"maxLevel\":{},\"stride\":{},\"fineLoaded\":{},\"fineDrawn\":{},\"lidar\":\"{}\",\"lidarTriangles\":{},\"lidarStones\":{},\"nearTriangles\":{},\"fineWanted\":{},\"pending\":{},\"failed\":{},\"renderer\":{},\"gpuClass\":\"{:?}\"}}",
                self.relief.level,
                relief_detail(self.relief.level).label,
                self.relief.quality != Quality::Auto,
                cap,
                self.relief.stride,
                loaded,
                drawn_fine,
                self.relief.lidar.status(),
                self.relief.lidar.triangles(),
                self.relief.lidar.stones,
                self.relief.nearby.values().map(|t|t.added).sum::<usize>(),
                self.relief.wanted,
                self.relief.pending.len(),
                self.relief.failed.len(),
                serde_json::Value::String(self.relief.renderer.clone()),
                self.relief.class,
            ));
        }
    }
}
