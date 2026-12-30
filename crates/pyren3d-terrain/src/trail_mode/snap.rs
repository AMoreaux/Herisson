//! Manual trail guidance changes the heading only, never the position or
//! speed. Crossing a trail or steering off it always takes priority.

use std::collections::HashMap;

use glam::DVec2;

use super::spec::*;
use super::speed::{delta_deg, wrap_deg, RunKeys};

/// Grid cell of the segment index, metres.
const CELL_M: f64 = 32.0;
/// Penalty of a candidate per metre of distance, degrees.
const DISTANCE_PENALTY_DEG_PER_M: f64 = 4.0;
/// Staying on the current way is worth this much, degrees.
const SAME_WAY_BONUS_DEG: f64 = 15.0;

/// One straight piece of a way, local metres (east, north).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SnapSegment {
    pub a: [f64; 2],
    pub b: [f64; 2],
    /// Index of the way in the trails list.
    pub way: usize,
}

/// Segments of every way, bucketed on a 32 m grid.
#[derive(Clone, Debug, Default)]
pub struct SnapIndex {
    segments: Vec<SnapSegment>,
    grades: Vec<crate::Difficulty>,
    cells: HashMap<(i64, i64), Vec<u32>>,
}

/// Nearest point of a segment.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Candidate {
    pub segment: usize,
    pub way: usize,
    pub point: [f64; 2],
    pub distance: f64,
    /// Direction of the segment a → b, degrees.
    pub tangent_deg: f64,
    /// Nearest point at the start (a) or the end (b) of the segment.
    pub at_a: bool,
    pub at_b: bool,
}

impl Candidate {
    /// The way stops here for someone going along `heading`: the nearest
    /// point is the end of the segment in that direction.
    pub fn ends_toward(&self, heading: f64) -> bool {
        if delta_deg(self.tangent_deg, heading).abs() <= 90.0 {
            self.at_b
        } else {
            self.at_a
        }
    }
}

fn cell(v: f64) -> i64 {
    (v / CELL_M).floor() as i64
}

impl SnapIndex {
    /// `ways` are polylines in local metres.
    pub fn new(ways: &[Vec<[f64; 2]>]) -> Self {
        let mut index = SnapIndex::default();
        for (way, line) in ways.iter().enumerate() {
            for pair in line.windows(2) {
                let (a, b) = (pair[0], pair[1]);
                if (b[0] - a[0]).hypot(b[1] - a[1]) < 1e-6 {
                    continue;
                }
                let id = index.segments.len() as u32;
                index.segments.push(SnapSegment { a, b, way });
                let (x0, x1) = (cell(a[0].min(b[0])), cell(a[0].max(b[0])));
                let (y0, y1) = (cell(a[1].min(b[1])), cell(a[1].max(b[1])));
                for cx in x0..=x1 {
                    for cy in y0..=y1 {
                        index.cells.entry((cx, cy)).or_default().push(id);
                    }
                }
            }
        }
        index
    }

    /// One grade per original way. A GPX line or an unrated way cannot
    /// create a level walking surface just by being in a spatial index.
    pub fn with_grades(mut self, grades: impl IntoIterator<Item = crate::Difficulty>) -> Self {
        self.grades = grades.into_iter().collect();
        self
    }

    pub fn difficulty(&self, way: usize) -> Option<crate::Difficulty> {
        self.grades.get(way).copied()
    }

    /// The small neighbourhood under a foot. Visit each segment only in
    /// the first cell shared by its bounds and the query. No sorting,
    /// heading calculation or hash-set allocation per height sample.
    pub(super) fn segments_at(
        &self,
        [x, y]: [f64; 2],
        radius: f64,
        mut visit: impl FnMut(usize, SnapSegment),
    ) {
        let (x0, y0) = (cell(x - radius), cell(y - radius));
        for cx in x0..=cell(x + radius) {
            for cy in y0..=cell(y + radius) {
                for &id in self.cells.get(&(cx, cy)).into_iter().flatten() {
                    let s = self.segment(id as usize);
                    if (cx == x0 || cell(s.a[0].min(s.b[0])) == cx)
                        && (cy == y0 || cell(s.a[1].min(s.b[1])) == cy)
                    {
                        visit(id as usize, s);
                    }
                }
            }
        }
    }

    pub fn is_empty(&self) -> bool {
        self.segments.is_empty()
    }

    pub fn segment(&self, i: usize) -> SnapSegment {
        self.segments[i]
    }

    /// Every segment within `radius` of `p`, nearest point first.
    pub fn near(&self, p: [f64; 2], radius: f64) -> Vec<Candidate> {
        let mut seen = std::collections::HashSet::new();
        let mut out = Vec::new();
        for cx in cell(p[0] - radius)..=cell(p[0] + radius) {
            for cy in cell(p[1] - radius)..=cell(p[1] + radius) {
                let Some(ids) = self.cells.get(&(cx, cy)) else {
                    continue;
                };
                for &id in ids {
                    if !seen.insert(id) {
                        continue;
                    }
                    let s = self.segments[id as usize];
                    let (point, distance) = nearest_on_segment(p, s.a, s.b);
                    if distance <= radius {
                        let near = |q: [f64; 2]| (q[0] - point[0]).hypot(q[1] - point[1]) < 1e-6;
                        out.push(Candidate {
                            segment: id as usize,
                            way: s.way,
                            at_a: near(s.a),
                            at_b: near(s.b),
                            point,
                            distance,
                            tangent_deg: wrap_deg(
                                (s.b[0] - s.a[0]).atan2(s.b[1] - s.a[1]).to_degrees(),
                            ),
                        });
                    }
                }
            }
        }
        out.sort_by(|a, b| a.distance.total_cmp(&b.distance));
        out
    }

    /// Nearest point of any way within `radius` (start of the free run).
    pub fn nearest(&self, p: [f64; 2], radius: f64) -> Option<Candidate> {
        self.near(p, radius).into_iter().next()
    }
}

/// Nearest point of segment `a`–`b` to `p`, and its distance.
pub fn nearest_on_segment(p: [f64; 2], a: [f64; 2], b: [f64; 2]) -> ([f64; 2], f64) {
    let (dx, dy) = (b[0] - a[0], b[1] - a[1]);
    let len2 = dx * dx + dy * dy;
    let t = if len2 > 0.0 {
        (((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2).clamp(0.0, 1.0)
    } else {
        0.0
    };
    let q = [a[0] + dx * t, a[1] + dy * t];
    (q, (p[0] - q[0]).hypot(p[1] - q[1]))
}

/// Angle between a heading and a line (either way along it), 0..=90°.
pub fn off_line_deg(heading: f64, line_deg: f64) -> f64 {
    let d = delta_deg(line_deg, heading).abs();
    d.min(180.0 - d)
}

/// The tangent oriented along `heading`.
pub fn oriented(line_deg: f64, heading: f64) -> f64 {
    if delta_deg(line_deg, heading).abs() <= 90.0 {
        line_deg
    } else {
        wrap_deg(line_deg + 180.0)
    }
}

/// State shown in the dock.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SnapStatus {
    /// « Accrochage désactivé » (switch off).
    Off,
    /// The Sentiers layer is hidden: switch greyed, « Sentiers masqués (L) ».
    TrailsHidden,
    /// « Hors sentier ».
    Free,
    /// « Sur sentier · T2 », with the way index.
    On(usize),
}

/// Travel direction on one actual OSM segment. A nearby switchback
/// is never a successor unless it shares the vertex.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Leg {
    id: usize,
    end: DVec2,
    dir: DVec2,
}

fn bearing(v: DVec2) -> f64 {
    wrap_deg(v.x.atan2(v.y).to_degrees())
}

impl Leg {
    fn new(index: &SnapIndex, id: usize, reverse: bool) -> Self {
        let s = index.segment(id);
        let (start, end) = if reverse { (s.b, s.a) } else { (s.a, s.b) };
        let end = DVec2::from(end);
        Self {
            id,
            end,
            dir: (end - DVec2::from(start)).normalize(),
        }
    }

    /// Examine just the end cell. No new graph, vector or hash set in the
    /// steady-state path follower. A signed key chooses the outer branch.
    fn exit(self, index: &SnapIndex, side: f64) -> (Option<Self>, bool) {
        let mut pick = None;
        let mut score = f64::INFINITY;
        let mut count = 0;
        let cell = (cell(self.end.x), cell(self.end.y));
        for &id in index.cells.get(&cell).into_iter().flatten() {
            let id = id as usize;
            if id == self.id {
                continue;
            }
            let s = index.segment(id);
            let reverse = s.b == self.end.to_array();
            if !reverse && s.a != self.end.to_array() {
                continue;
            }
            let next = Self::new(index, id, reverse);
            let angle = delta_deg(bearing(self.dir), bearing(next.dir));
            // Never take a duplicate of the incoming edge backwards.
            if angle.abs() > 179.9 {
                continue;
            }
            count += 1;
            let cost = if side == 0. {
                angle.abs()
                    - if s.way == index.segment(self.id).way {
                        SAME_WAY_BONUS_DEG
                    } else {
                        0.
                    }
            } else {
                -side * angle
            };
            if cost < score {
                score = cost;
                pick = Some(next);
            }
        }
        (pick, count > 1)
    }
}

/// Offset translates the reference polyline once, on entry. The player
/// keeps their line across bends without a spring toward the centre.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Follow {
    leg: Leg,
    offset: DVec2,
    choice: f64,
    held: f64,
}

const FORK_RANGE_M: f64 = 4.0;

impl Follow {
    /// Include short intermediate segments when a junction is approaching.
    fn upcoming_fork(self, index: &SnapIndex, mut metres: f64) -> bool {
        let mut leg = self.leg;
        for _ in 0..6 {
            if metres > FORK_RANGE_M {
                break;
            }
            let (next, fork) = leg.exit(index, 0.);
            if fork {
                return true;
            }
            let Some(next) = next else {
                break;
            };
            metres += leg.end.distance(next.end);
            leg = next;
        }
        false
    }

    /// Aim through a bend by up to a metre. Tight hairpins get a short
    /// lead so the runner reaches the vertex before turning back.
    fn advance(&mut self, index: &SnapIndex, p: DVec2) -> Option<Guide> {
        let q = p - self.offset;
        for _ in 0..6 {
            let leg = self.leg;
            let left = (leg.end - q).dot(leg.dir);
            let (next, fork) = if left <= FORK_RANGE_M {
                leg.exit(index, self.choice)
            } else {
                (None, false)
            };
            let mut corner = None;
            let mut preview = 0.;
            if let Some(next) = next {
                let turn = delta_deg(bearing(leg.dir), bearing(next.dir));
                let lead = (1.15 - turn.abs() / 150.)
                    .clamp(0.18, 1.)
                    .min(leg.end.distance(next.end) * 0.7);
                if left <= 0.55 * lead {
                    self.leg = next;
                    if fork {
                        self.choice = 0.;
                    }
                    continue;
                }
                if left < lead {
                    corner = Some(leg.end + next.dir * (lead - left) - q);
                }
                preview = turn.clamp(-32., 32.) * (1. - left / FORK_RANGE_M);
            } else if left <= 0. {
                return None;
            }
            // Resolve residual corner-cutting along the new line gradually,
            // never by adding a displacement to a step.
            let travel = corner.unwrap_or_else(|| {
                let cross = leg.end - q - leg.dir * left;
                leg.dir + cross.clamp_length_max(0.45) * 0.65
            });
            let tangent_deg = bearing(travel);
            let look_deg = wrap_deg(bearing(leg.dir) + preview);
            return Some(Guide {
                tangent_deg,
                way: index.segment(leg.id).way,
                look_deg,
            });
        }
        None
    }
}

/// What the snapper tells the free run this frame.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Guide {
    /// Direction to move along, degrees.
    pub tangent_deg: f64,
    pub look_deg: f64,
    pub way: usize,
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum State {
    Free { cooldown: f64 },
    Snapped { way: usize },
}

/// The snapping state machine.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Snapper {
    /// The user's switch (I or the dock), remembered locally.
    pub enabled: bool,
    state: State,
    follow: Option<Follow>,
    /// A choice is available within a few metres, for the HUD.
    pub fork: bool,
}

impl Default for Snapper {
    fn default() -> Self {
        Self::new(true)
    }
}

impl Snapper {
    pub fn new(enabled: bool) -> Self {
        Self {
            enabled,
            state: State::Free { cooldown: 0.0 },
            follow: None,
            fork: false,
        }
    }

    pub fn toggle(&mut self) {
        *self = Self::new(!self.enabled);
    }

    pub fn release(&mut self) {
        *self = Self::new(self.enabled);
    }

    pub fn leave(&mut self) {
        self.release();
        self.state = State::Free {
            cooldown: SNAP_RESNAP_S,
        };
    }

    /// While moving forward the path supplies the heading, independently
    /// of camera lag. A lateral key is a choice only near a real fork.
    pub fn navigate(
        &mut self,
        index: &SnapIndex,
        visible: bool,
        p: [f64; 2],
        course: f64,
        keys: RunKeys,
        dt: f64,
    ) -> Option<Guide> {
        self.fork = false;
        if !self.enabled || !visible || index.is_empty() {
            self.release();
            return None;
        }
        let (side, ahead) = keys.axes();
        if ahead == 0. && side == 0. {
            // Pausing to read a junction preserves both the chosen exit
            // and the current leg, including on tightly stacked bends.
            if let Some(f) = &mut self.follow {
                f.held = 0.;
                let left = (f.leg.end - DVec2::from(p) + f.offset).dot(f.leg.dir);
                self.fork = f.upcoming_fork(index, left);
            } else {
                self.update(index, visible, p, None, dt);
            }
            return None;
        }
        if ahead <= 0. {
            if matches!(self.state, State::Snapped { .. }) {
                self.leave();
            }
            return None;
        }
        if self.follow.is_none() {
            let best = self.update(index, visible, p, Some(course), dt)?;
            self.follow = Some(Follow {
                leg: Leg::new(
                    index,
                    best.segment,
                    delta_deg(best.tangent_deg, course).abs() > 90.,
                ),
                offset: DVec2::from(p) - DVec2::from(best.point),
                choice: 0.,
                held: 0.,
            });
        }
        let f = self.follow.as_mut()?;
        let pos = DVec2::from(p);
        let left = (f.leg.end - pos + f.offset).dot(f.leg.dir);
        self.fork = f.upcoming_fork(index, left);
        if side != 0. && side != f.held {
            if !self.fork {
                self.leave();
                return None;
            }
            f.choice = side;
        }
        f.held = side;
        let Some(g) = f.advance(index, pos) else {
            self.release();
            return None;
        };
        self.state = State::Snapped { way: g.way };
        Some(g)
    }

    pub fn status(&self, trails_visible: bool) -> SnapStatus {
        if !trails_visible {
            SnapStatus::TrailsHidden
        } else if !self.enabled {
            SnapStatus::Off
        } else {
            match self.state {
                State::Snapped { way } => SnapStatus::On(way),
                State::Free { .. } => SnapStatus::Free,
            }
        }
    }

    /// One frame. `asked` is the direction the keys ask (`None` at rest).
    fn update(
        &mut self,
        index: &SnapIndex,
        trails_visible: bool,
        p: [f64; 2],
        asked: Option<f64>,
        dt: f64,
    ) -> Option<Candidate> {
        if !self.enabled || !trails_visible || index.is_empty() {
            self.state = State::Free { cooldown: 0.0 };
            return None;
        }
        let current = match self.state {
            State::Free { cooldown } => {
                let cooldown = (cooldown - dt.max(0.0)).max(0.0);
                self.state = State::Free { cooldown };
                if cooldown > 0.0 {
                    return None;
                }
                None
            }
            State::Snapped { way } => Some(way),
        };
        let candidates = index.near(p, SNAP_RADIUS_M);
        let Some(heading) = asked else {
            // Preserve the surface readout at rest without issuing a step.
            self.state = candidates
                .first()
                .map_or(State::Free { cooldown: 0.0 }, |c| State::Snapped {
                    way: c.way,
                });
            return None;
        };
        // Apply the same heading test on entry and while following. In
        // particular, a crossing must not redirect even the first frame.
        let score = |c: &Candidate| {
            let bonus = if current == Some(c.way) {
                SAME_WAY_BONUS_DEG
            } else {
                0.0
            };
            off_line_deg(heading, c.tangent_deg) + c.distance * DISTANCE_PENALTY_DEG_PER_M - bonus
        };
        let best = candidates
            .iter()
            .filter(|c| {
                !c.ends_toward(heading) && off_line_deg(heading, c.tangent_deg) <= SNAP_DETACH_DEG
            })
            .min_by(|a, b| score(a).total_cmp(&score(b)));
        let Some(best) = best else {
            let leaving = current.is_some_and(|way| {
                candidates
                    .iter()
                    .any(|c| c.way == way && off_line_deg(heading, c.tangent_deg) > SNAP_DETACH_DEG)
            });
            self.state = State::Free {
                cooldown: if leaving { SNAP_RESNAP_S } else { 0.0 },
            };
            return None;
        };
        self.state = State::Snapped { way: best.way };
        Some(*best)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A north–south way along x = 0 and, from (0, 100), a fork to the
    /// north-east (way 1) and one to the north-west (way 2).
    fn fork() -> SnapIndex {
        SnapIndex::new(&[
            vec![[0.0, -200.0], [0.0, 100.0]],
            vec![[0.0, 100.0], [200.0, 300.0]],
            vec![[0.0, 100.0], [-200.0, 300.0]],
        ])
    }

    /// Runs the guide like the free run does (2.8 m/s).
    fn run(s: &mut Snapper, index: &SnapIndex, mut p: [f64; 2], asked: f64, secs: f64) -> [f64; 2] {
        let dt = 1.0 / 60.0;
        let mut t = 0.0;
        while t < secs {
            let g = s.update(index, true, p, Some(asked), dt);
            let dir = g
                .map_or(asked, |g| oriented(g.tangent_deg, asked))
                .to_radians();
            p = [p[0] + dir.sin() * 2.8 * dt, p[1] + dir.cos() * 2.8 * dt];
            t += dt;
        }
        p
    }

    #[test]
    fn guidance_does_not_drag_a_runner_onto_the_trail() {
        let index = fork();
        for x in [-6., -1., -0.75, 0.75, 1., 6.] {
            let mut s = Snapper::default();
            let p = run(&mut s, &index, [x, -100.], 0., 1.);
            assert!((p[0] - x).abs() < 1e-9);
            assert_eq!(
                s.status(true) == SnapStatus::On(0),
                x.abs() <= SNAP_RADIUS_M
            );
        }
    }

    #[test]
    fn crossing_the_path_never_steers_or_recaptures_the_runner() {
        let index = fork();
        for hz in [30, 60, 120] {
            let mut s = Snapper::default();
            for frame in 0..hz * 2 {
                let x = 2.8 * (f64::from(frame) / f64::from(hz) - 1.);
                assert!(s
                    .update(&index, true, [x, 0.], Some(90.), 1. / f64::from(hz))
                    .is_none());
                assert_eq!(s.status(true), SnapStatus::Free);
            }
        }
    }

    #[test]
    fn movement_follows_the_tangent() {
        let index = fork();
        let mut s = Snapper::new(true);
        let p = run(&mut s, &index, [0.0, -100.0], 20.0, 1.0);
        assert!(p[0].abs() < 0.05, "{p:?}");
        assert!((p[1] + 100.0 - 2.8).abs() < 0.05);
    }

    #[test]
    fn fork_takes_the_branch_nearest_the_heading() {
        let index = fork();
        let mut s = Snapper::new(true);
        let p = run(&mut s, &index, [0.0, 80.0], 30.0, 20.0);
        assert!(p[0] > 20.0, "{p:?}");
        assert_eq!(s.status(true), SnapStatus::On(1));
        let mut w = Snapper::new(true);
        let q = run(&mut w, &index, [0.0, 80.0], 330.0, 20.0);
        assert!(q[0] < -20.0, "{q:?}");
        assert_eq!(w.status(true), SnapStatus::On(2));
    }

    #[test]
    fn steering_away_releases_immediately_and_allows_time_to_leave() {
        let index = fork();
        let mut s = Snapper::default();
        let p = [0.3, -98.];
        assert!(s.update(&index, true, p, Some(30.), 0.1).is_some());
        assert!(s.update(&index, true, p, Some(45.), 0.1).is_none());
        assert_eq!(s.status(true), SnapStatus::Free);
        for _ in 0..19 {
            assert!(s.update(&index, true, p, Some(0.), 0.1).is_none());
        }
        assert!(s.update(&index, true, p, Some(0.), 0.11).is_some());
    }

    #[test]
    fn rest_reports_the_trail_without_forcing_the_first_step() {
        let index = fork();
        let mut s = Snapper::default();
        let p = [0.4, 0.];
        assert!(s.update(&index, true, p, None, 0.1).is_none());
        assert_eq!(s.status(true), SnapStatus::On(0));
        assert!(s.update(&index, true, p, Some(90.), 0.1).is_none());
        assert_eq!(s.status(true), SnapStatus::Free);
        assert!(s.update(&index, true, [5., 0.], None, 3.).is_none());
        assert_eq!(s.status(true), SnapStatus::Free);
    }

    #[test]
    fn chained_ways_and_dead_ends_do_not_hold_the_runner() {
        // Way 0 ends where way 1 starts, both northward; way 1 ends at 100 m.
        let index = SnapIndex::new(&[
            vec![[0.0, 0.0], [0.0, 30.0], [0.0, 50.0]],
            vec![[0.0, 50.0], [0.0, 100.0]],
        ]);
        let mut s = Snapper::new(true);
        let p = run(&mut s, &index, [0.0, 40.0], 0.0, 10.0);
        assert!(p[1] > 60.0, "{p:?}");
        assert_eq!(s.status(true), SnapStatus::On(1));
        let q = run(&mut s, &index, p, 0.0, 30.0);
        assert!(q[1] > 140.0, "{q:?}");
        assert_eq!(s.status(true), SnapStatus::Free);
    }

    #[test]
    fn disabled_when_off_or_trails_hidden() {
        let index = fork();
        let mut s = Snapper::new(true);
        assert!(s
            .update(&index, false, [0.5, 0.0], Some(0.0), 0.1)
            .is_none());
        assert_eq!(s.status(false), SnapStatus::TrailsHidden);
        s.toggle();
        assert!(!s.enabled);
        assert!(s.update(&index, true, [0.5, 0.0], Some(0.0), 0.1).is_none());
        assert_eq!(s.status(true), SnapStatus::Off);
        s.toggle();
        assert!(s.update(&index, true, [0.5, 0.0], Some(0.0), 0.1).is_some());
    }

    fn forward() -> RunKeys {
        RunKeys {
            forward: true,
            ..RunKeys::default()
        }
    }

    #[test]
    fn follow_connected_hairpins_without_jumping_to_a_neighbour() {
        let index = SnapIndex::new(&[
            vec![[0., 0.], [0., 10.], [2., 5.], [2., 0.]],
            vec![[0.6, 2.], [0.6, 15.]],
        ]);
        for hz in [30, 60, 120] {
            let dt = 1. / f64::from(hz);
            let mut s = Snapper::default();
            let mut p = DVec2::new(0.25, 1.);
            let mut course = 0.;
            for _ in 0..6 * hz {
                let g = s
                    .navigate(&index, true, p.to_array(), course, forward(), dt)
                    .unwrap();
                assert!(!s.fork);
                assert_eq!(g.way, 0);
                if p.y < 8. && course == 0. {
                    assert!((p.x - 0.25).abs() < 1e-8);
                }
                course = g.tangent_deg;
                let h = course.to_radians();
                p += DVec2::new(h.sin(), h.cos()) * 2.8 * dt;
            }
            assert!((p.x - 2.25).abs() < 0.1 && (p.y - 2.5).abs() < 0.4, "{p:?}");
        }
    }

    #[test]
    fn brief_fork_choice_survives_short_intermediate_leg() {
        let index = SnapIndex::new(&[
            vec![[0., 0.], [0., 9.], [0., 10.], [10., 10.]],
            vec![[-10., 10.], [0., 10.]],
        ]);
        for hz in [30, 60, 120] {
            for left in [true, false] {
                let dt = 1. / f64::from(hz);
                let mut s = Snapper::default();
                let mut p = DVec2::new(0., 7.);
                let mut course = 0.;
                for i in 0..2 * hz {
                    let keys = RunKeys {
                        left: left && i == 0,
                        right: !left && i == 0,
                        ..forward()
                    };
                    let g = s
                        .navigate(&index, true, p.to_array(), course, keys, dt)
                        .unwrap();
                    if i == 0 {
                        assert!(s.fork);
                        assert!(s
                            .navigate(&index, true, p.to_array(), course, RunKeys::default(), dt)
                            .is_none());
                        assert!(s.fork);
                    }
                    course = g.tangent_deg;
                    let h = course.to_radians();
                    p += DVec2::new(h.sin(), h.cos()) * 3. * dt;
                }
                assert_eq!(s.status(true), SnapStatus::On(usize::from(left)));
                assert!(!s.fork && p.x.abs() > 2.9 && (p.x < 0.) == left, "{p:?}");
            }
        }
    }

    #[test]
    fn manual_exit_and_crossing_preserve_control() {
        let index = fork();
        let p = [0.75, 0.];
        for keys in [
            RunKeys {
                left: true,
                ..forward()
            },
            RunKeys {
                right: true,
                ..Default::default()
            },
            RunKeys {
                back: true,
                ..Default::default()
            },
        ] {
            let mut s = Snapper::default();
            assert!(s.navigate(&index, true, p, 90., forward(), 0.01).is_none());
            let g = s.navigate(&index, true, p, 180., forward(), 0.01).unwrap();
            assert_eq!(g.tangent_deg, 180.);
            assert!(s.navigate(&index, true, p, 180., keys, 0.01).is_none());
            assert!(s.navigate(&index, true, p, 180., forward(), 0.2).is_none());
            assert_eq!(s.status(true), SnapStatus::Free);
        }
    }

    #[test]
    fn nearest_point_for_the_start() {
        let index = fork();
        let c = index.nearest([30.0, 0.0], 50.0).unwrap();
        assert_eq!(c.way, 0);
        assert!((c.distance - 30.0).abs() < 1e-9);
        assert!(index.nearest([300.0, -300.0], 50.0).is_none());
        assert!((off_line_deg(170.0, 0.0) - 10.0).abs() < 1e-9);
        assert_eq!(oriented(0.0, 170.0), 180.0);
    }
}
