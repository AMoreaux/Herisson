//! One reference distance drives several LOD transitions. No simulation input.
#[derive(Clone, Copy, Debug)]
pub struct Range {
    pub manual: Option<u16>,
    current: u16,
    elapsed: f64,
    frames: u32,
    slow: u32,
    good: u8,
}

impl Range {
    pub const fn new() -> Self {
        Self {
            manual: None,
            current: 125,
            elapsed: 0.,
            frames: 0,
            slow: 0,
            good: 0,
        }
    }
    pub fn from_saved(value: Option<&str>) -> Self {
        let manual = value
            .and_then(|s| s.parse::<u16>().ok())
            .filter(|m| (50..=500).contains(m) && m % 25 == 0);
        Self {
            manual,
            ..Self::new()
        }
    }
    pub fn metres(self) -> u16 {
        self.manual.unwrap_or(self.current)
    }
    pub fn trees(self) -> [f32; 3] {
        let m = f32::from(self.metres());
        [m * 0.5, m * 1.5, m * 8.]
    }
    pub fn grass(self) -> f32 {
        f32::from(self.metres()) * 0.2
    }
    pub fn gravel(self) -> f32 {
        f32::from(self.metres()) * 0.2 + 20.
    }
    pub fn terrain(self) -> f32 {
        f32::from(self.metres()) * 0.16 + 20.
    }
    /// Ignore suspended tabs. Back off after one busy window, require two
    /// steady windows before adding work. Do not follow isolated stalls.
    pub fn sample(&mut self, ms: f64) -> bool {
        if self.manual.is_some() || !(1.0..500.).contains(&ms) {
            return false;
        }
        self.frames += 1;
        self.elapsed += ms;
        self.slow += u32::from(ms > 20.);
        if self.elapsed < 2500. {
            return false;
        }
        let old = self.current;
        if self.slow * 5 > self.frames {
            self.current = self.current.saturating_sub(50).max(50);
            self.good = 0;
        } else if self.slow * 20 <= self.frames {
            self.good += 1;
            if self.good == 2 {
                self.current = (self.current + 25).min(500);
                self.good = 0;
            }
        } else {
            self.good = 0;
        }
        self.elapsed = 0.;
        self.frames = 0;
        self.slow = 0;
        old != self.current
    }
}
/// Walk nested, world-aligned grids from the lens out. Skip whole rows
/// of distant cells before testing the trail, water or elevation.
pub fn meadow(cx: i32, cz: i32, edge: i32, cinema: bool) -> impl Iterator<Item = (i32, i32)> {
    let first = if cinema { edge.min(88) } else { edge };
    let second = edge.min(200).max(first);
    [(-1, first, 1), (first, second, 4), (second, edge, 8)]
        .into_iter()
        .flat_map(move |(inner, outer, step)| {
            let axis = move |c: i32| {
                let start = c - outer;
                let aligned = start + (-start).rem_euclid(step);
                (aligned..=c + outer).step_by(step as usize)
            };
            axis(cz).filter(move |_| outer > inner).flat_map(move |z| {
                axis(cx).filter_map(move |x| {
                    ((x - cx).abs().max((z - cz).abs()) > inner).then_some((x, z))
                })
            })
        })
}

#[test]
fn foreground_is_complete_and_outer_cells_are_unique() {
    use std::collections::HashSet;
    let grid: Vec<_> = meadow(-37, 79, 400, true).collect();
    assert!(grid.len() < 60000);
    assert_eq!(grid.len(), grid.iter().collect::<HashSet<_>>().len());
    assert_eq!(
        grid[..177 * 177],
        meadow(-37, 79, 88, false).collect::<Vec<_>>()
    );
    assert_eq!(meadow(0, 0, 96, false).count(), 193 * 193);
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stable_windows_and_manual_override() {
        let mut r = Range::new();
        for _ in 0..300 {
            r.sample(17.);
        }
        assert_eq!(r.metres(), 150);
        for _ in 0..500 {
            r.sample(33.);
        }
        assert_eq!(r.metres(), 50);
        for bad in ["", "51", "0", "525", "auto"] {
            assert!(Range::from_saved(Some(bad)).manual.is_none());
        }
        let mut max = Range::from_saved(Some("500"));
        for _ in 0..500 {
            assert!(!max.sample(40.));
        }
        assert_eq!(max.trees(), [250., 750., 4000.]);
        assert_eq!(
            [max.terrain(), max.grass(), max.gravel()],
            [100., 100., 120.]
        );
    }
}
