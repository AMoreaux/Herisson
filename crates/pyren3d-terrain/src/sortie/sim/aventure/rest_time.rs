//! A rest spans real timestamps, independently of frames, open tabs or network
//! batches. Both the viewer and the authoritative replay settle it here.
use super::{pack::Pack, refresh, Journey, SimWeather, Sortie, SPEED};
use crate::{aventure_atlas::Book, sortie::sim::Phase};

impl Journey {
    /// Count only the part of the interval before the alarm. Catch-up samples
    /// the sky at least once per simulated minute, including at the bivouac.
    /// No time after the alarm is turned into movement or a second recovery.
    pub fn advance_rest(
        &mut self,
        run: &mut Sortie,
        pack: &mut Pack,
        book: &mut Book,
        interval: std::ops::Range<f64>,
        conditions: impl Fn(f64) -> (f64, SimWeather),
        mut observe: impl FnMut(&Sortie),
    ) -> Result<bool, &'static str> {
        let Some(remaining) = self.rest_remaining() else {
            return Ok(false);
        };
        let gap = interval.end - interval.start;
        if !gap.is_finite() || gap <= 0. || interval.start <= 0. {
            return Ok(false);
        }
        let sleep = self.sleeping();
        let indoors = self.camp_sleep().is_none();
        let totals = (run.rt.session.distance_m, run.rt.session.ascent_m);
        // Subtracting two Unix timestamps can lose a fraction of a microsecond.
        let duration = if gap + 1e-6 >= remaining {
            remaining
        } else {
            gap
        };
        let mut elapsed = 0.;
        while elapsed < duration {
            let step = (duration - elapsed).min(60. / SPEED);
            elapsed += step;
            let now = interval.start + elapsed;
            let (scene, weather) = conditions(now);
            refresh(run, scene, weather);
            let finished = self.rest_frame_observed(run, step, &mut observe);
            book.records.rest(self.rest_ticks());
            for _ in 0..self.rest_ticks() {
                pack.tick(run);
            }
            if run.phase == Phase::Ended {
                return Ok(false);
            }
            if finished {
                if sleep {
                    if indoors {
                        pack.dry_after_hut_night();
                    }
                    book.close(false, now as u64, book.shelter.clone(), totals.0, totals.1);
                }
                pack.resume_inventory(run)?;
                return Ok(true);
            }
        }
        Ok(false)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::aventure::{climate::game_time, restore, save, start};

    #[test]
    fn returning_after_the_alarm_only_counts_the_night_once() {
        let start_s = crate::days_from_civil(2026, 12, 31) as f64 * 86400.;
        let mut run = start([0., 0., 1800.], game_time(start_s), SimWeather::None);
        let mut journey = Journey::default();
        let mut pack = Pack::default();
        let mut book = Book::default();
        let conditions = |t| (game_time(t), SimWeather::None);
        journey.begin_rest("sleep", true).unwrap();
        let mut ticks = 0;
        let checkpoint = start_s + 1200.;
        assert!(!journey
            .advance_rest(
                &mut run,
                &mut pack,
                &mut book,
                start_s..checkpoint,
                conditions,
                |_| ticks += 1
            )
            .unwrap());
        assert_eq!(ticks, 65 * 60);
        let back = start_s + 86_400.;
        run = restore(
            save(&run, &Default::default()),
            game_time(back),
            SimWeather::None,
        )
        .unwrap();
        journey = serde_json::from_slice(&serde_json::to_vec(&journey).unwrap()).unwrap();
        assert!(journey
            .advance_rest(
                &mut run,
                &mut pack,
                &mut book,
                checkpoint..back,
                conditions,
                |_| ticks += 1
            )
            .unwrap());
        assert_eq!(ticks, 8 * 3600);
        let at = journey.history()[0]["at"].as_f64().unwrap();
        assert!((at - game_time(start_s) - 8. * 3600.).abs() < 1e-5);
        assert_eq!(run.clock_s, 0);
        assert!(!journey
            .advance_rest(
                &mut run,
                &mut pack,
                &mut book,
                checkpoint..back,
                conditions,
                |_| panic!("already awake")
            )
            .unwrap());
        assert_eq!(journey.history().as_array().unwrap().len(), 1);
    }
}
