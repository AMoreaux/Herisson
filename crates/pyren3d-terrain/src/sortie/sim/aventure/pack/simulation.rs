//! Translate only the carried articles into the simulator's native rows.
//! Replacing inventory must not reset wetness, digestion or fluid balance.
use super::{catalog::products, product, Pack, Result, Slot, Sortie, BUSY, INVALID, NOT_CARRIED};
use crate::physio::{
    materiel::{GearRun, MaterielSac},
    sac::Sac,
    thermique::{Couche, TypeCouche},
};

fn foods() -> impl Iterator<Item = &'static super::Product> {
    products().iter().filter(|p| p.kind == "food")
}

impl Pack {
    /// Restore the simulator's derived properties from a checked inventory.
    /// Must be called after loading the saved run, before its first step.
    pub fn attach(&self, run: &mut Sortie) -> Result<()> {
        self.check(run)?;
        if let Some(target) = &self.target {
            let mut end = self.clone();
            end.set_layout(target)?;
            end.check(run)?;
            if self.busy == 0 || self.busy > self.duration(&end, run) {
                return Err(INVALID);
            }
        } else if self.busy > 0 && !run.rt.refilling() {
            return Err(INVALID);
        }
        self.install(run);
        Ok(())
    }

    pub(super) fn install(&self, run: &mut Sortie) {
        let rt = &mut run.rt;
        let revision = &crate::catalogue::bundled().revision;
        let mut sac = Sac::default();
        let mut gear = MaterielSac::default();
        let mut accessories = 0;
        for (p, h) in self.carried() {
            let active = matches!(h.slot, Slot::Worn | Slot::Hand);
            match p.kind {
                "food" => {}
                "bottle" => {
                    let mut c = p.entry.unwrap().to_contenant(revision).unwrap();
                    c.plein_au_depart = false;
                    sac.contenants.push(c);
                }
                "shorts" => sac.vetements.push(Couche {
                    nom: p.name.clone(),
                    type_couche: TypeCouche::Short,
                    masse_g: f64::from(p.g),
                    impermeable: false,
                    clo: p.clo,
                    portee_au_depart: active,
                    coupe_vent: false,
                    copie: Default::default(),
                }),
                "jacket" | "top" | "middle" => {
                    let mut c = p.entry.unwrap().to_couche(revision).unwrap();
                    c.portee_au_depart = active;
                    sac.vetements.push(c);
                }
                "bag" if p.entry.is_none() => {
                    gear.sac.emporte = true;
                    gear.sac.masse_kg = f64::from(p.g) / 1000.;
                    gear.sac.nom = Some(p.name.clone());
                }
                "shoes" if active && p.sole.is_some() => {
                    gear.chaussures.emporte = true;
                    gear.chaussures.masse_kg = f64::from(p.g) / 1000.;
                    gear.chaussures.nom = Some(p.name.clone());
                }
                // Packed tools have mass but must never override the usage
                // flags of the model actually in the player's hand or on foot.
                "shoes" | "crampons" | "poles" | "axe" | "bag" if active => {
                    let (item, mut row) = p.entry.unwrap().to_item_sac(revision).unwrap();
                    if p.kind == "poles" {
                        row.taille_cm = Some(rt.engine.params.vetements.taille_hypothese_m * 100.);
                    }
                    *gear.get_mut(item) = row;
                }
                _ => accessories += h.packed_g(p),
            }
        }
        // Fuel holds the index of the last dissolved powder until its last
        // sip. Use the same order, including zero rows, throughout the dose.
        if self.carried().any(|(p, _)| p.kind == "food") || rt.fuel.mix_left_l() > 0. {
            for p in foods() {
                let mut a = p.entry.unwrap().to_article(revision).unwrap();
                a.quantite = self.count(p.id);
                sac.articles.push(a);
            }
        }
        rt.fuel.load(&sac);

        let water = rt.hydration.as_mut().expect("Aventure hydration");
        water.load(&sac.contenants);
        let levels = self.carried().filter(|(p, _)| p.kind == "bottle");
        for (container, (_, h)) in water.stock.iter_mut().zip(levels) {
            container.units[0] = f64::from(h.water_ml) / 1000.;
        }

        let thermal = rt.thermal.as_mut().expect("Aventure thermal");
        let old = std::mem::take(&mut thermal.layers);
        thermal.load_adventure(&rt.engine.params.vetements, &sac.vetements);
        for layer in &mut thermal.layers {
            if let Some(previous) = old.iter().find(|l| l.nom == layer.nom) {
                let now_worn = layer.worn;
                layer.clone_from(previous);
                layer.worn = now_worn;
            }
        }

        let mut next = GearRun::new(gear);
        if let Some(sole) = self.worn("shoes").and_then(|p| p.sole) {
            next.set_game_sole(sole);
        }
        next.equip.crampons = next.sac.crampons.emporte;
        next.equip.batons = next.sac.batons.emporte;
        next.equip.piolet = next.sac.piolet.emporte;
        let load = self.load();
        let fill = f64::from(load.used) / f64::from(load.carrier.ml.max(1));
        next.set_packing(accessories, fill, f64::from(load.carrier.sway) / 100.);
        let current = rt.gear.get_or_insert_with(GearRun::default);
        current.sac = next.sac;
        current.equip = next.equip;
        current.properties = next.properties;
    }

    pub(in crate::sortie::sim::aventure) fn sync_consumables(&mut self, run: &Sortie) {
        let rt = &run.rt;
        let water = rt.hydration.as_ref().expect("Aventure hydration");
        let levels = self
            .stock
            .iter_mut()
            .filter(|(id, h)| h.carried > 0 && product(id).is_some_and(|p| p.kind == "bottle"));
        for ((_, h), container) in levels.zip(&water.stock) {
            h.water_ml = (container.units[0] * 1000.).round() as u32;
            if h.water_ml == 0 {
                h.untreated = false;
            }
        }
        let dry: f64 = rt
            .fuel
            .stock
            .iter()
            .map(|s| f64::from(s.left) * s.masse_g)
            .sum();
        self.dissolved_g = (rt.fuel.carried_g() - dry).round() as u32;
    }

    /// Same order as install(), including the zero rows for prepared drinks.
    pub fn food_id(index: usize) -> Option<&'static str> {
        foods().nth(index).map(|p| p.id)
    }

    pub(in crate::sortie::sim::aventure) fn eat(
        &mut self,
        run: &mut Sortie,
        id: &str,
    ) -> Result<()> {
        let index = foods().position(|p| p.id == id).ok_or(NOT_CARRIED)?;
        if self.count(id) == 0 {
            return Err(NOT_CARRIED);
        }
        run.rt.take_portion(index)?;
        self.remove_one(id);
        self.sync_consumables(run);
        self.install(run);
        Ok(())
    }

    /// Incident actions validate the remedy and its effect before consuming
    /// a single carried unit. Food and batteries have their own handlers.
    pub fn consume(&mut self, run: &mut Sortie, id: &str) -> Result<()> {
        if self.busy_s() != 0 || run.rt.sleep.sleeping() || run.rt.paused {
            return Err(BUSY);
        }
        if self.count(id) == 0 || !product(id).is_some_and(|p| p.kind == "care") {
            return Err(NOT_CARRIED);
        }
        self.remove_one(id);
        self.install(run);
        Ok(())
    }
}
