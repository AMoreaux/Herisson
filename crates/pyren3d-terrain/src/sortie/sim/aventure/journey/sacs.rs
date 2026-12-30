//! Sacs, OSM way 379620529 (© OpenStreetMap contributors, ODbL).
//! Ordered vertices from assets/trails.geojson, projected in metres by
//! conditions/extract.py and anchored on the permanent Adventure surface.
//! Never accept a destination, distance or elevation from the player.
use super::{Journey, RockAction, Sortie};
use crate::aventure::{
    climbing::{Block, Pitch, Progress},
    pack::{Pack, Technique},
};
use serde::{Deserialize, Serialize};

use super::routes::{SACS_DIFFICULTY, SACS_LINE as LINE, SACS_NAME};

const LAST: usize = LINE.len() - 1;
const ENTRY_M: f64 = 6.;
const AWAY: &str = "Rejoins le pied ou la sortie de la via ferrata de Sacs.";
const KIT: &str = "Sacs · Porte le casque et le baudrier, garde la longe de via ferrata dans le sac et libère tes mains.";

/// Keep the first metre continuous even if the walk ended just beside the cable.
#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub(super) struct Sacs {
    entry: [f64; 3],
    from_top: bool,
    edge: usize,
    forward: bool,
}

pub(super) fn here(run: &Sortie) -> Option<[f64; 3]> {
    run.samples
        .last()
        .or(run.origin.as_ref())
        .map(|s| [s.x, s.y, s.h])
}

fn near(a: [f64; 3], b: [f64; 3]) -> bool {
    (a[0] - b[0]).hypot(a[1] - b[1]) <= ENTRY_M && (a[2] - b[2]).abs() <= 15.
}

impl Sacs {
    pub(super) fn new(entry: [f64; 3]) -> Option<Self> {
        let from_top = near(entry, LINE[LAST]);
        if !from_top && !near(entry, LINE[0]) {
            return None;
        }
        Some(Self {
            entry,
            from_top,
            edge: if from_top { LAST - 1 } else { 0 },
            forward: !from_top,
        })
    }

    fn node(self, n: usize) -> [f64; 3] {
        let entry_index = if self.from_top { LAST } else { 0 };
        if n == entry_index {
            self.entry
        } else {
            LINE[n]
        }
    }

    pub(super) fn pitch(self) -> Pitch {
        let a = self.node(self.edge);
        let b = self.node(self.edge + 1);
        let (start, end) = if self.forward { (a, b) } else { (b, a) };
        Pitch {
            start,
            end,
            technique: Technique::ViaFerrata,
            school: false,
            required_rope_m: 0,
            difficulty: SACS_DIFFICULTY,
        }
    }

    pub(super) fn resume_height(
        &mut self,
        xy: [f64; 2],
        ground: impl FnOnce(f64, f64) -> Option<f64>,
    ) -> Option<f64> {
        if self.edge >= LAST {
            return None;
        }
        self.entry[2] = ground(self.entry[0], self.entry[1])?;
        super::pitch_height(self.pitch(), xy)
    }

    pub(super) fn valid(self, run: &Sortie) -> bool {
        self.edge < LAST
            && near(self.entry, LINE[if self.from_top { LAST } else { 0 }])
            && here(run).is_some_and(|p| self.pitch().contains(p))
    }

    fn next(self) -> Option<Self> {
        let edge = if self.forward {
            self.edge + 1
        } else {
            self.edge.checked_sub(1)?
        };
        (edge < LAST).then_some(Self { edge, ..self })
    }
}

impl Journey {
    pub(super) fn hold(
        &mut self,
        run: &mut Sortie,
        pack: &mut Pack,
        following: bool,
        end: [f64; 3],
    ) -> Result<Progress, &'static str> {
        let position = here(run).ok_or(AWAY)?;
        let step = self.step_at_site(
            run,
            crate::sortie::sim::ManualInput {
                pos: position,
                moved_m: 0.,
                slope: 0.,
                difficulty: None,
                surface: crate::physio::model::Surface::Rock,
                boost: false,
            },
            following,
            None,
        );
        if step.frame.is_none() {
            return Err("Arrêt en paroi.");
        }
        pack.tick(run);
        Ok(Progress {
            position,
            step,
            travelled_3d_m: 0.,
            remaining_3d_m: super::super::climbing::distance(position, end),
        })
    }
    pub(super) fn sacs_pitches() -> Vec<Pitch> {
        (0..LAST)
            .map(|edge| {
                Sacs {
                    entry: LINE[0],
                    edge,
                    forward: true,
                    from_top: false,
                }
                .pitch()
            })
            .collect()
    }
    pub const SACS_NAME: &'static str = SACS_NAME;
    pub const SACS_START: [f64; 2] = [LINE[0][0], LINE[0][1]];

    pub fn on_sacs(&self) -> bool {
        self.sacs.is_some()
    }

    pub fn sacs_direction(&self) -> Option<bool> {
        self.sacs.map(|s| s.forward)
    }

    pub fn climb_allows(&self, op: &str) -> bool {
        !self.on_climb()
            || matches!(
                op,
                "decide" | "eat" | "drink" | "light" | "battery" | "blanket" | "pin" | "ghost"
            )
    }

    /// The HUD only offers boarding at either endpoint. Order along the
    /// cable matters, including the two descending segments near the top.
    pub fn sacs_status(&self, run: &Sortie) -> Option<serde_json::Value> {
        let path = self.sacs.or_else(|| Sacs::new(here(run)?))?;
        Some(
            serde_json::json!({"active":self.on_sacs(),"forward":path.forward,
            "pitch":self.on_sacs().then(|| here(run).and_then(|p| path.pitch().guidance(p))),
            "closed":!self.on_sacs() && self.environment.storm,
            "section":path.edge+1,"total":LAST}),
        )
    }

    pub(super) fn sacs_pitch(&self, run: &Sortie, forward: bool) -> Result<Sacs, &'static str> {
        if self.rock.is_some() {
            return Err(AWAY);
        }
        let mut path = if let Some(active) = self.sacs {
            active
        } else {
            if self.environment.storm {
                return Err("Sacs · Accès fermé pendant l’orage ou les fortes rafales.");
            }
            let start = Sacs::new(here(run).ok_or(AWAY)?).ok_or(AWAY)?;
            if start.forward != forward {
                return Err(AWAY);
            }
            start
        };
        path.forward = forward;
        if !path.valid(run) {
            return Err(AWAY);
        }
        if Some(path.pitch().end) == here(run) {
            path = path.next().ok_or(AWAY)?;
        }
        Ok(path)
    }

    pub fn check_sacs(&self, run: &Sortie, pack: &Pack, forward: bool) -> Result<(), &'static str> {
        let path = self.sacs_pitch(run, forward)?;
        path.pitch().decision(run, pack, self).map_err(reason)?;
        Ok(())
    }

    /// Every committed order consumes exactly one simulation and pack tick.
    pub fn step_sacs(
        &mut self,
        run: &mut Sortie,
        pack: &mut Pack,
        forward: bool,
        following: bool,
    ) -> Result<Progress, &'static str> {
        let path = self.sacs_pitch(run, forward)?;
        let pitch = path.pitch();
        let [x, y, _] = here(run).ok_or(AWAY)?;
        self.strict_segment(run, [x, y], [pitch.end[0], pitch.end[1]])
            .map_err(|_| "Sacs · Passage fermé.")?;
        let action = if forward {
            RockAction::Climb
        } else {
            RockAction::Downclimb
        };
        let name = SACS_NAME;
        // A forced stop after an incident still needs its simulation time.
        if self.on_sacs()
            && !self.waiting()
            && (self.stopped(run) || pack.busy_s() > 0 || run.rt.standing_still())
        {
            let out = self.hold(run, pack, following, pitch.end)?;
            self.log_climb(name, run.scene_unix_s(), action, &out, false);
            return Ok(out);
        }
        let progress = pitch.advance(run, pack, self, following).map_err(reason)?;
        self.log_climb(name, run.scene_unix_s(), action, &progress, false);
        self.sacs = if progress.remaining_3d_m == 0. {
            path.next()
        } else {
            Some(path)
        };
        if self.sacs.is_none() {
            self.climb_log.exit(path.from_top, forward);
        }
        Ok(progress)
    }
}
fn reason(block: Block) -> &'static str {
    match block {
        Block::Equipment => KIT,
        Block::Unavailable => "Sacs · Termine d’abord l’action en cours.",
        _ => AWAY,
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

    fn start(at: [f64; 3]) -> (Journey, Sortie, Pack) {
        let mut run = aventure::start(at, NOW, SimWeather::None);
        let mut pack = Pack::default();
        let mut drops = 50_000;
        for id in [
            "sac-expedition-50",
            "casque-escalade",
            "baudrier-club",
            "longe-ferrata",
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

    #[test]
    fn sacs_both_directions_include_every_vertex_and_restore() {
        for forward in [true, false] {
            let from = if forward { 0 } else { LAST };
            let mut vertex = from;
            let (mut j, mut run, mut pack) = start(LINE[from]);
            let estimate = j.wall_plan(&run, &pack, "sacs").unwrap()["seconds"]
                .as_f64()
                .unwrap();
            let mut prev = LINE[from];
            for tick in 1..30000 {
                let s = j.step_sacs(&mut run, &mut pack, forward, true).unwrap();
                assert!(s.travelled_3d_m > 0. && s.travelled_3d_m < 0.25);
                assert!(
                    (super::super::super::climbing::distance(prev, s.position) - s.travelled_3d_m)
                        .abs()
                        < 1e-8
                );
                prev = s.position;
                assert_eq!(tick, run.clock_s);
                if s.remaining_3d_m == 0. {
                    vertex = if forward { vertex + 1 } else { vertex - 1 };
                    assert_eq!(prev, LINE[vertex]);
                }
                if !j.on_sacs() {
                    break;
                }
                assert_eq!(j.hand_context().activity(), Some("Câble"));
                if tick == 63 || s.remaining_3d_m == 0. {
                    resume(&mut j, &mut run, &mut pack);
                }
            }
            if forward {
                eprintln!("Sacs estimate={estimate}s");
                assert!((0.85..1.15).contains(&(f64::from(run.clock_s) / estimate)));
            }
            assert_eq!(vertex, LAST - from);
            assert!(!j.on_sacs());
            assert!(j.hand_context().activity().is_none());
            let history = j.climb_history();
            assert_eq!(history.as_array().unwrap().len(), 1);
            assert_eq!(
                history[0]["outcome"],
                if forward { "ascent" } else { "descent" }
            );
            assert_eq!(history[0]["seconds"], run.clock_s);
            assert_eq!(history[0]["relays"], 0);
            assert!(run.rt.session.distance_m > 300.);
            println!(
                "Sacs forward={forward}, {}s, {:.1}m, +{:.1}m, -{:.1}m",
                run.clock_s,
                run.rt.session.distance_m,
                run.rt.session.ascent_m,
                run.rt.session.descent_m
            );
            assert!(j.step_sacs(&mut run, &mut pack, forward, true).is_err());
        }
    }

    #[test]
    fn sacs_reverses_without_snapping_and_refuses_remote_or_closed_access() {
        let mut entry = LINE[0];
        entry[0] += 3.;
        let (mut j, mut run, mut pack) = start(entry);
        assert_eq!(j.entry_equipped(&run, &pack), Some(true));
        assert_eq!(j.entry_equipped(&run, &Pack::default()), Some(false));
        j.environment.storm = true;
        let status = j.sacs_status(&run).unwrap();
        assert_eq!(status["closed"], true);
        assert!(status["pitch"].is_null());
        assert!(j.step_sacs(&mut run, &mut pack, true, true).is_err());
        j.environment.storm = false;
        assert!(j
            .step_sacs(&mut run, &mut Pack::default(), true, true)
            .is_err());
        assert_eq!(run.clock_s, 0);
        for _ in 0..15 {
            j.step_sacs(&mut run, &mut pack, true, true).unwrap();
        }
        assert!(!j.climb_allows("move"));
        let status = j.sacs_status(&run).unwrap();
        let pitch = &status["pitch"];
        let left = pitch["left"].as_f64().unwrap();
        assert!(left > 0. && left < pitch["length"].as_f64().unwrap());
        resume(&mut j, &mut run, &mut pack);
        assert_eq!(status, j.sacs_status(&run).unwrap());
        for _ in 0..100 {
            j.step_sacs(&mut run, &mut pack, false, true).unwrap();
            if !j.on_sacs() {
                break;
            }
        }
        assert_eq!(here(&run), Some(entry));
        let h = j.climb_history();
        assert_eq!(h[0]["outcome"], "returned");
        assert_eq!(h[0]["seconds"], run.clock_s);
        assert!(h[0]["climbM"].as_f64().unwrap() > 0.);
        assert!(h[0]["downclimbM"].as_f64().unwrap() > 0.);
        let (mut j, mut run, mut pack) = start(LINE[10]);
        assert!(j.step_sacs(&mut run, &mut pack, true, true).is_err());
        assert_eq!(run.clock_s, 0);
    }
}
