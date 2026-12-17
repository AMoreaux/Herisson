//! Solo outings and their isolated forecasts share the same policies. The simulated second,
//! never the HUD refresh or wall clock, drives exposures and deadlines.
use super::{history::History, *};
use crate::{
    sortie::sim::{Gestion, Phase, Sortie},
    sun::solar_position,
};
use serde_json::{json, Value};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    mode: Mode,
    light: Option<LightPlan>,
    digest: Option<Choice>,
    rain: Option<WeatherChoice>,
    clearing: Option<WeatherChoice>,
    gust: Option<WeatherChoice>,
    fall: Option<InjuryChoice>,
    blister: Option<InjuryChoice>,
    cramp: Option<CrampChoice>,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum Action {
    Digestion {
        episode: usize,
        choice: Choice,
    },
    Weather {
        episode: usize,
        choice: WeatherChoice,
    },
    Cramp {
        episode: usize,
        choice: CrampChoice,
    },
    Injury {
        episode: usize,
        choice: InjuryChoice,
    },
    LampMode {
        value: u8,
    },
    Lamp,
    SwapBattery,
}

#[derive(Clone, Debug)]
pub struct Solo {
    engine: Engine,
    history: History,
    battery: Option<Headlamp>,
    location: [f64; 2],
    prompt: bool,
    lamp: bool,
    dark: Option<bool>,
    night_s: u32,
    swap_night_s: u32,
    digest: Choice,
    weather: WeatherPolicy,
    injury: InjuryPolicy,
    cramp: CrampChoice,
    previous_target: Option<u8>,
    pub(crate) skipped_g: f64,
    pub(crate) next_food: u32,
}

fn point(run: &Sortie) -> Point {
    Point {
        at: run.clock_s,
        m: run.samples.last().map_or(0, |p| p.d as u32),
    }
}

fn worn_shell(run: &Sortie) -> Option<usize> {
    run.rt
        .thermal
        .as_ref()?
        .layers
        .iter()
        .position(|l| l.worn && l.impermeable)
}

fn jacket(run: &Sortie) -> Option<usize> {
    let thermal = run.rt.thermal.as_ref()?;
    if worn_shell(run).is_some() {
        return None;
    }
    thermal.waterproof_packed()
}

impl TryFrom<Value> for Settings {
    type Error = &'static str;
    fn try_from(settings: Value) -> Result<Self, Self::Error> {
        let cfg: Settings =
            serde_json::from_value(settings).map_err(|_| "Configuration des imprévus invalide.")?;
        if cfg.light.is_some_and(|p| !p.valid())
            || matches!(cfg.rain, Some(WeatherChoice::Rest | WeatherChoice::Remove))
            || matches!(
                cfg.gust,
                Some(WeatherChoice::Jacket | WeatherChoice::Remove)
            )
            || matches!(
                cfg.clearing,
                Some(WeatherChoice::Jacket | WeatherChoice::Slow | WeatherChoice::Rest)
            )
        {
            return Err("Matériel ou consigne incompatible.");
        }
        Ok(cfg)
    }
}

impl Sortie {
    pub fn enable_solo(
        &mut self,
        cfg: Settings,
        seed: u32,
        location: [f64; 2],
    ) -> Result<(), &'static str> {
        if self.solo.is_some() || self.arrived || self.partial || self.rt.hydration.is_none() {
            return Err("Imprévus indisponibles pour cette sortie.");
        }
        if let Some(t) = &mut self.rt.thermal {
            t.shell_cooling = true;
        }
        self.lamp_kg = cfg.light.map_or(0., |p| f64::from(p.grams) / 1000.);
        let mut solo = Solo {
            engine: Engine::new(Config {
                mode: cfg.mode,
                bib: 1,
                seed,
                injury_rules: Some(InjuryRules::solo()),
            }),
            history: History::default(),
            location,
            battery: cfg.light.map(Headlamp::new),
            prompt: false,
            lamp: false,
            dark: None,
            night_s: 0,
            swap_night_s: 0,
            digest: cfg.digest.unwrap_or(Choice::Slow),
            weather: WeatherPolicy {
                clearing: Some(cfg.clearing.unwrap_or(WeatherChoice::Continue)),
                rain: cfg.rain.unwrap_or(WeatherChoice::Continue),
                gust: cfg.gust.unwrap_or(WeatherChoice::Slow),
            },
            cramp: cfg.cramp.unwrap_or(CrampChoice::Slow),
            injury: InjuryPolicy {
                fall: cfg.fall.unwrap_or(InjuryChoice::Slow),
                blister: cfg.blister.unwrap_or(InjuryChoice::Slow),
            },
            previous_target: self.rt.control.intensity,
            skipped_g: 0.,
            next_food: 0,
        };
        solo.history.log(
            point(self),
            json!({"kind":"enabled","adventure":cfg.mode == Mode::Aventure}),
        );
        if self.started() {
            solo.lighting(self);
        }
        self.solo = Some(Box::new(solo));
        Ok(())
    }

    pub fn solo_decide(&mut self, action: Value) -> Result<(), &'static str> {
        if self.arrived
            || self.partial
            || !matches!(self.phase, Phase::Running | Phase::Paused)
            || self.pending.is_some()
        {
            return Err("Décision indisponible.");
        }
        let action = serde_json::from_value(action).map_err(|_| "Choix inconnu.")?;
        let mut solo = self.solo.take().ok_or("Imprévus désactivés.")?;
        let result = solo.answer(self, action);
        self.solo = Some(solo);
        result
    }

    pub fn solo_metrics(&self) -> crate::sortie::analysis::RunMetrics {
        let solo = self.solo.as_ref();
        self.metrics(
            solo.map(|s| &s.history.impact),
            solo.and_then(|s| s.battery.as_ref()),
        )
    }

    /// Forecast only. The history and remaining stock stay on the simulated copy.
    pub fn solo_forecast(&self) -> Option<Value> {
        let solo = self.solo.as_ref()?;
        // The journal timestamps decisions. Locate them on the simulated route
        // without changing the saved journal or the competition protocol.
        let mut events = json!(solo.engine.journal());
        for event in events.as_array_mut().unwrap() {
            for key in ["weather", "digestion"] {
                if let Some(decision) = event.get_mut(key).and_then(|e| e.get_mut("decision")) {
                    let sample = decision["at"]
                        .as_u64()
                        .and_then(|at| self.samples.get(at.saturating_sub(1) as usize));
                    if let Some(sample) = sample {
                        decision["m"] = json!(sample.d as u32);
                    }
                }
            }
        }
        Some(json!({
            "night": solo.night_s, "swapNightS": solo.swap_night_s,
            "unlitS": solo.history.impact.unlit_s,
            "raceEvents": events,
        }))
    }

    pub fn solo_snapshot(&self, finished: bool) -> Option<Value> {
        let solo = self.solo.as_ref()?;
        let mut feed = Vec::new();
        solo.history.append_to(&mut feed);
        // An interrupted save must not close the live episodes.
        let mut events = json!(solo.engine.journal());
        if finished {
            for event in events.as_array_mut().unwrap() {
                if event["end"].is_null() {
                    event["end"] = json!(point(self));
                    event["truncated"] = json!(true);
                }
            }
        }
        Some(json!({
            "mode": if solo.engine.config.mode==Mode::Aventure {"aventure"} else {"realiste"},
            "prompt": solo.prompt, "stopS":self.incident_stop(),
            "raceEvents": events, "feed":feed, "impact":solo.history.impact,
            "paceCap":solo.engine.pace_limit().map(|limit|limit.0),
            "lamp":solo.lamp && solo.battery.as_ref().is_some_and(Headlamp::available),
            "headlamp":solo.battery.as_ref().map(Headlamp::state),
            "jacket":jacket(self).is_some(), "dark":solo.dark,
        }))
    }

    pub fn solo_limit(&self) -> Option<(u8, usize, bool)> {
        self.solo.as_ref()?.engine.pace_limit()
    }

    /// Apply to one motion probe or simulation step. Restore the player's
    /// control afterwards. Walking also caps downhill speed via mods_now().
    pub fn apply_solo_limit(&mut self, boost: bool) -> Option<(u8, usize, bool)> {
        let limit @ (cap, ..) = self.solo_limit()?;
        let target = self.rt.control.intensity;
        let clipped = if cap == 20 {
            target.is_none_or(|i| i > cap) || boost
        } else {
            self.rt.effort(boost).0.vo2r > f64::from(cap) / 100.
        };
        if !clipped {
            return None;
        }
        self.rt
            .control
            .set_intensity(target.map_or(cap, |i| i.min(cap)));
        Some(limit)
    }

    pub fn incident_stop(&self) -> Option<u32> {
        self.solo.as_ref()?.history.remaining(self.clock_s)
    }

    pub(crate) fn prepare_solo(&mut self) {
        if let Some(mut solo) = self.solo.take() {
            solo.prompt = false;
            solo.apply_jacket(self);
            solo.lighting(self);
            self.solo = Some(solo);
        }
    }
}

impl Solo {
    fn lighting(&mut self, run: &mut Sortie) {
        let [lat, lon] = self.location;
        let dark = solar_position(run.scene_unix_s() * 1000., lat, lon).elevation_deg < -0.833;
        if self.dark != Some(dark) {
            self.dark = Some(dark);
            if self.battery.is_some() && self.lamp != dark {
                self.lamp = dark;
                self.log_lamp(run);
            }
        }
        let lit = self.lamp && self.battery.as_ref().is_some_and(Headlamp::available);
        run.unlit = dark && !lit;
        run.light_cap_mps = if dark && lit {
            self.battery.as_ref().and_then(Headlamp::night_cap)
        } else {
            None
        };
    }

    fn log_lamp(&mut self, run: &Sortie) {
        self.history.log(
            point(run),
            json!({"kind":"equipment","name":"Frontale","on":self.lamp}),
        );
    }

    fn answer(&mut self, run: &mut Sortie, action: Action) -> Result<(), &'static str> {
        let now = point(run);
        match action {
            Action::Digestion { episode, choice } => {
                self.engine.answer(episode, now.at, choice)?;
                if choice == Choice::Rest {
                    self.history.pause(run, 300, episode);
                }
            }
            Action::Weather { episode, choice } => {
                if choice == WeatherChoice::Jacket && jacket(run).is_none() {
                    return Err("Aucune veste imperméable disponible.");
                }
                if choice == WeatherChoice::Remove && worn_shell(run).is_none() {
                    return Err("Aucune veste imperméable portée.");
                }
                self.engine.answer_weather(episode, now.at, choice)?;
                self.weather_effect(run, episode, choice);
                self.apply_jacket(run);
            }
            Action::Cramp { episode, choice } => {
                let seconds = self.engine.answer_cramp(episode, now, choice)?;
                if seconds > 0 {
                    self.history.pause(run, seconds, episode);
                }
            }
            Action::Injury { episode, choice } => {
                let seconds = self.engine.answer_injury(episode, now.at, choice)?;
                if seconds > 0 {
                    self.history.pause(run, seconds, episode);
                }
            }
            Action::LampMode { value } => {
                let battery = self
                    .battery
                    .as_mut()
                    .filter(|b| b.available())
                    .ok_or("Frontale indisponible.")?;
                battery.set_mode(value)?;
                self.history
                    .log(now, json!({"kind":"lampMode","value":value}));
            }
            Action::Lamp => {
                if !self.battery.as_ref().is_some_and(Headlamp::available) {
                    return Err("Frontale indisponible.");
                }
                self.lamp = !self.lamp;
                self.log_lamp(run);
            }
            Action::SwapBattery => {
                let pause = self.battery.as_mut().ok_or("Frontale absente.")?.swap(
                    &mut self.engine,
                    now,
                    false,
                )?;
                self.history
                    .pause(run, pause, self.engine.active_id(Kind::Headlamp).unwrap());
            }
        }
        self.lighting(run);
        Ok(())
    }

    fn weather_effect(&mut self, run: &mut Sortie, id: usize, choice: WeatherChoice) {
        match choice {
            WeatherChoice::Jacket | WeatherChoice::Remove => self.history.jacket = Some(id),
            WeatherChoice::Rest => self.history.pause(run, 120, id),
            _ => {}
        }
    }

    fn apply_jacket(&mut self, run: &mut Sortie) {
        if run.phase != Phase::Running || run.rt.standing_still() {
            return;
        }
        if let Some(id) = self.history.jacket.take() {
            let remove = self.engine.journal()[id - 1].kind == Kind::Clearing;
            let index = if remove { worn_shell(run) } else { jacket(run) };
            if let Some(i) = index {
                if let Ok(seconds) = run.layer_by_hand(i) {
                    self.history.window(run.clock_s, seconds.ceil() as u32, id);
                }
            }
        }
    }

    /// Keep the native layer policy from undoing a player's rain response.
    /// After clearing, allow the normal layer cooldown before another change.
    pub(crate) fn controls_shell(&self, now: u32, hold: f64) -> bool {
        self.engine
            .journal()
            .iter()
            .rev()
            .find(|e| matches!(e.kind, Kind::Clearing | Kind::Precipitation))
            .is_some_and(|e| {
                e.end
                    .is_none_or(|end| f64::from(now.saturating_sub(end.at)) < hold)
            })
    }

    pub(crate) fn hold_food(&self) -> bool {
        self.engine.active_choice() == Some(Choice::Hold)
    }

    pub(crate) fn skip_portion(&mut self, now: Point, grams: f64, spacing: u32) {
        if self.engine.skip_food() {
            self.history
                .log(now, json!({"kind":"skipped","carbsG":grams}));
            self.skipped_g += grams;
            self.next_food = now.at + spacing;
        }
    }

    pub(crate) fn observe_step(
        &mut self,
        run: &mut Sortie,
        step: Exposure,
        gust: f64,
        clipped: Option<(u8, usize, bool)>,
    ) {
        let now = point(run);
        let outage = if self.lamp {
            self.engine.active_id(Kind::Headlamp)
        } else {
            None
        };
        self.history
            .step(now, step.metres > 0., step.unlit, outage, clipped);
        if self.previous_target != run.rt.control.intensity {
            self.previous_target = run.rt.control.intensity;
            if let Some(value) = self.previous_target {
                self.history.log(now, json!({"kind":"pace","value":value}));
            }
        }
        let running = !run.arrived && !run.partial;
        // Count the second just elapsed, before a swap or sunrise changes the lamp.
        if self.dark == Some(true) {
            self.night_s += 1;
            if self.battery.as_ref().is_some_and(Headlamp::swapping) {
                self.swap_night_s += 1;
            }
        }
        if let Some(battery) = &mut self.battery {
            let pause = battery.tick(&mut self.engine, now, self.lamp, running);
            if pause > 0 {
                self.history
                    .pause(run, pause, self.engine.active_id(Kind::Headlamp).unwrap());
            }
        }
        if !running {
            return;
        }
        let previous = self.engine.journal().len();
        // A forecast from a pause must finish any known injury, without
        // drawing a new one from the live runner's seed.
        let pause = if !run.setup.ghost
            || self.engine.active_id(Kind::Fall).is_some()
            || self.engine.active_id(Kind::Blister).is_some()
        {
            self.engine.injury(now, step, self.injury)
        } else {
            0
        };
        if pause > 0 {
            let id = self
                .engine
                .active_id(Kind::Fall)
                .or_else(|| self.engine.active_id(Kind::Blister))
                .unwrap();
            self.history.pause(run, pause, id);
        }
        let fallback = (!run.setup.ghost).then_some(self.cramp);
        if let Some((id, seconds)) = self.engine.cramp(now, step, fallback) {
            self.history.pause(run, seconds, id);
        }
        let mut policy = self.weather;
        if policy.rain == WeatherChoice::Jacket && jacket(run).is_none() {
            policy.rain = WeatherChoice::Continue;
        }
        if let Some(id) = self.history.jacket {
            let putting_on = self.engine.journal()[id - 1].kind == Kind::Precipitation;
            if putting_on != step.rain {
                self.history.jacket = None;
            }
        }
        let choices = self
            .engine
            .weather(now, step.rain, gust, worn_shell(run).is_some(), policy);
        for (id, choice) in choices.into_iter().flatten() {
            self.weather_effect(run, id, choice);
        }
        if self.engine.digest(now, &run.rt.nutrition, self.digest) == Some(Choice::Rest) {
            self.history
                .pause(run, 300, self.engine.active_id(Kind::Digestion).unwrap());
        }
        self.apply_jacket(run);
        self.lighting(run);
        // Freeze at the first new decision, even if a single frame steps
        // past the deadline. Battery warnings have their own swap policy.
        if run.setup.gestion == Gestion::Ask
            && run.phase == Phase::Running
            && self.engine.journal().len() > previous
        {
            self.prompt = true;
            run.pause();
        }
    }
}
