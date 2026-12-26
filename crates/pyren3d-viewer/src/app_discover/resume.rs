//! Course bridge for account-scoped, local solo saves. Storage belongs to JS.
use super::*;
use crate::solo_checkpoint::{self, Session};

fn owner() -> Result<String, &'static str> {
    web_sys::window()
        .and_then(|w| w.document())
        .and_then(|d| d.body())
        .and_then(|b| b.get_attribute("data-account"))
        .filter(|s| !s.is_empty())
        .ok_or("Compte indisponible.")
}

impl App {
    pub(super) fn save_solo(&self) -> Reply {
        let Some((physio, choice)) = self
            .trail
            .physio
            .as_ref()
            .zip(self.sortie.route.as_ref())
            .filter(|(p, route)| {
                self.trail_realiste_active()
                    && self.race.is_none()
                    && self.trail.adventure.is_none()
                    && !self.sortie.demo
                    && route.source == "itineraire"
                    && solo_checkpoint::resumable(&p.run)
            })
        else {
            return Ok(json!({"checkpoint":null}));
        };
        let info = Session {
            account: owner()?,
            run_id: physio.run_id.clone(),
            name: choice.name.clone(),
            key: choice.key.clone(),
            estimate_s: choice.estimate_s,
            retry: self.sortie.retry.clone(),
            wildlife: self.fauna.seen,
            heading: self.trail.heading,
        };
        let checkpoint = solo_checkpoint::save(&info, &physio.run, &physio.readings)
            .ok_or("Cette sortie est trop volumineuse pour une sauvegarde locale.")?;
        Ok(json!({"checkpoint": checkpoint}))
    }

    pub(super) fn resume_solo(&mut self, checkpoint: &Value) -> Reply {
        if self.trail.adventure.is_some() {
            return Err("Quittez l’aventure avant de reprendre une sortie.");
        }
        let invalid = "Cette sauvegarde est incomplète ou incompatible.";
        let (info, run, readings) =
            solo_checkpoint::restore(checkpoint, &owner()?).ok_or(invalid)?;
        let route = run.route.as_ref().ok_or(invalid)?;
        let pose = if run.auto {
            let ([x, y], heading, _) = route.render_pose(run.cursor_d);
            (x, y, heading)
        } else {
            let q = run.samples.last().or(run.origin.as_ref()).ok_or(invalid)?;
            (q.x, q.y, info.heading)
        };
        let line = route.vertices.iter().map(|&[x, y, _]| [x, y]).collect();
        let duration = info.estimate_s.ok_or(invalid)?;
        // The simulation owns its own immutable athlete, bag and forecast.
        // Leave the current account's preferences untouched on resume.
        self.trail.launch_profile = run.rt.profile.clone();
        self.start_course_at(
            RouteStart { pose, line },
            info.key,
            info.name,
            run.setup.start_unix_s,
            duration,
        );
        self.trail.launch_profile = None;
        if !self.trail_realiste_active() {
            return Err("Impossible de reprendre cette sortie.");
        }
        let physio = self.trail.physio.as_mut().ok_or(invalid)?;
        self.sortie.restore_solo(&run, info.retry);
        self.fauna.seen = info.wildlife;
        physio.run_id = info.run_id.clone();
        physio.run = run;
        physio.readings = readings;
        self.course_close();
        self.start_descent();
        Ok(json!({"started":true,"runId":info.run_id,"paused":true}))
    }
}
