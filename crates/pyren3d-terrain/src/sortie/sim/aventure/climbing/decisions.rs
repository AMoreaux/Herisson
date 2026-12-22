//! Decisions are derived from the committed position, never from client
//! coordinates. The host resolves the pitch and checks access before use.
use super::{distance, Block, ManualInput, Pack, Pitch, Sortie, Surface, Technique};
use crate::aventure::Journey;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Choice {
    Climb,
    Downclimb,
    Rest,
    Leave,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Decision {
    pub clock: u32,
    pub above_lower_m: f64,
    pub to_upper_m: f64,
    pub choices: Vec<Choice>,
}

#[derive(Debug)]
pub enum Outcome {
    Moved { remaining_m: f64 },
    Rested,
    Left,
}

impl Pitch {
    // The lower anchor is the reference even when approaching from above.
    fn oriented(&self, up: bool) -> Result<Self, Block> {
        if self.start[2] == self.end[2] || matches!(self.technique, Technique::Rappel) {
            return Err(Block::InvalidPitch);
        }
        Ok(if (self.end[2] > self.start[2]) == up {
            *self
        } else {
            Self {
                start: self.end,
                end: self.start,
                ..*self
            }
        })
    }

    /// Only anchors allow leaving the pitch or recovering at rest.
    pub fn decision(
        &self,
        run: &Sortie,
        pack: &Pack,
        journey: &Journey,
    ) -> Result<Decision, Block> {
        let up = self.oriented(true)?;
        let down = self.oriented(false)?;
        let (here, to_upper_m) = match up.ready(run, pack, journey) {
            Err(Block::Finished) => (down.ready(run, pack, journey)?.0, 0.),
            result => result?,
        };
        let above_lower_m = distance(here, up.start);
        let mut choices = Vec::new();
        if to_upper_m > 0. {
            choices.push(Choice::Climb);
        }
        if above_lower_m > 0. {
            choices.push(Choice::Downclimb);
        }
        if above_lower_m == 0. || to_upper_m == 0. {
            choices.extend([Choice::Rest, Choice::Leave]);
        }
        Ok(Decision {
            clock: run.clock_s,
            above_lower_m,
            to_upper_m,
            choices,
        })
    }

    /// Commit at most one second. Recheck the position, kit and incident
    /// status on every tick, including when a movement reverses mid-pitch.
    pub fn choose(
        &self,
        run: &mut Sortie,
        pack: &mut Pack,
        journey: &mut Journey,
        following: bool,
        clock: u32,
        choice: Choice,
    ) -> Result<Outcome, Block> {
        if clock != run.clock_s {
            return Err(Block::Unavailable);
        }
        match choice {
            Choice::Climb | Choice::Downclimb => {
                let pitch = self.oriented(choice == Choice::Climb)?;
                pitch
                    .advance(run, pack, journey, following)
                    .map(|s| Outcome::Moved {
                        remaining_m: s.remaining_3d_m,
                    })
            }
            Choice::Rest | Choice::Leave => {
                let decision = self.decision(run, pack, journey)?;
                if !decision.choices.contains(&choice) {
                    return Err(Block::OffPitch);
                }
                if choice == Choice::Leave {
                    return Ok(Outcome::Left);
                }
                let up = self.oriented(true)?;
                let pos = if decision.above_lower_m == 0. {
                    up.start
                } else {
                    up.end
                };
                let step = journey.step_at_site(
                    run,
                    ManualInput {
                        pos,
                        moved_m: 0.,
                        slope: 0.,
                        difficulty: None,
                        surface: Surface::Normal,
                        boost: false,
                    },
                    following,
                    None,
                );
                if step.frame.is_none() {
                    return Err(Block::Unavailable);
                }
                pack.tick(run);
                Ok(Outcome::Rested)
            }
        }
    }
}
