//! Compact journal for an open-ended outing. Reuse Course's keyed draws and
//! base probabilities. One committed second has one opportunity to trigger,
//! irrespective of the number of frames, UI refreshes or save attempts.
use super::{conditions::Environment, *};
use crate::{
    aventure::pack::Pack,
    race_events::{
        cramp_risk, injury_risks, Choice, Config, CrampRules, Engine, Exposure, InjuryRules, Kind,
        Mode, Point,
    },
};

#[cfg(test)]
mod tests;

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Incident {
    Fall,
    Blister,
    Cramp,
    Cold,
    Heat,
    Gut,
    Altitude,
}

impl Incident {
    fn detail(self) -> (&'static str, &'static str) {
        match self {
            Self::Fall => ("Chute légère", "Une descente exposée, l’allure et la fatigue augmentent le risque de chute."),
            Self::Blister => ("Ampoule", "La distance et les frottements s’accumulent, surtout pieds nus ou sous la pluie."),
            Self::Cramp => ("Crampe", "L’effort en pente et le dénivelé sollicitent les jambes."),
            Self::Cold => ("Hypothermie simulée", "Le personnage a froid depuis plusieurs minutes. Vérifie ses couches et leur humidité."),
            Self::Heat => ("Coup de chaleur simulé", "La chaleur s’accumule. Vérifie les couches et les réserves du personnage."),
            Self::Gut => ("Troubles digestifs", "La digestion ne suit plus l’effort. Surveille les réserves et l’assimilation."),
            Self::Altitude => ("Mal des montagnes simulé", "Le personnage a pris de l’altitude trop vite par rapport à son acclimatation récente."),
        }
    }

    fn care(self) -> Option<(&'static str, &'static str)> {
        match self {
            Self::Blister => Some(("pansement", "Poser un pansement")),
            Self::Cramp => Some(("electrolytes", "Utiliser une boisson électrolytique")),
            Self::Cold => Some(("couverture", "Déplier une couverture")),
            Self::Fall => Some(("trousse", "Utiliser une trousse")),
            // A game bonus limiting subsequent exposure, never a cure.
            Self::Heat => Some(("creme", "Pause et protection solaire pour la suite")),
            Self::Gut | Self::Altitude => None,
        }
    }
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
struct Question {
    at: u32,
    kind: Incident,
}

struct Response {
    id: String,
    label: String,
    item: Option<&'static str>,
    duration: u32,
    cap: f64,
}

impl Question {
    fn choices(self, seed: u32) -> Vec<Response> {
        let response = |id: &str, label: String, item, duration, cap| Response {
            id: format!("{seed}-{}-{id}", self.at),
            label,
            item,
            duration,
            cap,
        };
        let (slow, rest) = match self.kind {
            Incident::Fall => (360, 50),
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
        if let Some((id, verb)) = self.kind.care() {
            choices.push(response(
                "care",
                format!("{verb} · arrêt de 10 s"),
                Some(id),
                10,
                0.,
            ));
        }
        choices
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Effect {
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

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub(super) struct Events {
    seed: Option<u32>,
    pending: Option<Question>,
    effect: Option<Effect>,
    pub(super) log: Vec<Record>,
    cooldown: u32,
    cold_s: u32,
    hot_s: u32,
    recent_up: f64,
    acclimation: f64,
    gut_alert: bool,
    sun_protection_until: u32,
}

struct Risks {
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

fn risks(run: &Sortie, env: Environment, meters: f64, slope: f64, tech: f64) -> Risks {
    let rt = &run.rt;
    let now = point(run);
    let step = Exposure {
        metres: meters,
        slope,
        legs: rt.fatigue.legs,
        effort: rt.control.intensity,
        endurance: rt.profile.as_ref().map(|p| p.aptitudes.endurance),
        rain: env.rain,
        // Interpolate visibility once below, instead of using the binary
        // unlit penalty as well.
        unlit: false,
    };
    let (fall, blister) = injury_risks(now, step, Some(InjuryRules::solo()));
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
        fall: fall * (2. - env.visibility) * tech.clamp(1., 2.) * (meters / 3.).clamp(1., 1.5),
        blister: blister * footwear,
        cramp,
    }
}

impl Events {
    pub(super) fn valid(&self, at: u32) -> bool {
        self.pending.is_none_or(|q| q.at == at)
            && self
                .effect
                .as_ref()
                .is_none_or(|e| (0. ..=1.).contains(&e.cap))
            && self.recent_up >= 0.
            && (0. ..=1.).contains(&self.acclimation)
    }

    fn open(&mut self, kind: Incident, at: u32) {
        self.pending = Some(Question { at, kind });
    }

    pub(super) fn cap(&self, at: u32) -> Option<f64> {
        self.effect.as_ref().filter(|e| e.until > at).map(|e| e.cap)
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

        // Thermal already models wind, wetness and clothing. An empty
        // wardrobe has no garment balance, so use the sampled weather too.
        let thermal = run.rt.thermal.as_ref().map_or(ThermalState::Confort, |t| {
            if let Some(w) = t.weather.filter(|_| t.layers.is_empty()) {
                if w.t_c < 0. {
                    return ThermalState::Froid;
                }
                if w.t_c >= 34. {
                    return ThermalState::Chaud;
                }
            }
            t.state()
        });
        self.cold_s = if thermal == ThermalState::Froid {
            self.cold_s.saturating_add(1)
        } else {
            0
        };
        self.hot_s = if thermal == ThermalState::Chaud && now.at >= self.sun_protection_until {
            self.hot_s.saturating_add(1)
        } else {
            0
        };
        // Two separate fading memories: recent climb (20 min) and time
        // exposed at elevation (4 h). Never use the permanent skill here.
        self.recent_up = self.recent_up * (1. - 1. / 1200.) + rise;
        self.acclimation += (f64::from(z >= 2300.) - self.acclimation) / 14400.;
        if now.at < self.cooldown {
            return;
        }
        let episode = if gut && !self.gut_alert {
            self.gut_alert = true;
            Incident::Gut
        } else if self.hot_s >= 600 {
            Incident::Heat
        } else if self.cold_s >= 600 {
            Incident::Cold
        } else if z >= 2600. && self.recent_up >= 260. * (1. + self.acclimation) {
            Incident::Altitude
        } else {
            if meters <= 0. {
                return;
            }
            let r = risks(run, env, meters, slope, tech);
            let hit = |kind, p| p > 0. && engine.check_risk(kind, now.at, p, p);
            if hit(Kind::Fall, r.fall) {
                Incident::Fall
            } else if hit(Kind::Blister, r.blister) {
                Incident::Blister
            } else if hit(Kind::Cramp, r.cramp) {
                Incident::Cramp
            } else {
                return;
            }
        };
        self.open(episode, now.at);
    }
}

impl Journey {
    pub fn waiting(&self) -> bool {
        self.events.pending.is_some()
    }

    pub fn stopped(&self, run: &Sortie) -> bool {
        self.waiting() || self.events.cap(run.clock_s) == Some(0.)
    }

    pub fn incident(&self) -> Value {
        let Some(q) = self.events.pending else {
            return Value::Null;
        };
        let (title, reason) = q.kind.detail();
        let choices=q.choices(self.events.seed.unwrap_or_default()).iter()
            .map(|c|json!({"id":c.id,"label":c.label,"item":c.item,"duration":c.duration,"cap":c.cap}))
            .collect::<Vec<_>>();
        json!({"kind":q.kind,"title":title,"reason":reason,"choices":choices})
    }

    pub fn effect(&self, run: &Sortie) -> Value {
        let Some(e) = self
            .events
            .effect
            .as_ref()
            .filter(|e| e.until > run.clock_s)
        else {
            return Value::Null;
        };
        json!({"title":e.kind.detail().0,"remaining":e.until-run.clock_s,"cap":e.cap})
    }

    pub fn decide(
        &mut self,
        run: &mut Sortie,
        pack: &mut Pack,
        action: &str,
    ) -> Result<(), &'static str> {
        let ev = &mut self.events;
        let q = ev
            .pending
            .filter(|q| q.at == run.clock_s)
            .ok_or("Décision déjà prise.")?;
        let choice = q
            .choices(ev.seed.unwrap_or_default())
            .into_iter()
            .find(|c| c.id == action)
            .ok_or("Réponse inconnue ou expirée.")?;
        if let Some(item) = choice.item {
            pack.consume(run, item)?;
        }
        let until = q.at.saturating_add(choice.duration);
        ev.cooldown = until.saturating_add(600);
        ev.pending = None;
        ev.effect = Some(Effect {
            until,
            cap: choice.cap,
            kind: q.kind,
        });
        if choice.item == Some("creme") {
            ev.sun_protection_until = until.saturating_add(1200);
        }
        let (title, reason) = q.kind.detail();
        ev.log.push(Record {
            at: q.at,
            title: title.into(),
            reason: reason.into(),
            choice: choice.label,
            duration: choice.duration,
            cap: choice.cap,
            item: choice.item.map(str::to_owned),
        });
        Ok(())
    }
}
