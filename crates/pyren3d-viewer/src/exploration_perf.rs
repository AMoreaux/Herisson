//! Opt-in, per-outing counters. Build JSON only when the developer reads it.
use pyren3d_terrain::TrailSegment;
use serde_json::{json, Value};

#[derive(Default)]
pub(crate) struct Timing {
    count: u64,
    total: f64,
    max: f64,
    last: f64,
}

impl Timing {
    pub fn record(&mut self, ms: f64) {
        self.count += 1;
        self.total += ms;
        self.max = self.max.max(ms);
        self.last = ms;
    }

    fn snapshot(&self) -> Value {
        json!({"count":self.count, "totalMs":self.total, "maxMs":self.max,
            "lastMs":self.last, "meanMs":self.total / self.count.max(1) as f64})
    }
}

#[derive(Default)]
pub(crate) struct Writes {
    count: u64,
    segments: u64,
    largest: usize,
}

impl Writes {
    pub fn record(&mut self, len: usize) {
        if len > 0 {
            self.count += 1;
            self.segments += len as u64;
            self.largest = self.largest.max(len);
        }
    }

    fn snapshot(&self) -> Value {
        json!({"count":self.count, "segments":self.segments, "maxSegments":self.largest,
            "bytes":self.segments * std::mem::size_of::<TrailSegment>() as u64})
    }
}

#[derive(Default)]
pub(crate) struct ExplorationPerf {
    pub graph: Timing,
    pub route: Timing,
    pub profile: Timing,
    pub route_points: usize,
    pub profile_samples: usize,
    pub movement: Timing,
    pub builds: Writes,
    pub progress: Writes,
    pub relief: Writes,
    pub map: Timing,
    pub redrape: Timing,
    pub paused: u64,
    pub seated: u64,
    pub suspended: u64,
    simulated: f64,
    frame_time: f64,
}

impl ExplorationPerf {
    pub fn step(&mut self, ms: f64, dt: f64, advanced: f64) {
        self.movement.record(ms);
        self.frame_time += dt;
        self.simulated += advanced;
    }

    pub fn snapshot(&self, multiplier: f64) -> Value {
        // dt is the viewer's capped simulation input, not wall-clock time.
        let rate = if self.frame_time > 0. {
            Some(self.simulated / self.frame_time)
        } else {
            None
        };
        json!({
            "enabled":true, "multiplier":multiplier,
            "clock":{"activeFrameSeconds":self.frame_time,"simulatedSeconds":self.simulated,
                "meanActiveMultiplier":rate, "pausedFrames":self.paused,
                "seatedFrames":self.seated,"suspendedFrames":self.suspended},
            "movement":self.movement.snapshot(),
            "gps":{"graph":self.graph.snapshot(),"route":self.route.snapshot(),
                "profile":self.profile.snapshot(),"lastRoutePoints":self.route_points,
                "lastProfileSamples":self.profile_samples},
            "ribbon":{"map":self.map.snapshot(),"redrape":self.redrape.snapshot(),
                "builds":self.builds.snapshot(),"progress":self.progress.snapshot(),
                "relief":self.relief.snapshot()}
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn read_is_stable_and_pauses_do_not_dilute_the_active_rate() {
        let mut p = ExplorationPerf::default();
        assert_eq!(p.snapshot(1.)["clock"]["meanActiveMultiplier"], Value::Null);
        p.step(0.5, 0.1, 5.);
        p.paused += 1;
        p.suspended += 3;
        p.seated += 2;
        p.step(1.5, 0.05, 2.5);
        let v = p.snapshot(5.);
        assert_eq!(p.snapshot(5.), v);
        assert_eq!(v["multiplier"], 5.);
        assert!((v["clock"]["meanActiveMultiplier"].as_f64().unwrap() - 50.).abs() < 1e-8);
        assert_eq!(
            v["movement"],
            json!({"count":2,"lastMs":1.5,"maxMs":1.5,"meanMs":1.0,"totalMs":2.0})
        );
        assert_eq!(v["clock"]["pausedFrames"], 1);
    }

    #[test]
    fn full_and_partial_writes_are_accounted_separately() {
        let mut p = ExplorationPerf::default();
        p.builds.record(5001);
        p.progress.record(0);
        p.progress.record(3);
        p.progress.record(2);
        p.relief.record(17);
        p.graph.record(12.);
        p.route.record(2.);
        p.profile.record(1.);
        p.map.record(0.1);
        p.redrape.record(0.2);
        let r = &p.snapshot(1.)["ribbon"];
        assert_eq!(r["builds"]["segments"], 5001);
        assert_eq!(r["progress"]["count"], 2);
        assert_eq!(r["progress"]["maxSegments"], 3);
        assert_eq!(
            r["progress"]["bytes"],
            5 * std::mem::size_of::<TrailSegment>()
        );
        assert_eq!(r["relief"]["segments"], 17);
    }
}
