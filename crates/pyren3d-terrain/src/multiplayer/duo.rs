//! Ephemeral invitations. A signal contains no location, display name or
//! profile. Only an already visible position from the roster can be used.
use super::{packet::valid_id, roster::State, PlayMode};
use serde::{Deserialize, Serialize};

const INVITE_MS: f64 = 45_000.;
const MEET_MS: f64 = 10_000.;
pub const PING_MS: f64 = 12_000.;

#[derive(Clone, Copy, PartialEq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Ask,
    Invite,
    Accept,
    Here,
    End,
    Busy,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Signal {
    pub from: String,
    pub to: String,
    pub key: String,
    pub kind: Kind,
}

impl Signal {
    pub fn parse(json: &str, me: &str) -> Option<Self> {
        if json.len() > 256 {
            return None;
        }
        let s: Self = serde_json::from_str(json).ok()?;
        (s.to == me
            && s.from != me
            && valid_id(&s.from)
            && valid_id(&s.to)
            && valid_id(&s.key)
            && s.key.len() >= 12
            && s.key.len() <= 40)
            .then_some(s)
    }
}

/// A running session may host, but must never be relocated.
pub fn proposal(local: PlayMode, protected: bool, other: State) -> Option<Kind> {
    let State::Live(peer, _) = other else {
        return None;
    };
    if !matches!(
        peer,
        PlayMode::Flight | PlayMode::Map | PlayMode::Ground | PlayMode::TrailFree
    ) || matches!(local, PlayMode::TrailReplay | PlayMode::TrailAutoplay)
    {
        return None;
    }
    if local == PlayMode::TrailFree && (protected || peer != PlayMode::TrailFree) {
        Some(Kind::Invite)
    } else {
        Some(Kind::Ask)
    }
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Stage {
    Sent,
    Received,
    Meeting,
    Running,
}

#[derive(Clone, Debug)]
pub struct Duo {
    pub peer: String,
    key: String,
    pub stage: Stage,
    pub host: bool,
    pub deadline: f64,
    pub next_ping: f64,
}

impl Duo {
    pub fn new(peer: String, key: String, host: bool, incoming: bool, now: f64) -> Self {
        Self {
            peer,
            key,
            host,
            stage: if incoming {
                Stage::Received
            } else {
                Stage::Sent
            },
            deadline: now + INVITE_MS,
            next_ping: 0.,
        }
    }
    pub fn signal(&self, me: &str, kind: Kind) -> Signal {
        Signal {
            from: me.into(),
            to: self.peer.clone(),
            key: self.key.clone(),
            kind,
        }
    }
    pub fn matches(&self, s: &Signal) -> bool {
        self.peer == s.from && self.key == s.key
    }
    pub fn accept(&mut self, now: f64) {
        self.stage = Stage::Meeting;
        self.deadline = now + MEET_MS;
    }
    pub fn sync(&mut self, now: f64) {
        self.stage = Stage::Running;
        self.deadline = now + PING_MS * 3.;
    }
    /// A remote packet alone cannot initiate a move. An acceptance must
    /// correspond to this player's unexpired, locally initiated request.
    pub fn receive(&mut self, s: &Signal, now: f64) -> bool {
        if !self.matches(s) || now >= self.deadline {
            return false;
        }
        match (self.stage, s.kind) {
            (Stage::Sent, Kind::Accept) => self.accept(now),
            (Stage::Running, Kind::Here) => self.sync(now),
            _ => return false,
        }
        true
    }
}

/// Heading is clockwise from north. Return candidates on either side of
/// the runner and behind them. The viewer checks the actual terrain.
pub fn beside(x: f64, y: f64, heading: f64) -> [(f64, f64); 3] {
    let (sin, cos) = heading.to_radians().sin_cos();
    [
        (x + 1.6 * cos, y - 1.6 * sin),
        (x - 1.6 * cos, y + 1.6 * sin),
        (x - 2. * sin, y - 2. * cos),
    ]
}

pub fn bearing(dx: f64, dy: f64, cam: f64) -> i32 {
    ((dx.atan2(dy).to_degrees() - cam + 180.).rem_euclid(360.) - 180.).round() as i32
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_a_matching_answer_to_a_fresh_request_can_start_a_meeting() {
        let mut duo = Duo::new("max".into(), "0123456789ab".into(), false, false, 10.);
        let mut s = Signal {
            from: "max".into(),
            to: "bea".into(),
            key: "0123456789ab".into(),
            kind: Kind::Accept,
        };
        let json = serde_json::to_string(&s).unwrap();
        assert!(Signal::parse(&json, "bea").is_some());
        assert!(Signal::parse(&json, "sam").is_none());
        assert!(!duo.receive(&s, 45_011.));
        s.key.push('x');
        assert!(!duo.receive(&s, 20.));
        s.key.pop();
        assert!(duo.receive(&s, 30.));
        assert_eq!(duo.stage, Stage::Meeting);
        assert!(!duo.receive(&s, 40.));
        duo.sync(50.);
        s.kind = Kind::Here;
        assert!(duo.receive(&s, 400.));
        assert_eq!(duo.deadline, 400. + 3. * PING_MS);
    }
    #[test]
    fn reject_unsolicited_acceptances_and_extra_fields() {
        let mut duo = Duo::new("lea".into(), "a123456789ab".into(), true, true, 0.);
        let s = Signal {
            from: "lea".into(),
            to: "max".into(),
            key: "a123456789ab".into(),
            kind: Kind::Accept,
        };
        assert!(!duo.receive(&s, 100.));
        let mut data = serde_json::to_value(s).unwrap();
        data["position"] = serde_json::json!([100., 200.]);
        assert!(Signal::parse(&data.to_string(), "max").is_none());
    }
    #[test]
    fn active_runs_host_only_and_replays_cannot_join() {
        use PlayMode::*;
        let live = State::Live(TrailFree, 0);
        assert_eq!(proposal(TrailFree, true, live), Some(Kind::Invite));
        assert_eq!(proposal(TrailFree, false, live), Some(Kind::Ask));
        assert_eq!(proposal(Flight, false, live), Some(Kind::Ask));
        assert_eq!(
            proposal(TrailFree, false, State::Live(Flight, 0)),
            Some(Kind::Invite)
        );
        for other in [
            State::Paused,
            State::Leaving,
            State::SignalLost,
            State::Live(TrailReplay, 0),
            State::Live(TrailAutoplay, 0),
        ] {
            assert_eq!(proposal(Flight, false, other), None);
        }
        assert_eq!(proposal(TrailReplay, false, live), None);
    }
    #[test]
    fn points_are_next_to_the_runner_and_compass_follows_camera() {
        assert_eq!(beside(0., 0., 0.)[0], (1.6, 0.));
        assert!((beside(0., 0., 90.)[0].1 + 1.6).abs() < 0.001);
        assert_eq!(bearing(1., 0., 90.), 0);
        assert_eq!(bearing(0., 1., 90.), -90);
        assert_eq!(bearing(0., 1., 350.), 10);
    }
}
