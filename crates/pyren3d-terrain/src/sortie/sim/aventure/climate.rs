//! Shared world calendar and weather. Input and output timestamps are seconds.
//! Frequencies, regional proxies and creative additions are documented in
//! docs/aventure-conditions.md. No device state, network data or player seed.
use crate::{
    civil_from_days, days_from_civil,
    ravitaillement::{proximite::RefugeSite, saisons::Etat},
    utc_to_madrid,
    weather::{atmo::freezing_altitude, openmeteo::CellValues, MeteoParams, Resolved, Source},
};
use std::f64::consts::PI;

pub use super::SPEED as RATE;
const DAY: f64 = 86400.;

/// The clock changes rate at a common instant, with no reset of the season
/// or the time of day. Preserve old replays on the original timeline.
/// Keep in sync with adventure-time.js and adventure_private.game_time.
pub fn game_time(real_s: f64) -> f64 {
    let change = days_from_civil(2026, 12, 30) as f64 * DAY + 21. * 3600.;
    let scene = days_from_civil(2026, 8, 19) as f64 * DAY + 6. * 3600.;
    scene + (real_s - change) * if real_s < change { 6. } else { RATE }
}

pub fn season(scene_s: f64) -> &'static str {
    match utc_to_madrid(scene_s * 1000.).month {
        3..=5 => "Printemps",
        6..=8 => "Été",
        9..=11 => "Automne",
        _ => "Hiver",
    }
}

/// Lower limit for persistent snow in the game, before recent snowfall.
pub fn snow_line_m(month: u32, north: bool) -> f64 {
    let limit = match month {
        12 | 1..=4 => 2050.,
        5 | 11 => 2600.,
        6 | 10 => 2950.,
        7 => 3200.,
        _ => 3650.,
    };
    limit - if north { 120. } else { 0. }
}

pub fn service(hut: &RefugeSite, scene_s: f64) -> Etat {
    // Recurring seasons in the game. The hotel acts as a year-round refuge.
    let c = utc_to_madrid(scene_s * 1000.);
    if hut.id == "way/63820853" {
        let (open, close) = crate::ravitaillement::saisons::Saisons::v1()
            .hours()
            .expect("service hours");
        return if (open..close).contains(&c.hour) {
            Etat::Ouvert { jusqu_a_h: close }
        } else {
            Etat::HorsHoraires { ouvre_a_h: open }
        };
    }
    // Only the Portillon has a calendar with explicit year boundaries.
    if hut.id != "way/326817179" {
        return hut.etat(scene_s);
    }
    let date = crate::fantome::tz::paris_to_utc(
        2026,
        c.month,
        c.day.min(if c.month == 2 { 28 } else { 31 }),
        c.hour,
        c.minute,
    );
    hut.etat(date as f64)
}

// Mean number of days >= 1 mm and daily temperatures at Luchon (618 m).
const WET: [f64; 12] = [
    10.8, 9.4, 10.3, 12.1, 12., 9.4, 7.7, 7.8, 8.4, 9.1, 11.1, 9.7,
];
const TEMP: [f64; 12] = [
    4.2, 5.1, 8.1, 10.5, 13.9, 17.3, 19.2, 19.2, 15.9, 12.9, 7.5, 4.7,
];
// Distribute 84 bright days by monthly sunshine at Tarbes. Thunder days
// are a subset of wet days, concentrated on summer afternoons (37/year).
const SUN: [f64; 12] = [
    114.2, 129.3, 168.6, 170.4, 188.8, 196.3, 206.9, 207.6, 194.9, 156.1, 118.3, 112.1,
];
const STORMS: [f64; 12] = [0.4, 0.6, 1., 2., 4., 6., 7., 7., 5., 2., 1., 1.];
fn sample(n: i64, channel: u32) -> f64 {
    let mut rng = crate::vegetation::CandidateRng::new(0x4132_2026, n as u32, channel);
    f64::from(rng.next_f32())
}
struct Day {
    wet: bool,
    clear: bool,
    storm: bool,
    base: f64,
    peak: f64,
    width: f64,
    total: f64,
    wind: f64,
}
fn day(n: i64) -> Day {
    let (year, month, date) = civil_from_days(n);
    let i = month as usize - 1;
    let length = if month == 12 {
        31.
    } else {
        (days_from_civil(year, month + 1, 1) - days_from_civil(year, month, 1)) as f64
    };
    let draw = sample(n, 1) * length;
    let wet = draw < WET[i];
    let storm = draw < STORMS[i];
    let clear = draw >= length - SUN[i] * 84. / 1963.5;
    let peak = if storm {
        13. + sample(n, 2) * 6.
    } else {
        5. + sample(n, 2) * 14.
    };
    let width = if storm {
        1. + sample(n, 3) * 2.
    } else {
        2. + sample(n, 3) * 3.
    };
    let base = TEMP[i]
        + (TEMP[(i + 1) % 12] - TEMP[i]) * ((f64::from(date) - 15.) / length).max(0.)
        + (TEMP[(i + 11) % 12] - TEMP[i]) * ((15. - f64::from(date)) / length).max(0.);
    Day {
        wet,
        storm,
        clear,
        peak,
        width,
        base: base + 10. * (sample(n, 4) - 0.5),
        total: if wet {
            1. + sample(n, 5).powi(2) * 21.
        } else {
            0.
        },
        wind: 4. + sample(n, 6).powi(2) * 31.,
    }
}

impl Day {
    fn pulse(&self, h: f64) -> f64 {
        (1. - ((h - self.peak) / self.width).abs()).max(0.)
    }
    fn sky(&self, n: i64, h: f64) -> (f64, f64, f64) {
        let clouds = if self.clear {
            9.
        } else if self.wet {
            57. + 45. * self.pulse(h)
        } else {
            39. + 32. * sample(n, 7)
        };
        let cloud = (clouds + 9. * (h * 1.6 + sample(n, 8) * 6.).sin()).clamp(0., 100.);
        let wind = self.wind * (1. + 0.25 * (h * 1.2).sin());
        let direction = 360. * sample(n, 9) + 24. * (0.7 * h).sin();
        (cloud, wind, direction)
    }

    // Integral of the triangular front, in mm.
    fn water(&self, h: f64) -> f64 {
        let x = ((h - self.peak) / self.width).clamp(-1., 1.);
        self.total * (0.5 + x - 0.5 * x * x.abs())
    }
}

/// Additional sky events cannot trigger a glacier closure or change rainfall.
pub fn distant_storm(scene_s: f64) -> bool {
    let n = (scene_s / DAY).floor() as i64;
    let hour = scene_s.rem_euclid(DAY) / 3600.;
    let start = 14. + 6. * sample(n, 11);
    sample(n, 12) < 0.42 && (start..start + 2.5).contains(&hour)
}

pub fn meteor_shower(scene_s: f64) -> bool {
    let night = (scene_s / DAY - 0.5).floor() as i64;
    let h = scene_s.rem_euclid(DAY) / 3600.;
    !(4. ..20.).contains(&h) && sample(night, 13) < 0.45
}

pub fn weather(scene_s: f64) -> Resolved {
    let n = (scene_s / DAY).floor() as i64;
    let h = scene_s.rem_euclid(DAY) / 3600.;
    let d = day(n);
    let pulse = d.pulse(h);
    let precip = d.total * pulse / d.width;
    let recent = d.water(h) - d.water(h - 12.)
        + if h < 12. {
            let yesterday = day(n - 1);
            yesterday.total - yesterday.water(h + 12.)
        } else {
            0.
        };
    let storm = d.storm && pulse > 0.42;
    let wave = (PI * (h - 14.) / 12.).cos();
    // Ease into tomorrow's sky over the last three hours. Rain retains
    // its original integral, including when a front lasts until midnight.
    let (mut cloud, mut wind, mut direction) = d.sky(n, h);
    let mut base = d.base;
    if h > 21. {
        let tomorrow = day(n + 1);
        let (cover, speed, bearing) = tomorrow.sky(n + 1, h - 24.);
        let x = (h - 21.) / 3.;
        let mix = x * x * (3. - 2. * x);
        cloud += (cover - cloud) * mix;
        base += (tomorrow.base - base) * mix;
        wind += (speed - wind) * mix;
        direction += ((bearing - direction + 180.).rem_euclid(360.) - 180.) * mix;
    }
    let valley = base + wave * (6.8 - cloud * 0.035) - 3. * pulse;
    let elevation = 1800.;
    let params = MeteoParams::v1();
    let temp = crate::weather::atmo::temperature_at(params, valley, 618., elevation);
    if d.wet {
        wind += pulse * if d.storm { 34. } else { 13. };
    }
    let snow = temp <= 0.;
    let code = if storm {
        95
    } else if precip > 0. {
        match (snow, precip > 2.5, precip > 7.5) {
            (true, _, true) => 75,
            (true, true, _) => 73,
            (true, _, _) => 71,
            (false, _, true) => 65,
            (false, true, _) => 63,
            (false, _, _) => 61,
        }
    } else if cloud > 75. {
        3
    } else if cloud > 35. {
        2
    } else if cloud > 15. {
        1
    } else {
        0
    };
    Resolved {
        source: Source::Adventure,
        values: CellValues {
            time_s: scene_s.floor() as i64,
            elevation_m: elevation,
            t_c: temp,
            rh_pct: (48. + 0.45 * cloud - 6. * wave).clamp(30., 100.),
            precip_mm_h: precip,
            rain_mm_h: if snow { 0. } else { precip },
            snowfall_cm_h: if snow { precip } else { 0. },
            code,
            cloud_pct: cloud,
            wind_kmh: wind,
            wind_dir_deg: direction.rem_euclid(360.),
            gust_kmh: wind * if storm { 1.7 } else { 1.35 },
            freezing_level_m: Some(freezing_altitude(params, temp, elevation)),
            recent_precip_mm: recent,
            recent_snow_cm: if snow { recent } else { 0. },
        },
    }
}

pub fn simulation(scene_s: f64) -> crate::sortie::sim::SimWeather {
    let r = weather(scene_s);
    crate::sortie::sim::SimWeather::Fixed {
        values: r.values,
        source: r.source,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn midnight_keeps_weather_continuous_and_front_totals_are_conserved() {
        for n in 20000..20365 {
            let time = n as f64 * DAY;
            let a = weather(time - 0.1).values;
            let b = weather(time).values;
            assert!((a.t_c - b.t_c).abs() < 0.01);
            assert!((a.cloud_pct - b.cloud_pct).abs() < 0.01);
            assert!((a.wind_kmh - b.wind_kmh).abs() < 0.01);
            let d = day(n);
            assert!((d.water(24.) - d.water(0.) - d.total).abs() < 1e-8);
            let peak = weather(time + d.peak * 3600.).values;
            assert_eq!(peak.code == 95, d.storm);
            assert_eq!(peak.precip_mm_h > 0., d.wet);
        }
    }

    #[test]
    fn recurring_seasons_and_extra_sky_events() {
        let start = days_from_civil(2026, 6, 21) as f64 * DAY;
        let time = |d: f64| start + DAY * d;
        assert_eq!(
            [0., 92., 184., 274., 365.].map(time).map(season),
            ["Été", "Automne", "Hiver", "Printemps", "Été"]
        );
        let nights = (0..365)
            .filter(|i| meteor_shower(time(f64::from(*i))))
            .count();
        let evenings = (0..365)
            .filter(|i| (14..23).any(|h| distant_storm(time(f64::from(*i)) + 3600. * f64::from(h))))
            .count();
        assert!((120..200).contains(&nights));
        assert!((100..200).contains(&evenings));
        assert!(!(0..365).any(|i| meteor_shower(time(f64::from(i)) + DAY * 0.5)));
    }
    #[test]
    fn shared_clock_keeps_historical_dates_and_uses_effort_time_from_the_switch() {
        let launch = days_from_civil(2026, 12, 21) as f64 * DAY;
        assert_eq!(game_time(launch), days_from_civil(2026, 6, 21) as f64 * DAY);
        let change = launch + 9. * DAY + 21. * 3600.;
        let scene = game_time(launch) + (change - launch) * 6.;
        assert_eq!(game_time(change - 1.), scene - 6.);
        assert_eq!(game_time(change), scene);
        assert_eq!(game_time(change + 600.), scene + 1950.);
        for seconds in [1200., 4. * 3600., 8. * 3600., DAY] {
            let elapsed = game_time(change + seconds / crate::aventure::SPEED) - scene;
            assert!((elapsed - seconds).abs() < 1e-6);
        }
    }

    #[test]
    fn shared_sky_and_long_term_climate() {
        let t = 1_798_675_200.;
        assert_eq!(weather(t).values, weather(t).values);
        let mut wet = 0;
        let mut clear = 0;
        let mut storm = 0;
        for i in 0..36525 {
            let d = day(16000 + i);
            wet += i32::from(d.wet);
            clear += i32::from(d.clear);
            storm += i32::from(d.storm);
            assert!(!d.storm || d.wet);
        }
        assert!((11400..12200).contains(&wet), "{wet}");
        assert!((8000..8800).contains(&clear), "{clear}");
        assert!((3400..4000).contains(&storm), "{storm}");
    }
}
