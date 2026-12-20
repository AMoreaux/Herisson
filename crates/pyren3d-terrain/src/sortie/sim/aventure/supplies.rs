//! Provisions for a one-way GPS estimate. The caller supplies the same
//! terrain probes as the ETA, in walking order and in simulated seconds.
use super::{Hydration, Readout, Sortie};
use crate::physio::model::f_cho;
use serde_json::{json, Value};

pub struct Supplies {
    pub gear: super::pack::RouteGear,
    water: Hydration,
    start_l: f64,
    carbs_g: f64,
}

impl Supplies {
    pub fn new(run: &Sortie) -> Self {
        let water = run.rt.hydration.clone().expect("Aventure hydration");
        Self {
            gear: Default::default(),
            start_l: water.lost_l,
            water,
            carbs_g: 0.,
        }
    }

    pub fn add(&mut self, run: &Sortie, probe: &Readout, seconds: f64) {
        let rt = &run.rt;
        let p = rt.engine.params;
        self.water.apparent_c = rt.mods.apparent_c;
        self.water.g_v_clothing = rt.thermal.as_ref().map_or(1., |t| t.g_v(&p.vetements));
        self.water.tick(&p.hydratation, probe.vo2r, seconds);
        // Plan for oxidation up to the single-source intake ceiling. The
        // remaining work draws on the athlete's own reserves.
        let demand = probe.power_w * 3.6 * f_cho(p, probe.vo2 / probe.vo2max_alt.max(1e-9))
            / p.glycogen.carb_energy_kj_per_g;
        let rate = run
            .plan_target_g_h()
            .unwrap_or(p.alimentation.plafond_glucose_g_h);
        self.carbs_g += demand.min(rate) * seconds / 3600.;
    }

    pub fn view(&self, run: &Sortie) -> Value {
        let rt = &run.rt;
        let h = rt.hydration.as_ref().expect("Aventure hydration");
        let water = h.water_left_l();
        let need = self.water.lost_l - self.start_l;
        let fuel = &rt.fuel;
        let mut carbs = fuel.mixed_carbs_g();
        let mut dilution = fuel.mix_left_l();
        for item in &fuel.stock {
            carbs += item.glucides_g * f64::from(item.left);
            dilution += item.portion.dilution_l * f64::from(item.left);
        }
        let pending = fuel.pending_g() + rt.state.dietary.available_g;
        json!({
            "waterMl": (1000. * water).round(), "needMl": (1000. * need).ceil(),
            "carbsG": carbs.round(), "needG": (self.carbs_g - pending).max(0.).ceil(),
            "mixMl": (1000. * dilution).round(),
            "deficitMl": (1000. * (-h.balance_l() - h.gastric_l).max(0.)).round()
        })
    }
}
