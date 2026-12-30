//! Race nutrition. All response curves are explicit simulation hypotheses.
//! See docs/ravitaillement-adaptatif.md for data, units and limitations.
//! Balances are incremental inventories, never blood concentrations.
use super::{
    hydratation::Hydration,
    sac::{Article, Fuel},
};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Minerals {
    pub sodium_mg: f64,
    pub potassium_mg: f64,
}

impl Minerals {
    pub(super) fn credit(&mut self, source: Self, portions: f64) {
        self.sodium_mg += portions * source.sodium_mg.max(0.);
        self.potassium_mg += portions * source.potassium_mg.max(0.);
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub enum Form {
    Drink,
    Gel,
    Puree,
    Solid,
    #[default]
    Unknown,
}

impl Form {
    pub(crate) fn transit(self) -> f64 {
        match self {
            Self::Drink => 1.15,
            Self::Gel | Self::Unknown => 1.,
            Self::Puree => 0.9,
            Self::Solid => 0.75,
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Portion {
    pub caffeine_mg: f64,
    pub dilution_l: f64,
    pub glucose_fraction: Option<f64>,
    pub form: Form,
    pub minerals: Minerals,
}

impl Portion {
    // Look up only exact, unmodified snapshots. Unknown food has no credited
    // minerals. A powder contributes no water unless a flask is actually used.
    pub(super) fn of(a: &Article) -> Self {
        let Some(reference) = a.copie.reference.as_ref().filter(|_| !a.copie.modifie) else {
            return Self::default();
        };
        let cat = crate::catalogue::bundled();
        let Some(item) = cat.get(&reference.id) else {
            return Self::default();
        };
        let Some(food) = item.alimentation.as_ref() else {
            return Self::default();
        };
        // The Dec 15 food snapshots have identical mass, form and carbs.
        // Do not disable their existing sodium/dilution after this upgrade.
        let compatible = reference.revision == cat.revision
            || (reference.revision == "2026-12-15"
                && cat.revision == "2026-12-17"
                && food.cafeine_mg.unwrap_or_default() == 0.);
        if !compatible
            || a.glucides_g_par_portion != food.glucides_g
            || a.kind != food.type_glucides.kind()
            || a.masse_g_par_portion != item.masse_g
        {
            return Self::default();
        }
        Self {
            caffeine_mg: food.cafeine_mg.unwrap_or_default(),
            dilution_l: food.dilution_ml.unwrap_or_default() / 1000.,
            glucose_fraction: food
                .ratio_glucose_fructose
                .map(|r| r.glucose / (r.glucose + r.fructose)),
            form: match food.forme.as_str() {
                "boisson" => Form::Drink,
                "gel" => Form::Gel,
                "puree" => Form::Puree,
                "barre" | "solide" => Form::Solid,
                _ => Form::Unknown,
            },
            minerals: Minerals {
                sodium_mg: food.sodium_mg.unwrap_or_default(),
                potassium_mg: 0.,
            },
        }
    }
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub struct Strategy {
    /// Constant concentrations for a scenario, mg per litre. Bottles are
    /// plain water by default, since powders are accounted for separately.
    pub drink_per_l: Minerals,
    pub sweat_per_l: Minerals,
    /// Minimum spacing, independent of the carbohydrate target in Setup.
    pub food_interval_s: u32,
}

impl Default for Strategy {
    fn default() -> Self {
        Self {
            drink_per_l: Minerals::default(),
            sweat_per_l: Minerals {
                sodium_mg: 920.,
                potassium_mg: 156.,
            },
            food_interval_s: 600,
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum GutState {
    #[default]
    Comfortable,
    Bloating,
    Nausea,
    Vomiting,
    Recovering,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Nutrition {
    pub balance_l: f64,
    pub surplus_max_l: f64,
    pub urine_l: f64,
    pub thirst: f64,
    pub sodium_balance_mg: f64,
    pub potassium_balance_mg: f64,
    pub sodium_absorbed_mg: f64,
    pub potassium_absorbed_mg: f64,
    pub sodium_sweat_mg: f64,
    pub potassium_sweat_mg: f64,
    pub dilution_risk: f64,
    pub dilution_max: f64,
    pub gut_load: f64,
    pub gut_state: GutState,
    pub bloating_s: f64,
    pub nausea_s: f64,
    pub vomiting_count: u32,
    pub expelled_water_l: f64,
    pub expelled_carbs_g: f64,
    pub recovery_s: f64,
    pub severe_s: f64,
    pub limited_s: f64,
}

fn approach(x: f64, target: f64, dt: f64, rise: f64, fall: f64) -> f64 {
    x + (target.clamp(0., 1.) - x) * (1. - (-dt / if target > x { rise } else { fall }).exp())
}

impl Nutrition {
    pub fn hold_food(&self) -> bool {
        self.recovery_s > 0. || self.gut_load >= 0.42
    }

    pub fn penalty(&self) -> f64 {
        // Extra cost of acute symptoms only. Ordinary digestive fatigue
        // is already accounted for by performance::Fatigue.gut.
        0.12 * self.dilution_risk
            + 0.16 * ((self.gut_load - 0.4) / 0.6).max(0.)
            + 0.12 * self.recovery_s / 600.
    }

    pub fn transit(&self, intensity: f64, heat: f64) -> f64 {
        (1. - 0.5 * self.gut_load - 0.6 * (intensity - 0.75).max(0.) - 0.1 * heat).clamp(0.35, 1.)
    }

    pub fn drink_budget(&self, h: &Hydration) -> f64 {
        if self.recovery_s > 480. || self.dilution_risk > 0.2 {
            return 0.;
        }
        // Thirst is a gradual signal. Do not chase all losses after a missed
        // checkpoint and never replace the same fluid twice.
        // Tolerate a small lag when thirst is low. This reserve shrinks
        // with rising thirst instead of accumulating over long races.
        let lag = (0.4 * h.absorbed_l).min(0.015 * h.mass_kg) * (1. - self.thirst);
        let deficit = (-h.balance_l() - h.gastric_l - lag).max(0.);
        let allowance = (0.15 + 0.35 * self.thirst) * (1. - 0.6 * self.gut_load);
        deficit.min(allowance).min((0.55 - h.gastric_l).max(0.))
    }

    fn update_load(
        &mut self,
        fuel: &Fuel,
        hydration: Option<&Hydration>,
        plan: &Strategy,
        load: Stress,
        dt: f64,
    ) -> f64 {
        let Stress {
            intensity,
            heat,
            tolerance,
        } = load;
        let mut absorbed = fuel.minerals_absorbed;
        let mut sweat = Minerals::default();
        let mut water = 0.;
        let mut dry = 0.;
        if let Some(h) = hydration {
            water = h.gastric_l;
            self.urine_l = h.urine_l;
            self.balance_l = h.balance_l();
            self.surplus_max_l = self.surplus_max_l.max(self.balance_l);
            absorbed.credit(plan.drink_per_l, h.absorbed_l);
            sweat.credit(plan.sweat_per_l, h.lost_l);
            let mass = h.mass_kg.max(1.);
            dry = (h.deficit() / 0.03).min(1.);
            let thirst = 40. * h.deficit_after_stomach() + 0.12 * h.factors.rate_l_h - water;
            self.thirst = approach(self.thirst, thirst, dt, 180., 90.);
            // Orally supplied salt cannot cancel excess water. A large
            // negative electrolyte balance amplifies, but never diagnoses,
            // dilution. No inferred plasma sodium or potassium.
            let unfilled = ((sweat.sodium_mg - absorbed.sodium_mg) / (mass * 100.)).clamp(0., 1.);
            let surplus = (self.balance_l / mass - 0.002).max(0.);
            let risk = surplus * (45. + 15. * unfilled);
            self.dilution_risk = approach(self.dilution_risk, risk, dt, 600., 900.);
            self.dilution_max = self.dilution_max.max(self.dilution_risk);
        }
        self.sodium_sweat_mg = sweat.sodium_mg;
        self.potassium_sweat_mg = sweat.potassium_mg;
        self.sodium_absorbed_mg = absorbed.sodium_mg;
        self.potassium_absorbed_mg = absorbed.potassium_mg;
        self.sodium_balance_mg = absorbed.sodium_mg - sweat.sodium_mg;
        self.potassium_balance_mg = absorbed.potassium_mg - sweat.potassium_mg;

        // Volume still matters, but heat and deficit already slow water
        // transit. Amplifying the same water again creates a feedback loop.
        let challenge = fuel.pending_g() / 80. * (1. + 0.35 * dry + 0.25 * heat) + water / 0.8;
        let strain = (challenge - 0.65 * (1. + 0.3 * tolerance)) * (0.55 + intensity * intensity)
            + 0.3 * self.dilution_risk;
        self.gut_load = approach(self.gut_load, strain, dt, 240., 600.);
        self.recovery_s = (self.recovery_s - dt).max(0.);
        water
    }

    fn symptoms(&self) -> GutState {
        if self.recovery_s > 0. {
            GutState::Recovering
        } else if self.gut_load >= 0.55 {
            GutState::Nausea
        } else if self.gut_load >= 0.25 {
            GutState::Bloating
        } else {
            GutState::Comfortable
        }
    }

    /// An unattended stop allows existing symptoms to subside. It cannot
    /// trigger vomiting or add symptom seconds to the recorded outing.
    pub(crate) fn recover(
        &mut self,
        fuel: &Fuel,
        hydration: Option<&Hydration>,
        plan: &Strategy,
        tolerance: f64,
        dt: f64,
    ) {
        let previous = self.gut_load;
        self.update_load(
            fuel,
            hydration,
            plan,
            Stress {
                tolerance,
                ..Stress::default()
            },
            dt,
        );
        self.gut_load = self.gut_load.min(previous);
        self.severe_s = 0.;
        self.gut_state = self.symptoms();
    }

    pub fn tick(
        &mut self,
        fuel: &mut Fuel,
        mut hydration: Option<&mut Hydration>,
        plan: &Strategy,
        load: Stress,
        dt: f64,
    ) {
        if !dt.is_finite() || dt <= 0. {
            return;
        }
        let water = self.update_load(fuel, hydration.as_deref(), plan, load, dt);
        self.severe_s = if self.gut_load >= 0.85 && self.recovery_s == 0. {
            self.severe_s + dt
        } else {
            0.
        };
        self.gut_state = if self.severe_s >= 120. && (water > 0.05 || fuel.waiting_g() > 5.) {
            self.expelled_carbs_g += fuel.expel_unpassed(0.5);
            if let Some(h) = hydration.as_mut() {
                let expelled = 0.5 * h.gastric_l;
                h.gastric_l -= expelled;
                h.expelled_l += expelled;
                self.expelled_water_l += expelled;
            }
            self.recovery_s = 600.;
            self.severe_s = 0.;
            self.vomiting_count += 1;
            GutState::Vomiting
        } else {
            self.symptoms()
        };
        match self.gut_state {
            GutState::Nausea => self.nausea_s += dt,
            GutState::Bloating => self.bloating_s += dt,
            _ => {}
        }
        if self.penalty() > 0.01 {
            self.limited_s += dt;
        }
    }
}

#[derive(Clone, Copy, Default)]
pub struct Stress {
    pub intensity: f64,
    pub heat: f64,
    pub tolerance: f64,
}

#[cfg(test)]
mod tests;
