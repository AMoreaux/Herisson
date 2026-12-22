//! Controlled laboratory protocols. Observations stay outside the simulator.
use pyren3d_terrain::{
    physio::{
        hydratation::{Hydration, SweatProfile},
        model::{Conditions, Effort, Engine, Modifiers},
        params::Params,
        profile::Profile,
        sac::CarbKind,
        session::{Realiste, StepInput},
    },
    weather::{
        atmo::apparent_temperature, conditions_at, physio_modifiers, MeteoParams, ScenarioId,
        Source,
    },
};
use serde_json::json;
const FLAT: Conditions = Conditions {
    slope: 0.,
    altitude_m: 0.,
    m_tech: 1.,
    moving: true,
};

fn runner(mass: f64, vo2: f64, peak: f64) -> Realiste {
    let p: Profile = serde_json::from_value(json!({
        "mass_kg":mass,"vo2max":vo2,"hr_max":peak,"hr_rest":55
    }))
    .unwrap();
    let mut r = Realiste::new(Engine::new(p.athlete(Params::v1())));
    r.profile = Some(p);
    r
}

fn pulse([vo2r, peak]: [f64; 2]) -> f64 {
    let r = runner(70., 55., peak);
    let mods = Modifiers {
        continuous_gait: true,
        ..Default::default()
    };
    r.engine
        .instant(&r.state, Effort { vo2r }, FLAT, &mods)
        .hr_target
}

fn reserve(vo2: f64, fraction: f64) -> f64 {
    (fraction * vo2 - 3.5) / (vo2 - 3.5)
}

fn sweat(t: f64, rh: f64, wind: f64, mass: f64, vo2: f64, work: [f64; 2]) -> f64 {
    let r = runner(mass, vo2, 190.);
    let p = r.engine.params;
    let mut h = Hydration::new(SweatProfile::of(p, None, &r.engine.zones), mass);
    h.apparent_c = Some(apparent_temperature(t, rh, wind));
    for sec in 0..3600 {
        h.tick(
            &p.hydratation,
            reserve(vo2, work[usize::from(sec >= 2700)]),
            1.,
        );
    }
    h.lost_l
}

fn speed(t: f64, rh: f64, level: u8) -> f64 {
    let mut r = runner(70., 61., 190.);
    r.control.set_intensity(level);
    let id = ScenarioId::Chaud;
    let mut v = id.scenario().values;
    v.elevation_m = 0.;
    v.t_c = t;
    v.rh_pct = rh;
    v.wind_kmh = 3.6;
    let c = conditions_at(MeteoParams::v1(), &v, Source::Scenario(id), 0.);
    r.mods = physio_modifiers(r.mods, Some(&c));
    let mut x = 0.;
    let mut last = 0.;
    for sec in 0..900 {
        let metres = r.speed(r.effort(false).0, FLAT);
        x += metres;
        r.step(StepInput {
            at: FLAT,
            boost: false,
            dt: 1.,
            moved_m: metres,
            pos: [x, 0., 0.],
        });
        if sec >= 840 {
            last += metres;
        }
    }
    last / 60.
}

fn nutrition(
    kind: CarbKind,
    interval: usize,
    grams: f64,
    vo2: f64,
    mass: f64,
    fraction: f64,
    window: std::ops::Range<usize>,
) -> f64 {
    let (from, to) = (window.start, window.end);
    let mut r = runner(mass, vo2, 190.);
    let a = &r.engine.params.alimentation;
    let mut initial = 0.;
    let effort = Effort {
        vo2r: reserve(vo2, fraction),
    };
    for sec in 0..to {
        if sec == from {
            initial = r.state.dietary.oxidized_g;
        }
        if sec % interval == 0 {
            r.fuel.eat_grams(a, grams, kind);
        }
        r.mods.carb_intake_g_per_h = r.fuel.tick(a, 1.);
        r.engine.step(&mut r.state, effort, FLAT, &r.mods, 1.);
    }
    assert!(r.state.dietary.oxidized_g <= r.fuel.absorbed_g + 1e-6);
    (r.state.dietary.oxidized_g - initial) * 60. / (to - from) as f64
}

// Rauch et al., table 1. Only the first two hours are common to
// all protocols. Use the reported group means, not individual records.
fn substrates() -> [f64; 2] {
    let mut total = [0.; 2];
    for (count, mass, vo2, grams) in [
        (13., 76.3, 58.9, 30.),
        (7., 75.9, 54.9, 25.),
        (8., 75.3, 59.2, 45.),
    ] {
        let mut r = runner(mass, vo2, 190.);
        let effort = Effort {
            vo2r: reserve(vo2, 0.60),
        };
        let a = &r.engine.params.alimentation;
        let interval = if grams == 45. { 1800 } else { 1200 };
        for sec in 0..7200 {
            if sec % interval == 0 {
                r.fuel.eat_grams(a, grams, CarbKind::GlucoseFructose);
            }
            r.mods.carb_intake_g_per_h = r.fuel.tick(a, 1.);
            r.engine.step(&mut r.state, effort, FLAT, &r.mods, 1.);
        }
        total[0] += count * r.state.carbs_used_g / (28. * 120.);
        total[1] += count * r.state.fat_used_g / (28. * 120.);
    }
    total
}

fn main() {
    let points: Vec<[f64; 2]> = serde_json::from_reader(std::io::stdin()).unwrap();
    let hr: Vec<_> = points.into_iter().map(pulse).collect();
    if std::env::args().any(|a| a == "--pulse") {
        println!("{}", json!(hr));
        return;
    }
    let heat = [70, 80].map(|level| 100. * (1. - speed(32., 60., level) / speed(13., 50., level)));
    let humidity = [23., 43., 52., 61., 71.].map(|rh| sweat(31., rh, 3.5, 72., 61., [0.7; 2]));
    let preload = sweat(30., 53., 12. / 3.6, 80., 60., [3581. / 80. / 60., 0.80]);
    let glucose = [1200, 300].map(|sec| {
        nutrition(
            CarbKind::Glucose,
            sec,
            sec as f64 / 60.,
            68.,
            67.9,
            0.70,
            0..6000,
        )
    });
    let blend = nutrition(
        CarbKind::GlucoseFructose,
        900,
        22.5,
        65.,
        75.,
        0.597,
        3600..7200,
    );
    println!(
        "{}",
        json!({"substrates":substrates(),"hr":hr,"heat":heat,"humidity":humidity,"preload":preload,"glucose":glucose,"blend":blend})
    );
}
