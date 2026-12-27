//! Local switchbacks for steep approaches. Keep the original waypoints and
//! leave final authority over every step to the movement and gear checks.
use pyren3d_terrain::aventure_atlas::distance;
use pyren3d_terrain::trail_mode::spec::MAX_SLOPE_DEG;
use pyren3d_terrain::trail_mode::speed::{FreeRunner, Terrain, WalkPath};

type Point = [f64; 2];

fn between(a: Point, b: Point, t: f64) -> Point {
    [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]
}

fn clear(world: &impl Terrain, a: Point, b: Point) -> bool {
    if world.wall_hit(a, b).is_some() {
        return false;
    }
    let dir = (b[0] - a[0]).atan2(b[1] - a[1]).to_degrees();
    // Leave room for steps between samples and for rounding near cell edges.
    let limit = (MAX_SLOPE_DEG - 1.).to_radians().tan();
    let n = (distance(a, b) * 4.).ceil().max(1.) as usize;
    (0..=n).all(|i| {
        let [x, y] = between(a, b, i as f64 / n as f64);
        world.in_bounds(x, y)
            && world.height(x, y).is_some()
            && !world.in_water(x, y)
            && !world.in_glacier(x, y)
            && world
                .slope_along(x, y, dir)
                .is_some_and(|s| s.abs() <= limit)
    })
}

/// Rejoin the same leg within 12 m. Shift the bend along a contour so
/// both halves gain height, even on an oblique approach.
pub(crate) fn switchback(
    world: &impl Terrain,
    a: Point,
    b: Point,
    allowed: impl Fn(&[Point]) -> bool,
) -> Option<[Point; 2]> {
    let len = distance(a, b);
    let mut reach = len.min(12.);
    // Always try the original leg, even between closely spaced updates.
    // The 5 cm limit only bounds further subdivision.
    if len <= 1e-6 {
        return None;
    }
    loop {
        let join = if reach == len {
            b
        } else {
            between(a, b, reach / len)
        };
        let [x, y] = between(a, join, 0.5);
        let gx = world.slope_along(x, y, 90.)?;
        let gy = world.slope_along(x, y, 0.)?;
        let grade = gx.hypot(gy);
        if grade > 0. {
            for factor in [0.25, 0.5, 0.75, 1., 1.5, 2.] {
                for side in [-1., 1.] {
                    let k = side * factor * reach / grade;
                    let turn = [x - gy * k, y + gx * k];
                    if clear(world, a, turn)
                        && clear(world, turn, join)
                        && allowed(&[a, turn, join])
                    {
                        return Some([turn, join]);
                    }
                }
            }
        }
        reach *= 0.5;
        if reach < 0.05 {
            return None;
        }
    }
}

pub(crate) fn reroute(
    world: &impl Terrain,
    walk: &WalkPath,
    before: &FreeRunner,
    route: &mut Vec<Point>,
    allowed: impl Fn(&[Point]) -> bool,
) -> Option<Vec<Point>> {
    let mut line = walk.resume_line(before)?;
    let [turn, join] = switchback(world, line[0], line[1], allowed)?;
    // Keep the travelled prefix for the HUD profile and distance bar.
    // Only the remaining legs go back to the walker.
    let prefix = route.len().checked_sub(line.len() - 1)?;
    route.truncate(prefix);
    if route.last() == Some(&line[0]) {
        route.pop();
    }
    if join != line[1] {
        line.insert(1, join);
    }
    line.insert(1, turn);
    route.extend_from_slice(&line);
    Some(line)
}

#[cfg(test)]
mod tests {
    use super::*;
    use pyren3d_terrain::trail_mode::speed::{free_step_with, Blocked, RunKeys};
    use pyren3d_terrain::{decode_u16_le, ground_height, TileId, TileIndex};
    use std::collections::HashMap;

    struct Ground<F>(F);
    impl<F: Fn(f64, f64) -> Option<f32>> Terrain for Ground<F> {
        fn height(&self, x: f64, y: f64) -> Option<f32> {
            self.0(x, y)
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
    }

    fn walk(world: &impl Terrain, a: Point, b: Point) {
        assert!(traverse(world, a, b).0 > 0);
    }

    fn traverse(world: &impl Terrain, a: Point, b: Point) -> (usize, f64) {
        let mut max_grade = 0.0_f64;
        let mut turns = 0;
        let mut runner = FreeRunner::new(a[0], a[1], 0.);
        let mut path = WalkPath::default();
        let mut route = vec![a, b];
        path.start(&mut runner, route.clone());
        let keys = RunKeys {
            forward: true,
            ..Default::default()
        };
        for _ in 0..10000 {
            let Some((heading, remaining)) = path.steering(&runner) else {
                break;
            };
            assert_eq!(runner.target, Some(b));
            let before = runner;
            let step = free_step_with(
                &mut runner,
                keys,
                heading,
                None,
                0.1,
                world,
                |_, _, _, _| (remaining / 0.1).min(1.),
            );
            max_grade = max_grade.max(runner.slope.value().abs());
            path.commit_step(&mut runner, step);
            if let Some(block) = runner.blocked {
                assert!(matches!(block, Blocked::Slope(_)));
                assert_eq!(step, 0.);
                let line = reroute(world, &path, &before, &mut route, |_| true)
                    .unwrap_or_else(|| panic!("no detour at {:?}", [runner.x, runner.y]));
                runner.blocked = None;
                path.start(&mut runner, line);
                turns += 1;
            }
        }
        assert_eq!(route.first(), Some(&a));
        assert_eq!(route.last(), Some(&b));
        assert!(turns < 100);
        assert!(runner.target.is_none() && distance([runner.x, runner.y], b) < 1e-6);
        (turns, max_grade)
    }

    #[test]
    fn unavailable_detour_keeps_the_original_route() {
        let hill = Ground(|x: f64, _| Some((1.8 * x) as f32));
        let mut runner = FreeRunner::new(0., 0., 0.);
        let mut path = WalkPath::default();
        let original = vec![[0., 0.], [8., 0.], [8., 10.]];
        let mut route = original.clone();
        path.start(&mut runner, route.clone());
        assert!(reroute(&hill, &path, &runner, &mut route, |_| false).is_none());
        assert_eq!(original, route);
    }

    #[test]
    fn follow_rejoins_the_same_bend_after_a_steep_shortcut() {
        let hill = Ground(|x: f64, _| Some((1.8 * x) as f32));
        let mut f = crate::adventure_follow::Follow::start("a", [0., 0.], [8., 0.]).unwrap();
        assert!(f.observe(Some([8., 10.])));
        assert!(f.detour(&hill, [0., 0.]));
        let (heading, len) = f.steering([0., 0.]).unwrap();
        let turn = [
            len * heading.to_radians().sin(),
            len * heading.to_radians().cos(),
        ];
        assert!(clear(&hill, [0., 0.], turn) && clear(&hill, turn, [8., 0.]));
        assert!(f.steering(turn).is_some());
        assert_eq!(f.steering([8., 0.]), Some((0., 8.)));
    }

    #[test]
    fn steep_oblique_approach_in_both_directions() {
        let hill = Ground(|x: f64, _| Some((1.8 * x) as f32));
        walk(&hill, [0., 0.], [20., 8.]);
        walk(&hill, [20., 8.], [0., 0.]);
        assert_eq!(
            switchback(&Ground(|_, _| None), [0., 0.], [20., 8.], |_| true),
            None
        );
    }

    fn follow_leg(world: &impl Terrain, here: Point, samples: &[Point]) -> bool {
        let peer = samples[0];
        let mut follow = crate::adventure_follow::Follow::start("leader", here, peer).unwrap();
        for &sample in &samples[1..] {
            assert!(follow.observe(Some(sample)));
        }
        let keys = RunKeys {
            forward: true,
            ..Default::default()
        };
        let mut runner = FreeRunner::new(here[0], here[1], 0.);
        let mut repaired = false;
        for _ in 0..500 {
            let at = [runner.x, runner.y];
            let Some((dir, remaining)) = follow.steering(at) else {
                break;
            };
            free_step_with(&mut runner, keys, dir, None, 0.1, world, |_, _, _, _| {
                (remaining / 0.1).min(1.)
            });
            if let Some(reason) = runner.blocked {
                assert!(matches!(reason, Blocked::Slope(_)));
                assert!(follow.detour(world, at), "no detour at {at:?}");
                repaired = true;
            }
        }
        let peer = *samples.last().unwrap();
        assert!(distance([runner.x, runner.y], peer) <= 2.01);
        repaired
    }

    #[test]
    fn follow_finishes_the_bend_and_repairs_a_short_crossing() {
        let hill = Ground(|x: f64, _| Some((1.8 * x) as f32));
        let bend = [0., 0.008];
        let mut f = crate::adventure_follow::Follow::start("a", [0., 0.], bend).unwrap();
        assert!(f.observe(Some([0.03, 0.008])));
        assert!(f.observe(Some([0.03, 4.])));
        assert_eq!(f.steering([0., 0.]), Some((0., 0.008)));
        assert!(follow_leg(&hill, bend, &[[0.03, 0.008], [0.03, 4.]]));
        assert!(switchback(&hill, bend, [0.03, 0.008], |_| false).is_none());
        assert!(switchback(&hill, bend, bend, |_| true).is_none());
    }

    #[test]
    #[ignore = "requires generated Maladeta tiles"]
    fn crabioules_and_delayed_aneto_tile() {
        struct Tiles {
            layout: pyren3d_terrain::QuadtreeLayout,
            heights: HashMap<TileId, Vec<u16>>,
        }
        impl Terrain for Tiles {
            fn height(&self, x: f64, y: f64) -> Option<f32> {
                ground_height(&self.layout, &self.heights, x, y)
            }
            fn height_and_level(&self, x: f64, y: f64) -> Option<(f32, u32)> {
                pyren3d_terrain::ground_height_and_level(&self.layout, &self.heights, x, y)
            }
            fn height_pair(&self, points: [Point; 2]) -> Option<[f32; 2]> {
                pyren3d_terrain::common_ground_heights(&self.layout, &self.heights, points)
                    .map(|(h, _)| h)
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
        }
        let index: TileIndex =
            serde_json::from_slice(&std::fs::read("../../data/tiles/maladeta/index.json").unwrap())
                .unwrap();
        let mut world = Tiles {
            layout: index.layout(),
            heights: HashMap::new(),
        };
        let projection = world.layout.projection;
        let point = |lon, lat| Point::from(projection.to_local(lon, lat));
        let load = |id: TileId| {
            let bytes = std::fs::read(format!("../../data/tiles/maladeta/{id}.u16")).unwrap();
            decode_u16_le(&bytes, index.samples.pow(2) as usize).unwrap()
        };
        // Tour de l'Aneto. With just one fine tile, independent point
        // samples used to turn a gentle crossing into an 85 degree drop.
        let a = point(0.70820, 42.68269);
        let b = point(0.70800, 42.68245);
        for y in [9, 10] {
            let id = TileId { level: 4, x: 14, y };
            world.heights.insert(id, load(id));
        }
        for y in [19, 20] {
            let id = TileId { level: 5, x: 28, y };
            world.heights.insert(id, load(id));
            for (from, to) in [(a, b), (b, a)] {
                let (turns, grade) = traverse(&world, from, to);
                assert_eq!(turns, 0);
                assert!(grade < 0.5, "phantom grade {grade} on the Tour de l'Aneto");
            }
            world.heights.remove(&id);
        }
        // Crabioules. Cover both sides of the damaged area and leave
        // enough terrain for real switchbacks on the alpine path.
        let path = [
            point(0.53159, 42.70203),
            point(0.53116, 42.70216),
            point(0.53094, 42.70231),
        ];
        for level in 4..=6 {
            for x in [9, 10] {
                for y in [46, 47] {
                    let id = TileId {
                        level,
                        x: x >> (6 - level),
                        y: y >> (6 - level),
                    };
                    world.heights.entry(id).or_insert_with(|| load(id));
                }
            }
            for leg in path.windows(2) {
                traverse(&world, leg[0], leg[1]);
                traverse(&world, leg[1], leg[0]);
            }
        }
    }

    #[test]
    #[ignore = "requires generated Maladeta tiles"]
    fn col_de_pinata_towards_maupas() {
        let index: TileIndex =
            serde_json::from_slice(&std::fs::read("../../data/tiles/maladeta/index.json").unwrap())
                .unwrap();
        let layout = index.layout();
        let trails =
            pyren3d_terrain::parse_trails(include_str!("../assets/trails.geojson")).unwrap();
        let way = trails.iter().find(|t| t.osm_id == 121016642).unwrap();
        // The bends just south of the pass repeatedly cross the same edge.
        let trail: Vec<Point> = way.coords[3..=17]
            .iter()
            .map(|&(lon, lat)| layout.projection.to_local(lon, lat).into())
            .collect();
        let mut tiles = HashMap::new();
        for (level, east, y) in [(4, 6, 12), (5, 12, 25), (6, 24, 51)] {
            for x in [east - 1, east] {
                let id = TileId { level, x, y };
                let data = std::fs::read(format!("../../data/tiles/maladeta/{id}.u16")).unwrap();
                let heights = decode_u16_le(&data, index.samples.pow(2) as usize).unwrap();
                assert!(!heights.contains(&index.nodata), "missing posts in {id}");
                tiles.insert(id, heights);
            }
            let world = Ground(|x, y| ground_height(&layout, &tiles, x, y));
            for leg in trail.windows(2) {
                assert!(clear(&world, leg[0], leg[1]), "level {level} at {leg:?}");
            }
        }
    }

    #[test]
    #[ignore = "requires generated Maladeta tiles"]
    fn pic_penjat() {
        let index: TileIndex =
            serde_json::from_slice(&std::fs::read("../../data/tiles/maladeta/index.json").unwrap())
                .unwrap();
        let layout = index.layout();
        let mut tiles = HashMap::new();
        for x in 39..=40 {
            for y in 49..=50 {
                let id = TileId { level: 6, x, y };
                let data = std::fs::read(format!("../../data/tiles/maladeta/{id}.u16")).unwrap();
                tiles.insert(
                    id,
                    decode_u16_le(&data, index.samples.pow(2) as usize).unwrap(),
                );
            }
        }
        let world = Ground(|x, y| ground_height(&layout, &tiles, x, y));
        // Sparse presence updates pointed straight across a steep bend.
        let here = [2524.3, 5666.];
        let heading = 239_f64.to_radians();
        let peer = [here[0] + 8. * heading.sin(), here[1] + 8. * heading.cos()];
        assert!(follow_leg(&world, here, &[peer]));
        // Recorded stops, two samples straddling each turn and the leader beyond the gap.
        for [start, bend, exit, ahead] in [
            [
                [2541.542556, 5596.147813],
                [2541.535766, 5596.141023],
                [2541.506665, 5596.147601],
                [2540.698760, 5598.250457],
            ],
            [
                [2437.959190, 5664.060766],
                [2437.957113, 5664.066558],
                [2437.914998, 5664.060004],
                [2435.781848, 5663.295049],
            ],
            [
                [2430.178687, 5661.285736],
                [2430.171038, 5661.282993],
                [2430.145623, 5661.298812],
                [2429.380840, 5663.417059],
            ],
            [
                [2400.894197, 5669.233155],
                [2400.886963, 5669.230570],
                [2400.870943, 5669.256079],
                [2400.110339, 5671.383917],
            ],
            [
                [2397.046251, 5687.862737],
                [2397.045589, 5687.870297],
                [2397.025361, 5687.895329],
                [2395.029989, 5686.850008],
            ],
            [
                [2377.924825, 5680.963346],
                [2377.917254, 5680.961878],
                [2377.887052, 5680.979498],
                [2377.454967, 5683.211772],
            ],
        ] {
            follow_leg(&world, start, &[bend, exit, ahead]);
        }
        // Recorded position at the first refusal on the direct summit leg.
        walk(
            &world,
            [2558.503247619356, 5597.020109849172],
            [2250.19, 5751.37],
        );
    }
}
