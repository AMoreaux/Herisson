//! A local take belongs to one Adventure. Never seek the simulation itself,
//! inject commands into the log, move a player or transmit these frames.
use super::{App, Camera, CameraMode, Mat4, Rig, RunnerUniform, Vec3};
use crate::adventure_camera::director::{Director, Framing, Shot as DirectorShot};
use crate::adventure_camera::studio::{
    highlights::{Cue, Highlights},
    lens::{aerial, group_frame, Lens},
    Film, Stance,
};
use crate::adventure_playback::Playback;
use crate::outfit::Outfit;
use pyren3d_terrain::trail_mode::skeleton::Pose;
use pyren3d_terrain::{format_hour_minute, lighting, utc_to_madrid, Lighting, SunMode};
use serde_json::{json, Value};

#[derive(Clone, Copy)]
struct Frame {
    uniform: RunnerUniform,
    look: Outfit,
}

impl Frame {
    fn relight(&mut self, sun: Lighting) {
        // Recompute the contact shadow even when the take was at night.
        let up = ((sun.elevation_deg - 2.) / 6.).clamp(0., 1.);
        self.uniform.params[1] = super::SHADOW_OPACITY as f32 * up * self.uniform.params[0];
    }

    fn feet(&self) -> Vec3 {
        Vec3::from_slice(&self.uniform.model[12..15])
    }

    fn heading(&self) -> f32 {
        self.uniform.model[8]
            .atan2(self.uniform.model[10])
            .to_degrees()
    }
}

#[derive(Clone)]
struct Take {
    walker: Frame,
    partners: Vec<Frame>,
    gesture: bool,
}

impl Take {
    fn cue(&self) -> Cue {
        Cue {
            feet: self.walker.feet(),
            heading: self.walker.heading(),
            gesture: self.gesture,
            partners: self.partners.len(),
        }
    }

    fn focus(&self, aspect: f32, distance: f32) -> (Vec3, f32) {
        if self.partners.is_empty() {
            return (self.walker.feet(), distance);
        }
        let (centre, fit) = group_frame(
            self.walker.feet(),
            self.partners.iter().map(Frame::feet),
            aspect,
        );
        (centre, distance.max(fit))
    }
}

struct Shot {
    lens: Lens,
    focus: Vec3,
    framing: Framing,
}

impl Shot {
    fn for_take(take: &Take, lens: Lens, aspect: f32, mut framing: Framing) -> Self {
        let distance = framing.range.hypot(framing.lift);
        let (focus, fit) = take.focus(aspect, distance);
        if fit > distance {
            let ratio = fit / distance.max(0.01);
            framing.range *= ratio;
            framing.lift *= ratio;
        }
        Self {
            lens,
            focus,
            framing,
        }
    }

    fn tripod(feet: Vec3, heading: f32, aspect: f32) -> Self {
        Self {
            lens: Lens::Tripod,
            focus: feet,
            framing: Framing::orbit(heading + 90., 7_f32.max(6. / aspect.max(0.3)), 3.),
        }
    }

    fn aerial(heading: f32, time: f32, reduced: bool) -> Framing {
        let (heading, distance, elevation) = aerial(heading, time, reduced);
        Framing::orbit(heading, distance, elevation)
    }
}

#[derive(Default)]
pub(in crate::app) struct Studio {
    film: Film<Take>,
    highlights: Highlights<Take>,
    sampled: bool,
    live: Option<Box<Take>>,
    // Only the latest pose is editable. Replay keeps final GPU joints,
    // including accessories, facial controls, ground contacts and fingers.
    pose: Option<Pose>,
    session: Option<Session>,
    walking: Lens,
    anchor: Option<(Vec3, f32)>,
    elapsed: f32,
    pub(in crate::app) disable_details: bool,
}

struct Session {
    resume: bool,
    group: bool,
    stance: Stance,
    lens: Lens,
    angle: f32,
    distance: f32,
    elevation: f32,
    cursor: Option<f32>,
    playing: bool,
    montage: bool,
    director: Director,
    // Render-only lighting for the virtual day, never written to a clock.
    light: Option<(f64, Lighting)>,
}

impl Session {
    fn sun_ms(&self, duration: f32) -> Option<f64> {
        self.director.sun_ms(self.cursor?, duration)
    }
}

impl Studio {
    pub(in crate::app) fn active(&self) -> bool {
        self.session.is_some()
    }

    fn source(&self, s: &Session) -> Option<(&Film<Take>, f32, usize)> {
        let t = s.cursor?;
        if s.montage {
            self.highlights.shot(t)
        } else {
            Some((&self.film, t, 0))
        }
    }

    fn displayed(&self) -> Option<&Take> {
        let s = self.session.as_ref()?;
        if s.cursor.is_some() {
            let (film, time, _) = self.source(s)?;
            film.at(time)
        } else {
            self.live.as_deref()
        }
    }

    pub(in crate::app) fn displayed_feet(&self) -> Option<Vec3> {
        Some(self.displayed()?.walker.feet())
    }

    pub(super) fn empty(&self) -> bool {
        self.live.is_none()
    }

    pub(super) fn clear(&mut self) {
        self.film = Film::default();
        self.highlights.cut();
        self.live = None;
        self.pose = None;
        self.anchor = None;
        self.sampled = false;
    }

    pub(super) fn change_party(&mut self) {
        self.clear();
        self.highlights = Highlights::default();
    }

    pub(super) fn record(
        &mut self,
        dt: f64,
        uniform: &RunnerUniform,
        look: Outfit,
        pose: Pose,
        free: bool,
        gesture: bool,
    ) {
        // A group continues in real time underneath its local preview.
        if self.active() {
            return;
        }
        let walker = Frame {
            uniform: *uniform,
            look,
        };
        let live = self.live.get_or_insert_with(|| {
            Box::new(Take {
                walker,
                partners: Vec::new(),
                gesture,
            })
        });
        live.walker = walker;
        live.gesture = gesture;
        live.partners.clear();
        self.pose = free.then_some(pose);
        self.sampled = false;
        if dt > 0. {
            self.highlights.consider(&self.film, false, Take::cue);
            self.sampled = self.film.record(dt, walker.feet(), || (**live).clone());
            if self.sampled && self.film.duration() == 0. {
                self.highlights.cut();
            }
        }
    }

    // Only called for actual skinned members of the confirmed party.
    // Store their visible pose and outfit, without names or network ids.
    pub(in crate::app) fn partner(&mut self, uniform: &RunnerUniform, look: Outfit) {
        if self.active() {
            return;
        }
        let Some(live) = &mut self.live else { return };
        let frame = Frame {
            uniform: *uniform,
            look,
        };
        if live.partners.len() >= 2 || live.walker.feet().distance(frame.feet()) > 14. {
            return;
        }
        live.partners.push(frame);
        if self.sampled {
            if let Some(take) = self.film.latest_mut() {
                take.partners.push(frame);
            }
        }
    }

    fn duration(&self) -> f32 {
        if self.session.as_ref().is_some_and(|s| s.montage) {
            self.highlights.duration()
        } else {
            self.film.duration()
        }
    }

    fn status(&self) -> Value {
        let s = self.session.as_ref();
        json!({
            "active": self.active(), "duration": self.duration(), "free": self.pose.is_some(),
            "details": !self.disable_details, "cursor": s.and_then(|m| m.cursor),
            "playing": s.is_some_and(|m| m.playing),
            "lens": s.map_or(self.walking, |m| m.lens).id(), "walking": self.walking.id(),
            "montage": s.is_some_and(|m| m.montage), "clips":self.highlights.len(),
            "rawDuration": self.film.duration(),
            "group": s.is_some_and(|m| m.group),
            "partners": self.displayed().map_or(0, |take| take.partners.len()),
            "canDirect": s.is_some_and(|m| m.lens == Lens::Standard),
            "shot": s.map(|m| m.director.shot.key()),
            "timelapse": s.is_some_and(|m| m.director.timelapse),
            "solarTime": s.and_then(|m| m.sun_ms(self.duration())).map(|ms| {
                let t = utc_to_madrid(ms);
                format_hour_minute(t.hour, t.minute)
            }),
        })
    }

    fn configure(&mut self, v: &Value, reduced: bool) -> Result<(), &'static str> {
        let duration = self.duration();
        let s = self.session.as_mut().ok_or("Rouvre le mode photo.")?;
        let number = |name: &str| {
            v[name]
                .as_f64()
                .map(|n| n as f32)
                .filter(|n| n.is_finite())
                .ok_or("Réglage invalide.")
        };
        match v["id"].as_str() {
            Some("lens") => {
                s.lens = v["lens"]
                    .as_str()
                    .and_then(Lens::parse)
                    .ok_or("Caméra inconnue.")?;
            }
            Some("keep") => {
                self.walking = s.lens;
                self.anchor = None;
                self.elapsed = 0.;
            }
            Some("photo") => {
                let stance = Stance::parse(v["pose"].as_str().unwrap_or("natural"))
                    .ok_or("Pose inconnue.")?;
                if self.pose.is_none() && stance != Stance::Natural {
                    return Err("Libère tes mains pour prendre la pose.");
                }
                s.cursor = None;
                s.montage = false;
                s.playing = false;
                s.stance = stance;
                if v.get("angle").is_some() {
                    s.angle = number("angle")?.clamp(-180., 180.);
                    s.distance = number("distance")?.clamp(1.25, 12.);
                    s.elevation = number("elevation")?.clamp(-10., 55.);
                }
            }
            Some("replay") if self.film.duration() >= 1. => {
                s.montage = false;
                s.cursor = Some(0.);
                s.playing = !reduced;
            }
            Some("highlights") if self.highlights.len() > 0 => {
                s.montage = true;
                s.cursor = Some(0.);
                s.playing = !reduced;
            }
            Some("director") if s.cursor.is_some() => {
                let shot = v["shot"]
                    .as_str()
                    .and_then(DirectorShot::parse)
                    .ok_or("Plan inconnu.")?;
                let timelapse = v["timelapse"].as_bool().ok_or("Lumière inconnue.")?;
                s.director.shot = shot;
                s.director.timelapse = timelapse;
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

    fn render(&mut self, rig: &Rig, dt: f32, reduced: bool, aspect: f32) -> Option<(Frame, Shot)> {
        let duration = self.duration();
        let s = self.session.as_mut()?;
        if let Some(t) = &mut s.cursor {
            if s.playing {
                *t = (*t + dt).min(duration);
                s.playing = *t < duration;
            }
        }
        let s = self.session.as_ref()?;
        let take = self.displayed()?;
        let mut frame = take.walker;
        let lens = s.lens;
        let shot = if let Some((film, time, index)) = self.source(s) {
            let axis = film.at(0.)?.walker.heading();
            if lens == Lens::Tripod {
                // Seek in either direction to get exactly the same tripod.
                let mid = ((time / 3.).floor() * 3. + 1.5).min(film.duration());
                let anchor = film.at(mid)?.walker;
                Shot::tripod(anchor.feet(), anchor.heading(), aspect)
            } else {
                let framing = if lens == Lens::Aerial {
                    Shot::aerial(axis, time, reduced)
                } else if s.montage && s.director.shot == DirectorShot::Classic {
                    // Automatic edit: alternate angles at cuts. A chosen
                    // director path instead spans the complete edit.
                    let p = if reduced { 0. } else { time / film.duration() };
                    let pan = p * p * (3. - 2. * p);
                    if index % 2 == 1 {
                        Framing::orbit(axis - 115. - 26. * pan, 6. - 2. * pan, 18. - 12. * pan)
                    } else {
                        Framing::orbit(axis + 104. - 86. * pan, 3.3 + 5.2 * pan, 8. + 20. * pan)
                    }
                } else {
                    s.director.framing(s.cursor?, duration, reduced)
                };
                Shot::for_take(take, lens, aspect, framing)
            }
        } else {
            if s.stance != Stance::Natural {
                s.stance
                    .apply(rig, self.pose.as_ref()?, &mut frame.uniform.joints);
            }
            match lens {
                Lens::Tripod => Shot::tripod(frame.feet(), frame.heading(), aspect),
                Lens::Aerial => Shot::for_take(
                    take,
                    lens,
                    aspect,
                    Shot::aerial(frame.heading(), 6., reduced),
                ),
                _ => Shot::for_take(
                    take,
                    lens,
                    aspect,
                    Framing::orbit(frame.heading() + s.angle, s.distance, s.elevation),
                ),
            }
        };
        Some((frame, shot))
    }
}
impl App {
    fn studio_director(&self) -> Option<Director> {
        let studio = &self.trail.adventure.as_ref()?.studio;
        let film = &studio.film;
        let first = film.at(0.).or(studio.live.as_deref())?;
        let mid = film
            .at(0.5 * film.duration())
            .unwrap_or(first)
            .walker
            .feet();
        let projection = &self.layout.projection;
        Some(Director::new(
            first.walker.heading(),
            self.scene_unix_ms(),
            projection.center_lat_deg,
            projection.center_lon_deg,
            |x, z| self.trail_surface((mid.x + x).into(), (mid.z + z).into()),
        ))
    }

    fn exterior_view(&self) -> bool {
        matches!(self.nav_camera(), "chase" | "drone")
            && self.mode == CameraMode::Trail
            && self.gpu.is_some()
            && self.dawn.is_none()
            && self.seat.is_none()
            && !self.trail.free.swimming
            && self.trail.rig.is_some()
    }

    pub(in crate::app) fn interrupt_shot(&mut self) {
        self.nav.details.interrupt();
        if let Some(a) = self.trail.adventure.as_mut() {
            a.studio.walking = Lens::Standard;
            a.studio.anchor = None;
        }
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

    pub(in crate::app) fn group_studio(&self) -> bool {
        self.trail
            .adventure
            .as_ref()
            .and_then(|a| a.studio.session.as_ref())
            .is_some_and(|s| s.group)
    }

    pub(in crate::app) fn body_camera(&self) -> bool {
        self.trail.adventure.as_ref().is_some_and(|a| {
            let studio = &a.studio;
            studio
                .session
                .as_ref()
                .map_or(studio.walking, |s| s.lens)
                .mounted()
        }) && self.studio_ready()
            && !self.dest_choosing()
            && self.flight.is_none()
    }

    fn shot_camera(&self, shot: Shot, frame: &Frame) -> Camera {
        if let Some((point, pitch_deg, fov_y_deg)) = self.trail.rig.as_ref().and_then(|rig| {
            shot.lens
                .mount(rig, &frame.uniform.joints, self.weather.reduced)
        }) {
            return Camera {
                position: Mat4::from_cols_array(&frame.uniform.model).transform_point3(point),
                heading_deg: frame.heading(),
                pitch_deg,
                fov_y_deg,
            };
        }
        let framing = shot.framing;
        let distance = framing.range.hypot(framing.lift);
        let mut focus = shot.focus + Vec3::Y * (1. + 0.36 * (2.6 - distance).clamp(0., 1.));
        let ground = self.trail_ground_at(focus.x.into(), focus.z.into()) as f32;
        focus.y = focus.y.max(ground + 0.72);
        self.follow_camera(
            focus,
            framing.heading,
            framing.range,
            framing.lift,
            0.,
            framing.fov,
        )
    }

    /// The saved lens affects only the render pass. Never replace the
    /// navigation camera, alter the GPS or feed its heading into the walker.
    pub(in crate::app) fn walking_shot(&mut self, dt: f32) -> Option<Camera> {
        if !self.studio_ready() || self.dest_choosing() || self.flight.is_some() {
            return None;
        }
        let aspect = self.gpu_aspect();
        let a = self.trail.adventure.as_mut()?;
        let studio = &mut a.studio;
        let lens = studio.walking;
        if lens == Lens::Standard {
            return None;
        }
        let frame = studio.live.as_ref()?.walker;
        if !a.playback.paused() && !a.party.paused() {
            studio.elapsed += dt;
        }
        let anchor = studio.anchor.get_or_insert((frame.feet(), frame.heading()));
        let shot = if lens == Lens::Tripod {
            // Plant a new camera only after the subject leaves this shot.
            if frame.feet().distance(anchor.0) > 2.45 {
                *anchor = (frame.feet(), frame.heading());
            }
            Shot::tripod(anchor.0, anchor.1, aspect)
        } else {
            Shot {
                lens,
                focus: frame.feet(),
                framing: Shot::aerial(anchor.1, studio.elapsed, self.weather.reduced),
            }
        };
        Some(self.shot_camera(shot, &frame))
    }

    /// Dress the multiplayer slots from the same sample as the walker.
    /// No peer interpolation or live bystanders over a historical pose.
    pub(in crate::app) fn draw_studio_group(&mut self) -> Option<usize> {
        let studio = &self.trail.adventure.as_ref()?.studio;
        let take = studio.displayed()?;
        let sky = studio.session.as_ref()?.light;
        let gpu = self.gpu.as_mut()?;
        let wardrobe = self.trail.wardrobe.as_mut()?;
        gpu.set_impostors(&[]);
        for (i, body) in gpu.runner.others.iter_mut().enumerate() {
            body.visible = i < take.partners.len();
            body.lod0 = true;
        }
        for (i, mut frame) in take.partners.iter().copied().enumerate() {
            if let Some((_, sun)) = sky {
                frame.relight(sun);
            }
            if let Some(body) = gpu.runner.others.get_mut(i) {
                body.shadow_on = frame.uniform.params[1] > 0.01
                    && sky.map_or(gpu.lighting.casts_shadows, |(_, sun)| sun.casts_shadows);
            }
            let mut scratch = frame.uniform.joints;
            gpu.dress_other_runner(i, wardrobe, Some(frame.look), &mut scratch);
            gpu.write_other_runner(i, &frame.uniform);
        }
        Some(take.partners.len())
    }

    fn close_studio(&mut self) {
        if let Some(a) = self.trail.adventure.as_mut() {
            if let Some(s) = a.studio.session.take() {
                if s.resume && a.playback == Playback::Paused && a.studio_available() {
                    a.playback = Playback::Active;
                }
                if s.group {
                    // There is a gap in the filmed samples, not in the game.
                    a.studio.clear();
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
        let director = if v["id"] == "open" {
            if !self.studio_ready() {
                return Err("Choisis Poursuite ou Drone et rejoins le sentier hors du refuge, du bivouac et des passages techniques.");
            }
            self.release_trail_input();
            self.studio_director()
        } else {
            None
        };
        let a = self
            .trail
            .adventure
            .as_mut()
            .ok_or("Aucune aventure en cours.")?;
        match v["id"].as_str() {
            Some("open") if !a.studio.active() => {
                let group = a.party.in_group();
                a.studio
                    .highlights
                    .consider(&a.studio.film, true, Take::cue);
                a.studio.session = Some(Session {
                    resume: !group && !a.playback.paused(),
                    group,
                    lens: a.studio.walking,
                    montage: false,
                    director: director.ok_or("Aucune image disponible.")?,
                    light: None,
                    angle: 150.,
                    distance: 3.4,
                    elevation: 8.,
                    stance: Stance::Natural,
                    cursor: None,
                    playing: false,
                });
                if !group {
                    a.playback = Playback::Paused;
                }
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

    pub(in crate::app) fn cinema_frame(&mut self, dt: f32, changing_mode: bool) -> bool {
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
        let aspect = self.gpu_aspect();
        let (Some(a), Some(rig)) = (&mut self.trail.adventure, &self.trail.rig) else {
            return false;
        };
        let Some((mut frame, shot)) = a.studio.render(rig, dt, self.weather.reduced, aspect) else {
            self.close_studio();
            return false;
        };
        let projection = &self.layout.projection;
        let duration = a.studio.duration();
        let session = a.studio.session.as_mut().unwrap();
        session.light = session.sun_ms(duration).map(|ms| {
            let sun = lighting(
                SunMode::RealTime,
                ms,
                projection.center_lat_deg,
                projection.center_lon_deg,
            );
            frame.relight(sun);
            (ms, sun)
        });
        let casts = session.light.map(|(_, sun)| sun.casts_shadows);
        let feet = frame.feet();
        let mounted = shot.lens.mounted();
        self.camera = self.shot_camera(shot, &frame);
        if let (Some(gpu), Some(wardrobe)) = (&mut self.gpu, &mut self.trail.wardrobe) {
            // Rebuild only when the recorded outfit changes. Keep the saved
            // contact matrices rather than solving IK on today's ground.
            let mut scratch = frame.uniform.joints;
            if let Some(mesh) = wardrobe.update(frame.look, &mut scratch, |_, _| 0.) {
                gpu.dress_runner(&mesh);
            }
            gpu.write_walker(&frame.uniform, mounted);
            gpu.runner.visible = gpu.runner.loaded();
            gpu.runner.shadow_on =
                frame.uniform.params[1] > 0.01 && casts.unwrap_or(gpu.lighting.casts_shadows);
            gpu.vegetation.runner_fade = [feet.x, feet.y + 1.1, feet.z, 2.];
        }
        true
    }
}

impl App {
    /// Temporarily borrow the sky after normal lighting and weather have run.
    /// Restore it before simulation or DOM callbacks can observe the frame.
    pub(in crate::app) fn apply_studio_light(
        &mut self,
    ) -> Option<impl FnOnce(&mut crate::gpu::Gpu)> {
        let (ms, sun) = self
            .trail
            .adventure
            .as_ref()?
            .studio
            .session
            .as_ref()?
            .light?;
        let gpu = self.gpu.as_mut()?;
        let saved = (
            gpu.lighting,
            gpu.sky_rotation,
            gpu.moon,
            gpu.moon_shadow,
            gpu.meteor,
        );
        let eye = self.camera.position;
        let (lon, lat) = self.layout.projection.to_wgs84(eye.x.into(), eye.z.into());
        gpu.lighting = pyren3d_terrain::weather::apply_to_lighting(&sun, &self.weather.render);
        gpu.sky_rotation = crate::celestial::sky_rotation(ms, lat, lon);
        gpu.moon = crate::celestial::moon(ms, lat, lon, eye.y.into());
        gpu.moon_shadow = gpu.moon.disc[..3].try_into().unwrap();
        gpu.meteor = [[0.; 4]; 2];
        Some(move |gpu: &mut crate::gpu::Gpu| {
            (
                gpu.lighting,
                gpu.sky_rotation,
                gpu.moon,
                gpu.moon_shadow,
                gpu.meteor,
            ) = saved;
        })
    }
}
