//! Read-only GPS stages. Never set a target, cross a door or run a player command.
use super::*;
use pyren3d_terrain::physio::points_eau::{adventure_source, WaterPoint};

const LIMIT: usize = 7;

impl Adventure {
    fn destinations(&self, p: [f64; 2]) -> Vec<&Site> {
        let keeper = self.shelter(p).is_some_and(Site::guarded);
        if !keeper && !self.pack.gps() {
            return vec![];
        }
        let offers = if keeper { self.table(p) } else { Vec::new() };
        self.atlas
            .sites
            .iter()
            .filter(|s| self.visible(&s.id) || offers.iter().any(|o| o["id"] == s.id))
            .collect()
    }

    pub(super) fn stage_options(&self, p: [f64; 2]) -> Value {
        let mut places: Vec<_> = self
            .destinations(p)
            .into_iter()
            .map(|s| {
                json!({
                    "id":s.id,"name":s.name,"kind":s.family,"here":distance(s.target(p),p)<1.
                })
            })
            .collect();
        places.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
        json!({"limit":LIMIT,"places":places})
    }
}

impl App {
    pub(super) fn adventure_itinerary(&mut self, p: [f64; 2], ids: &Value) -> Reply {
        let ids = ids
            .as_array()
            .filter(|rows| (1..=LIMIT).contains(&rows.len()))
            .ok_or("Choisis entre une et sept étapes.")?;
        let a = self
            .trail
            .adventure
            .as_ref()
            .ok_or("Aucune aventure en cours.")?;
        let places = a.destinations(p);
        let mut start = p;
        let mut legs = Vec::new();
        for id in ids {
            let site = places
                .iter()
                .find(|s| id.as_str() == Some(s.id.as_str()))
                .ok_or("Choisis un lieu connu ou proposé par le gardien.")?;
            let end = site.target(start);
            if distance(start, end) < 1. {
                return Err("Choisis une arrivée différente du départ de chaque étape.");
            }
            legs.push((start, end, site.name.clone(), site.guarded()));
            start = end;
        }
        // Revealing the position or name of a hidden spring would spoil exploration.
        let (coords, points): (Vec<_>, Vec<WaterPoint>) = self
            .water
            .local
            .iter()
            .copied()
            .zip(self.water.points.iter())
            .filter(|(_, w)| a.book.knows(&format!("eau:{}", w.id)))
            .map(|(xy, w)| (xy, w.clone()))
            .unzip();
        let mut run = a.physio.run.clone();
        let mut budget = aventure::Itinerary::new(&run, &a.pack, &a.journey);
        let mut stages = Vec::new();
        for (i, (start, end, name, guarded)) in legs.into_iter().enumerate() {
            let (line, direct) = self.discovery_path_from(start, end)?;
            let a = self
                .trail
                .adventure
                .as_ref()
                .ok_or("Aucune aventure en cours.")?;
            let (profile, supplies) =
                self.nav_profile_along(&line, &mut run, |xy, water, trial, forecast| {
                    let source = adventure_source(&coords, &points, xy, water);
                    budget.sample(trial, forecast, source);
                });
            let [metres, up, seconds] = *profile.last().ok_or("Trajet indisponible.")?;
            if metres <= 0. || seconds <= 0. {
                return Err("Trajet indisponible.");
            }
            let overnight = i + 1 < ids.len();
            let altitude = self.trail_ground_at(end[0], end[1]);
            let weather = self.weather.at(altitude);
            let temperature = weather.map(|wx| wx.t_c);
            let food = budget.finish_stage(
                &mut run,
                &supplies,
                seconds,
                (guarded && overnight).then_some(name.as_str()),
                overnight.then_some(([end[0], end[1], altitude], weather)),
            );
            let access = a
                .journey
                .route_plan(&a.physio.run, &line, &a.pack, supplies.gear);
            stages.push(
                json!({"name":name,"metres":metres,"up":up,"seconds":seconds/aventure::SPEED,
                "direct":direct,"access":access,"temperature":temperature,"supplies":food}),
            );
        }
        Ok(json!({"stages":stages}))
    }
}
