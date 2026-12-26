//! Repeated eccentric exposure and residual strain. See docs/resistance-descente.md.
//! Only observed descent contributes. Missing history preserves the population model.

#[derive(Clone, Copy, Default, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct Downhill {
    protection: f64,
    recent: f64,
}

impl Downhill {
    /// [age in complete days, observed D- in metres, of which on grades >= 10%].
    /// One row per day. Reject duplicates instead of counting a second device.
    pub fn from_days(days: &[[u32; 3]], elapsed_days: u32) -> Option<Self> {
        if days.len() > 84 {
            return None;
        }
        let mut seen = [false; 84];
        let (mut training, mut fatigue) = (0., 0.);
        for &[age, loss, steep] in days {
            if age >= 84 || steep > loss || loss > 30000 || seen[age as usize] {
                return None;
            }
            seen[age as usize] = true;
            let age = f64::from(age.saturating_add(elapsed_days));
            let load = 0.75 * f64::from(loss) + 0.25 * f64::from(steep);
            // Adaptation lags behind a session. Repeated days matter more
            // than compressing the same vertical loss into one enormous run.
            let onset = ((age - 1.) / 4.).clamp(0., 1.);
            let fade = ((84. - age) / 14.).clamp(0., 1.);
            training += load.min(2000.) * onset * fade * (-age / 42.).exp();
            if age < 7. {
                fatigue += load * (-age / 2.).exp();
            }
        }
        let protection = training / (training + 630.);
        let recent = -(-fatigue * (1. - 0.5 * protection) / 1600.).exp_m1();
        Some(Self { protection, recent })
    }

    /// Keep a conservative fraction of the lab response in locomotion.
    pub fn braking_factor(self) -> f64 {
        1. - 0.42 * self.protection
    }

    /// Apply to a transient readout, never recursively to the leg state.
    pub(super) fn legs(self, acute: f64, elapsed_s: f64) -> f64 {
        if self.recent == 0. {
            return acute;
        }
        acute + (1. - acute) * 0.45 * self.recent * (-elapsed_s / 172800.).exp()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn history(days: &[[u32; 3]]) -> Downhill {
        Downhill::from_days(days, 0).unwrap()
    }

    #[test]
    fn repeat_bout_is_calibrated_to_relative_force_loss_not_speed() {
        // Khassetarash et al., two 30 min bouts at 2.8 m/s and -20%.
        let trained = history(&[[21, 1008, 1008]]);
        assert!((1. - trained.protection - 8.4 / 16.5).abs() < 0.01);
        assert!(trained.braking_factor() > 0.75);
        assert_eq!(trained.legs(0., 0.), 0.);
        let recent = history(&[[1, 1008, 1008]]);
        assert!(recent.legs(0., 0.) > 0.);
        assert!(recent.legs(0., 86400.) < recent.legs(0., 0.));
        assert_eq!(recent.braking_factor(), 1.);
        assert!(history(&[[1, 1008, 1008], [21, 1008, 1008]]).legs(0., 0.) < recent.legs(0., 0.));
    }

    #[test]
    fn volume_frequency_grade_and_detraining_are_distinct() {
        let factor = |days: &[[u32; 3]]| history(days).braking_factor();
        assert!(factor(&[[7, 1500, 1500], [14, 1500, 1500]]) < factor(&[[7, 3000, 3000]]));
        assert!(factor(&[[7, 1500, 1500]]) < factor(&[[7, 1500, 0]]));
        assert!(factor(&[[7, 1500, 0]]) < factor(&[[7, 300, 0]]));
        assert!(factor(&[[7, 1500, 0]]) < factor(&[[63, 1500, 0]]));
        assert_eq!(
            Downhill::from_days(&[[7, 1500, 0]], 77),
            Some(Downhill::default())
        );
        assert_eq!(history(&[]), Downhill::default());
        assert_eq!(history(&[[2, 0, 0]]), Downhill::default());
        for rows in [
            vec![[1, 500, 0]; 2],
            vec![[3, 10, 20]],
            vec![[84, 20, 0]],
            vec![[2, 30001, 0]],
        ] {
            assert_eq!(Downhill::from_days(&rows, 0), None);
        }
    }
}
