//! Game controls on a shared reference grid, independent of the visible LOD.
use crate::osm_areas::{AreaKind, LocalPolygon};
use serde::Deserialize;
use std::collections::BTreeMap;
use std::sync::OnceLock;

pub(super) type XY = [f64; 2];
type Vertex = [f64; 4];
pub(super) const RADII: [f64; 5] = [80., 105., 35., 35., 35.];
pub(super) const COL: XY = [3119.69, -2879.35];

#[derive(Deserialize)]
struct Data {
    glaciers: BTreeMap<u64, Vec<Vec<XY>>>,
    ice_names: BTreeMap<u64, String>,
    peaks: BTreeMap<u64, XY>,
    names: BTreeMap<u64, Option<String>>,
    routes: BTreeMap<String, Vec<Vertex>>,
    targets: BTreeMap<String, u64>,
    steep_m: BTreeMap<String, u32>,
    unresolved_m: BTreeMap<String, u32>,
}

pub(super) struct Glacier {
    pub shape: LocalPolygon,
    pub name: String,
}

pub(super) struct Route {
    pub name: String,
    pub summit: u64,
    #[cfg(test)]
    pub points: Vec<XY>,
    pub controls: Vec<Control>,
    pub entry_m: f64,
    pub ascent_m: f64,
    pub first_ice_m: Option<f64>,
    pub crossing_m: f64,
    pub longest_m: f64,
    pub length_m: f64,
    pub max_slope: f64,
    pub steep_m: u32,
    pub unresolved_m: u32,
}

#[derive(Clone, Copy, PartialEq)]
pub(super) struct Control {
    pub ridge: Option<usize>,
    pub glacier: Option<usize>,
    pub ice_m: f64,
    pub col: bool,
    pub altitude: u8,
    pub terrain: u8,
    pub arrival: Option<u64>,
}

// Do not turn a sum of fractional strides into a crossing over 350 m
// because of floating-point noise. Same tolerance as the party RPC.
pub(super) fn long_crossing(meters: f64) -> bool {
    meters > 350. + 1e-6
}

impl Control {
    // Keep the first metre past the threshold, even inside a single terrain cell.
    pub fn same_section(self, next: Self) -> bool {
        long_crossing(self.ice_m) == long_crossing(next.ice_m)
            && Self {
                ice_m: next.ice_m,
                ..self
            } == next
    }
}

/// Distance on one continuous stretch, independent of the GPS destination.
/// The OSM identifier remains stable if the contour list is reordered.
#[derive(Clone, Copy, Debug, Default, serde::Serialize, Deserialize)]
pub(crate) struct Crossing {
    id: u64,
    meters: f64,
}

impl Crossing {
    pub(crate) fn valid(self) -> bool {
        self.meters.is_finite() && self.meters >= 0. && (self.id != 0 || self.meters == 0.)
    }

    pub(crate) fn empty(&self) -> bool {
        self.id == 0
    }

    pub(super) fn probe(&mut self, map: &Map, point: XY, stride: f64) -> Control {
        let mut c = map.control(point);
        if let Some(i) = c.glacier {
            let id = map.contours[i].shape.osm_id;
            if self.id != id {
                self.id = id;
                self.meters = 0.;
            }
            self.meters += stride;
            c.ice_m = self.meters;
        } else {
            *self = Self::default();
        }
        c
    }
}

pub(super) fn stride(a: XY, b: XY) -> f64 {
    let d = distance(a, b);
    d / d.ceil().max(1.)
}

pub(super) struct Map {
    pub contours: Vec<Glacier>,
    pub summits: [XY; 5],
    pub routes: Vec<Route>,
    pub peaks: BTreeMap<u64, XY>,
    pub names: BTreeMap<u64, Option<String>>,
    arrivals: BTreeMap<(i32, i32), Vec<u64>>,
}
pub(super) fn distance(a: XY, b: XY) -> f64 {
    (a[0] - b[0]).hypot(a[1] - b[1])
}

/// Include the endpoint even on a short final steering interval.
pub(super) fn samples(a: XY, b: XY) -> impl Iterator<Item = XY> {
    let n = distance(a, b).ceil().clamp(1., 30000.) as u32;
    (1..=n).map(move |i| {
        let t = f64::from(i) / f64::from(n);
        [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
    })
}

fn polygon(id: u64, rings: Vec<Vec<XY>>) -> LocalPolygon {
    let mut min = [f64::INFINITY; 2];
    let mut max = [f64::NEG_INFINITY; 2];
    for point in rings.iter().flatten() {
        for i in 0..2 {
            min[i] = min[i].min(point[i]);
            max[i] = max[i].max(point[i]);
        }
    }
    LocalPolygon {
        osm_id: id,
        kind: AreaKind::Glacier,
        rings,
        min,
        max,
    }
}

/// Read the static grid without testing summits or glacier polygons on every step.
pub(super) fn relief(p: XY) -> ((i32, i32), u8, u8) {
    let x = ((p[0] + 10000.) / 50.).floor() as i32;
    let y = ((p[1] + 10000.) / 50.).floor() as i32;
    if (0..400).contains(&x) && (0..400).contains(&y) {
        let index = 2 * (y * 400 + x) as usize;
        const GRID: &[u8; 320000] = include_bytes!("relief.bin");
        ((x, y), GRID[index], GRID[index + 1])
    } else {
        ((x, y), 0, 0)
    }
}

impl Map {
    pub fn control(&self, p: XY) -> Control {
        let (cell, altitude, terrain) = relief(p);
        let ridge = self
            .summits
            .iter()
            .enumerate()
            .position(|(i, &q)| (p[0] - q[0]).abs() <= RADII[i] && distance(p, q) <= RADII[i]);
        let glacier = self
            .contours
            .iter()
            .position(|ice| ice.shape.contains(p[0], p[1]));
        let arrival = self.arrivals.get(&cell).and_then(|nodes| {
            nodes
                .iter()
                .copied()
                .find(|id| distance(self.peaks[id], p) <= 25.)
        });
        Control {
            arrival,
            ridge,
            glacier,
            ice_m: 0.,
            col: distance(p, COL) <= 52.,
            altitude,
            terrain,
        }
    }

    fn build(data: Data) -> Self {
        let contours = data
            .glaciers
            .into_iter()
            .map(|(id, rings)| Glacier {
                shape: polygon(id, rings),
                name: data.ice_names[&id].clone(),
            })
            .collect();
        let mut map = Self {
            summits: super::super::party::LOCKED.map(|id| {
                let node = id
                    .strip_prefix("sommet:node/")
                    .unwrap()
                    .parse::<u64>()
                    .unwrap();
                data.peaks[&node]
            }),
            contours,
            routes: Vec::new(),
            peaks: data.peaks,
            names: data.names,
            arrivals: BTreeMap::new(),
        };
        // Include all cells touched by a 25 m stamp circle. The raw route
        // controls stay independent of this final storm check.
        for &id in data
            .targets
            .values()
            .collect::<std::collections::BTreeSet<_>>()
        {
            let [x, y] = map.peaks[&id].map(|v| ((v + 10000. - 25.) / 50.).floor() as i32);
            for i in [x, x + 1] {
                for j in [y, y + 1] {
                    map.arrivals.entry((i, j)).or_default().push(id);
                }
            }
        }
        for (name, path) in data.routes {
            let points: Vec<_> = path.iter().map(|p| [p[0], p[1]]).collect();
            // The one-metre walk is performed once. Adjacent samples in the
            // same terrain and passage can be evaluated together thereafter.
            let mut ice = Crossing::default();
            let mut controls = vec![ice.probe(&map, points[0], 0.)];
            let mut longest_m: f64 = 0.;
            let mut crossing_m = 0.;
            let mut first_ice_m = None;
            let mut length_m = 0.;
            for pair in points.windows(2) {
                let segment = distance(pair[0], pair[1]);

                let stride = segment / segment.ceil().max(1.);
                for p in samples(pair[0], pair[1]) {
                    let c = ice.probe(&map, p, stride);
                    longest_m = longest_m.max(c.ice_m);
                    if c.glacier.is_some() {
                        first_ice_m.get_or_insert(length_m);
                        crossing_m += stride;
                    }
                    length_m += stride;
                    if !controls.last().unwrap().same_section(c) {
                        controls.push(c);
                    }
                }
            }
            map.routes.push(Route {
                entry_m: path[0][2],
                ascent_m: path.windows(2).map(|p| (p[1][2] - p[0][2]).max(0.)).sum(),
                first_ice_m,
                summit: data.targets[&name],
                steep_m: data.steep_m[&name],
                unresolved_m: data.unresolved_m[&name],
                name,
                #[cfg(test)]
                points,
                controls,
                crossing_m,
                longest_m,
                length_m,
                max_slope: path.iter().map(|p| p[3]).fold(0., f64::max),
            });
        }
        map.routes.sort_by_key(|r| (r.name.contains('/'), r.summit));
        map
    }
}

pub(super) fn reference() -> &'static Map {
    static REF: OnceLock<Map> = OnceLock::new();
    REF.get_or_init(|| {
        Map::build(serde_json::from_str(include_str!("massif.json")).expect("alpine reference"))
    })
}

#[test]
fn the_same_surface_loss_can_remove_a_crossing_or_leave_it_in_place() {
    let mut data: Data = serde_json::from_str(include_str!("massif.json")).unwrap();
    // Two synthetic surveys retain equally sized patches at different
    // positions. Only one still spans a mapped approach.
    let patch = |x: f64, y: f64| {
        vec![vec![
            [x - 65., y - 65.],
            [x + 65., y - 65.],
            [x + 65., y + 65.],
            [x - 65., y + 65.],
        ]]
    };
    let port = |map: &Map| {
        map.routes
            .iter()
            .find(|r| r.name == "Portillón Superior")
            .unwrap()
            .crossing_m
    };
    let full = port(reference());
    assert!(full > 600.);
    data.glaciers.insert(49571192, patch(3015., -2328.));
    let reduced = port(&Map::build(data));
    assert!(reduced > 0. && reduced < full);
    let mut data: Data = serde_json::from_str(include_str!("massif.json")).unwrap();
    data.glaciers.insert(49571192, patch(2730., -2200.));
    assert_eq!(port(&Map::build(data)), 0.);
}
