//! Replay public route geometry only. Times and evaluation live in scripts/validation.
use pyren3d_terrain::physio::{
    model::{Conditions, Engine},
    params::Params,
    profile::Profile,
    sac::CarbKind,
    session::{Realiste, StepInput},
};
use serde::Deserialize;
use serde_json::json;

#[derive(Deserialize)]
struct Leg {
    metres: f64,
    heights: Vec<f64>,
}

fn runner(level: u8, capacity: u8) -> Realiste {
    let p: Profile = serde_json::from_value(json!({
        "mass_kg":70,"vo2max":capacity,"hr_max":190,"hr_rest":50
    }))
    .unwrap();
    let mut r = Realiste::new(Engine::new(p.athlete(Params::v1())));
    r.profile = Some(p);
    r.control.set_intensity(level);
    r
}

fn terrain(slope: f64, altitude_m: f64, m_tech: f64) -> Conditions {
    Conditions {
        slope,
        altitude_m,
        m_tech,
        moving: true,
    }
}

fn speed(r: &Realiste, at: Conditions) -> f64 {
    let v = r.speed(r.effort(false).0, at);
    assert!(v.is_finite() && v > 0.);
    v
}

fn step(r: &mut Realiste, at: Conditions, dt: f64, x: f64, moved_m: f64) -> f64 {
    r.step(StepInput {
        at,
        boost: false,
        dt,
        moved_m,
        pos: [x, 0., at.altitude_m],
    })
    .readout
    .hr
}

fn replay(legs: &[Leg], level: u8, capacity: u8) -> Vec<f64> {
    let mut r = runner(level, capacity);
    let mut checkpoints = Vec::new();
    let (mut t, mut x, mut feed) = (0., 0., 1200.);
    for leg in legs {
        let dx = leg.metres / (leg.heights.len() - 1) as f64;
        for pair in leg.heights.windows(2) {
            let slope = (pair[1] - pair[0]) / dx;
            let mut covered = 0.;
            while covered < dx - 1e-8 {
                assert!(t < 72. * 3600.);
                if t >= feed {
                    r.fuel.eat_grams(
                        &r.engine.params.alimentation,
                        20.,
                        CarbKind::GlucoseFructose,
                    );
                    feed += 1200.;
                }
                let at = terrain(slope, pair[0] + slope * covered, 1.15);
                let v = speed(&r, at);
                let dt = 1_f64.min((dx - covered) / v);
                covered += dt * v;
                x += dt * v;
                step(&mut r, at, dt, x, dt * v);
                t += dt;
            }
        }
        checkpoints.push(t);
    }
    checkpoints
}

// Compare two matched ten-minute windows at the same speed. Track a fixed
// pace with the slider. No FC measurements enter the simulation.
fn drift(target: f64) -> f64 {
    let mut r = runner(60, 50);
    let at = terrain(0., 0., 1.);
    let (mut x, mut change) = (0., 0.);
    for t in 0..3300 {
        let level = r.control.intensity.unwrap();
        let delta = target - speed(&r, at);
        if delta.abs() > 0.025 {
            r.control
                .set_intensity(if delta > 0. { level + 1 } else { level - 1 });
        }
        let v = speed(&r, at);
        x += v;
        let hr = step(&mut r, at, 1., x, v);
        if (600..1200).contains(&t) || t >= 2700 {
            assert!((v - target).abs() < 0.1, "target {target} speed {v} at {t}");
            change += if t >= 2700 { hr } else { -hr };
        }
    }
    change / 600.
}

// Independent, coarse elevation profile using the organiser's course
// description. The marathon stops 0.43 mile short of the starting line.
fn pikes_peak() -> [f64; 3] {
    let up = [
        (0., 6300.),
        (1.22, 6600.),
        (4.22, 8750.),
        (7.6, 10200.),
        (10.2, 12000.),
        (13.32, 14050.),
    ];
    let path: Vec<_> = up
        .iter()
        .chain(up[1..5].iter().rev())
        .chain([&(0.43, 6400.)])
        .collect();
    let legs: Vec<_> = path
        .windows(2)
        .map(|p| {
            let dx: f64 = p[1].0 - p[0].0;
            Leg {
                metres: dx.abs() * 1609.344,
                heights: vec![p[0].1 * 0.3048, p[1].1 * 0.3048],
            }
        })
        .collect();
    [48, 55, 65].map(|capacity| {
        let t = replay(&legs, 60, capacity);
        (t[9] - t[4]) / t[4]
    })
}

// These are sensitivity checks, not observations of race-day weather.
fn environment() {
    use pyren3d_terrain::weather::{
        conditions_at, physio_modifiers, MeteoParams, ScenarioId, Source,
    };
    let probe = |id: ScenarioId, humidity: f64, wind: f64| {
        let mut r = runner(55, 50);
        let mut values = id.scenario().values;
        values.rh_pct = humidity;
        values.wind_kmh = wind;
        let c = conditions_at(MeteoParams::v1(), &values, Source::Scenario(id), 2000.);
        r.mods = physio_modifiers(r.mods, Some(&c));
        let at = terrain(0., 2000., 1.1);
        let mut hr = 0.;
        let mut x = 0.;
        for _ in 0..3600 {
            let v = speed(&r, at);
            x += v;
            hr = step(&mut r, at, 1., x, v);
        }
        hr
    };
    let hot = probe(ScenarioId::Chaud, 30., 8.);
    let humid = probe(ScenarioId::Chaud, 80., 8.);
    assert!(hot > probe(ScenarioId::BeauFroid, 30., 8.));
    assert!(humid > hot && humid > probe(ScenarioId::Chaud, 80., 30.));
    let r = runner(55, 50);
    assert!(speed(&r, terrain(0.1, 2500., 1.1)) < speed(&r, terrain(0.1, 500., 1.1)));
}

fn main() {
    environment();
    #[derive(Deserialize)]
    struct Course {
        legs: Vec<Leg>,
    }
    let course: Course = serde_json::from_reader(std::io::stdin()).unwrap();
    let runs: Vec<_> = [65, 55, 48]
        .into_iter()
        .map(|i| replay(&course.legs, 48, i))
        .collect();
    let profiles: Vec<Vec<_>> = [45, 60, 75]
        .map(|i| {
            let r = runner(i, 50);
            (-20..=20)
                .map(|s| speed(&r, terrain(f64::from(s) / 100., 300., 1.1)))
                .collect()
        })
        .into();
    let pulse = [2.5, 2.75, 3.].map(drift);
    println!(
        "{}",
        json!({"pikes":pikes_peak(),"times":runs,"speeds":profiles,"drift":pulse})
    );
}
