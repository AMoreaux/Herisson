//! A visual calendar for the valley, independent of stored trips.
use pyren3d_terrain::{
    days_from_civil, fantome::tz::paris_civil, vegetation::smoothstep, weather::Conditions,
};

/// Spring growth, summer drying, autumn colour and dormancy at 500 m
/// intervals. The date comes from the scene, never from a weather archive.
pub fn palette(ms: f64, weather: impl Fn(f64) -> Option<Conditions>) -> [[f32; 4]; 4] {
    let c = paris_civil((ms / 1000.).floor() as i64);
    let jan = days_from_civil(c.y, 1, 1);
    let year = days_from_civil(c.y + 1, 1, 1) - jan;
    let day = (days_from_civil(c.y, c.mo, c.d) - jan) as f32 + (c.h * 60 + c.mi) as f32 / 1440.;
    let day = day * 365. / year as f32;
    std::array::from_fn(|i| {
        let altitude = 1000. + 500. * i as f32;
        let conditions = weather(altitude as f64);
        let temp = conditions.map_or(10., |w| w.t_c as f32);
        let humidity = conditions.map_or(0.55, |w| {
            if w.wet || w.precipitating {
                1.
            } else {
                w.rh_pct as f32 / 100.
            }
        });
        // Higher meadows wake later and lose their green earlier. Bound the
        // influence of the current weather so one cold night cannot skip a season.
        let high = (altitude - 1000.) / 1000.;
        let chill = ((10. - temp) * 0.68).clamp(-8., 10.);
        let spring_day = day - 32. * high - chill;
        let autumn_day = day + 14. * high + chill;
        let growth = smoothstep(72., 122., spring_day);
        let spring = growth * (1. - smoothstep(127., 168., spring_day));
        let copper = smoothstep(242., 294., autumn_day);
        let dormant = 1. - growth + smoothstep(298., 342., autumn_day);
        let hot = smoothstep(8., 26., temp);
        let dry = smoothstep(152., 206., day)
            * (1. - smoothstep(226., 277., day))
            * hot
            * (1. - smoothstep(0.22, 0.87, humidity));
        [spring, dry, copper * (1. - dormant), dormant]
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use pyren3d_terrain::{
        fantome::tz::paris_to_utc,
        weather::{conditions_at, MeteoParams, ScenarioId, Source},
    };

    fn noon(month: u32, day: u32) -> f64 {
        paris_to_utc(2026, month, day, 12, 0) as f64 * 1000.
    }

    #[test]
    fn green_up_moves_uphill_and_autumn_moves_downhill() {
        let april = palette(noon(4, 20), |_| None);
        assert!(april[0][0] > 0.75 && april[3][0] == 0.);
        let june = palette(noon(6, 15), |_| None);
        assert!(june[0][0] < 0.02 && june[3][0] > 0.9);
        let sep = palette(noon(9, 15), |_| None);
        assert!(sep[0][2] < sep[2][2] && sep[2][2] < sep[3][2]);
    }

    #[test]
    fn weather_shifts_growth_and_rain_reduces_summer_drying() {
        let sample = |date, id: ScenarioId| {
            palette(date, |h| {
                Some(conditions_at(
                    MeteoParams::v1(),
                    &id.scenario().values,
                    Source::Scenario(id),
                    h,
                ))
            })
        };
        assert!(
            sample(noon(5, 1), ScenarioId::Chaud)[1][0]
                > sample(noon(5, 1), ScenarioId::BeauFroid)[1][0]
        );
        assert!(sample(noon(8, 1), ScenarioId::Chaud)[0][1] > 0.8);
        assert_eq!(sample(noon(8, 1), ScenarioId::Pluie)[0][1], 0.);
    }

    #[test]
    fn dormancy_crosses_new_year_and_leap_day_is_continuous() {
        assert_eq!(palette(noon(12, 31), |_| None), [[0., 0., 0., 1.]; 4]);
        assert_eq!(palette(noon(1, 1), |_| None), [[0., 0., 0., 1.]; 4]);
        for day in 0..366 {
            let ms = paris_to_utc(2024, 1, 1, 12, 0) as f64 * 1000. + day as f64 * 86400000.;
            let current = palette(ms, |_| None);
            let next = palette(ms + 86400000., |_| None);
            for (a, b) in current
                .into_iter()
                .flatten()
                .zip(next.into_iter().flatten())
            {
                assert!((0.0..=1.0).contains(&a) && (a - b).abs() < 0.05);
            }
        }
    }
}
