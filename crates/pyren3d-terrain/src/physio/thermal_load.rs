//! Runtime strain. Each source builds independently, including while stopped.
//! Coefficients are gameplay assumptions, separate from the direct HR cap.
use super::{aptitudes::Aptitudes, session::Realiste};

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ThermalReading {
    pub heat: f64,
    pub cold: f64,
    pub cause: &'static str,
}

impl Default for ThermalReading {
    fn default() -> Self {
        Self {
            heat: 0.,
            cold: 0.,
            cause: "neutral",
        }
    }
}

#[derive(Clone, Copy, Debug, Default)]
pub(super) struct ThermalLoads {
    ambient: f64,
    layers: f64,
    reading: ThermalReading,
}

impl Realiste {
    pub fn thermal_reading(&self) -> Option<ThermalReading> {
        if self.legacy_thermal() {
            return None;
        }
        (self.mods.apparent_c.is_some() || self.thermal.as_ref().is_some_and(|t| t.active()))
            .then_some(self.thermal_loads.reading)
    }

    pub(super) fn legacy_thermal(&self) -> bool {
        self.thermal.as_ref().is_some_and(|t| t.legacy_thermal)
    }

    pub(super) fn heat_load(&self) -> f64 {
        if self.legacy_thermal() {
            self.fatigue.thermal
        } else {
            self.thermal_loads.reading.heat
        }
    }

    /// Keep a small warm shoulder before the cardiac threshold, and a
    /// gradually saturating tail beyond it even when HR is already capped.
    pub(super) fn exposure(&self, intensity: f64, skills: Aptitudes) -> Exposure {
        let t = self.thermal.as_ref();
        let p = self.engine.params;
        let temp = self.mods.apparent_c.or_else(|| t?.weather.map(|w| w.t_c));
        if let Some(t) = t.filter(|t| t.legacy_thermal) {
            // Frozen replay path. Previous races coupled the time constant
            // of the entire load to the presence of a cardiac heat bonus.
            let heat =
                super::model::thermal_hr_bpm(p, temp, false) / p.fc_chaleur.plafond_bpm.max(1.);
            let cold = t.state() == super::thermique::ThermalState::Froid;
            let clothing = if cold {
                t.last.map_or(0.65, |b| {
                    let gap = (b.ireq_min_clo - b.effective_clo) / b.ireq_min_clo.max(0.5);
                    0.20 + 0.75 * gap.clamp(0., 1.)
                })
            } else {
                (0.55 + 0.45 * intensity) * t.overheat()
            };
            let sensitivity = if cold {
                1.
            } else {
                1. - 0.30 * Aptitudes::bias(skills.heat)
            };
            let stress = clothing.max(heat * (0.50 + 0.50 * intensity)) * sensitivity;
            return Exposure {
                ambient: stress.max(t.wet_strain()),
                layers: 0.,
                cold: if cold { clothing } else { 0. },
                wet: false,
                legacy_onset: Some(if heat > 0. && !cold { 2100. } else { 900. }),
            };
        }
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
            cold: dry.max(wet),
            wet: wet > dry,
            legacy_onset: None,
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub(super) struct Exposure {
    ambient: f64,
    layers: f64,
    pub cold: f64,
    wet: bool,
    pub legacy_onset: Option<f64>,
}

impl Exposure {
    pub fn stress(self) -> f64 {
        self.ambient.max(self.layers).max(self.cold)
    }

    fn cause(self) -> &'static str {
        if self.cold > self.ambient.max(self.layers) {
            if self.wet {
                "wet"
            } else {
                "insulation"
            }
        } else if self.layers > self.ambient {
            "layers"
        } else {
            "ambient"
        }
    }
}

impl ThermalLoads {
    pub fn advance(&mut self, e: Exposure, dt: f64, recovery: f64) -> f64 {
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
            "recovery"
        } else {
            "neutral"
        };
        strain
    }
}
