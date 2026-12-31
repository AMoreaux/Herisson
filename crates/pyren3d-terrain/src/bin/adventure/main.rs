//! Authoritative Aventure. Commands from the viewer are targets, never
//! coordinates to assign, metrics, rewards, a seed, or a proposed result.
//! Only the authenticated host supplies the saved state and wall clock.
mod step;
mod traverse;
mod version;
mod world;
use pyren3d_terrain::sortie::sim::SimWeather;
use pyren3d_terrain::{
    aventure::climate,
    aventure::{self, pack::Pack, Checkpoint, Journey, ALTITUDE_REVISION},
    aventure_atlas::{
        distance,
        records::{self, Reading},
        Atlas, Book,
    },
    physio::{
        materiel::{Ground, Winter},
        model::{Conditions, Modifiers, Surface},
        params::Params,
    },
    ravitaillement::saisons::Etat,
    sortie::sim::{ManualInput, Phase, Sortie},
    weather,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io::{self, BufRead};
use version::{Simulation, PROTOCOL};
use world::World;

type Point = [f64; 2];
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Belay {
    anchor: String,
    since: i64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Batch {
    protocol: u16,
    trip: String,
    now: i64,
    #[serde(rename = "previousAt")]
    previous_at: Option<i64>,
    #[serde(rename = "weather")]
    _legacy_weather: Option<String>,
    previous: Option<String>,
    // Both come only from the private, locked transfer and summit ledgers.
    inventory: Option<Pack>,
    award: Option<Value>,
    team: u8,
    belay: Option<Belay>,
    roster: String,
    line: Option<String>,
    inputs: Vec<Input>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, untagged)]
enum Input {
    Walk {
        aim: Point,
        effort: u8,
        boost: bool,
    },
    Ferrata {
        sacs: bool,
        effort: u8,
    },
    Rock {
        rock: aventure::RockAction,
        effort: u8,
    },
    Rest {
        rest: f64,
    },
    Action {
        action: Value,
    },
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct State {
    #[serde(default, deserialize_with = "Simulation::present")]
    simulation: Option<Simulation>,
    #[serde(default)]
    altitude_revision: u8,
    trip: String,
    at: Point,
    book: Book,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    traverse: Option<traverse::Traverse>,
    journey: Journey,
    pack: Pack,
    snapshot: Checkpoint,
    roster: String,
    // Any membership change invalidates existing legs, even a swap
    // between climbers that temporarily leaves the headcount unchanged.
    changed_at: i64,
    departure: i64,
    slope: pyren3d_terrain::trail_mode::speed::SlopeSmoother,
}

fn simulate(w: &World, b: Batch) -> Result<Value, String> {
    simulate_with(w, b, |now| {
        let scene = climate::game_time(now);
        (scene, climate::simulation(scene))
    })
}

// The week-long regression fixture uses a controlled sky to compare shelters.
fn simulate_with(
    w: &World,
    b: Batch,
    conditions: impl Fn(f64) -> (f64, SimWeather),
) -> Result<Value, String> {
    if b.protocol != PROTOCOL {
        return Err("Version du protocole Aventure incompatible.".into());
    }
    if b.inputs.len() > 96 || !(1..=4).contains(&b.team) || b.now <= 0 {
        return Err("Envoi invalide.".into());
    }
    let (at_s, weather) = conditions(b.now as f64 / 1000.);
    let (mut s, mut run) = if let Some(previous) = b.previous {
        let mut s: State = serde_json::from_str(&previous).map_err(|_| "Reprise impossible.")?;
        w.simulation.check(s.simulation.as_ref())?;
        s.journey.resume_progression();
        s.at = s.book.resume_position(s.at);
        s.simulation.get_or_insert_with(|| w.simulation.clone());
        let mut run = aventure::restore(s.snapshot.clone(), at_s, weather.clone())
            .ok_or("État vérifié expiré.")?;
        if s.journey
            .resume_ground(&mut run, s.altitude_revision, |x, y| {
                w.walking_height([x, y])
            })?
        {
            s.slope.reset();
        }
        s.altitude_revision = ALTITUDE_REVISION;
        if let Some(inventory) = b.inventory {
            if !s.pack.same_camp_activity(&inventory) {
                return Err("Le bivouac ne correspond plus à la partie.".into());
            }
            s.pack = inventory;
        }
        s.pack.resume_inventory(&mut run)?;
        if !s.journey.rest_matches(&s.pack) {
            return Err("Le couchage ne correspond plus au repos en cours.".into());
        }
        // Also upgrade a question opened before verified episode IDs existed.
        s.journey.bind_incident(&s.trip, &s.pack);
        if let Some(award) = b.award {
            s.accept_party(w, &run, &award)?;
        }
        (s, run)
    } else {
        let at = match b.line.as_deref() {
            Some(records::HOSPICE) => records::HOSPICE_POS,
            Some(records::PARKING) => w.parking,
            Some(records::TRAILHEAD) => records::TRAILHEAD_POS,
            Some(records::FINAL_BEND) => records::FINAL_BEND_POS,
            _ => return Err("Rejoins un point de départ de l’aventure.".into()),
        };
        let run = aventure::start([at[0], at[1], w.z(at)?], at_s, weather.clone());
        (
            State {
                simulation: Some(w.simulation.clone()),
                altitude_revision: ALTITUDE_REVISION,
                trip: b.trip.clone(),
                at,
                book: Book::default(),
                traverse: None,
                journey: Journey::new_adventure(),
                pack: Pack::default(),
                snapshot: aventure::save(&run, &Default::default()),
                roster: b.roster.clone(),
                changed_at: 0,
                departure: 0,
                slope: Default::default(),
            },
            run,
        )
    };
    if s.traverse.as_ref().is_some_and(|t| t.team() != b.team) || s.roster != b.roster {
        s.traverse = None;
    }
    if s.roster != b.roster {
        s.changed_at = if run.rt.session.distance_m > 0. {
            b.now
        } else {
            0
        };
        s.roster = b.roster;
    }
    let mut time = b.now as f64;
    let cost = |c: &Input| match c {
        Input::Walk { .. } | Input::Ferrata { .. } | Input::Rock { .. } => 1000. / aventure::SPEED,
        Input::Rest { rest } => rest * 1000.,
        _ => 0.,
    };
    // Validate the entire time budget even when an incident defers a rest.
    if b.inputs.iter().any(|input| cost(input) < 0.) {
        return Err("Durée invalide.".into());
    }
    let duration = b.inputs.iter().map(cost).sum::<f64>();
    if !duration.is_finite() || !(0. ..=15000.).contains(&duration) {
        return Err("Durée invalide.".into());
    }
    time -= duration;
    // Both endpoints come from the host journal. Exclude the current batch
    // and leave display-only reads free of simulated recovery.
    let mut finished_rest = false;
    if let Some(at) = b.previous_at.filter(|&at| at > 0 && !b.inputs.is_empty()) {
        if s.journey.resting() {
            finished_rest = s.advance_rest(
                &mut run,
                at as f64 / 1000. ..time / 1000.,
                &conditions,
                &b.trip,
            )?;
        } else {
            s.journey
                .recover_absence(&mut run, (time - at as f64) / 1000., s.book.indoors);
        }
    }
    let mut proofs = Vec::new();
    let mut positions = Vec::new();
    let mut consumed = 0;
    let mut orders = b.inputs.into_iter();
    let mut previous_aim = None;
    for input in orders.by_ref() {
        // Never answer on behalf of the player. A newly opened question
        // must be committed before any answer or subsequent movement.
        if s.journey.waiting()
            && !matches!(&input, Input::Action { action } if action["op"] == "decide")
        {
            return Err("Choisis comment réagir à l’imprévu.".into());
        }
        consumed += 1;
        time += cost(&input);
        let now = time / 1000.;
        let ms = time.round() as i64;
        let (scene, weather) = conditions(now);
        aventure::refresh(&mut run, scene, weather);
        run.on_trail_bed =
            !s.journey.on_climb() && w.walking_paths().bed(s.at[0], s.at[1]).is_some();
        s.journey
            .prepare_with_pack(&mut run, &s.pack, usize::from(b.team));
        // Older viewers also send stationary ticks at the hut. These cost
        // their ordinary wall time, already excluded from the gap above.
        let input = match (input, s.journey.rest_remaining()) {
            (Input::Walk { aim, effort, .. }, Some(remaining))
                if s.book.indoors && effort <= 100 && distance(aim, s.at) <= 5. =>
            {
                Input::Rest {
                    rest: remaining.min(1. / aventure::SPEED),
                }
            }
            (input, _) => input,
        };
        match input {
            Input::Walk { .. } | Input::Ferrata { .. } | Input::Rock { .. } => {
                let before = s.journey.walk_totals().active_s;
                let climb = match input {
                    Input::Ferrata { sacs, effort } => {
                        Some((aventure::ClimbOrder::Sacs(sacs), effort))
                    }
                    Input::Rock { rock, effort } => {
                        Some((aventure::ClimbOrder::Rock(rock), effort))
                    }
                    _ => None,
                };
                if let Some((order, effort)) = climb {
                    if effort > 100 || s.book.indoors {
                        return Err("Accès à la voie invalide.".into());
                    }
                    run.rt.control.set_intensity(effort);
                    let anchor = b
                        .belay
                        .as_ref()
                        .filter(|grant| b.team > 1 && ms >= grant.since)
                        .map(|grant| grant.anchor.as_str());
                    let result =
                        s.journey
                            .step_with_belay(&mut run, &mut s.pack, order, false, anchor)?;
                    s.at = [result.position[0], result.position[1]];
                    s.slope.reset();
                } else if let Input::Walk { aim, effort, boost } = input {
                    if s.journey.on_climb() {
                        return Err("Termine le passage technique.".into());
                    }
                    // A few millimetres of aim jitter against a wall are
                    // not a partner rounding a bend. Use the arrival tolerance.
                    let advancing = previous_aim.is_some_and(|p| distance(p, aim) > 0.05);
                    s.walk(w, &mut run, aim, effort, boost, advancing)?;
                    previous_aim = Some(aim);
                }
                if s.departure == 0 && run.rt.session.distance_m > 0. {
                    s.departure = (time - 1000. / aventure::SPEED).round() as i64;
                }
                if let Some(trek) = &mut s.traverse {
                    if s.journey.walk_totals().active_s > before {
                        trek.moved(ms);
                    }
                }
                s.observe(w, &run, now, b.team);
            }
            Input::Rest { rest } => {
                if !rest.is_finite()
                    || !(0. ..=15.).contains(&rest)
                    || (!s.journey.resting() && !finished_rest)
                {
                    return Err("Repos invalide.".into());
                }
                // Compatibility with short, paid batches. The alarm may have
                // fired between the last acknowledged frame and this one.
                if s.journey.resting() {
                    finished_rest =
                        s.advance_rest(&mut run, now - rest..now, &conditions, &b.trip)?;
                }
            }
            Input::Action { action } if action["op"] == "wake" => {
                if s.journey.resting() {
                    s.journey.wake(&mut run)?;
                } else if !finished_rest {
                    return Err("Aucun repos en cours.".into());
                }
                finished_rest = false;
            }
            Input::Action { action } if action["op"] == "rest-finished" => {
                // A notification never grants time. A client can reach the
                // alarm just before the host due to network latency.
                if s.journey.resting() {
                    return Err("Réveil en attente du serveur.".into());
                }
                if !finished_rest {
                    return Err("Aucun repos en cours.".into());
                }
                finished_rest = false;
            }
            Input::Action { action } if action["op"] == "traverse-start" => {
                if s.journey.resting() || s.pack.busy_s() > 0 || !s.journey.climb_allows("pin") {
                    return Err("Action en cours.".into());
                }
                s.start_traverse(w, &action, b.team, ms)?;
            }
            Input::Action { action } if action["op"] == "traverse-clear" => s.traverse = None,
            Input::Action { action } => s.action(w, &mut run, &action)?,
        }
        if run.phase == Phase::Ended {
            return Err("Secours nécessaire.".into());
        }
        if b.team > 1 {
            positions.push(json!([ms, s.at[0], s.at[1]]));
        }
        s.drain(w, ms, b.team, &mut proofs);
        if s.journey.waiting() {
            s.journey.bind_incident(&s.trip, &s.pack);
            break;
        }
    }
    let deferred_ms = orders.map(|input| cost(&input)).sum::<f64>();
    s.snapshot = aventure::save(&run, &Default::default());
    let saved = serde_json::to_string(&s).map_err(|_| "État illisible.")?;
    Ok(
        json!({"protocol":PROTOCOL,"saved":saved,"inventory":s.pack,"positions":positions,"proofs":proofs,"duration":duration,
        "deferredMs":deferred_ms,"display":{"consumed":consumed,"position":s.at,"seconds":run.clock_s,"distance":run.rt.session.distance_m,
            "traverseTeam":s.traverse.as_ref().map(|t|t.team()),
            "traverseFinished":proofs.iter().any(|p| p["result"]["kind"]=="traverse"),
            "relay":s.journey.belay_anchor(&run, &s.pack),"team":b.team,"drops":s.journey.drops,"achievements":s.journey.achievements(),"disciplines":s.journey.discipline_totals(),"rest":s.journey.rest_info(),
            "at":s.book.shelter_access(&w.atlas,s.at).map(|site|&site.id),"incident":s.journey.incident(),
            "equipment":{"harness":s.pack.harness_on(),
                "rope":u8::from(s.pack.has_rope())},"live":run.wx_now().is_some()}}),
    )
}

impl State {
    fn advance_rest(
        &mut self,
        run: &mut Sortie,
        interval: std::ops::Range<f64>,
        conditions: impl Fn(f64) -> (f64, SimWeather),
        trip: &str,
    ) -> Result<bool, String> {
        let sleep = self.journey.sleeping();
        let finished = self.journey.advance_rest(
            run,
            &mut self.pack,
            &mut self.book,
            interval,
            conditions,
            |_| {},
        )?;
        if run.phase == Phase::Ended {
            return Err("Secours nécessaire.".into());
        }
        if sleep && finished {
            self.trip = trip.into();
            self.departure = 0;
            self.changed_at = 0;
            self.slope.reset();
        }
        Ok(finished)
    }

    fn drain(&mut self, w: &World, ms: i64, team: u8, proofs: &mut Vec<Value>) {
        let rows = self.book.records.take_results();
        let complete = self.traverse_result(&w.atlas);
        for r in rows.as_array().into_iter().flatten().chain(complete.iter()) {
            let c = &r["conditions"];
            let Some(mut first) = r["at"].as_i64().map(|t| t * 1000) else {
                continue;
            };
            // The start of a traverse can predate the current outing.
            if let Some(departure) = r["departureMs"].as_i64() {
                first = departure;
            } else if (first - self.departure).abs() < 1000 {
                first = self.departure;
            }
            if c["changed"] != false
                || c["team"] != team
                // Traverses are bound to the exact roster at the start
                // command, including a party formed in this very batch.
                || (r["kind"] != "traverse" && first < self.changed_at)
                || (team > 1 && r["kind"] != "summit" && r["kind"] != "traverse")
            {
                continue;
            }
            let mut checks = vec![r["from"].clone()];
            checks.extend(r["via"].as_array().into_iter().flatten().cloned());
            checks.push(r["to"].clone());
            let visited = w
                .atlas
                .sites
                .iter()
                .filter(|p| self.journey.visited(&p.id))
                .count();
            proofs.push(
                json!({"rules":w.simulation.rules,"terrain":w.simulation.terrain,"start":"replayed-v1",
                "catalogue":w.simulation.catalogue,
                "members":team,"weather":if c["partial"]==true {"partial"} else {"massif"},
                "checks":checks,"ticks":r["seconds"],"visited":visited,"result":r,
                "firstDepartureMs":first,"lastArrivalMs":ms}),
            );
        }
    }

    fn accept_party(&mut self, w: &World, run: &Sortie, award: &Value) -> Result<(), String> {
        let mut party = aventure::Party::default();
        party.update(award);
        let id = party.approved().ok_or("Reçu de cordée incomplet.")?;
        let site = w.atlas.get(id).ok_or("Sommet non reconnu.")?;
        if self.journey.approve_arrival(run, &party, id) {
            if party.required(id) {
                self.journey.visit(
                    run,
                    id,
                    &site.name,
                    site.family,
                    site.altitude.unwrap_or(0.),
                    site.iconic,
                    false,
                );
            }
            self.journey.collective(run, id, party.partners());
        }
        Ok(())
    }

    fn action(&mut self, w: &World, run: &mut Sortie, a: &Value) -> Result<(), String> {
        let op = a["op"].as_str().ok_or("Action invalide.")?;
        let hut = self
            .book
            .shelter_access(&w.atlas, self.at)
            .filter(|h| h.guarded());
        let hot = hut.and_then(|s| s.hut.as_ref()).is_some_and(|h| {
            matches!(climate::service(h, run.scene_unix_s()), Etat::Ouvert { .. })
        });
        if !self.journey.climb_allows(op)
            || self.journey.resting()
            || (op != "decide" && (self.journey.waiting() || self.pack.busy_s() > 0))
        {
            return Err("Action en cours.".into());
        }
        match op {
            "enter" | "exit" if !self.pack.camped() => {
                self.book.cross_door(&w.atlas, self.at, op == "enter")?;
                if self.book.indoors {
                    let site = self
                        .book
                        .shelter_access(&w.atlas, self.at)
                        .ok_or("Refuge introuvable.")?;
                    self.journey.enter_hut(run, &mut self.pack, &site.id)?;
                }
            }
            "pin" => {
                let id = a["id"].as_str().ok_or("Objectif manquant.")?;
                if !matches!(id, "" | "isard" | "dplus1500") && w.atlas.get(id).is_none() {
                    return Err("Objectif inconnu.".into());
                }
                self.journey.set_expedition(id, hut.is_some())?;
            }
            "decide" => self.journey.decide(
                run,
                &mut self.pack,
                a["choice"].as_str().ok_or("Choix manquant.")?,
            )?,
            "fold" => self.pack.camp_action(run, a, false, None)?,
            "pitch" => self.pack.camp_action(
                run,
                a,
                self.book.shelter_at(&w.atlas, self.at).is_some(),
                Some(&w.camp_ground(self.at, &|p| w.height(p))),
            )?,
            "blanket" => self.journey.use_blanket(run, &mut self.pack)?,
            "camp-nap" => self
                .journey
                .begin_camp_nap(&self.pack, a["id"].as_str().ok_or("Choisis un abri.")?)?,
            "camp-sleep" => self
                .journey
                .begin_camp_sleep(&self.pack, a["id"].as_str().ok_or("Choisis un abri.")?)?,
            "sleep" | "nap" | "half-board" | "solidarity" => self.journey.hut_service(
                run,
                op,
                self.book
                    .shelter_access(&w.atlas, self.at)
                    .filter(|_| !self.pack.camped())
                    .map(|s| s.guarded()),
                hot,
                &a["hours"],
            )?,
            "fill" if hut.is_none() => {
                let untrusted = w
                    .water(self.at)
                    .map(|s| !s.potable)
                    .or_else(|| w.river(self.at).then_some(true))
                    .ok_or("Rejoins un point d’eau.")?;
                self.pack.fill_at_source(run, untrusted)?;
            }
            "school-kit" | "buy" | "move" | "equip-plan" | "save" | "load" | "light"
            | "battery" | "lantern-on" | "lantern-off" | "lantern-charge" | "cook" | "eat"
            | "drink" | "cup" | "fill" => self.pack.perform(
                run,
                &mut self.journey,
                None,
                hut.map(|h| h.id.as_str()),
                hot,
                a,
            )?,
            _ => return Err("Commande non reconnue.".into()),
        }
        Ok(())
    }
}

fn main() -> Result<(), String> {
    let w = World::load(std::path::Path::new("data/tiles/maladeta"))?;
    // Only the worker transport is framed. Count every line, including
    // invalid orders, so a delayed reply cannot satisfy a later request.
    let worker = std::env::args().nth(1).as_deref() == Some("--worker");
    for (index, line) in io::stdin().lock().lines().map_while(Result::ok).enumerate() {
        let response = serde_json::from_str(&line)
            .map_err(|_| "Commande illisible.".to_owned())
            .and_then(|batch| simulate(&w, batch))
            .unwrap_or_else(|e| json!({"protocol":PROTOCOL,"error":e}));
        if worker {
            println!(r#"{{"sequence":{},"reply":{response}}}"#, index + 1);
        } else {
            println!("{response}");
        }
    }
    Ok(())
}

#[cfg(test)]
mod camp_tests;

#[test]
#[ignore = "requires generated data/tiles/maladeta"]
fn refuge_replay_requires_entry_preserves_position_and_locks_services_on_exit() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../data/tiles/maladeta");
    let world = World::load(&dir).unwrap();
    let hut = world
        .atlas
        .get(pyren3d_terrain::aventure_atlas::FIRST_HUT)
        .unwrap();
    let at = hut.door().unwrap();
    assert!(distance(at, *records::HOSPICE_ACCESS.last().unwrap()) < 0.01);
    assert!((80.0..82.0).contains(&distance(at, records::HOSPICE_POS)));
    let mut run = aventure::start(
        [at[0], at[1], world.z(at).unwrap()],
        1_798_675_200.,
        SimWeather::None,
    );
    let mut state = State {
        simulation: Some(world.simulation.clone()),
        altitude_revision: ALTITUDE_REVISION,
        trip: "refuge".into(),
        at,
        book: Book::default(),
        traverse: None,
        journey: Journey::default(),
        pack: Pack::default(),
        snapshot: aventure::save(&run, &Default::default()),
        roster: String::new(),
        changed_at: 0,
        departure: 0,
        slope: Default::default(),
    };
    state
        .book
        .walk(&world.atlas, at, 0, |p| world.height(p), |_| true);
    // A partially used lantern can only be recharged inside the refuge.
    let mut drops = 5000;
    for id in ["sac-rando-20", "lanterne-poche"] {
        state
            .pack
            .apply(
                &mut run,
                &mut drops,
                Some(&hut.id),
                false,
                &json!({"op":"buy","id":id}),
            )
            .unwrap();
    }
    let mut inventory = serde_json::to_value(&state.pack).unwrap();
    inventory["stock"]["lanterne-poche"]["spent"] = json!(3600);
    state.pack = serde_json::from_value(inventory).unwrap();
    let charge = json!({"op":"lantern-charge","id":"lanterne-poche"});
    assert!(state.action(&world, &mut run, &charge).is_err());
    let nap = json!({"op":"nap"});
    assert!(state.action(&world, &mut run, &nap).is_err());
    run.rt.fatigue.thermal = 0.6;
    state
        .action(&world, &mut run, &json!({"op":"enter"}))
        .unwrap();
    assert_eq!(run.rt.fatigue.thermal, 0.);
    assert_eq!(state.pack.count("chaussures-sentier"), 1);
    assert_eq!(state.pack.count("sac-rando-20"), 1);
    assert_eq!(state.pack.count("ceinture-trail-2"), 0);
    assert_eq!(state.pack.busy_s(), 0);
    let mut state: State = serde_json::from_slice(&serde_json::to_vec(&state).unwrap()).unwrap();
    state
        .walk(&world, &mut run, [at[0] + 5., at[1]], 65, false, false)
        .unwrap();
    assert!(pyren3d_terrain::aventure_atlas::distance(state.at, at) < 1e-8);
    assert_eq!(run.rt.session.distance_m, 0.);
    let plan = state
        .pack
        .proposal(&run, &json!({}), &json!({}), false, true, false);
    let equip = json!({"op":"equip-plan","layout":plan["layout"]});
    state.action(&world, &mut run, &equip).unwrap();
    state.action(&world, &mut run, &charge).unwrap();
    assert!(state.action(&world, &mut run, &charge).is_err());
    state.action(&world, &mut run, &nap).unwrap();
    let exit = json!({"op":"exit"});
    assert!(state.action(&world, &mut run, &exit).is_err());
    assert!(state.journey.rest_frame(&mut run, 1200. / aventure::SPEED));
    state.action(&world, &mut run, &exit).unwrap();
    assert!(state.action(&world, &mut run, &equip).is_err());
    assert!(state.action(&world, &mut run, &nap).is_err());
}
