//! Camera-local streaming. A request owns its inbox so a cancelled response
//! cannot displace the current terrain, even after a return to the same key.
use super::{now_ms, App};
use crate::lidar::{self, Detail, Key, Patch, Surface};
use glam::{Vec2, Vec3};
use pyren3d_terrain::{build_mesh_strided, TileId};
use std::cell::RefCell;
use std::collections::{HashMap, VecDeque};
use std::rc::Rc;

use wasm_bindgen::JsCast;
use wasm_bindgen_futures::JsFuture;

struct Request {
    key: Key,
    expires: f64,
    controller: web_sys::AbortController,
    result: Rc<RefCell<Option<Option<Patch>>>>,
}

impl Drop for Request {
    fn drop(&mut self) {
        self.controller.abort();
    }
}

async fn download(url: &str, signal: web_sys::AbortSignal) -> Option<Vec<u8>> {
    let init = web_sys::RequestInit::new();
    init.set_signal(Some(&signal));
    init.set_credentials(web_sys::RequestCredentials::Omit);
    let response: web_sys::Response =
        JsFuture::from(web_sys::window()?.fetch_with_str_and_init(url, &init))
            .await
            .ok()?
            .dyn_into()
            .ok()?;
    if !response.ok() {
        return None;
    }
    let buffer = JsFuture::from(response.array_buffer().ok()?).await.ok()?;
    Some(js_sys::Uint8Array::new(&buffer).to_vec())
}

fn pack_base() -> String {
    web_sys::window()
        .and_then(|w| w.document())
        .and_then(|d| d.document_element())
        .and_then(|html| html.get_attribute("data-lidar"))
        .unwrap_or_default()
}

struct Tile {
    generation: u64,
    center: Vec2,
    key: Key,
    // A ridge can already cover the entire local window. Keep this result
    // until the same movement, data or quality change as a refined mesh.
    replacement: Option<Replacement>,
}

struct Replacement {
    surface: Surface,
    mesh: super::GpuMesh,
    added: usize,
}

#[derive(Default)]
pub(super) struct Stream {
    active: bool,
    base: Option<String>,
    generation: u64,
    snow: u8,
    ways: usize,
    previous: Option<Vec2>,
    pending: Option<Request>,
    failed: HashMap<Key, f64>,
    pub budget: lidar::Budget,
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
        Some(&self.tiles.get(id)?.replacement.as_ref()?.mesh)
    }
    pub fn triangles(&self) -> usize {
        self.tiles
            .values()
            .filter_map(|t| t.replacement.as_ref())
            .map(|r| r.added)
            .sum()
    }
    pub fn status(&self) -> &'static str {
        self.status
    }
    pub fn patch(&self) -> Option<&Patch> {
        self.active.then(|| self.cache.front()).flatten()
    }
    pub fn patch_at(&self, p: Vec2) -> Option<&Patch> {
        let main = self.patch()?;
        if self.budget.radius <= 40.
            || self.base.as_deref().unwrap_or_default().is_empty()
            || lidar::offset(main.key, p).abs().max_element() < 160.
        {
            return Some(main);
        }
        self.cache
            .iter()
            .find(|q| q.key == lidar::massif_key(p))
            .or(Some(main))
    }
    pub fn sample(&self, p: Vec2) -> Option<(f32, Vec3)> {
        self.tiles
            .values()
            .find_map(|t| t.replacement.as_ref()?.surface.sample(p))
    }
    fn clear(&mut self) {
        if !self.tiles.is_empty() {
            self.tiles.clear();
            self.revision += 1;
        }
        self.active = false;
        self.stones = 0;
    }
    pub(super) fn stop(&mut self) {
        self.clear();
        self.previous = None;
        self.pending = None;
        self.cache.clear();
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
    fn request(&mut self, key: Key, mobile: bool, now: f64) -> bool {
        let base = self.base.as_deref().unwrap_or_default();
        let packed = !base.is_empty();
        let url = if packed {
            let ext = if mobile { "m" } else { "h" };
            format!("{base}/{}_{}.{ext}", key.0, key.1)
        } else if option_env!("HERISSON_LIDAR") == Some("1") {
            format!("hd/{}/{}?v=2", key.0, key.1)
        } else if let Some(url) = lidar::pilot_url(key) {
            crate::asset_url(&url)
        } else {
            return false;
        };
        let Ok(controller) = web_sys::AbortController::new() else {
            return false;
        };
        let signal = controller.signal();
        let result = Rc::new(RefCell::new(None));
        self.pending = Some(Request {
            key,
            controller,
            expires: now + 12000.,
            result: result.clone(),
        });
        wasm_bindgen_futures::spawn_local(async move {
            let patch = download(&url, signal).await.and_then(|data| {
                if packed {
                    Patch::compact(key, &data, mobile)
                } else {
                    Patch::decode(key, data)
                }
            });
            *result.borrow_mut() = Some(patch);
        });
        true
    }

    fn poll(&mut self, position: Vec2, mobile: bool) {
        let now = now_ms();
        let packed = !self.base.get_or_insert_with(pack_base).is_empty();
        let key = if packed {
            lidar::massif_key(position)
        } else {
            lidar::key(position)
        };
        let previous = self.previous.replace(position).unwrap_or(position);
        self.failed.retain(|_, until| now < *until);
        if let Some(request) = &self.pending {
            let result = request.result.borrow_mut().take();
            if result.is_some() || now >= request.expires {
                if let Some(patch) = result.flatten() {
                    // Keep the active window first until the camera crosses.
                    if self.budget.radius > 40. {
                        self.generation += 1;
                    }
                    self.cache.insert(self.cache.len().min(1), patch);
                } else {
                    self.failed.insert(request.key, now + 15000.);
                }
                self.pending = None;
            }
        }
        let hit = self.cache.iter().position(|p| p.key == key);
        let nearby = hit.or_else(|| {
            self.cache.iter().position(|p| {
                lidar::offset(p.key, position).abs().max_element() < if packed { 164. } else { 85. }
            })
        });
        self.active = nearby.is_some();
        if let Some(i) = nearby {
            self.cache.swap(0, i);
        }
        // Keep required neighbours ahead of stale windows, including on a diagonal.
        if packed && self.budget.radius > 40. && self.active {
            let mut slot = 1;
            for k in lidar::neighbours(position, self.budget.radius) {
                if let Some(i) = self
                    .cache
                    .iter()
                    .position(|q| q.key == k)
                    .filter(|i| *i >= slot)
                {
                    self.cache.swap(slot, i);
                    slot += 1;
                }
            }
        }
        self.cache.truncate(if mobile { 3 } else { 5 });
        let mut blocked = self.failed.contains_key(&key);
        if hit.is_none() {
            if self.pending.as_ref().is_some_and(|r| r.key != key) {
                self.pending = None;
            }
            if !blocked && self.pending.is_none() && !self.request(key, mobile, now) {
                blocked = true;
            }
        } else if packed && self.pending.is_none() {
            let needed = lidar::neighbours(position, self.budget.radius).find(|k| {
                self.budget.radius > 40.
                    && !self.failed.contains_key(k)
                    && !self.cache.iter().any(|q| q.key == *k)
            });
            if let Some(next) = needed.or_else(|| lidar::ahead(position, previous, mobile)) {
                if !self.failed.contains_key(&next) && !self.cache.iter().any(|p| p.key == next) {
                    self.request(next, mobile, now);
                }
            }
        }
        let source = self.patch().map(|p| p.at(position).0);
        self.report(match source {
            // Survey coverage alone does not mean the ground under the
            // camera was displaced. Permanent ridge cells keep their mesh.
            Some(_) if self.sample(position).is_none() => "Relief régional",
            Some(1) => "LiDAR · IGN Espagne",
            Some(2) => "LiDAR · PNOA",
            Some(3) => "LiDAR · IGN France",
            Some(4) => "LiDAR · ICGC",
            Some(5) => "LiDAR · ICGC 2 m",
            None if !blocked => "Chargement du relief…",
            _ => "Relief régional",
        });
    }
}

impl App {
    /// Visual contacts only. Never feed these displacements to physics,
    /// distance, ascent, routing, difficulty or multiplayer synchronization.
    pub(super) fn rendered_surface(&self, x: f64, z: f64) -> Option<(f32, Vec3)> {
        if let Some(sample) = self.relief.refined_sample(Vec2::new(x as f32, z as f32)) {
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

    pub(super) fn update_lidar(&mut self, selected: &[TileId], ground: f32, sculpt: bool) {
        let focus = self.relief_focus();
        let pos = Vec2::new(focus.x, focus.z);
        let stride = self.relief.stride();
        let detail = crate::relief::detail();
        let mobile = self.mobile.is_some();
        let mut budget = detail.budget(mobile, self.vegetation_tier() >= 3);
        let cinema = !mobile && crate::relief::cinematic();
        let snow = if cinema {
            (self.weather.snowpack.cover(ground) * 10.).round() as u8
        } else {
            0
        };
        if cinema {
            let range = crate::relief::range();
            budget.radius = range.terrain();
            budget.stones = 3600 + usize::from(range.metres()) * 8;
        }
        let state = &mut self.relief.lidar;
        let ways = if sculpt {
            self.trail_state.world.len()
        } else {
            0
        };
        if state.snow != snow || state.ways != ways {
            state.ways = ways;
            state.snow = snow;
            state.generation += 1;
        }
        if state.stride != stride || state.detail != detail || state.budget != budget {
            if cinema && state.detail == detail && state.stride == stride {
                state.generation += 1;
            } else {
                state.clear();
            }
            state.budget = budget;
            state.revision += 1;
            state.stride = stride;
            state.detail = detail;
        }
        if self.trail.adventure.is_some()
            || crate::ortho::illustrated()
            || self.mode == super::CameraMode::Map
            || self.camera.position.y - ground > 65.
            || pos.x.abs() > 9430.
            || pos.y.abs() > 9998.
        {
            state.stop();
            state.report("LiDAR selon la zone au sol");
            return;
        }
        state.poll(pos, mobile);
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
                && distance(*id) < budget.radius + 10.
                && (t.center - pos).length() < budget.radius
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
                    && distance(*id) < budget.radius
                    && state.tiles.get(id).is_none_or(|t| {
                        t.generation != state.generation
                            || t.key != key
                            || t.center.distance(pos)
                                > (budget.radius * 0.45).min(if mobile { 10. } else { 8. })
                    })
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
        let paths = sculpt
            .then(|| self.trail_state.path_index(&self.layout))
            .flatten()
            .zip(self.trail_state.areas.as_deref())
            .map(|(index, areas)| lidar::Tread::new(index, areas, pos, budget.radius))
            .unwrap_or_default();
        let surface = lidar::refine(
            &mut cpu,
            self.layout.segments / pyren3d_terrain::mesh_stride(&self.layout, id, stride),
            pos,
            budget,
            &paths,
            Some(&|p, height, up| {
                let Some(q) = state.patch_at(p) else {
                    return 0.;
                };
                let raw = q.detail(p);
                let relief = if cinema {
                    q.bedrock(p, height, up, raw)
                } else {
                    raw
                };
                if snow == 0
                    || q.at(p).0 == 0
                    || self.trail_state.lakes.in_water(p.x.into(), p.y.into())
                {
                    return relief;
                }
                let cover = f32::from(snow) * 0.1;
                relief * (1. - 0.45 * cover)
                    + cover * (0.092 + 0.026 * (p.x * 1.6 + p.y * 0.4).sin())
            }),
        );
        let Some(gpu) = &self.gpu else { return };
        let replacement = surface.map(|surface| Replacement {
            surface,
            mesh: gpu.upload_mesh(&cpu),
            added: ((cpu.surface_count - count) / 3) as usize,
        });
        let refined = replacement.is_some();
        let previous = state.tiles.insert(
            id,
            Tile {
                generation: state.generation,
                center: pos,
                key,
                replacement,
            },
        );
        if refined || previous.is_some_and(|t| t.replacement.is_some()) {
            state.revision += 1;
        }
    }
}
