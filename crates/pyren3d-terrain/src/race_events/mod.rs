//! Reproducible race incidents. The simulation owns time, distance and physiology.
//! Rules report conditions once per simulated second, never per client request.

mod cramp;
mod digestion;
mod headlamp;
pub mod history;
mod injury;
pub mod solo;
mod weather;
pub(crate) use cramp::risk as cramp_risk;
pub use cramp::{Cramp, CrampChoice, CrampRules};
pub use digestion::{Choice, Digestion};
pub use headlamp::{Headlamp, LightPlan, LowCharge};
pub(crate) use injury::injury_risks;
pub use injury::{Exposure, Injury, InjuryChoice, InjuryPolicy, InjuryRules};
pub use weather::{WeatherChoice, WeatherDetail, WeatherPolicy};

use crate::vegetation::mix64;
use serde::{Deserialize, Serialize};

/// Absence of a Config disables observation, including for legacy races.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
pub struct Config {
    pub mode: Mode,
    pub seed: u32,
    pub bib: u8,
    #[serde(rename = "injuryRules")]
    pub injury_rules: Option<InjuryRules>,
    #[serde(rename = "crampRules")]
    pub cramp_rules: Option<CrampRules>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Realiste,
    Aventure,
}

/// Numeric values are replay keys. Do not renumber when adding new rules.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[repr(u8)]
pub enum Kind {
    Precipitation = 1,
    Storm = 2,
    Digestion = 3,
    Blister = 4,
    Headlamp = 5,
    Fall = 6,
    Clearing = 7,
    Cramp = 8,
}

impl Config {
    /// Uniform draw in [0, 1). Each rule owns its probability, including any
    /// adventure adjustment. Observed conditions need no random draw.
    fn draw(self, kind: Kind, second: u32) -> f64 {
        let scope = match kind {
            Kind::Storm | Kind::Precipitation | Kind::Clearing => 0,
            Kind::Digestion | Kind::Blister | Kind::Headlamp | Kind::Fall | Kind::Cramp => self.bib,
        };
        let key = (u64::from(self.seed) << 32) | (u64::from(scope) << 8) | kind as u64;
        let bits = mix64(mix64(key) ^ u64::from(second));
        (bits >> 11) as f64 / (1_u64 << 53) as f64
    }
}

/// Seconds from the start and metres along the course.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Point {
    pub at: u32,
    pub m: u32,
}

/// Private to a single bib. One row per episode, even across a long exposure.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Episode {
    pub id: usize,
    pub kind: Kind,
    pub start: Point,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub end: Option<Point>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub truncated: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub digestion: Option<Digestion>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub headlamp: Option<LowCharge>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub weather: Option<WeatherDetail>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub injury: Option<Injury>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cramp: Option<Cramp>,
}

// Solo sessions and existing competition plans retain their recorded timeout.
// New competition plans keep choices open only while the incident is active.
#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
struct Response<T> {
    #[serde(skip_serializing_if = "Option::is_none")]
    deadline: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    fallback: Option<T>,
}

impl<T: Copy> Response<T> {
    fn new(now: Point, fallback: T, manual: bool) -> Self {
        Self {
            deadline: (!manual).then_some(now.at + 120),
            fallback: (!manual).then_some(fallback),
        }
    }

    fn due(self, at: u32) -> Option<T> {
        self.fallback
            .filter(|_| self.deadline.is_some_and(|d| at >= d))
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Engine {
    manual_decisions: bool,
    config: Config,
    journal: Vec<Episode>,
}

impl Engine {
    pub fn new(config: Config) -> Self {
        Self {
            config,
            journal: Vec::new(),
            manual_decisions: false,
        }
    }

    pub fn with_manual_decisions(mut self, manual: bool) -> Self {
        self.manual_decisions = manual;
        self
    }

    /// Check a per-second probability for the current mode. A rule can use
    /// the result to start an incident and track its recovery independently.
    pub fn check_risk(&self, kind: Kind, second: u32, realistic: f64, adventure: f64) -> bool {
        let probability = match self.config.mode {
            Mode::Realiste => realistic,
            Mode::Aventure => adventure,
        };
        self.config.draw(kind, second) < probability
    }

    /// A sustained condition stays open. Cooldown starts at the end of the
    /// previous episode of this kind and never suppresses unrelated incidents.
    pub fn observe(&mut self, now: Point, kind: Kind, present: bool, cooldown_s: u32) {
        if let Some(last) = self.journal.iter_mut().rev().find(|e| e.kind == kind) {
            match last.end {
                None => {
                    if !present {
                        last.end = Some(now);
                    }
                    return;
                }
                Some(end) if now.at.saturating_sub(end.at) < cooldown_s => return,
                Some(_) => {}
            }
        }
        if present {
            self.journal.push(Episode {
                id: self.journal.len() + 1,
                kind,
                start: now,
                end: None,
                truncated: false,
                digestion: None,
                headlamp: None,
                weather: None,
                injury: None,
                cramp: None,
            });
        }
    }

    /// The end of an exposure can also be the runner leaving the course.
    pub fn finish(&mut self, now: Point) {
        for episode in &mut self.journal {
            if episode.end.is_none() {
                episode.end = Some(now);
                episode.truncated = true;
            }
        }
    }

    /// Effective cap, episode id and whether a response is still pending.
    pub fn pace_limit(&self) -> Option<(u8, usize, bool)> {
        // Ties go to the oldest active episode. A second only counts once.
        let gut = self
            .active_id(Kind::Digestion)
            .filter(|_| self.active_choice() == Some(Choice::Slow))
            .map(|id| (55, id, false));
        gut.into_iter()
            .chain(self.weather_limit().map(|(cap, id)| (cap, id, false)))
            .chain(self.injury_limit())
            .chain(self.cramp_limit())
            .min()
    }

    pub fn active_id(&self, kind: Kind) -> Option<usize> {
        self.journal
            .iter()
            .rev()
            .find(|e| e.kind == kind && e.end.is_none())
            .map(|e| e.id)
    }

    pub fn journal(&self) -> &[Episode] {
        &self.journal
    }
}

#[cfg(test)]
mod tests;
