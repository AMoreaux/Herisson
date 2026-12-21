//! Consumables cross stage boundaries even though each GPS profile is
//! projected independently. Only water stops reset the fluid supply.
use super::{json, Sortie, Supplies, Value};
use crate::{aventure::pack::Pack, physio::points_eau::WaterPoint};

#[derive(Default)]
pub struct Itinerary {
    capacity: u32,
    water: u32,
    deficit: u32,
    since_fill: u32,
    longest: u32,
    previous_ml: u32,
    missing_ml: u32,
    filter: bool,
    nearby: Option<String>,
    stops: Vec<String>,
    skipped: Vec<String>,
    carbs_g: f64,
    pending_g: f64,
}

impl Itinerary {
    pub fn new(run: &Sortie, pack: &Pack) -> Self {
        let h = run.rt.hydration.as_ref().expect("Aventure hydration");
        Self {
            capacity: pack.water_capacity_ml(),
            water: (1000. * h.water_left_l()).round() as u32,
            deficit: (1000. * (-h.balance_l() - h.gastric_l).max(0.)).round() as u32,
            filter: run.rt.has_filter(),
            carbs_g: Supplies::provisions(run).0,
            pending_g: run.rt.fuel.pending_g() + run.rt.state.dietary.available_g,
            ..Self::default()
        }
    }

    fn spend_water(&mut self, cumulative_ml: u32) {
        let need = cumulative_ml - self.previous_ml + std::mem::take(&mut self.deficit);
        self.previous_ml = cumulative_ml;
        self.since_fill += need;
        self.longest = self.longest.max(self.since_fill);
        self.missing_ml += need.saturating_sub(self.water);
        self.water = self.water.saturating_sub(need);
    }

    fn fill(&mut self, name: String) {
        self.stops.push(name);
        self.water = self.capacity;
        self.since_fill = 0;
    }

    /// The caller applies visibility and the same proximity rule as "fill".
    pub fn pass(&mut self, supplies: &Supplies, source: Option<&WaterPoint>) {
        let Some(point) = source else {
            self.nearby = None;
            return;
        };
        if self.nearby.as_ref() == Some(&point.id) {
            return;
        }
        self.nearby = Some(point.id.clone());
        if !point.potable && !self.filter {
            self.skipped.push(point.title());
        } else if self.capacity > 0 {
            // At departure, fill first so the initial deficit can use this water.
            let ml = supplies.water_ml();
            if ml > 0 {
                self.spend_water(ml);
            }
            self.fill(point.title());
        }
    }

    pub fn finish_stage(&mut self, supplies: &Supplies, refill_hut: Option<&str>) -> Value {
        self.finish(supplies.water_ml(), supplies.carbs_g, refill_hut)
    }

    fn finish(&mut self, ml: u32, grams: f64, hut: Option<&str>) -> Value {
        // Preserve any unmet need before topping up at the arrival hut.
        self.spend_water(ml);
        if let Some(name) = hut.filter(|_| self.capacity > 0) {
            self.fill(name.to_owned());
        }
        let credit = self.pending_g.min(grams);
        self.pending_g -= credit;
        let need_g = grams - credit;
        let missing_g = (need_g - self.carbs_g).max(0.);
        self.carbs_g = (self.carbs_g - need_g).max(0.);
        let report = json!({
            "needMl":ml,"needG":need_g.ceil(),"leftMl":self.water,"leftG":self.carbs_g.floor(),
            "missingMl":self.missing_ml,"missingG":missing_g.ceil(),
            "capacityGapMl":self.longest.saturating_sub(self.capacity),
            "fills":self.stops,"skipped":self.skipped,
        });
        self.previous_ml = 0;
        self.missing_ml = 0;
        self.longest = self.since_fill;
        self.stops.clear();
        self.skipped.clear();
        report
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{aventure, sortie::sim::SimWeather};

    #[test]
    fn only_a_refill_breaks_a_dry_section() {
        let mut plan = Itinerary {
            capacity: 1000,
            water: 700,
            deficit: 100,
            pending_g: 20.,
            carbs_g: 45.,
            ..Default::default()
        };
        let a = plan.finish(600, 10., None);
        assert_eq!(a["leftMl"], 0);
        assert_eq!(a["leftG"], 45.);
        let b = plan.finish(500, 60., Some("Refuge"));
        assert_eq!(b["missingMl"], 500);
        assert_eq!(b["capacityGapMl"], 200);
        assert_eq!(b["missingG"], 5.);
        assert_eq!(b["leftMl"], 1000);
        let c = plan.finish(900, 12., None);
        assert_eq!(c["capacityGapMl"], 0);
        assert_eq!(c["missingMl"], 0);
        assert_eq!(c["missingG"], 12.);
    }

    #[test]
    fn passing_a_spring_requires_a_filter_and_never_erases_an_earlier_shortage() {
        use crate::physio::points_eau::WaterKind;
        let run = aventure::start([0., 0., 1800.], 1_798_675_200., SimWeather::None);
        let mut s = Supplies::new(&run);
        let spring = WaterPoint {
            id: "node/1".into(),
            kind: WaterKind::Source,
            potable: false,
            name: Some("Source".into()),
            lon: 0.,
            lat: 0.,
        };
        let mut at_source = Itinerary {
            capacity: 750,
            deficit: 100,
            filter: true,
            ..Default::default()
        };
        at_source.pass(&s, Some(&spring));
        let report = at_source.finish(500, 0., None);
        assert_eq!(report["missingMl"], 0);
        assert_eq!(report["leftMl"], 150);

        s.water.lost_l = 0.5;
        for filter in [true, false] {
            let mut plan = Itinerary {
                capacity: 750,
                water: 250,
                filter,
                ..Default::default()
            };
            plan.pass(&s, Some(&spring));
            plan.pass(&s, Some(&spring));
            let report = plan.finish(1000, 0., None);
            assert_eq!(report["missingMl"], if filter { 250 } else { 750 });
            assert_eq!(report["leftMl"], if filter { 250 } else { 0 });
            assert_eq!(
                report["fills"].as_array().unwrap().len(),
                usize::from(filter)
            );
            assert_eq!(
                report["skipped"].as_array().unwrap().len(),
                usize::from(!filter)
            );
        }
    }
}
