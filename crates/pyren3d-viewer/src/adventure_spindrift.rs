//! A gust crosses the landscape in world space. Only the travel time over
//! distant terrain is compressed. Close to the walker it moves at gust speed.
use crate::snowpack::Snowpack;
use glam::{Vec2, Vec3};
use pyren3d_terrain::{
    fauna::anatomy::Part,
    vegetation::smoothstep,
    weather::{atmo::temperature_at, Conditions, MeteoParams},
};

pub struct Snow<'a> {
    pub pack: &'a Snowpack,
    pub weather: &'a Conditions,
}

impl Snow<'_> {
    fn loose(&self, altitude: f32) -> f32 {
        let w = self.weather;
        let temp = temperature_at(MeteoParams::v1(), w.t_c, w.altitude_m, altitude as f64);
        // Keep the permanent-snow estimate conservative. Lower down only
        // the transient mantle can supply loose snow, even on a glacier.
        let cover = self
            .pack
            .cover(altitude)
            .max(smoothstep(3000., 3200., altitude));
        smoothstep(0.35, 0.85, cover) * smoothstep(0., 4., -temp as f32)
    }
}

#[derive(Default)]
pub struct Spindrift {
    origin: Vec2,
    direction: Vec2,
    speed: f32,
    age: f32,
    strength: f32,
    cycle: f32,
    crests: Vec<Vec2>,
}

// Look for convex breaks along the wind, never a camera-relative
// skyline. Sample once per gust, keeping at most one crest per lane.
fn find_crests(
    crests: &mut Vec<Vec2>,
    origin: Vec2,
    direction: Vec2,
    height: &impl Fn(Vec2) -> Option<f32>,
) {
    crests.clear();
    for lane in -6..=6 {
        let from = origin + direction.perp() * (lane as f32 * 85.);
        let mut best = 0.;
        let mut crest = None;
        let mut previous = None;
        let mut current = None;
        for step in 1..=34 {
            let p = from - direction * (step as f32 * 50.);
            let next = height(p);
            if let (Some(a), Some(h), Some(b)) = (previous, current, next) {
                let prominence = h - (a + b) * 0.5;
                if h > 2000. && h >= a && h >= b && prominence > 2. {
                    let score = prominence + (h - 2000.) * 0.035;
                    if score > best {
                        best = score;
                        crest = Some(p + direction * 50.);
                    }
                }
            }
            previous = current;
            current = next;
        }
        crests.extend(crest);
    }
}

#[derive(Default)]
pub struct Banners {
    origin: Vec2,
    direction: Vec2,
    refresh: f32,
    age: f32,
    travel: f32,
    crests: Vec<Vec2>,
}

impl Banners {
    /// Background plumes have their own clock and crest cache. They never
    /// feed the walker's gust intensity, exposure or footprint simulation.
    pub fn draw(
        &mut self,
        dt: f32,
        eye: Vec2,
        wind: Vec2,
        snow: &Snow,
        height: &impl Fn(Vec2) -> Option<f32>,
        parts: &mut Vec<Part>,
    ) {
        let speed = wind.length();
        let gust_speed = (snow.weather.gust_mps as f32).clamp(0., 25.).max(speed);
        let lift = smoothstep(1.5, 5., speed) * smoothstep(5., 14., gust_speed);
        if lift <= 0. || snow.loose(3400.) <= 0. {
            self.refresh = 0.;
            return;
        }
        let dir = wind / speed;
        // Centre the existing thirteen search lanes around the camera.
        let origin = eye + dir * 875.;
        self.age += dt;
        self.travel = (self.travel + dt * (speed + 0.52 * (gust_speed - speed)) / 82.).fract();
        self.refresh -= dt;
        if self.refresh <= 0.
            || self.origin.distance(origin) > 160.
            || self.direction.dot(dir) < 0.97
        {
            self.direction = dir;
            self.origin = origin;
            find_crests(&mut self.crests, self.origin, self.direction, height);
            self.refresh = if self.crests.is_empty() { 1. } else { 6. };
        }
        for &base in &self.crests {
            let Some(h) = height(base) else { continue };
            let range = base.distance(eye);
            let seed = base.dot(Vec2::new(0.021, 0.037));
            let gust = 0.65 + 0.35 * (self.age * 1.35 - seed).sin();
            let strength = lift * snow.loose(h) * smoothstep(20., 90., range) * gust;
            if strength < 0.01 {
                continue;
            }
            for i in 0..6 {
                let t = (self.travel + (seed + i as f32 / 6.)).rem_euclid(1.);
                let curl = (seed + i as f32 * 2.4 + t * 5.).sin();
                let p = base + dir * (82. * t) + dir.perp() * (curl * 7. * t);
                let rise = 1.5 + (22. + 12. * curl) * t.sqrt();
                let size = Vec3::new(14. + 22. * t, 4. + 12. * t, 8. + 9. * t);
                puff(
                    parts,
                    p,
                    h + rise,
                    dir,
                    size,
                    strength * smoothstep(0., 0.13, t) * (1. - t * t),
                );
            }
        }
    }
}

impl Spindrift {
    fn phase(&self, p: Vec2) -> f32 {
        let along = (p - self.origin).dot(self.direction);
        self.age - along.signum() * 2. * (along.abs() / (2. * self.speed)).ln_1p()
    }

    pub fn intensity(&self, p: Vec2, altitude: f32, snow: &Snow) -> f32 {
        let gust = self.pulse(p);
        if gust > 0. {
            gust * snow.loose(altitude)
        } else {
            0.
        }
    }

    fn pulse(&self, p: Vec2) -> f32 {
        if self.strength == 0. {
            return 0.;
        }
        let t = self.phase(p);
        if !(0. ..3.4).contains(&t) {
            return 0.;
        }
        self.strength * smoothstep(0., 0.75, t) * (1. - smoothstep(1.4, 3.4, t))
    }

    /// The same front can cross dry rock. Wind across the path loads the
    /// walker more strongly than wind blowing along the route.
    pub fn pressure(&self, here: Vec2, course: f32, fatigue: f32, grams: u32) -> f32 {
        let (s, c) = course.to_radians().sin_cos();
        let cross = self.direction.dot(Vec2::new(c, -s)).abs();
        let load = (grams as f32 / 16000.).min(1.);
        (self.pulse(here) * (0.58 + 0.38 * cross + 0.18 * fatigue + 0.14 * load)).clamp(0., 1.)
    }

    pub fn advance(
        &mut self,
        dt: f32,
        here: Vec2,
        wind: Vec2,
        snow: &Snow,
        height: &impl Fn(Vec2) -> Option<f32>,
    ) {
        let speed = (snow.weather.gust_mps as f32).clamp(0., 25.);
        let strength = smoothstep(5., 13., speed);
        if strength <= 0. || wind.length_squared() < 1. {
            self.strength = 0.;
            return;
        }
        let direction = wind.normalize();
        if self.strength == 0.
            || self.age > 9. + 3. * self.cycle
            || self.origin.distance_squared(here) > 160. * 160.
            || self.direction.dot(direction) < 0.9
        {
            self.direction = direction;
            self.origin = here;
            self.speed = speed;
            self.age = -2. * (1650. / (2. * speed)).ln_1p();
            self.cycle = (self.cycle + 0.618).fract();
            if snow.loose(3400.) > 0. {
                find_crests(&mut self.crests, self.origin, self.direction, height);
            } else {
                self.crests.clear();
            }
        }
        self.strength = strength;
        self.age += dt;
    }

    pub fn draw(
        &self,
        here: Vec2,
        snow: &Snow,
        ground: &impl Fn(Vec2) -> Option<f32>,
        parts: &mut Vec<Part>,
    ) {
        if self.strength <= 0. {
            return;
        }
        let wind = self.direction;
        let side = wind.perp();
        for (i, &base) in self.crests.iter().enumerate() {
            let phase = self.phase(base);
            if !(0. ..3.4).contains(&phase) {
                continue;
            }
            let Some(h) = ground(base) else { continue };
            let strength = self.intensity(base, h, snow);
            if strength <= 0. {
                continue;
            }
            // Stagger the curls along a widening, rising banner.
            for j in 0..14 {
                let seed = i as f32 * 2.4 + j as f32 * 3.81 + self.cycle * 6.;
                let t = (phase * 0.42 + j as f32 / 14.).fract();
                let travel = self.speed * 4. * t;
                let p = base + wind * travel + side * (seed.sin() * (9. + t * 11.));
                let lift = 3. + t.sqrt() * (33. + 11. * (seed + phase).sin());
                let size = Vec3::new(13. + 22. * t, 5. + 11. * t, 12. + 12. * t);
                let fade = smoothstep(0., 0.14, t) * (1. - t);
                puff(parts, p, h + lift, wind, size, strength * fade);
            }
        }

        // Wind-parallel strips wrap outside the visible patch. Subtract
        // the walker's displacement so turning or walking cannot drag them.
        let offset = here - self.origin;
        for i in 0..136 {
            let seed = i as f32 + 73. * self.cycle;
            // Broader sheets on the approach give way to low streaks and
            // individual grains near the boots.
            let distant = i >= 88;
            let scale = if distant { 10. } else { 1. };
            let travel = self.speed * self.age * (0.55 + 0.22 * (seed * 3.7).sin());
            let x = (seed * 17.7 + (travel - offset.dot(wind)) / scale).rem_euclid(44.) - 22.;
            let z = (seed * 6.31 - offset.dot(side) / scale).rem_euclid(18.) - 9.;
            let p = here + (wind * x + side * z) * scale;
            let phase = self.phase(p);
            if !(0. ..3.4).contains(&phase) {
                continue;
            }
            let mut fade =
                (1. - smoothstep(15., 22., x.abs())) * (1. - smoothstep(6., 9., z.abs()));
            if distant {
                fade *= smoothstep(1.5, 5., x.abs());
            }
            if fade < 0.015 {
                continue;
            }
            let Some(h) = ground(p) else { continue };
            let density = self.intensity(p, h, snow) * fade;
            if density < 0.015 {
                continue;
            }
            let curl = 0.5 + 0.5 * (seed * 2.4 + self.age * 3.).sin();
            let (lift, size) = if distant {
                (0.6 + 1.5 * curl, Vec3::new(9., 1.4 + curl, 4.))
            } else if i >= 40 {
                (0.08 + 1.12 * curl, Vec3::new(0.10, 0.022, 0.022))
            } else {
                (0.10 + 0.31 * curl, Vec3::new(2.2, 0.13 + 0.19 * curl, 0.60))
            };
            puff(parts, p, h + lift, wind, size, density);
        }
    }
}

// Use the existing depth-tested, translucent batch. Tag (14, 15) carries
// opacity. The long axis follows the gust, even when the camera rotates.
fn puff(parts: &mut Vec<Part>, p: Vec2, h: f32, wind: Vec2, size: Vec3, density: f32) {
    if density < 0.005 {
        return;
    }
    let dir = Vec3::new(wind.x, 0., wind.y);
    parts.push(Part {
        origin: [p.x, h, p.y, 14. + density.min(0.99)],
        x: (dir * size.x).extend(0.94).to_array(),
        y: (Vec3::Y * size.y).extend(0.97).to_array(),
        z: (dir.cross(Vec3::Y) * size.z).extend(1.).to_array(),
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::footprints::Footprints;
    use pyren3d_terrain::weather::{conditions_at, ScenarioId, Source};

    fn cold() -> Conditions {
        let id = ScenarioId::BeauFroid;
        let mut c = conditions_at(
            MeteoParams::v1(),
            &id.scenario().values,
            Source::Scenario(id),
            2400.,
        );
        c.t_c = -8.;
        c.gust_mps = 14.;
        c
    }

    fn ridge(p: Vec2) -> Option<f32> {
        Some(3200. - (p.x + 800.).abs() * 0.4)
    }

    #[test]
    fn background_snow_is_bounded_and_stays_on_cold_crests() {
        let mut drift = Banners::default();
        let snow = Snow {
            pack: &Snowpack::default(),
            weather: &cold(),
        };
        let mut parts = Vec::new();
        let peak = |p: Vec2| Some(3270. - (p.x - 200.).abs() * 0.5);
        drift.draw(0.1, Vec2::ZERO, Vec2::X * 6.8, &snow, &peak, &mut parts);
        assert!(!parts.is_empty() && parts.len() <= 13 * 6);
        assert!(parts.iter().all(|p| p.origin[1] > 3250.));
        parts.clear();
        drift.draw(0.1, Vec2::ZERO, Vec2::X, &snow, &peak, &mut parts);
        drift.draw(
            0.1,
            Vec2::ZERO,
            Vec2::X * 6.8,
            &snow,
            &|_| Some(3200.),
            &mut parts,
        );
        assert!(parts.is_empty());
    }

    #[test]
    fn only_a_snowy_upwind_crest_lifts_before_the_walker() {
        let mut g = Spindrift::default();
        let snow = Snow {
            pack: &Snowpack::default(),
            weather: &cold(),
        };
        let mut parts = Vec::new();
        g.advance(2.4, Vec2::ZERO, Vec2::X * 10., &snow, &ridge);
        g.draw(Vec2::ZERO, &snow, &ridge, &mut parts);
        assert!(!parts.is_empty() && parts.len() <= 13 * 14);
        assert!(parts
            .iter()
            .all(|p| (-800. ..-740.).contains(&p.origin[0]) && p.origin[1] > 3200.));
        assert_eq!(g.intensity(Vec2::ZERO, 3200., &snow), 0.);
        // Reverse the wind. The same crest is now downwind.
        g.advance(2.4, Vec2::ZERO, Vec2::NEG_X * 10., &snow, &ridge);
        assert!(g.crests.is_empty());
    }

    #[test]
    fn drift_works_across_the_tracks_then_leaves_new_steps_intact() {
        let mut g = Spindrift::default();
        let mut pack = Snowpack::default();
        pack.bands = [[1.; 4]; 4];
        let snow = Snow {
            pack: &pack,
            weather: &cold(),
        };
        let mut tracks = Footprints::default();
        let mut parts = Vec::new();
        for x in [-20., 20.] {
            tracks.stamp(Vec3::new(x, 2400., 0.), 90., 0, &pack, false, None);
        }
        let dt = 1. / 30.;
        let mut crossed = false;
        for _ in 0..(14 * 30) {
            g.advance(dt, Vec2::ZERO, Vec2::X * 10., &snow, &|_| Some(2400.));
            tracks.bury(dt, |p, h| g.intensity(p, h, &snow));
            tracks.update(dt, Vec2::ZERO, &pack);
            if g.age.abs() < dt * 0.5 {
                crossed = true;
                assert!(tracks.grid.marks[0][1][2] < 0.95);
                assert_eq!(tracks.grid.marks[1][1][2], 1.);
            }
            if (1. ..1. + dt).contains(&g.age) {
                g.draw(Vec2::ZERO, &snow, &|_| Some(2400.), &mut parts);
            }
        }
        assert!(crossed);
        assert!(!parts.is_empty() && parts.len() <= 136);
        assert!(tracks.grid.marks.is_empty());
        tracks.stamp(Vec3::Y * 2400., 0., 1, &pack, false, None);
        tracks.bury(dt, |p, h| g.intensity(p, h, &snow));
        tracks.update(dt, Vec2::ZERO, &pack);
        assert_eq!(tracks.grid.marks[0][1][2], 1.);
    }

    #[test]
    fn dry_front_crosses_the_path_and_releases_without_snow() {
        let mut g = Spindrift::default();
        let pack = Snowpack::default();
        let mut weather = cold();
        weather.t_c = 25.;
        weather.gust_mps = 16.;
        let snow = Snow {
            pack: &pack,
            weather: &weather,
        };
        g.advance(0., Vec2::ZERO, Vec2::X * 10., &snow, &ridge);
        assert_eq!(g.pressure(Vec2::ZERO, 0., 1., 20000), 0.);
        g.age = 1.;
        let cross = g.pressure(Vec2::ZERO, 0., 0., 0);
        assert!(cross > g.pressure(Vec2::ZERO, 90., 0., 0));
        assert!(g.pressure(Vec2::ZERO, 0., 1., 20000) > cross);
        assert_eq!(g.intensity(Vec2::ZERO, 2400., &snow), 0.);
        g.age = 4.;
        assert_eq!(g.pressure(Vec2::ZERO, 0., 1., 20000), 0.);
    }

    #[test]
    fn calm_thaw_bare_ground_and_missing_terrain_produce_no_spray() {
        let mut g = Spindrift::default();
        let pack = Snowpack::default();
        let mut weather = cold();
        let snow = Snow {
            pack: &pack,
            weather: &weather,
        };
        g.advance(0., Vec2::ZERO, Vec2::X * 10., &snow, &|_| None);
        g.age = 1.;
        assert_eq!(g.intensity(Vec2::ZERO, 2400., &snow), 0.);
        assert_eq!(g.intensity(Vec2::ZERO, 3200., &snow), 1.);
        let mut parts = Vec::new();
        g.draw(Vec2::ZERO, &snow, &|_| None, &mut parts);
        assert!(parts.is_empty());
        for (temp, gust) in [(12., 14.), (-8., 4.)] {
            weather.t_c = temp;
            weather.gust_mps = gust;
            let snow = Snow {
                pack: &pack,
                weather: &weather,
            };
            g.advance(0.1, Vec2::ZERO, Vec2::X * 3., &snow, &ridge);
            assert_eq!(g.intensity(Vec2::ZERO, 3200., &snow), 0.);
        }
    }
}
