use super::*;
use crate::{
    physio::{
        materiel::{need_at, Class, Equip, Ground, Need, Winter},
        params::Params,
    },
    sun::{solar_position, utc_to_madrid, ANETO_LAT_DEG, ANETO_LON_DEG},
};
mod terrain;
use terrain::{distance, reference, samples, Route, XY};

/// Scenario values are estimates for the game. Keep the last reading across
/// gaps, never assume a clear or dry day because a fetch failed.
#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize)]
pub(super) struct Environment {
    pub(super) lamp: u8,
    pub(super) party: usize,
    pub(super) ambient: f64,
    pub(super) visibility: f64,
    pub(super) rain: bool,
    clouds: f64,
    freezing_m: Option<f64>,
    snow_cm: f64,
    storm: bool,
    month: u32,
    estimated: bool,
}

// Approximate moon phase and elevation, not an ephemeris. Its hour angle
// trails the sun by the lunar elongation, with a sinusoidal declination.
fn ambient_at(t: f64, clouds: f64, snow: bool) -> f64 {
    use std::f64::consts::TAU;
    let sun = solar_position(t * 1000., ANETO_LAT_DEG, ANETO_LON_DEG).elevation_deg;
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
    fn snow(self, z: f64, north: bool) -> bool {
        let limit = match self.month {
            12 | 1..=4 => 2050.,
            5 | 11 => 2600.,
            6 | 10 => 2950.,
            7 => 3200.,
            _ => 3650.,
        };
        let altitude = z + if north { 120. } else { 0. };
        altitude >= limit || (self.snow_cm >= 1. && z >= self.freezing_m.unwrap_or(2000.) - 250.)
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
            } else {
                "Arête de la Maladeta"
            },
            surface: "Rocher exposé",
            ..Default::default()
        }
    }

    fn traverse(self, z: f64, theta: f64, length: f64, north: bool) -> Requirement {
        let snow = self.snow(z, north);
        let winter = if length > 0. {
            Winter::Glacier
        } else if snow {
            Winter::Snow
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
        let minimum = if length <= 0. {
            1
        } else if length > 350. && (snow || self.estimated) {
            3
        } else {
            2
        };
        Requirement {
            minimum,
            closed: self.storm,
            light: if length > 0. || theta > 30. {
                self.night_level()
            } else {
                0
            },
            ice: length > 0.,
            crampons: need >= Need::Crampons,
            axe: need >= Need::Piolet,
            surface: match (length > 0., snow) {
                (true, true) => "Glacier enneigé",
                (true, false) => "Glace découverte",
                (false, true) => "Névé",
                (false, false) => "Rocher",
            },
            passage: "Traversée",
        }
    }
}

#[derive(Default, Clone, Copy, Debug)]
struct Requirement {
    minimum: usize,
    light: u8,
    ice: bool,
    crampons: bool,
    axe: bool,
    closed: bool,
    passage: &'static str,
    surface: &'static str,
}

impl Requirement {
    fn combine(&mut self, other: Self) {
        if self.passage.is_empty()
            || (other.closed && !self.closed)
            || other.minimum > self.minimum
            || other.light > self.light
            || (other.axe && !self.axe)
        {
            self.passage = other.passage;
            self.surface = other.surface;
        }
        self.minimum = self.minimum.max(other.minimum);
        self.light = self.light.max(other.light);
        self.ice |= other.ice;
        self.crampons |= other.crampons;
        self.axe |= other.axe;
        self.closed |= other.closed;
    }

    fn reason(&self, env: Environment, e: Equip) -> Option<&'static str> {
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
        if self.closed {
            Some("Passage fermé dans les conditions du jeu")
        } else if self.minimum >= 2 && !(self.minimum..=4).contains(&env.party) {
            Some(if self.minimum == 3 {
                "Cordée obligatoire de 3 à 4 joueurs"
            } else {
                "Cordée obligatoire de 2 à 4 joueurs"
            })
        } else if self.light > env.lamp {
            Some(if self.light == 2 {
                "Frontale standard requise"
            } else {
                "Frontale éco requise"
            })
        } else if self.crampons && (!e.crampons || !e.usages.crampons.covers(class, need)) {
            Some("Crampons compatibles requis")
        } else if self.axe && (!e.piolet || !e.usages.piolet.covers(class, need)) {
            Some("Piolet compatible requis")
        } else {
            None
        }
    }

    fn ui(&self, env: Environment, e: Equip) -> Value {
        let level = match self.minimum {
            _ if self.closed => "Fermé",
            3 => "Expédition",
            2 => "Alpinisme",
            _ if self.crampons || self.axe || self.light > 0 => "Haute montagne",
            _ => "Randonnée",
        };
        json!({"level":level,"minimum":self.minimum.max(1),"light":self.light,"axe":self.axe,
            "crampons":self.crampons,"reason":self.reason(env,e),"passage":self.passage,"surface":self.surface,
            "estimated":env.estimated,"reference":"2026-12-15"})
    }
}

impl Environment {
    fn on_route(self, route: &Route) -> Requirement {
        let contour = if route.crossing_m > 0. {
            route.ice_slope
        } else {
            route.max_slope
        };
        let mut req = self.traverse(
            route.mean_z,
            contour,
            route.crossing_m,
            route.name != "Coronas",
        );
        req.passage = if route.summit == 0 {
            "Glacier de l’Aneto"
        } else {
            "Glacier de la Maladeta"
        };
        if route.name == "Coronas" {
            // The mapped southern line misses the archived polygon.
            // Keep the documented icy ramp as a separate equipment gate.
            req.combine(self.coronas());
        }
        req
    }

    fn coronas(self) -> Requirement {
        Requirement {
            minimum: 1,
            crampons: true,
            axe: true,
            ice: true,
            light: self.night_level(),
            closed: self.storm,
            passage: "Collado de Coronas",
            surface: "Rampe glaciaire estimée",
        }
    }

    /// The two final exposed ridges protect the full 25 m stamp zones,
    /// including when a player cuts across a gap in the trail network.
    fn at(self, p: XY) -> (Requirement, f64) {
        let map = reference();
        for (i, &summit) in map.summits.iter().enumerate() {
            let d = distance(p, summit);
            if d <= [80., 105.][i] {
                return (self.rock(i), d);
            }
            if d > 3000. {
                continue;
            }
            if map.contours[i].contains(p[0], p[1]) {
                // Select the nearest documented approach, also off trail.
                let nearest = map
                    .routes
                    .iter()
                    .filter(|r| r.summit == i && r.crossing_m > 0.)
                    .map(|r| {
                        (
                            r,
                            r.points
                                .iter()
                                .map(|&q| distance(p, q))
                                .fold(f64::INFINITY, f64::min),
                        )
                    })
                    .min_by(|a, b| a.1.total_cmp(&b.1));
                if let Some((route, _)) = nearest {
                    return (self.on_route(route), d);
                }
                let mut unknown = self.traverse(3000., 35., 351., true);
                unknown.passage = "Glacier hors sentier";
                return (unknown, d);
            }
        }
        if distance(p, [3119.69, -2879.35]) <= 52. {
            return (self.coronas(), distance(p, map.summits[0]));
        }
        (Requirement::default(), 0.)
    }
}

impl Journey {
    /// Update the conditions shared by walking, preview and incidents.
    /// Party size is the number of confirmed, connected climbers including
    /// the local player. Gear is always checked individually.
    pub fn prepare(&mut self, run: &mut Sortie, lamp: u8, party: usize) {
        let now = run.scene_unix_s();
        let env = &mut self.environment;
        env.lamp = lamp.min(3);
        env.party = party;
        env.month = utc_to_madrid(now * 1000.).month;
        if let Some(w) = run.wx_now() {
            let v = w.values();
            env.snow_cm = v.recent_snow_cm.max(v.snowfall_cm_h);
            env.rain = v.precip_mm_h > 0.;
            env.clouds = (v.cloud_pct * 0.01).clamp(0., 1.);
            env.freezing_m = v.freezing_level_m;
            env.storm = v.gust_kmh >= 90. || v.code >= 95;
            env.estimated = false;
        } else {
            env.estimated = true;
        }
        let altitude = run
            .samples
            .last()
            .or(run.origin.as_ref())
            .map_or(0., |p| p.h);
        env.ambient = ambient_at(now, env.clouds, env.snow(altitude, true));
        env.visibility = env.ambient.max([0., 0.4, 0.75, 1.][usize::from(env.lamp)]);
        let light = (env.visibility < 1.).then_some(1.2 + 5.3 * env.visibility);
        run.light_cap_mps = light
            .into_iter()
            .chain(self.events.cap(run.clock_s))
            .reduce(f64::min);
    }

    /// The local trace starts at the last solo point. If an obligation
    /// increases, retreat by the way actually walked, including bends
    /// locally directed towards a summit. Never record the rescue jump.
    pub(super) fn record_path(&mut self, p: XY, run: &Sortie) {
        let env = self.environment;
        let gate = env.at(p).0;
        if gate.minimum < 2 {
            self.backtrack.clear();
            self.backtrack.push(p);
        } else if gate.reason(env, run.equip()).is_some() {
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

    /// An already committed player caught by worsening conditions can
    /// retreat from the summit, but cannot move deeper into a locked zone.
    pub fn blocked(&self, run: &Sortie, from: XY, to: XY) -> Option<String> {
        let e = run.equip();
        let env = self.environment;
        let (start, mut radius) = env.at(from);
        let mut retreating = start.reason(env, e).is_some();
        for point in samples(from, to) {
            let (gate, d) = env.at(point);
            if let Some(reason) = gate.reason(env, e) {
                let reversing = self
                    .retreat()
                    .filter(|_| start.minimum > 1)
                    .map_or(d >= radius, |previous| {
                        distance(point, previous) <= distance(from, previous) + 1e-6
                    });
                if !retreating || !reversing {
                    return Some(format!("{} · {reason}", gate.passage));
                }
                radius = d;
            } else {
                retreating = false;
            }
        }
        None
    }

    /// GPS and guardian preview inspect every metre, including direct links.
    pub fn route_info(&self, run: &Sortie, path: &[XY]) -> Value {
        let env = self.environment;
        let mut req = Requirement::default();
        if let Some(&first) = path.first() {
            req.combine(env.at(first).0);
        }
        for pair in path.windows(2) {
            for point in samples(pair[0], pair[1]) {
                req.combine(env.at(point).0);
            }
        }
        req.ui(env, run.equip())
    }

    pub fn passages(&self, run: &Sortie) -> Value {
        let env = self.environment;
        let mut routes = Vec::new();
        for route in &reference().routes {
            let mut req = env.on_route(route);
            let surface = req.surface;
            req.combine(env.rock(route.summit));
            let mut info = req.ui(env, run.equip());
            info["name"] = json!(&route.name);
            info["summit"] = json!(if route.summit == 0 {
                "Aneto"
            } else {
                "Maladeta"
            });
            info["surface"] = json!(surface);
            info["crossingM"] = json!(route.crossing_m.round());
            info["slope"] = json!(route.max_slope);
            info["steepM"] = json!(route.steep_m);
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
        assert_eq!(gps["reason"], "Frontale standard requise");
        assert_eq!(
            j.route_info(&run, &[[0., 0.], [100., 100.]])["reason"],
            Value::Null
        );
        let limit = run.light_cap_mps.unwrap();
        j.prepare(&mut run, 2, 3);
        assert!(run.light_cap_mps.unwrap() > limit);
        assert!(j.route_info(&run, &[point])["reason"].is_null());
        j.prepare(&mut run, 0, 3);
        assert!(j.route_info(&run, &[point])["reason"].is_string());
    }

    fn start_run(t: f64) -> Sortie {
        start([0., 0., 1800.], t, SimWeather::None)
    }

    #[test]
    fn approaches_agree_with_preview_and_each_control() {
        let mut j = Journey::default();
        let mut run = start_run(1_798_675_200.);
        j.prepare(&mut run, 3, 1);
        for month in [1, 8] {
            j.environment.month = month;
            j.environment.estimated = false;
            let info = j.passages(&run);
            for (i, route) in reference().routes.iter().enumerate() {
                let gps = j.route_info(&run, &route.points);
                for key in ["level", "minimum", "light", "crampons", "axe", "reason"] {
                    assert_eq!(gps[key], info[i][key], "{} {month} {key}", route.name);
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
        let snow = env.traverse(3800., 41., 0., true);
        assert!(snow.axe && snow.crampons && snow.minimum == 1);
        let bare = env.traverse(3200., 39., 750., true);
        assert_eq!(bare.minimum, 2);
        j.environment.party = 2;
        assert!(bare
            .reason(j.environment, Equip::default())
            .unwrap()
            .contains("Crampons"));
        j.environment.estimated = true;
        assert_eq!(j.environment.traverse(3200., 39., 750., true).minimum, 3);
        j.environment.storm = true;
        assert!(j
            .passages(&run)
            .as_array()
            .unwrap()
            .iter()
            .all(|route| route["level"] == "Fermé"));
    }
}
