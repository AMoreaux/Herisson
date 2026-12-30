//! The cross-section of a mapped hiking path, in horizontal metres.
//! Use the original OSM lines for both walking and the local mesh.
use super::snap::{SnapIndex, SnapSegment};
use crate::{Difficulty, OsmAreas};
use glam::DVec2;

// A pair of boots and a pole fit on each side of the centre line.
// The bank rejoins the unmodified hillside over the next 55 cm.
const HALF_WIDTH: f64 = 0.60;
const EDGE: f64 = 1.15;
// Include the second branch of a turn even at the outside bank.
const REACH: f64 = 1.6;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Bed {
    pub center: [f64; 2],
    /// Unit tangent in either direction, or zero on a turning platform.
    pub axis: [f64; 2],
}

impl Bed {
    /// Follow the grade along the path without sampling either bank.
    pub fn probe(self, dir_deg: f64, distance: f64) -> [[f64; 2]; 2] {
        let center = DVec2::from(self.center);
        let axis = DVec2::from(self.axis);
        let (s, c) = dir_deg.to_radians().sin_cos();
        let delta = axis * axis.dot(DVec2::new(s, c)) * distance;
        [(center + delta).to_array(), (center - delta).to_array()]
    }
}

#[derive(Clone, Copy)]
struct Segment {
    start: DVec2,
    axis: DVec2,
    length: f64,
    level: bool,
}

impl Segment {
    fn new(index: &SnapIndex, s: SnapSegment) -> Self {
        let start = DVec2::from(s.a);
        let ab = DVec2::from(s.b) - start;
        Self {
            start,
            axis: ab.normalize_or_zero(),
            length: ab.length(),
            level: matches!(
                index.difficulty(s.way),
                Some(Difficulty::T1 | Difficulty::T2 | Difficulty::T3 | Difficulty::T4)
            ),
        }
    }

    fn offset(self, p: DVec2) -> DVec2 {
        let v = p - self.start;
        v - self.axis * v.dot(self.axis).clamp(0., self.length)
    }

    // A small turning area belongs only to two runs that actually meet.
    // Nearby parallel branches of a switchback must stay independent.
    fn turn(self, other: Self) -> Option<DVec2> {
        // Use the directions pointing away from the node to distinguish a
        // tight hairpin from a nearly straight continuation in either order.
        let ends = |s: Self| [(s.start, s.axis), (s.start + s.axis * s.length, -s.axis)];
        for (a, out) in ends(self) {
            for (b, next) in ends(other) {
                if a.distance_squared(b) < 0.002_f64.powi(2) {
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

fn fade(start: f64, end: f64, value: f64) -> f64 {
    let t = ((value - start) / (end - start)).clamp(0., 1.);
    1. - t * t * (3. - 2. * t)
}

/// Geometry for repeated samples on a patch of the terrain. Do not query
/// the spatial index or allocate for every mesh vertex.
#[derive(Default)]
pub struct Tread {
    segments: Vec<Segment>,
    turns: Vec<(usize, usize, DVec2)>,
}

impl Tread {
    pub fn new(index: &SnapIndex, center: [f64; 2], radius: f64) -> Self {
        let mut hits = index.near(center, radius + REACH);
        hits.sort_unstable_by_key(|hit| hit.segment);
        let segments = hits
            .into_iter()
            .map(|hit| Segment::new(index, index.segment(hit.segment)))
            .collect();
        Self {
            segments,
            turns: Vec::new(),
        }
    }

    pub fn cell(&self, mid: [f64; 2], step: f64) -> Self {
        let reach = step * std::f64::consts::FRAC_1_SQRT_2 + REACH;
        let segments = self
            .segments
            .iter()
            .copied()
            .filter(|s| s.offset(mid.into()).length_squared() < reach * reach)
            .collect();
        Self::local(segments)
    }

    fn local(segments: Vec<Segment>) -> Self {
        let mut turns = Vec::new();
        for (i, segment) in segments.iter().enumerate().filter(|(_, s)| s.level) {
            for (j, other) in segments[..i].iter().enumerate().filter(|(_, s)| s.level) {
                if let Some(point) = segment.turn(*other) {
                    turns.push((i, j, point));
                }
            }
        }
        Self { segments, turns }
    }

    pub fn is_empty(&self) -> bool {
        !self.segments.iter().any(|s| s.level)
    }

    pub fn section(&self, p: [f64; 2], areas: &OsmAreas) -> Option<Section> {
        section(p.into(), &self.segments, &self.turns, areas)
    }
}

/// A full-width bench and the adjoining banks. Only the bench removes
/// lateral exposure. The bank interpolates back to the original ground.
#[derive(Clone, Copy, Debug)]
pub struct Section {
    bed: Bed,
    pub weight: f64,
}

impl Section {
    fn bed(self) -> Option<Bed> {
        (self.weight == 1.).then_some(self.bed)
    }

    pub fn project(self, p: [f64; 2]) -> [f64; 2] {
        DVec2::from(p)
            .lerp(self.bed.center.into(), self.weight)
            .to_array()
    }
}

fn section(
    p: DVec2,
    segments: &[Segment],
    turns: &[(usize, usize, DVec2)],
    areas: &OsmAreas,
) -> Option<Section> {
    let (mut nearest, mut chosen) = (EDGE * EDGE, None);
    for (i, s) in segments.iter().enumerate() {
        let d = s.offset(p).length_squared();
        // Keep a neighbouring T5, T6 or unrated line on its own relief.
        if d < nearest || (d == nearest && !s.level) {
            nearest = d;
            chosen = s.level.then_some(i);
        }
    }
    let chosen = chosen?;
    if areas.in_water(p.x, p.y) || areas.in_glacier(p.x, p.y) || areas.crossings.contains(p.x, p.y)
    {
        return None;
    }
    let mut across = DVec2::ZERO;
    let mut sum = 0.;
    for s in segments.iter().filter(|s| s.level) {
        let v = s.offset(p);
        let w = fade(nearest, nearest + 0.06, v.length_squared());
        across += w * (v - s.axis * v.dot(s.axis));
        sum += w;
    }
    across /= sum;

    // A small common landing at a real junction. Parallel switchback
    // branches do not share a pivot just because they run close together.
    let mut pivot = DVec2::ZERO;
    let mut total = 0.;
    let mut strength = 0_f64;
    for &(i, j, point) in turns {
        if chosen != i && chosen != j {
            continue;
        }
        // Measure the fade along this leg. A radial fade would give the
        // inside and outside feet different altitudes on entering a bend.
        let v = p - point;
        let w = fade(0.39, 1.10, v.dot(segments[chosen].axis).abs());
        pivot += v * w;
        total += w;
        strength = strength.max(w);
    }
    if total > 0. {
        across = across.lerp(pivot / total, strength);
    }
    Some(Section {
        bed: Bed {
            center: (p - across).to_array(),
            axis: if strength == 1. {
                [0.; 2]
            } else {
                segments[chosen].axis.to_array()
            },
        },
        weight: fade(HALF_WIDTH, EDGE, nearest.sqrt()),
    })
}

impl SnapIndex {
    /// A walk normally encounters zero or one segment. Only collect and
    /// compare pairs where several segments could form a junction.
    fn section_at(&self, p: [f64; 2], areas: &OsmAreas) -> Option<Section> {
        let mut first = None;
        let mut more = Vec::new();
        self.segments_at(p, REACH, |id, s| {
            let segment = Segment::new(self, s);
            if segment.offset(p.into()).length_squared() < REACH * REACH {
                if let Some(previous) = first {
                    if more.is_empty() {
                        more.push(previous);
                    }
                    more.push((id, segment));
                } else {
                    first = Some((id, segment));
                }
            }
        });
        if more.is_empty() {
            section(p.into(), &[first?.1], &[], areas)
        } else {
            // The grid can visit a neighbouring cell first. Break ties at
            // the bisector of a bend in the same order as the mesh.
            more.sort_unstable_by_key(|&(id, _)| id);
            Tread::local(more.into_iter().map(|(_, s)| s).collect()).section(p, areas)
        }
    }
}

/// Shared by the viewer, route forecasts and verified movement. Before the
/// geographic data is available, retain the original terrain.
#[derive(Clone, Copy, Default)]
pub struct WalkingPaths<'a>(Option<(&'a SnapIndex, &'a OsmAreas)>);

impl<'a> WalkingPaths<'a> {
    pub fn new(index: Option<&'a SnapIndex>, areas: Option<&'a OsmAreas>) -> Self {
        Self(index.zip(areas))
    }

    fn section(self, p: [f64; 2]) -> Option<Section> {
        let (index, areas) = self.0?;
        index.section_at(p, areas)
    }

    pub fn bed(self, x: f64, y: f64) -> Option<Bed> {
        self.section([x, y])?.bed()
    }

    /// Move only the elevation probe, never the player or their itinerary.
    pub fn project(self, p: [f64; 2]) -> [f64; 2] {
        self.section(p).map_or(p, |section| section.project(p))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use Difficulty::*;

    #[test]
    fn only_a_rated_t1_to_t4_tread_projects_both_feet_to_the_same_height() {
        let areas = OsmAreas::default();
        for grade in [T1, T2, T3, T4, T5, T6, Unrated] {
            // Strike both sides of a spatial-index boundary obliquely.
            let index = SnapIndex::new(&[vec![[26., -40.], [38., -24.]]]).with_grades([grade]);
            let paths = WalkingPaths::new(Some(&index), Some(&areas));
            let center = DVec2::new(32., -32.);
            let axis = DVec2::new(0.6, 0.8);
            for along in [-2., 0., 2.] {
                let station = center + along * axis;
                for side in [-0.5, 0., 0.5] {
                    let p = station + axis.perp() * side;
                    let mapped = paths.project(p.to_array());
                    if matches!(grade, T1 | T2 | T3 | T4) {
                        assert!(DVec2::from(mapped).distance(station) < 1e-10);
                        assert_eq!(paths.bed(p.x, p.y).unwrap().center, mapped);
                    } else {
                        assert_eq!(mapped, p.to_array());
                        assert_eq!(paths.bed(p.x, p.y), None);
                    }
                }
            }
            for side in [-1.5, 1.5] {
                let p = center + axis.perp() * side;
                assert_eq!(paths.project(p.to_array()), p.to_array());
                assert_eq!(paths.bed(p.x, p.y), None);
            }
        }
        let gps = SnapIndex::new(&[vec![[0., -3.], [0., 3.]]]);
        assert!(gps.section_at([0.1, 0.], &areas).is_none());
    }

    #[test]
    fn both_sides_enter_a_turn_at_the_same_elevation() {
        let index = SnapIndex::new(&[vec![[-5., 0.], [0., 0.], [0., 5.]]]).with_grades([T3]);
        let areas = OsmAreas::default();
        let paths = WalkingPaths::new(Some(&index), Some(&areas));
        for x in [-1.08, -0.74, -0.43] {
            let center = paths.project([x, 0.]);
            for side in [-0.5, 0.2] {
                assert_eq!(paths.project([x, side]), center);
            }
        }
    }

    #[test]
    fn mixed_grades_and_hairpins_match_the_mesh_at_cell_edges() {
        let index = SnapIndex::new(&[
            vec![[-5., 0.], [0., 0.], [0., 1.5], [-5., 1.5]],
            vec![[0., 0.], [5., 0.]],
        ])
        .with_grades([T4, T5]);
        let areas = OsmAreas::default();
        let paths = WalkingPaths::new(Some(&index), Some(&areas));
        assert_eq!(paths.project([-2., 0.3]), [-2., 0.]);
        assert_eq!(paths.project([-2., 1.2]), [-2., 1.5]);
        assert_eq!(paths.project([0.3, -0.2]), [0.3, -0.2]);
        assert_eq!(paths.bed(-0.2, 0.1).unwrap().axis, [0.; 2]);
        let mesh = Tread::new(&index, [0.; 2], 10.).cell([0.; 2], 8.);
        for i in -30..=30 {
            for j in -12..=23 {
                let p = [i as f64 / 10., j as f64 / 10.];
                let projected = mesh.section(p, &areas).map_or(p, |s| s.project(p));
                assert!(
                    DVec2::from(paths.project(p)).distance(projected.into()) < 1e-8,
                    "{p:?}"
                );
            }
        }
    }
}
