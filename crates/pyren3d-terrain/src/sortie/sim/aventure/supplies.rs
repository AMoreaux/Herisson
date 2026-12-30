//! Provisions for a GPS estimate. The caller supplies the same
//! terrain probes as the ETA, in walking order and in simulated seconds.
use super::{Hydration, Journey, Readout, Sortie};
use crate::physio::model::f_cho;
use crate::physio::{model::Conditions, session::StepInput};
use crate::trail_mode::exposed::Footing;
use serde_json::{json, Value};

mod itinerary;
mod profile;
mod projection;
pub use profile::{forecast_profile, ForecastTerrain};
pub use projection::Itinerary;

pub struct Supplies {
    /// Current GPS sample, before route-wide equipment requirements are combined.
    pub sample_grade: Option<crate::Difficulty>,
    pub sample_need: crate::physio::materiel::Need,
    pub gear: super::pack::RouteGear,
    pub cold: bool,
    pub hot: bool,
    exposure: Option<super::journey::Exposure>,
    water: Hydration,
    start_l: f64,
    carbs_g: f64,
}

impl Supplies {
    pub fn new(run: &Sortie) -> Self {
        let water = run.rt.hydration.clone().expect("Aventure hydration");
        Self {
            sample_grade: None,
            sample_need: Default::default(),
            exposure: None,
            gear: Default::default(),
            cold: false,
            hot: false,
            start_l: water.lost_l,
            water,
            carbs_g: 0.,
        }
    }

    /// Advance the private ETA copy only. Unlike a real outing this does not
    /// credit rewards, create incidents, consume inventory or record a GPS trace.
    pub fn project_leg(
        &mut self,
        run: &mut Sortie,
        at: Conditions,
        end: [f64; 3],
        distance: f64,
    ) -> f64 {
        self.project_sample(run, at, end, distance, None, Default::default())
    }

    fn project_sample(
        &mut self,
        run: &mut Sortie,
        at: Conditions,
        end: [f64; 3],
        distance: f64,
        bend: Option<(f64, f64)>,
        (footing, recent): (Footing, f64),
    ) -> f64 {
        let rt = &mut run.rt;
        rt.paused = false;
        rt.refuge = None;
        rt.thermal_loads.sheltered = false;
        rt.thermal_loads.shelter_weather = None;
        let mut left = distance;
        let mut seconds = 0.;
        // Bound work on steep or impassable terrain. Access warnings come
        // from the separate passage assessment, even at near-zero speed.
        while left > 1e-6 {
            let rt = &mut run.rt;
            // Use the same local walking speed as the replay while keeping
            // the ten-metre grade for the physiological tick below.
            let effort = rt.effort(false).0;
            let probe = rt.movement_probe(effort, at);
            let slope = footing.pace_grade(at.slope, recent);
            let pace = if slope == at.slope {
                probe.speed_mps
            } else {
                rt.movement_probe(effort, Conditions { slope, ..at })
                    .speed_mps
            };
            let speed = footing.limit(pace).max(0.01);
            let mut dt = (left / speed).min(5.);
            let moved_m = (speed * dt).min(left);
            if let Some((elapsed, interval)) = bend.filter(|_| left - moved_m <= 1e-6) {
                // Charge the last partial tick to effort and provisions, never
                // to distance. Ignore roundoff at an exact tick boundary.
                let duration = elapsed + seconds + dt;
                let ticks = ((duration - 1e-9) / interval).ceil();
                dt += (ticks * interval - duration).max(0.);
            }
            let frame = rt.step(StepInput {
                at,
                boost: false,
                pos: end,
                moved_m,
                dt,
            });
            self.exposure = Some(super::journey::Exposure::new(end[2], &frame.readout));
            Journey::prepare_cold(run);
            if let Some(t) = &run.rt.thermal {
                use crate::physio::thermique::ThermalState;
                self.cold |= t.state() == ThermalState::Froid;
                self.hot |= t.state() == ThermalState::Chaud;
            }
            self.add(run, &probe, dt);
            seconds += dt;
            left -= moved_m;
        }
        seconds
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

    fn provisions(run: &Sortie) -> (f64, f64) {
        let fuel = &run.rt.fuel;
        let mut carbs = fuel.mixed_carbs_g();
        let mut dilution = fuel.mix_left_l();
        for item in &fuel.stock {
            carbs += item.glucides_g * f64::from(item.left);
            dilution += item.portion.dilution_l * f64::from(item.left);
        }
        (carbs, dilution)
    }

    pub(super) fn stock(run: &Sortie) -> Value {
        let h = run.rt.hydration.as_ref().expect("Aventure hydration");
        let (carbs, dilution) = Self::provisions(run);
        json!({
            "waterMl": (1000. * h.water_left_l()).round(),
            "carbsG": carbs.round(),
            "mixMl": (1000. * dilution).round(),
            "deficitMl": (1000. * (-h.balance_l() - h.gastric_l).max(0.)).round()
        })
    }

    fn water_ml(&self) -> u32 {
        (1000. * (self.water.lost_l - self.start_l)).ceil() as u32
    }

    pub fn view(&self, run: &Sortie) -> Value {
        let mut stock = Self::stock(run);
        let pending = run.rt.fuel.pending_g() + run.rt.state.dietary.available_g;
        stock["needMl"] = json!(self.water_ml());
        stock["needG"] = json!((self.carbs_g - pending).max(0.).ceil());
        stock
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{aventure, sortie::sim::SimWeather};

    #[test]
    fn forecast_advances_only_the_trial_runner() {
        let live = aventure::start([0., 0., 2100.], 1_798_675_200., SimWeather::None);
        let mut trial = live.clone();
        trial.rt.control.set_intensity(65);
        trial.rt.thermal_loads.sheltered = true;
        let mut supplies = Supplies::new(&live);
        let at = Conditions {
            slope: 0.17,
            altitude_m: 2100.,
            moving: true,
            m_tech: 1.,
        };
        let mut seconds = 0.;
        for k in 1..=270 {
            seconds += supplies.project_leg(&mut trial, at, [3. * k as f64, 0., 2100.], 3.);
        }
        assert!(!trial.rt.thermal_loads.sheltered);
        assert!(trial.rt.state.glycogen_g < live.rt.state.glycogen_g);
        assert!((trial.rt.state.elapsed_s - live.rt.state.elapsed_s - seconds).abs() < 0.001);
        assert!((trial.rt.session.distance_m - 810.).abs() < 0.001);
        assert!(supplies.view(&live)["needMl"].as_f64().unwrap() > 0.);
        assert_eq!(live.rt.session.distance_m, 0.);
    }
}
