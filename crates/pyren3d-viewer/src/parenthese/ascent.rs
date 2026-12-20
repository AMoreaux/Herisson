//! The last three connected OSM ways from the Collado de Coronas to Aneto.
//! The middle runner anchors the camera and the exit to free exploration.
use super::*;
use pyren3d_terrain::weather::openmeteo::CellValues;

pub const ARRIVE: f64 = 222.;

pub struct Runner {
    pub point: DVec2,
    pub direction: DVec2,
    pub speed: f64,
    pub phase: f64,
    pub moving: bool,
}

// Film seconds, unwrapped bearing, horizontal range, lift, extra pitch.
// Open the horizon for the discharges and cross the ridge from above in
// the gaps. The final pullback leaves all three runners on the summit.
#[rustfmt::skip]
const SHOTS: &[[f64;5]] = &[
    [  0.,  11.,  71.,  53.,  1.],
    [ 12.,  68.,  19.,   3.,  9.],
    [ 23.,  92.,  24.,  29., -6.],
    [ 31., 116.,  18.,   4., 10.],
    [ 42., 216.,  18.,  47., -8.],
    [ 52., 290.,  13.,   4., 12.],
    [ 64., 338.,  23.,   6., 10.],
    [ 76., 399.,  54.,  53.,  0.],
    [ 87., 471.,  20.,   5., 10.],
    [100., 510.,  36.,  75., -8.],
    [111., 556.,  14.,   3.,  9.],
    [121., 627.,  20.,  23., -4.],
    [130., 648.,  14.,   4., 12.],
    [143., 720.,  57.,  49.,  0.],
    [153., 793.,  17.,   4., 11.],
    [166., 868.,  16.,  60., -9.],
    [178., 917.,  21.,   3.,  9.],
    [189., 967.,  27.,  20.,  1.],
    [199.,1020.,  16.,   5.,  9.],
    [211.,1076.,  30.,  22.,  0.],
    [222.,1124.,   9.,   3.,  7.],
    [228.,1147.,  13.,   5., 11.],
    [240.,1190.,  84.,  42.,  7.],
];

impl Journey {
    pub fn ascent_camera(&self) -> [f64; 4] {
        let t = self.seconds();
        let i = SHOTS
            .partition_point(|k| k[0] < t)
            .clamp(1, SHOTS.len() - 1);
        let a = SHOTS[i - 1];
        let b = SHOTS[i];
        let u = ease(t, a[0], b[0]);
        std::array::from_fn(|j| a[j + 1] + (b[j + 1] - a[j + 1]) * u)
    }

    fn distance_up(&self, t: f64, index: usize) -> f64 {
        // Shorter gaps on the narrow upper ridge. The leader waits and
        // the others reach the crest in turn, without sharing a footprint.
        let rank = index as f64 - 1.;
        let u = (t / (ARRIVE + rank * 1.6)).clamp(0., 1.);
        let wave = u * std::f64::consts::TAU;
        let progress = u + 0.035 * wave.sin() - 0.015 * (wave * 2.).sin();
        let end = self.line.last().unwrap().0 - 2. - rank * 1.9;
        let start = 9. - rank * 5.;
        start + (end - start) * progress
    }

    pub(super) fn ascent_distance(&self, t: f64) -> f64 {
        self.distance_up(t, 1)
    }

    pub fn team(&self) -> [Runner; 3] {
        let t = self.seconds();
        std::array::from_fn(|i| {
            let at = self.distance_up(t, i);
            let stop = ARRIVE + (i as f64 - 1.) * 1.6;
            let position =
                |s: f64| Self::along(&self.line, s.clamp(0., self.line.last().unwrap().0));
            let delta = position(at + 2.) - position(at - 2.);
            Runner {
                point: position(at),
                direction: delta.normalize_or_zero(),
                speed: (self.distance_up(t + 0.15, i) - self.distance_up(t - 0.15, i)) / 0.3,
                // Both the legs and the stereo footfalls use this cycle.
                phase: at * 0.49 + t.min(stop) * 0.23 + i as f64 * 0.37,
                moving: t < stop && !self.paused,
            }
        })
    }

    pub fn ascent_weather(&self, values: &mut CellValues) {
        let t = self.seconds();
        let gust = (0.5 + 0.5 * (t * 0.16).sin()).powi(2);
        let front = (0.68 + 0.32 * ease(t, 0., 40.)) * (1. - ease(t, 199., 232.));
        values.t_c = 14.;
        values.cloud_pct = 14. + (74. + 10. * gust) * front;
        values.rh_pct = 60. + 35. * front;
        values.wind_kmh = 9. + (25. + 16. * gust) * front;
        values.rain_mm_h = (2.4 + 4.2 * gust) * front;
        values.precip_mm_h = values.rain_mm_h;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use pyren3d_terrain::{
        lighting,
        weather::{conditions_at, MeteoParams, ScenarioId, Source},
        SunMode,
    };

    fn ascent() -> Journey {
        let trails =
            pyren3d_terrain::parse_trails(include_str!("../../assets/trails.geojson")).unwrap();
        Journey::from_trails(
            Story::Storm,
            &trails,
            LocalProjection::local_equirectangular(0.615, 42.66),
        )
        .unwrap()
    }

    #[test]
    fn three_distinct_strides_reach_aneto_in_order() {
        let mut d = ascent();
        assert_eq!(d.story.duration(), 240.);
        assert!((d.line.last().unwrap().0 - 516.5).abs() < 0.5);
        let mut previous = d.team();
        d.paused = false;
        for frame in 0..=7200 {
            let t = frame as f64 / 30.;
            d.seek(t);
            let team = d.team();
            assert_eq!(team[1].point, d.position(0.));
            for i in 0..3 {
                let r = &team[i];
                assert!(r.direction.is_normalized());
                assert!(r.point.distance(previous[i].point) < 0.11);
                assert!(r.phase >= previous[i].phase && r.speed >= 0. && r.speed < 3.1);
                for other in &team[..i] {
                    assert!(r.point.distance(other.point) > 1., "overlap at {t}s");
                }
            }
            previous = team;
        }
        let (x, z) =
            LocalProjection::local_equirectangular(0.615, 42.66).to_local(0.65665, 42.63107);
        assert!(previous
            .iter()
            .all(|r| !r.moving && r.point.distance(DVec2::new(x, z)) < 4.1));
        d.seek(221.);
        d.paused = false;
        assert_eq!(d.team().map(|r| r.moving), [false, true, true]);
        d.paused = true;
        let frozen = d.team().map(|r| r.phase);
        d.advance(1.);
        assert_eq!(frozen, d.team().map(|r| r.phase));
        assert!(d.team().iter().all(|r| !r.moving));
    }

    #[test]
    fn aerial_passes_alternate_with_lightning_and_clear_at_the_summit() {
        let mut d = ascent();
        let id = ScenarioId::BeauFroid;
        let mut values = id.scenario().values;
        for t in [12., 31., 52., 64., 87., 111., 130., 153., 178., 199.] {
            d.seek(t);
            d.ascent_weather(&mut values);
            let weather = conditions_at(MeteoParams::v1(), &values, Source::Scenario(id), 3400.);
            assert!(weather.precipitating && !weather.snowing, "rain at {t}s");
            let shot = d.ascent_camera();
            assert!(shot[3] > 8.);
            assert!(crate::storm::Strike::story(t, 100., shot[0] as f32).is_some());
        }
        for t in [0., 42., 76., 100., 143., 166., 240.] {
            d.seek(t);
            assert!(d.ascent_camera()[2] >= 40.);
        }
        let sun =
            |j: &Journey| lighting(SunMode::RealTime, j.scene_ms(), 42.63, 0.657).elevation_deg;
        d.seek(0.);
        assert!(sun(&d) < 0.);
        d.seek(230.);
        d.ascent_weather(&mut values);
        assert!(sun(&d) > 0. && values.rain_mm_h < 0.1);
    }
}
