//! Meals and lighting for one planned pitch. Only the itinerary's private
//! copy of the pack may be charged for the selected services.
use super::{Deserialize, Pack, Serialize};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CampOptions {
    pub meals: CampMeals,
    pub light: CampLight,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CampMeals {
    None,
    #[default]
    Dinner,
    Breakfast,
    Both,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CampLight {
    #[default]
    Off,
    HalfHour,
    Hour,
    TwoHours,
    Overnight,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct CampBudget {
    pub options: CampOptions,
    // Preserve choices for a later estimate even when no pitch was found.
    pub usage: Option<CampUsage>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CampUsage {
    pub dinner: Option<Meal>,
    pub breakfast: Option<Meal>,
    pub gas_used_g: u32,
    pub gas_left_g: u32,
    pub ignitions_left: u32,
    pub dinners_left: u32,
    pub breakfasts_left: u32,
    pub lantern: Option<LanternUse>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Meal {
    Served(String),
    Missing(String),
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanternUse {
    name: Option<String>,
    need_s: u32,
    used_s: u32,
    left_s: u32,
}

impl Pack {
    // One lamp per pitch. Do not silently swap batteries during sleep or
    // assume a recharge at a hut. Fixed durations only budget battery life.
    pub(in crate::sortie::sim::aventure) fn project_light(
        &mut self,
        choice: CampLight,
        until_wake_s: u32,
    ) -> Option<LanternUse> {
        let need_s = match choice {
            CampLight::Off => return None,
            CampLight::HalfHour => 1800,
            CampLight::Hour => 3600,
            CampLight::TwoHours => 7200,
            CampLight::Overnight if until_wake_s == 0 => return None,
            CampLight::Overnight => until_wake_s,
        };
        let lamp = self
            .carried()
            .filter_map(|(p, _)| Some((p, self.lantern_remaining(p.id)?)))
            .max_by_key(|(_, left)| *left);
        let mut usage = LanternUse {
            name: None,
            need_s,
            used_s: 0,
            left_s: 0,
        };
        if let Some((p, left)) = lamp {
            usage.name = Some(p.name.clone());
            usage.used_s = left.min(need_s);
            usage.left_s = left - usage.used_s;
            self.stock.get_mut(p.id).expect("carried lantern").spent += usage.used_s;
        }
        Some(usage)
    }
}
