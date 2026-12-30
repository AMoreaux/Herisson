//! Observations always start at the walker's eye, never the map camera.
use super::*;
use glam::Vec3;
use pyren3d_terrain::{ground_height, physio::points_eau::adventure_source};

impl Adventure {
    pub(in crate::app) fn known_cells(&self) -> std::collections::BTreeSet<u32> {
        let sheets: Vec<_> = self
            .pack
            .charts()
            .filter_map(|raw| self.atlas.get(&format!("refuge:{raw}")).map(|s| s.xy))
            .collect();
        self.book.map_cells(&self.atlas, &sheets)
    }
}

impl App {
    pub(in crate::app) fn adventure_water(&self, p: [f64; 2]) -> Option<(String, bool)> {
        if self.trail.free.swimming || !self.can_collect_water(p) {
            return None;
        }
        adventure_source(&self.water.local, &self.water.points, p, false)
            .map(|site| (site.title(), !site.potable))
            .or_else(|| {
                self.waterways
                    .refill_distance(
                        glam::Vec2::new(p[0] as f32, p[1] as f32),
                        pyren3d_terrain::physio::params::Params::v1()
                            .hydratation
                            .remplir_m as f32,
                        &self.trail_state.channels,
                        |q| ground_height(&self.layout, &self.heights, q.x as f64, q.y as f64),
                    )
                    .map(|_| ("Cours d’eau".into(), true))
            })
    }

    pub(super) fn adventure_points(&self, a: &Adventure) -> Value {
        Value::Array(self.water.local.iter().zip(&self.water.points).filter_map(|(xy,site)|{
            let id=format!("eau:{}",site.id);
            a.book.known.contains(&id).then(||json!({"id":id,"xy":xy,"name":site.title(),"potable":site.potable,"kind":"eau"}))
        }).collect())
    }

    // The wrist display only needs a local portion of the journal map.
    pub(super) fn adventure_terrain(&self, a: &Adventure, around: Option<[f64; 2]>) -> Value {
        let cells = a.known_cells();
        let mut tiles = vec![];
        for &id in &cells {
            let xy @ [x, y] = a.atlas.center(id);
            if around.is_some_and(|p| distance(p, xy) > 850.) {
                continue;
            }
            let z = aventure::reference_height(&self.layout, &self.heights, x, y)
                .map(|h| h.round() as i32);
            tiles.push((x, y, z));
        }
        let mut trails = vec![];
        if !cells.is_empty() {
            for path in &self.trail_state.world {
                for seg in path.windows(2) {
                    let [x, _, y] = seg[0];
                    if around.is_some_and(|p| {
                        (f64::from(x) - p[0]).abs() > 650. || (f64::from(y) - p[1]).abs() > 650.
                    }) {
                        continue;
                    }
                    let [u, _, v] = seg[1];
                    if cells.contains(&a.atlas.cell([x.into(), y.into()]))
                        && cells.contains(&a.atlas.cell([u.into(), v.into()]))
                    {
                        trails.push([x, y, u, v].map(|n| n.round() as i32));
                    }
                }
            }
        }
        json!({"tiles":tiles,"trails":trails,"step":CELL_M})
    }

    pub(super) fn adventure_sight(&self) -> Reply {
        let a = self.trail.adventure.as_ref().ok_or("Aventure inactive.")?;
        let zoom = f32::from(a.pack.zoom());
        if a.sight.is_none() || zoom < 1. || self.trail.eye_pitch.is_none() || self.nav.detached() {
            return Err("Porte les jumelles et vise depuis les yeux du personnage.");
        }
        let [x, h, y] = self.trail.feet;
        let eye = self.camera.position;
        if eye.distance(Vec3::new(x as f32, h as f32 + 1.65, y as f32)) > 1.
            || self.trail.free.swimming
        {
            return Err("Attends d’être au sol, en vue subjective.");
        }
        let sun = self.sun_light().elevation_deg;
        if sun <= -5. {
            return Err("La nuit empêche de distinguer les repères éloignés.");
        }
        let visibility = self
            .weather
            .at(h)
            .map_or(20_000., |w| w.visibility_m as f32);
        let range = (zoom * 550.).min(3000.).min(visibility * 0.6)
            * (a.journey.ambient() as f32).clamp(0.1, 1.);
        let aim = crate::project::camera_forward(self.camera.heading_deg, self.camera.pitch_deg);
        let mut best = (0.22 * self.camera.fov_y_deg.to_radians()).cos();
        let mut found = None;
        let mut test = |id: String, name: &str, xy: [f64; 2]| {
            let [u, v] = xy;
            let Some(z) = ground_height(&self.layout, &self.heights, u, v) else {
                return;
            };
            let target = Vec3::new(u as f32, z + 1., v as f32);
            let d = eye.distance(target);
            if !(3. ..range).contains(&d) {
                return;
            }
            let alignment = (target - eye).dot(aim) / d;
            if alignment <= best {
                return;
            }
            let steps = (d / 3.).ceil() as usize;
            if !(1..steps).all(|i| {
                let p = eye.lerp(target, i as f32 / steps as f32);
                ground_height(&self.layout, &self.heights, p.x as f64, p.z as f64)
                    .is_some_and(|t| t < p.y)
            }) || self.vegetation.tree_on_ray(eye, target)
            {
                return;
            }
            best = alignment;
            let access = if id.starts_with("sommet:") {
                a.journey.summit_access(&a.physio.run, &id)
            } else {
                a.journey.route_info(&a.physio.run, &[xy])
            };
            found = Some(json!({"name":name,"id":id,"access":access}));
        };
        for site in &a.atlas.sites {
            test(site.id.clone(), &site.name, site.target([x, y]));
        }
        for (&xy, site) in self.water.local.iter().zip(&self.water.points) {
            test(format!("eau:{}", site.id), &site.title(), xy);
        }
        found.ok_or("Aucun repère visible au centre. Essaie un autre angle.")
    }
}
