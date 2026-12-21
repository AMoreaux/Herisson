//! Walk every leg with the same private runner, feeding from a copy of the
//! player's pack. GPS sampling does not advance the world or generate events.
use super::{itinerary::Water, json, Journey, Sortie, Supplies, Value};
use crate::aventure_atlas::StageForm;
use crate::{aventure::pack::Pack, physio::points_eau::WaterPoint, weather::Conditions};

pub struct Itinerary {
    pack: Pack,
    water: Water,
    sip_ml: u32,
    start_eaten_g: f64,
    credit_g: f64,
    walk_left_s: f64,
    start_mass_g: u32,
}

impl Itinerary {
    pub fn new(run: &Sortie, pack: &Pack, journey: &Journey) -> Self {
        Self {
            pack: pack.clone(),
            water: Water::new(run, pack),
            sip_ml: 0,
            start_eaten_g: run.rt.fuel.eaten_g,
            credit_g: Self::available(run),
            walk_left_s: journey.walk_before_camp_sleep() as f64,
            start_mass_g: pack.mass_g(),
        }
    }

    fn available(run: &Sortie) -> f64 {
        run.rt.fuel.pending_g() + run.rt.state.dietary.available_g
    }

    // Consume a whole portion at half its projected demand. A prepared
    // drink contributes only as it is sipped, never when the powder is opened.
    fn feed(&mut self, run: &mut Sortie, grams: f64) {
        let fuel = &run.rt.fuel;
        let due = grams - self.credit_g - (fuel.eaten_g - self.start_eaten_g);
        if due <= 0. {
            return;
        }
        let water = run.rt.hydration.as_ref().unwrap().water_left_l();
        let choice = fuel.stock.iter().enumerate().find(|(_, item)| {
            let dilution = item.portion.dilution_l;
            item.left > 0
                && item.glucides_g > 0.
                && if dilution > 0. {
                    fuel.mix_left_l() == 0. && water >= dilution
                } else {
                    due >= item.glucides_g * 0.5
                }
        });
        if let Some(id) = choice.and_then(|(i, _)| Pack::food_id(i)) {
            // The real action can reject a portion (for instance during sleep).
            // Only successful intake will be reflected in the totals.
            let _ = self.pack.eat(run, id);
        }
    }

    fn drink(&mut self, run: &mut Sortie) {
        let mut left = f64::from(std::mem::take(&mut self.sip_ml)) / 1000.;
        let rt = &mut run.rt;
        let h = rt.hydration.as_mut().unwrap();
        for index in 0..h.stock.len() {
            if left < 1e-9 {
                break;
            }
            if let Ok(taken) = h.drink_from(index, left) {
                rt.fuel.sip_mix(taken);
                left -= taken;
            }
        }
        self.pack.sync_consumables(run);
    }

    fn refill(run: &mut Sortie) {
        let h = run.rt.hydration.as_mut().unwrap();
        // Like GPS times, estimates exclude service and stop times.
        for bottle in &mut h.stock {
            bottle.units.fill(bottle.contenance_l);
        }
    }

    pub fn sample(&mut self, run: &mut Sortie, supplies: &Supplies, source: Option<&WaterPoint>) {
        let ml = supplies.water_ml();
        if ml > 0 {
            self.sip_ml += self.water.spend_water(ml);
        }
        let refill = self.water.pass(source);
        if self.sip_ml > 0
            && (refill || f64::from(self.sip_ml) >= run.rt.engine.params.hydratation.gorgee_ml)
        {
            self.drink(run);
        }
        if refill {
            Self::refill(run);
        }
        self.feed(run, supplies.carbs_g);
    }

    fn state(&self, form: StageForm) -> Value {
        let mut state = json!(form);
        state["massG"] = json!(self.pack.mass_g());
        state
    }

    pub fn finish_stage(
        &mut self,
        run: &mut Sortie,
        supplies: &Supplies,
        walk_s: f64,
        hut: Option<&str>,
        overnight: Option<([f64; 3], Option<Conditions>)>,
    ) -> Value {
        self.finish_stage_with_arrival(run, supplies, walk_s, hut, overnight)
            .0
    }

    /// Keep a typed reading before the simulated dinner and night change the runner.
    pub fn finish_stage_with_arrival(
        &mut self,
        run: &mut Sortie,
        supplies: &Supplies,
        walk_s: f64,
        hut: Option<&str>,
        overnight: Option<([f64; 3], Option<Conditions>)>,
    ) -> (Value, StageForm) {
        let ml = supplies.water_ml();
        self.sip_ml += self.water.spend_water(ml);
        self.drink(run);
        let mut report = self.water.finish(ml, hut);
        if hut.is_some() {
            Self::refill(run);
            self.pack.sync_consumables(run);
        }
        let need = (supplies.carbs_g - self.credit_g).max(0.);
        let eaten = run.rt.fuel.eaten_g - self.start_eaten_g;
        let left = Supplies::provisions(run).0;
        // An undiluted powder cannot cover a shortfall on the completed leg.
        let solids: f64 = run
            .rt
            .fuel
            .stock
            .iter()
            .filter(|s| s.portion.dilution_l == 0.)
            .map(|s| s.glucides_g * f64::from(s.left))
            .sum();
        report["needG"] = json!(need.ceil());
        report["leftG"] = json!(left.floor());
        report["missingG"] = json!((need - eaten - solids).max(0.).ceil());
        report["startMassG"] = json!(self.start_mass_g);
        let arrival = StageForm::read(run);
        report["arrival"] = self.state(arrival);
        self.walk_left_s = (self.walk_left_s - walk_s).max(0.);
        // Preserve the fraction still due for a whole bar across short legs,
        // without billing a shortage on a previous leg a second time.
        self.credit_g = (self.credit_g + eaten - supplies.carbs_g)
            .max(-solids)
            .min(Self::available(run));
        if let Some((pos, wx)) = overnight {
            if let Some(mut night) = self.pack.projected_night(wx) {
                let (cold, sheltered) = night.observe_weather(wx);
                let summary = night.summary();
                let before = run.rt.fuel.eaten_g;
                report["meal"] = json!(self.pack.projected_meal(run));
                self.credit_g += run.rt.fuel.eaten_g - before;
                if self.walk_left_s > 0. {
                    report["sleepWalkS"] = json!(self.walk_left_s.ceil());
                } else {
                    Journey::project_sleep(run, pos, summary.quality_pct, cold, sheltered);
                    self.walk_left_s = Journey::CAMP_WALK_S as f64;
                    self.credit_g = Self::available(run);
                    report["recoveryPct"] = json!(summary.quality_pct);
                    report["shelter"] = json!(summary.shelter);
                    report["morning"] = self.state(StageForm::read(run));
                }
            }
        }
        self.start_mass_g = self.pack.mass_g();
        self.start_eaten_g = run.rt.fuel.eaten_g;
        (report, arrival)
    }
}
