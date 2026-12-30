//! Fictional routes. Anchors use the permanent Adventure surface in game coordinates.
//! The client sends only an action. Position determines the route and pitch.
use super::{sacs::here, Journey, Sortie};
use crate::aventure::{
    climbing::{Block, Pitch, Progress},
    pack::{Pack, Technique},
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::routes::ROUTES;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RockAction {
    Climb,
    Downclimb,
    Rest,
    Rappel,
}
use RockAction::*;

#[derive(Clone, Copy, Debug)]
pub enum ClimbOrder {
    Sacs(bool),
    Rock(RockAction),
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub(super) struct Wall {
    // Persisted route index. Append new routes without reordering old ones.
    route: usize,
    entry: [f64; 3],
    from_top: bool,
    // Lower anchor of a pitch, or the current anchor while resting.
    edge: usize,
    action: RockAction,
}
const INVALID: &str = "Rejoins le départ, la sortie ou un relais de la voie.";
fn near(p: [f64; 3], a: [f64; 3], vertical: f64) -> bool {
    (p[0] - a[0]).hypot(p[1] - a[1]) <= 4. && (p[2] - a[2]).abs() <= vertical
}
impl Wall {
    fn entrance(entry: [f64; 3]) -> Option<Self> {
        ROUTES.iter().enumerate().find_map(|(route, r)| {
            let last = r.anchors.len() - 1;
            let from_top = near(entry, r.anchors[last], 7.);
            (from_top || near(entry, r.anchors[0], 7.)).then_some(Self {
                route,
                entry,
                from_top,
                edge: if from_top { last } else { 0 },
                action: Rest,
            })
        })
    }
    fn last(self) -> usize {
        ROUTES[self.route].anchors.len() - 1
    }
    fn pitch(self) -> Pitch {
        let r = &ROUTES[self.route];
        let entry = if self.from_top { self.last() } else { 0 };
        let node = |i| {
            if i == entry {
                self.entry
            } else {
                r.anchors[i]
            }
        };
        let (a, b) = (node(self.edge), node(self.edge + 1));
        let (start, end) = if self.action == Climb { (a, b) } else { (b, a) };
        Pitch {
            start,
            end,
            technique: if r.ice() {
                Technique::SteepIce
            } else if self.action == Rappel {
                Technique::Rappel
            } else {
                Technique::EquippedRock
            },
            difficulty: r.difficulty,
            school: r.school,
            required_rope_m: r.rope().unwrap_or(0),
        }
    }
    pub(super) fn resume_height(
        &mut self,
        xy: [f64; 2],
        ground: impl FnOnce(f64, f64) -> Option<f64>,
    ) -> Option<f64> {
        let r = ROUTES.get(self.route)?;
        if self.edge >= self.last() {
            return None;
        }
        self.entry[2] = ground(self.entry[0], self.entry[1])?;
        if self.action == Rest {
            let [x, y, h] = r.anchors[self.edge];
            return (self.edge > 0 && xy == [x, y]).then_some(h);
        }
        super::pitch_height(self.pitch(), xy)
    }
    pub(super) fn valid(self, run: &Sortie) -> bool {
        let Some(r) = ROUTES.get(self.route) else {
            return false;
        };
        if (r.ice() && self.action == Rappel)
            || self.edge >= self.last()
            || !near(
                self.entry,
                r.anchors[if self.from_top { self.last() } else { 0 }],
                // A previously accepted approach to the Pilier can now
                // stand 7.23 m above its base. Keep new starts at 7 m.
                8.,
            )
        {
            return false;
        }
        if self.action == Rest {
            self.edge > 0 && here(run) == Some(r.anchors[self.edge])
        } else {
            here(run).is_some_and(|p| self.pitch().contains(p))
        }
    }
    fn protected_by(self, anchor: Option<&str>) -> bool {
        let Some((route, relay)) = anchor.and_then(|id| id.split_once(':')) else {
            return false;
        };
        matches!(self.action, Climb | Downclimb)
            && !ROUTES[self.route].ice()
            && ROUTES[self.route].id == route
            && relay
                .parse::<usize>()
                .is_ok_and(|i| i == self.edge || i == self.edge + 1)
    }

    fn choose(mut self, action: RockAction) -> Result<Self, &'static str> {
        match (self.action, action) {
            (Rest, Climb) if self.edge < self.last() => {}
            (Rest, Rappel | Downclimb) if self.edge > 0 => self.edge -= 1,
            (Climb, Downclimb) | (Downclimb, Climb) => {}
            (a, b) if a == b && (a != Rest || (self.edge > 0 && self.edge < self.last())) => {}
            _ => return Err(INVALID),
        }
        self.action = action;
        Ok(self)
    }
    fn arrived(mut self) -> Option<Self> {
        if self.action == Climb {
            self.edge += 1
        }
        self.action = Rest;
        (self.edge > 0 && self.edge < self.last()).then_some(self)
    }
}
mod approach;
impl Journey {
    /// Upper anchor of the current abseil, in game metres.
    pub fn rappel_anchor(&self) -> Option<[f64; 3]> {
        self.rock
            .filter(|w| w.action == Rappel)
            .map(|w| w.pitch().start)
    }
    /// Reuse the movement check at the entrance. At a relay the player
    /// must keep access to the retreat and belay decisions.
    pub fn entry_equipped(&self, run: &Sortie, pack: &Pack) -> Option<bool> {
        if self.on_climb() {
            return None;
        }
        let pos = here(run)?;
        let pitch = if let Some(w) = Wall::entrance(pos) {
            w.choose(if w.edge == 0 { Climb } else { Downclimb })
                .ok()?
                .pitch()
        } else {
            super::sacs::Sacs::new(pos)?.pitch()
        };
        Some(pitch.equipped(run, pack, self))
    }
    pub fn climb_blocked(
        &self,
        run: &Sortie,
        pack: &Pack,
        order: ClimbOrder,
        party: &super::Party,
    ) -> Option<String> {
        if party.size() < 2 {
            return None;
        }
        let pitch = match order {
            ClimbOrder::Rock(Rest) => return None,
            ClimbOrder::Rock(action) => self.wall(run, action).ok()?.pitch(),
            ClimbOrder::Sacs(forward) => self.sacs_pitch(run, forward).ok()?.pitch(),
        };
        let (from, left) = pitch.ready(run, pack, self).ok()?;
        let (to, _) = pitch.project(from, left, pitch.pace(run, pack, self).ok()?.0);
        party.blocked([from[0], from[1]], [to[0], to[1]])
    }
    pub fn rock_routes() -> Vec<Value> {
        ROUTES
            .iter()
            .map(|r| {
                json!({
                    "id": r.id, "name": r.name, "xy": &r.anchors[0][..2],
                    "school":r.school, "ice": r.ice(), "rope": r.rope(), "total": r.anchors.len()-1
                })
            })
            .collect()
    }
    pub fn rock_pins() -> impl Iterator<Item = (String, [f64; 2])> {
        ROUTES.iter().map(|r| {
            (
                format!("av-visit-{}", r.id),
                [r.anchors[0][0], r.anchors[0][1]],
            )
        })
    }
    pub fn climbing_rock(&self) -> bool {
        self.rock
            .is_some_and(|w| w.action == Climb && !ROUTES[w.route].ice())
    }

    pub fn handling_rope(&self) -> bool {
        self.rock
            .filter(|w| w.action != Rest)
            .and_then(|w| ROUTES.get(w.route))
            .and_then(|route| route.rope())
            .is_some()
    }
    pub fn on_climb(&self) -> bool {
        self.on_sacs() || self.rock.is_some()
    }
    /// The rendered rock can slope the other way beneath a straight pitch.
    /// Use the actual entry point, including when descending on the same line.
    pub fn pitch_slope_deg(&self) -> Option<f64> {
        let pitch = if let Some(wall) = self.rock {
            if wall.action == Rest {
                return Some(0.);
            }
            wall.pitch()
        } else {
            self.sacs?.pitch()
        };
        let [x, y, z] = pitch.start;
        let [u, v, w] = pitch.end;
        Some((w - z).atan2((u - x).hypot(v - y)).to_degrees())
    }

    pub fn climb_order(&self) -> Option<ClimbOrder> {
        self.sacs_direction()
            .map(ClimbOrder::Sacs)
            .or_else(|| self.rock.map(|w| ClimbOrder::Rock(w.action)))
    }
    /// The SQL party RPC uses the same one-metre radius. At either end the
    /// player is walking, so never persist a wall or start a log just to belay.
    pub fn belay_anchor(&self, run: &Sortie, pack: &Pack) -> Option<String> {
        let w = match self.rock {
            Some(w) if w.action == Rest && w.valid(run) => w,
            None if !self.on_sacs() => {
                let pos = here(run)?;
                let w = Wall::entrance(pos)?;
                let anchor = ROUTES[w.route].anchors[w.edge];
                if (pos[0] - anchor[0]).hypot(pos[1] - anchor[1]) > 1. {
                    return None;
                }
                w
            }
            _ => return None,
        };
        // At the summit the adjacent pitch is below the anchor.
        let adjacent = Wall {
            edge: w.edge.min(w.last() - 1),
            ..w
        };
        if ROUTES[w.route].ice()
            || self.stopped(run)
            || self.resting()
            || pack.camped()
            || self.distress_cause(run).is_some()
            || pack.busy_s() != 0
            || !adjacent.pitch().equipped(run, pack, self)
        {
            return None;
        }
        Some(format!("{}:{}", ROUTES[w.route].id, w.edge))
    }

    pub fn is_belayed(&self, anchor: Option<&str>) -> bool {
        self.rock.is_some_and(|w| w.protected_by(anchor))
    }

    /// Preview only the next ascent. A grant on the pitch below a relay
    /// must never be shown as protection for the pitch above it.
    pub fn belayed_ascent(&self, run: &Sortie, anchor: Option<&str>) -> bool {
        let Some(anchor) = anchor else {
            return false;
        };
        self.rock
            .or_else(|| Wall::entrance(here(run)?))
            .filter(|w| w.action == Rest && self.wall_closure(*w).is_none())
            .and_then(|w| w.choose(Climb).ok())
            .is_some_and(|pitch| pitch.protected_by(Some(anchor)))
    }

    /// Fraction of the current ascending pitch. Use the actual entry point
    /// just as the simulation does, including when resuming a saved position.
    pub fn rock_ascent_fraction(&self, run: &Sortie) -> Option<f64> {
        use crate::aventure::climbing::distance;
        let pitch = self.rock.filter(|w| w.action == Climb)?.pitch();
        let length = distance(pitch.start, pitch.end);
        let left = distance(here(run)?, pitch.end);
        (length > 0.).then(|| (1. - left / length).clamp(0., 1.))
    }

    pub fn rock_status(&self, run: &Sortie) -> Option<Value> {
        let w = self.rock.or_else(|| Wall::entrance(here(run)?))?;
        let r = ROUTES.get(w.route)?;
        Some(json!({
            "id": r.id, "name": r.name, "school":r.school,"schoolKit":r.school && self.school_kit, "action": w.action, "section": w.edge + usize::from(w.action != Rest),
            "pitch": (w.action != Rest).then(|| here(run).and_then(|p| w.pitch().guidance(p))),
            "total": w.last(), "rope": r.rope(), "ice": r.ice(), "closure": self.wall_closure(w)
        }))
    }
    // Finish a committed pitch, even after a weather change. Recheck at
    // each anchor and always permit a retreat from an intermediate relay.
    fn wall_closure(&self, w: Wall) -> Option<&'static str> {
        let route = &ROUTES[w.route];
        if w.action != Rest {
            return None;
        }
        if self.environment.storm {
            return Some("Accès fermé pendant l’orage ou les fortes rafales.");
        }
        if route.ice() {
            self.environment.ice_closure(route.anchors[0][2])
        } else {
            None
        }
    }

    fn wall(&self, run: &Sortie, action: RockAction) -> Result<Wall, &'static str> {
        if self.on_sacs() || self.waiting() {
            return Err(INVALID);
        }
        let w = if let Some(w) = self.rock {
            if !w.valid(run) {
                return Err(INVALID);
            }
            w
        } else {
            Wall::entrance(here(run).ok_or(INVALID)?).ok_or(INVALID)?
        };
        if ROUTES[w.route].ice() && action == Rappel {
            return Err("Pas de rappel sur cette cascade fictive. Choisis la désescalade.");
        }
        let next = w.choose(action)?;
        if self.rock.is_none() || action == Climb {
            if let Some(reason) = self.wall_closure(w) {
                return Err(reason);
            }
        }
        Ok(next)
    }
    pub fn check_climb(
        &self,
        run: &Sortie,
        pack: &Pack,
        order: ClimbOrder,
    ) -> Result<(), &'static str> {
        match order {
            ClimbOrder::Sacs(f) => self.check_sacs(run, pack, f),
            ClimbOrder::Rock(action) => {
                let w = self.wall(run, action)?;
                if action != Rest {
                    w.pitch().ready(run, pack, self).map_err(|b| reason(b, w))?;
                }
                Ok(())
            }
        }
    }
    pub fn step_climb(
        &mut self,
        run: &mut Sortie,
        pack: &mut Pack,
        order: ClimbOrder,
        following: bool,
    ) -> Result<Progress, &'static str> {
        self.step_with_belay(run, pack, order, following, None)
    }

    pub fn step_with_belay(
        &mut self,
        run: &mut Sortie,
        pack: &mut Pack,
        order: ClimbOrder,
        following: bool,
        anchor: Option<&str>,
    ) -> Result<Progress, &'static str> {
        let action = match order {
            ClimbOrder::Sacs(f) => return self.step_sacs(run, pack, f, following),
            ClimbOrder::Rock(a) => a,
        };
        let w = self.wall(run, action)?;
        let pos = here(run).ok_or(INVALID)?;
        let name = ROUTES[w.route].name;
        if action == Rest {
            let out = self.hold(run, pack, following, pos)?;
            self.log_climb(name, run.scene_unix_s(), action, &out, false);
            return Ok(out);
        }
        let pitch = w.pitch();
        if self.rock.is_some()
            && (self.stopped(run) || pack.busy_s() > 0 || run.rt.standing_still())
        {
            let out = self.hold(run, pack, following, pitch.end)?;
            self.log_climb(name, run.scene_unix_s(), action, &out, false);
            return Ok(out);
        }
        self.strict_segment(run, [pos[0], pos[1]], [pitch.end[0], pitch.end[1]])
            .map_err(|_| "Passage fermé.")?;
        self.environment.belayed = w.protected_by(anchor);
        let result = pitch.advance(run, pack, self, following);
        self.environment.belayed = false;
        let out = result.map_err(|b| reason(b, w))?;
        let next = if out.remaining_3d_m == 0. {
            w.arrived()
        } else {
            Some(w)
        };
        self.log_climb(
            name,
            run.scene_unix_s(),
            action,
            &out,
            next.is_some_and(|cursor| cursor.action == Rest),
        );
        if next.is_none() {
            self.climb_log.exit(w.from_top, action == Climb);
        }
        self.rock = next;
        Ok(out)
    }
}
fn reason(b: Block, w: Wall) -> &'static str {
    match b {
        Block::Equipment if ROUTES[w.route].school => {
            "Libère tes deux mains. Si tu n’as pas de kit, le gardien peut t’en prêter un gratuitement."
        }
        Block::Equipment if ROUTES[w.route].ice() => {
            "Vérifie le kit Glace raide dans ton sac et le piolet en main."
        }
        Block::Equipment => "Vérifie le kit, la longueur de corde et tes mains libres dans le sac.",
        Block::Unavailable => "Termine d’abord l’action en cours.",
        _ => INVALID,
    }
}
#[cfg(test)]
mod tests {
    mod balance;
    mod off_route;
    use super::*;
    use crate::{
        aventure::{self, Journey},
        sortie::sim::SimWeather,
    };
    use serde_json::json;
    const NOW: f64 = 1_798_675_200.;

    fn start(at: [f64; 3], rope: &str) -> (Journey, Sortie, Pack) {
        equipped(
            at,
            &[
                "sac-expedition-50",
                "casque-escalade",
                "baudrier-club",
                "assureur-descendeur",
                "mousquetons-vis",
                "degaines-6",
                "chaussons-escalade",
                rope,
            ],
        )
    }

    fn equipped(at: [f64; 3], kit: &[&str]) -> (Journey, Sortie, Pack) {
        let mut run = aventure::start(at, NOW, SimWeather::None);
        let mut pack = Pack::default();
        let mut drops = 50_000;
        for id in kit {
            pack.apply(
                &mut run,
                &mut drops,
                Some("refuge:way/220270171"),
                false,
                &json!({"op":"buy","id":id}),
            )
            .unwrap();
        }
        (Journey::new_adventure(), run, pack)
    }

    fn resume(j: &mut Journey, run: &mut Sortie, pack: &mut Pack) {
        let state = serde_json::to_string(&(&*j, aventure::save(run, &Default::default()), &*pack))
            .unwrap();
        let (journey, snapshot, bag) = serde_json::from_str(&state).unwrap();
        *j = journey;
        *run = aventure::restore(snapshot, NOW, SimWeather::None).unwrap();
        *pack = bag;
        pack.attach(run).unwrap();
        assert!(j.valid(run));
    }

    fn travel(j: &mut Journey, run: &mut Sortie, pack: &mut Pack, action: RockAction) {
        for _ in 0..1500 {
            if j.waiting() {
                let question = j.incident();
                let response = question["choices"][0]["id"].as_str().unwrap();
                j.decide(run, pack, response).unwrap();
            }
            j.step_climb(run, pack, ClimbOrder::Rock(action), false)
                .unwrap();
            if j.rock.is_none_or(|w| w.action == Rest) {
                return;
            }
        }
        panic!("missing anchor");
    }
    #[test]
    fn old_ground_pilier_approach_is_valid_only_for_a_climb_already_started() {
        let route = ROUTES.iter().position(|r| r.id == "pilier").unwrap();
        // 3.99 m from the base. The elevation difference rose from 5.56
        // to 7.20 m while this approach and all anchor XYs stayed put.
        let mut wall = Wall {
            route,
            entry: [-490.12081, 5338.50901, 1862.546],
            from_top: false,
            edge: 0,
            action: Climb,
        };
        let [a, b, _] = wall.entry;
        let [u, v, _] = wall.pitch().end;
        let [x, y] = [(a + u) / 2., (b + v) / 2.];
        let h = wall.resume_height([x, y], |_, _| Some(1859.514)).unwrap();
        let (_, run, _) = equipped([x, y, h], &[]);
        assert!(wall.valid(&run));
        assert!(Wall::entrance(wall.entry).is_none());
        assert!(wall
            .resume_height([x + 1., y], |_, _| Some(1859.514))
            .is_none());
    }

    #[test]
    fn prairie_ascent_uses_actual_pitch_and_resumes_from_position() {
        let route = ROUTES.iter().find(|r| r.id == "prairie").unwrap();
        let mut start = route.anchors[0];
        start[1] += 2.;
        let (mut j, mut run, mut pack) = equipped(start, &[]);
        j.school_kit = true;
        let status = j.rock_status(&run).unwrap();
        assert_eq!(status["id"], "prairie");
        assert_eq!(status["section"], 0);
        assert!(j.rock_ascent_fraction(&run).is_none());
        j.step_climb(&mut run, &mut pack, ClimbOrder::Rock(Climb), false)
            .unwrap();
        let fraction = j.rock_ascent_fraction(&run).unwrap();
        let pitch = &j.rock_status(&run).unwrap()["pitch"];
        assert!(fraction > 0. && fraction < 1.);
        assert_eq!(
            fraction,
            1. - pitch["left"].as_f64().unwrap() / pitch["length"].as_f64().unwrap()
        );
        resume(&mut j, &mut run, &mut pack);
        assert!((j.rock_ascent_fraction(&run).unwrap() - fraction).abs() < 1e-8);
        travel(&mut j, &mut run, &mut pack, Downclimb);
        assert!(j.rock_ascent_fraction(&run).is_none());
        assert_eq!(here(&run), Some(start));
    }

    #[test]
    fn school_loan_is_free_scoped_and_survives_pitch_resume() {
        let hut = crate::aventure_atlas::FIRST_HUT;
        for r in ROUTES.iter().filter(|r| r.school) {
            let (mut j, mut run, mut pack) = equipped(r.anchors[0], &[]);
            let before = serde_json::to_value(&pack).unwrap();
            let balance = j.drops;
            let order = ClimbOrder::Rock(Climb);
            assert!(j.check_climb(&run, &pack, order).is_err());
            let request = json!({"op":"school-kit","reserve":true});
            assert!(pack
                .perform(&mut run, &mut j, None, None, false, &request)
                .is_err());
            assert!(!j.school_kit);
            pack.perform(
                &mut run,
                &mut j,
                Some(&Default::default()),
                Some(hut),
                false,
                &request,
            )
            .unwrap();
            assert_eq!(j.drops, balance);
            assert_eq!(serde_json::to_value(&pack).unwrap(), before);
            for route in ROUTES {
                let plan = j.wall_plan(&run, &pack, route.id).unwrap();
                assert_eq!(plan["equipped"], route.school);
            }
            for action in [Climb, Rappel] {
                for _ in 1..r.anchors.len() {
                    j.step_climb(&mut run, &mut pack, ClimbOrder::Rock(action), false)
                        .unwrap();
                    resume(&mut j, &mut run, &mut pack);
                    travel(&mut j, &mut run, &mut pack, action);
                }
            }
            assert_eq!(here(&run), Some(r.anchors[0]));
            j.enter_hut(&mut run, &mut pack, hut).unwrap();
            assert!(!j.school_kit);
        }
    }

    #[test]
    fn school_loan_still_requires_free_hands() {
        let r = ROUTES.iter().find(|r| r.school).unwrap();
        let bar = "clif-bar-chocolate-chip";
        let (mut j, mut run, mut pack) = equipped(r.anchors[0], &["sac-rando-20", bar]);
        j.school_kit = true;
        let hut = Some(crate::aventure_atlas::FIRST_HUT);
        pack.perform(
            &mut run,
            &mut j,
            None,
            hut,
            false,
            &json!({"op":"move","id":bar,"slot":"hand","side":"left"}),
        )
        .unwrap();
        assert_eq!(pack.hands()[0], Some(bar));
        assert_eq!(j.entry_equipped(&run, &pack), Some(false));
        assert_eq!(j.wall_plan(&run, &pack, r.id).unwrap()["equipped"], false);
    }

    #[test]
    fn endpoint_belay_checks_distance_kit_and_adjacent_pitch_in_both_directions() {
        for r in ROUTES {
            let last = r.anchors.len() - 1;
            for index in [0, last] {
                let key = format!("{}:{}", r.id, index);
                let mut pos = r.anchors[index];
                pos[0] += 1.;
                let (j, run, pack) = start(pos, "corde-escalade-60");
                assert_eq!(
                    j.belay_anchor(&run, &pack),
                    (!r.ice()).then_some(key.clone())
                );
                assert_eq!(j.belay_anchor(&run, &Pack::default()), None);
                assert!(!j.on_climb());
                assert_eq!(j.climb_history(), json!([]));
                pos[0] += 0.01;
                let (j, run, pack) = start(pos, "corde-escalade-60");
                assert!(j.rock_status(&run).is_some());
                assert_eq!(j.belay_anchor(&run, &pack), None);
                let wall = Wall::entrance(r.anchors[index]).unwrap();
                for edge in 0..last {
                    for action in [Climb, Downclimb, Rappel, Rest] {
                        let pitch = Wall {
                            edge,
                            action,
                            ..wall
                        };
                        let expected = !r.ice()
                            && matches!(action, Climb | Downclimb)
                            && (index == edge || index == edge + 1);
                        assert_eq!(pitch.protected_by(Some(&key)), expected);
                    }
                }
            }
        }
    }

    #[test]
    fn belay_requires_an_occupied_relay_and_an_adjacent_rock_pitch() {
        let (mut j, mut run, mut pack) = start(ROUTES[1].anchors[0], "corde-escalade-60");
        assert_eq!(j.belay_anchor(&run, &pack).as_deref(), Some("pilier:0"));
        assert!(j.belayed_ascent(&run, Some("pilier:0")));
        assert!(!j.belayed_ascent(&run, None));
        j.step_climb(&mut run, &mut pack, ClimbOrder::Rock(Climb), true)
            .unwrap();
        assert!(j.is_belayed(Some("pilier:1")));
        assert!(j.is_belayed(Some("pilier:0")));
        for other in ["dalles:1", "pilier:2", "pilier:3"] {
            assert!(!j.is_belayed(Some(other)));
        }
        travel(&mut j, &mut run, &mut pack, Climb);
        assert_eq!(j.belay_anchor(&run, &pack).as_deref(), Some("pilier:1"));
        assert_eq!(j.belay_anchor(&run, &Pack::default()), None);
        assert!(!j.is_belayed(Some("pilier:1")));
        assert!(!j.belayed_ascent(&run, Some("pilier:0")));
        assert!(j.belayed_ascent(&run, Some("pilier:2")));
        let w = j.rock.unwrap();
        assert!(w.choose(Downclimb).unwrap().protected_by(Some("pilier:1")));
        assert!(!w.choose(Rappel).unwrap().protected_by(Some("pilier:1")));
        j.step_with_belay(
            &mut run,
            &mut pack,
            ClimbOrder::Rock(Climb),
            true,
            Some("pilier:1"),
        )
        .unwrap();
        assert_eq!(j.belay_anchor(&run, &pack), None);
        assert!(j.is_belayed(Some("pilier:1")));
        assert!(j.is_belayed(Some("pilier:2")));
        assert!(!j.environment.belayed);
        assert!(!serde_json::to_string(&j).unwrap().contains("belayed"));
    }

    #[test]
    fn wall_benchmark() {
        for route in ROUTES {
            let (mut j, mut run, mut pack) = if route.ice() {
                equipped(route.anchors[0], ICE_KIT)
            } else {
                start(route.anchors[0], "corde-escalade-60")
            };
            if route.ice() {
                weather(&mut j, &mut run, WINTER, Some(1400.));
            }
            let before = serde_json::to_value(&j).unwrap();
            let plan = j.wall_plan(&run, &pack, route.id).unwrap();
            assert_eq!(plan["equipped"], true);
            assert_eq!(before, serde_json::to_value(&j).unwrap());
            let mut timings = vec![];
            for action in [Climb, if route.ice() { Downclimb } else { Rappel }] {
                let t = run.clock_s;
                for _ in 0..12000 {
                    j.step_climb(&mut run, &mut pack, ClimbOrder::Rock(action), true)
                        .unwrap();
                    assert_eq!(
                        j.rappel_anchor().is_some(),
                        action == Rappel
                            && matches!(j.climb_order(), Some(ClimbOrder::Rock(Rappel)))
                    );
                    assert_eq!(
                        j.handling_rope(),
                        !route.ice()
                            && matches!(
                                j.climb_order(),
                                Some(ClimbOrder::Rock(Climb | Rappel | Downclimb))
                            )
                    );
                    if !j.on_climb() {
                        break;
                    }
                }
                assert!(!j.on_climb() && !j.waiting());
                timings.push(run.clock_s - t);
            }
            let estimate = plan["seconds"].as_f64().unwrap();
            let ratio = timings[0] as f64 / estimate;
            eprintln!(
                "{} estimate={estimate}s ascent={}s descent={}s",
                route.id, timings[0], timings[1]
            );
            assert!((0.85..1.15).contains(&ratio));
            if route.ice() {
                assert!(timings[1] > timings[0]);
            } else {
                assert!(timings[1] > 0 && timings[1] < timings[0]);
            }
            // Downclimbing earns the return leg on ice. Rappelling earns
            // rope practice but no extra rock metres.
            let length = route
                .anchors
                .windows(2)
                .map(|p| crate::aventure::climbing::distance(p[0], p[1]))
                .sum::<f64>();
            let (skill, metres) = if route.ice() {
                (1, 2. * length)
            } else {
                (0, length)
            };
            assert_eq!(
                j.ui(&run)["mountainSkills"][skill]["value"].as_f64(),
                Some(metres.floor()),
                "{}",
                route.id
            );
        }
    }

    #[test]
    fn taut_rope_only_blocks_motion_away_from_partner() {
        let at = ROUTES[0].anchors[0];
        let (j, run, pack) = start(at, "corde-escalade-60");
        let mut party = crate::aventure::Party::default();
        for offset in [30., -30.] {
            party.update(&json!({"self":"1","members":[{"id":"0","x":at[0]+offset,"y":at[1]},{"id":"1","x":at[0],"y":at[1]}],"rope":30.,"confirmed":true}));
            assert_eq!(
                j.climb_blocked(&run, &pack, ClimbOrder::Rock(Climb), &party)
                    .is_some(),
                offset > 0.
            );
            assert_eq!(run.clock_s, 0);
        }
    }

    #[test]
    fn routes_stop_at_each_anchor_and_resume_both_ways() {
        for r in ROUTES.iter().filter(|r| !r.ice()) {
            let (mut j, mut run, mut pack) = start(r.anchors[0], "corde-escalade-60");
            for (action, indices) in [
                (Climb, (1..r.anchors.len()).collect::<Vec<_>>()),
                (Rappel, (0..r.anchors.len() - 1).rev().collect()),
            ] {
                for i in indices {
                    j.step_climb(&mut run, &mut pack, ClimbOrder::Rock(action), false)
                        .unwrap();
                    resume(&mut j, &mut run, &mut pack);
                    assert!(!j.climb_allows("move"));
                    for a in [Rest, if action == Climb { Rappel } else { Climb }] {
                        assert!(j
                            .step_climb(&mut run, &mut pack, ClimbOrder::Rock(a), false)
                            .is_err());
                    }
                    travel(&mut j, &mut run, &mut pack, action);
                    assert_eq!(here(&run), Some(r.anchors[i]));
                    assert_eq!(j.belay_anchor(&run, &pack), Some(format!("{}:{}", r.id, i)));
                    if i != 0 && i != r.anchors.len() - 1 {
                        resume(&mut j, &mut run, &mut pack);
                        let clock = run.clock_s;
                        let order = j.climb_order().unwrap();
                        let out = j.step_climb(&mut run, &mut pack, order, false).unwrap();
                        assert_eq!(out.travelled_3d_m, 0.);
                        assert_eq!(run.clock_s, clock + 1);
                        assert_eq!(here(&run), Some(r.anchors[i]));
                    }
                }
                assert!(!j.on_climb());
                let history = j.climb_history();
                let p = &history[0];
                assert_eq!(p["route"], r.name);
                assert_eq!(p["partial"], false);
                assert_eq!(
                    p["outcome"],
                    if action == Climb { "ascent" } else { "descent" }
                );
                assert_eq!(p["relays"], r.anchors.len() - 2);
                assert_eq!(p["relayS"], r.anchors.len() - 2);
                let length: f64 = r
                    .anchors
                    .windows(2)
                    .map(|w| crate::aventure::climbing::distance(w[0], w[1]))
                    .sum();
                let key = if action == Climb { "climbM" } else { "rappelM" };
                assert!((p[key].as_f64().unwrap() - length).abs() < 1e-6);
            }
            let h = j.climb_history();
            assert_eq!(h.as_array().unwrap().len(), 2);
            assert_eq!(
                h[0]["seconds"].as_u64().unwrap() + h[1]["seconds"].as_u64().unwrap(),
                u64::from(run.clock_s)
            );
        }
    }

    #[test]
    fn legacy_checkpoint_and_rescue_only_log_committed_steps() {
        let base = ROUTES[0].anchors[0];
        let (mut j, mut run, mut pack) = start(base, "corde-escalade-40");
        let order = ClimbOrder::Rock(Climb);
        assert!(j
            .step_climb(&mut run, &mut Pack::default(), order, false)
            .is_err());
        assert_eq!(j.climb_revision(), 0);
        j.step_climb(&mut run, &mut pack, order, false).unwrap();
        let mut old = serde_json::to_value(&j).unwrap();
        old.as_object_mut().unwrap().remove("climb_log");
        old.as_object_mut().unwrap().remove("school_kit");
        j = serde_json::from_value(old).unwrap();
        assert!(!j.school_kit);
        j.school_kit = true;
        assert!(j.valid(&run));
        let step = j.step_climb(&mut run, &mut pack, order, false).unwrap();
        assert_eq!(j.climb_history(), json!([]));
        assert!(j.rescue_free(&mut run, base));
        assert!(!j.school_kit);
        assert_eq!(j.climb_revision(), 1);
        let h = j.climb_history();
        assert_eq!(h[0]["partial"], true);
        assert_eq!(h[0]["outcome"], "interrupted");
        assert_eq!(h[0]["seconds"], 1);
        assert_eq!(h[0]["climbM"], step.travelled_3d_m);
    }

    #[test]
    fn reject_short_rope_wrong_anchor_and_corrupt_saves() {
        for r in ROUTES.iter().filter(|r| !r.ice()) {
            let (mut j, mut run, mut pack) = start(r.anchors[0], "corde-escalade-40");
            for a in [Rest, Rappel, Downclimb] {
                assert!(j
                    .step_climb(&mut run, &mut pack, ClimbOrder::Rock(a), false)
                    .is_err());
            }
            let step = j.step_climb(&mut run, &mut pack, ClimbOrder::Rock(Climb), false);
            if r.rope() != Some(40) {
                assert!(step.is_err());
                continue;
            }
            step.unwrap();
            let w = j.rock.unwrap();
            for bad in [
                Wall {
                    route: usize::MAX,
                    ..w
                },
                Wall {
                    edge: usize::MAX,
                    ..w
                },
                Wall { action: Rest, ..w },
            ] {
                assert!(!bad.valid(&run));
            }
            travel(&mut j, &mut run, &mut pack, Downclimb);
            assert_eq!(here(&run), Some(r.anchors[0]));
        }
    }

    const WINTER: f64 = 1_767_268_800.;
    fn weather(j: &mut Journey, run: &mut Sortie, scene: f64, level: Option<f64>) {
        let mut wx = aventure::climate::simulation(scene);
        if let SimWeather::Fixed { values, .. } = &mut wx {
            values.freezing_level_m = level;
            values.code = 0;
            values.gust_kmh = 10.;
        }
        aventure::refresh(run, scene, wx);
        j.prepare(run, 3, 1);
    }
    const ICE_KIT: &[&str] = &[
        "sac-alpinisme-35",
        "casque-escalade",
        "baudrier",
        "petzl-summit-evo-52",
        "simond-makalu-12-auto",
    ];

    #[test]
    fn ice_needs_winter_frost_and_active_kit_at_both_ends() {
        let r = ROUTES.iter().find(|r| r.ice()).unwrap();
        for (i, action) in [(0, Climb), (r.anchors.len() - 1, Downclimb)] {
            let (mut j, mut run, mut pack) = equipped(r.anchors[i], ICE_KIT);
            for (scene, level) in [
                (WINTER, None),
                (WINTER, Some(3000.)),
                (WINTER + 180. * 86400., Some(0.)),
            ] {
                weather(&mut j, &mut run, scene, level);
                assert!(j.rock_status(&run).unwrap()["closure"].is_string());
                assert!(j
                    .step_climb(&mut run, &mut pack, ClimbOrder::Rock(action), false)
                    .is_err());
                assert!(!j.on_climb());
            }
            weather(&mut j, &mut run, WINTER, Some(1400.));
            j.environment.storm = true;
            assert!(j
                .check_climb(&run, &pack, ClimbOrder::Rock(action))
                .is_err());
            j.environment.storm = false;
            assert!(j
                .check_climb(&run, &Pack::default(), ClimbOrder::Rock(action))
                .is_err());
            assert!(j
                .check_climb(&run, &pack, ClimbOrder::Rock(Rappel))
                .is_err());
            assert_eq!(run.clock_s, 0);
            travel(&mut j, &mut run, &mut pack, action);
            travel(&mut j, &mut run, &mut pack, action);
            assert!(!j.on_climb());
            assert_eq!(here(&run), Some(r.anchors[r.anchors.len() - 1 - i]));
            assert_eq!(j.climb_history()[0]["route"], r.name);
        }
    }

    #[test]
    fn thaw_allows_finishing_pitch_and_retreat_after_reload() {
        let r = ROUTES.iter().find(|r| r.ice()).unwrap();
        let (mut j, mut run, mut pack) = equipped(r.anchors[0], ICE_KIT);
        weather(&mut j, &mut run, WINTER, Some(1700.));
        j.step_climb(&mut run, &mut pack, ClimbOrder::Rock(Climb), false)
            .unwrap();
        resume(&mut j, &mut run, &mut pack);
        weather(&mut j, &mut run, WINTER, Some(3000.));
        travel(&mut j, &mut run, &mut pack, Climb);
        assert_eq!(here(&run), Some(r.anchors[1]));
        resume(&mut j, &mut run, &mut pack);
        j.prepare(&mut run, 3, 1);
        for action in [Climb, Rappel] {
            assert!(j
                .step_climb(&mut run, &mut pack, ClimbOrder::Rock(action), false)
                .is_err());
        }
        j.step_climb(&mut run, &mut pack, ClimbOrder::Rock(Rest), false)
            .unwrap();
        travel(&mut j, &mut run, &mut pack, Downclimb);
        assert_eq!(here(&run), Some(r.anchors[0]));
    }
}
