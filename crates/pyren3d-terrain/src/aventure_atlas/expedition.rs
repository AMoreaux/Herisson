//! Personal itinerary, independent of outings, GPS routes and paid objectives.
//! Freeze one forecast per destination. No routes, event seeds or replay inputs.
use super::{Deserialize, Serialize};
use crate::{aventure::SPEED, sortie::sim::Sortie};

/// Cumulative movement counters survive a night, unlike outing statistics.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct WalkTotals {
    pub metres: u64,
    pub up: u64,
    pub active_s: u64,
    pub interruptions: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StageForm {
    glycogen_g: i32,
    balance_ml: i32,
    legs_pct: i32,
}

impl StageForm {
    pub fn read(run: &Sortie) -> Self {
        let rt = &run.rt;
        Self {
            glycogen_g: rt.state.glycogen_g.round() as i32,
            balance_ml: (1000. * rt.hydration.as_ref().unwrap().balance_l()).round() as i32,
            legs_pct: (100. * rt.visible_fatigue().legs).round() as i32,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct StageMeasure {
    metres: u32,
    up: u32,
    seconds: u32,
    form: StageForm,
}

impl StageMeasure {
    pub fn new(metres: f64, up: f64, simulated_s: f64, form: StageForm) -> Self {
        Self {
            metres: metres.round() as u32,
            up: up.round() as u32,
            seconds: (simulated_s / SPEED).ceil() as u32,
            form,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct StageForecast {
    pub planned: StageMeasure,
    pub direct: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub refuge: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stay: Option<crate::aventure::HutEstimate>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub camp: Option<crate::aventure::pack::CampPlan>,
    #[serde(
        default,
        rename = "campBudget",
        skip_serializing_if = "Option::is_none"
    )]
    pub camp_budget: Option<crate::aventure::pack::CampBudget>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
struct Comparison {
    #[serde(flatten)]
    forecast: StageForecast,
    actual: Option<StageMeasure>,
    interrupted: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExpeditionPlan {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub traverse: Option<super::traverse::Traverse>,
    ids: Vec<String>,
    completed: usize,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    comparisons: Vec<Option<Comparison>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    origin: Option<WalkTotals>,
}

impl StageForecast {
    fn valid_lodging(&self) -> bool {
        (!self.refuge || self.camp.is_none())
            && self.camp_budget.as_ref().is_none_or(|b| {
                self.camp.as_ref().is_some_and(|plan| {
                    b.usage.is_some()
                        == matches!(plan, crate::aventure::pack::CampPlan::Site { .. })
                })
            })
            && self
                .stay
                .is_none_or(|stay| self.refuge && stay.night.valid())
    }
}

impl ExpeditionPlan {
    pub const LIMIT: usize = 7;

    pub fn is_empty(&self) -> bool {
        self.ids.is_empty()
    }

    pub fn ids(&self) -> &[String] {
        &self.ids
    }

    pub fn completed(&self) -> usize {
        self.completed
    }

    pub fn next_id(&self) -> Option<&str> {
        self.ids.get(self.completed).map(String::as_str)
    }

    pub fn valid(&self) -> bool {
        self.ids.len() <= Self::LIMIT
            && self.traverse.as_ref().is_none_or(|t| t.matches(&self.ids))
            && self.completed <= self.ids.len()
            && (self.comparisons.is_empty() || self.comparisons.len() == self.ids.len())
            && self.comparisons.iter().enumerate().all(|(i, entry)| {
                entry.as_ref().is_none_or(|c| {
                    c.actual.is_some() == (i < self.completed)
                        && c.forecast.valid_lodging()
                        && (i + 1 < self.ids.len()
                            || (!c.forecast.refuge && c.forecast.camp.is_none()))
                })
            })
            && self.origin.is_some()
                == self
                    .comparisons
                    .get(self.completed)
                    .is_some_and(Option::is_some)
            && self.ids.iter().all(|id| !id.is_empty() && id.len() <= 128)
            && self.ids.windows(2).all(|pair| pair[0] != pair[1])
    }

    /// The caller checks availability against the current atlas and keeper.
    /// Edits may only replace the remaining stages.
    pub fn revise(&self, remaining: &[String]) -> Result<Self, &'static str> {
        if remaining.is_empty() || self.completed + remaining.len() > Self::LIMIT {
            return Err("Choisis entre une et sept étapes au total.");
        }
        let mut next = self.clone();
        next.traverse = None;
        next.comparisons.truncate(self.completed);
        if !next.comparisons.is_empty() {
            next.comparisons
                .resize(self.completed + remaining.len(), None);
        }
        next.origin = None;
        next.ids.truncate(self.completed);
        next.ids.extend_from_slice(remaining);
        if !next.valid() {
            return Err("Choisis deux arrivées successives différentes.");
        }
        Ok(next)
    }

    /// Original all-bivouac plans have no explicit lodging choice.
    pub fn with_forecast(
        self,
        origin: WalkTotals,
        stages: Vec<(StageMeasure, bool)>,
    ) -> Result<Self, &'static str> {
        self.with_stage_forecasts(
            origin,
            stages
                .into_iter()
                .map(|(planned, direct)| StageForecast {
                    planned,
                    direct,
                    refuge: false,
                    stay: None,
                    camp: None,
                    camp_budget: None,
                })
                .collect(),
        )
    }

    /// A legacy plan has no comparison data. Do not invent past readings when editing it.
    pub fn with_stage_forecasts(
        mut self,
        origin: WalkTotals,
        stages: Vec<StageForecast>,
    ) -> Result<Self, &'static str> {
        if stages.is_empty() || self.completed.checked_add(stages.len()) != Some(self.ids.len()) {
            return Err("Prévision incomplète.");
        }
        if stages.iter().any(|stage| !stage.valid_lodging()) {
            return Err("Choisis un seul couchage par nuit.");
        }
        if stages
            .last()
            .is_some_and(|stage| stage.refuge || stage.camp.is_some())
        {
            return Err("La dernière arrivée ne comporte pas de nuit.");
        }
        self.comparisons.resize(self.completed, None);
        self.comparisons.extend(stages.into_iter().map(|forecast| {
            Some(Comparison {
                forecast,
                actual: None,
                interrupted: false,
            })
        }));
        self.origin = Some(origin);
        Ok(self)
    }

    /// Called only on a newly accepted stamp, before saving the same checkpoint.
    pub fn record_arrival(&mut self, previous: usize, now: WalkTotals, form: StageForm) {
        if previous.checked_add(1) != Some(self.completed) {
            return;
        }
        let (Some(start), Some(Some(entry))) = (self.origin, self.comparisons.get_mut(previous))
        else {
            return;
        };
        if entry.actual.is_some() {
            return;
        }
        entry.interrupted = now.interruptions != start.interruptions;
        entry.actual = Some(StageMeasure::new(
            now.metres.saturating_sub(start.metres) as f64,
            now.up.saturating_sub(start.up) as f64,
            now.active_s.saturating_sub(start.active_s) as f64,
            form,
        ));
        self.origin = (self.completed < self.ids.len()).then_some(now);
    }

    /// Only accepted passport arrivals can consume an objective. Visiting
    /// another destination early does not pre-validate a later stage.
    pub(super) fn arrive(&mut self, id: &str) -> bool {
        if self.next_id() != Some(id) {
            return false;
        }
        self.completed += 1;
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::aventure_atlas::Book;

    fn totals(metres: u64, up: u64, active_s: u64) -> WalkTotals {
        WalkTotals {
            metres,
            up,
            active_s,
            interruptions: 0,
        }
    }

    #[test]
    fn forecast_survives_sleep_resume_and_revision_without_counting_a_stamp_twice() {
        let form = StageForm {
            glycogen_g: 302,
            balance_ml: -510,
            legs_pct: 17,
        };
        let forecast = StageMeasure::new(943., 47., 325., form);
        let mut book = Book::default();
        book.plan = book
            .plan
            .revise(&["a".into(), "b".into()])
            .unwrap()
            .with_stage_forecasts(
                totals(1200, 100, 800),
                vec![
                    StageForecast {
                        planned: forecast,
                        direct: false,
                        refuge: true,
                        stay: Some(
                            crate::aventure::HutNight {
                                service: crate::aventure::HutService::HalfBoard,
                                hours: 5,
                            }
                            .estimate(&mut 120, true),
                        ),
                        camp: None,
                        camp_budget: None,
                    },
                    StageForecast {
                        planned: forecast,
                        direct: true,
                        refuge: false,
                        stay: None,
                        camp: None,
                        camp_budget: None,
                    },
                ],
            )
            .unwrap();
        assert!(!book.plan.arrive("b"));
        book.close(false, 10, None, 100., 10.);
        let mut plan: ExpeditionPlan =
            serde_json::from_slice(&serde_json::to_vec(&book.plan).unwrap()).unwrap();
        assert!(plan.valid());
        let mut legacy = serde_json::to_value(&plan).unwrap();
        let row = &mut legacy["comparisons"][0];
        row["stay"]["night"]["hours"] = 3.into();
        assert!(!serde_json::from_value::<ExpeditionPlan>(legacy.clone())
            .unwrap()
            .valid());
        legacy["comparisons"][0]
            .as_object_mut()
            .unwrap()
            .remove("stay");
        assert!(serde_json::from_value::<ExpeditionPlan>(legacy)
            .unwrap()
            .valid());
        assert!(plan.arrive("a"));
        let arrival = StageForm {
            balance_ml: -300,
            ..form
        };
        plan.record_arrival(0, totals(2300, 181, 1450), arrival);
        let first = plan.comparisons[0].clone().unwrap();
        assert!(first.forecast.refuge);
        let stay = first.forecast.stay.unwrap();
        assert_eq!((stay.night.hours, stay.cost, stay.remaining), (5, 100, 20));
        assert_eq!(first.forecast.planned, forecast);
        let actual = first.actual.unwrap();
        assert_eq!(
            (actual.metres, actual.up, actual.seconds, actual.form),
            (1100, 81, 200, arrival)
        );
        assert_eq!(first.forecast.planned.seconds, 100);
        assert!(plan.valid());
        let reached = plan.clone();
        plan.record_arrival(0, totals(4400, 350, 2400), form);
        assert_eq!(plan, reached);
        assert!(plan.arrive("b"));
        plan.record_arrival(1, totals(2350, 190, 1515), form);
        assert_eq!(
            plan.comparisons[1].as_ref().unwrap().actual.unwrap().metres,
            50
        );
        assert!(plan.valid());
        assert!(plan.origin.is_none());

        // Save a different ending after a detour, then return via rescue.
        let mut changed = reached
            .revise(&["c".into()])
            .unwrap()
            .with_forecast(totals(2400, 185, 1500), vec![(forecast, false)])
            .unwrap();
        assert_eq!(changed.comparisons[0], Some(first));
        assert!(changed.arrive("c"));
        changed.record_arrival(
            1,
            WalkTotals {
                interruptions: 1,
                ..totals(2500, 190, 1565)
            },
            form,
        );
        let last = changed.comparisons[1].as_ref().unwrap();
        assert!(last.interrupted);
        assert_eq!(last.actual.unwrap().metres, 100);
        assert!(changed.valid());
        assert_eq!(
            serde_json::from_value::<ExpeditionPlan>(serde_json::json!(changed)).unwrap(),
            changed
        );
    }

    #[test]
    fn older_plans_start_comparisons_only_when_the_remaining_legs_are_saved() {
        let old: ExpeditionPlan =
            serde_json::from_str(r#"{"ids":["a","b"],"completed":1}"#).unwrap();
        assert!(old.valid());
        let forecast = StageMeasure::new(
            800.,
            40.,
            310.,
            StageForm {
                glycogen_g: 300,
                balance_ml: 10,
                legs_pct: 9,
            },
        );
        let origin = totals(450, 15, 320);
        let draft = old.revise(&["c".into()]).unwrap();
        assert!(draft.clone().with_forecast(origin, vec![]).is_err());
        let stage = StageForecast {
            planned: forecast,
            direct: true,
            refuge: true,
            stay: None,
            camp: None,
            camp_budget: None,
        };
        assert!(draft
            .clone()
            .with_stage_forecasts(origin, vec![stage])
            .is_err());
        let mut saved = draft.with_forecast(origin, vec![(forecast, true)]).unwrap();
        let legacy = serde_json::to_value(&saved).unwrap();
        let row = &legacy["comparisons"][1];
        assert!(row.get("refuge").is_none());
        assert!(row.get("camp").is_none());
        assert_eq!(row["direct"], true);
        assert_eq!(
            serde_json::from_value::<ExpeditionPlan>(legacy).unwrap(),
            saved
        );
        assert!(saved.valid());
        assert!(saved.comparisons[0].is_none());
        assert!(saved.comparisons[1].as_ref().unwrap().forecast.direct);
        let mut mixed = saved.clone();
        let camp = crate::aventure::pack::CampPlan::Blocked;
        mixed.comparisons[1].as_mut().unwrap().forecast.camp = Some(camp.clone());
        assert!(!mixed.valid());
        let next = saved.revise(&["c".into(), "d".into()]).unwrap();
        let mut first = saved.comparisons[1].as_ref().unwrap().forecast.clone();
        let last = first.clone();
        first.camp = Some(camp);
        let planned = next
            .with_stage_forecasts(origin, vec![first, last])
            .unwrap();
        assert!(planned.valid());
        assert_eq!(
            serde_json::from_slice::<ExpeditionPlan>(&serde_json::to_vec(&planned).unwrap())
                .unwrap(),
            planned
        );
        saved.origin = None;
        assert!(!saved.valid());
    }

    #[test]
    fn old_book_round_trip_returns_and_completion() {
        let mut book: Book = serde_json::from_str("{}").unwrap();
        assert!(book.plan.is_empty());
        assert!(serde_json::to_value(&book).unwrap().get("plan").is_none());
        book.plan = book
            .plan
            .revise(&["a".into(), "b".into(), "a".into()])
            .unwrap();
        assert!(!book.plan.arrive("b"));
        assert!(book.plan.arrive("a"));
        assert!(!book.plan.arrive("a"));
        let mut resumed: Book =
            serde_json::from_slice(&serde_json::to_vec(&book).unwrap()).unwrap();
        assert_eq!(resumed.plan.next_id(), Some("b"));
        assert!(resumed.plan.arrive("b"));
        assert!(resumed.plan.arrive("a"));
        assert_eq!(resumed.plan.completed(), 3);
        assert!(resumed.plan.next_id().is_none());
        assert!(!resumed.plan.arrive("a"));
    }

    #[test]
    fn editing_preserves_history_and_checks_the_combined_limit() {
        let mut plan = ExpeditionPlan::default()
            .revise(&["a".into(), "b".into()])
            .unwrap();
        assert!(plan.arrive("a"));
        assert!(plan.revise(&["a".into()]).is_err());
        assert!(plan.revise(&[]).is_err());
        assert!(plan
            .revise(&(0..7).map(|i| i.to_string()).collect::<Vec<_>>())
            .is_err());
        let next = plan.revise(&["c".into()]).unwrap();
        assert_eq!(next.ids(), ["a", "c"]);
        assert_eq!(next.next_id(), Some("c"));
        assert_eq!(plan.next_id(), Some("b"));
        let bad: ExpeditionPlan = serde_json::from_str(r#"{"ids":["a"],"completed":2}"#).unwrap();
        assert!(!bad.valid());
    }
}
