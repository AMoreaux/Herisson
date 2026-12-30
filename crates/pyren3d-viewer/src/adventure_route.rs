//! Keep the travelled prefix when the live GPS needs another switchback.
pub(crate) use pyren3d_terrain::trail_mode::gps::switchback;
use pyren3d_terrain::trail_mode::speed::{FreeRunner, Terrain, WalkPath};

type Point = [f64; 2];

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
    use pyren3d_terrain::aventure_atlas::distance;
    use pyren3d_terrain::trail_mode::gps::{clear_leg, plan_access};
    use pyren3d_terrain::trail_mode::spec::MAX_SLOPE_DEG;
    use pyren3d_terrain::trail_mode::speed::{check_step, free_step_with, Blocked, RunKeys};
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
        traverse_route(world, &[a, b])
    }

    fn traverse_route(world: &impl Terrain, points: &[Point]) -> (usize, f64) {
        let a = points[0];
        let b = *points.last().unwrap();
        let mut bends = points[1..points.len() - 1].iter().peekable();
        let mut max_grade = 0.0_f64;
        let mut turns = 0;
        let mut runner = FreeRunner::new(a[0], a[1], 0.);
        let mut path = WalkPath::default();
        let mut route = points.to_vec();
        path.start(&mut runner, route.clone());
        let keys = RunKeys {
            forward: true,
            ..Default::default()
        };
        // At the exposed walking pace, the 345 m Pic Penjat approach takes
        // about 25,600 steps of 0.1 s on the permanent northern grid.
        for _ in 0..30_000 {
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
            bends.next_if(|&&p| distance([runner.x, runner.y], p) < 1e-6);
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
        assert_eq!(bends.next(), None, "missed a waypoint on {points:?}");
        assert!(turns < 100);
        assert!(
            runner.target.is_none() && distance([runner.x, runner.y], b) < 1e-6,
            "stopped at {:?} on {a:?} to {b:?} after {turns} turns",
            [runner.x, runner.y]
        );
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
    fn planned_switchbacks_keep_the_intermediate_trail() {
        let hill = Ground(|x: f64, _| Some((1.8 * x) as f32));
        let trail = [[8., 0.], [8., 8.], [8., 16.]];
        let mut line = vec![[0., 0.], trail[0], trail[1], trail[2], [0., 16.]];
        plan_access(&hill, &mut line, |_| true);
        assert!(line.windows(trail.len()).any(|leg| leg == trail));
        assert_eq!(line.first(), Some(&[0., 0.]));
        assert_eq!(line.last(), Some(&[0., 16.]));
        assert_eq!(traverse_route(&hill, &line).0, 0);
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
        assert!(clear_leg(&hill, [0., 0.], turn) && clear_leg(&hill, turn, [8., 0.]));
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
    fn crabioules_guidance_on_adventure_reference() {
        let index: TileIndex =
            serde_json::from_slice(&std::fs::read("../../data/tiles/maladeta/index.json").unwrap())
                .unwrap();
        let layout = index.layout();
        let trails =
            pyren3d_terrain::parse_trails(include_str!("../assets/trails.geojson")).unwrap();
        let way = trails.iter().find(|t| t.osm_id == 793538869).unwrap();
        let mut path: Vec<Point> = way.coords[175..=177]
            .iter()
            .map(|&(lon, lat)| layout.projection.to_local(lon, lat).into())
            .collect();
        let mut heights = HashMap::new();
        for (level, cols, rows) in [
            (4, 2..=2, 11..=11),
            (5, 4..=5, 23..=23),
            (6, 9..=10, 46..=47),
        ] {
            for x in cols {
                for y in rows.clone() {
                    let id = TileId { level, x, y };
                    let data =
                        std::fs::read(format!("../../data/tiles/maladeta/{id}.u16")).unwrap();
                    heights.insert(
                        id,
                        decode_u16_le(&data, index.samples.pow(2) as usize).unwrap(),
                    );
                }
            }
        }
        let world = Ground(|x, y| {
            pyren3d_terrain::aventure::reference_height(&layout, &heights, x, y)
                .map(|height| height as f32)
        });
        // The coarser DEM also reaches the goal, but misses the repaired
        // crest by over 50 m and needs only one turn in either direction.
        for (&[x, y], expected) in path.iter().zip([3013.1, 3025.4, 3050.3]) {
            let h = world.height(x, y).unwrap();
            assert!((h - expected).abs() < 0.1, "height {h} at {x}, {y}");
        }
        for _ in 0..2 {
            let (turns, _) = traverse_route(&world, &path);
            assert!(turns > 1, "only {turns} switchbacks on {path:?}");
            path.reverse();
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
                assert!(
                    clear_leg(&world, leg[0], leg[1]),
                    "level {level} at {leg:?}"
                );
            }
        }
    }

    fn bundled_ground() -> (pyren3d_terrain::LocalProjection, impl Terrain) {
        use pyren3d_terrain::{QuadtreeLayout, Wgs84Bounds};
        let layout = QuadtreeLayout::for_bounds(
            Wgs84Bounds {
                west: 0.5,
                east: 0.73,
                south: 42.57,
                north: 42.75,
            },
            64,
            Some(4),
            30.,
        )
        .unwrap();
        // All legs are covered by the bundled tiles, even on a level-four
        // layout with no downloaded terrain in its cache.
        let tiles = HashMap::new();
        let projection = layout.projection;
        let world = Ground(move |x, y| {
            pyren3d_terrain::aventure::reference_height(&layout, &tiles, x, y)
                .map(|height| height as f32)
        });
        (projection, world)
    }

    #[test]
    fn adventure_guidance_before_fine_tiles_arrive() {
        let (projection, world) = bundled_ground();
        let trails =
            pyren3d_terrain::parse_trails(include_str!("../assets/trails.geojson")).unwrap();
        // The regional DEM alone would reverse both Tempestades and the Tour de l'Aneto.
        for (id, legs, rise_m, needs_turns) in [
            (583567603, 61..=62, 38.87, false),  // Tempestades
            (188485326, 4..=5, -6.01, false),    // Tour de l'Aneto
            (121016642, 3..=17, 3.63, false),    // Col de Pinata
            (793538869, 175..=177, 37.19, true), // Crabioules
        ] {
            let way = trails.iter().find(|t| t.osm_id == id).unwrap();
            let mut line: Vec<Point> = way.coords[legs]
                .iter()
                .map(|&(lon, lat)| projection.to_local(lon, lat).into())
                .collect();
            let h = |[x, y]: Point| world.height(x, y).unwrap();
            let rise = h(*line.last().unwrap()) - h(line[0]);
            assert!((rise - rise_m).abs() < 0.1, "way {id} rises {rise} m");
            for _ in 0..2 {
                let turns = traverse_route(&world, &line).0;
                assert_eq!(turns > 0, needs_turns, "{turns} turns on way {id}");
                line.reverse();
            }
        }
        // The old DEM sent the walker downhill into the face near Maupas.
        let [x, y] = [-5455.31544, 4498.49949];
        assert!(matches!(
            check_step(&world, x, y, x - 0.05, y - 0.05, 225.),
            Err(Blocked::Slope(deg)) if deg > MAX_SLOPE_DEG
        ));
        penjat_approach(&world);
    }

    #[test]
    fn gps_plans_the_basa_del_onso_access_in_both_directions() {
        let (_, world) = bundled_ground();
        // The last 184 m from the trail to the Basa del Onso shoreline
        // include an eight-metre section just above the walking limit.
        let trail = [2679.4044479220984, 1983.998016575864];
        let bank = [2713.2932842687273, 1803.3301348055593];
        for direct in [[trail, bank], [bank, trail]] {
            assert!(traverse_route(&world, &direct).0 > 0);
            let mut line = direct.to_vec();
            plan_access(&world, &mut line, |_| false);
            assert_eq!(line, direct);
            plan_access(&world, &mut line, |_| true);
            assert!(line.len() > direct.len());
            assert_eq!(line.first(), direct.first());
            assert_eq!(line.last(), direct.last());
            assert_eq!(traverse_route(&world, &line).0, 0);
        }
    }

    #[test]
    fn pic_penjat_gps_anticipates_every_switchback() {
        let (_, world) = bundled_ground();
        let mut line = PENJAT.to_vec();
        plan_access(&world, &mut line, |_| true);
        assert!(line.len() > PENJAT.len());
        assert_eq!(traverse_route(&world, &line).0, 0);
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
        penjat_approach(&world);
    }

    // Recorded position at the first refusal on the direct summit leg.
    const PENJAT: [Point; 2] = [[2558.503247619356, 5597.020109849172], [2250.19, 5751.37]];

    fn penjat_approach(world: &impl Terrain) {
        // Sparse presence updates pointed straight across a steep bend.
        let here = [2524.3, 5666.];
        let heading = 239_f64.to_radians();
        let peer = [here[0] + 8. * heading.sin(), here[1] + 8. * heading.cos()];
        assert!(follow_leg(world, here, &[peer]));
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
            follow_leg(world, start, &[bend, exit, ahead]);
        }
        walk(world, PENJAT[0], PENJAT[1]);
    }
}
