//! Civil time for one adventure on a fixed massif, independent of effort speed.
use pyren3d_terrain::trail_mode::daylight::sun_times;
use std::cell::Cell;

/// A short view of the next dawn, independent of the civil and effort clocks.
#[derive(Clone, Copy)]
pub(crate) struct CampWake {
    start_ms: f64,
    span_ms: f64,
    pub heading: f32,
    pub elevation: f32,
    pub elapsed: f64,
}

impl CampWake {
    pub const DURATION: f64 = 18.;
    pub const INSIDE: f64 = 7.;

    /// End the blue hour on the very first frame of the wake clock.
    pub fn tent_ms(rise: f64, seconds: f64) -> f64 {
        rise - (24. + 76. * crate::parenthese::ease(-seconds, 0., 12.)) * 60_000.
    }

    pub fn new(
        now_ms: f64,
        lat: f64,
        lon: f64,
        relative_height: impl Fn(f64, f64) -> Option<f64>,
    ) -> Option<Self> {
        const MINUTE: f64 = 60_000.;
        let rise = crate::personal_camp::sunrise(now_ms, lat, lon)?;
        // The astronomical sunrise can still be behind a ridge. Follow the
        // changing azimuth and sample the local skyline once per awakening.
        // Cap the search in deep valleys so the scene stays in the morning.
        for minutes in (0..=120).step_by(4) {
            let sun = pyren3d_terrain::solar_position(rise + minutes as f64 * MINUTE, lat, lon);
            let (east, north) = sun.azimuth_deg.to_radians().sin_cos();
            let mut distance = 25.;
            let mut horizon = 0_f64;
            while distance < 15_000. {
                if let Some(dy) = relative_height(east * distance, north * distance) {
                    horizon = horizon.max(dy.atan2(distance).to_degrees());
                }
                distance *= 1.14;
            }
            if sun.elevation_deg > horizon + 1. || minutes == 120 {
                return Some(Self {
                    start_ms: Self::tent_ms(rise, 0.),
                    span_ms: (minutes as f64 + 52.) * MINUTE,
                    heading: sun.azimuth_deg as f32,
                    elevation: sun.elevation_deg as f32,
                    elapsed: 0.,
                });
            }
        }
        None
    }

    pub fn advance(&mut self, dt: f64) -> bool {
        self.elapsed += dt;
        self.elapsed >= Self::DURATION
    }

    pub fn progress(self) -> f64 {
        crate::parenthese::ease(self.elapsed, 0., Self::DURATION)
    }

    pub fn scene_ms(self) -> f64 {
        // Linger on the first rays even when the approach to the ridge is long.
        let t = self.progress();
        self.start_ms + self.span_ms * t * (2. - t)
    }
}

const DAY_MS: f64 = 86_400_000.;

#[derive(Clone, Copy)]
struct Day {
    utc_day: i64,
    sun_ms: Option<(f64, f64)>,
}

pub(crate) struct AdventureClock {
    lat: f64,
    lon: f64,
    cached: [Cell<Option<Day>>; 2],
}

impl AdventureClock {
    pub fn new(lat: f64, lon: f64) -> Self {
        Self {
            lat,
            lon,
            cached: [const { Cell::new(None) }; 2],
        }
    }

    // After sunset the HUD needs today's sunset and tomorrow's sunrise on
    // every refresh. Keep consecutive UTC days in separate slots.
    fn sun_ms(&self, now_ms: f64) -> Option<(f64, f64)> {
        let utc_day = (now_ms / DAY_MS).floor() as i64;
        let slot = &self.cached[utc_day.rem_euclid(2) as usize];
        let day = slot
            .get()
            .filter(|d| d.utc_day == utc_day)
            .unwrap_or_else(|| {
                let day = Day {
                    utc_day,
                    sun_ms: sun_times(now_ms, self.lat, self.lon),
                };
                slot.set(Some(day));
                day
            });
        day.sun_ms
    }

    /// Next sunrise as a game timestamp, in the same seconds as the HUD scene.
    pub fn sunrise_s(&self, now_ms: f64) -> Option<f64> {
        let (rise, _) = self.sun_ms(now_ms)?;
        let next = if now_ms < rise {
            rise
        } else {
            self.sun_ms(now_ms + DAY_MS)?.0
        };
        Some(next / 1000.)
    }

    pub fn daylight_s(&self, now_ms: f64) -> Option<f64> {
        let (rise, set) = self.sun_ms(now_ms)?;
        Some(if now_ms < rise {
            0.
        } else {
            (set - now_ms).max(0.) / 1000. / pyren3d_terrain::aventure::climate::RATE
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sunrise_crosses_the_local_ridge_without_changing_civil_time() {
        let now = 1_783_987_200_000.;
        let clock = AdventureClock::new(42.67, 0.65);
        let flat = CampWake::new(now, clock.lat, clock.lon, |_, _| None).unwrap();
        let mut valley = CampWake::new(now, clock.lat, clock.lon, |x, z| {
            Some(x.hypot(z) * 12_f64.to_radians().tan())
        })
        .unwrap();
        let sun = |t| pyren3d_terrain::solar_position(t, clock.lat, clock.lon).elevation_deg;
        let rise = crate::personal_camp::sunrise(now, clock.lat, clock.lon).unwrap();
        assert_eq!(CampWake::tent_ms(rise, 0.), valley.scene_ms());
        assert!(sun(CampWake::tent_ms(rise, -8.)) < sun(valley.scene_ms()));
        assert!(sun(valley.scene_ms()) < 0.);
        assert!(valley.heading > flat.heading && valley.elevation > 12.);
        assert!(!valley.advance(CampWake::INSIDE));
        assert!(valley.scene_ms() > flat.scene_ms());
        assert!(!valley.advance(9. - CampWake::INSIDE));
        let half = valley.scene_ms();
        assert!(!valley.advance(0.));
        assert_eq!(half, valley.scene_ms());
        assert!(valley.advance(9.));
        assert!(sun(valley.scene_ms()) > 12.);
        assert_eq!(clock.daylight_s(now), Some(0.));
    }

    #[test]
    fn night_keeps_the_same_sunrise_across_midnight() {
        let clock = AdventureClock::new(42.63, 0.65);
        let midnight = 1_704_067_200_000.;
        let (rise, set) = sun_times(midnight, clock.lat, clock.lon).unwrap();
        let tomorrow = midnight + 86_400_000.;
        let (next_rise, _) = sun_times(tomorrow, clock.lat, clock.lon).unwrap();
        assert_eq!(clock.sunrise_s(rise - 1.), Some(rise / 1000.));
        for now in [set, tomorrow - 1., tomorrow, next_rise - 1.] {
            assert_eq!(clock.daylight_s(now), Some(0.));
            assert_eq!(clock.sunrise_s(now), Some(next_rise / 1000.));
        }
        assert!(clock.daylight_s(next_rise).unwrap() > 0.);
    }

    #[test]
    fn countdown_tracks_wall_time_across_sunset_and_midnight() {
        let clock = AdventureClock::new(42.63, 0.65);
        let midnight = 1_704_067_200_000.;
        let (rise, set) = sun_times(midnight, clock.lat, clock.lon).unwrap();
        assert_eq!(clock.daylight_s(rise - 1.), Some(0.));
        assert_eq!(clock.daylight_s(set - 600_000.), Some(100.));
        assert_eq!(clock.daylight_s(set), Some(0.));
        assert_eq!(clock.daylight_s(midnight + 86_400_000.), Some(0.));
        let next_noon = midnight + 36. * 3_600_000.;
        assert!(clock.daylight_s(next_noon).unwrap() > 4. * 3600. / 6.);
    }
}
