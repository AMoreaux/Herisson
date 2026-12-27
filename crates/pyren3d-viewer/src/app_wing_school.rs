//! A practice flight borrows the scene and camera. It never replaces the
//! walking position, passport, equipment, party, or shared flight log.
use super::*;
use crate::{
    app::{app_navigation::Navigation, Camera},
    wing_sites::{
        at_minute, find_launch, flight_air, local_minute, school_daylight, sun_minutes, Site, SITES,
    },
};
use pyren3d_terrain::{
    format_hour_minute,
    trail_mode::camera::ChaseCamera,
    utc_to_madrid,
    weather::{atmo::apparent_temperature, conditions_at, MeteoParams, Source},
};

/// The scenario sets the calendar day and a suggested route. A free launch
/// keeps that date, but has no implied landing field or preferred heading.
#[derive(Clone, Copy)]
struct Departure {
    site: Site,
    point: [f64; 2],
    time_s: f64,
    sunrise: u16,
    sunset: u16,
}

impl Departure {
    fn parse(v: &Value) -> Result<Self, &'static str> {
        let site = *v["site"]
            .as_u64()
            .and_then(|i| SITES.get(usize::try_from(i).ok()?))
            .ok_or("Départ inconnu.")?;
        let point = if v["point"].is_null() {
            site.launch
        } else {
            let at = |key: &str| {
                v["point"][key]
                    .as_f64()
                    .filter(|n| n.is_finite())
                    .ok_or("Point de départ invalide.")
            };
            [at("x")?, at("y")?]
        };
        let (sunrise, sunset) = sun_minutes(site.time_s);
        let minute = match v["moment"].as_str() {
            Some("sunrise") => sunrise,
            Some("sunset") => sunset,
            None if v["minute"].is_null() => local_minute(site.time_s),
            None => v["minute"]
                .as_u64()
                .and_then(|m| u16::try_from(m).ok())
                .ok_or("Heure de départ invalide.")?,
            _ => return Err("Horaire inconnu."),
        };
        let time_s = at_minute(site.time_s, minute).ok_or("Heure de départ invalide.")?;
        Ok(Self {
            site,
            point,
            time_s,
            sunrise,
            sunset,
        })
    }

    fn suggested(self) -> bool {
        self.point == self.site.launch
    }
}

pub(in crate::app) struct School {
    nav: Navigation,
    camera: Camera,
    orbit: ChaseCamera,
    eyes: Option<f32>,
    departure: Departure,
    pub(super) pilot: Option<Pilot>,
    started: bool,
    paused: bool,
    result: Option<Value>,
}

impl School {
    pub(super) fn time(&self) -> f64 {
        self.departure.time_s + self.pilot.as_ref().map_or(0., |p| p.flight.elapsed_s)
    }

    pub(super) fn waiting(&self) -> bool {
        !self.started
    }

    pub(in crate::app) fn paused(&self) -> bool {
        self.paused || self.result.is_some()
    }

    pub(super) fn finish(&mut self, pilot: &mut Pilot, outcome: Outcome) {
        let flight = &pilot.flight;
        let message = match outcome {
            Outcome::Active => return,
            Outcome::Aborted(reason) => reason,
            Outcome::OutOfBounds => "Limite du massif atteinte",
            Outcome::Landed { hard: true } => "Atterrissage brutal",
            Outcome::Landed { hard: false } => "Posé en douceur",
        };
        let mut result = json!({"message":message});
        if let Some(recorder) = pilot.recorder.take() {
            let mut practice = Book::default();
            practice.log_landing(recorder, flight, 0.);
            result["summary"] = json!(practice.flights.recent.first());
        }
        self.result = Some(result);
    }
}

pub(super) fn temperature(time: f64, flight: &Flight) -> Value {
    let speed = if flight.phase == Phase::Flying {
        flight.airspeed_mps
    } else {
        flight.flow.wind_mps
    };
    temperature_at(time, flight.position[2], speed)
}

fn temperature_at(time: f64, altitude: f64, speed: f64) -> Value {
    let c = conditions_at(
        MeteoParams::v1(),
        &climate::weather(time).values,
        Source::Adventure,
        altitude,
    );
    json!({"air":c.t_c, "felt":apparent_temperature(c.t_c, c.rh_pct, speed)})
}

impl App {
    /// Use the same calendar for the sun, shadows, cloud cover and flying conditions.
    pub(in crate::app) fn massif_time(&self, now_ms: f64) -> Option<f64> {
        self.trail.school.as_ref().map(|s| s.time()).or_else(|| {
            self.trail
                .adventure
                .as_ref()
                .map(|_| climate::game_time(now_ms / 1000.))
        })
    }

    pub(in crate::app) fn leave_school(&mut self) {
        if let Some(s) = self.trail.school.take() {
            self.release_trail_input();
            self.trail_place_free();
            self.trail.camera = s.orbit;
            self.trail.eye_pitch = s.eyes;
            self.nav = s.nav;
            self.camera = s.camera;
            crate::relief::flight_style(crate::relief::FlightStyle::Off);
        }
    }

    fn select_launch(&mut self, departure: Departure) -> Result<(), &'static str> {
        let [x, y] = departure.point;
        if !self.bounds.contains(x, y) {
            return Err("Choisis un point dans le massif.");
        }
        if self.race.is_some()
            || self.dawn.is_some()
            || self.sortie_guard_open()
            || self.trail_run().is_some_and(|r| r.started())
            || crate::sortie::bilan_open()
            || self
                .trail
                .adventure
                .as_ref()
                .is_some_and(|a| !a.book.indoors || a.wing.is_some())
        {
            return Err("Termine la sortie ou rejoins le gardien avant de voler.");
        }
        if self.trail.school.is_none() {
            if self.trail.adventure.is_none() {
                if crate::app::adventure_only() {
                    return Err("Rejoins le gardien pour voler.");
                }
                self.discover_set_open(false);
                self.leave_exploration();
                self.join_valley();
            }
            self.release_trail_input();
            self.trail.school = Some(Box::new(School {
                nav: std::mem::take(&mut self.nav),
                camera: self.camera,
                orbit: self.trail.camera,
                eyes: self.trail.eye_pitch,
                departure,
                pilot: None,
                started: false,
                paused: false,
                result: None,
            }));
        }
        let s = self.trail.school.as_mut().unwrap();
        s.departure = departure;
        s.pilot = None;
        s.started = false;
        s.paused = false;
        s.result = None;
        self.trail.feet = [x, self.trail_ground_at(x, y), y];
        self.trail.heading = departure.site.heading_deg;
        self.trail.slope = 0.;
        self.trail.speed = 0.;
        self.trail.camera = ChaseCamera::new(false, Some(7.));
        self.trail.camera.pitch = -7.;
        self.nav_select("chase");
        self.nav.cut();
        Ok(())
    }

    fn inspect_launch(&mut self, launch: bool) -> Reply {
        let d = self.trail.school.as_ref().unwrap().departure;
        let [x, y] = d.point;
        let alt = self.trail_surface(x, y).map(f64::from);
        let z = alt.unwrap_or(self.trail.feet[1]);
        let air = flight_air(d.time_s, z, school_daylight(d.time_s), 1.);
        let terrain = |p| self.flying_ground(p);
        let ready = self.trail.rig.is_some()
            && self.trail_state.areas.is_some()
            && self.refuge_state.loaded
            && alt.is_some();
        let flight = if let Some(reason) = self.trail.asset_error.as_deref() {
            Err(reason)
        } else if !ready {
            Err("Préparation du relief et de la voile…")
        } else {
            find_launch(
                d.point,
                d.suggested().then_some(d.site.heading_deg),
                air,
                &terrain,
            )
        };
        let flow = flight
            .as_ref()
            .map(|f| f.flow)
            .unwrap_or_else(|_| airflow([x, y, z], air, &terrain));
        let heading = flight.as_ref().map_or(flow.wind_dir_deg, |f| f.heading_deg);
        let local = utc_to_madrid(d.time_s * 1000.);
        let (lon, lat) = self.layout.projection.to_wgs84(x, y);
        let mut info = json!({
            "sites": SITES.map(|s| s.name),
            "point":{"x":x, "y":y}, "custom":!d.suggested(), "lat":lat, "lon":lon,
            "heading":heading, "altitude":alt, "flow":flow,
            "minute":local_minute(d.time_s), "year":local.year,
            "sunrise":d.sunrise, "sunset":d.sunset, "month":local.month, "day":local.day,
            "time":format_hour_minute(local.hour, local.minute), "season":climate::season(d.time_s),
            "canSearch":ready && air.visibility_ok && !air.precipitating && !air.storm,
            "temperature":temperature_at(d.time_s,z,flow.wind_mps),
        });
        if d.suggested() {
            let [tx, ty] = d.site.target;
            info["target"] =
                json!({"x":tx, "y":ty, "altitude":self.trail_surface(tx,ty), "name":d.site.meadow});
            info["range"] = json!((x - tx).hypot(y - ty));
        }
        let s = self.trail.school.as_mut().unwrap();
        s.pilot = None;
        self.trail.feet = [x, z, y];
        self.trail.heading = heading;
        self.trail.camera.heading = heading;
        match flight {
            Ok(f) => {
                info["flight"] = json!(f);
                s.pilot = Some(Pilot::new(f));
                s.started = launch;
            }
            Err(reason) => {
                info["blocked"] = json!(reason);
                if launch {
                    return Err("Les conditions ont changé. Vérifie le départ.");
                }
            }
        }
        Ok(info)
    }

    /// Probe progressively wider rings only on request. The proposed point
    /// goes through normal selection and another check once its tiles arrive.
    fn nearby_launch(&self, d: Departure) -> Reply {
        let [x, y] = d.point;
        let terrain = |p| self.flying_ground(p);
        if school_daylight(d.time_s) {
            for radius in [15., 35., 70., 120., 200., 350., 550., 800., 1200.] {
                for i in 0..16 {
                    let (east, north) = (f64::from(i) * std::f64::consts::TAU / 16.).sin_cos();
                    let p = [(x + east * radius).round(), (y + north * radius).round()];
                    let Some(g) = terrain(p).filter(|g| g.clear) else {
                        continue;
                    };
                    let air = flight_air(d.time_s, g.height_m, true, 1.);
                    if find_launch(p, None, air, &terrain).is_ok() {
                        return Ok(json!({"point":{"x":p[0], "y":p[1]}}));
                    }
                }
            }
        }
        Err("Aucun départ trouvé à proximité. Change de versant ou d’heure.")
    }

    pub(in crate::app) fn school_command(&mut self, v: &Value) -> Reply {
        let cmd = v["command"].as_str().unwrap_or("");
        if cmd == "close" {
            self.leave_school();
            return Ok(json!({}));
        }
        if cmd == "select" {
            self.select_launch(Departure::parse(v)?)?;
        }
        let s = self.trail.school.as_ref().ok_or("Vol fermé.")?;
        match cmd {
            "select" | "check" | "launch" if !s.started => self.inspect_launch(cmd == "launch"),
            "near" if !s.started => self.nearby_launch(s.departure),
            "chart" if !s.started => {
                let peaks: Vec<_> = self
                    .peaks
                    .iter()
                    .map(|peak| {
                        let (x, y) = self.layout.projection.to_local(peak.lon, peak.lat);
                        json!({"x":x,"y":y,"name":peak.name_es,"alt":peak.display_altitude_m()})
                    })
                    .collect();
                Ok(
                    json!({"peaks":peaks, "points":SITES.map(|s| json!({"x":s.launch[0],"y":s.launch[1],"name":s.name}))}),
                )
            }
            "state" => {
                if let Some(result) = &s.result {
                    return Ok(result.clone());
                }
                let f = s.pilot.as_ref().ok_or("Décollage indisponible.")?.flight;
                Ok(
                    json!({"flight":f, "paused":s.paused, "eyes":self.trail.eye_pitch.is_some(),
                    "wind":f.flow.wind_mps*3.6, "from":f.flow.wind_dir_deg,
                    "temperature":temperature(s.time(), &f)}),
                )
            }
            "pause" if s.started => {
                let s = self.trail.school.as_mut().unwrap();
                s.paused = !s.paused;
                Ok(json!({"paused":s.paused}))
            }
            "cancel" if s.started => {
                let s = self.trail.school.as_mut().unwrap();
                s.result = Some(json!({"message":"Vol interrompu"}));
                Ok(json!({}))
            }
            _ if s.started && s.result.is_none() => self.pilot_command(v, s.paused),
            _ => Err("Commande de vol indisponible."),
        }
    }
}
