//! Private, bounded summaries of committed wall ticks. The route cursor remains
//! the only authority for movement. No samples or positions in the journal.
use super::{Deserialize, Journey, RockAction, Serialize, Value};
use crate::aventure::climbing::Progress;
use std::collections::VecDeque;

const LIMIT: usize = 20;

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub(super) struct Log {
    current: Option<Passage>,
    history: VecDeque<Passage>,
    revision: u32,
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
enum Outcome {
    #[default]
    Active,
    Ascent,
    Descent,
    Returned,
    Interrupted,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Passage {
    route: String,
    at: f64,
    partial: bool,
    outcome: Outcome,
    seconds: u32,
    relay_s: u32,
    stopped_s: u32,
    relays: u32,
    climb_m: f64,
    downclimb_m: f64,
    rappel_m: f64,
}

impl Log {
    pub(super) fn empty(&self) -> bool {
        self.current.is_none() && self.history.is_empty()
    }

    pub(super) fn valid(&self, on_wall: bool) -> bool {
        self.history.len() <= LIMIT
            && self
                .current
                .as_ref()
                .is_none_or(|p| on_wall && p.outcome == Outcome::Active)
            && self.history.iter().all(|p| p.outcome != Outcome::Active)
            && self.history.iter().chain(&self.current).all(|p| {
                p.seconds > 0
                    && p.relay_s <= p.seconds
                    && p.stopped_s <= p.seconds - p.relay_s
                    && p.relays <= p.seconds
                    && p.route.len() <= 96
                    && p.at.is_finite()
                    && [p.climb_m, p.downclimb_m, p.rappel_m]
                        .into_iter()
                        .all(|m| m.is_finite() && m >= 0.)
            })
    }

    pub(super) fn exit(&mut self, from_top: bool, to_top: bool) {
        self.close(if from_top == to_top {
            Outcome::Returned
        } else if to_top {
            Outcome::Ascent
        } else {
            Outcome::Descent
        });
    }

    pub(super) fn interrupt(&mut self) {
        self.close(Outcome::Interrupted);
    }

    fn close(&mut self, outcome: Outcome) {
        let Some(mut p) = self.current.take() else {
            return;
        };
        p.outcome = outcome;
        if self.history.len() == LIMIT {
            self.history.pop_back();
        }
        self.history.push_front(p);
        self.revision = self.revision.wrapping_add(1);
    }
}

impl Journey {
    pub fn climb_history(&self) -> Value {
        serde_json::json!(self.climb_log.history)
    }
    pub fn climb_revision(&self) -> u32 {
        self.climb_log.revision
    }

    // Called after the simulation accepts the tick, before replacing the
    // cursor. A pre-journal save can already be on the wall at this point.
    pub(super) fn log_climb(
        &mut self,
        name: &str,
        at: f64,
        action: RockAction,
        step: &Progress,
        relay: bool,
    ) {
        let partial = self.on_climb();
        let p = self.climb_log.current.get_or_insert_with(|| Passage {
            route: name.to_owned(),
            at,
            partial,
            ..Default::default()
        });
        p.seconds = p.seconds.saturating_add(1);
        if relay {
            p.relays = p.relays.saturating_add(1);
        }
        match action {
            RockAction::Rest => p.relay_s = p.relay_s.saturating_add(1),
            _ if step.travelled_3d_m == 0. => p.stopped_s = p.stopped_s.saturating_add(1),
            RockAction::Climb => p.climb_m += step.travelled_3d_m,
            RockAction::Downclimb => p.downclimb_m += step.travelled_3d_m,
            RockAction::Rappel => p.rappel_m += step.travelled_3d_m,
        }
    }
}

#[test]
fn keep_only_recent_completed_passages() {
    let mut log = Log::default();
    for i in 0..LIMIT + 3 {
        log.current = Some(Passage {
            seconds: 1,
            at: i as f64,
            ..Default::default()
        });
        log.exit(false, true);
    }
    assert!(log.valid(false));
    assert_eq!(log.history.len(), LIMIT);
    assert_eq!(log.history.front().unwrap().at, (LIMIT + 2) as f64);
    assert_eq!(log.history.back().unwrap().at, 3.);
    log.interrupt();
    assert_eq!(log.revision, (LIMIT + 3) as u32);
}
