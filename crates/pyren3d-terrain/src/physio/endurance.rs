//! Slow components of fatigue in continuous-intensity runs. All coefficients
//! are simulation assumptions. The three indices are not clinical measures.
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Endurance {
    pub central: f64,
    pub peripheral: f64,
    pub metabolic: f64,
}

/// Realized work for one step. Fuel rate is the fraction of starting
/// glycogen-equivalent strain per hour, including lipid substitution load.
pub(super) struct Work {
    pub intensity: f64,
    pub legs: f64,
    pub heat: f64,
    pub cold_strain: f64,
    pub fuel_rate: f64,
    pub reserve: f64,
    pub endurance: f64,
    pub recovery: f64,
}

impl Endurance {
    /// Loss of maximum recruitable aerobic reserve. Distinct from the
    /// short high-intensity reserve and the low-glycogen safety cap.
    pub fn power_loss(self) -> f64 {
        0.12 * self.central + 0.14 * self.peripheral + 0.06 * self.metabolic
    }

    /// Reduction of distance per stride at unchanged metabolic power.
    pub fn stride_loss(self) -> f64 {
        self.stride_loss_at(0.)
    }

    pub(super) fn stride_loss_at(self, drive: f64) -> f64 {
        // Spare capacity masks a small loss of recruitment early in a run.
        let burden = 0.30 * self.central * (1. - 0.75 * drive)
            + 0.45 * self.peripheral
            + 0.25 * self.metabolic;
        // Smooth transition to a plateau as energy and gear limits take over.
        let x = ((burden - 0.12) / 0.72).clamp(0., 1.);
        0.105 * x * x * (3. - 2. * x)
    }

    // A broad transition around 15 moving hours, not a threshold at 15 h.
    // More durable runners reach the midpoint up to two hours later.
    fn prolonged(hours: f64, skill: f64) -> f64 {
        let x = ((hours - 12. - 2. * skill) / 6.).clamp(0., 1.);
        x * x * (3. - 2. * x)
    }

    pub(super) fn resistance(moving_s: f64, skill: f64, generic: f64) -> f64 {
        skill * (1. + 0.5 * generic * Self::prolonged(moving_s / 3600., skill))
    }

    /// Signed response to prolonged braking and fuel demand. This only
    /// redistributes stride efficiency around the neutral athlete. Neither
    /// the athlete's VO2max nor a predicted finish is used as a trait.
    pub(super) fn late_response(self, moving_s: f64, eccentric_m: f64, skill: f64) -> f64 {
        if moving_s <= 21600. || skill == 0. {
            return 0.;
        }
        let hours = moving_s / 3600.;
        let sustained = ((hours - 6.) / 10.).min(1.);
        let load = ((eccentric_m - 2400.) / 4000.).clamp(0., 1.);
        let phase = Self::prolonged(hours, skill);
        let rate = eccentric_m / hours;
        let braking = ((rate - 200.) / 120.).clamp(0., 1.).powi(2);
        // As the run progresses, distinguish sustained fast braking under
        // neuromuscular strain from moderate descents with time to recover.
        let neural = 0.5 * (self.central + self.peripheral);
        let heavy = braking.powi(3) * (1. + 0.7 * neural);
        let mechanical = braking + phase * (heavy - braking);
        // On very long outings fuel and central fatigue also matter at low
        // braking rates. Only use the share not explained by braking.
        let depletion = 0.5 * (self.metabolic + self.central) * ((hours - 24.) / 9.).clamp(0., 1.);
        let demand = mechanical + (1. - mechanical).max(0.) * depletion;
        0.095 * sustained * load * demand * (2. * skill).tanh()
    }

    pub(super) fn advance(&mut self, w: Work, dt: f64, exposure: f64) {
        // Exact solution of dx/dh = work*(1-x) - recovery*x for fixed
        // rates. A walking break helps more than another hard climb.
        let hours = dt.max(0.) / 3600.;
        let relief = (1. - w.intensity / 0.43).clamp(0., 1.) * w.recovery;
        // A halt unloads the legs. Only the reversible part of a large
        // neuromuscular burden responds on a minutes timescale. This
        // never replenishes substrates or removes eccentric damage.
        if w.intensity == 0. {
            // An insulation deficit at rest reduces the fast component.
            let comfort = 1. - w.cold_strain.clamp(0., 1.);
            let released = -(-hours * 8. * w.recovery * comfort).exp_m1();
            for x in [&mut self.central, &mut self.peripheral] {
                *x -= (*x - 0.30).max(0.) * released;
            }
        }
        let update = |x: &mut f64, work: f64, rest: f64| {
            let gain = exposure * work * (1. - 0.30 * w.endurance);
            let rate = gain + rest * relief;
            if rate > 0. {
                *x += (gain / rate - *x) * -(-hours * rate).exp_m1();
            }
        };
        // Sustained activation and heat, then slower local contractile
        // fatigue from propulsion and eccentric braking.
        update(
            &mut self.central,
            0.34 * w.intensity.powi(2) * (1. + 0.30 * w.heat),
            0.38,
        );
        update(&mut self.peripheral, 0.18 * w.legs, 0.09);
        // An intake only helps once the absorbed carbohydrate is oxidized.
        // Never credit a gel here a second time or refill muscle glycogen.
        let scarcity = (1. - w.reserve / 0.5).clamp(0., 1.);
        update(&mut self.metabolic, w.fuel_rate * (0.35 + scarcity), 0.22);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slow_fatigue_is_bounded_and_stable_across_time_steps() {
        let work = || Work {
            intensity: 0.65,
            legs: 0.6,
            heat: 0.4,
            cold_strain: 0.,
            fuel_rate: 0.15,
            reserve: 0.25,
            endurance: 0.,
            recovery: 1.,
        };
        let mut coarse = Endurance::default();
        let mut fine = coarse;
        coarse.advance(work(), 3600., 1.);
        for _ in 0..3600 {
            fine.advance(work(), 1., 1.);
        }
        assert!((coarse.central - fine.central).abs() < 1e-10);
        assert!((coarse.peripheral - fine.peripheral).abs() < 1e-10);
        assert!((coarse.metabolic - fine.metabolic).abs() < 1e-10);
        coarse.advance(work(), 1e6, 1.);
        assert!(coarse.power_loss() <= 0.32 && coarse.stride_loss() <= 0.105);
    }

    #[test]
    fn short_break_relieves_only_part_of_the_neuromuscular_load() {
        let rest = |recovery, cold_strain| {
            let mut fatigue = Endurance {
                central: 0.8,
                peripheral: 0.8,
                metabolic: 0.8,
            };
            fatigue.advance(
                Work {
                    intensity: 0.,
                    legs: 0.,
                    heat: 0.,
                    cold_strain,
                    fuel_rate: 0.,
                    reserve: 0.,
                    endurance: 0.,
                    recovery,
                },
                600.,
                1.,
            );
            fatigue
        };
        let (fast, slow) = (rest(1.4, 0.), rest(0.6, 0.));
        let cold = rest(1.4, 0.75);
        assert!(cold.central > fast.central && cold.peripheral > fast.peripheral);
        assert_eq!(cold.metabolic, fast.metabolic);
        assert!(fast.central > 0.25 && fast.central < slow.central);
        assert!(fast.peripheral > fast.central && fast.peripheral < slow.peripheral);
        assert!(fast.metabolic > 0.75 && fast.metabolic < slow.metabolic);
    }

    #[test]
    fn prolonged_work_separates_resistance_without_a_cliff_at_fifteen_hours() {
        let hour = 3600.;
        let phase = Endurance::prolonged;
        assert!(phase(15., -0.5) > phase(15., 0.5));
        assert_eq!(phase(15., 0.), 0.5);
        let resistance = |h, b| Endurance::resistance(h * hour, b, 1.);
        for i in -50..=50 {
            let b = f64::from(i) / 50.;
            assert_eq!(resistance(10., b), b);
            assert_eq!(Endurance::resistance(30. * hour, b, 0.), b);
            assert!((resistance(15., b) - resistance(15. + 1. / hour, b)).abs() < 0.0001);
            assert!(1. - 0.30 * resistance(30., b) > 0.);
        }
        let simulate = |h, skill| {
            let mut fatigue = Endurance::default();
            fatigue.advance(
                Work {
                    intensity: 0.6,
                    legs: 0.6,
                    heat: 0.,
                    cold_strain: 0.,
                    fuel_rate: 0.1,
                    reserve: 0.3,
                    endurance: resistance(h, skill),
                    recovery: 1.,
                },
                hour,
                1.,
            );
            fatigue
        };
        assert_eq!(simulate(10., 0.), simulate(20., 0.));
        for skill in [-0.4, 0.4] {
            let early = simulate(10., skill);
            let late = simulate(20., skill);
            assert!((early.central - late.central) * skill > 0.);
            assert!((early.peripheral - late.peripheral) * skill > 0.);
            assert!((early.metabolic - late.metabolic) * skill > 0.);
        }
    }

    #[test]
    fn prolonged_braking_exposes_neuromuscular_strain() {
        let fresh = Endurance::default();
        let tired = Endurance {
            central: 0.5,
            peripheral: 0.7,
            metabolic: 0.2,
        };
        for skill in [-0.4, 0.4] {
            let difference = |h: f64| {
                let response = |state: Endurance| state.late_response(h * 3600., h * 350., skill);
                response(tired) - response(fresh)
            };
            assert_eq!(difference(9.), 0.);
            assert!(difference(20.) * skill > 0.);
        }
    }

    #[test]
    fn late_variation_needs_exposure_and_respects_the_neutral_score() {
        let fresh = Endurance::default();
        let response = |h, ecc, skill| fresh.late_response(h * 3600., ecc, skill);
        assert_eq!(response(6., 5000., -1.), 0.);
        assert_eq!(response(25., 0., 1.), 0.);
        assert_eq!(response(25., 8000., 0.), 0.);
        let loaded = response(20., 7500., 0.4);
        assert!(loaded > response(20., 5000., 0.4));
        assert!(loaded > 0. && loaded < 0.095);
        assert_eq!(response(20., 7500., -0.4), -loaded);
        let depleted = Endurance {
            metabolic: 0.8,
            ..fresh
        };
        assert!(depleted.late_response(36. * 3600., 7000., -0.4) < response(36., 7000., -0.4));
        let peripheral = Endurance {
            peripheral: 0.8,
            ..fresh
        };
        assert_eq!(peripheral.stride_loss_at(1.), peripheral.stride_loss());
    }
}
