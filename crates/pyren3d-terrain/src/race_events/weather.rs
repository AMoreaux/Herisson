//! One shared weather series, independent choices at each bib.
use super::{Config, Engine, Kind, Point};
use serde::{Deserialize, Serialize};

impl Config {
    /// Shift the archived weather itself, including the terrain briefing.
    /// The storm draw uses the race seed only, never the bib or wall clock.
    pub fn shower_delay(self) -> i64 {
        (self.draw(Kind::Storm, 0) * 1801.) as i64
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Deserialize, Serialize)]
pub struct WeatherPolicy {
    pub rain: WeatherChoice,
    pub gust: WeatherChoice,
    /// Absent on pre-clearing races. Keep their event IDs and thermal rules.
    pub clearing: Option<WeatherChoice>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum WeatherChoice {
    Continue,
    Slow,
    Jacket,
    Remove,
    Rest,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(super) struct Decision {
    at: u32,
    choice: WeatherChoice,
    automatic: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeatherDetail {
    #[serde(flatten)]
    response: super::Response<WeatherChoice>,
    #[serde(skip_serializing_if = "Option::is_none")]
    peak_gust_kmh: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) decision: Option<Decision>,
}

impl Engine {
    pub fn weather(
        &mut self,
        now: Point,
        rain: bool,
        gust_kmh: f64,
        wearing_shell: bool,
        policy: WeatherPolicy,
    ) -> [Option<(usize, WeatherChoice)>; 3] {
        // A gust must fall below 26 km/h to re-arm the 30 km/h threshold.
        let windy = gust_kmh >= 30.
            || (gust_kmh >= 26.
                && self
                    .journal
                    .iter()
                    .any(|e| e.kind == Kind::Storm && e.end.is_none()));
        // Open once at the wet-to-dry transition. A new shower or taking
        // the shell off cancels the offer, even on the deadline tick.
        if policy.clearing.is_some() {
            let drying = !rain
                && wearing_shell
                && (self.active_id(Kind::Precipitation).is_some()
                    || self.active_id(Kind::Clearing).is_some_and(|id| {
                        self.journal[id - 1]
                            .weather
                            .as_ref()
                            .is_some_and(|d| d.decision.is_none())
                    }));
            self.observe(now, Kind::Clearing, drying, 0);
        }
        self.observe(now, Kind::Precipitation, rain, 0);
        self.observe(now, Kind::Storm, windy, 0);
        [
            (Kind::Precipitation, policy.rain),
            (Kind::Storm, policy.gust),
            (
                Kind::Clearing,
                policy.clearing.unwrap_or(WeatherChoice::Continue),
            ),
        ]
        .map(|(kind, fallback)| {
            let episode = self
                .journal
                .iter_mut()
                .rev()
                .find(|e| e.kind == kind && e.end.is_none())?;
            let detail = episode.weather.get_or_insert(WeatherDetail {
                response: super::Response::new(now, fallback, self.manual_decisions),
                peak_gust_kmh: None,
                decision: None,
            });
            if kind == Kind::Storm {
                let peak = detail.peak_gust_kmh.get_or_insert(0);
                *peak = (*peak).max(gust_kmh.round() as u32);
            }
            if detail.decision.is_some() {
                return None;
            }
            let fallback = detail.response.due(now.at)?;
            detail.decision = Some(Decision {
                at: now.at,
                choice: fallback,
                automatic: true,
            });
            if kind == Kind::Clearing {
                episode.end = Some(now);
            }
            Some((episode.id, fallback))
        })
    }

    pub fn answer_weather(
        &mut self,
        id: usize,
        at: u32,
        choice: WeatherChoice,
    ) -> Result<(), &'static str> {
        let event = self
            .journal
            .iter_mut()
            .find(|e| e.id == id && e.start.at <= at && e.end.is_none())
            .ok_or("Épisode météo expiré.")?;
        let detail = event
            .weather
            .as_mut()
            .filter(|d| d.decision.is_none() && d.response.due(at).is_none())
            .ok_or("Décision météo expirée ou déjà prise.")?;
        use WeatherChoice::*;
        if !matches!(
            (event.kind, choice),
            (Kind::Storm, Continue | Slow | Rest)
                | (Kind::Precipitation, Continue | Slow | Jacket)
                | (Kind::Clearing, Continue | Remove)
        ) {
            return Err("Choix indisponible pour cet épisode météo.");
        }
        detail.decision = Some(Decision {
            at,
            choice,
            automatic: false,
        });
        Ok(())
    }

    pub fn weather_cap(&self) -> Option<u8> {
        self.weather_limit().map(|(cap, _)| cap)
    }

    pub fn weather_limit(&self) -> Option<(u8, usize)> {
        self.journal
            .iter()
            .filter(|e| e.end.is_none())
            .filter_map(|e| {
                let choice = e.weather.as_ref()?.decision.as_ref()?.choice;
                (choice == WeatherChoice::Slow)
                    .then_some((if e.kind == Kind::Storm { 50 } else { 60 }, e.id))
            })
            .min()
    }
}
