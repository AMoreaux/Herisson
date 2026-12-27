//! A Party is a transient view of confirmed members. Never save a live
//! invitation, access grant, position or light belonging to another player.
use super::*;

pub(super) const LOCKED: [&str; 5] = [
    "sommet:node/4252339778",
    "sommet:node/623866300",
    "sommet:node/5003473125",
    "sommet:node/5003473130",
    "sommet:node/5003473129",
];
type XY = [f64; 2];

#[derive(Default, Debug, Clone, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Party {
    #[serde(rename = "self")]
    own: String,
    members: Vec<Member>,
    confirmed: bool,
    belay: Option<String>,
    paused: bool,
    free_rescue: bool,
    approved: Option<String>,
    receipt: Option<String>,
    rope: f64,
    minimum: usize,
}

#[derive(Default, Debug, Clone, Deserialize)]
#[serde(default)]
struct Member {
    id: String,
    x: f64,
    y: f64,
    absent: bool,
}

fn distance(a: XY, b: XY) -> f64 {
    (a[0] - b[0]).hypot(a[1] - b[1])
}

impl Party {
    /// Ease outward movement before the verified rope check (45 m).
    /// Leave room for a full network batch and allow free movement back.
    pub fn replay_scale(anchor: XY, from: XY, delta: XY) -> f64 {
        let start = (from[0] - anchor[0]).hypot(from[1] - anchor[1]);
        let end = (from[0] + delta[0] - anchor[0]).hypot(from[1] + delta[1] - anchor[1]);
        if end <= start {
            return 1.;
        }
        let t = ((36. - start) / 18.).clamp(0., 1.);
        (t * t * (3. - 2. * t)).min(((36. - start) / (end - start)).max(0.))
    }

    pub fn update(&mut self, value: &Value) -> bool {
        let mut next = serde_json::from_value::<Party>(value.clone()).unwrap_or_default();
        let unique = next.members.iter().map(|m| &m.id).collect::<BTreeSet<_>>();
        let count = next.members.len();
        if !(2..=4).contains(&count)
            || unique.len() != count
            || !unique.contains(&next.own)
            || next
                .members
                .iter()
                .any(|m| m.id.is_empty() || m.id.len() > 80 || m.absent)
            || !(3. * count as f64..=120.).contains(&next.rope)
        {
            next.confirmed = false;
        }
        let replay = next.approved().is_some() && self.receipt != next.receipt;
        *self = next;
        replay
    }
    pub fn size(&self) -> usize {
        if self.confirmed && !self.paused {
            self.members.len()
        } else {
            1
        }
    }
    pub fn belay(&self) -> Option<&str> {
        self.belay.as_deref().filter(|_| self.size() > 1)
    }
    /// Includes invitations awaiting the other members' confirmation.
    pub fn in_group(&self) -> bool {
        !self.members.is_empty()
    }
    pub fn paused(&self) -> bool {
        self.paused
    }
    pub fn free_rescue(&self) -> bool {
        self.free_rescue && !self.paused && self.size() < self.minimum.max(2)
    }
    pub fn required(&self, id: &str) -> bool {
        LOCKED.contains(&id)
    }
    pub fn approved(&self) -> Option<&str> {
        self.approved.as_deref().filter(|_| {
            self.size() >= self.minimum.max(2)
                && self.receipt.as_ref().is_some_and(|s| !s.is_empty())
        })
    }
    pub fn ready(&self, id: &str) -> bool {
        self.approved() == Some(id)
    }
    pub fn partners(&self) -> Vec<String> {
        self.members
            .iter()
            .filter(|m| m.id != self.own)
            .map(|m| m.id.clone())
            .collect()
    }
    fn neighbors(&self) -> impl Iterator<Item = XY> + '_ {
        self.members.windows(2).filter_map(|pair| {
            if pair[0].id == self.own {
                Some([pair[1].x, pair[1].y])
            } else if pair[1].id == self.own {
                Some([pair[0].x, pair[0].y])
            } else {
                None
            }
        })
    }
    fn length(&self) -> f64 {
        self.rope / (self.size().max(2) - 1) as f64
    }

    /// The closer player can always take up slack. Only slow an outward
    /// step, even if a recent packet already placed the neighbour too far.
    pub fn scale(&self, from: XY, delta: XY) -> f64 {
        if self.paused {
            return 0.;
        }
        if self.size() == 1 {
            return 1.;
        }
        let to = [from[0] + delta[0], from[1] + delta[1]];
        let length = self.length();
        self.neighbors().fold(1_f64, |scale, p| {
            let d = distance(from, p);
            if distance(to, p) <= d {
                scale
            } else {
                scale.min(((length - d) / (0.2 * length)).clamp(0., 1.))
            }
        })
    }

    pub fn blocked(&self, from: XY, to: XY) -> Option<String> {
        if self.paused {
            return Some("Cordée en attente de reconnexion".into());
        }
        if self.size() > 1
            && self
                .neighbors()
                .any(|p| distance(p, to) > self.length().max(distance(p, from)))
        {
            return Some("Corde tendue · attends ton partenaire".into());
        }
        None
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(super) struct GroupVisit {
    summit: String,
    at: f64,
    partners: Vec<String>,
    receipt: String,
    #[serde(default)]
    visit: u32,
    bonus: u64,
}

impl Journey {
    pub fn approve_arrival(&mut self, run: &Sortie, party: &Party, id: &str) -> bool {
        self.approval = None;
        if !party.ready(id)
            || self.resting()
            || run.phase != Phase::Running
            || self.outing.last_move.is_none()
        {
            return false;
        }
        let Some(receipt) = &party.receipt else {
            return false;
        };
        if self.collective_visits.iter().any(|v| v.receipt == *receipt) {
            return false;
        }
        self.approval = Some((id.to_owned(), run.clock_s, receipt.clone()));
        true
    }

    pub(super) fn may_visit(&self, run: &Sortie, id: &str) -> bool {
        let eligible = self
            .approval
            .as_ref()
            .is_some_and(|(summit, clock, _)| summit == id && *clock == run.clock_s);
        eligible || (!LOCKED.contains(&id) && self.outing.last_move == Some(run.clock_s))
    }

    /// Distinct from the discovery prize. A repeat with a new party is
    /// recorded but never credits another group bonus for the same summit.
    pub fn collective(&mut self, run: &Sortie, id: &str, partners: Vec<String>) -> u64 {
        let Some((summit, clock, receipt)) = self.approval.take() else {
            return 0;
        };
        if summit != id
            || clock != run.clock_s
            || !(1..=3).contains(&partners.len())
            || !self.stamps.get(id).is_some_and(|s| s.kind == "sommet")
        {
            return 0;
        }
        let visit = self.stamps[id].visits;
        // A reconnect issues a new receipt. Count the group once per
        // physical visit even when the leader or the ordering changed.
        if self.collective_visits.iter().any(|v| {
            v.summit == id
                && v.visit == visit
                && v.partners.len() == partners.len()
                && partners.iter().all(|member| v.partners.contains(member))
        }) {
            return 0;
        }
        let bonus = if self.collective_visits.iter().any(|v| v.summit == id) {
            0
        } else {
            rewards::PARTY_BONUS
        };
        self.collective_visits.push(GroupVisit {
            summit,
            at: run.scene_unix_s(),
            partners,
            receipt,
            visit,
            bonus,
        });
        self.social("summit");
        self.credit(bonus * DROP);
        bonus
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{aventure::start, sortie::sim::SimWeather};
    #[test]
    fn replay_catches_up_without_a_jump_or_a_rope_break() {
        let mut x = 0.;
        let mut anchor = 0.;
        for i in 0..800 {
            let step = 2. * Party::replay_scale([anchor, 0.], [x, 0.], [2., 0.]);
            assert!((0. ..=2.).contains(&step));
            x += step;
            assert!(x - anchor <= 36.);
            if i % 11 == 10 {
                anchor += 1.;
            }
        }
        assert!(x > 90.);
        assert_eq!(Party::replay_scale([0., 0.], [46., 0.], [-1., 0.]), 1.);
        assert_eq!(Party::replay_scale([0., 0.], [46., 0.], [1., 0.]), 0.);
        assert_eq!(Party::replay_scale([35., 0.], [36., 0.], [1., 0.]), 1.);
    }

    fn state(n: usize) -> Value {
        let members = (0..n)
            .map(|i| json!({"id":i.to_string(),"x":i as f64*9.,"y":0.}))
            .collect::<Vec<_>>();
        json!({"self":"1","members":members,"rope":30.,"confirmed":true,"approved":LOCKED[0],"receipt":"stamp1"})
    }
    #[test]
    fn belay_is_not_restored_after_disconnect() {
        let mut p = Party::default();
        let mut group = state(2);
        group["belay"] = json!("dalles:1");
        p.update(&group);
        assert_eq!(p.belay(), Some("dalles:1"));
        group["paused"] = json!(true);
        p.update(&group);
        assert_eq!(p.belay(), None);
        p.update(&state(2));
        assert_eq!(p.belay(), None);
    }

    #[test]
    fn spacing_and_reconnection() {
        let mut p = Party::default();
        for n in 2..=4 {
            p.update(&state(n));
            assert_eq!(p.size(), n);
            let d = 30. / (n as f64 - 1.);
            assert!(p.blocked([9., 0.], [d, 0.]).is_none());
            assert!(p.blocked([9., 0.], [d + 0.001, 0.]).is_some());
        }
        assert!(p.scale([9., 0.], [0.2, 0.]) < 1.);
        assert_eq!(p.scale([9., 0.], [0., 0.]), 1.);
        p.update(&state(5));
        assert_eq!(p.size(), 1);
        let mut broken = state(2);
        broken["paused"] = json!(true);
        p.update(&broken);
        assert!(p.paused());
        assert_eq!(p.size(), 1);
        assert!(p.approved().is_none());
        assert!(p.blocked([9., 0.], [8., 0.]).is_some());
        broken["paused"] = json!(false);
        broken["rope"] = json!(0);
        p.update(&broken);
        assert_eq!(p.size(), 1);
        let mut incomplete = state(2);
        incomplete["minimum"] = json!(3);
        incomplete["freeRescue"] = json!(true);
        p.update(&incomplete);
        assert!(p.free_rescue());
        assert!(!p.ready(LOCKED[0]));
        incomplete["minimum"] = json!(2);
        p.update(&incomplete);
        assert!(!p.free_rescue());
    }
    #[test]
    fn first_prize_needs_confirmation_and_survives_reload() {
        let mut p = Party::default();
        let mut j = Journey::default();
        let mut run = start([3414.93, -3205.28, 3400.], 1780000000., SimWeather::None);
        run.clock_s = 1;
        j.outing.last_move = Some(1);
        let visit = |j: &mut Journey, run: &Sortie| {
            j.visit(run, LOCKED[0], "Aneto", "sommet", 3400., true, false)
        };
        assert_eq!(visit(&mut j, &run), 0);
        run.clock_s = 8;
        assert!(p.update(&state(2)));
        assert!(j.approve_arrival(&run, &p, LOCKED[0]));
        assert_eq!(visit(&mut j, &run), 250);
        assert_eq!(j.collective(&run, LOCKED[0], p.partners()), 30);
        assert!(!p.update(&state(2)));
        let mut j: Journey = serde_json::from_value(json!(j)).unwrap();
        assert!(!j.approve_arrival(&run, &p, LOCKED[0]));
        run.clock_s = 18;
        let mut repeat = state(2);
        repeat["receipt"] = json!("reconnect");
        assert!(p.update(&repeat));
        assert!(j.approve_arrival(&run, &p, LOCKED[0]));
        assert_eq!(j.collective(&run, LOCKED[0], p.partners()), 0);
        assert_eq!(j.collective_visits.len(), 1);
        assert_eq!(j.stamps[LOCKED[0]].visits, 1);
        let mut second = state(3);
        second["receipt"] = json!("stamp2");
        assert!(p.update(&second));
        assert!(j.approve_arrival(&run, &p, LOCKED[0]));
        assert_eq!(visit(&mut j, &run), 0);
        assert_eq!(j.collective(&run, LOCKED[0], p.partners()), 0);
        assert_eq!(j.drops, 280);
        assert_eq!(j.collective_visits.len(), 2);
        assert!(!j.social("summit"));
    }

    #[test]
    fn ten_repeat_ascents_pay_the_tracked_premium_only_after_confirmation() {
        let id = LOCKED[0];
        let mut j = Journey::default();
        for n in 0..=10 {
            let mut run = start(
                [3414.93, -3205.28, 3400.],
                1780000000. + 86400. * f64::from(n),
                SimWeather::None,
            );
            if n > 0 {
                assert!(j.pin(id));
            }
            j.distance_m += 5077.98;
            j.ascent_m += 1274.68;
            run.clock_s = n + 1;
            j.outing.last_move = Some(run.clock_s);
            let visit = |j: &mut Journey| j.visit(&run, id, "Aneto", "sommet", 3404., true, false);
            assert_eq!(visit(&mut j), 0);
            let mut party = Party::default();
            let mut receipt = state(3);
            receipt["receipt"] = json!(format!("summit-{n}"));
            assert!(party.update(&receipt));
            assert!(j.approve_arrival(&run, &party, id));
            assert_eq!(visit(&mut j), if n == 0 { 250 } else { 50 + 185 });
            assert_eq!(
                j.collective(&run, id, party.partners()),
                if n == 0 { 30 } else { 0 }
            );
            assert!(!j.approve_arrival(&run, &party, id));
            assert_eq!(j.objective(), "");
            j = serde_json::from_value(json!(j)).unwrap();
        }
        assert_eq!(j.drops, 280 + 10 * 235);
    }
}
