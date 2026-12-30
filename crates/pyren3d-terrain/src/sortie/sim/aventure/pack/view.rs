//! Inventory, shop offers and transfer previews share the authoritative rules.
use super::super::Journey;
use super::{catalog::products, product, shelter, HandContext, Pack, Product, Slot, Sortie};
use serde_json::{json, Value};
use std::collections::BTreeSet;

/// Select the expensive previews needed by the current Aventure panel.
/// Only static product lookups are shared across requests.
#[derive(Clone, Copy)]
pub enum PackView<'a> {
    Summary,
    Inventory,
    Chest {
        journey: &'a Journey,
        confirmed: Option<&'a BTreeSet<String>>,
    },
    Kitchen,
    /// Full inventory with local offers, as returned by `Pack::view`.
    Local,
    Catalogue {
        journey: &'a Journey,
        confirmed: Option<&'a BTreeSet<String>>,
    },
}

impl Product {
    fn summary(&self) -> Value {
        let c = self.carrier();
        let mut row = json!({
            "id":self.id, "name":self.name, "kind":self.kind, "price":self.price(),
            "massG":self.g, "volumeMl":self.ml, "capacityMl":self.capacity,
            "effect":self.effect, "carbsG":self.carbs, "exclusive":self.only().is_some(), "slots":self.slots(),
            "consumable":self.consumable(), "spare":self.spare, "zoom":self.zoom,
        });
        if let Some(length) = self.rope_m {
            row["ropeM"] = json!(length);
        }
        if let Some(capacity) = self.lantern_s() {
            row["lanternS"] = json!(capacity);
        }
        if let Some(seconds) = self.camp.and_then(|gear| gear.setup_seconds()) {
            row["setupS"] = json!(seconds);
        }
        use crate::catalogue::game::CampGear;
        if matches!(
            self.camp,
            Some(CampGear::Duvet { .. } | CampGear::Matelas { .. })
        ) {
            row["bedding"] = json!(true);
        }
        if matches!(
            self.camp,
            Some(
                CampGear::Ration { .. }
                    | CampGear::Rechaud { .. }
                    | CampGear::Gaz { .. }
                    | CampGear::Briquet { .. }
                    | CampGear::Allumettes { .. }
            )
        ) {
            row["cooking"] = json!(true);
        }
        if self.kind == "jacket" {
            row["snackCapacity"] = json!(self.snack_capacity());
        }
        if self.reservoir() {
            row["hose"] = json!(true);
        }
        if !self.zones().is_empty() {
            row["zones"] = json!(self.zones());
            row["accessS"] = json!(if self.handling() == 0 {
                0
            } else {
                2 * self.handling() + 4
            });
        }
        if c.ml != 0 {
            row["pockets"] = json!(c.pockets);
            row["reservoir"] = json!(c.reservoir);
            row["straps"] = json!(c.straps);
            row["swayPct"] = json!(c.sway);
        }
        row
    }
}

impl Pack {
    pub(in crate::sortie::sim::aventure) fn water_capacity_ml(&self) -> u32 {
        self.carried()
            .filter(|(p, _)| p.kind == "bottle")
            .map(|(p, _)| p.capacity)
            .sum()
    }

    fn comfort_c(duvet: Option<&str>) -> Option<i32> {
        match duvet.and_then(product)?.camp? {
            crate::catalogue::game::CampGear::Duvet { confort_c } => Some(i32::from(*confort_c)),
            _ => None,
        }
    }

    /// Read-only departure estimate. No new inventory or simulation state.
    pub fn autonomy(&self, run: &Sortie) -> Value {
        let shelters: Vec<_> = self
            .carried()
            .filter(|(p, _)| self.setup_seconds(p.id).is_some())
            .map(|(p, _)| p.id)
            .collect();
        let (duvet, pad) = self.best_bedding();
        json!({
            "cooking": self.cooking_budget(!shelters.is_empty()),
            "shelters": shelters, "duvet": duvet, "pad": pad, "comfortC": Self::comfort_c(duvet),
            "capacityMl": self.water_capacity_ml(),
            "supplies": super::super::Supplies::stock(run),
        })
    }

    pub fn comparison_stats(&self, run: &Sortie) -> Value {
        let load = self.load();
        let capacity = self.water_capacity_ml();
        let layers = run
            .rt
            .thermal
            .as_ref()
            .map(|t| t.worn())
            .unwrap_or_default();
        let insulation =
            crate::physio::thermique::worn_basic_clo(&run.rt.engine.params.vetements, &layers, 0.)
                .0;
        let food = run
            .rt
            .fuel
            .stock
            .iter()
            .map(|s| s.glucides_g * f64::from(s.left))
            .sum::<f64>();
        json!({"clo":insulation,"rain":layers.iter().any(|l|l.impermeable),"wind":layers.iter().any(|l|l.windproof),
            "food":food,"zoom":self.zoom(),"poles":run.equip().batons,"axe":run.equip().piolet,"crampons":run.equip().crampons,
            "g":load.grams,"room":load.carrier.ml-load.used,"hands":2u32.saturating_sub(load.hands),
            "water":capacity,"filter":run.rt.has_filter(),"harness":self.harness_on(),"rope":self.has_rope(),
            "carbs":run.rt.fuel.pending_g(), "lamp":self.worn("lamp").map(|p|self.stock[p.id].charge/p.mode_cost(2))})
    }

    /// Hand tools and every reachable item, without shop previews or the reserve.
    pub fn quick_gear(&self) -> Value {
        let quick = self.quick_slots();
        let mut items = Vec::new();
        for (p, h) in self.carried() {
            let accessible = quick.contains(&h.slot);
            if !accessible
                && !p.slots().contains(&Slot::Hand)
                && !p.reservoir()
                && !matches!(p.kind, "lamp" | "crampons" | "climbingRope" | "binoculars")
            {
                continue;
            }
            let mut row = json!({
                "id":p.id, "name":p.name, "kind":p.kind, "slot":h.slot, "qty":h.carried,
                "quick":accessible, "hose":h.slot==Slot::Hose, "capacityMl":p.capacity,
                "waterMl":h.water_ml, "untreated":h.untreated, "slots":p.slots()
            });
            if !h.extra.is_empty() {
                row["portions"] = h
                    .portions()
                    .map(|(slot, qty)| {
                        json!({
                            "slot":slot, "qty":qty, "quick":quick.contains(&slot)
                        })
                    })
                    .collect();
            }
            if p.powder() {
                row["powder"] = json!(true);
            }
            if p.kind == "lamp" {
                row["chargePct"] = json!((100 * h.charge).div_ceil(p.charge()));
                row["chargeFull"] = json!(h.charge == p.charge());
                row["spare"] = json!(p.spare);
                row["remainingS"] = json!(h.charge.div_ceil(p.mode_cost(self.light)));
            }
            items.push(row);
        }
        json!({"hands":self.hands(),"items":items,"light":self.light(),
            "snackCapacity": self.worn("jacket").map_or(0, Product::snack_capacity)})
    }

    fn moves(&self, p: &Product, run: &Sortie, hut: bool, from: Option<Slot>) -> Vec<Value> {
        let h = &self.stock[p.id];
        p.slots()
            .iter()
            .filter(|&&slot| {
                if let Some(source) = from {
                    return slot != source && (slot == Slot::Hand || self.zone(slot).is_some());
                }
                (!slot.small() && slot != Slot::FlaskRight || self.zone(slot).is_some())
                    && (slot != h.slot || (hut && h.carried > 0 && h.total > h.carried))
                    && (hut || (h.carried > 0 && slot != Slot::Reserve))
            })
            .map(|&slot| {
                // A move needs only its destination, delay or reason for refusal.
                // Keep load totals on the pack and saved plans, not every pocket.
                let mut row = json!({"slot": slot});
                let mut next = self.clone();
                let result = match from {
                    Some(source) => next.move_portion(p, source, slot),
                    None => next.relocate(p, slot, hut),
                };
                if let Err(error) = result.and_then(|_| next.check(run)) {
                    row["error"] = json!(error);
                    let load = next.load();
                    if load.used > load.carrier.ml {
                        row["excessMl"] = json!(load.used - load.carrier.ml);
                    }
                } else if !hut {
                    let seconds = self.duration(&next, run);
                    if seconds > 0 {
                        row["seconds"] = json!(seconds);
                    }
                }
                row
            })
            .collect()
    }

    /// The caller can supply a previously discovered shelter for browsing.
    /// The live, physical shelter is checked again by apply when buying.
    pub fn view(&self, run: &Sortie, refuge: Option<&str>, hot_meal: bool) -> Value {
        self.snapshot(run, refuge, hot_meal, PackView::Local)
    }

    pub fn catalogue(
        &self,
        run: &Sortie,
        refuge: Option<&str>,
        hot_meal: bool,
        journey: &Journey,
        confirmed: Option<&BTreeSet<String>>,
    ) -> Value {
        self.snapshot(
            run,
            refuge,
            hot_meal,
            PackView::Catalogue { journey, confirmed },
        )
    }

    pub fn snapshot(
        &self,
        run: &Sortie,
        refuge: Option<&str>,
        hot_meal: bool,
        view: PackView<'_>,
    ) -> Value {
        let context = if shelter(refuge).is_some() {
            HandContext::Shelter
        } else {
            HandContext::Walking
        };
        self.snapshot_for(run, refuge, hot_meal, view, context)
    }

    pub fn snapshot_for(
        &self,
        run: &Sortie,
        refuge: Option<&str>,
        hot_meal: bool,
        view: PackView<'_>,
        context: HandContext,
    ) -> Value {
        let hut = shelter(refuge);
        let previews = matches!(
            view,
            PackView::Inventory | PackView::Chest { .. } | PackView::Local
        );
        let (journey, confirmed) = match view {
            PackView::Catalogue { journey, confirmed } | PackView::Chest { journey, confirmed } => {
                (Some(journey), confirmed)
            }
            _ => (None, None),
        };
        let offers = match view {
            PackView::Catalogue { .. } | PackView::Chest { .. } => products(),
            PackView::Local | PackView::Kitchen if hut.is_some() => products(),
            _ => &[],
        };
        let load = self.load();
        let shop: Vec<_> = offers
            .iter()
            .filter(|p| {
                journey.is_some()
                    || ((!matches!(view, PackView::Kitchen) || p.kind == "meal")
                        && (p.only().is_none() || p.only() == hut))
            })
            .map(|p| {
                let mut row = p.summary();
                let owned = !p.consumable() && self.stock.contains_key(p.id);
                let slot = self.delivery(p, run);
                row["defaultSlot"] = json!(slot);
                if !owned && p.slots().contains(&Slot::Worn) {
                    if let Some(worn) = self.worn(p.kind) {
                        row["replace"] = json!({"id":worn.id,"name":worn.name,"massG":worn.g});
                    }
                }
                row["deltaG"] = json!(if slot == Slot::Reserve { 0 } else { p.g });
                row["owned"] = json!(owned);
                let unlocked = owned || journey.is_none_or(|j| p.unlocked(j, confirmed));
                let local = p.only().is_none() || p.only() == hut;
                if !p.consumable() {
                    row["requirement"] = json!(p
                        .goals(confirmed.is_some())
                        .collect::<Vec<_>>()
                        .join(" ou "));
                    if confirmed.is_some() {
                        row["verified"] = json!(true);
                    }
                }
                row["unlocked"] = json!(unlocked);
                if !local {
                    row["seller"] = json!(p.seller());
                }
                row["available"] = json!(local && unlocked && !owned && p.served(hot_meal));
                row
            })
            .collect();
        let items: Vec<_> = self
            .stock
            .iter()
            .filter_map(|(id, h)| {
                let p = product(id)?;
                let mut row = p.summary();
                row["slot"] = json!(h.slot);
                if p.reservoir() {
                    row["hose"] = json!(h.slot == Slot::Hose);
                }
                if hut.is_none() && self.buried(h.slot) {
                    row["retrieveS"] = json!(self.access_seconds());
                }
                if h.slot == Slot::Hand {
                    row["side"] = json!(if self.hands()[0] == Some(p.id) {
                        "left"
                    } else {
                        "right"
                    });
                }
                h.supply_info(p, &mut row);
                row["qty"] = json!(h.carried);
                if h.carried > 1 && p.can_split() {
                    row["portions"] = h.portions().map(|(slot,qty)| json!({
                        "slot":slot, "qty":qty,
                        "moves": if previews {self.moves(p,run,hut.is_some(),Some(slot))} else {Vec::new()}
                    })).collect();
                }
                row["reserve"] = json!(h.total - h.carried);
                if let Some((wet, seconds)) = self.drying(run, p) {
                    row["wetPct"] = json!(wet);
                    row["dryS"] = json!(seconds);
                }
                row["waterMl"] = json!(h.water_ml);
                if let Some(&dose) = run.rt.fuel.drinks.get(id) {
                    if let Some(powder) = Self::food_id(dose.0).and_then(product) {
                        row["drinkName"] = json!(powder.name);
                        row["drinkCarbsG"] = json!(run.rt.fuel.dose_carbs_g(dose));
                    }
                }
                if h.pending_tablet {
                    row["pendingTablet"] = json!(true);
                }
                row["untreated"] = json!(h.untreated);
                row["moves"] = Value::Array(if previews {
                    self.moves(p, run, hut.is_some(), None)
                } else {
                    Vec::new()
                });
                if let Some(capacity) = p.lantern_s() {
                    let seconds = capacity - h.spent;
                    row["remainingS"] = json!(seconds);
                    row["chargePct"] = json!((100 * seconds).div_ceil(capacity));
                }
                if p.kind == "lamp" {
                    let mode = if h.slot == Slot::Worn { self.light } else { 0 };
                    let seconds = h.charge.div_ceil(p.mode_cost(mode));
                    row["chargePct"] = json!((100 * h.charge).div_ceil(p.charge()));
                    row["chargeFull"] = json!(h.charge == p.charge());
                    if let Some(spare) = p.spare.and_then(product) {
                        row["spareName"] = json!(spare.name);
                        row["sparePrice"] = json!(spare.price());
                    }
                    row["remainingS"] = json!(seconds);
                    row["remainingRealS"] =
                        json!((f64::from(seconds) / super::super::SPEED).ceil() as u32);
                    row["low"] = json!(h.charge <= p.charge() / 5);
                }
                Some(row)
            })
            .collect();
        let mut result = json!({
            "massG":load.grams, "usedMl":load.used, "capacityMl":load.carrier.ml,
            "tablets": self.tablets, "sipMl": run.rt.engine.params.hydratation.gorgee_ml, "handsFree":2u32.saturating_sub(load.hands), "waterMl":load.water, "busyS":self.busy_s(),"busyLabel":self.busy_label(run),
            "kitchen":self.kitchen_info(),
            "light":self.light(), "zoom":self.zoom(),
            "configs":self.configs.keys().collect::<Vec<_>>(),
        });
        if !matches!(view, PackView::Summary | PackView::Kitchen) {
            result["climbing"] = json!(super::Technique::ALL.map(|t| self.climbing_kit(t, 0)));
        }
        if previews {
            result["storage"] = self.storage_view(hut.is_some());
        }
        result["shop"] = Value::Array(shop);
        result["items"] = Value::Array(items);
        result["plans"] = Value::Array(if previews {
            self.plans(run)
        } else {
            Vec::new()
        });
        self.describe_hands(&mut result, context);
        result
    }

    fn plans(&self, run: &Sortie) -> Vec<Value> {
        self.configs
            .iter()
            .map(|(name, layout)| {
                let missing: Vec<_> = layout
                    .iter()
                    .filter_map(|(id, super::Placement(_, n, _))| {
                        let need = n.saturating_sub(self.stock.get(id).map_or(0, |h| h.total));
                        (need > 0).then(
                            || json!({"id":id, "name":product(id).map(|p| &p.name), "qty":need}),
                        )
                    })
                    .collect();
                let mut proposal = self.clone();
                let error = proposal
                    .set_layout(layout)
                    .and_then(|_| proposal.check(run))
                    .err();
                let load = proposal.load();
                json!({"name":name, "missing":missing, "error":error, "massG":load.grams,
                "usedMl":load.used, "capacityMl":load.carrier.ml, "items":layout})
            })
            .collect()
    }
}
