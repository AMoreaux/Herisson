//! Lifetime practice in actual metres along the wall, independent of outings.
use super::{json, Deserialize, Journey, Serialize, Sortie, Value};
use crate::aventure::{
    climbing::{Pitch, Progress},
    pack::Technique,
};

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub(super) struct Practice([f64; 4]);

const DISCIPLINES: [(&str, &str, [u32; 4]); 4] = [
    (
        "Escalade",
        "Moins de fatigue des bras sur rocher et sur câble",
        [100, 350, 1000, 2500],
    ),
    (
        "Alpinisme",
        "Gestes plus économiques sur glace",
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

impl Practice {
    pub(super) fn valid(&self) -> bool {
        self.0
            .iter()
            .all(|v| v.is_finite() && (0. ..=1e8).contains(v))
    }
    fn levels(&self, i: usize) -> usize {
        DISCIPLINES[i]
            .2
            .partition_point(|m| f64::from(*m) <= self.0[i])
    }
    pub(super) fn ui(&self) -> Vec<Value> {
        DISCIPLINES.iter().enumerate().map(|(i,(name,detail,levels))|{
            let level=self.levels(i);
            json!({"name":name,"detail":detail,"rank":level+1,"active":level+1,"value":self.0[i].floor(),"unit":"m","next":levels.get(level)})
        }).collect()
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
        (
            speed * conditions * self.events.wall_speed(clock),
            1. - economy * 0.035,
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
        if !following && step.remaining_3d_m > 0. {
            self.events
                .wall_incident(run, self.environment, pitch, self.practice.levels(3));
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
