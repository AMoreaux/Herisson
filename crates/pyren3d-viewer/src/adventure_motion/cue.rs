//! Brief visual cues on the ordinary position stream. No item, transaction,
//! destination, automatic habit, health or weather state belongs here.
use crate::{
    adventure_habits::Kit,
    bivouac::{Departure, Installation},
};
use glam::vec3;
use pyren3d_terrain::{
    trail_mode::skeleton::{
        habit::{Action, Habit},
        Pose, Rig,
    },
    vegetation::smoothstep,
};
use serde_json::{json, Value};

const PASS_SECONDS: f32 = 3.2;

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Pass(bool),
    Habit(Habit),
    Pitch,
    Fold,
}

#[derive(Clone, Copy)]
pub(crate) struct Cue {
    kind: Kind,
    t: f32,
}

impl Cue {
    pub(crate) fn handoff(receiving: bool, elapsed: f64) -> Option<Self> {
        let t = elapsed as f32 / PASS_SECONDS;
        (0.0..1.).contains(&t).then_some(Self {
            kind: Kind::Pass(receiving),
            t,
        })
    }

    pub(crate) fn packet(name: &str, phase: f32, paused: bool) -> Value {
        json!([name, (phase.clamp(0., 1.) * 1000.).round() as u16, paused])
    }

    pub(crate) fn pass_packet(self) -> Value {
        Self::packet(
            if self.kind == Kind::Pass(true) {
                "take"
            } else {
                "give"
            },
            self.t,
            false,
        )
    }

    pub(crate) fn camp(self) -> bool {
        matches!(self.kind, Kind::Pitch | Kind::Fold)
    }

    pub(crate) fn pose(self, rig: &Rig, pose: &mut Pose, large_head: bool) {
        let t = self.t;
        match self.kind {
            Kind::Habit(kind) => Action { kind, t }.pose(rig, pose, large_head),
            Kind::Pitch | Kind::Fold => {
                if let Some(staged) = Installation::companion_pose(rig, t, self.kind == Kind::Fold)
                {
                    *pose = staged;
                }
            }
            Kind::Pass(receiving) => {
                // Reach from the chest pocket, pause with an extended hand,
                // then release. Reverse the reach on the receiving side.
                let reach = smoothstep(0.18, 0.45, t) - smoothstep(0.63, 0.87, t);
                let weight = smoothstep(0., 0.2, t) - smoothstep(0.81, 1., t);
                let side = if receiving { 1. } else { -1. };
                let pocket = vec3(side * 0.17, if receiving { 1.10 } else { 1.28 }, 0.18);
                let palm = vec3(side * 0.09, if receiving { 1.13 } else { 1.21 }, 0.61);
                rig.reach_pocket(pose, receiving, pocket.lerp(palm, reach), weight);
            }
        }
    }
}

#[derive(Clone, Copy)]
pub(crate) struct RemoteCue {
    cue: Cue,
    seq: u64,
    at: f64,
    rate: f32,
}

impl RemoteCue {
    pub(crate) fn update(
        previous: Option<Self>,
        packet: &Value,
        kit: Kit,
        seq: u64,
        now: f64,
    ) -> Option<Self> {
        let [name, phase, paused] = packet.as_array()?.as_slice() else {
            return None;
        };
        let t = phase.as_u64().filter(|&p| p <= 1000)? as f32 / 1000.;
        let paused = paused.as_bool()?;
        if seq == 0 {
            return None;
        }
        // A private position refresh is not a new public observation.
        if let Some(old) = previous.filter(|old| old.seq == seq) {
            return Some(old);
        }
        let (kind, rate) = match name.as_str()? {
            "give" => (Kind::Pass(false), PASS_SECONDS.recip()),
            "take" => (Kind::Pass(true), PASS_SECONDS.recip()),
            "fold" => (Kind::Fold, Departure::DURATION.recip() as f32),
            "pitch" => {
                // Pitch duration varies with the shelter. Estimate motion from
                // two samples without publishing equipment or time scale.
                let speed = previous
                    .filter(|p| p.cue.kind == Kind::Pitch)
                    .map_or(0., |p| (t - p.cue.t) / (now - p.at).max(0.1) as f32);
                (Kind::Pitch, speed.clamp(0., 0.25))
            }
            name => {
                let (kind, duration) = kit.public_action(name)?;
                (Kind::Habit(kind), duration.recip())
            }
        };
        Some(Self {
            cue: Cue { kind, t },
            seq,
            at: now,
            rate: if paused { 0. } else { rate },
        })
    }

    pub(crate) fn sample(self, now: f64) -> Option<Cue> {
        let age = (now - self.at).max(0.) as f32;
        if age >= 6. {
            return None;
        }
        let mut cue = self.cue;
        let delta = age * self.rate;
        if cue.kind == Kind::Pitch {
            cue.t = (cue.t + delta.min(0.06)).min(1.);
        } else {
            cue.t += delta;
            if cue.t >= 1. {
                return None;
            }
        }
        Some(cue)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn handoff_is_short_validated_and_never_renewed_by_a_roster_refresh() {
        let packet = Cue::handoff(true, 0.).unwrap().pass_packet();
        let receive =
            |old, data: &Value, seq, now| RemoteCue::update(old, data, Kit::default(), seq, now);
        let first = receive(None, &packet, 1, 0.).unwrap();
        let same = receive(Some(first), &packet, 1, 2.).unwrap();
        assert!(same.sample(2.).unwrap().t > 0.6);
        assert!(same.sample(3.21).is_none());
        assert!(Cue::handoff(false, 4.).is_none());
        for packet in [
            json!(["bar", 0, false]),
            json!(["cap", 12, false]),
            json!(["give", 1001, false]),
            json!(["take", 0, false, 1]),
        ] {
            assert!(receive(None, &packet, 2, 1.).is_none());
        }
        let paused = receive(None, &Cue::packet("pitch", 0.5, true), 4, 3.).unwrap();
        assert_eq!(paused.sample(8.99).unwrap().t, 0.5);
        assert!(paused.sample(9.).is_none());
    }
}
