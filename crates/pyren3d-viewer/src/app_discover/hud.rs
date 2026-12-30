//! Live values and a time-sliced projection of the remaining route.
use super::*;
use pyren3d_terrain::sortie::sim::{Phase, Sortie};

pub(super) fn effort(s: &Sortie, hr: f64) -> f64 {
    let a = &s.rt.engine.athlete;
    ((hr - a.hr_rest) / (a.hr_max - a.hr_rest).max(1.)).clamp(0., 1.)
}

fn add_readings(state: &mut Value, physio: &crate::app::app_trail::Physio) {
    let run = &physio.run;
    state["vitals"] = physio.readings.snapshot(run);
    state["portions"] = json!(run.rt.fuel.stock.iter().map(|item| item.left).sum::<u32>());
}

fn map_points(r: &pyren3d_terrain::sortie::route::RouteProfile) -> Vec<[f64; 3]> {
    let stride = r.pts.len().div_ceil(4096);
    r.pts
        .iter()
        .enumerate()
        .filter(|(i, _)| i % stride == 0 || *i + 1 == r.pts.len())
        .map(|(_, p)| [p.x, p.y, p.h])
        .collect()
}

impl App {
    // Requested once when the dialog opens. Do not copy the full recording
    // into the stored report or transfer it on every animation frame.
    fn solo_results(&self) -> Reply {
        let b = self
            .sortie
            .bilan
            .as_ref()
            .filter(|_| crate::sortie::bilan_open())
            .ok_or("Bilan indisponible.")?;
        let analysis = b.analysis.as_ref().ok_or("Bilan sans analyse.")?;
        let mut result = json!({
            "demo":self.sortie.demo,"retry":self.sortie.retry,
            "name":b.name,"seconds":b.totals.total_s,"distance":b.totals.distance_m,
            "ascent":b.totals.ascent_m,"descent":b.totals.descent_m,
            "moving":b.totals.moving_s,"pace":b.totals.pace_s_per_km,"averageHr":b.totals.hr_avg,
            "thermalHistory":b.physio.and_then(|p| p.thermal_history),
            "thermalSectors":analysis.thermal_sectors,
            "drunk":b.water.map(|w| (w.drunk_l * 1000.).round()),"eaten":b.nutrition.eaten_g.round(),
            "start":b.start_unix_s * 1000., "weather":b.weather,
            "completed":b.completed(),
            "initial":analysis.initial,"mean":analysis.mean,"comparison":analysis.comparison,
            "reason":analysis.withdrawal.as_ref().or(analysis.blocked.as_ref()),
            "incidents":b.incidents, "events":b.events,
        });
        if let Some(run) = self
            .sortie
            .replay_run()
            .filter(|run| !b.interrupted && run.samples.len() == b.totals.total_s as usize)
        {
            if let Some(route) = run
                .route
                .as_ref()
                .filter(|r| r.pts.len() > 1 && r.total_m() > 0.)
            {
                // Same cadence as competition replay, including the origin.
                let trace: Vec<_> = std::iter::once(0.)
                    .chain(run.samples.iter().skip(14).step_by(15).map(|s| s.d))
                    .collect();
                let flasks = run.rt.hydration.as_ref().map_or(0, |h| {
                    h.stock
                        .iter()
                        .filter(|c| c.contenance_l <= 0.8)
                        .map(|c| c.units.len())
                        .sum::<usize>()
                });
                let station = run.station_site();
                result["replay"] = json!({"points":map_points(route), "m":route.total_m(), "grid":self.course_grid(),
                    "trace":trace,"flasks":flasks,"gestures":crate::trail_actions::replay_cues(run),
                    "aid":station.map(|(m,_)|m),
                    "banana":station.is_some_and(|(_,fruit)|fruit),"circuit":route.circuit});
                result["events"] = journal(run);
                result["actual"] = json!(run.solo_metrics());
            }
        }
        Ok(result)
    }

    fn camp_feet(&self) -> glam::Vec2 {
        glam::Vec2::new(self.trail.feet[0] as f32, self.trail.feet[2] as f32)
    }

    fn camp_state(&self) -> Value {
        let feet = self.camp_feet();
        let camp = self.personal_camp;
        json!({
            "fabric":camp.map(|c|c.fabric), "distance":camp.map(|c|feet.distance(c.hearth).round()),
            "near":camp.is_some_and(|c|c.nearby(feet)), "lit":camp.is_some_and(|c|c.lit),
            "canLight":self.camp_fire_allowed(), "shifted":self.dawn_offset_ms.is_some(),
            "rate":self.seat.as_ref().map(|s|s.rate)
        })
    }

    fn camp_control(&mut self, v: &Value) -> Reply {
        use crate::personal_camp::{pitch, sunrise, FABRICS};
        if !self.contemplative_active() || self.trail.free.swimming {
            return Err("Bivouac indisponible ici.");
        }
        let heading = self
            .seat
            .as_ref()
            .ok_or("Assieds-toi pour installer le camp.")?
            .heading;
        let feet = self.camp_feet();
        let near = self.personal_camp.is_some_and(|c| c.nearby(feet));
        let fabric = || {
            v["fabric"]
                .as_u64()
                .filter(|n| *n < FABRICS.len() as u64)
                .map(|n| n as usize)
                .ok_or("Choisis une couleur.")
        };
        match v["action"].as_str() {
            Some("pitch") => {
                let mut camp = pitch(feet, heading, fabric()?, |p| {
                    let (x, z) = (p.x as f64, p.y as f64);
                    if self
                        .trail_state
                        .areas
                        .as_ref()
                        .is_some_and(|a| a.in_water(x, z) || a.in_glacier(x, z))
                    {
                        return None;
                    }
                    self.trail_surface(x, z)
                })
                .ok_or("Pas assez de terrain plat. Essaie un peu plus loin.")?;
                camp.lit = self.camp_fire_allowed();
                self.personal_camp = Some(camp);
                let seat = self.seat.as_mut().unwrap();
                seat.heading = camp.facing(feet);
                seat.pitch = -5.;
            }
            Some("fabric") if near => self.personal_camp.as_mut().unwrap().fabric = fabric()?,
            Some("pack") => self.personal_camp = None,
            Some("fire") if near => {
                let allowed = self.camp_fire_allowed();
                let camp = self.personal_camp.as_mut().unwrap();
                if !camp.lit && !allowed {
                    return Err("La météo empêche d’allumer le feu.");
                }
                camp.lit = !camp.lit;
            }
            Some("sleep") if near => {
                let (lon, lat) = self
                    .layout
                    .projection
                    .to_wgs84(feet.x.into(), feet.y.into());
                let seat = self.seat.as_mut().unwrap();
                seat.time_ms =
                    sunrise(seat.time_ms, lat, lon).ok_or("Lever du soleil indisponible.")?;
                seat.rate = 1.;
                self.dawn_offset_ms = Some(seat.time_ms - js_sys::Date::now());
                self.personal_camp.as_mut().unwrap().lit = false;
            }
            Some("reset") => {
                self.dawn_offset_ms = None;
                let now = self.scene_unix_ms();
                let seat = self.seat.as_mut().unwrap();
                seat.time_ms = now;
                seat.rate = 1.;
            }
            _ => return Err("Rapproche-toi de ton bivouac."),
        }
        Ok(self.camp_state())
    }

    // A seat is a viewpoint, never a rest action or a way to skip a decision.
    // Use the same gate for the button, the command and automatic stand-up.
    pub(in crate::app) fn seat_available(&self) -> bool {
        self.walking_landscape()
            && !self.trail.free.swimming
            && self.trail.adventure.as_ref().is_none_or(|a| {
                let run = &a.physio.run;
                !a.playback.paused()
                    && a.preview.is_none()
                    && !run.rt.mods.swimming
                    && !a.book.indoors
                    && !a.party.paused()
                    && !a.journey.resting()
                    && !a.journey.stopped(run)
                    && a.journey.distress_cause(run).is_none()
                    && !run.rt.standing_still()
                    && a.pack.busy_s() == 0
                    && a.sight.is_none()
            })
    }

    pub(super) fn hud(&mut self, cmd: &str, v: &Value) -> Reply {
        if cmd == "touch" {
            self.touch_map(v);
            return Ok(json!({}));
        }
        if let Some(adventure) = self.trail.adventure.as_mut() {
            let run = &mut adventure.physio.run;
            match cmd {
                "intensity" => {
                    let setting = intensity(v, run.rt.control.intensity.unwrap_or(65));
                    run.rt.control.set_intensity(setting);
                    self.refresh_adventure_eta();
                    return Ok(json!({}));
                }
                "effort" => return Ok(explain(run)),
                "control" => match v["name"].as_str() {
                    Some("pause" | "pause-walk") => {
                        self.toggle_adventure_pause();
                        return Ok(json!({}));
                    }
                    Some("resume-route" | "cancel-route" | "stop-walk") => {
                        let result = match v["name"].as_str() {
                            Some("resume-route") => self.resume_walk(),
                            Some("cancel-route") => self.cancel_suspended_walk(),
                            _ => {
                                self.interrupt_walk();
                                Ok(())
                            }
                        };
                        if let Err(message) = result {
                            crate::trail_mode::show_pill(message, 4., true, now_ms() / 1000.);
                        }
                        return Ok(json!({}));
                    }
                    Some("home" | "sit" | "stand" | "gaze") => {}
                    Some("camera" | "snap") if self.seat.is_none() => {}
                    _ => return Err("Commande indisponible en aventure."),
                },
                "now" => {}
                _ => return Err("Commande indisponible en aventure."),
            }
        }
        if cmd == "results" {
            return self.solo_results();
        }
        if cmd == "report" {
            if self.trail_run().is_some_and(|r| r.started()) || self.sortie.bilan.is_none() {
                return Err("Bilan indisponible.");
            }
            crate::sortie::push(crate::sortie::SortieAction::ShowBilan);
            return Ok(json!({}));
        }
        if cmd == "control" && self.mode == CameraMode::Trail {
            use crate::trail_mode::TrailAction;
            use pyren3d_terrain::trail_mode::keys::SubMode;
            let name = v["name"].as_str().unwrap_or_default();
            let action = match name {
                "parenthese" => {
                    return self.dawn_control(
                        v["story"].as_str().unwrap_or("aube"),
                        v["value"].as_str().unwrap_or_default(),
                        v["seconds"].as_f64().unwrap_or_default(),
                    )
                }
                "camp" => return self.camp_control(&v["value"]),
                "sit" if self.seat_available() && self.seat.is_none() => {
                    let time_ms = self.scene_unix_ms();
                    let heading = if self.nav.overview() {
                        self.trail.heading as f32
                    } else {
                        self.camera.heading_deg
                    };
                    let (heading, pitch) = self
                        .fauna
                        .shelter
                        .as_ref()
                        .filter(|_| self.trail.adventure.is_some())
                        .and_then(|s| s.fire_view(self.camp_feet(), self.gpu_aspect()))
                        .unwrap_or((heading, 0.));
                    self.seat = Some(crate::app::Seat {
                        previous: self.nav_camera(),
                        heading,
                        pitch,
                        time_ms,
                        rate: if self.trail.adventure.is_some() {
                            1.
                        } else {
                            60.
                        },
                    });
                    self.release_trail_input();
                    self.nav_select("eyes");
                    return Ok(json!({"seated":true}));
                }
                "stand" => {
                    self.stand_up();
                    return Ok(json!({}));
                }
                "gaze" | "sun-speed" => {
                    let seat = self.seat.as_mut().ok_or("Assise inactive.")?;
                    let value = &v["value"];
                    if name == "gaze" {
                        seat.heading += value[0].as_f64().unwrap_or_default() as f32;
                        seat.pitch = (seat.pitch + value[1].as_f64().unwrap_or_default() as f32)
                            .clamp(-85., 85.);
                    } else if let Some(rate @ (1 | 60 | 600)) = value.as_u64() {
                        seat.rate = rate as f64;
                    }
                    return Ok(json!({}));
                }
                "home" => {
                    self.request_home();
                    return Ok(json!({}));
                }
                "mult" if self.trail.sub == SubMode::FreeRun => {
                    self.nav.speed_index = v["value"]
                        .as_str()
                        .and_then(|value| value.parse::<usize>().ok())
                        .filter(|&i| i < Params::v1().sortie.multiplicateurs.len())
                        .ok_or("Vitesse indisponible.")?;
                    return Ok(json!({}));
                }
                "snap" if self.trail.sub == SubMode::FreeRun => {
                    TrailAction::Key(TrailKey::ToggleSnap)
                }
                "reset" if self.trail.sub == SubMode::FreeRun => TrailAction::ResetStats,
                "camera" => {
                    self.nav_select(v["value"].as_str().unwrap_or("orbit"));
                    return Ok(json!({}));
                }
                "pause-walk" if self.trail.free.target.is_some() => {
                    self.nav.exploration.paused = !self.nav.exploration.paused;
                    return Ok(json!({}));
                }
                "stop-walk" if self.trail.sub == SubMode::FreeRun => {
                    self.stop_walk();
                    return Ok(json!({}));
                }
                "last" => TrailAction::ShowBilan,
                "pause" | "end" | "autoplay" | "gestion" | "mult"
                    if self.trail_realiste_active() =>
                {
                    crate::sortie::push(crate::sortie::SortieAction::Bar(
                        name.into(),
                        v["value"].as_str().unwrap_or_default().into(),
                    ));
                    return Ok(json!({}));
                }
                _ => return Err("Commande indisponible."),
            };
            crate::trail_mode::push(action);
            return Ok(json!({}));
        }
        if cmd == "now" && self.discovery_active() {
            let (time, distance, ascent) = self.discovery_metrics();
            let scene_ms = self
                .seat
                .as_ref()
                .filter(|_| self.trail.adventure.is_none())
                .map_or_else(|| self.scene_unix_ms(), |s| s.time_ms);
            let alt = self.adventure_altitude();
            let weather = self.weather.at(alt).map(|c| {
                // Use the phase at the climber, which can differ from the
                // weather code at the reference altitude of the massif.
                json!({
                    "label":c.label(), "temp":c.t_c, "wind":c.wind_kmh(),
                    "precipMmH":c.precip_mm_h, "snowing":c.snowing,
                    "wet":c.wet, "freshSnow":c.fresh_snow,
                })
            });
            let remaining = self.trail.walk.remaining(&self.trail.free);
            let mut state = json!({
                "metrics":self.trail_metrics(),"discovery":true, "free":true, "time":time, "distance":distance, "ascent":ascent,
                "alt":alt, "velocity":self.trail.speed,
                "slope":self.trail.slope.to_radians().tan(),
                "camera":self.nav_camera(), "following":self.nav.following,
                "walkRemaining":remaining,
                "walkName":self.nav.name,"walkPaused":self.nav.exploration.paused,
                "walkProfile":remaining.map(|d|self.nav.remaining(d)),
                "canSit":self.seat_available(),
                "camp":self.seat.as_ref().filter(|_|self.contemplative_active()).map(|_|self.camp_state()),
                "weather":weather, "seated":self.seat.is_some(), "scene":scene_ms/1000., "fork":self.trail.snapper.fork,"swimming":self.trail.free.swimming
            });
            if let Some(adventure) = &self.trail.adventure {
                // Read the last committed second, including after a resume.
                let run = &adventure.physio.run;
                let engine = &run.rt.engine;
                let hr = run.last_readout.map_or(engine.athlete.hr_rest, |r| r.hr);
                state["adventure"] = json!(true);
                state["studioReady"] = json!(self.studio_ready());
                state["suspendedWalk"] = json!(adventure.suspended.as_ref().map(|(_, name)| name));
                state["walkTotal"] = json!(self.nav.route_length());
                if let Some(kind) = adventure.ridge.as_ref().and_then(|r| r.cue()) {
                    state["ridge"] = json!(kind);
                }
                let daylight = adventure.clock.daylight_s(scene_ms);
                state["daylightS"] = json!(daylight);
                if daylight == Some(0.) {
                    state["sunrise"] = json!(adventure.clock.sunrise_s(scene_ms));
                }
                state["season"] =
                    json!(pyren3d_terrain::aventure::climate::season(scene_ms / 1000.));
                add_readings(&mut state, &adventure.physio);
                let guidance = self
                    .nav
                    .route
                    .last()
                    .filter(|_| remaining.is_some() && adventure.suspended.is_none())
                    .map(|&end| (self.nav.name.as_str(), end));
                state["journal"] =
                    adventure.status([self.trail.free.x, self.trail.free.y], guidance);
                if self.trail.speed > 0. && !self.trail.free.swimming {
                    state["footing"] = json!(adventure.journey.footing_warning());
                }
                state["stumbleReason"] = json!(adventure.journey.stumble_reason(run.clock_s));
                if let Some(fall) = adventure.fall.filter(|f| !f.grounded()) {
                    use pyren3d_terrain::aventure::Fall;
                    state["journal"]["distress"] = Value::Null;
                    state["journal"]["incident"] = Value::Null;
                    state["fall"] = json!(match fall.kind {
                        Fall::Stumble => "Trébuchement · Reprends tes appuis",
                        Fall::Injury => "Chute · Jambe douloureuse",
                        Fall::Slide => "Dévissage · Perte d’appui",
                    });
                }
                if self.nav.overview() {
                    state["journal"]["mapScale"] = json!(self.map_metres_per_pixel());
                }
                state["journal"]["heading"] = json!(self.camera.heading_deg);
                if self.tent_exit().is_some() {
                    state["journal"]["wake"]["emerging"] = json!(true);
                }
                if let Some((shelter, seconds)) = self.tent_view() {
                    let (_, door, fabric, tarp) = shelter.interior();
                    let wx = self.weather.conditions.as_ref();
                    state["journal"]["tent"] = json!({
                        "duvet": shelter.has_duvet(),
                        "seconds": seconds, "fabric": fabric, "tarp": tarp, "canDream": adventure.dream_remaining() > 0.,
                        "paused": adventure.playback.paused(), "still": crate::app::app_map::reduced_motion(),
                        "sun": self.sun_light().elevation_deg,
                        "side": (self.sun_light().azimuth_deg - door).to_radians().sin(),
                        "cloud": wx.map_or(0., |w| w.cloud),
                        "rain": wx.filter(|w| !w.snowing).map_or(0., |w| w.precip_mm_h),
                    });
                }
                let mut quick = quick_supplies(run, true);
                quick["sipMl"] = json!(run.rt.engine.params.hydratation.gorgee_ml);
                quick["equipment"] = adventure.pack.quick_gear();
                adventure.pack.describe_hands(
                    &mut quick["equipment"],
                    adventure.hand_context(state["journal"]["guarded"] == true),
                );
                quick["glacier"] =
                    json!(self.trail_state.areas.as_ref().is_some_and(
                        |areas| areas.in_glacier(self.trail.free.x, self.trail.free.y)
                    ));
                quick["shelter"] = json!(adventure.pack.can_survey_camp());
                quick["portions"] = Value::Array(
                    run.rt
                        .fuel
                        .stock
                        .iter()
                        .enumerate()
                        .filter(|(_, f)| f.left > 0 && f.portion.dilution_l == 0.)
                        .map(|(index, f)| {
                            json!({
                                "id":pyren3d_terrain::aventure::pack::Pack::food_id(index),
                                "name":f.nom, "count":f.left, "g":f.glucides_g
                            })
                        })
                        .collect(),
                );
                let hut = state["journal"]["guarded"] == true;
                quick["busy"] = json!(
                    run.rt.standing_still()
                        || adventure.pack.busy_s() > 0
                        || adventure.journey.resting()
                        || adventure.journey.waiting()
                );
                if hut {
                    quick["cup"] = json!(engine.params.hydratation.gorgee_ml);
                }
                if let Some(h) = &run.rt.hydration {
                    quick["untreated"] = json!(adventure.pack.next_sip_untreated());
                    state["water"] = json!(h.water_left_l());
                    state["capacity"] = json!(h.capacity_l());
                    if h.units_to_fill() > 0 {
                        let source = if hut {
                            Some(false)
                        } else {
                            self.adventure_water([self.trail.free.x, self.trail.free.y])
                                .map(|s| s.1)
                        };
                        if let Some(filter) = source {
                            quick["fill"] = json!({"filter":filter && h.has_filter(), "allowed":true,
                                "tablet":filter && !h.has_filter() && adventure.pack.tablets()>0,
                                "raw":filter && !h.has_filter() && adventure.pack.tablets()==0});
                        }
                    }
                }
                state["quick"] = quick;
                state["adventureEtaS"] =
                    json!(remaining
                        .map(|d| self.nav.remaining(d).1 / pyren3d_terrain::aventure::SPEED));
                state["paused"] = json!(adventure.playback.paused());
                state["idlePaused"] =
                    json!(adventure.playback == crate::adventure_playback::Playback::Idle);
                state["walkPaused"] = json!(adventure.playback.paused() || self.seat.is_some());
                state["intensity"] = json!(run.rt.control.intensity.unwrap_or(65));
                state["fatigue"] = json!(run.rt.visible_fatigue());
                state["hr"] = json!(hr);
                state["effort"] = json!(effort(run, hr));
                state["actual"] = json!(engine.cardiac_zone(hr));
                state["thresholds"] = json!(engine.cardiac_ticks());
                state["zoneNames"] = json!(engine.athlete.hr_zones.labels());
            } else {
                state["speed"] = json!(self.nav.speed_index);
            }
            return Ok(state);
        }
        if cmd == "eta-clear" {
            self.discover.live_eta = None;
            return Ok(json!({}));
        }
        let run = self
            .trail_run()
            .filter(|s| {
                matches!(s.phase, Phase::Running | Phase::Paused)
                    || (s.phase == Phase::Ready
                        && matches!(
                            cmd,
                            "now"
                                | "intensity"
                                | "route"
                                | "athlete"
                                | "effort"
                                | "incidents"
                                | "enable-events"
                        ))
            })
            .ok_or("Pas de sortie en cours.")?;
        let clock = run.clock_s;
        let requested = run.rt.control.intensity.unwrap_or(65);
        let setting = intensity(v, requested);
        let free =
            run.pending.is_none() && !self.sortie_guard_open() && !crate::sortie::bilan_open();
        match cmd {
            "athlete" => run
                .rt
                .profile
                .as_ref()
                .map(|p| json!({"html":pyren3d_terrain::physio::athlete_ui::card(p)}))
                .ok_or("Fiche athlète indisponible."),
            "effort" => Ok(explain(run)),
            "journal" => Ok(journal(run)),
            "incidents" => Ok(run.solo_snapshot(false).unwrap_or(Value::Null)),
            "enable-events" | "decide" if free => {
                let physio = self.trail.physio.as_mut().ok_or("Sortie indisponible.")?;
                if v["runId"].as_str() != Some(&physio.run_id) {
                    return Err("Cette sortie est terminée.");
                }
                if cmd == "enable-events" {
                    self.enable_solo_events(v["settings"].clone().try_into()?)?;
                } else {
                    physio.run.solo_decide(v["decision"].clone())?;
                }
                Ok(json!({}))
            }
            "now" => {
                let water = run.rt.hydration.as_ref();
                let carbs = run
                    .rt
                    .fuel
                    .stock
                    .iter()
                    .fold(0., |total, f| total + f.glucides_g * f64::from(f.left));
                let q = run.samples.last().or(run.origin.as_ref());
                let ready = run.phase == Phase::Ready;
                let [east, alt, north] = self.trail.feet;
                let pos = q.map_or([east, north, alt], |p| [p.x, p.y, p.h]);
                // Preview the hourly conditions at the simulated start time.
                let scene = if ready {
                    self.scene_unix_ms() / 1000.
                } else {
                    run.scene_unix_s()
                };
                let conditions = if ready {
                    self.sim_weather(None, scene).at_position(scene, pos)
                } else {
                    run.meteo
                        .conditions
                        .or_else(|| run.setup.weather.at_position(scene, pos))
                }
                .map(|c| json!({"label":c.label(),"temp":c.t_c,"wind":c.wind_kmh()}));
                let route = run.route.as_ref();
                let load = q.map_or(0., |p| effort(run, p.hr));
                let engine = &run.rt.engine;
                let hr = q.map_or(engine.athlete.hr_rest, |p| p.hr);
                let actual = engine.cardiac_zone(hr);
                let mut state = json!({
                    "metrics":self.trail_metrics(),"ready":ready,"fork":self.trail.snapper.fork,"swimming":self.trail.free.swimming,"time":clock,"scene":scene,"intensity":requested,"effort":load,"thresholds":engine.cardiac_ticks(),"zoneNames":engine.athlete.hr_zones.labels(),"events":run.events.len(),
                    "realPlayedS":run.real_played_s,
                    "paused":run.phase==Phase::Paused,"free":free,"auto":run.auto,"finished":run.arrived,
                    "canFollow":!run.arrived && (run.auto || self.dest_active() || self.sortie.route.is_some() || self.sortie_active_track().is_some()),
                    "quick":(free && !ready && !run.arrived).then(|| quick_items(run)),
                    "asking":run.setup.gestion==Gestion::Ask,"speed":run.mult_index,
                    "name":route.and_then(|r| r.name.as_deref()),"length":route.map(|r|r.total_m()),
                    "cursor":run.cursor_d,"distance":q.map_or(0.,|p|p.d),"alt":pos[2],
                    "slope":q.map_or(0.,|p|p.slope),"velocity":if self.trail.free.swimming {self.trail.speed} else {q.map_or(0.,|p|p.speed_mps)},
                    "hr":hr,"actual":actual,"weather":conditions,
                    "energy":q.map_or(1.,|p|p.glycogen_frac),"breath":run.rt.state.souffle,
                    "water":water.map_or(0.,|w|w.water_left_l()),"capacity":water.map_or(0.,|w|w.capacity_l()),
                    "hydrationLimit":water.map(|_|engine.params.hydratation.seuil_deshydratation),
                    "absorbing":water.map(|w|w.gastric_l),
                    "fatigue":run.rt.visible_fatigue(),
                    "comfort":run.rt.thermal.as_ref().filter(|t|t.active() && t.last.is_some()).map(|t|t.state().key()),
                    "deficit":water.map_or(0.,|w|w.deficit()),"food":carbs,"digesting":run.rt.fuel.pending_g(),
                });
                state["demo"] = self.sortie.demo.into();
                let surface = route.filter(|r| run.auto && !r.pts.is_empty()).map_or_else(
                    || {
                        self.trail
                            .physio
                            .as_ref()
                            .map_or(Surface::Normal, |p| p.surface)
                    },
                    |r| r.pts[r.index_at(run.cursor_d)].surface,
                );
                state["footing"] = json!(match surface {
                    Surface::Glacier | Surface::Snow => "snow",
                    Surface::Rock | Surface::Gravel | Surface::Scree => "stone",
                    Surface::Water => "ford",
                    Surface::Normal => "grass",
                });
                state["ascent"] = run.rt.session.ascent_m.into();
                state["descent"] = run.rt.session.descent_m.into();
                state["runId"] = json!(self.trail.physio.as_ref().map(|p| &p.run_id));
                add_readings(&mut state, self.trail.physio.as_ref().unwrap());
                state["station"] = json!(run.station);
                state["incidents"] = json!(run.solo.is_some());
                // Without incidents there is no headlamp snapshot to report daylight.
                if run.solo.is_none() {
                    let projection = &self.layout.projection;
                    state["dark"] = json!(
                        pyren3d_terrain::solar_position(
                            scene * 1000.,
                            projection.center_lat_deg,
                            projection.center_lon_deg,
                        )
                        .elevation_deg
                            < -0.833
                    );
                }
                if run.solo.is_none() {
                    state["rainShell"] = json!(run
                        .rt
                        .thermal
                        .as_ref()
                        .is_some_and(|t| t.layers.iter().any(|l| l.impermeable)));
                }
                state["camera"] = json!(self.nav_camera());
                state["following"] = json!(self.nav.following);
                Ok(state)
            }
            "eta" | "eta-next" if free && run.auto && run.route.is_some() => {
                if cmd == "eta" {
                    // With no replacement route EtaRun keeps the current cursor.
                    self.discover.live_eta = Some(pyren3d_terrain::destination::eta::EtaRun::new(
                        run,
                        None,
                        [0.; 3],
                        run.scene_unix_s(),
                        None,
                        None,
                    ));
                }
                let job = self.discover.live_eta.as_mut().ok_or("Calcul annulé.")?;
                let start = now_ms();
                while !job.run(64) {
                    if now_ms() - start >= 3. {
                        return Ok(json!({"waiting":true}));
                    }
                }
                let result = json!({"arrival":job.total_s().map(|_|job.sortie.scene_unix_s()),"stop":job.stop.as_ref().map(|x|x.cursor_m)});
                self.discover.live_eta = None;
                Ok(result)
            }
            "route" => {
                let r = run.route.as_ref().ok_or("Sortie libre")?;
                let mut climb = 0.;
                let mut profile = Vec::new();
                // Sum every segment before thinning points for the chart.
                for (i, p) in r.pts.iter().enumerate() {
                    if i > 0 {
                        climb += (p.h - r.pts[i - 1].h).max(0.);
                    }
                    if i % r.pts.len().div_ceil(480) == 0 || i + 1 == r.pts.len() {
                        profile.push([p.d, p.h, climb]);
                    }
                }
                let water: Vec<_> = r
                    .water
                    .iter()
                    .map(|w| json!({"m":w.d,"potable":w.potable}))
                    .collect();
                let huts: Vec<_> = r
                    .refuges
                    .iter()
                    .map(|h| json!({"m":h.d,"name":h.name}))
                    .collect();
                let points = map_points(r);
                // Keep the catalogue title on resume without renaming the local track or exports.
                let catalogue = self.sortie.retry.as_ref().and_then(|r| r["name"].as_str());
                Ok(
                    json!({"catalogueName":catalogue,"profile":profile,"water":water,"huts":huts,"points":points,"grid":self.course_grid(),"aid":run.station_site().map(|(m,banana)| json!({"m":m,"banana":banana}))}),
                )
            }
            "pause" if free => {
                let resume = run.phase == Phase::Running;
                if resume {
                    self.sortie_key(TrailKey::Pause);
                }
                Ok(json!({"resume":resume,"runId":self.trail.physio.as_ref().map(|p| &p.run_id)}))
            }
            "resume" if free && run.phase == Phase::Paused => {
                self.sortie_key(TrailKey::Pause);
                Ok(json!({}))
            }
            "intensity" if free || run.pending.is_some() => {
                self.dest_effort(&format!("i:{setting}"));
                // Slider input updates the simulation continuously. Log only the final value.
                if v["commit"].as_bool() == Some(true) {
                    if let Some(run) = self.trail_run_mut().filter(|r| r.started()) {
                        run.note(pyren3d_terrain::sortie::sim::EventKind::TargetIntensity(
                            setting,
                        ));
                    }
                }
                Ok(json!({}))
            }
            "station"
                if free
                    && v["runId"].as_str()
                        == self.trail.physio.as_ref().map(|p| p.run_id.as_str()) =>
            {
                let key = v["kind"].as_str().ok_or("Choix manquant.")?;
                self.trail_run_mut()
                    .ok_or("Sortie indisponible.")?
                    .plan_station(key)?;
                Ok(json!({}))
            }
            "pack" if free => Ok(pack(run)),
            "use" if free && run.phase == Phase::Running => {
                let key = v["kind"].as_str().ok_or("Action manquante.")?;
                let index = v["index"].as_u64().unwrap_or(u64::MAX) as usize;
                let before = run.events.len();
                let run = self.trail_run_mut().ok_or("Course terminée.")?;
                let mut result = json!({});
                match key {
                    "layer" => {
                        run.layer_by_hand(index)?;
                    }
                    "food" => {
                        run.eat_by_hand(index)?;
                    }
                    "water" => {
                        result["drunkMl"] = json!(run.drink_unit(index)? * 1000.);
                    }
                    "river" => {
                        self.dest_rail_action("ravitailler", "river");
                        return Ok(json!({}));
                    }
                    "crampons" | "piolet" | "batons" | "ravitailler" | "cancel-stop" => {
                        self.dest_rail_action(key, "");
                        return Ok(json!({}));
                    }
                    _ => return Err("Action indisponible."),
                }
                self.dest_note_manual(before, clock);
                Ok(result)
            }
            "plan" if free => {
                let mut plan = GhostRun::from_pause(run, run.setup.zone)
                    .ok_or("La projection nécessite un tracé suivi en mode automatique.")?;
                plan.sortie.rt.control.set_intensity(setting);
                self.discover.forecast = Some(plan);
                self.forecast_step(Some(clock))
            }
            "next" if free && run.phase == Phase::Paused => self.forecast_step(Some(clock)),
            "cancel" => {
                self.discover.forecast = None;
                Ok(json!({}))
            }
            _ => Err("Terminez d’abord la décision en cours."),
        }
    }
}

pub(super) fn forecast_weather(s: &Sortie, start: u32) -> Vec<Value> {
    let mut values = Vec::new();
    if s.clock_s <= start {
        return values;
    }
    for i in 1..=4 {
        let duration = s.clock_s - start;
        if i > duration {
            break;
        }
        let t = start + duration * i / duration.min(4);
        let Some(q) = s.samples.get(t.saturating_sub(1) as usize) else {
            continue;
        };
        let unix = s.setup.start_unix_s + t as f64;
        if let Some(c) = s.setup.weather.at_position(unix, [q.x, q.y, q.h]) {
            let mut weather = json!({"temp":c.t_c,"label":c.label(),"wind":c.wind_kmh()});
            if s.solo.is_none() {
                weather["at"] = json!(unix);
                weather["m"] = json!(q.d);
            }
            values.push(weather);
        }
    }
    values
}

// Pulled only when the number of events changes, including in accelerated play.
// Never use the current pack or current position to describe a past action.
fn journal(run: &Sortie) -> Value {
    use pyren3d_terrain::sortie::{
        bilan::event_key,
        sim::EventKind,
        text::{alert_question, event_label},
    };
    Value::Array(
        run.events
            .iter()
            .map(|event| {
                let t = event.t_s;
                let m = t
                    .checked_sub(1)
                    .and_then(|i| run.samples.get(i as usize))
                    .map_or(0., |s| s.d);
                let label = match &event.kind {
                    EventKind::Start { .. } => "Départ de la course".into(),
                    EventKind::Pause => "Course en pause".into(),
                    EventKind::Resume => "Reprise de la course".into(),
                    EventKind::Alert(kind) => alert_question(*kind).into(),
                    EventKind::Drink { l, auto } => format!(
                        "Tu as bu {:.0} ml{}",
                        l * 1000.,
                        if *auto { " (auto)" } else { "" }
                    ),
                    k => event_label(k).unwrap_or_default(),
                };
                json!({"t_s":t, "m":m, "key":event_key(&event.kind), "label":label})
            })
            .collect(),
    )
}

/// Use the same indexes as the full inventory without computing a thermal
/// forecast for every garment on each HUD refresh.
fn quick_supplies(run: &Sortie, adventure: bool) -> Value {
    let rt = &run.rt;
    let params = rt.engine.params;
    let water = rt.hydration.as_ref().and_then(|h| {
        let (index, litres) = h
            .stock
            .iter()
            .flat_map(|c| &c.units)
            .enumerate()
            .find(|(_, u)| **u > 1e-9)?;
        Some(json!({"index":index, "sips":h.remaining_sips(&params.hydratation), "sip":params.hydratation.gorgee_ml.min(litres * 1000.)}))
    });
    let stock = &rt.fuel.stock;
    let food = stock
        .iter()
        .enumerate()
        .find(|(_, f)| f.left > 0 && (!adventure || f.portion.dilution_l == 0.))
        .map(|(index, f)| {
            let count = stock
                .iter()
                .filter(|s| !adventure || s.portion.dilution_l == 0.)
                .map(|s| u64::from(s.left))
                .sum::<u64>();
            let id = adventure.then(|| pyren3d_terrain::aventure::pack::Pack::food_id(index));
            json!({"index":index, "name":f.nom, "count":count, "g":f.glucides_g,"id":id})
        });
    json!({"water":water, "food":food, "hasFood":!adventure && !stock.is_empty(),
        "busy":rt.standing_still()})
}

fn quick_items(run: &Sortie) -> Value {
    let rt = &run.rt;
    let params = rt.engine.params;
    let mut quick = quick_supplies(run, false);
    let mut layers = Vec::new();
    if let Some(t) = &rt.thermal {
        let changing = t.events.last().filter(|_| t.changing()).map(|e| e.index);
        for (index, l) in t.layers.iter().enumerate() {
            layers.push(json!({
                "index":index, "type":l.type_couche.key(), "name":l.nom,
                "worn":l.worn, "changing":changing == Some(index)
            }));
        }
    }
    quick["layers"] = json!(layers);
    quick["change"] = json!(params.vetements.changement_s);
    quick["gear"] = json!(gear_items(run));
    quick
}

fn gear_items(run: &Sortie) -> Vec<Value> {
    let rt = &run.rt;
    let mut gear = Vec::new();
    if let Some(g) = &rt.gear {
        for k in Item::ALL {
            let item = g.sac.get(k);
            if item.emporte {
                let on = match k {
                    Item::Crampons => g.equip.crampons,
                    Item::Batons => g.equip.batons,
                    Item::Piolet => g.equip.piolet,
                    Item::Sac | Item::Chaussures => true,
                };
                gear.push(json!({"hands":rt.hands_required,"usages":item.usages.map(|u|u.text()),"key":k.key(),"label":k.title(),"name":item.nom.as_deref().unwrap_or(k.title()),"worn":on,"g":item.masse_kg*1000.}));
            }
        }
    }
    gear
}

/// A live snapshot, not the pre-race pack. Keep the indexes of consumed
/// portions and empty flasks so a click always targets the same item.
fn pack(run: &Sortie) -> Value {
    let rt = &run.rt;
    let params = rt.engine.params;
    let mut layers = Vec::new();
    let mut comfort = None;
    if let Some(t) = &rt.thermal {
        if t.active() && t.last.is_some() {
            comfort = Some(t.state().key());
        }
        for (index, l) in t.layers.iter().enumerate() {
            let after = run.last_readout.and_then(|r| {
                let next = t.preview_layer(
                    &params.vetements,
                    index,
                    r.power_w,
                    r.speed_mps,
                    rt.mods.wind_alignment,
                )?;
                Some(json!({"state":next.raw.key(),"wet":next.wetted,"clo":next.effective_clo}))
            });
            layers.push(json!({"index":index,"name":l.nom,"worn":l.worn,"after":after,"shell":l.impermeable,"g":l.masse_g}));
        }
    }
    let gear = gear_items(run);
    let mut water = Vec::new();
    if let Some(h) = &rt.hydration {
        for c in &h.stock {
            for (i, u) in c.units.iter().enumerate() {
                water.push(json!({"name":c.nom,"number":if c.units.len()>1{i+1}else{0},
                    "ml":u*1000.,"max":c.contenance_l*1000.,"sip":params.hydratation.gorgee_ml.min(u*1000.)}));
            }
        }
    }
    let food = rt
        .fuel
        .stock
        .iter()
        .map(|s| json!({"name":s.nom,"g":s.glucides_g,"qty":s.left}))
        .collect::<Vec<_>>();
    json!({"kg":rt.mods_now().carried_kg,"comfort":comfort,"layers":layers,"gear":gear,"water":water,"food":food,
        "change":params.vetements.changement_s,"busy":rt.standing_still(),"paused":rt.paused})
}

/// Explain the last committed sample. Slider changes and route probes
/// must never rewrite the attribution of a beat that already happened.
fn explain(run: &Sortie) -> Value {
    use pyren3d_terrain::physio::model::Limit;
    let rt = &run.rt;
    let Some(r) = run.last_readout else {
        return json!({"waiting":true});
    };
    let a = &rt.engine.athlete;
    let reserve = (a.hr_max - a.hr_rest).max(1.);
    let (_, steady) = rt.engine.hr(r.vo2r, r.drift);
    let load = rt.last_load;
    let limit = r.limit.map(|reason| match reason {
        Limit::Endurance => "Fatigue de longue durée",
        Limit::Souffle => "Réserve d’effort basse",
        Limit::LowReserve => "Réserves basses",
        Limit::Dehydration => "Déficit hydrique",
    });
    let heat = r.thermal_hr_bpm.min(a.hr_max - steady - r.exercise_hr_bpm);
    json!({
        "endurance":rt.endurance,"powerLoss":rt.endurance.power_loss(),"strideLoss":rt.endurance.stride_loss(),
        "load":load,"fatigue":rt.visible_fatigue(),"hr":r.hr,"effort":effort(run,r.hr),
        "poleShare":load.support.map(|s| s.pole_share),
        "rest":a.hr_rest,"max":a.hr_max,"limit":limit,
        "cap":r.vo2r-load.demand().vo2r,
        "drift":(steady-r.hr_model)/reserve,
        "exercise":r.exercise_hr_bpm/reserve,
        "heat":heat/reserve,
        "personal":r.personal_hr_bpm/reserve,
        "transition":(r.hr_target-steady-r.exercise_hr_bpm-heat-r.personal_hr_bpm)/reserve,
        "lag":(r.hr-r.hr_target)/reserve,
        "speed":run.samples.last().map_or(r.speed_mps,|s|s.speed_mps)*3.6,
        "overload":rt.state.overload,"debt":rt.resilience.debt(),
        "walking":rt.resilience.walking,"recoveryS":rt.resilience.recovery_s,
        "strainReason":rt.resilience.cause.map(|c|c.label()), "metabolic":r.vo2r,"sustainable":r.sustainable,
        "capped":r.descent_capped,"axe":rt.gear.as_ref().is_some_and(|g|g.equip.piolet),
        "ecc":r.muscle_fatigue,"penalty":r.economy_penalty,
        "swimming":rt.mods.swimming,"hands":rt.hands_required,
        "packed":rt.gear.as_ref().is_some_and(|g| g.sac.batons.emporte),
        "worn":rt.gear.as_ref().is_some_and(|g| g.equip.batons),
        "comfort":rt.thermal.as_ref().map(|t|t.state().key()),
        "energy":r.glycogen_frac,"deficit":rt.hydration.as_ref().map(|h|h.deficit()),
        "pending":rt.fuel.pending_g(),
    })
}
