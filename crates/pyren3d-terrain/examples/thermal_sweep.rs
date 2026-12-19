//! One-hour sensitivity sweep. Run with `cargo run --release --example thermal_sweep`.
//! Matched pairs use the same mass, route, wind direction and weather.
//! See docs/validation-trail.md for the full protocol.
use pyren3d_terrain::{
    physio::{
        model::Conditions,
        profile::Profile,
        sac::Sac,
        session::StepInput,
        thermique::{Couche, ThermalWeather},
    },
    sortie::sim::realiste_for,
    weather::{
        atmo::apparent_temperature, conditions_at, physio_modifiers, MeteoParams, ScenarioId,
        Source,
    },
};
use serde_json::json;
use std::fmt::Write;

fn layer(kind: &str, mass: f64, worn: bool, clo: Option<f64>) -> Couche {
    serde_json::from_value(
        json!({"nom":kind,"type":kind,"masse_g":mass,"portee_au_depart":worn,"clo":clo}),
    )
    .unwrap()
}
fn trial(
    csv: &mut String,
    kit: &str,
    effort: u8,
    temp: f64,
    (rh, wind, rain, aptitude, measured): (f64, f64, f64, u8, bool),
) {
    let mut profile: Profile =
        serde_json::from_value(json!({"mass_kg":70.,"vo2max":50.,"hr_max":190.,"hr_rest":50.}))
            .unwrap();
    profile.aptitudes.heat = aptitude;
    if measured {
        profile.sweat_rate_l_h = Some(1.);
        profile.sweat_ref_temp_c = Some(20.);
        profile.sweat_ref_zone = Some(2);
    }
    let mut sac = Sac::default();
    let mut extra_kg = 0.;
    let long = layer("maillot_long", 150., true, None);
    let shorts = layer("short", 100., true, None);
    let jacket = layer("veste", 200., true, None);
    sac.vetements = match kit {
        "vide" => {
            extra_kg = 0.2;
            vec![]
        }
        "rangee" => vec![layer("veste", 200., false, None)],
        "leger" => vec![layer("maillot_court", 150., true, None), shorts],
        "base" => vec![long, shorts],
        "veste" => vec![long, shorts, jacket],
        "isole" => vec![layer("maillot_long", 500., true, Some(1.4))],
        _ => panic!(),
    };
    let mut r = realiste_for(&profile, &sac);
    r.control.set_intensity(effort);
    let id = ScenarioId::Chaud;
    let mut v = id.scenario().values;
    v.elevation_m = 1500.;
    v.t_c = temp;
    v.rh_pct = rh;
    v.wind_kmh = wind * 3.6;
    v.rain_mm_h = rain;
    v.precip_mm_h = rain;
    v.recent_precip_mm = rain * 3.;
    let c = conditions_at(MeteoParams::v1(), &v, Source::Scenario(id), 1500.);
    r.mods = physio_modifiers(Default::default(), Some(&c));
    r.mods.wind_alignment = Some(0.);
    r.mods.trail = Some(true);
    r.mods.carried_kg = extra_kg;
    r.hydration.as_mut().unwrap().apparent_c = Some(c.apparent_c);
    r.thermal.as_mut().unwrap().weather = Some(ThermalWeather::of(&c));
    let at = Conditions {
        slope: 0.,
        altitude_m: 1500.,
        m_tech: 1.,
        moving: true,
    };
    let mut x = 0.;
    for s in 1..=3600 {
        assert!(r.resilience.retired.is_none());
        let delta = r.speed(r.effort(false).0, at);
        x += delta;
        let m = r
            .step(StepInput {
                at,
                boost: false,
                dt: 1.,
                moved_m: delta,
                pos: [x, 0., 1500.],
            })
            .readout;
        if [900, 1800, 3600].contains(&s) {
            let t = r.thermal.as_ref().unwrap();
            let b = t.last;
            let state = if t.active() {
                t.state().key()
            } else {
                "inactif"
            };
            let h = r.hydration.as_ref().unwrap();
            let opt = |a: Option<f64>| a.map_or(String::new(), |n| format!("{n:.5}"));
            writeln!(csv, "{kit},{effort},{temp:.5},{:.5},{rh},{wind},{rain},{aptitude},{measured},{s},{state},{:.6},{x:.3},{:.5},{:.4},{:.4},{:.4},{},{},{},{},{},{}",c.apparent_c,r.fatigue.thermal,h.lost_l,m.thermal_hr_bpm,m.hr,m.speed_mps,opt(b.map(|a|a.effective_clo)),opt(b.map(|a|a.ireq_min_clo)),opt(b.map(|a|a.excess_clo)),t.froid_s,t.confort_s,t.chaud_s).unwrap();
        }
    }
}
fn main() {
    println!("tenue,consigne_pct,air_C,apparente_C,humidite_pct,vent_ms,pluie_mmh,aptitude_chaleur,sueur_mesuree,duree_s,etat,charge_thermique,distance_m,perte_L,FC_thermique_bpm,FC_bpm,vitesse_ms,isolation_clo,minimum_clo,exces_clo,froid_s,confort_s,chaud_s");
    let mut temps: Vec<f64> = (-20..=40).map(f64::from).collect();
    temps.extend([9.99, 10.01]);
    for target in [20.99, 21.01] {
        let (mut lo, mut hi) = (15., 30.);
        for _ in 0..50 {
            let mid = (lo + hi) / 2.;
            if apparent_temperature(mid, 50., 2.) < target {
                lo = mid
            } else {
                hi = mid
            }
        }
        temps.push(hi);
    }
    temps.sort_by(f64::total_cmp);
    std::thread::scope(|scope| {
        let mut jobs = vec![];
        for k in ["base", "isole", "leger", "rangee", "veste", "vide"] {
            let temps = &temps;
            jobs.push(scope.spawn(move || {
                let mut csv = String::new();
                for effort in [35, 45, 60] {
                    for &temp in temps {
                        trial(&mut csv, k, effort, temp, (50., 2., 0., 50, false));
                    }
                }
                for temp in [-10., 0., 10., 10.01, 15., 20., 25., 30., 35.] {
                    for conditions in [
                        (50., 6., 0., 50, false),
                        (90., 6., 2., 50, false),
                        (90., 2., 0., 50, false),
                        (50., 2., 0., 0, false),
                        (50., 2., 0., 100, false),
                        (50., 2., 0., 50, true),
                    ] {
                        trial(&mut csv, k, 60, temp, conditions);
                    }
                }
                csv
            }));
        }
        for job in jobs {
            print!("{}", job.join().unwrap());
        }
    });
}
