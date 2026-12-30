//! Personal plans and read-only estimates. Guidance uses the normal GPS action.
use super::*;
use aventure::{pack::CampOptions, HutNight, HutService};
use pyren3d_terrain::aventure_atlas::{
    traverse_stops, ExpeditionPlan, StageForecast, StageMeasure,
};
use pyren3d_terrain::physio::points_eau::{adventure_source, WaterPoint};

struct Projection {
    rows: Vec<Value>,
    forecasts: Vec<StageForecast>,
}

struct Leg {
    id: String,
    start: [f64; 2],
    end: [f64; 2],
    name: String,
    guarded: bool,
    night: Option<HutNight>,
    options: CampOptions,
}

impl Adventure {
    pub(super) fn traverses(&self, hut: &Site) -> Value {
        let mut routes = Vec::new();
        for days in [2, 3, 5] {
            let Some(ids) = traverse_stops(&hut.id, days) else {
                continue;
            };
            let mut last = hut.xy;
            let stops = ids
                .iter()
                .map(|id| {
                    let site = self.atlas.get(id).filter(|s| s.guarded())?;
                    let metres = distance(last, site.xy);
                    last = site.xy;
                    Some(json!({"id":id,"name":site.name,"metres":metres}))
                })
                .collect::<Option<Vec<_>>>();
            if let Some(stops) = stops {
                routes.push(json!({"id":format!("trek:{days}"),"stops":stops,
                    "times":self.book.traverse_times(&hut.id,ids),
                    "cost":(days-1) as u64 * HutService::Sleep.cost()}));
            }
        }
        Value::Array(routes)
    }

    fn destinations(&self, p: [f64; 2]) -> Vec<&Site> {
        let keeper = self.shelter(p).is_some_and(Site::guarded);
        if !keeper && !self.pack.gps() {
            return vec![];
        }
        let offers = if keeper { self.table(p) } else { Vec::new() };
        self.atlas
            .sites
            .iter()
            .filter(|s| {
                self.visible(&s.id)
                    || (keeper && s.guarded())
                    || offers.iter().any(|o| o["id"] == s.id)
            })
            .collect()
    }

    pub(super) fn stage_options(&self, p: [f64; 2]) -> Value {
        let mut places: Vec<_> = self
            .destinations(p)
            .into_iter()
            .map(|s| {
                json!({
                    "id":s.id,"name":s.name,"kind":s.family,"guarded":s.guarded(),"here":self.book.present(&s.id) || distance(s.target(p),p)<1.
                })
            })
            .collect();
        places.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
        json!({"limit":ExpeditionPlan::LIMIT,"places":places,"saved":self.plan_view(),
               "rates":{"sleep":HutService::Sleep.cost(),"half-board":HutService::HalfBoard.cost()}})
    }

    pub(super) fn plan_view(&self) -> Value {
        let plan = &self.book.plan;
        let names: Vec<_> = plan
            .ids()
            .iter()
            .map(|id| {
                self.atlas
                    .get(id)
                    .filter(|_| self.visible(id))
                    .map(|site| &site.name)
            })
            .collect();
        let best = plan.traverse.as_ref().and_then(|trek| {
            self.book
                .traverse_times(&trek.from, traverse_stops(&trek.from, plan.ids().len())?)
                .into_iter()
                .next()
        });
        let elapsed = plan
            .traverse
            .as_ref()
            .and_then(|trek| trek.elapsed(self.journey.walk_totals()));
        json!({"plan":plan,"names":names,"best":best,"elapsed":elapsed})
    }

    fn itinerary_legs(&self, p: [f64; 2], ids: &Value) -> Result<Vec<Leg>, &'static str> {
        let ids = ids
            .as_array()
            .filter(|rows| (1..=ExpeditionPlan::LIMIT).contains(&rows.len()))
            .ok_or("Choisis entre une et sept étapes.")?;
        let places = self.destinations(p);
        let mut start = p;
        let mut legs = Vec::new();
        for (index, stage) in ids.iter().enumerate() {
            // A plain destination keeps the original bivouac assumption.
            let (id, night, options) = match stage {
                Value::String(_) => (stage, None, CampOptions::default()),
                Value::Object(_) if stage["night"] == "camp" && stage.get("stay").is_none() => {
                    if index + 1 == ids.len() {
                        return Err("La dernière arrivée ne comporte pas de nuit.");
                    }
                    let options = serde_json::from_value::<CampOptions>(stage["options"].clone())
                        .map_err(|_| "Choix de repas ou de lanterne inconnu.")?;
                    (&stage["id"], None, options)
                }
                Value::Object(_)
                    if stage["night"] == "refuge" && stage.get("options").is_none() =>
                {
                    let choice = match stage.get("stay") {
                        None => HutNight::default(),
                        Some(value) => serde_json::from_value::<HutNight>(value.clone())
                            .ok()
                            .filter(|n| n.valid())
                            .ok_or("Choisis une prestation et entre 4 et 8 h de sommeil.")?,
                    };
                    (&stage["id"], Some(choice), CampOptions::default())
                }
                _ => return Err("Choix de nuit inconnu."),
            };
            let site = places
                .iter()
                .find(|s| id.as_str() == Some(s.id.as_str()))
                .ok_or("Choisis un lieu connu ou proposé par le gardien.")?;
            if night.is_some() && (!site.guarded() || index + 1 == ids.len()) {
                return Err("Choisis un refuge gardé pour une nuit entre deux étapes.");
            }
            let end = site.target(start);
            if (legs.is_empty() && self.book.present(&site.id)) || distance(start, end) < 1. {
                return Err("Choisis une arrivée différente du départ de chaque étape.");
            }
            legs.push(Leg {
                id: site.id.clone(),
                start,
                end,
                name: site.name.clone(),
                guarded: site.guarded(),
                night,
                options,
            });
            start = end;
        }
        Ok(legs)
    }
}

impl App {
    pub(super) fn save_itinerary(
        &mut self,
        p: [f64; 2],
        ids: Option<&Value>,
        traverse: Option<String>,
    ) -> Reply {
        let next = if let Some(ids) = ids {
            let a = self.trail.adventure.as_ref().ok_or(INVALID)?;
            let legs = a.itinerary_legs(p, ids)?;
            let pending: Vec<_> = legs.iter().map(|leg| leg.id.clone()).collect();
            let origin = a.journey.walk_totals();
            let mut revised = a.book.plan.revise(&pending)?;
            if let Some(from) = &traverse {
                if !a.book.plan.is_empty() {
                    return Err(
                        "Un itinéraire est déjà enregistré. Ouvre-le avant de le remplacer.",
                    );
                }
                revised.start_traverse(from, origin)?;
            } else if a.book.plan.traverse.is_some() {
                return Err("Abandonne la traversée avant de modifier le parcours.");
            }
            // Recompute from the current pack and position, even for a draft
            // that has never been estimated. Do not trust a client report.
            revised.with_stage_forecasts(origin, self.project_itinerary(legs)?.forecasts)?
        } else {
            ExpeditionPlan::default()
        };
        let a = self.trail.adventure.as_mut().ok_or(INVALID)?;
        // Memorise only the selected keeper suggestions, just like "identify".
        // No stamp or GPS target is created here.
        let mut added = Vec::new();
        for id in &next.ids()[next.completed()..] {
            if !a.visible(id) && a.book.known.insert(id.clone()) {
                added.push(id.clone());
            }
        }
        let before = traverse.as_ref().map(|_| {
            let journey = a.journey.clone();
            a.journey.record("start", a.physio.run.scene_unix_s());
            journey
        });
        let old = std::mem::replace(&mut a.book.plan, next);
        if let Err(message) = self.write_adventure() {
            let a = self.trail.adventure.as_mut().ok_or(INVALID)?;
            if let Some(journey) = before {
                a.journey = journey;
            }
            let book = &mut a.book;
            book.plan = old;
            for id in added {
                book.known.remove(&id);
            }
            return Err(message);
        }
        let a = self.trail.adventure.as_mut().ok_or(INVALID)?;
        // Send only the catalogue choice after a successful local write.
        // Never transmit a proposed time, preview or list of stamped sites.
        if let Some(orders) = a.orders.as_mut() {
            if let Some(from) = traverse {
                orders.inputs.push(json!({"action":{"op":"traverse-start","from":from,"days":a.book.plan.ids().len(),"team":a.party.partners().len()+1}}));
            } else if old.traverse.is_some() {
                orders
                    .inputs
                    .push(json!({"action":{"op":"traverse-clear"}}));
            }
        }
        a.revision = a.revision.wrapping_add(1);
        notify("adventure-checkpoint");
        Ok(json!({"ok":true}))
    }

    pub(super) fn adventure_itinerary(&mut self, p: [f64; 2], ids: &Value) -> Reply {
        let a = self.trail.adventure.as_ref().ok_or(INVALID)?;
        let legs = a.itinerary_legs(p, ids)?;
        Ok(json!({"stages":self.project_itinerary(legs)?.rows}))
    }

    pub(super) fn survey_stage(&self, a: &Adventure, end: [f64; 2]) -> aventure::pack::CampSurvey {
        let incomplete = std::cell::Cell::new(false);
        let height = actions::camp_height(&self.layout, &self.heights, &self.bounds, &incomplete);
        let trails = &self.trail_state;
        let areas = trails.areas.as_deref().filter(|_| self.refuge_state.loaded);
        a.pack.survey_camp(
            end,
            |point| {
                a.camp_ground(
                    point,
                    areas,
                    &height,
                    trails.path_index(&self.layout),
                    &incomplete,
                )
            },
            |point| {
                if !self.bounds.contains(point[0], point[1]) {
                    return false;
                }
                let line = self.refuge_state.walls.route(vec![end, point]);
                line.len() == 2
                    && distance(line[0], end) < 0.1
                    && distance(line[1], point) < 0.1
                    && a.journey.route_info(&a.physio.run, &line)["firstBlock"].is_null()
            },
            |z| self.weather.at(z),
        )
    }

    pub(super) fn known_water(&self, a: &Adventure) -> (Vec<[f64; 2]>, Vec<WaterPoint>) {
        // Revealing the position or name of a hidden spring would spoil exploration.
        self.water
            .local
            .iter()
            .copied()
            .zip(self.water.points.iter())
            .filter(|(_, w)| a.book.knows(&format!("eau:{}", w.id)))
            .map(|(xy, w)| (xy, w.clone()))
            .unzip()
    }

    fn project_itinerary(&mut self, legs: Vec<Leg>) -> Result<Projection, &'static str> {
        let a = self.trail.adventure.as_ref().ok_or(INVALID)?;
        let count = legs.len();
        let mut forecasts = Vec::with_capacity(count);
        let (coords, points) = self.known_water(a);
        let mut run = a.physio.run.clone();
        let departure_s = js_sys::Date::now() / 1000.;
        let mut budget = aventure::Itinerary::new(&run, &a.pack, &a.journey);
        let mut stages = Vec::new();
        // Passport measures stop at the destination. Both walks between the
        // waypoint and the camp belong to the following measured stage.
        let mut approach = None;
        for (
            i,
            Leg {
                id,
                start,
                end,
                name,
                guarded,
                night,
                options,
            },
        ) in legs.into_iter().enumerate()
        {
            let (mut line, direct) = self.discovery_path_from(start, end)?;
            let mut extra = [0.; 4];
            if let Some((point, metrics)) = approach.take() {
                line.insert(0, point);
                extra = metrics;
            }
            let a = self
                .trail
                .adventure
                .as_ref()
                .ok_or("Aucune aventure en cours.")?;
            let walk = |path: &[[f64; 2]],
                        run: &mut pyren3d_terrain::sortie::sim::Sortie,
                        budget: &mut aventure::Itinerary| {
                self.nav_profile_along(path, run, |xy, water, trial, forecast| {
                    let blocked = water || !self.can_collect_water(xy);
                    let source = adventure_source(&coords, &points, xy, blocked);
                    budget.sample(trial, forecast, source);
                })
            };
            let (profile, supplies) = walk(&line, &mut run, &mut budget);
            let [metres, up, seconds, _] = *profile.last().ok_or("Trajet indisponible.")?;
            if metres <= 0. || seconds <= 0. {
                return Err("Trajet indisponible.");
            }
            let overnight = i + 1 < count;
            let altitude = self.adventure_ground(end[0], end[1]);
            let weather = self.weather.at(altitude);
            let mut temperature = weather.map(|wx| wx.t_c);
            let pos = [end[0], end[1], altitude];
            let (mut food, arrival) = budget.finish_stage_with_arrival(
                &mut run,
                &supplies,
                seconds,
                (guarded && overnight).then_some(name.as_str()),
                None,
            );
            let stay = night.map(|choice| {
                let at = climate::game_time(departure_s + budget.elapsed_s());
                let hot = a
                    .atlas
                    .get(&id)
                    .and_then(|s| s.hut.as_ref())
                    .is_some_and(|hut| matches!(climate::service(hut, at), Etat::Ouvert { .. }));
                budget.project_refuge(&mut run, &mut food, pos, choice, hot)
            });
            let (camp, camp_budget) = if overnight && stay.is_none() {
                let survey = self.survey_stage(a, end);
                let plan = survey.plan.clone();
                if survey.point != end {
                    let (profile, supplies) = walk(&[end, survey.point], &mut run, &mut budget);
                    let metrics = *profile.last().ok_or("Accès au bivouac indisponible.")?;
                    food["approach"] =
                        budget.finish_stage(&mut run, &supplies, metrics[2], None, None);
                    approach = Some((survey.point, metrics));
                    temperature = self.weather.at(survey.altitude).map(|wx| wx.t_c);
                }
                let usage = budget.project_camp(&mut run, &mut food, survey, options);
                (Some(plan), Some(usage))
            } else {
                (None, None)
            };
            let [metres, up, seconds] = [metres + extra[0], up + extra[1], seconds + extra[2]];
            forecasts.push(StageForecast {
                camp,
                camp_budget,
                planned: StageMeasure::new(metres, up, seconds, arrival),
                direct,
                refuge: stay.is_some(),
                stay,
            });
            let access = a
                .journey
                .route_plan(&a.physio.run, &line, &a.pack, supplies.gear);
            stages.push(
                json!({"name":name,"metres":metres,"up":up,"seconds":seconds/aventure::SPEED,
                "direct":direct,"access":access,"temperature":temperature,"supplies":food}),
            );
        }
        Ok(Projection {
            rows: stages,
            forecasts,
        })
    }
}
