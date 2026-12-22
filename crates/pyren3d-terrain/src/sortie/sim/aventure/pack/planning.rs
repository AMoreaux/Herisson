//! A forecast never authorises a pitch. The actual command checks the current
//! position and inventory again. Only the advice is persisted in the book.
use super::{night::Night, site::direction, CampGround, Pack};
use crate::{aventure_atlas::distance, physio::params::Params, weather::Conditions};
use serde::{Deserialize, Serialize};
use std::cmp::Reverse;

type Point = [f64; 2];

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum CampPlan {
    NoShelter,
    Unknown,
    Blocked,
    Site {
        shelter: String,
        direction: String,
        slope: u8,
        offset: u8,
        bearing: String,
    },
}

pub struct CampSurvey {
    pub plan: CampPlan,
    pub point: Point,
    pub altitude: f64,
    pub(in crate::sortie::sim::aventure) weather: Option<Conditions>,
    pub(in crate::sortie::sim::aventure) night: Option<(Night, u32)>,
}

impl CampSurvey {
    pub fn unknown(origin: Point) -> Self {
        Self {
            plan: CampPlan::Unknown,
            point: origin,
            altitude: 0.,
            weather: None,
            night: None,
        }
    }
}

// Only suggest short direct walks over dry ground. The viewer also checks
// building walls. This is a local search, not a second GPS graph.
fn reachable(from: Point, land: &CampGround<'_>) -> Option<bool> {
    let steps = distance(from, land.origin).ceil() as u32;
    let mut previous = (land.height)(from)?;
    for i in 1..=steps {
        let t = f64::from(i) / f64::from(steps);
        let point = std::array::from_fn(|j| from[j] + t * (land.origin[j] - from[j]));
        let flags = land.areas.flags_at(point[0], point[1]);
        let z = (land.height)(point)?;
        if flags.water || flags.glacier || (z - previous).abs() > 0.4 {
            return Some(false);
        }
        previous = z;
    }
    Some(true)
}

impl Pack {
    /// Try the target first, then the eight compass bearings on each ring.
    /// Rank legal pitches at a stop by recovery, then slope and sector.
    pub fn survey_camp<'a>(
        &self,
        origin: Point,
        mut ground: impl FnMut(Point) -> Option<CampGround<'a>>,
        clear_path: impl Fn(Point) -> bool,
        weather: impl Fn(f64) -> Option<Conditions>,
    ) -> CampSurvey {
        let shelters: Vec<_> = self
            .carried()
            .filter_map(|(p, _)| Some((p, self.setup_seconds(p.id)?)))
            .collect();
        let mut result = CampSurvey::unknown(origin);
        if shelters.is_empty() {
            result.plan = CampPlan::NoShelter;
            return result;
        }
        result.plan = CampPlan::Blocked;
        for offset in [0_u8, 12, 24, 48, 72] {
            for bearing in 0..if offset == 0 { 1_u8 } else { 8 } {
                let (s, c) = (f64::from(bearing) * 45.).to_radians().sin_cos();
                let point = [
                    origin[0] + f64::from(offset) * s,
                    origin[1] + f64::from(offset) * c,
                ];
                if offset > 0 && !clear_path(point) {
                    continue;
                }
                let Some(land) = ground(point) else {
                    return CampSurvey::unknown(origin);
                };
                // A walker arriving through a hut can still be in its service perimeter.
                if land.atlas.sites.iter().any(|a| {
                    a.hut.is_some() && distance(a.xy, point) <= Params::v1().refuges.hysteresis_m
                }) {
                    continue;
                }
                match reachable(origin, &land) {
                    None => return CampSurvey::unknown(origin),
                    Some(false) => continue,
                    Some(true) => {}
                }
                let Some(z) = (land.height)(point) else {
                    return CampSurvey::unknown(origin);
                };
                let wx = weather(z);
                let mut best = None;
                for &(shelter, setup) in &shelters {
                    for site in 0..8 {
                        let pitch = match land.inspect(shelter.id, site) {
                            Ok(pitch) => pitch,
                            Err(super::site::UNKNOWN) => return CampSurvey::unknown(origin),
                            Err(_) => continue,
                        };
                        let night = self.forecast_night(shelter.id, Some(pitch), wx);
                        let rank = (
                            night.summary().quality_pct,
                            Reverse(pitch.terrain.slope),
                            Reverse(site),
                        );
                        if best.is_none_or(|old| rank > old) {
                            best = Some(rank);
                            result.point = point;
                            result.altitude = z;
                            result.weather = wx;
                            result.night = Some((night, setup));
                            result.plan = CampPlan::Site {
                                shelter: shelter.name.clone(),
                                direction: direction(site).unwrap().to_owned(),
                                slope: pitch.terrain.slope,
                                offset,
                                bearing: direction(bearing).unwrap().to_owned(),
                            };
                        }
                    }
                }
                if best.is_some() {
                    return result;
                }
            }
        }
        result
    }
}
