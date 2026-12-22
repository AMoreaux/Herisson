//! Passe réalisme physiologique: focused tests, one group per axis (HR
//! kinetics, carbohydrates, hydration, muscular fatigue). Every dynamic is
//! deterministic and integrates the same whatever the step `dt`.

use super::hydratation::{g_t, sweat_factors, Contenant, Hydration, SweatProfile};
use super::model::tests::athlete;
use super::model::{
    drift_weight, eccentric_weight, economy_penalty, hr_variability, muscle_fatigue,
    thermal_hr_bpm, Conditions, Effort, Engine, GaitKind, Modifiers, PhysioState,
};
use super::params::Params;
use super::session::{effort_for_zone, Realiste, StepInput};

fn p() -> &'static Params {
    Params::v1()
}

fn at(slope: f64, moving: bool) -> Conditions {
    Conditions {
        slope,
        altitude_m: 0.0,
        m_tech: 1.0,
        moving,
    }
}

/// HR elevation of the kinetics (no variability), bpm.
fn elevation(s: &PhysioState) -> f64 {
    s.hr_fast_bpm + s.hr_slow_bpm
}

/// Runs the engine `seconds` at effort `f` in steps of `dt`.
fn run(e: &Engine, s: &mut PhysioState, f: f64, c: Conditions, seconds: f64, dt: f64) {
    let m = Modifiers::default();
    let n = (seconds / dt).round() as u32;
    for _ in 0..n {
        e.step(s, Effort { vo2r: f }, c, &m, dt);
    }
}

// --- Axis 1: heart rate ------------------------------------------------------

/// First order on the rise, τ = 40 s: 63 % of the gap after 40 s, ≈ 95 %
/// after 2 min — no more instant jump.
#[test]
fn hr_rise_reaches_63_percent_after_tau() {
    let e = Engine::new(athlete());
    let tau = p().fc_cinetique.tau_montee_s;
    assert_eq!(tau, 40.0);
    let gap = 0.65 * 140.0;
    let mut s = e.start();
    let first = e.step(
        &mut s,
        Effort { vo2r: 0.65 },
        at(0.0, true),
        &Modifiers::default(),
        1.0,
    );
    assert_eq!(first.hr, 50.0, "a run starts at rest");
    assert!((first.hr_target - 141.0).abs() < 1e-9);
    run(&e, &mut s, 0.65, at(0.0, true), tau - 1.0, 1.0);
    assert!(
        (elevation(&s) / gap - (1.0 - (-1.0f64).exp())).abs() < 1e-9,
        "{}",
        elevation(&s) / gap
    );
    let mut s30 = e.start();
    run(&e, &mut s30, 0.65, at(0.0, true), 30.0, 1.0);
    let mut s120 = e.start();
    run(&e, &mut s120, 0.65, at(0.0, true), 120.0, 1.0);
    assert!((elevation(&s30) / gap - 0.528).abs() < 0.01);
    assert!(elevation(&s120) / gap > 0.94 && elevation(&s120) / gap < 0.96);
}

/// Exact exponential updates: the same HR after 4 min with 0,1 s, 1 s,
/// 10 s or 60 s steps (time acceleration in the autoplay).
#[test]
fn hr_kinetics_are_dt_independent() {
    let e = Engine::new(athlete());
    let mut out = Vec::new();
    for dt in [0.1, 1.0, 10.0, 60.0] {
        let mut s = e.start();
        run(&e, &mut s, 0.75, at(0.0, true), 240.0, dt);
        run(&e, &mut s, 0.0, at(0.0, false), 180.0, dt);
        out.push((s.hr_fast_bpm, s.hr_slow_bpm));
    }
    for o in &out[1..] {
        assert!(
            (o.0 - out[0].0).abs() < 1e-6 && (o.1 - out[0].1).abs() < 1e-6,
            "{out:?}"
        );
    }
    // A huge step never overshoots nor goes negative.
    let mut s = e.start();
    run(&e, &mut s, 1.0, at(0.0, true), 3_600.0, 3_600.0);
    assert!(elevation(&s) <= 140.0 + 1e-9 && elevation(&s) > 139.0);
    run(&e, &mut s, 0.0, at(0.0, false), 3_600.0, 3_600.0);
    assert!(elevation(&s) >= 0.0 && elevation(&s) < 1.0);
}

/// Bi-exponential recovery: ≈ 60 % of the elevation gone after 1 min,
/// still clearly above rest after 3 and 5 min, back near rest after 20 min.
#[test]
fn hr_recovery_is_bi_exponential() {
    let e = Engine::new(athlete());
    let m = Modifiers::default();
    let mut s = e.start();
    e.settle(&mut s, Effort { vo2r: 0.65 }, at(0.0, true), &m);
    let e0 = elevation(&s);
    assert!((e0 - 91.0).abs() < 1e-9);
    let after = |secs: f64| {
        let mut x = s;
        run(&e, &mut x, 0.65, at(0.0, false), secs, 1.0);
        e.instant(&x, Effort { vo2r: 0.65 }, at(0.0, false), &m).hr
    };
    let (h1, h3, h5, h20) = (after(60.0), after(180.0), after(300.0), after(1_200.0));
    let gone_1 = 1.0 - (h1 - 50.0) / e0;
    assert!(gone_1 > 0.55 && gone_1 < 0.65, "{gone_1}");
    assert!(h3 > 70.0, "3 min: {h3}");
    assert!(h5 > 62.0, "5 min: {h5}");
    assert!(h20 < 53.0, "20 min: {h20}");
    // No more linear drop to HRrest in exactly 60 s.
    assert!(h1 > 80.0, "1 min: {h1}");
}

/// Direct heat effect: 0 up to 21 °C ressentis, +0,8 bpm/°C, +3 in
/// « Chaud », capped at +12 bpm; at a constant zone the runner slows.
#[test]
fn thermal_hr_threshold_slope_and_cap() {
    assert_eq!(thermal_hr_bpm(p(), None, false), 0.0);
    assert_eq!(thermal_hr_bpm(p(), Some(21.0), false), 0.0);
    assert_eq!(thermal_hr_bpm(p(), Some(5.0), false), 0.0);
    assert!((thermal_hr_bpm(p(), Some(26.0), false) - 4.0).abs() < 1e-12);
    assert!((thermal_hr_bpm(p(), Some(26.0), true) - 7.0).abs() < 1e-12);
    assert_eq!(thermal_hr_bpm(p(), Some(40.0), false), 12.0);
    assert_eq!(thermal_hr_bpm(p(), Some(45.0), true), 12.0);
    assert_eq!(thermal_hr_bpm(p(), Some(f64::NAN), false), 0.0);
    let e = Engine::new(athlete());
    let hot = Modifiers {
        apparent_c: Some(31.0),
        ..Modifiers::default()
    };
    let cool = Modifiers::default();
    let f_hot = effort_for_zone(&e, 2, 0.0, &hot);
    let f_cool = effort_for_zone(&e, 2, 0.0, &cool);
    assert!((f_cool.vo2r - f_hot.vo2r - 8.0 / 140.0).abs() < 1e-9);
    // Same effort: the heat raises the target by 8 bpm, the speed is the same.
    let s = e.start();
    let a = e.instant(&s, f_cool, at(0.0, true), &cool);
    let b = e.instant(&s, f_cool, at(0.0, true), &hot);
    assert!((b.hr_target - a.hr_target - 8.0).abs() < 1e-9);
    assert_eq!(a.speed_mps, b.speed_mps);
    assert_eq!(b.thermal_hr_bpm, 8.0);
    // Standing: no heat term in the target.
    let r = e.instant(&s, f_cool, at(0.0, false), &hot);
    assert_eq!((r.thermal_hr_bpm, r.hr_target), (0.0, 50.0));
}

/// Displayed HR always within [HRrest, HRmax], even at Z5 + heat + drift.
#[test]
fn displayed_hr_is_bounded() {
    let e = Engine::new(athlete());
    let m = Modifiers {
        apparent_c: Some(45.0),
        chaud: true,
        drift_scale: Some(3.0),
        ..Modifiers::default()
    };
    let mut s = e.start();
    s.drift_load_s = 50_000.0;
    for k in 0..2_000 {
        let r = e.step(
            &mut s,
            Effort { vo2r: 1.0 },
            at(0.3, k % 300 < 200),
            &m,
            1.0,
        );
        assert!(r.hr >= 50.0 && r.hr <= 190.0, "{k}: {}", r.hr);
        assert!(r.hr_target >= 50.0 && r.hr_target <= 190.0);
    }
}

/// Micro-variability: deterministic, smooth, within ±1,5 bpm, nil when
/// standing.
#[test]
fn hr_micro_variability_is_deterministic_and_small() {
    let amp = p().fc_cinetique.variabilite_bpm;
    let mut seen = 0.0f64;
    let mut last = hr_variability(p(), 0.0);
    assert_eq!(last, 0.0);
    for t in 1..20_000 {
        let v = hr_variability(p(), f64::from(t));
        assert!(v.abs() <= amp + 1e-12);
        assert!((v - last).abs() < 0.5, "smooth at {t}");
        assert_eq!(v, hr_variability(p(), f64::from(t)));
        seen = seen.max(v.abs());
        last = v;
    }
    assert!(seen > 1.0, "it does move: {seen}");
    let e = Engine::new(athlete());
    let m = Modifiers::default();
    let mut s = e.start();
    e.settle(&mut s, Effort { vo2r: 0.65 }, at(0.0, true), &m);
    s.elapsed_s = 40.0;
    let moving = e.instant(&s, Effort { vo2r: 0.65 }, at(0.0, true), &m);
    let still = e.instant(&s, Effort { vo2r: 0.65 }, at(0.0, false), &m);
    assert!((moving.hr - 141.0).abs() > 0.1);
    assert!((still.hr - 141.0).abs() < 1e-9, "standing: no variability");
}

/// Terrain coupling: a slope break raises the target transiently, the
/// running mean catches up in a minute or two.
#[test]
fn slope_break_moves_the_hr_transiently() {
    let e = Engine::new(athlete());
    let m = Modifiers::default();
    let mut s = e.start();
    e.settle(&mut s, Effort { vo2r: 0.65 }, at(0.0, true), &m);
    let r = e.instant(&s, Effort { vo2r: 0.65 }, at(0.15, true), &m);
    assert!((r.hr_target - 148.5).abs() < 1e-9, "{}", r.hr_target);
    let r = e.instant(&s, Effort { vo2r: 0.65 }, at(0.5, true), &m);
    assert!((r.hr_target - 149.0).abs() < 1e-9, "capped at +8");
    let r = e.instant(&s, Effort { vo2r: 0.65 }, at(-0.15, true), &m);
    assert!(r.descent_capped && r.hr_model < 141.);
    assert!((r.hr_target - (r.hr_model - 7.5)).abs() < 1e-9);
    // The displayed HR rises a few bpm, then comes back.
    let mut peak = 0.0f64;
    for _ in 0..600 {
        let r = e.step(&mut s, Effort { vo2r: 0.65 }, at(0.15, true), &m, 1.0);
        peak = peak.max(elevation(&s));
        assert!(r.hr_target >= 141.0 - 1e-9);
    }
    assert!(peak > 93.0, "{peak}");
    // The slow compartment lets the bump fade over minutes.
    assert!((elevation(&s) - 91.0).abs() < 0.5, "{}", elevation(&s));
}

/// Drift weighted by the intensity: 1 at mid-Z2 (US-25 unchanged), faster in
/// Z3 / Z4, slower in Z1; heat and fluid scale it as before (US-29 / 30).
#[test]
fn drift_is_weighted_by_intensity() {
    assert!((drift_weight(p(), 0.65) - 1.0).abs() < 1e-12);
    assert!((drift_weight(p(), 0.75) - 1.4).abs() < 1e-12);
    assert!((drift_weight(p(), 0.85) - 1.8).abs() < 1e-12);
    assert!((drift_weight(p(), 0.55) - 0.8).abs() < 1e-12);
    let e = Engine::new(athlete());
    let load = |f: f64| {
        let mut s = e.start();
        run(&e, &mut s, f, at(0.0, true), 3_600.0, 1.0);
        (
            s.drift_load_s,
            e.instant(&s, Effort { vo2r: f }, at(0.0, true), &Modifiers::default())
                .drift,
        )
    };
    let (z2, d2) = load(0.65);
    let (z4, d4) = load(0.85);
    let (z1, d1) = load(0.55);
    assert!((z2 - 3_600.0).abs() < 1e-6);
    assert!((z4 / z2 - 1.8).abs() < 1e-9 && (z1 / z2 - 0.8).abs() < 1e-9);
    assert!(d4 > 2.0 * d2 && d1 < d2, "{d1} {d2} {d4}");
    // Heat (US-30 drift_scale) multiplies it.
    let mut s = e.start();
    s.drift_load_s = 6_900.0;
    let hot = Modifiers {
        drift_scale: Some(1.56),
        ..Modifiers::default()
    };
    let a = e.instant(
        &s,
        Effort { vo2r: 0.65 },
        at(0.0, true),
        &Modifiers::default(),
    );
    let b = e.instant(&s, Effort { vo2r: 0.65 }, at(0.0, true), &hot);
    assert!((b.drift / a.drift - 1.56).abs() < 1e-9);
}

// --- Axis 3: hydration -------------------------------------------------------

/// g_T anchors (measured at 20 °C): 0,15 / 0,25 / 0,45 / 1 / 1,45 / 1,85
/// from −10 to 40 °C, floor 0,12.
#[test]
fn g_t_anchors_in_the_cold_and_the_heat() {
    let h = &p().hydratation;
    for (t, g) in [
        (-10.0, 0.15),
        (0.0, 0.25),
        (10.0, 0.45),
        (20.0, 1.0),
        (30.0, 1.45),
        (40.0, 1.85),
    ] {
        assert!((g_t(h, t, 20.0) - g).abs() < 1e-12, "{t}");
    }
    assert_eq!(h.g_t.plancher, 0.12);
    assert!((g_t(h, -30.0, 20.0) - 0.15).abs() < 1e-12);
}

/// An easy outing at 0 °C (Z1 – Z2) loses ≈ 0,15–0,25 L/h (was ≈ 0,5).
#[test]
fn sweat_at_0_c_is_small() {
    let h = &p().hydratation;
    let e = Engine::new(athlete());
    let sp = SweatProfile::of(p(), None, &e.zones);
    for f in [0.4, 0.55, 0.65] {
        let s = sweat_factors(h, &sp, Some(0.0), f);
        assert!(
            s.rate_l_h >= 0.15 && s.rate_l_h <= 0.25 + 1e-9,
            "{f}: {}",
            s.rate_l_h
        );
    }
    let hot = sweat_factors(h, &sp, Some(30.0), 0.65);
    assert!((1.35..1.40).contains(&hot.rate_l_h));
    let measured = SweatProfile {
        measured: true,
        ..sp
    };
    let hot_measured = sweat_factors(h, &measured, Some(30.), 0.65);
    assert_eq!(hot_measured, hot);
    // A personal anchor, even at a temperature where the default
    // response saturates, remains exact at the measured effort.
    let personal = SweatProfile {
        rate_l_h: 1.65,
        ref_temp_c: 34.,
        ..measured
    };
    let anchor = sweat_factors(h, &personal, Some(34.), personal.ref_vo2r);
    assert_eq!(anchor.rate_l_h, 1.65);
}

fn one_litre() -> Contenant {
    Contenant {
        nom: "Gourde".into(),
        contenance_l: 1.0,
        quantite: 1,
        masse_vide_g: None,
        plein_au_depart: true,
        filtre: false,
        copie: Default::default(),
    }
}

/// 750 ml drunk at once: the stomach empties at 0,9 L/h, the deficit is
/// corrected over 50 min, not at once; dt-independent.
#[test]
fn gastric_water_750_ml_over_50_min() {
    let h = &p().hydratation;
    assert_eq!(h.vidange_gastrique_max_l_h, 0.9);
    let e = Engine::new(athlete());
    let sp = SweatProfile::of(p(), None, &e.zones);
    let mut out = Vec::new();
    for dt in [1.0, 13.0, 300.0] {
        let mut hy = Hydration::new(sp, 70.0);
        hy.load(&[one_litre()]);
        hy.lost_l = 1.0;
        for _ in 0..5 {
            hy.drink(h).unwrap();
        }
        assert!((hy.drunk_l - 0.75).abs() < 1e-12 && (hy.gastric_l - 0.75).abs() < 1e-12);
        let before = hy.deficit();
        assert!((before - 1.0 / 70.0).abs() < 1e-12, "nothing absorbed yet");
        assert!(hy.deficit_after_stomach() < before);
        let mut t = 0.0;
        let mut at_25 = None;
        let mut done_at = None;
        while t < 3_600.0 - 1e-9 {
            hy.tick(h, 0.0, dt);
            t += dt;
            if at_25.is_none() && t >= 1_500.0 - 1e-9 {
                at_25 = Some(hy.absorbed_l);
            }
            if done_at.is_none() && hy.gastric_l == 0.0 {
                done_at = Some(t);
            }
        }
        out.push((at_25.unwrap(), done_at.unwrap(), hy.absorbed_l));
    }
    let (a25, done, total) = out[0];
    assert!((a25 - 0.375).abs() < 1e-9, "{a25}");
    assert!((done - 3_000.0).abs() <= 1.0, "{done}");
    assert!((total - 0.75).abs() < 1e-12);
    for o in &out[1..] {
        assert!((o.2 - 0.75).abs() < 1e-12);
        assert!((o.1 - 3_000.0).abs() <= 300.0, "{o:?}");
    }
}

// --- Axis 4: muscular fatigue ------------------------------------------------

#[test]
fn muscle_fatigue_threshold_and_curve() {
    assert_eq!(muscle_fatigue(p(), 0.0), 0.0);
    assert_eq!(muscle_fatigue(p(), 700.0), 0.0);
    let f1 = muscle_fatigue(p(), 1_000.0);
    assert!((f1 - (1.0 - (-300.0f64 / 2_500.0).exp())).abs() < 1e-12);
    let big = muscle_fatigue(p(), 8_000.0);
    assert!(big > 0.9 && big < 1.0);
    // Surcharge up to 12 % on climbs and the flat, none in steep descents.
    assert!((economy_penalty(p(), 1.0, 0.1) - 0.12).abs() < 1e-12);
    assert!((economy_penalty(p(), 1.0, 0.0) - 0.12).abs() < 1e-12);
    assert_eq!(economy_penalty(p(), 1.0, -0.2), 0.0);
    assert!((economy_penalty(p(), 1.0, -0.06) - 0.06).abs() < 1e-12);
    // Walking descents weigh half, steep ones more (at most × 1,6).
    assert_eq!(eccentric_weight(p(), GaitKind::Run, -0.05), 1.0);
    assert_eq!(eccentric_weight(p(), GaitKind::Walk, -0.05), 0.5);
    assert!((eccentric_weight(p(), GaitKind::Run, -0.3) - 1.3).abs() < 1e-12);
    assert_eq!(eccentric_weight(p(), GaitKind::Run, -0.9), 1.6);
}

/// 1 000 m of D− running at −15 %: a light surcharge on the flat (≈ 2 %)
/// and a lower descent cap; big ultra: ≈ +10 %, ≈ 3,5 m/s.
#[test]
fn eccentric_descent_raises_cost_and_lowers_descent_cap() {
    let e = Engine::new(athlete());
    let m = Modifiers::default();
    let mut s = e.start();
    let fresh_flat = e.instant(&s, Effort { vo2r: 0.65 }, at(0.0, true), &m);
    assert_eq!(
        (fresh_flat.muscle_fatigue, fresh_flat.descent_cap_mps),
        (0.0, 5.0)
    );
    let mut k = 0;
    while s.descent_m < 1_000.0 && k < 100_000 {
        e.step(&mut s, Effort { vo2r: 0.65 }, at(-0.15, true), &m, 1.0);
        k += 1;
    }
    assert!(s.moving_s < 3_600.0, "within the hour: no duration term");
    let r = e.instant(&s, Effort { vo2r: 0.65 }, at(0.0, true), &m);
    assert!((s.ecc_m / s.descent_m - 1.075).abs() < 0.01, "{}", s.ecc_m);
    assert!(
        r.economy_penalty > 0.01 && r.economy_penalty < 0.03,
        "{}",
        r.economy_penalty
    );
    assert!(
        r.descent_cap_mps < 4.9 && r.descent_cap_mps > 4.5,
        "{}",
        r.descent_cap_mps
    );
    assert!(
        (fresh_flat.speed_mps / r.speed_mps - (1.0 + r.economy_penalty)).abs() < 1e-9,
        "slower on the flat by the surcharge"
    );
    // Big ultra.
    s.ecc_m = 6_000.0;
    let r = e.instant(&s, Effort { vo2r: 0.65 }, at(0.05, true), &m);
    assert!(
        r.economy_penalty > 0.08 && r.economy_penalty <= 0.12,
        "{}",
        r.economy_penalty
    );
    assert!(
        r.descent_cap_mps > 3.0 && r.descent_cap_mps < 4.0,
        "{}",
        r.descent_cap_mps
    );
    let down = e.instant(&s, Effort { vo2r: 1.0 }, at(-0.25, true), &m);
    assert!(down.descent_capped && (down.speed_mps - down.descent_cap_mps).abs() < 1e-9);
}

/// The long duration under load feeds the gauge after 1 h; the gauge is
/// dt-independent (linear accumulation).
#[test]
fn duration_under_load_and_dt_independence() {
    let e = Engine::new(athlete());
    let loaded = Modifiers {
        carried_kg: 5.0,
        ..Modifiers::default()
    };
    let mut out = Vec::new();
    for dt in [1.0, 10.0, 600.0] {
        let mut s = e.start();
        let n = (3.0 * 3_600.0 / dt) as u32;
        for _ in 0..n {
            e.step(&mut s, Effort { vo2r: 0.65 }, at(0.0, true), &loaded, dt);
        }
        out.push(s.ecc_m);
    }
    // 2 h × 50 m/h × (1 + 5 / 10) = 150 m.
    for o in &out {
        assert!((o - 150.0).abs() < 1e-6, "{out:?}");
    }
}

/// The Réaliste keeps the fatigue across the run and starts fresh after it.
#[test]
fn realiste_exposes_the_new_figures_and_resets() {
    let mut r = Realiste::new(Engine::new(athlete()));
    for _ in 0..600 {
        r.step(StepInput {
            at: at(-0.2, true),
            boost: false,
            pos: [0.0; 3],
            moved_m: 3.0,
            dt: 1.0,
        });
    }
    let readout = r
        .engine
        .instant(&r.state, r.effort(false).0, at(0.0, true), &r.mods_now());
    let v = r.physio_info(&readout, Some(60.0));
    for key in [
        "hrBpm",
        "hrTargetBpm",
        "hrRest",
        "hrMax",
        "thermalHrBpm",
        "driftPct",
        "carbPlanGH",
        "gastricCarbsG",
        "digestionAlert",
        "gastricWaterL",
        "waterDeficitL",
        "sweatLH",
        "gT",
        "muscleFatigue",
        "eccentricDescentM",
        "economyPenaltyPct",
        "descentCapMps",
        "elapsedS",
        "movingS",
    ] {
        assert!(v.get(key).is_some(), "{key}");
    }
    assert!(r.state.descent_m > 100.0);
    r.finish();
    assert_eq!(
        (r.state.ecc_m, r.state.hr_fast_bpm, r.state.drift_load_s),
        (0.0, 0.0, 0.0)
    );
}

#[test]
fn resting_drift_is_progressive_step_independent_and_limited_by_stress() {
    use super::model::DriftRest;
    let e = Engine::new(athlete());
    let rest = |seconds: u32, dt: u32, mods: Modifiers| {
        let mut s = e.start();
        s.drift_load_s = 7200.;
        let effort = Effort { vo2r: 0.65 };
        for _ in 0..seconds / dt {
            e.step(&mut s, effort, at(0., false), &mods, dt.into());
        }
        let remaining = s.drift_load_s;
        let resumed = e.step(&mut s, effort, at(0., true), &mods, 1.);
        assert!(s.drift_load_s > remaining);
        (remaining, resumed.drift)
    };
    let normal = Modifiers::default();
    let (load, drift) = rest(3600, 1, normal);
    assert!((load - 3600.).abs() < 1e-8);
    assert!((load - rest(3600, 60, normal).0).abs() < 1e-8);
    assert!(drift > 0. && drift < rest(60, 1, normal).1);
    assert_eq!(rest(14400, 60, normal).1, 0.);
    let legacy = Modifiers {
        drift_rest: DriftRest::Legacy,
        ..normal
    };
    assert_eq!(rest(3600, 60, legacy).0, 7200.);
    let shelter = Modifiers {
        drift_rest: DriftRest::Shelter,
        ..normal
    };
    let sleep = Modifiers {
        drift_rest: DriftRest::Sleep,
        ..normal
    };
    assert!(rest(3600, 60, sleep).0 < rest(3600, 60, shelter).0);
    assert!(rest(3600, 60, shelter).0 < load);
    for stress in [
        Modifiers {
            fluid_deficit: Some(0.02),
            ..normal
        },
        Modifiers {
            apparent_c: Some(40.),
            ..normal
        },
    ] {
        let residual = rest(3600, 60, stress).0;
        assert!(residual > load && residual < 7200.);
    }
}
