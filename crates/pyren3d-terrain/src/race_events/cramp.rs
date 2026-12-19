//! Gameplay calibration, independent of falls and blisters. Only the live
//! runner draws a cramp. A forecast may finish an episode already observed.
use super::{Engine, Exposure, Kind, Point};
use crate::physio::aptitudes::Aptitudes;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum CrampChoice {
    Slow,
    Walk,
    Rest,
    Continue,
}

/// New rooms save the calibration. Missing rules retain the original replay.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CrampRules {
    pending_cap: u8,
    recovery_seconds: u32,
    slow_seconds: u32,
    rest_seconds: u32,
    continue_cap: u8,
    continue_seconds: u32,
}

impl CrampRules {
    pub const SOLO: Self = Self {
        pending_cap: 40,
        recovery_seconds: 300,
        slow_seconds: 150,
        rest_seconds: 45,
        continue_cap: 50,
        continue_seconds: 300,
    };
}

impl CrampChoice {
    // Slider positions up to 20 engage the simulator's walking gait.
    fn effect(self, rules: Option<CrampRules>) -> (Option<u8>, u32) {
        match self {
            Self::Slow => (Some(45), rules.map_or(240, |r| r.slow_seconds)),
            Self::Walk => (Some(20), 90),
            Self::Rest => (None, rules.map_or(60, |r| r.rest_seconds)),
            Self::Continue => rules.map_or((Some(65), 360), |r| {
                (Some(r.continue_cap), r.continue_seconds)
            }),
        }
    }

    fn recurrence(self) -> f64 {
        match self {
            Self::Rest => 0.5,
            Self::Walk => 1.,
            Self::Slow => 2.,
            Self::Continue => 8.,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Decision {
    at: u32,
    m: u32,
    choice: CrampChoice,
    automatic: bool,
    until: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Cramp {
    #[serde(flatten)]
    response: super::Response<CrampChoice>,
    #[serde(skip_serializing_if = "Option::is_none")]
    rules: Option<CrampRules>,
    relapse: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    decision: Option<Decision>,
}

impl Cramp {
    fn apply(&mut self, now: Point, choice: CrampChoice, automatic: bool) -> u32 {
        let (_, seconds) = choice.effect(self.rules);
        self.decision = Some(Decision {
            at: now.at,
            m: now.m,
            choice,
            automatic,
            until: now.at + seconds,
        });
        if choice == CrampChoice::Rest {
            seconds
        } else {
            0
        }
    }
}

pub(crate) fn risk(step: Exposure) -> f64 {
    let fatigue = 0.25 + 2.5 * step.legs.clamp(0., 1.);
    let grade = 1. + step.slope.abs().min(0.30) * 2.;
    let effort = f64::from(step.effort.unwrap_or(65).clamp(30, 95)) / 65.;
    let preparation = 1. - 0.25 * Aptitudes::bias(step.endurance.unwrap_or(50));
    step.metres * fatigue * grade * effort * effort * preparation / 140_000.
}

impl Engine {
    /// Returns an episode and a pause to queue exactly once on timeout.
    pub fn cramp(
        &mut self,
        now: Point,
        step: Exposure,
        policy: Option<CrampChoice>,
    ) -> Option<(usize, u32)> {
        let mut recurrence = None;
        if let Some(event) = self
            .journal
            .iter_mut()
            .rev()
            .find(|e| e.kind == Kind::Cramp)
        {
            let detail = event.cramp.as_mut()?;
            if let Some(end) = event.end {
                if detail.relapse || now.at < end.at + 600 {
                    return None;
                }
                // Letting the episode subside is as risky as continuing.
                recurrence = Some(
                    detail
                        .decision
                        .as_ref()
                        .map_or(CrampChoice::Continue, |d| d.choice)
                        .recurrence(),
                );
            } else {
                if let Some(decision) = &detail.decision {
                    if now.at >= decision.until {
                        event.end = Some(now);
                    }
                } else if let Some(choice) = detail.response.due(now.at) {
                    let pause = detail.apply(now, choice, true);
                    return (pause > 0).then_some((event.id, pause));
                } else if detail
                    .rules
                    .is_some_and(|r| now.at >= event.start.at + r.recovery_seconds)
                {
                    // Manual plans have no fallback. Close without recording a decision.
                    event.end = Some(now);
                }
                return None;
            }
        }
        let fallback = policy?;
        if now.m < 3000 || now.at < 1200 || step.metres <= 0. {
            return None;
        }
        let probability = risk(step) * recurrence.unwrap_or(1.);
        if self.check_risk(Kind::Cramp, now.at, probability, 3. * probability) {
            self.observe(now, Kind::Cramp, true, 600);
            self.journal.last_mut().unwrap().cramp = Some(Cramp {
                response: super::Response::new(now, fallback, self.manual_decisions),
                rules: self.config.cramp_rules,
                relapse: recurrence.is_some(),
                decision: None,
            });
        }
        None
    }

    pub fn answer_cramp(
        &mut self,
        id: usize,
        now: Point,
        choice: CrampChoice,
    ) -> Result<u32, &'static str> {
        let detail = self
            .journal
            .iter_mut()
            .find(|e| e.id == id && e.start.at <= now.at && e.end.is_none())
            .and_then(|e| e.cramp.as_mut())
            .filter(|d| d.decision.is_none() && d.response.due(now.at).is_none())
            .ok_or("Décision de crampe expirée ou déjà prise.")?;
        Ok(detail.apply(now, choice, false))
    }

    pub(super) fn cramp_limit(&self) -> Option<(u8, usize, bool)> {
        let id = self.active_id(Kind::Cramp)?;
        let detail = self.journal[id - 1].cramp.as_ref()?;
        match &detail.decision {
            None => Some((detail.rules.map_or(55, |r| r.pending_cap), id, true)),
            Some(d) => Some((d.choice.effect(detail.rules).0?, id, false)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn risk_depends_on_actual_effort_legs_slope_and_endurance() {
        let base = Exposure {
            metres: 2.,
            ..Default::default()
        };
        for step in [
            Exposure { legs: 0.5, ..base },
            Exposure {
                slope: -0.15,
                ..base
            },
            Exposure {
                slope: 0.15,
                ..base
            },
            Exposure {
                effort: Some(85),
                ..base
            },
            Exposure {
                endurance: Some(25),
                ..base
            },
        ] {
            assert!(risk(step) > risk(base));
        }
        assert!(
            risk(Exposure {
                effort: Some(45),
                ..base
            }) < risk(base)
        );
        assert!(CrampChoice::Continue.recurrence() > CrampChoice::Slow.recurrence());
    }
}
