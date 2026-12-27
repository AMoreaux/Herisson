//! Horizontal runner collision, independent of camera culling and cutaways.
use super::{Model, Wing};
use glam::{DVec2, Vec2, Vec3, Vec3Swizzles};

impl Model {
    pub fn walls<'a>(
        &'a self,
        anchor: DVec2,
        ground: impl Fn(Vec2) -> Option<f32> + 'a,
    ) -> impl Iterator<Item = Wall> + 'a {
        let buildings = self.wings.iter().map(move |&wing| Wall::new(anchor, wing));
        let rails = self.barriers.iter().map(move |&[a, b]| {
            // The lower end can be several metres underground on a finer
            // tile. Clip the collision where the handrail enters the hill.
            let (mut low, high) = if a.y < b.y { (a, b) } else { (b, a) };
            let buried = |p: Vec3| ground(p.xz()).is_some_and(|y| y > p.y);
            if low.y < high.y && buried(low) {
                let mut inside = low;
                let mut outside = high;
                for _ in 0..7 {
                    let mid = (inside + outside) * 0.5;
                    if buried(mid) {
                        inside = mid;
                    } else {
                        outside = mid;
                    }
                }
                low = inside;
            }
            let delta = (high - low).xz().as_dvec2();
            Wall {
                center: anchor + ((high + low) * 0.5).xz().as_dvec2(),
                axis: delta.normalize(),
                half: DVec2::new(delta.length() * 0.5, 0.05) + 0.35,
            }
        });
        buildings.chain(rails)
    }
}

#[derive(Clone, Copy, PartialEq)]
pub struct Wall {
    center: DVec2,
    axis: DVec2,
    half: DVec2,
}

impl Wall {
    pub fn new(anchor: DVec2, wing: Wing) -> Self {
        Self {
            center: anchor + wing.center.xz().as_dvec2(),
            axis: wing.axis.as_dvec2().normalize(),
            half: DVec2::new(wing.x.into(), wing.z.into()) + 0.35,
        }
    }

    fn local(self, p: DVec2) -> DVec2 {
        let d = p - self.center;
        DVec2::new(d.dot(self.axis), d.dot(self.axis.perp()))
    }

    fn world(self, p: DVec2) -> DVec2 {
        self.center + self.axis * p.x + self.axis.perp() * p.y
    }

    fn contains(self, p: DVec2) -> bool {
        self.local(p).abs().cmplt(self.half).all()
    }

    // Clip the whole step, including accelerated movement across a narrow hut.
    fn entry(self, from: DVec2, to: DVec2) -> Option<f64> {
        let a = self.local(from);
        let d = self.local(to) - a;
        let (mut lo, mut hi) = (0_f64, 1_f64);
        for i in 0..2 {
            if d[i].abs() < 1e-10 {
                if a[i].abs() >= self.half[i] {
                    return None;
                }
                continue;
            }
            let t = (-self.half[i] - a[i]) / d[i];
            let u = (self.half[i] - a[i]) / d[i];
            lo = lo.max(t.min(u));
            hi = hi.min(t.max(u));
        }
        (lo < hi).then_some(lo)
    }
}

#[derive(Default)]
pub struct Walls(pub Vec<Wall>);

impl Walls {
    pub fn hit(&self, a: DVec2, b: DVec2) -> Option<f64> {
        self.0
            .iter()
            .filter_map(|w| w.entry(a, b))
            .min_by(f64::total_cmp)
    }

    // A refuge marker or old save can be inside several intersecting wings.
    pub fn outside(&self, p: DVec2) -> DVec2 {
        if !self.0.iter().any(|w| w.contains(p)) {
            return p;
        }
        self.0
            .iter()
            .flat_map(|w| {
                let h = w.half + 0.12;
                let q = w.local(p).clamp(-h, h);
                [
                    DVec2::new(h.x, q.y),
                    DVec2::new(-h.x, q.y),
                    DVec2::new(q.x, h.y),
                    DVec2::new(q.x, -h.y),
                    h,
                    -h,
                    DVec2::new(h.x, -h.y),
                    DVec2::new(-h.x, h.y),
                ]
                .map(|v| w.world(v))
            })
            .filter(|&v| !self.0.iter().any(|w| w.contains(v)))
            .min_by(|a, b| a.distance_squared(p).total_cmp(&b.distance_squared(p)))
            .unwrap_or(p)
    }

    pub fn route(&self, line: Vec<[f64; 2]>) -> Vec<[f64; 2]> {
        let Some(&first) = line.first() else {
            return line;
        };
        let mut a = self.outside(first.into());
        let mut out = vec![a.to_array()];
        let last = line.len() - 1;
        for (i, point) in line.into_iter().enumerate().skip(1) {
            // Only the final destination needs a stop at the facade.
            if i != last && self.0.iter().any(|w| w.contains(point.into())) {
                continue;
            }
            let b = self.outside(point.into());
            if a.distance(b) < 1e-6 {
                continue;
            }
            if self.hit(a, b).is_some() && !self.detour(a, b, &mut out) {
                break;
            }
            out.push(b.to_array());
            a = b;
        }
        out
    }

    // Shortest visible chain of outside corners, only for obstructed GPS legs.
    fn detour(&self, a: DVec2, b: DVec2, out: &mut Vec<[f64; 2]>) -> bool {
        let mut nodes = vec![a, b];
        for w in &self.0 {
            let h = w.half + 0.12;
            let margin = h.length() + 40.;
            if (w.center.cmplt(a.min(b) - margin) | w.center.cmpgt(a.max(b) + margin)).any() {
                continue;
            }
            for v in [h, -h, DVec2::new(h.x, -h.y), DVec2::new(-h.x, h.y)] {
                let p = w.world(v);
                if !self.0.iter().any(|w| w.contains(p)) {
                    nodes.push(p);
                }
            }
        }
        let mut dist = vec![f64::INFINITY; nodes.len()];
        let mut prev = vec![0; nodes.len()];
        let mut done = vec![false; nodes.len()];
        dist[0] = 0.;
        while let Some(i) = (0..nodes.len())
            .filter(|&i| !done[i] && dist[i].is_finite())
            .min_by(|&i, &j| dist[i].total_cmp(&dist[j]))
        {
            if i == 1 {
                let start = out.len();
                let mut k = prev[1];
                while k != 0 {
                    out.push(nodes[k].to_array());
                    k = prev[k];
                }
                out[start..].reverse();
                return true;
            }
            done[i] = true;
            for j in 0..nodes.len() {
                let cost = dist[i] + nodes[i].distance(nodes[j]);
                if !done[j] && cost < dist[j] && self.hit(nodes[i], nodes[j]).is_none() {
                    dist[j] = cost;
                    prev[j] = i;
                }
            }
        }
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use pyren3d_terrain::trail_mode::speed::{
        free_step, Blocked, FreeRunner, RunKeys, Terrain, WalkPath,
    };
    impl Terrain for Walls {
        fn height(&self, _: f64, _: f64) -> Option<f32> {
            Some(100.)
        }
        fn in_bounds(&self, _: f64, _: f64) -> bool {
            true
        }
        fn in_water(&self, _: f64, _: f64) -> bool {
            false
        }
        fn in_glacier(&self, _: f64, _: f64) -> bool {
            false
        }
        fn wall_hit(&self, a: [f64; 2], b: [f64; 2]) -> Option<f64> {
            self.hit(a.into(), b.into())
        }
    }
    #[test]
    fn accelerated_step_stops_at_rotated_wall_and_can_reverse() {
        let walls = Walls(vec![Wall::new(
            DVec2::ZERO,
            Wing::new(glam::Vec3::ZERO, 30., [6., 4.], 3., 1.),
        )]);
        let mut runner = FreeRunner::new(0., -8., 0.);
        let keys = RunKeys {
            forward: true,
            ..Default::default()
        };
        let moved = free_step(&mut runner, keys, 0., None, 20., &walls);
        assert!(matches!(runner.blocked, Some(Blocked::Wall)));
        assert!((runner.y + 2.35 / 30_f64.to_radians().cos()).abs() < 1e-4);
        assert!((moved - runner.y - 8.).abs() < 1e-6);
        assert!(free_step(&mut runner, keys, 180., None, 1., &walls) > 0.);
        assert!(runner.blocked.is_none());
    }

    // Approximate the local slope in the footprint frame. As in the
    // viewer, a buried tread has no effect on the walking surface.
    fn check_approaches(id: &str, ground: impl Fn(f32, f32) -> f32, trails: &[(f32, f32, usize)]) {
        let m = super::super::model(id).unwrap();
        let w = m.wings[0];
        let ground = |p: Vec2| ground(p.dot(w.axis), p.dot(w.axis.perp()));
        let walls = Walls(m.walls(DVec2::ZERO, |p| Some(ground(p))).collect());
        let door = m.doorstep.unwrap().as_dvec2();
        let surface = |p: DVec2| {
            let p = p.as_vec2();
            let ground = ground(p);
            m.floor(p).map_or(ground, |h| h.max(ground))
        };
        let check = |start: DVec2, end: DVec2, min_steps: usize| {
            let route = walls.route(vec![start.to_array(), end.to_array()]);
            assert_eq!(route.first(), Some(&start.to_array()));
            assert_eq!(route.last(), Some(&end.to_array()));
            let mut previous = surface(start);
            let mut steps = 0;
            for leg in route.windows(2) {
                let [a, b] = [DVec2::from(leg[0]), DVec2::from(leg[1])];
                assert!(walls.hit(a, b).is_none());
                let samples = (a.distance(b) / 0.05).ceil() as usize;
                for i in 1..=samples {
                    let p = a.lerp(b, i as f64 / samples as f64);
                    let h = surface(p);
                    let change = (h - previous).abs();
                    assert!(change <= 0.181, "{id} at {p:?}: {previous} to {h}");
                    steps += usize::from(change > 0.1);
                    previous = h;
                }
            }
            assert!(steps >= min_steps, "{id} from {start:?}: {steps} steps");
        };
        for &(x, z, min_steps) in trails {
            let trail = w.rotate(glam::vec3(x, 0., z)).xz().as_dvec2();
            check(trail, door, min_steps);
            check(door, trail, min_steps);
        }
    }

    #[test]
    fn maupas_steps_connect_the_trails_and_door_in_both_directions() {
        // The two junctions and the preceding bends on the OSM trails.
        // From farther away a straight line would climb the retaining wall.
        check_approaches(
            "node/11190742937",
            |x, z| -0.42 * x - 0.21 * z,
            &[
                (4.95, -6.9, 6),
                (-5.06, 10.36, 3),
                (-4.13, 14.21, 3),
                (-4.63, 21.9, 3),
                (12.49, -20.71, 6),
            ],
        );
    }

    #[test]
    fn sloping_approaches_do_not_skip_the_steps_or_cross_the_rails() {
        // Coarse terrain at the Portillon and either side of the Renclusa court.
        check_approaches(
            "way/326817179",
            |x, z| 0.02 * x - 0.50 * z,
            &[(-11.67, 6.09, 15), (14.84, 5.79, 15), (0., 15., 15)],
        );
        check_approaches(
            "way/220270171",
            |x, z| -0.74 - 0.07 * x - 0.24 * z,
            &[(-16.7, 18.64, 10), (3.82, 17.54, 10)],
        );
        // The three cabins have an exterior approach only.
        check_approaches(
            "way/188485906",
            |x, z| -0.24 * x + 0.22 * z,
            &[(7., 8., 2), (7., -8., 5)],
        );
        check_approaches(
            "way/390798950",
            |x, z| 0.09 * x + 0.43 * z,
            &[(-5.43, -5.22, 3), (6., -4., 3)],
        );
        check_approaches(
            "way/983797423",
            |x, z| -0.27 * x - 0.24 * z,
            &[(27.13, -12.77, 5), (10., 5., 5)],
        );
    }

    #[test]
    fn portillon_only_blocks_the_exposed_rail() {
        let m = super::super::model("way/326817179").unwrap();
        let w = m.wings[0];
        let crosses = |slope: f32, x| {
            let walls = Walls(
                m.walls(DVec2::ZERO, |p| Some(-slope * p.dot(w.axis.perp())))
                    .collect(),
            );
            let at = |z| w.rotate(glam::vec3(x, 0., z)).xz().as_dvec2();
            walls.hit(at(9.), at(6.6)).is_some()
        };
        for x in [-6., 6.] {
            assert!(crosses(0.5, x));
            assert!(!crosses(0.16, x));
        }
        assert!(crosses(0.16, 0.));
    }

    #[test]
    fn catalogue_routes_reach_the_other_side_and_markers_stay_accessible() {
        for site in
            pyren3d_terrain::parse_refuges(include_str!("../../assets/refuges.geojson")).unwrap()
        {
            let model = super::super::model(&site.id).unwrap();
            let walls = Walls(model.walls(DVec2::ZERO, |_| None).collect());
            if site.kind == pyren3d_terrain::RefugeKind::Garde {
                let door = pyren3d_terrain::aventure_atlas::doorstep(&site.id, [0.; 2]).unwrap();
                let point = DVec2::from(door);
                assert!(model.doorstep.unwrap().as_dvec2().distance(point) < 0.001);
                assert_eq!(walls.outside(point), point);
                for start in [[40., 0.], [-40., 0.], [0., 40.], [0., -40.]] {
                    let path = walls.route(vec![start, door]);
                    assert_eq!(path.last(), Some(&door), "{}", site.name);
                    assert!(path
                        .windows(2)
                        .all(|p| walls.hit(p[0].into(), p[1].into()).is_none()));
                }
            }
            for wall in &walls.0 {
                let outside = walls.outside(wall.center);
                assert!(!walls.0.iter().any(|w| w.contains(outside)));
                let start = wall.center - DVec2::X * 90.;
                for end in [wall.center + DVec2::X * 90., wall.center] {
                    let route = walls.route(vec![start.to_array(), end.to_array()]);
                    let mut runner = FreeRunner::new(start.x, start.y, 0.);
                    let mut walk = WalkPath::default();
                    walk.start(&mut runner, route);
                    for _ in 0..100 {
                        walk.advance(&mut runner, RunKeys::default(), 10., &walls);
                        if runner.target.is_none() {
                            break;
                        }
                    }
                    assert!(
                        DVec2::new(runner.x, runner.y).distance(walls.outside(end)) < 1e-5,
                        "{}",
                        site.name
                    );
                }
            }
        }
    }
}
