//! One simulated second on a straight, authored pitch. The caller owns
//! access decisions (party, weather, route). Never infer a pitch from slope.
use super::super::{ManualInput, Phase, Sortie, StepOut};
use super::pack::{Pack, Technique};
use crate::physio::{model::Surface, performance::ClimbingWork};

mod decisions;
pub use decisions::{Choice, Decision, Outcome};
mod trial;
pub use trial::Trial;

#[derive(Clone, Copy)]
pub struct Pitch {
    pub start: [f64; 3],
    pub end: [f64; 3],
    pub technique: Technique,
    /// Explicit catalogue requirement, independent of geometry.
    pub required_rope_m: u16,
    /// Set only by the route catalogue, never by a player action.
    pub school: bool,
    /// Game difficulty, from 0 to 1 inclusive.
    pub difficulty: f64,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Block {
    InvalidPitch,
    OffPitch,
    Finished,
    Unavailable,
    Equipment,
}

#[derive(Debug)]
pub struct Progress {
    pub step: StepOut,
    pub position: [f64; 3],
    pub travelled_3d_m: f64,
    pub remaining_3d_m: f64,
}

pub(super) fn distance(a: [f64; 3], b: [f64; 3]) -> f64 {
    (a[0] - b[0]).hypot(a[1] - b[1]).hypot(a[2] - b[2])
}

fn interpolate(a: [f64; 3], b: [f64; 3], fraction: f64) -> [f64; 3] {
    std::array::from_fn(|i| a[i] + (b[i] - a[i]) * fraction)
}

impl Pitch {
    pub(super) fn contains(&self, position: [f64; 3]) -> bool {
        matches!(self.remaining(position), Ok(_) | Err(Block::Finished))
    }
    pub(super) fn guidance(&self, position: [f64; 3]) -> Option<serde_json::Value> {
        let left = match self.remaining(position) {
            Ok(m) => m,
            Err(Block::Finished) => 0.,
            _ => return None,
        };
        Some(serde_json::json!({"left":left,"length":distance(self.start, self.end)}))
    }

    /// Position is already checkpointed by Aventure. Project it back onto
    /// the same segment instead of persisting a second progress counter.
    fn remaining(&self, here: [f64; 3]) -> Result<f64, Block> {
        let length = distance(self.start, self.end);
        if !length.is_finite()
            || length <= 0.
            || !(0. ..=1.).contains(&self.difficulty)
            || (matches!(self.technique, Technique::Rappel | Technique::EquippedRock)
                && self.required_rope_m == 0)
            || (matches!(self.technique, Technique::Rappel) && self.end[2] >= self.start[2])
        {
            return Err(Block::InvalidPitch);
        }
        let left = distance(here, self.end);
        let expected = interpolate(self.end, self.start, left / length);
        if !left.is_finite() || left > length || distance(here, expected) > 1e-5 {
            return Err(Block::OffPitch);
        }
        if left == 0. {
            return Err(Block::Finished);
        }
        Ok(left)
    }

    /// Tunings for the game at 65% effort, in metres along the pitch per
    /// simulated second. Local grip and leg work are separate from pace.
    fn profile(technique: Technique, difficulty: f64, descending: bool) -> (f64, ClimbingWork) {
        let (pace, arms, legs) = match technique {
            Technique::EquippedRock => (0.10, 1.02, 0.94),
            Technique::ViaFerrata => (0.16, 0.86, 1.05),
            Technique::SteepIce => (0.08, 1.25, 1.08),
            Technique::Rappel => (0.32, 0.70, 0.47),
        };
        let descending = descending && !matches!(technique, Technique::Rappel);
        let work = ClimbingWork {
            mental: 1.,
            arms: arms + 0.35 * difficulty,
            legs: legs + 0.25 * difficulty,
        };
        (pace * if descending { 0.8 } else { 1. }, work)
    }

    pub(super) fn ready(
        &self,
        run: &Sortie,
        pack: &Pack,
        journey: &super::Journey,
    ) -> Result<([f64; 3], f64), Block> {
        let rt = &run.rt;
        if journey.resting()
            || journey.stopped(run)
            || run.civil.is_none()
            || run.phase != Phase::Running
            || rt.paused
            || rt.standing_still()
            || rt.resilience.retired.is_some()
            || rt.sleep.sleeping()
            || run.relance
            || pack.busy_s() != 0
            || pack.camped()
        {
            return Err(Block::Unavailable);
        }
        let sample = run
            .samples
            .last()
            .or(run.origin.as_ref())
            .ok_or(Block::Unavailable)?;
        let here = [sample.x, sample.y, sample.h];
        let left = self.remaining(here)?;
        if !self.equipped(run, pack, journey) {
            return Err(Block::Equipment);
        }
        Ok((here, left))
    }
    pub(super) fn equipped(&self, run: &Sortie, pack: &Pack, journey: &super::Journey) -> bool {
        if self.school && journey.school_kit {
            return pack.hands().iter().all(Option::is_none);
        }
        pack.climb_hands_ready(self.technique)
            && !run.rt.gear.as_ref().is_some_and(|g| {
                g.equip.batons || (g.equip.piolet && !matches!(self.technique, Technique::SteepIce))
            })
            && pack
                .climbing_kit(self.technique, self.required_rope_m)
                .ready
    }

    pub(super) fn capacity(run: &Sortie) -> f64 {
        let fatigue = run.rt.visible_fatigue();
        1. - 0.45 * fatigue.arms
            - 0.22 * fatigue.legs
            - 0.15 * fatigue.cardio
            - 0.08 * fatigue.mental
    }

    pub(super) fn pace(
        &self,
        run: &Sortie,
        pack: &Pack,
        journey: &super::Journey,
    ) -> Result<(f64, ClimbingWork), Block> {
        Self::movement(
            self.technique,
            self.difficulty,
            self.end[2] < self.start[2],
            run,
            pack,
            journey,
        )
    }

    pub(super) fn movement(
        technique: Technique,
        difficulty: f64,
        descending: bool,
        run: &Sortie,
        pack: &Pack,
        journey: &super::Journey,
    ) -> Result<(f64, ClimbingWork), Block> {
        let rt = &run.rt;
        let (pace, mut work) = Self::profile(technique, difficulty, descending);
        let (speed_factor, economy) = journey.climbing_factors(technique, run.clock_s);
        journey.wall_work(run.clock_s, &mut work);
        work.arms *= economy;
        if matches!(technique, Technique::SteepIce) {
            work.legs *= economy;
        }
        let capacity = Self::capacity(run);
        let effort = rt.control.demand().ok_or(Block::Unavailable)?;
        // Above reference effort, extra power cannot shorten the entire
        // placement cycle. Keep the full requested effort for physiology.
        let effective = effort - 0.5 * (effort - 0.65).max(0.);
        let load = 1. + f64::from(pack.mass_g()) / 40000.;
        let speed =
            speed_factor * pace * (effective / 0.65) * capacity / (load * (1. + difficulty));
        Ok((speed, work))
    }

    pub(super) fn project(&self, here: [f64; 3], left: f64, speed: f64) -> ([f64; 3], f64) {
        let travelled = speed.min(left);
        let position = if travelled == left {
            self.end
        } else {
            interpolate(here, self.end, travelled / left)
        };
        (position, travelled)
    }

    /// Consumes both the activity and inventory tick. A refusal consumes neither.
    pub fn advance(
        &self,
        run: &mut Sortie,
        pack: &mut Pack,
        journey: &mut super::Journey,
        following: bool,
    ) -> Result<Progress, Block> {
        let (here, left) = self.ready(run, pack, journey)?;
        let (speed, work) = self.pace(run, pack, journey)?;
        let (position, travelled) = self.project(here, left, speed);
        let input = ManualInput {
            pos: position,
            moved_m: (position[0] - here[0]).hypot(position[1] - here[1]),
            // Recruitment replaces walking grade, including at the vertical.
            slope: 0.,
            difficulty: Some(crate::Difficulty::T6),
            surface: if matches!(self.technique, Technique::SteepIce) {
                Surface::Glacier
            } else {
                Surface::Rock
            },
            boost: false,
        };
        run.rt.thermal_loads.shelter_weather = None;
        let step = journey.step_activity(run, input, following, false, Some(work));
        pack.tick(run);
        let progress = Progress {
            step,
            position,
            travelled_3d_m: travelled,
            remaining_3d_m: left - travelled,
        };
        journey.practice_pitch(run, self, &progress, following);
        Ok(progress)
    }
}
