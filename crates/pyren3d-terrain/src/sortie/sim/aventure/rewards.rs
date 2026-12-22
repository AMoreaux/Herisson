//! Shared by the verified replay, the local simulation and the expedition board.
//! Only new income uses this schedule. Historic stamps and balances stay intact.
use serde_json::{json, Value};

const COMMON: (&str, u64) = ("Commun", 30);
const UNCOMMON: (&str, u64) = ("Peu commun", 40);
const RARE: (&str, u64) = ("Rare", 100);
const EPIC: (&str, u64) = ("Épique", 150);
const LEGENDARY: (&str, u64) = ("Légendaire", 250);

// Tracked objectives replace the ordinary payout.
pub(super) const HUT_GOAL: u64 = 3 * COMMON.1;
pub(super) const ANIMAL: u64 = 25;
pub(super) const ISARD_GOAL: u64 = ANIMAL + 30;
pub(super) const ASCENT_GOAL: u64 = 100;
pub(super) const PARTY_BONUS: u64 = 30;

pub(crate) fn discovery(
    kind: &str,
    elevation_m: f64,
    legendary: bool,
) -> Option<(&'static str, u64)> {
    match kind {
        "refuge" | "cabane" | "gite" => Some(COMMON),
        "lac" => Some(("Lac", 20)),
        "col" => Some(UNCOMMON),
        "sommet" if legendary => Some(LEGENDARY),
        "sommet" if elevation_m >= 3000. => Some(EPIC),
        "sommet" if elevation_m >= 2500. => Some(RARE),
        "sommet" => Some(("Sommet", 60)),
        _ => None,
    }
}

pub(crate) fn bonus(kind: &str, elevation_m: f64) -> u64 {
    match kind {
        "refuge" => HUT_GOAL - COMMON.1,
        "sommet" if elevation_m >= 3000. => 100,
        "sommet" => 60,
        "col" => 40,
        _ => 30,
    }
}

pub(super) fn ui() -> Value {
    json!({
        "tiers": [("Lac",20), COMMON, UNCOMMON, ("Sommet",60), RARE, EPIC, LEGENDARY],
        "firstHut": COMMON.1, "hut": HUT_GOAL, "animal": ANIMAL,
        "isard": ISARD_GOAL, "ascent": ASCENT_GOAL,
    })
}
