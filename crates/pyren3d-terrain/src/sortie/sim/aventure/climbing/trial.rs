//! Inventory rehearsal. Only a read-only summary crosses the viewer bridge.
//! A trial never edits the live save, submits a movement or awards anything.
use super::{Block, Choice, Outcome, Pack, Pitch, Sortie, Technique};
use crate::aventure::{self, Journey};
use serde_json::{json, Value};

pub struct Trial {
    pitch: Pitch,
    run: Sortie,
    pack: Pack,
    journey: Journey,
    started: u32,
}

fn reason(block: Block) -> &'static str {
    match block {
        Block::Equipment => {
            "Vérifie le matériel et range les bâtons. Sur le rocher, range aussi le piolet."
        }
        Block::Unavailable => "Termine l’action ou l’imprévu en cours avant de faire un essai.",
        _ => "Ce choix n’est plus disponible à cet endroit.",
    }
}

const LIMIT_S: u32 = 1800;

impl Trial {
    pub fn new(
        source: &Sortie,
        pack: &Pack,
        journey: &Journey,
        technique: Technique,
    ) -> Result<Self, &'static str> {
        if source.civil.is_none() || source.origin.is_none() {
            return Err("Aucune sortie Aventure en cours.");
        }
        let checkpoint = aventure::save(source, &Default::default());
        let mut run = aventure::restore(
            checkpoint,
            source.scene_unix_s(),
            source.setup.weather.clone(),
        )
        .ok_or("Impossible de préparer cet essai.")?;
        pack.attach(&mut run)?;
        run.relance = false;
        let sample = run
            .samples
            .last()
            .or(run.origin.as_ref())
            .ok_or("Position inconnue.")?;
        let start = [sample.x, sample.y, sample.h];
        let pitch = Pitch {
            start,
            end: [sample.x, sample.y, sample.h + 12.],
            technique,
            school: false,
            required_rope_m: if matches!(technique, Technique::EquippedRock) {
                40
            } else {
                0
            },
            difficulty: 0.5,
        };
        pitch.decision(&run, pack, journey).map_err(reason)?;
        Ok(Self {
            pitch,
            run,
            pack: pack.clone(),
            journey: journey.clone(),
            started: source.clock_s,
        })
    }

    pub fn view(&self) -> Result<Value, &'static str> {
        let decision = self
            .pitch
            .decision(&self.run, &self.pack, &self.journey)
            .map_err(reason)?;
        let fatigue = self.run.rt.visible_fatigue();
        let seconds = self.run.clock_s - self.started;
        Ok(json!({
            "decision": decision,
            "seconds": seconds,
            "ended": seconds >= LIMIT_S,
            "arms": 1. - fatigue.arms,
            "legs": 1. - fatigue.legs,
            "technique": self.pitch.technique
        }))
    }

    /// Stop at the next anchor even when the last step is shorter than one second.
    pub fn play(&mut self, clock: u32, choice: Choice) -> Result<Value, &'static str> {
        if self.run.clock_s != clock {
            return Err("Choix expiré. Rouvre l’essai.");
        }
        if self.run.clock_s - self.started >= LIMIT_S {
            return Err("Essai terminé après 30 minutes simulées.");
        }
        for _ in 0..60 {
            let at = self.run.clock_s;
            match self
                .pitch
                .choose(
                    &mut self.run,
                    &mut self.pack,
                    &mut self.journey,
                    true,
                    at,
                    choice,
                )
                .map_err(reason)?
            {
                Outcome::Left => return Ok(json!({"left":true})),
                Outcome::Moved { remaining_m: 0. } => break,
                _ => {}
            }
            if self.run.clock_s - self.started >= LIMIT_S {
                break;
            }
        }
        self.view()
    }
}
