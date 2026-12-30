//! Check the same stamp zones and routes on the former regional DEM and
//! the permanent Adventure surface with no streamed detail tiles.
use super::*;
use crate::{
    decode_u16_le,
    discover::parse_discover_places,
    ground_height, parse_refuges, peaks_from_geojson,
    trail_mode::{
        gps::plan_access,
        speed::{check_step, Blocked, Terrain},
    },
    QuadtreeLayout, TileId, TileIndex,
};
use std::{collections::HashMap, fs, path::Path};

struct Ground {
    adventure: bool,
    bounds: AreaBounds,
    layout: QuadtreeLayout,
    heights: HashMap<TileId, Vec<u16>>,
}
impl Terrain for Ground {
    fn height(&self, x: f64, y: f64) -> Option<f32> {
        if self.adventure {
            crate::aventure::reference_height(&self.layout, &self.heights, x, y)
                .map(|height| height as f32)
        } else {
            ground_height(&self.layout, &self.heights, x, y)
        }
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
fn compare_surfaces(check: impl Fn(&Ground)) {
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
    let mut dem = Ground {
        adventure: false,
        bounds,
        layout,
        heights,
    };
    check(&dem);
    dem.adventure = true;
    check(&dem);
}

#[test]
#[ignore = "requires generated data/tiles/maladeta"]
fn reference_passport() {
    compare_surfaces(assert_passport);
}

fn assert_passport(dem: &Ground) {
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
    let mut switchbacks = Vec::new();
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
                if check_step(dem, x, y, u, v, angle.to_degrees() + 180.).is_err() {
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
        if !valid && dem.adventure && gps_arrival(dem, &a, i) {
            switchbacks.push(&s.name);
            valid = true;
        }
        if !valid || s.altitude.is_none() {
            bad.push((&s.id, &s.name));
        }
    }
    println!(
        "{} · {counts:?} · accès en lacets {switchbacks:?} · centres distants de moins de 50 m {neighbours:?}",
        if dem.adventure {
            "Aventure L6"
        } else {
            "GLO-30 L4"
        }
    );
    assert_eq!(a.sites.len(), 624);
    assert!(bad.is_empty(), "Sans approche vérifiée {bad:?}");
    if dem.adventure {
        assert_eq!(switchbacks, ["Aiguille Morin"]);
    }
}

// If no radial approach works, start at the same distance and walk the
// planned switchbacks all the way to the target, including beyond the stamp.
fn gps_arrival(dem: &Ground, atlas: &Atlas, site: usize) -> bool {
    let s = &atlas.sites[site];
    (0..32).any(|k| {
        let angle = f64::from(k) * std::f64::consts::TAU / 32.;
        let from = |[x, y]: Point, d: f64| [x + d * angle.sin(), y + d * angle.cos()];
        let end = s.target(from(s.xy, 1000.));
        let mut line = vec![from(end, 35.), end];
        plan_access(dem, &mut line, |_| true);
        let mut book = Book::default();
        let mut hits = Vec::new();
        let mut tick = 0;
        let walk = walk_line(dem, &line, |p| {
            tick += 1;
            let height = |[x, y]: Point| dem.height(x, y).map(f64::from);
            hits.extend(book.advance(atlas, p, tick, height).0);
        });
        walk.is_ok() && hits == [site]
    })
}

#[test]
#[ignore = "requires generated data/tiles/maladeta"]
fn venasque_turn_is_walkable_in_both_directions_on_reference_terrain() {
    compare_surfaces(|terrain| {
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
            walk_line(terrain, &line, |_| {}).unwrap();
        }
    });
}

#[test]
#[ignore = "requires generated data/tiles/maladeta"]
fn hospice_loop_is_walkable_on_reference_terrain() {
    compare_surfaces(|terrain| {
        let door = *records::HOSPICE_ACCESS.last().unwrap();
        for (id, _) in hospice::LOOPS {
            walk_line(terrain, &hospice::circuit(id, door).unwrap(), |_| {}).unwrap();
        }
    });
}

fn walk_line(
    terrain: &Ground,
    line: &[Point],
    mut step: impl FnMut(Point),
) -> Result<(), (Blocked, Point)> {
    for w in line.windows(2) {
        let [a, b] = [w[0], w[1]];
        let heading = (b[0] - a[0]).atan2(b[1] - a[1]).to_degrees();
        let ticks = (distance(a, b) * 10.).ceil() as u32;
        for i in 0..=ticks {
            let at = |k: usize| a[k] + (b[k] - a[k]) * f64::from(i) / f64::from(ticks);
            let p = [at(0), at(1)];
            check_step(terrain, a[0], a[1], p[0], p[1], heading).map_err(|block| (block, p))?;
            if i > 0 {
                step(p);
            }
        }
    }
    Ok(())
}
