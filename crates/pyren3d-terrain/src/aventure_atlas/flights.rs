//! Personal, bounded flight history. The data lives in the same save as
//! the walking book, separate from stamps and competitive records.
use super::Book;
use crate::paraglider::Flight;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

const HISTORY: usize = 24;
const POINTS: usize = 128;

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Logbook {
    pub count: u32,
    pub total_m: f64,
    pub longest_m: f64,
    pub highest_m: f64,
    pub strongest_mps: f64,
    pub badges: BTreeSet<String>,
    pub recent: Vec<Report>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Report {
    pub started_s: f64,
    pub elapsed_s: f64,
    pub distance_m: f64,
    pub max_altitude_m: f64,
    pub best_thermal_mps: f64,
    pub peak_climb_mps: f64,
    pub thermal_gain_m: f64,
    pub hike_ascent_m: f64,
    pub reserve: bool,
    pub hard: bool,
    pub severity: f64,
    pub impact_mps: f64,
    /// East, north, elevation (metres), seconds since takeoff.
    pub track: Vec<[i32; 4]>,
    pub earned: Vec<String>,
}

impl Logbook {
    pub fn is_empty(&self) -> bool {
        self.count == 0
    }

    fn record(&mut self, mut report: Report) {
        self.count = self.count.saturating_add(1);
        self.total_m += report.distance_m;
        self.longest_m = self.longest_m.max(report.distance_m);
        self.highest_m = self.highest_m.max(report.max_altitude_m);
        self.strongest_mps = self.strongest_mps.max(report.best_thermal_mps);
        if !report.hard && !report.reserve {
            for (id, done) in [
                ("landing", true),
                (
                    "hike",
                    report.hike_ascent_m >= 300. && report.distance_m >= 500.,
                ),
                ("thermal", report.thermal_gain_m >= 100.),
                ("cross", report.distance_m >= 2000.),
            ] {
                if done && self.badges.insert(id.into()) {
                    report.earned.push(id.into());
                }
            }
        }
        self.recent.insert(0, report);
        self.recent.truncate(HISTORY);
    }
}

pub struct Recorder {
    report: Report,
    start_time: f64,
    start_distance: f64,
    last_altitude: f64,
    interval: f64,
}

impl Recorder {
    pub fn airborne(f: &Flight, started_s: f64) -> Self {
        let mut recorder = Self {
            report: Report {
                started_s,
                max_altitude_m: f.position[2],
                ..Report::default()
            },
            start_time: f.elapsed_s,
            start_distance: f.distance_m,
            last_altitude: f.position[2],
            interval: 1.,
        };
        recorder.sample(f, true);
        recorder
    }

    pub fn sample(&mut self, f: &Flight, force: bool) {
        let [x, y, h] = f.position;
        let r = &mut self.report;
        r.elapsed_s = (f.elapsed_s - self.start_time).max(0.);
        r.distance_m = (f.distance_m - self.start_distance).max(0.);
        r.max_altitude_m = r.max_altitude_m.max(h);
        r.peak_climb_mps = r.peak_climb_mps.max(-f.sink_mps);
        r.best_thermal_mps = r.best_thermal_mps.max(f.flow.thermal_mps);
        if f.flow.thermal_mps > 0. && !f.reserve {
            // Credit only the thermal component of a real climb.
            let fraction = (f.flow.thermal_mps / f.flow.lift_mps.max(0.01)).min(1.);
            r.thermal_gain_m += (h - self.last_altitude).max(0.) * fraction;
        }
        self.last_altitude = h;
        if force
            || r.track
                .last()
                .is_none_or(|p| r.elapsed_s >= p[3] as f64 + self.interval)
        {
            let point = [x, y, h, r.elapsed_s].map(|n| n.round() as i32);
            self.push(point);
        }
    }

    fn push(&mut self, point: [i32; 4]) {
        let track = &mut self.report.track;
        if track.last() == Some(&point) {
            return;
        }
        if track.len() >= POINTS {
            for i in 1..POINTS / 2 {
                track[i] = track[i * 2];
            }
            track.truncate(POINTS / 2);
            self.interval *= 2.;
        }
        track.push(point);
    }
}

impl Book {
    pub fn hike_ascent(&self, ascent: f64) -> f64 {
        (ascent - self.current.last_takeoff_ascent_m.unwrap_or_default()).max(0.)
    }

    pub fn log_landing(&mut self, mut recorder: Recorder, f: &Flight, ascent: f64) {
        recorder.sample(f, true);
        let mut report = recorder.report;
        report.hike_ascent_m = self.hike_ascent(ascent);
        self.current.last_takeoff_ascent_m = Some(ascent);
        report.reserve = f.reserve;
        report.hard = f.severity > 0.;
        report.severity = f.severity;
        report.impact_mps = f.impact_mps;
        self.flights.record(report);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn old_books_and_foot_leg_reset() {
        let mut book: Book = serde_json::from_str(r#"{"current":{"points":[]}}"#).unwrap();
        assert!(book.flights.is_empty());
        assert_eq!(book.hike_ascent(320.), 320.);
        book.current.last_takeoff_ascent_m = Some(320.);
        book.resume_after_flight();
        let saved = serde_json::to_string(&book).unwrap();
        let book: Book = serde_json::from_str(&saved).unwrap();
        assert_eq!(book.hike_ascent(330.), 10.);
    }

    #[test]
    fn keep_bests_and_unique_challenges_beyond_the_archive() {
        let mut log = Logbook::default();
        let r = Report {
            distance_m: 2100.,
            hike_ascent_m: 300.,
            thermal_gain_m: 110.,
            best_thermal_mps: 3.2,
            max_altitude_m: 3080.,
            ..Default::default()
        };
        log.record(Report {
            hard: true,
            ..r.clone()
        });
        log.record(Report {
            reserve: true,
            ..r.clone()
        });
        assert!(log.badges.is_empty());
        log.record(r.clone());
        assert_eq!(log.recent[0].earned.len(), 4);
        log.record(r);
        assert!(log.recent[0].earned.is_empty());
        for _ in 0..HISTORY {
            log.record(Report::default());
        }
        assert_eq!(log.count as usize, HISTORY + 4);
        assert_eq!(log.badges.len(), 4);
        assert_eq!(log.highest_m, 3080.);
        assert_eq!(log.strongest_mps, 3.2);
        assert_eq!(log.total_m, 8400.);
        assert_eq!(log.recent.len(), HISTORY);
    }

    #[test]
    fn bounded_track_keeps_departure_and_last_fix() {
        let mut r = Recorder {
            report: Report::default(),
            start_time: 0.,
            start_distance: 0.,
            interval: 1.,
            last_altitude: 0.,
        };
        for t in 0..5000 {
            if t % r.interval as i32 == 0 {
                r.push([t; 4]);
            }
        }
        r.push([5001; 4]);
        let track = r.report.track;
        assert!(track.len() <= POINTS);
        assert_eq!(track[0], [0; 4]);
        assert_eq!(track.last(), Some(&[5001; 4]));
        assert!(track.windows(2).all(|p| p[0][3] < p[1][3]));
    }
}
