//! Compact journal for an open-ended outing. Reuse Course's keyed draws and
//! base probabilities. One committed second has one opportunity to trigger,
//! irrespective of the number of frames, UI refreshes or save attempts.
use super::{conditions::Environment, *};
use crate::physio::{
    materiel::{need_at, Class, Equip, Ground, Winter},
    model::Surface,
    params::Params,
};
use crate::{
    aventure::pack::Pack,
    race_events::{
        cramp_risk, injury_risks, Choice, Config, CrampRules, Engine, Exposure, InjuryRules, Kind,
        Mode, Point,
    },
    sun::{solar_position, ANETO_LAT_DEG, ANETO_LON_DEG},
};

pub(super) mod techniques;
#[cfg(test)]
mod tests;
mod wall;

// Like shivering on the cold side, require a substantial load. The HUD
// positions its cursor by heat minus cold, independently of the trend.
const NET_HEAT: f64 = 0.40;
const HEAT_SECONDS: u32 = 600;

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Incident {
    Strap,
    Skid,
    Bridge,
    Crevasse,
    AxeDrop,
    Fog,
    Squall,
    Pump,
    Loose,
    Slip,
    Stones,
    Snag,
    Wet,
    Vertigo,
    Caught,
    Fall,
    Injury,
    Stumble,
    Blister,
    Cramp,
    Cold, // Only for decisions already bound to an older verified session.
    Heat,
    Gut,
    Altitude,
}

impl Incident {
    fn detail(self) -> (&'static str, &'static str) {
        match self {
            Self::Strap => ("Crampon desserré","La fixation prend du jeu."),
            Self::Skid => ("Glissade sur glace","Le pied dérape sur la glace vive."),
            Self::Bridge => ("Pont de neige fragile","La neige se fissure sous le premier pas."),
            Self::Crevasse => ("Crevasse en travers","Une fissure coupe la trace de la cordée."),
            Self::AxeDrop => ("Piolet échappé","Le piolet glisse et reste à portée."),
            Self::Fog => ("Brouillard sur le glacier","Les repères disparaissent dans les nuages."),
            Self::Squall => ("Rafale en altitude","Le vent déséquilibre tes appuis."),
            Self::Pump => ("Avant-bras tétanisés","La fatigue rend la prise suivante difficile."),
            Self::Loose => ("Prise instable","Une prise bouge sous ta main."),
            Self::Slip => ("Glissade en paroi","Tu as perdu un appui. La progression devient délicate."),
            Self::Stones => ("Chute de pierres","Des pierres roulent au-dessus du passage."),
            Self::Snag => ("Corde coincée","La corde coulisse mal sur cette longueur."),
            Self::Wet => ("Rocher humide","La pluie réduit l’adhérence des prises."),
            Self::Vertigo => ("Blocage dans le vide","L’exposition perturbe tes mouvements."),
            Self::Caught => ("Glissade retenue","La cordée a retenu ta glissade. Tu peux te reposer ou repartir lentement."),
            Self::Fall => (
                "Dévissage",
                "Tu as perdu tes appuis. Appelle les secours.",
            ),
            Self::Stumble => ("Trébuchement", "Tu retrouves ton équilibre."),
            Self::Injury => (
                "Chute · Jambe douloureuse",
                "Tu boites. Marche lentement ou arrête-toi. Une trousse raccourcit la récupération.",
            ),
            Self::Blister => (
                "Ampoule",
                "La distance et les frottements s’accumulent, surtout pieds nus ou sous la pluie.",
            ),
            Self::Cramp => (
                "Crampe",
                "L’effort en pente et le dénivelé sollicitent les jambes.",
            ),
            Self::Cold => (
                "Froid",
                "Tu as froid depuis plusieurs minutes. Vérifie si tes vêtements sont mouillés.",
            ),
            Self::Heat => (
                "Coup de chaleur",
                "Ta jauge thermique est restée côté chaud pendant 10 minutes. Vérifie ta tenue et tes réserves d’eau.",
            ),
            Self::Gut => (
                "Troubles digestifs",
                "La digestion ne suit plus l’effort. Surveille les réserves et l’assimilation.",
            ),
            Self::Altitude => (
                "Mal des montagnes",
                "Tu as pris de l’altitude trop vite pour t’acclimater.",
            ),
        }
    }

    fn care(self) -> Option<(&'static str, &'static str)> {
        match self {
            Self::Blister => Some(("pansement", "Poser un pansement")),
            Self::Cramp => Some(("electrolytes", "Utiliser une boisson électrolytique")),
            Self::Cold => Some(("couverture", "Déplier une couverture")),
            Self::Pump
            | Self::Loose
            | Self::Slip
            | Self::Stones
            | Self::Snag
            | Self::Wet
            | Self::Vertigo
            | Self::Caught
            | Self::Stumble => None,
            Self::Fall | Self::Injury => Some(("trousse", "Utiliser une trousse")),
            // A game bonus limiting subsequent exposure, never a cure.
            Self::Heat => Some(("creme", "Pause et protection solaire pour la suite")),
            Self::Gut
            | Self::Altitude
            | Self::Strap
            | Self::Skid
            | Self::Bridge
            | Self::Crevasse
            | Self::AxeDrop
            | Self::Fog
            | Self::Squall => None,
        }
    }
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
struct Question {
    at: u32,
    kind: Incident,
    #[serde(default)]
    night: bool,
}

struct Response {
    id: String,
    label: String,
    item: Option<&'static str>,
    duration: u32,
    cap: f64,
}

impl Response {
    fn limp_seconds(&self) -> u32 {
        match (self.item, self.cap) {
            (Some(_), _) => 45,
            (None, 0.) => 180,
            _ => 300,
        }
    }
}

impl Question {
    fn care(self) -> Option<(&'static str, &'static str)> {
        if self.kind == Incident::Heat && self.night {
            return None;
        }
        self.kind.care()
    }

    fn choices(self, episode: &str) -> Vec<Response> {
        let response = |id: &str, label: String, item, duration, cap| Response {
            id: format!("{episode}-{id}"),
            label,
            item,
            duration,
            cap,
        };
        let ice = match self.kind {
            Incident::Strap => Some((
                "Refaire le réglage",
                "Resserrer et tester les appuis",
                55,
                140,
            )),
            Incident::Skid => Some(("Reprendre ses appuis", "Progresser à petits pas", 40, 100)),
            Incident::Bridge => Some(("Examiner le passage", "Sonder chaque appui", 90, 240)),
            Incident::Crevasse => Some(("Regrouper la cordée", "Contourner lentement", 120, 310)),
            Incident::AxeDrop => Some((
                "Reprendre et fixer le piolet",
                "Récupérer puis vérifier la prise en marchant",
                35,
                95,
            )),
            Incident::Fog => Some(("Vérifier le cap", "Suivre la trace au ralenti", 75, 210)),
            Incident::Squall => Some(("Attendre une accalmie", "Réduire le pas", 60, 160)),
            _ => None,
        };
        if let Some((rest, slow, stop, duration)) = ice {
            return vec![
                response("rest", format!("{rest} · arrêt {stop} s"), None, stop, 0.),
                response(
                    "slow",
                    format!("{slow} · 0,25 m/s max pendant {duration} s"),
                    None,
                    duration,
                    0.25,
                ),
            ];
        }
        if let Some(plan) = self.kind.wall_response() {
            return vec![
                response("rest", plan.rest.into(), None, plan.stop, 0.),
                response("slow", plan.label(), None, plan.duration, plan.speed),
            ];
        }
        let (slow, rest) = match self.kind {
            Incident::Fall | Incident::Stumble => return Vec::new(),
            Incident::Injury => (300, 90),
            Incident::Blister => (240, 30),
            Incident::Cramp => (150, 45),
            Incident::Altitude => (600, 120),
            _ => (300, 60),
        };
        let mut choices = vec![
            response(
                "slow",
                format!("Ralentir à 1 m/s maximum pendant {slow} s"),
                None,
                slow,
                1.,
            ),
            response("rest", format!("S’arrêter {rest} s"), None, rest, 0.),
        ];
        if let Some((id, verb)) = self.care() {
            choices.push(response(
                "care",
                format!("{verb} · arrêt de 10 s"),
                Some(id),
                10,
                0.,
            ));
        }
        if self.kind == Incident::Injury {
            for choice in &mut choices {
                let remaining = choice.limp_seconds().saturating_sub(choice.duration);
                if remaining > 0 {
                    choice
                        .label
                        .push_str(&format!(" puis 1 m/s maximum pendant {remaining} s"));
                }
            }
        }
        choices
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Effect {
    // Older moving decisions retain half speed with no extra workload.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    wall_duration: Option<u32>,
    until: u32,
    cap: f64,
    kind: Incident,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(super) struct Record {
    at: u32,
    title: String,
    reason: String,
    choice: String,
    duration: u32,
    cap: f64,
    item: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct VerifiedQuestion {
    #[serde(default)]
    technique: bool,
    episode: String,
    care: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub(super) struct Events {
    #[serde(skip)]
    pub(super) surface: Surface,
    #[serde(default)]
    limp_until: u32,
    #[serde(skip)]
    warning: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    fall_reason: Option<String>,
    seed: Option<u32>,
    pending: Option<Question>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    verified: Option<VerifiedQuestion>,
    // A browser save can precede the server acknowledgement.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    last_answer: Option<(String, String)>,
    effect: Option<Effect>,
    pub(super) log: Vec<Record>,
    cooldown: u32,
    #[serde(default)]
    pub(super) blanket_until: u32,
    hot_s: u32,
    // Older saves counted clothing discomfort alone. Never carry those
    // seconds into the new streak, or bridge an unobserved rest interval.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    last_hot_at: Option<u32>,
    recent_up: f64,
    acclimation: f64,
    gut_alert: bool,
    sun_protection_until: u32,
}

// One keyed draw per moving second. The three nested ranges partition
// the same exposure, so increasing danger cannot improve the outcome.
#[derive(Clone, Copy, Default)]
struct Footing {
    surface: Surface,
    cross: f64,
    gear: Equip,
}
#[derive(Clone, Copy)]
struct Danger {
    terrain: &'static str,
    legs: f64,
    advice: &'static str,
    factor: f64,
    severity: f64,
}

impl Danger {
    fn warning(self) -> String {
        format!("{} · {}", self.terrain, self.advice)
    }
    fn explain(self) -> String {
        let cause = if self.legs >= 0.45 {
            "Tes jambes fatiguées ne tenaient plus cette allure."
        } else {
            "Ton allure laissait trop peu de temps pour assurer tes appuis."
        };
        format!("{} · {cause} {}", self.terrain, self.advice)
    }
}

impl Footing {
    fn has_grip(self, grade: f64) -> bool {
        let ground = Ground {
            winter: Winter::Glacier,
            theta_deg: grade.atan().to_degrees(),
        };
        self.gear.crampons
            && self
                .gear
                .usages
                .crampons
                .covers(Class::Glacier, need_at(&Params::v1().materiel, ground))
    }

    // Committed steps last one simulated second. The slider can request a
    // sprint while the terrain holds the player at a crawl.
    fn hazard(self, slope: f64, env: Environment, legs: f64, speed: f64) -> Option<Danger> {
        let grade = slope.abs().max(self.cross.abs()).min(1.6);
        if self.surface == Surface::Water || speed <= 0. {
            return None;
        }
        let ice = self.surface == Surface::Glacier && !self.has_grip(grade);
        let gust = env.gust_kmh >= 60.;
        let dark = env.visibility < 0.4;
        let loose = matches!(self.surface, Surface::Scree | Surface::Snow)
            || (self.surface == Surface::Rock && env.rain);
        // Neither fatigue, darkness nor high speed can create exposure on
        // their own. An easy, dry descent has exactly zero probability.
        let exposed = slope <= -0.35 || slope >= 0.5 || self.cross >= 0.5;
        if !(exposed
            || ice && grade >= 0.15
            || grade >= 0.25 && (loose || dark || gust || env.rain))
        {
            return None;
        }
        let legs = legs.clamp(0., 1.);
        let terrain_limit = (1.95 - 1.6 * grade).clamp(0.75, 1.55);
        let grip = if ice {
            0.50
        } else if loose {
            0.78
        } else if env.rain {
            0.88
        } else {
            1.
        };
        let limit = terrain_limit
            * grip
            * (1. - 0.55 * legs)
            * if dark { 0.8 } else { 1. }
            * if gust { 0.8 } else { 1. };
        if speed <= limit {
            return None;
        }
        let (terrain, advice) = if ice && self.gear.crampons {
            (
                "Crampons inadaptés",
                "Change de modèle pour mieux accrocher sur cette pente glacée.",
            )
        } else if ice {
            (
                "Glacier sans crampons",
                "Chausse des crampons adaptés pour accrocher sur la glace.",
            )
        } else if dark {
            (
                "Pente peu visible",
                "Choisis tes appuis avec soin, le relief se distingue mal.",
            )
        } else if gust {
            (
                "Versant exposé aux rafales",
                "Attends une accalmie, le vent peut te déséquilibrer.",
            )
        } else if self.surface == Surface::Scree {
            (
                "Pierrier",
                "Cherche un bloc stable, les pierres roulent sous le pied.",
            )
        } else if self.surface == Surface::Snow {
            (
                "Pente enneigée",
                "Contourne le névé pour éviter de glisser sur la neige.",
            )
        } else if env.rain {
            (
                "Pente mouillée",
                "Cherche un passage sec pour retrouver de l’adhérence.",
            )
        } else if self.cross > slope.abs() + 0.1 {
            (
                "Versant en traversée",
                "Cherche un replat, le dévers fragilise tes appuis.",
            )
        } else if slope > 0. {
            ("Montée raide", "Monte en lacets pour ménager tes jambes.")
        } else {
            (
                "Descente raide",
                "Fais de petits pas pour mieux contrôler ta descente.",
            )
        };
        let excess = (speed / limit - 1.).min(2.);
        let steep = ((grade - 0.1) / 0.7).clamp(0., 2.);
        let factor = (1. + 14. * steep * steep) * (1. + legs) * excess.min(1.5) / grip
            * if gust { 1.6 } else { 1. }
            * if env.rain { 1.25 } else { 1. };
        let severity = if grade < 0.45 && !ice {
            0.
        } else {
            (0.50 * steep + 0.25 * legs + 0.25 * excess + if ice { 0.4 } else { 0. }).clamp(0., 1.)
        };
        Some(Danger {
            terrain,
            legs,
            advice,
            factor,
            severity,
        })
    }
}

struct Risks {
    danger: Option<Danger>,
    fall: f64,
    blister: f64,
    cramp: f64,
}

fn point(run: &Sortie) -> Point {
    Point {
        at: run.clock_s,
        m: run.rt.session.distance_m as u32,
    }
}

#[cfg(test)]
fn risks(run: &Sortie, env: Environment, meters: f64, slope: f64, tech: f64) -> Risks {
    ground_risks(run, env, meters, slope, tech, Footing::default())
}

fn ground_risks(
    run: &Sortie,
    env: Environment,
    meters: f64,
    slope: f64,
    tech: f64,
    ground: Footing,
) -> Risks {
    let rt = &run.rt;
    let now = point(run);
    let step = Exposure {
        metres: meters,
        slope,
        legs: rt.visible_fatigue().legs,
        effort: rt.control.intensity,
        endurance: rt.profile.as_ref().map(|p| p.aptitudes.endurance),
        rain: env.rain,
        // Interpolate visibility once below, instead of using the binary
        // unlit penalty as well.
        unlit: false,
    };
    let danger = ground.hazard(slope, env, step.legs, meters);
    let (_, blister) = injury_risks(now, step, Some(InjuryRules::solo()));
    let footwear = rt
        .gear
        .as_ref()
        .filter(|g| g.sac.chaussures.emporte)
        .map_or(1.6, |g| 1. - 4. * g.cushioning(1.));
    let cramp = if now.m >= 3000 && now.at >= 1200 {
        cramp_risk(step) * (1. + (rt.session.ascent_m / 3000.).min(0.5))
    } else {
        0.
    };
    Risks {
        danger,
        fall: meters / 250_000.
            * (1. - rt.adventure_benefit.foothold)
            * danger.map_or(0., |d| d.factor)
            * cold::fall_factor(run)
            * (2. - env.visibility)
            * tech.clamp(1., 2.),
        blister: blister * footwear,
        cramp,
    }
}

impl Events {
    pub(super) fn after_absence(&mut self, run: &Sortie) {
        if self.verified.is_none() && !run.rt.nutrition.hold_food() {
            self.gut_alert = false;
            if self.pending.is_some_and(|q| q.kind == Incident::Gut) {
                self.pending = None;
            }
            // A saved answer can still be waiting for the host to apply it.
            // Both sides must serve that decision on the simulation clock.
            if self.last_answer.is_none()
                && self
                    .effect
                    .as_ref()
                    .is_some_and(|e| e.kind == Incident::Gut)
            {
                self.effect = None;
            }
        }
    }

    pub(super) fn valid(&self, at: u32) -> bool {
        self.blanket_until.saturating_sub(at) <= cold::BLANKET_S
            && self.pending.is_none_or(|q| q.at == at)
            && self
                .effect
                .as_ref()
                .is_none_or(|e| (0. ..=1.).contains(&e.cap))
            && self.recent_up >= 0.
            && (0. ..=1.).contains(&self.acclimation)
    }

    fn choices(&self, q: Question) -> Vec<Response> {
        match &self.verified {
            Some(v) => q
                .choices(&v.episode)
                .into_iter()
                .filter(|c| v.care || c.item.is_none())
                .collect(),
            None => q.choices(&format!("{}-{}", self.seed.unwrap_or_default(), q.at)),
        }
    }

    fn open(&mut self, kind: Incident, at: u32) -> &mut Question {
        self.pending.insert(Question {
            at,
            kind,
            night: false,
        })
    }

    pub(super) fn cap(&self, at: u32) -> Option<f64> {
        self.effect
            .as_ref()
            // The moving wall response is a relative pace, not a ground speed limit.
            .filter(|e| e.until > at && (e.cap == 0. || e.kind.wall_response().is_none()))
            .map(|e| e.cap)
            .into_iter()
            .chain((at < self.limp_until).then_some(1.))
            .reduce(f64::min)
    }

    // t is the committed clock, not the timestamp of a save or a reload.
    #[allow(clippy::too_many_arguments)]
    pub(super) fn observe(
        &mut self,
        run: &Sortie,
        env: Environment,
        meters: f64,
        slope: f64,
        rise: f64,
        z: f64,
        tech: f64,
    ) {
        self.warning = None;
        let now = point(run);
        if run.phase != Phase::Running || self.pending.is_some() {
            return;
        }
        let seed = *self
            .seed
            .get_or_insert((run.setup.start_unix_s * 1000.) as u64 as u32);
        let mut engine = Engine::new(Config {
            mode: Mode::Realiste,
            seed,
            bib: 0,
            injury_rules: Some(InjuryRules::solo()),
            cramp_rules: Some(CrampRules::SOLO),
        })
        .with_manual_decisions(true);
        engine.digest(now, &run.rt.nutrition, Choice::Slow);
        let gut = engine.active_id(Kind::Digestion).is_some();
        if !gut && !run.rt.nutrition.hold_food() {
            self.gut_alert = false;
        }

        let hot = now.at >= self.sun_protection_until
            && run.rt.thermal_loads.shelter_weather.is_none()
            && run
                .rt
                .thermal_reading()
                .is_some_and(|t| t.heat - t.cold >= NET_HEAT);
        self.hot_s = if !hot {
            0
        } else if self.last_hot_at == now.at.checked_sub(1) {
            self.hot_s.saturating_add(1)
        } else {
            1
        };
        self.last_hot_at = hot.then_some(now.at);
        // Two separate fading memories: recent climb (20 min) and time
        // exposed at elevation (4 h). Never use the permanent skill here.
        self.recent_up = self.recent_up * (1. - 1. / 1200.) + rise;
        self.acclimation += (f64::from(z >= 2300.) - self.acclimation) / 14400.;
        // The grace period suppresses incidents, not preventive guidance.
        let risks = (meters > 0.).then(|| {
            ground_risks(
                run,
                env,
                meters,
                slope,
                tech,
                Footing {
                    surface: self.surface,
                    cross: run
                        .manual_ground
                        .filter(|_| !run.on_trail_bed)
                        .map_or(0., |g| g.theta_deg.to_radians().tan()),
                    gear: run.equip(),
                },
            )
        });
        self.warning = risks.as_ref().and_then(|r| r.danger).map(Danger::warning);
        if now.at < self.cooldown {
            return;
        }
        let episode = if gut && !self.gut_alert {
            self.gut_alert = true;
            Incident::Gut
        } else if self.hot_s >= HEAT_SECONDS {
            Incident::Heat
        } else if z >= 2600. && self.recent_up >= 260. * (1. + self.acclimation) {
            Incident::Altitude
        } else {
            let Some(r) = risks else { return };
            let hit = |kind, p| p > 0. && engine.check_risk(kind, now.at, p, p);

            if let Some(d) = r.danger.filter(|_| hit(Kind::Fall, r.fall)) {
                let reason = d.explain();
                self.fall_reason = Some(reason.clone());
                if hit(Kind::Fall, r.fall * 0.35 * d.severity.powi(2)) {
                    self.log.push(Record {
                        at: now.at,
                        title: "Dévissage".into(),
                        reason,
                        choice: "Secours".into(),
                        duration: 0,
                        cap: 0.,
                        item: None,
                    });
                    Incident::Fall
                } else if hit(Kind::Fall, r.fall * (0.15 + 0.55 * d.severity)) {
                    Incident::Injury
                } else {
                    self.effect = Some(Effect {
                        wall_duration: None,
                        until: now.at + 5,
                        cap: 0.65,
                        kind: Incident::Stumble,
                    });
                    self.cooldown = now.at + 15;
                    self.log.push(Record {
                        at: now.at,
                        title: "Trébuchement".into(),
                        reason,
                        choice: "Ralentissement".into(),
                        duration: 5,
                        cap: 0.65,
                        item: None,
                    });
                    return;
                }
            } else if let Some(incident) =
                env.ice_incident(seed, now.at, meters, run.equip().crampons)
            {
                incident
            } else if hit(Kind::Blister, r.blister) {
                Incident::Blister
            } else if hit(Kind::Cramp, r.cramp) {
                Incident::Cramp
            } else {
                return;
            }
        };
        let question = self.open(episode, now.at);
        if episode == Incident::Heat {
            // Freeze the choices at the incident, even if dawn passes while paused.
            question.night =
                solar_position(run.scene_unix_s() * 1000., ANETO_LAT_DEG, ANETO_LON_DEG)
                    .elevation_deg
                    <= 0.;
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Fall {
    Stumble,
    Injury,
    Slide,
}

impl Journey {
    pub fn footing_warning(&self) -> Option<&str> {
        self.events.warning.as_deref()
    }
    pub fn stumble_reason(&self, at: u32) -> Option<&str> {
        let e = self.events.effect.as_ref()?;
        if e.kind == Incident::Stumble && at < e.until + 15 {
            self.events.fall_reason.as_deref()
        } else {
            None
        }
    }

    /// Preserve the normal injury choices, treatment and rescue countdown on reload.
    pub fn landing_impact(&mut self, run: &Sortie, severity: f64) {
        if severity <= 0. || self.waiting() {
            return;
        }
        let incident = if severity >= 0.6 {
            self.distress_s = None;
            Incident::Fall
        } else {
            Incident::Injury
        };
        self.events.fall_reason = Some("Atterrissage brutal en parapente".into());
        self.events.open(incident, run.clock_s);
    }

    pub fn limping(&self, at: u32) -> bool {
        at < self.events.limp_until
    }
    pub fn fall_at(&self, at: u32) -> Option<Fall> {
        match self.events.pending.filter(|q| q.at == at).map(|q| q.kind) {
            Some(Incident::Fall) => Some(Fall::Slide),
            Some(Incident::Injury) => Some(Fall::Injury),
            _ => self
                .events
                .effect
                .as_ref()
                .filter(|e| e.kind == Incident::Stumble && e.until == at + 5)
                .map(|_| Fall::Stumble),
        }
    }

    /// Drop obsolete local prompts without answering on the player's behalf.
    /// A verified decision must still be acknowledged by its original host.
    pub fn resume_events(&mut self) {
        let ev = &mut self.events;
        if ev.verified.is_none()
            && ev.pending.is_some_and(|q| {
                q.kind == Incident::Cold || (q.kind == Incident::Heat && ev.last_hot_at.is_none())
            })
        {
            ev.pending = None;
        }
    }

    pub(super) fn fallen(&self) -> bool {
        self.events
            .pending
            .is_some_and(|q| q.kind == Incident::Fall)
    }

    pub fn distress_cause(&self, run: &Sortie) -> Option<&'static str> {
        run.rt
            .resilience
            .retired
            .map(|cause| cause.label())
            .or_else(|| self.fallen().then_some("chute"))
    }

    pub fn waiting(&self) -> bool {
        self.events.pending.is_some()
    }

    pub fn stopped(&self, run: &Sortie) -> bool {
        self.waiting() || self.events.cap(run.clock_s) == Some(0.)
    }

    /// Only the host binds a newly opened question. Never publish its draw seed.
    pub fn bind_incident(&mut self, trip: &str, pack: &Pack) {
        if let Some(q) = self.events.pending {
            let context = self.hand_context();
            let technique = self.unlocked(q.kind);
            self.events
                .verified
                .get_or_insert_with(|| VerifiedQuestion {
                    technique,
                    episode: format!("{trip}-{}-{:?}", q.at, q.kind),
                    care: pack.busy_s() == 0
                        && q.care().is_some_and(|(id, _)| {
                            pack.count(id) > 0
                                && pack
                                    .hand_check(&json!({"op":"care","id":id}), context)
                                    .is_ok()
                        }),
                });
        }
    }

    /// Mirror an already open question at the local clock. Rebuild effects
    /// from the rules and return an unsent answer without applying it twice.
    pub fn follow_incident(
        &mut self,
        run: &Sortie,
        incident: &Value,
    ) -> Result<Option<String>, &'static str> {
        let invalid = "Imprévu vérifié invalide.";
        let episode = incident["episode"]
            .as_str()
            .filter(|s| !s.is_empty())
            .ok_or(invalid)?;
        let kind: Incident =
            serde_json::from_value(incident["kind"].clone()).map_err(|_| invalid)?;
        if let Some((id, answer)) = &self.events.last_answer {
            if id == episode {
                return Ok(Some(answer.clone()));
            }
        }
        if self.resting() || (self.waiting() && self.incident()["episode"] != episode) {
            return Err("Termine d’abord l’action en cours.");
        }
        let care = incident["choices"]
            .as_array()
            .ok_or(invalid)?
            .iter()
            .any(|c| c["item"].is_string());
        self.events.fall_reason = incident["fallReason"].as_str().map(str::to_owned);
        self.events.open(kind, run.clock_s);
        self.events.verified = Some(VerifiedQuestion {
            episode: episode.to_owned(),
            technique: incident["choices"].as_array().is_some_and(|choices| {
                choices
                    .iter()
                    .any(|c| c["id"] == format!("{episode}-technique"))
            }),
            care,
        });
        Ok(None)
    }

    pub fn incident(&self) -> Value {
        let Some(q) = self.events.pending else {
            return Value::Null;
        };
        let (title, reason) = q.kind.detail();
        let choices=self.responses(q).iter()
            .map(|c|json!({"id":c.id,"label":c.label,"item":c.item,"duration":c.duration,"cap":c.cap}))
            .collect::<Vec<_>>();
        let mut view = json!({"kind":q.kind,"title":title,"reason":reason,"choices":choices});
        if matches!(q.kind, Incident::Fall | Incident::Injury) {
            view["fallReason"] = json!(self.events.fall_reason);
        }
        if let Some(v) = &self.events.verified {
            view["episode"] = json!(v.episode);
        }
        view
    }

    pub fn effect(&self, run: &Sortie) -> Value {
        let Some(e) = self
            .events
            .effect
            .as_ref()
            .filter(|e| e.until > run.clock_s)
        else {
            if self.limping(run.clock_s) {
                return json!({"title":"Boiterie","remaining":self.events.limp_until-run.clock_s,"cap":1.});
            }
            return Value::Null;
        };
        let cap = e.wall_motion(run.clock_s).map_or(e.cap, |m| m.speed);
        json!({"title":e.kind.detail().0,"remaining":e.until-run.clock_s,"cap":cap})
    }

    pub fn decide(
        &mut self,
        run: &mut Sortie,
        pack: &mut Pack,
        action: &str,
    ) -> Result<(), &'static str> {
        if self.distress_cause(run).is_some() {
            return Err("Appelle les secours.");
        }
        let context = self.hand_context();
        let q = self
            .events
            .pending
            .filter(|q| q.at == run.clock_s)
            .ok_or("Décision déjà prise.")?;
        let choice = self
            .responses(q)
            .into_iter()
            .find(|c| c.id == action)
            .ok_or("Réponse inconnue ou expirée.")?;
        if let Some(item) = choice.item {
            pack.hand_check(&json!({"op":"care","id":item}), context)?;
            pack.consume(run, item)?;
        }
        let ev = &mut self.events;
        let until = q.at.saturating_add(choice.duration);
        if q.kind == Incident::Injury {
            ev.limp_until = q.at.saturating_add(choice.limp_seconds());
        }
        ev.cooldown = until.saturating_add(600);
        ev.pending = None;
        if let Some(v) = ev.verified.take() {
            ev.last_answer = Some((v.episode, choice.id));
        }
        ev.effect = Some(Effect {
            wall_duration: (choice.cap > 0. && q.kind.wall_response().is_some())
                .then_some(choice.duration),
            until,
            cap: choice.cap,
            kind: q.kind,
        });
        if choice.item == Some("couverture") {
            ev.blanket_until = q.at.saturating_add(cold::BLANKET_S);
        }
        if choice.item == Some("creme") {
            ev.sun_protection_until = until.saturating_add(1200);
        }
        let (title, reason) = q.kind.detail();
        ev.log.push(Record {
            at: q.at,
            title: title.into(),
            reason: if q.kind == Incident::Injury {
                ev.fall_reason.clone().unwrap_or_else(|| reason.into())
            } else {
                reason.into()
            },
            choice: choice.label,
            duration: choice.duration,
            cap: choice.cap,
            item: choice.item.map(str::to_owned),
        });
        Ok(())
    }
}

impl Environment {
    fn ice_incident(self, seed: u32, at: u32, meters: f64, spikes: bool) -> Option<Incident> {
        use crate::vegetation::mix64;
        use conditions::Snow;
        let walk = self.walk.filter(|w| w.glacier && meters > 0.)?;
        // Independent, repeatable draws per committed second and incident.
        let key = mix64((u64::from(seed) << 32) | u64::from(at));
        let exposure = meters * (1. - 0.08 * walk.rank);
        let covered = walk.snow != Snow::Bare;
        let tools = walk.tools;
        [
            (Incident::Strap, spikes, 0.08),
            (
                Incident::Skid,
                !covered || walk.snow == Snow::Refrozen,
                if tools.screws && !covered { 0.09 } else { 0.15 },
            ),
            (
                Incident::Bridge,
                covered,
                if tools.probe { 0.06 } else { 0.12 },
            ),
            (
                Incident::Crevasse,
                self.party >= 2,
                if tools.haul { 0.05 } else { 0.09 },
            ),
            (Incident::AxeDrop, walk.axe, 0.04),
            (Incident::Fog, self.clouds > 0.85, 0.10),
            (Incident::Squall, self.gust_kmh > 55., 0.12),
        ]
        .into_iter()
        .enumerate()
        .find_map(|(i, (kind, eligible, rate))| {
            let roll = mix64(key ^ (0x414c_5049_4e45_0000 + i as u64)) as f64 / u64::MAX as f64;
            (eligible && roll < exposure * rate / 1000.).then_some(kind)
        })
    }
}
