//! Per-second measurements are aggregated before thinning for local storage.
use super::{
    bilan::decimate,
    sim::{Sample, Sortie},
};
use crate::physio::session::Realiste;
use serde::{Deserialize, Serialize};

/// Each second is charged once, even if several actions overlap.
pub const CAUSES: [&str; 6] = [
    "Matériel",
    "Vêtements",
    "Eau",
    "Refuge",
    "Passage bloqué",
    "Autres arrêts ou progression lente",
];

#[derive(Clone, Debug, Default)]
pub struct Trace {
    pub initial: Option<u8>,
    pub forecast_s: Option<u32>,
    pub forecast_energy: Option<f64>,
    pub stops: [u32; 6],
    rows: Vec<[u8; 9]>,
    endurance: Vec<[u8; 3]>,
    moving: u32,
    requested: u32,
    actual: f64,
}

impl Trace {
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

    pub(super) fn record(&mut self, rt: &Realiste, hr: f64, moving: bool) {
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
        let q = rt.fatigue;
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
