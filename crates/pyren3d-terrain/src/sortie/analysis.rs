//! Per-second measurements are aggregated before thinning for local storage.
use super::{
    bilan::decimate,
    sim::{Sample, Sortie},
};
use crate::physio::session::Realiste;
use crate::race_events::{history::Impact, Headlamp};
use serde::{Deserialize, Serialize};

/// Each second is charged once, even if several actions overlap.
pub const CAUSES: [&str; 6] = [
    "Matériel",
    "Vêtements",
    "Eau",
    "Refuge",
    "Passage bloqué",
    "Autres arrêts",
];

/// First passage in elapsed seconds at the end of a planned sector.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
struct Split {
    m: u32,
    at: u32,
}

/// Private peaks in thousandths. Never include them in the shared splits.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct ThermalSector {
    m: u32,
    heat: u16,
    cold: u16,
}

/// Only aggregate finish measurements travel with the plan. No samples, seed or profile.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunMetrics {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    splits: Vec<Split>,
    pub seconds: u32,
    stopped_s: u32,
    unlit_s: Option<u32>,
    capped_s: Option<u32>,
    charge_pct: Option<u32>,
    spares: Option<u8>,
    energy_pct: u32,
    drunk_ml: Option<u32>,
    carbs_g: u32,
    portions: u32,
    gels: Option<u32>,
}

impl Sortie {
    pub fn metrics(&self, impact: Option<&Impact>, battery: Option<&Headlamp>) -> RunMetrics {
        let rt = &self.rt;
        // Only catalogue entries with a known form can be counted as gels.
        let gels = rt
            .fuel
            .stock
            .iter()
            .filter(|item| item.portion.form == crate::physio::nutrition::Form::Gel)
            .map(|item| item.packed.saturating_sub(item.left))
            .reduce(|total, count| total + count);
        RunMetrics {
            splits: if self.arrived
                && !self.partial
                && self.trace.splits.len() == self.trace.sector_ends.len()
            {
                self.trace.splits.clone()
            } else {
                Vec::new()
            },
            gels,
            seconds: self.clock_s,
            stopped_s: self.trace.stopped_s(),
            unlit_s: impact.map(|i| i.unlit_s),
            capped_s: impact.map(|i| i.capped_s),
            charge_pct: battery.map(Headlamp::charge_percent),
            spares: battery.map(Headlamp::spares),
            energy_pct: (100. * self.samples.last().map_or(1., |p| p.glycogen_frac)).round() as u32,
            drunk_ml: rt
                .hydration
                .as_ref()
                .map(|h| (h.drunk_l * 1000.).round() as u32),
            carbs_g: rt.fuel.eaten_g.round() as u32,
            portions: rt.fuel.portions,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PlanComparison {
    planned: RunMetrics,
    actual: RunMetrics,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Trace {
    pub planned: Option<RunMetrics>,
    pub initial: Option<u8>,
    pub forecast_s: Option<u32>,
    pub forecast_energy: Option<f64>,
    pub stops: [u32; 6],
    rows: Vec<[u8; 9]>,
    endurance: Vec<[u8; 3]>,
    sector_ends: Vec<u32>,
    splits: Vec<Split>,
    current_peak: Option<ThermalSector>,
    pub(super) thermal_sectors: Vec<ThermalSector>,
    moving: u32,
    requested: u32,
    actual: f64,
}

impl Trace {
    /// Same percentages and column order as a saved solo analysis.
    pub fn latest_curves(&self) -> Option<([u8; 9], [u8; 3])> {
        Some((*self.rows.last()?, *self.endurance.last()?))
    }

    /// The competition worker keeps its own 15 s series. Keep the latest
    /// curves for the finish, without changing counters or sector splits.
    pub fn retain_latest_curves(&mut self) {
        self.rows.drain(..self.rows.len().saturating_sub(1));
        self.endurance
            .drain(..self.endurance.len().saturating_sub(1));
    }

    pub fn set_sector_ends(&mut self, ends: Vec<u32>) {
        self.sector_ends = ends;
        self.splits.clear();
        self.thermal_sectors.clear();
        self.current_peak = None;
    }

    pub(super) fn solo_sectors(&mut self, distance: f64) {
        let finish = distance.round() as u32;
        // Whole kilometres, with a larger stride on long routes. At most 30 sectors.
        let stride = finish.div_ceil(30_000).max(1) as usize * 1000;
        self.set_sector_ends(
            (stride as u32..finish)
                .step_by(stride)
                .chain([finish])
                .collect(),
        );
    }

    pub(super) fn passage(&mut self, from: f64, to: f64, at: u32, arrived: bool) {
        while let Some(&m) = self.sector_ends.get(self.splits.len()) {
            // The finish label is rounded to a metre. Wait for the engine's exact arrival.
            let last = self.splits.len() + 1 == self.sector_ends.len();
            if !arrived && (last || to < f64::from(m)) {
                break;
            }
            if !last && from >= f64::from(m) {
                // A manual detour rejoined beyond an unseen marker.
                self.set_sector_ends(Vec::new());
                break;
            }
            self.splits.push(Split { m, at });
            if let Some(peak) = self.current_peak.take() {
                self.thermal_sectors.push(peak);
            }
        }
    }

    pub(super) fn stop(&mut self, rt: &Realiste, blocked: bool) {
        let cause = if rt.gesturing() {
            0
        } else if rt.changing_layer() {
            1
        } else if rt.at_refuge() {
            3
        } else if rt.refilling() {
            2
        } else if blocked {
            4
        } else {
            5
        };
        self.stops[cause] += 1;
    }

    pub(super) fn stopped_s(&self) -> u32 {
        self.stops.iter().sum()
    }

    pub(super) fn record(&mut self, rt: &Realiste, hr: f64, moving: bool) {
        if let (Some(&m), Some(t)) = (
            self.sector_ends.get(self.splits.len()),
            rt.thermal_reading(),
        ) {
            let peak = self.current_peak.get_or_insert(ThermalSector {
                m,
                ..Default::default()
            });
            peak.heat = peak.heat.max((t.heat * 1000.).round() as u16);
            peak.cold = peak.cold.max((t.cold * 1000.).round() as u16);
        }
        let Some(request) = rt.control.intensity else {
            return;
        };
        let a = &rt.engine.athlete;
        let effort = ((hr - a.hr_rest) / (a.hr_max - a.hr_rest).max(1.)).clamp(0., 1.);
        if moving {
            self.moving += 1;
            self.requested += u32::from(request);
            self.actual += 100. * effort;
        }
        let q = rt.visible_fatigue();
        let pct = |x: f64| (100. * x.clamp(0., 1.)).round() as u8;
        let e = rt.endurance;
        self.endurance
            .push([pct(e.central), pct(e.peripheral), pct(e.metabolic)]);
        self.rows.push([
            request,
            pct(effort),
            pct(rt.state.souffle),
            pct(q.cardio),
            pct(q.legs),
            pct(q.arms),
            pct(q.mental),
            pct(q.gut),
            pct(q.thermal),
        ]);
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Analysis {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub thermal_sectors: Vec<ThermalSector>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub comparison: Option<PlanComparison>,
    pub initial: Option<u8>,
    pub forecast_s: Option<u32>,
    pub forecast_energy: Option<f64>,
    pub completed: bool,
    pub mean: Option<[f64; 2]>,
    pub plan_g_h: Option<f64>,
    pub absorbed_g: f64,
    pub used_g: f64,
    #[serde(default)]
    pub dietary_used_g: Option<f64>,
    pub stops: [u32; 6],
    pub blocked: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub withdrawal: Option<String>,
    #[serde(default)]
    pub forced_walk_s: u32,
    #[serde(default)]
    pub forced_rest_s: u32,
    /// Same indices as StoredBilan.series. Request, HR reserve, intense
    /// reserve, then the six fatigue levels, in percent.
    pub curves: Vec<[u8; 9]>,
    /// Separate to preserve the nine-column format of existing saves.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub endurance: Vec<[u8; 3]>,
    pub climbs: Vec<Climb>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Climb {
    pub start_m: f64,
    pub end_m: f64,
    pub gain_m: f64,
    pub moving_s: u32,
}

// Detect sustained net rises of 30 m. A 10 m descent separates two climbs.
// Measure to the peak, excluding any following flat or downhill seconds.
fn climbs(origin: Sample, samples: &[Sample]) -> Vec<Climb> {
    let mut out = Vec::new();
    let mut base = (origin, 0u32);
    let mut peak = base;
    let mut moving = 0;
    let mut finish = |lo: (Sample, u32), hi: (Sample, u32)| {
        let gain = hi.0.h - lo.0.h;
        if gain >= 30. && hi.1 > lo.1 {
            out.push(Climb {
                start_m: lo.0.d,
                end_m: hi.0.d,
                gain_m: gain,
                moving_s: hi.1 - lo.1,
            });
        }
    };
    for &s in samples {
        moving += u32::from(s.moving);
        if s.h > peak.0.h {
            peak = (s, moving);
        } else if s.h <= base.0.h || peak.0.h - s.h >= 10. {
            finish(base, peak);
            base = (s, moving);
            peak = base;
        }
    }
    finish(base, peak);
    out
}

pub(super) fn summarize(s: &Sortie, max: usize) -> Analysis {
    let t = &s.trace;
    let n = f64::from(t.moving);
    let completed = s.arrived && !s.partial && s.partial_reason().is_none();
    Analysis {
        thermal_sectors: t.thermal_sectors.clone(),
        comparison: t
            .planned
            .as_ref()
            .filter(|_| completed)
            .map(|planned| PlanComparison {
                planned: planned.clone(),
                actual: s.solo_metrics(),
            }),
        initial: t.initial,
        forecast_s: t.forecast_s,
        forecast_energy: t.forecast_energy,
        completed,
        mean: (n > 0.).then(|| [f64::from(t.requested) / n, t.actual / n]),
        plan_g_h: s.setup.plan_g_h,
        absorbed_g: s.rt.fuel.absorbed_g,
        used_g: (s.rt.engine.athlete.glycogen0_g - s.rt.state.glycogen_g).max(0.)
            + s.rt.state.dietary.oxidized_g,
        dietary_used_g: Some(s.rt.state.dietary.oxidized_g),
        stops: t.stops,
        withdrawal: s
            .rt
            .resilience
            .retired
            .filter(|_| !completed)
            .map(|cause| cause.label().to_string()),
        forced_walk_s: s.rt.resilience.walk_s.round() as u32,
        forced_rest_s: s.rt.resilience.rest_s.round() as u32,
        blocked: s
            .gear_stop
            .or(s.gear_block)
            .filter(|_| !completed)
            .map(|b| b.detail(s.rt.gear.as_ref())),
        curves: if t.rows.len() == s.samples.len() {
            decimate(&t.rows, max)
        } else {
            Vec::new()
        },
        endurance: if t.endurance.len() == s.samples.len()
            && t.endurance.iter().any(|r| *r != [0; 3])
        {
            decimate(&t.endurance, max)
        } else {
            Vec::new()
        },
        climbs: s.origin.map(|o| climbs(o, &s.samples)).unwrap_or_default(),
    }
}
