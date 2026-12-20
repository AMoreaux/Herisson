use super::*;
use pyren3d_terrain::weather::openmeteo::CellValues;

pub const DURATION: f64 = 30.;
pub const SPEED: f64 = 3.2;
pub const COUNT: usize = 20;
pub const REST: f64 = 6.;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Sky {
    Mist,
    Clear,
    Pines,
    Still,
    Gale,
    Inversion,
    Flurry,
    Snow,
    Shower,
    Thunder,
    Clearing,
    Dusk,
    Moon,
    Perseids,
    Camp,
}
use Sky::*;

struct Scene {
    way: u64,
    start: f64,
    utc: f64,
    sky: Sky,
    shot: [f64; 4],
    turn: f64,
}

// Distances along the local OSM extract, UTC minutes since midnight, then
// bearing, range, rise and tilt. Signed turns point into the uphill bank.
const fn scene(
    way: u64,
    start: f64,
    day: u64,
    minute: u64,
    sky: Sky,
    shot: [f64; 4],
    turn: f64,
) -> Scene {
    Scene {
        way,
        start,
        utc: ((day + minute * 60) * 1000) as f64,
        sky,
        shot,
        turn,
    }
}
const VENASQUE: u64 = 1190012181;
const MAY: u64 = 1_779_062_400; // 18 May 2026
const AUG: u64 = 1_786_492_800; // 12 August
const OCT: u64 = 1_791_936_000; // 14 October
const JAN: u64 = 1_768_694_400; // 18 January
const SEP: u64 = 1_788_998_400; // 10 September
const JAN_MOON: u64 = 1_767_398_400; // 3 January

#[rustfmt::skip]
const SCENES: [Scene; COUNT] = [
    // First light, from the valley floor to the crest.
    scene(192313115, 165., MAY, 268, Mist, [95., 33., 15., 3.], -42.),       // La Besurta
    scene(1498147180, 309., AUG, 295, Inversion, [77., 59., 26., 7.], -48.), // Aneto
    scene(175572128, 1118., MAY, 386, Clear, [-140., 19., 7., 2.], -39.),   // La Renclusa
    scene(192728278, 20., SEP, 458, Still, [25., 21., 10., 4.], 52.),         // Villamuerta
    scene(180322084, 113., OCT, 499, Pines, [62., 8., 2., 9.], -54.),        // Gorgas de Alba
    // First gusts, the high cloud deck, snow on the ridge.
    scene(725990130, 64., OCT, 560, Gale, [-26., 12., 4., 0.], -41.),       // Lliterola
    scene(220285016, 454., SEP, 583, Inversion, [150., 68., 36., 7.], 50.), // Perdiguero
    scene(220277131, 212., JAN, 592, Flurry, [171., 22., 9., 1.], 44.),     // Remuñe
    scene(835318758, 348., JAN, 661, Snow, [-38., 47., 26., 4.], -39.),     // Pico de Coronas
    scene(695775233, 768., AUG, 715, Still, [-166., 39., 29., 1.], -51.),   // Cregüeña
    // A front crosses the valley. Let the rain die away at ground level.
    scene(49157383, 126., SEP, 770, Shower, [-119., 13., 4., 1.], -45.),    // Refugio de Coronas
    scene(122269931, 2064., AUG, 834, Thunder, [108., 32., 13., 9.], -55.), // Ibón Bajo de Vallibierna
    scene(220277132, 585., SEP, 902, Clearing, [119., 11., 3., 6.], 46.),    // Remuñe
    scene(696463888, 1876., AUG, 1060, Clear, [-78., 74., 40., 4.], 42.),   // Russell
    scene(1420258065, 180., AUG, 1128, Clear, [-64., 45., 20., 12.], 48.),  // Vallibierna
    // Low in the meadow, past the windows, then up into the night.
    scene(192313115, 406., AUG, 1188, Dusk, [106., 6., 0.6, 1.], 43.),      // La Besurta
    scene(VENASQUE, 1189., AUG, 1196, Clear, [-34., 13., 4., 2.], 39.),    // Refuge de Vénasque
    scene(695974922, 730., JAN_MOON, 1270, Moon, [29., 48., 21., 11.], -43.), // Maladeta
    scene(256899548, 398., AUG, 1300, Perseids, [23., 14., 4., 34.], -50.), // Sauvegarde
    scene(192313115, 0., AUG, 1360, Camp, [90., 7., 2., 0.], 0.),           // La Besurta
];

impl Journey {
    pub(super) fn crossing(trails: &[Trail], projection: LocalProjection) -> Option<Self> {
        let path = |shot: &Scene| {
            // The final way to the hut is only 80 m. Use the joined descent
            // so the runner can approach its lit facade from across the lake.
            if shot.way == VENASQUE {
                return Self::from_trails(Story::Return, trails, projection);
            }
            let way = trails.iter().find(|way| way.osm_id == shot.way)?;
            let points = way
                .coords
                .iter()
                .map(|&(lon, lat)| {
                    let (x, z) = projection.to_local(lon, lat);
                    DVec2::new(x, z)
                })
                .collect();
            Self::new(Story::Crossing, points)
        };
        let mut journey = path(&SCENES[0])?;
        journey.legs.push(std::mem::take(&mut journey.line));
        for scene in &SCENES[1..] {
            journey.legs.push(path(scene)?.line);
        }
        Some(journey)
    }
    pub fn chapter(&self) -> (usize, f64) {
        Self::chapter_at(self.seconds())
    }
    pub(super) fn chapter_at(s: f64) -> (usize, f64) {
        let i = ((s / DURATION) as usize).min(COUNT - 1);
        (i, (s - i as f64 * DURATION) / DURATION)
    }
    pub(super) fn crossing_turn(gate: usize) -> f64 {
        SCENES[gate - 1].turn.to_radians()
    }
    pub(super) fn crossing_distance(i: usize, progress: f64, length: f64) -> f64 {
        let run = if i == COUNT - 1 {
            DURATION - REST
        } else {
            DURATION
        };
        let start = if i == COUNT - 1 {
            length - run * SPEED - 3.
        } else {
            SCENES[i].start
        };
        start.clamp(0., length - run * SPEED) + (progress * DURATION).min(run) * SPEED
    }
    pub fn tunnel(&self) -> f64 {
        self.passage().map_or(0., |p| p.depth())
    }
    pub(super) fn crossing_clock(&self) -> f64 {
        let (i, u) = self.chapter();
        SCENES[i].utc + u * 22. * 60_000.
    }
    pub fn crossing_weather(&self, values: &mut CellValues) {
        let (i, u) = self.chapter();
        let gust = (u * 27.).sin();
        let clearing = ease(u, 0.17, 0.78);
        // Temperature at the scenario reference altitude, cloud, wind, humidity and precipitation.
        let (temp, cloud, wind, humidity, rain, snow) = match SCENES[i].sky {
            Mist => (6., 20., 2., 96., 0., 0.),
            Clear => (5., 10., 8., 62., 0., 0.),
            Pines => (3., 36., 17. + 10. * gust, 79., 0., 0.),
            Gale => (2., 60., 39. + 18. * gust, 86., 0., 0.),
            Still => (8., 9., 1., 72., 0., 0.),
            Inversion => (2., 8., 6., 72., 0., 0.),
            Flurry => (-10., 72., 23. + 9. * gust, 84., 0., 2.),
            Snow => (-12., 11., 12., 60., 0., 0.),
            Shower => (
                7.,
                80. + 16. * clearing,
                15. + 12. * clearing,
                95.,
                2. + 4. * clearing,
                0.,
            ),
            Thunder => (9., 98., 35. + 7. * gust, 98., 7., 0.),
            Clearing => (
                8.,
                83. - 63. * clearing,
                19. - 16. * clearing,
                97. - 25. * clearing,
                2. * (1. - clearing),
                0.,
            ),
            Dusk => (15., 4., 1., 76., 0., 0.),
            Moon => (-8., 2., 7., 54., 0., 0.),
            Perseids | Camp => (10., 0., 2., 48., 0., 0.),
        };
        values.t_c = temp;
        values.cloud_pct = cloud;
        values.wind_kmh = wind;
        values.wind_dir_deg = 230. + 38. * (u * 8.).sin();
        values.rh_pct = humidity;
        values.precip_mm_h = rain + snow;
        values.rain_mm_h = rain;
        values.snowfall_cm_h = snow;
    }
    pub fn crossing_mist(&self) -> (f32, f32) {
        let (i, u) = self.chapter();
        match SCENES[i].sky {
            Mist => (1900., 0.0025),
            Inversion => (2810., 0.004),
            Gale => (2190., 0.0016),
            Flurry => (1950., 0.001),
            Clearing => (2040., 0.002 * (1. - u as f32)),
            _ => (1600., 0.0002),
        }
    }
    pub fn crossing_storm(&self) -> Option<f64> {
        let (i, u) = self.chapter();
        // The two flashes at 52 and 64 seconds in the thunder sequence.
        (SCENES[i].sky == Thunder).then_some(44. + u * DURATION)
    }
    pub fn in_firefly_meadow(&self) -> bool {
        self.story == Story::Crossing && SCENES[self.chapter().0].sky == Dusk
    }
    pub fn crossing_meteors(&self) -> Option<f64> {
        let (i, u) = self.chapter();
        // Align the Perseids with the upward pan, clear of the two bends.
        (SCENES[i].sky == Perseids).then_some(157. + u * DURATION)
    }
    pub fn scene_bearing(&self) -> f64 {
        SCENES[self.chapter().0].shot[0]
    }
    pub fn flight(&self) -> [f64; 4] {
        let (i, u) = self.chapter();
        let mut shot = SCENES[i].shot;
        let t = u * DURATION;
        let drift = ease(u, 0.14, 0.86);
        if i == 0 {
            shot[1] += 39. * (1. - drift);
            shot[2] += 30. * (1. - drift);
        } else if i == COUNT - 1 {
            let f = ease(t, DURATION - REST, DURATION);
            shot[1] += 24. * f;
            shot[2] += 16. * f;
        } else {
            // A longer lateral arc and a reveal over the foreground ridges.
            if SCENES[i].sky == Perseids {
                shot[3] += 12. * (drift - 0.5);
            }
            let wide = shot[1] >= 35.;
            let arc = if wide { 62. } else { 27. };
            shot[0] += (drift - 0.5) * if i % 2 == 0 { arc } else { -arc };
            if wide {
                shot[2] *= 0.55 + 0.9 * drift;
                shot[1] *= 0.8 + 0.4 * drift;
            }
        }
        shot
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn journey() -> Journey {
        let trails =
            pyren3d_terrain::parse_trails(include_str!("../../assets/trails.geojson")).unwrap();
        Journey::from_trails(
            Story::Crossing,
            &trails,
            LocalProjection::local_equirectangular(0.615, 42.66),
        )
        .unwrap()
    }

    #[test]
    fn twenty_scenes_preload_the_next_exit_and_end_at_camp() {
        let mut d = journey();
        assert_eq!(COUNT as f64 * DURATION, d.story.duration());
        assert_eq!((COUNT, DURATION), (20, 30.));
        d.paused = false;
        for i in 0..COUNT {
            let t = i as f64 * DURATION;
            d.seek(t + DURATION / 2.);
            assert_eq!(d.chapter(), (i, 0.5));
            assert_eq!(d.tunnel(), 0.);
            assert!(d.walking());
            assert!(d.flight().iter().all(|v| v.is_finite()));
            assert_eq!(d.scene_bearing(), d.flight()[0]);
            assert_eq!(d.in_firefly_meadow(), i == 15);
            assert_eq!(d.crossing_storm().is_some(), i == 11);
            assert_eq!(d.crossing_meteors().is_some(), i == 18);
            let mut weather = pyren3d_terrain::weather::ScenarioId::BeauFroid
                .scenario()
                .values;
            d.crossing_weather(&mut weather);
            assert!(d.crossing_mist().1 >= 0.);
            assert_eq!(weather.snowfall_cm_h > 0., i == 7);
            assert_eq!(weather.rain_mm_h > 0., (10..=12).contains(&i));
            assert!(SCENES[i].start + DURATION * SPEED < d.legs[i].last().unwrap().0);
            let next = d.ahead();
            if i + 1 < COUNT {
                d.seek(t + DURATION + 4.);
                assert!(d.position(0.).distance(next) < 0.001);
            }
        }
        d.seek(595.);
        assert!(!d.walking());
        assert!(d.passage().is_none());
        d.seek(600.);
        assert!(d.paused);
        assert_eq!(d.chapter(), (COUNT - 1, 1.));
        assert!(d.position(0.).distance(d.legs[COUNT - 1].last().unwrap().1) < 3.01);
    }

    #[test]
    fn sunset_meadow_and_night_use_natural_light() {
        use pyren3d_terrain::{
            lighting,
            weather::{conditions_at, MeteoParams, ScenarioId, Source},
            SunMode,
        };
        let mut d = journey();
        let sun = |d: &Journey| lighting(SunMode::RealTime, d.scene_ms(), 42.66, 0.615);
        d.seek(435.);
        let sunset = sun(&d);
        assert!(sunset.elevation_deg.abs() < 4.);
        assert!((sunset.azimuth_deg - d.scene_bearing().rem_euclid(360.) as f32).abs() < 15.);
        d.seek(465.);
        let id = ScenarioId::BeauFroid;
        let mut values = id.scenario().values;
        d.crossing_weather(&mut values);
        let weather = conditions_at(MeteoParams::v1(), &values, Source::Scenario(id), 1870.);
        let activity =
            crate::buildings::fireflies::activity(d.scene_ms(), sun(&d).elevation_deg, &weather);
        assert!(activity > 0.5, "meadow activity {activity}");
        d.seek(525.);
        let moon = crate::celestial::moon(d.scene_ms(), 42.66, 0.615, 3160.);
        assert!(moon.disc[1] > 0. && moon.light[3] > 0.9);
        d.seek(556.5);
        assert!(sun(&d).elevation_deg < -12.);
        assert!(crate::meteors::story(d.crossing_meteors().unwrap(), 0., 45.)[0][3] > 0.);
    }

    #[test]
    fn runner_and_lens_take_the_same_bend_on_both_sides_of_every_cut() {
        let mut d = journey();
        for gate in 1..COUNT {
            let at = gate as f64 * DURATION;
            for delta in [-4., 4.] {
                d.seek(at + delta);
                let p = d.passage().unwrap();
                assert!(p.inside());
                assert_eq!(p.follow(), 1.);
                assert!(p.mouth().distance(d.position(0.)) <= 6.41);
                assert!((p.anchor + p.runner().0).distance(d.position(0.)) < 0.001);
            }
            let mut last = None;
            for step in -96i32..=96 {
                d.seek(at + step as f64 / 24.);
                let p = d.passage().unwrap();
                assert_eq!(p.gate, gate);
                let (runner, yaw) = p.runner();
                let view = runner - p.eye();
                assert!((3.2..3.56).contains(&view.length()));
                let angle = yaw - view.x.atan2(view.y);
                let facing = glam::DVec2::new(angle.sin(), angle.cos());
                if let Some((old, dir)) = last {
                    assert!(facing.distance(dir) < 0.06);
                    assert!(runner.distance(old) < 0.14 || step == 0);
                }
                last = Some((runner, facing));
                if step.abs() <= 12 {
                    assert_eq!(p.depth(), 1.);
                }
            }
        }
    }
}
