//! Apply exactly one journal command at the runner's current second.
use super::{
    incidents::{apply_response, weather_response},
    protocol::{Action, Decision},
    race_point, Runner,
};
use pyren3d_terrain::race_events::{Kind as Incident, WeatherChoice};
use serde_json::json;

impl Runner {
    pub(super) fn decide(&mut self, d: &Decision) -> Result<(), &'static str> {
        let s = &mut self.run;
        if s.arrived || s.partial || s.clock_s >= self.limit {
            return Err("Course terminée.");
        }
        match d.action {
            Action::Cramp => {
                let (Some(engine), Some(id), Some(choice)) =
                    (&mut self.incidents, d.episode, d.cramp_choice)
                else {
                    return Err("Décision de crampe indisponible.");
                };
                let pause = engine.answer_cramp(id, race_point(s), choice)?;
                if pause > 0 {
                    self.history.pause(s, pause, id);
                }
            }
            Action::Injury => {
                let (Some(engine), Some(id), Some(choice)) =
                    (&mut self.incidents, d.episode, d.injury_choice)
                else {
                    return Err("Décision de blessure indisponible.");
                };
                let pause = engine.answer_injury(id, s.clock_s, choice)?;
                self.history.pause(s, pause, id);
            }
            Action::Weather => {
                let (Some(engine), Some(id), Some(choice)) =
                    (&mut self.incidents, d.episode, d.weather_choice)
                else {
                    return Err("Décision météo indisponible.");
                };
                if choice == WeatherChoice::Jacket && !self.entry.plan.jacket {
                    return Err("Aucune veste dans le sac.");
                }
                if choice == WeatherChoice::Remove && !self.entry.plan.worn_shell(s) {
                    return Err("Aucune veste imperméable portée.");
                }
                if choice == WeatherChoice::Jacket
                    && self
                        .entry
                        .plan
                        .weather_policy
                        .is_some_and(|p| p.clearing.is_some())
                    && !self.entry.plan.waterproof(s)
                {
                    return Err("Aucune veste imperméable dans le sac.");
                }
                engine.answer_weather(id, s.clock_s, choice)?;
                weather_response(
                    &mut self.history,
                    s,
                    &mut self.pending_layers[0],
                    choice,
                    id,
                );
                self.apply_layers();
            }
            Action::Digestion => {
                let (Some(engine), Some(id), Some(choice)) =
                    (&mut self.incidents, d.episode, d.choice)
                else {
                    return Err("Décision digestive indisponible.");
                };
                engine.answer(id, s.clock_s, choice)?;
                apply_response(&mut self.history, s, choice, id);
            }
            Action::LampMode => self
                .battery
                .as_mut()
                .ok_or("Frontale absente.")?
                .set_mode(d.value)?,
            Action::SwapBattery => {
                let engine = self.incidents.as_mut().ok_or("Éclairage indisponible.")?;
                let battery = self.battery.as_mut().ok_or("Frontale absente.")?;
                let pause = battery.swap(engine, race_point(s), false)?;
                self.history
                    .pause(s, pause, engine.active_id(Incident::Headlamp).unwrap());
            }
            Action::Lamp if self.battery.as_ref().is_some_and(|b| !b.available()) => {
                return Err("Frontale déchargée ou remplacement en cours.");
            }
            Action::Pace => self.history.pace(s, d.value, false),
            Action::Refill if self.aid.is_none() => self.refill = d.value != 0,
            Action::Cup if self.aid.is_none() => self.cup = d.value != 0,
            Action::Rest if self.aid.is_none() => self.rest = d.value != 0,
            Action::Banana
                if self.aid.is_none()
                    && self.entry.route.as_deref().unwrap_or("aneto") == "aneto" =>
            {
                self.banana = d.value != 0
            }
            Action::Refill | Action::Cup | Action::Rest | Action::Banana => {
                return Err("Ravitaillement déjà passé.")
            }
            Action::Drink => {
                s.drink_sip()?;
            }
            Action::Portion => {
                s.eat_by_hand(d.value as usize)?;
            }
            Action::Eat => {
                s.eat_by_hand(0)?;
            }
            Action::Bar => {
                s.eat_by_hand(1)?;
            }
            Action::Puree => {
                s.eat_by_hand(2)?;
            }
            Action::Lamp if self.entry.plan.lamp => {
                self.lamp = !self.lamp;
                self.lamp_changes.push((s.clock_s, self.lamp));
            }
            Action::Jacket | Action::Fleece | Action::Gloves | Action::Insulated => {
                let slot = match d.action {
                    Action::Jacket => 0,
                    Action::Fleece => 1,
                    Action::Insulated => 3,
                    _ => 2,
                };
                let i = self
                    .entry
                    .plan
                    .layer(slot)
                    .ok_or("Vêtement absent du sac.")?;
                s.layer_by_hand(i)?;
                self.pending_layers[slot] = None;
                if slot == 0 {
                    self.history.jacket = None;
                }
            }
            Action::Poles if self.entry.plan.poles => {
                let out = s.rt.gear.as_ref().is_some_and(|g| g.equip.batons);
                s.planned_poles = Some(!s.planned_poles.unwrap_or(out));
            }
            _ => return Err("Action indisponible."),
        }
        match d.action {
            Action::LampMode => self.history.log(
                race_point(&self.run),
                json!({"kind":"lampMode", "value":d.value}),
            ),
            Action::Refill | Action::Cup | Action::Rest | Action::Banana => self.history.log(
                race_point(&self.run),
                json!({"kind":"aidPlan","action":d.action, "on":d.value!=0}),
            ),
            _ => {}
        }
        Ok(())
    }
}
