//! Free movement grade follows the path, including bends, independently of frame rate.
use serde::{Deserialize, Serialize};

const METRES: usize = 10;

/// Elevations at one-metre intervals, newest first. The extra sample lets
/// us interpolate the far end of the window between metre marks.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub(crate) struct GradeWindow {
    heights: [f32; METRES + 1],
    count: u8,
    fraction: f64,
    last: [f64; 3],
}

impl GradeWindow {
    pub(crate) fn is_empty(&self) -> bool {
        self.count == 0
    }

    /// Movement substeps and GPS probes are at most three metres apart.
    /// A larger gap means the walker has been repositioned.
    pub(crate) fn sample(&mut self, x: f64, y: f64, z: f64) -> Option<f64> {
        let [px, py, pz] = self.last;
        let ds = (x - px).hypot(y - py);
        self.last = [x, y, z];
        if self.is_empty()
            || usize::from(self.count) > self.heights.len()
            || !(0. ..1.).contains(&self.fraction)
            || ds > 3.01
        {
            self.count = 1;
            self.heights[0] = z as f32;
            self.fraction = 0.;
            return None;
        }
        let mut next = 1. - self.fraction;
        while next <= ds {
            self.heights.rotate_right(1);
            self.heights[0] = (pz + (z - pz) * (next / ds)) as f32;
            self.count = (self.count + 1).min(self.heights.len() as u8);
            next += 1.;
        }
        self.fraction = (1. + ds - next).clamp(0., 1. - f64::EPSILON);
        let last = usize::from(self.count - 1);
        let (base, distance) = if last == METRES {
            let a = f64::from(self.heights[last]);
            let b = f64::from(self.heights[last - 1]);
            (a + (b - a) * self.fraction, METRES as f64)
        } else {
            (f64::from(self.heights[last]), last as f64 + self.fraction)
        };
        if distance >= 1. {
            Some((z - base) / distance)
        } else {
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ten_metres_follow_bends_and_interpolate_the_oldest_metre() {
        let mut path = GradeWindow::default();
        for i in 0..=6 {
            path.sample(i as f64, 0., 100. + i as f64);
        }
        // Six metres uphill, then 4.5 m along the contour.
        path.sample(6., 2., 106.);
        let grade = path.sample(6., 4.5, 106.).unwrap();
        assert!((grade - 0.55).abs() < 1e-9);
        assert_eq!(path.sample(6., 4.5, 106.), Some(grade));
        path.sample(6., 7., 106.);
        assert_eq!(path.sample(6., 10., 106.), Some(0.));
        assert_eq!(path.sample(100., 10., 120.), None);
    }

    #[test]
    fn grade_depends_on_distance_not_frame_rate_or_sample_count() {
        for steps in [1, 10, 60, 120] {
            let mut path = GradeWindow::default();
            let mut last = None;
            for k in 0..=steps * 14 {
                let x = k as f64 / steps as f64;
                last = path.sample(x, 0., 2000. - x.min(8.) * 0.25);
            }
            assert!((last.unwrap() + 0.1).abs() < 1e-6);
        }
    }
}
