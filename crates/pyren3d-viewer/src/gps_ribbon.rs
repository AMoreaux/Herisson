//! Map-only GPS ribbon for Contemplatif and Aventure.
use std::ops::{Range, RangeInclusive};

use pyren3d_terrain::{hex_to_linear_rgba, DrapedPoint, RedrapeLine, TrailSegment};

pub(crate) const DRAW_STEP_M: f64 = 10.;
pub(crate) const RIBBON_LIFT_M: f32 = 1.2;
pub(crate) const ACCENT: &str = "#FF7A3D";

/// One extra GPU slot splits the current leg at the runner. Before the
/// cursor, leg i occupies slot i. After it, leg i occupies slot i+1.
/// Advancing the cursor leaves both surrounding ranges untouched.
pub(crate) struct GpsRibbon {
    pub line: RedrapeLine,
    points: Vec<DrapedPoint>,
    pub segments: Vec<TrailSegment>,
    cursor: usize,
    left: f64,
    done: [f32; 4],
    ahead: [f32; 4],
}

impl GpsRibbon {
    pub fn new(
        route: &[[f64; 2]],
        left: f64,
        mut sample: impl FnMut(f64, f64) -> Option<(f32, u32)>,
    ) -> Self {
        let mut points = Vec::with_capacity(route.len());
        let mut levels = Vec::with_capacity(route.len());
        let mut last = 0.;
        let mut push = |x, y, d| {
            let (h, level) = sample(x, y).unwrap_or((last, 0));
            last = h;
            points.push(DrapedPoint { x, y, h, d });
            levels.push(level);
        };
        let mut length = 0.;
        if let Some(&[x, y]) = route.first() {
            push(x, y, 0.);
        }
        for pair in route.windows(2) {
            let [x, y] = pair[0];
            let (dx, dy) = (pair[1][0] - x, pair[1][1] - y);
            let len = dx.hypot(dy);
            let n = (len / DRAW_STEP_M).ceil() as usize;
            for k in 1..=n {
                let t = k as f64 / n as f64;
                push(x + t * dx, y + t * dy, length + t * len);
            }
            length += len;
        }
        let mut gps = Self {
            line: RedrapeLine::new(&points, &levels),
            segments: Vec::with_capacity(points.len()),
            points,
            cursor: 0,
            left,
            done: hex_to_linear_rgba("#D9E5F0", 0.9),
            ahead: hex_to_linear_rgba(ACCENT, 1.),
        };
        if gps.points.len() >= 2 {
            gps.cursor = gps.locate();
            for i in 0..gps.points.len() {
                gps.segments.push(gps.segment(i));
            }
        }
        gps
    }

    fn distance(&self) -> f64 {
        (self.points.last().unwrap().d - self.left).max(0.)
    }

    fn locate(&self) -> usize {
        let d = self.distance();
        self.points
            .partition_point(|p| p.d <= d)
            .saturating_sub(1)
            .min(self.points.len() - 2)
    }

    fn vertex(&self, i: usize) -> [f32; 3] {
        let world = |p: &DrapedPoint| [p.x as f32, p.h + RIBBON_LIFT_M, p.y as f32];
        if i <= self.cursor {
            return world(&self.points[i]);
        }
        if i > self.cursor + 1 {
            return world(&self.points[i - 1]);
        }
        let (a, b) = (&self.points[self.cursor], &self.points[self.cursor + 1]);
        let t = ((self.distance() - a.d) / (b.d - a.d)).clamp(0., 1.) as f32;
        let (a, b) = (world(a), world(b));
        std::array::from_fn(|k| a[k] + t * (b[k] - a[k]))
    }

    fn segment(&self, i: usize) -> TrailSegment {
        let (a, b) = (self.vertex(i), self.vertex(i + 1));
        let done = i <= self.cursor;
        // Solid GPS lines do not need the trail network's dash chunks.
        TrailSegment {
            a,
            b,
            chunk_a: a,
            chunk_b: b,
            d: [0., 1.],
            style: [if done { 3. } else { 5. }, 0., 0., -2.],
            color: if done { self.done } else { self.ahead },
        }
    }

    fn rewrite(&mut self, slots: Range<usize>) -> Range<usize> {
        for i in slots.clone() {
            self.segments[i] = self.segment(i);
        }
        slots
    }

    pub fn advance(&mut self, left: f64) -> Option<Range<usize>> {
        if self.segments.is_empty() || (left / 2.) as u64 == (self.left / 2.) as u64 {
            return None;
        }
        let old = self.cursor;
        self.left = left;
        self.cursor = self.locate();
        Some(self.rewrite(old.min(self.cursor)..old.max(self.cursor) + 2))
    }

    pub fn refresh(&mut self, points: RangeInclusive<usize>) -> Range<usize> {
        // Include both adjoining legs and the extra slot if the split is inside.
        let start = points.start().saturating_sub(1);
        let end = (points.end() + 2).min(self.segments.len());
        self.line.copy_heights(points, &mut self.points);
        self.rewrite(start..end)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use pyren3d_terrain::{LocalProjection, QuadtreeLayout, TileChange, TileId};

    fn flat(_: f64, _: f64) -> Option<(f32, u32)> {
        Some((100., 0))
    }

    #[test]
    fn progress_only_changes_the_crossed_legs_and_the_split() {
        let route: Vec<_> = (0..=5000).map(|i| [i as f64 * 2., 0.]).collect();
        let mut samples = 0;
        let mut gps = GpsRibbon::new(&route, 10000., |x, y| {
            samples += 1;
            flat(x, y)
        });
        let mut buffer = gps.segments.clone();
        assert_eq!(samples, 5001);
        assert!(gps.advance(10000.).is_none());
        assert_eq!(gps.segments.len(), route.len());
        for i in 1..=500 {
            let left = 10000. - i as f64 * 2.;
            let range = gps.advance(left).unwrap();
            assert!(range.len() <= 3);
            buffer[range.clone()].copy_from_slice(&gps.segments[range]);
            assert!(gps.advance(left).is_none());
        }
        assert_eq!(buffer, GpsRibbon::new(&route, 9000., flat).segments);
    }

    #[test]
    fn changes_of_direction_and_rewinds_preserve_connected_colours() {
        let route = [[0., 0.], [0., 0.], [30., 0.], [30., 10.]];
        let mut gps = GpsRibbon::new(&route, 40., flat);
        for left in [35., 5., 28., 0., 40.] {
            gps.advance(left).unwrap();
            assert_eq!(gps.segments, GpsRibbon::new(&route, left, flat).segments);
            assert!(gps.segments.windows(2).all(|s| s[0].b == s[1].a));
        }
        gps.advance(5.).unwrap();
        assert!(gps.advance(4.5).is_none());
        let i = gps.cursor;
        assert_eq!(gps.segments[i].b, [30., 101.2, 5.]);
        assert_eq!(gps.segments[i].style, [3., 0., 0., -2.]);
        assert_eq!(gps.segments[i + 1].style, [5., 0., 0., -2.]);
        assert!(GpsRibbon::new(&[[0., 0.]; 2], 0., flat).segments.is_empty());
    }

    #[test]
    fn tile_changes_only_refresh_the_affected_spans() {
        let layout = QuadtreeLayout {
            projection: LocalProjection::local_equirectangular(0.65, 42.6),
            origin_x: 0.,
            origin_y: 0.,
            root_size_m: 4000.,
            max_level: 2,
            segments: 4,
        };
        let id = TileId {
            level: 2,
            x: 0,
            y: 0,
        };
        let mut gps = GpsRibbon::new(&[[0., 1.], [3000., 1.]], 2995., flat);
        assert_eq!(
            gps.line
                .mark(&layout, TileChange::Loaded(TileId { x: 3, y: 3, ..id })),
            0
        );
        let mut buffer = gps.segments.clone();
        for (change, height, level) in [
            (TileChange::Loaded(id), 120., 2),
            (TileChange::Unloaded(id), 100., 0),
        ] {
            assert!(gps.line.mark(&layout, change) > 0);
            while let Some(points) = gps.line.redrape_next(&|x, _| {
                if x <= 1000. {
                    Some((height, level))
                } else {
                    Some((100., 0))
                }
            }) {
                let range = gps.refresh(points);
                assert!(range.len() <= 20);
                buffer[range.clone()].copy_from_slice(&gps.segments[range]);
            }
            assert_eq!(buffer[0].b[1], height + 1.2);
            assert_eq!(buffer.last().unwrap().b[1], 101.2);
            assert_eq!(buffer, gps.segments);
        }
    }
}
