//! Forecasts, live bibs, finish summaries and the personal activity feed.
use super::{race_point, reading, Runner};
use serde_json::{json, Value};

impl Runner {
    // A draft never enters the live cache. Count requested light rather than
    // available light so a flat battery cannot hide its own shortfall.
    pub(super) fn forecast(mut self) -> Value {
        self.entry.plan.cramp_policy = None;
        self.entry.plan.injury_policy = None;
        self.advance(self.limit);
        if !self.run.arrived {
            if let Some(reason) = self.run.rt.resilience.retired {
                return json!({"status":"withdrawn", "withdrawal":reason.label()});
            }
            let status = if self.run.gear_stop.is_some() {
                "blocked"
            } else if self.run.clock_s >= self.limit {
                "limit"
            } else {
                "incomplete"
            };
            return json!({"status":status});
        }
        let seconds = self.run.clock_s;
        let night_in = |start: u32, end: u32| -> u32 {
            self.entry
                .dark
                .iter()
                .map(|&[a, b]| b.min(end).saturating_sub(a.max(start)))
                .sum()
        };
        let night = night_in(0, seconds);
        let mut unplanned = night;
        let mut day_lit = 0;
        // The switch starts off. follow_plan records only transitions, even
        // when several markers are crossed during the same step.
        for pair in self.lamp_changes.chunks(2) {
            let start = pair[0].0;
            let end = pair.get(1).map_or(seconds, |switch| switch.0);
            let covered = night_in(start, end);
            unplanned -= covered;
            day_lit += end - start - covered;
        }
        json!({"status":"finished", "seconds":seconds, "night":night,
            "unplanned":unplanned, "dayLit":day_lit,
            "metrics":self.run.metrics(Some(&self.history.impact), self.battery.as_ref())})
    }

    pub(super) fn snapshot(&mut self) -> Value {
        let s = &self.run;
        let h = s.rt.hydration.as_ref().unwrap();
        let fuel = &s.rt.fuel;
        let last = s.samples.last();
        let status = if s.arrived {
            "finished"
        } else if s.partial || s.clock_s >= self.limit {
            "out"
        } else {
            "running"
        };
        // Public replay samples contain distance only. Never copy vitals.
        let trace = &self.trace;
        let altitude = last.map_or_else(|| s.route.as_ref().unwrap().pts[0].h, |p| p.h);
        // The event log tracks time series only. A fixed scenario still
        // changes temperature with altitude and must reach the race display.
        let conditions = if self.entry.evolving {
            s.meteo.conditions
        } else {
            s.setup.weather.at(s.clock_s as f64, altitude)
        };
        let weather = conditions.map(|w| {
            json!({
                "temp": w.t_c.round(),
                "wind": (w.wind_mps * 3.6).round(),
                "rain": w.precipitating,
            })
        });
        let mut result = json!({
            "status": status,
            "time": s.clock_s,
            "m": s.cursor_d.floor() as u32,
            "trace": trace,
            "alt": altitude.round(),
            "speed": last.map_or(0., |p| (p.speed_mps * 36.).round() / 10.),
            "pace": s.rt.control.intensity,
            "bpm": last.map_or(0., |p| p.hr.round()),
            "zone": last.map_or(0, |p| p.zone),
            "reserve": (100. * s.rt.state.souffle).round(),
            "energy": (last.map_or(1., |p| p.glycogen_frac) * 100.).round(),
            "deficit": (h.deficit() * 1000.).round() / 10.,
            "sips": h.remaining_sips(&s.rt.engine.params.hydratation),
            "water": (h.water_left_l() * 1000.).round(),
            "drunk": (h.drunk_l * 1000.).round(),
            "mixedMl": (fuel.mix_left_l() * 1000.).round(),
            "food": fuel.stock.iter().map(|a| a.left).sum::<u32>(),
            "eaten": fuel.eaten_g,
            "summit": self.summit,
            "aid": self.aid,
            "stop": self.stop,
            "refill": self.refill,
            "aidRefilled": self.aid_refilled(),
            "cup": self.cup,
            "banana": self.banana,
            "rest": self.rest,
            "nextEvent": self.next_event,
            "missed": self.missed,
            "plannedPoles": s.planned_poles,
            "poles": s.rt.gear.as_ref().is_some_and(|g| g.equip.batons),
            "wearing": self.entry.plan.worn(s, 0),
            "fleece": self.entry.plan.worn(s, 1),
            "gloves": self.entry.plan.worn(s, 2),
            "insulated": self.entry.plan.worn(s, 3),
            "lamp": self.lit(),
            "dark": self.dark(),
            "weather": weather,
            "standing": s.rt.standing_still(),
            "blocked": s.gear_stop.map(|b| b.detail(s.rt.gear.as_ref())),
            "error": null,
        });
        result["vitals"] = self.readings.snapshot(s);
        if status != "running" {
            if let Some(last) = reading(s) {
                // Keep both endpoints and bound the private payload even for multi-day races.
                let n = self.measurements.len();
                let mut points: Vec<_> = self
                    .measurements
                    .iter()
                    .step_by(n.div_ceil(499).max(1))
                    .filter(|row| row.0[1] < last.0[1])
                    .collect();
                points.push(&last);
                result["measurements"] = json!(points);
            }
        }
        if let Some(reason) = s.rt.resilience.retired.filter(|_| !s.arrived) {
            result["withdrawal"] = json!(reason.label());
            result["speed"] = json!(0);
        } else if s.rt.resilience.recovery_s > 0. {
            result["recoveryS"] = json!(s.rt.resilience.recovery_s.ceil());
        } else if s.rt.resilience.walking {
            result["forcedWalk"] = json!(true);
        }
        if let Some(engine) = &mut self.incidents {
            if status != "running" {
                engine.finish(race_point(s));
            }
            result["raceEvents"] = json!(engine.journal());
        }
        if let Some((limit, episode, _)) = self.pace_limit() {
            result["paceCap"] = json!(limit);
            result["paceCapEpisode"] = json!(episode);
        }
        if status == "running" {
            if let Some(id) = self.history.stop_episode(s.clock_s) {
                result["stopEpisode"] = json!(id);
            }
        }
        if let Some(battery) = &self.battery {
            result["headlamp"] = battery.state();
        }
        if self.entry.plan.kit.is_some() {
            result["portions"] = json!(fuel.stock.iter().map(|a| a.left).collect::<Vec<_>>());
        } else {
            for (key, stock) in ["gels", "bars", "purees"].iter().zip(&fuel.stock) {
                result[*key] = json!(stock.left);
            }
        }
        if status == "finished" {
            result["metrics"] = json!(s.metrics(Some(&self.history.impact), self.battery.as_ref()));
        }
        result["impact"] = json!(self.history.impact);
        result["feed"] = Value::Array(self.actions());
        result
    }

    // Missed markers have separate entries. Never show a queued gear
    // sequence before the corresponding action actually starts.
    fn actions(&self) -> Vec<Value> {
        use pyren3d_terrain::{physio::materiel::Equip, sortie::sim::EventKind};
        let ml = |l: f64| (l * 1000.).round() as u32;
        let equipment = |at: u32, name: &str, on: bool| json!({"kind":"equipment", "at":at, "name":name, "on":on});
        let mut actions = Vec::new();
        let mut gear = Equip::default();
        // Source indices are stable even if a command arrives in the same
        // second as a scheduled action, or a queued gesture becomes visible.
        for (index, event) in self.run.events.iter().enumerate() {
            let at = event.t_s;
            if at > self.run.clock_s {
                continue;
            }
            let mut action = match &event.kind {
                EventKind::Drink { l, .. } => json!({"kind":"drink", "at":at, "ml":ml(*l)}),
                EventKind::Eat { item, name, g, .. } => {
                    let dilution = self.run.rt.fuel.stock[*item].portion.dilution_l;
                    if dilution > 0. {
                        json!({"kind":"mix", "at":at, "name":name, "ml":ml(dilution)})
                    } else {
                        json!({"kind":"eat", "at":at, "name":name, "carbsG":g})
                    }
                }
                EventKind::LowReserves => json!({"kind":"reserves","at":at}),
                EventKind::Dehydrated => json!({"kind":"dehydrated","at":at}),
                EventKind::Cold => json!({"kind":"cold","at":at}),
                EventKind::SouffleEmptied => json!({"kind":"breath","at":at}),
                EventKind::Freeze => json!({"kind":"freeze","at":at}),
                EventKind::Digestion { g } => json!({"kind":"gut","at":at,"grams":g.round()}),
                EventKind::Layer { name, worn, .. } => equipment(at, name, *worn),
                EventKind::Gesture { gesture, .. } => {
                    // Switching between poles and ice axe can change both at once.
                    let old = gear;
                    gesture.apply(&mut gear);
                    for (name, before, on) in [
                        ("Crampons", old.crampons, gear.crampons),
                        ("Piolet", old.piolet, gear.piolet),
                        ("Bâtons", old.batons, gear.batons),
                    ] {
                        if before != on {
                            let mut change = equipment(at, name, on);
                            change["id"] = json!(format!("{index}:{name}"));
                            actions.push(change);
                        }
                    }
                    continue;
                }
                _ => continue,
            };
            action["id"] = json!(index);
            actions.push(action);
        }
        // The race worker handles the lamp and station food outside Sortie.
        for (index, &(at, on)) in self.lamp_changes.iter().enumerate() {
            let mut change = equipment(at, "Frontale", on);
            change["id"] = json!(format!("lamp:{index}"));
            actions.push(change);
        }
        if let Some(at) = self.banana_at {
            actions
                .push(json!({"id":"banana", "kind":"eat", "at":at, "name":"Banane", "carbsG":20}));
        }
        self.history.append_to(&mut actions);
        actions
    }
}
