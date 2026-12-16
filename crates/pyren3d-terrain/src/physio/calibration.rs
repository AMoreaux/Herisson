//! Optional, per-run residuals. Zero keeps the population model intact.
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Default, PartialEq, Debug, Serialize, Deserialize)]
#[serde(default)]
pub struct Personal {
    pub climb: f64,
    pub descent: f64,
    pub late: f64,
    pub hr: f64,
}

impl Personal {
    pub fn bounded(self) -> Self {
        let bound = |v: f64, max: f64| {
            if v.is_finite() {
                v.clamp(-max, max)
            } else {
                0.
            }
        };
        Self {
            climb: bound(self.climb, 0.2),
            descent: bound(self.descent, 0.32),
            late: bound(self.late, 0.1),
            hr: bound(self.hr, 15.),
        }
    }

    pub(super) fn pace(self, slope: f64, moving_s: f64) -> (f64, f64) {
        let p = self.bounded();
        let uphill = (slope / 0.1).clamp(0., 1.) * p.climb;
        let downhill = (-slope / 0.1).clamp(0., 1.) * p.descent;
        let late = ((moving_s - 3600.) / 7200.).clamp(0., 1.) * p.late;
        ((1. + uphill + downhill) * (1. + late), downhill)
    }
}

use super::{
    model::{Conditions, Effort, Engine},
    params::Params,
    profile::Profile,
    session::Realiste,
};

#[derive(Clone, Copy, Deserialize)]
struct Sample {
    grade: f64,
    speed: f64,
    hr: f64,
}

#[derive(Default, Deserialize)]
pub struct Observation {
    climb: Option<Sample>,
    descent: Option<Sample>,
    flat: Option<Sample>,
    early: Option<Sample>,
    late: Option<Sample>,
}

// Net grade and mean HR cannot recover surface, altitude, stops or weather.
// Shrink lap-based residuals more strongly than those from complete FIT files.
fn robust(mut values: Vec<f64>, max: f64) -> f64 {
    let n = values.len();
    if n < 3 {
        return 0.;
    }
    values.sort_by(f64::total_cmp);
    let mid = (values[n / 2] + values[(n - 1) / 2]) / 2.;
    (mid * n as f64 / (n as f64 + 5.)).clamp(-max, max)
}

pub fn from_laps(profile: &Profile, observations: &[Observation]) -> Personal {
    let mut runner = Realiste::new(Engine::new(profile.athlete(Params::v1())));
    runner.profile = Some(profile.clone());
    runner.control.set_intensity(65);
    let a = &runner.engine.athlete;
    let fraction = |s: Sample| {
        let f = (s.hr - a.hr_rest) / (a.hr_max - a.hr_rest);
        ((0.35..=0.95).contains(&f) && (0.4..=7.).contains(&s.speed) && s.grade.abs() <= 0.4)
            .then_some(f)
    };
    let speed = |s: Sample, f| {
        runner.speed(
            Effort { vo2r: f },
            Conditions {
                moving: true,
                altitude_m: 0.,
                slope: s.grade,
                m_tech: 1.,
            },
        )
    };
    let mut up = Vec::new();
    let mut down = Vec::new();
    let mut pulse = Vec::new();
    let mut endurance = Vec::new();
    for row in observations.iter().take(6) {
        for (sample, values) in [
            (row.climb.filter(|s| s.grade >= 0.05), &mut up),
            (row.descent.filter(|s| s.grade <= -0.05), &mut down),
        ] {
            if let Some(s) = sample {
                if let Some(f) = fraction(s) {
                    let ratio = s.speed / speed(s, f);
                    if (0.35..=2.).contains(&ratio) {
                        values.push(ratio - 1.);
                    }
                }
            }
        }
        if let Some(s) = row
            .flat
            .filter(|s| s.grade.abs() <= 0.01 && fraction(*s).is_some())
        {
            let (mut lo, mut hi) = (0.25, 0.98);
            if speed(s, lo) <= s.speed && s.speed <= speed(s, hi) {
                for _ in 0..14 {
                    let mid = (lo + hi) / 2.;
                    if speed(s, mid) < s.speed {
                        lo = mid;
                    } else {
                        hi = mid;
                    }
                }
                pulse.push(s.hr - runner.engine.hr((lo + hi) / 2., 0.).0);
            }
        }
        if let (Some(x), Some(y)) = (row.early, row.late) {
            if let (Some(f), Some(g)) = (fraction(x), fraction(y)) {
                if x.grade.abs() <= 0.01 && y.grade.abs() <= 0.01 && (f - g).abs() <= 0.1 {
                    endurance.push((y.speed / speed(y, g)) / (x.speed / speed(x, f)) - 1.);
                }
            }
        }
    }
    Personal {
        climb: robust(up, 0.1),
        descent: robust(down, 0.16),
        hr: robust(pulse, 8.),
        late: robust(endurance, 0.05),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn small_samples_abstain_and_outliers_are_bounded() {
        let p: Profile =
            serde_json::from_str(r#"{"mass_kg":70,"vo2max":50,"hr_max":190,"hr_rest":50}"#)
                .unwrap();
        let data: Vec<Observation> = serde_json::from_value(serde_json::json!([
            {"flat":{"grade":0,"speed":2.7,"hr":173}},
            {"flat":{"grade":0,"speed":2.7,"hr":173}},
            {"flat":{"grade":0,"speed":3.4,"hr":120}}
        ]))
        .unwrap();
        assert_eq!(from_laps(&p, &data[..2]), Personal::default());
        let delta = from_laps(&p, &data);
        assert!(delta.hr > 0. && delta.hr <= 8.);
        assert_eq!(delta.descent, 0.);
        assert_eq!(robust(vec![-1., -1., 1.], 0.1), -0.1);
    }
}
