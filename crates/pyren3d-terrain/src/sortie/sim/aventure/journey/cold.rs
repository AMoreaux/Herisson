//! Gameplay stages of the existing cold load, never a body temperature.
//! Keep the consequences specific to Aventure. Course shares the exposure
//! model, but has its own pacing and retirement rules.
use super::*;
use crate::{aventure::pack::Pack, physio::resilience::Cause};

const COLD: f64 = 0.20;
const SHIVERS: f64 = 0.40;
const MILD: f64 = 0.65;
const SEVERE: f64 = 0.85;
pub(super) const BLANKET_S: u32 = 15 * 60;

fn load(run: &Sortie) -> f64 {
    run.rt.thermal_loads.reading.cold
}

fn stage(cold: f64) -> (&'static str, &'static str) {
    if cold >= SEVERE {
        (
            "Hypothermie sévère",
            "Marche impossible. Appelle les secours du jeu.",
        )
    } else if cold >= MILD {
        ("Hypothermie légère", "Tu ralentis et le risque de chute augmente. À 85 % de froid, il faudra appeler les secours.")
    } else if cold >= SHIVERS {
        (
            "Frissons",
            "Le froid augmente le coût de chaque pas et ralentit ta progression.",
        )
    } else if cold >= COLD {
        ("Froid", "Le froid te fait dépenser plus d’énergie.")
    } else {
        ("Confort", "Le froid ne gêne pas ta progression.")
    }
}

pub(super) fn fall_factor(run: &Sortie) -> f64 {
    1. + ((load(run) - MILD) / (SEVERE - MILD)).clamp(0., 1.)
}

impl Journey {
    pub fn cold_status(&self, run: &Sortie, sheltered: bool) -> Value {
        let cold = load(run);
        let (label, effect) = stage(cold);
        let remaining = self.events.blanket_until.saturating_sub(run.clock_s);
        let advice = if self.sleeping_outside() {
            "Au bivouac, la protection dépend du couchage et de la météo."
        } else if sheltered && cold == 0. {
            "À l’abri, ta température est à l’équilibre."
        } else if sheltered || self.resting() {
            "À l’abri, tu te réchauffes progressivement."
        } else if remaining > 0 {
            "La couverture te protège. Profite de ce répit pour rejoindre un refuge."
        } else if cold >= COLD {
            "Ajoute une couche, protège-toi du vent ou rejoins un refuge."
        } else {
            ""
        };
        json!({"label":label,"effect":effect,"advice":advice,"blanket":remaining,
               "alert":cold >= COLD,"danger":cold >= MILD})
    }

    pub fn use_blanket(&mut self, run: &mut Sortie, pack: &mut Pack) -> Result<(), &'static str> {
        if self.resting() || self.waiting() || run.phase != Phase::Running {
            return Err("Termine d’abord l’action en cours.");
        }
        if self.events.blanket_until > run.clock_s {
            return Err("La couverture est déjà dépliée.");
        }
        pack.check_hands(
            &json!({"op":"blanket","id":"couverture"}),
            self.handling_rope(),
        )?;
        pack.consume(run, "couverture")?;
        self.events.blanket_until = run.clock_s.saturating_add(BLANKET_S);
        Ok(())
    }

    // Ordinary cold already affects energy and recovery via thermal fatigue.
    // From shivering onwards increase the cost of locomotion continuously.
    pub(in crate::sortie::sim::aventure) fn prepare_cold(run: &mut Sortie) {
        let severity = ((load(run) - SHIVERS) / (SEVERE - SHIVERS)).clamp(0., 1.);
        run.rt.thermal_loads.extra_cost = 0.60 * severity;
    }

    pub(super) fn check_cold(run: &mut Sortie) {
        Self::prepare_cold(run);
        if run.phase == Phase::Running && load(run) >= SEVERE {
            run.rt.resilience.retired = Some(Cause::Hypothermia);
            run.end();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        aventure::{restore, save, start},
        physio::model::{Conditions, Surface},
        sortie::sim::SimWeather,
        weather::{ScenarioId, Source},
    };

    const POS: [f64; 3] = [0., 0., 2800.];

    fn storm() -> SimWeather {
        let id = ScenarioId::CreteVentNeige;
        SimWeather::Fixed {
            values: id.scenario().values,
            source: Source::Scenario(id),
        }
    }

    fn idle() -> ManualInput {
        ManualInput {
            pos: POS,
            moved_m: 0.,
            slope: 0.,
            difficulty: None,
            surface: Surface::Normal,
            boost: false,
        }
    }

    #[test]
    fn cold_slows_walking_progressively_and_impairs_footing() {
        let mut run = start(POS, 1780000000., storm());
        let mut last_speed = f64::INFINITY;
        for (cold, label) in [
            (0.4, "Frissons"),
            (0.65, "Hypothermie légère"),
            (0.84, "Hypothermie légère"),
        ] {
            run.rt.thermal_loads.reading.cold = cold;
            Journey::prepare_cold(&mut run);
            assert_eq!(stage(cold).0, label);
            let speed = run.rt.speed(
                run.rt.effort(false).0,
                Conditions {
                    slope: 0.1,
                    altitude_m: POS[2],
                    m_tech: 1.,
                    moving: true,
                },
            );
            assert!(speed < last_speed && speed > 0.);
            assert_eq!(fall_factor(&run) > 1., cold > MILD);
            last_speed = speed;
        }
    }

    #[test]
    fn stationary_exposure_opens_a_rescue_window_even_during_prediction() {
        for following in [false, true] {
            let mut j = Journey::default();
            let mut run = start(POS, 1780000000., storm());
            let mut seen = Vec::new();
            for _ in 0..5400 {
                j.step_with_tracking(&mut run, idle(), following, false);
                assert!(!j.waiting());
                let label = stage(load(&run)).0;
                if seen.last() != Some(&label) {
                    seen.push(label);
                }
                if run.phase == Phase::Ended {
                    break;
                }
            }
            assert_eq!(
                seen,
                [
                    "Confort",
                    "Froid",
                    "Frissons",
                    "Hypothermie légère",
                    "Hypothermie sévère"
                ]
            );
            assert_eq!(run.rt.resilience.retired, Some(Cause::Hypothermia));
            assert!(j.step(&mut run, idle()).frame.is_none());
            assert_eq!(j.distress(&run)["remaining"], 60.);
            assert!(!j.advance_distress(&run, 30.));
            assert!(j.rescue(&mut run, POS, true));
            assert!(!j.rescue(&mut run, POS, true));
            assert_eq!(j.ui(&run)["last"]["cause"], "hypothermie sévère");
            assert_eq!(j.recovery_cause(), Some("hypothermie sévère"));
            assert!(j.rest_frame(&mut run, 120.));
            assert_eq!(j.recovery_cause(), None);
            assert_eq!(load(&run), 0.);
            assert_eq!(j.distance_m, 0.);
        }
    }

    #[test]
    fn shelter_and_blanket_warm_over_time_and_reloading_does_not_extend_protection() {
        let mut j = Journey::default();
        let mut run = start(POS, 1780000000., storm());
        let mut pack = Pack::default();
        assert!(j.use_blanket(&mut run, &mut pack).is_err());
        j.drops = 1000;
        for id in ["sac-rando-20", "couverture", "couverture"] {
            pack.apply(
                &mut run,
                &mut j.drops,
                Some("refuge:way/220270171"),
                false,
                &json!({"op":"buy","id":id}),
            )
            .unwrap();
        }
        for _ in 0..1000 {
            j.step(&mut run, idle());
        }
        let exposed = load(&run);
        assert!(exposed > SHIVERS);
        for _ in 0..60 {
            j.step_with_tracking(&mut run, idle(), false, true);
        }
        let sheltered = load(&run);
        assert!(sheltered < exposed && sheltered > 0.);
        j.use_blanket(&mut run, &mut pack).unwrap();
        assert_eq!(load(&run), sheltered);
        for _ in 0..100 {
            j.step(&mut run, idle());
        }
        let bytes = serde_json::to_string(&(j, pack, save(&run, &Default::default()))).unwrap();
        let (mut j, mut pack, snapshot): (Journey, Pack, _) = serde_json::from_str(&bytes).unwrap();
        let mut run = restore(snapshot, run.scene_unix_s(), storm()).unwrap();
        pack.attach(&mut run).unwrap();
        assert!(j.valid(&run));
        assert_eq!(j.cold_status(&run, false)["blanket"], BLANKET_S - 100);
        assert!(j.use_blanket(&mut run, &mut pack).is_err());
        assert_eq!(pack.count("couverture"), 1);
        for _ in 100..BLANKET_S {
            j.step(&mut run, idle());
        }
        let warm = load(&run);
        assert!(warm < sheltered);
        assert_eq!(j.cold_status(&run, false)["blanket"], 0);
        j.step(&mut run, idle());
        assert!(load(&run) > warm);
    }
}
