//! A dry section may cross several stages. Only an accessible refill breaks it.
use super::{json, Sortie, Value};
use crate::{aventure::pack::Pack, physio::points_eau::WaterPoint};

#[derive(Default)]
pub(super) struct Water {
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
}

impl Water {
    pub(super) fn new(run: &Sortie, pack: &Pack) -> Self {
        let h = run.rt.hydration.as_ref().expect("Aventure hydration");
        Self {
            capacity: pack.water_capacity_ml(),
            water: (1000. * h.water_left_l()).round() as u32,
            deficit: (1000. * (-h.balance_l() - h.gastric_l).max(0.)).round() as u32,
            filter: run.rt.has_filter(),
            ..Self::default()
        }
    }

    pub(super) fn spend_water(&mut self, cumulative_ml: u32) -> u32 {
        let need = cumulative_ml - self.previous_ml + std::mem::take(&mut self.deficit);
        self.previous_ml = cumulative_ml;
        self.since_fill += need;
        self.longest = self.longest.max(self.since_fill);
        self.missing_ml += need.saturating_sub(self.water);
        let spent = self.water.min(need);
        self.water -= spent;
        spent
    }

    fn fill(&mut self, name: String) {
        self.stops.push(name);
        self.water = self.capacity;
        self.since_fill = 0;
    }

    /// The caller applies visibility and the same proximity rule as "fill".
    pub(super) fn pass(&mut self, source: Option<&WaterPoint>) -> bool {
        let Some(point) = source else {
            self.nearby = None;
            return false;
        };
        if self.nearby.as_ref() == Some(&point.id) {
            return false;
        }
        self.nearby = Some(point.id.clone());
        if !point.potable && !self.filter {
            self.skipped.push(point.title());
        } else if self.capacity > 0 {
            self.fill(point.title());
            return true;
        }
        false
    }

    pub(super) fn finish(&mut self, ml: u32, hut: Option<&str>) -> Value {
        // Preserve any unmet need before topping up at the arrival hut.
        self.spend_water(ml);
        if let Some(name) = hut.filter(|_| self.capacity > 0) {
            self.fill(name.to_owned());
        }
        let report = json!({
            "needMl":ml,"leftMl":self.water,
            "missingMl":self.missing_ml,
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

    #[test]
    fn only_a_refill_breaks_a_dry_section() {
        let mut plan = Water {
            capacity: 1000,
            water: 700,
            deficit: 100,
            ..Default::default()
        };
        let a = plan.finish(600, None);
        assert_eq!(a["leftMl"], 0);
        let b = plan.finish(500, Some("Refuge"));
        assert_eq!(b["missingMl"], 500);
        assert_eq!(b["capacityGapMl"], 200);
        assert_eq!(b["leftMl"], 1000);
        let c = plan.finish(900, None);
        assert_eq!(c["capacityGapMl"], 0);
        assert_eq!(c["missingMl"], 0);
    }

    #[test]
    fn passing_a_spring_requires_a_filter_and_never_erases_an_earlier_shortage() {
        use crate::physio::points_eau::WaterKind;

        let spring = WaterPoint {
            id: "node/1".into(),
            kind: WaterKind::Source,
            potable: false,
            name: Some("Source".into()),
            lon: 0.,
            lat: 0.,
        };
        let mut at_source = Water {
            capacity: 750,
            deficit: 100,
            filter: true,
            ..Default::default()
        };
        assert!(at_source.pass(Some(&spring)));
        let report = at_source.finish(500, None);
        assert_eq!(report["missingMl"], 0);
        assert_eq!(report["leftMl"], 150);

        for filter in [true, false] {
            let mut plan = Water {
                capacity: 750,
                water: 250,
                filter,
                ..Default::default()
            };
            assert_eq!(plan.spend_water(500), 250);
            assert_eq!(plan.pass(Some(&spring)), filter);
            assert!(!plan.pass(Some(&spring)));
            let report = plan.finish(1000, None);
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
