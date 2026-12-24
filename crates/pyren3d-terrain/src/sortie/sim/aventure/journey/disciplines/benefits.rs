use super::{Discipline, Journey};
use crate::{
    aventure::pack::Technique,
    physio::{model::GaitKind, performance::AdventureBenefit},
    sortie::sim::Sortie,
};

impl Journey {
    // First tangible benefit at Initié, full effect only at level 50.
    pub(in super::super) fn mastery(&self, discipline: Discipline) -> f64 {
        f64::from(self.discipline_progress(discipline).level.saturating_sub(9)) / 41.
    }

    pub(in super::super) fn wall_mastery(&self, technique: Technique) -> f64 {
        self.mastery(if matches!(technique, Technique::SteepIce) {
            Discipline::Alpinism
        } else {
            Discipline::Climbing
        })
    }

    pub(in super::super) fn prepare_benefit(&self, run: &mut Sortie) {
        // Use the last completed gait for both the movement probe and the
        // actual step. No circular dependence on the resulting speed.
        let alpine = self.environment.walk.is_some();
        let running = run.rt.state.gait == Some(GaitKind::Run);
        let discipline = if alpine {
            Discipline::Alpinism
        } else if running {
            Discipline::Trail
        } else {
            Discipline::Trek
        };
        let m = self.mastery(discipline);
        run.rt.adventure_benefit = AdventureBenefit {
            economy: m * if alpine { 0.05 } else { 0.08 },
            portage: m * if alpine {
                0.08
            } else if running {
                0.
            } else {
                0.15
            },
            muscle: m * if alpine { 0.15 } else { 0.10 },
            foothold: m * if alpine {
                0.25
            } else if running {
                0.20
            } else {
                0.15
            },
        };
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        aventure::start,
        physio::model::Surface,
        sortie::sim::{ManualInput, SimWeather},
    };

    #[test]
    fn mastery_only_helps_the_relevant_discipline() {
        let mut j = Journey::default();
        let mut run = start([0., 0., 1800.], 1_798_675_200., SimWeather::None);
        j.credit_discipline(Discipline::Trail, u32::MAX);
        j.prepare_benefit(&mut run);
        assert_eq!(run.rt.adventure_benefit.economy, 0.);
        run.rt.state.gait = Some(GaitKind::Run);
        j.prepare_benefit(&mut run);
        assert_eq!(run.rt.adventure_benefit.economy, 0.08);
        let before = j.climbing_factors(Technique::EquippedRock, 0);
        j.credit_discipline(Discipline::Climbing, u32::MAX);
        assert!(j.climbing_factors(Technique::EquippedRock, 0).1 < before.1);
        assert_eq!(j.climbing_factors(Technique::SteepIce, 0).1, 1.);
    }

    #[test]
    fn trek_reduces_muscle_load_at_equal_distance() {
        let walk = |points| {
            let mut j = Journey::default();
            j.credit_discipline(Discipline::Trek, points);
            let mut run = start([0., 0., 1800.], 1_798_675_200., SimWeather::None);
            run.rt.control.set_intensity(25);
            for i in 1..=240 {
                let step = ManualInput {
                    pos: [f64::from(i), 0., 1800.],
                    moved_m: 1.,
                    slope: 0.,
                    difficulty: None,
                    surface: Surface::Normal,
                    boost: false,
                };
                j.step_with_tracking(&mut run, step, true, false);
            }
            run.rt.visible_fatigue().legs
        };
        assert!(walk(u32::MAX) < walk(0));
    }
}
