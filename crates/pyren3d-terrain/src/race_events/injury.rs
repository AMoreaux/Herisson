//! Minor incidents are game rules, not a medical model. Observe the actual
//! distance covered in this step so standing still never creates an injury.
use super::{Engine, Kind, Point};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Default)]
pub struct Exposure {
    pub metres: f64,
    pub slope: f64,
    pub legs: f64,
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

#[derive(Debug, Serialize)]
pub struct Decision {
    at: u32,
    choice: InjuryChoice,
    automatic: bool,
    until: u32,
}

#[derive(Debug, Serialize)]
pub struct Injury {
    deadline: u32,
    fallback: InjuryChoice,
    #[serde(skip_serializing_if = "Option::is_none")]
    decision: Option<Decision>,
}

impl Injury {
    // All durations include simulated time spent stopped. Only a new
    // Rest decision adds time to the runner's stationary clock.
    fn apply(&mut self, at: u32, choice: InjuryChoice, automatic: bool) -> u32 {
        let duration = match choice {
            InjuryChoice::Rest => 120,
            InjuryChoice::Slow => 480,
            InjuryChoice::Steady => 1500,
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

impl Engine {
    fn draw_injury(&self, now: Point, step: Exposure) -> Option<Kind> {
        if step.metres <= 0. {
            return None;
        }
        let wet = if step.rain { 1.5 } else { 1. };
        let exposure = step.metres * wet * (1. + step.legs.clamp(0., 1.));
        let hit = |kind, risk| self.check_risk(kind, now.at, risk, 4. * risk);
        if step.slope <= -0.08 {
            let visibility = if step.unlit { 2. } else { 1. };
            if hit(Kind::Fall, exposure * visibility / 250_000.) {
                return Some(Kind::Fall);
            }
        }
        if now.m >= 3000 && hit(Kind::Blister, exposure / 350_000.) {
            return Some(Kind::Blister);
        }
        None
    }

    pub fn injury(&mut self, now: Point, step: Exposure, fallback: InjuryChoice) -> u32 {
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
            } else if now.at >= detail.deadline {
                return detail.apply(now.at, detail.fallback, true);
            }
        } else if let Some(kind) = self.draw_injury(now, step) {
            self.observe(now, kind, true, 0);
            self.journal.last_mut().unwrap().injury = Some(Injury {
                deadline: now.at + 120,
                fallback,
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
            .filter(|d| d.decision.is_none() && at < d.deadline)
            .ok_or("Décision de blessure expirée ou déjà prise.")?;
        Ok(detail.apply(at, choice, false))
    }

    pub fn injury_cap(&self) -> Option<u8> {
        let injury = self
            .journal
            .iter()
            .find(|e| e.injury.is_some() && e.end.is_none())?
            .injury
            .as_ref()?;
        match injury.decision.as_ref().map(|d| d.choice) {
            Some(InjuryChoice::Rest) => None,
            Some(InjuryChoice::Slow) => Some(45),
            Some(InjuryChoice::Steady) | None => Some(60),
        }
    }
}
