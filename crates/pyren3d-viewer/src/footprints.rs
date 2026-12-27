//! Transient, world-space impressions in Aventure's snow.
//! A two-metre cell holds up to four one-based indices, newest first.
//! The whole lookup fits in a single 16 KiB uniform block.
use crate::snowpack::Snowpack;
use glam::{Vec2, Vec3, Vec3Swizzles};
use std::collections::VecDeque;

mod isards;

const SIDE: usize = 48;
const CELL: f32 = 2.;
const LIMIT: usize = 192;
pub const GRID_BYTES: usize = SIDE * SIDE * 4;
pub const POLE_OFFSET: usize = GRID_BYTES + LIMIT * 32;
pub const BUFFER_BYTES: usize = POLE_OFFSET + LIMIT * 4;
const _: () = assert!(BUFFER_BYTES <= 16384 && LIMIT < 256);

pub fn loose(cover: f32) -> f32 {
    pyren3d_terrain::vegetation::smoothstep(0.48, 0.95, cover)
}

pub fn bare_ice(glacier: bool, cover: f32) -> bool {
    glacier && cover < 0.48
}

/// Mirror the depth of the visible track. At high altitude use a
/// conservative snowline because the shader alone sees individual patches.
pub fn winter_footing(
    cover: f32,
    altitude: f32,
    glacier: bool,
    temp: Option<f64>,
) -> Option<&'static str> {
    let cold = temp.is_some_and(|t| t <= 0.);
    if loose(cover) > 0. && cold {
        Some("powder")
    } else if bare_ice(glacier, cover) {
        Some("ice")
    } else if cover >= 0.3 || altitude >= 3000. {
        Some(if cold { "crust" } else { "snow" })
    } else {
        None
    }
}

struct Print {
    wet: bool,
    mud: bool,
    pole: Option<Vec2>,
    previous: Option<Vec2>,
    center: Vec2,
    altitude: f32,
    forward: Vec2,
    side: f32,
    cover: f32,
    depth: f32,
}

#[derive(Default)]
pub struct Grid {
    pub cells: Vec<u32>,
    pub poles: Vec<u32>,
    pub marks: Vec<[[f32; 4]; 2]>,
    pub origin: Vec2,
    nearby: Vec<(usize, f32)>,
}

impl Grid {
    fn rebuild(&mut self, here: Vec2, prints: &VecDeque<Print>, hooves: &VecDeque<Print>) {
        self.marks.clear();
        self.poles.clear();
        if prints.is_empty() && hooves.is_empty() {
            return;
        }
        self.origin = (here / CELL).floor() * CELL - Vec2::splat(SIDE as f32 * CELL * 0.5);
        self.cells.resize(SIDE * SIDE, 0);
        self.cells.fill(0);
        // Preserve the uniform buffer size even where the hiker doubles back
        // through a herd. Drop distant marks first, then draw boots on top.
        let nearby = &mut self.nearby;
        nearby.clear();
        let mid = self.origin + Vec2::splat(SIDE as f32 * CELL * 0.5);
        for (index, p) in hooves.iter().chain(prints).enumerate() {
            if (p.center - mid).abs().max_element() < SIDE as f32 * CELL * 0.5 + 0.22 {
                nearby.push((index, p.center.distance_squared(here)));
            }
        }
        if nearby.len() > LIMIT {
            nearby.select_nth_unstable_by(LIMIT, |a, b| a.1.total_cmp(&b.1));
            nearby.truncate(LIMIT);
            nearby.sort_unstable_by_key(|(index, _)| *index);
        }
        for &(index, _) in nearby.iter() {
            let p = if index < hooves.len() {
                &hooves[index]
            } else {
                &prints[index - hooves.len()]
            };
            let at = p.center - self.origin;
            // Put a print crossing a cell boundary in both cells.
            // Negative one-based index links adjacent boot prints without
            // expanding the uniform block. Never bridge culled or melted steps.
            let link = p.previous.filter(|prev| {
                loose(p.cover) > 0.
                    && self.marks.last().is_some_and(|m| {
                        m[1][3] <= 0.
                            && loose(m[1][1]) > 0.
                            && [m[0][0], m[0][1]] == prev.to_array()
                    })
            });
            let start = link.unwrap_or(p.center) - self.origin;
            // One packed pair of millimetre offsets per boot keeps the
            // lookup under the 16 KiB budget. Zero means no pole.
            let tip = p.pole.unwrap_or(p.center) - self.origin;
            self.poles.push(p.pole.map_or(0, |pos| {
                let v = ((pos - p.center) * 1000.).round().as_ivec2();
                u32::from(v.x as u16) | (u32::from(v.y as u16) << 16)
            }));
            let lo = ((at.min(start).min(tip) - 0.22) / CELL).floor().as_ivec2();
            let hi = ((at.max(start).max(tip) + 0.22) / CELL).floor().as_ivec2();
            self.marks.push([
                [p.center.x, p.center.y, p.forward.x, p.forward.y],
                [
                    p.side,
                    p.cover,
                    p.depth,
                    if p.mud {
                        3.
                    } else if p.wet {
                        2.
                    } else if link.is_some() {
                        -(self.marks.len() as f32)
                    } else {
                        f32::from(index < hooves.len())
                    },
                ],
            ]);
            for y in lo.y.max(0)..=hi.y.min(SIDE as i32 - 1) {
                for x in lo.x.max(0)..=hi.x.min(SIDE as i32 - 1) {
                    let cell = &mut self.cells[y as usize * SIDE + x as usize];
                    *cell = (*cell << 8) | self.marks.len() as u32;
                }
            }
        }
    }

    pub fn region(&self) -> [f32; 4] {
        [
            self.origin.x,
            self.origin.y,
            CELL.recip(),
            self.marks.len() as f32,
        ]
    }
}

#[derive(Default)]
pub struct Footprints {
    prints: VecDeque<Print>,
    hooves: VecDeque<Print>,
    herd: isards::Tracking,
    pub grid: Grid,
    contact: Option<usize>,
    soaked: Option<(Vec2, f32)>,
    pub soil_wetness: f32,
    continuous: bool,
    elapsed: f32,
    dirty: bool,
}

impl Footprints {
    /// Use the same half-cycle as the sound of the step. Never fill gaps
    /// between positions, including on a transfer or a resumed session.
    pub fn contact(&mut self, phase: f32, moving: bool) -> Option<usize> {
        if !moving {
            self.contact = None;
            self.continuous = false;
            return None;
        }
        let foot = usize::from(phase >= 0.5);
        (self.contact.replace(foot) != Some(foot)).then_some(foot)
    }

    pub fn soak(&mut self, here: Vec2) {
        self.soaked = Some((here, 1.));
        self.continuous = false;
    }

    pub fn stamp(
        &mut self,
        sole: Vec3,
        heading: f32,
        foot: usize,
        pack: &Snowpack,
        glacier: bool,
        pole: Option<Vec2>,
    ) {
        let cover = pack.cover(sole.y);
        let moisture = self.soaked.map_or(0., |(_, amount)| amount);
        if let Some((_, amount)) = &mut self.soaked {
            *amount = (*amount - 0.125).max(0.);
        }
        let mud = self.soil_wetness > 0.55 && cover < 0.15 && !glacier;
        let wet = mud || (moisture > 0. && cover < 0.25 && !glacier);
        // Higher slopes may carry permanent snow, even in summer. The
        // terrain shader checks the exact exposure and patch at each pixel.
        if cover <= 0. && sole.y < 2350. && !glacier && !wet {
            return;
        }
        let side = if foot == 0 { -1. } else { 1. };
        let (x, z) = (heading.to_radians() + side * 0.08).sin_cos();
        if self.prints.len() == LIMIT {
            self.prints.pop_front();
        }
        let previous = self
            .prints
            .back()
            .filter(|last| {
                self.continuous
                    && last.side != side
                    && last.center.distance_squared(sole.xz()) < 2.25
                    && loose(last.cover) > 0.
                    && loose(cover) > 0.
            })
            .map(|last| last.center);
        self.continuous = true;
        self.prints.push_back(Print {
            wet,
            mud,
            pole: pole.filter(|_| loose(cover) > 0.),
            previous,
            center: sole.xz(),
            altitude: sole.y,
            forward: Vec2::new(x, z),
            side,
            cover,
            depth: if mud {
                self.soil_wetness.min(1.)
            } else if wet {
                moisture
            } else {
                1.
            },
        });
        self.dirty = true;
    }

    /// A passing drift settles on individual tracks, including older
    /// prints upwind. The regular grid refresh publishes the new depths.
    pub fn bury(&mut self, dt: f32, intensity: impl Fn(Vec2, f32) -> f32) {
        for p in &mut self.prints {
            p.depth = (p.depth - 0.54 * dt * intensity(p.center, p.altitude)).max(0.);
        }
        for p in &mut self.hooves {
            p.depth = (p.depth - 0.12 * dt * intensity(p.center, p.altitude)).max(0.);
        }
    }

    /// The weather advances at the altitude of each step. A dusting
    /// after a thaw must never bring back a print made on bare ground.
    pub fn update(&mut self, dt: f32, here: Vec2, pack: &Snowpack) -> bool {
        self.soaked = self.soaked.take().and_then(|(origin, amount)| {
            let left = amount - dt / 18.;
            (left > 0. && here.distance_squared(origin) < 144.).then_some((origin, left))
        });
        if self.prints.is_empty() && self.hooves.is_empty() {
            return false;
        }
        self.prints.retain_mut(|p| {
            if p.wet {
                p.depth -= dt / if p.mud { 95. } else { 24. };
                return p.depth > 0. && pack.cover(p.altitude) < 0.25;
            }
            p.depth -= pack.erosion(p.altitude);
            p.cover = p.cover.min(pack.cover(p.altitude));
            p.depth > 0.
        });
        self.elapsed += dt;
        // A deeper hoof hole should remain legible for the approach,
        // even at the accelerated snowfall rate of the game.
        self.hooves.retain_mut(|p| {
            p.depth -= pack.erosion(p.altitude) * 0.12 + dt / 180.;
            p.cover = p.cover.min(pack.cover(p.altitude));
            p.depth > 0. && (p.cover > 0. || p.altitude >= 2350.)
        });
        if !self.dirty && self.elapsed < 0.25 && !(self.prints.is_empty() && self.hooves.is_empty())
        {
            return false;
        }
        self.elapsed = 0.;
        self.dirty = false;
        self.grid.rebuild(here, &self.prints, &self.hooves);
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use pyren3d_terrain::weather::{conditions_at, MeteoParams, ScenarioId, Source};

    fn weather(pack: &mut Snowpack, seconds: f32, wind: f64, snow: f64) {
        pack.advance(seconds, |z| {
            let id = ScenarioId::BeauFroid;
            let mut c = conditions_at(
                MeteoParams::v1(),
                &id.scenario().values,
                Source::Scenario(id),
                z,
            );
            c.wind_mps = wind;
            c.t_c = -7.;
            c.snowing = snow > 0.;
            c.precip_mm_h = 0.;
            c.snowfall_cm_h = snow;
            Some(c)
        });
    }

    #[test]
    fn fresh_cover_muffles_ice_and_thaw_softens_the_crust() {
        let cold = Some(-6.);
        assert_eq!(winter_footing(0., 1800., false, cold), None);
        assert_eq!(winter_footing(0., 3100., false, cold), Some("crust"));
        assert_eq!(winter_footing(0.35, 1800., false, cold), Some("crust"));
        assert_eq!(winter_footing(0.35, 1800., false, Some(3.)), Some("snow"));
        assert_eq!(winter_footing(0.1, 3100., true, cold), Some("ice"));
        assert_eq!(winter_footing(0.9, 3100., true, cold), Some("powder"));
    }

    #[test]
    fn only_a_new_contact_marks_the_ground() {
        let mut steps = Footprints::default();
        assert_eq!(steps.contact(0., false), None);
        assert_eq!(steps.contact(0.02, true), Some(0));
        assert_eq!(steps.contact(0.47, true), None);
        assert_eq!(steps.contact(0.51, true), Some(1));
        assert_eq!(steps.contact(0.99, true), None);
        assert_eq!(steps.contact(0.01, true), Some(0));
        assert_eq!(steps.contact(0.01, false), None);
    }

    #[test]
    fn furrows_join_only_adjacent_powder_steps_and_thaw_with_them() {
        assert_eq!(loose(0.4), 0.);
        assert_eq!(loose(1.), 1.);
        let mut steps = Footprints::default();
        let mut pack = Snowpack::default();
        pack.bands = [[1.; 4]; 4];
        for (i, z) in [1.6, 2.4, 3.2, 12.].into_iter().enumerate() {
            if i == 2 {
                steps.contact(0., false);
            }
            steps.stamp(Vec3::new(0., 3000., z), 0., i % 2, &pack, true, None);
        }
        steps.update(0., Vec2::ZERO, &pack);
        let links = |grid: &Grid| grid.marks.iter().map(|m| m[1][3]).collect::<Vec<_>>();
        assert_eq!(links(&steps.grid), [0., -1., 0., 0.]);
        // The second step reaches back across the two-metre cell boundary.
        assert_eq!(steps.grid.cells[24 * SIDE + 24] & 255, 2);
        pack.bands = [[0.; 4]; 4];
        steps.update(1., Vec2::ZERO, &pack);
        assert_eq!(links(&steps.grid), [0.; 4]);
    }

    #[test]
    fn muddy_tracks_are_distinct_from_wet_stone_and_fade_before_snow() {
        let mut steps = Footprints::default();
        let mut pack = Snowpack::default();
        let sole = Vec3::Y * 1640.;
        steps.soak(Vec2::ZERO);
        steps.stamp(sole, 0., 0, &pack, false, None);
        steps.soil_wetness = 0.86;
        steps.stamp(sole + Vec3::Z, 0., 1, &pack, false, None);
        steps.update(0., Vec2::ZERO, &pack);
        assert_eq!(steps.grid.marks[0][1][3], 2.);
        assert_eq!(steps.grid.marks[1][1][3], 3.);
        steps.update(25., Vec2::ZERO, &pack);
        assert_eq!(steps.grid.marks.len(), 1);
        pack.bands = [[1.; 4]; 4];
        steps.update(1., Vec2::ZERO, &pack);
        assert!(steps.grid.marks.is_empty());
    }
    #[test]
    fn bare_ground_and_thawed_snow_do_not_reveal_old_steps() {
        let mut steps = Footprints::default();
        let mut pack = Snowpack::default();
        let sole = Vec3::new(0., 1800., 0.);
        steps.stamp(sole, 0., 0, &pack, false, None);
        assert!(!steps.update(1., Vec2::ZERO, &pack));
        pack.bands = [[1.; 4]; 4];
        steps.stamp(sole, 0., 0, &pack, false, None);
        assert!(steps.update(0., Vec2::ZERO, &pack));
        assert_eq!(steps.grid.marks[0][1][1], 1.);
        pack.bands = [[0.; 4]; 4];
        steps.update(1., Vec2::ZERO, &pack);
        pack.bands = [[1.; 4]; 4];
        steps.update(1., Vec2::ZERO, &pack);
        assert_eq!(steps.grid.marks[0][1][1], 0.);
    }

    #[test]
    fn wind_and_falling_snow_erase_even_a_saturated_snowfield() {
        let after = |wind, snow, ticks| {
            let mut steps = Footprints::default();
            let mut pack = Snowpack::default();
            pack.bands = [[1.; 4]; 4];
            steps.stamp(Vec3::Y * 3000., 0., 0, &pack, false, None);
            for _ in 0..ticks {
                weather(&mut pack, 12. / ticks as f32, wind, snow);
                steps.update(2. / ticks as f32, Vec2::ZERO, &pack);
            }
            steps.prints[0].depth
        };
        let calm = after(0., 0., 20);
        let windy = after(14., 0., 20);
        let snow = after(0., 4., 20);
        let storm = after(14., 4., 20);
        assert!(calm > windy && calm > snow && windy > storm && snow > storm);
        assert!((storm - after(14., 4., 120)).abs() < 1e-5);
        let mut pack = Snowpack::default();
        let mut steps = Footprints::default();
        steps.stamp(Vec3::Y * 3200., 0., 0, &pack, false, None);
        weather(&mut pack, 40., 14., 4.);
        assert!(steps.update(1., Vec2::ZERO, &pack));
        assert!(steps.prints.is_empty());
        assert_eq!(steps.grid.region()[3], 0.);
    }

    #[test]
    fn hoof_traces_fade_with_the_weather_without_reappearing() {
        use pyren3d_terrain::{fauna::Population, LocalProjection};
        let animals =
            Population::new(&LocalProjection::local_equirectangular(0.615, 42.66), 0.).animals;
        let here = animals
            .iter()
            .find(|a| a.species == pyren3d_terrain::fauna::Species::Isard)
            .unwrap()
            .point
            - Vec2::Y * 90.;
        let land = |_: Vec2| Some(2200.);
        let after = |wind, snow| {
            let mut tracks = Footprints::default();
            let mut pack = Snowpack::default();
            pack.bands = [[1.; 4]; 4];
            tracks.observe_isards(here, &animals, &pack, &land);
            for _ in 0..10 {
                weather(&mut pack, 6., wind, snow);
                tracks.update(1., here, &pack);
            }
            let depth = tracks.hooves[0].depth;
            for _ in 0..180 {
                tracks.update(1., here, &pack);
            }
            tracks.observe_isards(here + Vec2::X * 12., &animals, &pack, &land);
            assert!(tracks.hooves.is_empty());
            assert_eq!(tracks.grid.region()[3], 0.);
            depth
        };
        let calm = after(0., 0.);
        let wind = after(14., 0.);
        let flakes = after(0., 4.);
        let storm = after(14., 4.);
        assert!(calm > wind && calm > flakes && wind > storm && flakes > storm);
    }

    #[test]
    fn damp_soles_fade_without_snow_and_do_not_survive_transfers() {
        let mut steps = Footprints::default();
        let pack = Snowpack::default();
        let here = Vec2::ZERO;
        steps.soak(here);
        let stamp = |steps: &mut Footprints, i: usize| {
            steps.stamp(
                Vec3::new(0., 1700., i as f32),
                0.,
                i % 2,
                &pack,
                false,
                None,
            )
        };
        for i in 0..10 {
            stamp(&mut steps, i);
        }
        assert!(steps.update(0., here, &pack));
        let marks = &steps.grid.marks;
        assert_eq!(marks.len(), 8);
        assert!(marks.iter().all(|m| m[1][3] == 2.));
        assert!(marks[0][1][2] > marks[1][1][2]);
        steps.update(25., here, &pack);
        assert!(steps.grid.marks.is_empty());
        steps.soak(here);
        steps.update(0., Vec2::splat(500.), &pack);
        stamp(&mut steps, 0);
        assert!(steps.prints.is_empty());
    }

    #[test]
    fn pole_crosses_cells_with_the_boot_and_disappears_on_bare_ground() {
        let mut steps = Footprints::default();
        let mut pack = Snowpack::default();
        pack.bands = [[1.; 4]; 4];
        let tip = Some(Vec2::new(-0.32, 1.08));
        steps.stamp(Vec3::new(0.31, 3000., 1.), 0., 0, &pack, false, tip);
        steps.update(0., Vec2::ZERO, &pack);
        assert_eq!(steps.grid.poles[0] as i16, -630);
        assert_eq!(steps.grid.poles[0] >> 16, 80);
        assert_eq!(steps.grid.cells[24 * SIDE + 23], 1);
        pack.bands = [[0.; 4]; 4];
        steps.stamp(Vec3::new(0.31, 3000., 1.), 0., 1, &pack, false, tip);
        steps.update(0., Vec2::ZERO, &pack);
        assert_eq!(steps.grid.poles[1], 0);
    }

    #[test]
    fn the_grid_tracks_world_positions_and_limits_overlapping_prints() {
        let mut steps = Footprints::default();
        let pack = Snowpack::default();
        for i in 0..LIMIT + 10 {
            steps.stamp(Vec3::new(-2., 3200., -4.), 90., i % 2, &pack, false, None);
        }
        let here = Vec2::new(-2., -4.);
        steps.update(0., here, &pack);
        let grid = &steps.grid;
        assert_eq!(grid.marks.len(), LIMIT);
        assert_eq!(grid.cells.len() * 4, GRID_BYTES);
        assert_eq!(
            GRID_BYTES + std::mem::size_of_val(grid.marks.as_slice()) + grid.poles.len() * 4,
            BUFFER_BYTES
        );
        assert!(grid.marks[0][0][2] > 0.99);
        assert_eq!(grid.marks[0][1][0], -grid.marks[1][1][0]);
        let touched: Vec<_> = grid.cells.iter().copied().filter(|&v| v != 0).collect();
        assert_eq!(touched, vec![u32::from_le_bytes([192, 191, 190, 189]); 4]);
        steps.update(1., here + Vec2::splat(500.), &pack);
        assert_eq!(steps.grid.region()[3], 0.);
        steps.update(1., here, &pack);
        assert_eq!(steps.grid.marks[0][0][..2], here.to_array());
    }
}
