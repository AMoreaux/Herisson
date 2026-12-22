//! A dry section may cross several stages. Only an accessible refill breaks it.
use super::{json, Sortie, Value};
use crate::{aventure::pack::Pack, physio::points_eau::WaterPoint};

#[derive(Default)]
pub(super) struct Water {
    bottles: Vec<&'static str>,
    capacity: u32,
    water: u32,
    // Reserved against demand, still in the bottle until the next sip.
    pending_ml: u32,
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
            bottles: pack.bottle_ids().collect(),
            capacity: pack.water_capacity_ml(),
            water: (1000. * h.water_left_l()).round() as u32,
            deficit: (1000. * (-h.balance_l() - h.gastric_l).max(0.)).round() as u32,
            filter: run.rt.has_filter(),
            ..Self::default()
        }
    }

    fn spend_water(&mut self, cumulative_ml: u32) -> u32 {
        let need = cumulative_ml - self.previous_ml + std::mem::take(&mut self.deficit);
        self.previous_ml = cumulative_ml;
        self.since_fill += need;
        self.longest = self.longest.max(self.since_fill);
        self.missing_ml += need.saturating_sub(self.water);
        let spent = self.water.min(need);
        self.water -= spent;
        spent
    }

    pub(super) fn drink(&mut self, run: &mut Sortie, cumulative_ml: u32) {
        self.pending_ml += self.spend_water(cumulative_ml);
        let rt = &mut run.rt;
        let params = &rt.engine.params.hydratation;
        let h = rt.hydration.as_mut().unwrap();
        while self.pending_ml > 0
            && (self.water == 0 || f64::from(self.pending_ml) >= params.gorgee_ml)
        {
            if let Some((index, id)) = self
                .bottles
                .iter()
                .enumerate()
                .find(|(i, id)| h.stock[*i].units[0] > 0. && rt.fuel.drinks.contains_key(**id))
            {
                let before = h.stock[index].units[0];
                let Ok(taken) = h.drink_from(index, params.gorgee_ml / 1000.) else {
                    break;
                };
                rt.fuel.sip_bottle(id, taken, before);
                self.pending_ml = self
                    .pending_ml
                    .saturating_sub((taken * 1000.).round() as u32);
                continue;
            }
            let Ok(taken) = h.drink(params) else { break };
            rt.fuel.sip_mix(taken);
            self.pending_ml = self
                .pending_ml
                .saturating_sub((taken * 1000.).round() as u32);
        }
    }

    // Hut water already corrected the deficit at departure, including
    // any fraction of a sip still due when the bottles were topped up.
    pub(super) fn wake_in_hut(&mut self) {
        self.pending_ml = 0;
        self.water = self.capacity;
        self.since_fill = 0;
        self.longest = 0;
    }

    fn fill(&mut self, name: String) {
        self.stops.push(name);
        // A refill tops up the bottles without forcing a premature sip.
        self.water = self.capacity - self.pending_ml;
        self.since_fill = self.pending_ml;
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
            "needMl":ml,"leftMl":self.water + self.pending_ml,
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
    fn carry_a_partial_sip_through_a_refill_and_empty_the_last_bottle() {
        use crate::{aventure::start, physio::hydratation::Contenant, sortie::sim::SimWeather};
        let mut run = start([0., 0., 1800.], 1780000000., SimWeather::None);
        run.rt.hydration.as_mut().unwrap().load(&[Contenant {
            nom: "Flasque".into(),
            contenance_l: 0.5,
            quantite: 1,
            masse_vide_g: Some(30.),
            plein_au_depart: true,
            filtre: false,
            copie: Default::default(),
        }]);
        let mut plan = Water {
            capacity: 500,
            water: 500,
            ..Default::default()
        };
        plan.drink(&mut run, 100);
        assert_eq!(plan.finish(100, Some("Refuge"))["leftMl"], 500);
        plan.drink(&mut run, 50);
        assert_eq!(plan.finish(50, None)["leftMl"], 350);
        plan.drink(&mut run, 360);
        let last = plan.finish(360, None);
        assert_eq!(last["leftMl"], 0);
        assert_eq!(last["missingMl"], 10);
        assert_eq!(last["capacityGapMl"], 10);
        let h = run.rt.hydration.as_ref().unwrap();
        assert!(h.all_empty());
        assert!((h.drunk_l - 0.5).abs() < 1e-8);
    }

    #[test]
    fn hut_sleep_covers_the_pending_sip_before_the_next_dry_section() {
        let mut plan = Water {
            capacity: 500,
            water: 400,
            pending_ml: 100,
            ..Default::default()
        };
        plan.finish(0, Some("Refuge"));
        plan.wake_in_hut();
        let next = plan.finish(500, None);
        assert_eq!(next["missingMl"], 0);
        assert_eq!(next["capacityGapMl"], 0);
        assert_eq!(next["leftMl"], 0);
    }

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
