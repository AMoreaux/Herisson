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
            "carte-1" => Some((0, 25)),
            "carte-2" => Some((1, 25)),
            "carte-3" => Some((2, 25)),
            "carte-4" => Some((3, 25)),
            "carte-5" => Some((4, 25)),
            "carte-6" => Some((5, 25)),
            "salomon-s-lab-pulsar-4" => Some((0, 175)),
            "petzl-gully-45-panne" => Some((1, 950)),
            "maurten-gel-160" => Some((2, 20)),
            "katadyn-befree-1-0l" => Some((3, 225)),
            "petzl-leopard-flexlock" => Some((4, 850)),
            "patagonia-nano-puff-jacket-homme" => Some((5, 400)),
            _ => None,
        }
    }

    pub(super) fn only(&self) -> Option<&'static str> {
        self.exclusive().map(|(i, _)| HUTS[i])
    }

    pub(super) fn price(&self) -> u64 {
        if self.consumable() {
            self.rating()
        } else {
            0
        }
    }

    // Fauna sightings are private. Verified expeditions can also earn
    // these items from milestones the replay can observe independently.
    // Animal observations stay on the device. Their alternative is the
    // only goal the authoritative journey can confirm for these products.
    fn expedition_goal(&self) -> Option<&'static str> {
        match self.id {
            "jumelles-8" => Some("Premier col"),
            "jumelles-12" => Some("3 sommets"),
            _ => None,
        }
    }

    pub(super) fn goals(&self, verified: bool) -> impl Iterator<Item = &'static str> {
        let alternative = self.expedition_goal();
        self.requirement()
            .filter(|_| !verified || alternative.is_none())
            .into_iter()
            .chain(alternative)
    }

    pub(super) fn unlocked(
        &self,
        journey: &super::super::Journey,
        confirmed: Option<&std::collections::BTreeSet<String>>,
    ) -> bool {
        self.consumable()
            || self.goals(confirmed.is_some()).any(|goal| {
                journey.earned(goal) && confirmed.is_none_or(|badges| badges.contains(goal))
            })
            || self.previous_requirement().is_some_and(|goal| {
                journey.earned_before_rebalance(goal)
                    && confirmed.is_none_or(|badges| badges.contains(goal))
            })
    }

    // Award gear for the way it is used, independently of prices and rarity.
    fn requirement(&self) -> Option<&'static str> {
        if self.consumable() {
            return None;
        }
        Some(match self.id {
            "icebreaker-merino-200-oasis-ls-crew-homme-m"
            | "kiprun-run-100-vent-h"
            | "short-trail"
            | "chaussures-sentier"
            | "frontale-compacte"
            | "ceinture-trail-2"
            | "salomon-soft-flask-500-42"
            | "montre-gps"
            | "jumelles-4" => "Premier refuge",
            "short-thermique"
            | "salomon-adv-skin-5"
            | "quechua-mh100-zip-h"
            | "quechua-mh100-demi-zip-h"
            | "kiprun-run-100-t-shirt-h"
            | "hydrapak-softflask-speed-500"
            | "kiprun-flasque-running-500" => "1 km",
            "short-double" | "katadyn-befree-0-6l" | "katadyn-befree-1-0l" => "Premier lac",
            "jumelles-8" => "Première espèce",
            "jumelles-12" => "3 espèces",
            "simond-makalu-12-semi-auto" => "3 km",
            "frontale-sprint"
            | "salomon-speedcross-6"
            | "forclaz-mt100-synthetique-h"
            | "patagonia-nano-puff-jacket-homme"
            | "patagonia-r1-air-crew-homme"
            | "hydrapak-contour-2l" => "5 km",
            "salomon-adv-skin-12"
            | "arcteryx-atom-hoody-homme"
            | "forclaz-mt500-3l"
            | "arcteryx-beta-sl-jacket-homme" => "500 m D+",
            "guetres-neige" | "raquettes-neige" | "bottes-alpines" => "Premier col",
            "broches-glace" | "sonde-neige" | "kit-mouflage" | "parapente-montagne" => {
                "Premier sommet"
            }
            "casque-escalade" => "Premier col",
            "longe-ferrata" | "mousquetons-vis" | "assureur-descendeur" | "corde-escalade-40" => {
                "Premier sommet"
            }
            "degaines-6" | "chaussons-escalade" | "corde-escalade-60" => "3 sommets",
            "gps-randonnee" | "chaussures-roche" | "salomon-s-lab-pulsar-4" => "Premier col",
            "sac-rando-20" | "baudrier" | "baudrier-club" | "corde-club" | "corde-30"
            | "petzl-ride-45" => "Premier sommet",
            "tente-altitude" | "sac-expedition-50" => "Premier 3 000",
            "sac-alpinisme-35"
            | "baudrier-leger"
            | "corde-legere"
            | "petzl-leopard-flexlock"
            | "petzl-gully-45-panne"
            | "petzl-summit-evo-52"
            | "black-diamond-distance-carbon-z-120"
            | "duvet-montagne"
            | "matelas-isolant" => "3 sommets",
            "tarp-leger" | "rechaud-compact" | "lanterne-camp" | "frontale-endurance" => {
                "3 refuges"
            }
            _ => match self.kind {
                "poles" if self.id.starts_with("kiprun-trail-carbone") => "500 m D+",
                "poles" | "jacket" | "top" | "bottle" | "chart" => "3 km",
                "axe" => "500 m D+",
                "crampons" => "Premier col",
                _ => "10 km",
            },
        })
    }

    // Only consult the former rules against the frozen pre-upgrade badges.
    fn previous_requirement(&self) -> Option<&'static str> {
        if self.consumable() {
            return None;
        }
        // New climbing products have no pre-rebalance unlock to preserve.
        if self.is_climbing() || self.kind == "alpine" || self.id == "bottes-alpines" {
            return None;
        }
        let tier = self.rating();
        Some(match self.id {
            "short-double" => "Premier lac",
            "short-thermique" | "tarp-rando" | "matelas-mousse" | "duvet-ete" | "rechaud-trek"
            | "briquet" => "1 km",
            "montre-gps" | "jumelles-4" => "Premier refuge",
            "gps-randonnee" | "jumelles-8" => "Première espèce",
            "jumelles-12" => "3 espèces",
            "corde-club" | "baudrier-club" => "500 m D+",
            "corde-legere" | "baudrier-leger" => "3 sommets",
            "tente-altitude" | "sac-expedition-50" => "Premier 3 000",
            _ => match self.kind {
                "axe" | "crampons" if tier <= 400 => "1 km",
                "axe" | "crampons" if tier <= 600 => "Premier col",
                "axe" | "crampons" => "Premier sommet",
                "middle" if tier >= 450 => "500 m D+",
                "middle" => "1 km",
                "bag" if tier >= 1500 => "Premier sommet",
                "bag" if tier >= 500 => "500 m D+",
                "bag" if tier >= 200 => "1 km",
                "shoes" if tier > 100 => "Premier col",
                "poles" if tier >= 300 => "500 m D+",
                "bottle" if tier >= 175 => "Premier lac",
                _ if tier <= 100 => "Premier refuge",
                _ if tier <= 220 => "1 km",
                _ if tier <= 500 => "500 m D+",
                _ if tier <= 950 => "10 km",
                _ => "3 sommets",
            },
        })
    }

    pub(super) fn seller(&self) -> Option<&'static str> {
        self.exclusive().map(|(i, _)| {
            [
                "La Rencluse",
                "Portillon",
                "Cap de Llauset",
                "Vénasque",
                "Maupas",
                "Hospice de France",
            ][i]
        })
    }

    pub(super) fn rating(&self) -> u64 {
        if let Some((_, price)) = self.exclusive() {
            return price;
        }
        match self.id {
            "short-trail" => 50,
            "short-double" => 100,
            "short-thermique" => 150,
            "ceinture-trail-2" => 75,
            "sac-rando-20" => 800,
            "sac-alpinisme-35" => 1500,
            "sac-expedition-50" => 2500,
            "frontale-compacte" => 75,
            "frontale-endurance" => 250,
            "piles-aaa" => 35,
            "batterie-endurance" => 35,
            "montre-gps" => 100,
            "gps-randonnee" => 250,
            "jumelles-4" => 150,
            "jumelles-8" => 400,
            "jumelles-12" => 900,
            "casque-escalade" => 250,
            "longe-ferrata" => 450,
            "mousquetons-vis" => 100,
            "degaines-6" => 500,
            "assureur-descendeur" => 175,
            "chaussons-escalade" => 350,
            "corde-escalade-40" => 950,
            "corde-escalade-60" => 1300,
            "baudrier" => 450,
            "broches-glace" => 280,
            "sonde-neige" => 125,
            "kit-mouflage" => 420,
            "parapente-montagne" => 2500,
            "raquettes-neige" => 350,
            "guetres-neige" => 95,
            "bottes-alpines" => 480,
            "corde-30" => 950,
            "pansement" => 10,
            "trousse" => 50,
            "couverture" => 30,
            "creme" => 15,
            "electrolytes" => 20,
            "petit-dejeuner" => 25,
            "repas-chaud" => 45,
            "soupe" => 20,
            "menu-montagnard" => 70,
            "baudrier-club" => 250,
            "baudrier-leger" => 650,
            "corde-club" => 600,
            "corde-legere" => 1300,
            "frontale-sprint" => 125,
            "batterie-sprint" => 35,
            "chaussures-sentier" => 65,
            "chaussures-roche" => 130,
            "tente-trek" => 650,
            "tente-altitude" => 1450,
            "tarp-rando" => 220,
            "tarp-leger" => 480,
            "duvet-ete" => 350,
            "duvet-montagne" => 850,
            "matelas-mousse" => 160,
            "matelas-isolant" => 520,
            "ration-soupe" => 40,
            "ration-cafe" => 40,
            "ration-risotto" => 40,
            "rechaud-trek" => 180,
            "rechaud-compact" => 360,
            "gaz-100" => 60,
            "gaz-230" => 60,
            "allumettes" => 10,
            "briquet" => 30,
            "lanterne-poche" => 120,
            "lanterne-camp" => 240,
            // A lighter model at equal capacity or coverage costs more.
            "salomon-soft-flask-250-28" => 25,
            "hydrapak-softflask-speed-500" => 35,
            "kiprun-flasque-running-500" => 45,
            "quechua-ecozen-500-800" => 60,
            "quechua-ecozen-100-800" => 75,
            "hydrapak-contour-2l" => 85,
            "forclaz-mt500-3l" => 135,
            "simond-makalu-12-semi-auto" => 375,
            "simond-makalu-12-auto" => 425,
            "petzl-vasak-leverlock-fil" => 500,
            "simond-ocelot-hyperlight-75" => 300,
            "simond-ocelot-hyperlight-68" => 350,
            "simond-ocelot-hyperlight-60" => 400,
            "petzl-ride-45" => 650,
            "petzl-summit-evo-52" => 700,
            "black-diamond-distance-carbon-z-120" => 350,
            "kiprun-trail-aluminium-110"
            | "kiprun-trail-aluminium-120"
            | "kiprun-trail-aluminium-130" => 175,
            "maurten-gel-100-caf-100" => 25,
            "decathlon-pate-amande-nature" | "decathlon-pate-amande-banane" => 8,
            "forclaz-mt100-synthetique-h" => 350,
            "kiprun-run-100-vent-h" => 100,
            "kiprun-run-900-wind-h" | "kiprun-coupe-vent-trail-f" => 125,
            "patagonia-houdini-homme" => 150,
            _ => {
                let e = self.entry.expect("priced game accessory");
                match self.kind {
                    "food" if e.alimentation.as_ref().is_some_and(|a| a.forme == "barre") => 15,
                    "food" if self.id.starts_with("decathlon-pate-fruits") => 8,
                    "food"
                        if e.alimentation
                            .as_ref()
                            .is_some_and(|a| a.cafeine_mg.unwrap_or_default() > 0.) =>
                    {
                        25
                    }
                    "food" => 20,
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

    pub(super) fn served(&self, hot_meal: bool) -> bool {
        self.kind != "meal" || hot_meal || self.id == "petit-dejeuner"
    }

    pub(super) fn consumable(&self) -> bool {
        matches!(self.kind, "food" | "battery" | "care" | "meal")
            || self.camp.is_some_and(|gear| gear.consumable())
    }

    fn is_climbing(&self) -> bool {
        matches!(
            self.kind,
            "helmet"
                | "lanyard"
                | "carabiners"
                | "quickdraws"
                | "descender"
                | "climbingShoes"
                | "climbingRope"
        )
    }

    // Game balance, independent of the manufacturer's technical specifications.
    pub(super) fn snack_capacity(&self) -> u32 {
        match self.id {
            "kiprun-run-900-pluie-h"
            | "kiprun-run-rain-900-f"
            | "arcteryx-beta-sl-jacket-homme" => 2,
            _ if self.kind == "jacket" => 1,
            _ => 0,
        }
    }

    pub(super) fn powder(&self) -> bool {
        self.entry
            .and_then(|e| e.alimentation.as_ref())
            .and_then(|a| a.dilution_ml)
            .unwrap_or_default()
            > 0.
    }

    pub(super) fn slots(&self) -> &'static [Slot] {
        use Slot::*;
        match self.kind {
            "bag" => &[Worn, Reserve],
            "poles" | "axe" => &[Hand, Strap, Bag, Reserve],
            "crampons" => &[Worn, Strap, Bag, Reserve],
            "bottle" if self.reservoir() => &[Hose, Bag, Reserve],
            "bottle" if self.capacity <= 500 => &[
                Pocket, FlaskRight, Hand, Bag, SideLeft, SideRight, Rear, Reserve,
            ],
            "bottle" => &[Hand, Bag, SideLeft, SideRight, Rear, Reserve],
            "food" if !self.powder() => &[
                Bag, Hand, Jacket, CoatLeft, CoatRight, ShortLeft, ShortRight, ShortBack, Waist,
                SideLeft, SideRight, Rear, Reserve,
            ],
            "battery" | "care" => &[
                Bag, Hand, CoatLeft, CoatRight, ShortLeft, ShortRight, ShortBack, Waist, Rear,
                SideLeft, SideRight, Reserve,
            ],
            "food" | "rope" => &[Bag, Hand, Rear, Reserve],
            "camp" | "alpine" => &[Bag, Reserve],
            "helmet" => &[Worn, Bag, Reserve],
            _ if self.is_climbing() => &[Bag, Reserve],
            "meal" => &[],
            _ => &[Worn, Bag, Rear, Reserve],
        }
    }
}

impl super::Pack {
    /// Only announce equipment still to collect, once the badge is usable.
    pub fn newly_available(
        &self,
        before: &std::collections::BTreeSet<String>,
        after: &std::collections::BTreeSet<String>,
        verified: bool,
    ) -> Vec<&'static str> {
        let mut names: Vec<_> = products()
            .iter()
            .filter(|p| {
                !p.consumable()
                    && !self.stock.contains_key(p.id)
                    && p.goals(verified).any(|g| after.contains(g))
                    && !p.goals(verified).any(|g| before.contains(g))
            })
            .map(|p| p.name.as_str())
            .collect();
        names.sort_by_key(|s| s.len());
        names
    }
}
