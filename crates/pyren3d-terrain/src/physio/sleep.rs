//! Wake pressure, biological time and short sleep opportunities.
//! Relative simulation indices, not measured sleep stages or clinical scores.
const HOUR: f64 = 3600.;
const ONSET: f64 = 20. * HOUR;

#[derive(Clone, Copy, Debug, Default, serde::Serialize, serde::Deserialize)]
pub struct Sleep {
    start_hour: Option<f64>,
    remaining_s: f64,
    bout_s: f64,
    last_wake: Option<(f64, f64)>,
    pub slept_s: f64,
    pub naps: u32,
}

#[derive(Clone, Copy, Debug, Default)]
pub struct Vigilance {
    pub exposure: f64,
    pub sleepiness: f64,
    pub impairment: f64,
}

impl Sleep {
    /// Local time at departure. The internal clock runs continuously,
    /// including across daylight saving transitions and aid station stops.
    pub fn starting_at(local_hour: f64) -> Self {
        Self {
            start_hour: local_hour.is_finite().then(|| local_hour.rem_euclid(24.)),
            ..Self::default()
        }
    }

    /// Evening wake-maintenance zone. Only use in route-aware pacing
    /// when progress so far projects a race lasting over twenty hours.
    pub(super) fn evening(self, elapsed_s: f64, distance: f64, covered: f64) -> f64 {
        let hours = elapsed_s / HOUR;
        if hours <= 10. || covered <= 0. || covered >= distance {
            return 0.;
        }
        let ultra = ((hours * distance / covered - 20.) / 4.).clamp(0., 1.);
        let Some(start) = self.start_hour else {
            return 0.;
        };
        let phase = (start + hours - 19.) * std::f64::consts::TAU / 24.;
        ultra * ((hours - 10.) / 4.).min(1.) * phase.cos().max(0.).powi(2)
    }

    pub fn vigilance(self, elapsed_s: f64) -> Vigilance {
        if elapsed_s <= ONSET {
            return Vigilance::default();
        }
        let hours = elapsed_s / HOUR;
        let x = ((hours - 20.) / 2.).min(1.);
        let exposure = x * x * (3. - 2. * x);
        // Assumed wake-up two hours before the start. Sleep pressure rises
        // after 16 waking hours. The circadian low is near 04:00 local.
        let awake = hours + 2. - self.slept_s / HOUR;
        let pressure = ((awake - 16.) / 20.).clamp(0., 1.);
        // Without a departure time (e.g. catalogue), use the 24 h mean.
        let night = self.start_hour.map_or(0.375, |start| {
            let phase = (start + hours - 4.) * std::f64::consts::TAU / 24.;
            (0.5 + 0.5 * phase.cos()).powi(2)
        });
        let burden = pressure * (0.55 + 0.85 * night);
        // A brief nap relieves perceived sleepiness first. Objective
        // benefit builds more slowly and subsequently wears off.
        let (relief, alertness) = self.last_wake.map_or((0., 0.), |(wake, duration)| {
            let since = (elapsed_s - wake).max(0.);
            let relief = 0.40 * (duration / 1200.).sqrt() * (-since / (4. * HOUR)).exp();
            (relief, relief * (1. - (-since / 1200.).exp()))
        });
        Vigilance {
            exposure,
            sleepiness: exposure * (burden * (1. - relief)).min(1.),
            impairment: exposure * (burden * (1. - alertness)).min(1.),
        }
    }

    pub fn sleeping(self) -> bool {
        self.remaining_s > 0.
    }

    /// Manual choice at an open staffed stop. A single opportunity per
    /// eight-hour window prevents chaining breaks to erase sleep pressure.
    pub fn opportunity_s(self, elapsed_s: f64) -> f64 {
        if elapsed_s <= ONSET
            || self.sleeping()
            || self
                .last_wake
                .is_some_and(|(wake, _)| elapsed_s - wake < 8. * HOUR)
        {
            return 0.;
        }
        if self.vigilance(elapsed_s).sleepiness >= 0.8 {
            1200.
        } else {
            600.
        }
    }

    pub fn proposed_s(self, elapsed_s: f64, remaining_m: f64) -> f64 {
        if remaining_m < 14000. || self.vigilance(elapsed_s).sleepiness < 0.55 {
            return 0.;
        }
        self.opportunity_s(elapsed_s)
    }

    /// Only call after accepting an opportunity at a suitable stop.
    /// No sleep is credited before simulated time actually passes.
    pub fn begin(&mut self, elapsed_s: f64) -> f64 {
        let duration = self.opportunity_s(elapsed_s);
        if duration > 0. {
            self.remaining_s = duration;
            self.bout_s = 0.;
        }
        duration
    }

    /// Aventure handles the wall-clock countdown and only grants relief
    /// after a complete nap. Race sleep opportunities stay independent.
    pub(crate) fn complete_nap(&mut self, now: f64, duration_s: f64) {
        self.last_wake = Some((now, duration_s));
        self.slept_s += duration_s;
        self.naps += 1;
    }

    pub fn wake(&mut self, now: f64) {
        if self.remaining_s > 0. && self.bout_s > 0. {
            self.last_wake = Some((now, self.bout_s));
            self.naps += 1;
        }
        self.remaining_s = 0.;
    }

    pub(super) fn tick(&mut self, now: f64, dt: f64, moving: bool) {
        if self.remaining_s <= 0. || dt <= 0. {
            return;
        }
        if moving {
            self.wake(now - dt);
            return;
        }
        let slept = dt.min(self.remaining_s);
        self.bout_s += slept;
        self.slept_s += slept;
        if slept >= self.remaining_s {
            self.wake(now - (dt - slept));
        } else {
            self.remaining_s -= slept;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matched_waking_time_is_harder_at_four_than_at_sixteen() {
        let night = Sleep::starting_at(4.);
        let day = Sleep::starting_at(16.);
        assert_eq!(night.vigilance(ONSET).impairment, 0.);
        assert!(night.vigilance(ONSET + 1.).impairment < 1e-6);
        assert!(night.vigilance(24. * HOUR).impairment > day.vigilance(24. * HOUR).impairment);
        assert!(night.vigilance(48. * HOUR).impairment > night.vigilance(24. * HOUR).impairment);
        assert_eq!(night.vigilance(96. * HOUR).impairment, 1.);
        assert_eq!(night.evening(15. * HOUR, 100000., 80000.), 0.);
        assert!(night.evening(15. * HOUR, 100000., 50000.) > 0.);
    }

    #[test]
    fn actual_sleep_gives_gradual_temporary_relief_and_has_a_cooldown() {
        let mut sleep = Sleep::starting_at(4.);
        let awake = sleep;
        let t = 24. * HOUR;
        assert_eq!(sleep.proposed_s(t, 5000.), 0.);
        assert_eq!(sleep.proposed_s(t, 50000.), 600.);
        assert_eq!(sleep.proposed_s(48. * HOUR, 50000.), 1200.);
        let duration = sleep.begin(t);
        assert_eq!(sleep.slept_s, 0.);
        let wake = t + duration;
        sleep.tick(wake, duration, false);
        assert_eq!(sleep.naps, 1);
        assert_eq!(sleep.slept_s, 600.);
        assert_eq!(sleep.begin(wake), 0.);
        let gain =
            |dt| awake.vigilance(wake + dt).impairment - sleep.vigilance(wake + dt).impairment;
        assert!(sleep.vigilance(wake).sleepiness < sleep.vigilance(wake).impairment);
        assert!(gain(HOUR) > gain(0.) && gain(HOUR) > gain(8. * HOUR));
        assert!(sleep.opportunity_s(wake + 8. * HOUR) > 0.);
    }
}
