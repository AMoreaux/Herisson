//! Personal equipment checks for simulated passages. No result grants access,
//! replaces a confirmed party or infers a rope length from a GPS slope.
use super::{Pack, Product, Slot};
use crate::physio::materiel::{Class, Need};
use serde::Serialize;

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Technique {
    EquippedRock,
    ViaFerrata,
    Rappel,
    SteepIce,
}

impl Technique {
    fn kit(self) -> &'static [&'static str] {
        match self {
            Self::EquippedRock => &[
                "helmet",
                "harness",
                "climbingRope",
                "descender",
                "carabiners",
                "quickdraws",
                "climbingShoes",
            ],
            Self::ViaFerrata => &["helmet", "harness", "lanyard"],
            Self::Rappel => &[
                "helmet",
                "harness",
                "climbingRope",
                "descender",
                "carabiners",
            ],
            Self::SteepIce => &["helmet", "harness", "axe", "crampons"],
        }
    }

    pub(super) const ALL: [Self; 4] = [
        Self::EquippedRock,
        Self::ViaFerrata,
        Self::Rappel,
        Self::SteepIce,
    ];
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KitCheck {
    pub technique: Technique,
    pub requires: &'static [&'static str],
    pub missing: Vec<&'static str>,
    pub incompatible: Vec<&'static str>,
    pub equip: Vec<&'static str>,
    pub ready: bool,
}

fn compatible(p: &Product, required_rope_m: u16) -> bool {
    match p.kind {
        "climbingRope" => p.rope_m.is_some_and(|m| u16::from(m) >= required_rope_m),
        "crampons" | "axe" => p
            .entry
            .and_then(|e| e.usages())
            .is_some_and(|usage| usage.covers(Class::Glacier, Need::Piolet)),
        _ => true,
    }
}

impl Pack {
    /// The caller supplies the game's required rope length, not a wall height.
    /// Zero checks the category only. Two shorter ropes never add up.
    pub fn climbing_kit(&self, technique: Technique, required_rope_m: u16) -> KitCheck {
        let mut missing = Vec::new();
        let mut incompatible = Vec::new();
        let mut equip = Vec::new();
        for &kind in technique.kit() {
            let slot = match kind {
                "helmet" | "harness" | "crampons" => Slot::Worn,
                "axe" => Slot::Hand,
                _ => Slot::Bag,
            };
            let mut found = false;
            let mut suitable = false;
            let mut active = false;
            for (p, h) in self.carried().filter(|(p, _)| p.kind == kind) {
                found = true;
                if compatible(p, required_rope_m) {
                    suitable = true;
                    active |= h.slot == slot;
                }
            }
            if !found {
                missing.push(kind);
            } else if !suitable {
                incompatible.push(kind);
            } else if !active {
                equip.push(kind);
            }
        }
        KitCheck {
            technique,
            requires: technique.kit(),
            ready: missing.is_empty() && incompatible.is_empty() && equip.is_empty(),
            missing,
            incompatible,
            equip,
        }
    }
}
