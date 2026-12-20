//! Account for the completed second before drawing the next decisions.
use super::{protocol::Plan, race_point, Runner, Step};
use pyren3d_terrain::{
    race_events::{
        self, history::History, Choice, Engine, Exposure, Kind as Incident, WeatherChoice,
    },
    sortie::sim::Sortie,
};

pub(super) fn apply_response(history: &mut History, run: &mut Sortie, choice: Choice, id: usize) {
    if choice == Choice::Rest {
        // The same clock as the station stop keeps weather and digestion moving.
        history.pause(run, 300, id);
    }
}

pub(super) fn weather_response(
    history: &mut History,
    run: &mut Sortie,
    jacket: &mut Option<bool>,
    choice: WeatherChoice,
    id: usize,
) {
    match choice {
        WeatherChoice::Jacket | WeatherChoice::Remove => {
            *jacket = Some(choice == WeatherChoice::Jacket);
            history.jacket = Some(id);
        }
        WeatherChoice::Rest => history.pause(run, 120, id),
        WeatherChoice::Continue | WeatherChoice::Slow => {}
    }
}

impl Runner {
    pub(super) fn pace_limit(&self) -> Option<(u8, usize, bool)> {
        self.incidents.as_ref()?.pace_limit()
    }

    pub(super) fn apply_incidents(&mut self, step: Step) {
        let Step {
            previous,
            effort,
            clipped,
        } = step;
        let s = &mut self.run;
        // The battery ticks after movement. Count a failure from the
        // next step, excluding time the runner switched it off by choice.
        let outage = if s.unlit && self.lamp {
            self.incidents
                .as_ref()
                .and_then(|engine| engine.active_id(Incident::Headlamp))
        } else {
            None
        };
        self.history.step(
            race_point(s),
            s.cursor_d > previous,
            s.unlit,
            outage,
            clipped,
        );
        let Some(engine) = &mut self.incidents else {
            return;
        };
        let active = !s.arrived && s.clock_s < self.limit;
        let plan = &self.entry.plan;
        if let Some(battery) = &mut self.battery {
            let pause = battery.tick(engine, race_point(s), self.lamp, active);
            if pause > 0 {
                self.history
                    .pause(s, pause, engine.active_id(Incident::Headlamp).unwrap());
            }
        }
        let rain = s.meteo.conditions.is_some_and(|c| c.precipitating);
        if active {
            let step = Exposure {
                metres: s.cursor_d - previous,
                slope: s.samples.last().map_or(0., |p| p.slope),
                legs: s.rt.visible_fatigue().legs,
                endurance: s.rt.profile.as_ref().map(|p| p.aptitudes.endurance),
                effort,
                rain,
                unlit: s.unlit,
            };

            physical_risks(engine, s, plan, &mut self.history, step);
        }
        observe_weather(
            engine,
            s,
            plan,
            &mut self.history,
            &mut self.pending_layers[0],
            rain,
            active,
        );
        if let Some(policy) = plan.digest_policy.filter(|_| active) {
            if let Some(choice) = engine.digest(race_point(s), &s.rt.nutrition, policy) {
                apply_response(
                    &mut self.history,
                    s,
                    choice,
                    engine.active_id(Incident::Digestion).unwrap(),
                );
            }
        }
    }
}

fn physical_risks(
    engine: &mut Engine,
    s: &mut Sortie,
    plan: &Plan,
    history: &mut History,
    step: Exposure,
) {
    if let Some(policy) = plan.injury_policy {
        let pause = engine.injury(
            race_point(s),
            step,
            race_events::InjuryPolicy {
                fall: policy,
                blister: plan.blister_policy.unwrap_or(policy),
            },
        );
        if pause > 0 {
            let id = engine
                .active_id(Incident::Fall)
                .or_else(|| engine.active_id(Incident::Blister))
                .unwrap();
            history.pause(s, pause, id);
        }
    }
    if let Some(fallback) = plan.cramp_policy {
        if let Some((id, seconds)) = engine.cramp(race_point(s), step, Some(fallback)) {
            history.pause(s, seconds, id);
        }
    }
}

fn observe_weather(
    engine: &mut Engine,
    s: &mut Sortie,
    plan: &Plan,
    history: &mut History,
    jacket: &mut Option<bool>,
    rain: bool,
    active: bool,
) {
    if let Some(policy) = plan.weather_policy {
        if active {
            let gust = s.meteo.conditions.map_or(0., |c| c.gust_mps * 3.6);
            if policy.clearing.is_some() && history.jacket.is_some() && *jacket != Some(rain) {
                history.jacket = None;
                *jacket = None;
            }
            let choices = engine.weather(race_point(s), rain, gust, plan.worn_shell(s), policy);
            for (id, choice) in choices.into_iter().flatten() {
                weather_response(history, s, jacket, choice, id);
            }
        }
    } else {
        engine.observe(race_point(s), race_events::Kind::Precipitation, rain, 0);
    }
}
