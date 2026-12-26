//! Local, simulated populations. Horizontal coordinates are east/north metres.
//! Anchors are fictional habitats, never observations of real animals.
use crate::LocalProjection;
use glam::{Vec2, Vec3};
use std::f32::consts::TAU;

pub mod anatomy;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum Species {
    Bear,
    Marmot,
    Isard,
    Bearded,
    Griffon,
    Sheep,
    Cow,
}
use Species::*;

impl Species {
    pub fn bird(self) -> bool {
        matches!(self, Bearded | Griffon)
    }
    pub fn size(self) -> f32 {
        match self {
            Bear => 1.15,
            Marmot => 0.32,
            Isard => 0.92,
            Bearded | Griffon => 2.65,
            Sheep => 0.82,
            Cow => 1.52,
        }
    }
    pub fn range(self) -> f32 {
        match self {
            Bear => 165.,
            Marmot => 58.,
            Isard => 115.,
            Bearded | Griffon => 430.,
            Sheep => 84.,
            Cow => 120.,
        }
    }
    fn alarm(self) -> f32 {
        match self {
            Bear => 90.,
            Marmot => 28.,
            Isard => 50.,
            Bearded | Griffon => 0.,
            Sheep => 12.,
            Cow => 7.,
        }
    }
}
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Activity {
    Feed,
    Alert,
    Escape,
    StandOff,
    Shelter,
    Return,
    Soar,
}
use Activity::*;

#[derive(Clone, Copy)]
pub struct Scene {
    pub adventure: bool,
    pub cloud: f32,
    pub runner: Option<Vec2>,
    pub speed: f32,
    pub wind: Vec2,
    pub rain: f32,
    pub snow: bool,
    pub sun: f32,
}

pub struct Animal {
    pub species: Species,
    pub home: Vec2,
    pub point: Vec2,
    pub yaw: f32,
    pub gait: f32,
    pub moving: f32,
    pub vigilance: f32,
    pub activity: Activity,
    pub seed: f32,
    pub altitude: f32,
    pub alarm: bool,
    pub group: usize,
    timer: f32,
    velocity: Vec2,
    flight_floor: f32,
    bank: f32,
}

/// Clear only the trees in grazing areas. Irregular edges
/// merge back into the existing vegetation without cutting straight lines.
pub struct Meadow {
    center: Vec2,
    radius: f32,
}

impl Meadow {
    pub(crate) fn for_projection(proj: &LocalProjection) -> Vec<Self> {
        HABITATS
            .iter()
            .filter_map(|&(species, _, lon, lat, radius)| {
                if !matches!(species, Sheep | Cow | Marmot) {
                    return None;
                }
                let (x, y) = proj.to_local(lon, lat);
                Some(Self {
                    center: Vec2::new(x as f32, y as f32),
                    radius: radius + 5.,
                })
            })
            .collect()
    }

    pub fn contains(&self, p: Vec2, noise: f32) -> bool {
        let d = p - self.center;
        d.length() < self.radius + 5. * (d.x * 0.19).sin() + 4. * (d.y * 0.26).cos() + noise * 9.
    }
}

pub struct Population {
    pub meadows: Vec<Meadow>,
    pub animals: Vec<Animal>,
    pub time: f64,
    last_tick: Vec<f64>,
}

// A ring of individual foraging patches around each colony or flock.
const HABITATS: &[(Species, usize, f64, f64, f32)] = &[
    (Bear, 1, 0.6328, 42.7279, 0.),
    (Marmot, 6, 0.64845, 42.70687, 12.),
    (Marmot, 5, 0.64524, 42.70304, 9.),
    (Marmot, 5, 0.64188, 42.69846, 12.),
    (Marmot, 6, 0.65392, 42.67278, 13.),
    (Marmot, 5, 0.64861, 42.66667, 9.),
    (Marmot, 5, 0.67524, 42.66031, 11.),
    (Marmot, 6, 0.62887, 42.68352, 11.),
    (Marmot, 6, 0.65359, 42.68876, 13.),
    (Marmot, 6, 0.60757, 42.67158, 15.),
    (Isard, 6, 0.64714, 42.71043, 25.),
    (Isard, 5, 0.64208, 42.69691, 24.),
    (Isard, 7, 0.65326, 42.67141, 30.),
    (Isard, 6, 0.64527, 42.68784, 26.),
    (Isard, 6, 0.66927, 42.65151, 24.),
    (Bearded, 1, 0.64565, 42.7041, 0.),
    (Bearded, 1, 0.6502, 42.6666, 0.),
    (Griffon, 4, 0.65165, 42.71711, 0.),
    (Griffon, 5, 0.6552, 42.6761, 0.),
    (Griffon, 3, 0.6205, 42.684, 0.),
    (Sheep, 78, 0.65205, 42.71722, 41.),
    (Sheep, 84, 0.65327, 42.67494, 48.),
    (Cow, 12, 0.65363, 42.72079, 24.),
    (Cow, 11, 0.62152, 42.68403, 30.),
    (Cow, 14, 0.65023, 42.67852, 34.),
];

fn bearing(a: f32) -> Vec2 {
    Vec2::new(a.sin(), a.cos())
}

impl Population {
    pub fn new(proj: &LocalProjection, time: f64) -> Self {
        let mut animals = Vec::new();
        let meadows = Meadow::for_projection(proj);
        for (group, &(species, count, lon, lat, radius)) in HABITATS.iter().enumerate() {
            let (x, y) = proj.to_local(lon, lat);
            for i in 0..count {
                let seed = ((animals.len() + 1) as f32 * 0.618034).fract();
                let home = Vec2::new(x as f32, y as f32)
                    + bearing(i as f32 * 2.4) * radius * ((i as f32 + 0.5) / count as f32).sqrt();
                let mut a = Animal {
                    species,
                    group,
                    home,
                    point: home,
                    yaw: seed * TAU,
                    gait: seed * TAU,
                    moving: 0.,
                    vigilance: 0.,
                    activity: Feed,
                    seed,
                    altitude: 0.,
                    alarm: false,
                    timer: 0.,
                    velocity: Vec2::ZERO,
                    flight_floor: 0.,
                    bank: 0.2,
                };
                if species == Bear {
                    a.point = a.roam(time);
                }
                animals.push(a);
            }
        }
        let last_tick = vec![time; animals.len()];
        Self {
            animals,
            meadows,
            time,
            last_tick,
        }
    }

    pub fn advance(
        &mut self,
        dt: f32,
        eye: Vec3,
        scene: Scene,
        ground: &impl Fn(Vec2) -> Option<f32>,
    ) {
        self.time += dt as f64;
        let focus = Vec2::new(eye.x, eye.z);
        let mut warnings = [false; HABITATS.len()];
        for (a, last) in self.animals.iter_mut().zip(&mut self.last_tick) {
            let encounter = scene.adventure
                && matches!(a.species, Isard | Marmot)
                && scene
                    .runner
                    .is_some_and(|p| p.distance_squared(a.point) < 100. * 100.);
            let near = encounter || a.point.distance_squared(focus) < 220. * 220.;
            // Loading a walk beside a colony must not count the previous
            // distant tick as time spent reacting to the newly arrived hiker.
            let t = if encounter {
                dt
            } else {
                (self.time - *last) as f32
            };
            if !near && !a.species.bird() && t < 2. {
                continue;
            }
            if t <= 0. {
                continue;
            }
            *last = self.time;
            // The hiker's effort is accelerated. Keep a watchful gaze,
            // a recorded whistle and a circling bird in wall-clock seconds.
            let now = a.animation_time(self.time, scene);
            let t = a.animation_time(t.into(), scene) as f32;
            if a.species.bird() {
                a.fly(now, t, scene, ground);
                continue;
            }
            // Distant grazing uses a coarse tick. Close encounters use short
            // substeps even at x50 so a marmot cannot overshoot its burrow.
            let steps = if near {
                (t / 0.125).ceil().clamp(1., 48.) as usize
            } else {
                1
            };
            let step = t / steps as f32;
            for k in 0..steps {
                let now = now - f64::from(t - step * (k + 1) as f32);
                a.walk(now, step, scene, warnings[a.group], ground);
                if matches!(a.species, Marmot | Isard)
                    && scene
                        .runner
                        .is_some_and(|p| p.distance(a.point) < a.species.alarm())
                    && matches!(a.activity, Alert | Escape)
                {
                    warnings[a.group] = true;
                }
            }
        }
    }
}

impl Animal {
    /// A visual cue for pilots, distinct from wildlife census populations.
    pub fn thermal_glider(center: Vec3, time: f32, seed: f32) -> Self {
        let phase = time * (0.27 + seed * 0.036) + seed * TAU;
        let home = Vec2::new(center.x, center.z);
        Self {
            species: Griffon,
            home,
            point: home + bearing(phase) * (37. + 5. * seed),
            yaw: phase + TAU * 0.25,
            altitude: center.y + 16. * (phase * 0.36).sin() + 24. * seed,
            bank: 0.31,
            activity: Soar,
            moving: 1.,
            seed,
            gait: phase,
            vigilance: 0.,
            alarm: false,
            group: 0,
            timer: 0.,
            velocity: Vec2::ZERO,
            flight_floor: 0.,
        }
    }

    pub fn animation_time(&self, time: f64, scene: Scene) -> f64 {
        if scene.adventure && matches!(self.species, Isard | Marmot | Griffon) {
            time / crate::aventure::SPEED
        } else {
            time
        }
    }

    fn turn(&mut self, goal: f32, dt: f32) {
        let diff = goal - self.yaw;
        let max = dt * if self.species == Marmot { 9. } else { 3.8 };
        self.yaw = (self.yaw + diff.sin().atan2(diff.cos()).clamp(-max, max)) % TAU;
    }

    fn roam(&self, t: f64) -> Vec2 {
        let s = self.seed * TAU;
        let period = match self.species {
            Bear => 3600.,
            Marmot => 70.,
            Isard => 152.,
            _ => 218.,
        };
        let angle = ((t % period) / period) as f32 * TAU + s;
        let r = match self.species {
            Bear => 340.,
            Marmot => 2.5,
            Isard => 7.,
            Sheep => 2.4,
            _ => 4.8,
        };
        self.home + Vec2::new(angle.sin(), (angle * 2. + s).cos() * 0.54) * r
    }

    fn fly(&mut self, time: f64, dt: f32, c: Scene, ground: &impl Fn(Vec2) -> Option<f32>) {
        let wide = self.species == Bearded;
        let speed = 10. + 3. * self.seed;
        let soaring = c.adventure && self.species == Griffon;
        let radius = if wide {
            230.
        } else if soaring {
            70. + self.seed * 34.
        } else {
            82. + self.seed * 72.
        };
        let period = f64::from(TAU * radius / speed);
        let phase = ((time % period) / period) as f32 * TAU + self.seed * TAU;
        let mut orbit = radius;
        let mut lift = 0.;
        let mut heading = phase + TAU * 0.25;
        self.bank = 0.2;
        if soaring {
            // Three turns per cycle. Circle tightly while climbing, then
            // open the turn to glide down. All birds share the same column.
            let cycle = ((time % (3. * period)) / (3. * period)) as f32 * TAU + self.seed * TAU;
            let sun = (c.sun / 45.).clamp(0., 1.);
            let heat = sun
                * (1. - c.cloud)
                * (1. - c.rain / 2.).clamp(0., 1.)
                * (1. - c.wind.length() / 18.).clamp(0., 1.);
            let (climb, low) = cycle.sin_cos();
            lift = 45. * heat * (1. - low);
            orbit -= 27. * heat * climb;
            // Tangent to the spiral, including its radial component.
            heading += (9. * heat * low).atan2(orbit);
            self.bank = (speed * speed / (9.81 * orbit)).atan();
        }
        self.point = self.home + bearing(phase) * orbit + c.wind.clamp_length_max(12.) * 2.;
        self.yaw = heading;
        self.activity = if c.sun < -3. || c.rain > 9. {
            Shelter
        } else {
            Soar
        };
        let floor = ground(self.point).unwrap_or(0.);
        let ahead = ground(self.point + bearing(self.yaw) * 50.).unwrap_or(floor);
        // Lower passes beside a ridge, climbing in warmer air. When the
        // runner is close to a low pass the bird gains height with a few
        // strokes. A runner far below has no effect.
        let near = c.runner.is_some_and(|p| {
            p.distance(self.point) < 55.
                && ground(p).is_some_and(|h| (self.altitude - h).abs() < 55.)
        });
        self.vigilance += (f32::from(near) - self.vigilance) * dt.min(1.);
        let base = if soaring {
            ground(self.home).unwrap_or(floor) + lift
        } else {
            floor.max(ahead) + (0.5 + 0.5 * (phase * 2.).sin()) * c.sun.max(0.)
        };
        let target = base.max(ahead) + 23. + self.seed * 53. + self.vigilance * 32.;
        self.flight_floor = if self.flight_floor == 0. {
            target
        } else {
            self.flight_floor + (target - self.flight_floor).clamp(-3. * dt, 6. * dt)
        };
        self.altitude = self.flight_floor.max(floor + 12.);
        self.gait = (self.gait + dt * TAU * 1.65) % TAU;
        self.moving = if soaring {
            self.vigilance
        } else {
            ((phase * 4.).sin() * 6. - 4.)
                .clamp(0., 1.)
                .max(self.vigilance)
        };
    }

    fn walk(
        &mut self,
        now: f64,
        dt: f32,
        c: Scene,
        warn: bool,
        ground: &impl Fn(Vec2) -> Option<f32>,
    ) {
        let kind = self.species;
        let delta = c.runner.map_or(Vec2::splat(1e5), |p| self.point - p);
        let wind = delta.normalize_or_zero().dot(c.wind.clamp_length_max(8.)) * 0.038;
        let distance = delta.length();
        let alarm = kind.alarm() * (0.78 + 0.09 * c.speed.min(6.) + wind + 0.24 * self.seed);
        let noticed = distance < alarm || warn;
        let encounter = c.adventure && matches!(kind, Isard | Marmot);
        // An approaching runner can provoke flight before the initial
        // lookout interval has elapsed, particularly at high replay speed.
        if self.activity == Alert && distance < alarm * 0.46 {
            self.timer = self.timer.min(match kind {
                Marmot if encounter => 1.65,
                Isard if encounter => 1.2,
                _ => 0.28,
            });
        }
        let burrow = kind == Marmot && (c.snow || c.rain > 2. || c.sun < 0.);
        self.timer = (self.timer - dt).max(0.);
        match self.activity {
            Feed | Return if noticed || burrow => {
                self.activity = Alert;
                self.alarm = !(burrow || encounter && kind == Marmot);
                self.timer = match kind {
                    _ if burrow => 0.,
                    Isard if encounter => 3. + self.seed * 2.,
                    Marmot if encounter => 2.8 + self.seed * 0.7,
                    _ => 0.65 + self.seed,
                };
            }
            Alert if self.timer <= 0. || encounter && burrow => {
                self.activity = if distance < alarm * 0.69
                    || burrow
                    || warn && kind == Marmot
                    || encounter && noticed
                {
                    Escape
                } else if noticed {
                    Alert
                } else {
                    Return
                };
                self.timer = match kind {
                    Bear => 20.,
                    Isard if encounter => 4. + self.seed * 2.,
                    Isard => 6.,
                    Marmot => 4.,
                    _ => 2.,
                };
            }
            Escape if kind == Marmot && self.point.distance(self.home) < 0.32 => {
                self.activity = Shelter;
                self.timer = 15. + self.seed * 22.;
            }
            Shelter if !burrow && !noticed && self.timer <= 0. => self.activity = Return,
            // Stay clear instead of looping back into the same stationary hiker.
            Escape if encounter && kind == Isard && self.timer <= 0. && distance > alarm => {
                self.activity = StandOff;
            }
            StandOff
                if !c.adventure
                    || c.runner.is_none_or(|p| p.distance(self.home) > alarm + 10.) && !noticed =>
            {
                self.activity = Return;
            }
            StandOff if distance < alarm * 0.8 => {
                self.activity = Alert;
                self.timer = 1.5;
            }
            Escape
                if !encounter && kind != Marmot && self.timer <= 0. && distance > alarm * 0.8 =>
            {
                self.activity = Return
            }
            Return if self.point.distance(self.home) < 6. => self.activity = Feed,
            _ => {}
        }
        let vigilant = matches!(self.activity, Alert | Escape);
        let previous = self.vigilance;
        self.vigilance += (f32::from(vigilant) - self.vigilance) * (dt * 4.).min(1.);
        // Raise the alarm once the sentry is upright. The audio mixer
        // selects the nearest call and suppresses the rest of the colony.
        if encounter
            && kind == Marmot
            && !burrow
            && self.activity == Alert
            && previous < 0.85
            && self.vigilance >= 0.85
        {
            self.alarm = true;
        }
        let (goal, speed): (Vec2, f32) = match self.activity {
            Escape if kind == Marmot => (self.home - self.point, 3.2),
            Escape => {
                let flee = match kind {
                    Bear => 7.,
                    Isard if encounter && distance > alarm * 0.46 => 2.6,
                    Isard => 6.5,
                    Sheep => 2.9,
                    _ => 1.6,
                };
                (
                    delta.normalize_or_zero() + bearing(self.seed * TAU) * 0.20,
                    flee,
                )
            }
            Shelter | Alert | StandOff => (Vec2::ZERO, 0.),
            _ => {
                let rest = (now * 0.12 + f64::from(self.seed) * 71.).sin() > 0.33;
                let pace = if kind == Bear {
                    if c.sun > 18. {
                        0.09
                    } else {
                        1.25
                    }
                } else if rest && self.activity == Feed {
                    0.
                } else {
                    0.68
                };
                (self.roam(now) - self.point, pace)
            }
        };
        let mut desired = goal.normalize_or_zero() * speed.min(goal.length() / dt.max(0.01));
        let turning = encounter && self.activity == Escape && goal.length_squared() > 0.;
        if turning {
            // Pivot first instead of sliding backwards while facing the hiker.
            self.turn(goal.x.atan2(goal.y), dt);
            desired *= bearing(self.yaw).dot(goal.normalize()).max(0.);
        }
        self.velocity = self.velocity.lerp(desired, (dt * 5.).min(1.));
        if self.activity == Alert && !burrow {
            self.turn((-delta.x).atan2(-delta.y), dt);
        } else if !turning && self.velocity.length() > 0.03 {
            self.turn(self.velocity.x.atan2(self.velocity.y), dt);
        }
        let from = self.point;
        let next = from + self.velocity * dt;
        if self.velocity.length_squared() < 1e-6 && self.activity != Escape {
            self.moving = 0.;
            return;
        }
        if let Some(h) = ground(from) {
            let max_slope = match kind {
                Isard => 1.58,
                Bear | Marmot => 1.1,
                _ => 0.72,
            };
            if ground(next).is_some_and(|y| (y - h).abs() <= 0.03 + from.distance(next) * max_slope)
            {
                self.point = next;
            } else if kind == Marmot && self.activity == Escape && self.timer <= 0. {
                self.activity = Shelter;
            }
        } else if kind == Bear {
            self.point = self.roam(now);
        }
        let travel = self.point.distance(from);
        self.moving = (travel / dt * 1.35).min(1.);
        self.gait = (self.gait + travel * TAU / (self.species.size() * 1.25)) % TAU;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn population() -> Population {
        Population::new(&LocalProjection::local_equirectangular(0.615, 42.66), 0.)
    }
    fn calm() -> Scene {
        Scene {
            adventure: false,
            cloud: 0.,
            runner: None,
            speed: 0.,
            wind: Vec2::ZERO,
            rain: 0.,
            snow: false,
            sun: 30.,
        }
    }
    fn flat(_: Vec2) -> Option<f32> {
        Some(1450.)
    }
    fn camera(p: Vec2) -> Vec3 {
        Vec3::new(p.x, 1451., p.y)
    }
    #[test]
    fn seven_populations_and_distinct_individuals() {
        let pop = population();
        let mut counts = [0; 7];
        for a in &pop.animals {
            counts[a.species as usize] += 1;
        }
        assert_eq!(counts, [1, 50, 30, 2, 12, 162, 37]);
        assert_eq!(HABITATS.iter().filter(|h| h.0 == Sheep).count(), 2);
        assert_eq!(HABITATS.iter().filter(|h| h.0 == Cow).count(), 3);
        assert_eq!(pop.animals[0].point, population().animals[0].point);
    }
    #[test]
    fn alarm_propagates_and_marmots_resurface_only_when_safe() {
        let mut p = population();
        let home = p.animals[1].home;
        let scene = Scene {
            runner: Some(home),
            speed: 4.,
            ..calm()
        };
        p.advance(0.1, camera(home), scene, &flat);
        assert_eq!(p.animals[1].activity, Alert);
        assert!(p.animals[1].alarm);
        assert!(p.animals[2].vigilance > 0.);
        for _ in 0..10 {
            p.advance(5., camera(home), scene, &flat);
        }
        assert_eq!(p.animals[1].activity, Shelter);
        p.advance(5., camera(home), calm(), &flat);
        assert_ne!(p.animals[1].activity, Shelter);
    }
    #[test]
    fn rain_night_and_pause() {
        let mut p = population();
        let home = p.animals[1].home;
        p.advance(
            5.,
            camera(home),
            Scene {
                rain: 10.,
                ..calm()
            },
            &flat,
        );
        assert_eq!(p.animals[1].activity, Shelter);
        for a in p.animals.iter().filter(|a| a.species.bird()) {
            assert_eq!(a.activity, Shelter);
        }
        p.advance(
            5.,
            camera(home),
            Scene {
                sun: -10.,
                ..calm()
            },
            &flat,
        );
        assert_eq!(p.animals[1].activity, Shelter);
        let point = p.animals[0].point;
        p.advance(0., camera(home), calm(), &flat);
        assert_eq!(p.animals[0].point, point);
        assert_eq!(p.time, 10.);
    }
    #[test]
    fn speed_and_wind_change_alert_radius_and_flight_increases_distance() {
        let mut p = population();
        let a = p.animals.iter_mut().find(|a| a.species == Isard).unwrap();
        let origin = a.home;
        let walker = Scene {
            runner: Some(origin - Vec2::X * 55.),
            wind: -Vec2::X * 7.,
            ..calm()
        };
        a.walk(0., 0.1, walker, false, &flat);
        assert_eq!(a.activity, Feed);
        a.walk(
            0.1,
            0.1,
            Scene {
                speed: 6.,
                wind: Vec2::X * 7.,
                ..walker
            },
            false,
            &flat,
        );
        assert_eq!(a.activity, Alert);
        for i in 1..30 {
            a.walk(
                0.1 + i as f64 * 0.1,
                0.1,
                Scene {
                    runner: Some(origin - Vec2::X * 5.),
                    ..calm()
                },
                false,
                &flat,
            );
        }
        assert!(a.point.x > origin.x + 5.);
    }
    #[test]
    fn adventure_isard_tracks_the_hiker_then_keeps_its_distance() {
        let mut p = population();
        let a = p.animals.iter_mut().find(|a| a.species == Isard).unwrap();
        let home = a.home;
        let mut scene = Scene {
            adventure: true,
            runner: Some(home + Vec2::X * 30.),
            ..calm()
        };
        let tick = |a: &mut Animal, scene: Scene, n| {
            for _ in 0..n {
                a.walk(0., 0.1, scene, false, &flat);
            }
        };
        tick(a, scene, 12);
        assert!(bearing(a.yaw).dot(Vec2::X) > 0.99);
        scene.runner = Some(home + Vec2::Y * 30.);
        tick(a, scene, 12);
        assert!(bearing(a.yaw).dot(Vec2::Y) > 0.99);
        assert_eq!(a.activity, Alert);
        assert_eq!(a.point, home);
        tick(a, scene, 180);
        assert_eq!(a.activity, StandOff);
        assert!(a.point.distance(scene.runner.unwrap()) > 40.);
        let away = a.point;
        tick(a, scene, 100);
        assert_eq!(a.point, away);
        scene.runner = None;
        tick(a, scene, 10);
        assert_eq!(a.activity, Return);
        assert!(a.point.distance(home) < away.distance(home));
    }

    #[test]
    fn adventure_arrival_does_not_replay_distant_ticks_as_an_encounter() {
        let mut p = population();
        let home = p.animals[1].home;
        p.advance(1.95, camera(Vec2::ZERO), calm(), &flat);
        let scene = Scene {
            adventure: true,
            runner: Some(home),
            ..calm()
        };
        p.advance(0., camera(home), scene, &flat);
        assert_eq!(p.animals[1].activity, Feed);
        p.advance(0.05, camera(home), scene, &flat);
        assert_eq!(p.animals[1].activity, Alert);
        assert!(p.animals[1].vigilance < 0.1);
        assert!(!p.animals[1].alarm);
    }

    #[test]
    fn adventure_marmot_whistles_upright_once_before_hiding() {
        let mut p = population();
        let at = p.animals[1].home;
        let scene = Scene {
            adventure: true,
            runner: Some(at + Vec2::X * 5.),
            ..calm()
        };
        let tick = crate::aventure::SPEED as f32 * 0.1;
        p.advance(tick, camera(at), scene, &flat);
        assert!(!p.animals[1].alarm);
        let mut calls = 0;
        for _ in 0..10 {
            p.advance(tick, camera(at), scene, &flat);
            let a = &mut p.animals[1];
            assert_eq!(a.activity, Alert);
            if std::mem::take(&mut a.alarm) {
                assert!(a.vigilance >= 0.85);
                calls += 1;
            }
        }
        assert_eq!(calls, 1);
        p.advance(0., camera(at), scene, &flat);
        assert_eq!(p.animals[1].activity, Alert);
        for _ in 0..30 {
            p.advance(tick, camera(at), scene, &flat);
            assert!(!p.animals[1].alarm);
        }
        assert_eq!(p.animals[1].activity, Shelter);
        for rain in [false, true] {
            let mut wet = population();
            let weather = Scene {
                sun: if rain { 45. } else { -5. },
                rain: if rain { 4. } else { 0. },
                ..scene
            };
            for _ in 0..20 {
                wet.advance(tick, camera(at), weather, &flat);
                assert!(!wet.animals[1].alarm);
            }
            assert_eq!(wet.animals[1].activity, Shelter);
        }
    }

    #[test]
    fn adventure_griffon_banks_into_sunny_lift_then_glides_down() {
        let scene = Scene {
            adventure: true,
            sun: 50.,
            ..calm()
        };
        let mut p = population();
        let a = p.animals.iter_mut().find(|a| a.species == Griffon).unwrap();
        let cycle = |a: &mut Animal, weather| {
            let mut low = f32::MAX;
            let mut high = 0_f32;
            let mut banks = [0_f32; 2];
            for i in 0..200 {
                let previous = a.altitude;
                a.fly(i as f64, 1., weather, &flat);
                assert!(a.altitude >= 1462.);
                assert_eq!(a.moving, 0.);
                low = low.min(a.altitude);
                high = high.max(a.altitude);
                if i > 0 {
                    let direction = usize::from(a.altitude > previous);
                    banks[direction] = banks[direction].max(a.bank);
                }
            }
            (high - low, banks)
        };
        let (rise, [glide, climb]) = cycle(a, scene);
        assert!(rise > 85. && climb > glide);
        for weather in [
            Scene { cloud: 1., ..scene },
            Scene { rain: 3., ..scene },
            Scene {
                wind: Vec2::X * 20.,
                ..scene
            },
        ] {
            a.flight_floor = 0.;
            assert_eq!(cycle(a, weather).0, 0.);
        }
        a.fly(0., 1., Scene { sun: -5., ..scene }, &flat);
        assert_eq!(a.activity, Shelter);
    }

    #[test]
    fn terrain_barrier_and_orbit_clearance() {
        let mut p = population();
        let cow = p.animals.iter_mut().find(|a| a.species == Cow).unwrap();
        let at = cow.point;
        let cliff = |point: Vec2| {
            if point.x > at.x {
                Some(2500.)
            } else {
                flat(point)
            }
        };
        for i in 0..45 {
            cow.walk(
                i as f64 * 0.1,
                0.1,
                Scene {
                    runner: Some(at - Vec2::X),
                    ..calm()
                },
                false,
                &cliff,
            );
        }
        assert!(cow.point.x <= at.x);
        p.advance(1., camera(at), calm(), &flat);
        for a in p.animals.iter().filter(|a| a.species.bird()) {
            assert!(a.altitude > 1450.);
            assert_ne!(a.home, a.point);
        }
    }
    #[test]
    fn cinema_animates_resting_mammals_and_gliding_birds_only_when_time_advances() {
        // At rest and in a glide there is no gait progression from the simulation.
        for a in &population().animals {
            assert_eq!(a.moving, 0.);
            let cinema = |t| {
                let mut parts = Vec::new();
                anatomy::cinema_pose(a, Vec3::ZERO, Vec3::Y, t, &mut parts);
                parts
            };
            let now = cinema(0.5);
            let bytes = bytemuck::cast_slice::<_, u8>(&now);
            assert!(bytes == bytemuck::cast_slice::<_, u8>(&cinema(0.5)));
            assert!(
                bytes != bytemuck::cast_slice::<_, u8>(&cinema(1.75)),
                "{:?}",
                a.species
            );
        }
    }

    #[test]
    fn articulated_mesh_is_finite_at_both_detail_levels() {
        let mut p = population();
        p.advance(0.5, camera(p.animals[0].home), calm(), &flat);
        for a in &p.animals {
            for detail in [false, true] {
                let mut parts = Vec::new();
                anatomy::pose(a, Vec3::ZERO, Vec3::Y, 0.5, detail, &mut parts);
                assert!(parts.len() > 10);
                if detail {
                    let mut close = Vec::new();
                    anatomy::close_pose(a, Vec3::ZERO, Vec3::Y, 0.5, &mut close);
                    assert!(close.len() > parts.len() && close.len() < 200);
                    parts.extend(close);
                    anatomy::cinema_pose(a, Vec3::ZERO, Vec3::Y, 0.5, &mut parts);
                }
                for part in parts {
                    for axis in [part.x, part.y, part.z] {
                        assert!(axis.iter().all(|n| n.is_finite()));
                        assert!(axis[..3].iter().any(|v| v.abs() > 0.));
                    }
                }
            }
        }
    }
}
