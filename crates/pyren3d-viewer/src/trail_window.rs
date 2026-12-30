//! Conservative draw ranges for the network painted on the mountainside.
//! Keep the instance order (difficulty and alpha blending), including when a
//! trail leaves the neighbourhood and returns. The full map stays resident.

use glam::Vec2;
use pyren3d_terrain::TrailSegment;
use std::ops::Range;

/// Also used by fs_trail. Distance is horizontal, relative to the walker.
pub const FADE_END_M: f32 = 900.;
const REUSE_M: f32 = 48.;
// Leave room for rounding in the interpolated world position on the GPU.
const RADIUS_M: f32 = FADE_END_M + REUSE_M + 2.;

struct Run {
    lo: Vec2,
    hi: Vec2,
    instances: Range<u32>,
}

#[derive(Default)]
pub struct TrailWindow {
    runs: Vec<Run>,
    centre: Option<Vec2>,
    draws: Vec<Range<u32>>,
}

impl TrailWindow {
    /// A re-drape only changes heights and dash lengths. A change to the
    /// network or the number of segments always causes a full upload.
    pub fn index(&mut self, segments: &[TrailSegment]) {
        self.centre = None;
        self.runs.clear();
        // Keep disjoint ways separate and split long switchbacks. A single
        // box spanning distant ends of unrelated ways would cover the massif.
        let mut start = 0;
        while start < segments.len() {
            let first = segments[start].a;
            let mut lo = Vec2::new(first[0], first[2]);
            let mut hi = lo;
            let mut end = start;
            while end < segments.len() && end - start < 32 {
                if end > start && segments[end - 1].b != segments[end].a {
                    break;
                }
                let [x, _, z] = segments[end].b;
                lo = lo.min(Vec2::new(x, z));
                hi = hi.max(Vec2::new(x, z));
                end += 1;
            }
            self.runs.push(Run {
                lo,
                hi,
                instances: start as u32..end as u32,
            });
            start = end;
        }
    }

    pub fn visible(&mut self, walker: Vec2) -> &[Range<u32>] {
        if self
            .centre
            .is_some_and(|p| p.distance_squared(walker) <= REUSE_M * REUSE_M)
        {
            return &self.draws;
        }
        self.centre = Some(walker);
        self.draws.clear();
        for run in &self.runs {
            // Cover the whole segment, including a crossing with both ends
            // outside the disk. Interpolated positions stay inside this box.
            if walker.clamp(run.lo, run.hi).distance_squared(walker) > RADIUS_M * RADIUS_M {
                continue;
            }
            // Draw a few extra transparent quads instead of making a pair of
            // WebGPU calls for every short gap between consecutive ways.
            if let Some(last) = self.draws.last_mut() {
                if run.instances.start - last.end <= 128 {
                    last.end = run.instances.end;
                    continue;
                }
            }
            self.draws.push(run.instances.clone());
        }
        &self.draws
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use pyren3d_terrain::{push_trail_segments, Difficulty};

    fn segment(x: f32, z: f32, end_x: f32) -> TrailSegment {
        let mut line = Vec::new();
        push_trail_segments(
            &mut line,
            &[[x, 3100., z], [end_x, 1000., z]],
            Difficulty::T2,
            0.,
        );
        line[0]
    }

    #[test]
    fn keeps_crossings_and_the_full_fade_during_reuse() {
        let mut window = TrailWindow::default();
        window.index(&[
            segment(-1500., 0., 1500.),
            segment(946., 0., 1800.),
            segment(0., -948., 1.),
            segment(2000., 0., 2100.),
        ]);
        assert_eq!(window.visible(Vec2::ZERO), std::slice::from_ref(&(0..3)));
        assert_eq!(
            window.visible(Vec2::X * REUSE_M),
            std::slice::from_ref(&(0..3))
        );
        assert_eq!(
            window.visible(Vec2::new(2900., 0.)),
            std::slice::from_ref(&(3..4))
        );
        assert!(window.visible(Vec2::splat(9000.)).is_empty());
    }

    #[test]
    fn preserves_order_and_reindexes_new_geometry_at_the_same_position() {
        let near = segment(-2., 1., 5.);
        let far = segment(5000., 0., 6100.);
        let mut segments = vec![far; 600];
        for i in [3, 5, 550] {
            segments[i] = near;
        }
        let mut window = TrailWindow::default();
        window.index(&segments);
        assert_eq!(window.visible(Vec2::ZERO), &[3..6, 550..551]);
        window.index(&[far]);
        assert!(window.visible(Vec2::ZERO).is_empty());
        window.index(&[near]);
        assert_eq!(window.visible(Vec2::ZERO), std::slice::from_ref(&(0..1)));
        window.index(&[]);
        assert!(window.visible(Vec2::ZERO).is_empty());
    }

    #[test]
    fn every_point_inside_the_shader_radius_remains_drawable() {
        let mut segments = Vec::new();
        let points: Vec<_> = (0..1000)
            .map(|i| {
                let t = i as f32 * 0.018;
                [3100. * t.sin(), 2000. + t * 10., 2500. * (2. * t).cos()]
            })
            .collect();
        push_trail_segments(&mut segments, &points, Difficulty::T2, 0.);
        let mut window = TrailWindow::default();
        window.index(&segments);
        for [x, _, z] in points.iter().step_by(5) {
            let p = Vec2::new(*x, *z);
            let ranges = window.visible(p);
            for (i, s) in segments.iter().enumerate() {
                let a = Vec2::new(s.a[0], s.a[2]);
                let d = Vec2::new(s.b[0], s.b[2]) - a;
                let closest = a + d * ((p - a).dot(d) / d.length_squared()).clamp(0., 1.);
                if p.distance(closest) <= FADE_END_M {
                    assert!(ranges.iter().any(|r| r.contains(&(i as u32))));
                }
            }
        }
    }
}
