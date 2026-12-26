//! Reversible training, measured in active seconds on the adventure calendar.
use super::{json, Deserialize, Journey, Serialize, Value};
const DAILY: u32 = 1800;
const MAX: u32 = 14 * DAILY;

#[derive(Default, Debug, Clone, Copy, Serialize, Deserialize)]
struct Training {
    day: Option<i64>,
    today: u32,
    total: u32,
}

impl Training {
    fn remaining(self, day: i64) -> u32 {
        let missed = day
            .saturating_sub(self.day.unwrap_or(day))
            .saturating_sub(3)
            .clamp(0, 28);
        self.total
            .min(MAX)
            .saturating_sub(missed as u32 * (DAILY / 2))
    }

    fn record(&mut self, day: i64) {
        if self.day.is_some_and(|last| day < last) {
            return;
        }
        if self.day != Some(day) {
            self.total = self.remaining(day);
            self.day = Some(day);
            self.today = 0;
        }
        if self.today < DAILY {
            self.today += 1;
            self.total = self.total.saturating_add(1).min(MAX);
        }
    }
}

#[derive(Default, Debug, Clone, Copy, Serialize, Deserialize)]
pub(super) struct Conditioning([Training; 3]);

fn date(time: f64) -> i64 {
    (time / 86400.).floor() as i64
}

impl Conditioning {
    pub(super) fn empty(&self) -> bool {
        self.0.iter().all(|t| t.day.is_none())
    }

    pub(super) fn train(&mut self, time: f64, steep: bool, high: bool) {
        let day = date(time);
        for (t, active) in self.0.iter_mut().zip([true, steep, high]) {
            if active {
                t.record(day);
            }
        }
    }

    pub(super) fn effects(&self, time: f64) -> [f64; 3] {
        self.0.map(|t| {
            f64::from(t.remaining(date(time)).saturating_sub(MAX / 2)) / f64::from(MAX / 2)
        })
    }
}

impl Journey {
    pub fn conditioning_rows(&self, time: f64) -> Value {
        Value::Array(
            ["Endurance", "Force", "Acclimatation"]
                .into_iter()
                .zip(self.conditioning.0)
                .map(|(name, t)| json!({"name":name,"value":t.remaining(date(time)),"max":MAX}))
                .collect(),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn daily_cap_decay_and_reload_preserve_permanent_progress() {
        let mut j = Journey::default();
        j.credit_discipline(super::super::Discipline::Trail, 450);
        for day in 0..14 {
            for _ in 0..DAILY * 2 {
                j.conditioning.train(f64::from(day) * 86400., day < 1, true);
            }
        }
        let mut j: Journey = serde_json::from_slice(&serde_json::to_vec(&j).unwrap()).unwrap();
        let c = &mut j.conditioning;
        assert_eq!(c.0[1].total, DAILY);
        assert_eq!(c.effects(16. * 86400.), [1., 0., 1.]);
        assert_eq!(c.0[0].remaining(17), MAX - 900);
        c.train(17. * 86400., false, false);
        c.train(16. * 86400., false, false);
        assert_eq!(c.0[0].total, MAX - 899);
        assert_eq!(c.0[2].remaining(17), MAX - 900);
        assert_eq!(c.effects(50. * 86400.), [0.; 3]);
        assert_eq!(
            j.discipline_progress(super::super::Discipline::Trail).xp,
            450
        );
    }

    #[test]
    fn fitness_reduces_actual_fatigue_at_equal_practice() {
        use crate::{
            aventure::start,
            physio::model::Surface,
            sortie::sim::{ManualInput, SimWeather},
        };
        let replay = |total| {
            let mut j = Journey::default();
            let mut run = start([0., 0., 2400.], 1_798_675_200., SimWeather::None);
            run.rt.control.set_intensity(85);
            j.conditioning = Conditioning(
                [Training {
                    day: Some(date(run.scene_unix_s())),
                    total,
                    today: 0,
                }; 3],
            );
            for i in 1..=240 {
                let step = ManualInput {
                    pos: [f64::from(i), 0., 2400.],
                    moved_m: 1.,
                    slope: 0.,
                    surface: Surface::Normal,
                    difficulty: None,
                    boost: false,
                };
                j.step_with_tracking(&mut run, step, true, false);
            }
            assert_eq!(j.conditioning.0.map(|t| t.today), [240, 0, 240]);
            (run.rt.visible_fatigue(), j.discipline_totals())
        };
        let (fresh, xp) = replay(0);
        let (fit, trained_xp) = replay(MAX);
        assert_eq!(xp, trained_xp);
        assert!(fit.legs < fresh.legs && fit.cardio < fresh.cardio);
    }
}
