//! Independent flight in the shared massif. The walking checkpoint stays at launch until a successful
//! landing. Never let a transient camera position enter the passport.
use super::*;
use pyren3d_terrain::{
    aventure_atlas::flights::Recorder,
    paraglider::{airflow, thermal_cues, Air, Flight, Ground, Outcome, Phase, Surface, ThermalCue},
};

#[path = "app_wing_school.rs"]
mod school;
pub(in crate::app) use school::School;

pub(super) struct Pilot {
    flight: Flight,
    turn: f64,
    brake: f64,
    recorder: Option<Recorder>,
    cues: Vec<ThermalCue>,
    next_cues: f64,
}

impl Pilot {
    fn new(flight: Flight) -> Self {
        Self {
            flight,
            turn: 0.,
            brake: 0.,
            recorder: None,
            next_cues: 0.,
            cues: Vec::new(),
        }
    }
}

impl crate::app::TrailModeState {
    fn pilot(&self) -> Option<&Pilot> {
        if let Some(s) = &self.school {
            s.pilot.as_ref()
        } else {
            self.adventure.as_ref()?.wing.as_ref()
        }
    }

    fn wing_mut(&mut self) -> Option<&mut Option<Pilot>> {
        if let Some(s) = &mut self.school {
            Some(&mut s.pilot)
        } else {
            Some(&mut self.adventure.as_mut()?.wing)
        }
    }

    pub(in crate::app) fn flight_cues(&self) -> &[ThermalCue] {
        self.pilot().map_or(&[], |p| &p.cues)
    }
}

impl Adventure {
    fn flight_air(&self, altitude: f64) -> Air {
        crate::wing_sites::flight_air(
            climate::game_time(js_sys::Date::now() / 1000.),
            altitude,
            self.journey.ambient() >= 0.6,
            1. - self.physio.run.rt.fatigue.legs,
        )
    }

    fn launch_ready(&self) -> Result<(), &'static str> {
        if self.orders.is_some()
            || self.party.in_group()
            || self.party.paused()
            || (self.book.plan.traverse.is_some() && self.book.plan.next_id().is_some())
        {
            return Err("Décollage possible hors cordée, traversée et suivi vérifié.");
        }
        if self.playback.paused() {
            return Err("Reprends la partie pour décoller.");
        }
        if self.save_error.is_some()
            || self.book.indoors
            || self.journey.on_climb()
            || self.climb_order.is_some()
            || self.fall.is_some()
            || self.journey.resting()
            || self.journey.waiting()
            || self.journey.stopped(&self.physio.run)
            || self.journey.distress_cause(&self.physio.run).is_some()
            || self.pack.camped()
            || self.preview.is_some()
            || self.departure.is_some()
            || self.sight.is_some()
            || self.background_walk.pending()
        {
            return Err("Reprends la marche libre avant de préparer la voile.");
        }
        if self.journey.limping(self.physio.run.clock_s) {
            return Err("Attends de retrouver tes appuis pour courir au décollage.");
        }
        self.pack.paraglider_ready()
    }
}

impl App {
    pub(in crate::app) fn paraglider_pose(&self) -> Option<Flight> {
        Some(self.trail.pilot()?.flight)
    }

    pub(in crate::app) fn paraglider_brake(&self) -> f32 {
        self.trail.pilot().map_or(0., |p| p.brake as f32)
    }

    fn flying_ground(&self, p @ [x, y]: [f64; 2]) -> Option<Ground> {
        if !self.bounds.contains(x, y) || !self.refuge_state.loaded {
            return None;
        }
        let f = self.trail_state.areas.as_ref()?.flags_at(x, y);
        Some(crate::wing_sites::flight_ground(
            self.trail_surface(x, y)?.into(),
            f,
            self.refuge_state.walls.outside(p.into()).to_array() == p,
        ))
    }

    fn pilot_command(&mut self, v: &Value, paused: bool) -> Reply {
        match v["command"].as_str() {
            Some("reserve") if !paused => {
                let pilot = self
                    .trail
                    .wing_mut()
                    .and_then(Option::as_mut)
                    .ok_or("Vol terminé.")?;
                pilot.flight.deploy_reserve()?;
                pilot.brake = 0.;
                pilot.turn = 0.;
                Ok(json!({}))
            }
            Some("steer") => {
                let w = self
                    .trail
                    .wing_mut()
                    .and_then(Option::as_mut)
                    .ok_or("Vol terminé.")?;
                w.turn = v["turn"].as_f64().unwrap_or_default().clamp(-1., 1.);
                w.brake = v["brake"].as_f64().unwrap_or_default().clamp(0., 1.);
                Ok(json!({}))
            }
            Some("look") if self.paraglider_pose().is_some() => {
                let delta = |k: &str| v[k].as_f64().unwrap_or_default().clamp(-25., 25.) as f32;
                self.trail_orbit(delta("x"), delta("y"));
                Ok(json!({}))
            }
            Some("camera") if self.paraglider_pose().is_some() => {
                self.nav_select(if self.trail.eye_pitch.is_some() {
                    "chase"
                } else {
                    "eyes"
                });
                Ok(json!({}))
            }
            _ => Err("Commande indisponible pendant cette phase du vol."),
        }
    }

    pub(super) fn paraglider_command(&mut self, v: &Value) -> Reply {
        if self.trail.school.is_some() {
            return Err("Quitte l’école de vol.");
        }
        let a = self.trail.adventure.as_mut().ok_or("Aventure fermée.")?;
        match v["command"].as_str() {
            Some("state") => {
                let flight = a.wing.as_ref().map(|w| w.flight);
                let mut state = json!({
                    "flight": flight, "message": a.flight_result,
                    "paused": a.playback.paused(), "eyes": self.trail.eye_pitch.is_some(),
                    "wind":flight.map(|f| f.flow.wind_mps*3.6), "from":flight.map(|f| f.flow.wind_dir_deg),
                    "temperature":flight.map(|f|school::temperature(climate::game_time(js_sys::Date::now()/1000.),&f)),
                    "summary":a.book.flights.recent.first().filter(|_| a.flight_summary),
                });
                state["nearby"] = json!(self.nearby_pilots());
                return Ok(state);
            }
            Some("reserve" | "steer" | "look" | "camera") => {
                let paused = a.playback.paused();
                return self.pilot_command(v, paused);
            }
            Some("pause") if a.wing.is_some() => {
                a.playback.toggle();
                return Ok(json!({"paused":a.playback.paused()}));
            }
            Some("cancel")
                if a.wing
                    .as_ref()
                    .is_some_and(|p| p.flight.phase != Phase::Flying) =>
            {
                self.finish_paraglider("Décollage interrompu.".into());
                return Ok(json!({}));
            }
            Some("check" | "launch") if a.wing.is_none() => {}
            _ => return Err("Commande indisponible pendant cette phase du vol."),
        }
        let [x, y] = [self.trail.free.x, self.trail.free.y];
        let heading = v["heading"]
            .as_f64()
            .unwrap_or(self.trail.free.course_deg)
            .rem_euclid(360.);
        let air = a.flight_air(self.trail.feet[1]);
        let ready = a.launch_ready().and_then(|_| {
            if self.seat.is_some()
                || self.trail.free.swimming
                || self.trail.free.target.is_some()
                || self.trail.free.speed > 0.1
                || a.physio.pending_m > 0.
                || a.follow.is_some()
            {
                return Err("Arrête-toi à pied et coupe le guidage pour déplier la voile.");
            }
            Ok(())
        });
        let terrain = |p| self.flying_ground(p);
        let flight =
            ready.and_then(|_| Flight::new([x, y, self.trail.feet[1]], heading, air, &terrain));
        if v["command"] == "check" {
            let flow = airflow([x, y, self.trail.feet[1]], air, &terrain);
            let (east, north) = heading.to_radians().sin_cos();
            let grade = terrain([x, y])
                .zip(terrain([x + 20. * east, y + 20. * north]))
                .map(|(start, end)| (start.height_m - end.height_m) * 5.);
            return Ok(json!({
                "heading": heading, "grade": grade, "wind": flow.wind_mps*3.6,
                "from":flow.wind_dir_deg,"gust":flow.gust_mps*3.6,"flow":flow,
                "blocked":flight.err(),
            }));
        }
        let flight = flight?;
        self.write_adventure()?;
        self.release_trail_input();
        self.trail.snapper.release();
        self.trail.heading = heading;
        self.nav_select("chase");
        let a = self.trail.adventure.as_mut().unwrap();
        a.playback.activity();
        a.flight_result = None;
        a.flight_summary = false;
        a.wing = Some(Pilot::new(flight));
        Ok(json!({"flight":flight}))
    }

    pub(in crate::app) fn paraglider_frame(&mut self, dt: f64) -> bool {
        let air = if let Some(s) = &self.trail.school {
            if s.waiting() {
                // Refined terrain can arrive between two launch checks. Keep
                // the pilot and camera on the drawn slope while it streams in.
                let [x, _, y] = self.trail.feet;
                self.trail.feet[1] = self.trail_ground_at(x, y);
                return true;
            }
            if s.paused() || ui::page_hidden() {
                return true;
            }
            let time = s.time();
            crate::wing_sites::flight_air(
                time,
                self.trail.feet[1],
                crate::wing_sites::school_daylight(time),
                1.,
            )
        } else {
            let Some(a) = &self.trail.adventure else {
                return false;
            };
            let Some(pilot) = &a.wing else {
                return false;
            };
            if ui::page_hidden() || a.playback.paused() {
                return true;
            }
            a.flight_air(pilot.flight.position[2])
        };
        let mut pilot = self.trail.wing_mut().unwrap().take().unwrap();
        let flight = &mut pilot.flight;
        let terrain = |p| self.flying_ground(p);
        let strip = if self.trail.school.is_some() {
            crate::wing_sites::refresh_launch(flight, air, &terrain)
        } else {
            Ok(())
        };
        let outcome = match strip {
            Ok(()) => flight.step(dt.min(0.25), pilot.turn, pilot.brake, air, &terrain),
            Err(reason) => Outcome::Aborted(reason),
        };
        let [x, y, h] = flight.position;
        match outcome {
            Outcome::Active => {
                if flight.phase == Phase::Flying {
                    let recorder = pilot.recorder.get_or_insert_with(|| {
                        Recorder::airborne(flight, js_sys::Date::now() / 1000.)
                    });
                    recorder.sample(flight, false);
                }
                if flight.elapsed_s >= pilot.next_cues {
                    pilot.cues = thermal_cues(flight.position, air, &terrain);
                    pilot.cues.sort_by(|a, b| {
                        let range = |c: &ThermalCue| (c.bird[0] - x).hypot(c.bird[1] - y);
                        range(a).total_cmp(&range(b))
                    });
                    pilot.cues.truncate(3);
                    pilot.next_cues = flight.elapsed_s + 1.;
                }
                self.trail.feet = [x, h, y];
                self.trail.heading = flight.heading_deg;
                self.trail.speed = flight.groundspeed_mps;
                self.trail.slope = 0.;
                *self.trail.wing_mut().unwrap() = Some(pilot);
            }
            _ if self.trail.school.is_some() => {
                let s = self.trail.school.as_mut().unwrap();
                s.finish(&mut pilot, outcome);
                s.pilot = Some(pilot);
            }
            Outcome::Aborted(reason) => self.finish_paraglider(reason.into()),
            Outcome::OutOfBounds => {
                self.finish_paraglider("Limite du terrain · Retour au décollage".into())
            }
            Outcome::Landed { .. } => self.land_paraglider(pilot),
        }
        true
    }

    fn land_paraglider(&mut self, mut pilot: Pilot) {
        let f = &mut pilot.flight;
        let [x, y, _] = f.position;
        let ground = self.adventure_ground(x, y);
        let accessible = self.refuge_state.walls.outside([x, y].into()).to_array() == [x, y]
            && self
                .flying_ground([x, y])
                .is_some_and(|g| !matches!(g.surface, Surface::Ice | Surface::Water));
        let a = self.trail.adventure.as_mut().unwrap();
        let now = climate::game_time(js_sys::Date::now() / 1000.);
        let run = &mut a.physio.run;
        aventure::refresh(run, now, climate::simulation(now));
        a.journey.prepare_with_pack(run, &a.pack, 1);
        // Crossing a locked zone never unlocks a position on foot. Keep the
        // last valid checkpoint for rescue, log the actual impact coordinates.
        if accessible && a.journey.strict_segment(run, [x, y], [x, y]).is_ok() {
            a.journey.resume_after_flight(run, [x, y, ground]);
            self.trail.free = FreeRunner::new(x, y, f.heading_deg);
        } else {
            f.severity = 1.;
        }
        a.book.resume_after_flight();
        let recorder = pilot
            .recorder
            .unwrap_or_else(|| Recorder::airborne(f, js_sys::Date::now() / 1000.));
        a.book.log_landing(recorder, f, run.rt.session.ascent_m);
        a.flight_summary = true;
        a.journey.landing_impact(run, f.severity);
        a.suspended = None;
        a.last_survey = None;
        a.physio.frame = None;
        a.physio.boost = false;
        self.trail.stats.low = None;
        let rescue = a.journey.distress_cause(run).is_some();
        let message = if rescue {
            "Choc grave · Appelle les secours"
        } else if f.severity > 0. {
            "Atterrissage brutal · Blessure à soigner"
        } else if a.book.flights.recent[0].earned.is_empty() {
            "Posé · Retour à pied"
        } else {
            "Posé · Nouveau défi réussi dans le carnet de vol"
        };
        self.finish_paraglider(message.into());
        if rescue {
            self.begin_distress();
        } else {
            self.adventure_checkpoint();
        }
    }

    fn finish_paraglider(&mut self, message: String) {
        let a = self.trail.adventure.as_mut().unwrap();
        a.wing = None;
        a.absence = Absence::new(js_sys::Date::now() / 1000.);
        a.flight_result = Some(message);
        self.release_trail_input();
        self.trail_place_free();
        self.nav_select("chase");
    }
}
