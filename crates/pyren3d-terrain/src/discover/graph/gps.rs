//! Point-to-point routing for free exploration. Endpoints are continuous
//! positions on polylines, even when both lie between two height samples.
use super::*;
use crate::trail_mode::{spec::MAX_SLOPE_DEG, speed::runner_speed};

type Point = [f64; 2];

impl Edge {
    /// Direction matters. Costs are seconds, with a penalty for technical ground.
    fn seconds(&self, from: f64, to: f64) -> f64 {
        let start = from.min(to);
        let end = from.max(to);
        let mut seconds = 0.;
        for (i, h) in self.heights.windows(2).enumerate() {
            let at = i as f64 * self.step_m;
            let len = (at + self.step_m).min(end) - at.max(start);
            if len <= 0. {
                continue;
            }
            let grade = (h[1] - h[0]) / self.step_m * (to - from).signum();
            if grade.atan().to_degrees().abs() > MAX_SLOPE_DEG {
                return f64::INFINITY;
            }
            let speed = runner_speed(grade, false, self.surface[i] == Surface::Glacier, false);
            seconds += len * self.tech[i].max(1.) / speed;
        }
        seconds
    }

    fn section(&self, from: f64, to: f64) -> Vec<Point> {
        let (prefix, _) = split_line(&self.line, from.max(to));
        let (_, mut part) = split_line(&prefix, from.min(to));
        if from > to {
            part.reverse();
        }
        part
    }
}

/// Water crossings are assessed separately from trail surface difficulty.
pub fn trail_surface(f: crate::AreaFlags) -> Surface {
    if f.glacier {
        Surface::Glacier
    } else if f.scree {
        Surface::Scree
    } else if f.bare_rock {
        Surface::Rock
    } else {
        Surface::Normal
    }
}

impl Graph {
    /// Build the GPS network in the original OSM order, preserving way indices
    /// for the viewer even when some highways are excluded.
    pub fn from_trails(
        trails: &[crate::Trail],
        projection: &crate::LocalProjection,
        height: impl Fn(f64, f64) -> Option<f64>,
        surface: impl Fn(f64, f64) -> Surface,
        params: &Params,
    ) -> Self {
        let lines: Vec<Vec<[f64; 2]>> = trails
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
        let ways: Vec<WayInput<'_>> = trails
            .iter()
            .zip(&lines)
            .enumerate()
            .filter(|(_, (t, _))| crate::discover::routable(&t.highway))
            .map(|(i, (t, l))| WayInput {
                way: i,
                points: l,
                difficulty: t.difficulty,
            })
            .collect();
        Self::build(&ways, height, surface, params)
    }

    /// The caller decides how to present a direct fallback when no route exists.
    pub fn discovery_line(
        &self,
        start: Point,
        goal: Point,
        bounds: &crate::AreaBounds,
    ) -> Option<Vec<Point>> {
        let length = dist(start, goal);
        if length <= 40. && self.nearest(start, length).is_none() {
            return None;
        }
        self.gps(
            start,
            goal,
            Params::v1().destination.rayon_hors_sentier_m,
            |line, _| line.iter().all(|&[x, y]| bounds.contains(x, y)),
        )
    }

    /// A* seeded at both exits of the starting way. Test access legs separately
    /// so the caller can reject an unmarked river crossing or a cliff.
    pub fn gps(
        &self,
        from: Point,
        to: Point,
        radius: f64,
        allowed: impl Fn(&[Point], bool) -> bool,
    ) -> Option<Vec<Point>> {
        if dist(from, to) < 1e-6 {
            return Some(vec![from]);
        }
        let (_, start, s) = self.project(from, radius)?;
        let (_, end, t) = self.project(to, radius)?;
        let a = &self.edges[start];
        let b = &self.edges[end];
        let enter = points_at(&a.line, &[s])[0];
        let leave = points_at(&b.line, &[t])[0];
        if !allowed(&[from, enter], false) || !allowed(&[leave, to], false) {
            return None;
        }

        let mut best = f64::INFINITY;
        let mut route = None;
        if start == end {
            let line = a.section(s, t);
            let cost = a.seconds(s, t);
            if cost.is_finite() && allowed(&line, true) {
                best = cost;
                route = Some(line);
            }
        }
        // Straight-line distance at the simulation speed cap is a lower bound.
        let heuristic = |i: usize| {
            let n = self.nodes[i];
            dist([n.x, n.y], leave) / crate::trail_mode::spec::TRAIL_SPEED_CAP_MPS
        };
        let mut open = BinaryHeap::new();
        let mut cost = vec![f64::INFINITY; self.nodes.len()];
        let mut via = vec![None; self.nodes.len()];
        let mut origin = vec![0.; self.nodes.len()];
        for (u, at) in [(a.a, 0.), (a.b, a.length_m)] {
            let c = a.seconds(s, at);
            if c < cost[u] && c + heuristic(u) < best && allowed(&a.section(s, at), true) {
                cost[u] = c;
                origin[u] = at;
                open.push(Item(c + heuristic(u), u));
            }
        }
        let exits = [(b.a, 0.), (b.b, b.length_m)];
        let mut finish = None;
        while let Some(Item(f, u)) = open.pop() {
            if f >= best {
                break;
            }
            if f > cost[u] + heuristic(u) {
                continue;
            }
            for (v, at) in exits {
                if u != v {
                    continue;
                }
                let total = cost[u] + b.seconds(at, t);
                if total < best && allowed(&b.section(at, t), true) {
                    best = total;
                    finish = Some((v, at));
                }
            }
            for &id in self.edges_of(u) {
                let (v, leg) = self.across(id, u)?;
                if cost[u] >= cost[v] {
                    continue;
                }
                let edge = &self.edges[id];
                let secs = if leg.forward {
                    edge.seconds(0., edge.length_m)
                } else {
                    edge.seconds(edge.length_m, 0.)
                };
                let next = cost[u] + secs;
                let bound = next + heuristic(v);
                if next < cost[v] && bound < best && allowed(&edge.line, true) {
                    via[v] = Some((u, leg));
                    cost[v] = next;
                    open.push(Item(bound, v));
                }
            }
        }
        if let Some((mut at, last)) = finish {
            let mut legs = Vec::new();
            while let Some((parent, leg)) = via[at] {
                legs.push(leg);
                at = parent;
            }
            legs.reverse();
            let mut line = a.section(s, origin[at]);
            line.extend(self.legs_line(&legs));
            line.extend(b.section(last, t));
            route = Some(line);
        }
        let mut line = vec![from];
        line.extend(route?);
        line.push(to);
        line.dedup_by(|a, b| dist(*a, *b) < 1e-6);
        Some(line)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn longer_flat_trail_beats_steep_shortcut_and_closed_edges_are_avoided() {
        let ways = [
            WayInput {
                way: 0,
                points: &[[0., 0.], [50., 0.], [100., 0.]],
                difficulty: Difficulty::T1,
            },
            WayInput {
                way: 1,
                points: &[[0., 0.], [50., 40.], [100., 0.]],
                difficulty: Difficulty::T1,
            },
        ];
        let g = Graph::build(
            &ways,
            |x, y| Some((50. - (50. - x).abs() - y * 1.25).max(0.) * 0.65),
            |_, _| Surface::Normal,
            Params::v1(),
        );
        let path = g.gps([0., 0.], [100., 0.], 5., |_, _| true).unwrap();
        assert!(path.contains(&[50., 40.]));
        let detour = g
            .gps([0., 0.], [100., 0.], 5., |line, _| {
                !line.contains(&[50., 40.])
            })
            .unwrap();
        assert!(detour.contains(&[50., 0.]));
        assert!(g.gps([0., 1.], [100., 0.], 5., |_, trail| trail).is_none());
    }
}
