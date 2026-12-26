//! Solo flight. The walking checkpoint stays at launch until a successful
//! landing. Never let a transient camera position enter the passport.
use super::*;
use pyren3d_terrain::paraglider::{Air, Flight, Ground, Outcome, Phase};

#[derive(Clone, Copy)]
pub(super) struct Pilot {
    flight: Flight,
    turn: f64,
    brake: f64,
}

impl Adventure {
    fn flight_air(&self) -> Air {
        let v = climate::weather(climate::game_time(js_sys::Date::now() / 1000.)).values;
        use pyren3d_terrain::weather::{conditions_at, MeteoParams, Source};
        let altitude = self.wing.map_or(v.elevation_m, |p| p.flight.position[2]);
        let weather = conditions_at(MeteoParams::v1(), &v, Source::Adventure, altitude);
        Air {
            wind_mps: weather.wind_mps,
            wind_dir_deg: v.wind_dir_deg,
            gust_mps: weather.gust_mps,
            precipitating: v.precip_mm_h > 0.,
            storm: v.code >= 95,
            visibility_ok: self.journey.ambient() >= 0.6 && weather.visibility_m >= 1000.,
            fitness: (1. - self.physio.run.rt.fatigue.legs).clamp(0., 1.),
        }
    }

    fn launch_ready(&self) -> Result<(), &'static str> {
        if self.orders.is_some()
            || !self.party.partners().is_empty()
            || self.party.paused()
            || (self.book.plan.traverse.is_some() && self.book.plan.next_id().is_some())
        {
            return Err("Vol réservé à l’exploration solo, hors traversée et suivi vérifié.");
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
        self.pack.paraglider_ready()
    }
}

impl App {
    pub(in crate::app) fn paraglider_pose(&self) -> Option<Flight> {
        Some(self.trail.adventure.as_ref()?.wing?.flight)
    }

    pub(in crate::app) fn paraglider_brake(&self) -> f32 {
        self.trail
            .adventure
            .as_ref()
            .and_then(|a| a.wing)
            .map_or(0., |p| p.brake as f32)
    }

    fn flying_ground(&self, p @ [x, y]: [f64; 2]) -> Option<Ground> {
        if !self.bounds.contains(x, y) || !self.refuge_state.loaded {
            return None;
        }
        let f = self.trail_state.areas.as_ref()?.flags_at(x, y);
        Some(Ground {
            height_m: self.trail_surface(x, y)?.into(),
            clear: !f.forest
                && !f.water
                && !f.glacier
                && !f.bare_rock
                && !f.scree
                && self.refuge_state.walls.outside(p.into()).to_array() == p,
        })
    }

    pub(super) fn paraglider_command(&mut self, v: &Value) -> Reply {
        let a = self.trail.adventure.as_mut().ok_or("Aventure fermée.")?;
        let air = a.flight_air();
        match v["command"].as_str() {
            Some("state") => {
                return Ok(json!({
                    "flight": a.wing.map(|w| w.flight), "message": a.flight_result,
                    "paused": a.playback.paused(), "eyes": self.trail.eye_pitch.is_some(),
                    "wind":air.wind_mps * 3.6, "from":air.wind_dir_deg,
                }))
            }
            Some("steer") => {
                let w = a.wing.as_mut().ok_or("Vol terminé.")?;
                w.turn = v["turn"].as_f64().unwrap_or_default().clamp(-1., 1.);
                w.brake = v["brake"].as_f64().unwrap_or_default().clamp(0., 1.);
                return Ok(json!({}));
            }
            Some("look") if a.wing.is_some() => {
                let delta = |k: &str| v[k].as_f64().unwrap_or_default().clamp(-25., 25.) as f32;
                self.trail_orbit(delta("x"), delta("y"));
                return Ok(json!({}));
            }
            Some("camera") if a.wing.is_some() => {
                self.nav_select(if self.trail.eye_pitch.is_some() {
                    "chase"
                } else {
                    "eyes"
                });
                return Ok(json!({}));
            }
            Some("pause") if a.wing.is_some() => {
                a.playback.toggle();
                return Ok(json!({"paused":a.playback.paused()}));
            }
            Some("cancel") if a.wing.is_some_and(|p| p.flight.phase != Phase::Flying) => {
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
            let (east, north) = heading.to_radians().sin_cos();
            let grade = terrain([x, y])
                .zip(terrain([x + 20. * east, y + 20. * north]))
                .map(|(start, end)| (start.height_m - end.height_m) * 5.);
            return Ok(json!({
                "heading": heading, "grade": grade, "wind": air.wind_mps*3.6,
                "from":air.wind_dir_deg,"gust":air.gust_mps*3.6,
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
        a.wing = Some(Pilot {
            flight,
            turn: 0.,
            brake: 0.,
        });
        Ok(json!({"flight":flight}))
    }

    pub(in crate::app) fn paraglider_frame(&mut self, dt: f64) -> bool {
        let Some(a) = self.trail.adventure.as_ref() else {
            return false;
        };
        let Some(mut pilot) = a.wing else {
            return false;
        };
        let flight = &mut pilot.flight;
        let outcome = if ui::page_hidden() || a.playback.paused() {
            Outcome::Active
        } else {
            flight.step(
                dt.min(0.25),
                pilot.turn,
                pilot.brake,
                a.flight_air(),
                &|p| self.flying_ground(p),
            )
        };
        let [x, y, h] = flight.position;
        match outcome {
            Outcome::Active => {
                self.trail.feet = [x, h, y];
                self.trail.heading = flight.heading_deg;
                self.trail.speed = flight.groundspeed_mps;
                self.trail.slope = 0.;
                self.trail.adventure.as_mut().unwrap().wing = Some(pilot);
            }
            Outcome::Aborted(reason) => self.finish_paraglider(reason.into()),
            Outcome::OutOfBounds => {
                self.finish_paraglider("Limite du terrain · Retour au décollage".into())
            }
            Outcome::Landed { hard: true } => {
                self.finish_paraglider("Atterrissage brutal · Retour au décollage".into())
            }
            Outcome::Landed { hard: false } => {
                let a = self.trail.adventure.as_mut().unwrap();
                // Recheck local access with the weather at touchdown. A flight
                // can cross a locked passage but cannot put the walker in it.
                let now = climate::game_time(js_sys::Date::now() / 1000.);
                let run = &mut a.physio.run;
                aventure::refresh(run, now, climate::simulation(now));
                a.journey.prepare_with_pack(run, &a.pack, 1);
                if a.journey.strict_segment(run, [x, y], [x, y]).is_err() {
                    self.finish_paraglider("Zone interdite · Retour au décollage".into());
                    return true;
                }
                a.journey.resume_after_flight(run, flight.position);
                a.book.resume_after_flight();
                a.suspended = None;
                a.last_survey = None;
                a.physio.frame = None;
                a.physio.boost = false;
                self.trail.stats.low = None;
                self.trail.free = FreeRunner::new(x, y, flight.heading_deg);
                self.finish_paraglider(format!(
                    "Posé · {:.0} m en {:.0} s · Retour à pied",
                    flight.distance_m, flight.elapsed_s
                ));
                self.adventure_checkpoint();
            }
        }
        true
    }

    fn finish_paraglider(&mut self, message: String) {
        let a = self.trail.adventure.as_mut().unwrap();
        a.wing = None;
        a.flight_result = Some(message);
        self.release_trail_input();
        self.trail_place_free();
        self.nav_select("chase");
    }
}
