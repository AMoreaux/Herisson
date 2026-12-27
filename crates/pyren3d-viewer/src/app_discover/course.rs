//! Synchronous boundary for the desktop race planner. The pack remains
//! a draft until we have a profile and a runnable route.
use super::*;
use pyren3d_terrain::{
    catalogue::bundled,
    fantome::generate::GhostRun,
    physio::{
        calibration::{from_laps, Personal},
        materiel::{parse_mass_kg, Item, MaterielSac},
        profile::{Carbs, Profile},
        resilience::Cause,
        sac::Sac,
    },
    race_events::solo::Settings as SoloSettings,
    sortie::{clock::multiplier_index, sim::Gestion},
    sortie::{
        sim::{realiste_for_with, EventKind, Setup},
        text::{alert_question, event_label},
    },
    trail_mode::keys::TrailKey,
};
use serde_json::{json, Value};
use std::{cell::RefCell, rc::Rc};
use wasm_bindgen::{prelude::*, JsCast};

mod hud;
mod resume;
fn personal(v: &Value) -> Personal {
    serde_json::from_value::<Personal>(v["personal"].clone())
        .unwrap_or_default()
        .bounded()
}
// A race can override the stored starting reserve, never the saved profile or pack.
fn course_profile(request: &Value) -> Option<Profile> {
    let mut profile = if request["demo"] == true {
        Profile::from_local_json(r#"{"mass_kg":70,"vo2max":50,"hr_max":185,"hr_rest":55}"#)?
    } else {
        crate::profil::active_profile()?
    };
    if let Some(reserve) = request["reserve"].as_str().and_then(Carbs::parse) {
        profile.carbs = reserve;
        profile.carb_stock_g = None;
    }
    Some(profile)
}

fn intensity(v: &Value, fallback: u8) -> u8 {
    v["intensity"]
        .as_u64()
        .map_or(fallback, |n| n.min(100) as u8)
}
type Reply = Result<Value, &'static str>;

pub(super) fn wire(app: &Rc<RefCell<App>>) {
    let app = Rc::clone(app);
    let callback = Closure::<dyn FnMut(String) -> String>::new(move |text: String| {
        let request: Value = serde_json::from_str(&text).unwrap_or_default();
        app.try_borrow_mut()
            .map_err(|_| "Le moteur est occupé. Réessayez.")
            .and_then(|mut app| app.course(&request))
            .unwrap_or_else(|error| json!({"error":error}))
            .to_string()
    });
    let _ = js_sys::Reflect::set(
        &web_sys::window().unwrap(),
        &"pyren3dCourse".into(),
        callback.as_ref().unchecked_ref(),
    );
    callback.forget();
}

fn inventory() -> Reply {
    let cat = bundled();
    let rev = &cat.revision;
    let items = cat
        .offered(false)
        .filter(|e| e.copiable())
        .map(|e| {
            json!({"id":e.id,"decathlon":e.decathlon(),
            "food":e.to_article(rev),"water":e.to_contenant(rev),
            "layer":e.to_couche(rev),"gear":e.to_item_sac(rev).map(|(i,a)|(i.key(),a))})
        })
        .collect::<Vec<_>>();
    Ok(
        json!({"catalog":items,"bag":crate::sac::current(),"gear":crate::sac::materiel(),"version":crate::sac::version()}),
    )
}

fn read_pack(request: &Value) -> Result<(Sac, MaterielSac), &'static str> {
    let bag: Sac = serde_json::from_value(request["bag"].clone()).map_err(|_| "Sac incomplet.")?;
    let gear: MaterielSac =
        serde_json::from_value(request["gear"].clone()).map_err(|_| "Équipement incomplet.")?;
    if Sac::from_local_json(&bag.to_local_json()).as_ref() != Some(&bag)
        || Item::ALL
            .iter()
            .any(|&i| parse_mass_kg(&gear.get(i).masse_kg.to_string()).is_err())
    {
        return Err("Vérifiez les quantités et les masses du sac.");
    }
    Ok((bag, gear))
}

impl App {
    pub(super) fn course_grid(&self) -> Value {
        let p = self.layout.projection;
        json!({"size":self.layout.root_size_m,
            "lon":p.center_lon_deg,"lat":p.center_lat_deg,
            "east":p.meters_per_deg_lon,"north":p.meters_per_deg_lat})
    }

    fn enable_solo_events(&mut self, settings: SoloSettings) -> Result<(), &'static str> {
        let location = [
            self.layout.projection.center_lat_deg,
            self.layout.projection.center_lon_deg,
        ];
        let physio = self.trail.physio.as_mut().ok_or("Sortie indisponible.")?;
        let seed = physio
            .run_id
            .bytes()
            .fold(0u32, |h, b| h.wrapping_mul(31).wrapping_add(u32::from(b)));
        physio.run.enable_solo(settings, seed, location)
    }

    fn course_close(&mut self) {
        self.discover.planning = false;
        self.discover.forecast = None;
        self.discover.via.clear();
        self.discover.preparing = None;
    }

    fn course(&mut self, v: &Value) -> Reply {
        let action = v["action"].as_str().unwrap_or("");
        let local = super::super::adventure_only();
        if local
            && !matches!(
                action,
                "join-adventure"
                    | "leave-adventure"
                    | "save-adventure"
                    | "new-adventure"
                    | "validate-adventure"
                    | "adventure"
                    | "wing-school"
            )
            && !(action.starts_with("hud-") && self.trail.adventure.is_some())
        {
            return Err("Cette activité nécessite une connexion au compte.");
        }
        if action == "wing-school" {
            return self.school_command(v);
        }
        if matches!(
            action,
            "save-adventure" | "new-adventure" | "validate-adventure" | "adventure"
        ) {
            return self.adventure_command(v);
        }
        if let Some(cmd) = action.strip_prefix("hud-") {
            return self.hud(cmd, v);
        }
        if action == "solo-save" {
            return self.save_solo();
        }
        if action == "solo-suspend" {
            return self.suspend_solo(v);
        }
        if action == "exploration-perf" {
            if !self.contemplative_active() {
                return Ok(json!({"enabled":false}));
            }
            if let Some(enabled) = v["enabled"].as_bool() {
                self.nav.perf = enabled.then(Default::default);
            }
            return Ok(match &self.nav.perf {
                Some(perf) => perf.snapshot(self.trail_time_multiplier()),
                None => json!({"enabled":false}),
            });
        }
        if action == "suspend-exploration" {
            self.leave_exploration();
            return Ok(json!({}));
        }
        if action == "close" {
            self.course_close();
            return Ok(json!({}));
        }
        if action == "leave-adventure" {
            self.leave_adventure(v["discard"] == true)?;
            return Ok(json!({}));
        }
        if self.race.is_some()
            && matches!(
                action,
                "open" | "join-valley" | "join-adventure" | "launch" | "solo-resume"
            )
        {
            return Err("Quittez la compétition pour changer de sortie.");
        }
        if self.trail_run().is_some_and(|r| r.started())
            || crate::sortie::bilan_open()
            || self.sortie_guard_open()
        {
            return Err(
                "Terminez la sortie en cours et fermez son bilan pour en préparer une autre.",
            );
        }
        if action == "solo-resume" {
            return self.resume_solo(&v["checkpoint"]);
        }
        // The HUD can edit the same pack without opening the course planner
        // or waiting for the trail network. Never overwrite an active run.
        // The planner can load the saved pack after leaving the valley.
        // Exploration itself neither exposes it nor accepts equipment edits.
        if matches!(action, "bag" | "save-bag")
            && self.discovery_active()
            && !self.discover.planning
        {
            return Err("Le sac de course est indisponible en exploration.");
        }
        if action == "bag" {
            return inventory();
        }
        if action == "save-bag" {
            if self.race.is_some() || self.discover.planning || self.mode != CameraMode::Trail {
                return Err("Le sac ne peut pas être modifié ici.");
            }
            if v["version"].as_u64() != Some(crate::sac::version()) {
                return Err("Le sac a changé. Ferme et rouvre le sac pour le recharger.");
            }
            let (bag, gear) = read_pack(v)?;
            crate::sac::pack_course(bag, gear);
            self.sac_follow_changes();
            return Ok(json!({"saved":true}));
        }
        if matches!(action, "join-valley" | "join-adventure") {
            self.discover_set_open(false);
            if action == "join-adventure" {
                self.join_adventure(&v["avatar"])?;
            } else {
                self.leave_adventure(false)?;
                self.join_valley();
            }
            return Ok(json!({"joined":true}));
        }
        if action == "open" {
            if !self
                .canvas
                .owner_document()
                .and_then(|d| d.body())
                .is_some_and(|body| body.class_list().contains("course-mode"))
            {
                return Err("Préparez votre itinéraire depuis le menu.");
            }
            self.discover_set_open(false);
            self.discover.planning = true;
            if self.discover.net.is_none()
                && v["waitForTerrain"] == true
                && self.relief_in_flight() > 0
            {
                crate::discover::load();
                return Ok(json!({"waiting":true}));
            }
            self.discover_ensure_network();
            if self.discover.net.is_none() {
                return Ok(json!({"waiting":true}));
            }
            return inventory();
        }
        if !self.discover.planning {
            return Err("Ouvrez la préparation de course.");
        }
        if action == "calibrate" {
            let profile = crate::profil::active_profile().ok_or("Complète ton profil.")?;
            let observations: Vec<_> = serde_json::from_value(v["observations"].clone())
                .map_err(|_| "Tours invalides.")?;
            return Ok(json!(from_laps(&profile, &observations)));
        }
        if action == "forecast-next" {
            return self.forecast_step(None);
        }
        if action == "filter" {
            let f = &v["filters"];
            let filters = Filters {
                duration_min_s: f["min"].as_f64().map(|m| m * 60.),
                duration_max_s: f["max"].as_f64().map(|m| m * 60.),
                ascent_max_m: f["up"].as_f64(),
                altitude_max_m: f["alt"].as_f64(),
                technicity_max: dui::GRADES
                    .into_iter()
                    .find(|g| g.grade() == f["grade"].as_str()),
                water_point: f["water"] == true,
                materiel: f["gear"]
                    .as_str()
                    .and_then(pyren3d_terrain::physio::materiel::GearFilter::from_key)
                    .unwrap_or_default(),
                destinations: DESTINATION_KINDS.map(|kind| {
                    !f["targets"].is_array()
                        || f["targets"]
                            .as_array()
                            .is_some_and(|targets| targets.iter().any(|k| k == kind.key()))
                }),
                ..Filters::default()
            };
            let sort = f["sort"]
                .as_str()
                .and_then(SortKey::from_key)
                .unwrap_or(SortKey::Time);
            return Ok(json!({"indices":self.discover.filtered(&filters, sort)}));
        }
        if action == "routes-geometry" {
            let Some(mut batch) = self.discover.preparing.take() else {
                return Ok(json!({"waiting":false}));
            };
            let t0 = now_ms();
            let ready = self.prepare_route_geometry(&mut batch, Some(t0 + 8.));
            batch.compute_ms += now_ms() - t0;
            self.discover.preparing = Some(batch);
            return Ok(json!({"waiting":!ready}));
        }
        if action == "routes" {
            if let Some(key) = v["start"].as_str() {
                self.discover_set_start(key);
            }
            if self.discover.start == Start::None {
                self.discover.start = self.discover_default_start();
            }
            let via: Vec<usize> = serde_json::from_value(v["via"].clone()).unwrap_or_default();
            let back = v["back"].as_bool().unwrap_or(false);
            self.discover.via = via;
            self.discover.back = back;
        }
        if matches!(action, "routes" | "routes-next") {
            let incremental = v["incremental"] == true;
            if !self.prepare_routes(
                incremental.then_some(8.),
                incremental && v["worker"] == true,
                v["times"].as_str(),
            ) {
                let job = self
                    .discover
                    .preparing
                    .as_mut()
                    .and_then(|b| b.preview_job.take());
                return Ok(json!({"waiting":true, "job":job}));
            }
            self.discover_refuges_update();
            return self.course_routes();
        }
        let index = v["index"].as_u64().ok_or("Choisissez une course.")? as usize;
        let d = &self.discover;
        let route = d.routes.get(index).ok_or("Itinéraire introuvable.")?;
        let key = route_key(route);
        let sections: Vec<(u32, u8)> = if v["sections"].is_null() {
            Vec::new()
        } else {
            serde_json::from_value(v["sections"].clone()).map_err(|_| "Sections invalides.")?
        };
        if sections.len() >= 30
            || sections
                .iter()
                .any(|&(m, pace)| m == 0 || f64::from(m) >= route.distance_m.round() || pace > 100)
            || sections.windows(2).any(|w| w[0].0 >= w[1].0)
        {
            return Err("Vérifie les distances et intensités des sections.");
        }
        if v["key"].as_str() != Some(&key) {
            return Err("Le parcours a changé. Sélectionnez-le à nouveau.");
        }
        if action == "ghost" {
            if crate::profil::active_profile().is_none() {
                return Err("Complète ton profil pour générer un fantôme.");
            }
            let (_, _, profile) = self
                .discover_profile_at(index)
                .ok_or("Relief indisponible.")?;
            self.sortie_ghost_destination(profile);
            return Ok(json!({"opened":true}));
        }
        if action == "line" {
            let net = d.net.as_ref().ok_or("Réseau indisponible.")?;
            let line = net.graph.legs_line(&route.legs);
            let mut pts = Vec::new();
            for w in line.windows(2) {
                let dx = w[1][0] - w[0][0];
                let dy = w[1][1] - w[0][1];
                let n = (dx.hypot(dy) / 20.).ceil().max(1.) as usize;
                for i in 0..n {
                    let t = i as f64 / n as f64;
                    pts.push([w[0][0] + t * dx, w[0][1] + t * dy]);
                }
            }
            if let Some(p) = line.last() {
                pts.push(*p);
            }
            let samples = pts
                .iter()
                .map(|&[x, y]| {
                    [
                        x.round(),
                        y.round(),
                        ground_height(&self.layout, &self.heights, x, y)
                            .map_or(0., |h| f64::from(h.round())),
                    ]
                })
                .collect::<Vec<_>>();
            let radius = Params::v1().hydratation.remplir_m;
            let mut water = Vec::new();
            for (&pos, point) in self.water.local.iter().zip(&self.water.points) {
                if pyren3d_terrain::physio::points_eau::polyline_distance(&line, pos) <= radius {
                    water.push(json!({"pos":pos,"title":point.title(),"potable":point.potable}));
                }
            }
            return Ok(json!({"points":samples, "water":water, "waterLoaded":self.water.loaded}));
        }
        if action == "estimate" {
            use pyren3d_terrain::{
                discover::routes::race_times,
                physio::{
                    hydratation::SweatProfile,
                    hydratation_ui::sweat_line,
                    model::Zones,
                    thermique_ui::{sac_bar, BarView},
                },
                weather::MeteoParams,
            };
            let (bag, gear) = read_pack(v)?;
            let graph = &d.net.as_ref().ok_or("Réseau indisponible.")?.graph;
            let (x, y, _) = self
                .discover_route_start(index)
                .map(|start| start.pose)
                .ok_or("Départ introuvable.")?;
            let z = ground_height(&self.layout, &self.heights, x, y)
                .map(f64::from)
                .ok_or("Le relief est encore en chargement.")?;
            let p = Params::v1();
            let profile = course_profile(v);
            // The archive title refers to a single historic hour. The run
            // replays the series at the scene clock and the runner's location.
            let (_, start) = self.sortie_sun();
            let weather = self.sim_weather(None, start);
            let current = weather.values_at_position(start, Some((x, y)));
            let departure = weather.at_position(start, [x, y, z]);
            let day = departure.and_then(|c| match c.source {
                Source::Scenario(id) => Some(id.day_fr()),
                _ => None,
            });
            let summit = route.legs.iter().find_map(|leg| {
                let heights = &graph.edges[leg.edge].heights;
                let k = heights.iter().position(|&h| h == route.max_altitude_m)?;
                let [px, py] = graph.point_at(leg.edge, k);
                Some((px, py))
            });
            let high = weather.values_at_position(start, summit);
            let peak = high.map(|(v, source)| {
                pyren3d_terrain::weather::conditions_at(
                    MeteoParams::v1(),
                    &v,
                    source,
                    route.max_altitude_m,
                )
            });
            let bar = sac_bar(
                p,
                MeteoParams::v1(),
                profile.as_ref(),
                &bag.vetements,
                None,
                high,
                route.max_altitude_m,
                start * 1000.,
            );
            let isolation = match bar {
                BarView::Ready(b) => Some(json!({"effective":b.effective_clo,
                    "minimum":b.ireq_min_clo,"valid":b.in_domain})),
                _ => None,
            };
            let sweat = profile.as_ref().map(|pr| {
                let zones = Zones::new(p, pr.threshold_fcr(p));
                let model = SweatProfile::of(p, Some(pr), &zones);
                sweat_line(
                    &p.hydratation,
                    &model,
                    departure.as_ref().map(|c| c.apparent_c),
                )
            });
            // Re-evaluate the selected route only, with the draft instead of the saved pack.
            let mut selected = route.clone();
            if let Some(pr) = profile {
                race_times(
                    graph,
                    std::slice::from_mut(&mut selected),
                    &pr,
                    &bag,
                    &gear,
                    current,
                    intensity(v, 65),
                );
            }
            return Ok(json!({
                "seconds":selected.time.seconds,"alt":z,"temp":departure.as_ref().map(|c|c.t_c),
                "label":departure.map(|c|c.label()),"wind":departure.map(|c|c.wind_kmh()),
                "precip":departure.map(|c|c.precip_mm_h),"day":day,
                "startHour":pyren3d_terrain::sortie::meteo::hour_fr(start as i64),
                "top":peak.map(|c|c.t_c),"sweat":sweat,"isolation":isolation,
                "refuel":selected.time.refuel_needed,"refuelAt":selected.time.refuel_at_m,
                "extrapolated":selected.time.altitude_extrapolated || selected.time.out_of_domain
            }));
        }
        let incidents = v
            .get("incidents")
            .filter(|s| !s.is_null())
            .cloned()
            .map(SoloSettings::try_from)
            .transpose()?;
        if action == "forecast" {
            let profile = course_profile(v).ok_or("Complétez votre profil.")?;
            let (bag, gear) = read_pack(v)?;
            let (sunset_unix_s, start_unix_s) = self.sortie_sun();
            let weather = self.sim_weather(None, start_unix_s);
            // The catalogue time may still reflect the saved pack. Match launch's
            // reference duration for food without writing the draft to storage.
            let mut selected = route.clone();
            if incidents.is_some() && bag.carbs_g() > 0. {
                let net = d.net.as_ref().ok_or("Réseau indisponible.")?;
                let xy = d
                    .start_node
                    .map(|id| net.graph.nodes[id])
                    .map(|n| (n.x, n.y));
                let conditions = weather.values_at_position(start_unix_s, xy);
                route_estimator_with_kit(
                    &net.graph,
                    Some(profile.clone()),
                    conditions,
                    Some((bag.clone(), gear.clone())),
                )(&mut selected);
            }
            let duration = selected.time.seconds / 3600.;
            let (_, _, path) = self
                .discover_profile_at(index)
                .ok_or("Relief en cours de chargement.")?;
            let mut rt = realiste_for_with(&profile, &bag, &gear);
            rt.personal = personal(v);
            rt.control.set_intensity(intensity(v, 65));
            let setup = Setup {
                start_unix_s,
                sunset_unix_s,
                weather,
                plan_g_h: pyren3d_terrain::physio::sac::autoplay_plan_g_h(
                    &Params::v1().alimentation,
                    bag.carbs_g(),
                    Some(duration),
                    bag.has_multi(),
                ),
                ..Setup::default()
            };
            let mut plan = GhostRun::with_refuges(
                rt,
                path,
                setup,
                self.refuge_sites(),
                crate::sac::au_refuge().articles,
            );
            if let Some(settings) = incidents {
                let projection = &self.layout.projection;
                plan.sortie.enable_solo(
                    settings,
                    0,
                    [projection.center_lat_deg, projection.center_lon_deg],
                )?;
            }
            plan.sortie.plan_sections(sections);
            self.discover.forecast = Some(plan);
            return self.forecast_step(None);
        }
        if action != "launch" {
            return Err("Action inconnue.");
        }
        let profile =
            course_profile(v).ok_or("Complétez votre profil pour simuler cette course.")?;
        if v["version"].as_u64() != Some(crate::sac::version()) {
            return Err("Votre sac a changé. Rechargez-le avant de partir.");
        }
        let (bag, gear) = read_pack(v)?;
        let mut selected = route.clone();
        let (x, y, _) = self
            .discover_route_start(index)
            .ok_or("Départ introuvable.")?
            .pose;
        if self.discover_profile_at(index).is_none() {
            return Err("Le relief est encore en chargement.");
        }
        let speed = v["speed"].as_f64().unwrap_or(10.);
        let net = self.discover.net.as_ref().ok_or("Réseau indisponible.")?;
        crate::sac::pack_course(bag, gear);
        // Keep the catalogue tied to its original pack version. On departure
        // we only need the selected route, even if the draft has changed.
        let (_, start) = self.sortie_sun();
        let conditions = self
            .sim_weather(None, start)
            .values_at_position(start, Some((x, y)));
        route_estimator(&net.graph, Some(profile.clone()), conditions)(&mut selected);
        // The leg key is stable across changes to the estimates and their order.
        // A start at the moving camera cannot be reconstructed from a place ID.
        let retry = match self.discover.start {
            Start::Place(i) => Some(json!({
                "start": net.places[i].id, "key": key, "custom": selected.id == usize::MAX,
                "via": self.discover.via, "back": self.discover.back,
                "name": v["catalogueName"].as_str().filter(|name| !name.is_empty() && name.len() <= 256),
            })),
            _ => None,
        };
        self.trail.launch_profile = Some(profile);
        self.start_selected_route(index, selected.time.seconds);
        self.trail.launch_profile = None;
        if !self.trail_realiste_active() {
            return Err("Départ impossible. Vérifiez le profil.");
        }
        self.sortie.demo = v["demo"] == true;
        self.sortie.retry = retry;
        self.sortie.mult_index = multiplier_index(&Params::v1().sortie, speed);
        self.sortie.gestion = if v["ask"].as_bool() == Some(true) {
            Gestion::Ask
        } else {
            Gestion::Auto
        };
        if let Some(run) = self.trail_run_mut() {
            run.rt.personal = personal(v);
            run.rt.control.set_intensity(intensity(v, 65));
            let max_s = if selected.circuit.is_some() {
                150 * 3600
            } else {
                86400
            };
            run.trace.forecast_s = v["forecastSeconds"]
                .as_u64()
                .filter(|s| (1..=max_s).contains(s))
                .map(|s| s as u32);
            run.trace.planned = serde_json::from_value::<
                pyren3d_terrain::sortie::analysis::RunMetrics,
            >(v["forecastMetrics"].clone())
            .ok()
            .filter(|m| Some(m.seconds) == run.trace.forecast_s);
            run.trace.forecast_energy = v["forecastEnergy"]
                .as_f64()
                .filter(|e| (0. ..=100.).contains(e));
        }
        if let Some(settings) = incidents {
            self.enable_solo_events(settings)?;
        }
        self.course_close();
        self.start_descent();
        self.sortie_key(TrailKey::Autoplay);
        if let Some(run) = self.trail_run_mut() {
            run.plan_sections(sections);
        }
        Ok(json!({"started":self.trail_run().is_some_and(|r|r.started())}))
    }

    // Bound the work per animation frame even on long or steep routes.
    fn forecast_step(&mut self, from: Option<u32>) -> Reply {
        let ghost = self
            .discover
            .forecast
            .as_mut()
            .ok_or("Projection interrompue.")?;
        let start = now_ms();
        while !ghost.run(128) {
            if now_ms() - start > 6. {
                return Ok(json!({"waiting":true}));
            }
        }
        let s = &ghost.sortie;
        let mut events = Vec::new();
        for e in s.events.iter().filter(|e| from.is_none_or(|t| e.t_s > t)) {
            if s.solo.is_some() && e.kind.reveals_incident() {
                continue;
            }
            let category = match &e.kind {
                EventKind::Drink { .. }
                | EventKind::Refill { .. }
                | EventKind::RefugeWater { .. } => "water",
                EventKind::Eat { .. } | EventKind::RefugeSupply { .. } => "food",
                EventKind::Meteo(_) | EventKind::Cold => "weather",
                EventKind::Layer { .. } | EventKind::Gesture { .. } => "gear",
                EventKind::Alert(_) => "warning",
                EventKind::Arrival => "finish",
                _ => continue,
            };
            let (text, code) = if let EventKind::Alert(kind) = e.kind {
                let text = match kind {
                    pyren3d_terrain::sortie::sim::AlertKind::GearMissing { .. } => s
                        .gear_stop
                        .map(|block| block.detail(s.rt.gear.as_ref()))
                        .unwrap_or_else(|| alert_question(kind).to_string()),
                    _ => alert_question(kind).to_string(),
                };
                (text, kind.key())
            } else {
                let code = match e.kind {
                    EventKind::Refill { .. } | EventKind::RefugeWater { .. } => "refill",
                    _ => "",
                };
                (event_label(&e.kind).unwrap_or_default(), code)
            };
            let sample = s.samples.get(e.t_s.saturating_sub(1) as usize);
            let d = if e.t_s == 0 {
                0.
            } else {
                sample.map_or(s.cursor_d, |q| q.d)
            };
            events.push(json!({"kind":category,"code":code,"text":text,"seconds":e.t_s,"m":d}));
        }
        if let Some(reason) = s.rt.resilience.retired {
            events.push(json!({"kind":"warning","code":"withdrawal",
                "text":format!("Abandon simulé · {}", reason.label()),
                "seconds":s.clock_s,"m":s.cursor_d}));
        }
        let q = s.samples.last();
        let weather = from.map(|start| hud::forecast_weather(s, start));
        let (sum, n) = s
            .samples
            .iter()
            .skip(from.unwrap_or(0) as usize)
            .filter(|q| q.moving)
            .fold((0., 0usize), |(sum, n), q| {
                (sum + hud::effort(s, q.hr), n + 1)
            });
        let mean = sum / n.max(1) as f64;
        let a = &s.rt.engine.athlete;
        let mean_hr = a.hr_rest + mean * (a.hr_max - a.hr_rest);
        let preparation = from.is_none().then(|| {
            let projection = &self.layout.projection;
            let mut summary = s.solo_forecast().unwrap_or_else(|| {
                let night = pyren3d_terrain::trail_mode::daylight::night_seconds(
                    s.setup.start_unix_s,
                    s.clock_s,
                    projection.center_lat_deg,
                    projection.center_lon_deg,
                );
                json!({"night":night})
            });
            // Sample the same weather as the ghost at its actual altitude each minute.
            let (mut wet, mut wind, mut cold, mut heat) = (false, false, false, false);
            for (i, sample) in s.samples.iter().enumerate().step_by(60) {
                if let Some(c) = s.setup.weather.at_position(
                    s.setup.start_unix_s + i as f64,
                    [sample.x, sample.y, sample.h],
                ) {
                    wet |= c.precipitating;
                    wind |= c.gust_mps * 3.6 >= 30. || c.wind_kmh() >= 30.;
                    cold |= c.t_c <= 0.;
                    heat |= c.t_c >= 25.;
                }
            }
            let steep = s.samples.iter().any(|q| q.moving && q.slope <= -0.08);
            summary["steep"] = json!(steep);
            summary["wet"] = json!(wet);
            summary["wind"] = json!(wind);
            summary["cold"] = json!(cold);
            summary["heat"] = json!(heat);
            summary
        });
        let metrics = (from.is_none() && s.arrived && !s.partial).then(|| s.solo_metrics());
        let mut reply = json!({"metrics":metrics,"preparation":preparation,"weather":weather,"events":events,"seconds":s.clock_s,"moving":n,"arrived":s.arrived && !s.partial,
            "distance":s.cursor_d, "plan":s.food_plan(),
            "water":s.rt.hydration.as_ref().map_or(0.,|h|h.water_left_l()),
            "energy":q.map_or(100.,|q|q.glycogen_frac*100.),
            "mean":mean,"zone":s.rt.engine.cardiac_zone(mean_hr)});
        // The planner can link to the relevant controls without parsing alert text.
        // A blocked step can also require a different model of an item already packed.
        if from.is_none() {
            if let Some(block) = s.gear_stop {
                let keys = block.missing.items().iter().map(|item| item.key());
                reply["missing"] = json!(keys.collect::<Vec<_>>());
            }
            if let Some(cause) = s.rt.resilience.retired {
                reply["withdrawal"] = json!(match cause {
                    Cause::Water => "water",
                    Cause::Energy => "energy",
                    Cause::Gut => "gut",
                    Cause::Exhaustion => "exhaustion",
                    Cause::Hypothermia => "hypothermia",
                });
            }
        }
        self.discover.forecast = None;
        Ok(reply)
    }

    fn course_routes(&self) -> Reply {
        let d = &self.discover;
        let net = d.net.as_ref().ok_or("Réseau indisponible.")?;
        let mut starts = net
            .starts
            .iter()
            .map(|&i| {
                let p = &net.places[i];
                let n = net.graph.nodes[net.node_of(i).expect("a start is anchored")];
                json!({"id":p.id,"name":p.name,"catalogue":net.is_catalogue_start(i),"type":p.kind.key(),"x":n.x,"y":n.y})
            })
            .collect::<Vec<_>>();
        let [x, y] = self.discover_position();
        starts.push(json!({"id":dui::POSITION_START,"name":"Position actuelle","x":x,"y":y}));
        let places=net.destinations.iter().enumerate().map(|(id,p)|{
            let n=net.graph.nodes[p.node];
            json!({"id":id,"name":p.name,"kind":p.kind.key(),"x":n.x.round(),"y":n.y.round(),"alt":p.altitude_m})
        }).collect::<Vec<_>>();
        let routes=d.routes.iter().enumerate().map(|(index,r)|{
            let gear=d.gear.get(index);
            let refs=d.refuges.get(index);
            json!({"index":index,"key":route_key(r),"name":r.name,"dest":r.dest_name,"custom":r.id==usize::MAX,
            "destId":net.route_destination_id(r),
            "kind":r.kind.key(),"type":r.kind.label(),"target":r.dest_kind.key(),
            "m":r.distance_m.round(),"up":r.ascent_m.round(),"down":r.descent_m.round(),"max":r.max_altitude_m.round(),
            "seconds":r.time.seconds.round(),"source":r.time.source.key(),"grade":r.difficulty.grade().unwrap_or("NC"),
            "gradeName":r.difficulty.name(),
            "water":d.water.get(index).map_or(0, |w|w.points),"uncertain":d.water.get(index).map_or(0,|w|w.non_guaranteed),
            "refuges":refs.map(|r|&r.open),"unverified":refs.map(|r|&r.unverified),
            "needs":gear.map(|g|g.missing_items(&MaterielSac::default()).iter().map(|i|i.key()).collect::<Vec<_>>()),
            "warning":gear.and_then(|g|g.badge())})
        }).collect::<Vec<_>>();
        let start = match d.start {
            Start::Place(i) => net.places[i].id.as_str(),
            Start::Position => dui::POSITION_START,
            _ => "",
        };
        let grid = self.course_grid();
        Ok(
            json!({"start":start,"starts":starts,"places":places,"routes":routes,"grid":grid,"waterLoaded":self.water.loaded}),
        )
    }
}
