//! A charge is measured in whole seconds of eco lighting. Changing the beam
//! changes its drain, never the energy left in the installed set.
use super::{Engine, Kind, Point};
use serde::{Deserialize, Serialize};

const SWAP_SECONDS: u32 = 30;

#[derive(Clone, Copy, Debug, PartialEq, Deserialize, Serialize)]
pub struct LightPlan {
    pub hours: [u32; 3],
    pub grams: u32,
    mode: usize,
    spares: u8,
    auto: bool,
}

#[derive(Clone, Default, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LowCharge {
    #[serde(skip_serializing_if = "Option::is_none")]
    empty_at: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    empty_m: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    swap_at: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    swap_m: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    automatic: Option<bool>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Headlamp {
    plan: LightPlan,
    charge: u32,
    swapping: u32,
}

impl LightPlan {
    pub(super) fn valid(self) -> bool {
        self.mode < 3
            && self.spares <= 3
            && crate::catalogue::game::products().iter().any(|lamp| {
                !lamp.adventure_only
                    && lamp.hours == Some(self.hours)
                    && lamp
                        .spare
                        .and_then(crate::catalogue::game::product)
                        .is_some_and(|battery| {
                            self.grams == lamp.g + battery.g * u32::from(self.spares)
                        })
            })
    }
}

impl Headlamp {
    pub fn new(plan: LightPlan) -> Self {
        Self {
            plan,
            charge: plan.hours[0] * 3600,
            swapping: 0,
        }
    }

    fn capacity(&self) -> u32 {
        self.plan.hours[0] * 3600
    }

    fn drain(&self) -> u32 {
        self.plan.hours[0] / self.plan.hours[self.plan.mode]
    }

    pub(super) fn swapping(&self) -> bool {
        self.swapping > 0
    }

    pub fn available(&self) -> bool {
        self.charge > 0 && self.swapping == 0
    }

    pub fn set_mode(&mut self, mode: u8) -> Result<(), &'static str> {
        if mode > 2 {
            return Err("Mode d’éclairage inconnu.");
        }
        self.plan.mode = mode.into();
        Ok(())
    }

    pub fn night_cap(&self) -> Option<f64> {
        match self.plan.mode {
            0 => Some(1.8),
            1 => Some(3.0),
            _ => None,
        }
    }

    pub(crate) fn charge_percent(&self) -> u32 {
        (self.charge * 100).div_ceil(self.capacity())
    }

    pub(crate) fn spares(&self) -> u8 {
        self.plan.spares
    }

    pub fn state(&self) -> serde_json::Value {
        serde_json::json!({
            "mode": self.plan.mode,
            "percent": self.charge_percent(),
            "remainingS": self.charge.div_ceil(self.drain()),
            "spares": self.plan.spares,
            "swappingS": self.swapping,
            "auto": self.plan.auto,
        })
    }

    // Return the duration to add to the existing stationary clock.
    pub fn swap(
        &mut self,
        engine: &mut Engine,
        now: Point,
        automatic: bool,
    ) -> Result<u32, &'static str> {
        if self.swapping > 0 || self.plan.spares == 0 {
            return Err("Aucun rechange disponible ou remplacement en cours.");
        }
        if self.charge > self.capacity() / 5 {
            return Err("Remplacement disponible à partir de 20 % de charge restante.");
        }
        let event = engine.low_charge(now);
        event.swap_at = Some(now.at);
        event.swap_m = Some(now.m);
        event.automatic = Some(automatic);
        self.plan.spares -= 1;
        self.swapping = SWAP_SECONDS;
        self.charge = 0;
        Ok(SWAP_SECONDS)
    }

    pub fn tick(&mut self, engine: &mut Engine, now: Point, on: bool, running: bool) -> u32 {
        if self.swapping > 0 {
            self.swapping -= 1;
            if self.swapping == 0 {
                self.charge = self.capacity();
                engine.observe(now, Kind::Headlamp, false, 0);
            }
        } else if on && self.charge > 0 {
            let previous = self.charge;
            self.charge = self.charge.saturating_sub(self.drain());
            if previous > self.capacity() / 5 && self.charge <= self.capacity() / 5 {
                engine.low_charge(now);
            }
            if self.charge == 0 {
                let event = engine.low_charge(now);
                event.empty_at = Some(now.at);
                event.empty_m = Some(now.m);
                if running && self.plan.auto && self.plan.spares > 0 {
                    return self
                        .swap(engine, now, true)
                        .expect("empty lamp with a spare");
                }
            }
        }
        0
    }
}

impl Engine {
    fn low_charge(&mut self, now: Point) -> &mut LowCharge {
        self.observe(now, Kind::Headlamp, true, 0);
        self.journal
            .iter_mut()
            .rev()
            .find(|e| e.kind == Kind::Headlamp)
            .expect("observed headlamp")
            .headlamp
            .get_or_insert_default()
    }
}
