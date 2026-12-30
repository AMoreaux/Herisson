//! A small, camera-independent sample of the illustrated scenery, shared
//! by the equipment panel, the pitch action and the server replay.
use super::site::CampGround;
use crate::{
    aventure_atlas::Atlas,
    trail_mode::snap::SnapIndex,
    vegetation::{
        photo::PhotoSample,
        place::{
            exclusion_factor, is_path_like, solids_near, ExclusionField, ExclusionKind,
            PlacementEnv, VegKind,
        },
    },
    AreaFlags, AreaKind, LocalProjection, OsmAreas, Trail,
};

type Point = [f64; 2];

// 3.6 m to the shelter, <3 m to a peg and <4 m for a granite cluster.
const WINDOW: f64 = 11.;

struct Landscape<'a> {
    areas: &'a OsmAreas,
    paths: &'a SnapIndex,
    height: &'a dyn Fn(Point) -> Option<f64>,
    field: ExclusionField,
}

impl PlacementEnv for Landscape<'_> {
    fn maladeta_canopy(&self) -> bool {
        true
    }

    fn ground(&self, x: f64, y: f64) -> Option<f32> {
        (self.height)([x, y]).map(|z| z as f32)
    }
    fn photo(&self, _: f64, _: f64) -> Option<PhotoSample> {
        None
    }
    fn areas(&self, x: f64, y: f64) -> AreaFlags {
        self.areas.flags_at(x, y)
    }
    fn exclusion(&self, x: f64, y: f64) -> f32 {
        let trail = self.paths.nearest([x, y], 6.).map_or(1., |p| {
            exclusion_factor(ExclusionKind::Trail, p.distance as f32)
        });
        self.field.factor(x, y).min(trail)
    }
}

impl<'a> CampGround<'a> {
    /// Use the original OSM coordinates on both sides, before the viewer
    /// drapes, subdivides and rounds the paths to single precision.
    pub fn path_index(projection: &LocalProjection, trails: &[Trail]) -> SnapIndex {
        let lines: Vec<Vec<Point>> = trails
            .iter()
            .map(|t| {
                t.coords
                    .iter()
                    .map(|&(lon, lat)| {
                        let (x, y) = projection.to_local(lon, lat);
                        [x, y]
                    })
                    .collect()
            })
            .collect();
        SnapIndex::new(&lines).with_grades(trails.iter().map(|t| t.difficulty))
    }

    /// Build once for all eight sectors and all carried shelters. Private
    /// tracks, photo availability, camera and user density never enter replay.
    pub fn new(
        origin: Point,
        atlas: &'a Atlas,
        areas: &'a OsmAreas,
        height: &'a dyn Fn(Point) -> Option<f64>,
        paths: &SnapIndex,
    ) -> Self {
        let lo = origin.map(|v| v - WINDOW);
        let hi = origin.map(|v| v + WINDOW);
        let mut field = ExclusionField::new(lo, hi);
        for (road, points) in &areas.roads {
            let kind = if is_path_like(road) {
                ExclusionKind::Trail
            } else {
                ExclusionKind::Road
            };
            field.add_polyline(kind, points);
        }
        for lake in areas.polygons_near(AreaKind::Water, lo, hi, 40.) {
            field.add_lake(lake);
        }
        for hut in atlas.sites.iter().filter(|s| s.hut.is_some()) {
            field.add_point(ExclusionKind::Refuge, hut.xy);
        }
        let env = Landscape {
            areas,
            paths,
            height,
            field,
        };
        static PASTURES: std::sync::LazyLock<Vec<crate::fauna::Meadow>> =
            std::sync::LazyLock::new(|| {
                crate::fauna::Meadow::for_projection(&LocalProjection::local_equirectangular(
                    0.615, 42.66,
                ))
            });
        let mut obstacles = solids_near(&env, origin, WINDOW);
        obstacles.retain(|p| !p.in_pasture(&PASTURES));
        Self {
            origin,
            atlas,
            areas,
            height,
            obstacles,
        }
    }
}

/// Horizontal footprint including pegs and cooking space. The forward axis
/// is a unit vector in local east/north metres.
#[derive(Clone, Copy, PartialEq)]
pub struct CampFootprint {
    center: Point,
    forward: Point,
    pub(super) half: Point,
}

impl CampFootprint {
    pub fn new(center: Point, forward: Point, [width, length]: [f32; 2]) -> Self {
        Self {
            center,
            forward,
            half: [f64::from(width) + 0.43, f64::from(length) + 0.65],
        }
    }

    /// Nearest point on the rotated rectangle, with room for the stove
    /// bowl beyond its centre and for small ground/mesh discrepancies.
    pub fn overlaps(&self, point: Point, radius: f64) -> bool {
        let dx = point[0] - self.center[0];
        let dy = point[1] - self.center[1];
        let [s, c] = self.forward;
        let x = ((c * dx - s * dy).abs() - self.half[0]).max(0.);
        let y = ((s * dx + c * dy).abs() - self.half[1]).max(0.);
        x * x + y * y <= (radius + 0.20).powi(2)
    }

    pub fn intersects(&self, kind: VegKind, point: Point, size: f32) -> bool {
        // Tree size is height. Use the trunk for the shared survey.
        // Rock size is diameter, including a margin for satellite shards.
        let radius = f64::from(size)
            * match kind {
                VegKind::Tree | VegKind::Snag => 0.03,
                VegKind::Block | VegKind::Clast => 0.70,
                VegKind::Neve => 1.30,
            };
        self.overlaps(point, radius)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::aventure::pack::shelter_size;
    #[test]
    fn clearance_follows_the_kit_and_bearing_and_rounds_the_corners() {
        let camp = |id, facing| CampFootprint::new([0., 0.], facing, shelter_size(id).unwrap());
        let small = camp("tarp-leger", [0., 1.]);
        let tent = camp("tente-trek", [0., 1.]);
        let branch = [1.95, 0.];
        assert!(!small.intersects(VegKind::Snag, branch, 8.));
        assert!(tent.intersects(VegKind::Snag, branch, 8.));
        let v = std::f64::consts::FRAC_1_SQRT_2;
        let diagonal = camp("tarp-leger", [v, v]);
        assert!(diagonal.overlaps([1.5, 1.5], 0.));
        assert!(!diagonal.overlaps([1.5, -1.5], 0.));
        let [w, l] = small.half;
        assert!(small.overlaps([w + 0.14, l + 0.14], 0.));
        assert!(!small.overlaps([w + 0.15, l + 0.15], 0.));
        for kind in [VegKind::Neve, VegKind::Block, VegKind::Clast] {
            assert!(small.intersects(kind, [w + 0.5, 0.], 0.6));
            assert!(!small.intersects(kind, [w + 2., 0.], 0.6));
        }
    }
}
