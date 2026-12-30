//! Fit the displayed ground to the same cross-section as the walker.
use glam::{Vec2, Vec3, Vec3Swizzles};
use pyren3d_terrain::{
    trail_mode::{snap::SnapIndex, tread},
    OsmAreas,
};

#[derive(Default)]
pub struct Tread<'a> {
    paths: tread::Tread,
    areas: Option<&'a OsmAreas>,
}

impl<'a> Tread<'a> {
    pub fn new(index: &SnapIndex, areas: &'a OsmAreas, center: Vec2, radius: f32) -> Self {
        Self {
            paths: tread::Tread::new(index, center.as_dvec2().to_array(), radius.into()),
            areas: Some(areas),
        }
    }

    pub fn cell(&self, mid: Vec2, step: f32) -> Self {
        Self {
            paths: self.paths.cell(mid.as_dvec2().to_array(), step.into()),
            areas: self.areas,
        }
    }

    pub fn is_empty(&self) -> bool {
        self.paths.is_empty()
    }

    pub fn shape(
        &self,
        p: Vec2,
        normal: Vec3,
        relief: f32,
        delta: impl FnOnce(Vec2) -> Option<f32>,
    ) -> f32 {
        let Some(areas) = self.areas else {
            return relief;
        };
        let point = p.as_dvec2().to_array();
        let Some(section) = self.paths.section(point, areas) else {
            return relief;
        };
        let center = Vec2::from(section.project(point).map(|v| v as f32));
        // Match the triangle at the centre, even across a diagonal.
        // Only use the lighting normal when the centre is outside the patch.
        let bed = delta(center).unwrap_or_else(|| {
            if normal.y > 0. {
                normal.xz().dot(p - center) / normal.y
            } else {
                0.
            }
        });
        bed + relief * (1. - section.weight as f32)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lidar::{refine, Detail};
    use pyren3d_terrain::{
        AreaKind, AreaPolygon, LocalProjection, OsmAreasExtract, TerrainMesh, TerrainVertex,
    };

    fn graded(ways: &[Vec<[f64; 2]>]) -> SnapIndex {
        SnapIndex::new(ways).with_grades(vec![pyren3d_terrain::Difficulty::T4; ways.len()])
    }

    fn crossing() -> SnapIndex {
        graded(&[vec![[0., -10.], [0., 10.]]])
    }

    fn slope() -> Vec3 {
        Vec3::new(-0.75, 1., -0.3).normalize()
    }

    #[test]
    fn traversing_a_slope_cuts_a_bench_with_and_without_survey_data() {
        let areas = OsmAreas::default();
        let paths = Tread::new(&crossing(), &areas, Vec2::ZERO, 10.);
        let survey = |_: Vec2, _: f32, _: f32| 0.06_f32;
        for detail in [Detail::Standard, Detail::Ultra, Detail::Cinema] {
            for data in [None, Some(&survey as &dyn Fn(Vec2, f32, f32) -> f32)] {
                let base = |x: f32, z: f32| 2290. + 0.75 * x + 0.3 * z;
                let mut mesh = TerrainMesh {
                    vertices: [[-2., 2.], [2., 2.], [-2., -2.], [2., -2.]]
                        .map(|[x, z]| TerrainVertex {
                            position: [x, base(x, z), z],
                            normal: slope().to_array(),
                        })
                        .to_vec(),
                    indices: vec![0, 1, 3, 0, 3, 2, 0, 2, 1],
                    surface_count: 6,
                };
                let dem = mesh.vertices.clone();
                let surface = refine(
                    &mut mesh,
                    1,
                    Vec2::ZERO,
                    detail.budget(false, false),
                    &paths,
                    data,
                )
                .unwrap();
                let ground = |x, z| surface.sample(Vec2::new(x, z)).unwrap().0;
                assert!(ground(0.25, 0.) < base(0.25, 0.) - 0.10);
                assert!(ground(-0.25, 0.) > base(-0.25, 0.) + 0.10);
                let across = (ground(0.25, 0.) - ground(-0.25, 0.)) / 0.5;
                let climb = (ground(0., 1.) - ground(0., -1.)) / 2.;
                assert!(across.abs() < 0.002, "{across}");
                assert!((climb - 0.30).abs() < 0.02, "{climb}");
                assert_eq!(dem, &mesh.vertices[..4]);
                assert_eq!(&mesh.indices[mesh.surface_count as usize..], &[0, 2, 1]);
                for v in &mesh.vertices[4..] {
                    let [x, y, z] = v.position;
                    if x.abs() == 2. || z.abs() == 2. {
                        assert!((y - base(x, z)).abs() < 0.001);
                    } else {
                        assert!((y - ground(x, z)).abs() < 0.001);
                    }
                    assert!(Vec3::from(v.normal).is_normalized());
                }
            }
        }
    }

    #[test]
    fn the_tread_fades_into_undisturbed_rock_and_stays_fixed_when_the_camera_moves() {
        let areas = OsmAreas::default();
        let a = Tread::new(&crossing(), &areas, Vec2::ZERO, 18.);
        let b = Tread::new(&crossing(), &areas, Vec2::splat(4.), 34.);
        assert!(a.cell(Vec2::splat(8.), 4.).is_empty());
        for iz in -40..=40 {
            for ix in -12..=12 {
                let p = Vec2::new(ix as f32 * 0.1, iz as f32 * 0.1);
                let h = a.shape(p, slope(), 0.10, |_| None);
                assert_eq!(h, b.shape(p, slope(), 0.10, |_| None));
                assert!(h.abs() < 0.72);
                if p.x.abs() > 1.18 {
                    assert_eq!(h, 0.10);
                }
            }
        }
    }

    #[test]
    fn a_bend_keeps_its_shape_when_the_nearest_segment_changes() {
        let areas = OsmAreas::default();
        let ways = graded(&[vec![[-5., 0.], [0., 0.], [0., 5.]]]);
        let bed = |eye| {
            Tread::new(&ways, &areas, eye, 18.)
                .cell(Vec2::ZERO, 4.)
                .shape(Vec2::new(0.3, -0.3), slope(), 0., |_| None)
        };
        assert_eq!(bed(Vec2::new(-3., 0.)), bed(Vec2::new(0., 3.)));
    }

    fn plane(paths: &Tread, grade: Vec2, detail: Detail) -> crate::lidar::Surface {
        // The normals used for lighting may strongly underestimate the slope
        // of a triangle between two survey posts.
        let mut mesh = TerrainMesh {
            vertices: [[-4., 4.], [4., 4.], [-4., -4.], [4., -4.]]
                .map(|[x, z]| TerrainVertex {
                    position: [x, 2290. + grade.dot(Vec2::new(x, z)), z],
                    normal: (-0.55 * Vec3::new(grade.x, 0., grade.y) + Vec3::Y)
                        .normalize()
                        .to_array(),
                })
                .to_vec(),
            indices: vec![0, 1, 3, 0, 3, 2],
            surface_count: 6,
        };
        refine(
            &mut mesh,
            1,
            Vec2::ZERO,
            detail.budget(false, false),
            paths,
            None,
        )
        .unwrap()
    }

    #[test]
    fn both_directions_keep_a_level_cross_section_at_any_bearing() {
        let areas = OsmAreas::default();
        for detail in [Detail::Standard, Detail::Cinema] {
            for i in 0..16 {
                let along = Vec2::from_angle(i as f32 * std::f32::consts::TAU / 16.);
                let across = along.perp();
                let origin = 0.13 * across;
                let ways = graded(&[vec![
                    (origin - 6. * along).as_dvec2().to_array(),
                    (origin + 6. * along).as_dvec2().to_array(),
                ]]);
                let paths = Tread::new(&ways, &areas, Vec2::ZERO, 10.);
                let ground = plane(&paths, 1.15 * across + 0.30 * along, detail);
                let h = |x: f32, z: f32| ground.sample(origin + across * x + along * z).unwrap().0;
                for z in [-1., -0.5, 0., 0.5, 1.] {
                    let tilt = (h(0.23, z) - h(-0.23, z)) / 0.46;
                    assert!(
                        tilt.abs() < 0.003,
                        "bearing {i}, station {z}, crossfall {tilt}"
                    );
                }
                assert!(((h(0., 1.) - h(0., -1.)) / 2. - 0.3).abs() < 0.025);
            }
        }
    }

    #[test]
    fn a_straight_segment_split_or_a_nearby_branch_does_not_make_a_landing() {
        let areas = OsmAreas::default();
        let ways = graded(&[
            vec![[-3., 0.], [0., 0.]],
            vec![[3., 0.], [0., 0.]],
            vec![[-3., 1.], [3., 1.]],
            vec![[0., -3.], [0., -0.4]],
        ]);
        let paths = Tread::new(&ways, &areas, Vec2::ZERO, 10.).cell(Vec2::ZERO, 8.);
        // Even within a metre of a second branch, the bed follows its own axis.
        for x in [-0.2, 0., 0.2] {
            let at = Vec2::new(x, 0.2);
            let projected = paths.shape(at, slope(), 0., |_| None);
            assert!((projected + 0.06).abs() < 0.0001);
        }
    }

    #[test]
    fn turning_at_a_corner_or_a_junction_has_level_footing_in_all_directions() {
        let areas = OsmAreas::default();
        for ways in [
            vec![vec![[-3., 0.], [0., 0.], [0., 3.]]],
            vec![vec![[-3., 0.], [0., 0.], [-3., 0.6]]],
            vec![vec![[-3., 0.], [3., 0.]], vec![[0., -3.], [0., 3.]]],
        ] {
            let paths = Tread::new(&graded(&ways), &areas, Vec2::ZERO, 10.);
            let ground = plane(&paths, Vec2::new(0.75, 0.42), Detail::Standard);
            for i in 0..16 {
                let delta = 0.22 * Vec2::from_angle(i as f32 * std::f32::consts::TAU / 16.);
                let tilt =
                    (ground.sample(delta).unwrap().0 - ground.sample(-delta).unwrap().0) / 0.44;
                assert!(tilt.abs() < 0.10, "bearing {i}, crossfall {tilt}");
            }
        }
    }

    #[test]
    fn only_rated_trails_through_t4_cut_the_hillside() {
        use pyren3d_terrain::Difficulty::*;
        let areas = OsmAreas::default();
        for grade in [T1, T2, T3, T4, T5, T6, Unrated] {
            let index = crossing().with_grades([grade]);
            let paths = Tread::new(&index, &areas, Vec2::ZERO, 10.);
            for x in [-0.45, 0., 0.45] {
                let p = Vec2::new(x, 0.);
                let relief = x * 0.17;
                let offset = paths.shape(p, slope(), relief, |center| Some(2. * (center.x - x)));
                if matches!(grade, T1 | T2 | T3 | T4) {
                    assert!((offset + 2. * x).abs() < 0.0001);
                } else {
                    assert!(paths.is_empty());
                    assert_eq!(offset, relief);
                }
            }
        }
    }

    #[test]
    fn leave_water_and_ice_unchanged() {
        for kind in [AreaKind::Water, AreaKind::Glacier] {
            let areas = OsmAreasExtract {
                polygons: vec![AreaPolygon {
                    kind,
                    name: None,
                    flowing: false,
                    osm_id: 1,
                    rings: vec![vec![
                        (-0.001, -0.001),
                        (0.001, -0.001),
                        (0.001, 0.001),
                        (-0.001, 0.001),
                    ]],
                }],
                ..Default::default()
            }
            .project(&LocalProjection::local_equirectangular(0., 0.));
            let paths = Tread::new(&crossing(), &areas, Vec2::ZERO, 18.);
            assert_eq!(
                paths.shape(Vec2::new(0.3, 0.), slope(), 0.12, |_| None),
                0.12
            );
        }
    }
}
