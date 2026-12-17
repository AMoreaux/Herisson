//! Self-contained race estimates for the planner's dedicated worker.
//! The table contains only the pieces used by the selected start. The
//! browser keeps the full graph, the place catalogue and the map geometry.
use super::{
    route_segments_with, route_time, segment_estimator, Graph, Route, RouteKind, RouteTime,
};
use crate::physio::{
    estimate::Segment, materiel::MaterielSac, model::Engine, params::Params, profile::Profile,
    sac::Sac,
};
use crate::weather::{openmeteo::CellValues, Source};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Serialize, Deserialize)]
pub struct Preview {
    profile: Profile,
    bag: Sac,
    gear: MaterielSac,
    weather: Option<(CellValues, Source)>,
    pieces: Vec<Vec<Segment>>,
    paths: Vec<(bool, Vec<usize>)>,
}

impl Preview {
    pub fn new(
        graph: &Graph,
        routes: &[Route],
        profile: Profile,
        bag: Sac,
        gear: MaterielSac,
        weather: Option<(CellValues, Source)>,
    ) -> Self {
        let mut ids = HashMap::new();
        let mut pieces = Vec::new();
        let mut paths = Vec::with_capacity(routes.len());
        for route in routes {
            let ids = route
                .legs
                .iter()
                .map(|leg| {
                    *ids.entry(*leg).or_insert_with(|| {
                        let index = pieces.len();
                        pieces.push(route_segments_with(
                            graph,
                            std::slice::from_ref(leg),
                            weather.as_ref().map(|(v, _)| v),
                        ));
                        index
                    })
                })
                .collect();
            paths.push((route.kind == RouteKind::OneWay, ids));
        }
        Self {
            profile,
            bag,
            gear,
            weather,
            pieces,
            paths,
        }
    }

    pub fn run(&self) -> Vec<RouteTime> {
        let segments = |ids: &[usize]| {
            ids.iter()
                .flat_map(|&i| self.pieces[i].iter().copied())
                .collect::<Vec<_>>()
        };
        let mut estimate = segment_estimator(
            segments,
            &self.profile,
            &self.bag,
            &self.gear,
            self.weather,
            65,
        );
        let engine =
            (self.bag.carbs_g() > 0.).then(|| Engine::new(self.profile.athlete(Params::v1())));
        self.paths
            .iter()
            .map(|(one_way, ids)| {
                let duration = engine
                    .as_ref()
                    .map_or(0., |e| route_time(Some(e), &segments(ids)).seconds);
                estimate(ids, *one_way, duration)
            })
            .collect()
    }
}
