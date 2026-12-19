//! Gameplay gates. Reference coordinates and slopes are shared by all
//! devices, including when a coarser tile is being rendered.
use crate::osm_areas::{AreaKind, LocalPolygon};
use serde::Deserialize;
use std::collections::BTreeMap;
use std::sync::OnceLock;

pub(super) type XY = [f64; 2];
type Vertex = [f64; 4];

#[derive(Deserialize)]
struct Data {
    glaciers: BTreeMap<u64, Vec<Vec<XY>>>,
    summits: [XY; 2],
    routes: BTreeMap<String, Vec<Vertex>>,
    steep_m: BTreeMap<String, u32>,
}

pub(super) struct Route {
    pub name: String,
    pub summit: usize,
    pub points: Vec<XY>,
    pub crossing_m: f64,
    pub max_slope: f64,
    pub ice_slope: f64,
    pub mean_z: f64,
    pub steep_m: u32,
}

pub(super) struct Map {
    pub contours: [LocalPolygon; 2],
    pub summits: [XY; 2],
    pub routes: Vec<Route>,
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

impl Map {
    fn build(data: Data) -> Self {
        let contours = [49571192, 231864676].map(|id| polygon(id, data.glaciers[&id].clone()));
        let mut routes = Vec::new();
        for (name, path) in data.routes {
            let summit = usize::from(name == "Rimaya");
            let mut crossing_m = 0.;
            let mut ice_slope: f64 = 0.;
            let mut max_slope: f64 = 0.;
            let mut mean_z = 0.;
            let points: Vec<_> = path.iter().map(|p| [p[0], p[1]]).collect();
            for (i, pair) in points.windows(2).enumerate() {
                let segment = distance(pair[0], pair[1]);
                let n = segment.ceil().max(1.);
                let grade = path[i][3].max(path[i + 1][3]);
                max_slope = max_slope.max(grade);
                mean_z += path[i][2];
                for [x, y] in samples(pair[0], pair[1]) {
                    if contours[summit].contains(x, y) {
                        crossing_m += segment / n;
                        ice_slope = ice_slope.max(grade);
                    }
                }
            }
            mean_z /= (points.len() - 1) as f64;
            routes.push(Route {
                steep_m: data.steep_m[&name],
                name,
                summit,
                points,
                crossing_m,
                max_slope,
                ice_slope,
                mean_z,
            });
        }
        Self {
            summits: data.summits,
            contours,
            routes,
        }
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
