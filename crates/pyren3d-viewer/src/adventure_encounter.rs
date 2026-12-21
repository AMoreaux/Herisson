//! A passer-by follows a short, fixed stretch of trail. Only their pace
//! responds to the player. No steering, network presence or saved state.
use glam::DVec2;
use pyren3d_terrain::{
    aventure::SPEED,
    trail_mode::{anim::smoothstep, snap::SnapIndex},
};

#[derive(Clone, Copy, Debug)]
pub struct Hiker {
    pub point: DVec2,
    pub heading: f64,
    pub speed: f64,
    pub alpha: f64,
    pub side: f32,
    pub greeting: f32,
    pub nod: f32,
    pub coat: usize,
}

#[derive(Default)]
pub struct Encounter {
    path: Vec<(f64, DVec2)>,
    previous: Option<DVec2>,
    walked: f64,
    count: usize,
    distance: f64,
    age: f64,
    together: Option<f64>,
    pub hiker: Option<Hiker>,
}

// Use the current real bend, even on a way that doubles back on itself.
pub fn trail_ahead(
    index: &SnapIndex,
    ways: &[Vec<[f32; 3]>],
    p: DVec2,
    forward: DVec2,
) -> Vec<[f64; 2]> {
    for hit in index.near(p.to_array(), 2.5) {
        let segment = index.segment(hit.segment);
        let direction = (DVec2::from(segment.b) - DVec2::from(segment.a))
            .normalize_or_zero()
            .dot(forward);
        if direction.abs() < 0.75 {
            continue;
        }
        let line = &ways[hit.way];
        let xy = |q: &[f32; 3]| [q[0] as f64, q[2] as f64];
        if let Some(i) = line
            .windows(2)
            .position(|w| xy(&w[0]) == segment.a && xy(&w[1]) == segment.b)
        {
            let mut points = vec![hit.point];
            if direction > 0. {
                points.extend(line[i + 1..].iter().take(100).map(xy));
            } else {
                points.extend(line[..=i].iter().rev().take(100).map(xy));
            }
            return points;
        }
    }
    Vec::new()
}

impl Encounter {
    fn at(&self, distance: f64) -> DVec2 {
        let i = self
            .path
            .partition_point(|(s, _)| *s < distance)
            .clamp(1, self.path.len() - 1);
        let (s, a) = self.path[i - 1];
        let (end, b) = self.path[i];
        a.lerp(b, ((distance - s) / (end - s)).clamp(0., 1.))
    }

    fn start(
        &mut self,
        line: Vec<[f64; 2]>,
        forward: DVec2,
        ground: &impl Fn(DVec2) -> Option<f64>,
    ) -> bool {
        self.path.clear();
        let Some(first) = line.first() else {
            return false;
        };
        let mut last = DVec2::from(*first);
        let mut s = 0.;
        self.path.push((0., last));
        for q in line.into_iter().skip(1) {
            let next = DVec2::from(q);
            let d = next.distance(last);
            if d < 0.01 {
                continue;
            }
            s += d;
            self.path.push((s, next));
            last = next;
            if s >= 90. {
                break;
            }
        }
        // Leave room for both walkers after the greeting. Reject switchbacks,
        // water crossings, steep terrain and missing tiles before appearing.
        if s < 48. || (self.at(21.) - self.at(0.)).dot(forward) < 14. {
            return false;
        }
        let mut prev = self.at(0.);
        let Some(mut height) = ground(prev) else {
            return false;
        };
        for i in 1..=16 {
            let next = self.at(i as f64 * 3.);
            let Some(h) = ground(next) else {
                return false;
            };
            if (h - height).abs() > 1.65 || next.distance(prev) < 2. {
                return false;
            }
            prev = next;
            height = h;
        }
        self.age = 0.;
        self.distance = 21.;
        self.together = None;
        self.count += 1;
        true
    }

    pub fn advance(
        &mut self,
        dt: f64,
        p: DVec2,
        heading: f64,
        speed: f64,
        route: impl FnOnce(DVec2) -> Vec<[f64; 2]>,
        ground: impl Fn(DVec2) -> Option<f64>,
    ) {
        if dt <= 0. {
            return;
        }
        let moved = self.previous.replace(p).map_or(0., |prev| prev.distance(p));
        if moved > 10. {
            self.hiker = None;
            self.walked = 0.;
            return;
        }
        let (sin, cos) = heading.to_radians().sin_cos();
        let forward = DVec2::new(sin, cos);
        if self.hiker.is_none() {
            self.walked += moved;
            let interval = if self.count == 0 {
                18.
            } else {
                720. + (self.count % 4) as f64 * 125.
            };
            if self.walked < interval || speed < 0.45 {
                return;
            }
            if !self.start(route(forward), forward, &ground) {
                self.walked = interval - 12.;
                return;
            }
            self.walked = 0.;
        }
        self.age += dt;
        let center = self.at(self.distance);
        let tangent =
            (self.at(self.distance + 1.) - self.at(self.distance - 1.)).normalize_or_zero();
        let side = if self.count % 2 == 1 { 1. } else { -1. };
        let offset = DVec2::new(tangent.y, -tangent.x) * side;
        let delta = center - p;
        let gap = delta.dot(tangent);
        let aligned = tangent.dot(forward) > 0.55 && delta.dot(offset).abs() < 3.;
        if self.together.is_none() && aligned && (0.0..8.5).contains(&gap) && speed > 0.25 {
            self.together = Some(self.age);
        }
        let time = self.together.map_or(-1., |start| self.age - start);
        // Briefly match the hiker just ahead of their shoulder, then ease
        // towards the verge and let them pass. Never turn around to follow.
        let pace = if (0.0..6.).contains(&time) && aligned && speed > 0.2 {
            // Greet a few metres ahead so even a narrow portrait view
            // catches the gesture before the passer draws alongside.
            let lead = 4.6 - 3.4 * smoothstep(1.2, 3.8, time);
            (speed + (lead - gap) * 0.45).clamp(0.35, 1.85)
        } else if (6.0..9.2).contains(&time) {
            0.34
        } else if time >= 0. {
            0.92
        } else {
            0.58
        };
        let speed = self.hiker.map_or(pace, |h| {
            h.speed + (pace - h.speed).clamp(-dt * 1.6, dt * 1.6)
        });
        self.distance += speed * SPEED * dt;
        let point = self.at(self.distance) + offset * (0.9 + 0.7 * smoothstep(4.8, 7., time));
        let remaining = self.path.last().unwrap().0 - self.distance;
        let alpha = smoothstep(0., 1.2, self.age)
            * smoothstep(0., 6., remaining)
            * (1. - smoothstep(27., 38., p.distance(point)))
            * (1. - smoothstep(38., 42., self.age));
        if alpha <= 0. || ground(point).is_none() {
            self.hiker = None;
            return;
        }
        let greeting = smoothstep(0.35, 1.1, time) * (1. - smoothstep(2.15, 3., time));
        let nod = smoothstep(1.05, 1.38, time) * (1. - smoothstep(1.38, 1.85, time));
        self.hiker = Some(Hiker {
            point,
            heading: tangent.x.atan2(tangent.y).to_degrees() - 23. * side * greeting,
            speed,
            alpha,
            side: side as f32,
            greeting: greeting as f32,
            nod: nod as f32,
            coat: self.count % 3,
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn flat(_: DVec2) -> Option<f64> {
        Some(1380.)
    }

    fn along(p: DVec2) -> Vec<[f64; 2]> {
        vec![p.to_array(), (p + DVec2::Y * 180.).to_array()]
    }

    #[test]
    fn one_greeting_walk_together_part_and_leave_no_marker() {
        let mut scene = Encounter::default();
        let mut close = 0;
        let mut nod = false;
        let mut passed = false;
        for i in 0..1100 {
            let p = DVec2::Y * (i as f64 * 0.05 * SPEED * 1.15);
            scene.advance(0.05, p, 0., 1.15, |_| along(p), flat);
            if let Some(h) = scene.hiker {
                assert!(h.point.x >= 0.89 && h.point.x <= 1.61);
                assert!(h.coat < 3 && h.side == 1.);
                assert!(h.alpha > 0. && h.alpha <= 1.);
                if h.nod > 0.95 {
                    assert!(h.greeting > 0.9 && h.heading < -20.);
                    assert!((3.5..6.).contains(&p.distance(h.point)));
                    nod = true;
                }
                if p.distance(h.point) < 3. && (h.speed - 1.15).abs() < 0.25 {
                    close += 1;
                }
                if h.point.y < p.y - 3. {
                    passed = true;
                }
            }
        }
        assert!(nod && passed && close >= 30);
        assert!(scene.hiker.is_none());
        assert_eq!(scene.count, 1);
    }

    #[test]
    fn pause_freezes_the_encounter_and_reversing_does_not_turn_the_hiker() {
        let mut scene = Encounter::default();
        let mut p = DVec2::ZERO;
        for _ in 0..100 {
            scene.advance(0.1, p, 0., 1.2, |_| along(p), flat);
            p.y += 0.39;
        }
        let first = scene.hiker.unwrap();
        scene.advance(0., p, 0., 0., |_| unreachable!(), flat);
        assert_eq!(scene.hiker.unwrap().point, first.point);
        for _ in 0..20 {
            p.y -= 0.3;
            scene.advance(0.1, p, 180., 1., |_| unreachable!(), flat);
        }
        assert!(scene.hiker.unwrap().point.y > first.point.y);
        scene.advance(0.1, DVec2::ZERO, 0., 1., |_| unreachable!(), flat);
        assert!(scene.hiker.is_none());
    }

    #[test]
    fn avoid_cliffs_water_and_short_or_reversed_trails() {
        let mut scene = Encounter::default();
        let line = along(DVec2::ZERO);
        assert!(!scene.start(line.clone(), DVec2::Y, &|p| (p.y < 18.).then_some(1.)));
        assert!(!scene.start(line.clone(), DVec2::Y, &|p| Some(p.y)));
        assert!(!scene.start(line, -DVec2::Y, &flat));
        assert!(!scene.start(vec![[0., 0.], [0., 12.]], DVec2::Y, &flat));
        assert_eq!(scene.count, 0);
    }

    #[test]
    fn manual_walk_follows_the_nearby_way_in_either_direction() {
        let index = SnapIndex::new(&[vec![[0., 0.], [0., 30.], [0., 80.]]]);
        let ways = [vec![[0., 9., 0.], [0., 11., 30.], [0., 15., 80.]]];
        let p = DVec2::new(0.5, 15.);
        assert_eq!(
            trail_ahead(&index, &ways, p, DVec2::Y),
            [[0., 15.], [0., 30.], [0., 80.]]
        );
        assert_eq!(
            trail_ahead(&index, &ways, p, -DVec2::Y),
            [[0., 15.], [0., 0.]]
        );
        assert!(trail_ahead(&index, &ways, p, DVec2::X).is_empty());
        assert!(trail_ahead(&index, &ways, p + DVec2::X * 5., DVec2::Y).is_empty());
    }
}
