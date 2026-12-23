//! Static pilot or optional same-origin LiDAR service. Only the camera requests tiles. A late
//! response can warm the cache, but cannot select a different destination.
use super::{fetch_bytes, now_ms, App};
use crate::lidar::{self, Detail, Key, Patch, Surface};
use glam::{Vec2, Vec3};
use pyren3d_terrain::{build_mesh_strided, TileId};
use std::cell::RefCell;
use std::collections::{HashMap, VecDeque};
use std::rc::Rc;

type Arrival = (Key, Option<Patch>);

struct Tile {
    center: Vec2,
    key: Key,
    surface: Surface,
    mesh: super::GpuMesh,
    added: usize,
}

#[derive(Default)]
pub(super) struct Stream {
    active: bool,
    pending: Vec<Key>,
    failed: Option<(Key, f64)>,
    inbox: Rc<RefCell<Vec<Arrival>>>,
    cache: VecDeque<Patch>,
    tiles: HashMap<TileId, Tile>,
    stride: u32,
    pub detail: Detail,
    pub revision: u64,
    pub stones: usize,
    status: &'static str,
}

impl Stream {
    pub fn mesh(&self, id: &TileId) -> Option<&super::GpuMesh> {
        Some(&self.tiles.get(id)?.mesh)
    }
    pub fn triangles(&self) -> usize {
        self.tiles.values().map(|t| t.added).sum()
    }
    pub fn status(&self) -> &'static str {
        self.status
    }
    pub fn patch(&self) -> Option<&Patch> {
        self.active.then(|| self.cache.front()).flatten()
    }
    pub fn sample(&self, p: Vec2) -> Option<(f32, Vec3)> {
        self.tiles.values().find_map(|t| t.surface.sample(p))
    }
    fn clear(&mut self) {
        if !self.tiles.is_empty() {
            self.tiles.clear();
            self.revision += 1;
        }
        self.active = false;
        self.stones = 0;
    }
    fn report(&mut self, status: &'static str) {
        if self.status == status {
            return;
        }
        self.status = status;
        if let Some(node) = web_sys::window()
            .and_then(|w| w.document())
            .and_then(|d| d.get_element_by_id("lidar-source"))
        {
            node.set_text_content(Some(status));
        }
    }
    fn poll(&mut self, position: Vec2) {
        for (k, result) in self.inbox.borrow_mut().drain(..) {
            self.pending.retain(|p| *p != k);
            if let Some(patch) = result {
                self.cache.push_back(patch);
            } else {
                self.failed = Some((k, now_ms() + 15000.));
            }
        }
        let key = lidar::key(position);
        let hit = self.cache.iter().position(|p| p.key == key);
        let nearby = hit.or_else(|| {
            self.cache.iter().position(|p| {
                let (x, z) = p.key;
                (position - Vec2::new(x as f32, -(z as f32)))
                    .abs()
                    .max_element()
                    < 85.
            })
        });
        self.active = nearby.is_some();
        if let Some(i) = nearby {
            self.cache.swap(0, i)
        }
        while self.cache.len() > 4 {
            self.cache.remove(1);
        }
        let blocked = self
            .failed
            .is_some_and(|(k, retry)| k == key && now_ms() < retry);
        if hit.is_none() && !blocked && self.pending.len() < 2 && !self.pending.contains(&key) {
            let url = if option_env!("HERISSON_LIDAR") == Some("1") {
                format!("hd/{}/{}?v=2", key.0, key.1)
            } else if let Some(url) = lidar::pilot_url(key) {
                url
            } else {
                // In the static build an uncovered key is not a request failure.
                self.active = false;
                self.report("Relief régional");
                return;
            };
            self.pending.push(key);
            let inbox = self.inbox.clone();
            wasm_bindgen_futures::spawn_local(async move {
                let bytes = fetch_bytes(&url).await;
                let patch = bytes.ok().and_then(|bytes| Patch::decode(key, bytes));
                inbox.borrow_mut().push((key, patch));
            });
        }
        let source = self.patch().map(|p| p.at(position).0);
        self.report(match source {
            Some(1) => "LiDAR · IGN Espagne",
            Some(2) => "LiDAR · PNOA",
            Some(3) => "LiDAR · IGN France",
            Some(4) => "LiDAR · ICGC",
            None if !blocked => "Chargement du relief…",
            _ => "Relief régional",
        });
    }
}

impl App {
    /// Visual contacts only. Never feed these displacements to physics,
    /// distance, ascent, routing, difficulty or multiplayer synchronization.
    pub(super) fn rendered_surface(&self, x: f64, z: f64) -> Option<(f32, Vec3)> {
        if let Some(sample) = self.relief.lidar.sample(Vec2::new(x as f32, z as f32)) {
            return Some(sample);
        }
        let base = |x, z| {
            super::app_trail::drawn_ground(
                &self.layout,
                &self.heights,
                &self.trail.drawn,
                self.relief.stride(),
                x,
                z,
            )
            .or_else(|| pyren3d_terrain::ground_height(&self.layout, &self.heights, x, z))
        };
        let h = base(x, z)?;
        let dx = base(x + 0.25, z).unwrap_or(h) - base(x - 0.25, z).unwrap_or(h);
        let dz = base(x, z + 0.25).unwrap_or(h) - base(x, z - 0.25).unwrap_or(h);
        Some((h, Vec3::new(-dx, 0.5, -dz).normalize()))
    }

    pub(super) fn update_lidar(&mut self, selected: &[TileId], ground: f32) {
        let eye = self.camera.position;
        let pos = Vec2::new(eye.x, eye.z);
        let stride = self.relief.stride();
        let state = &mut self.relief.lidar;
        let detail = crate::relief::detail();
        if state.stride != stride || state.detail != detail {
            state.clear();
            state.revision += 1;
            state.stride = stride;
            state.detail = detail;
        }
        if crate::ortho::illustrated()
            || self.mode == super::CameraMode::Map
            || eye.y - ground > 65.
            || pos.x.abs() > 9430.
            || pos.y.abs() > 9998.
        {
            state.clear();
            state.report("LiDAR selon la zone au sol");
            return;
        }
        state.poll(pos);
        if !state.active {
            state.clear();
            return;
        }
        let Some(patch) = state.cache.front() else {
            return;
        };
        let key = patch.key;
        let distance = |id: TileId| {
            let (x, z) = self.layout.tile_origin(id);
            let delta = pos - Vec2::new(x as f32, z as f32);
            (delta
                - delta.clamp(
                    Vec2::ZERO,
                    Vec2::splat(self.layout.tile_size(id.level) as f32),
                ))
            .length()
        };
        let before = state.tiles.len();
        state.tiles.retain(|id, t| {
            selected.contains(id)
                && distance(*id) < detail.radius() + 10.
                && (t.center - pos).length() < detail.radius()
        });
        if before != state.tiles.len() {
            state.revision += 1
        }
        // One GPU replacement per frame, closest first, including GLO-30 in France.
        let Some(id) = selected
            .iter()
            .copied()
            .filter(|id| {
                let step =
                    self.layout.tile_size(id.level) * stride as f64 / self.layout.segments as f64;
                step <= 45.
                    && distance(*id) < detail.radius()
                    && state
                        .tiles
                        .get(id)
                        .is_none_or(|t| t.key != key || t.center.distance(pos) > 8.)
            })
            .min_by(|a, b| distance(*a).total_cmp(&distance(*b)))
        else {
            return;
        };
        let Some(heights) = self.heights.get(&id) else {
            return;
        };
        let Ok(mut cpu) = build_mesh_strided(&self.layout, id, heights, stride) else {
            return;
        };
        let count = cpu.surface_count;
        let Some(surface) =
            lidar::refine(&mut cpu, self.layout.segments / stride, pos, detail, patch)
        else {
            return;
        };
        let mesh = self.gpu.upload_mesh(&cpu);
        state.tiles.insert(
            id,
            Tile {
                center: pos,
                key,
                surface,
                mesh,
                added: ((cpu.surface_count - count) / 3) as usize,
            },
        );
        state.revision += 1;
    }
}
