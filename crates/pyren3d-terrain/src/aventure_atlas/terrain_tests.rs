//! Check actual stamp zones without committing the generated DEM to git.
//! Use the coarsest common terrain, independently of streamed detail tiles.
use super::*;
use crate::{
    decode_u16_le,
    discover::parse_discover_places,
    ground_height, parse_refuges, peaks_from_geojson,
    trail_mode::speed::{check_step, Terrain},
    QuadtreeLayout, TileId, TileIndex,
};
use std::{collections::HashMap, fs, path::Path};

struct Ground {
    bounds: AreaBounds,
    layout: QuadtreeLayout,
    heights: HashMap<TileId, Vec<u16>>,
}
impl Terrain for Ground {
    fn height(&self, x: f64, y: f64) -> Option<f32> {
        ground_height(&self.layout, &self.heights, x, y)
    }
    fn in_bounds(&self, x: f64, y: f64) -> bool {
        self.bounds.contains(x, y)
    }
    fn in_water(&self, _: f64, _: f64) -> bool {
        false
    }
    fn in_glacier(&self, _: f64, _: f64) -> bool {
        false
    }
}
fn reference() -> Ground {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../data/tiles/maladeta");
    let index: TileIndex =
        serde_json::from_slice(&fs::read(dir.join("index.json")).unwrap()).unwrap();
    let mut layout = index.layout();
    if let Some(detail) = index.detail {
        layout.max_level = detail.min_level - 1;
    }
    let bounds = AreaBounds::for_layout(&layout, index.bounds_wgs84);
    let mut heights = HashMap::new();
    for level in 0..=layout.max_level {
        for x in 0..1 << level {
            for y in 0..1 << level {
                let file = dir.join(format!("{level}/{x}/{y}.u16"));
                let values =
                    decode_u16_le(&fs::read(file).unwrap(), index.samples.pow(2) as usize).unwrap();
                heights.insert(TileId { level, x, y }, values);
            }
        }
    }
    Ground {
        bounds,
        layout,
        heights,
    }
}

#[test]
#[ignore = "requires generated data/tiles/maladeta"]
fn reference_passport() {
    let dem = reference();
    let height = |[x, y]: Point| dem.height(x, y).map(f64::from);
    let refuges = parse_refuges(include_str!(
        "../../../pyren3d-viewer/assets/refuges.geojson"
    ))
    .unwrap();
    let places = parse_discover_places(include_str!(
        "../../../pyren3d-viewer/assets/discover-places.geojson"
    ))
    .unwrap();
    let peaks = peaks_from_geojson(include_str!("../../../../data/peaks.geojson")).unwrap();
    let a = Atlas::build(
        &dem.layout.projection,
        &dem.bounds,
        &peaks,
        &refuges,
        &places,
        height,
    );
    let mut bad = Vec::new();
    let mut neighbours = Vec::new();
    let mut counts = BTreeMap::new();
    for (i, s) in a.sites.iter().enumerate() {
        *counts.entry(s.family).or_insert(0_u32) += 1;
        for other in &a.sites[..i] {
            if distance(s.xy, other.xy) < 50. {
                neighbours.push((&s.id, &other.id));
            }
        }
        let mut valid = false;
        for k in 0..32 {
            let angle = f64::from(k) * std::f64::consts::TAU / 32.;
            let dir = [angle.sin(), angle.cos()];
            let anchor = s.target([s.xy[0] + dir[0] * 1000., s.xy[1] + dir[1] * 1000.]);
            let pt = |step: f64| [anchor[0] + dir[0] * step, anchor[1] + dir[1] * step];
            let mut book = Book::default();
            // The final 16 m must be walkable, including the edge of the
            // validation zone. Require one arrival unique to this approach.
            for d in (19..=34).rev() {
                let [x, y] = pt(f64::from(d + 1));
                let [u, v] = pt(f64::from(d));
                if check_step(&dem, x, y, u, v, angle.to_degrees() + 180.).is_err() {
                    break;
                }
                let (hits, _) = book.advance(&a, [u, v], 36 - d, height);
                if hits == [i] {
                    valid = true;
                    break;
                }
                if !hits.is_empty() {
                    break;
                }
            }
            if valid {
                break;
            }
        }
        if !valid || s.altitude.is_none() {
            bad.push((&s.id, &s.name));
        }
    }
    println!(
        "GLO-30 L{} · {counts:?} · centres distants de moins de 50 m {neighbours:?}",
        dem.layout.max_level
    );
    assert_eq!(a.sites.len(), 624);
    assert!(bad.is_empty(), "Sans approche vérifiée {bad:?}");
}

#[test]
#[ignore = "requires generated data/tiles/maladeta"]
fn venasque_turn_is_walkable_in_both_directions_on_reference_terrain() {
    let terrain = reference();
    let mut raw = vec![
        [2722.03879, 5176.61296],
        [2716.29955, 5176.61296],
        [2710.56031, 5177.72383],
    ];
    for _ in 0..2 {
        raw.reverse();
        let mut line = raw.clone();
        hospice::smooth_venasque(&mut line);
        assert_eq!(line, [raw[0], raw[2]]);
        assert_walkable(&terrain, &line);
    }
}

#[test]
#[ignore = "requires generated data/tiles/maladeta"]
fn hospice_loop_is_walkable_on_reference_terrain() {
    let terrain = reference();
    let door = *records::HOSPICE_ACCESS.last().unwrap();
    for (id, _) in hospice::LOOPS {
        assert_walkable(&terrain, &hospice::circuit(id, door).unwrap());
    }
}

fn assert_walkable(terrain: &Ground, line: &[Point]) {
    for w in line.windows(2) {
        let [a, b] = [w[0], w[1]];
        let heading = (b[0] - a[0]).atan2(b[1] - a[1]).to_degrees();
        let ticks = (distance(a, b) * 10.).ceil() as u32;
        for i in 0..=ticks {
            let at = |k: usize| a[k] + (b[k] - a[k]) * f64::from(i) / f64::from(ticks);
            check_step(terrain, a[0], a[1], at(0), at(1), heading).unwrap();
        }
    }
}
