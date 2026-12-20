//! Shared trail guidance and outing counters. The caller chooses its speed law.
use super::gps::Ascent;
use super::snap::{Guide, SnapIndex, SnapStatus, Snapper};
use super::speed::{FreeRunner, RunKeys};
use std::collections::VecDeque;

/// Course libre: the altitude profile keeps this much distance, metres.
const LAST_KM_M: f64 = 1_000.0;

/// Distance, D+ and time of the Course libre (↺ resets them).
#[derive(Clone, Default, serde::Serialize, serde::Deserialize)]
pub struct FreeStats {
    pub distance: f64,
    pub ascent: f64,
    pub time: f64,
    /// Only Contemplatif uses the live GPS filter. Keep Adventure saves unchanged.
    #[serde(skip)]
    pub climb: Ascent,
    /// Lowest height since the last counted climb (5 m hysteresis, US-11).
    pub low: Option<f64>,
    /// (distance, altitude) of the last kilometre.
    pub history: VecDeque<(f64, f64)>,
}

impl FreeStats {
    pub fn push(&mut self, step: f64, h: f64, dt: f64) {
        let low = self.low.get_or_insert(h);
        if h < *low {
            *low = h;
        } else if h - *low > crate::ELEVATION_THRESHOLD_M {
            self.ascent += h - *low;
            *low = h;
        }
        self.record(step, Some(h), dt);
    }

    pub(super) fn record(&mut self, step: f64, h: Option<f64>, dt: f64) {
        self.time += dt;
        self.distance += step;
        let Some(h) = h else {
            return;
        };
        if self
            .history
            .back()
            .is_none_or(|(d, _)| self.distance - d >= 5.0)
        {
            self.history.push_back((self.distance, h));
        }
        while self
            .history
            .front()
            .is_some_and(|(d, _)| self.distance - d > LAST_KM_M)
        {
            self.history.pop_front();
        }
    }
}

/// Borrow the trail network only for the current frame. The camera never
/// determines the input axis. GPS and swimming bypass manual guidance.
pub struct Following<'a> {
    pub snapper: &'a mut Snapper,
    pub index: Option<&'a SnapIndex>,
    pub visible: bool,
}

impl Following<'_> {
    pub fn status(&self) -> SnapStatus {
        self.snapper.status(self.visible)
    }

    pub fn guide(
        &mut self,
        runner: &FreeRunner,
        swimming: bool,
        keys: RunKeys,
        dt: f64,
    ) -> Option<Guide> {
        if swimming {
            self.snapper.release();
            return None;
        }
        if runner.target.is_some() {
            return None;
        }
        self.snapper.navigate(
            self.index?,
            self.visible,
            [runner.x, runner.y],
            runner.course_deg,
            keys,
            dt,
        )
    }

    pub fn finish(
        &mut self,
        runner: &mut FreeRunner,
        keys: RunKeys,
        guide: Option<Guide>,
        distance: f64,
        changed_shore: bool,
    ) {
        if changed_shore {
            self.snapper.release();
        }
        // Keep the preview while stopped in a bend. Dropping it on key-up
        // would rotate the view back and forth on every restart.
        if keys.axes() != (0., 0.) || !matches!(self.status(), SnapStatus::On(_)) {
            runner.look_deg = guide
                .filter(|_| distance > 0. && !runner.swimming)
                .map_or(runner.course_deg, |g| g.look_deg);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adventure_counters_keep_their_save_format_and_climb_threshold() {
        let saved = serde_json::json!({
            "distance":100.0,"ascent":8.0,"time":46.0,"low":2000.0,
            "history":[[100.0,2000.0]]
        });
        let mut stats: FreeStats = serde_json::from_value(saved.clone()).unwrap();
        stats.climb.push(Some(3000.));
        assert_eq!(serde_json::to_value(&stats).unwrap(), saved);
        stats.push(5., 2005., 1.);
        assert_eq!(stats.ascent, 8.);
        stats.push(5., 2006., 1.);
        assert_eq!(stats.ascent, 14.);
        assert_eq!(stats.distance, 110.);
        assert_eq!(stats.time, 48.);
    }
}
