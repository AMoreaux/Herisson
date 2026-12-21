//! Shared by the verified replay, the local simulation and the expedition board.
//! Scale only new income, never stored balances, fractions, stamps or expenses.
use serde_json::{json, Value};

pub(super) const MULTIPLIER: u64 = 3;

const COMMON: (&str, u64) = ("Commun", 50 * MULTIPLIER);
const UNCOMMON: (&str, u64) = ("Peu commun", 100 * MULTIPLIER);
const RARE: (&str, u64) = ("Rare", 150 * MULTIPLIER);
const EPIC: (&str, u64) = ("Épique", 500 * MULTIPLIER);
const LEGENDARY: (&str, u64) = ("Légendaire", 1000 * MULTIPLIER);

pub(super) const HUT_GOAL: u64 = 150 * MULTIPLIER;
pub(super) const ANIMAL: u64 = 50 * MULTIPLIER;
pub(super) const ISARD_GOAL: u64 = 75 * MULTIPLIER;
pub(super) const ASCENT_GOAL: u64 = 400 * MULTIPLIER;
pub(super) const PARTY_BONUS: u64 = 100 * MULTIPLIER;

pub(crate) fn discovery(
    kind: &str,
    elevation_m: f64,
    legendary: bool,
) -> Option<(&'static str, u64)> {
    match kind {
        "refuge" | "cabane" | "gite" | "lac" => Some(COMMON),
        "col" => Some(UNCOMMON),
        "sommet" if legendary => Some(LEGENDARY),
        "sommet" if elevation_m >= 3000. => Some(EPIC),
        "sommet" => Some(RARE),
        _ => None,
    }
}

pub(super) fn ui() -> Value {
    json!({
        "tiers": [COMMON, UNCOMMON, RARE, EPIC, LEGENDARY],
        "firstHut": COMMON.1, "hut": HUT_GOAL, "animal": ANIMAL,
        "isard": ISARD_GOAL, "ascent": ASCENT_GOAL,
    })
}
