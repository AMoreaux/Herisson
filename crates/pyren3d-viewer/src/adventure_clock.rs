//! Civil time for one adventure on a fixed massif, independent of effort speed.
use pyren3d_terrain::trail_mode::daylight::sun_times;
use std::cell::Cell;

#[derive(Clone, Copy)]
struct Day {
    utc_day: i64,
    sun_ms: Option<(f64, f64)>,
}

pub(crate) struct AdventureClock {
    lat: f64,
    lon: f64,
    cached: Cell<Option<Day>>,
}

impl AdventureClock {
    pub fn new(lat: f64, lon: f64) -> Self {
        Self {
            lat,
            lon,
            cached: Cell::new(None),
        }
    }

    /// The HUD and the hut advisor share one solar calculation per UTC day,
    /// the same day boundary used by sun_times in the Pyrenees.
    pub fn daylight_s(&self, now_ms: f64) -> Option<f64> {
        let utc_day = (now_ms / 86_400_000.).floor() as i64;
        let day = self
            .cached
            .get()
            .filter(|d| d.utc_day == utc_day)
            .unwrap_or_else(|| {
                let day = Day {
                    utc_day,
                    sun_ms: sun_times(now_ms, self.lat, self.lon),
                };
                self.cached.set(Some(day));
                day
            });
        let (rise, set) = day.sun_ms?;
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
