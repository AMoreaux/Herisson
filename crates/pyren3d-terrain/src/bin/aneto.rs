//! Deterministic race worker. Only the server supplies elapsed time and ordered
//! decisions. A cache miss resumes the last validated point or replays from zero.
#[path = "aneto/checkpoint.rs"]
mod checkpoint;
#[path = "aneto/course.rs"]
mod course;
#[path = "aneto/decisions.rs"]
mod decisions;
#[path = "aneto/incidents.rs"]
mod incidents;
#[path = "aneto/profiles.rs"]
mod profiles;
#[path = "aneto/protocol.rs"]
mod protocol;
#[path = "aneto/report.rs"]
mod report;
#[path = "aneto/setup.rs"]
mod setup;
#[cfg(test)]
#[path = "aneto/tests.rs"]
mod tests;

use protocol::{Decision, Entry, Request};
use pyren3d_terrain::{
    race_events::{self, history::History, Engine, Point},
    sortie::{
        route::RouteProfile,
        sim::{Motion, Sortie},
        vitals::Readings,
    },
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{hash_map::RandomState, HashMap};
use std::hash::BuildHasher;
use std::io::{self, BufRead};

// This series stays on the personal bib. Public replay positions are separate.
type Reading = ([f64; 5], [u8; 9], [u8; 3]);

fn reading(run: &Sortie) -> Option<Reading> {
    let point = run.samples.last()?;
    let (curves, endurance) = run.trace.latest_curves()?;
    Some((
        [
            point.d.round(),
            f64::from(run.clock_s),
            point.h.round(),
            point.hr.round(),
            (point.glycogen_frac * 1000.).round() / 1000.,
        ],
        curves,
        endurance,
    ))
}

#[derive(Serialize, Deserialize)]
struct Runner {
    limit: u32,
    entry: Entry,
    run: Sortie,
    history: History,
    incidents: Option<Engine>,
    battery: Option<race_events::Headlamp>,
    commands: Vec<Decision>,
    #[serde(with = "checkpoint::distances")]
    trace: Vec<u32>,
    #[serde(with = "checkpoint::measurements")]
    measurements: Vec<Reading>,
    readings: Readings,
    refill: bool,
    aid: Option<u32>,
    summit: Option<u32>,
    summit_m: f64,
    final_km: f64,
    next_effort: usize,
    next_event: usize,
    pending_layers: [Option<bool>; 4],
    lamp: bool,
    lamp_changes: Vec<(u32, bool)>,
    banana_at: Option<u32>,
    cup: bool,
    banana: bool,
    rest: bool,
    missed: usize,
    stop: u32,
}

fn race_point(run: &Sortie) -> Point {
    Point {
        at: run.clock_s,
        m: run.cursor_d.floor() as u32,
    }
}

// Inputs actually applied during one second, before the next plan marker.
struct Step {
    previous: f64,
    effort: Option<u8>,
    clipped: Option<(u8, usize, bool)>,
}

impl Runner {
    fn advance(&mut self, until: u32) {
        while self.run.clock_s < until.min(self.limit) && !self.run.arrived && !self.run.partial {
            let Some(step) = self.move_one_second() else {
                break;
            };
            let previous = step.previous;
            self.apply_incidents(step);
            self.pass_markers(previous);
            self.follow_plan();
        }
    }

    fn move_one_second(&mut self) -> Option<Step> {
        let dark = self.dark();
        self.run.unlit = dark && !self.lit();
        self.run.light_cap_mps = if dark && self.lit() {
            self.battery
                .as_ref()
                .and_then(race_events::Headlamp::night_cap)
        } else {
            None
        };
        let limit = self.pace_limit();
        let s = &mut self.run;
        self.readings.record(s);
        let previous = s.cursor_d;
        // Keep the latest live or sector target intact for recovery.
        let target = s.rt.control;
        let clipped = limit.filter(|(cap, ..)| target.intensity.is_some_and(|v| v > *cap));
        if let Some((limit, ..)) = clipped {
            s.rt.control.set_intensity(limit);
        }
        let effort = s.rt.control.intensity;
        let out = s.step(Motion::Route);
        if limit.is_some() {
            s.rt.control = target;
        }
        // Route motion uses only the last sample. Retain the public
        // 15-second splits instead of hours of per-second telemetry.
        if let Some(last) = s.samples.last().copied() {
            if s.clock_s.is_multiple_of(15) && self.trace.len() == (s.clock_s / 15) as usize {
                self.trace.push(last.d.floor() as u32);
            }
            if (s.clock_s == 1 || s.clock_s.is_multiple_of(15))
                && self
                    .measurements
                    .last()
                    .is_none_or(|r| r.0[1] < f64::from(s.clock_s))
            {
                s.trace.retain_latest_curves();
                if let Some(row) = reading(s) {
                    self.measurements.push(row);
                }
            }
            s.samples.clear();
            s.samples.push(last);
        }
        if out.stopped || out.frame.is_none() {
            s.partial = true;
            return None;
        }
        Some(Step {
            previous,
            effort,
            clipped,
        })
    }

    fn query(&mut self, req: Request) -> Value {
        for d in req.commands.into_iter().skip(self.commands.len()) {
            self.advance(d.at);
            // The cache already contains the accepted prefix. Report the first
            // rejected command in the full journal and never emit partial state.
            if let Err(error) = self.decide(&d) {
                return json!({"error": error, "errorIndex": self.commands.len()});
            }
            self.commands.push(d);
        }
        self.advance(req.elapsed);
        self.snapshot()
    }
}

struct CachedRunner {
    profile_key: Option<String>,
    runner: Runner,
}

#[derive(Default)]
struct Cache<const CAPACITY: usize> {
    runners: HashMap<String, CachedRunner>,
    eviction: RandomState,
}
impl<const CAPACITY: usize> Cache<CAPACITY> {
    fn answer(&mut self, route: &RouteProfile, mut req: Request) -> Value {
        let cached = self
            .runners
            .remove(&req.entry.id)
            .filter(|entry| entry.profile_key == req.profile_key)
            .map(|entry| entry.runner)
            .filter(|r| r.can_continue(&req));
        // A warm process only needs the clock of the available checkpoint.
        // Ask for its body before applying any command if the cache cannot help.
        if req.checkpoint_at > 0
            && req.checkpoint_at <= req.elapsed
            && cached
                .as_ref()
                .is_none_or(|r| r.run.clock_s < req.checkpoint_at)
        {
            return json!({"needsCheckpoint": true});
        }
        let warm = cached.is_some();
        let mut resumed_at = None;
        let mut runner = cached
            .map(|mut runner| {
                runner.run.route = Some(route.clone());
                runner
            })
            .or_else(|| {
                let runner = Runner::restore(route, &req)?;
                resumed_at = Some(runner.run.clock_s);
                Some(runner)
            })
            .unwrap_or_else(|| Runner::new(route, req.entry.clone()));
        let save = req.save_checkpoint || (req.checkpoint.is_some() && resumed_at.is_none());
        let profile_key = req.profile_key.take();
        // This optional response metadata never enters the runner or checkpoint.
        let work = req.report_work.then(|| {
            let source = if warm {
                "memory"
            } else if resumed_at.is_some() {
                "checkpoint"
            } else if req.checkpoint.is_some() {
                "fallback"
            } else {
                "start"
            };
            (source, runner.run.clock_s)
        });
        let mut result = runner.query(req);
        if let Some((source, from)) = work {
            result["workerStats"] =
                json!({"source":source, "steps":runner.run.clock_s.saturating_sub(from)});
        }
        if let Some(at) = resumed_at {
            result["resumedAt"] = json!(at);
        }
        if result["status"] != "running" {
            return result;
        }
        if save {
            if let Some(checkpoint) = runner.checkpoint() {
                result["checkpoint"] = checkpoint;
            }
        }
        if self.runners.len() >= CAPACITY {
            // Polling visits rooms in a cycle. FIFO evicts the very next
            // runner on every miss once the working set exceeds capacity.
            // Randomise only eviction, never the deterministic replay.
            let slot = self.eviction.hash_one(&runner.entry.id) as usize % CAPACITY;
            let victim = self.runners.keys().nth(slot).unwrap().clone();
            self.runners.remove(&victim);
            if work.is_some() {
                result["workerStats"]["evicted"] = json!(true);
            }
        }
        // The profile LRU must be able to free its last Arc even while
        // hundreds of runners remain warm.
        runner.run.route = None;
        self.runners.insert(
            runner.entry.id.clone(),
            CachedRunner {
                profile_key,
                runner,
            },
        );
        result
    }
}

#[derive(Default)]
struct Worker {
    profiles: profiles::Profiles,
    runners: Cache<1024>,
}

impl Worker {
    fn answer(&mut self, mut req: Request) -> Option<Value> {
        if !req.valid() {
            return None;
        }
        let version = req.protocol_version;
        let report_profiles = req.profile_key.is_some() && req.profile.is_some();
        let route = self.profiles.select(&mut req)?;
        let mut result = if req.briefing {
            setup::briefing(&route, &req.entry)
        } else if req.forecast {
            Runner::new(&route, req.entry).forecast()
        } else {
            self.runners.answer(&route, req)
        };
        // Include cache changes even on a rejected command or a checkpoint probe.
        if report_profiles {
            result["retainedProfiles"] = json!(self.profiles.keys());
        }
        result["workerVersion"] = json!(protocol::ENGINE);
        if let Some(version) = version {
            result["protocolVersion"] = json!(version);
        }
        Some(result)
    }
}

fn main() {
    let mut worker = Worker::default();
    for line in io::stdin().lock().lines().map_while(Result::ok) {
        let result = serde_json::from_str::<Request>(&line)
            .ok()
            .and_then(|req| worker.answer(req));
        println!("{}", result.unwrap_or(Value::Null));
    }
}

#[cfg(test)]
fn test_route() -> RouteProfile {
    use pyren3d_terrain::{
        physio::{model::Surface, params::Params},
        sortie::route::RouteInput,
        Difficulty,
    };
    RouteProfile::build(
        &Params::v1().sortie,
        &RouteInput {
            name: None,
            parts: &[vec![[0., 0.], [500., 0.]]],
            ground: &|_, _| Some(1800.),
            tech: &|_, _, _| (Some(Difficulty::T1), Surface::Normal),
            water: &[],
            potable: &[],
            water_radius_m: 15.,
            is_loop: false,
        },
    )
}

#[cfg(test)]
fn test_request(id: &str, elapsed: u32) -> Request {
    serde_json::from_value(json!({
        "entry": {"id":id, "plan":{"flasks":1, "gels":0, "climb":60, "descent":60,
            "refill":false, "poles":false, "jacket":false}},
        "elapsed":elapsed, "commands":[]
    }))
    .unwrap()
}
