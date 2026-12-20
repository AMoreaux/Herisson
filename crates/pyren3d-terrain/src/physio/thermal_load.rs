//! Runtime strain. Each source builds independently, including while stopped.
//! Coefficients are gameplay assumptions, separate from the direct HR cap.
use super::{aptitudes::Aptitudes, session::Realiste};

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ThermalCause {
    Neutral,
    Ambient,
    Layers,
    Insulation,
    Wet,
    Recovery,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct ThermalReading {
    pub heat: f64,
    pub cold: f64,
    pub cause: ThermalCause,
}

impl Default for ThermalReading {
    fn default() -> Self {
        Self {
            heat: 0.,
            cold: 0.,
            cause: ThermalCause::Neutral,
        }
    }
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize)]
pub(crate) struct ThermalLoads {
    ambient: f64,
    layers: f64,
    pub(crate) reading: ThermalReading,
    // Derived from the current outing, never trusted from a save.
    #[serde(skip)]
    pub(crate) sheltered: bool,
    // Optional outdoor shelter for this step only. Indoor rest remains dry
    // of cold strain, and a normal outing keeps using ambient conditions.
    #[serde(skip)]
    pub(crate) shelter_cold: f64,
    #[serde(skip)]
    pub(crate) shelter_weather: Option<super::thermique::ThermalWeather>,
    #[serde(skip)]
    pub(crate) extra_cost: f64,
}

impl Realiste {
    pub fn thermal_reading(&self) -> Option<ThermalReading> {
        (self.mods.apparent_c.is_some() || self.thermal.as_ref().is_some_and(|t| t.active()))
            .then_some(self.thermal_loads.reading)
    }

    pub(super) fn heat_load(&self) -> f64 {
        self.thermal_loads.reading.heat
    }

    /// Keep a small warm shoulder before the cardiac threshold, and a
    /// gradually saturating tail beyond it even when HR is already capped.
    pub(super) fn exposure(&self, intensity: f64, skills: Aptitudes) -> Exposure {
        let t = self.thermal.as_ref();
        let p = self.engine.params;
        let temp = self.mods.apparent_c.or_else(|| t?.weather.map(|w| w.t_c));
        let ambient = temp.map_or(0., |c| {
            let delta = c - p.fc_chaleur.seuil_ressenti_c;
            // Keep the response modest during hours of moderate heat.
            // Reserve part of the range for conditions beyond 33 °C.
            let warm = 0.02 * ((delta + 10.) / 10.).clamp(0., 1.).powi(2);
            let hot = delta.clamp(0., 12.) * 0.063;
            let extreme = 0.38 * (1. - (-(delta - 12.).max(0.) / 7.).exp());
            warm + hot + extreme
        });
        let sensitivity = 1. - 0.30 * Aptitudes::bias(skills.heat);
        let layers = t.map_or(0., |t| t.overheat());
        let dry = t.map_or(0., |t| t.insulation_strain(&p.vetements));
        let wet = t.map_or(0., |t| t.wet_strain());
        Exposure {
            ambient: ((0.50 + 0.50 * intensity) * sensitivity * ambient).min(1.),
            layers: ((0.55 + 0.45 * intensity) * sensitivity * layers).min(1.),
            cold: if self.thermal_loads.sheltered {
                self.thermal_loads.shelter_cold
            } else {
                dry.max(wet)
            },
            wet: wet > dry,
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub(super) struct Exposure {
    ambient: f64,
    layers: f64,
    pub cold: f64,
    wet: bool,
}

impl Exposure {
    pub fn stress(self) -> f64 {
        self.ambient.max(self.layers).max(self.cold)
    }

    fn cause(self) -> ThermalCause {
        if self.cold > self.ambient.max(self.layers) {
            if self.wet {
                ThermalCause::Wet
            } else {
                ThermalCause::Insulation
            }
        } else if self.layers > self.ambient {
            ThermalCause::Layers
        } else {
            ThermalCause::Ambient
        }
    }
}

impl ThermalLoads {
    pub(super) fn advance(&mut self, e: Exposure, dt: f64, recovery: f64) -> f64 {
        let update = |load: &mut f64, target: f64, onset: f64| {
            let tau = if target > *load {
                onset
            } else {
                540. / recovery
            };
            *load += (target - *load) * -(-dt.max(0.) / tau).exp_m1();
        };
        update(&mut self.ambient, e.ambient, 2100.);
        update(&mut self.layers, e.layers, 900.);
        let r = &mut self.reading;
        update(&mut r.cold, e.cold, 900.);
        // Count only part of the weaker source, scaled by the remaining
        // headroom. Even a heavy jacket should respond to warmer air.
        let peak = self.ambient.max(self.layers);
        r.heat = peak + (1. - peak) * 0.20 * self.ambient.min(self.layers);
        let strain = r.heat.max(r.cold);
        // The HUD rounds to thousandths. Count the smallest visible load.
        const VISIBLE: f64 = 0.0005;
        r.cause = if e.stress() >= VISIBLE {
            e.cause()
        } else if strain >= VISIBLE {
            ThermalCause::Recovery
        } else {
            ThermalCause::Neutral
        };
        strain
    }
}
