//! Solar events on the shared Adventure clock.
use pyren3d_terrain::trail_mode::daylight::sun_times;
use std::cell::Cell;

/// The animation controls the camera only. The sky keeps following the massif.
#[derive(Clone, Copy)]
pub(crate) struct CampWake {
    pub heading: f32,
    pub elevation: f32,
    pub elapsed: f64,
}

impl CampWake {
    pub const DURATION: f64 = 18.;
    pub const INSIDE: f64 = 7.;

    pub fn new(now_ms: f64, lat: f64, lon: f64) -> Self {
        let sun = pyren3d_terrain::solar_position(now_ms, lat, lon);
        Self {
            heading: sun.azimuth_deg as f32,
            // Frame the ridge even when the sun is high or below the horizon.
            elevation: sun.elevation_deg.clamp(0., 20.) as f32,
            elapsed: 0.,
        }
    }

    pub fn advance(&mut self, dt: f64) -> bool {
        self.elapsed += dt;
        self.elapsed >= Self::DURATION
    }

    pub fn progress(self) -> f64 {
        crate::parenthese::ease(self.elapsed, 0., Self::DURATION)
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
    fn wake_shot_uses_the_current_sun_without_running_a_second_calendar() {
        let midnight = 1_783_987_200_000.;
        let clock = AdventureClock::new(42.67, 0.65);
        for now in [midnight, midnight + DAY_MS / 2.] {
            let sun = pyren3d_terrain::solar_position(now, clock.lat, clock.lon);
            let mut wake = CampWake::new(now, clock.lat, clock.lon);
            assert_eq!(wake.heading, sun.azimuth_deg as f32);
            assert_eq!(wake.elevation, if now == midnight { 0. } else { 20. });
            assert!(!wake.advance(CampWake::INSIDE));
            let paused = wake.progress();
            assert!(!wake.advance(0.));
            assert_eq!(wake.progress(), paused);
            assert!(wake.advance(CampWake::DURATION - CampWake::INSIDE));
            assert_eq!(wake.progress(), 1.);
        }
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
        assert_eq!(clock.daylight_s(set - 195_000.), Some(60.));
        assert_eq!(clock.daylight_s(set), Some(0.));
        assert_eq!(clock.daylight_s(midnight + 86_400_000.), Some(0.));
        let next_noon = midnight + 36. * 3_600_000.;
        assert!(
            clock.daylight_s(next_noon).unwrap() > 4. * 3600. / pyren3d_terrain::aventure::SPEED
        );
    }
}
