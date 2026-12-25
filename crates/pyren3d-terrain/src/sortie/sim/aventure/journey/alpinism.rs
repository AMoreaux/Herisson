//! Lifetime practice in wall metres and weighted glacier strides, independent of outings.
use super::{json, Deserialize, Journey, Serialize, Sortie, Value};
use crate::aventure::{
    climbing::{Pitch, Progress},
    pack::Technique,
};

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub(super) struct Practice(pub(super) [f64; 4]);

const DISCIPLINES: [(&str, &str, [u32; 4]); 4] = [
    (
        "Économie des bras",
        "Moins de fatigue des bras sur rocher et sur câble",
        [100, 350, 1000, 2500],
    ),
    (
        "Progression sur glace",
        "Marche plus rapide sur neige et glace, fatigue réduite en glace raide.",
        [40, 120, 350, 900],
    ),
    (
        "Technique de corde",
        "Progression plus rapide sur corde et en rappel",
        [80, 250, 650, 1600],
    ),
    (
        "Aisance dans le vide",
        "Moins de blocages en paroi",
        [150, 500, 1300, 3000],
    ),
];

impl super::Outing {
    // Allow an out-and-back in each 10 m square. Keep the recent 10 km
    // of straight walking bounded even on very long expeditions.
    pub(super) fn credit(&mut self, [x, y]: [f64; 2], metres: f64) -> f64 {
        let key = ((x / 10.).floor() as i16, (y / 10.).floor() as i16);
        let cells = &mut self.ice_cells;
        let i = cells
            .iter()
            .rposition(|c| (c.0, c.1) == key)
            .unwrap_or_else(|| {
                if cells.len() == 1024 {
                    cells.remove(0);
                }
                cells.push((key.0, key.1, 0.));
                cells.len() - 1
            });
        let paid = metres.min(20. - cells[i].2);
        cells[i].2 += paid;
        paid
    }
}

impl Practice {
    pub(super) fn valid(&self) -> bool {
        self.0
            .iter()
            .all(|v| v.is_finite() && (0. ..=1e8).contains(v))
    }
    pub(super) fn levels(&self, i: usize) -> usize {
        DISCIPLINES[i]
            .2
            .partition_point(|m| f64::from(*m) <= self.0[i])
    }
    pub(super) fn ui(&self) -> Vec<Value> {
        DISCIPLINES.iter().enumerate().map(|(i,(name,detail,levels))|{
            let level=self.levels(i);
            json!({"key":(["rock","ice","rope","exposure"][i]),"name":name,"detail":detail,"rank":level+1,"active":level+1,"value":self.0[i].floor(),"unit":"m","next":levels.get(level)})
        }).collect()
    }
    pub(super) fn glacier_step(&mut self, meters: f64, need: crate::physio::materiel::Need) {
        use crate::physio::materiel::Need;
        // A pitch earns full 3D metres. Walking contributes only to alpinism.
        let weight = match need {
            Need::None | Need::Slowed => 0.125,
            Need::Crampons => 0.25,
            Need::Piolet => 0.5,
        };
        self.0[1] = (self.0[1] + meters * weight).min(1e8);
    }

    fn earn(&mut self, technique: Technique, meters: f64) {
        for (i, applies) in [
            matches!(technique, Technique::EquippedRock | Technique::ViaFerrata),
            matches!(technique, Technique::SteepIce),
            matches!(technique, Technique::EquippedRock | Technique::Rappel),
            true,
        ]
        .into_iter()
        .enumerate()
        {
            if applies {
                self.0[i] = (self.0[i] + meters).min(1e8);
            }
        }
    }
}

impl Journey {
    pub(in crate::sortie::sim::aventure) fn climbing_factors(
        &self,
        technique: Technique,
        clock: u32,
    ) -> (f64, f64) {
        let rank = |i| self.practice.levels(i) as f64;
        let economy = match technique {
            Technique::SteepIce => rank(1),
            Technique::Rappel => rank(2),
            _ => rank(0),
        };
        let speed = match technique {
            Technique::Rappel => 1. + rank(2) * 0.04,
            Technique::EquippedRock => 1. + rank(2) * 0.015,
            _ => 1.,
        };
        let conditions = self.environment.wall_visibility_and_wind();
        let mastery = self.wall_mastery(technique);
        (
            speed * conditions * self.events.wall_speed(clock),
            (1. - economy * 0.035) * (1. - 0.15 * mastery),
        )
    }

    pub(in crate::sortie::sim::aventure) fn practice_pitch(
        &mut self,
        run: &Sortie,
        pitch: &Pitch,
        step: &Progress,
        following: bool,
    ) {
        if step.step.frame.is_none() || step.travelled_3d_m <= 0. {
            return;
        }
        self.practice.earn(pitch.technique, step.travelled_3d_m);
        self.pitch_xp(pitch, step.position, step.travelled_3d_m);
        if !following && step.remaining_3d_m > 0. {
            self.events.wall_incident(
                run,
                self.environment,
                pitch,
                self.practice.levels(3),
                self.wall_mastery(pitch.technique),
            );
        }
    }
}

#[test]
fn disciplines_are_independent_bounded_and_persistent() {
    use Technique::*;
    let mut j = Journey::new_adventure();
    assert_eq!(j.climbing_factors(Rappel, 1), (1., 1.));
    j.practice.earn(ViaFerrata, 100.);
    assert!(j.climbing_factors(ViaFerrata, 1).1 < 1.);
    assert_eq!(j.climbing_factors(SteepIce, 1), (1., 1.));
    j.practice.earn(Rappel, 3000.);
    j.practice.earn(SteepIce, 100.);
    let restored: Journey = serde_json::from_value(serde_json::to_value(j).unwrap()).unwrap();
    assert_eq!(restored.practice.levels(3), 4);
    assert_eq!(restored.practice.levels(1), 1);
    assert_eq!(restored.climbing_factors(Rappel, 1).0, 1.16);
}

#[test]
fn glacier_walking_is_weighted_and_never_credits_a_pitch_twice() {
    use crate::physio::materiel::Need;
    let mut j = Journey::new_adventure();
    j.advance_crossing([3200., -2400.], [3204., -2400.], false);
    j.advance_crossing([0., 0.], [10., 0.], true);
    assert_eq!(j.practice.0, [0.; 4]);
    j.practice.glacier_step(80., Need::Slowed);
    j.practice.glacier_step(40., Need::Crampons);
    j.practice.glacier_step(40., Need::Piolet);
    assert_eq!(j.practice.0, [0., 40., 0., 0.]);
    assert_eq!(j.practice.levels(1), 1);
    assert_eq!(j.climbing_factors(Technique::SteepIce, 1).1, 0.965);
    j.advance_crossing([2900., -2500.], [3000., -2500.], true);
    assert!((52.5..=90.).contains(&j.practice.0[1]));
}
