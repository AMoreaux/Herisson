//! Same reference elevation and atlas as the passport. Landscape data never
//! comes from a user's uploaded route or the browser's visible LOD.
use super::*;
use pyren3d_terrain::discover::parse_discover_places;
use pyren3d_terrain::{
    physio::{materiel::ground_at, points_eau::parse_water_points},
    *,
};
use std::{collections::HashMap, fs, path::Path};

const TRAILS: &str = include_str!("../../../../pyren3d-viewer/assets/trails.geojson");

pub struct World {
    pub simulation: Simulation,
    layout: QuadtreeLayout,
    dem: HashMap<TileId, Vec<u16>>,
    areas: OsmAreas,
    paths: trail_mode::snap::SnapIndex,
    bounds: AreaBounds,
    channels: OsmAreas,
    waterways: waterways::Waterways,
    springs: Vec<Point>,
    sources: Vec<physio::points_eau::WaterPoint>,
    pub atlas: Atlas,
    pub parking: Point,
}

impl World {
    pub fn load(dir: &Path) -> Result<Self, String> {
        let read = |s: &str| fs::read(dir.join(s)).map_err(|e| e.to_string());
        let index: TileIndex =
            serde_json::from_slice(&read("index.json")?).map_err(|e| e.to_string())?;
        let mut layout = index.layout();
        layout.max_level = aventure::REFERENCE_LEVEL;
        let bounds = AreaBounds::for_layout(&layout, index.bounds_wgs84);
        // The permanent elevation model includes the fine terrain of the massif.
        // Changes to streamed display tiles must not expire a walk.
        let mut crc = flate2::Crc::new();
        crc.update(
            &serde_json::to_vec(&(
                index.bounds_wgs84,
                index.projection,
                index.origin_x_m,
                index.origin_y_m,
                index.root_size_m,
                index.segments,
                index.samples,
            ))
            .map_err(|e| e.to_string())?,
        );
        let mut dem = HashMap::new();
        for level in 0..=layout.max_level {
            for x in 0..1 << level {
                for y in 0..1 << level {
                    let k = TileId { level, x, y };
                    let raw = read(&format!("{k}.u16"))?;
                    crc.update(&raw);
                    dem.insert(
                        k,
                        decode_u16_le(&raw, index.samples.pow(2) as usize)
                            .map_err(|e| e.to_string())?,
                    );
                }
            }
        }
        let projection = &layout.projection;
        let local = |lon, lat| {
            let (x, y) = projection.to_local(lon, lat);
            [x, y]
        };
        let parking = records::parking_position(projection);
        let mut asset = |data: &'static str| {
            crc.update(&(data.len() as u64).to_le_bytes());
            crc.update(data.as_bytes());
            data
        };
        let sources = parse_water_points(asset(include_str!(
            "../../../../pyren3d-viewer/assets/water-points.geojson"
        )))?;
        let springs = sources.iter().map(|p| local(p.lon, p.lat)).collect();
        let trails = parse_trails(asset(TRAILS))?;
        let paths = aventure::pack::CampGround::path_index(projection, &trails);
        let mut extract = parse_osm_areas(asset(include_str!(
            "../../../../pyren3d-viewer/assets/osm-areas.geojson"
        )))?;
        let areas = extract.project_for_walk(projection);
        extract.roads.clear();
        extract
            .polygons
            .retain(|p| p.kind == AreaKind::Water && p.flowing);
        let channels = extract.project(projection);
        let waterways = serde_json::from_str::<waterways::Extract>(include_str!(
            "../../../../pyren3d-viewer/assets/waterways.json"
        ))
        .map_err(|e| e.to_string())?
        .project(projection);
        let atlas = Atlas::build(
            projection,
            &bounds,
            &peaks_from_geojson(asset(include_str!("../../../../../data/peaks.geojson")))?,
            &parse_refuges(asset(include_str!(
                "../../../../pyren3d-viewer/assets/refuges.geojson"
            )))?,
            &parse_discover_places(asset(include_str!(
                "../../../../pyren3d-viewer/assets/discover-places.geojson"
            )))?,
            |[x, y]| aventure::reference_height(&layout, &dem, x, y),
        );
        asset(include_str!(
            "../../../../pyren3d-viewer/assets/crossings.json"
        ));
        crc.update(aventure::RIDGE_DATA);
        Ok(Self {
            simulation: Simulation::current(crc.sum()),
            dem,
            layout,
            bounds,
            channels,
            waterways,
            springs,
            sources,
            parking,
            atlas,
            areas,
            paths,
        })
    }
    pub fn height(&self, [x, y]: Point) -> Option<f64> {
        self.bounds
            .contains(x, y)
            .then(|| aventure::reference_height(&self.layout, &self.dem, x, y))?
    }
    // Regression tests compare the old level-4 surface to the permanent grid.
    #[cfg(test)]
    pub(super) fn previous_height(&self, [x, y]: Point) -> Option<f64> {
        ground_height(&self.layout, &self.dem, x, y).map(f64::from)
    }
    pub fn camp_ground<'a>(
        &'a self,
        origin: Point,
        height: &'a dyn Fn(Point) -> Option<f64>,
    ) -> aventure::pack::CampGround<'a> {
        aventure::pack::CampGround::new(origin, &self.atlas, &self.areas, height, &self.paths)
    }
    pub fn difficulty(&self, p: Point) -> Option<Difficulty> {
        self.paths
            .nearest(p, 3.)
            .and_then(|c| self.paths.difficulty(c.way))
    }
    pub(super) fn walking_paths(&self) -> trail_mode::tread::WalkingPaths<'_> {
        trail_mode::tread::WalkingPaths::new(Some(&self.paths), Some(&self.areas))
    }
    pub fn walking_height(&self, p: Point) -> Option<f64> {
        self.height(self.walking_paths().project(p))
    }
    pub fn z(&self, p: Point) -> Result<f64, String> {
        self.walking_height(p)
            .ok_or_else(|| "Hors du terrain de référence.".into())
    }
    pub fn river(&self, p: Point) -> bool {
        self.areas.can_collect_water(p[0], p[1])
            && self
                .waterways
                .refill_distance(
                    glam::Vec2::new(p[0] as f32, p[1] as f32),
                    physio::params::Params::v1().hydratation.remplir_m as f32,
                    &self.channels,
                    |q| {
                        aventure::reference_height(&self.layout, &self.dem, q.x as f64, q.y as f64)
                            .map(|h| h as f32)
                    },
                )
                .is_some()
    }
    pub fn water(&self, p: Point) -> Option<&physio::points_eau::WaterPoint> {
        physio::points_eau::adventure_source(
            &self.springs,
            &self.sources,
            p,
            !self.areas.can_collect_water(p[0], p[1]),
        )
    }
    #[cfg(test)]
    pub(super) fn gps_network(&self) -> (discover::Graph, &AreaBounds) {
        let graph = discover::Graph::from_trails(
            &parse_trails(TRAILS).unwrap(),
            &self.layout.projection,
            |x, y| aventure::reference_height(&self.layout, &self.dem, x, y),
            |x, y| discover::graph::trail_surface(self.flags(x, y)),
            physio::params::Params::v1(),
        );
        (graph, &self.bounds)
    }

    pub(super) fn flags(&self, x: f64, y: f64) -> AreaFlags {
        self.areas.footing(x, y)
    }

    pub fn at(&self, [x, y]: Point, scene_s: f64) -> (Ground, Surface, bool) {
        if self.areas.crossings.contains(x, y) {
            return (Ground::default(), Surface::Normal, false);
        }
        let flags = self.areas.flags_at(x, y);
        let surface = if flags.water {
            Surface::Water
        } else if flags.glacier {
            Surface::Glacier
        } else if flags.scree {
            Surface::Scree
        } else if flags.bare_rock {
            Surface::Rock
        } else {
            Surface::Normal
        };
        let ground = ground_at(x, y, &|a, b| self.height([a, b]), flags, false);
        (
            aventure::seasonal_ground(ground, [x, y], scene_s),
            surface,
            flags.water,
        )
    }
}

impl pyren3d_terrain::trail_mode::speed::Terrain for World {
    fn height(&self, x: f64, y: f64) -> Option<f32> {
        let [x, y] = self.walking_paths().project([x, y]);
        aventure::reference_height(&self.layout, &self.dem, x, y).map(|h| h as f32)
    }
    fn trail_bed(&self, x: f64, y: f64) -> Option<trail_mode::tread::Bed> {
        self.walking_paths().bed(x, y)
    }
    fn probe_height_and_level(&self, x: f64, y: f64) -> Option<(f32, u32)> {
        aventure::reference_height(&self.layout, &self.dem, x, y).map(|h| (h as f32, 0))
    }
    fn in_bounds(&self, x: f64, y: f64) -> bool {
        self.bounds.contains(x, y)
    }
    fn in_water(&self, x: f64, y: f64) -> bool {
        self.areas.swimming_at(x, y)
    }
    fn on_deck(&self, x: f64, y: f64) -> bool {
        self.areas.crossings.contains(x, y)
    }
    fn in_glacier(&self, x: f64, y: f64) -> bool {
        self.areas.footing(x, y).glacier
    }
}

#[test]
#[ignore = "requires generated data/tiles/maladeta"]
fn verified_crossings_have_dry_footing_on_the_reference_terrain() {
    use pyren3d_terrain::trail_mode::speed::{check_step, Terrain};

    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../data/tiles/maladeta");
    let world = World::load(&dir).unwrap();
    let mut above_water = 0;
    for way in &world.areas.crossings.items {
        for pair in way.path.windows(2) {
            let from = pair[0].as_dvec2();
            let delta = pair[1].as_dvec2() - from;
            let heading = delta.x.atan2(delta.y).to_degrees();
            let [x, y] = (from + delta * 0.5).to_array();
            check_step(&world, from.x, from.y, x, y, heading).unwrap();
            let (_, surface, swimming) = world.at([x, y], 0.);
            assert!(
                matches!(surface, Surface::Normal) && !swimming,
                "{}",
                way.id
            );
            assert!(!world.in_water(x, y) && !world.river([x, y]));
            assert!(world.water([x, y]).is_none());
            above_water += usize::from(world.areas.in_water(x, y));
        }
    }
    assert!(above_water > 0);
}
