//! Walk every leg with the same private runner, feeding from a copy of the
//! player's pack. GPS sampling does not advance the world or generate events.
use super::super::{
    journey::{ProjectedNight, ProjectedProgress},
    HutEstimate, HutNight, SPEED,
};
use super::{itinerary::Water, json, Journey, Sortie, Supplies, Value};
use crate::aventure_atlas::StageForm;
use crate::{
    aventure::pack::{
        night::Night, CampBudget, CampMeals, CampOptions, CampSurvey, CampUsage, Meal, Pack,
    },
    physio::points_eau::WaterPoint,
    weather::Conditions,
};

pub struct Itinerary {
    progress: ProjectedProgress,
    drops: u64,
    elapsed_s: f64,
    pack: Pack,
    water: Water,
    camp_loss_ml: u32,
    start_eaten_g: f64,
    credit_g: f64,
    walk_left_s: f64,
    start_mass_g: u32,
}

impl Itinerary {
    pub fn new(run: &Sortie, pack: &Pack, journey: &Journey) -> Self {
        Self {
            progress: ProjectedProgress::new(journey, run),
            drops: journey.drops,
            elapsed_s: 0.,
            pack: pack.clone(),
            water: Water::new(run, pack),
            camp_loss_ml: 0,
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
            let _ = self.pack.eat(run, id, None);
        }
    }

    fn refill(run: &mut Sortie) {
        let h = run.rt.hydration.as_mut().unwrap();
        // Like GPS times, estimates exclude service and stop times.
        for bottle in &mut h.stock {
            bottle.units.fill(bottle.contenance_l);
        }
    }

    pub fn sample(&mut self, run: &mut Sortie, supplies: &Supplies, source: Option<&WaterPoint>) {
        if let Some(exposure) = supplies.exposure {
            self.progress.sample(run, exposure);
        }
        let ml = supplies.water_ml();
        if ml > 0 {
            self.water.drink(run, self.camp_loss_ml + ml);
        }
        if self.water.pass(source) {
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

    /// A guarded stop without explicit options uses the standard eight-hour dormitory.
    pub fn finish_at_refuge(
        &mut self,
        run: &mut Sortie,
        supplies: &Supplies,
        walk_s: f64,
        name: &str,
        pos: [f64; 3],
    ) -> (Value, StageForm) {
        let (mut report, arrival) =
            self.finish_stage_with_arrival(run, supplies, walk_s, Some(name), None);
        self.project_refuge(run, &mut report, pos, HutNight::default(), false);
        (report, arrival)
    }

    /// Real play time for service hours. GPS walking totals exclude the stops.
    pub fn elapsed_s(&self) -> f64 {
        self.elapsed_s
    }

    /// The caller verifies a guarded intermediate stop and its service hours.
    /// The public fountain remains available even if the night is unaffordable.
    pub fn project_refuge(
        &mut self,
        run: &mut Sortie,
        report: &mut Value,
        pos: [f64; 3],
        night: HutNight,
        hot: bool,
    ) -> HutEstimate {
        let stay = night.estimate(&mut self.drops, hot);
        report["refuge"] = json!(true);
        report["stay"] = json!(stay);
        if stay.available() {
            self.elapsed_s +=
                Journey::project_sleep(run, pos, ProjectedNight::Hut(night), &mut self.progress);
            self.water.wake_in_hut();
            self.walk_left_s = Journey::CAMP_WALK_S as f64;
            self.credit_g = Self::available(run);
            self.start_eaten_g = run.rt.fuel.eaten_g;
            report["morning"] = self.state(StageForm::read(run));
        }
        stay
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
        let ml = supplies.water_ml() + std::mem::take(&mut self.camp_loss_ml);
        self.water.drink(run, ml);
        let mut report = self.water.finish(ml, hut);
        if hut.is_some() {
            Self::refill(run);
        }
        self.pack.sync_consumables(run);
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
        self.elapsed_s += walk_s / SPEED;
        self.walk_left_s = (self.walk_left_s - walk_s).max(0.);
        // Preserve the fraction still due for a whole bar across short legs,
        // without billing a shortage on a previous leg a second time.
        self.credit_g = (self.credit_g + eaten - supplies.carbs_g)
            .max(-solids)
            .min(Self::available(run));
        if let Some((pos, wx)) = overnight {
            if let Some((night, setup_s)) = self.pack.projected_night(wx) {
                let options = CampOptions::default();
                let usage = self.camp(run, &mut report, pos, wx, (night, setup_s), options);
                report["campBudget"] = json!(CampBudget {
                    options,
                    usage: Some(usage)
                });
            }
        }
        self.start_mass_g = self.pack.mass_g();
        self.start_eaten_g = run.rt.fuel.eaten_g;
        (report, arrival)
    }

    /// Apply only a freshly surveyed pitch to the private forecast runner.
    pub fn project_surveyed_camp(
        &mut self,
        run: &mut Sortie,
        report: &mut Value,
        survey: CampSurvey,
    ) {
        self.project_camp(run, report, survey, CampOptions::default());
    }

    pub fn project_camp(
        &mut self,
        run: &mut Sortie,
        report: &mut Value,
        survey: CampSurvey,
        options: CampOptions,
    ) -> CampBudget {
        report["camp"] = json!(survey.plan);
        let usage = survey.night.map(|pitch| {
            let [x, y] = survey.point;
            let usage = self.camp(
                run,
                report,
                [x, y, survey.altitude],
                survey.weather,
                pitch,
                options,
            );
            self.start_mass_g = self.pack.mass_g();
            self.start_eaten_g = run.rt.fuel.eaten_g;
            usage
        });
        let budget = CampBudget { options, usage };
        report["campBudget"] = json!(budget);
        budget
    }

    fn cook(&mut self, run: &mut Sortie, pos: [f64; 3], breakfast: bool) -> (Meal, u32) {
        match self.pack.projected_meal(run, pos, breakfast) {
            Ok((name, seconds)) => {
                self.elapsed_s += f64::from(seconds) / SPEED;
                (Meal::Served(name), seconds)
            }
            Err(reason) => (Meal::Missing(reason.into()), 0),
        }
    }

    fn camp(
        &mut self,
        run: &mut Sortie,
        report: &mut Value,
        pos: [f64; 3],
        wx: Option<Conditions>,
        (mut night, setup_s): (Night, u32),
        options: CampOptions,
    ) -> CampUsage {
        let (cold, sheltered) = night.observe_weather(wx);
        let summary = night.summary();
        let before = run.rt.fuel.eaten_g;
        let lost = run.rt.hydration.as_ref().unwrap().lost_l;
        Journey::project_stop(run, pos, setup_s);
        self.elapsed_s += f64::from(setup_s) / SPEED;
        let gas_before = self.pack.projected_stock().gas_left_g;
        let mut until_wake_s = 0;
        let mut breakfast = None;
        let dinner = matches!(options.meals, CampMeals::Dinner | CampMeals::Both).then(|| {
            let (outcome, seconds) = self.cook(run, pos, false);
            until_wake_s += seconds;
            if let Meal::Served(name) = &outcome {
                report["meal"] = json!(name);
            }
            outcome
        });
        self.credit_g += run.rt.fuel.eaten_g - before;
        if self.walk_left_s > 0. {
            self.progress.stop(run);
            report["sleepWalkS"] = json!(self.walk_left_s.ceil());
        } else {
            let sleep_s = Journey::project_sleep(
                run,
                pos,
                ProjectedNight::Camp(summary.quality_pct, cold, sheltered),
                &mut self.progress,
            );
            self.elapsed_s += sleep_s;
            until_wake_s += (sleep_s * SPEED) as u32;
            if matches!(options.meals, CampMeals::Breakfast | CampMeals::Both) {
                breakfast = Some(self.cook(run, pos, true).0);
                self.progress.stop(run);
            }
            self.walk_left_s = Journey::CAMP_WALK_S as f64;
            self.credit_g = Self::available(run);
            report["recoveryPct"] = json!(summary.quality_pct);
            report["shelter"] = json!(summary.shelter);
            report["morning"] = self.state(StageForm::read(run));
        }
        // Charge the extra loss once, with the next stage's water.
        self.camp_loss_ml =
            ((run.rt.hydration.as_ref().unwrap().lost_l - lost) * 1000.).round() as u32;
        let mut usage = self.pack.projected_stock();
        usage.gas_used_g = gas_before - usage.gas_left_g;
        usage.dinner = dinner;
        usage.breakfast = breakfast;
        usage.lantern = self.pack.project_light(options.light, until_wake_s);
        usage
    }
}
