//! Only the price, stowed volume and availability of catalogue products
//! belong to Aventure. Never infer a real shelter's stock from this table.
use super::Slot;
use crate::catalogue::{self, Entree};
use std::sync::OnceLock;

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

#[derive(Default, Clone, Copy)]
pub(super) struct Carrier {
    pub ml: u32,
    pub pockets: u32,
    pub reservoir: bool,
    pub straps: &'static [&'static str],
    // Percent of the simulator's sway cost at the same actual fill ratio.
    pub sway: u32,
}

fn carrier(ml: u32) -> Carrier {
    let (pockets, reservoir, straps, sway): (_, _, &[_], _) = match ml {
        2_000 => (1, false, &[], 110),
        5_000 => (2, true, &["poles"], 80),
        12_000 => (2, true, &["poles", "axe"], 90),
        20_000 => (2, true, &["poles", "axe"], 100),
        35_000 => (2, true, &["poles", "axe", "crampons"], 105),
        50_000 => (2, true, &["poles", "axe", "crampons"], 120),
        _ => return Carrier::default(),
    };
    Carrier {
        ml,
        pockets,
        reservoir,
        straps,
        sway,
    }
}

pub(super) struct Product {
    pub id: &'static str,
    pub entry: Option<&'static Entree>,
    pub name: String,
    pub kind: &'static str,
    pub price: u64,
    pub g: u32,
    pub ml: u32,
    pub capacity: u32,
    pub only: Option<&'static str>,
    pub effect: String,
}

impl Product {
    fn catalogue(e: &'static Entree) -> Option<Self> {
        if !e.copiable() {
            return None;
        }
        let (kind, price, ml, capacity) = if let Some(a) = &e.alimentation {
            let (price, ml) = match a.forme.as_str() {
                "gel" => (15, 70),
                "barre" => (10, 100),
                "boisson" => (15, 80),
                "puree" => (15, 120),
                _ => return None,
            };
            ("food", price, ml, 0)
        } else if let Some(h) = &e.hydratation {
            let ml = h.volume_ml.round() as u32;
            (
                "bottle",
                if h.filtre() {
                    175
                } else if ml > 500 {
                    100
                } else {
                    50
                },
                ml,
                ml,
            )
        } else if let Some(v) = &e.vetement {
            match v.couche.as_str() {
                "base" => ("top", 75, 400, 0),
                "externe" => ("jacket", 200, 1_000, 0),
                "intermediaire" => ("middle", 400, 1_200, 0),
                "isolante" => ("middle", 450, 1_500, 0),
                _ => return None,
            }
        } else {
            let m = e.alpinisme.as_ref()?;
            match m.type_materiel.as_str() {
                "sac" => match m.volume_l? as u32 {
                    5 => ("bag", 200, 0, 5_000),
                    12 => ("bag", 500, 0, 12_000),
                    _ => return None,
                },
                "chaussures" => ("shoes", 100, 2_000, 0),
                "batons" => ("poles", 300, 1_500, 0),
                "crampons" => ("crampons", 600, 1_200, 0),
                "piolet" => ("axe", 800, 1_000, 0),
                _ => return None,
            }
        };
        let exclusive = match e.id.as_str() {
            "salomon-s-lab-pulsar-4" => Some((0, 175)),
            "petzl-gully-45-panne" => Some((1, 950)),
            "maurten-gel-160" => Some((2, 20)),
            "katadyn-befree-1-0l" => Some((3, 225)),
            "petzl-leopard-flexlock" => Some((4, 850)),
            "patagonia-nano-puff-jacket-homme" => Some((5, 550)),
            _ => None,
        };
        let mut effect = catalogue::ui::valeurs(e);
        if let Some(m) = e.alpinisme.as_ref() {
            if let Some(mm) = m.relief_mm {
                effect.push_str(&format!(" · crampons de {mm} mm, adhérence sur sol meuble"));
            }
            if let Some(cm) = m.longueur_cm {
                effect.push_str(&format!(" · {cm} cm"));
            }
        }
        Some(Self {
            id: &e.id,
            entry: Some(e),
            name: e.nom_copie(),
            kind,
            price: exclusive.map_or(price, |(_, p)| p),
            g: e.masse_g.round() as u32,
            ml,
            capacity,
            only: exclusive.map(|(i, _)| HUTS[i]),
            effect,
        })
    }

    pub fn carrier(&self) -> Carrier {
        if self.kind == "bag" {
            carrier(self.capacity)
        } else {
            Carrier::default()
        }
    }

    pub fn reservoir(&self) -> bool {
        self.entry
            .and_then(|e| e.hydratation.as_ref())
            .is_some_and(|h| h.type_contenant == "poche")
    }

    pub fn consumable(&self) -> bool {
        matches!(self.kind, "food" | "battery" | "care" | "meal")
    }

    pub fn slots(&self) -> &'static [Slot] {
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

    pub fn charge(&self) -> u32 {
        match self.id {
            "frontale-compacte" => 12 * 3600,
            "frontale-endurance" => 24 * 3600,
            _ => 0,
        }
    }

    pub fn spare(&self) -> Option<&'static str> {
        match self.id {
            "frontale-compacte" => Some("piles-aaa"),
            "frontale-endurance" => Some("batterie-endurance"),
            _ => None,
        }
    }

    pub fn zoom(&self) -> u8 {
        match self.id {
            "jumelles-4" => 4,
            "jumelles-8" => 8,
            "jumelles-12" => 12,
            _ => 0,
        }
    }
}

pub(super) fn products() -> &'static [Product] {
    static ALL: OnceLock<Vec<Product>> = OnceLock::new();
    ALL.get_or_init(|| {
        let mut products: Vec<_> = catalogue::bundled()
            .offered(false)
            .filter_map(Product::catalogue)
            .collect();
        // Fictional equipment. Capacities and dry masses are V1 game values.
        for (id, name, kind, price, g, ml, capacity, effect) in [
            (
                "ceinture-trail-2",
                "Ceinture de trail",
                "bag",
                75,
                110,
                0,
                2000,
                "2 L",
            ),
            (
                "sac-rando-20",
                "Sac de randonnée",
                "bag",
                800,
                650,
                0,
                20_000,
                "20 L",
            ),
            (
                "sac-alpinisme-35",
                "Sac d’alpinisme",
                "bag",
                1500,
                1050,
                0,
                35_000,
                "35 L",
            ),
            (
                "sac-expedition-50",
                "Sac d’expédition",
                "bag",
                2500,
                1600,
                0,
                50_000,
                "50 L",
            ),
            (
                "frontale-compacte",
                "Frontale compacte",
                "lamp",
                75,
                90,
                150,
                0,
                "Éco 12 h · Standard 4 h · Puissant 1 h · 3 piles AAA",
            ),
            (
                "frontale-endurance",
                "Frontale Endurance",
                "lamp",
                250,
                125,
                200,
                0,
                "Éco 24 h · Standard 8 h · Puissant 2 h · batterie Endurance",
            ),
            (
                "piles-aaa",
                "3 piles AAA",
                "battery",
                20,
                36,
                40,
                0,
                "Recharge la frontale compacte",
            ),
            (
                "batterie-endurance",
                "Batterie Endurance",
                "battery",
                50,
                55,
                60,
                0,
                "Recharge la frontale Endurance",
            ),
            (
                "jumelles-4",
                "Jumelles compactes",
                "binoculars",
                150,
                150,
                300,
                0,
                "Grossissement ×4",
            ),
            (
                "jumelles-8",
                "Jumelles randonnée",
                "binoculars",
                400,
                350,
                600,
                0,
                "Grossissement ×8",
            ),
            (
                "jumelles-12",
                "Jumelles observation",
                "binoculars",
                900,
                650,
                1000,
                0,
                "Grossissement ×12",
            ),
            (
                "baudrier",
                "Baudrier individuel",
                "harness",
                450,
                350,
                1000,
                0,
                "Encordement individuel",
            ),
            (
                "corde-30",
                "Corde collective",
                "rope",
                950,
                1500,
                5000,
                0,
                "30 m utiles pour la cordée",
            ),
            (
                "pansement",
                "Pansement anti-ampoules",
                "care",
                10,
                5,
                10,
                0,
                "Soin d’une ampoule",
            ),
            (
                "trousse",
                "Trousse de soins",
                "care",
                40,
                150,
                300,
                0,
                "Soin après une chute",
            ),
            (
                "couverture",
                "Couverture de survie",
                "care",
                30,
                60,
                100,
                0,
                "Protection temporaire contre le froid",
            ),
            (
                "creme",
                "Crème solaire",
                "care",
                15,
                25,
                30,
                0,
                "Protection contre le soleil",
            ),
            (
                "electrolytes",
                "Boisson électrolytique",
                "care",
                20,
                250,
                250,
                0,
                "Récupération après une crampe",
            ),
            (
                "repas-chaud",
                "Repas chaud",
                "meal",
                30,
                0,
                0,
                0,
                "60 g de glucides · sur place",
            ),
        ] {
            products.push(Product {
                id,
                name: name.into(),
                kind,
                price,
                g,
                ml,
                capacity,
                effect: effect.into(),
                only: None,
                entry: None,
            });
        }
        products
    })
}

pub(super) fn product(id: &str) -> Option<&'static Product> {
    products().iter().find(|p| p.id == id)
}
