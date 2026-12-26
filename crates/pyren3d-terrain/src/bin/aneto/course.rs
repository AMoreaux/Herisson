//! Distance markers, aid station and equipment changes.
use super::{protocol::Kind, race_point, Runner};
use pyren3d_terrain::{
    physio::{
        nutrition::{Form, Portion},
        sac::CarbKind,
    },
    race_events::{self, Engine},
};
use serde_json::json;

impl Runner {
    // Consume each distance marker exactly once. A live override lasts until
    // the next marker of that kind. A busy runner changes layers after the stop.
    pub(super) fn follow_plan(&mut self) {
        let Some(timeline) = &self.entry.plan.timeline else {
            return self.apply_layers();
        };
        let s = &mut self.run;
        let m = s.cursor_d as u32;
        while let Some(e) = timeline.efforts.get(self.next_effort).filter(|e| e.m <= m) {
            self.history.pace(s, e.pace, true);
            self.next_effort += 1;
        }
        while let Some(e) = timeline.events.get(self.next_event).filter(|e| e.m <= m) {
            self.next_event += 1;
            if matches!(e.kind, Kind::Eat | Kind::Bar | Kind::Puree | Kind::Portion)
                && self.incidents.as_mut().is_some_and(Engine::skip_food)
            {
                self.history.log(race_point(s), json!({"kind":"skipped"}));
                continue;
            }
            let missed = self.missed;
            match e.kind {
                Kind::Drink => self.missed += usize::from(s.drink_sip().is_err()),
                Kind::Portion => self.missed += usize::from(s.eat_by_hand(e.index).is_err()),
                Kind::InsulatedOn | Kind::InsulatedOff => {
                    self.pending_layers[3] = Some(e.kind == Kind::InsulatedOn)
                }
                Kind::Eat => self.missed += usize::from(s.eat_by_hand(0).is_err()),
                Kind::Bar => self.missed += usize::from(s.eat_by_hand(1).is_err()),
                Kind::Puree => self.missed += usize::from(s.eat_by_hand(2).is_err()),
                Kind::LampOn
                | Kind::LampEcoOn
                | Kind::LampStandardOn
                | Kind::LampPowerOn
                | Kind::LampOff => {
                    let mode = match e.kind {
                        Kind::LampEcoOn => Some(0),
                        Kind::LampStandardOn => Some(1),
                        Kind::LampPowerOn => Some(2),
                        _ => None,
                    };
                    if let (Some(battery), Some(mode)) = (&mut self.battery, mode) {
                        battery.set_mode(mode).expect("known beam marker");
                        self.history
                            .log(race_point(s), json!({"kind":"lampMode", "value":mode}));
                    }
                    let on = e.kind != Kind::LampOff;
                    if self.lamp != on {
                        self.lamp = on;
                        self.lamp_changes.push((s.clock_s, on));
                    }
                }
                Kind::FleeceOn | Kind::FleeceOff => {
                    self.pending_layers[1] = Some(e.kind == Kind::FleeceOn)
                }
                Kind::GlovesOn | Kind::GlovesOff => {
                    self.pending_layers[2] = Some(e.kind == Kind::GlovesOn)
                }
                Kind::PolesOn | Kind::PolesOff => s.planned_poles = Some(e.kind == Kind::PolesOn),
                Kind::JacketOn | Kind::JacketOff => {
                    self.history.jacket = None;
                    self.pending_layers[0] = Some(e.kind == Kind::JacketOn)
                }
            }
            if self.missed > missed {
                self.history.log(race_point(s), json!({"kind":"missed","action": if e.kind == Kind::Drink {"drink"} else {"eat"}}));
            }
        }
        self.apply_layers();
    }

    pub(super) fn apply_layers(&mut self) {
        let s = &mut self.run;
        // A jacket requested during a stop uses the same queue as the plan.
        for (slot, pending) in self.pending_layers.iter_mut().enumerate() {
            if s.rt.standing_still() {
                break;
            }
            if let Some(wanted) = pending.take() {
                let episode = if slot == 0 {
                    self.history.jacket.take()
                } else {
                    None
                };
                if self.entry.plan.worn(s, slot) != wanted {
                    if let Some(i) = self.entry.plan.layer(slot) {
                        match s.layer_by_hand(i) {
                            Ok(seconds) => {
                                if let Some(id) = episode {
                                    self.history.window(s.clock_s, seconds.ceil() as u32, id);
                                }
                            }
                            Err(_) => {
                                self.missed += 1;
                                self.history
                                    .log(race_point(s), json!({"kind":"missed","action":"layer"}));
                            }
                        }
                    }
                }
            }
        }
    }

    // Keep the requested switch position while the cells are flat or being
    // replaced. A distance marker can still switch it off during a stop.
    pub(super) fn lit(&self) -> bool {
        self.lamp
            && self
                .battery
                .as_ref()
                .is_none_or(race_events::Headlamp::available)
    }

    pub(super) fn dark(&self) -> bool {
        self.entry
            .dark
            .iter()
            .any(|[a, b]| (*a..*b).contains(&self.run.clock_s))
    }

    fn extra_stop(cup: bool, banana: bool, rest: bool) -> u32 {
        10 * u32::from(cup) + 30 * u32::from(banana) + 120 * u32::from(rest)
    }

    // A successful refill costs at least one container. The stop records
    // zero refill seconds on error. Use the actual banana receipt (a planned
    // portion may have been skipped) so old checkpoints work unchanged.
    pub(super) fn aid_refilled(&self) -> bool {
        self.refill && self.stop > Self::extra_stop(self.cup, self.banana_at.is_some(), self.rest)
    }

    pub(super) fn pass_markers(&mut self, previous: f64) {
        let s = &mut self.run;
        if self.aid.is_none()
            && s.cursor_d >= self.entry.aid.unwrap_or(3500) as f64
            && !s.rt.standing_still()
        {
            self.aid = Some(s.clock_s);
            if self.refill {
                self.stop = s.rt.refill().unwrap_or_default() as u32;
            }
            if self.cup {
                s.drink_at_station(0.2);
            }
            let banana = self.banana && !self.incidents.as_mut().is_some_and(Engine::skip_food);
            if self.banana && !banana {
                self.history
                    .log(race_point(s), json!({"kind":"skipped", "name":"Banane"}));
            }
            if banana {
                s.rt.fuel.ingest(
                    20.,
                    CarbKind::GlucoseFructose,
                    Portion {
                        form: Form::Solid,
                        ..Default::default()
                    },
                );
                self.banana_at = Some(s.clock_s);
            }
            let extra = Self::extra_stop(self.cup, banana, self.rest);
            // Use the same stationary clock as a refill so metabolism and weather continue.
            s.rt.hydration.as_mut().unwrap().refill_left_s += f64::from(extra);
            self.stop += extra;
        }
        if self.summit.is_none() && s.cursor_d >= self.summit_m {
            self.summit = Some(s.clock_s);
            if self.entry.plan.timeline.is_none() {
                self.history.pace(s, self.entry.plan.descent, true);
            }
        }
        if previous < self.final_km && s.cursor_d >= self.final_km && self.entry.plan.finish != 0 {
            self.history.pace(s, self.entry.plan.finish, true);
        }
    }
}
