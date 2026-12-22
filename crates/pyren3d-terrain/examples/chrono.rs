//! Offline replay of the actual pre-race ghost. Only the elevation profile,
//! discipline and a previously fitted athlete can enter a target forecast.
use pyren3d_terrain::{
    fantome::generate::GhostRun,
    physio::{
        calibration::{reference, Window},
        model::Surface,
        params::Params,
        profile::Profile,
    },
    sortie::{
        route::{RouteInput, RouteProfile},
        sim::{realiste_for_with, Setup},
    },
    Difficulty,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::io::{self, BufRead};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Course {
    profile: Profile,
    trail: bool,
    // Cumulative distance (m) and altitude (m). No splits, speed, HR or times.
    points: Vec<[f64; 2]>,
}

fn forecast(c: Course) -> Result<Value, &'static str> {
    let points = c.points;
    if points.len() < 2
        || points[0][0] != 0.
        || points.last().unwrap()[0] > 350_000.
        || points.windows(2).any(|p| p[0][0] >= p[1][0])
    {
        return Err("invalid course");
    }
    let distance = points.last().unwrap()[0];
    let route = RouteProfile::build(
        &Params::v1().sortie,
        &RouteInput {
            name: None,
            parts: &[vec![[0., 0.], [distance, 0.]]],
            ground: &|x, _| {
                let i = points
                    .partition_point(|p| p[0] < x)
                    .clamp(1, points.len() - 1);
                let ([a, h], [b, z]) = (points[i - 1], points[i]);
                Some(h + (x - a) / (b - a) * (z - h))
            },
            tech: &|_, _, _| {
                (
                    Some(if c.trail {
                        Difficulty::T2
                    } else {
                        Difficulty::Unrated
                    }),
                    Surface::Normal,
                )
            },
            water: &[],
            potable: &[],
            water_radius_m: 15.,
            is_loop: false,
        },
    );
    let mut runner = realiste_for_with(&c.profile, &Default::default(), &Default::default());
    runner.control.set_intensity(65);
    let mut ghost = GhostRun::new(runner, route, Setup::default());
    if !ghost.run(172800) || !ghost.sortie.arrived || ghost.sortie.partial {
        return Err("unfinished simulation");
    }
    let s = ghost.sortie;
    Ok(json!({"elapsed":s.clock_s,"moving":s.samples.iter().filter(|p|p.moving).count()}))
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Request {
    Forecast(Course),
    // Separately invoked on historical observations only.
    Reference(Profile, Vec<Window>, std::collections::BTreeMap<String, u8>),
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    for line in io::stdin().lock().lines() {
        let result = match serde_json::from_str::<Request>(&line?)? {
            Request::Forecast(c) => forecast(c)?,
            Request::Reference(p, w, s) => {
                json!({"rest":p.hr_rest,"max":p.hr_max,"predictions":reference(&p,&w,&s)})
            }
        };
        println!("{result}");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn target_accepts_only_pre_race_inputs() {
        let mut data = json!({
            "profile": {"mass_kg":70.,"vo2max":50.,"hr_max":190.,"hr_rest":50.},
            "trail":false, "points":[[0,500],[500,540],[1000,510]]
        });
        let result = forecast(serde_json::from_value(data.clone()).unwrap()).unwrap();
        assert!(result["moving"].as_u64().unwrap() > 0);
        assert!(result["elapsed"].as_u64() >= result["moving"].as_u64());
        for key in ["hr", "speed", "elapsed", "moving", "splits"] {
            data[key] = json!(150);
            assert!(serde_json::from_value::<Request>(data.clone()).is_err());
            data.as_object_mut().unwrap().remove(key);
        }
    }
}
