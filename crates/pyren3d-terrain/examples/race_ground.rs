//! Freeze the same OSM and DEM rules as app_sortie on a sparse 5 m grid.
//! Run from the repository root with the official terrain tiles.
use pyren3d_terrain::{
    physio::materiel::{ground_at, Winter},
    *,
};
use serde::Deserialize;
use std::{
    collections::{BTreeSet, HashMap},
    fs,
};

#[derive(Deserialize)]
struct Atlas {
    edges: Vec<Vec<i32>>,
}
#[derive(Deserialize)]
struct Featured {
    routes: Vec<Path>,
}
#[derive(Deserialize)]
struct Path {
    points: Vec<[f64; 3]>,
}

fn main() {
    let dir = "data/tiles/maladeta";
    let index: TileIndex =
        serde_json::from_slice(&fs::read(format!("{dir}/index.json")).unwrap()).unwrap();
    let layout = index.layout();
    let projection = layout.projection;
    let mut tiles = HashMap::new();
    for level in 0..=layout.max_level {
        for x in 0..1 << level {
            for y in 0..1 << level {
                let id = TileId { level, x, y };
                if index
                    .detail
                    .as_ref()
                    .is_none_or(|d| !d.levels.iter().any(|r| r.level == level) || d.has_tile(id))
                {
                    let bytes = fs::read(format!("{dir}/{id}.u16")).unwrap();
                    tiles.insert(
                        id,
                        decode_u16_le(&bytes, (layout.segments as usize + 1).pow(2)).unwrap(),
                    );
                }
            }
        }
    }
    let height = |x, y| ground_height(&layout, &tiles, x, y).map(f64::from);
    let areas = parse_osm_areas(include_str!(
        "../../pyren3d-viewer/assets/osm-areas.geojson"
    ))
    .unwrap()
    .project(&projection);
    let mut keys = BTreeSet::new();
    let mut cover = |points: Vec<[f64; 2]>| {
        for p in points.windows(2) {
            let [x, y] = p[0];
            let (dx, dy) = (p[1][0] - x, p[1][1] - y);
            let steps = (dx.hypot(dy) / 2.).ceil().max(1.) as usize;
            for k in 0..=steps {
                let t = k as f64 / steps as f64;
                let (i, j) = (
                    ((x + t * dx) / 5.).floor() as i16,
                    ((y + t * dy) / 5.).floor() as i16,
                );
                for a in i..=i + 1 {
                    for b in j..=j + 1 {
                        keys.insert((a, b));
                    }
                }
            }
        }
    };
    let atlas: Atlas =
        serde_json::from_slice(&fs::read("crates/pyren3d-viewer/assets/race-trails.json").unwrap())
            .unwrap();
    for e in atlas.edges {
        cover(
            e[1..]
                .chunks_exact(3)
                .map(|p| [p[0] as f64 / 10., p[1] as f64 / 10.])
                .collect(),
        );
    }
    let featured: Featured =
        serde_json::from_str(include_str!("../../pyren3d-viewer/assets/home-routes.json")).unwrap();
    for r in featured.routes {
        cover(r.points.iter().map(|p| [p[0], p[1]]).collect());
    }
    let mut data = Vec::new();
    for (i, j) in keys {
        let (x, y) = (i as f64 * 5., j as f64 * 5.);
        let flags = areas.flags_at(x, y);
        let g = ground_at(x, y, &height, flags, false);
        let surface = if flags.glacier {
            3
        } else if flags.scree {
            2
        } else if flags.bare_rock {
            1
        } else {
            0
        };
        let winter = match g.winter {
            Winter::Glacier => 2,
            Winter::Neve => 1,
            _ => 0,
        };
        let packed = (g.theta_deg * 10.).round() as u16 | surface << 10 | winter << 12;
        data.extend(i.to_le_bytes());
        data.extend(j.to_le_bytes());
        data.extend(packed.to_le_bytes());
    }
    fs::write("server/race-ground.bin", data).unwrap();
}
