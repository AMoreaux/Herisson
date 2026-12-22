use super::*;
use crate::aventure::{climbing::Pitch, pack::Technique};

impl Incident {
    pub(super) fn wall_response(self) -> Option<(&'static str, u32)> {
        Some(match self {
            Self::Pump => ("Relâcher les avant-bras", 65),
            Self::Loose => ("Chercher une autre prise", 35),
            Self::Slip => ("Retrouver ses appuis", 45),
            Self::Stones => ("Attendre la fin des chutes", 60),
            Self::Snag => ("Dégager la corde", 50),
            Self::Wet => ("Examiner le passage", 45),
            Self::Vertigo => ("S’arrêter pour souffler", 55),
            Self::Caught => ("Se stabiliser avec la cordée", 20),
            _ => return None,
        })
    }
}

// One exposure every ten simulated seconds. Weights are probabilities per
// exposure, not per render, and compete for a single deterministic draw.
fn risks(
    pitch: &Pitch,
    env: Environment,
    arms: f64,
    mental: f64,
    confidence: usize,
) -> [(Incident, f64); 7] {
    let rock = matches!(
        pitch.technique,
        Technique::EquippedRock | Technique::ViaFerrata
    );
    let ice = matches!(pitch.technique, Technique::SteepIce);
    let rope = matches!(pitch.technique, Technique::EquippedRock | Technique::Rappel);
    let difficulty = 0.5 + pitch.difficulty;
    let slip = if env.party >= 2 {
        Incident::Caught
    } else {
        Incident::Slip
    };
    [
        (Incident::Pump, 0.006 * (arms - 0.18).max(0.)),
        (
            Incident::Loose,
            if rock { 0.00055 * difficulty } else { 0. },
        ),
        (
            slip,
            difficulty
                * (0.00045 + 0.001 * f64::from(ice || env.rain) + 0.0008 * (1. - env.visibility)),
        ),
        (
            Incident::Stones,
            if ice { 0. } else { 0.00025 * difficulty },
        ),
        (Incident::Snag, if rope { 0.00065 } else { 0. }),
        (Incident::Wet, if rock && env.rain { 0.0018 } else { 0. }),
        (
            Incident::Vertigo,
            (0.00035 + mental * 0.002) * difficulty * (1. - 0.18 * confidence as f64),
        ),
    ]
}

impl Events {
    pub(in crate::sortie::sim::aventure::journey) fn wall_rescue(&mut self) {
        if let Some(q) = self
            .pending
            .as_ref()
            .filter(|q| q.kind.wall_response().is_some())
        {
            let (title, reason) = q.kind.detail();
            self.log.push(Record {
                at: q.at,
                title: title.into(),
                reason: reason.into(),
                choice: "Secours en paroi".into(),
                duration: 0,
                cap: 0.,
                item: None,
            });
            self.pending = None;
        }
    }

    pub(in crate::sortie::sim::aventure::journey) fn wall_speed(&self, at: u32) -> f64 {
        self.effect
            .as_ref()
            .filter(|e| e.until > at && e.kind.wall_response().is_some())
            .map_or(1., |e| e.cap)
    }

    pub(in crate::sortie::sim::aventure::journey) fn wall_incident(
        &mut self,
        run: &Sortie,
        env: Environment,
        pitch: &Pitch,
        confidence: usize,
    ) {
        let at = run.clock_s;
        if !at.is_multiple_of(10)
            || self.pending.is_some()
            || at < self.cooldown
            || run.phase != Phase::Running
        {
            return;
        }
        let fatigue = run.rt.visible_fatigue();
        let seed = *self
            .seed
            .get_or_insert((run.setup.start_unix_s * 1000.) as u64 as u32);
        let engine = Engine::new(Config {
            mode: Mode::Realiste,
            seed: seed ^ 0x57414c4c,
            bib: 0,
            injury_rules: None,
            cramp_rules: None,
        });
        let mut threshold = 0.;
        for (kind, chance) in risks(pitch, env, fatigue.arms, fatigue.mental, confidence) {
            threshold += chance;
            if engine.check_risk(Kind::Fall, at, threshold, threshold) {
                self.open(kind, at);
                break;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn wall_exposure_benchmark() {
        let mut run = crate::aventure::start(
            [0., 0., 1700.],
            1780000000.,
            crate::sortie::sim::SimWeather::None,
        );
        let pitch = Pitch {
            start: [0., 0., 1700.],
            end: [10., 0., 1710.],
            difficulty: 0.6,
            required_rope_m: 40,
            technique: Technique::EquippedRock,
        };
        let count = |run: &mut Sortie, rain| {
            let mut env = Journey::new_adventure().environment;
            env.rain = rain;
            env.visibility = 1.;
            (0..1000)
                .filter(|seed| {
                    let mut events = Events {
                        seed: Some(*seed),
                        ..Default::default()
                    };
                    for tick in 1..=60 {
                        run.clock_s = tick * 10;
                        events.wall_incident(run, env, &pitch, 0);
                        if events.pending.is_some() {
                            return true;
                        }
                    }
                    false
                })
                .count()
        };
        let dry = count(&mut run, false);
        let rain = count(&mut run, true);
        eprintln!("10 min / 1000 seeds: dry={dry}, rain={rain}");
        assert!((75..200).contains(&dry) && (180..350).contains(&rain) && rain > dry);
    }

    #[test]
    fn contextual_exposure_and_confirmed_belay() {
        let mut p = Pitch {
            start: [0., 0., 1.],
            end: [2., 1., 3.],
            difficulty: 0.6,
            required_rope_m: 40,
            technique: Technique::EquippedRock,
        };
        let env = Environment::default();
        let dry = risks(&p, env, 0., 0., 0);
        let mut wet = env;
        wet.rain = true;
        wet.party = 2;
        let team = risks(&p, wet, 0.8, 0., 4);
        assert_eq!(dry[2].0, Incident::Slip);
        assert_eq!(team[2].0, Incident::Caught);
        assert!(team[0].1 > dry[0].1 && team[5].1 > dry[5].1 && team[6].1 < dry[6].1);
        p.technique = Technique::SteepIce;
        let ice = risks(&p, wet, 0., 0., 0);
        assert_eq!(ice[4].1 + ice[5].1 + ice[1].1, 0.);
    }
    #[test]
    fn verified_wall_decision_has_one_effect_and_expires() {
        let mut run = crate::aventure::start(
            [0., 0., 1700.],
            1780000000.,
            crate::sortie::sim::SimWeather::None,
        );
        let mut pack = Pack::default();
        let mut j = Journey::new_adventure();
        j.events.open(Incident::Snag, 0);
        j.bind_incident("climb", &pack);
        let q = j.incident();
        let mut rescued: Journey =
            serde_json::from_value(serde_json::to_value(&j).unwrap()).unwrap();
        assert_eq!(rescued.incident(), q);
        assert!(rescued.rescue(&mut run.clone(), [0., 0., 1700.], false));
        assert!(!rescued.waiting());
        assert_eq!(
            rescued.history()[0]["incidents"][0]["choice"],
            "Secours en paroi"
        );
        let mut local = Journey::new_adventure();
        local.follow_incident(&run, &q).unwrap();
        let choice = q["choices"][1]["id"].as_str().unwrap();
        local.decide(&mut run, &mut pack, choice).unwrap();
        assert_eq!(local.events.wall_speed(1), 0.5);
        assert_eq!(local.events.cap(1), None);
        assert_eq!(local.events.wall_speed(150), 1.);
        assert!(local.decide(&mut run, &mut pack, choice).is_err());
    }
}
