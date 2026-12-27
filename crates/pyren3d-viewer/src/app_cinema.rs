//! Solo only. A take belongs to one Adventure. Never seek the game itself,
//! inject commands into the log, move the live player or save these frames.
use super::{App, CameraMode, Rig, RunnerUniform, Vec3};
use crate::adventure_camera::studio::{Film, Stance};
use crate::adventure_playback::Playback;
use crate::outfit::Outfit;
use pyren3d_terrain::trail_mode::skeleton::Pose;
use serde_json::{json, Value};

#[derive(Clone, Copy)]
struct Frame {
    uniform: RunnerUniform,
    look: Outfit,
}

impl Frame {
    fn feet(&self) -> Vec3 {
        Vec3::from_slice(&self.uniform.model[12..15])
    }

    fn heading(&self) -> f32 {
        self.uniform.model[8]
            .atan2(self.uniform.model[10])
            .to_degrees()
    }
}

#[derive(Default)]
pub(in crate::app) struct Studio {
    film: Film<Frame>,
    live: Option<Box<Frame>>,
    // Only the latest pose is editable. Replay keeps final GPU joints,
    // including accessories, facial controls, ground contacts and fingers.
    pose: Option<Pose>,
    session: Option<Session>,
    pub(in crate::app) disable_details: bool,
}

struct Session {
    resume: bool,
    stance: Stance,
    angle: f32,
    distance: f32,
    elevation: f32,
    cursor: Option<f32>,
    playing: bool,
}

impl Studio {
    pub(in crate::app) fn active(&self) -> bool {
        self.session.is_some()
    }

    pub(in crate::app) fn displayed_feet(&self) -> Option<Vec3> {
        let session = self.session.as_ref()?;
        let frame = match session.cursor {
            Some(t) => self.film.at(t)?,
            None => self.live.as_deref()?,
        };
        Some(frame.feet())
    }

    pub(super) fn empty(&self) -> bool {
        self.live.is_none()
    }

    pub(super) fn clear(&mut self) {
        self.film = Film::default();
        self.live = None;
        self.pose = None;
    }

    pub(super) fn record(
        &mut self,
        dt: f64,
        uniform: &RunnerUniform,
        look: Outfit,
        pose: Pose,
        free: bool,
    ) {
        // The photograph must always match the visible frame, even when
        // changing equipment during a pause, or between two samples.
        let frame = Frame {
            uniform: *uniform,
            look,
        };
        if let Some(live) = &mut self.live {
            **live = frame;
        } else {
            self.live = Some(Box::new(frame));
        }
        self.pose = free.then_some(pose);
        if dt > 0. {
            self.film.record(dt, frame.feet(), || frame);
        }
    }

    fn status(&self) -> Value {
        let s = self.session.as_ref();
        json!({
            "active": self.active(), "duration": self.film.duration(), "free": self.pose.is_some(),
            "details": !self.disable_details, "cursor": s.and_then(|m| m.cursor),
            "playing": s.is_some_and(|m| m.playing),
        })
    }

    fn configure(&mut self, v: &Value, reduced: bool) -> Result<(), &'static str> {
        let duration = self.film.duration();
        let s = self.session.as_mut().ok_or("Rouvre le mode photo.")?;
        let number = |name: &str| {
            v[name]
                .as_f64()
                .map(|n| n as f32)
                .filter(|n| n.is_finite())
                .ok_or("Réglage invalide.")
        };
        match v["id"].as_str() {
            Some("photo") => {
                let stance = Stance::parse(v["pose"].as_str().unwrap_or("natural"))
                    .ok_or("Pose inconnue.")?;
                if self.pose.is_none() && stance != Stance::Natural {
                    return Err("Libère tes mains pour prendre la pose.");
                }
                s.cursor = None;
                s.playing = false;
                s.stance = stance;
                if v.get("angle").is_some() {
                    s.angle = number("angle")?.clamp(-180., 180.);
                    s.distance = number("distance")?.clamp(1.25, 12.);
                    s.elevation = number("elevation")?.clamp(-10., 55.);
                }
            }
            Some("replay") if duration >= 1. => {
                s.cursor = Some(0.);
                s.playing = !reduced;
            }
            Some("seek") if s.cursor.is_some() => {
                s.cursor = Some(number("time")?.clamp(0., duration));
                s.playing = false;
            }
            Some("toggle") if s.cursor.is_some() => {
                if s.cursor == Some(duration) {
                    s.cursor = Some(0.);
                }
                s.playing = !s.playing;
            }
            _ => return Err("Commande photo indisponible."),
        }
        Ok(())
    }

    fn render(&mut self, rig: &Rig, dt: f32, reduced: bool) -> Option<(Frame, f32, f32, f32)> {
        let s = self.session.as_mut()?;
        let duration = self.film.duration();
        let (source, angle, distance, elevation) = if let Some(t) = &mut s.cursor {
            if s.playing {
                *t = (*t + dt).min(duration);
                s.playing = *t < duration;
            }
            let source = self.film.at(*t)?;
            let p = if reduced { 0. } else { *t / duration };
            // A lateral tracking shot that opens up above the path. Do not
            // spin with the walker on hairpins. Keep one world-space axis.
            let pan = p * p * (3. - 2. * p);
            let heading = self.film.at(0.)?.heading() + 104. - 86. * pan;
            (source, heading, 3.3 + 5.2 * pan, 8. + 20. * pan)
        } else {
            let source = self.live.as_deref()?;
            (source, source.heading() + s.angle, s.distance, s.elevation)
        };
        let mut frame = *source;
        if s.cursor.is_none() && s.stance != Stance::Natural {
            s.stance
                .apply(rig, self.pose.as_ref()?, &mut frame.uniform.joints);
        }
        Some((frame, angle, distance, elevation))
    }
}

impl App {
    fn exterior_view(&self) -> bool {
        matches!(self.nav_camera(), "chase" | "drone")
            && self.mode == CameraMode::Trail
            && self.gpu.is_some()
            && self.dawn.is_none()
            && self.seat.is_none()
            && !self.trail.free.swimming
            && self.trail.rig.is_some()
    }

    pub(in crate::app) fn interaction_detail(&mut self) -> Option<(Vec3, f32, f32, f32, f32)> {
        let a = self.trail.adventure.as_ref()?;
        let enabled = self.exterior_view()
            && self.gpu.as_ref().is_some_and(|gpu| gpu.runner.visible)
            && !self.weather.reduced
            && !self.dest_choosing()
            && self.flight.is_none()
            && !a.studio.disable_details
            && !a.playback.paused()
            && !a.party.paused()
            && !a.pack.camped()
            && !a.book.indoors
            && a.preview.is_none()
            && a.wake.is_none()
            && a.evening.is_none()
            && a.departure.is_none()
            && a.ridge.is_none()
            && (self.nav_camera() == "drone" || self.trail.camera.yaw_offset.abs() < 1.);
        let habit = a
            .habits
            .active()
            .filter(|_| a.habits.manual())
            .map(|action| action.kind);
        self.nav.details.shot(
            self.handling.filter(|_| enabled),
            habit.filter(|_| enabled),
            Vec3::from_array(self.trail.feet.map(|p| p as f32)),
            self.trail.heading as f32,
            self.gpu_aspect(),
        )
    }

    pub(in crate::app) fn studio_ready(&self) -> bool {
        self.exterior_view()
            && self
                .trail
                .adventure
                .as_ref()
                .is_some_and(|a| a.studio_available() && !a.studio.empty())
    }

    fn close_studio(&mut self) {
        if let Some(a) = self.trail.adventure.as_mut() {
            if let Some(s) = a.studio.session.take() {
                if s.resume && a.playback == Playback::Paused && a.studio_available() {
                    a.playback = Playback::Active;
                }
                self.release_trail_input();
            }
        }
        self.canvas.remove_attribute("data-studio-capture").ok();
    }

    pub(super) fn cinema_command(&mut self, v: &Value) -> Result<Value, &'static str> {
        if v["id"] == "close" {
            self.close_studio();
            return Ok(json!({"active":false}));
        }
        if v["id"] == "open" {
            if !self.studio_ready() {
                return Err("En solo, choisis Poursuite ou Drone et rejoins le sentier hors du refuge, du bivouac et des passages techniques.");
            }
            self.release_trail_input();
        }
        let a = self
            .trail
            .adventure
            .as_mut()
            .ok_or("Aucune aventure en cours.")?;
        match v["id"].as_str() {
            Some("open") if !a.studio.active() => {
                a.studio.session = Some(Session {
                    resume: !a.playback.paused(),
                    angle: 150.,
                    distance: 3.4,
                    elevation: 8.,
                    stance: Stance::Natural,
                    cursor: None,
                    playing: false,
                });
                a.playback = Playback::Paused;
            }
            // The local framing preference is also accessible in a party,
            // without opening a session, pausing anyone or recording a take.
            Some("details") => {
                a.studio.disable_details = !v["enabled"].as_bool().ok_or("Réglage invalide.")?;
            }
            Some("open" | "status") => {}
            _ => a.studio.configure(v, self.weather.reduced)?,
        }
        Ok(a.studio.status())
    }

    pub(super) fn cinema_frame(&mut self, dt: f32, changing_mode: bool) -> bool {
        if !self
            .trail
            .adventure
            .as_ref()
            .is_some_and(|a| a.studio.active())
        {
            return false;
        }
        if changing_mode || !self.studio_ready() {
            self.close_studio();
            return false;
        }
        let (Some(a), Some(rig)) = (&mut self.trail.adventure, &self.trail.rig) else {
            return false;
        };
        let Some((frame, heading, distance, elevation)) =
            a.studio.render(rig, dt, self.weather.reduced)
        else {
            self.close_studio();
            return false;
        };
        let feet = frame.feet();
        let focus = feet + Vec3::Y * (1. + 0.36 * (2.6 - distance).clamp(0., 1.));
        let (sin, cos) = elevation.to_radians().sin_cos();
        self.camera = self.follow_camera(focus, heading, distance * cos, distance * sin, 0., 48.);
        if let (Some(gpu), Some(wardrobe)) = (&mut self.gpu, &mut self.trail.wardrobe) {
            // Rebuild only when the recorded outfit changes. Keep the saved
            // contact matrices rather than solving IK on today's ground.
            let mut scratch = frame.uniform.joints;
            if let Some(mesh) = wardrobe.update(frame.look, &mut scratch, |_, _| 0.) {
                gpu.dress_runner(&mesh);
            }
            gpu.write_runner(&frame.uniform);
            gpu.runner.visible = gpu.runner.loaded();
            gpu.runner.shadow_on = frame.uniform.params[1] > 0.01 && gpu.lighting.casts_shadows;
            gpu.vegetation.runner_fade = [feet.x, feet.y + 1.1, feet.z, 2.];
        }
        true
    }
}
