//! Only accepted simulation steps feed discipline XP. Keep sub-point gains
//! across outings and checkpoints, independently of frame rate and batch size.
use super::super::conditions::Snow;
use super::{Discipline, Journey, MAX_XP};
use crate::{
    aventure::{climbing::Pitch, pack::Technique},
    physio::{
        materiel::Need,
        model::{m_tech, GaitKind, Surface},
        params::Params,
    },
    sortie::sim::ManualInput,
};
use serde::{Deserialize, Serialize};

const UNIT: u32 = 1_000_000;

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(try_from = "[u32; 4]")]
pub(in super::super) struct Fractions([u32; 4]);

impl TryFrom<[u32; 4]> for Fractions {
    type Error = &'static str;

    fn try_from(values: [u32; 4]) -> Result<Self, Self::Error> {
        if values.iter().any(|&v| v >= UNIT) {
            return Err("invalid discipline fraction");
        }
        Ok(Self(values))
    }
}

impl Fractions {
    pub(super) fn clear(&mut self, discipline: Discipline) {
        self.0[discipline.slot()] = 0;
    }

    pub(in super::super) fn empty(&self) -> bool {
        self.0 == [0; 4]
    }
}

impl Discipline {
    // Stable save order, independent of enum declaration and UI order.
    fn slot(self) -> usize {
        match self {
            Self::Trail => 0,
            Self::Trek => 1,
            Self::Climbing => 2,
            Self::Alpinism => 3,
        }
    }
}

#[derive(Default)]
pub(in super::super) struct Ice {
    crossed: f64,
    weighted: f64,
}

impl Ice {
    pub(in super::super) fn sample(&mut self, crossed: f64, eligible: f64, need: Need) {
        self.crossed += crossed;
        self.weighted += eligible
            * match need {
                Need::None | Need::Slowed => 1.,
                Need::Crampons => 1.5,
                Need::Piolet => 2.,
            };
    }
}

impl Journey {
    // A compact per-outing window limits shuttling in place. A 3D cell
    // also distinguishes consecutive pitches on a vertical wall.
    fn eligible_share(&mut self, position: [f64; 3], meters: f64) -> f64 {
        if meters <= 0. {
            return 0.;
        }
        let key = position.map(|x| (x / 50.).floor() as i16);
        let cells = &mut self.outing.practice_cells;
        let i = cells
            .iter()
            .rposition(|(cell, _)| *cell == key)
            .unwrap_or_else(|| {
                if cells.len() >= 64 {
                    cells.remove(0);
                }
                cells.push((key, 0.));
                cells.len() - 1
            });
        let previous = cells[i].1;
        let current = (previous + meters).min(300.);
        cells[i].1 = current;
        let paid = |m: f64| m.min(150.) + (m - 150.).max(0.) * 0.25;
        ((paid(current) - paid(previous)) / meters).clamp(0., 1.)
    }

    fn earn_xp(&mut self, discipline: Discipline, points: f64) {
        if !points.is_finite() || points <= 0. {
            return;
        }
        let unit = u64::from(UNIT);
        let fraction = &mut self.discipline_fractions.0[discipline.slot()];
        let gain =
            (points.min(f64::from(MAX_XP)) * f64::from(UNIT)).round() as u64 + u64::from(*fraction);
        *fraction = (gain % unit) as u32;
        let earned = self.credit_discipline(discipline, (gain / unit) as u32);
        if earned > 0 {
            self.outing.xp.add(discipline, earned);
            self.activity.earn(discipline, earned);
        }
    }

    pub(in super::super) fn ground_xp(
        &mut self,
        input: &ManualInput,
        gait: GaitKind,
        meters: f64,
        rise: f64,
        fall: f64,
        ice: Ice,
    ) {
        if meters <= 0. || input.surface == Surface::Water {
            return;
        }
        // Split filtered elevation proportionally at glacier boundaries.
        // Repeated ice beyond the cell allowance cannot earn land XP instead.
        let equivalent = meters + 5. * rise + 2. * fall;
        let ice_share = (ice.crossed / meters).min(1.);
        if ice.crossed > 0. {
            self.earn_xp(
                Discipline::Alpinism,
                equivalent * ice_share * (ice.weighted / ice.crossed) / 10.,
            );
        }
        let land = equivalent * (1. - ice_share);
        if land <= 0. {
            return;
        }
        let snow = self
            .environment
            .walk
            .is_some_and(|w| !w.glacier && w.snow != Snow::Bare);
        let (discipline, scale) = if snow {
            (Discipline::Alpinism, 20.)
        } else {
            match gait {
                GaitKind::Run => (Discipline::Trail, 50.),
                GaitKind::Walk => (Discipline::Trek, 25.),
            }
        };
        let terrain = m_tech(Params::v1(), input.difficulty, input.surface);
        let share = self.eligible_share(input.pos, meters * (1. - ice_share));
        self.earn_xp(discipline, land * terrain * share / scale);
    }

    pub(in super::super) fn pitch_xp(&mut self, pitch: &Pitch, position: [f64; 3], meters: f64) {
        let (discipline, rate) = match pitch.technique {
            Technique::SteepIce => (Discipline::Alpinism, 1.),
            Technique::EquippedRock => (Discipline::Climbing, 1.),
            Technique::ViaFerrata => (Discipline::Climbing, 0.75),
            Technique::Rappel => (Discipline::Climbing, 0.25),
        };
        // 3D length already includes the vertical component.
        let share = self.eligible_share(position, meters);
        self.earn_xp(discipline, meters * rate * (1. + pitch.difficulty) * share);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{aventure::start, sortie::sim::SimWeather, Difficulty};
    use serde_json::json;
    use Discipline::*;

    fn flat(x: f64, meters: f64) -> ManualInput {
        ManualInput {
            pos: [x, 0., 1800.],
            moved_m: meters,
            slope: 0.,
            surface: Surface::Normal,
            difficulty: Some(Difficulty::T1),
            boost: false,
        }
    }

    #[test]
    fn actual_steps_follow_simulated_gait_and_ignore_stops_and_water() {
        for (effort, meters, discipline) in [(25, 1., Trek), (90, 3., Trail)] {
            let mut j = Journey::default();
            let mut run = start([0., 0., 1800.], 1_798_675_200., SimWeather::None);
            run.rt.control.set_intensity(effort);
            for i in 1..=100 {
                let step = flat(f64::from(i) * meters, meters);
                assert!(j
                    .step_with_tracking(&mut run, step, true, false)
                    .frame
                    .is_some());
                if i == 17 {
                    j = serde_json::from_value(json!(&j)).unwrap();
                }
            }
            assert_eq!(
                j.discipline_progress(discipline).xp,
                if discipline == Trek { 4 } else { 6 }
            );
            let before = json!(&j.disciplines);
            assert!(j.discipline_fractions.empty());
            let mut step = flat(100. * meters, 0.);
            j.step(&mut run, step);
            step.surface = Surface::Water;
            step.moved_m = 1.;
            step.pos[0] += 1.;
            j.step(&mut run, step);
            assert_eq!(json!(&j.disciplines), before);
            assert!(j.discipline_fractions.empty());
        }
    }

    #[test]
    fn high_snow_counts_as_alpinism_only_in_season() {
        for (unix, snowy) in [(1_798_675_200., true), (1_786_233_600., false)] {
            let mut j = Journey::default();
            let mut run = start([0., 0., 2700.], unix, SimWeather::None);
            run.rt.control.set_intensity(25);
            for i in 1..=40 {
                j.prepare(&mut run, 3, 1);
                let mut step = flat(f64::from(i), 1.);
                step.pos[2] = 2700.;
                j.step_with_tracking(&mut run, step, true, false);
            }
            assert_eq!(
                j.discipline_progress(Alpinism).xp,
                if snowy { 2 } else { 0 }
            );
            assert_eq!(
                j.discipline_fractions.0[Trek.slot()],
                if snowy { 0 } else { 600_000 }
            );
        }
    }

    #[test]
    fn difficulty_surface_and_filtered_ascent_and_descent_stack() {
        let mut j = Journey::default();
        let mut step = flat(1000., 1000.);
        step.surface = Surface::Scree;
        step.difficulty = Some(Difficulty::T5);
        for i in 0..10 {
            step.pos[0] = f64::from(i) * 100.;
            j.ground_xp(&step, GaitKind::Walk, 100., 10., 25., Ice::default());
        }
        assert_eq!(j.discipline_progress(Trek).xp, 120);
        assert_eq!(j.discipline_progress(Trail).xp, 0);
    }

    #[test]
    fn a_mixed_step_splits_the_climb_and_never_recycles_capped_ice() {
        let mut j = Journey::default();
        let mut ice = Ice::default();
        ice.sample(50., 20., Need::Piolet);
        j.ground_xp(&flat(100., 100.), GaitKind::Walk, 100., 20., 0., ice);
        assert_eq!(j.discipline_progress(Trek).xp, 4);
        assert_eq!(j.discipline_progress(Alpinism).xp, 8);
        let mut ice = Ice::default();
        ice.sample(100., 0., Need::Crampons);
        j.ground_xp(&flat(100., 100.), GaitKind::Run, 100., 20., 0., ice);
        assert_eq!(j.discipline_progress(Trail).xp, 0);
        assert_eq!(j.discipline_progress(Alpinism).xp, 8);
    }

    #[test]
    fn pitches_use_spatial_length_technique_and_catalogue_difficulty() {
        let mut j = Journey::default();
        for (technique, difficulty) in [
            (Technique::Rappel, 0.),
            (Technique::EquippedRock, 1.),
            (Technique::ViaFerrata, 0.),
            (Technique::SteepIce, 0.5),
        ] {
            let pitch = Pitch {
                start: [0., 0., 100.],
                end: [0., 0., 80.],
                technique,
                required_rope_m: 30,
                school: false,
                difficulty,
            };
            j.pitch_xp(&pitch, pitch.end, 20.);
        }
        assert_eq!(j.discipline_progress(Climbing).xp, 60);
        assert_eq!(j.discipline_progress(Alpinism).xp, 30);
        assert_eq!(j.discipline_progress(Trek).xp, 0);
    }

    #[test]
    fn shuttling_fades_across_saves_and_vertical_progress_opens_another_cell() {
        let mut j = Journey::default();
        let p = [10., 10., 2500.];
        assert_eq!(j.eligible_share(p, 140.), 1.);
        assert_eq!(j.eligible_share(p, 20.), 0.625);
        let mut j: Journey = serde_json::from_value(json!(&j)).unwrap();
        assert_eq!(j.eligible_share(p, 140.), 0.25);
        assert_eq!(j.eligible_share(p, 10.), 0.);
        for i in 1..=100 {
            assert_eq!(
                j.eligible_share([10., 10., 2500. + f64::from(i) * 50.], 10.),
                1.
            );
        }
        assert_eq!(j.outing.practice_cells.len(), 64);
    }

    #[test]
    fn fractions_are_independent_bounded_and_clear_at_the_cap() {
        let mut j = Journey::default();
        j.earn_xp(Trail, 0.75);
        j.earn_xp(Trek, 0.5);
        let mut saved = json!(&j);
        let mut j: Journey = serde_json::from_value(saved.clone()).unwrap();
        j.earn_xp(Trail, 0.25);
        assert_eq!(j.discipline_progress(Trail).xp, 1);
        assert_eq!(j.discipline_progress(Trek).xp, 0);
        j.credit_discipline(Trek, MAX_XP);
        j.earn_xp(Trek, 0.7);
        assert!(j.discipline_fractions.empty());
        saved["discipline_fractions"][0] = json!(UNIT);
        assert!(serde_json::from_value::<Journey>(saved).is_err());
    }
}

#[test]
fn recorded_and_overnight_gains_share_one_award_and_respect_pauses() {
    use crate::{aventure::start, sortie::sim::SimWeather};
    let mut run = start([0., 0., 1800.], 1_798_675_200., SimWeather::None);
    let mut j = Journey::default();
    assert!(j.record("start", 0.));
    j.earn_xp(Discipline::Trail, 5.);
    assert!(j.record("pause", 1.));
    j.earn_xp(Discipline::Trail, 4.);
    assert!(j.record("finish", 2.));
    assert_eq!(j.recordings()[0]["xp"]["trail"], 5);
    j.begin_rest("sleep", true).unwrap();
    assert!(j.rest_frame(&mut run, 8. * 3600. / crate::aventure::SPEED));
    assert_eq!(j.history()[0]["xp"]["trail"], 9);
    assert_eq!(j.discipline_rows()[0]["xp"], 9);
    assert!(j.outing.xp.empty());
}
