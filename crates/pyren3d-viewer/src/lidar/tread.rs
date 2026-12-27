//! Worn cross-sections on mapped paths. All distances are horizontal metres.
//! Neither snapping nor the player's GPS itinerary defines the terrain.
use glam::{Vec2, Vec3, Vec3Swizzles};
use pyren3d_terrain::{trail_mode::snap::SnapIndex, vegetation::smoothstep, OsmAreas};

#[derive(Clone, Copy)]
struct Segment {
    start: Vec2,
    axis: Vec2,
    length: f32,
}

impl Segment {
    fn offset(self, p: Vec2) -> Vec2 {
        let v = p - self.start;
        v - self.axis * v.dot(self.axis).clamp(0., self.length)
    }

    // A small turning area belongs only to two runs that actually meet.
    // Nearby parallel branches of a switchback must stay independent.
    fn turn(self, other: Self) -> Option<Vec2> {
        // Use the directions pointing away from the node to distinguish a
        // tight hairpin from a nearly straight continuation in either order.
        let ends = |s: Self| [(s.start, s.axis), (s.start + s.axis * s.length, -s.axis)];
        for (a, out) in ends(self) {
            for (b, next) in ends(other) {
                if a.distance_squared(b) < 0.002_f32.powi(2) {
                    return (out.dot(next) > -0.86).then_some(a);
                }
            }
        }
        let det = self.axis.perp_dot(other.axis);
        if det.abs() < 0.5 {
            return None;
        }
        let v = other.start - self.start;
        let a = v.perp_dot(other.axis) / det;
        let b = v.perp_dot(self.axis) / det;
        // Allow millimetre rounding of survey coordinates at shared endpoints.
        if !(-0.002..=self.length + 0.002).contains(&a)
            || !(-0.002..=other.length + 0.002).contains(&b)
        {
            return None;
        }
        Some(self.start + a * self.axis)
    }
}

#[derive(Default)]
pub struct Tread<'a> {
    segments: Vec<Segment>,
    turns: Vec<Vec2>,
    areas: Option<&'a OsmAreas>,
}

impl<'a> Tread<'a> {
    // One spatial query per mesh. Never allocate or search the whole network per vertex.
    pub fn new(index: &SnapIndex, areas: &'a OsmAreas, center: Vec2, radius: f32) -> Self {
        let mut hits = index.near(center.as_dvec2().to_array(), f64::from(radius + 2.));
        // SnapIndex normally sorts by distance to the camera.
        hits.sort_unstable_by_key(|hit| hit.segment);
        let segments = hits
            .into_iter()
            .map(|hit| {
                let s = index.segment(hit.segment);
                let start = Vec2::from(s.a.map(|d| d as f32));
                let ab = Vec2::from(s.b.map(|d| d as f32)) - start;
                Segment {
                    start,
                    axis: ab.normalize_or_zero(),
                    length: ab.length(),
                }
            })
            .collect();
        Self {
            segments,
            areas: Some(areas),
            turns: Vec::new(),
        }
    }

    pub fn cell(&self, mid: Vec2, step: f32) -> Self {
        // Circumradius of the cell plus the full transition into the bank.
        let reach = step * std::f32::consts::FRAC_1_SQRT_2 + 1.2;
        let segments: Vec<_> = self
            .segments
            .iter()
            .copied()
            .filter(|s| s.offset(mid).length_squared() < reach * reach)
            .collect();
        let mut turns = Vec::new();
        for (i, segment) in segments.iter().enumerate() {
            for other in &segments[..i] {
                if let Some(point) = segment.turn(*other) {
                    turns.push(point);
                }
            }
        }
        Self {
            segments,
            turns,
            areas: self.areas,
        }
    }

    pub fn is_empty(&self) -> bool {
        self.segments.is_empty()
    }

    pub fn shape(
        &self,
        p: Vec2,
        normal: Vec3,
        relief: f32,
        delta: impl FnOnce(Vec2) -> Option<f32>,
    ) -> f32 {
        if self.is_empty() || normal.y < 0.30 {
            return relief;
        }
        let nearest = self
            .segments
            .iter()
            .map(|s| s.offset(p).length_squared())
            .fold(1.2_f32.powi(2), f32::min);
        if nearest >= 1.2_f32.powi(2) {
            return relief;
        }
        let d = nearest.sqrt();
        // Coherent wear at two scales, fixed to the hillside across tile reloads.
        let bend = (p.x * 0.83 + p.y * 0.59).sin();
        let gravel = (p.y * 2.52 - p.x * 1.69 + bend).sin();
        let half = 0.54 + 0.045 * bend + 0.025 * gravel;
        let weight = 1. - smoothstep(half, half + 0.57, d);
        if weight == 0. || crate::buildings::parking::clearing(p.x, p.y) {
            return relief;
        }
        if let Some(areas) = self.areas {
            let flags = areas.flags_at(p.x.into(), p.y.into());
            if flags.water || flags.glacier {
                return relief;
            }
        }

        // Blend the transverse directions at bends and junctions. Projecting
        // along either path past its end would flatten the climb itself.
        let mut across = Vec2::ZERO;
        let mut sum = 0.;
        for s in &self.segments {
            let v = s.offset(p);
            let w = 1. - smoothstep(nearest, nearest + 0.06, v.length_squared());
            across += w * (v - s.axis * v.dot(s.axis));
            sum += w;
        }
        across /= sum;

        // At a bend or junction both feet need a common height while turning.
        // Ease back into the grade of each branch beyond the stance.
        let mut pivot = Vec2::ZERO;
        let mut total = 0.;
        let mut strength = 0_f32;
        for &point in &self.turns {
            let v = p - point;
            let w = 1. - smoothstep(0.39, 1.10, v.length());
            pivot += v * w;
            total += w;
            strength = strength.max(w);
        }
        if total > 0. {
            across = across.lerp(pivot / total, strength);
        }

        // Match the actual triangle at the centre, even across a diagonal.
        // Smoothed lighting normals only approximate the grade at a tile edge.
        let crossfall = delta(p - across).unwrap_or_else(|| normal.xz().dot(across) / normal.y);
        let wear = 0.045 + 0.008 * bend + 0.003 * gravel;
        let bed = (0.97 * crossfall - wear + 0.10 * relief).clamp(-0.72, 0.65);
        relief + (bed - relief) * weight
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lidar::{refine, Detail};
    use pyren3d_terrain::{
        AreaKind, AreaPolygon, LocalProjection, OsmAreasExtract, TerrainMesh, TerrainVertex,
    };

    fn crossing() -> SnapIndex {
        SnapIndex::new(&[vec![[0., -10.], [0., 10.]]])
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
                assert!((0.0..0.15).contains(&across), "{across}");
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
                assert!((-0.72..=0.65).contains(&h));
                if p.x.abs() > 1.18 {
                    assert_eq!(h, 0.10);
                }
            }
        }
    }

    #[test]
    fn a_bend_keeps_its_shape_when_the_nearest_segment_changes() {
        let areas = OsmAreas::default();
        let ways = SnapIndex::new(&[vec![[-5., 0.], [0., 0.], [0., 5.]]]);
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
    fn both_directions_keep_a_small_crossfall_at_any_bearing() {
        let areas = OsmAreas::default();
        for detail in [Detail::Standard, Detail::Cinema] {
            for i in 0..16 {
                let along = Vec2::from_angle(i as f32 * std::f32::consts::TAU / 16.);
                let across = along.perp();
                let origin = 0.13 * across;
                let ways = SnapIndex::new(&[vec![
                    (origin - 6. * along).as_dvec2().to_array(),
                    (origin + 6. * along).as_dvec2().to_array(),
                ]]);
                let paths = Tread::new(&ways, &areas, Vec2::ZERO, 10.);
                let ground = plane(&paths, 1.15 * across + 0.30 * along, detail);
                let h = |x: f32, z: f32| ground.sample(origin + across * x + along * z).unwrap().0;
                for z in [-1., -0.5, 0., 0.5, 1.] {
                    let tilt = (h(0.23, z) - h(-0.23, z)) / 0.46;
                    assert!(
                        tilt.abs() < 0.10,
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
        let ways = SnapIndex::new(&[
            vec![[-3., 0.], [0., 0.]],
            vec![[3., 0.], [0., 0.]],
            vec![[-3., 1.], [3., 1.]],
            vec![[0., -3.], [0., -0.4]],
        ]);
        let paths = Tread::new(&ways, &areas, Vec2::ZERO, 10.).cell(Vec2::ZERO, 8.);
        assert!(paths.turns.is_empty());
    }

    #[test]
    fn turning_at_a_corner_or_a_junction_has_level_footing_in_all_directions() {
        let areas = OsmAreas::default();
        for ways in [
            vec![vec![[-3., 0.], [0., 0.], [0., 3.]]],
            vec![vec![[-3., 0.], [0., 0.], [-3., 0.6]]],
            vec![vec![[-3., 0.], [3., 0.]], vec![[0., -3.], [0., 3.]]],
        ] {
            let paths = Tread::new(&SnapIndex::new(&ways), &areas, Vec2::ZERO, 10.);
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
