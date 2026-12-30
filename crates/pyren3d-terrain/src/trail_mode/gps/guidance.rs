//! Local switchbacks for GPS approaches and live guidance.
//! A detour never replaces the movement and gear checks at each step.
use crate::aventure_atlas::distance;
use crate::trail_mode::spec::MAX_SLOPE_DEG;
use crate::trail_mode::speed::{check_step, Blocked, Terrain};

type Point = [f64; 2];

fn between(a: Point, b: Point, t: f64) -> Point {
    [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]
}

/// Require a dry, walkable leg with a margin on the slope limit.
pub fn clear(world: &impl Terrain, a: Point, b: Point) -> bool {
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
pub fn switchback(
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

/// Stop just short of the first steep step. A missing tile or boundary
/// must never be treated as a slope to bypass.
fn before_slope(world: &impl Terrain, start: Point, end: Point) -> Option<Point> {
    let dir = (end[0] - start[0]).atan2(end[1] - start[1]).to_degrees();
    // At Pic Penjat even a 25 cm interval misses a brief refusal on a
    // triangle boundary. Check the same 10 cm steps as the walking tests.
    let n = (distance(start, end) * 10.).ceil() as usize;
    let mut here = start;
    for step in 1..=n {
        let next = between(start, end, step as f64 / n as f64);
        match check_step(world, here[0], here[1], next[0], next[1], dir) {
            Ok(()) => here = next,
            Err(Blocked::Slope(_)) => return Some(here),
            Err(_) => return None,
        }
    }
    None
}

/// Plan the first and last GPS legs, where the graph joins a trail to a
/// destination by a straight segment. Keep every original waypoint. An
/// unresolved obstacle stays on the route for the normal live checks.
pub fn plan_access(
    world: &impl Terrain,
    line: &mut Vec<Point>,
    allowed: impl Fn(&[Point]) -> bool,
) {
    if line.len() < 2 {
        return;
    }
    // Insert at the end first to keep the starting indices valid.
    let last = line.len() - 2;
    for i in std::iter::once(last).chain((last != 0).then_some(0)) {
        let mut start = line[i];
        let end = line[i + 1];
        let mut bends = Vec::new();
        // Bound planning work on long cliffs, with enough turns for the
        // full Pic Penjat approach. Live guidance can still adapt.
        for _ in 0..32 {
            let Some(here) = before_slope(world, start, end) else {
                break;
            };
            let Some([turn, join]) = switchback(world, here, end, &allowed) else {
                break;
            };
            if here != start {
                bends.push(here);
            }
            bends.push(turn);
            if join == end {
                break;
            }
            bends.push(join);
            start = join;
        }
        if !bends.is_empty() {
            line.splice(i + 1..i + 1, bends);
        }
    }
}
