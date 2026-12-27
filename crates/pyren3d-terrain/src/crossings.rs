//! Walkable OSM centre lines, in the same local metres as trails. Keep the
//! footprint independent of streamed elevation, graphics settings and weather.
use crate::LocalProjection;
use glam::{Vec2, Vec3};
use serde::Deserialize;
use std::collections::HashMap;

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Dam,
    Bridge,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Material {
    Wood,
    Metal,
    Stone,
    Concrete,
}

#[derive(Deserialize)]
struct Way {
    id: u64,
    kind: Kind,
    material: Material,
    width: f32,
    points: Vec<[f64; 2]>,
}

#[derive(Clone, Debug)]
pub struct Crossing {
    pub id: u64,
    pub kind: Kind,
    pub material: Material,
    pub width: f32,
    pub path: Vec<Vec2>,
    pub center: Vec2,
    pub radius: f32,
    pub junction: [bool; 2],
}

#[derive(Default, Clone, Debug)]
pub struct Crossings {
    pub items: Vec<Crossing>,
    buckets: HashMap<(i32, i32), Vec<usize>>,
}

fn cell(p: Vec2) -> (i32, i32) {
    ((p.x / 64.).floor() as i32, (p.y / 64.).floor() as i32)
}

impl Crossings {
    pub fn maladeta(projection: &LocalProjection) -> Self {
        let ways: Vec<Way> =
            serde_json::from_str(include_str!("../../pyren3d-viewer/assets/crossings.json"))
                .expect("bundled OSM crossings");
        let mut items = Vec::new();
        let mut endpoints = HashMap::new();
        for way in ways {
            let mut path = Vec::new();
            for [lon, lat] in way.points {
                let (x, y) = projection.to_local(lon, lat);
                let p = Vec2::new(x as f32, y as f32);
                if let Some(&prev) = path.last() {
                    let distance = p.distance(prev);
                    if distance < 0.05 {
                        continue;
                    }
                    // Sample the clearance along long spans as well as at bends.
                    let n = (distance / 4.).ceil() as usize;
                    path.extend((1..n).map(|i| prev.lerp(p, i as f32 / n as f32)));
                }
                path.push(p);
            }
            assert!(
                path.len() >= 2 && way.width > 0.,
                "invalid crossing {}",
                way.id
            );
            let min = path.iter().copied().reduce(Vec2::min).unwrap();
            let max = path.iter().copied().reduce(Vec2::max).unwrap();
            let mut junction = [false; 2];
            if way.kind == Kind::Bridge {
                for (end, p) in [path[0], path[path.len() - 1]].into_iter().enumerate() {
                    let key = p.to_array().map(f32::to_bits);
                    if let Some((other, side)) = endpoints.insert(key, (items.len(), end)) {
                        let span: &mut Crossing = &mut items[other];
                        span.junction[side] = true;
                        junction[end] = true;
                    }
                }
            }
            items.push(Crossing {
                junction,
                id: way.id,
                kind: way.kind,
                material: way.material,
                width: way.width,
                path,
                center: (min + max) * 0.5,
                radius: (min.distance(max) + way.width) * 0.5,
            });
        }
        // Build dams first, so that a bridge across a spillway rests on top.
        items.sort_by_key(|c| c.kind == Kind::Bridge);
        let mut buckets: HashMap<_, Vec<_>> = HashMap::new();
        for (i, c) in items.iter().enumerate() {
            let lo = cell(c.center - Vec2::splat(c.radius));
            let hi = cell(c.center + Vec2::splat(c.radius));
            for x in lo.0..=hi.0 {
                for y in lo.1..=hi.1 {
                    buckets.entry((x, y)).or_default().push(i);
                }
            }
        }
        Self { items, buckets }
    }

    pub fn contains(&self, x: f64, y: f64) -> bool {
        let p = Vec2::new(x as f32, y as f32);
        self.buckets
            .get(&cell(p))
            .is_some_and(|indices| indices.iter().any(|&i| self.items[i].locate(p).is_some()))
    }
}

impl Crossing {
    /// Nearest segment and interpolation fraction. Round the joins so a
    /// bend or a shared stair node does not introduce a gap in the walkway.
    pub fn locate(&self, p: Vec2) -> Option<(usize, f32)> {
        if p.distance_squared(self.center) > self.radius * self.radius {
            return None;
        }
        let mut best = (self.width * 0.5).powi(2);
        let mut hit = None;
        for (i, ab) in self.path.windows(2).enumerate() {
            let d = ab[1] - ab[0];
            let t = ((p - ab[0]).dot(d) / d.length_squared()).clamp(0., 1.);
            let distance = (ab[0] + d * t).distance_squared(p);
            if distance <= best {
                best = distance;
                hit = Some((i, t));
            }
        }
        hit
    }

    /// Interpolate between bank heights across a ravine. Raise only the
    /// portions that would intersect the relief, with a gradual approach.
    pub fn deck(&self, ground: impl Fn(Vec2) -> Option<f32>) -> Option<Vec<Vec3>> {
        let mut deck = Vec::with_capacity(self.path.len());
        let last = self.path.len() - 1;
        let mut length = 0.;
        for (i, &p) in self.path.iter().enumerate() {
            let prev = self.path[i.saturating_sub(1)];
            let next = self.path[(i + 1).min(last)];
            let side = (next - prev).normalize_or_zero().perp() * (self.width * 0.5);
            let mut h = ground(p)?;
            // Ends are anchored at the path itself. Sampling the uphill
            // shoulder here would lift a whole abutment above its access,
            // or put the arms of a fork at different heights.
            if i != 0 && i != last {
                for edge in [p + side, p - side] {
                    h = h.max(ground(edge).unwrap_or(h));
                }
            }
            length += p.distance(prev);
            deck.push(Vec3::new(p.x, h + 0.25, p.y));
        }
        let (start, end) = (deck[0].y, deck[last].y);
        let mut along = 0.;
        for i in 1..=last {
            let d = self.path[i].distance(self.path[i - 1]);
            along += d;
            if i < last {
                let chord = start + (end - start) * (along / length);
                // Keep the approaches tied to both banks even on a steep DEM.
                let extra = along.min(length - along) * 0.35;
                deck[i].y = deck[i].y.clamp(chord, chord + extra.max(0.));
            }
        }
        Some(deck)
    }

    pub fn height(&self, deck: &[Vec3], p: Vec2) -> Option<f32> {
        let (i, t) = self.locate(p)?;
        Some(deck[i].lerp(deck[i + 1], t).y)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::trail_mode::speed::{
        check_step, free_step_with, FreeRunner, RunKeys, Terrain, WalkPath,
    };
    use crate::{parse_osm_areas, OsmAreas};

    fn surface() -> (LocalProjection, OsmAreas) {
        let projection = LocalProjection::local_equirectangular(0.615, 42.66);
        let areas = parse_osm_areas(include_str!(
            "../../pyren3d-viewer/assets/osm-areas.geojson"
        ))
        .unwrap()
        .project_for_walk(&projection);
        (projection, areas)
    }

    #[test]
    fn lac_bleu_keeps_water_below_the_dam_and_swimming_beside_it() {
        let (projection, areas) = surface();
        let (x, y) = projection.to_local(0.56394, 42.71044);
        let p = Vec2::new(x as f32, y as f32);
        let at = |id| areas.crossings.items.iter().find(|c| c.id == id).unwrap();
        let dam = at(177014050);
        let bridge = at(1372182640);
        let base = dam.deck(|_| Some(2260.)).unwrap();
        let top = bridge.deck(|q| dam.height(&base, q)).unwrap();
        assert!(bridge.height(&top, p).unwrap() > dam.height(&base, p).unwrap());
        assert!(areas.in_water(x, y));
        assert!(!areas.swimming_at(x, y) && !areas.footing(x, y).water);
        assert!(areas.swimming_at(x, y - 3.) && areas.footing(x, y - 3.).water);
        assert!(!areas.can_collect_water(x, y));
        assert!(!areas.can_collect_water(x, y - 3.));
        // The two approaches across the Garonne must not become a lake
        // because the riverbanks were clipped by the OSM download boundary.
        for id in [23706714, 263704813] {
            let span = at(id);
            let mut path = span.path.clone();
            if path[0].y < path.last().unwrap().y {
                path.reverse();
            }
            let bank = path[0] + (path[0] - path[1]).normalize() * 3.;
            assert!(!areas.in_water(bank.x.into(), bank.y.into()), "{id}");
            assert!(
                areas.can_collect_water(bank.x.into(), bank.y.into()),
                "{id}"
            );
        }
    }

    // A cliff under the deck would block steps if the elevation grid were
    // treated as the walking surface.
    struct Gorge(OsmAreas);
    impl Terrain for Gorge {
        fn in_bounds(&self, _: f64, _: f64) -> bool {
            true
        }
        fn in_glacier(&self, _: f64, _: f64) -> bool {
            false
        }
        fn height(&self, x: f64, y: f64) -> Option<f32> {
            Some((3. * x + 4. * y) as f32)
        }
        fn on_deck(&self, x: f64, y: f64) -> bool {
            self.0.crossings.contains(x, y)
        }
        fn in_water(&self, x: f64, y: f64) -> bool {
            self.0.swimming_at(x, y)
        }
    }

    #[test]
    fn every_mapped_span_can_be_walked_in_both_directions() {
        let world = Gorge(surface().1);
        let ways = &world.0.crossings.items;
        assert_eq!(ways.iter().filter(|w| w.kind == Kind::Dam).count(), 10);
        assert_eq!(ways.iter().filter(|w| w.kind == Kind::Bridge).count(), 148);
        assert!(check_step(&world, 0., 0., 1., 0., 90.).is_err());
        for way in ways {
            for p in &way.path {
                assert!(
                    !world.0.can_collect_water(p.x.into(), p.y.into()),
                    "{}",
                    way.id
                );
            }
            let mut line: Vec<_> = way.path.iter().map(|p| p.as_dvec2().to_array()).collect();
            for _ in 0..2 {
                let mut runner = FreeRunner::new(line[0][0], line[0][1], 0.);
                let mut walk = WalkPath::default();
                walk.start(&mut runner, line.clone());
                while let Some((heading, left)) = walk.steering(&runner) {
                    let step = free_step_with(
                        &mut runner,
                        RunKeys {
                            forward: true,
                            ..Default::default()
                        },
                        heading,
                        None,
                        0.25,
                        &world,
                        |slope, _, _, _| {
                            assert_eq!(slope, 0.);
                            (left / 0.25).min(1.)
                        },
                    );
                    assert!(
                        step > 0. && runner.blocked.is_none() && !runner.swimming,
                        "{}",
                        way.id
                    );
                    walk.commit_step(&mut runner, step);
                }
                let [x, y] = *line.last().unwrap();
                assert!((runner.x - x).hypot(runner.y - y) < 1e-5, "{}", way.id);
                line.reverse();
            }
        }
    }

    #[test]
    fn deck_spans_the_channel_and_meets_the_approaches() {
        let projection = LocalProjection::local_equirectangular(0.615, 42.66);
        let ways = Crossings::maladeta(&projection);
        let mut joins = Vec::new();
        for c in &ways.items {
            let [a, b] = [c.path[0], *c.path.last().unwrap()];
            let height = |p: Vec2| Some(1600. + p.x * 0.6 - p.y * 0.4);
            let deck = c.deck(height).unwrap();
            for (end, p) in [a, b].into_iter().enumerate() {
                let h = c.height(&deck, p).unwrap();
                assert!((h - height(p).unwrap() - 0.25).abs() < 0.002, "{}", c.id);
                if c.junction[end] {
                    joins.push((p, h));
                }
            }
            if c.id == 94123534 {
                let valley = c
                    .deck(|p| Some(if p == a || p == b { 100. } else { 80. }))
                    .unwrap();
                assert_eq!(c.height(&valley, a.lerp(b, 0.5)), Some(100.25));
            }
        }
        assert!(joins.len() >= 3);
        for join in &joins {
            assert!(joins.iter().filter(|q| *q == join).count() >= 2);
        }
    }
}
