//! Contextual actions are available only once an incident is open.
//! Their duration and effects always come from the engine.
use super::{Discipline, Incident, Journey, Question, Response};
use serde_json::{json, Value};

struct Technique {
    kind: Incident,
    discipline: Discipline,
    level: u8,
    label: &'static str,
    stop: u32,
}

use Discipline::*;
use Incident::*;
const fn unlock(
    kind: Incident,
    discipline: Discipline,
    level: u8,
    label: &'static str,
    stop: u32,
) -> Technique {
    Technique {
        kind,
        discipline,
        level,
        label,
        stop,
    }
}

const TECHNIQUES: &[Technique] = &[
    unlock(Cramp, Trail, 2, "Relâcher la foulée", 30),
    unlock(Gut, Trail, 5, "Recaler le ravitaillement", 40),
    unlock(Blister, Trek, 2, "Ajuster le laçage", 20),
    unlock(Fog, Trek, 5, "Recouper les repères", 50),
    unlock(Pump, Climbing, 2, "Alterner les prises de repos", 45),
    unlock(Loose, Climbing, 5, "Lire une autre séquence", 25),
    unlock(Snag, Climbing, 10, "Réorganiser la corde", 40),
    unlock(Vertigo, Climbing, 20, "Reprendre ses repères en paroi", 45),
    unlock(Strap, Alpinism, 2, "Contrôler les fixations", 35),
    unlock(Skid, Alpinism, 5, "Retrouver les appuis cramponnés", 25),
    unlock(AxeDrop, Alpinism, 10, "Reprendre le piolet", 25),
    unlock(Bridge, Alpinism, 20, "Lire le relief enneigé", 60),
];

pub(in super::super) fn catalogue(discipline: Discipline) -> Vec<Value> {
    TECHNIQUES
        .iter()
        .filter(|t| t.discipline == discipline)
        .map(|t| {
            // Compare against a regular stop, excluding care that consumes an item.
            let rest = Question {
                kind: t.kind,
                at: 0,
                night: false,
            }
            .choices("")
            .into_iter()
            .find(|response| response.cap == 0. && response.item.is_none())
            .map(|response| response.duration);
            json!({
                "level": t.level, "xp": super::super::disciplines::threshold(t.level),
                "name": t.label, "incident": t.kind.detail().0, "rest": rest, "stop": t.stop
            })
        })
        .collect()
}

impl Journey {
    pub(super) fn unlocked(&self, kind: Incident) -> bool {
        TECHNIQUES
            .iter()
            .any(|t| t.kind == kind && self.discipline_progress(t.discipline).level >= t.level)
    }

    pub(super) fn responses(&self, q: Question) -> Vec<Response> {
        let mut choices = self.events.choices(q);
        let Some(t) = TECHNIQUES.iter().find(|t| t.kind == q.kind) else {
            return choices;
        };
        // The local avatar and a verified replay may have different levels.
        let enabled = self
            .events
            .verified
            .as_ref()
            .map_or_else(|| self.unlocked(q.kind), |v| v.technique);
        if enabled {
            let episode = self.events.verified.as_ref().map_or_else(
                || format!("{}-{}", self.events.seed.unwrap_or_default(), q.at),
                |v| v.episode.clone(),
            );
            choices.push(Response {
                id: format!("{episode}-technique"),
                label: format!("{} · arrêt", t.label),
                item: None,
                duration: t.stop,
                cap: 0.,
            });
        }
        choices
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        aventure::{pack::Pack, start},
        sortie::sim::SimWeather,
    };

    #[test]
    fn catalogue_compares_the_unlock_to_the_regular_stop() {
        let rows = catalogue(Trek);
        assert_eq!(rows[0]["xp"], 100);
        assert_eq!(rows[0]["rest"], 30);
        assert_eq!(rows[0]["stop"], 20);
        assert_eq!(rows[1]["xp"], 1000);
        for discipline in [Trek, Trail, Alpinism, Climbing] {
            for row in catalogue(discipline) {
                assert!(row["rest"].as_u64().unwrap() > row["stop"].as_u64().unwrap());
            }
        }
    }

    #[test]
    fn only_the_replay_can_unlock_a_verified_technique() {
        for t in TECHNIQUES {
            let mut run = start([0., 0., 2700.], 1_798_675_200., SimWeather::None);
            let mut pack = Pack::default();
            let mut server = Journey::default();
            let mut client = Journey::default();
            let n = u32::from(t.level);
            server.credit_discipline(t.discipline, 50 * n * (n - 1) - 1);
            server.events.open(t.kind, run.clock_s);
            let id = "0-0-technique";
            assert!(!server.unlocked(t.kind));
            assert!(server.decide(&mut run, &mut pack, id).is_err());
            server.credit_discipline(t.discipline, 1);
            assert!(server.unlocked(t.kind));
            server.bind_incident("verified", &pack);
            let question = server.incident();
            let action = question["choices"].as_array().unwrap().last().unwrap()["id"]
                .as_str()
                .unwrap();
            assert!(action.ends_with("-technique"));
            client.follow_incident(&run, &question).unwrap();
            let mut client: Journey = serde_json::from_value(json!(client)).unwrap();
            assert_eq!(client.incident(), question);
            client.decide(&mut run, &mut pack, action).unwrap();
            assert!(client.stopped(&run));
            assert!(client.decide(&mut run, &mut pack, action).is_err());
            assert_eq!(
                client.events.effect.as_ref().unwrap().until,
                run.clock_s + t.stop
            );
        }
    }
}
