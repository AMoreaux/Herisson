//! Shared by the verified replay, the local simulation and the expedition board.
//! Only new income uses this schedule. Historic stamps and balances stay intact.
use serde_json::{json, Value};

const COMMON: (&str, u64) = ("Commun", 30);
const UNCOMMON: (&str, u64) = ("Peu commun", 50);
const RARE: (&str, u64) = ("Rare", 100);
const EPIC: (&str, u64) = ("Épique", 250);
const LEGENDARY: (&str, u64) = ("Légendaire", 500);

// Tracked objectives replace the ordinary payout.
pub(super) const HUT_GOAL: u64 = 3 * COMMON.1;
pub(super) const ANIMAL: u64 = 20;
pub(super) const ISARD_GOAL: u64 = 3 * ANIMAL / 2;
pub(super) const ASCENT_GOAL: u64 = 120;
pub(super) const PARTY_BONUS: u64 = 50;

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
