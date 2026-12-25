//! One-time conservative estimate from lifetime counters. Keep the credited
//! amounts (including all-zero) so loading the same character stays idempotent.
use super::{Discipline::*, Disciplines, Journey};

impl Journey {
    pub(in super::super) fn restore_experience(&mut self) {
        if self.historical_xp.is_some() {
            return;
        }
        // Normalize saved measurements before threshold comparisons in both
        // Rust and the independent JavaScript checkpoint validator.
        let mm = |x: f64| (x * 1000.).round() / 1000.;
        let [rock, ice, _, wall] = self.practice.0.map(mm);
        let [distance, ascent, descent] = [self.distance_m, self.ascent_m, self.descent_m].map(mm);
        // Exclude the full wall length and the longest plausible glacier walk.
        // Old totals do not distinguish gaits. Split a single pool at the
        // lower land rate, after deducting both disciplines' existing points.
        let ground = (distance - wall - 8. * ice).max(0.);
        let share = if distance > 0. { ground / distance } else { 0. };
        let equivalent = ground + share * (5. * ascent + 2. * descent);
        let current = &self.disciplines;
        // Existing alpinism XP above the ice estimate may be from snow,
        // which did not have a separate lifetime distance counter.
        let ice_floor = (ice * 0.4) as u32;
        let paid = current.trail.0 + current.trek.0 + current.alpinism.0.saturating_sub(ice_floor);
        let common = ((equivalent / 50.) as u32).saturating_sub(paid) / 2;
        // Cables and rock were pooled. Glacier strides were weighted from
        // 1/8 to 1/2, so the lowest conversion is 0.2 / 0.5 = 0.4.
        let rock_gain = ((rock * 0.75) as u32).saturating_sub(current.climbing.0);
        let ice_gain = ice_floor.saturating_sub(current.alpinism.0);
        let mut history = Disciplines::default();
        for (discipline, points) in [
            (Trail, common),
            (Trek, common),
            (Climbing, rock_gain),
            (Alpinism, ice_gain),
        ] {
            history.add(discipline, self.credit_discipline(discipline, points));
        }
        self.historical_xp = Some(history);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn migrate_only_the_missing_balance_once_without_outing_rewards() {
        let mut saved = serde_json::to_value(Journey::new_adventure()).unwrap();
        saved.as_object_mut().unwrap().remove("historical_xp");
        saved["distance_m"] = json!(12500.);
        saved["ascent_m"] = json!(1250.);
        saved["descent_m"] = json!(1250.);
        saved["practice"] = json!([400., 250., 300., 500.]);
        saved["disciplines"] = json!({"trail":30,"trek":10,"climbing":20,"alpinism":105});
        let mut j: Journey = serde_json::from_value(saved).unwrap();
        j.resume_progression();
        assert_eq!(
            j.discipline_totals(),
            json!({"trail":177,"trek":157,"climbing":300,"alpinism":105})
        );
        assert_eq!(j.discipline_rows()[2]["historical"], 280);
        assert!(j.outing.xp.empty());
        let mut restored: Journey =
            serde_json::from_value(serde_json::to_value(&j).unwrap()).unwrap();
        restored.distance_m += 20000.;
        restored.resume_progression();
        assert_eq!(restored.discipline_totals(), j.discipline_totals());
    }

    #[test]
    fn no_retroactive_credit_on_new_games_or_from_altitude_alone() {
        let mut j = Journey::new_adventure();
        j.distance_m = 100_000.;
        j.resume_progression();
        assert!(j.disciplines.empty());
        let mut old = Journey::default();
        old.experience.add([5000.; 9]);
        old.resume_progression();
        assert!(old.disciplines.empty());
        assert!(old.historical_xp.is_some());
    }
}
