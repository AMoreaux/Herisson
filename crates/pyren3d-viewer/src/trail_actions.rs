//! Local gestures for live Course runs and race broadcasts. Read successful
//! events once, regardless of which control or automatic policy caused them.
use pyren3d_terrain::{
    aventure::pack::{Pack, StorageAction, StorageGesture},
    physio::{materiel::Gesture, nutrition::Form},
    sortie::sim::{EventKind, Phase, Sortie},
};
use std::collections::VecDeque;
use StorageGesture::*;

#[derive(Default)]
pub(crate) struct TrailActions {
    // Refuge events are inserted at the start of the stop once it finishes.
    // Count those separately so they cannot make a later snack play twice.
    seen: [usize; 2],
    clock: Option<u32>,
    water: [Option<f64>; 2],
    pending: VecDeque<Cue>,
    playing: Option<(Cue, f32)>,
}

// Clothing and gear orders can be cancelled without a new log entry.
#[derive(Clone, Copy)]
struct Cue {
    at: u32,
    action: StorageAction,
    gear: Option<Gesture>,
    layer: Option<(usize, bool)>,
}

impl Cue {
    fn valid(self, run: &Sortie) -> bool {
        if let Some(gesture) = self.gear {
            return run.rt.gear.as_ref().is_some_and(|g| {
                g.current.is_some_and(|(active, _)| active == gesture)
                    || g.queue.contains(&gesture)
                    || !gesture.useful(g.equip)
            });
        }
        if let Some((index, worn)) = self.layer {
            return run
                .rt
                .thermal
                .as_ref()
                .and_then(|t| t.layers.get(index))
                .is_some_and(|l| l.worn == worn);
        }
        true
    }
}

impl TrailActions {
    /// Real seconds even during autoplay. Do not replay old orders when the
    /// model loads, a run is restored or a hidden animation becomes visible.
    pub fn sample(&mut self, run: &Sortie, dt: f32, enabled: bool) -> Option<(StorageAction, f32)> {
        let seen = self.seen.iter().sum::<usize>();
        let rewound = self.clock.is_none_or(|t| run.clock_s < t);
        let reset = rewound
            || run.events.len() < seen
            || matches!(run.phase, Phase::Ready | Phase::Ended)
            || run.setup.ghost
            || !enabled;
        self.clock = Some(run.clock_s);
        if reset {
            self.pending.clear();
            self.playing = None;
        }
        if run.events.len() != seen || rewound {
            let water = flask_levels(run);
            let mut cursor = [0; 2];
            for (i, event) in run.events.iter().enumerate() {
                let group = usize::from(matches!(
                    event.kind,
                    EventKind::RefugeSupply { .. }
                        | EventKind::RefugeWater { .. }
                        | EventKind::Nap { .. }
                ));
                cursor[group] += 1;
                if reset || cursor[group] <= self.seen[group] {
                    continue;
                }
                let Some(action) = self.action(run, i, water) else {
                    continue;
                };
                // A single equipment command can schedule several changes
                // with distinct future start times. Keep the most recent
                // burst small, even after a jump in accelerated playback.
                if self.pending.len() == 4 {
                    self.pending.pop_front();
                }
                let at = self.pending.partition_point(|cue| cue.at <= event.t_s);
                let (gear, layer) = match event.kind {
                    EventKind::Gesture { gesture, .. } => (Some(gesture), None),
                    EventKind::Layer { index, worn, .. } => (None, Some((index, worn))),
                    _ => (None, None),
                };
                let cue = Cue {
                    at: event.t_s,
                    action,
                    gear,
                    layer,
                };
                self.pending.insert(at, cue);
            }
            self.seen = cursor;
            self.water = water;
        }
        if run.phase == Phase::Running {
            self.pending.retain(|cue| cue.valid(run));
            if let Some((cue, progress)) = &mut self.playing {
                let seconds = match cue.action.gesture {
                    Drink | Cup => 1.85,
                    Eat => 1.65,
                    _ => 2.15,
                };
                *progress += dt.max(0.) / seconds;
                if *progress >= 1. || !cue.valid(run) {
                    self.playing = None;
                }
            }
            if self.playing.is_none()
                && self
                    .pending
                    .front()
                    .is_some_and(|cue| cue.at <= run.clock_s)
            {
                self.playing = self.pending.pop_front().map(|cue| (cue, 0.));
            }
        }
        self.playing.map(|(cue, progress)| (cue.action, progress))
    }

    fn action(&self, run: &Sortie, i: usize, water: [Option<f64>; 2]) -> Option<StorageAction> {
        let event = &run.events[i];
        let flask = |gesture| {
            // The race vest fills the right pocket first. Prefer the actual
            // unit that changed rather than guessing from the last sip.
            if gesture == Drink
                && (water[0].is_none()
                    || (water == self.water
                        && run
                            .rt
                            .hydration
                            .as_ref()
                            .is_some_and(|h| h.stock.iter().any(|r| r.contenance_l > 0.8))))
            {
                return action(Drink, RESERVOIR, "hose", None);
            }
            let (slot, hand) = match water {
                [None, _] => ("bag", Some(1)),
                [_, Some(v)] if self.water[1].is_some_and(|old| v != old) => ("pocket", Some(0)),
                _ => ("flaskright", Some(1)),
            };
            let id = if water[0].is_none() { RESERVOIR } else { FLASK };
            action(gesture, id, slot, hand)
        };
        Some(match &event.kind {
            EventKind::Drink { l, .. } if *l > 0. => {
                // A cup at a station goes straight into fluid balance.
                if run.station.is_none()
                    && run.events.get(i + 1).is_some_and(|next| {
                        next.t_s == event.t_s && matches!(next.kind, EventKind::Station(_))
                    })
                {
                    action(Cup, "", "cup", Some(1))
                } else {
                    flask(Drink)
                }
            }
            // serve_station has no typed fruit event. Only its receipt means
            // the fruit was eaten, not the plan or the digestive refusal.
            EventKind::Station(receipt) if receipt == "Banane · 20 g de glucides" => {
                action(Eat, "banane", "cup", Some(0))
            }
            EventKind::Refill { .. } | EventKind::RefugeWater { units: 1.., .. } => flask(Fill),
            EventKind::Eat { item, g, .. } => {
                let portion = run.rt.fuel.stock.get(*item).map(|p| p.portion);
                if portion.is_some_and(|p| p.dilution_l > 0.) {
                    StorageAction {
                        target: if water[0].is_none() { RESERVOIR } else { FLASK },
                        ..action(Mix, "maurten-drink-mix-160", "shortleft", Some(0))
                    }
                } else if *g > 0. {
                    let id = match portion.map(|p| p.form) {
                        Some(Form::Puree) => "baouw-puree-energetique-mangue-passion-gingembre",
                        Some(Form::Solid) => BAR,
                        _ => "maurten-gel-100",
                    };
                    action(Eat, id, "shortleft", Some(0))
                } else {
                    return None;
                }
            }
            EventKind::RefugeSupply {
                articles,
                carried_g,
                ..
            } if *articles > 0 => {
                // g includes carbs packed for later. Only the portions
                // already removed from the newly added rows were eaten.
                let eaten = run
                    .rt
                    .fuel
                    .stock
                    .iter()
                    .rev()
                    .take(*articles as usize)
                    .any(|s| s.left < s.packed);
                if eaten {
                    action(Eat, BAR, "shortleft", Some(0))
                } else if *carried_g > 0. {
                    transfer(BAR, "shortleft", "hand", true)
                } else {
                    return None;
                }
            }
            EventKind::Layer { worn, .. } => {
                transfer("patagonia-houdini-homme", "jacket", "worn", !worn)
            }
            EventKind::Gesture { gesture, .. } => {
                use Gesture::*;
                let (fallback, dest, stow) = match gesture {
                    Chausser | Dechausser => {
                        ("petzl-leopard-flexlock", "worn", *gesture == Dechausser)
                    }
                    SortirPiolet | RangerPiolet { .. } => {
                        ("petzl-ride-45", "hand", *gesture != SortirPiolet)
                    }
                    SortirBatons | RangerBatons => (
                        "black-diamond-distance-carbon-z-120",
                        "hand",
                        *gesture != SortirBatons,
                    ),
                };
                let id = run
                    .rt
                    .gear
                    .as_ref()
                    .and_then(|gear| gear.sac.get(gesture.item()).copie.reference.as_ref())
                    .and_then(|r| Pack::public_model(&r.id))
                    .map_or(fallback, |m| m.0);
                transfer(id, "strap", dest, stow)
            }
            _ => return None,
        })
    }
}

const FLASK: &str = "salomon-soft-flask-500-42";
const RESERVOIR: &str = "hydrapak-contour-2l";
const BAR: &str = "clif-bar-chocolate-chip";

/// Only the local results screen has the typed event log. Journal keys also
/// cover questions (e.g. "Boire ?"), so they cannot confirm consumption.
/// Reuse the live resolver for the cup, portion form and dilution.
pub(crate) fn replay_cues(run: &Sortie) -> Vec<(u32, &'static str)> {
    let actions = TrailActions::default();
    let water = flask_levels(run);
    run.events
        .iter()
        .enumerate()
        .filter_map(|(i, event)| {
            // The final pack cannot establish when a purchase was eaten.
            if event.t_s > run.clock_s || matches!(event.kind, EventKind::RefugeSupply { .. }) {
                return None;
            }
            let cue = actions.action(run, i, water)?;
            let kind = match cue.gesture {
                Drink => "drink",
                Cup => "cup",
                Mix => "mix",
                Fill => "fill",
                Eat if cue.id == BAR => "bar",
                Eat if cue.id == "banane" => "banana",
                Eat if cue.id == "baouw-puree-energetique-mangue-passion-gingembre" => "puree",
                Eat => "eat",
                Move => match event.kind {
                    EventKind::Gesture { gesture, .. } => match gesture {
                        Gesture::Chausser => "spikes",
                        Gesture::Dechausser => "stow-spikes",
                        Gesture::SortirPiolet => "axe",
                        Gesture::RangerPiolet { .. } => "stow-axe",
                        Gesture::SortirBatons => "poles",
                        Gesture::RangerBatons => "stow-poles",
                    },
                    EventKind::Layer { index, worn, .. } => {
                        let layer = run.rt.thermal.as_ref()?.layers.get(index)?;
                        use pyren3d_terrain::physio::thermique::TypeCouche;
                        if !matches!(
                            layer.type_couche,
                            TypeCouche::Veste | TypeCouche::VesteIsolante
                        ) {
                            return None;
                        }
                        if worn {
                            "jacket"
                        } else {
                            "stow-jacket"
                        }
                    }
                    _ => return None,
                },
                _ => return None,
            };
            Some((event.t_s, kind))
        })
        .collect()
}

/// The broadcast sends only a visual cue for the followed bib. Never
/// deserialize equipment IDs, private journal entries or inventory here.
pub(crate) fn race_gesture(
    value: &serde_json::Value,
    flasks: usize,
) -> Option<(StorageAction, f32)> {
    let kind = value["kind"].as_str()?;
    let progress = value["progress"].as_f64()? as f32;
    if !(0. ..1.).contains(&progress) {
        return None;
    }
    let container = if flasks > 0 { FLASK } else { RESERVOIR };
    let cue = match kind {
        "drink" if flasks == 0 => action(Drink, RESERVOIR, "hose", None),
        "drink" => action(Drink, FLASK, "flaskright", Some(1)),
        "cup" => action(Cup, "", "cup", Some(1)),
        "fill" => action(
            Fill,
            container,
            if flasks > 0 { "flaskright" } else { "bag" },
            Some(1),
        ),
        "banana" => action(Eat, "banane", "cup", Some(0)),
        "eat" => action(Eat, "maurten-gel-100", "shortleft", Some(0)),
        "bar" => action(Eat, BAR, "shortleft", Some(0)),
        "puree" => action(
            Eat,
            "baouw-puree-energetique-mangue-passion-gingembre",
            "shortleft",
            Some(0),
        ),
        "mix" => StorageAction {
            target: container,
            ..action(Mix, "maurten-drink-mix-160", "shortleft", Some(0))
        },
        "light" => action(Light, "", "worn", Some(1)),
        "poles" | "stow-poles" => transfer(
            "black-diamond-distance-carbon-z-120",
            "strap",
            "hand",
            kind == "stow-poles",
        ),
        "axe" | "stow-axe" => transfer("petzl-ride-45", "strap", "hand", kind == "stow-axe"),
        "spikes" | "stow-spikes" => transfer(
            "petzl-leopard-flexlock",
            "strap",
            "worn",
            kind == "stow-spikes",
        ),
        "jacket" | "stow-jacket" => transfer(
            "patagonia-houdini-homme",
            "jacket",
            "worn",
            kind == "stow-jacket",
        ),
        _ => return None,
    };
    Some((cue, progress))
}

fn flask_levels(run: &Sortie) -> [Option<f64>; 2] {
    let mut levels = run
        .rt
        .hydration
        .iter()
        .flat_map(|h| &h.stock)
        .filter(|row| row.contenance_l <= 0.8)
        .flat_map(|row| row.units.iter().copied());
    [levels.next(), levels.next()]
}

fn action(
    gesture: StorageGesture,
    id: &'static str,
    slot: &'static str,
    hand: Option<usize>,
) -> StorageAction {
    StorageAction {
        gesture,
        id,
        slot,
        hand,
        source: slot,
        target: "",
        consuming: matches!(gesture, Drink | Eat | Cup),
        stowing: false,
        total: 0,
        handling: 0,
    }
}

fn transfer(
    id: &'static str,
    slot: &'static str,
    active: &'static str,
    stowing: bool,
) -> StorageAction {
    let (source, target) = if stowing {
        (active, slot)
    } else {
        (slot, active)
    };
    StorageAction {
        source,
        target,
        stowing,
        ..action(Move, id, slot, Some(usize::from(slot == "strap")))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use pyren3d_terrain::{
        physio::{materiel::MaterielSac, profile::Profile, sac::Sac},
        sortie::sim::{realiste_for_with, Event},
    };

    #[test]
    fn broadcast_uses_visual_models_and_rejects_bad_cues() {
        let sample = |kind: &str, progress: f32, flasks: usize| {
            let cue = serde_json::json!({ "kind":kind, "progress":progress });
            race_gesture(&cue, flasks).map(|p| p.0)
        };
        assert_eq!(sample("drink", 0.5, 1).unwrap().id, FLASK);
        assert_eq!(sample("drink", 0.5, 0).unwrap().slot, "hose");
        assert_eq!(sample("mix", 0.4, 2).unwrap().target, FLASK);
        assert_eq!(sample("fill", 0., 1).unwrap().gesture, Fill);
        assert_eq!(sample("banana", 0., 1).unwrap().id, "banane");
        assert!(sample("stow-poles", 0., 1).unwrap().stowing);
        assert!(sample("drink", -0.01, 1).is_none());
        assert!(sample("drink", 1., 1).is_none());
        assert!(sample("missed", 0.4, 1).is_none());
    }

    fn live() -> (Sortie, TrailActions) {
        let profile = Profile::from_local_json(r#"{"mass_kg":68.0,"vo2max":52.0,"hr_max":186.0,"hr_rest":50.0,"age":null,"threshold_hr":null,"threshold_pace_s_per_km":null,"carbs":"normal","carb_stock_g":null,"vo2max_estimated":false,"hr_max_estimated":false,"v":1}"#).unwrap();
        let sac = Sac::from_local_json(r#"{"version":1,
            "articles":[{"nom":"Gel","glucides_g_par_portion":25,"kind":"glucose_fructose","masse_g_par_portion":32,"quantite":1}],
            "contenants":[{"nom":"Flasque","contenance_l":0.5,"quantite":2}],
            "vetements":[{"nom":"Veste","type":"veste","masse_g":210,"impermeable":true,"portee_au_depart":false}]}"#).unwrap();
        let mut gear = MaterielSac::default();
        gear.piolet.emporte = true;
        gear.crampons.emporte = true;
        let mut run = Sortie::new(
            realiste_for_with(&profile, &sac, &gear),
            None,
            Default::default(),
        );
        run.start(false, [0.; 3]);
        let mut actions = TrailActions::default();
        assert_eq!(actions.sample(&run, 0., true), None);
        (run, actions)
    }

    #[test]
    fn replay_ignores_questions_and_distinguishes_cup_food_and_dilution() {
        use pyren3d_terrain::sortie::sim::AlertKind;
        let (mut run, _) = live();
        for alert in [
            AlertKind::AskDrink,
            AlertKind::AskEat { item: 0 },
            AlertKind::AskRefill { water: 0 },
        ] {
            run.note(EventKind::Alert(alert));
        }
        assert!(replay_cues(&run).is_empty());
        run.clock_s = 5;
        run.drink_unit(0).unwrap();
        run.eat_by_hand(0).unwrap();
        run.clock_s = 12;
        run.drink_at_station(0.2);
        run.note(EventKind::Station("Arrêt au ravito · 10 s".into()));
        run.note(EventKind::Station("Banane · 20 g de glucides".into()));
        assert_eq!(
            replay_cues(&run),
            vec![(5, "drink"), (5, "eat"), (12, "cup"), (12, "banana")]
        );
        run.rt.fuel.stock[0].portion.dilution_l = 0.5;
        assert_eq!(replay_cues(&run)[1], (5, "mix"));
    }

    #[test]
    fn only_successful_servings_play_and_pause_freezes_the_hand() {
        let (mut run, mut actions) = live();
        assert!(run.drink_unit(2).is_err());
        assert_eq!(actions.sample(&run, 0., true), None);
        run.drink_unit(1).unwrap();
        run.eat_by_hand(0).unwrap();
        assert!(run.eat_by_hand(0).is_err());
        let (drink, _) = actions.sample(&run, 0., true).unwrap();
        assert_eq!(
            (drink.gesture, drink.slot, drink.hand),
            (Drink, "pocket", Some(0))
        );
        let sip = actions.sample(&run, 0.4, true).unwrap();
        assert!((0.1..0.9).contains(&sip.1));
        run.phase = Phase::Paused;
        assert_eq!(actions.sample(&run, 10., true), Some(sip));
        run.phase = Phase::Running;
        let (food, _) = actions.sample(&run, 3., true).unwrap();
        assert_eq!(food.gesture, Eat);
        assert!(food.consuming);
        assert_eq!(actions.sample(&run, 3., true), None);
    }

    #[test]
    fn inserted_refuge_event_does_not_repeat_a_later_drink() {
        let (mut run, mut actions) = live();
        run.clock_s = 411;
        run.drink_sip().unwrap();
        assert_eq!(actions.sample(&run, 0., true).unwrap().0.gesture, Drink);
        run.events.insert(
            1,
            Event {
                t_s: 10,
                kind: EventKind::RefugeWater {
                    refuge: "Refuge".into(),
                    units: 1,
                    stand_s: 20.,
                    auto: true,
                },
            },
        );
        assert_eq!(actions.sample(&run, 3., true).unwrap().0.gesture, Fill);
        assert_eq!(actions.sample(&run, 3., true), None);
        run.drink_at_station(0.2);
        run.note(EventKind::Station("Arrêt au ravito · 10 s".into()));
        assert_eq!(actions.sample(&run, 0., true).unwrap().0.gesture, Cup);
    }

    #[test]
    fn no_replay_when_hidden_restored_rewound_or_ghost() {
        let (mut run, mut actions) = live();
        run.clock_s = 93;
        run.drink_sip().unwrap();
        assert_eq!(actions.sample(&run, 0., false), None);
        assert_eq!(actions.sample(&run, 0., true), None);
        assert_eq!(TrailActions::default().sample(&run, 0., true), None);
        run.drink_sip().unwrap();
        assert!(actions.sample(&run, 0., true).is_some());
        run.clock_s = 0;
        assert_eq!(actions.sample(&run, 0., true), None);
        run.setup.ghost = true;
        run.drink_sip().unwrap();
        assert_eq!(actions.sample(&run, 0., true), None);
    }

    #[test]
    fn automatic_gear_changes_wait_for_their_start_time() {
        let (mut run, mut actions) = live();
        run.gear_gesture(&[Gesture::Chausser, Gesture::SortirPiolet], true)
            .unwrap();
        let (first, _) = actions.sample(&run, 0., true).unwrap();
        assert_eq!((first.source, first.target), ("strap", "worn"));
        assert_eq!(actions.sample(&run, 3., true), None);
        let delay = Gesture::Chausser.duration_s();
        run.rt.gear.as_mut().unwrap().tick(delay);
        run.clock_s = delay as u32;
        let (second, _) = actions.sample(&run, 0., true).unwrap();
        assert_eq!((second.source, second.target), ("strap", "hand"));
    }

    #[test]
    fn fruit_is_eaten_only_when_served_and_powder_is_mixed() {
        let (mut run, mut actions) = live();
        run.note(EventKind::Station("Ajout au ravito · Banane".into()));
        run.note(EventKind::Station("Banane écartée · digestion".into()));
        assert_eq!(actions.sample(&run, 0., true), None);
        run.note(EventKind::Station("Banane · 20 g de glucides".into()));
        let (fruit, _) = actions.sample(&run, 0., true).unwrap();
        assert_eq!(
            (fruit.gesture, fruit.slot, fruit.id),
            (Eat, "cup", "banane")
        );
        run.rt.fuel.stock[0].portion.dilution_l = 0.5;
        run.eat_by_hand(0).unwrap();
        let (mix, _) = actions.sample(&run, 3., true).unwrap();
        assert_eq!(
            (mix.gesture, mix.target, mix.consuming),
            (Mix, FLASK, false)
        );
    }

    #[test]
    fn cancelling_a_stop_releases_the_hand_and_drops_future_gear() {
        let (mut run, mut actions) = live();
        run.gear_gesture(&[Gesture::Chausser, Gesture::SortirPiolet], true)
            .unwrap();
        assert!(actions.sample(&run, 0., true).is_some());
        run.cancel_stop().unwrap();
        assert_eq!(actions.sample(&run, 0., true), None);
        run.clock_s = 300;
        assert_eq!(actions.sample(&run, 0., true), None);
        run.layer_by_hand(0).unwrap();
        let (coat, _) = actions.sample(&run, 0., true).unwrap();
        assert_eq!((coat.gesture, coat.target), (Move, "worn"));
        run.cancel_stop().unwrap();
        assert_eq!(actions.sample(&run, 0., true), None);
    }

    #[test]
    fn refuge_food_carried_away_does_not_trigger_a_bite() {
        let (mut run, mut actions) = live();
        let supply = |carried_g| EventKind::RefugeSupply {
            refuge: "Refuge".into(),
            g: 25.,
            carried_g,
            articles: 1,
            stand_s: 480.,
            auto: true,
        };
        run.note(supply(32.));
        let (packed, _) = actions.sample(&run, 0., true).unwrap();
        assert_eq!(
            (packed.gesture, packed.stowing, packed.consuming),
            (Move, true, false)
        );
        run.rt.fuel.stock[0].left = 0;
        run.note(supply(0.));
        assert_eq!(actions.sample(&run, 3., true).unwrap().0.gesture, Eat);
    }

    #[test]
    fn reservoir_sip_keeps_both_hands_free() {
        let (mut run, mut actions) = live();
        run.rt.hydration.as_mut().unwrap().stock[0].contenance_l = 2.;
        run.drink_sip().unwrap();
        let (drink, _) = actions.sample(&run, 0., true).unwrap();
        assert_eq!(
            (drink.gesture, drink.slot, drink.hand),
            (Drink, "hose", None)
        );
    }

    #[test]
    fn catalogue_contains_the_fallback_models() {
        for id in [
            FLASK,
            RESERVOIR,
            BAR,
            "petzl-leopard-flexlock",
            "petzl-ride-45",
            "black-diamond-distance-carbon-z-120",
            "patagonia-houdini-homme",
            "maurten-drink-mix-160",
            "maurten-gel-100",
            "baouw-puree-energetique-mangue-passion-gingembre",
        ] {
            assert!(Pack::public_model(id).is_some(), "{id}");
        }
    }
}
