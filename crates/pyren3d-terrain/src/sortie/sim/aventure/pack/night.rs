//! Adventure sleep. Ratings and penalties are gameplay tunings. The mean
//! covers active simulated seconds, never time spent on a suspended tab.
use super::{product, Pack, Slot, Sortie};
use crate::{
    catalogue::game::CampGear,
    physio::thermique::ThermalWeather,
    weather::{conditions_at, MeteoParams, Source},
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
struct Kit {
    shelter: String,
    duvet: Option<String>,
    pad: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
struct Observations {
    ticks: u32,
    quality_sum: u32,
    weather_missing: bool,
    min_temp_c: Option<i32>,
    peak_wind_kmh: u32,
    peak_rain_mm_h: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(crate) struct Night {
    kit: Kit,
    observed: Observations,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Summary {
    shelter: String,
    duvet: Option<String>,
    pad: Option<String>,
    pub(crate) quality_pct: u32,
    weather_missing: bool,
    min_temp_c: Option<i32>,
    peak_wind_kmh: u32,
    peak_rain_mm_h: u32,
}

impl Pack {
    fn bedding(&self) -> Option<Kit> {
        let shelter = self.pitched_shelter()?;
        let (duvet, pad) = self.best_bedding();
        Some(Kit {
            shelter: shelter.into(),
            duvet: duvet.map(String::from),
            pad: pad.map(String::from),
        })
    }

    pub(super) fn best_bedding(&self) -> (Option<&'static str>, Option<&'static str>) {
        let mut duvet = None;
        let mut pad = None;
        for (p, _) in self.carried().filter(|(_, h)| h.slot == Slot::Bag) {
            match p.camp {
                Some(CampGear::Duvet { confort_c }) => {
                    duvet = Some(duvet.map_or((*confort_c, p.id), |best| {
                        std::cmp::min(best, (*confort_c, p.id))
                    }));
                }
                Some(CampGear::Matelas { isolation_r }) => {
                    pad = Some(pad.map_or((*isolation_r, p.id), |best| {
                        std::cmp::max(best, (*isolation_r, p.id))
                    }));
                }
                _ => {}
            }
        }
        (duvet.map(|(_, id)| id), pad.map(|(_, id)| id))
    }

    pub(crate) fn night(&self) -> Option<Night> {
        Some(Night {
            kit: self.bedding()?,
            observed: Observations::default(),
        })
    }

    pub fn sleep_preview(&self, run: &Sortie) -> Value {
        let Some(mut night) = self.night() else {
            return Value::Null;
        };
        night.observe(run);
        json!(night.summary())
    }
}

impl Night {
    pub(crate) fn matches(&self, pack: &Pack) -> bool {
        pack.bedding().as_ref() == Some(&self.kit)
    }

    pub(crate) fn valid(&self, elapsed: f64) -> bool {
        let o = &self.observed;
        (f64::from(o.ticks) - elapsed).abs() <= 1.
            && o.quality_sum <= 95 * o.ticks
            && o.quality_sum >= 10 * o.ticks
    }

    pub(crate) fn observe(&mut self, run: &Sortie) -> (f64, Option<ThermalWeather>) {
        let pos = run
            .samples
            .last()
            .or(run.origin.as_ref())
            .expect("started adventure");
        let wx = run
            .setup
            .weather
            .values_at_position(run.scene_unix_s(), Some((pos.x, pos.y)))
            .filter(|(_, source)| !matches!(source, Source::Fallback))
            .map(|(values, source)| conditions_at(MeteoParams::v1(), &values, source, pos.h));
        let o = &mut self.observed;
        let (temp, wind, rain) = if let Some(c) = wx.as_ref() {
            let gust = c.gust_mps.max(c.wind_mps) * 3.6;
            let t = c.t_c.round() as i32;
            o.min_temp_c = Some(o.min_temp_c.map_or(t, |prev| prev.min(t)));
            o.peak_wind_kmh = o.peak_wind_kmh.max(gust.round() as u32);
            o.peak_rain_mm_h = o.peak_rain_mm_h.max(c.precip_mm_h.ceil() as u32);
            (c.t_c, gust, c.precip_mm_h)
        } else {
            o.weather_missing = true;
            (8., 0., 0.)
        };
        let (wind_limit, waterproof, open) = match product(&self.kit.shelter).and_then(|p| p.camp) {
            Some(CampGear::Tente {
                vent_kmh, pluie_mm, ..
            }) => (f64::from(*vent_kmh), *pluie_mm, false),
            Some(CampGear::Tarp { pluie_mm, .. }) => (35., *pluie_mm, true),
            _ => unreachable!("checked shelter"),
        };
        let comfort = match self
            .kit
            .duvet
            .as_deref()
            .and_then(product)
            .and_then(|p| p.camp)
        {
            Some(CampGear::Duvet { confort_c }) => f64::from(*confort_c),
            _ => 15.,
        };
        let r = match self
            .kit
            .pad
            .as_deref()
            .and_then(product)
            .and_then(|p| p.camp)
        {
            Some(CampGear::Matelas { isolation_r }) => f64::from(*isolation_r),
            _ => 0.,
        };
        // Open sides admit more wind and rain. The waterproof rating weights
        // exposure, it is not a conversion between mm of head and mm/h.
        let wind_ratio =
            (if open { 0.50 } else { 0.12 }) + 0.4 * (wind / wind_limit - 0.7).clamp(0., 1.);
        let rain_ratio = ((if open { 0.35 } else { 0.08 }) * 2000. / f64::from(waterproof)).min(1.);
        let exposure =
            (temp - wind * wind_ratio * 0.2 - (rain * rain_ratio).min(6.) - (5. - r).max(0.) * 0.9)
                .min(temp);
        let cold = ((comfort - exposure) / 25.).clamp(0., 1.);
        let penalty = 50. * cold
            + 0.25 * wind * wind_ratio
            + 3. * (rain * rain_ratio).min(5.)
            + 2. * (5. - r).max(0.)
            + if self.kit.duvet.is_none() { 12. } else { 0. }
            + (temp - 26.).max(0.) * 2.;
        let cap = if wx.is_some() { 95. } else { 70. };
        o.ticks += 1;
        o.quality_sum += (95. - penalty).round().clamp(10., cap) as u32;
        let sheltered = wx.as_ref().map(|c| {
            let mut w = ThermalWeather::of(c);
            w.wind_mps *= wind_ratio;
            w.precip_mm_h *= rain_ratio;
            w
        });
        (cold, sheltered)
    }

    pub(crate) fn summary(&self) -> Summary {
        let name = |id: &str| product(id).map(|p| p.name.clone());
        let o = &self.observed;
        Summary {
            shelter: name(&self.kit.shelter).unwrap_or_default(),
            duvet: self.kit.duvet.as_deref().and_then(name),
            pad: self.kit.pad.as_deref().and_then(name),
            quality_pct: (o.quality_sum + o.ticks / 2) / o.ticks.max(1),
            weather_missing: o.weather_missing,
            min_temp_c: o.min_temp_c,
            peak_wind_kmh: o.peak_wind_kmh,
            peak_rain_mm_h: o.peak_rain_mm_h,
        }
    }
}
