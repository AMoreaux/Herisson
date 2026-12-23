//! Temporary pursuit of a visible player. Only the local walker decides pace
//! and validates each step. No remote position becomes a saved GPS route.
use crate::adventure_route::switchback;
use pyren3d_terrain::aventure_atlas::distance;
use pyren3d_terrain::trail_mode::speed::Terrain;
use std::collections::VecDeque;

type Point = [f64; 2];
const GAP: f64 = 2.0;
const WAYPOINT_EPSILON: f64 = 1e-6;
pub(crate) const NEAR: f64 = 30.;

const MAX_POINTS: usize = 128;

pub(crate) struct Follow {
    pub id: String,
    path: VecDeque<Point>,
}

impl Follow {
    pub fn start(id: &str, here: Point, peer: Point) -> Option<Self> {
        (distance(here, peer) < NEAR).then(|| Self {
            id: id.into(),
            path: VecDeque::from([peer]),
        })
    }

    /// Keep the last known bends instead of cutting through a wall or
    /// unknown terrain when the walker reaches the other player.
    pub fn from_route(id: String, line: Vec<Point>) -> Self {
        Self {
            id,
            path: line.into_iter().skip(1).collect(),
        }
    }

    // Retain bends when the leader is faster. Never chase a teleport or
    // accumulate an unbounded route while blocked or paused.
    pub fn observe(&mut self, peer: Option<Point>) -> bool {
        let Some(next) = peer else { return false };
        let Some(&last) = self.path.back() else {
            return false;
        };
        let delta = distance(last, next);
        if delta >= 60. {
            return false;
        }
        if delta == 0. {
            return true;
        }
        // Compact straight runs only. Even tiny samples on either side of
        // a hairpin must keep the turn, including a complete reversal.
        let n = self.path.len();
        if n >= 2 {
            let prev = self.path[n - 2];
            if distance(prev, last) + delta - distance(prev, next) < 1e-6 {
                self.path[n - 1] = next;
                return true;
            }
        }
        if n >= MAX_POINTS {
            return false;
        }
        self.path.push_back(next);
        true
    }

    pub fn detour(&mut self, world: &impl Terrain, here: Point) -> bool {
        let Some(&next) = self.path.front() else {
            return false;
        };
        if self.path.len() + 2 > MAX_POINTS {
            return false;
        }
        let Some([turn, join]) = switchback(world, here, next, |_| true) else {
            return false;
        };
        if join != next {
            self.path.push_front(join);
        }
        self.path.push_front(turn);
        true
    }

    pub fn steering(&mut self, here: Point) -> Option<(f64, f64)> {
        while self.path.len() > 1 && distance(here, self.path[0]) <= WAYPOINT_EPSILON {
            self.path.pop_front();
        }
        let &[x, y] = self.path.front()?;
        // Measure the spacing along the path, including short updates from
        // a roped partner. A new sample must not erase the entire gap.
        let mut gap = GAP;
        for (a, b) in self.path.iter().zip(self.path.iter().skip(1)) {
            gap = (gap - distance(*a, *b)).max(0.);
            if gap == 0. {
                break;
            }
        }
        let remaining = distance(here, [x, y]) - gap;
        // Filter jitter at the following distance only. Cutting even a few
        // millimetres off a bend can point the next step straight uphill.
        let tolerance = if gap > 0. { 0.01 } else { WAYPOINT_EPSILON };
        (remaining > tolerance).then(|| {
            (
                (x - here[0])
                    .atan2(y - here[1])
                    .to_degrees()
                    .rem_euclid(360.),
                remaining,
            )
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn follow_turns_wait_and_restart() {
        let mut f = Follow::start("a", [0., 0.], [0., 8.]).unwrap();
        assert_eq!(f.id, "a");
        assert_eq!(f.steering([0., 0.]), Some((0., 6.)));
        assert_eq!(f.steering([0., 6.]), None);
        assert!(f.observe(Some([8., 8.])));
        assert_eq!(f.steering([0., 6.]), Some((0., 2.)));
        assert_eq!(f.steering([0., 8.]), Some((90., 6.)));
        assert_eq!(f.steering([6., 8.]), None);
    }

    #[test]
    fn handoff_keeps_last_bends_and_tracks_the_next_sample() {
        let mut f = Follow::from_route("bob".into(), vec![[0., 0.], [0., 4.], [5., 4.]]);
        assert_eq!(f.steering([0., 0.]), Some((0., 4.)));
        assert_eq!(f.steering([0., 4.]), Some((90., 3.)));
        assert!(f.observe(Some([8., 4.])));
        assert_eq!(f.steering([5., 4.]), Some((90., 1.)));
    }

    #[test]
    fn small_samples_preserve_a_corner_and_a_reversal() {
        let mut f = Follow::start("a", [0., 0.], [0., 2.]).unwrap();
        for i in 1..=200 {
            assert!(f.observe(Some([i as f64 / 10., 2.])));
        }
        assert!(f.observe(Some([19.9, 2.])));
        assert_eq!(f.steering([0., 1.875]), Some((0., 0.125)));
        assert_eq!(f.steering([0., 2.]).unwrap().0, 90.);
        assert_eq!(f.path[0], [20., 2.]);
    }

    #[test]
    fn short_updates_preserve_the_gap() {
        let mut f = Follow::start("a", [0., 0.], [0., 2.]).unwrap();
        assert!(f.observe(Some([0., 2.5])));
        assert_eq!(f.steering([0., 0.]), Some((0., 0.5)));
        assert_eq!(f.steering([0., 0.5]), None);
        assert!(f.observe(Some([0., 2.508])));
        assert_eq!(f.steering([0., 0.5]), None);
    }

    #[test]
    fn only_nearby_starts_and_continuous_positions() {
        assert!(Follow::start("a", [0., 0.], [30., 0.]).is_none());
        let mut f = Follow::start("a", [0., 0.], [1., 0.]).unwrap();
        assert_eq!(f.steering([0., 0.]), None);
        assert!(!f.observe(None));
        assert!(!f.observe(Some([61., 0.])));
    }
}
