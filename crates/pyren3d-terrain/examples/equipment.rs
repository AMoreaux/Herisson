//! Paired treadmill probes. No observed outcome enters the simulation.
use pyren3d_terrain::physio::{
    materiel::{GearRun, MaterielSac},
    model::{preferred_transition, Conditions, Effort, Engine},
    params::Params,
    profile::Profile,
    sac::CarbKind,
    session::{Realiste, StepInput},
};
use serde_json::json;

fn runner(body: f64, vo2: f64) -> Realiste {
    let p: Profile = serde_json::from_value(json!({
        "mass_kg": body,"vo2max": vo2,"hr_max":190,"hr_rest":50
    }))
    .unwrap();
    let mut r = Realiste::new(Engine::new(p.athlete(Params::v1())));
    r.profile = Some(p);
    r.control.set_intensity(65);
    r
}

fn treadmill(slope: f64) -> Conditions {
    Conditions {
        slope,
        altitude_m: 0.,
        m_tech: 1.,
        moving: true,
    }
}

// Invert the actual movement probe at a fixed horizontal velocity. The ratio
// of gross VO2 approximates gross metabolic power at a common O2 equivalent.
fn oxygen(r: &Realiste, at: Conditions, speed: f64) -> f64 {
    let probe = |vo2r| r.movement_probe(Effort { vo2r }, at);
    let (mut lo, mut hi) = (0., 1.);
    for _ in 0..45 {
        let mid = (lo + hi) * 0.5;
        if probe(mid).speed_mps < speed {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    let result = probe(hi);
    assert!(
        (result.speed_mps - speed).abs() < 1e-6,
        "unreachable treadmill speed {speed}"
    );
    result.vo2
}

fn shoes(extra_g: f64, speed: f64) -> f64 {
    let mut r = runner(70., 65.);
    let mut bag = MaterielSac::default();
    bag.chaussures.emporte = true;
    bag.chaussures.masse_kg = 0.56 + 2. * extra_g / 1000.;
    r.gear = Some(GearRun::new(bag));
    oxygen(&r, treadmill(0.), speed)
}

fn load(kg: f64) -> f64 {
    let mut r = runner(65.7, 49.9);
    r.mods.carried_kg = kg;
    oxygen(&r, treadmill(0.), 11.9 / 3.6)
}

fn walk(r: &Realiste, angle_deg: f64, pole_pair_kg: f64) -> f64 {
    let mut trial = r.clone();
    trial.mods.walk_only = true;
    if pole_pair_kg > 0. {
        let mut bag = MaterielSac::default();
        bag.batons.emporte = true;
        bag.batons.masse_kg = pole_pair_kg;
        let mut gear = GearRun::new(bag);
        gear.equip.batons = true;
        trial.gear = Some(gear);
    }
    let slope = angle_deg.to_radians().tan();
    oxygen(&trial, treadmill(slope), 0.8 * 0.37 / slope)
}

// The trail's exact profile is unavailable. Reproduce duration and approximate
// mean absolute grade with alternating climbs and descents, without poles.
fn preload(r: &mut Realiste) {
    for s in 0..15933 {
        let up = s % 2656 < 1328;
        let at = Conditions {
            m_tech: 1.15,
            ..treadmill(if up { 0.135 } else { -0.135 })
        };
        if s > 0 && s % 1200 == 0 {
            r.fuel.eat_grams(
                &r.engine.params.alimentation,
                20.,
                CarbKind::GlucoseFructose,
            );
        }
        let moved_m = r.speed(r.effort(false).0, at);
        r.step(StepInput {
            at,
            boost: false,
            dt: 1.,
            moved_m,
            pos: [0.; 3],
        });
    }
}
fn main() {
    let mut r = runner(70.5, 61.);
    let pair = |r: &Realiste| [walk(r, 18.6, 0.), walk(r, 18.6, 0.596)];
    let pre = pair(&r);
    let steep = [25.4, 29.8, 35.5].map(|a| [walk(&r, a, 0.), walk(&r, a, 0.35)]);
    let transition = [0_f64, 5., 10., 15.].map(|degrees| {
        let angle = degrees.to_radians();
        preferred_transition(Params::v1(), angle.tan()) / angle.cos()
    });
    preload(&mut r);
    println!(
        "{}",
        json!({
            "shoes":([0.,100.,300.].map(|g| shoes(g,3.5))),
            "feet":([0.,300.].map(|g| shoes(g,3.))),
            "load":([0.,1.6,2.4,3.2].map(load)),
            "pre":pre,"post":pair(&r),"steep":steep,
            "transition":transition, "duration":r.state.elapsed_s,"legs":r.fatigue.legs
        })
    );
}
