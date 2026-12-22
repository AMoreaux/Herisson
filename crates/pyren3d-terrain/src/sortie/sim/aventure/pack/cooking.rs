//! Cooking reserves the actions of the walker. Stock and digestion change
//! together on the last simulated second, including after a checkpoint.
use super::{product, CarbKind, Holding, Pack, Product, Result, Sortie, INVALID};
use crate::catalogue::game::CampGear;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

const BREAKFAST: &str = "ration-cafe";

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub(super) struct Cooking {
    meal: String,
    remaining: u32,
}

impl Cooking {
    pub(super) fn status(&self) -> Value {
        json!({"name":product(&self.meal).map(|p|&p.name),"remaining":self.remaining})
    }
}

impl Product {
    pub(super) fn units(&self) -> u32 {
        match self.camp {
            Some(CampGear::Gaz { gaz_g }) => u32::from(*gaz_g),
            Some(CampGear::Briquet { allumages } | CampGear::Allumettes { allumages }) => {
                u32::from(*allumages)
            }
            _ => 0,
        }
    }

    fn recipe(&self) -> Option<(u32, u8)> {
        let CampGear::Ration {
            glucides_g,
            cuisson_min,
        } = self.camp?
        else {
            return None;
        };
        Some((u32::from(*cuisson_min) * 60, *glucides_g))
    }
}

impl Holding {
    // At most one opened consumable per reference. Pack it first and put it
    // away last, even across kit changes. All others are full.
    fn available(&self, p: &Product) -> u32 {
        (self.carried * p.units()).saturating_sub(self.spent)
    }

    pub(super) fn packed_g(&self, p: &Product) -> u32 {
        let gas_used = if self.carried > 0 && matches!(p.camp, Some(CampGear::Gaz { .. })) {
            self.spent
        } else {
            0
        };
        (p.g * self.carried).saturating_sub(gas_used)
    }

    pub(super) fn supply_info(&self, p: &Product, row: &mut Value) {
        if p.units() > 0 {
            row["unitsLeft"] = json!(self.available(p));
            row["unitsReserve"] = json!(
                u64::from(self.total - self.carried) * u64::from(p.units())
                    - if self.carried == 0 {
                        u64::from(self.spent)
                    } else {
                        0
                    }
            );
            row["unit"] = json!(if matches!(p.camp, Some(CampGear::Gaz { .. })) {
                "g"
            } else {
                "allumages"
            });
        }
    }
}

#[derive(Default)]
struct Kitchen {
    stove: Option<(&'static str, u32)>,
    gas: Vec<(&'static str, u32)>,
    igniters: Vec<(&'static str, u32)>,
    meals: Vec<&'static Product>,
}

impl Kitchen {
    fn gas_g(&self) -> u32 {
        self.gas.iter().map(|g| g.1).sum()
    }

    fn ignitions(&self) -> u32 {
        self.igniters.iter().map(|i| i.1).sum()
    }

    fn ready(&self) -> Result<()> {
        let (_, cost) = self.stove.ok_or("Emporte un réchaud dans ton sac.")?;
        if self.gas_g() < cost {
            return Err("Pas assez de gaz. Emporte une cartouche au refuge.");
        }
        if self.igniters.is_empty() {
            return Err("Emporte des allumettes ou un briquet.");
        }
        if self.meals.is_empty() {
            return Err("Emporte une ration à cuisiner au bivouac.");
        }
        Ok(())
    }

    fn meal(&self, id: &str) -> Result<&'static Product> {
        self.ready()?;
        self.meals
            .iter()
            .copied()
            .find(|p| p.id == id)
            .ok_or("Choisis une ration de ton sac.")
    }
}

impl Pack {
    fn kitchen(&self) -> Kitchen {
        let mut k = Kitchen::default();
        for (p, h) in self.carried() {
            match p.camp {
                Some(CampGear::Rechaud { gaz_g_par_repas }) => {
                    let cost = u32::from(*gaz_g_par_repas);
                    if k.stove.is_none_or(|s| cost < s.1) {
                        k.stove = Some((p.id, cost));
                    }
                }
                Some(CampGear::Gaz { .. }) => k.gas.push((p.id, h.available(p))),
                Some(CampGear::Allumettes { .. } | CampGear::Briquet { .. }) => {
                    k.igniters.push((p.id, h.available(p)))
                }
                Some(CampGear::Ration { .. }) => k.meals.push(p),
                _ => {}
            }
        }
        k
    }

    // Stock only. Cooking itself still requires a fully pitched shelter.
    pub(super) fn cooking_budget(&self, has_shelter: bool) -> Value {
        let k = self.kitchen();
        let portions: u32 = k.meals.iter().map(|p| self.count(p.id)).sum();
        let gas = k.gas_g();
        let ignitions = k.ignitions();
        let gas_meals = k.stove.and_then(|(_, cost)| gas.checked_div(cost));
        let meals = if has_shelter {
            portions.min(ignitions).min(gas_meals.unwrap_or(0))
        } else {
            0
        };
        json!({
            "stove": k.stove.map(|s| s.0), "costG": k.stove.map(|s| s.1),
            "gasG": gas, "gasMeals": gas_meals, "ignitions": ignitions,
            "portions": portions, "meals": meals,
        })
    }

    pub(super) fn kitchen_info(&self) -> Value {
        if self.pitched_shelter().is_none() {
            return Value::Null;
        }
        let k = self.kitchen();
        let name = |id| product(id).map(|p| &p.name);
        let meals: Vec<_> = k.meals.iter().map(|p| {
            let (seconds, carbs) = p.recipe().expect("ration");
            json!({"id": p.id, "name": p.name, "seconds": seconds, "carbsG": carbs, "qty": self.count(p.id)})
        }).collect();
        json!({"stove":k.stove.and_then(|s|name(s.0)),"costG":k.stove.map(|s|s.1),"gasG":k.gas_g(),
        "igniter":k.igniters.first().and_then(|i|name(i.0)),"ignitions":k.ignitions(),
        "meals":meals,"error":k.ready().err()})
    }

    fn cooking(&self) -> Option<&Cooking> {
        self.camp.as_ref()?.cooking.as_ref()
    }

    pub fn cooking_s(&self) -> u32 {
        self.cooking().map_or(0, |c| c.remaining)
    }

    /// The morning shortcut uses exactly the kitchen's eligibility and fuel cost.
    pub fn breakfast_cost_g(&self) -> Option<u32> {
        if self.count(BREAKFAST) == 0 || self.busy_s() != 0 || self.pitched_shelter().is_none() {
            return None;
        }
        let kitchen = self.kitchen();
        kitchen.meal(BREAKFAST).ok()?;
        Some(kitchen.stove?.1)
    }

    /// Sample the actual simmer, also after loading a partially cooked meal.
    pub fn coffee_progress(&self) -> Option<f32> {
        let c = self.cooking().filter(|c| c.meal == BREAKFAST)?;
        let (seconds, _) = product(BREAKFAST)?.recipe()?;
        Some(1. - c.remaining as f32 / seconds as f32)
    }

    // A party transfer may change stock but cannot start, rewind or cancel a meal.
    pub(super) fn same_cooking(&self, other: &Self) -> bool {
        self.cooking() == other.cooking()
            && (self.cooking().is_none() || self.pitched_shelter() == other.pitched_shelter())
    }

    pub(super) fn begin_cooking(&mut self, id: &str) -> Result<()> {
        self.pitched_shelter()
            .ok_or("Termine le montage de ton bivouac avant de cuisiner.")?;
        let meal = self.kitchen().meal(id)?;
        let (remaining, _) = meal.recipe().ok_or(INVALID)?;
        self.camp.as_mut().expect("pitched").cooking = Some(Cooking {
            meal: id.into(),
            remaining,
        });
        Ok(())
    }

    pub(super) fn check_cooking(&self, c: &Cooking) -> Result<()> {
        if self.busy != 0
            || self.target.is_some()
            || self.pitched_shelter().is_none()
            || c.remaining == 0
        {
            return Err(INVALID);
        }
        let (duration, _) = self.kitchen().meal(&c.meal)?.recipe().ok_or(INVALID)?;
        if c.remaining > duration {
            return Err(INVALID);
        }
        Ok(())
    }

    fn spend(&mut self, id: &str, amount: u32) {
        let capacity = product(id).expect("carried supply").units();
        let h = self.stock.get_mut(id).expect("carried supply");
        let used = h.spent + amount;
        h.spent = used % capacity;
        for _ in 0..used / capacity {
            self.remove_one(id);
        }
    }

    pub(super) fn tick_cooking(&mut self, run: &mut Sortie) {
        let Some(camp) = self.camp.as_mut() else {
            return;
        };
        let Some(c) = camp.cooking.as_mut() else {
            return;
        };
        c.remaining -= 1;
        if c.remaining != 0 {
            return;
        }
        let c = camp.cooking.take().expect("active cooking");
        let kitchen = self.kitchen();
        let Ok(meal) = kitchen.meal(&c.meal) else {
            return;
        };
        self.serve(run, kitchen, meal);
    }

    pub(in crate::sortie::sim::aventure) fn projected_stock(&self) -> super::CampUsage {
        let kitchen = self.kitchen();
        super::CampUsage {
            dinner: None,
            breakfast: None,
            lantern: None,
            gas_used_g: 0,
            gas_left_g: kitchen.gas_g(),
            ignitions_left: kitchen.ignitions(),
            dinners_left: kitchen
                .meals
                .iter()
                .filter(|p| p.id != BREAKFAST)
                .map(|p| self.count(p.id))
                .sum(),
            breakfasts_left: self.count(BREAKFAST),
        }
    }

    // Only the private itinerary pack may anticipate a meal without pitching.
    pub(in crate::sortie::sim::aventure) fn projected_meal(
        &mut self,
        run: &mut Sortie,
        pos: [f64; 3],
        breakfast: bool,
    ) -> Result<(String, u32)> {
        let kitchen = self.kitchen();
        let meal = kitchen
            .meals
            .iter()
            .copied()
            .filter(|p| (p.id == BREAKFAST) == breakfast)
            .max_by_key(|p| p.recipe().expect("ration").1)
            .ok_or(if breakfast {
                "Café et tartines absent du sac."
            } else {
                "Aucune ration pour le dîner."
            })?;
        kitchen.ready()?;
        let seconds = meal.recipe().ok_or(INVALID)?.0;
        crate::aventure::Journey::project_stop(run, pos, seconds);
        self.serve(run, kitchen, meal);
        Ok((meal.name.clone(), seconds))
    }

    fn serve(&mut self, run: &mut Sortie, kitchen: Kitchen, meal: &'static Product) {
        let (_, carbs) = meal.recipe().expect("ration");
        let (_, mut needed) = kitchen.stove.expect("ready stove");
        for (id, available) in kitchen.gas {
            let used = needed.min(available);
            self.spend(id, used);
            needed -= used;
            if needed == 0 {
                break;
            }
        }
        self.spend(kitchen.igniters[0].0, 1);
        self.remove_one(meal.id);
        self.install(run);
        run.rt.fuel.eat_grams(
            &run.rt.engine.params.alimentation,
            f64::from(carbs),
            CarbKind::GlucoseFructose,
        );
    }
}
