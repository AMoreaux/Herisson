//! Assemble a possible kit using the same stock, slots and limits as manual moves.
use super::*;
use serde_json::json;

impl Pack {
    fn try_slot(&mut self, run: &Sortie, p: &Product, slot: Slot) -> bool {
        let mut trial = self.clone();
        if trial.relocate(p, slot, true).is_err() || trial.check(run).is_err() {
            return false;
        }
        *self = trial;
        true
    }

    pub fn proposal(
        &self,
        run: &Sortie,
        access: &Value,
        supplies: &Value,
        cold: bool,
        hot: bool,
        dark: bool,
    ) -> Value {
        let mut next = self.clone();
        let mut owned: Vec<_> = self.stock.keys().filter_map(|id| product(id)).collect();
        let gear = &access["gear"];
        let suitable = |p: &Product| {
            gear["items"].as_array().is_none_or(|items| {
                !items
                    .iter()
                    .any(|i| i["id"] == p.id && i["compatible"] == false)
            })
        };
        let party = access["minimum"].as_u64().unwrap_or(1) > 1;
        let shortage = |need: &str, have: &str| {
            supplies[need].as_f64().unwrap_or(0.) - supplies[have].as_f64().unwrap_or(0.)
        };
        let mut water = shortage("needMl", "waterMl");
        let mut carbs = shortage("needG", "carbsG");
        if next.worn("bag").is_none()
            && (water > 0. || carbs > 0. || party || hot || gear["crampons"] == true)
        {
            owned.sort_by_key(|p| p.g);
            for p in owned.iter().filter(|p| p.kind == "bag") {
                if next.try_slot(run, p, Slot::Worn) {
                    break;
                }
            }
        }
        // Keep both layers available if temperature crosses both thresholds.
        if hot && !cold {
            for kind in ["jacket", "middle"] {
                if let Some(p) = next.worn(kind) {
                    if next.try_slot(run, p, Slot::Bag) {
                        break;
                    }
                }
            }
        }
        owned.sort_by_key(|p| {
            (
                std::cmp::Reverse(
                    (p.clo
                        .or_else(|| p.entry?.vetement.as_ref()?.clo)
                        .unwrap_or(0.)
                        * 1000.) as u32,
                ),
                p.g,
            )
        });
        for (kind, needed, slots) in [
            (
                "lamp",
                dark || access["light"].as_u64().unwrap_or(0) > 0,
                &[Slot::Worn][..],
            ),
            ("top", cold, &[Slot::Worn]),
            ("shorts", cold, &[Slot::Worn]),
            ("middle", cold, &[Slot::Worn]),
            ("jacket", cold, &[Slot::Worn]),
            ("harness", party, &[Slot::Worn]),
            (
                "crampons",
                gear["crampons"] == true || access["crampons"] == true,
                &[Slot::Worn, Slot::Strap, Slot::Bag],
            ),
            (
                "axe",
                gear["axe"] == true || access["axe"] == true,
                &[Slot::Hand, Slot::Strap, Slot::Bag],
            ),
            ("rope", party, &[Slot::Bag, Slot::Hand]),
        ] {
            if !needed
                || next.carried().any(|(p, h)| {
                    p.kind == kind && suitable(p) && (slots[0] == h.slot || kind == "rope")
                })
            {
                continue;
            }
            for p in owned.iter().filter(|p| p.kind == kind && suitable(p)) {
                if kind == "lamp" && self.stock[p.id].charge == 0 {
                    continue;
                }
                // An already packed tool only needs a move to its active slot.
                let destinations = if next.count(p.id) > 0 {
                    &slots[..1]
                } else {
                    slots
                };
                if destinations.iter().any(|&slot| next.try_slot(run, p, slot)) {
                    break;
                }
            }
        }
        owned.sort_by_key(|p| std::cmp::Reverse(self.stock[p.id].water_ml));
        for p in owned {
            if p.kind == "bottle"
                && water > 0.
                && self.count(p.id) == 0
                && [
                    Slot::Hose,
                    Slot::Pocket,
                    Slot::FlaskRight,
                    Slot::Bag,
                    Slot::Hand,
                ]
                .iter()
                .any(|&slot| next.try_slot(run, p, slot))
            {
                // Refilling is a separate, explicit action at the fountain.
                water -= f64::from(p.capacity);
            }
            if let Some(g) = p
                .entry
                .and_then(|e| e.alimentation.as_ref())
                .map(|x| x.glucides_g)
                .filter(|g| *g > 0.)
            {
                while carbs > 0. && next.count(p.id) < self.stock[p.id].total {
                    let slot = if next.count(p.id) > 0 {
                        next.stock[p.id].slot
                    } else {
                        Slot::Bag
                    };
                    if !next.try_slot(run, p, slot)
                        && (next.count(p.id) > 0 || !next.try_slot(run, p, Slot::Hand))
                    {
                        break;
                    }
                    carbs -= g;
                }
            }
        }
        let changes: Vec<_> = next
            .carried()
            .filter(|(p, h)| {
                let old = &self.stock[p.id];
                (old.slot, old.carried) != (h.slot, h.carried)
            })
            .map(|(p, h)| json!({"name":p.name,"slot":h.slot,"qty":h.carried}))
            .collect();
        if changes.is_empty() {
            return Value::Null;
        }
        json!({"changes":changes,"layout":next.layout()})
    }
}
