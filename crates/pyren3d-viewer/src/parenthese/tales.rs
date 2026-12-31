//! Short films. Every pose is a function of film seconds, including the
//! background procession. Scrubbing needs no simulation or saved activity.
use super::{ease, firefly::Shot, Journey, Story};
use glam::DVec2;
use pyren3d_terrain::{weather::openmeteo::CellValues, LocalProjection, Trail};

mod flights;
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Tale {
    Aurora,
    Mirror,
    Lantern,
    Race,
    Christmas,
    Bird,
    Drop,
    Eclipse,
    Wolf,
    Years,
    Ember,
    Wind,
}
use Tale::*;

// Two minutes at the original tempo, centred on each dream's signature shot.
pub fn camp_excerpt(completed: u32, elapsed: f64) -> (Story, f64) {
    let (tale, start) = match completed % 3 {
        0 => (Aurora, 46.),
        1 => (Mirror, 34.),
        _ => (Lantern, 70.),
    };
    (Story::Tale(tale), start + elapsed.rem_euclid(120.))
}

pub const FIELD: usize = 1000;
const MORNING: f64 = 1_786_509_120_000.;
const MINUTE: f64 = 60000.;
const DAY: f64 = 1440. * MINUTE;

fn wave(t: f64, a: f64, b: f64, c: f64, d: f64) -> f64 {
    ease(t, a, b) - ease(t, c, d)
}

impl Tale {
    pub fn id(self) -> &'static str {
        match self {
            Aurora => "aube",
            Mirror => "lac",
            Lantern => "retour",
            Race => "frontales",
            Christmas => "noel",
            Bird => "gypaete",
            Drop => "goutte",
            Eclipse => "eclipse",
            Wolf => "loup",
            Years => "automnes",
            Ember => "braise",
            Wind => "souffle",
        }
    }
    pub fn duration(self) -> f64 {
        match self {
            Wolf | Ember => 180.,
            Aurora | Mirror | Eclipse | Years | Bird | Christmas => 240.,
            _ => 300.,
        }
    }
    pub fn clock(self, t: f64) -> f64 {
        // Eclipse is an imagined alignment. Run the palette through twilight
        // and back, while the corona remains fixed over the same ridge.
        let minutes = match self {
            Aurora => -128. + 193. * wave(t, 25., 108., 147., 220.),
            Mirror => -128. + 109. * wave(t, 15., 62., 172., 223.),
            Lantern => -128. - 142. * wave(t, 40., 137., 174., 276.),
            Race => -168. + 156. * ease(t, 122., 271.) + 47. * ease(t, 242., 297.),
            // Christmas Eve, 21:00 UTC. Midnight in the valley at the last stop.
            Christmas => return 1_798_146_000_000. + t * 0.6 * MINUTE,
            Bird => -8. + 155. * ease(t, 0., 231.),
            Drop => 692. + 320. * ease(t, 90., 278.),
            Eclipse => 275. - 393. * wave(t, 37., 115., 134., 207.),
            Wolf => 1000. + t * 0.36,
            Years => {
                // Keep the solar hour near midday as the calendar turns.
                // Skip whole years during the whiteout. Preserve the month.
                let years = (ease(t, 166., 190.) * 28.).floor();
                let days = (t * 1.65).floor() - 114. + (years * 365.25).round();
                return MORNING + days * DAY + (443. + 139. * (t * 0.056).sin()) * MINUTE;
            }
            Ember => 1020. + t * 0.86,
            Wind => 345. + 581. * ease(t, 18., 297.),
        };
        MORNING + minutes * MINUTE + if self == Wolf { 16. * DAY } else { 0. }
    }
    pub fn weather(self, t: f64, v: &mut CellValues) {
        let gust = (0.5 + 0.5 * (t * 0.21).sin()).powi(2);
        let winter = wave(t, 125., 165., 196., 230.);
        let storm = wave(t, 136., 158., 191., 216.);
        let (temp, wind, cloud, rain) = match self {
            Aurora => (
                9.,
                3. + 31. * wave(t, 29., 90., 135., 192.),
                2. + 27. * wave(t, 43., 77., 143., 172.),
                0.,
            ),
            Mirror => (
                13.,
                2. + 11. * wave(t, 18., 42., 53., 80.),
                2. + 66. * wave(t, 16., 42., 55., 91.),
                3. * wave(t, 22., 38., 47., 65.),
            ),
            Lantern => (
                11.,
                4. + 12. * gust,
                2. + 32. * wave(t, 102., 137., 159., 193.),
                0.,
            ),
            Race => (15., 6. + 30. * storm, 4. + 83. * storm, 4. * storm),
            Christmas => (-8., 3. + 5. * gust, 4., 0.),
            Bird => (
                11.,
                8. + 39. * wave(t, 11., 30., 72., 124.) + 7. * gust,
                15. + 47. * wave(t, 12., 58., 91., 146.),
                0.,
            ),
            Drop => (
                18.,
                4. + 24. * wave(t, 0., 15., 58., 115.),
                (96. - 90. * ease(t, 60., 187.)),
                (7. + 2. * gust) * (1. - ease(t, 33., 106.)),
            ),
            Eclipse => (
                10.,
                2. + 19. * (1. - wave(t, 32., 110., 137., 211.)),
                0.,
                0.,
            ),
            Wolf => (12., 4. + 6. * gust, 6., 0.),
            Years => (
                6. + 13. * wave(t, 3., 53., 92., 132.) - 15. * winter,
                5. + 40. * winter + 9. * gust,
                12. + 60. * winter + 20. * gust,
                4. * winter + 2. * wave(t, 66., 71., 81., 90.),
            ),
            Ember => (14., 2., 1., 0.),
            Wind => (
                15. - 21. * wave(t, 142., 167., 211., 245.),
                (6. + (33. + 32. * gust) * wave(t, 5., 51., 235., 285.)),
                5. + 57. * wave(t, 90., 143., 211., 263.),
                1.8 * wave(t, 155., 169., 203., 220.),
            ),
        };
        v.t_c = temp;
        v.cloud_pct = cloud;
        v.wind_kmh = wind;
        v.rh_pct = 55. + 0.41 * cloud;
        v.precip_mm_h = rain;
        v.rain_mm_h = if temp < 0. { 0. } else { rain };
    }
    pub fn mist(self, t: f64) -> (f32, f32) {
        match self {
            Aurora => (2650., 0.003 * wave(t, 45., 76., 120., 166.) as f32),
            Lantern => (2350., 0.002 * wave(t, 98., 128., 149., 180.) as f32),
            Bird => (2750., 0.0035 * wave(t, 28., 68., 133., 167.) as f32),
            Wind => (2420., 0.0025 * wave(t, 83., 110., 210., 263.) as f32),
            Eclipse => (2870., 0.0016),
            Race => (1750., 0.0004),
            Drop => (3250., 0.0018 * (1. - ease(t, 12., 42.)) as f32),
            _ => (1400., 0.0001),
        }
    }
}

// Piecewise continuous choreography. Keys specify the time in seconds,
// compass bearing (unwrapped), camera range, height and tilt.
fn shot(keys: &[[f64; 5]], t: f64) -> [f64; 4] {
    let i = keys.partition_point(|k| k[0] < t).clamp(1, keys.len() - 1);
    let (a, b) = (keys[i - 1], keys[i]);
    let u = ease(t, a[0], b[0]);
    std::array::from_fn(|j| a[j + 1] + (b[j + 1] - a[j + 1]) * u)
}

impl Journey {
    pub(super) fn tale(k: Tale, trails: &[Trail], projection: LocalProjection) -> Option<Self> {
        if k == Christmas {
            return Self::christmas_route(projection);
        }
        let local = |lon, lat| {
            let (x, z) = projection.to_local(lon, lat);
            DVec2::new(x, z)
        };
        let line = match k {
            Race => {
                // Follow the switchbacks. Bridge the short breaks in the
                // mapped ways at the forecourt, glacier and last col.
                let mut line = Vec::new();
                let mut length = 0.;
                for id in [
                    175572128, 175572124, 297092460, 1497681658, 314841501, 1498147179, 404059983,
                    1498147180, 451568261, 314843271,
                ] {
                    let way = trails.iter().find(|w| w.osm_id == id)?;
                    let mut points: Vec<_> = way.coords.iter().map(|&(x, y)| local(x, y)).collect();
                    if id == 404059983 {
                        points.reverse();
                    }
                    if id == 175572124 {
                        points.retain(|p| p.y > local(0.615, 42.6637).y);
                    }
                    if id == 404059983 {
                        points.retain(|p| p.y > local(0.615, 42.6345).y);
                    }
                    for p in points {
                        if let Some(&(_, last)) = line.last() {
                            let step = p.distance(last);
                            if step < 0.01 {
                                continue;
                            }
                            if step > 165. {
                                return None;
                            }
                            length += step;
                        }
                        line.push((length, p));
                    }
                }
                if length < 4800. {
                    return None;
                }
                line
            }
            Eclipse => Self::from_trails(Story::Storm, trails, projection)?.line,
            Years => vec![
                (0., local(0.650797, 42.669332)),
                (1., local(0.65065, 42.66949)),
            ],
            _ => {
                let dem = LocalProjection::local_equirectangular(0.615, 42.66);
                flights::keys(k)
                    .iter()
                    .map(|&[t, x, z, ..]| {
                        let (lon, lat) = dem.to_wgs84(x, z);
                        (t, local(lon, lat))
                    })
                    .collect()
            }
        };
        Some(Self::with_line(Story::Tale(k), line))
    }

    pub fn refuge(&self) -> DVec2 {
        self.line[0].1
    }
    pub fn flight_view(&self, k: Tale, t: f64) -> Shot {
        if let Some(route) = &self.christmas {
            return self.sample_flight(&route.keys, t);
        }
        let mut s = self.sample_flight(flights::keys(k), t);
        if k == Bird {
            // Two rising turns in the same thermal.
            let u = ease(t, 70., 145.);
            let theta = u * std::f64::consts::TAU * 2.;
            s.point += DVec2::new(1. - theta.cos(), theta.sin()) * 187.;
            s.bearing += theta.to_degrees();
        }
        s
    }
    pub(super) fn tale_point(&self, k: Tale, t: f64, offset: f64) -> DVec2 {
        let end = self.line.last().unwrap().0;
        match k {
            Years => self.line[1].1,
            Eclipse => Self::along(
                &self.line,
                (11. + (2.23 * 222. / 182.) * (t.min(222.) - (t - 100.).clamp(0., 40.)) + offset)
                    .clamp(0., end),
            ),
            Race => {
                // Ride beside one runner, then overtake the field as the
                // path passes the aid station. Ease into the leader's pace.
                let s = if t < 93. {
                    620. + t * 2.15
                } else if t < 125. {
                    620. + t * 2.15 + 329. * ease(t, 93., 125.)
                } else {
                    949. + t.min(270.) * 2.15 + (end - 949. - 270. * 2.15) * ease(t, 125., 249.)
                };
                let point = |d: f64| Self::along(&self.line, (s + d + offset).clamp(0., end));
                let span = 52. * wave(t, 120., 149., 224., 252.) + 1.;
                (point(-span) + point(span) + point(0.) * 4.) / 6.
            }
            _ => self.flight_view(k, t + offset * 0.02).point,
        }
    }
    pub fn orbit(&self, k: Tale, reduced: bool) -> [f64; 4] {
        let t = self.seconds();
        if reduced {
            return match k {
                Years => [204., 71., 24., 0.],
                Eclipse => [182., 18., 4., 22.],
                _ => [189., 69., 40., 1.],
            };
        }
        match k {
            // Return to the opening composition after the trees have grown.
            Years => shot(
                &[
                    [0., 204., 146., 48., 3.],
                    [32., 191., 30., 2., 2.],
                    [61., 138., 57., 26., 1.],
                    [84., 109., 32., 112., 0.],
                    [112., 62., 64., 13., 4.],
                    [136., 78., 24., 1., 1.],
                    [163., 119., 49., 8., 2.],
                    [188., 119., 49., 8., 2.],
                    [212., 169., 31., 3., 1.],
                    [240., 204., 146., 48., 3.],
                ],
                t,
            ),
            Eclipse => shot(
                &[
                    [0., 12., 76., 43., 0.],
                    [27., 94., 16., 6., 4.],
                    [54., 175., 14., 3., 15.],
                    [79., 306., 84., 41., 2.],
                    [92., 456., 48., 17., 6.],
                    [104., 531., 19., 3., 22.],
                    [115., 540., 12., 1., 28.],
                    [134., 540., 12., 1., 28.],
                    [155., 549., 16., 2., 22.],
                    [182., 655., 61., 30., 8.],
                    [210., 764., 18., 6., 6.],
                    [240., 898., 94., 29., 17.],
                ],
                t,
            ),
            Race => shot(
                &[
                    [0., 131., 460., 310., 82.],
                    [23., 157., 346., 340., 2.],
                    [43., 212., 93., 88., -3.],
                    [60., 285., 13., 5., 4.],
                    [76., 355., 8., 1., 5.],
                    [94., 451., 15., 4., 4.],
                    [108., 527., 88., 77., 0.],
                    [125., 577., 43., 24., 3.],
                    [144., 654., 156., 107., 0.],
                    [161., 733., 140., 38., 13.],
                    [173., 797., 104., 29., 12.],
                    [190., 849., 169., 86., 1.],
                    [211., 937., 233., 211., 0.],
                    [232., 1010., 192., 88., 0.],
                    [251., 1101., 50., 23., 3.],
                    [264., 1159., 13., 4., 7.],
                    [275., 1151., 28., 12., 5.],
                    [300., 1084., 319., 685., 12.],
                ],
                t,
            ),
            _ => unreachable!("first person"),
        }
    }
    pub fn procession(&self) -> impl Iterator<Item = (DVec2, DVec2, f32)> + '_ {
        let t = self.seconds();
        let end = self.line.last().unwrap().0;
        (0..FIELD).filter_map(move |i| {
            let f = i as f64;
            let gap = f * (end - 620.) / FIELD as f64 + 1.1 * (f * 1.61).sin();
            // The camera leaves the leaders at the summit while the tail
            // continues to climb through the final pullback.
            let stop = 270. + f * 1.18;
            let at = end - gap + 2.15 * (t.min(stop) - 270.);
            if at < 0. {
                return None;
            }
            let point = |delta: f64| Self::along(&self.line, (at + delta).clamp(0., end));
            let dir = (point(1.) - point(-1.)).normalize_or_zero();
            let phase = if t >= stop {
                0.
            } else {
                (f * 1.73 + t * 8.6) as f32
            };
            Some((point(0.), dir, phase))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use glam::Vec3;
    use pyren3d_terrain::{lighting, weather::ScenarioId, SunMode};

    fn scene(k: Tale) -> Journey {
        let trails =
            pyren3d_terrain::parse_trails(include_str!("../../assets/trails.geojson")).unwrap();
        Journey::from_trails(
            Story::Tale(k),
            &trails,
            LocalProjection::local_equirectangular(0.615, 42.66),
        )
        .unwrap()
    }
    #[test]
    fn camp_dreams_cycle_at_normal_speed_and_resume_at_the_same_shot() {
        for (stage, id) in [(0, "aube"), (1, "lac"), (2, "retour"), (3, "aube")] {
            let (story, first) = camp_excerpt(stage, 0.);
            assert_eq!(story.id(), id);
            assert!(first > 23. && first + 120. < story.duration() - 23.);
            let mut film = Journey::from_trails(
                story,
                &[],
                LocalProjection::local_equirectangular(0.615, 42.66),
            )
            .unwrap();
            film.seek(camp_excerpt(stage, 38.5).1);
            let before = film.position(0.);
            film.seek(camp_excerpt(stage, 92.).1);
            assert!(film.position(0.).distance(before) > 10.);
            film.seek(camp_excerpt(stage, 38.5).1);
            assert_eq!(before, film.position(0.));
            assert!((film.seconds() - first - 38.5).abs() < 1e-6);
        }
    }

    #[test]
    fn three_dreams_return_to_the_same_camp_after_a_seek() {
        for (id, k) in [("aube", Aurora), ("lac", Mirror), ("retour", Lantern)] {
            assert!(Story::from_id(id) == Some(Story::Tale(k)));
            let mut j = scene(k);
            let start = j.position(0.);
            j.seek(104.);
            assert!(j.position(0.).distance(start) > 300.);
            j.seek(k.duration());
            assert!(j.position(0.).distance(start) < 0.01);
            assert_eq!(k.clock(0.), k.clock(k.duration()));
        }
    }

    #[test]
    fn short_films_have_continuous_paths_and_seekable_scenery() {
        for (k, seconds) in [
            (Aurora, 240),
            (Mirror, 240),
            (Lantern, 300),
            (Race, 300),
            (Christmas, 240),
            (Bird, 240),
            (Drop, 300),
            (Eclipse, 240),
            (Wolf, 180),
            (Years, 240),
            (Ember, 180),
            (Wind, 300),
        ] {
            let mut j = scene(k);
            assert_eq!(j.story.duration(), seconds as f64);
            let mut last = j.position(0.);
            let mut weather = ScenarioId::BeauFroid.scenario().values;
            for step in 0..=seconds * 10 {
                let t = step as f64 / 10.;
                j.seek(t);
                let p = j.position(0.);
                assert!(last.distance(p) < 27., "{k:?} jumped at {t}s");
                assert!(j.ahead().is_finite());
                last = p;
                if step % 100 != 0 {
                    continue;
                }
                k.weather(t, &mut weather);
                assert!((0. ..=100.).contains(&weather.cloud_pct));
                assert!(k.mist(t).1 >= 0.);
                if matches!(k, Race | Years | Eclipse) {
                    for reduced in [true, false] {
                        assert!(j.orbit(k, reduced).iter().all(|v| v.is_finite()));
                    }
                } else {
                    let shot = j.flight_view(k, t);
                    assert!(
                        shot.pitch.abs() <= 85.
                            && shot.bearing.is_finite()
                            && shot.altitude > 1500.
                    );
                }
                let mut parts = Vec::new();
                crate::bivouac::tales::scenery(
                    &mut parts,
                    &j,
                    k,
                    Vec3::new(p.x as f32, 2000., p.y as f32),
                    |_| Some(2000.),
                    false,
                );
                assert!(
                    parts.len() < 4096
                        && parts.iter().all(|a| a
                            .origin
                            .iter()
                            .chain(&a.x)
                            .chain(&a.y)
                            .chain(&a.z)
                            .all(|n| n.is_finite()))
                );
            }
            assert!(j.paused);
        }
    }
    #[test]
    fn race_field_climbs_from_renclusa_to_aneto() {
        let mut j = scene(Race);
        let original = j.procession().collect::<Vec<_>>();
        assert_eq!(original.len(), 1000);
        j.seek(121.);
        assert!(j.position(0.).distance(scene(Years).refuge()) < 50.);
        j.seek(275.);
        assert!(j.position(0.).distance(DVec2::new(3415., -3214.)) < 6.);
        assert!(j.procession().next().unwrap().0.distance(j.position(0.)) < 1.);
        let tail = j.procession().last().unwrap().0;
        j.seek(296.);
        assert!(j.procession().last().unwrap().0.distance(tail) > 10.);
        let sun = lighting(SunMode::RealTime, j.scene_ms(), 42.63, 0.657).elevation_deg;
        assert!((-2. ..2.3).contains(&sun), "{sun}");
        j.seek(0.);
        assert_eq!(j.procession().collect::<Vec<_>>(), original);
    }
    #[test]
    fn seasons_hold_the_winter_frame_and_return_to_the_first_view() {
        let mut film = scene(Years);
        let mut at = |t| {
            film.seek(t);
            film.orbit(Years, false)
        };
        assert_eq!(at(165.), at(187.));
        assert_eq!(at(0.), at(240.));
        assert!(at(84.)[2] > 100.);
        assert!(at(136.)[2] < 2.);
    }

    #[test]
    fn stillness_at_totality_and_flights_after_seeking() {
        let mut j = scene(Eclipse);
        j.paused = false;
        j.seek(116.);
        let ridge = j.position(0.);
        let frame = j.orbit(Eclipse, false);
        assert!(!j.walking());
        j.seek(130.);
        assert_eq!(frame, j.orbit(Eclipse, false));
        assert_eq!(ridge, j.position(0.));
        j.seek(155.);
        assert!(j.walking() && j.position(0.).distance(ridge) > 5.);
        assert!(scene(Bird).flight_view(Bird, 240.).altitude >= 4000.);
        assert!(scene(Drop).flight_view(Drop, 300.).altitude > 2400.);
        assert!(scene(Ember).flight_view(Ember, 149.).pitch < -70.);
    }

    #[test]
    fn eclipse_returns_to_day_and_winter_thaws() {
        let sun = |t| lighting(SunMode::RealTime, Eclipse.clock(t), 42.63, 0.657).elevation_deg;
        assert!(sun(0.) > 20. && sun(120.) < -10. && sun(223.) > 20.);
        let mut v = ScenarioId::BeauFroid.scenario().values;
        Years.weather(178., &mut v);
        assert!(v.t_c < 0. && v.precip_mm_h > 0.);
        Years.weather(238., &mut v);
        assert!(v.t_c > 0. && v.precip_mm_h == 0.);
    }
}
