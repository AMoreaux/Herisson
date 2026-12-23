//! A deployed shelter stays allocated to the backpack. This keeps load,
//! capacity and inventory receipts unchanged across setup, rescue and resume.
use super::site::{Pitch, Terrain};
use super::{product, Pack, Result, Slot, Sortie, BUSY, INVALID};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Camp {
    id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    site: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    terrain: Option<Terrain>,
    // Simulation seconds. Zero means the shelter is ready, not folded.
    remaining: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) lantern: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) cooking: Option<super::cooking::Cooking>,
}

/// Local rendering only. All references come from the game catalogue.
#[derive(Clone, Copy, Debug)]
pub struct CampView {
    pub site: Option<u8>,
    pub shelter: &'static str,
    pub progress: f32,
    pub duvet: Option<&'static str>,
    pub cooking: bool,
    pub lantern: Option<&'static str>,
    pub pad: Option<&'static str>,
}

impl Pack {
    pub(super) fn pitch(&self) -> Option<Pitch> {
        let c = self.camp.as_ref()?;
        Some(Pitch {
            site: c.site?,
            terrain: c.terrain?,
        })
    }

    pub fn camp_view(&self) -> Option<CampView> {
        let camp = self.camp.as_ref()?;
        let shelter = product(&camp.id)?;
        let duration = shelter.camp?.setup_seconds()?;
        let (duvet, pad) = if camp.remaining == 0 {
            self.best_bedding()
        } else {
            (None, None)
        };
        Some(CampView {
            site: camp.site,
            shelter: shelter.id,
            progress: 1. - camp.remaining as f32 / duration as f32,
            cooking: camp.cooking.is_some(),
            lantern: camp.lantern.as_deref().and_then(product).map(|p| p.id),
            duvet,
            pad,
        })
    }

    pub(super) fn setup_seconds(&self, id: &str) -> Option<u32> {
        let holding = self.stock.get(id)?;
        if holding.slot != Slot::Bag || holding.carried != 1 {
            return None;
        }
        product(id)?.camp?.setup_seconds()
    }

    pub(super) fn check_camp(&self) -> Result<()> {
        if let Some(camp) = &self.camp {
            if camp.site.is_some_and(|s| s >= 8)
                || camp
                    .terrain
                    .is_some_and(|t| camp.site.is_none() || t.slope > super::site::MAX_SLOPE_PCT)
                || camp.remaining > self.setup_seconds(&camp.id).ok_or(INVALID)?
            {
                return Err(INVALID);
            }
            if let Some(id) = &camp.lantern {
                if camp.remaining != 0 || self.lantern_remaining(id).unwrap_or_default() == 0 {
                    return Err(INVALID);
                }
            }
            if let Some(cook) = &camp.cooking {
                self.check_cooking(cook)?;
            }
        }
        Ok(())
    }

    // A transfer can affect the stock, never the active shelter or its timers.
    pub fn same_camp_activity(&self, other: &Self) -> bool {
        self.camp
            .as_ref()
            .map(|c| (&c.id, c.site, c.terrain, c.remaining))
            == other
                .camp
                .as_ref()
                .map(|c| (&c.id, c.site, c.terrain, c.remaining))
            && self.same_cooking(other)
            && self.lit_lantern() == other.lit_lantern()
    }

    pub fn camped(&self) -> bool {
        self.camp.is_some()
    }

    pub fn pitched_shelter(&self) -> Option<&str> {
        self.camp
            .as_ref()
            .filter(|c| c.remaining == 0)
            .map(|c| c.id.as_str())
    }

    pub fn camp_status(&self) -> Value {
        let Some(camp) = &self.camp else {
            return Value::Null;
        };
        let mut status = json!({"id":camp.id,"name":product(&camp.id).map(|p| &p.name),"remaining":camp.remaining});
        if let Some(site) = camp.site {
            status["direction"] = json!(super::site::direction(site).ok());
        }
        if let Some(id) = &camp.lantern {
            status["lantern"] = json!({"id":id, "remaining":self.lantern_remaining(id)});
        }
        if let Some(c) = &camp.cooking {
            status["cooking"] = c.status();
        }
        status
    }

    pub fn camp_action(
        &mut self,
        run: &Sortie,
        cmd: &Value,
        at_hut: bool,
        ground: Option<&super::CampGround<'_>>,
    ) -> Result<()> {
        if self.busy_s() != 0 || run.rt.sleep.sleeping() || run.rt.paused {
            return Err(BUSY);
        }
        let id = cmd["id"].as_str().ok_or("Choisis un abri.")?;
        match cmd["op"].as_str() {
            Some("pitch") => {
                if self.camped() {
                    return Err("Replie d’abord ton abri.");
                }
                let remaining = self
                    .setup_seconds(id)
                    .ok_or("Emporte une tente ou un tarp dans ton sac.")?;
                if at_hut {
                    return Err("Éloigne-toi du refuge pour installer ton bivouac.");
                }
                self.hand_check(cmd, super::HandContext::Walking)?;
                let pitch = ground.ok_or("Terrain indisponible.")?.choose(id, cmd)?;
                self.camp = Some(Camp {
                    site: Some(pitch.site),
                    terrain: Some(pitch.terrain),
                    id: id.to_owned(),
                    remaining,
                    lantern: None,
                    cooking: None,
                });
            }
            Some("fold") if self.camp.as_ref().is_some_and(|c| c.id == id) => self.clear_camp(),
            _ => return Err("Cet abri n’est pas installé."),
        }
        Ok(())
    }

    pub(super) fn tick_camp(&mut self) {
        if let Some(camp) = &mut self.camp {
            camp.remaining = camp.remaining.saturating_sub(1);
        }
    }

    pub fn clear_camp(&mut self) {
        self.camp = None;
    }
}
