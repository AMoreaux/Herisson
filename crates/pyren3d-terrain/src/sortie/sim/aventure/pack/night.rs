//! Adventure sleep. Ratings and penalties are gameplay tunings. The mean
//! covers every simulated second, including sleep resumed after an absence.
use super::site::{direction, Exposure, Pitch};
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pitch: Option<Pitch>,
    duvet: Option<String>,
    pad: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
struct Observations {
    ticks: u32,
    quality_sum: u32,
    #[serde(default)]
    reference_sum: u32,
    #[serde(default)]
    exposure: Option<Exposure>,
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
struct SiteReport {
    direction: String,
    slope: u8,
    ground: String,
    wind: Option<String>,
    delta_points: i32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Summary {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    site: Option<SiteReport>,
    pub(crate) shelter: String,
    duvet: Option<String>,
    pad: Option<String>,
    pub(crate) quality_pct: u32,
    weather_missing: bool,
    min_temp_c: Option<i32>,
    peak_wind_kmh: u32,
    peak_rain_mm_h: u32,
}

impl Pack {
    fn bedding(&self, shelter: &str, pitch: Option<Pitch>) -> Kit {
        let (duvet, pad) = self.best_bedding();
        Kit {
            shelter: shelter.into(),
            pitch,
            duvet: duvet.map(String::from),
            pad: pad.map(String::from),
        }
    }

    // Look up bedding only once per shelter. Each choice gets a fresh
    // one-second observation without creating a history entry.
    pub(super) fn site_estimator<'a>(
        &self,
        run: &'a Sortie,
        shelter: &str,
    ) -> impl FnMut(Pitch) -> Value + 'a {
        let mut night = Night {
            kit: self.bedding(shelter, None),
            observed: Observations::default(),
        };
        move |pitch| {
            night.kit.pitch = Some(pitch);
            night.observed = Observations::default();
            night.observe(run);
            let o = &night.observed;
            json!({
                "slope":pitch.terrain.slope,
                "ground":pitch.terrain.label(),
                "wind":o.exposure.map(Exposure::label),
                "qualityPct":o.quality_sum,
                "weatherMissing":o.weather_missing,
            })
        }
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
            kit: self.bedding(self.pitched_shelter()?, self.pitch()),
            observed: Observations::default(),
        })
    }

    pub(super) fn forecast_night(
        &self,
        id: &str,
        pitch: Option<Pitch>,
        wx: Option<crate::weather::Conditions>,
    ) -> Night {
        let mut night = Night {
            kit: self.bedding(id, pitch),
            observed: Observations::default(),
        };
        night.observe_weather(wx);
        night
    }

    // Reference projections without a terrain survey (native benchmark fixtures).
    pub(in crate::sortie::sim::aventure) fn projected_night(
        &self,
        wx: Option<crate::weather::Conditions>,
    ) -> Option<(Night, u32)> {
        self.carried()
            .filter_map(|(p, _)| {
                let setup_s = self.setup_seconds(p.id)?;
                Some((self.forecast_night(p.id, None, wx), setup_s))
            })
            .max_by_key(|(night, _)| night.observed.quality_sum)
    }

    pub fn sleep_preview(&self, run: &Sortie) -> Value {
        let Some(mut night) = self.night() else {
            return Value::Null;
        };
        night.observe(run);
        json!(night.summary())
    }
}

impl Pitch {
    // Game tuning. Orientation acts on wind admitted by the shelter, never
    // on the recorded gust. Slope affects comfort even in calm conditions.
    fn sleep_effect(
        self,
        wx: Option<&crate::weather::Conditions>,
        o: &mut Observations,
    ) -> (f64, f64) {
        let slope_cost = f64::from(self.terrain.slope.saturating_sub(5)) * 0.8;
        let Some(c) = wx.filter(|c| c.wind_mps * 3.6 >= 5.) else {
            return (1., slope_cost);
        };
        let current = Exposure::at(self.site, c.wind_dir_deg);
        o.exposure = Some(match o.exposure {
            Some(prev) if prev != current => Exposure::Variable,
            _ => current,
        });
        let orientation = match current {
            Exposure::Head => 1.25,
            Exposure::Lee => 0.75,
            _ => 1.,
        };
        let cover = if self.terrain.forest { 0.8 } else { 1. };
        (orientation * cover, slope_cost)
    }
}

pub(super) fn camp_weather(run: &Sortie) -> Option<crate::weather::Conditions> {
    let pos = run
        .samples
        .last()
        .or(run.origin.as_ref())
        .expect("started adventure");
    run.setup
        .weather
        .values_at_position(run.scene_unix_s(), Some((pos.x, pos.y)))
        .filter(|(_, source)| !matches!(source, Source::Fallback))
        .map(|(values, source)| conditions_at(MeteoParams::v1(), &values, source, pos.h))
}

impl Night {
    pub(crate) fn matches(&self, pack: &Pack) -> bool {
        pack.pitched_shelter()
            .is_some_and(|id| pack.bedding(id, pack.pitch()) == self.kit)
    }

    pub(crate) fn valid(&self, elapsed: f64) -> bool {
        let o = &self.observed;
        (f64::from(o.ticks) - elapsed).abs() <= 1.
            && (10 * o.ticks..=95 * o.ticks).contains(&o.quality_sum)
            && (self.kit.pitch.is_none()
                || (10 * o.ticks..=95 * o.ticks).contains(&o.reference_sum))
    }

    pub(crate) fn observe(&mut self, run: &Sortie) -> (f64, Option<ThermalWeather>, u32) {
        let before = self.observed.quality_sum;
        let (cold, weather) = self.observe_weather(camp_weather(run));
        (cold, weather, self.observed.quality_sum - before)
    }

    pub(in crate::sortie::sim::aventure) fn observe_weather(
        &mut self,
        wx: Option<crate::weather::Conditions>,
    ) -> (f64, Option<ThermalWeather>) {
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
        // Compare with level, open ground in a crosswind. Only the adjusted
        // weather reaches physiology, and only the final mean reduces fatigue.
        let quality = |ratio: f64, slope_cost: f64| {
            let air = temp - wind * ratio * 0.2 - (rain * rain_ratio).min(6.);
            // Between 8 and 16 C under cover, ease the insulation cost of
            // a carried pad. Sleeping directly on the ground still costs
            // comfort. Missing weather uses the cold end of the range.
            let mild = ((air - 8.) / 8.).clamp(0., 1.);
            let target_r = if self.kit.pad.is_some() {
                5. - 2.5 * mild
            } else {
                5.
            };
            let gap = (target_r - r).max(0.);
            let exposure = air - gap * 0.9;
            let cold = ((comfort - exposure) / 25.).clamp(0., 1.);
            let penalty = 50. * cold
                + 0.25 * wind * ratio
                + 3. * (rain * rain_ratio).min(5.)
                + 2. * gap
                + if self.kit.duvet.is_none() { 12. } else { 0. }
                + (temp - 26.).max(0.) * 2.;
            let cap = if wx.is_some() { 95. } else { 70. };
            let score = ((95. - penalty).min(cap) - slope_cost).round().max(10.) as u32;
            (cold, score)
        };
        let (ratio, slope_cost) = if let Some(pitch) = self.kit.pitch {
            let (factor, cost) = pitch.sleep_effect(wx.as_ref(), o);
            ((wind_ratio * factor).min(1.), cost)
        } else {
            (wind_ratio, 0.)
        };
        let (cold, score) = quality(ratio, slope_cost);
        o.ticks += 1;
        o.quality_sum += score;
        o.reference_sum += quality(wind_ratio, 0.).1;
        let sheltered = wx.as_ref().map(|c| {
            let mut w = ThermalWeather::of(c);
            w.wind_mps *= ratio;
            w.precip_mm_h *= rain_ratio;
            w
        });
        (cold, sheltered)
    }

    pub(crate) fn summary(&self) -> Summary {
        let name = |id: &str| product(id).map(|p| p.name.clone());
        let o = &self.observed;
        let mean = |sum: u32| (sum + o.ticks / 2) / o.ticks.max(1);
        let quality_pct = mean(o.quality_sum);
        Summary {
            site: self.kit.pitch.map(|pitch| SiteReport {
                direction: direction(pitch.site).unwrap_or_default().into(),
                slope: pitch.terrain.slope,
                ground: pitch.terrain.label().into(),
                wind: o.exposure.map(|e| e.label().into()),
                delta_points: quality_pct as i32 - mean(o.reference_sum) as i32,
            }),
            shelter: name(&self.kit.shelter).unwrap_or_default(),
            duvet: self.kit.duvet.as_deref().and_then(name),
            pad: self.kit.pad.as_deref().and_then(name),
            quality_pct,
            weather_missing: o.weather_missing,
            min_temp_c: o.min_temp_c,
            peak_wind_kmh: o.peak_wind_kmh,
            peak_rain_mm_h: o.peak_rain_mm_h,
        }
    }
}
