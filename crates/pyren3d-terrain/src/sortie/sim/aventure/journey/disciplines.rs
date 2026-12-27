//! Lifetime discipline XP and the one-time conversion of older records.
mod benefits;
mod history;
pub(super) mod practice;
use super::Journey;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Discipline {
    Trail,
    Trek,
    Climbing,
    Alpinism,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DisciplineProgress {
    pub xp: u32,
    pub level: u8,
    pub grade: &'static str,
    pub level_start: u32,
    /// Cumulative threshold, absent at the cap.
    pub next_level: Option<u32>,
}

const MAX_LEVEL: u8 = 50;

// Advancing from level n costs 100 * n points.
pub(super) const fn threshold(level: u8) -> u32 {
    let n = level as u32;
    50 * n * (n - 1)
}

const MAX_XP: u32 = threshold(MAX_LEVEL);

#[derive(Default, Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "u32")]
struct Xp(u32);

impl TryFrom<u32> for Xp {
    type Error = &'static str;

    fn try_from(points: u32) -> Result<Self, Self::Error> {
        if points > MAX_XP {
            return Err("discipline XP above maximum");
        }
        Ok(Self(points))
    }
}

// Named totals keep the save independent of display order. Only the whole
// field may be absent in an older save, never an individual discipline.
#[derive(Default, Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Disciplines {
    trail: Xp,
    trek: Xp,
    climbing: Xp,
    alpinism: Xp,
}

impl Disciplines {
    pub(super) fn add(&mut self, discipline: Discipline, gain: u32) {
        let xp = match discipline {
            Discipline::Trail => &mut self.trail,
            Discipline::Trek => &mut self.trek,
            Discipline::Climbing => &mut self.climbing,
            Discipline::Alpinism => &mut self.alpinism,
        };
        xp.0 = (xp.0 + gain).min(MAX_XP);
    }

    pub(super) fn empty(&self) -> bool {
        *self == Self::default()
    }
}

impl Journey {
    /// Public projection of the player's own replay, excluding location history.
    pub fn discipline_totals(&self) -> serde_json::Value {
        serde_json::json!(&self.disciplines)
    }

    /// Only requested by the character and aptitude panels.
    pub fn discipline_rows(&self) -> serde_json::Value {
        use Discipline::*;
        let history = self.historical_xp.clone().unwrap_or_default();
        let rows: [(_, _, _, &[&str]); 4] = [
            (
                Trail,
                "Trail",
                history.trail,
                &["descent", "technique", "heat", "recovery"],
            ),
            (
                Trek,
                "Trek",
                history.trek,
                &["climb", "poles", "endurance", "digestion"],
            ),
            (
                Climbing,
                "Escalade",
                history.climbing,
                &["rock", "rope", "exposure"],
            ),
            (
                Alpinism,
                "Alpinisme",
                history.alpinism,
                &["altitude", "ice"],
            ),
        ];
        serde_json::Value::Array(rows.into_iter().map(|(discipline,name,historical,specialties)| {
            let p = self.discipline_progress(discipline);
            serde_json::json!({
                "name":name,"specialties":specialties,"historical":historical,
                "xp":p.xp, "level":p.level, "grade":p.grade, "start":p.level_start,
                "next":p.next_level, "techniques":super::events::techniques::catalogue(discipline)
            })
        }).collect())
    }

    pub fn discipline_progress(&self, discipline: Discipline) -> DisciplineProgress {
        let xp = match discipline {
            Discipline::Trail => self.disciplines.trail,
            Discipline::Trek => self.disciplines.trek,
            Discipline::Climbing => self.disciplines.climbing,
            Discipline::Alpinism => self.disciplines.alpinism,
        }
        .0;
        let mut level = 1;
        while level < MAX_LEVEL && xp >= threshold(level + 1) {
            level += 1;
        }
        DisciplineProgress {
            xp,
            level,
            grade: match level {
                1..=9 => "Débutant",
                10..=19 => "Initié",
                20..=29 => "Confirmé",
                30..=39 => "Expert",
                _ => "Maître",
            },
            level_start: threshold(level),
            next_level: (level < MAX_LEVEL).then(|| threshold(level + 1)),
        }
    }

    /// Engine awards only. Never accept a point count from a player command.
    /// Returns the actual gain after applying the lifetime cap.
    pub fn credit_discipline(&mut self, discipline: Discipline, points: u32) -> u32 {
        let total = match discipline {
            Discipline::Trail => &mut self.disciplines.trail,
            Discipline::Trek => &mut self.disciplines.trek,
            Discipline::Climbing => &mut self.disciplines.climbing,
            Discipline::Alpinism => &mut self.disciplines.alpinism,
        };
        let gain = points.min(MAX_XP - total.0);
        total.0 += gain;
        if total.0 == MAX_XP {
            self.discipline_fractions.clear(discipline);
        }
        gain
    }
}

#[cfg(test)]
mod tests {
    use super::{Discipline::*, Journey};
    use serde_json::json;

    #[test]
    fn exact_boundaries_and_grades_up_to_the_cap() {
        let mut j = Journey::new_adventure();
        let mut start = 0;
        for level in 1..=50 {
            let progress = j.discipline_progress(Trail);
            assert_eq!(progress.level, level);
            assert_eq!(progress.level_start, start);
            assert_eq!(progress.xp, start);
            assert_eq!(
                progress.grade,
                ["Débutant", "Initié", "Confirmé", "Expert", "Maître"]
                    [usize::from(level / 10).min(4)]
            );
            if level == 50 {
                assert_eq!(start, 122_500);
                assert_eq!(progress.next_level, None);
                assert_eq!(j.credit_discipline(Trail, u32::MAX), 0);
                break;
            }
            let cost = 100 * u32::from(level);
            start += cost;
            assert_eq!(progress.next_level, Some(start));
            j.credit_discipline(Trail, cost - 1);
            assert_eq!(j.discipline_progress(Trail).level, level);
            assert_eq!(j.credit_discipline(Trail, 1), 1);
        }
    }

    #[test]
    fn legacy_journey_keeps_aptitudes_and_resumes_each_total_independently() {
        let mut old = Journey::new_adventure();
        old.experience.add([500.; 9]);
        let mut saved = serde_json::to_value(&old).unwrap();
        assert!(saved.get("disciplines").is_none());
        let mut j: Journey = serde_json::from_value(saved.clone()).unwrap();
        j.resume_progression();
        for discipline in [Trail, Trek, Climbing, Alpinism] {
            assert_eq!(j.discipline_progress(discipline).level, 1);
        }
        j.credit_discipline(Trail, 50);
        j.credit_discipline(Trek, 300);
        j.credit_discipline(Climbing, 4500);
        j.credit_discipline(Alpinism, 1);
        assert_eq!(j.credit_discipline(Alpinism, u32::MAX), 122_499);
        saved["disciplines"] = json!({"trail":50,"trek":300,"climbing":4500,"alpinism":122500});
        assert_eq!(serde_json::to_value(&j).unwrap(), saved);
        let mut resumed: Journey = serde_json::from_value(saved).unwrap();
        resumed.resume_progression();
        assert_eq!(resumed.earned_ranks(), old.earned_ranks());
        for (discipline, level) in [(Trail, 1), (Trek, 3), (Climbing, 10), (Alpinism, 50)] {
            assert_eq!(resumed.discipline_progress(discipline).level, level);
        }
        assert_eq!(resumed.credit_discipline(Trail, 50), 50);
        assert_eq!(resumed.discipline_progress(Trail).level, 2);
    }

    #[test]
    fn malformed_or_derived_values_cannot_replace_totals() {
        let mut saved = serde_json::to_value(Journey::default()).unwrap();
        for invalid in [
            json!(null),
            json!({"trail":1}),
            json!({"trail":0,"trek":0,"climbing":0,"alpinism":0,"level":50}),
        ] {
            saved["disciplines"] = invalid;
            assert!(serde_json::from_value::<Journey>(saved.clone()).is_err());
        }
        for xp in [json!(-1), json!(1.5), json!(122501)] {
            saved["disciplines"] = json!({"trail":xp,"trek":0,"climbing":0,"alpinism":0});
            assert!(serde_json::from_value::<Journey>(saved.clone()).is_err());
        }
    }
}

#[test]
fn every_specialty_has_one_parent_discipline() {
    let j = Journey::new_adventure();
    let mut keys: Vec<_> = j
        .experience
        .ui(Default::default())
        .into_iter()
        .chain(j.practice.ui())
        .map(|r| r["key"].as_str().unwrap().to_string())
        .collect();
    let rows = j.discipline_rows();
    for row in rows.as_array().unwrap() {
        for key in row["specialties"].as_array().unwrap() {
            let index = keys
                .iter()
                .position(|k| k == key.as_str().unwrap())
                .unwrap();
            keys.remove(index);
        }
    }
    assert!(keys.is_empty());
}
