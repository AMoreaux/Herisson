//! Sun of the Rejeu (decision 25): the track's recording instant, clamped
//! between one hour after sunrise and one hour before sunset.

use super::spec::SUN_MARGIN_H;
use crate::sun::solar_position;

/// Elevation of the sun's upper limb at sunrise and sunset, degrees.
const HORIZON_DEG: f64 = -0.833;
const HOUR_MS: f64 = 3_600_000.0;

fn elevation(ms: f64, lat: f64, lon: f64) -> f64 {
    solar_position(ms, lat, lon).elevation_deg - HORIZON_DEG
}

fn crossing(mut lo: f64, mut hi: f64, lat: f64, lon: f64) -> f64 {
    let rising = elevation(lo, lat, lon) < elevation(hi, lat, lon);
    for _ in 0..40 {
        let mid = 0.5 * (lo + hi);
        if (elevation(mid, lat, lon) > 0.0) == rising {
            hi = mid;
        } else {
            lo = mid;
        }
    }
    0.5 * (lo + hi)
}

/// Sunrise and sunset (Unix ms) of the solar day holding `ms`.
pub fn sun_times(ms: f64, lat: f64, lon: f64) -> Option<(f64, f64)> {
    // Solar noon near 12 h local mean time.
    let day = (ms / (24.0 * HOUR_MS)).floor() * 24.0 * HOUR_MS;
    let noon = day + (12.0 - lon / 15.0) * HOUR_MS;
    if elevation(noon, lat, lon) <= 0.0 {
        return None;
    }
    let (night_before, night_after) = (noon - 12.0 * HOUR_MS, noon + 12.0 * HOUR_MS);
    if elevation(night_before, lat, lon) > 0.0 {
        return None;
    }
    Some((
        crossing(night_before, noon, lat, lon),
        crossing(noon, night_after, lat, lon),
    ))
}

/// Seconds outside daylight on a mountain route, including multi-day outings.
/// Clip each solar day to the outing before subtracting its daylight.
pub fn night_seconds(start_s: f64, duration_s: u32, lat: f64, lon: f64) -> Option<f64> {
    let duration_s = f64::from(duration_s);
    let start = start_s * 1000.;
    let end = start + duration_s * 1000.;
    let day = 24. * HOUR_MS;
    let mut at = (start / day).floor() * day;
    let mut daylight = 0.;
    while at < end {
        let (rise, set) = sun_times(at, lat, lon)?;
        daylight += (end.min(set) - start.max(rise)).max(0.);
        at += day;
    }
    Some((duration_s - daylight / 1000.).max(0.).round())
}

/// The instant to light the replay with: `ms` clamped to
/// [sunrise + 1 h, sunset − 1 h].
pub fn daylight_clamp(ms: f64, lat: f64, lon: f64) -> f64 {
    match sun_times(ms, lat, lon) {
        Some((rise, set)) => {
            let lo = rise + SUN_MARGIN_H * HOUR_MS;
            let hi = set - SUN_MARGIN_H * HOUR_MS;
            if lo < hi {
                ms.clamp(lo, hi)
            } else {
                0.5 * (rise + set)
            }
        }
        None => ms,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::parse_iso8601;

    const LAT: f64 = 42.64;
    const LON: f64 = 0.64;

    fn ms(text: &str) -> f64 {
        parse_iso8601(text).unwrap() * 1_000.0
    }

    #[test]
    fn night_budget_clips_each_solar_day() {
        let start = ms("2024-07-12T12:00:00Z");
        let (rise, set) = sun_times(start, LAT, LON).unwrap();
        let (tomorrow, _) = sun_times(start + 24. * HOUR_MS, LAT, LON).unwrap();
        let night = |ms, hours: u32| night_seconds(ms / 1000., hours * 3600, LAT, LON).unwrap();
        assert_eq!(night(start, 2), 0.);
        assert_eq!(night(rise - HOUR_MS, 2), 3600.);
        assert_eq!(night(set - HOUR_MS, 2), 3600.);
        assert_eq!(night(set + HOUR_MS, 6), 21600.);
        assert_eq!(night(start, 24), ((tomorrow - set) / 1000.).round());
    }

    #[test]
    fn summer_day_at_the_maladeta() {
        let (rise, set) = sun_times(ms("2024-07-12T12:00:00Z"), LAT, LON).unwrap();
        // About 04:40 and 19:40 UTC in July.
        assert!((rise - ms("2024-07-12T04:40:00Z")).abs() < 20.0 * 60_000.0);
        assert!((set - ms("2024-07-12T19:40:00Z")).abs() < 20.0 * 60_000.0);
        assert!(solar_position(rise, LAT, LON).elevation_deg.abs() < 1.0);
    }

    #[test]
    fn clamps_to_daylight_hours() {
        let noon = ms("2024-07-12T11:00:00Z");
        assert_eq!(daylight_clamp(noon, LAT, LON), noon);
        let night = ms("2024-07-12T02:00:00Z");
        let clamped = daylight_clamp(night, LAT, LON);
        let el = solar_position(clamped, LAT, LON).elevation_deg;
        assert!(el > 5.0 && el < 15.0, "{el}");
        let late = ms("2024-07-12T21:30:00Z");
        let c = daylight_clamp(late, LAT, LON);
        assert!(c < late);
        assert!(solar_position(c, LAT, LON).elevation_deg > 5.0);
        // The aneto sample starts at 06:30 UTC: one hour after sunrise passed.
        let start = ms("2024-07-12T06:30:00Z");
        assert_eq!(daylight_clamp(start, LAT, LON), start);
    }
}
