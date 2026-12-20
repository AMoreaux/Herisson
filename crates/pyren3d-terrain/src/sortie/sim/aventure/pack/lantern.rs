//! A lantern follows its owner between the bag and chest. Only a deployed
//! shelter holds the switch. No lantern changes the headlamp or walking speed.
use super::{product, Holding, Pack, Product, Result, Slot, HUT, INVALID, NOT_CARRIED};
use crate::catalogue::game::CampGear;

impl Product {
    pub(super) fn lantern_s(&self) -> Option<u32> {
        match self.camp {
            Some(CampGear::Lanterne { autonomie_h }) => Some(u32::from(*autonomie_h) * 3600),
            _ => None,
        }
    }
}

impl Holding {
    pub(super) fn valid_spent(&self, p: &Product) -> bool {
        // Empty consumables disappear. A depleted lantern stays in the bag.
        self.spent == 0
            || p.lantern_s()
                .map_or_else(|| self.spent < p.units(), |max| self.spent <= max)
    }
}

impl Pack {
    pub(super) fn lantern_remaining(&self, id: &str) -> Option<u32> {
        let h = self.stock.get(id)?;
        if h.slot != Slot::Bag || h.carried != 1 {
            return None;
        }
        product(id)?.lantern_s()?.checked_sub(h.spent)
    }

    pub(super) fn lit_lantern(&self) -> Option<(&str, &str, u32)> {
        let id = self.camp.as_ref()?.lantern.as_deref()?;
        Some((self.pitched_shelter()?, id, self.lantern_remaining(id)?))
    }

    pub(super) fn lantern_action(&mut self, op: &str, id: &str, at_hut: bool) -> Result<()> {
        let left = self.lantern_remaining(id).ok_or(NOT_CARRIED)?;
        if op == "lantern-charge" {
            if !at_hut || self.camped() {
                return Err(HUT);
            }
            let h = self.stock.get_mut(id).ok_or(INVALID)?;
            if h.spent == 0 {
                return Err("La lanterne est déjà chargée.");
            }
            h.spent = 0;
            return Ok(());
        }
        self.pitched_shelter()
            .ok_or("Installe ton abri avant d’allumer la lanterne.")?;
        let camp = self.camp.as_mut().ok_or(INVALID)?;
        match op {
            "lantern-on" if left == 0 => return Err("Recharge la lanterne en refuge gardé."),
            "lantern-on" => camp.lantern = Some(id.into()),
            "lantern-off" if camp.lantern.as_deref() == Some(id) => camp.lantern = None,
            _ => return Err(INVALID),
        }
        Ok(())
    }

    pub(super) fn tick_lantern(&mut self) {
        let Some(camp) = &mut self.camp else { return };
        let Some(id) = &camp.lantern else { return };
        let h = self.stock.get_mut(id).expect("carried lantern");
        h.spent += 1;
        if Some(h.spent) == product(id).and_then(Product::lantern_s) {
            camp.lantern = None;
        }
    }
}
