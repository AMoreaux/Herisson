//! Watercourses for rendering, sound and manual refills. Separate from swim
//! polygons, navigability and the automatic supply plan.
use crate::LocalProjection;
use glam::{Vec2, Vec3, Vec3Swizzles};
use serde::Deserialize;

#[derive(Deserialize)]
pub struct Extract {
    lines: Vec<Line>,
    falls: Vec<Fall>,
}
#[derive(Deserialize)]
struct Line {
    width: f32,
    points: Vec<[f64; 2]>,
}
#[derive(Deserialize)]
struct Fall {
    point: [f64; 2],
}

#[derive(Clone, Copy)]
struct Segment {
    a: Vec2,
    b: Vec2,
    radius: f32,
}
impl Segment {
    fn nearest(self, p: Vec2) -> Vec2 {
        closest_point(self.a, self.b, p)
    }
}

fn closest_point(a: Vec2, b: Vec2, p: Vec2) -> Vec2 {
    let d = b - a;
    if d == Vec2::ZERO {
        return a;
    }
    a + d * ((p - a).dot(d) / d.length_squared()).clamp(0., 1.)
}

struct DropSite {
    point: Vec2,
    samples: [Vec2; 21],
    width: f32,
}

pub const SIDE: usize = 1024;
pub const CELL: f32 = 0.5;
pub const SPAN: f32 = SIDE as f32 * CELL;
pub const ATLAS: usize = 2048;
const CHANNEL_EXTENT: f32 = 35.;

#[derive(Default)]
pub struct Waterways {
    segments: Vec<Segment>,
    // Independent of the render cache, including in the atlas and on GPS walks.
    streams: std::collections::HashMap<glam::IVec2, Vec<usize>>,
    sites: Vec<DropSite>,
    nearby: Vec<usize>,
    origin: Option<Vec2>,
}

fn follow(start: Vec2, points: impl Iterator<Item = Vec2>, mut metres: f32) -> Vec2 {
    let mut p = start;
    for q in points {
        let len = p.distance(q);
        if len > metres {
            return p.lerp(q, metres / len);
        }
        p = q;
        metres -= len;
    }
    p
}

impl Extract {
    pub fn project(self, projection: &LocalProjection) -> Waterways {
        let local = |[lon, lat]: [f64; 2]| {
            let (x, z) = projection.to_local(lon, lat);
            Vec2::new(x as f32, z as f32)
        };
        let mut network = Waterways::default();
        for line in self.lines {
            let points: Vec<_> = line.points.iter().copied().map(local).collect();
            for pair in points.windows(2) {
                if pair[0] != pair[1] {
                    network.segments.push(Segment {
                        a: pair[0],
                        b: pair[1],
                        radius: line.width.clamp(0.5, 25.) * 0.5,
                    });
                }
            }
            for fall in &self.falls {
                let Some(i) = line.points.iter().position(|p| *p == fall.point) else {
                    continue;
                };
                let point = points[i];
                if network.sites.iter().any(|f| f.point == point) {
                    continue;
                }
                let samples = std::array::from_fn(|j| {
                    let dist = j.abs_diff(10) as f32 * 2.;
                    if j < 10 {
                        follow(point, points[..i].iter().rev().copied(), dist)
                    } else {
                        follow(point, points[i + 1..].iter().copied(), dist)
                    }
                });
                network.sites.push(DropSite {
                    point,
                    samples,
                    width: line.width.clamp(2., 8.),
                });
            }
        }
        for (i, s) in network.segments.iter().enumerate() {
            if s.radius > 1.5 {
                continue;
            }
            let lo = stream_cell(s.a.min(s.b) - 4.);
            let hi = stream_cell(s.a.max(s.b) + 4.);
            for x in lo.x..=hi.x {
                for y in lo.y..=hi.y {
                    network
                        .streams
                        .entry(glam::IVec2::new(x, y))
                        .or_default()
                        .push(i);
                }
            }
        }
        network
    }
}

fn raster(
    seg: Segment,
    origin: Vec2,
    cell: f32,
    side: usize,
    mut write: impl FnMut(usize, u8, f32),
) {
    let margin = seg.radius + cell;
    let low = ((seg.a.min(seg.b) - origin - margin) / cell).max(Vec2::ZERO);
    let hi = ((seg.a.max(seg.b) - origin + margin) / cell)
        .ceil()
        .min(Vec2::splat(side as f32));
    for y in low.y as usize..hi.y as usize {
        for x in low.x as usize..hi.x as usize {
            let p = origin + (Vec2::new(x as f32, y as f32) + 0.5) * cell;
            let d = p.distance(seg.nearest(p));
            let weight =
                ((seg.radius - d) / cell + 0.65).clamp(0., 1.) * (2. * seg.radius / cell).min(1.);
            if weight > 0. {
                write(y * side + x, (255. * weight) as u8, d);
            }
        }
    }
}

// Clip after rasterization so widened banks and whitewater stop at the
// same shoreline. The polygon rasterizer preserves islands and holes.
fn mask_lakes<T: Copy>(
    pixels: &mut [T],
    dry: T,
    lakes: &crate::OsmAreas,
    origin: Vec2,
    span: f32,
    side: usize,
) {
    let min = origin.as_dvec2().to_array();
    let max = (origin + span).as_dvec2().to_array();
    if lakes
        .polygons_near(crate::AreaKind::Water, min, max, 0.)
        .is_empty()
    {
        return;
    }
    let mask = lakes.lake_mask(min, span as f64 / side as f64, side);
    for (pixel, wet) in pixels.iter_mut().zip(mask) {
        if wet != 0 {
            *pixel = dry;
        }
    }
}

fn stream_cell(p: Vec2) -> glam::IVec2 {
    (p / 32.).floor().as_ivec2()
}

#[derive(Default, Clone, Copy)]
pub struct Crossing {
    pub inside: bool,
    pub caution: f32,
}

impl Crossing {
    pub fn speed(self, normal: f64) -> f64 {
        normal + ((normal * 0.68).min(1.05) - normal) * f64::from(self.caution)
    }
}

impl Waterways {
    /// Keep a full stride beyond the approach free of boulders. Include the
    /// mesh footprint, even when its centre lies outside the indexed bank.
    pub fn obstructs_ford(&self, p: Vec2, width: f32) -> bool {
        if width <= 0.24 || self.streams.is_empty() {
            return false;
        }
        let reach = 2.5 + 0.8 * width;
        let lo = stream_cell(p - reach);
        let hi = stream_cell(p + reach);
        (lo.x..=hi.x).any(|x| {
            (lo.y..=hi.y).any(|y| {
                self.streams
                    .get(&glam::IVec2::new(x, y))
                    .is_some_and(|ids| {
                        ids.iter().any(|&i| {
                            let s = self.segments[i];
                            p.distance_squared(s.nearest(p)) <= (s.radius + reach).powi(2)
                        })
                    })
            })
        })
    }

    /// Small mapped streams only. Fade on both banks, with no penalty
    /// for walking parallel to a channel on dry ground.
    pub fn crossing(&self, p: Vec2, heading: f32) -> Crossing {
        let mut result = Crossing::default();
        let Some(ids) = self.streams.get(&stream_cell(p)) else {
            return result;
        };
        let (x, z) = heading.to_radians().sin_cos();
        for &i in ids {
            let s = self.segments[i];
            let d = p.distance(s.nearest(p)) - s.radius;
            if d >= 1.8 {
                continue;
            }
            let across = Vec2::new(x, z).perp_dot((s.b - s.a).normalize()).abs();
            let approach = crate::vegetation::smoothstep(0.12, 0.65, across);
            let bank = 1. - crate::vegetation::smoothstep(0., 1.8, d);
            let wade = 1. - crate::vegetation::smoothstep(-0.25, 0., d);
            result.inside |= d <= 0.;
            result.caution = result.caution.max(wade.max(approach * bank));
        }
        result
    }

    /// One low-resolution view of the full massif, with subpixel streams attenuated.
    pub fn atlas(&self, origin: Vec2, span: f32, lakes: &crate::OsmAreas) -> Vec<u8> {
        let mut pixels = vec![0u8; ATLAS * ATLAS];
        for &s in &self.segments {
            raster(s, origin, span / ATLAS as f32, ATLAS, |i, c, _| {
                pixels[i] = pixels[i].max(c)
            });
        }
        mask_lakes(&mut pixels, 0, lakes, origin, span, ATLAS);
        pixels
    }

    /// Only off-trail access legs use this test. A routed OSM way crossing
    /// the current is preferable to an unmarked shortcut across the water.
    pub fn crosses(&self, a: Vec2, b: Vec2) -> bool {
        self.segments.iter().any(|s| {
            let side = |p| (b - a).perp_dot(p - a);
            let bank = |p| (s.b - s.a).perp_dot(p - s.a);
            (side(s.a) > 0.) != (side(s.b) > 0.) && bank(a) * bank(b) < 0.
        })
    }

    /// Distance from the runner to a reachable bank. A river just below a
    /// cliff must not be a refill point. Use the same terrain for both ends,
    /// independently of the camera position and the graphics settings.
    pub fn refill_distance(
        &self,
        runner: Vec2,
        reach: f32,
        channels: &crate::OsmAreas,
        height: impl Fn(Vec2) -> Option<f32>,
    ) -> Option<f32> {
        const MAX_RISE: f32 = 3.;
        let level = height(runner)?;
        let accessible = |bank: Vec2| {
            let d = runner.distance(bank);
            (d <= reach && (height(bank)? - level).abs() <= MAX_RISE).then_some(d)
        };
        // Use the cached segment list only if it covers the whole search.
        let margin = reach + CHANNEL_EXTENT;
        let cached = self
            .origin
            .is_some_and(|o| (runner - o - SPAN * 0.5).abs().max_element() + margin < SPAN * 0.5);
        let segments = (0..if cached {
            self.nearby.len()
        } else {
            self.segments.len()
        })
            .map(|i| self.segments[if cached { self.nearby[i] } else { i }]);
        let mut best = None;
        let mut nearby_flow = false;
        for seg in segments.clone() {
            let centre = seg.nearest(runner);
            let d = runner.distance(centre);
            if d > margin {
                continue;
            }
            nearby_flow = true;
            if d <= seg.radius + reach {
                let edge = centre + (runner - centre).normalize_or_zero() * d.min(seg.radius);
                if let Some(distance) = accessible(edge) {
                    best = Some(distance.min(best.unwrap_or(reach)));
                }
            }
        }
        // Some broad channels extend beyond the estimated line width. Only
        // accept mapped banks within the same extent as the visible current.
        if nearby_flow {
            let pos = runner.as_dvec2().to_array();
            for area in channels.polygons_near(crate::AreaKind::Water, pos, pos, reach as f64) {
                for ring in &area.rings {
                    for (a, b) in ring.iter().zip(ring.iter().cycle().skip(1)) {
                        let edge = closest_point(
                            glam::DVec2::from_array(*a).as_vec2(),
                            glam::DVec2::from_array(*b).as_vec2(),
                            runner,
                        );
                        if let Some(distance) = accessible(edge) {
                            if segments
                                .clone()
                                .any(|seg| seg.nearest(edge).distance(edge) <= CHANNEL_EXTENT)
                            {
                                best = Some(distance.min(best.unwrap_or(reach)));
                            }
                        }
                    }
                }
            }
        }
        best
    }

    pub fn invalidate(&mut self) {
        self.origin = None;
    }

    /// Cache half-metre coverage, downstream direction and whitewater on a
    /// fixed grid. Leave at least 192 m around the camera before recentering.
    pub fn refresh(
        &mut self,
        eye: Vec2,
        channels: &crate::OsmAreas,
        lakes: &crate::OsmAreas,
    ) -> Option<(Vec2, Vec<[u8; 4]>)> {
        if self.segments.is_empty()
            || self
                .origin
                .is_some_and(|o| (eye - o - SPAN * 0.5).abs().max_element() < 64.)
        {
            return None;
        }
        let origin = eye.round() - SPAN * 0.5;
        self.origin = Some(origin);
        self.nearby.clear();
        let mut pixels = vec![[0u8, 128, 128, 0]; SIDE * SIDE];
        for (index, &s) in self.segments.iter().enumerate() {
            if (s.a.max(s.b) + s.radius + 1. + CELL).cmplt(origin).any()
                || (s.a.min(s.b) - s.radius - 1. - CELL)
                    .cmpgt(origin + SPAN)
                    .any()
            {
                continue;
            }
            self.nearby.push(index);
            let dir = (s.b - s.a).normalize() * 127. + 128.;
            // R stores a soft bank as well as open water (0.5 at the shore).
            raster(
                Segment {
                    radius: s.radius + 1.,
                    ..s
                },
                origin,
                CELL,
                SIDE,
                |i, _, d| {
                    let c = ((s.radius - d) * 120. + 128.).clamp(0., 255.) as u8;
                    if c > pixels[i][0] {
                        pixels[i] = [c, dir.x.round() as u8, dir.y.round() as u8, 0];
                    }
                },
            );
        }
        // Where both banks are mapped, extend the current to the polygon
        // edge. Do this only in the few tiles that actually contain one.
        let min = origin.as_dvec2().to_array();
        let max = (origin + SPAN).as_dvec2().to_array();
        if !channels
            .polygons_near(crate::AreaKind::Water, min, max, 0.)
            .is_empty()
        {
            let wet = channels.lake_mask(min, CELL as f64, SIDE);
            for (i, &w) in wet.iter().enumerate() {
                if w == 0 || pixels[i][0] == 255 {
                    continue;
                }
                let p = origin + (Vec2::new((i % SIDE) as f32, (i / SIDE) as f32) + 0.5) * CELL;
                let mut best = CHANNEL_EXTENT * CHANNEL_EXTENT;
                for &j in &self.nearby {
                    let s = self.segments[j];
                    let d = s.nearest(p).distance_squared(p);
                    if d < best {
                        best = d;
                        let dir = (s.b - s.a).normalize() * 127. + 128.;
                        // Preserve the main channel and feather its margins.
                        // A broad outline can include steep, exposed banks.
                        let bank = ((d.sqrt() - s.radius).max(0.) * 0.18).min(1.);
                        pixels[i] = [
                            (239. - 78. * bank) as u8,
                            dir.x.round() as u8,
                            dir.y.round() as u8,
                            0,
                        ];
                    }
                }
            }
        }
        for f in &self.sites {
            if (eye - f.point).abs().max_element() > SPAN {
                continue;
            }
            for (j, pair) in f.samples.windows(2).enumerate() {
                let radius = f.width * 1.6;
                let splash = Segment {
                    a: pair[0],
                    b: pair[1],
                    radius,
                };
                let weight = 1. - ((j as f32 - 9.5).abs() / 10.).powi(3);
                raster(splash, origin, CELL, SIDE, |i, _, d| {
                    let power = weight * (1. - (d / radius).powi(2)).max(0.);
                    pixels[i][3] = pixels[i][3].max((255. * power) as u8);
                });
            }
        }
        mask_lakes(&mut pixels, [0, 128, 128, 0], lakes, origin, SPAN, SIDE);
        Some((origin, pixels))
    }

    /// Small groups of shallow, stable cobbles on mapped minor streams.
    /// Use the same stream index as crossing(), without treating stones as
    /// bridges, water sources or proof a route is safe.
    pub fn stepping_stones(&self, eye: Vec2) -> Vec<(Vec2, f32, f32)> {
        let mut out = Vec::new();
        let lo = stream_cell(eye - 16.);
        let hi = stream_cell(eye + 16.);
        let mut visited = std::collections::BTreeSet::new();
        for x in lo.x..=hi.x {
            for y in lo.y..=hi.y {
                let Some(ids) = self.streams.get(&glam::ivec2(x, y)) else {
                    continue;
                };
                for &i in ids {
                    if !visited.insert(i) {
                        continue;
                    }
                    let s = self.segments[i];
                    let delta = s.b - s.a;
                    if delta.length() < 2. || s.nearest(eye).distance_squared(eye) > 256. {
                        continue;
                    }
                    let along = delta.normalize();
                    let n = (delta.length() / 5.).ceil() as u32;
                    for k in 0..n {
                        let centre = s.a.lerp(s.b, (k as f32 + 0.5) / n as f32);
                        if centre.distance_squared(eye) > 256.
                            || self
                                .sites
                                .iter()
                                .any(|f| f.point.distance_squared(centre) < 36.)
                        {
                            continue;
                        }
                        let mut rng = crate::vegetation::CandidateRng::new(0x54ea, i as u32, k);
                        let last = (s.radius / 0.43).round() as i32;
                        for j in -last..=last {
                            let seed = rng.next_f32();
                            let at = centre
                                + along.perp() * (j as f32 * 0.43)
                                + along * (0.092 * (j % 2) as f32 + 0.04 * seed);
                            out.push((at, 0.29 + 0.067 * seed, 0.41 + 0.41 * seed));
                        }
                    }
                }
            }
        }
        out
    }

    /// Stable stones along banks, more and larger around the mapped falls.
    /// Returned positions are decorative, never collision or routing data.
    pub fn rocks(&self, eye: Vec2) -> Vec<(Vec2, f32, f32)> {
        let mut out = Vec::new();
        for &idx in &self.nearby {
            let s = self.segments[idx];
            if s.nearest(eye).distance_squared(eye) > 125. * 125. {
                continue;
            }
            let delta = s.b - s.a;
            let across = delta.normalize().perp();
            let count = (delta.length() / 1.6).ceil() as u32;
            for k in 0..count {
                let mut rng = crate::vegetation::CandidateRng::new(0x711e, idx as u32, k);
                let centre = s.a.lerp(s.b, (k as f32 + rng.next_f32()) / count as f32);
                if centre.distance_squared(eye) > 125. * 125. {
                    continue;
                }
                let fall = self
                    .sites
                    .iter()
                    .any(|f| f.point.distance_squared(centre) < 23. * 23.);
                for side in [-1., 1.] {
                    if !fall && rng.next_f32() > 0.24 {
                        continue;
                    }
                    let size = if fall {
                        0.5 + 2.45 * rng.next_f32()
                    } else {
                        0.22 + 0.9 * rng.next_f32()
                    };
                    let spread = if fall { 1.8 } else { 1.0 };
                    let p = centre
                        + across * side * (s.radius + size * (rng.next_f32() * spread - 0.12));
                    out.push((p, size, rng.next_f32()));
                    if fall && rng.next_f32() < 0.5 {
                        out.push((
                            p + across * side * 1.6,
                            1. + 3. * rng.next_f32(),
                            rng.next_f32(),
                        ));
                    }
                }
            }
        }
        out
    }

    /// Fit a falling sheet to the steepest downstream reach near the marker.
    /// No invented vertical cliff if the loaded DEM is too coarse.
    pub fn drops(&self, eye: Vec3, height: impl Fn(Vec2) -> Option<f32>) -> Vec<[f32; 8]> {
        let mut drops = Vec::new();
        for f in &self.sites {
            if eye.xz().distance(f.point) > 700. {
                continue;
            }
            let levels = f.samples.map(&height);
            let mut best = 0.;
            let mut sheet = None;
            for i in 0..16 {
                let (Some(a), Some(b)) = (levels[i], levels[i + 5]) else {
                    continue;
                };
                let start = f.samples[i];
                let end = f.samples[i + 5];
                if a - b < 1. || start.distance(end) < 4. {
                    continue;
                }
                let score = (a - b) / (1. + 0.035 * start.lerp(end, 0.5).distance(f.point));
                if score > best {
                    best = score;
                    sheet = Some([
                        start.x,
                        a,
                        start.y,
                        f.width,
                        end.x,
                        b,
                        end.y,
                        eye.xz().distance(f.point),
                    ]);
                }
            }
            if let Some(s) = sheet {
                drops.push(s);
            }
        }
        drops
    }

    /// Closest point on a channel, and closest mapped waterfall. The camera
    /// basis is applied by the same listener as the animal sounds.
    pub fn sounds(&self, eye: Vec3, height: impl Fn(Vec2) -> Option<f32>) -> [Option<Vec3>; 2] {
        let closest = |p: Vec2, dist: f32| {
            if eye.xz().distance_squared(p) > dist * dist {
                return None;
            }
            let pos = Vec3::new(p.x, height(p)?, p.y);
            (eye.distance_squared(pos) < dist * dist).then_some(pos)
        };
        let order = |a: &Vec3, b: &Vec3| {
            eye.distance_squared(*a)
                .total_cmp(&eye.distance_squared(*b))
        };
        let stream = self
            .nearby
            .iter()
            .filter_map(|&i| closest(self.segments[i].nearest(eye.xz()), 70.))
            .min_by(order);
        let fall = self
            .sites
            .iter()
            .filter_map(|f| closest(f.point, 155.))
            .min_by(order);
        [stream, fall]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn water() -> Waterways {
        let extract: Extract = serde_json::from_str(
            r#"{
            "lines":[{"width":3,"points":[[-0.001,0],[0,0],[0,0],[0.001,0]]}],
            "falls":[{"point":[0,0]}]
        }"#,
        )
        .unwrap();
        extract.project(&LocalProjection::local_equirectangular(0., 0.))
    }

    #[test]
    fn crossing_slows_on_both_banks_but_not_alongside_or_on_wide_rivers() {
        let w = water();
        for x in [-32.1, -31.9, 0., 32.1] {
            let at = |z, heading| w.crossing(Vec2::new(x, z), heading);
            assert!(at(0., 0.).inside);
            assert!(!at(2., 0.).inside);
            assert_eq!(at(2., 90.).speed(2.), 2.);
            assert_eq!(at(4., 0.).speed(2.), 2.);
            assert!(at(2., 0.).speed(2.) < 2.);
            assert!((at(2., 0.).speed(2.) - at(-2., 180.).speed(2.)).abs() < 0.001);
            assert!(at(0., 0.).speed(2.) < at(2., 0.).speed(2.));
            assert!(at(0., 0.).speed(0.35) < 0.35);
        }
        let wide: Extract = serde_json::from_str(
            r#"{"lines":[{"width":6,"points":[[-0.001,0],[0.001,0]]}],"falls":[]}"#,
        )
        .unwrap();
        assert_eq!(
            wide.project(&LocalProjection::local_equirectangular(0., 0.))
                .crossing(Vec2::ZERO, 0.)
                .speed(2.),
            2.
        );
    }

    #[test]
    fn unmarked_crossing_is_distinct_from_reaching_the_bank() {
        let w = water();
        assert!(w.crosses(-Vec2::Y, Vec2::Y));
        assert!(!w.crosses(Vec2::Y, Vec2::ZERO));
        assert!(!w.crosses(Vec2::X, Vec2::X * 2.));
    }

    #[test]
    fn stepping_stones_are_fixed_and_leave_falls_clear() {
        let w = water();
        let rocks = w.stepping_stones(Vec2::new(10., 0.));
        assert!(rocks.len() > 6);
        for (p, size, _) in &rocks {
            assert!(p.length() > 5. && p.y.abs() < 1.8 && *size <= 0.36);
        }
        let adjacent = w.stepping_stones(Vec2::new(11., 0.));
        for r in rocks.iter().filter(|r| r.0.x > 6. && r.0.x < 20.) {
            assert!(adjacent.contains(r));
        }
    }

    #[test]
    fn ford_clears_overhanging_blocks_but_retains_small_stones_and_distant_rocks() {
        let w = water();
        assert!(!w.obstructs_ford(Vec2::ZERO, 0.24));
        assert!(w.obstructs_ford(Vec2::new(50., 4.8), 2.));
        assert!(!w.obstructs_ford(Vec2::new(50., 6.), 2.));
        assert!(w.obstructs_ford(Vec2::new(50., -6.), 4.));
    }

    #[test]
    fn refill_uses_the_bank_not_vertices_or_camera_and_rejects_cliffs() {
        let mut network = water();
        let areas = crate::OsmAreas::default();
        let p = Vec2::new(50., 16.5);
        let flat = |_| Some(2000.);
        assert_eq!(network.refill_distance(p, 15., &areas, flat), Some(15.));
        assert_eq!(
            network.refill_distance(p + Vec2::Y, 15., &areas, flat),
            None
        );
        assert_eq!(network.refill_distance(p, 15., &areas, |q| Some(q.y)), None);
        assert_eq!(network.refill_distance(p, 15., &areas, |_| None), None);
        network.refresh(Vec2::splat(900.), &areas, &crate::OsmAreas::default());
        assert_eq!(network.refill_distance(p, 15., &areas, flat), Some(15.));
        network.refresh(Vec2::ZERO, &areas, &crate::OsmAreas::default());
        assert_eq!(network.refill_distance(p, 15., &areas, flat), Some(15.));
    }

    #[test]
    fn current_follows_osm_and_stays_fixed_when_the_cache_shifts() {
        let mut network = water();
        let areas = crate::OsmAreas::default();
        let (_, map) = network
            .refresh(Vec2::ZERO, &areas, &crate::OsmAreas::default())
            .unwrap();
        let centre = SIDE / 2 * SIDE + SIDE / 2;
        let pixel = map[centre];
        assert_eq!(pixel[..3], [255, 255, 128]);
        assert!(pixel[3] > 200);
        assert_eq!(map[centre + SIDE * 16][0], 0);
        assert!(network
            .refresh(Vec2::splat(35.), &areas, &crate::OsmAreas::default())
            .is_none());
        let (_, shifted) = network
            .refresh(Vec2::X * 80., &areas, &crate::OsmAreas::default())
            .unwrap();
        assert_eq!(pixel, shifted[centre - 160]);
        assert!(!network.rocks(Vec2::ZERO).is_empty());
    }

    #[test]
    fn lake_clips_stream_and_foam_but_preserves_both_banks_and_island() {
        let lakes = crate::parse_osm_areas(r#"{"features":[
            {"properties":{"kind":"water","water":"lake"},"geometry":{"type":"Polygon","coordinates":[
                [[-0.0005,-0.0002],[0.0005,-0.0002],[0.0005,0.0002],[-0.0005,0.0002],[-0.0005,-0.0002]],
                [[0.0002,-0.0001],[0.0002,0.0001],[0.0003,0.0001],[0.0003,-0.0001],[0.0002,-0.0001]]
            ]}}
        ]}"#).unwrap().project(&LocalProjection::local_equirectangular(0.,0.));
        let mut network = water();
        let channels = crate::OsmAreas::default();
        let centre = SIDE / 2 * SIDE + SIDE / 2;
        let (_, before) = network.refresh(Vec2::ZERO, &channels, &channels).unwrap();
        assert!(before[centre][0] > 0 && before[centre][3] > 0);
        network.invalidate();
        let (_, local) = network.refresh(Vec2::ZERO, &channels, &lakes).unwrap();
        let atlas = network.atlas(Vec2::splat(-512.), 1024., &lakes);
        for (x, visible) in [
            (-80, true),
            (-20, false),
            (0, false),
            (27, true),
            (40, false),
            (80, true),
        ] {
            let i = centre.checked_add_signed(2 * x).unwrap();
            let j = (ATLAS / 2 * ATLAS + ATLAS / 2)
                .checked_add_signed(2 * x)
                .unwrap();
            assert_eq!(local[i][0] > 0, visible, "local {x}");
            assert_eq!(atlas[j] > 0, visible, "atlas {x}");
            if !visible {
                assert_eq!(local[i][3], 0);
            }
        }
    }

    #[test]
    fn mapped_banks_extend_flow_without_changing_lake_or_swimming_rules() {
        let p = LocalProjection::local_equirectangular(0., 0.);
        let mut areas=crate::parse_osm_areas(r#"{"features":[
            {"properties":{"kind":"water","water":"sink"},"geometry":{"type":"Polygon","coordinates":[[[-0.001,0],[0.001,0],[0.001,0.0001],[-0.001,0.0001],[-0.001,0]]]}},
            {"properties":{"kind":"water","water":"lake"},"geometry":{"type":"Polygon","coordinates":[[[-0.001,0],[0.001,0],[0.001,-0.0001],[-0.001,-0.0001],[-0.001,0]]]}}
        ]}"#).unwrap();
        let gameplay = areas.project(&p);
        areas.polygons.retain(|a| a.flowing);
        let mut network = water();
        network.refresh(
            Vec2::ZERO,
            &crate::OsmAreas::default(),
            &crate::OsmAreas::default(),
        );
        let flat = |_| Some(2000.);
        let channels = areas.project(&p);
        assert!(network
            .refill_distance(Vec2::Y * 20., 15., &channels, flat)
            .is_some());
        assert!(network
            .refill_distance(-Vec2::Y * 20., 15., &channels, flat)
            .is_none());
        network.invalidate();
        let (_, map) = network
            .refresh(Vec2::ZERO, &areas.project(&p), &crate::OsmAreas::default())
            .unwrap();
        let centre = SIDE / 2 * SIDE + SIDE / 2;
        assert!(map[centre + SIDE * 10][0] > 128);
        assert_eq!(map[centre - SIDE * 10][0], 0);
        assert!(gameplay.in_water(0., 5.) && gameplay.in_water(0., -5.));
    }

    #[test]
    fn waterfall_uses_loaded_downstream_drop_only() {
        let w = water();
        for height in [None, Some(12.)] {
            assert!(w.drops(Vec3::ZERO, |_| height).is_empty());
        }
        assert!(w.drops(Vec3::ZERO, |p| Some(p.x)).is_empty());
        let d = w.drops(Vec3::ZERO, |p| Some(50. - p.x * 0.5));
        assert_eq!(d.len(), 1);
        assert!((d[0][1] - d[0][5] - 5.).abs() < 0.01);
        assert!(d[0][0] < d[0][4]);
        assert!(w.drops(Vec3::X * 800., |p| Some(-p.x)).is_empty());
    }

    #[test]
    fn sounds_use_the_nearest_bank_position_and_vertical_distance() {
        let mut w = water();
        w.refresh(
            Vec2::ZERO,
            &crate::OsmAreas::default(),
            &crate::OsmAreas::default(),
        );
        let eye = Vec3::new(14., 5., 12.);
        let [stream, fall] = w.sounds(eye, |_| Some(0.));
        assert!(stream.unwrap().distance(Vec3::X * 14.) < 0.01);
        assert_eq!(fall, Some(Vec3::ZERO));
        assert_eq!(w.sounds(eye, |_| None), [None, None]);
        assert_eq!(w.sounds(eye + Vec3::Y * 180., |_| Some(0.)), [None, None]);
        assert_eq!(
            w.sounds(eye + Vec3::Y * 80., |_| Some(0.)),
            [None, Some(Vec3::ZERO)]
        );
    }
}
