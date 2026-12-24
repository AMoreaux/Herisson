//! Game-facing profiles. Manufacturer copies stay separate from simulated
//! accessories, which must never enter the verified Sac picker.
mod camp;

use super::{bundled, Entree};
pub(crate) use camp::CampGear;
use std::{collections::HashMap, sync::OnceLock};

#[derive(Clone, Debug, PartialEq, serde::Deserialize)]
pub(crate) struct Sole {
    pub relief_mm: f64,
    pub avant_pied_mm: f64,
    pub protegee: bool,
}

#[derive(Clone, Debug, PartialEq, serde::Deserialize)]
pub(crate) struct Extra {
    #[serde(default)]
    aventure: bool,
    glucides_g: Option<u32>,
    clo: Option<f64>,
    semelle: Option<Sole>,
    bivouac: Option<CampGear>,
    id: String,
    produit: String,
    kind: String,
    masse_g: u32,
    volume_ml: u32,
    #[serde(default)]
    capacite_ml: u32,
    #[serde(default)]
    variante: String,
    #[serde(default)]
    zoom: u8,
    longueur_m: Option<u8>,
    hours: Option<[u32; 3]>,
    spare: Option<String>,
}

#[derive(Default, Clone, Copy)]
pub(crate) struct Carrier {
    pub ml: u32,
    pub pockets: u32,
    pub reservoir: bool,
    pub straps: &'static [&'static str],
    // Percent of the simulator's sway cost at the same actual fill ratio.
    pub sway: u32,
}

fn carrier(id: &str, ml: u32) -> Carrier {
    let (pockets, reservoir, straps, sway): (_, _, &[_], _) = match id {
        "ceinture-trail-2" => (1, false, &[], 110),
        "salomon-adv-skin-5" => (2, true, &["poles"], 80),
        "salomon-adv-skin-12" => (2, true, &["poles", "axe"], 90),
        "sac-rando-20" => (2, true, &["poles", "axe"], 100),
        "sac-alpinisme-35" => (2, true, &["poles", "axe", "crampons"], 105),
        "sac-expedition-50" => (2, true, &["poles", "axe", "crampons"], 120),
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

pub(crate) struct Product {
    pub id: &'static str,
    pub entry: Option<&'static Entree>,
    pub name: String,
    pub kind: &'static str,
    pub g: u32,
    pub ml: u32,
    pub capacity: u32,
    pub hours: Option<[u32; 3]>,
    pub spare: Option<&'static str>,
    pub zoom: u8,
    pub rope_m: Option<u8>,
    pub effect: String,
    pub adventure_only: bool,
    pub carbs: Option<u32>,
    pub clo: Option<f64>,
    pub sole: Option<&'static Sole>,
    pub camp: Option<&'static CampGear>,
}

impl Product {
    fn catalogue(e: &'static Entree) -> Option<Self> {
        if !e.copiable() {
            return None;
        }
        // Packed volumes are game assumptions. Container and pack capacities
        // come from the same reference that fills the course kit.
        let (kind, ml, capacity) = if let Some(a) = &e.alimentation {
            let ml = match a.forme.as_str() {
                "gel" => 70,
                "barre" => 100,
                "boisson" => 80,
                "puree" => 120,
                _ => return None,
            };
            ("food", ml, 0)
        } else if let Some(h) = &e.hydratation {
            let ml = h.volume_ml.round() as u32;
            ("bottle", ml, ml)
        } else if let Some(v) = &e.vetement {
            match v.couche.as_str() {
                "base" => ("top", 400, 0),
                "externe" => ("jacket", 1000, 0),
                "intermediaire" => ("middle", 1200, 0),
                "isolante" => ("middle", 1500, 0),
                _ => return None,
            }
        } else {
            let m = e.alpinisme.as_ref()?;
            match m.type_materiel.as_str() {
                "sac" => ("bag", 0, (m.volume_l? * 1000.).round() as u32),
                "chaussures" => ("shoes", 2000, 0),
                "batons" => ("poles", 1500, 0),
                "crampons" => ("crampons", 1200, 0),
                "piolet" => ("axe", 1000, 0),
                _ => return None,
            }
        };
        Some(Self {
            id: &e.id,
            entry: Some(e),
            name: e.nom_copie(),
            kind,
            g: e.masse_g.round() as u32,
            ml,
            capacity,
            effect: super::ui::valeurs(e),
            adventure_only: false,
            carbs: None,
            clo: None,
            sole: None,
            camp: None,
            hours: None,
            spare: None,
            zoom: 0,
            rope_m: None,
        })
    }

    fn extra(a: &'static Extra) -> Self {
        let effect = if let Some([eco, standard, high]) = a.hours {
            format!(
                "Éco {eco} h · Standard {standard} h · Puissant {high} h · {}",
                a.variante
            )
        } else if let Some(carbs) = a.glucides_g {
            format!("{carbs} g de glucides · sur place")
        } else if let Some(clo) = a.clo {
            format!("Isolation {clo:.2} clo").replace('.', ",")
        } else if let Some(s) = &a.semelle {
            format!(
                "Relief {} mm · Avant-pied {} mm · Protection {}",
                s.relief_mm,
                s.avant_pied_mm,
                if s.protegee { "élevée" } else { "légère" }
            )
        } else if let Some(gear) = &a.bivouac {
            gear.description()
        } else if a.zoom > 0 {
            format!("Grossissement ×{}", a.zoom)
        } else if a.capacite_ml > 0 {
            format!("{} L", a.capacite_ml / 1000)
        } else {
            a.variante.clone()
        };
        Self {
            id: &a.id,
            entry: None,
            name: a.produit.clone(),
            kind: &a.kind,
            g: a.masse_g,
            ml: a.volume_ml,
            capacity: a.capacite_ml,
            effect,
            adventure_only: a.aventure,
            carbs: a.glucides_g,
            clo: a.clo,
            sole: a.semelle.as_ref(),
            camp: a.bivouac.as_ref(),
            hours: a.hours,
            spare: a.spare.as_deref(),
            zoom: a.zoom,
            rope_m: a.longueur_m,
        }
    }

    pub fn carrier(&self) -> Carrier {
        if self.kind == "bag" {
            carrier(self.id, self.capacity)
        } else {
            Carrier::default()
        }
    }

    pub fn reservoir(&self) -> bool {
        self.entry
            .and_then(|e| e.hydratation.as_ref())
            .is_some_and(|h| h.type_contenant == "poche")
    }

    pub fn charge(&self) -> u32 {
        self.hours.map_or(0, |h| h[0] * 3600)
    }

    // Adventure mode zero is off. Its preview shows the eco runtime.
    pub fn mode_cost(&self, mode: u8) -> u32 {
        let h = self.hours.expect("lamp profile");
        h[0] / h[usize::from(mode.saturating_sub(1))]
    }
}

pub(crate) fn products() -> &'static [Product] {
    static ALL: OnceLock<Vec<Product>> = OnceLock::new();
    ALL.get_or_init(|| {
        let c = bundled();
        c.offered(false)
            .filter_map(Product::catalogue)
            .chain(c.game.iter().map(Product::extra))
            .collect()
    })
}

pub(crate) fn product(id: &str) -> Option<&'static Product> {
    // Lookups only. Keep the catalogue's original order for display.
    static BY_ID: OnceLock<HashMap<&str, &Product>> = OnceLock::new();
    BY_ID
        .get_or_init(|| products().iter().map(|p| (p.id, p)).collect())
        .get(id)
        .copied()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn one_profile_per_reference_and_valid_accessories() {
        let c = bundled();
        assert_eq!(c.game.len(), 74);
        let mut ids = std::collections::BTreeSet::new();
        assert!(product("unknown").is_none());
        for p in products() {
            assert!(ids.insert(p.id));
            assert!(std::ptr::eq(p, product(p.id).unwrap()));
            if let Some(e) = p.entry {
                assert_eq!(p.g as f64, e.masse_g);
                assert_eq!(p.name, e.nom_copie());
            }
            if p.kind == "bag" {
                assert_eq!(p.carrier().ml, p.capacity);
            }
            if p.kind == "lamp" {
                assert_eq!(product(p.spare.unwrap()).unwrap().kind, "battery");
                for (i, hour) in p.hours.unwrap().into_iter().enumerate() {
                    assert_eq!(p.charge() / p.mode_cost(i as u8 + 1), hour * 3600);
                }
            }
        }
        assert_eq!(ids.len(), c.offered(false).count() + c.game.len());
    }
}
