//! Minor incidents are game rules, not a medical model. Observe the actual
//! distance covered in this step so standing still never creates an injury.
use super::{Engine, Kind, Point};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Default)]
pub struct Exposure {
    pub metres: f64,
    pub slope: f64,
    pub legs: f64,
    pub endurance: Option<u8>,
    pub effort: Option<u8>,
    pub rain: bool,
    pub unlit: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum InjuryChoice {
    Slow,
    Steady,
    Rest,
}

#[derive(Clone, Copy, Debug, serde::Serialize, serde::Deserialize)]
pub struct InjuryPolicy {
    pub fall: InjuryChoice,
    pub blister: InjuryChoice,
}

// The server pins these values when the race is created. Missing settings
// mean a #110 race, including replays started after a worker upgrade.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
pub struct InjuryRules {
    adventure: u8,
    fall: Options,
    blister: Options,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Options {
    slow: Limit,
    steady: Limit,
    rest_seconds: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
struct Limit {
    cap: u8,
    seconds: u32,
}

impl InjuryRules {
    pub fn solo() -> Self {
        Self {
            adventure: 3,
            fall: Options {
                slow: Limit {
                    cap: 42,
                    seconds: 360,
                },
                steady: Limit {
                    cap: 52,
                    seconds: 1080,
                },
                rest_seconds: 50,
            },
            blister: Options {
                slow: Limit {
                    cap: 45,
                    seconds: 240,
                },
                steady: Limit {
                    cap: 51,
                    seconds: 720,
                },
                rest_seconds: 30,
            },
        }
    }
}

const LEGACY: Options = Options {
    slow: Limit {
        cap: 45,
        seconds: 480,
    },
    steady: Limit {
        cap: 60,
        seconds: 1500,
    },
    rest_seconds: 120,
};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Decision {
    at: u32,
    choice: InjuryChoice,
    automatic: bool,
    until: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Injury {
    #[serde(flatten)]
    response: super::Response<InjuryChoice>,
    #[serde(skip_serializing_if = "Option::is_none")]
    options: Option<Options>,
    #[serde(skip_serializing_if = "Option::is_none")]
    decision: Option<Decision>,
}

impl Injury {
    // All durations include simulated time spent stopped. Only a new
    // Rest decision adds time to the runner's stationary clock.
    fn apply(&mut self, at: u32, choice: InjuryChoice, automatic: bool) -> u32 {
        let options = self.options.unwrap_or(LEGACY);
        let duration = match choice {
            InjuryChoice::Rest => options.rest_seconds,
            InjuryChoice::Slow => options.slow.seconds,
            InjuryChoice::Steady => options.steady.seconds,
        };
        self.decision = Some(Decision {
            at,
            choice,
            automatic,
            until: at + duration,
        });
        if choice == InjuryChoice::Rest {
            duration
        } else {
            0
        }
    }
}

/// Independent per-step probabilities before any mode multiplier. Expose
/// the same baseline to Aventure while keeping legacy race replays intact.
pub(crate) fn injury_risks(now: Point, step: Exposure, rules: Option<InjuryRules>) -> (f64, f64) {
    if step.metres <= 0. {
        return (0., 0.);
    }
    let wet = if step.rain { 1.5 } else { 1. };
    let exposure = step.metres * wet * (1. + step.legs.clamp(0., 1.));
    let fall = if step.slope <= -0.08 {
        let visibility = if step.unlit { 2. } else { 1. };
        // Use the effective target after other incident caps. Neutral at
        // 65%, with a continuing increase above 80% on committed descents.
        let effort = match (rules, step.effort) {
            (Some(_), Some(pace)) => 1. + (f64::from(pace.clamp(50, 100)) - 65.) / 60.,
            _ => 1.,
        };
        exposure * visibility * effort / 250_000.
    } else {
        0.
    };
    let blister = if now.m >= 3000 {
        exposure / 350_000.
    } else {
        0.
    };
    (fall, blister)
}

impl Engine {
    fn draw_injury(&self, now: Point, step: Exposure) -> Option<Kind> {
        let rules = self.config.injury_rules;
        let (fall, blister) = injury_risks(now, step, rules);
        let multiplier = rules.map_or(4., |r| f64::from(r.adventure));
        let hit = |kind, risk| risk > 0. && self.check_risk(kind, now.at, risk, multiplier * risk);
        if hit(Kind::Fall, fall) {
            return Some(Kind::Fall);
        }
        if hit(Kind::Blister, blister) {
            return Some(Kind::Blister);
        }
        None
    }

    pub fn injury(&mut self, now: Point, step: Exposure, policy: InjuryPolicy) -> u32 {
        // At most one minor injury per bib, including after recovery.
        if let Some(event) = self.journal.iter_mut().find(|e| e.injury.is_some()) {
            if event.end.is_some() {
                return 0;
            }
            let detail = event.injury.as_mut().unwrap();
            if let Some(decision) = &detail.decision {
                if now.at >= decision.until {
                    event.end = Some(now);
                }
            } else if let Some(choice) = detail.response.due(now.at) {
                return detail.apply(now.at, choice, true);
            }
        } else if let Some(kind) = self.draw_injury(now, step) {
            let (fallback, options) = match kind {
                Kind::Fall => (policy.fall, self.config.injury_rules.map(|r| r.fall)),
                Kind::Blister => (policy.blister, self.config.injury_rules.map(|r| r.blister)),
                _ => unreachable!("only falls and blisters can be drawn"),
            };
            self.observe(now, kind, true, 0);
            self.journal.last_mut().unwrap().injury = Some(Injury {
                response: super::Response::new(now, fallback, self.manual_decisions),
                options,
                decision: None,
            });
        }
        0
    }

    pub fn answer_injury(
        &mut self,
        id: usize,
        at: u32,
        choice: InjuryChoice,
    ) -> Result<u32, &'static str> {
        let detail = self
            .journal
            .iter_mut()
            .find(|e| e.id == id && e.start.at <= at && e.end.is_none())
            .and_then(|e| e.injury.as_mut())
            .filter(|d| d.decision.is_none() && d.response.due(at).is_none())
            .ok_or("Décision de blessure expirée ou déjà prise.")?;
        Ok(detail.apply(at, choice, false))
    }

    pub fn injury_cap(&self) -> Option<u8> {
        self.injury_limit().map(|(cap, _, _)| cap)
    }

    /// Cap, episode and whether the runner is still awaiting a decision.
    pub fn injury_limit(&self) -> Option<(u8, usize, bool)> {
        let event = self
            .journal
            .iter()
            .find(|e| e.injury.is_some() && e.end.is_none())?;
        let injury = event.injury.as_ref()?;
        let options = injury.options.unwrap_or(LEGACY);
        let cap = match injury.decision.as_ref().map(|d| d.choice) {
            Some(InjuryChoice::Rest) => None,
            Some(InjuryChoice::Slow) => Some(options.slow.cap),
            Some(InjuryChoice::Steady) => Some(options.steady.cap),
            None => Some(60),
        }?;
        Some((cap, event.id, injury.decision.is_none()))
    }
}
