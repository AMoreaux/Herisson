//! Only Aventure assigns prices, shelter exclusivity and inventory slots.
use super::Slot;
pub(super) use crate::catalogue::game::{product, products, Carrier, Product};

pub(super) const HUTS: [&str; 6] = [
    "way/220270171",
    "way/326817179",
    "way/390374444",
    "way/1190012180",
    "node/11190742937",
    "way/63820853",
];

pub(super) fn shelter(id: Option<&str>) -> Option<&'static str> {
    let id = id?;
    let raw = id.strip_prefix("refuge:").unwrap_or(id);
    HUTS.into_iter().find(|h| *h == raw)
}

impl Product {
    fn exclusive(&self) -> Option<(usize, u64)> {
        match self.id {
            "salomon-s-lab-pulsar-4" => Some((0, 175)),
            "petzl-gully-45-panne" => Some((1, 950)),
            "maurten-gel-160" => Some((2, 20)),
            "katadyn-befree-1-0l" => Some((3, 225)),
            "petzl-leopard-flexlock" => Some((4, 850)),
            "patagonia-nano-puff-jacket-homme" => Some((5, 550)),
            _ => None,
        }
    }

    pub(super) fn only(&self) -> Option<&'static str> {
        self.exclusive().map(|(i, _)| HUTS[i])
    }

    pub(super) fn price(&self) -> u64 {
        if let Some((_, price)) = self.exclusive() {
            return price;
        }
        match self.id {
            "ceinture-trail-2" => 75,
            "sac-rando-20" => 800,
            "sac-alpinisme-35" => 1500,
            "sac-expedition-50" => 2500,
            "frontale-compacte" => 75,
            "frontale-endurance" => 250,
            "piles-aaa" => 20,
            "batterie-endurance" => 50,
            "jumelles-4" => 150,
            "jumelles-8" => 400,
            "jumelles-12" => 900,
            "baudrier" => 450,
            "corde-30" => 950,
            "pansement" => 10,
            "trousse" => 40,
            "couverture" => 30,
            "creme" => 15,
            "electrolytes" => 20,
            "repas-chaud" => 30,
            _ => {
                let e = self.entry.expect("priced game accessory");
                match self.kind {
                    "food" if e.alimentation.as_ref().is_some_and(|a| a.forme == "barre") => 10,
                    "food" => 15,
                    "bottle" if e.hydratation.as_ref().is_some_and(|h| h.filtre()) => 175,
                    "bottle" if self.capacity > 500 => 100,
                    "bottle" => 50,
                    "top" => 75,
                    "jacket" => 200,
                    "middle" if e.vetement.as_ref().is_some_and(|v| v.couche == "isolante") => 450,
                    "middle" => 400,
                    "bag" if self.capacity == 5000 => 200,
                    "bag" => 500,
                    "shoes" => 100,
                    "poles" => 300,
                    "crampons" => 600,
                    "axe" => 800,
                    _ => unreachable!("missing adventure price"),
                }
            }
        }
    }

    pub(super) fn consumable(&self) -> bool {
        matches!(self.kind, "food" | "battery" | "care" | "meal")
    }

    pub(super) fn slots(&self) -> &'static [Slot] {
        use Slot::*;
        match self.kind {
            "bag" => &[Worn, Reserve],
            "poles" | "axe" => &[Hand, Strap, Bag, Reserve],
            "crampons" => &[Worn, Strap, Bag, Reserve],
            "bottle" if self.reservoir() => &[Bag, Reserve],
            "bottle" if self.capacity <= 500 => &[Pocket, Hand, Bag, Reserve],
            "bottle" => &[Hand, Bag, Reserve],
            "food" | "battery" | "care" | "rope" => &[Bag, Hand, Reserve],
            "meal" => &[],
            _ => &[Worn, Bag, Reserve],
        }
    }
}
