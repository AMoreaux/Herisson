use super::*;
use crate::{
    physio::{
        hydratation::{Contenant, SweatProfile},
        model::{vo2r_for_flat_speed, Conditions, Engine},
        params::Params,
        profile::Profile,
        sac::{Article, CarbKind, Sac},
        session::{Realiste, StepInput},
    },
    sortie::sim::{Setup, Sortie},
    weather::atmo::apparent_temperature,
};

fn runner(mass: f64, level: u8, temp: f64) -> Realiste {
    let profile: Profile = serde_json::from_value(serde_json::json!({
        "mass_kg":mass,"vo2max":60.,"hr_max":190.,"hr_rest":55.
    }))
    .unwrap();
    let mut r = Realiste::new(Engine::new(profile.athlete(Params::v1())));
    r.control.set_intensity(level);
    r.profile = Some(profile);
    let mut h = Hydration::new(SweatProfile::of(Params::v1(), None, &r.engine.zones), mass);
    h.apparent_c = Some(temp);
    h.load(&[Contenant {
        nom: "water".into(),
        contenance_l: 3.,
        quantite: 4,
        masse_vide_g: None,
        plein_au_depart: true,
        filtre: false,
        copie: Default::default(),
    }]);
    r.hydration = Some(h);
    r
}

fn step(r: &mut Realiste) {
    r.step(StepInput {
        at: Conditions {
            slope: 0.,
            altitude_m: 0.,
            m_tech: 1.,
            moving: true,
        },
        boost: false,
        dt: 1.,
        moved_m: 2.,
        pos: [0.; 3],
    });
}

// Force the recorded intake, not the outcome. The race clock is externally
// fixed for these feeding experiments. No observed HR or final mass as input.
fn replay(
    mut r: Realiste,
    seconds: u32,
    n: u32,
    water_l: f64,
    grams: f64,
    sodium_mg: f64,
) -> Realiste {
    let mut taken = 0;
    let mut unit = 0;
    for sec in 0..seconds {
        if sec * n >= taken * seconds {
            let h = r.hydration.as_mut().unwrap();
            let mut left = water_l / f64::from(n);
            while left > 1e-9 {
                left -= h.drink_from(unit, left).unwrap();
                if h.stock[0].units[unit] < 1e-9 {
                    unit += 1;
                }
            }
            if grams > 0. {
                r.fuel.ingest(
                    grams / f64::from(n),
                    CarbKind::GlucoseFructose,
                    Portion {
                        minerals: Minerals {
                            sodium_mg: sodium_mg / f64::from(n),
                            potassium_mg: 0.,
                        },
                        ..Default::default()
                    },
                );
            }
            taken += 1;
        }
        step(&mut r);
    }
    assert_eq!(taken, n);
    let h = r.hydration.as_ref().unwrap();
    assert!((h.drunk_l - water_l).abs() < 1e-6);
    conservation(&r);
    r
}

fn conservation(r: &Realiste) {
    let h = r.hydration.as_ref().unwrap();
    let f = &r.fuel;
    assert!((h.drunk_l - h.gastric_l - h.absorbed_l - h.expelled_l).abs() < 1e-6);
    assert!((f.eaten_g - f.absorbed_g - f.pending_g() - f.expelled_g).abs() < 1e-6);
    assert!((r.nutrition.balance_l + h.lost_l + h.urine_l - h.absorbed_l).abs() < 1e-6);
    assert!(r.nutrition.dilution_risk.is_finite());
}

// Wardenaar et al., DOI 10.3389/fnut.2018.00032, Table 1, Fig. 1,
// Table 4. Runner order as published. Food and drink times reconstructed.
#[test]
fn public_texel_120km() {
    // minutes, kg, occasions, CHO g/h, ml/h, estimated sweat L, kg after
    let runners = [
        (590, 71.5, 48, 62.6, 474., 6.0, 69.0),
        (686, 65.5, 36, 27.1, 370., 7.5, 61.8),
        (788, 78.0, 48, 62.5, 603., 10.1, 74.5),
        (800, 75.0, 25, 43.7, 406., 4.6, 75.2),
        (829, 65.8, 31, 22.1, 260., 4.9, 62.7),
    ];
    let mut sweat_error = 0.;
    let mut balance_error = 0.;
    let mut auto_error = 0.;
    let mut baseline_error = 0.;
    let mut nausea = 0;
    let mut moments = 0;
    let mut blind_error = 0.;
    for (minutes, kg, n, cho, ml, sweat, end) in runners {
        let seconds = minutes * 60;
        let hours = f64::from(minutes) / 60.;
        let temp = apparent_temperature(7., 67., 5.);
        let intensity = (100.
            * vo2r_for_flat_speed(Params::v1(), 60., 120000. / f64::from(seconds)))
        .round() as u8;
        let r = replay(
            runner(kg, intensity, temp),
            seconds,
            n,
            ml * hours / 1000.,
            cho * hours,
            0.,
        );
        let h = r.hydration.as_ref().unwrap();
        let delta = h.balance_l() + h.gastric_l;
        sweat_error += (h.lost_l - sweat).abs();
        balance_error += (delta - (end - kg)).abs();
        nausea += u32::from(r.nutrition.nausea_s > 0.);
        let (blind, _, _) = automatic(runner(kg, intensity, temp), seconds, None);
        blind_error += (blind - ml).abs();
        // Compare both policies at identical sweat losses. This is a
        // conditional strategy test, not a prediction of individual sweat.
        let (auto, baseline, occasions) =
            automatic(runner(kg, intensity, temp), seconds, Some(sweat));
        baseline_error += (baseline - ml).abs();
        auto_error += (auto - ml).abs();
        moments += occasions;
        eprintln!("Texel {minutes} min | sweat {:.2} vs {sweat} | water proxy {delta:.2} vs mass {:.2} | default {blind:.0}, auto {auto:.0} vs {ml} ml/h | {occasions} vs {n} | nausea {:.0}s",h.lost_l,end-kg,r.nutrition.nausea_s);
    }
    eprintln!("Texel MAE sweat {:.2} L, mass proxy {:.2} kg, auto {:.1} vs old {:.1} ml/h, {moments} vs 188 occasions, nausea {nausea}/5 vs 1/5",sweat_error/5.,balance_error/5.,auto_error/5.,baseline_error/5.);
    eprintln!("Default profile drinking MAE {:.1} ml/h", blind_error / 5.);
    // Regression guards on cohort means. Old default sweat MAE was 3.64 L.
    assert!(sweat_error / 5. < 2.5 && balance_error / 5. < 2.6);
    assert!(auto_error < baseline_error && auto_error / 5. < 150.);
    assert!(blind_error / 5. < 180.);
    assert!((120..=300).contains(&moments));
}

fn automatic(rt: Realiste, seconds: u32, reference_l: Option<f64>) -> (f64, f64, u32) {
    let hours = f64::from(seconds) / 3600.;
    let mut sim = Sortie::new(
        rt,
        None,
        Setup {
            plan_g_h: Some(45.),
            ..Default::default()
        },
    );
    if let Some(sweat) = reference_l {
        let flask = sim.rt.hydration.as_mut().unwrap();
        flask.sweat.measured = true;
        flask.sweat.ref_temp_c = flask.apparent_c.unwrap();
        flask.sweat.rate_l_h = sweat / hours;
        flask.sweat.ref_vo2r = sim.rt.control.demand().unwrap();
    }
    sim.rt.fuel.load(&Sac {
        articles: vec![Article {
            nom: "25g".into(),
            glucides_g_par_portion: 25.,
            kind: CarbKind::GlucoseFructose,
            masse_g_par_portion: 35.,
            quantite: 50,
            copie: Default::default(),
        }],
        ..Default::default()
    });
    let mut previous = 0;
    let mut occasions = 0;
    let mut baseline = 0.;
    let mut last = None;
    for sec in 1..=seconds {
        step(&mut sim.rt);
        sim.forecast_supplies();
        let w = sim.rt.hydration.as_ref().unwrap();
        if sec % 900 == 0 {
            baseline += 0.15 * ((w.lost_l - baseline + 1e-12) / 0.15).floor();
        }
        if sim.events.len() != previous {
            if last.is_none_or(|t| sec - t >= 60) {
                occasions += 1;
            }
            previous = sim.events.len();
            last = Some(sec);
        }
    }
    let w = sim.rt.hydration.as_ref().unwrap();

    let auto = w.drunk_l * 1000. / hours;
    conservation(&sim.rt);
    (auto, baseline * 1000. / hours, occasions)
}

// Olympus 44 km, DOI 10.3390/nu12040997, Tables 2 & 3. Group means,
// no event labels are supplied to the simulation.
#[test]
fn public_olympus() {
    for (n, kg, hours, water, g, na, change) in [
        (57, 75.2, 8.7, 3.004, 264., 906., -2.4),
        (5, 81.9, 9.3, 2.698, 236., 789., -3.),
    ] {
        let r = replay(
            runner(kg, 50, 15.),
            (hours * 3600.) as u32,
            11,
            water,
            g,
            na,
        );
        let h = r.hydration.as_ref().unwrap();
        let proxy = (h.balance_l() + h.gastric_l) / kg * 100.;
        eprintln!("Olympus n={n}: water proxy {proxy:.2}%, mass {change}%, sodium absorbed {:.0}/{na} mg, dilution {:.2}",r.nutrition.sodium_absorbed_mg,r.nutrition.dilution_max);
        assert!(proxy < 0. && (proxy - change).abs() < 1.5);
        assert!(r.nutrition.sodium_absorbed_mg > 0. && r.nutrition.sodium_absorbed_mg <= na + 1e-6);
    }
}

#[test]
fn excess_is_retained_and_salt_cannot_cancel_it() {
    let water = runner(70., 40, -5.);
    let mut sports = water.clone();
    sports.strategy.drink_per_l = Minerals {
        sodium_mg: 1100.,
        potassium_mg: 120.,
    };
    for mut r in [
        replay(water, 10800, 36, 2.4, 0., 0.),
        replay(sports, 10800, 36, 2.4, 0., 0.),
    ] {
        let n = r.nutrition;
        let h = r.hydration.as_ref().unwrap();
        assert!(n.balance_l > 0. && n.urine_l > 0. && n.dilution_risk > 0.2);
        assert_eq!(h.deficit(), 0.);
        assert_eq!(n.drink_budget(h), 0.);
        assert_eq!(
            n.potassium_absorbed_mg,
            h.absorbed_l * r.strategy.drink_per_l.potassium_mg
        );
        assert_eq!(
            n.sodium_absorbed_mg,
            h.absorbed_l * r.strategy.drink_per_l.sodium_mg
        );
        assert!(n.sodium_sweat_mg > 0. && n.potassium_sweat_mg > 0.);
        let at = Conditions {
            slope: 0.,
            altitude_m: 0.,
            m_tech: 1.,
            moving: true,
        };
        let effort = r.effort(false).0;
        let speed = r.speed(effort, at);
        r.paused = true;
        step(&mut r);
        assert_eq!(n, r.nutrition);
        r.paused = false;
        r.nutrition.dilution_risk = 0.;
        assert!(speed < r.speed(effort, at));
        r.finish();
        assert_eq!(r.nutrition, Nutrition::default());
        assert_eq!(r.hydration.as_ref().unwrap().balance_l(), 0.);
    }
}

#[test]
fn severe_stomach_overload_loses_only_unpassed_material_and_recovers() {
    let mut r = runner(70., 70, 18.);
    r.hydration.as_mut().unwrap().drink_from(0, 1.3).unwrap();
    r.fuel.ingest(
        180.,
        CarbKind::GlucoseFructose,
        Portion {
            minerals: Minerals {
                sodium_mg: 450.,
                potassium_mg: 90.,
            },
            ..Default::default()
        },
    );
    let mut seen = false;
    for _ in 0..14400 {
        step(&mut r);
        if r.nutrition.gut_state == GutState::Vomiting {
            assert!(r.nutrition.hold_food());
            assert_eq!(r.nutrition.drink_budget(r.hydration.as_ref().unwrap()), 0.);
            assert!(r.fuel.expelled_g > 0. && r.nutrition.expelled_water_l > 0.);
            seen = true;
        }
    }
    conservation(&r);
    let n = r.nutrition;
    assert!(seen && n.nausea_s > 0. && n.bloating_s > 0. && n.limited_s > 0.);
    assert_eq!(n.gut_state, GutState::Comfortable);
    assert!(!n.hold_food());
    assert!((n.sodium_absorbed_mg - 450. * r.fuel.absorbed_g / 180.).abs() < 1e-6);
    assert!(n.sodium_absorbed_mg < 450. && n.potassium_absorbed_mg < 90.);
}

#[test]
fn unmodified_food_only_and_transit_depends_on_form_heat_and_tolerance() {
    let cat = crate::catalogue::Catalogue::parse(include_str!(
        "../../../../pyren3d-viewer/donnees/catalogue-equipements.v1.json"
    ))
    .unwrap();
    let mut a = cat
        .get("overstims-gel-antioxydant")
        .unwrap()
        .to_article(&cat.revision)
        .unwrap();
    let portion = Portion::of(&a);
    assert_eq!(portion.form, Form::Gel);
    assert_eq!(portion.minerals.sodium_mg, 68.);
    a.copie.modifie = true;
    assert_eq!(Portion::of(&a), Portion::default());
    a.copie.modifie = false;
    a.glucides_g_par_portion += 1.;
    assert_eq!(Portion::of(&a), Portion::default());
    let passed = [Form::Drink, Form::Gel, Form::Puree, Form::Solid].map(|form| {
        let mut f = Fuel::default();
        f.ingest(25., CarbKind::GlucoseFructose, Portion { form, ..portion });
        f.tick(&Params::v1().alimentation, 1200.);
        f.absorbed_g
    });
    assert!(passed.windows(2).all(|p| p[0] > p[1]), "{passed:?}");
    let status = Nutrition::default();
    assert!(status.transit(0.9, 1.) < status.transit(0.5, 0.));
    let loads = [-1., 1.].map(|tolerance| {
        let mut f = Fuel::default();
        f.ingest(60., CarbKind::GlucoseFructose, portion);
        let mut n = Nutrition::default();
        n.tick(
            &mut f,
            None,
            &Strategy::default(),
            Stress {
                intensity: 0.7,
                tolerance,
                heat: 0.,
            },
            200.,
        );
        n.gut_load
    });
    assert!(loads[0] > loads[1]);
}

#[test]
fn strategy_defers_food_then_spaces_portions_and_prefers_declared_sodium() {
    let mut sim = Sortie::new(
        runner(70., 50, 15.),
        None,
        Setup {
            plan_g_h: Some(50.),
            ..Default::default()
        },
    );
    let cat = crate::catalogue::Catalogue::parse(include_str!(
        "../../../../pyren3d-viewer/donnees/catalogue-equipements.v1.json"
    ))
    .unwrap();
    let gel = cat
        .get("overstims-gel-antioxydant")
        .unwrap()
        .to_article(&cat.revision)
        .unwrap();
    let mut custom = gel.clone();
    custom.copie = Default::default();
    sim.rt.fuel.load(&Sac {
        articles: vec![custom, gel],
        ..Default::default()
    });
    sim.rt.state.elapsed_s = 7200.;
    sim.rt.fuel.since_intake_s = 7200.;
    sim.rt.strategy.food_interval_s = 1200;
    sim.rt.nutrition.sodium_balance_mg = -800.;
    sim.rt.nutrition.gut_load = 0.6;
    sim.forecast_supplies();
    assert_eq!(sim.rt.fuel.eaten_g, 0.);
    sim.rt.nutrition.gut_load = 0.;
    sim.forecast_supplies();
    assert_eq!(sim.rt.fuel.stock[1].left, 0);
    sim.rt.fuel.since_intake_s = 900.;
    sim.forecast_supplies();
    assert_eq!(sim.rt.fuel.stock[0].left, 1);
    sim.rt.fuel.since_intake_s = 1200.;
    sim.forecast_supplies();
    assert_eq!(sim.rt.fuel.stock[0].left, 0);
}

#[test]
fn dissolved_powder_follows_only_flask_sips_and_conserves_mass() {
    let c = crate::catalogue::bundled();
    let mut f = Fuel::default();
    let mut a = c
        .get("decathlon-iso-plus-orange")
        .unwrap()
        .to_article(&c.revision)
        .unwrap();
    a.quantite = 2;
    f.load(&Sac {
        articles: vec![a],
        ..Default::default()
    });
    let mass = f.carried_g();
    assert!(f.prepare(0, 0.499).is_err());
    assert_eq!(f.stock[0].left, 2);
    f.prepare(0, 0.5).unwrap();
    assert_eq!(f.carried_g(), mass);
    assert!(f.prepare(0, 1.).is_err());
    assert_eq!(f.eaten_g, 0.);
    f.sip_mix(0.15);
    assert!((f.eaten_g - 9.9).abs() < 1e-8);
    assert!((f.mix_left_l() - 0.35).abs() < 1e-8);
    f.sip_mix(0.50);
    assert_eq!(f.mix_left_l(), 0.);
    assert!((f.eaten_g - 33.).abs() < 1e-8);
    assert_eq!(f.portions, 1);
    assert_eq!(f.carried_g(), mass / 2.);
    for _ in 0..3600 {
        f.tick(&Params::v1().alimentation, 1.);
    }
    assert!((f.minerals_absorbed.sodium_mg - 285.).abs() < 1e-6);
    f.reset();
    assert_eq!(f.carried_g(), mass);
}

#[test]
fn catalogue_caffeine_is_delayed_eliminated_and_reset() {
    let c = crate::catalogue::bundled();
    let item = c
        .get("maurten-gel-100-caf-100")
        .unwrap()
        .to_article(&c.revision)
        .unwrap();
    let mut f = Fuel::default();
    f.load(&Sac {
        articles: vec![item],
        ..Default::default()
    });
    let a = &Params::v1().alimentation;
    f.eat(a, 0).unwrap();
    assert_eq!((f.caffeine_ingested_mg, f.caffeine_mg), (100., 0.));
    for _ in 0..3600 {
        f.tick(a, 1.);
    }
    let peak = f.caffeine_mg;
    assert!((80.0..100.).contains(&peak));
    f.tick(a, 18000.);
    assert!((f.caffeine_mg - peak / 2.).abs() < 1e-8);
    f.reset();
    assert_eq!(f.caffeine_mg, 0.);
}

#[test]
fn labelled_mixtures_share_the_glucose_budget() {
    let a = &Params::v1().alimentation;
    let absorb = |ratio| {
        let mut f = Fuel::default();
        for _ in 0..4 {
            f.ingest(
                40.,
                CarbKind::GlucoseFructose,
                Portion {
                    glucose_fraction: Some(ratio),
                    ..Default::default()
                },
            );
        }
        for _ in 0..3600 {
            f.tick(a, 1.);
        }
        assert!((f.absorbed_g + f.pending_g() - 160.).abs() < 1e-7);
        f.absorbed_g
    };
    assert!(absorb(0.9) < absorb(0.6));
    assert!(absorb(0.6) <= a.plafond_multi_g_h + 1e-9);
}
