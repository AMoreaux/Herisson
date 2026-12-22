//! Fictional routes. Anchors use the level 4 Maladeta DEM in game coordinates.
//! The client sends only an action. Position determines the route and pitch.
use super::{sacs::here, Journey, Sortie};
use crate::aventure::{
    climbing::{Block, Pitch, Progress},
    pack::{Pack, Technique},
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

struct Route {
    id: &'static str,
    name: &'static str,
    rope: u16,
    difficulty: f64,
    anchors: &'static [[f64; 3]],
}

const ROUTES: &[Route] = &[
    Route {
        id: "dalles",
        name: "Les Dalles claires",
        rope: 40,
        difficulty: 0.45,
        anchors: &[
            [2576.92, 5589.85, 1727.25],
            [2566.92, 5589.85, 1738.68],
            [2556.92, 5589.85, 1750.60],
        ],
    },
    Route {
        id: "pilier",
        name: "Le Pilier roux",
        rope: 60,
        difficulty: 0.75,
        anchors: &[
            [-487.02, 5341.02, 1856.99],
            [-494.02, 5334.02, 1870.81],
            [-501.02, 5327.02, 1884.56],
            [-508.02, 5320.02, 1898.21],
        ],
    },
];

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
fn near(p: [f64; 3], a: [f64; 3]) -> bool {
    (p[0] - a[0]).hypot(p[1] - a[1]) <= 4. && (p[2] - a[2]).abs() <= 7.
}
impl Wall {
    fn entrance(entry: [f64; 3]) -> Option<Self> {
        ROUTES.iter().enumerate().find_map(|(route, r)| {
            let last = r.anchors.len() - 1;
            let from_top = near(entry, r.anchors[last]);
            (from_top || near(entry, r.anchors[0])).then_some(Self {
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
            technique: if self.action == Rappel {
                Technique::Rappel
            } else {
                Technique::EquippedRock
            },
            difficulty: r.difficulty,
            required_rope_m: r.rope,
        }
    }
    pub(super) fn valid(self, run: &Sortie) -> bool {
        let Some(r) = ROUTES.get(self.route) else {
            return false;
        };
        if self.edge >= self.last()
            || !near(
                self.entry,
                r.anchors[if self.from_top { self.last() } else { 0 }],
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
impl Journey {
    pub fn rock_routes() -> Vec<Value> {
        ROUTES
            .iter()
            .map(|r| {
                json!({
                    "id": r.id, "name": r.name, "xy": &r.anchors[0][..2],
                    "rope": r.rope, "total": r.anchors.len()-1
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
    pub fn on_climb(&self) -> bool {
        self.on_sacs() || self.rock.is_some()
    }
    pub fn climb_order(&self) -> Option<ClimbOrder> {
        self.sacs_direction()
            .map(ClimbOrder::Sacs)
            .or_else(|| self.rock.map(|w| ClimbOrder::Rock(w.action)))
    }
    pub fn rock_status(&self, run: &Sortie) -> Option<Value> {
        let w = self.rock.or_else(|| Wall::entrance(here(run)?))?;
        let r = ROUTES.get(w.route)?;
        Some(json!({
            "name": r.name, "action": w.action, "section": w.edge + usize::from(w.action != Rest),
            "total": w.last(), "rope": r.rope
        }))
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
            if self.environment.storm {
                return Err("Accès fermé pendant l’orage ou les fortes rafales.");
            }
            Wall::entrance(here(run).ok_or(INVALID)?).ok_or(INVALID)?
        };
        w.choose(action)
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
                    w.pitch().ready(run, pack, self).map_err(reason)?;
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
        let action = match order {
            ClimbOrder::Sacs(f) => return self.step_sacs(run, pack, f, following),
            ClimbOrder::Rock(a) => a,
        };
        let w = self.wall(run, action)?;
        let pos = here(run).ok_or(INVALID)?;
        if action == Rest {
            return self.hold(run, pack, following, pos);
        }
        let pitch = w.pitch();
        if self.rock.is_some()
            && (self.stopped(run) || pack.busy_s() > 0 || run.rt.standing_still())
        {
            return self.hold(run, pack, following, pitch.end);
        }
        self.strict_segment(run, [pos[0], pos[1]], [pitch.end[0], pitch.end[1]])
            .map_err(|_| "Passage fermé.")?;
        let out = pitch.advance(run, pack, self, following).map_err(reason)?;
        self.rock = if out.remaining_3d_m == 0. {
            w.arrived()
        } else {
            Some(w)
        };
        Ok(out)
    }
}
fn reason(b: Block) -> &'static str {
    match b {
        Block::Equipment => "Vérifie le kit, la longueur de corde et tes mains libres dans le sac.",
        Block::Unavailable => "Termine d’abord l’action en cours.",
        _ => INVALID,
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        aventure::{self, Journey},
        sortie::sim::SimWeather,
    };
    use serde_json::json;
    const NOW: f64 = 1_798_675_200.;

    fn start(at: [f64; 3], rope: &str) -> (Journey, Sortie, Pack) {
        let mut run = aventure::start(at, NOW, SimWeather::None);
        let mut pack = Pack::default();
        let mut drops = 50_000;
        for id in [
            "sac-expedition-50",
            "casque-escalade",
            "baudrier-club",
            "assureur-descendeur",
            "mousquetons-vis",
            "degaines-6",
            "chaussons-escalade",
            rope,
        ] {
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
            j.step_climb(run, pack, ClimbOrder::Rock(action), false)
                .unwrap();
            if j.rock.is_none_or(|w| w.action == Rest) {
                return;
            }
        }
        panic!("missing anchor");
    }
    #[test]
    fn routes_stop_at_each_anchor_and_resume_both_ways() {
        for r in ROUTES {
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
            }
        }
    }
    #[test]
    fn reject_short_rope_wrong_anchor_and_corrupt_saves() {
        for (i, r) in ROUTES.iter().enumerate() {
            let (mut j, mut run, mut pack) = start(r.anchors[0], "corde-escalade-40");
            for a in [Rest, Rappel, Downclimb] {
                assert!(j
                    .step_climb(&mut run, &mut pack, ClimbOrder::Rock(a), false)
                    .is_err());
            }
            let step = j.step_climb(&mut run, &mut pack, ClimbOrder::Rock(Climb), false);
            if i == 1 {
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
}
