//! Equipment advice uses the same terrain samples as the GPS estimate.
//! Keep physical risks separate from the atlas controls checked every metre.
use super::{catalog::products, Pack, Product, Slot};
use crate::physio::materiel::{Class, Impact, Label, Need, Usages};
use serde_json::{json, Value};

#[derive(Default)]
pub struct RouteGear {
    pub(crate) technical: super::super::terrain::TechnicalProfile,
    snow: Need,
    ice: Need,
    surface: Label,
    risk: Option<(f64, Label)>,
}

impl RouteGear {
    pub fn sample(&mut self, impact: Impact, at_m: f64, first_approach: bool) {
        let need = if (first_approach && impact.need.requires())
            || (impact.class == Class::Frozen && impact.need == Need::None)
        {
            // On the introductory trail, show traction advice as optional.
            Need::Slowed
        } else {
            impact.need
        };
        if need > self.snow.max(self.ice) {
            self.surface = impact.label;
        }
        if need.requires() && impact.blocked() && self.risk.is_none() {
            self.risk = Some((at_m, impact.label));
        }
        self.include(impact.class, need);
    }

    pub(crate) fn include(&mut self, class: Class, need: Need) {
        let peak = if class == Class::Glacier {
            &mut self.ice
        } else {
            &mut self.snow
        };
        *peak = (*peak).max(need);
    }

    fn covers(&self, usages: Usages, kind: &str) -> bool {
        // An optional snowy patch cannot invalidate glacier gear.
        let threshold = match kind {
            "axe" => Need::Piolet,
            "crampons" if self.snow.requires() || self.ice.requires() => Need::Crampons,
            "crampons" => Need::Slowed,
            _ => return true,
        };
        [(Class::Snow, self.snow), (Class::Glacier, self.ice)]
            .into_iter()
            .all(|(class, need)| need < threshold || usages.covers(class, need))
    }

    fn compatible(&self, p: &Product) -> bool {
        !matches!(p.kind, "crampons" | "axe")
            || p.entry
                .and_then(|e| e.usages())
                .is_some_and(|u| self.covers(u, p.kind))
    }

    pub(crate) fn view(&self, pack: &Pack) -> Value {
        let items: Vec<_> = pack
            .stock
            .iter()
            .filter_map(|(id, h)| {
                let p = super::product(id)?;
                if !matches!(p.kind, "crampons" | "axe" | "lamp" | "harness" | "rope") {
                    return None;
                }
                let compatible = self.compatible(p);
                let mut item = json!({"id":p.id,"kind":p.kind, "slot":h.slot, "qty":h.carried,
                "reserve":h.total - h.carried, "compatible":compatible});
                if p.kind == "lamp" && h.slot == Slot::Worn {
                    item["remainingRealS"] = json!(
                        f64::from(h.charge)
                            / f64::from(p.mode_cost(pack.light()))
                            / super::super::SPEED
                    );
                }
                Some(item)
            })
            .collect();
        let peak = self.snow.max(self.ice);
        // Include unowned models so purchase shortcuts use the very same rule.
        let tools = (peak >= Need::Slowed).then(|| {
            products()
                .iter()
                .filter(|p| matches!(p.kind, "crampons" | "axe") && self.compatible(p))
                .map(|p| p.id)
                .collect::<Vec<_>>()
        });
        json!({"compatibleTools":tools,"items":items, "light":pack.light(), "crampons":peak >= Need::Slowed,
            "axe":peak == Need::Piolet, "optional":peak == Need::Slowed,
            "surface":self.surface.text(), "glacier":self.ice.requires(),
            "risk":self.risk.map(|(at,label)| json!({"atM":at.round(),"surface":label.text()}))})
    }
}
