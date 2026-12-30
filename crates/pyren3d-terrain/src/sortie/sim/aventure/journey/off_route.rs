//! Manual rock steps beyond the walking limit. They use the workload of a
//! pitch, but never create anchors, a school loan or route completion credit.
use super::{Journey, Sortie};
use crate::{
    aventure::{
        climbing::Pitch,
        pack::{Pack, Technique},
    },
    physio::{model::Surface, performance::ClimbingWork},
    sortie::sim::{ManualInput, StepOut},
    trail_mode::{spec::MAX_SLOPE_DEG, speed::SLOPE_TOLERANCE_DEG},
    AreaFlags, Difficulty,
};

#[derive(Clone, Copy, Debug)]
pub struct OffRoute {
    pub horizontal_mps: f64,
    pub uphill: bool,
    work: ClimbingWork,
}

impl Journey {
    /// Called only when the ordinary directional slope test refuses a step.
    /// Both contact patches must be rock. The caller still enforces bounds,
    /// group restrictions and walls after the shorter step.
    pub fn rock_step(
        &self,
        run: &Sortie,
        pack: &Pack,
        footing: [AreaFlags; 2],
        degrees: f64,
    ) -> Result<OffRoute, &'static str> {
        let angle = degrees.abs();
        let limit = 60. + self.practice.levels(2) as f64;
        if !angle.is_finite()
            || angle <= MAX_SLOPE_DEG + SLOPE_TOLERANCE_DEG
            || angle > limit + SLOPE_TOLERANCE_DEG
        {
            return Err("Pente hors de portée");
        }
        let here = run
            .samples
            .last()
            .or(run.origin.as_ref())
            .ok_or("Position inconnue")?;
        if self.on_climb() || self.entry_equipped(run, pack).is_some() {
            return Err("Utilise le départ de la voie");
        }
        if !footing
            .iter()
            .all(|f| f.bare_rock && !f.water && !f.glacier && !f.scree)
            || self.environment.storm
            || self.environment.rain
            || run.wx_now().is_some_and(|wx| wx.wx(here.h).wet_ground)
        {
            return Err("Escalade hors voie sur rocher sec uniquement");
        }
        if self.environment.snow(here.h, false) {
            return Err("Rocher enneigé · Escalade hors voie impossible");
        }
        let technique = Technique::EquippedRock;
        let equip = run.equip();
        if !pack.climb_hands_ready(technique) || equip.batons || equip.piolet {
            return Err("Libère tes deux mains");
        }
        if !pack.climbing_kit(technique, 40).ready {
            return Err("Kit voie équipée et corde de 40 m minimum requis");
        }
        if self.stopped(run)
            || self.resting()
            || run.rt.paused
            || pack.busy_s() > 0
            || pack.camped()
        {
            return Err("Escalade indisponible");
        }
        // Per simulated second along the rock, projected onto the map once.
        let difficulty = 0.2 + 0.04 * (angle - MAX_SLOPE_DEG);
        let (speed, work) = Pitch::movement(technique, difficulty, degrees < 0., run, pack, self)
            .map_err(|_| "Escalade indisponible")?;
        Ok(OffRoute {
            horizontal_mps: speed * angle.to_radians().cos(),
            uphill: degrees > 0.,
            work,
        })
    }

    /// The work of the arms and legs replaces walking at extreme grade.
    pub fn step_off_route(
        &mut self,
        run: &mut Sortie,
        input: ManualInput,
        following: bool,
        step: OffRoute,
    ) -> StepOut {
        run.rt.thermal_loads.shelter_weather = None;
        self.step_activity(
            run,
            ManualInput {
                slope: 0.,
                surface: Surface::Rock,
                difficulty: Some(Difficulty::T6),
                boost: false,
                ..input
            },
            following,
            false,
            Some(step.work),
        )
    }
}
