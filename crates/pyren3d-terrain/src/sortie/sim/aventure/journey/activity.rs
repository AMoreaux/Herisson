use super::*;

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub(super) struct Activity {
    current: Option<Recording>,
    history: Vec<Recording>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
struct Recording {
    #[serde(default, skip_serializing_if = "disciplines::Disciplines::empty")]
    xp: disciplines::Disciplines,
    paused: bool,
    seconds: u64,
    meters: f64,
    up: f64,
    down: f64,
    profile: Vec<(f64, i32)>,
    end: String,
    at: f64,
}

impl Activity {
    pub(super) fn earn(&mut self, discipline: Discipline, gain: u32) {
        if let Some(record) = self.current.as_mut().filter(|r| !r.paused) {
            record.xp.add(discipline, gain);
        }
    }

    pub(super) fn tick(&mut self, distance: f64, rise: f64, fall: f64, altitude: f64) {
        let Some(r) = self.current.as_mut().filter(|r| !r.paused) else {
            return;
        };
        r.seconds += 1;
        r.meters += distance;
        r.up += rise;
        r.down += fall;
        if r.profile.last().is_none_or(|(m, _)| r.meters - m >= 10.) {
            if r.profile.len() >= 160 {
                r.profile = r.profile.iter().step_by(2).copied().collect();
            }
            r.profile.push((r.meters, altitude.round() as i32));
        }
    }

    pub(super) fn close(&mut self, end: &str, at: f64) {
        if let Some(mut r) = self.current.take() {
            r.end = end.into();
            r.at = at;
            if self.history.len() >= 50 {
                self.history.remove(0);
            }
            self.history.push(r);
        }
    }
}

impl Journey {
    /// Both the local player and the verified replay check access at the door.
    /// Leaving a quest is always possible, including after a night outside.
    pub fn set_expedition(&mut self, id: &str, in_refuge: bool) -> Result<(), &'static str> {
        if !id.is_empty() && !in_refuge {
            return Err("Entre dans un refuge pour démarrer une expédition.");
        }
        if !self.pin(id) {
            return Err("Cet objectif a déjà été validé.");
        }
        if !id.is_empty() {
            self.activity.current.get_or_insert_default();
        }
        Ok(())
    }

    pub fn recording(&self) -> Value {
        json!(self.activity.current)
    }
    pub fn recordings(&self) -> Value {
        json!(self.activity.history)
    }
    pub fn record(&mut self, action: &str, at: f64) -> bool {
        match (action, &mut self.activity.current) {
            ("start", None) => self.activity.current = Some(Recording::default()),
            ("pause", Some(r)) if !r.paused => r.paused = true,
            ("resume", Some(r)) if r.paused => r.paused = false,
            ("finish", Some(_)) => self.activity.close("Terminée", at),
            _ => return false,
        }
        true
    }
}

#[test]
fn separate_recordings() {
    let mut j = Journey::new_adventure();
    let before = serde_json::to_value(&j).unwrap();
    j.activity.tick(12., 2., 0., 1050.);
    assert!(j.recording().is_null());
    assert!(j.record("start", 0.));
    j.activity.tick(12., 2., 0., 1050.);
    assert!(j.record("pause", 0.));
    let mut j: Journey = serde_json::from_value(serde_json::to_value(j).unwrap()).unwrap();
    assert!(!j.record("start", 0.));
    j.activity.tick(100., 50., 0., 1100.);
    assert!(j.record("resume", 0.));
    j.activity.tick(15., 0., 3., 1097.);
    assert!(j.record("finish", 5.));
    assert!(!j.record("finish", 6.));
    let r = &j.recordings()[0];
    assert_eq!(r["meters"], 27.);
    assert_eq!(r["seconds"], 2);
    assert_eq!(r["up"], 2.);
    assert_eq!(r["down"], 3.);
    j.activity = Activity::default();
    assert_eq!(before, serde_json::to_value(j).unwrap());
}

#[test]
fn expedition_departures_require_a_refuge_but_abandonment_does_not() {
    let mut j = Journey::default();
    for goal in ["peak", "isard", "dplus1500"] {
        assert!(j.set_expedition(goal, false).is_err());
        assert!(j.recording().is_null());
        assert!(j.objective().is_empty());
    }
    j.set_expedition("peak", true).unwrap();
    j.activity.tick(8., 1., 0., 1300.);
    assert!(j.record("pause", 0.));
    let before = j.recording();
    assert!(j.set_expedition("lake", false).is_err());
    assert_eq!(j.objective(), "peak");
    j.set_expedition("", false).unwrap();
    assert!(j.objective().is_empty());
    j.set_expedition("isard", true).unwrap();
    assert_eq!(j.recording(), before);
}
