//! Private, replayable observations. Only count seconds actually simulated.
use super::Point;
use crate::sortie::sim::Sortie;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;

fn race_point(run: &Sortie) -> Point {
    Point {
        at: run.clock_s,
        m: run.samples.last().map_or(0, |p| p.d as u32),
    }
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Impact {
    stopped_s: u32,
    pub(crate) capped_s: u32,
    pub(crate) unlit_s: u32,
    episodes: BTreeMap<usize, Effect>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Effect {
    stopped_s: u32,
    capped_s: u32,
    pending_s: u32,
    unlit_s: u32,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
struct Halt {
    start: Point,
    seconds: u32,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
pub struct History {
    pub impact: Impact,
    pub jacket: Option<usize>,
    actions: Vec<Value>,
    halts: Vec<Halt>,
    windows: Vec<(u32, u32, usize)>,
}

impl History {
    pub fn log(&mut self, now: Point, mut action: Value) {
        action["id"] = json!(format!("log:{}", self.actions.len()));
        action["at"] = json!(now.at);
        action["m"] = json!(now.m);
        self.actions.push(action);
    }

    pub fn pace(&mut self, run: &mut Sortie, pace: u8, planned: bool) {
        if run.rt.control.intensity != Some(pace) {
            self.log(
                race_point(run),
                json!({"kind":"pace", "value":pace, "planned":planned}),
            );
        }
        run.rt.control.set_intensity(pace);
    }

    pub fn append_to(&self, actions: &mut Vec<Value>) {
        actions.extend(self.actions.iter().cloned());
        actions.extend(self.halts.iter().enumerate().map(|(index, halt)| {
            json!({
                "kind":"halt","id":format!("halt:{index}"),"at":halt.start.at,
                "m":halt.start.m,"seconds":halt.seconds
            })
        }));
    }

    pub fn window(&mut self, start: u32, duration: u32, id: usize) {
        self.windows.push((start, start + duration, id));
    }

    /// The episode that owns the next stationary second, in request order.
    /// Queued stops must not take precedence over a pause still in progress.
    pub fn stop_episode(&self, at: u32) -> Option<usize> {
        self.windows
            .iter()
            .find(|&&(from, to, _)| from <= at && at < to)
            .map(|&(_, _, id)| id)
    }

    pub(super) fn remaining(&self, at: u32) -> Option<u32> {
        self.windows
            .iter()
            .filter(|(start, end, _)| *start <= at && at < *end)
            .map(|(_, end, _)| end - at)
            .max()
    }

    pub fn pause(&mut self, run: &mut Sortie, duration: u32, id: usize) {
        // The refill clock queues stops, including any remaining aid time.
        let remaining = &mut run.rt.hydration.as_mut().unwrap().refill_left_s;
        self.window(run.clock_s + remaining.ceil() as u32, duration, id);
        *remaining += f64::from(duration);
    }

    pub fn step(
        &mut self,
        now: Point,
        moving: bool,
        unlit: bool,
        outage: Option<usize>,
        clipped: Option<(u8, usize, bool)>,
    ) {
        let stop = if moving {
            None
        } else {
            self.stop_episode(now.at - 1)
        };
        let impact = &mut self.impact;
        if moving {
            if unlit {
                impact.unlit_s += 1;
                if let Some(id) = outage {
                    impact.episodes.entry(id).or_default().unlit_s += 1;
                }
            }
            if let Some((_, id, pending)) = clipped {
                impact.capped_s += 1;
                let effect = impact.episodes.entry(id).or_default();
                if pending {
                    effect.pending_s += 1;
                } else {
                    effect.capped_s += 1;
                }
            }
            return;
        }

        impact.stopped_s += 1;
        if let Some(last) = self
            .halts
            .last_mut()
            .filter(|h| h.start.at + h.seconds == now.at - 1)
        {
            last.seconds += 1;
        } else {
            self.halts.push(Halt {
                start: Point {
                    at: now.at - 1,
                    m: now.m,
                },
                seconds: 1,
            });
        }
        // A layer change and a queued pause can run concurrently. Attribute
        // each stationary second to the first request covering that second.
        if let Some(id) = stop {
            impact.episodes.entry(id).or_default().stopped_s += 1;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn overlapping_stops_are_counted_once_and_truncated_at_finish() {
        let mut history = History::default();
        history.window(0, 30, 1);
        history.window(10, 120, 2);
        assert_eq!(history.stop_episode(29), Some(1));
        assert_eq!(history.stop_episode(30), Some(2));
        assert_eq!(history.stop_episode(130), None);
        for at in 1..=35 {
            history.step(Point { at, m: 80 }, false, true, None, Some((55, 3, false)));
        }
        let impact = history.impact;
        assert_eq!(impact.stopped_s, 35);
        assert_eq!(impact.episodes[&1].stopped_s, 30);
        assert_eq!(impact.episodes[&2].stopped_s, 5);
        assert_eq!((impact.capped_s, impact.unlit_s), (0, 0));
        assert_eq!(history.halts.len(), 1);
    }
}
