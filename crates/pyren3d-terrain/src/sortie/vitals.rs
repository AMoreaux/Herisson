//! Private runner gauges shared by local outings and the race worker.
use super::sim::Sortie;
use crate::physio::session::ThermalCause;
use crate::physio::thermique::ThermalState;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::VecDeque;

// A minute of private readings, independent of how often the client polls.
// Levels are thousandths of the corresponding scale, not predictions.
#[derive(Deserialize, Serialize)]
struct ThermalLevels {
    heat: i16,
    cold: i16,
    cause: ThermalCause,
}

#[derive(Deserialize, Serialize)]
struct Levels {
    water: i16,
    carbs: i16,
    gut: i16,
    comfort: Option<ThermalState>,
    thermal: Option<ThermalLevels>,
    cardio: i16,
    legs: i16,
    arms: i16,
    mental: i16,
    reserve: i16,
}

impl Levels {
    fn read(s: &Sortie) -> Self {
        let rt = &s.rt;

        let limit = rt.engine.params.hydratation.seuil_deshydratation;
        let level = |x: f64| (1000. * x.clamp(0., 1.)).round() as i16;
        let fatigue = rt.visible_fatigue();
        Self {
            water: rt.hydration.as_ref().map_or(0, |h| {
                (1000. * h.balance_l() / (h.mass_kg.max(1.) * limit)).round() as i16
            }),
            // Shelter recovery happens after the movement sample. A fresh
            // outing can also start with less than the initial reserve.
            carbs: level(rt.state.glycogen_g / rt.engine.athlete.glycogen0_g.max(1.)),
            gut: level(rt.nutrition.gut_load),
            comfort: rt
                .thermal
                .as_ref()
                .filter(|t| t.active() && t.last.is_some())
                .map(|t| t.state()),
            thermal: rt.thermal_reading().map(|t| ThermalLevels {
                heat: level(t.heat),
                cold: level(t.cold),
                cause: t.cause,
            }),
            cardio: level(1. - fatigue.cardio),
            legs: level(1. - fatigue.legs),
            arms: level(1. - fatigue.arms),
            mental: level(1. - fatigue.mental),
            reserve: level(rt.state.souffle),
        }
    }
}

const TREND_SECONDS: usize = 60;

#[derive(Default, Deserialize, Serialize)]
pub struct Readings(VecDeque<Levels>);

impl Readings {
    /// Record once per simulated second, before the step, regardless of UI refresh rate.
    pub fn record(&mut self, s: &Sortie) {
        if self.0.len() == TREND_SECONDS {
            self.0.pop_front();
        }
        self.0.push_back(Levels::read(s));
    }

    pub fn snapshot(&self, s: &Sortie) -> Value {
        let h = s.rt.hydration.as_ref();
        let mut snapshot = json!({
            "current": Levels::read(s),
            "previous": self.0.front().filter(|_| self.0.len() == TREND_SECONDS),
            "thermalHistory": s.physio.thermal_history,
            "thermalSectors": s.trace.thermal_sectors,
            "balanceMl": h.map(|h| (h.balance_l() * 1000.).round() as i32),
            "absorbingMl": h.map(|h| (h.gastric_l * 1000.).round() as u32),
            "digestingG": s.rt.fuel.pending_g().round() as u32,
            "digestion": s.rt.nutrition.gut_state,
            "dilution": (s.rt.nutrition.dilution_risk * 100.).round(),
            "drift": (s.physio.drift_end * 1000.).round() / 10.,
        });
        let hunger = s.rt.hunger();
        if hunger > 0. {
            let strain = &s.rt.resilience;
            snapshot["hunger"] = json!({
                "level": hunger,
                "walking": strain.walking,
                "rest": strain.recovery_s.ceil() as u32,
                "critical": strain.pressure >= 0.75,
            });
        }
        if s.rt.state.dietary.available_g > 0. {
            snapshot["availableG"] = json!(s.rt.state.dietary.available_g.round() as u32);
        }
        let loads = |values: [f64; 3]| {
            let [acute, deep, damage] = values.map(|x| (x * 1000.).round() as u16);
            json!({"acute":acute,"deep":deep,"damage":damage})
        };
        if !s.rt.legacy_legs {
            snapshot["legLoads"] = loads(s.rt.leg_loads());
        }
        if !s.rt.legacy_arms {
            snapshot["armLoads"] = loads(s.rt.arm_loads());
        }
        snapshot
    }
}
