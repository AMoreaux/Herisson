use super::super::pack::{Pack, RouteGear};
use super::disciplines::practice::Ice;
use super::*;
use crate::{
    aventure::climate::snow_line_m,
    physio::{
        materiel::{need_at, Class, Equip, Ground, Need, Winter},
        params::Params,
    },
    sun::{solar_position, utc_to_madrid, ANETO_LAT_DEG, ANETO_LON_DEG},
};
mod alpine;
mod terrain;
pub(super) use alpine::Snow;
pub(super) use terrain::Crossing;
use terrain::{distance, reference, samples, stride, Route, XY};

/// Relief identifies hollows that can retain snow. Apply the passage grid's
/// seasonal limit after the static ground cache, before gear and weather.
/// Fresh snow and freezing wet ground still come from the live weather.
pub fn seasonal_ground(mut ground: Ground, point: XY, scene_s: f64) -> Ground {
    if ground.winter == Winter::Neve {
        let (_, altitude, terrain) = terrain::relief(point);
        let month = utc_to_madrid(scene_s * 1000.).month;
        if f64::from(altitude) * 20. < snow_line_m(month, terrain & 128 != 0) {
            ground.winter = Winter::None;
        }
    }
    ground
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum WeatherState {
    #[default]
    Missing,
    Cached,
    Live,
    Scenario,
    Adventure,
}

/// Scenario values are estimates for the game. Keep the last reading across
/// gaps, never assume a clear or dry day because a fetch failed.
#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize)]
pub(super) struct Environment {
    #[serde(default)]
    weather: WeatherState,
    #[serde(skip)]
    pub(super) walk: Option<alpine::Walk>,
    pub(super) lamp: u8,
    pub(super) party: usize,
    // A one-step grant. Never carry a live partner across saves.
    #[serde(skip)]
    pub(super) belayed: bool,
    pub(super) ambient: f64,
    pub(super) visibility: f64,
    pub(super) rain: bool,
    #[serde(default)]
    pub(super) gust_kmh: f64,
    pub(super) clouds: f64,
    freezing_m: Option<f64>,
    snow_cm: f64,
    pub(super) storm: bool,
    month: u32,
    estimated: bool,
    #[serde(default)]
    last_weather_s: Option<f64>,
}

// The party can rely on the shared sun, but not a player's weather cache.
// At -2 degrees the direct contribution in ambient_at is half daylight.
fn sun_elevation(t: f64) -> f64 {
    solar_position(t * 1000., ANETO_LAT_DEG, ANETO_LON_DEG).elevation_deg
}

// Approximate moon phase and elevation, not an ephemeris. Its hour angle
// trails the sun by the lunar elongation, with a sinusoidal declination.
fn ambient_at(t: f64, clouds: f64, snow: bool) -> f64 {
    use std::f64::consts::TAU;
    let sun = sun_elevation(t);
    let days = t / 86400.;
    let phase = TAU * (days - 10962.76) / 29.53059;
    let lit = 0.5 * (1. - phase.cos());
    let hour = TAU * (days.fract() - 0.5 + ANETO_LON_DEG / 360.) - phase;
    let dec = 23.44_f64.to_radians() * (TAU * (days - 11036.) / 365.2422 + phase).sin();
    let lat = ANETO_LAT_DEG.to_radians();
    let elevation = (lat.sin() * dec.sin() + lat.cos() * dec.cos() * hour.cos()).max(0.);
    let night = 0.08 + 0.38 * lit * elevation * (1. - clouds) + if snow { 0.09 } else { 0. };
    let daylight = ((sun + 8.) / 12.).clamp(0., 1.);
    night + (1. - night) * daylight
}

impl Environment {
    /// Time spent locating holds and stabilising the body. The walking
    /// light cap (m/s) is above every wall pace and cannot model this.
    pub(super) fn wall_visibility_and_wind(self) -> f64 {
        // Unprepared journeys and isolated trials have no light reading.
        let darkness = if self.month == 0 {
            0.
        } else {
            1. - self.visibility.clamp(0., 1.)
        };
        let wind = ((self.gust_kmh - 35.) / 55.).clamp(0., 1.);
        1. - 0.18 * darkness - 0.12 * wind
    }

    // A seasonal game gate, never a forecast of real ice quality.
    pub(super) fn ice_closure(self, base_m: f64) -> Option<&'static str> {
        if self.storm {
            Some("Glace fermée pendant l’orage ou les fortes rafales.")
        } else if !matches!(self.month, 12 | 1 | 2) {
            Some("Cette cascade fictive est ouverte uniquement en hiver.")
        } else if !matches!(self.weather, WeatherState::Live | WeatherState::Adventure) {
            Some("Glace fermée en l’absence de météo à jour.")
        } else if !self
            .freezing_m
            .is_some_and(|level| level.is_finite() && level <= base_m)
        {
            Some("Glace fermée. Le gel doit atteindre le pied de la cascade.")
        } else {
            None
        }
    }

    pub(super) fn snow(self, z: f64, north: bool) -> bool {
        z >= snow_line_m(self.month, north)
            || (self.snow_cm >= 1. && z >= self.freezing_m.unwrap_or(2000.) - 250.)
    }

    fn night_level(self) -> u8 {
        if self.ambient < 0.2 {
            2
        } else if self.ambient < 0.55 {
            1
        } else {
            0
        }
    }

    fn rock(self, summit: usize) -> Requirement {
        Requirement {
            minimum: 2,
            light: self.night_level(),
            closed: self.storm,
            passage: if summit == 0 {
                "Puente de Mahoma"
            } else if summit == 1 {
                "Arête de la Maladeta"
            } else {
                "Crête de l’Aneto"
            },
            surface: "Rocher exposé",
            ..Default::default()
        }
    }

    fn traverse(self, z: f64, theta: f64, ice_m: Option<f64>, north: bool) -> Requirement {
        let snow = self.snow(z, north);
        let seasonal = matches!(self.month, 11 | 12 | 1..=4);
        let fresh = self.snow_cm >= 1. && z >= self.freezing_m.unwrap_or(2000.) - 250.;
        let winter = if ice_m.is_some() {
            Winter::Glacier
        } else if snow && (fresh || seasonal) {
            Winter::Snow
        } else if snow {
            Winter::Neve
        } else {
            Winter::None
        };
        let need = need_at(
            &Params::v1().materiel,
            Ground {
                winter,
                theta_deg: theta,
            },
        );
        let minimum = if ice_m.is_none() {
            1
        } else if ice_m.is_some_and(terrain::long_crossing) && (snow || self.estimated) {
            3
        } else {
            2
        };
        Requirement {
            minimum,
            closed: self.storm,
            light: if ice_m.is_some() || theta > 30. {
                self.night_level()
            } else {
                0
            },
            ice: ice_m.is_some(),
            crampons: need >= Need::Crampons,
            axe: need >= Need::Piolet,
            surface: match (ice_m.is_some(), snow) {
                (true, true) => "Glacier enneigé",
                (true, false) => "Glace découverte",
                (false, true) if fresh => "Neige fraîche",
                (false, true) if seasonal => "Neige saisonnière",
                (false, true) => "Névé",
                (false, false) => "Rocher",
            },
            passage: "Traversée",
            snow_gear: ice_m.is_none() && need >= Need::Crampons,
            snow_axe: ice_m.is_none() && need >= Need::Piolet,
        }
    }
}

#[derive(Default, Clone, Copy, Debug)]
struct Requirement {
    minimum: usize,
    light: u8,
    ice: bool,
    snow_gear: bool,
    snow_axe: bool,
    crampons: bool,
    axe: bool,
    closed: bool,
    passage: &'static str,
    surface: &'static str,
}

impl Requirement {
    fn combine(&mut self, other: Self) {
        let priority = |g: &Self| (g.closed, g.minimum, g.ice, g.axe, g.crampons, g.light);
        if self.passage.is_empty() || priority(&other) > priority(self) {
            self.passage = other.passage;
            self.surface = other.surface;
        }
        self.minimum = self.minimum.max(other.minimum);
        self.light = self.light.max(other.light);
        self.ice |= other.ice;
        self.snow_gear |= other.snow_gear;
        self.snow_axe |= other.snow_axe;
        self.crampons |= other.crampons;
        self.axe |= other.axe;
        self.closed |= other.closed;
    }

    fn reason(&self, env: Environment) -> Option<&'static str> {
        if self.closed {
            Some("Fermé dans le jeu · orage ou fortes rafales")
        } else if self.minimum >= 2 && !(self.minimum..=4).contains(&env.party) {
            Some(if self.minimum == 3 && env.estimated {
                "Cordée obligatoire de 3 à 4 joueurs · longue traversée et météo incertaine"
            } else if self.minimum == 3 {
                "Cordée obligatoire de 3 à 4 joueurs · longue traversée enneigée"
            } else {
                "Cordée obligatoire de 2 à 4 joueurs"
            })
        } else {
            None
        }
    }

    fn advice(&self, env: Environment, e: Equip) -> Option<&'static str> {
        let class = if self.ice {
            Class::Glacier
        } else {
            Class::Snow
        };
        let need = if self.axe {
            Need::Piolet
        } else {
            Need::Crampons
        };
        if self.light > env.lamp {
            Some(if self.light == 2 {
                "Passe en éclairage standard pour mieux lire le relief."
            } else {
                "Allume ta frontale en mode éco pour distinguer le chemin."
            })
        } else if self.crampons && (!e.crampons || !e.usages.crampons.covers(class, need)) {
            Some(if self.ice {
                "Sur ce passage glaciaire, chausse des crampons adaptés pour éviter de glisser."
            } else {
                "Sur la pente enneigée, chausse des crampons adaptés pour éviter de glisser."
            })
        } else if self.axe && (!e.piolet || !e.usages.piolet.covers(class, need)) {
            Some(if self.ice {
                "Sur la pente glaciaire, prends un piolet adapté pour stabiliser tes appuis."
            } else {
                "Sur la pente raide enneigée, prends un piolet adapté pour stabiliser tes appuis."
            })
        } else if self.snow_gear && !e.usages.crampons.neve {
            Some("Prévois des crampons pour accrocher sur le névé.")
        } else if self.snow_axe && !e.usages.piolet.neve {
            Some("Prévois un piolet pour garder ton équilibre sur le névé.")
        } else {
            None
        }
    }

    fn party_equipment(&self, env: Environment, run: &Sortie) -> (bool, Option<&'static str>) {
        let e = run.equip();
        // The collective receipt has stricter requirements than free movement.
        // Match adventure_gate at the current scene time, never predict arrival.
        let party_light = (self.ice || self.minimum > 1) && sun_elevation(run.scene_unix_s()) < -2.;
        let missing_crampons =
            self.ice && !(e.crampons && e.usages.crampons.covers(Class::Glacier, Need::Piolet));
        let missing_axe =
            self.ice && !(e.piolet && e.usages.piolet.covers(Class::Glacier, Need::Piolet));
        let party_advice = match (missing_crampons, missing_axe) {
            (true, true) => {
                Some("Pour valider ce passage glaciaire en cordée, chausse tes crampons et prends ton piolet en main.")
            }
            (true, false) => {
                Some("Chausse des crampons pour glacier et pente raide pour valider en cordée.")
            }
            (false, true) => {
                Some("Prends en main un piolet pour glacier et pente raide pour valider en cordée.")
            }
            _ if party_light && env.lamp == 0 => {
                Some("Allume ta frontale pour valider en cordée à cette heure.")
            }
            _ => None,
        };
        (party_light, party_advice)
    }

    fn ui(&self, env: Environment, run: &Sortie) -> Value {
        let (party_light, party_advice) = self.party_equipment(env, run);
        let level = match self.minimum {
            _ if self.closed => "Fermé",
            3 => "Expédition",
            2 => "Alpinisme",
            _ if self.crampons || self.axe || self.light > 0 => "Haute montagne",
            _ => "Randonnée",
        };
        json!({"level":level,"minimum":self.minimum.max(1),"light":self.light.max(u8::from(party_light)),"axe":self.axe || self.ice,
            "partyIce":self.ice, "partyLight":party_light,
            "crampons":self.crampons || self.ice,"reason":self.reason(env),"partyAdvice":party_advice,"advice":self.advice(env,run.equip()),"passage":self.passage,"surface":self.surface,
            "estimated":env.estimated,"weatherAt":env.last_weather_s,"weatherState":env.weather,
            "closed":self.closed,"reference":"2026-12-15"})
    }
}

impl Environment {
    fn best_approach(
        self,
        paths: impl IntoIterator<Item = (Requirement, u32)>,
        e: Equip,
    ) -> Option<(Requirement, u32)> {
        paths.into_iter().min_by_key(|(req, steep)| {
            (
                req.closed,
                req.minimum.max(1),
                req.advice(self, e).is_some(),
                *steep > 0,
                req.axe,
                req.crampons,
                *steep,
            )
        })
    }

    fn on_route(self, route: &Route) -> Requirement {
        let mut req = Requirement::default();
        for &c in &route.controls {
            req.combine(self.evaluate(c));
        }
        req
    }

    fn evaluate(self, c: terrain::Control) -> Requirement {
        let mut req = self.local(c);
        // No off-trail stamp through a gap when every viable approach is
        // closed by the storm. Look at local controls, never recurse.
        if self.storm && !req.closed {
            if let Some(id) = c.arrival {
                let mut paths = reference()
                    .routes
                    .iter()
                    .filter(|r| r.summit == id && r.unresolved_m == 0);
                if paths.all(|route| route.controls.iter().any(|&p| self.local(p).closed)) {
                    req.closed = true;
                    req.passage = "Accès au sommet";
                    req.surface = "Toutes les approches sont fermées";
                }
            }
        }
        req
    }

    fn local(self, c: terrain::Control) -> Requirement {
        let mut req = Requirement::default();
        if let Some(i) = c.ridge {
            req.combine(self.rock(i));
        }
        if let Some(i) = c.glacier {
            let g = &reference().contours[i];
            let mut obstacle = self.traverse(
                f64::from(c.altitude) * 20.,
                f64::from(c.terrain & 127),
                Some(c.ice_m),
                c.terrain & 128 != 0,
            );
            obstacle.passage = &g.name;
            req.combine(obstacle);
        }
        if c.col {
            req.combine(Requirement {
                minimum: 1,
                crampons: true,
                axe: true,
                ice: true,
                light: self.night_level(),
                closed: self.storm,
                passage: "Collado de Coronas",
                surface: "Rampe glaciaire estimée",
                ..Default::default()
            });
        }
        // Alpine snow outside the glacier outline is a separate solo
        // obstacle. The introductory valley remains playable year-round.
        if req.passage.is_empty() && c.altitude >= 125 && (c.terrain & 127) >= 20 {
            let (z, north) = (f64::from(c.altitude) * 20., c.terrain & 128 != 0);
            let theta = f64::from(c.terrain & 127);
            if self.snow(z, north) || theta > 35. {
                let mut obs = self.traverse(z, theta, None, north);
                obs.passage = if self.snow(z, north) {
                    "Versant enneigé"
                } else {
                    "Versant raide"
                };
                req.combine(obs);
            }
        }
        req
    }

    fn at(self, p: XY, c: terrain::Control) -> (Requirement, f64) {
        let map = reference();
        let radius = if let Some(i) = c.ridge {
            distance(p, map.summits[i])
        } else if let Some(i) = c.glacier {
            let poly = &map.contours[i].shape;
            distance(
                p,
                [
                    (poly.min[0] + poly.max[0]) / 2.,
                    (poly.min[1] + poly.max[1]) / 2.,
                ],
            )
        } else if c.col {
            distance(p, terrain::COL)
        } else {
            // With no trace, favour the lower neighbouring terrain.
            -f64::from(c.altitude)
        };
        (self.evaluate(c), radius)
    }
}

impl Journey {
    /// Update the conditions shared by walking, preview and incidents.
    /// Party size is the number of confirmed, connected climbers including
    /// the local player. Gear is always checked individually.
    pub fn prepare_with_pack(&mut self, run: &mut Sortie, pack: &Pack, party: usize) {
        self.prepare_inner(run, pack.light(), party, Some(pack));
    }

    pub fn prepare(&mut self, run: &mut Sortie, lamp: u8, party: usize) {
        self.prepare_inner(run, lamp, party, None);
    }

    fn prepare_inner(&mut self, run: &mut Sortie, lamp: u8, party: usize, pack: Option<&Pack>) {
        Self::prepare_cold(run);
        let now = run.scene_unix_s();
        let env = &mut self.environment;
        env.lamp = lamp.min(3);
        env.party = party;
        env.month = utc_to_madrid(now * 1000.).month;
        use crate::{sortie::sim::SimWeather, weather::Source};
        let source = match &run.setup.weather {
            SimWeather::None => None,
            SimWeather::Series(ws) => Some(crate::sortie::meteo::source_of(ws.origin)),
            SimWeather::Fixed { source, .. } | SimWeather::Forecast { source, .. } => Some(*source),
        };
        if let (Some(w), Some(source)) = (
            run.wx_now(),
            source.filter(|s| !matches!(s, Source::Fallback)),
        ) {
            let v = w.values();
            let (state, time) = match source {
                Source::Live { fetched_at_ms, .. }
                    if (0. ..=3600.).contains(&(now - fetched_at_ms / 1000.)) =>
                {
                    (WeatherState::Live, Some(fetched_at_ms / 1000.))
                }
                Source::Live { fetched_at_ms, .. } | Source::Cached { fetched_at_ms, .. } => {
                    (WeatherState::Cached, Some(fetched_at_ms / 1000.))
                }
                Source::Adventure => (WeatherState::Adventure, None),
                _ => (WeatherState::Scenario, None),
            };
            env.weather = state;
            // A stale response from another cell cannot clear a closure.
            let cached = matches!(state, WeatherState::Cached);
            let fresh_snow = v.recent_snow_cm.max(v.snowfall_cm_h);
            let clouds = (v.cloud_pct * 0.01).clamp(0., 1.);
            let mut freezing = v.freezing_level_m;
            if cached {
                if let Some(old) = env.freezing_m {
                    freezing = Some(freezing.map_or(old, |z| z.min(old)));
                }
            }
            env.last_weather_s = time;
            env.snow_cm = if cached {
                env.snow_cm.max(fresh_snow)
            } else {
                fresh_snow
            };
            env.rain = v.precip_mm_h > 0. || (cached && env.rain);
            env.clouds = if cached {
                env.clouds.max(clouds)
            } else {
                clouds
            };
            env.freezing_m = freezing;
            env.gust_kmh = v.gust_kmh;
            env.storm = v.gust_kmh >= 90. || v.code >= 95 || (cached && env.storm);
            env.estimated = !matches!(state, WeatherState::Live | WeatherState::Adventure);
        } else {
            env.weather = WeatherState::Missing;
            env.estimated = true;
        }
        let altitude = run
            .samples
            .last()
            .or(run.origin.as_ref())
            .map_or(0., |p| p.h);
        env.walk = env.walk(
            run,
            sun_elevation(now),
            self.practice.levels(1) as f64,
            pack,
        );
        env.ambient = ambient_at(now, env.clouds, env.snow(altitude, true));
        env.visibility = env.ambient.max([0., 0.4, 0.75, 1.][usize::from(env.lamp)]);
        let light = (env.visibility < 1.).then_some(1.2 + 5.3 * env.visibility);
        run.light_cap_mps = light
            .into_iter()
            .chain(self.events.cap(run.clock_s))
            .chain(env.walk.map(|w| w.speed))
            .reduce(f64::min);
        self.prepare_benefit(run);
    }

    pub(super) fn advance_crossing(&mut self, from: XY, to: XY, walking: bool) -> Ice {
        let mut ice = Ice::default();
        let map = reference();
        let step = stride(from, to);
        self.crossing.probe(map, from, 0.);
        for point in samples(from, to) {
            let c = self.crossing.probe(map, point, step);
            if walking && c.glacier.is_some() {
                let ground = Ground {
                    winter: Winter::Glacier,
                    theta_deg: f64::from(c.terrain & 127),
                };
                let eligible = self.outing.credit(point, step);
                let need = need_at(&Params::v1().materiel, ground);
                self.practice.glacier_step(eligible, need);
                ice.sample(step, eligible, need);
            }
        }
        ice
    }

    /// The local trace starts at the last solo point. If an obligation
    /// increases, retreat by the way actually walked, including bends
    /// locally directed towards a summit. Never record the rescue jump.
    pub(super) fn record_path(&mut self, p: XY, _run: &Sortie) {
        let env = self.environment;
        let gate = env.evaluate(self.crossing.probe(reference(), p, 0.));
        if gate.passage.is_empty() {
            self.backtrack.clear();
            self.backtrack.push(p);
        } else if gate.reason(env).is_some() {
            while self.backtrack.len() > 1 {
                let previous = self.backtrack[self.backtrack.len() - 2];
                if distance(previous, p) > 2. {
                    break;
                }
                self.backtrack.pop();
            }
        } else if self.backtrack.last().is_none_or(|&q| distance(q, p) >= 2.) {
            if self.backtrack.len() == 4096 {
                // Compact the oldest samples, keeping the safe endpoint.
                let mut index = 0;
                self.backtrack.retain(|_| {
                    index += 1;
                    index > 2048 || index % 2 == 1
                });
            }
            self.backtrack.push(p);
        }
    }

    pub fn retreat(&self) -> Option<XY> {
        self.backtrack
            .get(self.backtrack.len().checked_sub(2)?)
            .copied()
    }

    /// Strict replay for a ranked attempt. Include the starting point,
    /// even for a zero-length arrival check. A rescue or retreat never
    /// counts as a successful traversal of a controlled passage.
    pub fn strict_segment(&self, _run: &Sortie, from: XY, to: XY) -> Result<(), String> {
        if !from.into_iter().chain(to).all(|v| v.abs() <= 10_000.) {
            return Err("Segment hors du massif".into());
        }
        let env = self.environment;
        let mut ice = self.crossing;
        let step = stride(from, to);
        for (i, p) in std::iter::once(from).chain(samples(from, to)).enumerate() {
            let gate = env.evaluate(ice.probe(reference(), p, if i == 0 { 0. } else { step }));
            if let Some(reason) = gate.reason(env) {
                return Err(format!("{} · {reason}", gate.passage));
            }
        }
        Ok(())
    }

    /// An already committed player caught by worsening conditions can
    /// retreat from the summit, but cannot move deeper into a locked zone.
    pub fn blocked(&self, _run: &Sortie, from: XY, to: XY) -> Option<String> {
        self.blocked_path(&[from, to])
    }

    pub fn blocked_path(&self, path: &[XY]) -> Option<String> {
        let mut ice = self.crossing;
        path.windows(2)
            .find_map(|w| self.blocked_segment(&mut ice, w[0], w[1]))
    }

    fn blocked_segment(&self, ice: &mut Crossing, from: XY, to: XY) -> Option<String> {
        let env = self.environment;
        let step = stride(from, to);
        let (start, mut radius) = env.at(from, ice.probe(reference(), from, 0.));
        let mut retreating = start.reason(env).is_some();
        for point in samples(from, to) {
            let (gate, d) = env.at(point, ice.probe(reference(), point, step));
            if let Some(reason) = gate.reason(env) {
                // A short entry may have only the last safe breadcrumb.
                // With no trace, a radial escape cannot enter a new gate.
                let reversing = self
                    .retreat()
                    .or_else(|| self.backtrack.last().copied())
                    .map_or(start.passage == gate.passage && d >= radius, |previous| {
                        distance(point, previous) <= distance(from, previous) + 1e-6
                    });
                // Do not trap a pair at 350 m. A return along the recorded
                // path remains possible locally, but never earns a ranked pass.
                let returning = start.ice
                    && start.passage == gate.passage
                    && gate.minimum == 3
                    && self.retreat().is_some();
                if !(retreating || returning) || !reversing {
                    return Some(format!("{} · {reason}", gate.passage));
                }
                radius = d;
            } else {
                retreating = false;
            }
        }
        None
    }

    /// Only send a negative signal. The server independently checks saved gear.
    pub fn party_gate(&self, run: &Sortie, point: XY) -> Value {
        let env = self.environment;
        let mut ice = self.crossing;
        let gate = env.evaluate(ice.probe(reference(), point, 0.));
        let blocked = gate.reason(env).is_some() || gate.party_equipment(env, run).1.is_some();
        json!({"minimum":gate.minimum.max(1),"reason":blocked.then_some("blocked")})
    }

    /// Inspect every metre, including direct links. Locate the first
    /// unmet control even if the hardest part of the route comes later.
    pub fn route_info(&self, run: &Sortie, path: &[XY]) -> Value {
        self.route_checks(run, path).0
    }

    /// Merge the fixed passages with the local ground and weather probes.
    pub fn route_plan(&self, run: &Sortie, path: &[XY], pack: &Pack, mut gear: RouteGear) -> Value {
        let (mut info, req) = self.route_checks(run, path);
        let need = |axe| if axe { Need::Piolet } else { Need::Crampons };
        if req.ice {
            gear.include(Class::Glacier, Need::Piolet);
        }
        if req.snow_gear {
            gear.include(Class::Snow, need(req.snow_axe));
        }
        info["technical"] = json!(gear.technical);
        info["gear"] = gear.view(pack);
        info
    }

    fn route_checks(&self, run: &Sortie, path: &[XY]) -> (Value, Requirement) {
        let env = self.environment;
        let mut req = Requirement::default();
        let mut ice = self.crossing;
        let mut longest: f64 = 0.;
        let mut completed = 0.;
        let mut crossing = 0.;
        let mut distance_m = 0.;
        let mut entry = None;
        let mut obstacle = None;
        let mut last = None;
        let mut probe = |p: XY, stride: f64| {
            let control = ice.probe(reference(), p, stride);
            if last.is_none() {
                completed = control.ice_m;
            }
            longest = longest.max(control.ice_m);
            distance_m += stride;
            if control.glacier.is_some() {
                entry.get_or_insert(control);
                crossing += stride;
            }
            if last.is_none_or(|c: terrain::Control| !c.same_section(control)) {
                let gate = env.evaluate(control);
                req.combine(gate);
                if obstacle.is_none() {
                    obstacle = gate.reason(env).map(|why| {
                        json!({
                            "atM":distance_m.round(),"passage":gate.passage,"reason":why
                        })
                    });
                }
                last = Some(control);
            }
        };
        if let Some(&first) = path.first() {
            probe(first, 0.);
        }
        for pair in path.windows(2) {
            let step = stride(pair[0], pair[1]);
            for p in samples(pair[0], pair[1]) {
                probe(p, step);
            }
        }
        let mut info = req.ui(env, run);
        if let Some(c) = entry {
            info["iceSurface"] = json!(env
                .surface_at(c, sun_elevation(run.scene_unix_s()))
                .map(Snow::label));
        }
        info["firstBlock"] = json!(obstacle);
        info["crossingM"] = json!(crossing.round());
        info["longestIceM"] = json!(longest.round());
        info["iceDoneM"] = json!(completed.round());
        (info, req)
    }

    /// The least restrictive open approach determines summit access.
    /// No trail in the extract does not imply a closure or an easy route.
    pub fn summit_access(&self, run: &Sortie, id: &str) -> Value {
        let Some(node) = id
            .strip_prefix("sommet:node/")
            .and_then(|v| v.parse::<u64>().ok())
        else {
            return Value::Null;
        };
        let map = reference();
        let Some(&point) = map.peaks.get(&node) else {
            return Value::Null;
        };
        let env = self.environment;
        let e = run.equip();
        let mut count = 0;
        let best = env.best_approach(
            map.routes
                .iter()
                .filter(|r| r.summit == node && r.unresolved_m == 0)
                .map(|r| {
                    count += 1;
                    (env.on_route(r), r.steep_m)
                }),
            e,
        );
        let (req, steep) = best.unwrap_or_else(|| (env.evaluate(reference().control(point)), 0));
        let mut info = req.ui(env, run);
        info["approaches"] = json!(count);
        info["steepM"] = json!(steep);
        info
    }

    pub fn passages<'a>(
        &self,
        run: &Sortie,
        summit_name: impl Fn(&str) -> Option<&'a str>,
    ) -> Value {
        let env = self.environment;
        let map = reference();
        let mut routes = Vec::new();
        let sun = sun_elevation(run.scene_unix_s());
        for route in &map.routes {
            let req = env.on_route(route);
            let mut info = req.ui(env, run);
            info["name"] = json!(route.name.split_once('/').map_or_else(
                || route.name.clone(),
                |(_, idx)| format!("Approche GPS {idx}")
            ));
            let target = format!("sommet:node/{}", route.summit);
            info["summit"] = json!(match route.summit {
                4252339778 => "Aneto",
                623866300 => "Maladeta",
                id => map.names[&id]
                    .as_deref()
                    .filter(|n| !n.is_empty())
                    .or_else(|| summit_name(&target))
                    .unwrap_or("Pointe"),
            });
            info["target"] = json!(target);
            info["entryM"] = json!(route.entry_m.round());
            info["ascentM"] = json!(route.ascent_m.round());
            info["firstIceM"] = json!(route.first_ice_m.map(f64::round));
            if let Some(c) = route.controls.iter().find(|c| c.glacier.is_some()) {
                info["iceSurface"] = json!(env.surface_at(*c, sun).map(Snow::label));
            }
            info["variant"] = json!(match route.name.as_str() {
                "Portillón Superior" => Some("Approche longue par le nord, puis arête de Mahoma."),
                "Ibón del Salterillo" =>
                    Some("Approche plus courte par le lac, puis arête de Mahoma."),
                "Coronas" => Some("Variante sud par la rampe du col de Coronas."),
                "Rimaya" => Some("Passage raide sous la Maladeta. Vérifie les limites du GPS."),
                _ => None,
            });
            info["distanceM"] = json!(route.length_m.round());
            info["crossingM"] = json!(route.crossing_m.round());
            info["longestIceM"] = json!(route.longest_m.round());
            info["slope"] = json!(route.max_slope);
            info["steepM"] = json!(route.steep_m);
            info["unresolvedM"] = json!(route.unresolved_m);
            routes.push(info);
        }
        json!(routes)
    }

    pub fn visibility(&self) -> f64 {
        self.environment.visibility
    }
    pub fn ambient(&self) -> f64 {
        self.environment.ambient
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{aventure::start, sortie::sim::SimWeather};

    #[test]
    fn night_moon_snow_and_frontals() {
        let start = 1_798_675_200.;
        // Compare 30 consecutive midnights, no hard-coded phase date.
        let moon = (0..30)
            .map(|d| start + f64::from(d) * 86400.)
            .max_by(|a, b| ambient_at(*a, 0., false).total_cmp(&ambient_at(*b, 0., false)))
            .unwrap();
        let clouded = ambient_at(moon, 1., false);
        assert!(ambient_at(moon, 0., false) > clouded);
        assert!(ambient_at(moon, 1., true) > clouded);
        assert_eq!(ambient_at(moon + 43200., 1., false), 1.);
        let mut j = Journey::default();
        j.environment.clouds = 1.;
        let mut run = start_run(moon);
        j.prepare(&mut run, 0, 3);
        let point = reference().summits[0];
        let gps = j.route_info(&run, &[point]);
        assert_eq!(gps["light"], 2);
        assert!(gps["reason"].is_null());
        assert_eq!(
            gps["advice"],
            "Passe en éclairage standard pour mieux lire le relief."
        );
        assert_eq!(gps["partyLight"], true);
        assert!(gps["partyAdvice"].as_str().unwrap().contains("frontale"));
        j.prepare(&mut run, 1, 3);
        let eco = j.route_info(&run, &[point]);
        assert!(eco["partyAdvice"].is_null());
        assert_eq!(
            eco["advice"],
            "Passe en éclairage standard pour mieux lire le relief."
        );
        j.prepare(&mut run, 0, 3);
        assert_eq!(
            j.route_info(&run, &[[200., 2300.], [300., 2400.]])["reason"],
            Value::Null
        );
        let limit = run.light_cap_mps.unwrap();
        j.prepare(&mut run, 2, 3);
        assert!(run.light_cap_mps.unwrap() > limit);
        assert!(j.route_info(&run, &[point])["reason"].is_null());
        j.prepare(&mut run, 0, 3);
        assert!(j.route_info(&run, &[point])["advice"].is_string());
        assert!(j.strict_segment(&run, point, point).is_ok());
        assert!(j.blocked(&run, point, point).is_none());
    }

    fn start_run(t: f64) -> Sortie {
        start([0., 0., 1800.], t, SimWeather::None)
    }

    #[test]
    fn party_lamp_follows_the_shared_sun_only_on_controlled_passages() {
        let cases = include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../scripts/adventure-daylight.csv"
        ));
        let mut j = Journey::default();
        for row in cases.lines().skip(1) {
            let mut fields = row.split(',');
            let scene: f64 = fields.next().unwrap().parse().unwrap();
            let real: f64 = fields.next().unwrap().parse().unwrap();
            let required: bool = fields.next().unwrap().parse().unwrap();
            assert_eq!(crate::aventure::climate::game_time(real), scene);
            let mut run = start_run(scene);
            j.prepare(&mut run, 0, 4);
            let peak = reference().summits[0];
            for point in [peak, [3200., -2400.], [3090., -2879.]] {
                assert_eq!(
                    j.route_info(&run, &[point])["partyLight"],
                    required,
                    "{row}"
                );
            }
            assert_eq!(j.party_gate(&run, peak)["reason"].is_string(), required);
            assert!(j.party_gate(&run, [200., 2300.])["reason"].is_null());
            j.prepare(&mut run, 1, 4);
            assert!(j.party_gate(&run, peak)["reason"].is_null());
        }
    }

    #[test]
    fn approaches_agree_with_preview_and_each_control() {
        let mut j = Journey::default();
        let mut run = start_run(1_798_675_200.);
        j.prepare(&mut run, 3, 1);
        for month in [1, 8] {
            j.environment.month = month;
            j.environment.estimated = false;
            let info = j.passages(&run, |_| None);
            for (i, route) in reference().routes.iter().enumerate() {
                let gps = j.route_plan(&run, &route.points, &Pack::default(), RouteGear::default());
                assert_eq!(gps["gear"]["crampons"], gps["crampons"]);
                assert_eq!(gps["gear"]["axe"], gps["axe"]);
                for key in ["level", "minimum", "light", "crampons", "axe", "reason"] {
                    assert_eq!(gps[key], info[i][key], "{} {month} {key}", route.name);
                }
                if route.name.contains('/') {
                    continue;
                }
                let expected = if month == 1 && route.name != "Coronas" {
                    3
                } else {
                    2
                };
                assert_eq!(gps["minimum"], expected, "{}", route.name);
                assert!(gps["crampons"].as_bool().unwrap());
                assert!(route
                    .points
                    .windows(2)
                    .any(|p| j.blocked(&run, p[0], p[1]).is_some()));
            }
        }
        let env = j.environment;
        let snow = env.traverse(3800., 41., None, true);
        assert!(snow.axe && snow.crampons && snow.minimum == 1);
        let bare = env.traverse(3200., 39., Some(750.), true);
        assert_eq!(bare.minimum, 2);
        j.environment.party = 2;
        assert!(bare.reason(j.environment).is_none());
        assert!(bare
            .advice(j.environment, Equip::default())
            .unwrap()
            .contains("crampons adaptés"));
        j.environment.estimated = true;
        assert_eq!(
            j.environment.traverse(3200., 39., Some(750.), true).minimum,
            3
        );
        j.environment.storm = true;
        assert!(j
            .passages(&run, |_| None)
            .as_array()
            .unwrap()
            .iter()
            .filter(|route| !route["passage"].as_str().unwrap().is_empty())
            .all(|route| route["level"] == "Fermé"));
    }
}

#[cfg(test)]
mod coverage;
