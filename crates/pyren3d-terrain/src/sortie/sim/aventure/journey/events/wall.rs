use super::*;
use crate::aventure::{climbing::Pitch, pack::Technique};
use crate::physio::performance::ClimbingWork;

pub(super) struct WallResponse {
    pub(super) rest: &'static str,
    pub(super) stop: u32,
    moving: &'static str,
    pub(super) duration: u32,
    pub(super) speed: f64,
    gradual: bool,
    load: ClimbingWork,
}

impl WallResponse {
    pub(super) fn label(&self) -> String {
        let pace = if self.gradual {
            format!("{:.0} → 100 %", self.speed * 100.)
        } else {
            format!("{:.0} %", self.speed * 100.)
        };
        format!("{} · allure {}", self.moving, pace)
    }
}

impl Incident {
    pub(super) fn wall_response(self) -> Option<WallResponse> {
        Some(match self {
            Self::Pump => WallResponse {
                rest: "Relâcher les avant-bras",
                stop: 65,
                moving: "Charger les jambes pour soulager les bras",
                duration: 150,
                speed: 0.55,
                gradual: false,
                load: ClimbingWork {
                    arms: 0.65,
                    legs: 1.18,
                    mental: 1.,
                },
            },
            Self::Loose => WallResponse {
                rest: "Chercher une autre prise",
                stop: 35,
                moving: "Contourner la prise en sollicitant les bras",
                duration: 90,
                speed: 0.60,
                gradual: false,
                load: ClimbingWork {
                    arms: 1.15,
                    legs: 1.,
                    mental: 1.,
                },
            },
            Self::Slip => WallResponse {
                rest: "Retrouver ses appuis",
                stop: 45,
                moving: "Tester chaque appui en chargeant les jambes",
                duration: 120,
                speed: 0.45,
                gradual: false,
                load: ClimbingWork {
                    arms: 1.,
                    legs: 1.15,
                    mental: 1.,
                },
            },
            Self::Stones => WallResponse {
                rest: "Attendre la fin des chutes",
                stop: 60,
                moving: "Avancer avec vigilance, effort mental accru",
                duration: 100,
                speed: 0.40,
                gradual: false,
                load: ClimbingWork {
                    arms: 1.,
                    legs: 1.,
                    mental: 1.20,
                },
            },
            Self::Snag => WallResponse {
                rest: "Dégager la corde",
                stop: 50,
                moving: "Libérer la corde en avançant, bras plus sollicités",
                duration: 150,
                speed: 0.50,
                gradual: false,
                load: ClimbingWork {
                    arms: 1.20,
                    legs: 1.,
                    mental: 1.,
                },
            },
            Self::Wet => WallResponse {
                rest: "Examiner le passage",
                stop: 45,
                moving: "Adapter les prises, bras sollicités au départ",
                duration: 180,
                speed: 0.35,
                gradual: true,
                load: ClimbingWork {
                    arms: 1.18,
                    legs: 1.,
                    mental: 1.,
                },
            },
            Self::Vertigo => WallResponse {
                rest: "S’arrêter pour souffler",
                stop: 55,
                moving: "Repartir par étapes, tension mentale au départ",
                duration: 160,
                speed: 0.30,
                gradual: true,
                load: ClimbingWork {
                    arms: 1.,
                    legs: 1.,
                    mental: 1.35,
                },
            },
            Self::Caught => WallResponse {
                rest: "Se stabiliser avec la cordée",
                stop: 20,
                moving: "Reprendre avec la cordée, appuis allégés",
                duration: 60,
                speed: 0.70,
                gradual: true,
                load: ClimbingWork {
                    arms: 1.,
                    legs: 0.90,
                    mental: 1.,
                },
            },
            _ => return None,
        })
    }
}

pub(super) struct Motion {
    pub(super) speed: f64,
    load: ClimbingWork,
}

impl Effect {
    pub(super) fn wall_motion(&self, at: u32) -> Option<Motion> {
        let duration = self.wall_duration.filter(|&d| d > 0 && at < self.until)?;
        let plan = self.kind.wall_response()?;
        let fraction = if plan.gradual {
            (f64::from(self.until - at) / f64::from(duration)).min(1.)
        } else {
            1.
        };
        let blend = |initial| 1. + (initial - 1.) * fraction;
        Some(Motion {
            speed: blend(self.cap),
            load: ClimbingWork {
                arms: blend(plan.load.arms),
                legs: blend(plan.load.legs),
                mental: blend(plan.load.mental),
            },
        })
    }
}

impl Journey {
    pub(in crate::sortie::sim::aventure) fn wall_work(&self, at: u32, work: &mut ClimbingWork) {
        if let Some(m) = self.events.effect.as_ref().and_then(|e| e.wall_motion(at)) {
            work.arms *= m.load.arms;
            work.legs *= m.load.legs;
            work.mental *= m.load.mental;
        }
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
    let protected = match pitch.technique {
        Technique::EquippedRock => env.belayed,
        Technique::Rappel => false,
        _ => true,
    };
    let slip = if env.party >= 2 && protected {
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
            .map_or(1., |e| e.wall_motion(at).map_or(e.cap, |m| m.speed))
    }

    pub(in crate::sortie::sim::aventure::journey) fn wall_incident(
        &mut self,
        run: &Sortie,
        env: Environment,
        pitch: &Pitch,
        confidence: usize,
        mastery: f64,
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
            let avoidable = matches!(kind, Incident::Slip | Incident::Snag | Incident::Loose);
            threshold += if avoidable {
                chance * (1. - 0.25 * mastery)
            } else {
                chance
            };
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
            school: false,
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
                        events.wall_incident(run, env, &pitch, 0, 0.);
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
            school: false,
            required_rope_m: 40,
            technique: Technique::EquippedRock,
        };
        let env = Environment::default();
        let dry = risks(&p, env, 0., 0., 0);
        let mut wet = env;
        wet.rain = true;
        wet.party = 2;
        assert_eq!(risks(&p, wet, 0., 0., 0)[2].0, Incident::Slip);
        wet.belayed = true;
        let team = risks(&p, wet, 0.8, 0., 4);
        assert_eq!(dry[2].0, Incident::Slip);
        assert_eq!(team[2].0, Incident::Caught);
        assert!(team[0].1 > dry[0].1 && team[5].1 > dry[5].1 && team[6].1 < dry[6].1);
        p.technique = Technique::SteepIce;
        let ice = risks(&p, wet, 0., 0., 0);
        assert_eq!(ice[4].1 + ice[5].1 + ice[1].1, 0.);
    }
    #[test]
    fn wall_choices_are_rebuilt_from_rules_and_expire_on_the_simulation_clock() {
        use Incident::*;
        for kind in [Pump, Loose, Slip, Stones, Snag, Wet, Vertigo, Caught] {
            let mut run = crate::aventure::start(
                [0., 0., 1700.],
                1780000000.,
                crate::sortie::sim::SimWeather::None,
            );
            let mut pack = Pack::default();
            let mut server = Journey::new_adventure();
            server.events.open(kind, run.clock_s);
            server.bind_incident("trip", &pack);
            let mut question = server.incident();
            let expected = question.clone();
            question["choices"][1]["cap"] = json!(9.);
            question["choices"][1]["duration"] = json!(0);
            let mut local = Journey::new_adventure();
            local.follow_incident(&run, &question).unwrap();
            assert_eq!(local.incident(), expected);
            let choices = expected["choices"].as_array().unwrap();
            assert_eq!(choices.len(), 2);
            for (index, choice) in choices.iter().enumerate() {
                let mut j = local.clone();
                let action = choice["id"].as_str().unwrap();
                j.decide(&mut run, &mut pack, action).unwrap();
                let time = choice["duration"].as_u64().unwrap() as u32;
                assert_eq!(j.events.cooldown, time + 600);
                assert_eq!(j.events.log[0].choice, choice["label"]);
                assert_eq!(j.events.wall_speed(time), 1.);
                assert_eq!(j.events.cap(time), None);
                if index == 0 {
                    assert_eq!(j.events.cap(time - 1), Some(0.));
                    assert_eq!(j.events.wall_speed(time - 1), 0.);
                    continue;
                }
                assert_eq!(j.events.cap(0), None);
                let initial = choice["cap"].as_f64().unwrap();
                let halfway = j.events.wall_speed(time / 2);
                assert!((j.events.wall_speed(0) - initial).abs() < 1e-12);
                let target = if matches!(kind, Wet | Vertigo | Caught) {
                    (1. + initial) / 2.
                } else {
                    initial
                };
                assert!((halfway - target).abs() < 1e-12);
                let mut work = ClimbingWork {
                    arms: 1.,
                    legs: 1.,
                    mental: 1.,
                };
                j.wall_work(time, &mut work);
                assert_eq!((work.arms, work.legs, work.mental), (1., 1., 1.));
            }
        }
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
