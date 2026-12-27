//! Water points inside the app (US-29): the extract in local metres, the
//! markers of the Trail Réaliste within 500 m of the runner (nothing in the
//! other modes or sub-modes), the nearest point (« Remplir » within 15 m)
//! and `pyren3dWaterInfo()`.
//!
//! Child module of `app`. Parsing and distances are
//! `pyren3d_terrain::physio::points_eau`; the DOM is `crate::water`.

use glam::{Mat4, Vec2, Vec3, Vec3Swizzles};
use pyren3d_terrain::physio::hydratation_ui::NearPoint;
use pyren3d_terrain::physio::params::Params;
use pyren3d_terrain::physio::points_eau::{nearest, within, WaterPoint};
use pyren3d_terrain::{ground_height, MARKER_LIFT_M};

use super::App;
use crate::project::project_css;

#[derive(Default)]
pub(super) struct WaterState {
    pub points: Vec<WaterPoint>,
    /// Local metres (east, north) of each point.
    pub local: Vec<[f64; 2]>,
    pub potable: Vec<bool>,
    nodes: Vec<web_sys::Element>,
    pub loaded: bool,
    pub failed: bool,
    /// Bumped when the extract arrives (Découvrir recomputes).
    pub version: u64,
    /// In the Réaliste: the nearest point and its distance, m.
    pub nearest: Option<(usize, f64)>,
    /// Manual fallback only. Never add river banks to the automatic water plan.
    pub river_m: Option<f64>,
    /// Markers shown this frame.
    shown: Vec<usize>,
    started: bool,
    atlas_dirty: bool,
}

impl App {
    pub(super) fn flow_frame(&mut self) {
        if let Some(extract) = crate::trails::take_flow() {
            self.waterways = extract.project(&self.layout.projection);
            self.water.atlas_dirty = true;
        }
        // Lines and polygons arrive independently, in either order.
        // Wait for the shoreline result before the first upload. Failed
        // polygons still allow streams, sounds and navigation to work.
        if !self.trail_state.areas_resolved {
            return;
        }
        let eye = self.camera.position;
        let near = eye.y - self.ground_at(eye.x, eye.z) < 260.;
        let Some(gpu) = &mut self.gpu else { return };
        if self.water.atlas_dirty {
            self.water.atlas_dirty = false;
            let origin = Vec2::new(self.layout.origin_x as f32, self.layout.origin_y as f32);
            let span = self.layout.root_size_m as f32;
            gpu.flow.set_atlas(
                &gpu.queue,
                origin,
                span,
                &self.waterways.atlas(origin, span, &self.trail_state.lakes),
            );
        }
        // Don't rebuild the close-up texture while flying over the massif.
        if near {
            if let Some((origin, map)) = self.waterways.refresh(
                eye.xz(),
                &self.trail_state.channels,
                &self.trail_state.lakes,
            ) {
                gpu.flow.set_local(&gpu.queue, origin, &map);
            }
        }
        let drops = self.waterways.drops(eye, |p| {
            super::app_trail::drawn_ground(
                &self.layout,
                &self.heights,
                &self.trail.drawn,
                self.relief.stride(),
                p.x as f64,
                p.y as f64,
            )
        });
        gpu.flow.set_drops(&gpu.queue, &drops);
    }

    pub(super) fn can_collect_water(&self, [x, y]: [f64; 2]) -> bool {
        self.trail_state
            .areas
            .as_ref()
            .is_none_or(|areas| areas.can_collect_water(x, y))
    }

    /// Once per frame, after the Trail moved the runner.
    pub(super) fn water_frame(&mut self, view_proj: Mat4) {
        if !self.water.started {
            self.water.started = true;
            crate::water::load();
            crate::water::expose_hooks();
        }
        if let Some(result) = crate::water::take_loaded() {
            match result {
                Ok(list) => {
                    let projection = self.layout.projection;
                    self.water.local = list
                        .iter()
                        .map(|p| {
                            let (x, y) = projection.to_local(p.lon, p.lat);
                            [x, y]
                        })
                        .collect();
                    self.water.potable = list.iter().map(|p| p.potable).collect();
                    self.water.nodes = crate::water::create_markers(&list);
                    self.water.points = list;
                    self.water.loaded = true;
                }
                Err(_) => self.water.failed = true,
            }
            self.water.version += 1;
        }
        let h = &Params::v1().hydratation;
        let active = self.trail_realiste_active() || self.trail.adventure.is_some();
        let feet = self.trail_feet();
        let runner = [feet[0], feet[2]];
        let accessible = active && self.can_collect_water(runner);
        self.water.nearest = accessible
            .then(|| nearest(&self.water.local, runner))
            .flatten();
        // A mapped water point in reach takes precedence, even if a bank is closer.
        self.water.river_m = if accessible
            && !self.trail.free.swimming
            && !self.water.nearest.is_some_and(|(_, d)| d <= h.remplir_m)
        {
            self.waterways
                .refill_distance(
                    Vec2::new(runner[0] as f32, runner[1] as f32),
                    h.remplir_m as f32,
                    &self.trail_state.channels,
                    |p| ground_height(&self.layout, &self.heights, p.x as f64, p.y as f64),
                )
                .map(f64::from)
        } else {
            None
        };
        let visible: Vec<usize> = if active && !self.trail_realiste_hidden() {
            within(&self.water.local, runner, h.visible_m)
                .into_iter()
                .filter(|(i, _)| {
                    self.trail.adventure.as_ref().is_none_or(|a| {
                        !self.nav.overview()
                            && a.book
                                .known
                                .contains(&format!("eau:{}", self.water.points[*i].id))
                    })
                })
                .map(|(i, _)| i)
                .collect()
        } else {
            Vec::new()
        };
        let css_w = self.canvas.client_width().max(1) as f32;
        let css_h = self.canvas.client_height().max(1) as f32;
        for (i, node) in self.water.nodes.iter().enumerate() {
            let at = visible.contains(&i).then(|| {
                let [x, y] = self.water.local[i];
                let g = ground_height(&self.layout, &self.heights, x, y).unwrap_or(feet[1] as f32);
                project_css(
                    view_proj,
                    Vec3::new(x as f32, g + MARKER_LIFT_M, y as f32),
                    css_w,
                    css_h,
                )
            });
            crate::water::paint_marker(node, at.flatten());
        }
        let on_screen = visible.len();
        self.water.shown = visible;
        let near = self.water.nearest.map(|(i, d)| {
            let p = &self.water.points[i];
            serde_json::json!({
                "index": i,
                "id": p.id,
                "name": p.title(),
                "kind": p.kind.key(),
                "potable": p.potable,
                "distanceM": d,
                "within500m": d <= h.visible_m,
                "remplir": d <= h.remplir_m,
            })
        });
        crate::water::set_info_json(
            serde_json::json!({
                "loaded": self.water.loaded,
                "failed": self.water.failed,
                "count": self.water.points.len(),
                "potable": self.water.potable.iter().filter(|p| **p).count(),
                "nonGuaranteed": self.water.potable.iter().filter(|p| !**p).count(),
                "realiste": active,
                "visibleMarkers": on_screen,
                "visible": self.water.shown.iter().map(|&i| self.water.points[i].id.clone()).collect::<Vec<_>>(),
                "nearest": near,
                "riverBankM": self.water.river_m,
                "visibleM": h.visible_m,
                "remplirM": h.remplir_m,
            })
            .to_string(),
        );
    }

    /// The nearest point within 500 m (Réaliste), and whether « Remplir »
    /// is in reach (15 m).
    pub(super) fn water_near(&self) -> (Option<NearPoint>, bool) {
        let h = &Params::v1().hydratation;
        if let Some(distance_m) = self.water.river_m {
            return (
                Some(NearPoint {
                    title: "Rivière".into(),
                    distance_m,
                    potable: false,
                }),
                true,
            );
        }
        match self.water.nearest.filter(|(_, d)| *d <= h.visible_m) {
            Some((i, d)) => {
                let p = &self.water.points[i];
                (
                    Some(NearPoint {
                        title: p.title(),
                        distance_m: d,
                        potable: p.potable,
                    }),
                    d <= h.remplir_m,
                )
            }
            None => (None, false),
        }
    }
}
