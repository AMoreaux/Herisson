//! « Détail du relief » (US-15) in the frame loop: which fine tiles to fetch,
//! when to drop them, the mesh density, and the slow-GPU guard.
//!
//! Levels 0 to 4 (GLO-30) are loaded at start and never leave. Levels 5 and 6
//! (MDT05) are fetched one by one while the camera is near and dropped when it
//! leaves or when the quality decreases. Adventure has a permanent copy of
//! level six. Near the player it supplies complete groups before streaming.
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

// None reserves an upload slot for a bundled tile. If the player leaves
// Adventure before it is drawn, the next frame drops the reservation.
type Arrival = (TileId, Option<Result<Vec<u16>, String>>);

thread_local! {
    static INBOX: RefCell<Vec<Arrival>> = const { RefCell::new(Vec::new()) };
}

#[derive(Default)]
struct NearTile {
    eye: glam::Vec3,
    ways: usize,
    shelves: bool,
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
    pub(super) base_count: usize,
    base_ranges: HashMap<TileId, (f32, f32)>,
    credit: Option<(bool, bool)>,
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
            None => (index.max_level, index.max_level + 1),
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
            base_count: 0,
            base_ranges: HashMap::new(),
            credit: None,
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

    fn replace_nearby(&mut self, id: TileId, tile: NearTile) {
        let refined = tile.trails.is_some();
        let old = self.nearby.insert(id, tile);
        if refined || old.is_some_and(|t| t.trails.is_some()) {
            self.lidar.revision += 1;
        }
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

    pub(super) fn index_base(
        &mut self,
        layout: &pyren3d_terrain::QuadtreeLayout,
        heights: &HashMap<TileId, Vec<u16>>,
    ) {
        self.base_ranges.clear();
        for (&id, tile) in heights {
            if id.level <= self.base_max {
                if let Some(bounds) =
                    pyren3d_terrain::regional_elevation_range(layout, id, tile, self.stride)
                {
                    self.base_ranges.insert(id, bounds);
                }
            }
        }
    }

    pub fn base_max(&self) -> u32 {
        self.base_max
    }

    pub fn stride(&self) -> u32 {
        self.stride
    }
}

impl App {
    // Keep the entire stance inside the tread even when orbiting the walker.
    pub(super) fn relief_focus(&self) -> glam::Vec3 {
        if self.mode == super::CameraMode::Trail && !self.nav.detached() {
            glam::Vec3::from_array(self.trail_feet().map(|v| v as f32))
        } else {
            self.camera.position
        }
    }

    /// At most one replacement upload per frame. Never rebuild the resident
    /// DEM cache on a style change or a quality downgrade.
    pub(super) fn update_nearby(&mut self, selected: &[TileId], ground: f32, sculpt: bool) {
        let eye = self.relief_focus();
        let altitude = self.camera.position.y - ground;
        let level = self.relief_cap();
        let span = self.layout.tile_size(level) as f32;
        let stride = self.relief.stride;
        let segments = self.layout.segments / stride;
        let step = span / segments as f32;
        // Adventure keeps its permanent terrain and only cuts the rated paths.
        let shelves = self.trail.adventure.is_none()
            && self.relief.level >= 2
            && stride == 1
            && (4.0..=10.).contains(&step);
        let trail_budget = (sculpt && altitude < 65. && step <= 45.).then(|| {
            // Refine only quads bordering a path on the regional DEM.
            let mut budget = self.relief.lidar.budget;
            budget.radius = budget.radius.min(34.);
            budget
        });
        if self.relief.lidar.patch().is_some()
            || (!shelves && trail_budget.is_none())
            || altitude > 85.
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
        let range = if shelves {
            82.
        } else {
            trail_budget.map_or(0., |b| b.radius)
        };
        let mut removed_trails = false;
        self.relief.nearby.retain(|id, t| {
            let keep = eligible(*id)
                && selected.contains(id)
                && distance(*id) < (range + 13.).powi(2)
                && t.ways == ways
                && t.shelves == shelves
                && t.trail_budget == trail_budget;
            removed_trails |= !keep && t.trails.is_some();
            keep
        });
        if removed_trails {
            self.relief.lidar.revision += 1;
        }
        // Allow for the six-metre fade plus a metre around the feet, even
        // with the smallest mobile budget.
        let refresh = trail_budget.map_or(16., |b| (b.radius - 7.).clamp(1., 8.));
        let Some(id) = selected
            .iter()
            .copied()
            .filter(|id| {
                eligible(*id)
                    && distance(*id) < range * range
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
        let index = self.trail_state.path_index(&self.layout);
        let mut tile = NearTile {
            eye,
            ways,
            shelves,
            trail_budget,
            ..Default::default()
        };
        let center = glam::vec2(eye.x, eye.z);
        let paths = trail_budget.and_then(|budget| {
            let areas = self.trail_state.areas.as_deref()?;
            let paths = lidar::Tread::new(index?, areas, center, budget.radius);
            (!paths.is_empty()).then_some((budget, paths))
        });
        // Off trail, cache the empty window without rebuilding the base mesh.
        if !shelves && paths.is_none() {
            self.relief.replace_nearby(id, tile);
            return;
        }
        let Some(heights) = self.heights.get(&id) else {
            return;
        };
        let Ok(mut cpu) = build_mesh_strided(&self.layout, id, heights, stride) else {
            return;
        };
        // Eco requests half resolution, but Adventure still draws every L6 post.
        let segments =
            self.layout.segments / pyren3d_terrain::mesh_stride(&self.layout, id, stride);
        let first_new = cpu.vertices.len();
        let shelves_added = if shelves && id.level == level {
            crate::near_relief::refine(&mut cpu, (segments + 1).pow(2), eye, |p| {
                let (x, z) = (p.x as f64, p.z as f64);
                self.trail_state.lakes.in_water(x, z)
                    || index.is_some_and(|idx| {
                        idx.nearest([x, z], f64::from(step * 0.75 + 1.25)).is_some()
                    })
            })
        } else {
            0
        };
        tile.surface =
            (shelves_added > 0).then(|| crate::near_relief::Surface::from_mesh(&cpu, first_new));
        let before = cpu.surface_count;
        tile.trails = paths.and_then(|(budget, paths)| {
            lidar::refine(&mut cpu, segments, center, budget, &paths, None)
        });
        tile.added = shelves_added + ((cpu.surface_count - before) / 3) as usize;
        let Some(gpu) = &self.gpu else { return };
        tile.mesh = (tile.added > 0).then(|| gpu.upload_mesh(&cpu));
        self.relief.replace_nearby(id, tile);
    }

    fn relief_cap(&self) -> u32 {
        let last = self
            .relief
            .detail
            .as_ref()
            .map_or(self.relief.base_max, |d| d.max_level);
        relief_detail(self.relief.level).effective_max_level(self.relief.base_max, last)
    }

    /// US-33 (S-5): fine relief tiles requested and not arrived yet.
    pub(super) fn relief_in_flight(&self) -> usize {
        self.relief.pending.len()
    }

    fn fine_loaded(&self) -> usize {
        // The base tiles are never evicted.
        self.heights.len().saturating_sub(self.relief.base_count)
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
        // Preserve the L6 contact group through a quality change. The
        // camera and the feet need it before this frame's draw selection.
        let [x, _, y] = self.trail_feet();
        let adventure = self.trail.adventure.is_some();
        let layout = self.layout.clone();
        self.discard_tiles(|id| {
            if id.level <= cap {
                return false;
            }
            if adventure && id.level == 6 {
                // Keep the entire parent on either side of a nearby seam.
                let parent = TileId {
                    level: 4,
                    x: id.x / 4,
                    y: id.y / 4,
                };
                return !layout.near_walker(parent, [x, y]);
            }
            true
        });
        let stride = relief_detail(level).effective_stride(self.layout.segments);
        if stride != self.relief.stride {
            self.relief.stride = stride;
            // The spacing of an L6 contact tile never changes.
            self.meshes.retain(|id, _| adventure && id.level == 6);
            if self.gpu.is_some() {
                self.relief.index_base(&self.layout, &self.heights);
            }
            // The same leaves now use different triangles, including Eco.
            if let Some(gps) = &mut self.dest.gps {
                gps.line.mark(
                    &self.layout,
                    TileChange::Unloaded(TileId {
                        level: 0,
                        x: 0,
                        y: 0,
                    }),
                );
            }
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

    /// The northern Adventure extension and the streamed tiles share IDs.
    /// Drop the previous surface before either mode computes its first pose.
    pub(super) fn change_walk_surface(&mut self) {
        self.discard_tiles(|id| id.level == 6);
        self.trail_note_drawn(&[]);
        self.relief.clear_nearby();
        self.relief.lidar.stop();
    }

    fn discard_tiles(&mut self, discard: impl Fn(TileId) -> bool) {
        let too_deep: Vec<TileId> = self
            .heights
            .keys()
            .copied()
            .filter(|id| discard(*id))
            .collect();
        for id in too_deep {
            self.meshes.remove(&id);
            if self.heights.remove(&id).is_some() {
                self.tile_changes.push(TileChange::Unloaded(id));
            }
            self.relief.last_used.remove(&id);
        }
    }

    fn upload_selected(&mut self, leaves: &[TileId]) {
        let Some(gpu) = &self.gpu else { return };
        for &id in leaves {
            self.meshes.entry(id).or_insert_with(|| {
                let mesh =
                    build_mesh_strided(&self.layout, id, &self.heights[&id], self.relief.stride)
                        .expect("validated tile dimensions and selection");
                gpu.upload_mesh(&mesh)
            });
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
            if id.level > cap || self.heights.contains_key(&id) {
                continue;
            }
            // An in-flight response may belong to a previous mode.
            let bundled = self
                .trail
                .adventure
                .as_ref()
                .and_then(|_| pyren3d_terrain::adventure_tile(&self.layout, id));
            let Some(result) = bundled.map(|grid| Ok(grid.to_vec())).or(result) else {
                continue;
            };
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
            if let Some(&(lo, hi)) = self.relief.base_ranges.get(&id) {
                return eye.clamp(f64::from(lo), f64::from(hi));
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
        if self.trail.adventure.is_some() {
            let [x, _, y] = self.trail_feet();
            drawn.adventure_ground(&self.layout, [x, y]);
            for &id in &drawn.leaves {
                if id.level != 6 || self.heights.contains_key(&id) {
                    continue;
                }
                let Some(tile) = pyren3d_terrain::adventure_tile(&self.layout, id) else {
                    continue;
                };
                self.heights.insert(id, tile.to_vec());
                self.tile_changes.push(TileChange::Loaded(id));
            }
        }
        for id in &drawn.leaves {
            if id.level >= self.relief.fine_min {
                self.relief.last_used.insert(*id, self.relief.frame_no);
            }
        }
        self.upload_selected(&drawn.leaves);
        if self.fine_loaded() > FINE_CACHE_MAX {
            self.evict_fine_tiles();
        }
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
            if self.trail.adventure.is_some()
                && pyren3d_terrain::adventure_tile(&self.layout, id).is_some()
            {
                INBOX.with(|inbox| inbox.borrow_mut().push((id, None)));
                continue;
            }
            let samples = (self.layout.samples() * self.layout.samples()) as usize;
            wasm_bindgen_futures::spawn_local(async move {
                let url = super::tile_url(id);
                let result = match fetch_bytes(&url).await {
                    Ok(bytes) => {
                        decode_u16_le(&bytes, samples).map_err(|err| format!("{url}: {err}"))
                    }
                    Err(err) => Err(err),
                };
                INBOX.with(|inbox| inbox.borrow_mut().push((id, Some(result))));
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
        let visible = (has_fine && fine_credit_visible(cap, self.relief.fine_min, loaded))
            || pyren3d_terrain::ridge_detail_visible(&self.layout, &drawn.leaves);
        let credit = (visible, visible && self.trail.adventure.is_some());
        if self.relief.credit != Some(credit) {
            self.relief.credit = Some(credit);
            let text = self
                .relief
                .detail
                .as_ref()
                .map_or(ATTRIBUTION_MDT05, |detail| detail.attribution.as_str());
            if credit.1 {
                relief::sync_credit(
                    true,
                    &format!("{text} · MNT LiDAR HD © IGN France, Licence Ouverte 2.0"),
                );
            } else {
                relief::sync_credit(visible, text);
            }
        }
        if self.relief.frame_no & 15 != 0 {
            return;
        }
        let drawn_fine = drawn
            .leaves
            .iter()
            .filter(|id| id.level >= self.relief.fine_min)
            .count();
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
