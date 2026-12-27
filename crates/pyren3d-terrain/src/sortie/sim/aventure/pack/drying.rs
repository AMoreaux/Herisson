//! The thermal model owns absorbed water in carried textiles. The pack tracks
//! surface water on shoes and shells, and keeps textiles drying after deposit.
use super::{product, Pack, Product, Slot, Sortie};

// Game seconds at the slowest drying rate. A full pair takes an hour on
// the rack, a garment half an hour. This does not change shoe grip or injury risk.
const SATURATED: u32 = 7200;

fn textile(p: &Product) -> bool {
    matches!(p.kind, "jacket" | "top" | "middle" | "shorts")
}

fn surface(p: &Product) -> bool {
    p.kind == "shoes"
        || p.entry
            .and_then(|e| e.vetement.as_ref())
            .is_some_and(|v| v.impermeable)
}

fn drying_rate(p: &Product, slot: Slot) -> u32 {
    match (p.kind, slot) {
        ("shoes", Slot::Reserve) => 2,
        (_, Slot::Reserve) => 4,
        ("shoes", _) => 1,
        _ => 2,
    }
}

impl Pack {
    /// Even the shortest hut night covers the longest surface drying time.
    /// Carried textile layers are already handled by Thermal::dry_for_departure.
    pub fn dry_after_hut_night(&mut self) {
        self.damp.clear();
    }

    pub(super) fn valid_dampness(&self) -> bool {
        self.damp.iter().all(|(id, amount)| {
            (1..=SATURATED).contains(amount)
                && self.stock.get(id).is_some_and(|h| {
                    product(id).is_some_and(|p| surface(p) || h.slot == Slot::Reserve && textile(p))
                })
        })
    }

    // Called at the commit point of an inventory change, never for a preview
    // or a failed move. The layer names come from Product::name in install().
    pub(super) fn change_layers(&mut self, before: &Self, run: &mut Sortie) {
        if let Some(t) = &run.rt.thermal {
            for l in &t.layers {
                if l.impermeable || l.wetness <= 0. {
                    continue;
                }
                if let Some((p, _)) = before
                    .carried()
                    .find(|(p, _)| textile(p) && p.name == l.nom)
                {
                    if self.count(p.id) == 0 {
                        let wet = (l.wetness * f64::from(SATURATED)).round() as u32;
                        if wet > 0 {
                            self.damp.insert(p.id.into(), wet.min(SATURATED));
                        }
                    }
                }
            }
        }
        self.install(run);
        if let Some(t) = &mut run.rt.thermal {
            self.damp.retain(|id, amount| {
                if self.stock[id].slot == Slot::Reserve {
                    return true;
                }
                let Some(p) = product(id).filter(|p| !surface(p)) else {
                    return true;
                };
                if let Some(l) = t.layers.iter_mut().find(|l| l.nom == p.name) {
                    l.wetness = f64::from(*amount) / f64::from(SATURATED);
                }
                false
            });
        }
    }

    pub(super) fn dry_gear(&mut self, run: &Sortie) {
        // A guarded refuge clears the outdoor thermal reading even while
        // the route forecast is rainy. Never use that forecast on its own.
        let rain = run
            .rt
            .thermal
            .as_ref()
            .filter(|t| t.last.is_some())
            .and_then(|t| t.weather)
            .filter(|w| w.precip_mm_h >= run.rt.engine.params.vetements.mouillage_seuil_mm_h)
            .map(|w| (w.precip_mm_h.clamp(0.25, 5.) * 12.).round() as u32);
        if let Some(soak) = rain {
            for kind in ["shoes", "jacket"] {
                if let Some(p) = self.worn(kind).filter(|p| surface(p)) {
                    if let Some(amount) = self.damp.get_mut(p.id) {
                        *amount = (*amount + soak).min(SATURATED);
                    } else {
                        self.damp.insert(p.id.into(), soak);
                    }
                }
            }
        } else if self.damp.is_empty() {
            return;
        }
        self.damp.retain(|id, amount| {
            let slot = self.stock[id].slot;
            if rain.is_none() || slot != Slot::Worn {
                *amount = amount.saturating_sub(drying_rate(product(id).unwrap(), slot));
            }
            *amount > 0
        });
    }

    /// Time to a displayed 0% at the present drying rate, in dry air.
    pub(super) fn drying(&self, run: &Sortie, p: &Product) -> Option<(u32, u32)> {
        if !textile(p) && p.kind != "shoes" {
            return None;
        }
        if let Some(&amount) = self.damp.get(p.id) {
            let rate = drying_rate(p, self.stock[p.id].slot);
            return Some(((100 * amount).div_ceil(SATURATED), amount.div_ceil(rate)));
        }
        let t = run.rt.thermal.as_ref()?;
        if let Some(l) = t.layers.iter().find(|l| l.nom == p.name) {
            let pct = (100. * l.wetness).round() as u32;
            if pct > 0 {
                let protected = t.layers.iter().any(|l| l.worn && l.impermeable);
                let seconds = (l.drying_tau_s(protected) * (l.wetness / 0.005).ln()).ceil();
                return Some((pct, seconds.max(1.) as u32));
            }
        }
        Some((0, 0))
    }
}
