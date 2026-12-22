//! Interactive responses to the nutrition model. No second probability or
//! physiological penalty is applied here.
use super::{Engine, Episode, Kind, Point};
use crate::physio::nutrition::{GutState, Nutrition};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Choice {
    Slow,
    Hold,
    Rest,
    Continue,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub struct Decision {
    pub at: u32,
    pub choice: Choice,
    pub automatic: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Digestion {
    #[serde(flatten)]
    response: super::Response<Choice>,
    pub vomited: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vomit: Option<Point>,
    pub skipped: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub decision: Option<Decision>,
}

impl Engine {
    fn active_digestive_episode(&mut self) -> Option<&mut Episode> {
        self.journal
            .iter_mut()
            .rev()
            .find(|e| e.kind == Kind::Digestion && e.end.is_none())
    }

    /// Keep recovery in the same episode. The lower hold_food threshold
    /// prevents a new prompt on every fluctuation around the nausea threshold.
    /// Return a newly applied automatic action only once.
    pub fn digest(&mut self, now: Point, gut: &Nutrition, fallback: Choice) -> Option<Choice> {
        let acute = matches!(gut.gut_state, GutState::Nausea | GutState::Vomiting);
        let recovering = gut.gut_state == GutState::Recovering || gut.hold_food();
        if !acute && self.active_digestive_episode().is_none() {
            return None;
        }
        self.observe(now, Kind::Digestion, acute || recovering, 0);
        let response = super::Response::new(now, fallback, self.manual_decisions);
        let episode = self.active_digestive_episode()?;
        let detail = episode.digestion.get_or_insert(Digestion {
            response,
            vomited: false,
            vomit: None,
            skipped: 0,
            decision: None,
        });
        if gut.gut_state == GutState::Vomiting {
            detail.vomited = true;
            detail.vomit.get_or_insert(now);
        }
        if detail.decision.is_none() {
            let choice = detail.response.due(now.at)?;
            detail.decision = Some(Decision {
                at: now.at,
                choice,
                automatic: true,
            });
            return Some(choice);
        }
        None
    }

    pub fn answer(&mut self, id: usize, at: u32, choice: Choice) -> Result<(), &'static str> {
        let detail = self
            .active_digestive_episode()
            .filter(|e| e.id == id && e.start.at <= at)
            .and_then(|e| e.digestion.as_mut())
            .filter(|d| d.decision.is_none() && d.response.due(at).is_none())
            .ok_or("Décision expirée ou déjà prise. Actualise le direct.")?;
        detail.decision = Some(Decision {
            at,
            choice,
            automatic: false,
        });
        Ok(())
    }

    pub fn active_choice(&self) -> Option<Choice> {
        self.journal
            .iter()
            .rev()
            .find(|e| e.kind == Kind::Digestion && e.end.is_none())?
            .digestion
            .as_ref()?
            .decision
            .map(|d| d.choice)
    }

    /// A skipped marker advances the plan but does not touch the bag.
    pub fn skip_food(&mut self) -> bool {
        if let Some(detail) = self
            .active_digestive_episode()
            .and_then(|e| e.digestion.as_mut())
            .filter(|d| d.decision.is_some_and(|d| d.choice == Choice::Hold))
        {
            detail.skipped += 1;
            return true;
        }
        false
    }
}
