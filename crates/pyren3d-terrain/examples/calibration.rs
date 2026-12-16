//! Batch simulator. Only geometry and pre-race choices reach the engine.
//! Input and output are one JSON object per line. See scripts/calibrate.py.
use pyren3d_terrain::physio::{
    model::{Conditions, Engine},
    params::Params,
    profile::Profile,
    session::{Realiste, StepInput},
};
use serde::{Deserialize, Serialize};
use std::io::{self, BufRead};

#[derive(Deserialize)]
struct Request {
    profile: Profile,
    #[serde(default)]
    personal: pyren3d_terrain::physio::calibration::Personal,
    // horizontal metres, smoothed altitude
    points: Vec<[f64; 2]>,
    terrain: f64,
    intensities: Vec<u8>,
}
#[derive(Serialize)]
struct Estimate {
    seconds: f64,
    hr: f64,
    by_grade: [f64; 3],
    halves: [[f64; 3]; 2],
    reserve_pct: f64,
    low_fuel_s: f64,
}

fn simulate(req: &Request, intensity: u8) -> Result<Estimate, &'static str> {
    let athlete = req.profile.athlete(Params::v1());
    let initial = athlete.glycogen0_g;
    let mut r = Realiste::new(Engine::new(athlete));
    r.profile = Some(req.profile.clone());
    r.personal = req.personal.bounded();
    r.control.set_intensity(intensity);
    let mut d = 0.;
    let mut seconds = 0.;
    let mut beat_seconds = 0.;
    let mut low_fuel_s = 0.;
    let mut halves = [[0.; 3]; 2];
    let middle = req.points.last().unwrap()[0] / 2.;
    let mut by_grade = [0.; 3];
    for pair in req.points.windows(2) {
        let ([x, h], [end, top]) = (pair[0], pair[1]);
        if end <= x || (top - h).abs() > end - x {
            return Err("invalid segment");
        }
        let slope = (top - h) / (end - x);
        let class = if slope >= 0.05 {
            0
        } else if slope <= -0.05 {
            2
        } else {
            1
        };
        while d < end - 1e-8 {
            if seconds >= 172800. {
                return Err("simulation exceeds 48 h");
            }
            let at = Conditions {
                slope,
                altitude_m: h + (d - x) * slope,
                m_tech: req.terrain,
                moving: true,
            };
            let speed = r.speed(r.effort(false).0, at);
            if !(speed > 0. && speed.is_finite()) {
                return Err("no progress");
            }
            let dt = ((end - d) / speed).min(1.);
            d += speed * dt;
            let tick = r.step(StepInput {
                at,
                boost: false,
                pos: [d, 0., h + (d - x) * slope],
                moved_m: speed * dt,
                dt,
            });
            seconds += dt;
            by_grade[class] += dt;
            halves[usize::from(d >= middle)][class] += dt;
            beat_seconds += dt * tick.readout.hr;
            if r.state.glycogen_g < 0.2 * initial {
                low_fuel_s += dt;
            }
        }
    }
    Ok(Estimate {
        seconds,
        hr: beat_seconds / seconds,
        by_grade,
        halves,
        reserve_pct: 100. * r.state.glycogen_g / initial,
        low_fuel_s,
    })
}

fn batch(req: Request) -> Result<Vec<Estimate>, &'static str> {
    if Profile::from_local_json(&req.profile.to_local_json()).is_none() {
        return Err("invalid athlete profile");
    }
    if req.points.len() < 2
        || req.points[0][0] != 0.
        || !(1.0..=1.7).contains(&req.terrain)
        || req.intensities.iter().any(|i| *i > 100)
        || req.intensities.len() > 101
    {
        return Err("invalid simulation inputs");
    }
    req.intensities.iter().map(|&i| simulate(&req, i)).collect()
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    for line in io::stdin().lock().lines() {
        let results = batch(serde_json::from_str(&line?)?)?;
        println!("{}", serde_json::to_string(&results)?);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn input() -> Request {
        serde_json::from_str(r#"{"profile":{"mass_kg":70,"vo2max":50,"hr_max":190,"hr_rest":50},"terrain":1.1,"points":[[0,500],[200,530],[350,530],[550,500]],"intensities":[45,65]}"#).unwrap()
    }
    #[test]
    fn identical_route_and_profile_respect_intensity_and_grade() {
        let v = batch(input()).unwrap();
        assert!(v[0].seconds > v[1].seconds);
        for estimate in v {
            assert!(estimate.by_grade.iter().all(|t| *t > 0.));
            assert!((estimate.by_grade.iter().sum::<f64>() - estimate.seconds).abs() < 1e-6);
        }
    }
    #[test]
    fn discontinuous_route_is_rejected() {
        let mut r = input();
        r.points[1][0] = 0.;
        assert!(batch(r).is_err());
    }
}
