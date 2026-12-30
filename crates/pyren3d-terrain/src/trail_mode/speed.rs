//! Course libre: Tobler × 2 speed model, slope sampling and smoothing, the
//! refusal rules (50° up and down, edge of the data) and one step of
//! the runner. Au sol (US-05, `crate::ground`) is not touched (decision 26).
//!
//! Heading follows the viewer: 0° is north, 90° is east; forward is
//! `(sin h, cos h)` in local `(east, north)` metres.

use super::exposed::{self, Exposure};
use super::spec::*;
use super::tread::Bed;

// Elevations are f32. On a 50° plane, rounding the two metre-spaced
// samples at 2,500 m can give a reading of 50.00045°.
pub(crate) const SLOPE_TOLERANCE_DEG: f64 = 0.001;

/// Tobler's hiking speed, km/h, for a slope `s = tan(angle)` (positive climbs).
pub fn tobler_kmh(s: f64) -> f64 {
    TOBLER_BASE_KMH * (-TOBLER_DECAY * (s + TOBLER_OFFSET).abs()).exp()
}

/// Runner pace on a slope, m/s: Tobler × 2, the 0.84 m/s floor, Shift × 1.5
/// capped at 5 m/s, then × 0.7 on a glacier and × 0.5 backward.
pub fn runner_speed(s: f64, run: bool, glacier: bool, back: bool) -> f64 {
    let mut v = (tobler_kmh(s) * TRAIL_TOBLER_FACTOR / 3.6).max(TRAIL_SPEED_FLOOR_MPS);
    if run {
        v = (v * TRAIL_SHIFT_FACTOR).min(TRAIL_SPEED_CAP_MPS);
    }
    if glacier {
        v *= GLACIER_FACTOR;
    }
    if back {
        v *= BACK_FACTOR;
    }
    v
}

/// Water overrides both slope and glacier speed in Contemplatif.
pub(super) fn swim_speed(run: bool, back: bool) -> f64 {
    let v = if run { 1.25 } else { 0.85 };
    v * if back { BACK_FACTOR } else { 1.0 }
}

/// Replay of a track without timestamps (decision 24): Tobler × 2 along the
/// track slope, no Shift, with the same floor.
pub fn estimated_track_speed(s: f64) -> f64 {
    runner_speed(s, false, false, false)
}

/// Slope `tan` along `dir_deg` at `(x, y)`, from the DEM at ±1 m.
pub fn slope_along(
    x: f64,
    y: f64,
    dir_deg: f64,
    sample: &impl Fn(f64, f64) -> Option<f32>,
) -> Option<f64> {
    slope_from_pair(x, y, dir_deg, None, |[[ax, ay], [bx, by]]| {
        Some([sample(ax, ay)?, sample(bx, by)?])
    })
}

pub(crate) fn slope_from_pair(
    x: f64,
    y: f64,
    dir_deg: f64,
    bed: Option<Bed>,
    sample: impl FnOnce([[f64; 2]; 2]) -> Option<[f32; 2]>,
) -> Option<f64> {
    // The metre-long probes would otherwise reach both banks when facing
    // across a narrow path. Keep the denominator in metres of actual travel.
    let points = if let Some(bed) = bed {
        bed.probe(dir_deg, SLOPE_PROBE_M)
    } else {
        let h = dir_deg.to_radians();
        let (dx, dy) = (h.sin() * SLOPE_PROBE_M, h.cos() * SLOPE_PROBE_M);
        [[x + dx, y + dy], [x - dx, y - dy]]
    };
    let [ahead, behind] = sample(points)?;
    Some(f64::from(ahead - behind) / (2.0 * SLOPE_PROBE_M))
}

/// Exponential smoothing of the slope (time constant 0.5 s).
#[derive(Clone, Copy, Debug, Default, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct SlopeSmoother {
    value: Option<f64>,
    #[serde(default, skip_serializing_if = "super::grade::GradeWindow::is_empty")]
    path: super::grade::GradeWindow,
}

impl SlopeSmoother {
    pub fn reset(&mut self) {
        *self = Self::default();
    }

    pub fn value(&self) -> f64 {
        self.value.unwrap_or(0.0)
    }

    pub fn push(&mut self, s: f64, dt: f64) -> f64 {
        let next = match self.value {
            Some(previous) if dt > 0.0 => {
                let keep = (-dt / SLOPE_SMOOTH_S).exp();
                s + (previous - s) * keep
            }
            Some(previous) => previous,
            None => s,
        };
        self.value = Some(next);
        next
    }
}

/// Why a step is refused.
#[derive(Clone, Copy, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
pub enum Blocked {
    Wall,
    /// Steeper than 50° along the movement; degrees, negative downhill.
    Slope(f64),
    Edge,
}

impl Blocked {
    /// The pill text.
    pub fn message(self) -> String {
        match self {
            Blocked::Slope(deg) if deg < 0.0 => {
                format!("Pente trop raide ({:.0}°, descente)", deg.abs())
            }
            Blocked::Slope(deg) => format!("Pente trop raide ({deg:.0}°)"),
            Blocked::Wall => "Mur du refuge".to_string(),
            Blocked::Edge => "Limite de la carte".to_string(),
        }
    }

    /// Short key for `pyren3dTrailInfo`.
    pub fn key(self) -> &'static str {
        match self {
            Blocked::Slope(deg) if deg < 0.0 => "slope-down",
            Blocked::Slope(_) => "slope-up",
            Blocked::Wall => "wall",
            Blocked::Edge => "edge",
        }
    }
}

/// What the free run can ask the world.
pub trait Terrain {
    /// Recover a position inside a building from a save or a late terrain load.
    fn outside_walls(&self, position: [f64; 2]) -> [f64; 2] {
        position
    }
    /// First wall contact as a fraction of this movement segment.
    fn wall_hit(&self, _from: [f64; 2], _to: [f64; 2]) -> Option<f64> {
        None
    }
    fn height(&self, x: f64, y: f64) -> Option<f32>;
    /// Only the walking surface itself, independent of guidance and proximity.
    fn trail_bed(&self, _x: f64, _y: f64) -> Option<Bed> {
        None
    }
    /// Grid of the current altitude for the rolling grade. Static surfaces
    /// keep the same reference for the entire walk.
    fn height_and_level(&self, x: f64, y: f64) -> Option<(f32, u32)> {
        self.height(x, y).map(|height| (height, 0))
    }
    /// Probe the original hillside, without picking up a neighbouring path.
    /// On a tread, the caller has already projected the sample onto its axis.
    fn probe_height_and_level(&self, x: f64, y: f64) -> Option<(f32, u32)> {
        self.height_and_level(x, y)
    }
    /// Streaming terrain must measure both ends of a slope on the same grid.
    fn height_pair(&self, [[ax, ay], [bx, by]]: [[f64; 2]; 2]) -> Option<[f32; 2]> {
        Some([
            self.probe_height_and_level(ax, ay)?.0,
            self.probe_height_and_level(bx, by)?.0,
        ])
    }
    /// The DEM may describe a stream bed or cliff under a level walkway.
    fn on_deck(&self, _x: f64, _y: f64) -> bool {
        false
    }
    fn slope_along(&self, x: f64, y: f64, dir_deg: f64) -> Option<f64> {
        if self.on_deck(x, y) {
            return Some(0.);
        }
        slope_from_pair(x, y, dir_deg, self.trail_bed(x, y), |points| {
            self.height_pair(points)
        })
    }
    fn in_bounds(&self, x: f64, y: f64) -> bool;
    fn in_water(&self, x: f64, y: f64) -> bool;
    fn in_glacier(&self, x: f64, y: f64) -> bool;
}

fn check_coverage(terrain: &impl Terrain, x: f64, y: f64) -> Result<(), Blocked> {
    if terrain.in_bounds(x, y) && terrain.height(x, y).is_some() {
        Ok(())
    } else {
        Err(Blocked::Edge)
    }
}

/// Checks a step from `(x, y)` to `(tx, ty)` along `dir_deg`.
pub fn check_step(
    terrain: &impl Terrain,
    x: f64,
    y: f64,
    tx: f64,
    ty: f64,
    dir_deg: f64,
) -> Result<(), Blocked> {
    check_coverage(terrain, tx, ty)?;
    // Do not treat noise in the lake DEM as a cliff. The bank is
    // checked in both directions, including the first step onto land.
    if terrain.in_water(tx, ty) && terrain.in_water(x, y) {
        return Ok(());
    }
    if let Some(s) = terrain.slope_along(tx, ty, dir_deg) {
        let deg = s.atan().to_degrees();
        if deg.abs() > MAX_SLOPE_DEG + SLOPE_TOLERANCE_DEG {
            return Err(Blocked::Slope(deg));
        }
    }
    Ok(())
}

/// Whether a point may hold the runner (start point, sub-mode switch).
pub fn valid_start(terrain: &impl Terrain, x: f64, y: f64) -> bool {
    if !terrain.in_bounds(x, y) || terrain.height(x, y).is_none() {
        return false;
    }
    if terrain.in_water(x, y) {
        return true;
    }
    [0.0, 45.0, 90.0, 135.0].iter().all(|&dir| {
        terrain
            .slope_along(x, y, dir)
            .is_none_or(|s| s.atan().to_degrees().abs() <= MAX_SLOPE_DEG + SLOPE_TOLERANCE_DEG)
    })
}

/// Start point of the free run: `(x, y)` when valid, else the nearest valid
/// point within 50 m (rings of 5 m, 16 directions), else `None` (the caller
/// then tries the nearest trail point).
pub fn find_start(terrain: &impl Terrain, x: f64, y: f64) -> Option<(f64, f64)> {
    if valid_start(terrain, x, y) {
        return Some((x, y));
    }
    let mut r = 5.0;
    while r <= START_SEARCH_M + 1e-9 {
        for k in 0..16 {
            let a = f64::from(k) * std::f64::consts::TAU / 16.0;
            let (px, py) = (x + r * a.sin(), y + r * a.cos());
            if valid_start(terrain, px, py) {
                return Some((px, py));
            }
        }
        r += 5.0;
    }
    None
}

/// Keys of the free run, by physical position.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct RunKeys {
    pub forward: bool,
    pub back: bool,
    pub left: bool,
    pub right: bool,
    pub run: bool,
}

impl RunKeys {
    pub fn from_codes<'a>(codes: impl IntoIterator<Item = &'a str>) -> Self {
        let w = crate::ground::WalkKeys::from_codes(codes);
        Self {
            forward: w.forward,
            back: w.back,
            left: w.left,
            right: w.right,
            run: w.run,
        }
    }

    /// `(right, forward)`, opposite keys cancel.
    pub fn axes(self) -> (f64, f64) {
        let axis = |p: bool, m: bool| f64::from(u8::from(p)) - f64::from(u8::from(m));
        (axis(self.right, self.left), axis(self.forward, self.back))
    }

    /// Direction asked, degrees, relative to the forward axis; `None` at rest.
    pub fn direction(self, course_deg: f64) -> Option<f64> {
        let (side, ahead) = self.axes();
        if side == 0.0 && ahead == 0.0 {
            return None;
        }
        Some(wrap_deg(course_deg + side.atan2(ahead).to_degrees()))
    }

    /// Going backward (toward the camera): half speed.
    pub fn backward(self) -> bool {
        self.axes().1 < 0.0
    }
}

/// Wraps to `[0, 360)`.
pub fn wrap_deg(deg: f64) -> f64 {
    deg.rem_euclid(360.0)
}

/// Signed shortest difference `to − from` in `(−180, 180]`.
pub fn delta_deg(from: f64, to: f64) -> f64 {
    let d = (to - from).rem_euclid(360.0);
    if d > 180.0 {
        d - 360.0
    } else {
        d
    }
}

/// Turns `heading` toward `target`: a half turn takes 0.25 s.
pub fn turn_toward(heading: f64, target: f64, dt: f64) -> f64 {
    let rate = 180.0 / TURN_S;
    let d = delta_deg(heading, target);
    let step = (rate * dt.max(0.0)).min(d.abs());
    wrap_deg(heading + step * d.signum())
}

/// State of the free runner.
#[derive(Clone, Copy, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct FreeRunner {
    pub x: f64,
    pub y: f64,
    /// Forward axis for manual input, independent of body and camera lag.
    pub course_deg: f64,
    /// Ground point selected in Découverte, in local east/north metres.
    pub target: Option<[f64; 2]>,
    /// Course with a short preview of the next bend.
    pub look_deg: f64,
    pub reversing: bool,
    /// Body heading, degrees.
    pub heading: f64,
    /// Speed of the last frame, m/s (0 when refused).
    pub speed: f64,
    /// Smoothed slope along the movement, `tan`.
    pub slope: SlopeSmoother,
    pub blocked: Option<Blocked>,
    pub on_glacier: bool,
    pub swimming: bool,
    /// Transient footing, recomputed from the terrain on the next step.
    #[serde(skip)]
    pub exposure: Exposure,
    /// Movement bearing, independent of body rotation and camera orientation.
    #[serde(skip)]
    pub motion_deg: Option<f64>,
}

impl FreeRunner {
    pub fn new(x: f64, y: f64, heading: f64) -> Self {
        Self {
            x,
            y,
            heading: wrap_deg(heading),
            course_deg: wrap_deg(heading),
            target: None,
            look_deg: wrap_deg(heading),
            reversing: false,
            speed: 0.0,
            slope: SlopeSmoother::default(),
            blocked: None,
            on_glacier: false,
            swimming: false,
            exposure: Exposure::None,
            motion_deg: None,
        }
    }

    /// Signed slope shown in the dock, degrees.
    pub fn slope_deg(&self) -> f64 {
        self.slope.value().atan().to_degrees()
    }

    /// Signed angle at the feet in the actual direction of travel. The
    /// body may still be turning or facing uphill on a backward step.
    pub fn local_slope_deg(&self, terrain: &impl Terrain) -> Option<f64> {
        if self.swimming {
            return None;
        }
        terrain
            .slope_along(self.x, self.y, self.motion_deg.unwrap_or(self.heading))
            .map(|s| s.atan().to_degrees())
    }
}

/// Intermediate bends live outside the copyable runner. The HUD and the
/// ground marker always see the final destination, even around a hairpin.
#[derive(Default)]
pub struct WalkPath {
    bends: Vec<[f64; 2]>,
    remaining: f64,
}

impl WalkPath {
    pub fn start(&mut self, runner: &mut FreeRunner, mut line: Vec<[f64; 2]>) {
        self.remaining = line
            .windows(2)
            .map(|w| (w[1][0] - w[0][0]).hypot(w[1][1] - w[0][1]))
            .sum();
        runner.target = line.pop().filter(|_| self.remaining > 1e-6);
        line.reverse();
        line.pop(); // The first point was the runner's current position.
        self.bends = line;
    }

    pub fn remaining(&self, runner: &FreeRunner) -> Option<f64> {
        runner.target.map(|_| self.remaining)
    }

    /// Signed distance along the active route to a nearby walker. Split at
    /// the current bend cursor so a switchback cannot move our own projection
    /// onto a neighbouring leg. Scan only the local portion in either direction.
    pub fn route_gap(
        &self,
        route: &[[f64; 2]],
        from: [f64; 2],
        peer: [f64; 2],
        radius: f64,
    ) -> Option<f64> {
        let next = route.len().checked_sub(self.bends.len() + 1)?;
        if next == 0 {
            return None;
        }
        let (past, ahead) = route.split_at(next);
        let mut best = (f64::INFINITY, 0.);
        let mut scan = |points: &mut dyn Iterator<Item = &[f64; 2]>, sign: f64| {
            let mut start = from;
            let mut travelled = 0.;
            for &end in points {
                let (q, offset) = super::snap::nearest_on_segment(peer, start, end);
                let along = travelled + (q[0] - start[0]).hypot(q[1] - start[1]);
                if offset < best.0 && along <= radius {
                    best = (offset, sign * along);
                }
                travelled += (end[0] - start[0]).hypot(end[1] - start[1]);
                if travelled >= radius {
                    break;
                }
                start = end;
            }
        };
        scan(&mut ahead.iter(), 1.);
        scan(&mut past.iter().rev(), -1.);
        // Off-route partners remain subject to the physical rope alone.
        (best.0 <= 3.).then_some(best.1)
    }

    /// Remaining GPS polyline, starting exactly at the current position.
    pub fn resume_line(&self, runner: &FreeRunner) -> Option<Vec<[f64; 2]>> {
        let goal = runner.target?;
        Some(
            std::iter::once([runner.x, runner.y])
                .chain(self.bends.iter().rev().copied())
                .chain(std::iter::once(goal))
                .collect(),
        )
    }

    /// The path supplies a direction and a distance cap, never a pace.
    /// Apply the step only after the physical and equipment checks succeed.
    pub fn steering(&self, runner: &FreeRunner) -> Option<(f64, f64)> {
        let goal = runner.target?;
        let [x, y] = self.bends.last().copied().unwrap_or(goal);
        let (dx, dy) = (x - runner.x, y - runner.y);
        Some((wrap_deg(dx.atan2(dy).to_degrees()), dx.hypot(dy)))
    }

    pub fn commit_step(&mut self, runner: &mut FreeRunner, moved: f64) {
        let Some((_, distance)) = self.steering(runner) else {
            return;
        };
        self.remaining = (self.remaining - moved).max(0.);
        if runner.blocked.is_some() || (distance <= 1e-6 && self.bends.pop().is_none()) {
            runner.target = None;
            runner.speed = 0.;
        }
    }

    pub fn advance(
        &mut self,
        runner: &mut FreeRunner,
        keys: RunKeys,
        dt: f64,
        terrain: &impl Terrain,
    ) -> f64 {
        let goal = runner.target;
        if goal.is_none() || keys.forward || keys.back || keys.left || keys.right {
            return free_step(runner, keys, runner.course_deg, None, dt, terrain);
        }
        if !dt.is_finite() || dt <= 0. {
            return 0.;
        }
        let mut left = dt;
        let mut distance = 0.;
        // Each iteration either ends this step or removes one bend. Even
        // repeated points at the same coordinates cannot stall the loop.
        while left > 0. {
            runner.target = self.bends.last().copied().or(goal);
            let step = timed_step(runner, keys, runner.course_deg, None, left, terrain);
            distance += step.distance;
            if runner.blocked.is_some() {
                break;
            }
            if runner.target.is_some() {
                runner.target = goal;
                break;
            }
            if self.bends.pop().is_none() {
                break;
            }
            runner.target = goal;
            left -= step.seconds;
            if left <= 0. {
                runner.speed = distance / dt;
            }
        }
        self.remaining = (self.remaining - distance).max(0.);
        distance
    }
}

#[derive(Default)]
struct Step {
    distance: f64,
    seconds: f64,
}

/// One frame of the free run. `guide` replaces the asked direction when the
/// runner follows a trail. Only the automated test drive supplies a nonzero
/// position correction. Manual movement always covers the computed step.
pub fn free_step(
    runner: &mut FreeRunner,
    keys: RunKeys,
    course_deg: f64,
    guide: Option<(f64, [f64; 2])>,
    dt: f64,
    terrain: &impl Terrain,
) -> f64 {
    timed_step(runner, keys, course_deg, guide, dt, terrain).distance
}

fn timed_step(
    runner: &mut FreeRunner,
    keys: RunKeys,
    course_deg: f64,
    guide: Option<(f64, [f64; 2])>,
    dt: f64,
    terrain: &impl Terrain,
) -> Step {
    let swimming = terrain.in_water(runner.x, runner.y);
    let mut keys = keys;
    let mut course = course_deg;
    let mut limit = f64::INFINITY;
    if keys.forward || keys.back || keys.left || keys.right {
        runner.target = None;
    }
    if let Some([x, y]) = runner.target {
        let (dx, dy) = (x - runner.x, y - runner.y);
        let distance = dx.hypot(dy);
        if distance <= 1e-6 {
            runner.target = None;
        } else {
            course = wrap_deg(dx.atan2(dy).to_degrees());
            runner.course_deg = course;
            keys.forward = true;
            limit = distance;
        }
    }
    let step = move_runner::<true>(
        runner,
        keys,
        course,
        if runner.target.is_some() { None } else { guide },
        dt,
        terrain,
        |s, sprint, ice, back| {
            let speed = if swimming {
                swim_speed(sprint, back)
            } else {
                runner_speed(s, sprint, ice, back)
            };
            (speed, limit)
        },
        |_, _, _, _| None,
    );
    if let Some([x, y]) = runner.target {
        if runner.blocked.is_some() || (x - runner.x).hypot(y - runner.y) <= 1e-6 {
            runner.target = None;
            runner.speed = 0.;
        }
    }
    step
}

/// Physiological movement keeps the slope limit and its own speed law.
pub fn free_step_with(
    runner: &mut FreeRunner,
    keys: RunKeys,
    course_deg: f64,
    guide: Option<(f64, [f64; 2])>,
    dt: f64,
    terrain: &impl Terrain,
    speed: impl FnMut(f64, bool, bool, bool) -> f64,
) -> f64 {
    free_step_with_climbing(
        runner,
        keys,
        course_deg,
        guide,
        dt,
        terrain,
        speed,
        |_, _, _, _| None,
    )
}

/// As for physiological walking, with a caller-provided exception for the
/// slope refusal only. The callback receives target x, y, bearing, signed
/// angle in degrees, and may supply a positive horizontal cap in m/s.
#[allow(clippy::too_many_arguments)]
pub fn free_step_with_climbing(
    runner: &mut FreeRunner,
    keys: RunKeys,
    course_deg: f64,
    guide: Option<(f64, [f64; 2])>,
    dt: f64,
    terrain: &impl Terrain,
    mut speed: impl FnMut(f64, bool, bool, bool) -> f64,
    steep_speed_limit: impl FnMut(f64, f64, f64, f64) -> Option<f64>,
) -> f64 {
    move_runner::<false>(
        runner,
        keys,
        course_deg,
        guide,
        dt,
        terrain,
        |s, run, ice, back| (speed(s, run, ice, back), f64::INFINITY),
        steep_speed_limit,
    )
    .distance
}

#[allow(clippy::too_many_arguments)]
fn move_runner<const DISCOVERY: bool>(
    runner: &mut FreeRunner,
    keys: RunKeys,
    course_deg: f64,
    guide: Option<(f64, [f64; 2])>,
    dt: f64,
    terrain: &impl Terrain,
    // Requested speed and the distance available on this leg.
    mut pace: impl FnMut(f64, bool, bool, bool) -> (f64, f64),
    mut steep_speed_limit: impl FnMut(f64, f64, f64, f64) -> Option<f64>,
) -> Step {
    runner.exposure = Exposure::None;
    runner.swimming = terrain.in_water(runner.x, runner.y);
    runner.on_glacier = !runner.swimming && terrain.in_glacier(runner.x, runner.y);
    let guide = if runner.swimming {
        runner.slope.reset();
        None
    } else {
        guide
    };
    runner.reversing = false;
    let Some(asked) = keys.direction(course_deg) else {
        runner.speed = 0.0;
        runner.blocked = None;
        return Step::default();
    };
    if dt <= 0.0 || !dt.is_finite() {
        return Step::default();
    }
    let dir = guide.map_or(asked, |(tangent, _)| tangent);
    runner.motion_deg = Some(dir);
    let back = keys.backward() && guide.is_none();
    runner.reversing = back && !runner.swimming;
    let facing = if runner.reversing {
        wrap_deg(dir + 180.)
    } else {
        dir
    };
    let mut slope = runner.slope;
    let (x, y) = (runner.x, runner.y);
    // Only physiology-driven movement uses the travelled path. Contemplatif
    // and the independent slope refusal below keep the local terrain probe.
    // Do not feed the drop below a bridge into the rolling walking grade.
    let mut footing = exposed::Footing::default();
    let raw = if runner.swimming || terrain.on_deck(x, y) {
        slope.reset();
        0.
    } else if DISCOVERY {
        terrain.slope_along(x, y, dir).unwrap_or_default()
    } else if let Some((z, level)) = terrain.height_and_level(x, y) {
        footing = exposed::footing(x, y, dir, terrain.trail_bed(x, y), |u, v| {
            let (height, grid) = terrain.probe_height_and_level(u, v)?;
            (grid == level).then_some(height)
        });
        slope
            .path
            .sample_at_level(x, y, f64::from(z), level)
            .or(footing.grade)
            .or_else(|| terrain.slope_along(x, y, dir))
            .unwrap_or_default()
    } else {
        slope.reset();
        0.
    };
    let rolling = slope.push(raw, dt);
    let grade = if DISCOVERY {
        rolling
    } else {
        footing.pace_grade(rolling, slope.path.steepest())
    };
    let (requested, limit) = pace(grade, keys.run, runner.on_glacier, back);
    let mut v = footing.limit(requested);
    let mut step = (v * dt).min(limit);
    // Turning and slope smoothing share the same time budget as movement.
    let seconds = if v * dt > limit { step / v } else { dt };
    runner.heading = turn_toward(runner.heading, facing, seconds);
    let h = dir.to_radians();
    let pull = guide.map_or([0.0, 0.0], |(_, pull)| pull);
    let (dx, dy) = h.sin_cos();
    let tx = runner.x + dx * step + pull[0];
    let ty = runner.y + dy * step + pull[1];
    let hit = terrain.wall_hit([runner.x, runner.y], [tx, ty]);
    let fraction = hit.map_or(1., |t| (t - 1e-7).max(0.));
    let (mut tx, mut ty) = (
        runner.x + (tx - runner.x) * fraction,
        runner.y + (ty - runner.y) * fraction,
    );
    let mut allowed = if DISCOVERY {
        check_coverage(terrain, tx, ty)
    } else {
        check_step(terrain, runner.x, runner.y, tx, ty, dir)
    };
    if let Err(Blocked::Slope(deg)) = allowed {
        // Never let an exception for rock authorise a bank, and never
        // bypass a wall or move beyond the originally checked segment.
        if !runner.swimming && hit.is_none() && !terrain.in_water(tx, ty) && pull == [0.; 2] {
            if let Some(cap) =
                steep_speed_limit(tx, ty, dir, deg).filter(|v| v.is_finite() && *v > 0.)
            {
                v = v.min(cap);
                step = v * dt;
                tx = x + dx * step;
                ty = y + dy * step;
                allowed = check_coverage(terrain, tx, ty);
            }
        }
    }
    match allowed {
        Ok(()) => {
            if seconds < dt {
                runner.slope.push(raw, seconds);
            } else {
                runner.slope = slope;
            }
            let water = terrain.in_water(tx, ty);
            if water != runner.swimming {
                runner.slope.reset();
                runner.swimming = water;
                runner.on_glacier = !water && terrain.in_glacier(tx, ty);
            } else {
                runner.exposure = footing.exposure;
            }
            if guide.is_some() {
                runner.course_deg = dir;
            }
            runner.x = tx;
            runner.y = ty;
            runner.speed = if hit.is_some() { 0. } else { v };
            runner.blocked = hit.map(|_| Blocked::Wall);
            Step {
                distance: step * fraction,
                seconds: seconds * fraction,
            }
        }
        Err(blocked) => {
            runner.speed = 0.0;
            runner.blocked = Some(blocked);
            Step::default()
        }
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// A plane tilted `deg` toward the north, a lake east of x = 100, a
    /// glacier south of y = −100, data inside ±1 000 m.
    pub struct Plane {
        pub deg: f64,
    }

    impl Terrain for Plane {
        fn height(&self, x: f64, y: f64) -> Option<f32> {
            (x.abs() <= 1_000.0 && y.abs() <= 1_000.0)
                .then(|| (2_000.0 + y * self.deg.to_radians().tan()) as f32)
        }
        fn in_bounds(&self, x: f64, y: f64) -> bool {
            x.abs() <= 1_000.0 && y.abs() <= 1_000.0
        }
        fn in_water(&self, x: f64, _y: f64) -> bool {
            x > 100.0
        }
        fn in_glacier(&self, _x: f64, y: f64) -> bool {
            y < -100.0
        }
    }

    /// A 1.2 m wide path along the north axis of a steep east face.
    struct Traverse(f64);

    impl Terrain for Traverse {
        fn trail_bed(&self, x: f64, y: f64) -> Option<Bed> {
            (x.abs() <= 0.6).then_some(Bed {
                center: [0., y],
                axis: [0., 1.],
            })
        }
        fn height(&self, x: f64, y: f64) -> Option<f32> {
            let x = if x.abs() <= 0.61 { 0. } else { x };
            Some(self.probe_height_and_level(x, y)?.0)
        }
        fn probe_height_and_level(&self, x: f64, y: f64) -> Option<(f32, u32)> {
            Some(((1800. + self.0 * y - 1.2 * x) as f32, 0))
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

    #[test]
    fn only_the_along_path_component_affects_a_step_on_the_bed() {
        let trail = Traverse(0.1);
        for dir in [0_f64, 45., 90., 180., 270.] {
            let grade = dir.to_radians().cos() * 0.1;
            let mut runner = FreeRunner::new(0.2, 0., dir);
            let keys = RunKeys::from_codes(["ArrowUp"]);
            free_step_with(&mut runner, keys, dir, None, 0.1, &trail, |s, _, _, _| {
                assert!((s - grade).abs() < 0.0001);
                2.
            });
            assert_eq!(runner.exposure, Exposure::None);
            assert_eq!(runner.speed, 2.);
            assert!(
                (runner.local_slope_deg(&trail).unwrap() - grade.atan().to_degrees()).abs() < 0.01
            );
        }
        // The destination owns the slope test, even when starting on the tread.
        assert!(matches!(
            check_step(&trail, 0.55, 0., 0.61, 0., 90.),
            Err(Blocked::Slope(d)) if d < -50.
        ));
        for degrees in [50_f64, 50.01, -50., -50.01] {
            let steep = Traverse(degrees.to_radians().tan());
            assert_eq!(
                check_step(&steep, 0.2, 0., 0.2, 0.1, 0.).is_ok(),
                degrees.abs() <= 50.
            );
        }
    }

    #[test]
    fn lateral_probes_on_a_ledge_ignore_a_nearby_level_path() {
        // At -1.41 m the right probe lands on the path. At -0.61 m the
        // walker is on the bank, still raised but outside the level tread.
        for x in [-1.41, -0.61] {
            let mut runner = FreeRunner::new(x, 0., 0.);
            free_step_with(
                &mut runner,
                RunKeys::from_codes(["ArrowUp"]),
                0.,
                None,
                0.1,
                &Traverse(0.),
                |_, _, _, _| 2.,
            );
            assert_eq!(runner.exposure, Exposure::Ledge(1));
            assert_eq!(runner.speed, 0.18);
        }
    }

    struct Crest;

    impl Terrain for Crest {
        fn height(&self, _: f64, y: f64) -> Option<f32> {
            Some((1800. - y.abs()) as f32)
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

    #[test]
    fn crossing_a_crest_uses_local_footholds_even_when_the_rolling_grade_cancels() {
        let keys = RunKeys::from_codes(["ArrowUp"]);
        for dt in [0.1, 0.05, 1. / 60.] {
            let mut runner = FreeRunner::new(0., -12., 0.);
            let mut reversed = false;
            for _ in 0..(120. / dt) as usize {
                let y = runner.y;
                let moved =
                    free_step_with(&mut runner, keys, 0., None, dt, &Crest, |s, _, _, _| {
                        if (1.1..2.).contains(&y) {
                            assert!(s < -0.99);
                            reversed = true;
                        }
                        2.4
                    });
                assert!(moved > 0. && moved <= 0.221 * dt);
                if (1.1..2.).contains(&y) {
                    assert!(runner.slope_deg() > 30.);
                    assert!(runner.local_slope_deg(&Crest).unwrap() < -44.9);
                }
                if runner.y > 12. {
                    break;
                }
            }
            assert!(reversed && runner.y > 12.);
        }
    }

    #[test]
    fn level_traverses_and_narrow_crests_limit_fast_walkers_only() {
        let keys = RunKeys::from_codes(["ArrowUp"]);
        for (ground, expected, limit) in [
            (Plane { deg: 0. }, Exposure::None, 2.),
            (Plane { deg: 20. }, Exposure::None, 2.),
            (Plane { deg: 35. }, Exposure::None, 2.),
            (Plane { deg: 45. }, Exposure::Ledge(1), 0.18),
            (Plane { deg: -45. }, Exposure::Ledge(-1), 0.18),
        ] {
            let mut runner = FreeRunner::new(0., 0., 90.);
            free_step_with(&mut runner, keys, 90., None, 0.1, &ground, |_, _, _, _| 2.);
            assert_eq!(runner.exposure, expected);
            assert_eq!(runner.speed, limit);
        }
        let mut runner = FreeRunner::new(0., 0., 90.);
        for (request, speed) in [(2., 0.25), (0.1, 0.1)] {
            free_step_with(&mut runner, keys, 90., None, 0.1, &Crest, |_, _, _, _| {
                request
            });
            assert_eq!(runner.exposure, Exposure::Ridge);
            assert_eq!(runner.speed, speed);
        }
        free_step(&mut runner, keys, 90., None, 0.1, &Crest);
        assert_eq!(runner.exposure, Exposure::None);
        assert!(runner.speed > 2.);
    }

    #[test]
    fn the_walking_limit_is_inclusive_despite_dem_rounding() {
        for sign in [-1., 1.] {
            for i in 0..100 {
                let y = f64::from(i) / 100.;
                for (degrees, valid) in [(50., true), (50.01, false)] {
                    let plane = Plane {
                        deg: sign * degrees,
                    };
                    assert_eq!(valid_start(&plane, 0., y), valid);
                    assert_eq!(check_step(&plane, 0., y, 0., y + 0.1, 0.).is_ok(), valid);
                }
            }
        }
    }

    #[test]
    fn only_a_valid_climbing_cap_can_allow_an_over_limit_step() {
        let wall = Plane { deg: 55. };
        let mut runner = FreeRunner::new(0., 0., 0.);
        let keys = RunKeys::from_codes(["ArrowDown"]);
        for cap in [
            None,
            Some(0.),
            Some(-1.),
            Some(f64::NAN),
            Some(f64::INFINITY),
            Some(0.03),
        ] {
            let d = free_step_with_climbing(
                &mut runner,
                keys,
                0.,
                None,
                0.1,
                &wall,
                |_, _, _, _| 2.,
                |_, _, dir, deg| {
                    assert_eq!(dir, 180.);
                    assert!((deg + 55.).abs() < 0.01);
                    cap
                },
            );
            if cap == Some(0.03) {
                assert!((d - 0.003).abs() < 1e-8);
                assert!(runner.blocked.is_none());
                assert_eq!(runner.speed, 0.03);
                assert!(runner.local_slope_deg(&wall).unwrap() < -54.9);
                assert_eq!(runner.heading, 0.);
            } else {
                assert!(matches!(runner.blocked, Some(Blocked::Slope(_))));
                assert_eq!(runner.y, 0.);
                assert_eq!(d, 0.);
            }
        }
        runner.y = -1000.;
        let moved = free_step_with_climbing(
            &mut runner,
            keys,
            0.,
            None,
            0.1,
            &wall,
            |_, _, _, _| 2.,
            |_, _, _, _| panic!("the climbing exception cannot override the map edge"),
        );
        assert_eq!(moved, 0.);
        assert_eq!(runner.blocked, Some(Blocked::Edge));
    }

    #[test]
    fn gps_with_physiological_speed_respects_bends_and_stops_at_obstacles() {
        let mut runner = FreeRunner::new(0., 0., 0.);
        let mut path = WalkPath::default();
        path.start(&mut runner, vec![[0., 0.], [0., 2.], [3., 2.]]);
        assert_eq!(path.steering(&runner), Some((0., 2.)));
        runner.y = 2.;
        path.commit_step(&mut runner, 2.);
        assert_eq!(path.remaining(&runner), Some(3.));
        assert_eq!(path.steering(&runner), Some((90., 3.)));
        let line = path.resume_line(&runner).unwrap();
        assert_eq!(line, vec![[0., 2.], [3., 2.]]);
        runner.blocked = Some(Blocked::Edge);
        path.commit_step(&mut runner, 0.);
        assert_eq!(runner.target, None);
        assert!(path.resume_line(&runner).is_none());
        path.start(&mut runner, line);
        runner.blocked = None;
        runner.x = 3.;
        path.commit_step(&mut runner, 3.);
        assert_eq!(runner.target, None);
    }

    #[test]
    fn gps_duration_is_independent_of_point_density_and_frame_rate() {
        let plane = Plane { deg: 0. };
        for (start, speed) in [(0., runner_speed(0., false, false, false)), (110., 0.85)] {
            for (fps, scale) in [
                (30., 1.),
                (60., 1.),
                (120., 1.),
                (30., 50.),
                (60., 50.),
                (120., 50.),
            ] {
                let frame = f64::from(1.0_f32 / fps) * scale;
                let dt = frame / (frame * 10.).ceil();
                for n in [1, 10, 100, 500, 1000] {
                    let mut runner = FreeRunner::new(start, 0., 90.);
                    let mut path = WalkPath::default();
                    path.start(
                        &mut runner,
                        (0..=n)
                            .map(|k| [start + 100. * k as f64 / n as f64, 0.])
                            .collect(),
                    );
                    let (mut t, mut distance) = (0., 0.);
                    while runner.target.is_some() && t < 180. {
                        distance += path.advance(&mut runner, RunKeys::default(), dt, &plane);
                        t += dt;
                    }
                    assert!(
                        (t - 100. / speed).abs() <= dt + 1e-8,
                        "{fps} fps x{scale}, {n} segments: {t}"
                    );
                    assert!((distance - 100.).abs() < 1e-6);
                    assert_eq!(runner.speed, 0.);
                    assert!(runner.target.is_none());
                }
            }
        }
    }

    #[test]
    fn gps_spends_time_on_each_leg_and_skips_duplicate_points() {
        let mut runner = FreeRunner::new(0., 0., 0.);
        let mut path = WalkPath::default();
        path.start(
            &mut runner,
            vec![
                [0., 0.],
                [0., 0.],
                [0., 0.05],
                [0., 0.05],
                [0.05, 0.05],
                [0.05, 1.],
            ],
        );
        let plane = Plane { deg: 0. };
        let keys = RunKeys {
            run: true,
            ..Default::default()
        };
        let speed = runner_speed(0., true, false, false);
        let distance = path.advance(&mut runner, keys, 0.1, &plane);
        assert!((distance - speed * 0.1).abs() < 1e-8);
        assert!((runner.x - 0.05).abs() < 1e-8 && (runner.y - distance + 0.05).abs() < 1e-8);
        assert!((path.remaining(&runner).unwrap() + distance - 1.05).abs() < 1e-8);
        assert_eq!(runner.target, Some([0.05, 1.]));
        assert!(runner.heading.abs() < 1e-8);
        assert!((runner.speed - speed).abs() < 1e-8);
    }

    #[test]
    fn gps_uses_the_new_terrain_for_the_remaining_time() {
        let mut runner = FreeRunner::new(99.95, 0., 90.);
        let mut path = WalkPath::default();
        path.start(&mut runner, vec![[99.95, 0.], [100.05, 0.], [120., 0.]]);
        let plane = Plane { deg: 0. };
        let before = runner;
        for dt in [0., -1., f64::NAN] {
            assert_eq!(
                path.advance(&mut runner, RunKeys::default(), dt, &plane),
                0.
            );
            assert_eq!(runner, before);
        }
        let step = path.advance(&mut runner, RunKeys::default(), 0.1, &plane);
        let water_time = 0.1 - 0.1 / runner_speed(0., false, false, false);
        assert!(runner.swimming && (step - 0.1 - 0.85 * water_time).abs() < 1e-8);
        assert_eq!(runner.speed, 0.85);
    }

    #[test]
    fn gps_stops_on_a_blocked_second_leg_without_consuming_the_rest() {
        let mut runner = FreeRunner::new(0., 999.9, 0.);
        let mut path = WalkPath::default();
        path.start(
            &mut runner,
            vec![[0., 999.9], [0., 999.95], [0., 1001.], [0., 999.]],
        );
        let step = path.advance(&mut runner, RunKeys::default(), 0.1, &Plane { deg: 0. });
        assert!((step - 0.05).abs() < 1e-8);
        assert_eq!(runner.blocked, Some(Blocked::Edge));
        assert_eq!(runner.target, None);
        assert_eq!(runner.speed, 0.);
    }

    #[test]
    fn discovery_visits_each_bend_and_tracks_the_full_distance() {
        let plane = Plane { deg: 0. };
        let mut runner = FreeRunner::new(0., 0., 0.);
        let mut path = WalkPath::default();
        path.start(&mut runner, vec![[0., 0.], [0., 3.], [4., 3.]]);
        assert_eq!(path.remaining(&runner), Some(7.));
        let mut total = 0.;
        for _ in 0..100 {
            if runner.target.is_none() {
                break;
            }
            assert_eq!(runner.target, Some([4., 3.]));
            total += path.advance(&mut runner, RunKeys::default(), 0.1, &plane);
            assert!(runner.x.abs() < 1e-6 || (runner.y - 3.).abs() < 1e-6);
        }
        assert!((total - 7.).abs() < 1e-6);
        assert!(path.remaining(&runner).is_none());
        assert_eq!(runner.speed, 0.);
    }

    #[test]
    fn discovery_drops_bends_on_retarget_input_or_blockage() {
        let mut runner = FreeRunner::new(0., 0., 0.);
        let mut path = WalkPath::default();
        path.start(&mut runner, vec![[0., 0.], [0., 3.], [4., 3.]]);
        path.start(&mut runner, vec![[0., 0.], [4., 0.]]);
        path.advance(&mut runner, RunKeys::default(), 0.1, &Plane { deg: 0. });
        assert!(runner.x > 0. && runner.y.abs() < 1e-6);
        path.advance(
            &mut runner,
            RunKeys {
                back: true,
                ..Default::default()
            },
            0.1,
            &Plane { deg: 0. },
        );
        assert_eq!(runner.target, None);
        runner.y = 999.99;
        let here = [runner.x, runner.y];
        path.start(&mut runner, vec![here, [0., 1002.], [4., 1002.]]);
        path.advance(&mut runner, RunKeys::default(), 0.1, &Plane { deg: 60. });
        assert!(runner.blocked.is_some() && runner.target.is_none());
    }

    #[test]
    fn click_walks_to_exact_point_and_stops_even_with_a_trail_guide() {
        for hz in [10, 30, 60, 120] {
            let plane = Plane { deg: 0. };
            let mut runner = FreeRunner::new(0., 0., 180.);
            runner.target = Some([3., 4.]);
            let mut total = 0.;
            for _ in 0..3 * hz {
                let course = runner.course_deg;
                total += free_step(
                    &mut runner,
                    RunKeys::default(),
                    course,
                    Some((180., [0., 0.])),
                    1. / f64::from(hz),
                    &plane,
                );
            }
            assert_eq!(runner.target, None);
            assert_eq!(runner.speed, 0.);
            assert!((runner.x - 3.).hypot(runner.y - 4.) < 1e-6);
            assert!((total - 5.).abs() < 1e-6);
        }
    }

    #[test]
    fn a_new_target_redirects_the_runner_and_manual_input_cancels() {
        let plane = Plane { deg: 0. };
        let mut runner = FreeRunner::new(0., 0., 0.);
        runner.target = Some([10., 0.]);
        let sprint = RunKeys {
            run: true,
            ..Default::default()
        };
        free_step(&mut runner, sprint, 0., None, 0.1, &plane);
        assert!(runner.x > runner_speed(0., false, false, false) * 0.1);
        let x = runner.x;
        runner.target = Some([x, -10.]);
        free_step(&mut runner, sprint, 90., None, 0.1, &plane);
        assert!(runner.y < 0.);
        assert!((runner.x - x).abs() < 1e-6);
        let keys = RunKeys::from_codes(["ArrowUp"]);
        free_step(&mut runner, keys, 90., None, 0.1, &plane);
        assert_eq!(runner.target, None);
        assert!(runner.x > x);
    }

    #[test]
    fn a_click_crosses_the_bank_and_respects_the_map_edge() {
        let mut swimmer = FreeRunner::new(99.9, 0., 0.);
        swimmer.target = Some([100.4, 0.]);
        for _ in 0..10 {
            free_step(
                &mut swimmer,
                RunKeys::default(),
                0.,
                None,
                0.1,
                &Plane { deg: 0. },
            );
        }
        assert!(swimmer.swimming && swimmer.target.is_none());
        assert!((swimmer.x - 100.4).abs() < 1e-6);
        let mut runner = FreeRunner::new(0., 999.99, 0.);
        runner.target = Some([0., 1002.]);
        free_step(
            &mut runner,
            RunKeys::default(),
            0.,
            None,
            0.1,
            &Plane { deg: 0. },
        );
        assert_eq!(runner.blocked, Some(Blocked::Edge));
        assert_eq!(runner.target, None);
        assert_eq!(runner.y, 999.99);
    }

    #[test]
    fn held_keys_do_not_rotate_the_input_axis() {
        for hz in [30, 60, 120] {
            for (codes, angle) in [
                (vec!["ArrowLeft"], -90.),
                (vec!["ArrowRight"], 90.),
                (vec!["ArrowUp", "ArrowRight"], 45.),
                (vec!["ArrowDown"], 180.),
                (vec!["ArrowDown", "ArrowLeft"], -135.),
            ] {
                let mut runner = FreeRunner::new(0., 0., 12.);
                let keys = RunKeys::from_codes(codes);
                let mut travelled = 0.;
                for _ in 0..2 * hz {
                    let course = runner.course_deg;
                    travelled += free_step(
                        &mut runner,
                        keys,
                        course,
                        None,
                        1. / f64::from(hz),
                        &Plane { deg: 0. },
                    );
                }
                let dir = (12_f64 + angle).to_radians();
                assert!((runner.x - travelled * dir.sin()).abs() < 1e-8);
                assert!((runner.y - travelled * dir.cos()).abs() < 1e-8);
                assert_eq!(runner.reversing, keys.backward());
                if keys.back && !keys.left {
                    assert_eq!(runner.heading, 12.);
                }
            }
        }
    }

    fn speed_at(deg: f64) -> f64 {
        runner_speed(deg.to_radians().tan(), false, false, false)
    }

    #[test]
    fn tobler_times_two() {
        assert!((speed_at(0.0) - 2.80).abs() < 0.05, "{}", speed_at(0.0));
        assert!((speed_at(10.0) - 1.51).abs() < 0.05, "{}", speed_at(10.0));
        assert!((speed_at(-10.0) - 2.14).abs() < 0.05, "{}", speed_at(-10.0));
        let peak = speed_at(-(0.05f64.atan().to_degrees()));
        assert!((peak - 3.333).abs() < 0.01, "{peak}");
        assert!((speed_at(-3.0) - 3.33).abs() < 0.03);
        // Floor: 0.84 m/s from about +19° and −24°.
        assert!((speed_at(19.5) - 0.84).abs() < 1e-9);
        assert!((speed_at(-25.0) - 0.84).abs() < 1e-9);
        assert!(speed_at(18.0) > 0.84 && speed_at(-22.0) > 0.84);
        for deg in -60..=60 {
            assert!(speed_at(f64::from(deg)) >= 0.84);
        }
        // km/h of the spec: 10.1 flat, 12.0 max, 5.4 at +10°, 7.7 at −10°.
        assert!((tobler_kmh(0.0) * 2.0 - 10.1).abs() < 0.05);
        assert!((tobler_kmh(10f64.to_radians().tan()) * 2.0 - 5.4).abs() < 0.05);
        assert!((tobler_kmh(-(10f64.to_radians().tan())) * 2.0 - 7.7).abs() < 0.05);
    }

    #[test]
    fn shift_glacier_back() {
        let run = runner_speed(0.0, true, false, false);
        assert!((run - 4.2).abs() < 0.1, "{run}");
        for deg in -60..=60 {
            let s = f64::from(deg).to_radians().tan();
            assert!(runner_speed(s, true, false, false) <= 5.0 + 1e-12);
        }
        assert!((runner_speed(-0.05, true, false, false) - 5.0).abs() < 1e-9);
        assert!((runner_speed(0.6, true, false, false) - 1.26).abs() < 1e-9);
        let ratio = runner_speed(0.0, false, true, false) / runner_speed(0.0, false, false, false);
        assert!((ratio - 0.7).abs() < 0.02);
        let back = runner_speed(0.0, false, false, true) / runner_speed(0.0, false, false, false);
        assert!((back - 0.5).abs() < 1e-12);
        assert_eq!(
            estimated_track_speed(0.0),
            runner_speed(0.0, false, false, false)
        );
    }

    #[test]
    fn au_sol_law_is_unchanged() {
        use crate::ground::{slope_factor, walk_speed};
        assert!((walk_speed(false) - 1.4).abs() < 1e-6);
        assert!((walk_speed(true) - 4.2).abs() < 1e-5);
        let up10 = walk_speed(false) * slope_factor(10.0).unwrap();
        assert!((up10 - 1.09).abs() < 0.005, "{up10}");
    }

    #[test]
    fn physiological_grade_survives_reload_without_masking_a_wall() {
        let keys = RunKeys::from_codes(["ArrowUp"]);
        let plane = Plane { deg: 10. };
        let mut runner = FreeRunner::new(0., 0., 0.);
        let step = |r: &mut FreeRunner, heading, terrain: &Plane| {
            free_step_with(r, keys, heading, None, 0.1, terrain, |_, _, _, _| 1.)
        };
        for _ in 0..120 {
            step(&mut runner, 0., &plane);
        }
        let saved = serde_json::to_string(&runner).unwrap();
        let mut resumed: FreeRunner = serde_json::from_str(&saved).unwrap();
        for _ in 0..50 {
            step(&mut runner, 90., &plane);
            step(&mut resumed, 90., &plane);
        }
        assert!((resumed.slope.value() - runner.slope.value()).abs() < 1e-6);
        assert!((0.08..0.11).contains(&runner.slope.value()));
        let before = runner.slope;
        assert_eq!(step(&mut runner, 0., &Plane { deg: 65. }), 0.);
        assert!(matches!(runner.blocked, Some(Blocked::Slope(_))));
        // The rejected point cannot enter the distance history.
        assert_eq!(runner.slope.path, before.path);
    }

    #[test]
    fn legacy_grade_has_no_distance_history() {
        let mut slope: SlopeSmoother = serde_json::from_str(r#"{"value":0.2}"#).unwrap();
        assert_eq!(slope.value(), 0.2);
        assert!(slope.path.is_empty());
        slope.path.sample(0., 0., 100.);
        slope.reset();
        assert_eq!(slope, SlopeSmoother::default());
    }

    #[test]
    fn slope_smoothing_takes_half_a_second() {
        let mut s = SlopeSmoother::default();
        assert_eq!(s.push(0.0, 0.016), 0.0);
        let mut t = 0.0;
        let mut v = 0.0;
        while t < 0.5 - 1e-9 {
            v = s.push(1.0, 0.01);
            t += 0.01;
        }
        assert!((v - (1.0 - (-1.0f64).exp())).abs() < 0.01, "{v}");
    }

    #[test]
    fn discovery_crosses_steep_ice_by_keyboard_and_gps_without_changing_race_limits() {
        let steep = Plane { deg: 65. };
        let mut runner = FreeRunner::new(0., -150., 0.);
        let keys = RunKeys::from_codes(["ArrowUp"]);
        free_step_with(&mut runner, keys, 0., None, 0.1, &steep, runner_speed);
        assert!(matches!(runner.blocked, Some(Blocked::Slope(_))));
        assert_eq!(runner.y, -150.);
        free_step(&mut runner, keys, 0., None, 0.1, &steep);
        assert!(runner.y > -150. && runner.on_glacier && runner.blocked.is_none());
        let mut path = WalkPath::default();
        let start = [runner.x, runner.y];
        path.start(&mut runner, vec![start, [0., -149.], [0., -151.]]);
        for _ in 0..100 {
            path.advance(&mut runner, RunKeys::default(), 0.1, &steep);
            if runner.target.is_none() {
                break;
            }
        }
        assert!(runner.target.is_none() && runner.blocked.is_none());
        assert!((runner.y + 151.).abs() < 1e-6);
    }

    #[test]
    fn refusals_up_and_down() {
        let steep = Plane { deg: 58.0 };
        // Northward climbs 58°.
        let up = check_step(&steep, 0.0, 0.0, 0.0, 0.1, 0.0).unwrap_err();
        assert!(matches!(up, Blocked::Slope(d) if (d - 58.0).abs() < 0.5));
        assert_eq!(up.message(), "Pente trop raide (58°)");
        let down = check_step(&steep, 0.0, 0.0, 0.0, -0.1, 180.0).unwrap_err();
        assert_eq!(down.message(), "Pente trop raide (58°, descente)");
        assert_eq!(down.key(), "slope-down");
        // Across the slope it is flat: allowed.
        assert!(check_step(&steep, 0.0, 0.0, 0.1, 0.0, 90.0).is_ok());
        let gentle = Plane { deg: 45.0 };
        assert!(check_step(&gentle, 0.0, 0.0, 0.0, 0.1, 0.0).is_ok());
        assert!(check_step(&gentle, 0.0, 0.0, 0.0, -0.1, 180.0).is_ok());
    }

    #[test]
    fn crossing_the_shore_switches_gait_without_losing_control() {
        let flat = Plane { deg: 0. };
        let mut r = FreeRunner::new(99.95, 0., 90.);
        let forward = RunKeys {
            forward: true,
            ..RunKeys::default()
        };
        free_step(&mut r, forward, 90., None, 0.05, &flat);
        assert!(r.swimming && r.blocked.is_none());
        let x = r.x;
        free_step(&mut r, forward, 90., Some((0., [0., 1.])), 1., &flat);
        assert!((r.x - x - 0.85).abs() < 1e-6 && r.y.abs() < 1e-6);
        free_step(&mut r, RunKeys::default(), 90., None, 1., &flat);
        assert!(r.swimming && r.speed == 0.);
        free_step(
            &mut r,
            RunKeys {
                run: true,
                ..forward
            },
            270.,
            None,
            1.,
            &flat,
        );
        assert!(!r.swimming && r.speed > 0.85 && r.x < 100.);
        free_step(&mut r, forward, 270., None, 0.1, &flat);
        assert!(r.speed > 2.);
    }

    #[test]
    fn swimming_respects_edges_and_steep_banks() {
        let bank = Plane { deg: 60. };
        assert_eq!(check_step(&bank, 101., 0., 102., 1., 0.), Ok(()));
        assert!(matches!(
            check_step(&bank, 100.1, 0., 99.9, 1., 0.),
            Err(Blocked::Slope(_))
        ));
        assert_eq!(
            check_step(&bank, 999.9, 0., 1000.1, 0., 90.),
            Err(Blocked::Edge)
        );
    }

    #[test]
    fn free_run_speeds_and_glacier() {
        let flat = Plane { deg: 0.0 };
        let keys = RunKeys {
            forward: true,
            ..RunKeys::default()
        };
        let mut r = FreeRunner::new(0.0, 0.0, 0.0);
        let mut d = 0.0;
        for _ in 0..60 {
            d += free_step(&mut r, keys, 0.0, None, 1.0 / 60.0, &flat);
        }
        assert!((d - 2.80).abs() < 0.05, "{d}");
        assert!((r.y - d).abs() < 1e-9 && r.x.abs() < 1e-9);
        let mut g = FreeRunner::new(0.0, -200.0, 0.0);
        free_step(&mut g, keys, 0.0, None, 0.1, &flat);
        assert!(g.on_glacier);
        assert!((g.speed / r.speed - 0.7).abs() < 0.02);
        let up = Plane { deg: 10.0 };
        let mut u = FreeRunner::new(0.0, 0.0, 0.0);
        for _ in 0..120 {
            free_step(&mut u, keys, 0.0, None, 1.0 / 60.0, &up);
        }
        assert!((u.speed - 1.51).abs() < 0.05, "{}", u.speed);
        assert!((u.slope_deg() - 10.0).abs() < 0.2);
        // Back: toward the camera at half speed.
        let back = RunKeys {
            back: true,
            ..RunKeys::default()
        };
        let mut b = FreeRunner::new(0.0, 0.0, 0.0);
        let moved = free_step(&mut b, back, 0.0, None, 1.0, &flat);
        assert!((moved - 1.40).abs() < 0.03);
        assert!(b.y < 0.0);
    }

    #[test]
    fn keys_are_camera_relative_and_turn_in_a_quarter_second() {
        let right = RunKeys {
            right: true,
            ..RunKeys::default()
        };
        assert_eq!(right.direction(0.0), Some(90.0));
        assert_eq!(right.direction(90.0), Some(180.0));
        assert_eq!(RunKeys::default().direction(0.0), None);
        let codes = RunKeys::from_codes(["KeyW", "ShiftLeft"]);
        assert!(codes.forward && codes.run);
        let mut h = 0.0;
        for _ in 0..15 {
            h = turn_toward(h, 180.0, 1.0 / 60.0);
        }
        assert!((h - 180.0).abs() < 1e-6, "{h}");
        assert!((turn_toward(0.0, 180.0, 0.125) - 90.0).abs() < 1e-9);
        assert!((delta_deg(350.0, 10.0) - 20.0).abs() < 1e-9);
    }

    #[test]
    fn start_point_avoids_forbidden_places() {
        let flat = Plane { deg: 0.0 };
        assert_eq!(find_start(&flat, 0.0, 0.0), Some((0.0, 0.0)));
        assert_eq!(find_start(&flat, 300.0, 0.0), Some((300., 0.)));
        assert_eq!(find_start(&flat, 1100.0, 0.0), None);
        assert!(!valid_start(&Plane { deg: 60.0 }, 0.0, 0.0));
    }
}
