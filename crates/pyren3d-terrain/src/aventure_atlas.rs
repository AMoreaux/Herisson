//! Passport geometry in projected metres. Duplicate names are common, so
//! discoveries and visit boundaries always refer to OSM keys.
use crate::{
    discover::{Place, PlaceKind},
    physio::params::Params,
    ravitaillement::proximite::{Change, Proximity, RefugeSite},
    AreaBounds, LocalProjection, Peak, Refuge, RefugeKind,
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

mod approach;
mod expedition;
mod traverse;
pub use expedition::{ExpeditionPlan, StageForecast, StageForm, StageMeasure, WalkTotals};
pub use traverse::traverse_stops;
pub mod cartography;
pub mod flights;
pub mod hospice;
pub use approach::FirstApproach;
#[path = "aventure_records.rs"]
pub mod records;
type Point = [f64; 2];
pub const FIRST_HUT: &str = "refuge:way/63820853";
pub const RENCLUSE: &str = "refuge:way/220270171";
pub const CELL_M: f64 = 100.;

#[derive(Debug)]
pub struct Site {
    pub id: String,
    pub name: String,
    pub family: &'static str,
    pub xy: Point,
    pub altitude: Option<f64>,
    pub estimated: bool,
    pub has_toponym: bool,
    pub iconic: bool,
    pub hut: Option<RefugeSite>,
    shore: Vec<Vec<Point>>,
    extent: f64,
}

pub fn distance(a: Point, b: Point) -> f64 {
    (a[0] - b[0]).hypot(a[1] - b[1])
}

/// Closest point on the remaining route, its distance and the waypoints
/// from the end of that leg onwards. Keep the first pass on an out-and-back,
/// even if projecting onto the reversed leg rounds slightly closer.
pub fn route_join(from: Point, line: &[Point]) -> Option<(Point, f64, &[Point])> {
    line.windows(2)
        .enumerate()
        .map(|(i, w)| {
            let (join, gap) = crate::trail_mode::snap::nearest_on_segment(from, w[0], w[1]);
            (join, gap, &line[i + 1..])
        })
        .reduce(|best, next| if next.1 + 1e-6 < best.1 { next } else { best })
}

fn nearest(p: Point, a: Point, b: Point) -> Point {
    let (x, y) = (b[0] - a[0], b[1] - a[1]);
    let t = (((p[0] - a[0]) * x + (p[1] - a[1]) * y) / (x * x + y * y).max(1e-12)).clamp(0., 1.);
    [a[0] + x * t, a[1] + y * t]
}

/// Centre of the entrance steps, in metres east/north of the OSM anchor.
/// Kept in sync with the viewer's door meshes by the catalogue collision test.
/// The headless replay needs these coordinates without loading any graphics.
pub fn doorstep(osm: &str, [x, y]: Point) -> Option<Point> {
    let (dx, dy) = match osm {
        "way/220270171" => (-7.187, -0.820),
        "way/390374444" => (-2.304, 0.596),
        "way/1190012180" => (-0.010, -4.860),
        "way/326817179" => (3.579, 5.981),
        "way/63820853" => records::HOSPICE_DOOR,
        "node/11190742937" => (-6.393, 2.177),
        _ => return None,
    };
    Some([x + dx, y + dy])
}

const DOOR_RADIUS: f64 = 1.65;

impl Site {
    pub fn door(&self) -> Option<Point> {
        if !self.guarded() {
            return None;
        }
        doorstep(self.id.strip_prefix("refuge:")?, self.xy)
    }
    pub fn at_door(&self, p: Point) -> bool {
        self.door().is_some_and(|q| distance(p, q) <= DOOR_RADIUS)
    }

    pub fn guarded(&self) -> bool {
        self.hut
            .as_ref()
            .is_some_and(|s| s.kind == RefugeKind::Garde)
    }
    pub fn prize(&self) -> u64 {
        crate::aventure::rewards::discovery(
            self.family,
            self.altitude.unwrap_or_default(),
            self.iconic,
        )
        .map_or(0, |(_, prize)| prize)
    }
    pub fn tracked_prize(&self) -> u64 {
        let base = self.prize();
        if base == 0 {
            return 0;
        }
        base + crate::aventure::rewards::bonus(self.family, self.altitude.unwrap_or_default())
    }
    pub fn target(&self, p: Point) -> Point {
        if let Some(door) = self.door() {
            return door;
        }
        self.shore
            .iter()
            .flat_map(|ring| ring.windows(2))
            .map(|pair| nearest(p, pair[0], pair[1]))
            .min_by(|a, b| distance(*a, p).total_cmp(&distance(*b, p)))
            .unwrap_or(self.xy)
    }
    /// Match the saved endpoint as well as the label, including namesakes
    /// and lakes with more than one possible shore arrival.
    pub fn matches_route(&self, name: &str, end: Point) -> bool {
        self.name == name && distance(end, self.target(end)) < 1.
    }

    pub fn reached(&self, p: Point, height: impl Fn(Point) -> Option<f64>) -> bool {
        self.near(p) <= 25.
            && (self.family == "lac"
                || height(self.xy)
                    .zip(height(p))
                    .is_some_and(|(a, b)| (a - b).abs() <= 15.))
    }
    fn near(&self, p: Point) -> f64 {
        let d = distance(self.xy, p);
        if d > self.extent + 400. || self.shore.is_empty() {
            d
        } else {
            distance(self.target(p), p)
        }
    }
}

#[derive(Default, Debug)]
pub struct Atlas {
    pub sites: Vec<Site>,
    huts: Vec<RefugeSite>,
    pub cells_wide: u32,
    pub cells_high: u32,
    origin: Point,
}

impl Atlas {
    /// Start the shared section at a fixed threshold, never at the nearest
    /// projection of each individual onto a possibly different branch.
    pub fn party_line(
        &self,
        graph: &crate::discover::Graph,
        bounds: &AreaBounds,
        from: Point,
        target: &Site,
        departure: Option<&Site>,
    ) -> Option<Vec<Point>> {
        let start = departure
            .or_else(|| self.sites.iter().find(|s| s.guarded() && s.at_door(from)))
            .and_then(Site::door)
            .unwrap_or(from);
        let goal = target.target(start);
        if distance(start, goal) < 1e-6 {
            return Some(vec![from, goal]);
        }
        let mut line = graph
            .discovery_line(start, goal, bounds)
            .unwrap_or_else(|| vec![start, goal]);
        hospice::smooth_venasque(&mut line);
        if distance(from, start) > DOOR_RADIUS {
            // Resume on the same stage, even when another trail runs alongside.
            let (join, gap, rest) = route_join(from, &line)?;
            let mut approach = if gap <= DOOR_RADIUS {
                vec![from, join]
            } else {
                graph.discovery_line(from, join, bounds)?
            };
            approach.extend_from_slice(rest);
            approach.dedup_by(|a, b| distance(*a, *b) < 1e-6);
            return Some(approach);
        }
        if distance(from, start) > 1e-6 {
            line.insert(0, from);
        }
        Some(line)
    }

    pub fn build(
        proj: &LocalProjection,
        bounds: &AreaBounds,
        peaks: &[Peak],
        refuges: &[Refuge],
        places: &[Place],
        height: impl Fn(Point) -> Option<f64>,
    ) -> Self {
        let project = |lon, lat| {
            let (x, y) = proj.to_local(lon, lat);
            [x, y]
        };
        let mut sites = Vec::new();
        let mut huts = Vec::new();
        // Keep huts first. The same index is used by the shared proximity state.
        for r in refuges {
            let xy = project(r.lon, r.lat);
            let hut = RefugeSite::of(r, xy);
            huts.push(hut.clone());
            let family = match r.kind {
                RefugeKind::Cabane => "cabane",
                RefugeKind::Gite => "gite",
                _ => "refuge",
            };
            sites.push(Site {
                id: format!("refuge:{}", r.id),
                name: r.name.clone(),
                family,
                xy,
                estimated: r.altitude_m.is_none(),
                altitude: r
                    .altitude_m
                    .as_ref()
                    .map(|a| a.value)
                    .or_else(|| height(xy)),
                has_toponym: true,
                iconic: false,
                hut: Some(hut),
                shore: vec![],
                extent: 0.,
            });
        }
        // The discovery planner only lists named peaks. The passport also
        // includes surveyed summits without a name.
        for peak in peaks {
            let xy = project(peak.lon, peak.lat);
            let altitude = peak.display_altitude_m().or_else(|| height(xy));
            let toponym = Some(peak.name_es.as_str())
                .filter(|n| !n.trim().is_empty())
                .or_else(|| peak.name_local.as_deref().filter(|n| !n.trim().is_empty()));
            let name = match (toponym, altitude.filter(|h| h.is_finite())) {
                (Some(name), _) => name.to_owned(),
                (None, Some(h)) => format!("Pointe {}", h.round()),
                (None, None) => "Pointe".to_owned(),
            };
            sites.push(Site {
                id: format!("sommet:node/{}", peak.id),
                name,
                xy,
                family: "sommet",
                estimated: peak.display_altitude_m().is_none(),
                altitude,
                has_toponym: toponym.is_some(),
                iconic: peak.catalog,
                hut: None,
                shore: vec![],
                extent: 0.,
            });
        }
        for place in places
            .iter()
            .filter(|p| matches!(p.kind, PlaceKind::Lake | PlaceKind::Col))
        {
            let xy = project(place.lon, place.lat);
            let shore: Vec<Vec<_>> = place
                .outline
                .iter()
                .map(|r| r.iter().map(|&(x, y)| project(x, y)).collect())
                .collect();
            // Two OSM keys have the exact same polygon in this extract.
            // Keep both keys for saved games, use opposite bank landmarks.
            let (name, xy, shore) = match place.id.as_str() {
                "lac:way/569372318" | "lac:way/958842877" => {
                    let west = place.id == "lac:way/569372318";
                    let edge = shore
                        .iter()
                        .flatten()
                        .min_by(|a, b| {
                            if west {
                                a[0].total_cmp(&b[0])
                            } else {
                                b[0].total_cmp(&a[0])
                            }
                        })
                        .copied()
                        .unwrap_or(xy);
                    let side = if west { "ouest" } else { "est" };
                    (
                        format!("{} · rive {side}", place.name),
                        edge,
                        vec![vec![edge, edge]],
                    )
                }
                _ => (place.name.clone(), xy, shore),
            };
            let extent = shore
                .iter()
                .flatten()
                .map(|&p| distance(p, xy))
                .fold(0., f64::max);
            sites.push(Site {
                id: place.id.clone(),
                name,
                xy,
                family: place.kind.key(),
                estimated: place.altitude_m.is_none(),
                altitude: place.altitude_m.or_else(|| height(xy)),
                has_toponym: true,
                iconic: false,
                hut: None,
                shore,
                extent,
            });
        }
        Self {
            sites,
            huts,
            cells_wide: ((bounds.max_x - bounds.min_x) / CELL_M).ceil() as u32,
            cells_high: ((bounds.max_y - bounds.min_y) / CELL_M).ceil() as u32,
            origin: [bounds.min_x, bounds.min_y],
        }
    }
    pub fn get(&self, id: &str) -> Option<&Site> {
        self.sites.iter().find(|s| s.id == id)
    }
    /// Older GPS saves embedded the OSM node in the destination label.
    pub fn refresh_route_name(&self, name: &mut String) {
        if let Some(id) = name.strip_prefix("Sommet sans nom · ") {
            if let Some(site) = self.get(&format!("sommet:node/{id}")) {
                name.clone_from(&site.name);
            }
        }
    }
    pub fn known(&self, book: &Book, id: &str) -> bool {
        book.knows(id) && self.get(id).is_some()
    }
    pub fn cell(&self, p: Point) -> u32 {
        let x = (((p[0] - self.origin[0]) / CELL_M) as u32).min(self.cells_wide.saturating_sub(1));
        let y = (((p[1] - self.origin[1]) / CELL_M) as u32).min(self.cells_high.saturating_sub(1));
        x + self.cells_wide * y
    }
    pub fn origin(&self) -> Point {
        self.origin
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Book {
    #[serde(skip_serializing_if = "ExpeditionPlan::is_empty")]
    pub plan: ExpeditionPlan,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    traverse_times: Vec<traverse::TraverseTime>,
    #[serde(default)]
    pub records: records::Records,
    #[serde(skip_serializing_if = "flights::Logbook::is_empty")]
    pub flights: flights::Logbook,
    pub known: BTreeSet<String>,
    #[serde(skip_serializing_if = "BTreeSet::is_empty")]
    pub charted: BTreeSet<u32>,
    inside: BTreeSet<String>,
    pub shelter: Option<String>,
    // Proximity still controls stamps and the no-camping zone. Only an
    // explicit crossing grants access to the guarded hut's services.
    pub indoors: bool,
    pub history: Vec<Track>,
    pub current: Track,
    pub sectors: BTreeMap<String, u32>,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Track {
    pub internal: bool,
    pub start: Option<String>,
    pub cells: BTreeSet<u32>,
    // Decimetres, relative simulated seconds. Stored separately per outing.
    pub points: Vec<[i32; 3]>,
    // Earlier walking legs stay on the map. Only the continuous, latest leg
    // can be followed by the GPS, including after a save and reload.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub before_flights: Vec<Vec<[i32; 3]>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_takeoff_ascent_m: Option<f64>,
    pub arrivals: BTreeMap<String, u32>,
    pub end_s: Option<u64>,
    pub assisted: bool,
    pub died: bool,
    pub distance_m: f64,
    pub ascent_m: f64,
}
impl Book {
    /// A flight breaks every open foot record, including endurance.
    /// No visit or reward until the next real walking step.
    pub fn resume_after_flight(&mut self) {
        self.records.break_for_flight();
        if !self.current.points.is_empty() {
            self.current
                .before_flights
                .push(std::mem::take(&mut self.current.points));
        }
        self.shelter = None;
        self.inside.clear();
    }

    /// A stamp cannot be repeated until the player leaves this site's perimeter.
    pub fn present(&self, id: &str) -> bool {
        self.shelter.as_deref() == Some(id) || self.inside.contains(id)
    }

    /// A collective stamp can arrive while standing still, or be restored
    /// on reload. Past discoveries elsewhere do not end a new trip.
    pub fn finished_route(&self, atlas: &Atlas, name: &str, end: Point) -> bool {
        self.inside.iter().chain(&self.shelter).any(|id| {
            atlas
                .get(id)
                .is_some_and(|site| site.matches_route(name, end))
        })
    }

    pub fn knows(&self, id: &str) -> bool {
        id == FIRST_HUT || self.known.contains(id)
    }

    pub fn shelter_at<'a>(&self, atlas: &'a Atlas, p: Point) -> Option<&'a Site> {
        atlas
            .get(self.shelter.as_deref()?)
            .filter(|s| s.hut.is_some() && distance(s.xy, p) <= Params::v1().refuges.hysteresis_m)
    }

    /// Only migrate saves made inside the Hospice at its former rear doorway.
    /// Outside walkers, nearby camps and other refuges keep their coordinates.
    pub fn resume_position(&self, p: Point) -> Point {
        if self.indoors
            && self.shelter.as_deref() == Some(FIRST_HUT)
            && distance(p, [3278.5855, 6798.7099]) <= 1.66
        {
            *records::HOSPICE_ACCESS.last().unwrap()
        } else {
            p
        }
    }

    pub fn shelter_access<'a>(&self, atlas: &'a Atlas, p: Point) -> Option<&'a Site> {
        self.shelter_at(atlas, p)
            .filter(|s| !s.guarded() || (self.indoors && s.at_door(p)))
    }

    pub fn cross_door(&mut self, atlas: &Atlas, p: Point, enter: bool) -> Result<(), &'static str> {
        if enter && !self.shelter_at(atlas, p).is_some_and(|s| s.at_door(p)) {
            return Err("Approche-toi de la porte du refuge.");
        }
        self.indoors = enter;
        Ok(())
    }

    pub fn mark_sector(&mut self, atlas: &Atlas, id: &str, p: Point) {
        self.sectors
            .entry(id.to_string())
            .or_insert_with(|| atlas.cell(p));
    }
    pub fn close(
        &mut self,
        assisted: bool,
        now_s: u64,
        next: Option<String>,
        distance_m: f64,
        ascent_m: f64,
    ) {
        self.records.close(assisted, distance_m, ascent_m);
        let mut track = std::mem::take(&mut self.current);
        track.end_s = Some(now_s);
        track.internal = true;
        track.assisted = assisted;
        track.distance_m = distance_m;
        track.ascent_m = ascent_m;
        if !track.points.is_empty() || !track.before_flights.is_empty() {
            self.history.push(track);
        }
        self.current.start = next.clone();
        self.indoors &= !assisted && self.shelter == next;
        self.shelter = next;
        self.inside.clear();
    }
    /// Run only on a committed moving step. The caller handles immediate save
    /// on discoveries and awards in the same transaction.
    #[cfg(test)]
    fn advance(
        &mut self,
        atlas: &Atlas,
        p: Point,
        second: u32,
        height: impl Fn(Point) -> Option<f64>,
    ) -> (Vec<usize>, bool) {
        self.walk(atlas, p, second, height, |_| true)
    }

    /// A delayed or renewed group receipt need not imply another entry.
    pub fn mark_arrival(&mut self, site: &Site, second: u32) -> bool {
        if !self.stamp(site, second) {
            return false;
        }
        self.plan.arrive(&site.id);
        true
    }

    fn stamp(&mut self, site: &Site, second: u32) -> bool {
        if site.hut.is_none() && !self.inside.insert(site.id.clone()) {
            return false;
        }
        self.records.arrived(site, second);
        self.current
            .arrivals
            .entry(site.id.clone())
            .or_insert(second);
        true
    }
    pub fn walk(
        &mut self,
        atlas: &Atlas,
        p: Point,
        second: u32,
        height: impl Fn(Point) -> Option<f64>,
        mut accept: impl FnMut(&Site) -> bool,
    ) -> (Vec<usize>, bool) {
        let mut arrivals = vec![];
        let before = self.known.len();
        self.current.cells.insert(atlas.cell(p));
        let q = [
            (p[0] * 10.).round() as i32,
            (p[1] * 10.).round() as i32,
            second as i32,
        ];
        if self
            .current
            .points
            .last()
            .is_none_or(|a| (a[0] as f64 - q[0] as f64).hypot(a[1] as f64 - q[1] as f64) >= 100.)
        {
            self.current.points.push(q);
        }
        let mut prox = Proximity {
            current: self.shelter.as_ref().and_then(|id| {
                atlas
                    .sites
                    .iter()
                    .take(atlas.huts.len())
                    .position(|s| s.id == *id)
            }),
            ..Default::default()
        };
        match prox.update(&Params::v1().refuges, &atlas.huts, p) {
            Some(Change::Entered(i)) => {
                self.indoors = false;
                self.shelter = Some(atlas.sites[i].id.clone());
                arrivals.push(i);
            }
            Some(Change::Left(_)) => {
                self.shelter = None;
                self.indoors = false;
            }
            None => {}
        }
        let mut nearest = None;
        for (i, s) in atlas.sites.iter().enumerate().skip(atlas.huts.len()) {
            let d = s.near(p);
            if d > 40. {
                self.inside.remove(&s.id);
            }
            if d <= 25. && s.reached(p, &height) && nearest.is_none_or(|(_, best)| d < best) {
                nearest = Some((i, d));
            }
        }
        // Overlapping validation radii never give two stamps for one step.
        if let Some((i, _)) = nearest {
            let site = &atlas.sites[i];
            if !self.inside.contains(&site.id) && accept(site) {
                arrivals.push(i);
            }
        }
        // A hut boundary and another site can overlap. A single movement
        // validates at most one stage, even when both sites are stamped.
        let mut advanced = false;
        for &idx in &arrivals {
            let site = &atlas.sites[idx];
            self.known.insert(site.id.clone());
            if self.stamp(site, second) && !advanced {
                advanced = self.plan.arrive(&site.id);
            }
        }
        let changed = before != self.known.len() || !arrivals.is_empty();
        (arrivals, changed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{discover::parse_discover_places, parse_refuges, peaks_from_geojson, TileIndex};
    fn catalog() -> Atlas {
        let terrain: TileIndex =
            serde_json::from_str(include_str!("../tests/index-glo30.json")).unwrap();
        let layout = terrain.layout();
        let bounds = AreaBounds::for_layout(&layout, terrain.bounds_wgs84);
        let refuges =
            parse_refuges(include_str!("../../pyren3d-viewer/assets/refuges.geojson")).unwrap();
        let places = parse_discover_places(include_str!(
            "../../pyren3d-viewer/assets/discover-places.geojson"
        ))
        .unwrap();
        let peaks = peaks_from_geojson(include_str!("../../../data/peaks.geojson")).unwrap();
        Atlas::build(
            &layout.projection,
            &bounds,
            &peaks,
            &refuges,
            &places,
            |_| Some(2222.),
        )
    }

    #[test]
    fn route_join_skips_passed_bends_but_keeps_the_destination() {
        let line = [[0., 0.], [0., 20.], [200., 20.], [200., 50.]];
        // The interruption is over 80 m away, the trail is only 3 m away.
        let (join, gap, rest) = route_join([100., 17.], &line).unwrap();
        assert_eq!((join, gap), ([100., 20.], 3.));
        assert_eq!(rest, &line[2..]);
        assert_eq!(
            route_join([150., 20.], &line),
            Some(([150., 20.], 0., rest))
        );
    }

    #[test]
    fn route_join_keeps_the_first_pass_on_a_loop() {
        let line = [[0., 0.], [10., 0.], [10., 0.], [0., 0.]];
        assert_eq!(
            route_join([4., 1.], &line),
            Some(([4., 0.], 1., &line[1..]))
        );
        assert_eq!(
            route_join([-1., 0.], &line),
            Some((line[0], 1., &line[1..]))
        );
    }

    #[test]
    fn unnamed_peak_uses_its_display_altitude() {
        let atlas = catalog();
        let peak = atlas.get("sommet:node/11546609070").unwrap();
        assert_eq!(peak.name, "Pointe 2293");
        assert_eq!(peak.altitude, Some(2293.));
        assert!(!peak.has_toponym);
        let mut saved = "Sommet sans nom · 11546609070".to_owned();
        atlas.refresh_route_name(&mut saved);
        assert!(peak.matches_route(&saved, peak.xy));
    }

    #[test]
    fn each_guarded_start_has_three_distinct_multi_day_routes() {
        let atlas = catalog();
        for hut in atlas.sites.iter().filter(|s| s.guarded()) {
            for days in [2, 3, 5] {
                let route = traverse_stops(&hut.id, days).unwrap();
                assert_eq!(route.len(), days);
                let mut seen = BTreeSet::from([hut.id.as_str()]);
                for id in route {
                    assert!(seen.insert(*id));
                    assert!(atlas.get(id).unwrap().guarded());
                }
            }
        }
    }

    #[test]
    fn passport_preserves_every_osm_key_even_without_a_name() {
        let a = catalog();
        let mut ids = BTreeSet::new();
        for site in &a.sites {
            assert!(ids.insert(site.id.as_str()), "{}", site.id);
            assert!(!site.name.is_empty());
            assert!(site.altitude.is_some());
            if site.family == "lac" {
                assert!(!site.shore.is_empty(), "{}", site.id);
            }
        }
        assert_eq!(ids.len(), 624);
        assert_eq!(a.sites.iter().filter(|s| s.guarded()).count(), 6);
        assert_eq!(a.sites.iter().filter(|s| s.iconic).count(), 15);
        assert_eq!(a.sites.iter().filter(|s| s.family == "sommet").count(), 428);
        assert_eq!(a.sites.iter().filter(|s| s.family == "lac").count(), 98);
        assert_eq!(a.sites.iter().filter(|s| s.family == "col").count(), 82);
        assert_eq!(a.get("sommet:node/4252339778").unwrap().prize(), 250);
    }

    #[test]
    fn hospice_start_is_outside_and_aligned_with_the_actual_door() {
        let atlas = catalog();
        let hut = atlas.get(FIRST_HUT).unwrap();
        assert_eq!(hut.name, "Hospice de France");
        let service = |hour| {
            crate::aventure::climate::service(
                hut.hut.as_ref().unwrap(),
                crate::fantome::tz::paris_to_utc(2031, 1, 15, hour, 0) as f64,
            )
        };
        use crate::ravitaillement::saisons::Etat;
        assert_eq!(service(7), Etat::Ouvert { jusqu_a_h: 21 });
        assert_eq!(service(21), Etat::HorsHoraires { ouvre_a_h: 7 });
        let door = hut.door().unwrap();
        let p = records::HOSPICE_POS;
        assert_eq!(records::hospice_line(p).unwrap(), records::HOSPICE_ACCESS);
        assert_eq!(
            records::hospice_line(records::HOSPICE_ACCESS[4])
                .unwrap()
                .last(),
            Some(&records::HOSPICE_ACCESS[8])
        );
        // This fixture predates the move of the terrain origin from 42.64 to 42.66.
        let p = [
            p[0] - records::HOSPICE_ANCHOR[0] + hut.xy[0],
            p[1] - records::HOSPICE_ANCHOR[1] + hut.xy[1],
        ];
        let mut book = Book::default();
        let (arrivals, _) = book.advance(&atlas, p, 1, |_| None);
        assert!(arrivals.iter().all(|i| atlas.sites[*i].id != FIRST_HUT));
        assert!(book.shelter_at(&atlas, p).is_none());
        assert!(book.cross_door(&atlas, p, true).is_err());
        assert!((75.0..85.0).contains(&distance(p, door)));
        book.advance(&atlas, door, 2, |_| None);
        let rear = [3278.5855, 6798.7099];
        assert_eq!(book.resume_position(rear), rear);
        book.cross_door(&atlas, door, true).unwrap();
        assert_eq!(book.resume_position(rear), records::HOSPICE_ACCESS[8]);
        assert_eq!(
            book.resume_position(records::HOSPICE_POS),
            records::HOSPICE_POS
        );
    }

    #[test]
    fn guarded_services_require_a_saved_crossing_at_the_correct_door() {
        let atlas = catalog();
        let mut count = 0;
        for site in atlas.sites.iter().filter(|s| s.guarded()) {
            count += 1;
            let door = site.target(site.xy);
            let mut book = Book::default();
            book.advance(&atlas, site.xy, 0, |_| None);
            assert!(book.shelter_access(&atlas, door).is_none());
            assert!(book.cross_door(&atlas, site.xy, true).is_err());
            book.cross_door(&atlas, door, true).unwrap();
            let mut saved: Book =
                serde_json::from_slice(&serde_json::to_vec(&book).unwrap()).unwrap();
            assert_eq!(saved.shelter_access(&atlas, door).unwrap().id, site.id);
            assert!(saved.shelter_access(&atlas, site.xy).is_none());
            saved.cross_door(&atlas, door, false).unwrap();
            assert!(saved.shelter_access(&atlas, door).is_none());
            assert!(saved.shelter_at(&atlas, door).is_some());
        }
        assert_eq!(count, 6);
    }

    #[test]
    fn expedition_follows_actual_stamps_through_nights_and_rescue() {
        let atlas = catalog();
        let hut = atlas.get(FIRST_HUT).unwrap();
        let peak = atlas.get("sommet:node/4252339778").unwrap();
        let mut book = Book::default();
        book.plan = book
            .plan
            .revise(&[hut.id.clone(), peak.id.clone(), hut.id.clone()])
            .unwrap();
        book.advance(&atlas, hut.xy, 10, |_| None);
        assert!(book.present(FIRST_HUT));
        assert_eq!(book.plan.completed(), 1);
        book.close(false, 20, None, 100., 10.);
        let mut book: Book = serde_json::from_slice(&serde_json::to_vec(&book).unwrap()).unwrap();
        assert_eq!(book.plan.next_id(), Some(peak.id.as_str()));
        book.walk(&atlas, peak.xy, 50, |_| Some(3000.), |_| false);
        assert_eq!(book.plan.completed(), 1);
        assert!(book.mark_arrival(peak, 55));
        assert!(!book.mark_arrival(peak, 55));
        book.close(true, 60, Some(FIRST_HUT.to_owned()), 200., 20.);
        book.advance(&atlas, hut.xy, 61, |_| None);
        assert_eq!(book.plan.completed(), 2);
        book.advance(&atlas, [hut.xy[0] + 300., hut.xy[1]], 62, |_| None);
        book.advance(&atlas, hut.xy, 65, |_| None);
        assert_eq!(book.plan.completed(), 3);
    }

    #[test]
    fn hut_boundary_survives_reload_and_rescue_never_joins_traces() {
        let a = catalog();
        let mut book = Book::default();
        let [x, y] = a.get(FIRST_HUT).unwrap().xy;
        let visit = |b: &mut Book, d: f64| {
            let (arrivals, _) = b.advance(&a, [x + d, y], 99, |_| None);
            arrivals.iter().any(|&i| a.sites[i].id == FIRST_HUT)
        };
        assert!(!visit(&mut book, 30.1));
        assert!(visit(&mut book, 30.));
        let mut same: Book = serde_json::from_str(&serde_json::to_string(&book).unwrap()).unwrap();
        assert!(!visit(&mut same, 40.));
        assert!(!visit(&mut same, 29.));
        assert!(!visit(&mut same, 41.));
        assert!(visit(&mut same, 20.));
        same.close(true, 1234, None, 5., 2.);
        assert!(same.current.points.is_empty());
        assert_eq!(same.history.len(), 1);
        assert!(same.history[0].assisted);
    }

    #[test]
    fn reconnecting_on_a_summit_is_not_a_second_arrival() {
        let atlas = catalog();
        let aneto = atlas.get("sommet:node/4252339778").unwrap();
        let mut book = Book::default();
        assert!(book.mark_arrival(aneto, 75));
        let mut book: Book = serde_json::from_slice(&serde_json::to_vec(&book).unwrap()).unwrap();
        assert!(!book.mark_arrival(aneto, 94));
        book.advance(&atlas, [aneto.xy[0] + 35., aneto.xy[1]], 125, |_| {
            Some(3200.)
        });
        assert!(!book.mark_arrival(aneto, 150));
        book.advance(&atlas, [aneto.xy[0] + 41., aneto.xy[1]], 198, |_| {
            Some(3200.)
        });
        assert!(book.mark_arrival(aneto, 220));
        assert_eq!(book.current.arrivals[&aneto.id], 75);
    }

    #[test]
    fn only_a_validated_arrival_clears_the_corresponding_route() {
        let atlas = catalog();
        let summit = atlas.get("sommet:node/4252339778").unwrap();
        let mut book = Book::default();
        let [x, y] = summit.xy;
        let here = [x + 18., y];
        book.walk(&atlas, here, 50, |_| Some(3200.), |_| false);
        assert!(!book.finished_route(&atlas, &summit.name, summit.xy));
        assert!(book.mark_arrival(summit, 55));
        let mut book: Book = serde_json::from_slice(&serde_json::to_vec(&book).unwrap()).unwrap();
        assert!(book.finished_route(&atlas, &summit.name, summit.xy));
        assert!(!book.finished_route(&atlas, "Boucle", summit.xy));
        assert!(!book.finished_route(&atlas, &summit.name, here));
        book.advance(&atlas, [x + 55., y], 100, |_| Some(3200.));
        assert!(!book.finished_route(&atlas, &summit.name, summit.xy));
    }

    #[test]
    fn no_stamp_only_by_identification_vertical_mismatch_or_camera() {
        let a = catalog();
        let target = a.sites.iter().find(|s| s.family == "col").unwrap();
        let [x, y] = target.xy;
        let mut book = Book::default();
        book.survey(&a, [x + 70., y], 300., |_| Some(2500.));
        let (found, _) = book.advance(&a, [x + 70., y], 1, |_| Some(2500.));
        assert!(book.known.contains(&target.id));
        assert!(!found.iter().any(|&i| a.sites[i].id == target.id));
        for (height, expected) in [(2515.1, false), (2515., true), (2515., false)] {
            let (at, _) = book.advance(&a, [x + 1., y], 2, |p| {
                Some(if p == target.xy { 2500. } else { height })
            });
            assert_eq!(at.iter().any(|&i| a.sites[i].id == target.id), expected);
        }
        let lake = a.sites.iter().find(|s| s.family == "lac").unwrap();
        let edge = lake.shore[0][0];
        let (found, _) = book.advance(&a, edge, 5, |_| None);
        assert!(found.iter().any(|&i| a.sites[i].id == lake.id));
    }
}

#[cfg(test)]
mod terrain_tests;
