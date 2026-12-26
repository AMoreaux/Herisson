//! Acceptance criteria of US-32 that are testable natively (lifecycle,
//! determinism ×1 / ×50, accumulator, policies, bilan, ghost).

use super::bilan::{build, slope_classes, totals, worth_keeping, BilanContext, StoredBilan};
use super::clock::{multiplier_index, step_index, Accumulator};
use super::route::tests::profile_of;
use super::route::{RouteInput, RouteProfile};
use super::sim::*;
use crate::fantome::generate::{points, summary, GhostRun};
use crate::fantome::gpx_out::{write_gpx, GhostMeta, GhostMode, GhostWeather, ProfileOrigin};
use crate::physio::hydratation::{Contenant, SweatProfile};
use crate::physio::model::tests::athlete;
use crate::physio::model::{Engine, Surface};
use crate::physio::params::Params;
use crate::physio::sac::{Article, CarbKind, Sac};
use crate::physio::session::Realiste;
use crate::physio::thermique::{Couche, TypeCouche};
use crate::trails::Difficulty;
use crate::weather::{ScenarioId, Source};

fn p() -> &'static Params {
    Params::v1()
}

fn gels(n: u32) -> Article {
    Article {
        nom: "Gel".into(),
        glucides_g_par_portion: 25.0,
        kind: CarbKind::GlucoseFructose,
        masse_g_par_portion: 32.0,
        quantite: n,
        copie: Default::default(),
    }
}

fn flasks(n: u32) -> Contenant {
    Contenant {
        nom: "Flasque".into(),
        contenance_l: 0.5,
        quantite: n,
        masse_vide_g: Some(30.0),
        plein_au_depart: true,
        filtre: false,
        copie: Default::default(),
    }
}

fn couche(nom: &str, t: TypeCouche, worn: bool, imper: bool) -> Couche {
    Couche {
        nom: nom.into(),
        type_couche: t,
        masse_g: 200.0,
        impermeable: imper,
        clo: None,
        portee_au_depart: worn,
        coupe_vent: false,
        copie: Default::default(),
    }
}

fn sac(articles: Vec<Article>, contenants: Vec<Contenant>, vetements: Vec<Couche>) -> Sac {
    Sac {
        articles,
        contenants,
        vetements,
        ..Sac::default()
    }
}

fn rt(sac: &Sac) -> Realiste {
    let engine = Engine::new(athlete());
    let mut rt = Realiste::new(engine);
    let sweat = SweatProfile::of(p(), None, &engine.zones);
    equip(&mut rt, sweat, athlete().mass_kg, sac);
    rt
}

/// Passe réalisme: g_T was recalibrated in the cold (≈ × 0,44 in « Beau
/// froid »); a heavy sweater (2,3 L/h measured at 20 °C) keeps a run in the
/// cold drinking — and refilling — as it did before.
fn heavy_sweater(mut rt: Realiste) -> Realiste {
    if let Some(h) = rt.hydration.as_mut() {
        h.sweat.rate_l_h = 2.3;
        h.sweat.measured = true;
    }
    rt
}

fn scenario(id: ScenarioId) -> SimWeather {
    SimWeather::Fixed {
        values: id.scenario().values,
        source: Source::Scenario(id),
    }
}

/// A straight route of `len` m, rising `grade` per metre, over a gentle
/// wave.
fn line(len: f64, grade: f64) -> RouteProfile {
    let parts = vec![vec![[0.0, 0.0], [len, 0.0]]];
    profile_of(
        &parts,
        &move |x: f64, _| Some(1_500.0 + grade * x + 6.0 * (x / 300.0).sin()),
        false,
    )
}

fn setup(gestion: Gestion, plan: Option<f64>) -> Setup {
    Setup {
        start_unix_s: 1_796_983_200.0, // 11 déc. 2026, 10 h 00 UTC (11 h à Paris)
        sunset_unix_s: None,
        weather: scenario(ScenarioId::BeauFroid),
        plan_g_h: plan,
        gestion,
        zone: 2,
        ghost: false,
    }
}

/// Plays an autoplay through the accumulator at `mult` and `fps`
/// (`slow`: frames at 14 fps for the first 3 s, then `fps`), each alert
/// resolved by Space, until the arrival or `max_s` simulated seconds.
fn autoplay(sortie: &mut Sortie, mult: f64, fps: f64, slow: bool, max_s: u32) -> (u32, u32) {
    let sp = &p().sortie;
    let mut acc = Accumulator::default();
    let mut i = multiplier_index(sp, mult);
    sortie.mult_index = i;
    let q = sortie.route.as_ref().unwrap().pts[0];
    sortie.start(true, [q.x, q.y, q.h]);
    let mut pauses = 0;
    let mut fallbacks = 0;
    let mut real = 0.0;
    while sortie.clock_s < max_s && !sortie.arrived {
        let dt = if slow && real < 3.0 {
            1.0 / 14.0
        } else {
            1.0 / fps
        };
        real += dt;
        let f = acc.frame(sp, dt, sp.multiplicateurs[i], false);
        if f.fallback && i > 0 {
            let from = sp.multiplicateurs[i];
            i = step_index(sp, i, false);
            sortie.mult_index = i;
            sortie.note(EventKind::Fallback {
                from,
                to: sp.multiplicateurs[i],
            });
            fallbacks += 1;
        }
        if sortie.phase == Phase::Paused && !sortie.arrived {
            // Space at the pause on alert: continue without the action.
            sortie.resume(false);
        }
        for _ in 0..f.steps {
            let out = sortie.step(Motion::Route);
            if out.alert.is_some() {
                pauses += 1;
            }
            if out.arrived || sortie.phase != Phase::Running {
                break;
            }
        }
    }
    (pauses, fallbacks)
}

/// Test the one-second autoplay separately from the subsecond controller.
/// Same conditions as the estimate: T1, no weather, food, load or stops.
#[test]
fn discovery_z2_matches_one_second_autoplay() {
    use crate::physio::estimate::{estimate, Segment};
    use crate::physio::model::{m_tech, Modifiers};
    let segment = Segment {
        length_m: 25.,
        altitude_m: 1500.,
        slope: 0.,
        m_tech: m_tech(p(), Some(Difficulty::T1), Surface::Normal),
    };
    for km in [10, 20, 40] {
        let segments = vec![segment; km * 40];
        let parts = [vec![[0., 0.], [km as f64 * 1000., 0.]]];
        let profile = profile_of(&parts, &|_, _| Some(1500.), false);
        for vo2 in [45., 60.] {
            let mut runner = athlete();
            runner.vo2max = vo2;
            let engine = Engine::new(runner);
            let est = estimate(&engine, &segments, &Modifiers::default()).moving_s;
            let mut s = Sortie::new(
                Realiste::new(engine),
                Some(profile.clone()),
                Setup::default(),
            );
            autoplay(&mut s, 50., 60., false, 36000);
            assert!(s.arrived);
            let gap = (f64::from(s.clock_s) - est) / est;
            println!(
                "Autoplay {km} km VO2={vo2}: estimate {est:.1} s, run {} s, gap {:.3} %",
                s.clock_s,
                gap * 100.
            );
            assert!(gap.abs() < 0.05);
        }
    }
}

fn sim_events(s: &Sortie) -> Vec<Event> {
    s.events
        .iter()
        .filter(|e| e.kind.is_simulation())
        .cloned()
        .collect()
}

fn manual(pos: [f64; 3], moved: f64) -> Motion {
    Motion::Manual(ManualInput {
        pos,
        moved_m: moved,
        slope: 0.0,
        difficulty: Some(Difficulty::T1),
        surface: Surface::Normal,
        boost: false,
    })
}

// --- lifecycle ---------------------------------------------------------

#[test]
fn slow_climb_requires_effort_below_the_moving_time_threshold() {
    let mut route = profile_of(
        &[vec![[0., 0.], [100., 0.]]],
        &|x, _| Some(2300. + 0.75 * x),
        false,
    );
    for point in std::sync::Arc::make_mut(&mut route.pts) {
        point.difficulty = Some(Difficulty::T3);
    }
    let bag = sac(vec![], vec![flasks(1)], vec![]);
    let mut run = Sortie::new(rt(&bag), Some(route), Setup::default());
    run.rt.control.set_intensity(30);
    run.start(true, [0., 0., 2300.]);
    let mut resting = run.clone();
    for _ in 0..180 {
        run.step(Motion::Route);
        resting.step(manual([0., 0., 2300.], 0.));
    }
    assert_eq!(run.clock_s, 180);
    assert!(run.samples.iter().all(|q| q.speed_mps > 0. && !q.moving));
    assert!(run.rt.session.ascent_m > 10.);
    assert_eq!(run.rt.state.moving_s, 180.);
    assert!(run.rt.state.stopped.is_none());
    assert!(run.rt.state.glycogen_g < resting.rt.state.glycogen_g);
    assert!(run.rt.fatigue.legs > resting.rt.fatigue.legs);
    assert!(run.samples.last().unwrap().hr > resting.samples.last().unwrap().hr + 20.);
    assert_eq!(run.rt.session.moving_s, 0.);
    assert_eq!(totals(&run.samples, 0., 0.).moving_s, 0);
    assert_eq!(run.trace.stopped_s(), 0);
    assert_eq!(resting.trace.stopped_s(), 180);

    run.rt.drink().unwrap();
    assert_eq!(run.rt.refill(), Ok(20.));
    let before = run.cursor_d;
    for _ in 0..20 {
        run.step(Motion::Route);
    }
    assert_eq!(run.cursor_d, before);
    assert_eq!(run.rt.state.moving_s, 180.);
    assert!(run.rt.state.stopped.is_some());
    autoplay(&mut run, 1., 60., false, 2000);
    assert!(run.arrived);
    let report = build(
        &run,
        &BilanContext {
            estimated_s: Some(600.),
            ..Default::default()
        },
    )
    .unwrap();
    let causes = report.estimate.unwrap().causes;
    assert!(causes.contains(&("Arrêts".into(), super::text::hms(20))));
    let slow = super::text::hms(run.clock_s - 20);
    assert!(causes.contains(&("Progression lente".into(), slow)));
    assert_eq!(report.analysis.unwrap().stops, [0, 0, 20, 0, 0, 0]);
}

#[test]
fn moving_time_threshold_only_filters_land_statistics() {
    let mut run = Sortie::new(rt(&Sac::default()), None, Setup::default());
    run.start(false, [0., 0., 1500.]);
    let mut x = 0.;
    for (metres, counted) in [(0.199, false), (0.2, true), (0.201, true), (0., false)] {
        x += metres;
        run.step(manual([x, 0., 1500.], metres));
        assert_eq!(run.samples.last().unwrap().moving, counted);
        assert_eq!(run.rt.state.stopped.is_some(), metres == 0.);
    }
    assert_eq!(run.rt.state.moving_s, 3.);
    assert_eq!(run.rt.session.moving_s, 2.);
    assert_eq!(run.trace.stopped_s(), 1);
    for metres in [0.1, 0.] {
        x += metres;
        let frame = run
            .step(Motion::Manual(ManualInput {
                pos: [x, 0., 1500.],
                moved_m: metres,
                slope: 0.,
                difficulty: None,
                surface: Surface::Water,
                boost: false,
            }))
            .frame
            .unwrap();
        assert!(frame.readout.vo2r > 0.);
        assert_eq!(run.samples.last().unwrap().moving, metres > 0.);
    }
    assert_eq!(run.rt.session.moving_s, 3.);
    assert_eq!(run.trace.stopped_s(), 2);
}

#[test]
fn ready_without_moving_gives_no_bilan() {
    let s = Sortie::new(rt(&Sac::default()), None, setup(Gestion::Auto, None));
    assert_eq!(s.phase, Phase::Ready);
    assert!(build(&s, &BilanContext::default()).is_none());
    // A step in Prête does nothing either.
    let mut s = s;
    assert!(s.step(manual([0.0, 0.0, 0.0], 0.0)).frame.is_none());
    assert_eq!(s.clock_s, 0);
    assert!(s.samples.is_empty());
}

#[test]
fn late_start_does_not_pause_for_an_already_frozen_sky() {
    for until_sunset in [3600., 1800., -600.] {
        let mut settings = setup(Gestion::Auto, None);
        settings.sunset_unix_s = Some(settings.start_unix_s + until_sunset);
        let mut run = Sortie::new(rt(&Sac::default()), Some(line(500., 0.)), settings);
        run.start(true, [0., 0., 1500.]);
        for _ in 0..5 {
            run.step(Motion::Route);
        }
        assert_eq!(run.phase, Phase::Running);
        assert_eq!(run.clock_s, 5);
        assert!(run.cursor_d > 0.);
        assert!(run.pending.is_none());
    }
}

#[test]
fn late_start_keeps_the_sunset_warning_in_the_forecast_and_log() {
    let mut settings = setup(Gestion::Auto, None);
    settings.sunset_unix_s = Some(settings.start_unix_s - 600.);
    let route = line(100., 0.);
    let runner = rt(&Sac::default());
    let mut ghost = GhostRun::new(runner.clone(), route.clone(), settings.clone());
    ghost.run_all();
    assert_eq!(
        summary(&ghost).vigilance[3].0,
        crate::fantome::generate::Status::Alert
    );

    let mut run = Sortie::new(runner, Some(route), settings);
    run.start(true, [0., 0., 1500.]);
    assert!(run.step(Motion::Route).alert.is_none());
    assert_eq!(run.alerts, ghost.sortie.alerts);
}

#[test]
fn crossing_the_light_threshold_during_a_run_still_pauses_once() {
    let mut settings = setup(Gestion::Auto, None);
    settings.sunset_unix_s = Some(settings.start_unix_s + 3602.);
    let mut run = Sortie::new(rt(&Sac::default()), Some(line(500., 0.)), settings);
    run.start(true, [0., 0., 1500.]);
    run.step(Motion::Route);
    assert_eq!(run.phase, Phase::Running);
    run.step(Motion::Route);
    assert_eq!(run.phase, Phase::Paused);
    assert_eq!(run.pending.unwrap().kind, AlertKind::Sunset);
    run.resume(false);
    run.step(Motion::Route);
    assert_eq!(run.phase, Phase::Running);
}

#[test]
fn manual_takeover_starts_at_normal_speed_and_pause_keeps_the_selected_speed() {
    let mut run = Sortie::new(
        rt(&Sac::default()),
        Some(line(500., 0.)),
        setup(Gestion::Auto, None),
    );
    run.start(true, [0., 0., 1500.]);
    run.mult_index = 5;
    run.set_auto(false, 1.);
    assert!(!run.auto);
    assert_eq!(run.mult_index, 0);
    run.mult_index = 3;
    run.pause();
    run.resume(false);
    assert_eq!(run.mult_index, 3);
    run.step(manual([2., 0., 1500.], 2.));
    assert_eq!(run.mode_s[0], 1);
    assert!(!run.samples[0].auto);
}

#[test]
fn timers_start_at_zero_and_a_60_s_pause_changes_nothing() {
    let mut s = Sortie::new(
        rt(&sac(vec![gels(4)], vec![flasks(2)], vec![])),
        None,
        setup(Gestion::Auto, None),
    );
    s.start(false, [0.0, 0.0, 1_500.0]);
    assert_eq!((s.clock_s, s.samples.len()), (0, 0));
    for k in 0..300 {
        s.step(manual([3.0 * f64::from(k), 0.0, 1_500.0], 3.0));
    }
    let state = s.rt.state;
    let (clock, n) = (s.clock_s, s.samples.len());
    let water = s.rt.hydration.clone();
    let thermal = s.rt.thermal.clone();
    s.toggle_pause();
    for _ in 0..60 {
        assert!(s.step(manual([999.0, 0.0, 1_500.0], 3.0)).frame.is_none());
    }
    assert_eq!(s.rt.state, state, "HR, glycogen, Souffle");
    assert_eq!((s.clock_s, s.samples.len()), (clock, n));
    assert_eq!(s.rt.hydration, water);
    assert_eq!(s.rt.thermal, thermal);
    s.toggle_pause();
    assert_eq!(s.phase, Phase::Running);
}

#[test]
fn ten_minutes_with_two_stopped_give_10_and_8_and_a_layer_adds_30_s() {
    let mut s = Sortie::new(
        rt(&sac(
            vec![],
            vec![],
            vec![couche("Veste", TypeCouche::Veste, false, true)],
        )),
        None,
        setup(Gestion::Auto, None),
    );
    s.start(false, [0.0, 0.0, 1_500.0]);
    let mut x = 0.0;
    for k in 0..600 {
        let moved = if (240..360).contains(&k) { 0.0 } else { 2.5 };
        x += moved;
        s.step(manual([x, 0.0, 1_500.0], moved));
    }
    let t = totals(&s.samples, 0.0, 0.0);
    assert_eq!(t.total_s, 600);
    assert!((i64::from(t.moving_s) - 480).abs() <= 1, "{}", t.moving_s);
    // A layer change: 30 s standing, the player still holding forward.
    s.rt.toggle_layer(0).unwrap();
    let before = totals(&s.samples, 0.0, 0.0);
    let mut k = 0;
    while s.rt.changing_layer() {
        s.step(manual([x, 0.0, 1_500.0], 2.5));
        k += 1;
    }
    let after = totals(&s.samples, 0.0, 0.0);
    assert_eq!(k, 30);
    assert_eq!(after.total_s - before.total_s, 30);
    assert_eq!(after.moving_s, before.moving_s, "nothing moving");
    let sum: u32 = after.zone_s.iter().sum();
    assert_eq!(sum, after.total_s, "zones sum to the total");
}

// --- recording and determinism -------------------------------------------

fn full_sac() -> Sac {
    sac(
        vec![gels(8)],
        vec![flasks(2)],
        vec![
            couche("Maillot", TypeCouche::MaillotCourt, true, false),
            couche("Polaire", TypeCouche::Polaire, false, false),
            couche("Veste", TypeCouche::Veste, false, true),
        ],
    )
}

fn water_route() -> RouteProfile {
    let parts = vec![vec![[0.0, 0.0], [9_000.0, 0.0]]];
    RouteProfile::build(
        &p().sortie,
        &RouteInput {
            name: Some("Boucle d'essai".into()),
            parts: &parts,
            ground: &|x: f64, _| Some(1_800.0 + 0.04 * x + 8.0 * (x / 250.0).sin()),
            tech: &|_, _, _| (Some(Difficulty::T2), Surface::Normal),
            water: &[[3_000.0, 5.0], [6_000.0, -8.0]],
            potable: &[false, true],
            water_radius_m: 15.0,
            is_loop: false,
        },
    )
}

#[test]
fn one_sample_per_second_and_x1_equals_x50_even_with_a_fallback() {
    let mut a = Sortie::new(
        heavy_sweater(rt(&full_sac())),
        Some(water_route()),
        setup(Gestion::Auto, Some(40.0)),
    );
    let (pa, fa) = autoplay(&mut a, 1.0, 60.0, false, 4 * 3_600);
    let mut b = Sortie::new(
        heavy_sweater(rt(&full_sac())),
        Some(water_route()),
        setup(Gestion::Auto, Some(40.0)),
    );
    let (pb, fb) = autoplay(&mut b, 50.0, 60.0, true, 4 * 3_600);
    assert_eq!(fa, 0);
    assert!(fb >= 1, "the slow start falls a notch");
    assert!(b
        .events
        .iter()
        .any(|e| matches!(e.kind, EventKind::Fallback { from, to } if from == 50.0 && to == 20.0)));
    assert!(a.arrived && b.arrived);
    // One sample per simulated second, at ×1 as at ×50.
    assert_eq!(a.samples.len() as u32, a.clock_s);
    assert_eq!(b.samples.len() as u32, b.clock_s);
    // Identical samples, aggregates, events and pauses on alert.
    assert_eq!(a.samples, b.samples);
    assert_eq!(sim_events(&a), sim_events(&b));
    assert_eq!(a.alerts, b.alerts);
    assert_eq!(pa, pb);
    let ta = totals(&a.samples, a.rt.session.ascent_m, a.rt.session.descent_m);
    let tb = totals(&b.samples, b.rt.session.ascent_m, b.rt.session.descent_m);
    assert_eq!(ta, tb);
    // The non-potable source alerted, the potable one was used.
    assert!(a
        .alerts
        .iter()
        .any(|x| x.kind == AlertKind::NonPotable { water: 0 }));
    assert!(a.events.iter().any(|e| matches!(
        e.kind,
        EventKind::Refill {
            water: Some(1),
            auto: true,
            ..
        }
    )));
    assert_eq!(a.unused_water(), vec![0]);
    // Zones sum to the total.
    assert_eq!(ta.zone_s.iter().sum::<u32>(), ta.total_s);
}

// --- policies ------------------------------------------------------------

#[test]
fn plan_of_30_g_h_eats_30_g_h_within_a_portion_over_2_h() {
    let route = line(40_000.0, 0.0);
    let mut s = Sortie::new(
        rt(&sac(vec![gels(20)], vec![], vec![])),
        Some(route),
        setup(Gestion::Auto, Some(30.0)),
    );
    autoplay(&mut s, 20.0, 60.0, false, 7_200);
    assert_eq!(s.clock_s, 7_200);
    let rate = s.rt.fuel.eaten_g / 2.0;
    assert!((rate - 30.0).abs() <= 25.0 / 2.0 + 1e-9, "{rate} g/h");
    // Articles in the Sac's order, never an invented intake.
    assert!(s
        .events
        .iter()
        .all(|e| !matches!(e.kind, EventKind::Eat { item, .. } if item != 0)));
    assert!(!s.alerts.iter().any(|a| a.kind == AlertKind::NoPlan));
}

#[test]
fn without_a_plan_nothing_is_eaten_and_the_45_min_reminder_pauses() {
    let route = line(40_000.0, 0.0);
    let mut s = Sortie::new(
        rt(&sac(vec![gels(6)], vec![], vec![])),
        Some(route),
        setup(Gestion::Auto, None),
    );
    let q = s.route.as_ref().unwrap().pts[0];
    s.start(true, [q.x, q.y, q.h]);
    let mut paused_at = None;
    for _ in 0..3_000 {
        let out = s.step(Motion::Route);
        if let Some(a) = out.alert {
            paused_at = Some((a.t_s, a.kind));
            break;
        }
    }
    assert_eq!(paused_at, Some((2_700, AlertKind::NoPlan)));
    assert_eq!(s.phase, Phase::Paused);
    assert_eq!(s.rt.fuel.eaten_g, 0.0);
    // Paused: the next step does nothing.
    assert!(s.step(Motion::Route).frame.is_none());
}

#[test]
fn drinks_never_more_than_the_estimated_loss() {
    let route = line(40_000.0, 0.02);
    let mut s = Sortie::new(
        rt(&sac(vec![], vec![flasks(4)], vec![])),
        Some(route),
        setup(Gestion::Auto, None),
    );
    s.setup.weather = scenario(ScenarioId::Chaud);
    let q = s.route.as_ref().unwrap().pts[0];
    s.start(true, [q.x, q.y, q.h]);
    let mut drinks = 0;
    for _ in 0..(3 * 3_600) {
        if s.phase == Phase::Paused {
            s.resume(false);
        }
        s.step(Motion::Route);
        let h = s.rt.hydration.as_ref().unwrap();
        assert!(h.drunk_l <= h.lost_l + 1e-9, "{} > {}", h.drunk_l, h.lost_l);
        if s.events
            .last()
            .is_some_and(|e| matches!(e.kind, EventKind::Drink { .. }) && e.t_s == s.clock_s)
        {
            drinks += 1;
            assert_eq!(s.clock_s % 900, 0, "every 15 min");
        }
    }
    assert!(drinks >= 4, "{drinks}");
}

#[test]
fn layers_after_5_min_in_the_same_state() {
    // Snow scenario at altitude, a light top worn: Froid, then the most
    // insulating packed layer after 5 min, with a 30 s stop.
    let route = line(40_000.0, 0.0);
    let mut s = Sortie::new(
        rt(&sac(
            vec![],
            vec![],
            vec![
                couche("Maillot", TypeCouche::MaillotCourt, true, false),
                couche("Doudoune", TypeCouche::VesteIsolante, false, false),
            ],
        )),
        Some(route),
        setup(Gestion::Auto, None),
    );
    s.setup.weather = scenario(ScenarioId::Neige);
    s.setup.zone = 1;
    let q = s.route.as_ref().unwrap().pts[0];
    s.start(true, [q.x, q.y, q.h]);
    for _ in 0..1_800 {
        if s.phase == Phase::Paused {
            s.resume(false);
        }
        s.step(Motion::Route);
    }
    let layer = s
        .events
        .iter()
        .find(|e| matches!(e.kind, EventKind::Layer { auto: true, .. }))
        .expect("a layer change");
    assert!(layer.t_s >= 300, "{}", layer.t_s);
    assert!(matches!(
        layer.kind,
        EventKind::Layer {
            index: 1,
            worn: true,
            ..
        }
    ));
    // 30 s standing still right after.
    let k = layer.t_s as usize;
    assert!(s.samples[k..k + 30].iter().all(|q| !q.moving));
}

#[test]
fn ask_mode_has_no_automatic_action_and_pauses_at_the_same_instants() {
    let run = |mult: f64| {
        let mut s = Sortie::new(
            rt(&full_sac()),
            Some(water_route()),
            setup(Gestion::Ask, Some(40.0)),
        );
        let (pauses, _) = autoplay(&mut s, mult, 60.0, false, 3 * 3_600);
        (s, pauses)
    };
    let (a, pa) = run(1.0);
    let (b, pb) = run(50.0);
    assert!(pa > 3);
    assert_eq!(pa, pb);
    assert_eq!(
        a.alerts.iter().map(|x| x.t_s).collect::<Vec<_>>(),
        b.alerts.iter().map(|x| x.t_s).collect::<Vec<_>>()
    );
    assert!(!a.events.iter().any(|e| matches!(
        e.kind,
        EventKind::Eat { auto: true, .. }
            | EventKind::Drink { auto: true, .. }
            | EventKind::Refill { auto: true, .. }
            | EventKind::Layer { auto: true, .. }
    )));
    assert!(a
        .alerts
        .iter()
        .any(|x| matches!(x.kind, AlertKind::AskEat { .. })));
}

#[test]
fn a_loop_arrives_only_after_the_full_loop() {
    // A square loop back to its start.
    let parts = vec![vec![
        [0.0, 0.0],
        [500.0, 0.0],
        [500.0, 500.0],
        [0.0, 500.0],
        [0.0, 0.0],
    ]];
    let route = profile_of(&parts, &|_, _| Some(1_500.0), true);
    let mut s = Sortie::new(rt(&Sac::default()), Some(route), setup(Gestion::Auto, None));
    autoplay(&mut s, 10.0, 60.0, false, 3_600);
    assert!(s.arrived);
    let d = s.samples.last().unwrap().d;
    assert!((d - 2_000.0).abs() < 1e-6, "{d}");
    // Paused at the arrival, the autoplay stopped, no automatic end.
    assert_eq!(s.phase, Phase::Paused);
    assert!(!s.auto);
    assert_eq!(
        s.events
            .iter()
            .filter(|e| e.kind == EventKind::Arrival)
            .count(),
        1
    );
}

#[test]
fn distance_and_ascent_match_the_track_within_1_pct() {
    let g = |x: f64, y: f64| Some(1_600.0 + 40.0 * (x / 400.0).sin() + 0.03 * y + 0.02 * x);
    let parts = vec![vec![
        [0.0, 0.0],
        [2_000.0, 300.0],
        [3_000.0, 1_500.0],
        [4_200.0, 1_800.0],
    ]];
    let route = profile_of(&parts, &g, false);
    // The track's figures: length of the polyline, US-11 D+ of its heights
    // every metre.
    let length: f64 = parts[0]
        .windows(2)
        .map(|w| (w[1][0] - w[0][0]).hypot(w[1][1] - w[0][1]))
        .sum();
    let heights: Vec<f64> = route.pts.iter().map(|q| q.h).collect();
    let (up, down) = crate::elevation_gain(&heights, crate::ELEVATION_THRESHOLD_M);
    let mut s = Sortie::new(rt(&Sac::default()), Some(route), setup(Gestion::Auto, None));
    autoplay(&mut s, 50.0, 60.0, false, 24 * 3_600);
    let t = totals(&s.samples, s.rt.session.ascent_m, s.rt.session.descent_m);
    assert!(
        (t.distance_m - length).abs() / length < 0.01,
        "{} vs {length}",
        t.distance_m
    );
    assert!(
        (t.ascent_m - up).abs() / up < 0.01,
        "{} vs {up}",
        t.ascent_m
    );
    assert!(
        (t.descent_m - down).abs() / down.max(1.0) < 0.01,
        "{} vs {down}",
        t.descent_m
    );
}

// --- bilan -----------------------------------------------------------------

#[test]
fn only_a_complete_arrival_counts_as_a_finish() {
    let mut run = Sortie::new(
        rt(&full_sac()),
        Some(water_route()),
        setup(Gestion::Auto, Some(40.0)),
    );
    autoplay(&mut run, 50.0, 60.0, false, 3 * 3_600);
    let ctx = BilanContext::default();
    let mut report = build(&run, &ctx).unwrap();
    // Autoplay switches off at the line. The final report determines success.
    assert!(!run.auto);
    assert!(report.completed());
    report.interrupted = true;
    assert!(!report.completed());
    report.interrupted = false;
    report.partial = true;
    assert!(!report.completed());
    run.arrived = false;
    assert!(!build(&run, &ctx).unwrap().completed());
}

#[test]
fn bilan_single_slot_500_points_keep_threshold() {
    let mut s = Sortie::new(
        rt(&full_sac()),
        Some(water_route()),
        setup(Gestion::Auto, Some(40.0)),
    );
    autoplay(&mut s, 20.0, 60.0, false, 3 * 3_600);
    let ctx = BilanContext {
        name: Some("Boucle d'essai".into()),
        source: "itineraire",
        estimated_s: Some(5_000.0),
        weather: Some("scénario Beau froid".into()),
        interrupted: false,
    };
    let b = build(&s, &ctx).expect("bilan");
    assert!(b.series.len() <= 500 && b.series.len() >= 499);
    assert_eq!(b.series[0][1], 1.0);
    assert_eq!(b.series.last().unwrap()[1], f64::from(s.clock_s));
    assert!(worth_keeping(p(), &b.totals));
    let json = b.to_json();
    let back = StoredBilan::from_json(&json).expect("round trip");
    // serde_json floats may differ in the last bit: compare what is shown.
    assert_eq!(back.events, b.events);
    assert_eq!(back.series.len(), b.series.len());
    assert_eq!(back.totals.total_s, b.totals.total_s);
    assert_eq!(back.totals.zone_s, b.totals.zone_s);
    assert!(StoredBilan::from_json("{}").is_none());
    assert!(b.estimate.is_some());
    assert_eq!(b.shortened_m, None);
    let mut early = s.clone();
    early.arrived = false;
    let cut = build(&early, &ctx).unwrap();
    assert!(cut.estimate.is_none());
    assert_eq!(
        cut.shortened_m,
        Some(early.route.as_ref().unwrap().total_m())
    );
    assert!(StoredBilan::from_json(&cut.to_json())
        .unwrap()
        .shortened_m
        .is_some());
    assert_eq!(b.totals.zone_s.iter().sum::<u32>(), b.totals.total_s);
    assert!(b.events.iter().any(|e| e.key == "source-non-garantie"));
    // No profile value in the stored bilan beyond the derived HR.
    assert!(!json.contains("vo2max") && !json.contains("mass"));
    // Under 1 min moving and 100 m: not kept.
    let mut short = Sortie::new(rt(&Sac::default()), None, setup(Gestion::Auto, None));
    short.start(false, [0.0, 0.0, 0.0]);
    for k in 0..40 {
        short.step(manual([f64::from(k), 0.0, 0.0], 1.0));
    }
    let b = build(&short, &BilanContext::default()).unwrap();
    assert!(!worth_keeping(p(), &b.totals));
}

// --- ghost ---------------------------------------------------------------

fn ghost(route: RouteProfile, sac: &Sac, plan: Option<f64>) -> GhostRun {
    let mut g = GhostRun::new(rt(sac), route, setup(Gestion::Ask, plan));
    g.run_all();
    g
}

fn meta(hr: bool) -> GhostMeta {
    GhostMeta {
        route_name: Some("Boucle d'essai".into()),
        partial: false,
        mode: GhostMode::Instantane,
        start_unix_s: 1_796_983_200,
        played_start_unix_s: None,
        profile: ProfileOrigin::Local {
            modified_unix_s: None,
        },
        weather: GhostWeather::Scenario("Beau froid".into()),
        initial_intensity: None,
        zone: 2,
        alerts: vec![],
        model_rev: Params::revision().to_string(),
        include_hr: hr,
        generated_unix_s: 1_797_000_000,
    }
}

fn lonlat(x: f64, y: f64) -> (f64, f64) {
    (0.6441 + x / 82_000.0, 42.6485 + y / 111_000.0)
}

#[test]
fn ghost_equals_autoplay_x1_and_is_byte_identical_twice() {
    let g = ghost(water_route(), &full_sac(), Some(40.0));
    let mut a = Sortie::new(
        rt(&full_sac()),
        Some(water_route()),
        setup(Gestion::Auto, Some(40.0)),
    );
    let (pauses, _) = autoplay(&mut a, 1.0, 60.0, false, 24 * 3_600);
    // « Me demander » in the setup is ignored by the ghost.
    assert_eq!(g.sortie.setup.gestion, Gestion::Auto);
    assert_eq!(g.sortie.samples, a.samples);
    assert_eq!(g.sortie.origin, a.origin);
    assert_eq!(sim_events(&g.sortie), sim_events(&a));
    assert_eq!(g.sortie.alerts, a.alerts);
    // The alerts listed are the pauses on alert of the autoplay ×1.
    assert_eq!(g.sortie.alerts.len() as u32, pauses);
    assert!(pauses >= 1);
    let gpx_g = write_gpx(&meta(true), &points(&g.sortie, &lonlat));
    let gpx_a = write_gpx(&meta(true), &points(&a, &lonlat));
    assert_eq!(gpx_g, gpx_a);
    let again = ghost(water_route(), &full_sac(), Some(40.0));
    let gpx_2 = write_gpx(&meta(true), &points(&again.sortie, &lonlat));
    let seg = |t: &str| t[t.find("<trkseg>").unwrap()..t.find("</trkseg>").unwrap()].to_string();
    assert_eq!(seg(&gpx_g), seg(&gpx_2), "byte for byte");
    // count = total s + 1.
    assert_eq!(
        gpx_g.matches("<trkpt ").count() as u32,
        g.sortie.clock_s + 1
    );
    // Summary: slope classes add up.
    let sum = summary(&g);
    let d: f64 = sum.classes.iter().map(|c| c.distance_m).sum();
    let m: u32 = sum.classes.iter().map(|c| c.moving_s).sum();
    assert!((d - sum.totals.distance_m).abs() <= 10.0);
    assert!((i64::from(m) - i64::from(sum.totals.moving_s)).abs() <= 1);
    assert!(sum
        .alerts
        .iter()
        .any(|(_, l)| l.contains("Source sans tag de potabilité · non utilisée")));
}

#[test]
fn the_ghost_consumes_nothing() {
    let s = full_sac();
    let before = s.clone();
    let real = rt(&s);
    let fuel = real.fuel.clone();
    let mut g = GhostRun::new(
        real.clone(),
        water_route(),
        setup(Gestion::Auto, Some(40.0)),
    );
    g.run_all();
    assert_eq!(s, before);
    assert_eq!(real.fuel, fuel);
    assert!(g.sortie.rt.fuel.eaten_g > 0.0, "its copy ate");
}

#[test]
fn slope_classes_cover_up_flat_down() {
    let parts = vec![vec![[0.0, 0.0], [3_000.0, 0.0]]];
    let g = |x: f64, _: f64| {
        Some(if x < 1_000.0 {
            1_500.0 + 0.12 * x
        } else if x < 2_000.0 {
            1_620.0
        } else {
            1_620.0 - 0.1 * (x - 2_000.0)
        })
    };
    let route = profile_of(&parts, &g, false);
    let gh = ghost(route, &Sac::default(), None);
    let c = slope_classes(p(), &gh.sortie.samples);
    assert!(
        c.iter()
            .all(|k| k.distance_m > 900.0 && k.distance_m < 1_100.0),
        "{c:?}"
    );
    let up = c[0].pace_s_per_km().unwrap();
    let flat = c[1].pace_s_per_km().unwrap();
    assert!(up > flat, "{up} {flat}");
    let empty = super::bilan::SlopeClass::default();
    assert!(empty.pace_s_per_km().is_none(), "« — »");
}

#[test]
fn partial_ghosts_off_dem_gap_and_24_h() {
    let parts = vec![vec![[0.0, 0.0], [5_000.0, 0.0]]];
    let route = profile_of(&parts, &|x, _| (x < 3_200.0).then_some(1_500.0), false);
    let g = ghost(route, &Sac::default(), None);
    assert!(g.sortie.partial);
    let s = summary(&g);
    assert!(
        s.partial.as_deref().unwrap().contains("hors MNT"),
        "{:?}",
        s.partial
    );
    let parts = vec![
        vec![[0.0, 0.0], [1_000.0, 0.0]],
        vec![[1_000.0, 900.0], [2_000.0, 900.0]],
    ];
    let route = profile_of(&parts, &|_, _| Some(1_500.0), false);
    let g = ghost(route, &Sac::default(), None);
    assert!(g.sortie.partial);
    assert!(summary(&g).partial.unwrap().contains("écart"));
    // A route too long for 24 h.
    let route = line(400_000.0, 0.0);
    let g = ghost(route, &Sac::default(), None);
    assert!(g.sortie.partial);
    assert_eq!(g.sortie.clock_s, 86_400);
    assert!(summary(&g).partial.unwrap().contains("24"));
}

#[test]
fn ghost_step_cost() {
    // Measured, not a budget assertion (debug build): see docs/fantome.md.
    let route = line(30_000.0, 0.03);
    let mut g = GhostRun::new(rt(&full_sac()), route, setup(Gestion::Auto, Some(40.0)));
    let t0 = std::time::Instant::now();
    g.run(14_400);
    let ms = t0.elapsed().as_secs_f64() * 1_000.0;
    let per = ms / f64::from(g.sortie.clock_s.max(1));
    eprintln!(
        "ghost: {} steps in {ms:.1} ms, {per:.4} ms/step ({} build)",
        g.sortie.clock_s,
        if cfg!(debug_assertions) {
            "debug"
        } else {
            "release"
        }
    );
    assert!(per < 1.0);
}

/// Passe réalisme, the « Sac vide » at 0:13: 8 gels of 25 g for a 10 min
/// run used to give a plan of 1 200 g/h — a gel every 75 s, the Sac empty
/// after 10 min, « Sac vide » at 0:13. The plan the viewer now gives is
/// `None` (too short to eat), and even the old figure is capped by the run
/// (60 g/h: the first gel after 25 min), in the autoplay as in the ghost.
#[test]
fn short_run_no_longer_empties_the_sac() {
    use crate::physio::sac::{autoplay_plan_g_h, planned_g_per_h};
    let a = &p().alimentation;
    let packed = 8.0 * 25.0;
    let old = planned_g_per_h(packed, Some(10.0 / 60.0)).unwrap();
    assert!((old - 1_200.0).abs() < 1e-9);
    assert_eq!(autoplay_plan_g_h(a, packed, Some(10.0 / 60.0), true), None);
    for plan in [
        Some(old),
        autoplay_plan_g_h(a, packed, Some(10.0 / 60.0), true),
    ] {
        let mut s = Sortie::new(
            rt(&sac(vec![gels(8)], vec![flasks(2)], vec![])),
            Some(line(2_500.0, 0.0)),
            setup(Gestion::Auto, plan),
        );
        autoplay(&mut s, 10.0, 60.0, false, 20 * 60);
        assert!(s.clock_s >= 13 * 60 || s.arrived, "{}", s.clock_s);
        assert_eq!(
            s.rt.fuel.portions, 0,
            "{plan:?}: nothing eaten in a short run"
        );
        assert!(
            !s.alerts.iter().any(|x| x.kind == AlertKind::SacEmpty),
            "{plan:?}"
        );
        let mut g = GhostRun::new(
            rt(&sac(vec![gels(8)], vec![flasks(2)], vec![])),
            line(2_500.0, 0.0),
            Setup {
                ghost: true,
                ..setup(Gestion::Auto, plan)
            },
        );
        g.run_all();
        assert!(!g
            .sortie
            .alerts
            .iter()
            .any(|x| x.kind == AlertKind::SacEmpty));
        assert_eq!(g.sortie.rt.fuel.portions, 0);
    }
}

/// A 4 h run with 16 gels: the plan is 60 g/h (not 100), the policy never
/// eats beyond what the gut absorbs (no « Digestion chargée »), and the
/// gels last 4 h.
#[test]
fn four_hour_run_eats_at_most_the_absorption_caps() {
    use crate::physio::sac::autoplay_plan_g_h;
    let a = &p().alimentation;
    let plan = autoplay_plan_g_h(a, 16.0 * 25.0, Some(4.0), false);
    assert_eq!(plan, Some(60.0));
    let mut s = Sortie::new(
        rt(&sac(vec![gels(16)], vec![], vec![])),
        Some(line(60_000.0, 0.0)),
        setup(Gestion::Auto, plan),
    );
    autoplay(&mut s, 50.0, 60.0, false, 4 * 3_600);
    let eaten = s.rt.fuel.eaten_g;
    assert!((eaten - 240.0).abs() <= 25.0, "{eaten} g in 4 h");
    assert!(!s.alerts.iter().any(|x| x.kind == AlertKind::SacEmpty));
    assert!(!s
        .events
        .iter()
        .any(|e| matches!(e.kind, EventKind::Digestion { .. })));
    assert!(s.physio.gastric_carbs_max_g < a.seuil_digestion_g);
    assert_eq!(s.physio.plan_g_h, Some(60.0));
    // An absurd plan (the old 1 000 g/h) is capped: 60 g/h, then 90 g/h
    // after 2,5 h with these glucose + fructose gels — no burst.
    let mut x = Sortie::new(
        rt(&sac(vec![gels(16)], vec![], vec![])),
        Some(line(60_000.0, 0.0)),
        setup(Gestion::Auto, Some(1_000.0)),
    );
    autoplay(&mut x, 50.0, 60.0, false, 4 * 3_600);
    let x_eaten = x.rt.fuel.eaten_g;
    assert!(
        x_eaten <= 60.0 * 2.5 + 90.0 * 1.5 + 1e-9 && x_eaten >= eaten,
        "{x_eaten}"
    );
    let at_2_5 = x
        .events
        .iter()
        .filter(|e| e.t_s <= 9_000 && matches!(e.kind, EventKind::Eat { .. }))
        .count();
    assert!(at_2_5 <= 6, "{at_2_5} gels in 2,5 h");
    assert!(!x
        .events
        .iter()
        .any(|e| matches!(e.kind, EventKind::Digestion { .. })));
}

#[test]
fn food_plan_keeps_accrued_grams_after_the_last_mixed_gel() {
    let mixed = Article {
        glucides_g_par_portion: 15.,
        ..gels(19)
    };
    let plain = Article {
        kind: CarbKind::Glucose,
        quantite: 16,
        ..mixed.clone()
    };
    let mut runner = rt(&sac(vec![mixed, plain], vec![flasks(6)], vec![]));
    runner.control.set_intensity(50);
    let mut run = GhostRun::new(runner, line(60_000., 0.), setup(Gestion::Auto, Some(90.)));
    run.run(14_400);
    // 2.5 h at 60 g/h, then 1.5 h at 90 g/h. All 19 mixed gels are gone.
    assert_eq!(run.sortie.rt.fuel.eaten_g, 285.);
    assert_eq!(run.sortie.rt.fuel.stock[0].left, 0);
    assert_eq!(run.sortie.plan_target_g_h(), Some(60.));
    run.sortie.pause();
    let mut resumed = GhostRun::from_pause(&run.sortie, 2).unwrap();
    run.sortie.resume(false);
    for projection in [&mut run, &mut resumed] {
        projection.run(899);
        assert_eq!(projection.sortie.rt.fuel.eaten_g, 285.);
        projection.run(1);
        assert_eq!(projection.sortie.rt.fuel.eaten_g, 300.);
        assert_eq!(projection.sortie.rt.fuel.stock[1].left, 15);
    }
}

#[test]
fn food_plan_ignores_mixed_portions_that_cannot_be_taken_automatically() {
    let plain = Article {
        kind: CarbKind::Glucose,
        ..gels(20)
    };
    let kit = sac(vec![plain, gels(1)], vec![], vec![]);
    let mut run = Sortie::new(rt(&kit), None, setup(Gestion::Auto, Some(90.)));
    run.clock_s = 10_000;
    run.rt.fuel.stock[1].portion.caffeine_mg = 1.;
    assert_eq!(run.plan_target_g_h(), Some(60.));
    run.rt.fuel.stock[1].portion.caffeine_mg = 0.;
    run.rt.fuel.stock[1].portion.dilution_l = 0.5;
    assert_eq!(run.plan_target_g_h(), Some(60.));
    run.rt.fuel.stock[1].portion.dilution_l = 0.;
    assert_eq!(run.plan_target_g_h(), Some(90.));
    run.rt.fuel.stock[1].glucides_g = 0.;
    assert_eq!(run.plan_target_g_h(), Some(60.));
}

#[test]
fn food_plan_forecast_charges_only_future_time_at_a_new_rate() {
    let kit = sac(vec![gels(20)], vec![], vec![]);
    let mut run = Sortie::new(rt(&kit), None, setup(Gestion::Auto, Some(90.)));
    // A coarse forecast spans the 2.5 h boundary. Change the plan at 3 h.
    run.rt.state.elapsed_s = 10_800.;
    run.rt.fuel.eaten_g = 195.;
    run.rt.fuel.since_intake_s = 900.;
    run.forecast_supplies();
    run.setup.plan_g_h = Some(50.);
    run.rt.state.elapsed_s += 1799.;
    run.forecast_supplies();
    assert_eq!(run.rt.fuel.eaten_g, 195.);
    run.rt.state.elapsed_s += 1.;
    run.forecast_supplies();
    assert_eq!(run.rt.fuel.eaten_g, 220.);
    run.forecast_supplies();
    assert_eq!(run.rt.fuel.eaten_g, 220.);
}

#[test]
fn food_plan_books_the_interval_before_a_drink_uses_the_mixing_water() {
    let plain = Article {
        kind: CarbKind::Glucose,
        ..gels(1)
    };
    let kit = sac(vec![plain, gels(1)], vec![flasks(1)], vec![]);
    let mut run = Sortie::new(rt(&kit), None, setup(Gestion::Auto, Some(90.)));
    run.rt.fuel.stock[1].portion.dilution_l = 0.5;
    run.rt.hydration.as_mut().unwrap().lost_l = 0.5;
    run.rt.fuel.eaten_g = 170.;
    run.rt.fuel.since_intake_s = 1200.;
    run.rt.state.elapsed_s = 10_800.;
    run.forecast_supplies();
    // 195 g already due. The sip prevents mixing another dose from now on.
    assert!(run.rt.hydration.as_ref().unwrap().drunk_l > 0.);
    assert_eq!(run.plan_target_g_h(), Some(60.));
    assert_eq!(run.rt.fuel.eaten_g, 195.);
}

#[test]
fn food_plan_keeps_a_whole_portion_due_after_a_day_of_one_second_steps() {
    let kit = sac(vec![gels(60)], vec![], vec![]);
    let mut run = Sortie::new(rt(&kit), None, setup(Gestion::Auto, Some(60.)));
    run.drink_interval_s = Some(0);
    run.rt.fuel.eaten_g = 1450.;
    run.rt.fuel.since_intake_s = 1500.;
    for second in 1..88_500 {
        run.rt.state.elapsed_s = f64::from(second);
        run.forecast_supplies();
    }
    assert_eq!(run.rt.fuel.eaten_g, 1450.);
    run.rt.state.elapsed_s += 1.;
    run.forecast_supplies();
    assert_eq!(run.rt.fuel.eaten_g, 1475.);
}

#[test]
fn food_plan_preserves_the_original_intake_second_on_legacy_circuits() {
    let mut route = line(500., 0.);
    route.circuit = true;
    let kit = sac(vec![gels(1)], vec![], vec![]);
    let mut run = Sortie::new(rt(&kit), Some(route), Setup::default());
    run.legacy_slow_walk = true;
    run.rt.nutrition.gut_load = 0.3;
    run.rt.fuel.eaten_g = 475.;
    run.rt.fuel.since_intake_s = 1800.;
    // In the old worker this heavy portion cleared the 5 min delay at 8:25:01.
    run.rt.state.elapsed_s = 30_300.;
    run.forecast_supplies();
    assert_eq!(run.rt.fuel.eaten_g, 475.);
    run.rt.state.elapsed_s += 1.;
    run.forecast_supplies();
    assert_eq!(run.rt.fuel.eaten_g, 500.);
}

/// Eating 4 gels at once by hand: « Glucides en attente » (an event, no
/// pause), the carbohydrates wait in the gut, nothing is lost.
#[test]
fn digestion_loaded_is_a_light_event() {
    let mut s = Sortie::new(
        rt(&sac(vec![gels(8)], vec![], vec![])),
        Some(line(20_000.0, 0.0)),
        setup(Gestion::Auto, None),
    );
    let q = s.route.as_ref().unwrap().pts[0];
    s.start(true, [q.x, q.y, q.h]);
    let a = &p().alimentation;
    for _ in 0..4 {
        s.rt.fuel.eat(a, 0).unwrap();
    }
    s.step(Motion::Route);
    assert_eq!(s.phase, Phase::Running, "no pause");
    assert!(s
        .events
        .iter()
        .any(|e| matches!(e.kind, EventKind::Digestion { g } if (g - 100.0).abs() < 1e-9)));
    for _ in 0..3_600 {
        if s.phase == Phase::Paused {
            s.resume(false);
        }
        s.step(Motion::Route);
    }
    let f = &s.rt.fuel;
    assert!((f.eaten_g - (f.absorbed_g + f.pending_g())).abs() < 1e-6);
    assert!(
        f.absorbed_g > 75.0 && f.absorbed_g < a.plafond_multi_g_h,
        "{}",
        f.absorbed_g
    );
    let b = build(&s, &BilanContext::default()).unwrap();
    let ph = b.physio.unwrap();
    assert!(ph.digestion_s > 600, "{}", ph.digestion_s);
    let event = b.events.iter().find(|e| e.key == "digestion").unwrap();
    assert_eq!(event.label, "Glucides en attente · 100\u{a0}g à digérer");
}

/// The « Physiologie » section never prints « −0 » for an empty gut.
#[test]
fn physio_section_has_no_negative_zero() {
    let mut s = Sortie::new(
        rt(&sac(vec![gels(2)], vec![flasks(1)], vec![])),
        Some(line(2_000.0, 0.0)),
        setup(Gestion::Auto, None),
    );
    let q = s.route.as_ref().unwrap().pts[0];
    s.start(true, [q.x, q.y, q.h]);
    for _ in 0..120 {
        s.step(Motion::Route);
    }
    let html = super::ui::physio_section(&s.physio);
    assert!(!html.contains("−0"), "{html}");
    assert!(html.contains("0&#8239;g de glucides"), "{html}");
    assert!(html.contains("Glucides en attente au maximum"));
    assert!(html.contains("Temps au-dessus de 80&#8239;g en attente"));
}

#[test]
fn cold_decision_reports_the_actual_recovery_penalty_and_duration() {
    let bag = sac(
        vec![],
        vec![],
        vec![couche("Maillot", TypeCouche::MaillotCourt, true, false)],
    );
    let mut settings = setup(Gestion::Auto, None);
    settings.weather = scenario(ScenarioId::Neige);
    settings.zone = 1;
    let mut s = Sortie::new(rt(&bag), Some(line(10_000., 0.)), settings);
    s.start(true, [0., 0., 1500.]);
    let alert = (0..900)
        .find_map(|_| s.step(Motion::Route).alert)
        .expect("cold pause");
    assert_eq!(alert.kind, AlertKind::ColdNoLayer);
    assert_eq!(s.phase, Phase::Paused);
    let factor = s.rt.mods_now().souffle_refill_scale.unwrap();
    let panel = super::ui::decision_markup(alert.kind, alert.t_s, Some(&s));
    assert!(panel.contains(&format!("{:.0} % moins vite", 100. * (1. - factor))));
    assert!(panel.contains("5\u{202f}min") && panel.contains("dès que tu n’as plus froid"));
    assert!(panel.contains(r#"aria-describedby="so-detail so-impact""#));
    assert!(panel.contains("Reprendre la course") && !panel.contains("alert-apply"));
}

#[test]
fn refill_impact_counts_only_partially_empty_containers_and_does_not_change_them() {
    let mut s = Sortie::new(
        rt(&full_sac()),
        Some(water_route()),
        setup(Gestion::Ask, None),
    );
    for n in 1..=2 {
        s.rt.hydration
            .as_mut()
            .unwrap()
            .drink_from(n - 1, 0.1)
            .unwrap();
        let kind = AlertKind::AskRefill { water: 1 };
        let panel = super::ui::decision_markup(kind, 120, Some(&s));
        assert!(
            panel.contains(&format!("+{}\u{202f}s au chrono", n * 20)),
            "{panel}"
        );
        assert!(panel.contains("avec 1,00 L"));
        assert_eq!(s.rt.hydration.as_ref().unwrap().units_to_fill(), n);
    }
}

#[test]
fn rain_offers_the_packed_shell_once_and_respects_the_decision() {
    for accept in [false, true] {
        let mut settings = setup(Gestion::Ask, None);
        settings.weather = scenario(ScenarioId::Pluie);
        let mut s = Sortie::new(rt(&full_sac()), Some(line(5000., 0.)), settings);
        s.start(true, [0., 0., 1500.]);
        s.step(Motion::Route);
        let alert = s.pending.expect("shell in pack during rain");
        assert_eq!(alert.kind, AlertKind::AskShell { index: 2 });
        let panel = super::ui::decision_markup(alert.kind, alert.t_s, Some(&s));
        assert!(panel.contains("Veste") && panel.contains("Enfiler"));
        assert!(panel.contains("+30\u{202f}s au chrono si tu acceptes"));
        assert_eq!(panel.matches("data-so=\"zone\"").count(), 5);
        let clock = s.clock_s;
        s.rt.control.set(3);
        s.step(Motion::Route);
        assert_eq!(s.clock_s, clock);
        s.resume(accept);
        for _ in 0..45 {
            s.step(Motion::Route);
        }
        assert_eq!(s.rt.control.target, 3);
        assert_eq!(s.rt.thermal.as_ref().unwrap().layers[2].worn, accept);
        assert_eq!(s.alerts.len(), 1);
    }
}

#[test]
fn decision_shows_escaped_food_name_and_real_stock() {
    let mut bag = full_sac();
    bag.articles[0].nom = "<gel>".into();
    let mut s = Sortie::new(
        rt(&bag),
        Some(water_route()),
        setup(Gestion::Ask, Some(40.)),
    );
    s.start(true, [0., 0., 1500.]);
    let panel = super::ui::decision_markup(AlertKind::AskEat { item: 0 }, 120, Some(&s));
    assert!(panel.contains("&lt;gel&gt;") && !panel.contains("<gel>"));
    assert!(panel.contains("200 g") && panel.contains("1,00 L"));
    assert!(panel.contains("25,0 g de glucides à digérer"));
    assert!(panel.contains("bpm"));
    assert!(super::ui::effort_bounds(&s, 4).contains("bpm"));
}

#[test]
fn empty_pack_displays_unsigned_zero_in_decisions() {
    let run = Sortie::new(rt(&Sac::default()), None, setup(Gestion::Auto, None));
    let panel = super::ui::decision_markup(AlertKind::NoPlan, 2700, Some(&run));
    assert!(
        panel.contains(">0,00 L<") && panel.contains(">0 g<"),
        "{panel}"
    );
}

#[test]
fn intensity_projections_change_time_without_editing_the_runner() {
    use crate::destination::eta::EtaRun;
    let mut runner = rt(&full_sac());
    runner.control.set_intensity(53);
    let mut s = Sortie::new(
        runner,
        Some(line(2500., 0.)),
        setup(Gestion::Auto, Some(40.)),
    );
    s.start(true, [0., 0., 1500.]);
    for _ in 0..60 {
        s.step(Motion::Route);
    }
    assert_eq!(s.rt.control.intensity, Some(53));
    let mut eta = EtaRun::new(&s, None, [0.; 3], 0., None, None);
    eta.run_all();
    s.pause();
    let panel = super::ui::decision_markup(AlertKind::NoPlan, 60, Some(&s));
    assert!(panel.contains(r#"data-intensity="alert""#));
    assert!(!panel.contains(r#"data-so="zone""#));
    let project = |n| {
        let mut job = GhostRun::from_pause(&s, 2).unwrap();
        job.sortie.rt.control.set_intensity(n);
        job.run_all();
        assert!(job.sortie.arrived);
        job.sortie.clock_s
    };
    let normal = project(53);
    assert_eq!(eta.total_s(), Some(normal - 60));
    assert!(project(54) < normal);
    assert_eq!(s.rt.control.intensity, Some(53));
    assert_eq!(s.clock_s, 60);
    assert_eq!(s.phase, Phase::Paused);
    assert!(s.drink_unit(0).is_err());
}

#[test]
fn mid_run_forecast_keeps_history_and_leaves_the_live_pack_untouched() {
    let mut s = Sortie::new(
        rt(&full_sac()),
        Some(line(8500., 0.)),
        setup(Gestion::Auto, Some(40.)),
    );
    s.start(true, [0., 0., 1500.]);
    for _ in 0..300 {
        s.step(Motion::Route);
    }
    assert!(GhostRun::from_pause(&s, 2).is_none());
    s.pause();
    let before = s.clone();
    let mut trial = GhostRun::from_pause(&s, 3).unwrap();
    assert_eq!(trial.sortie.clock_s, s.clock_s);
    assert_eq!(trial.sortie.cursor_d, s.cursor_d);
    assert_eq!(trial.sortie.rt.control.target, 3);
    trial.run_all();
    assert!(trial.sortie.arrived);
    assert!(trial.sortie.samples.starts_with(&s.samples));
    assert_eq!(s.phase, Phase::Paused);
    assert_eq!(s.clock_s, before.clock_s);
    assert_eq!(s.events, before.events);
    assert_eq!(s.rt.control.target, 2);
    assert_eq!(s.rt.fuel.stock[0].left, before.rt.fuel.stock[0].left);
    let mut same = GhostRun::from_pause(&s, 2).unwrap();
    same.run_all();
    assert_ne!(same.sortie.clock_s, trial.sortie.clock_s);
    s.auto = false;
    assert!(GhostRun::from_pause(&s, 2).is_none());
}

/// An uninterrupted climb, separate from the gear-capped glacier scenario.
#[test]
fn same_runner_on_a_sustained_climb_at_adjacent_scores() {
    let course = profile_of(
        &[vec![[0., 0.], [12000., 0.]]],
        &|x: f64, _| Some(900. + 0.12 * x),
        false,
    );
    let race = |climb| {
        let mut profile = crate::physio::profile::tests::draft()
            .validate(true)
            .unwrap();
        profile.aptitudes.climb = climb;
        let mut runner = super::sim::realiste_for(&profile, &full_sac());
        runner.control.set_intensity(65);
        // A clothing stop costs 30 s and can mask the difference in moving
        // time. Keep that decision out of this single-variable comparison.
        let mut settings = setup(Gestion::Auto, Some(40.));
        settings.weather = SimWeather::None;
        let mut run = Sortie::new(runner, Some(course.clone()), settings);
        autoplay(&mut run, 50., 60., false, 5 * 3600);
        assert!(run.arrived);
        assert!(run.samples.iter().all(|s| s.moving || s.d >= 11999.));
        (run.clock_s, run.rt.fatigue.legs)
    };
    let weak = race(0);
    let neutral = race(50);
    let strong = race(100);
    println!("12 km +1440 m at 65%: 0/100 {weak:?}, 50/100 {neutral:?}, 100/100 {strong:?}");
    let times = [
        weak,
        race(25),
        race(49),
        neutral,
        race(51),
        race(75),
        strong,
    ];
    println!("climb times and leg loads: {times:?}");
    assert!(times.windows(2).all(|t| t[0].0 > t[1].0 && t[0].1 > t[1].1));
    // Keep an appreciable difference without turning this into a shortcut.
    let spread = f64::from(weak.0 - strong.0) / f64::from(weak.0);
    assert!((0.12..=0.20).contains(&spread), "{spread}");
    assert!(weak.1 > neutral.1 && neutral.1 > strong.1);
}

#[test]
fn long_run_curves_keep_the_same_time_axis_and_load_older_saves() {
    let mut runner = rt(&full_sac());
    runner.control.set_intensity(55);
    let mut s = Sortie::new(runner, None, setup(Gestion::Auto, Some(40.)));
    s.start(false, [0., 0., 1500.]);
    for t in 1..=7200 {
        s.step(manual([f64::from(t), 0., 1500.], 1.));
    }
    let b = build(&s, &BilanContext::default()).unwrap();
    let a = b.analysis.as_ref().unwrap();
    assert_eq!(a.endurance.len(), b.series.len());
    assert_eq!(a.endurance[0], [0; 3]);
    assert!(a.endurance.last().unwrap().iter().any(|v| *v > 0));
    let mut raw = serde_json::from_str::<serde_json::Value>(&b.to_json()).unwrap();
    raw["analysis"].as_object_mut().unwrap().remove("endurance");
    let old = StoredBilan::from_json(&raw.to_string())
        .unwrap()
        .analysis
        .unwrap();
    assert!(old.endurance.is_empty());
    assert_eq!(old.curves, a.curves);
}

#[test]
fn debrief_uses_every_second_and_keeps_stops_out_of_climb_speed() {
    let mut runner = rt(&full_sac());
    runner.control.set_intensity(80);
    let mut s = Sortie::new(runner, None, setup(Gestion::Auto, Some(40.)));
    s.start(false, [0., 0., 1500.]);
    for t in 1..=600 {
        if t == 301 {
            s.rt.control.set_intensity(50);
        }
        let d = f64::from(t.min(300));
        s.step(manual(
            [d, 0., 1500. + d * 0.2],
            if t <= 300 { 1. } else { 0. },
        ));
    }
    let b = build(&s, &BilanContext::default()).unwrap();
    let a = b.analysis.as_ref().unwrap();
    assert_eq!(a.initial, Some(80));
    assert_eq!(a.mean.unwrap()[0], 80.);
    assert_eq!(
        a.stops.iter().sum::<u32>(),
        b.totals.total_s - b.totals.moving_s
    );
    assert!(a.endurance.is_empty());
    assert_eq!(a.curves.len(), b.series.len());
    assert_eq!(a.curves.last().unwrap()[0], 50);
    assert_eq!(a.climbs.len(), 1);
    assert_eq!(a.climbs[0].moving_s, 300);
    assert_eq!(a.climbs[0].gain_m, 60.);
    assert_eq!(
        b.totals.hr_avg,
        Some(s.samples.iter().map(|q| q.hr).sum::<f64>() / 600.)
    );
    assert!(a.used_g > 0. && a.absorbed_g <= b.nutrition.eaten_g);
    let restored = StoredBilan::from_json(&b.to_json()).unwrap();
    assert_eq!(restored.analysis.unwrap().curves, a.curves);
    let mut old = serde_json::to_value(&b).unwrap();
    old.as_object_mut().unwrap().remove("analysis");
    assert!(StoredBilan::from_json(&old.to_string())
        .unwrap()
        .analysis
        .is_none());
}

fn solo_run() -> Sortie {
    let mut setup = setup(Gestion::Auto, None);
    setup.weather = scenario(ScenarioId::Pluie);
    let mut run = Sortie::new(rt(&Sac::default()), Some(line(35000., 0.)), setup);
    run.rt.control.set_intensity(75);
    run.start(true, [0., 0., 1500.]);
    run
}

#[test]
fn solo_decisions_use_the_simulated_clock_and_survive_the_report() {
    use serde_json::json;
    let mut s = solo_run();
    assert!(s.solo_snapshot(false).is_none());
    let settings = json!({"mode":"realiste"});
    s.enable_solo(settings.clone().try_into().unwrap(), 42, [42.6, 0.6])
        .unwrap();
    s.step(Motion::Route);
    let state = s.solo_snapshot(false).unwrap();
    assert_eq!(state["raceEvents"][0]["kind"], "precipitation");
    assert!(s
        .enable_solo(settings.try_into().unwrap(), 42, [42.6, 0.6])
        .is_err());
    let choice = json!({"kind":"weather","episode":1,"choice":"slow"});
    assert!(s
        .solo_decide(json!({"kind":"weather","episode":1,"choice":"jacket"}))
        .is_err());
    s.pause();
    for _ in 0..150 {
        s.step(Motion::Route);
    }
    assert_eq!(s.solo_snapshot(false).unwrap(), state);
    s.solo_decide(choice.clone()).unwrap();
    assert!(s.solo_decide(choice).is_err());
    s.resume(false);
    s.step(Motion::Route);
    assert_eq!(s.rt.control.intensity, Some(75));
    let state = s.solo_snapshot(true).unwrap();
    assert_eq!(state["impact"]["cappedS"], 1);
    assert_eq!(state["raceEvents"][0]["truncated"], true);
    assert!(s.solo_snapshot(false).unwrap()["raceEvents"][0]["end"].is_null());
    let b = build(&s, &BilanContext::default()).unwrap();
    let saved = serde_json::to_string(&b).unwrap();
    assert_eq!(
        serde_json::from_str::<StoredBilan>(&saved)
            .unwrap()
            .incidents,
        Some(state)
    );
}

#[test]
fn solo_battery_and_fallback_are_independent_of_polling() {
    use serde_json::json;
    let mut s = solo_run();
    s.setup.start_unix_s -= 9. * 3600.;
    let config = json!({"mode":"aventure","light":{"hours":[12,4,1],"mode":2,"auto":true,"spares":1,"grams":126}});
    s.enable_solo(config.try_into().unwrap(), 42, [42.6, 0.6])
        .unwrap();
    let mut other = s.clone();
    for i in 1..=3630 {
        for run in [&mut s, &mut other] {
            if run.phase == Phase::Paused {
                run.resume(false);
            }
            run.step(Motion::Route);
        }
        if i % 23 == 0 {
            s.solo_snapshot(false);
        }
    }
    let report = s.solo_snapshot(true).unwrap();
    assert_eq!(report, other.solo_snapshot(true).unwrap());
    assert_eq!(
        report["raceEvents"][0]["weather"]["decision"]["automatic"],
        true
    );
    assert_eq!(report["headlamp"]["spares"], 0);
    assert_eq!(report["headlamp"]["percent"], 100);
    let lamp = report["raceEvents"]
        .as_array()
        .unwrap()
        .iter()
        .find(|e| e["kind"] == "headlamp")
        .unwrap();
    assert_eq!(lamp["headlamp"]["swapAt"], 3600);
    assert_eq!(lamp["end"]["at"], 3630);
    assert_eq!(
        report["impact"]["episodes"][lamp["id"].to_string()]["stoppedS"],
        30
    );
}

#[test]
fn solo_manual_fall_uses_distance_not_route_cursor_and_honours_the_latest_target() {
    use serde_json::json;
    let mut run = solo_run();
    run.set_auto(false, 1.);
    run.clock_s = 3999;
    run.enable_solo(
        json!({"mode":"realiste"}).try_into().unwrap(),
        614323,
        [42.6, 0.6],
    )
    .unwrap();
    let motion = || {
        Motion::Manual(ManualInput {
            pos: [1., 0., 1500.],
            moved_m: 2.,
            slope: -0.15,
            difficulty: Some(Difficulty::T1),
            surface: Surface::Normal,
            boost: false,
        })
    };
    run.step(motion());
    let state = run.solo_snapshot(false).unwrap();
    assert_eq!(state["raceEvents"][0]["kind"], "fall");
    assert_eq!(state["raceEvents"][0]["start"]["m"], 2);
    assert_eq!(state["paceCap"], 60);
    run.step(motion());
    run.solo_decide(json!({"kind":"injury","episode":1,"choice":"slow"}))
        .unwrap();
    assert_eq!(run.solo_snapshot(false).unwrap()["paceCap"], 42);
    run.rt.control.set_intensity(38);
    run.step(motion());
    let state = run.solo_snapshot(false).unwrap();
    assert_eq!(state["impact"]["episodes"]["1"]["pendingS"], 1);
    assert_eq!(state["impact"]["episodes"]["1"]["cappedS"], 0);
    assert_eq!(run.rt.control.intensity, Some(38));
}

#[test]
fn solo_digestive_hold_advances_the_plan_without_consuming_or_catching_up() {
    use serde_json::json;
    let kit = sac(vec![gels(4)], vec![flasks(1)], vec![]);
    let mut run = Sortie::new(
        rt(&kit),
        Some(line(5000., 0.)),
        setup(Gestion::Auto, Some(50.)),
    );
    run.start(true, [0., 0., 1500.]);
    run.enable_solo(
        json!({"mode":"realiste"}).try_into().unwrap(),
        42,
        [42.6, 0.6],
    )
    .unwrap();
    run.clock_s = 1800;
    run.rt.nutrition.gut_load = 0.8;
    run.rt.fuel.since_intake_s = 1800.;
    run.step(Motion::Route);
    let id = run.solo_snapshot(false).unwrap()["raceEvents"]
        .as_array()
        .unwrap()
        .iter()
        .find(|e| e["kind"] == "digestion")
        .unwrap()["id"]
        .clone();
    run.solo_decide(json!({"kind":"digestion","episode":id,"choice":"hold"}))
        .unwrap();
    for _ in 0..5 {
        run.step(Motion::Route);
    }
    run.rt.nutrition.gut_load = 0.;
    for _ in 0..5 {
        run.step(Motion::Route);
    }
    let report = run.solo_snapshot(true).unwrap();
    assert_eq!(
        report["feed"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|e| e["kind"] == "skipped")
            .count(),
        1
    );
    assert_eq!(run.rt.fuel.stock[0].left, 4);
}

#[test]
fn solo_jacket_decision_waits_for_resume_and_does_not_duplicate_the_shell_alert() {
    use serde_json::json;
    let kit = sac(
        vec![],
        vec![],
        vec![couche("Veste", TypeCouche::Veste, false, true)],
    );
    let mut setup = setup(Gestion::Ask, None);
    setup.weather = scenario(ScenarioId::Pluie);
    let mut run = Sortie::new(rt(&kit), Some(line(5000., 0.)), setup);
    run.enable_solo(
        json!({"mode":"realiste"}).try_into().unwrap(),
        42,
        [42.6, 0.6],
    )
    .unwrap();
    run.start(true, [0., 0., 1500.]);
    run.step(Motion::Route);
    assert!(run.pending.is_none());
    assert_eq!(run.phase, Phase::Paused);
    assert_eq!(run.solo_snapshot(false).unwrap()["prompt"], true);
    for _ in 0..150 {
        run.step(Motion::Route);
    }
    assert_eq!(run.clock_s, 1);
    run.solo_decide(json!({"kind":"weather","episode":1,"choice":"jacket"}))
        .unwrap();
    assert!(!run.rt.standing_still());
    run.resume(false);
    assert_eq!(run.solo_snapshot(false).unwrap()["prompt"], false);
    assert_eq!(run.incident_stop(), Some(30));
    assert!(run.cancel_stop().is_none());
    for _ in 0..10 {
        run.step(Motion::Route);
    }
    assert_eq!(
        run.solo_snapshot(true).unwrap()["impact"]["episodes"]["1"]["stoppedS"],
        10
    );
    for _ in 0..25 {
        run.step(Motion::Route);
    }
    run.setup.weather = scenario(ScenarioId::BeauFroid);
    run.step(Motion::Route);
    let snapshot = run.solo_snapshot(false).unwrap();
    let clearing = snapshot["raceEvents"]
        .as_array()
        .unwrap()
        .iter()
        .find(|e| e["kind"] == "clearing")
        .unwrap();
    assert_eq!(run.phase, Phase::Paused);
    run.solo_decide(json!({"kind":"weather","episode":clearing["id"],"choice":"remove"}))
        .unwrap();
    run.resume(false);
    assert_eq!(run.incident_stop(), Some(30));
    assert!(!run.rt.thermal.as_ref().unwrap().layers[0].worn);
}

#[test]
fn solo_invalid_light_and_impossible_fallback_are_rejected_before_launch() {
    use crate::race_events::solo::Settings;
    use serde_json::json;
    for value in [
        json!({"mode":"realiste","light":{"hours":[12,0,1],"mode":1,"spares":1,"auto":true,"grams":126}}),
        json!({"mode":"aventure","rain":"rest"}),
        json!({"mode":"realiste","clearing":"jacket"}),
        json!({"mode":"aventure","gust":"jacket"}),
        json!({"mode":"aventure","light":{"hours":[12,4,1],"mode":3,"spares":1,"auto":true,"grams":126}}),
    ] {
        assert!(Settings::try_from(value).is_err());
    }
}

#[test]
fn solo_shell_relief_only_reduces_overheating_under_cool_rain() {
    use crate::physio::thermique::ThermalWeather;
    let kit = sac(
        vec![],
        vec![],
        vec![
            couche("Maillot", TypeCouche::MaillotLong, true, false),
            couche("Veste", TypeCouche::Veste, true, true),
        ],
    );
    let mut run = Sortie::new(rt(&kit), Some(line(5000., 0.)), setup(Gestion::Auto, None));
    let before = run.rt.thermal.clone().unwrap();
    run.enable_solo(
        serde_json::json!({"mode":"realiste"}).try_into().unwrap(),
        42,
        [42.6, 0.6],
    )
    .unwrap();
    let after = run.rt.thermal.as_ref().unwrap();
    let measure = |mut t: crate::physio::thermique::Thermal, temp, rain| {
        t.weather = Some(ThermalWeather {
            t_c: temp,
            precip_mm_h: rain,
            wind_mps: 5.,
            rh_pct: 85.,
        });
        t.tick(&run.rt.engine.params.vetements, 900., 2., 60.);
        t.last.unwrap()
    };
    let wet = measure(after.clone(), 8., 3.);
    let legacy = measure(before.clone(), 8., 3.);
    assert!(wet.excess_clo < legacy.excess_clo);
    assert_eq!(wet.effective_clo, legacy.effective_clo);
    assert!(!wet.wetted);
    for (temp, rain) in [(25., 0.), (25., 3.), (8., 0.)] {
        assert_eq!(
            measure(before.clone(), temp, rain),
            measure(after.clone(), temp, rain)
        );
    }
}

#[test]
fn solo_layer_automation_can_adjust_a_fleece_without_overriding_the_rain_choice() {
    for (weather, worn, zone) in [(ScenarioId::Neige, false, 1), (ScenarioId::Pluie, true, 3)] {
        let kit = sac(
            vec![],
            vec![],
            vec![
                couche("Maillot", TypeCouche::MaillotCourt, true, false),
                couche("Polaire", TypeCouche::Polaire, worn, false),
                couche("Veste", TypeCouche::Veste, worn, true),
            ],
        );
        let mut settings = setup(Gestion::Auto, None);
        settings.weather = scenario(weather);
        settings.zone = zone;
        let mut run = Sortie::new(rt(&kit), Some(line(5000., 0.)), settings);
        run.enable_solo(
            serde_json::json!({"mode":"realiste","rain":"continue"})
                .try_into()
                .unwrap(),
            42,
            [42.6, 0.6],
        )
        .unwrap();
        run.start(true, [0., 0., 1500.]);
        for _ in 0..600 {
            run.step(Motion::Route);
            if run.rt.thermal.as_ref().unwrap().changing() {
                break;
            }
        }
        let t = run.rt.thermal.as_ref().unwrap();
        assert!(t.state_s >= p().sortie.couches_maintien_s, "{weather:?}");
        assert_eq!(t.layers[2].worn, worn, "keep the rain decision");
        assert_eq!(t.layers[1].worn, !worn, "{weather:?}, {:?}", t.state());
        assert_eq!(t.change_left_s, p().vetements.changement_s);
        assert!(t.layers[0].worn);
    }
}

#[test]
fn solo_layer_automation_respects_rain_and_clearing_decisions() {
    let kit = sac(
        vec![],
        vec![],
        vec![
            couche("Maillot", TypeCouche::MaillotLong, true, false),
            couche("Veste", TypeCouche::Veste, false, true),
        ],
    );
    let mut setup = setup(Gestion::Auto, None);
    setup.weather = scenario(ScenarioId::Pluie);
    let mut run = Sortie::new(rt(&kit), Some(line(5000., 0.)), setup);
    run.enable_solo(
        serde_json::json!({"mode":"realiste","rain":"jacket","clearing":"remove"})
            .try_into()
            .unwrap(),
        42,
        [42.6, 0.6],
    )
    .unwrap();
    run.start(true, [0., 0., 1500.]);
    for _ in 0..800 {
        run.step(Motion::Route);
    }
    let layers = &run.rt.thermal.as_ref().unwrap().layers;
    assert!(layers[1].worn);
    assert!(layers[0].worn, "keep the base layer under the rain shell");
    run.setup.weather = scenario(ScenarioId::Chaud);
    for _ in 0..120 {
        run.step(Motion::Route);
    }
    assert!(run.rt.thermal.as_ref().unwrap().layers[1].worn);
    run.step(Motion::Route);
    assert!(!run.rt.thermal.as_ref().unwrap().layers[1].worn);
    assert_eq!(run.incident_stop(), Some(30));
}

#[test]
fn solo_forecast_matches_autoplay_by_day_at_dawn_and_at_night() {
    use serde_json::json;
    let route = line(14000., 0.);
    let mut runner = rt(&Sac::default());
    runner.control.set_intensity(75);
    for rain in [false, true] {
        for hours_before_ten in [0., 3.5, 9.] {
            let mut setup = setup(Gestion::Auto, None);
            setup.start_unix_s -= hours_before_ten * 3600.;
            if rain {
                setup.weather = scenario(ScenarioId::Pluie);
            }
            // No lamp, then the three beams of the same pack.
            for beam in [None, Some(0), Some(1), Some(2)] {
                let light = beam.map(|mode| {
                    json!({"hours":[12,4,1],"mode":mode,
                    "auto":true,"spares":1,"grams":126})
                });
                let cfg = json!({"mode":"realiste","rain":"slow","light":light});
                let mut live = Sortie::new(runner.clone(), Some(route.clone()), setup.clone());
                live.enable_solo(cfg.clone().try_into().unwrap(), 42, [42.6, 0.6])
                    .unwrap();
                let mut plan = GhostRun::new(runner.clone(), route.clone(), setup.clone());
                plan.sortie
                    .enable_solo(cfg.try_into().unwrap(), 0, [42.6, 0.6])
                    .unwrap();
                while !plan.run(128) {}
                assert_eq!(live.clock_s, 0);
                if beam.is_some() {
                    assert_eq!(live.solo_snapshot(false).unwrap()["headlamp"]["spares"], 1);
                }
                autoplay(&mut live, 50., 60., false, 20000);
                assert!(live.arrived && plan.sortie.arrived);
                assert_eq!(plan.sortie.clock_s, live.clock_s);
                assert_eq!(
                    plan.sortie.samples.last().unwrap().glycogen_frac,
                    live.samples.last().unwrap().glycogen_frac
                );
                assert_eq!(plan.sortie.solo_snapshot(true), live.solo_snapshot(true));
                let forecast = plan.sortie.solo_forecast().unwrap();
                let night = forecast["night"].as_u64().unwrap() as u32;
                match hours_before_ten {
                    0. => assert_eq!(night, 0),
                    3.5 => assert!(night > 0 && night < live.clock_s),
                    _ => assert_eq!(night, live.clock_s),
                }
                assert!(forecast.get("raceEvents").is_none());
                if rain {
                    let actual = live.solo_snapshot(true).unwrap();
                    let decision = &actual["raceEvents"][0]["weather"]["decision"];
                    assert_eq!(decision["choice"], "slow");
                    assert_eq!(decision["at"], 121);
                }
                if beam == Some(2) && hours_before_ten == 9. {
                    assert_eq!(forecast["swapNightS"], 30);
                    assert_eq!(forecast["unlitS"], 0);
                }
            }
        }
    }
}

#[test]
fn solo_forecast_applies_digestive_and_shell_instructions() {
    use serde_json::json;
    let kit = sac(
        vec![gels(4)],
        vec![flasks(1)],
        vec![couche("Veste", TypeCouche::Veste, false, true)],
    );
    let mut setup = setup(Gestion::Ask, Some(50.));
    setup.weather = scenario(ScenarioId::Pluie);
    let mut plan = GhostRun::new(rt(&kit), line(5000., 0.), setup);
    plan.sortie
        .enable_solo(
            json!({"mode":"realiste","rain":"jacket","digest":"rest"})
                .try_into()
                .unwrap(),
            0,
            [42.6, 0.6],
        )
        .unwrap();
    plan.sortie.rt.nutrition.gut_load = 0.8;
    plan.run(500);
    let report = plan.sortie.solo_snapshot(true).unwrap();
    let events = report["raceEvents"].as_array().unwrap();
    assert!(events
        .iter()
        .any(|e| e["weather"]["decision"]["choice"] == "jacket"));
    assert!(events
        .iter()
        .any(|e| e["digestion"]["decision"]["choice"] == "rest"));
    assert!(report["impact"]["stoppedS"].as_u64().unwrap() >= 330);
}

#[test]
fn solo_forecast_does_not_spend_manual_spares_or_assume_a_missing_lamp() {
    use serde_json::json;
    let mut setup = setup(Gestion::Auto, None);
    setup.start_unix_s -= 9. * 3600.;
    let mut runner = rt(&Sac::default());
    runner.control.set_intensity(85);
    let project = |light| {
        let mut plan = GhostRun::new(runner.clone(), line(20000., 0.), setup.clone());
        plan.sortie
            .enable_solo(
                json!({"mode":"aventure","light":light}).try_into().unwrap(),
                0,
                [42.6, 0.6],
            )
            .unwrap();
        plan.run(3900);
        plan.sortie
    };
    let manual = project(json!({"hours":[12,4,1],"mode":2,"auto":false,"spares":1,"grams":126}));
    let dark = project(json!(null));
    assert_eq!(manual.solo_forecast().unwrap()["unlitS"], 300);
    assert_eq!(manual.solo_snapshot(true).unwrap()["headlamp"]["spares"], 1);
    assert_eq!(dark.solo_forecast().unwrap()["unlitS"], 3900);
    assert!(dark.cursor_d < manual.cursor_d);
    assert!(manual.samples[3600..]
        .iter()
        .all(|q| q.speed_mps <= 1.500001));
}

#[test]
fn solo_forecast_from_pause_excludes_future_falls_but_keeps_an_existing_injury() {
    use serde_json::json;
    let mut run = solo_run();
    run.clock_s = 3999;
    run.enable_solo(
        json!({"mode":"realiste"}).try_into().unwrap(),
        614323,
        [42.6, 0.6],
    )
    .unwrap();
    run.pause();
    let mut future = GhostRun::from_pause(&run, 2).unwrap().sortie;
    run.resume(false);
    for s in [&mut run, &mut future] {
        s.set_auto(false, 1.);
        s.step(Motion::Manual(ManualInput {
            pos: [1., 0., 1500.],
            moved_m: 2.,
            slope: -0.15,
            difficulty: Some(Difficulty::T1),
            surface: Surface::Normal,
            boost: false,
        }));
    }
    assert!(future.solo_limit().is_none());
    assert_eq!(run.solo_limit().unwrap().0, 60);
    run.set_auto(true, 1.);
    run.pause();
    let mut after = GhostRun::from_pause(&run, 2).unwrap();
    after.run(125);
    assert_eq!(after.sortie.solo_limit().unwrap().0, 42);
    assert_eq!(run.solo_limit().unwrap().0, 60);
}

#[test]
fn solo_comparison_is_frozen_at_launch_and_only_compares_finished_runs() {
    use serde_json::json;
    let route = line(5000., 0.);
    let setup = setup(Gestion::Auto, Some(40.));
    let mut runner = rt(&full_sac());
    runner.control.set_intensity(65);
    let mut ghost = GhostRun::new(runner.clone(), route.clone(), setup.clone());
    ghost.run_all();
    let planned = ghost.sortie.solo_metrics();
    let mut run = Sortie::new(runner, Some(route), setup);
    run.trace.planned = Some(planned);
    run.start(true, [0., 0., 1500.]);
    run.step(Motion::Route);
    let save = || build(&run, &BilanContext::default()).unwrap();
    assert!(json!(save())["analysis"]["comparison"].is_null());
    run.rt.control.set_intensity(45);
    autoplay(&mut run, 50., 60., false, 20000);
    let saved = build(&run, &BilanContext::default()).unwrap();
    let restored = StoredBilan::from_json(&saved.to_json()).unwrap();
    let mut old = json!(restored);
    let comparison = old["analysis"]["comparison"].clone();
    assert_eq!(comparison["planned"]["seconds"], ghost.sortie.clock_s);
    assert_eq!(comparison["actual"]["seconds"], run.clock_s);
    assert_ne!(
        comparison["actual"]["seconds"],
        comparison["planned"]["seconds"]
    );
    for side in ["planned", "actual"] {
        let splits = comparison[side]["splits"].as_array().unwrap();
        assert_eq!(splits.len(), 5);
        assert_eq!(splits[4]["at"], comparison[side]["seconds"]);
        old["analysis"]["comparison"][side]
            .as_object_mut()
            .unwrap()
            .remove("splits");
    }
    assert!(StoredBilan::from_json(&old.to_string()).is_some());
    assert_eq!(comparison["actual"]["portions"], run.rt.fuel.portions);
    assert!(comparison["actual"]["chargePct"].is_null());
    old["analysis"]
        .as_object_mut()
        .unwrap()
        .remove("comparison");
    assert!(StoredBilan::from_json(&old.to_string()).is_some());
}

#[test]
fn solo_splits_use_first_crossings_and_the_exact_finish() {
    use serde_json::json;
    let route = line(2350.3, 0.);
    let mut run = Sortie::new(rt(&full_sac()), Some(route), setup(Gestion::Auto, None));
    run.start(true, [0., 0., 1500.]);
    let mut first = None;
    for _ in 0..10000 {
        if run.arrived {
            break;
        }
        run.step(Motion::Route);
        if run.cursor_d >= 1000. && first.is_none() {
            first = Some(run.clock_s);
            assert!(json!(run.solo_metrics()).get("splits").is_none());
        }
    }
    assert!(run.arrived);
    let metrics = json!(run.solo_metrics());
    let splits = metrics["splits"].as_array().unwrap();
    assert_eq!(splits.len(), 3);
    assert_eq!(splits[0], json!({"m":1000, "at":first.unwrap()}));
    assert_eq!(splits[1]["m"], 2000);
    assert_eq!(splits[2], json!({"m":2350, "at":run.clock_s}));
}

#[test]
fn solo_splits_do_not_guess_a_passage_after_a_detour_or_route_change() {
    for rerouted in [false, true] {
        let route = line(2250., 0.);
        let mut run = Sortie::new(rt(&full_sac()), Some(route), setup(Gestion::Auto, None));
        run.start(true, [0., 0., 1500.]);
        run.step(Motion::Route);
        if rerouted {
            run.follow_route(Some(line(2320., 0.)));
        } else {
            run.cursor_d = 1100.;
        }
        autoplay(&mut run, 50., 60., false, 10000);
        assert!(run.arrived);
        assert!(serde_json::json!(run.solo_metrics())
            .get("splits")
            .is_none());
    }
}

#[test]
fn solo_cramp_is_a_surprise_and_ask_pauses_before_the_fallback() {
    use serde_json::json;
    let mut cfg = setup(Gestion::Auto, Some(30.));
    cfg.weather = scenario(ScenarioId::Chaud);
    let mut run = Sortie::new(rt(&full_sac()), Some(line(22000., 0.)), cfg);
    run.rt.control.set_intensity(75);
    run.start(true, [0., 0., 1500.]);
    for _ in 0..4495 {
        run.step(Motion::Route);
    }
    assert!(run.cursor_d > 3000.);
    run.enable_solo(
        json!({"mode":"realiste", "cramp":"rest"})
            .try_into()
            .unwrap(),
        844,
        [42.6, 0.6],
    )
    .unwrap();
    run.pause();
    let mut future = GhostRun::from_pause(&run, 2).unwrap();
    future.run(5);
    assert!(future.sortie.solo_limit().is_none());
    assert!(future
        .sortie
        .solo_forecast()
        .unwrap()
        .get("raceEvents")
        .is_none());
    run.setup.gestion = Gestion::Ask;
    run.resume(false);
    run.step(Motion::Route);
    assert_eq!(run.phase, Phase::Paused);
    let state = run.solo_snapshot(false).unwrap();
    assert_eq!(state["prompt"], true);
    assert_eq!(state["raceEvents"][0]["kind"], "cramp");
    assert_eq!(state["raceEvents"][0]["cramp"]["deadline"], 4616);
    assert_eq!(state["paceCapEpisode"], 1);
    assert_eq!(state["paceCap"], 40);
    let mut after = GhostRun::from_pause(&run, 2).unwrap();
    after.run(125);
    assert_eq!(after.sortie.incident_stop(), Some(40));
    assert_eq!(after.sortie.solo_snapshot(false).unwrap()["stopEpisode"], 1);
    assert_eq!(run.incident_stop(), None);
    let answer = json!({"kind":"cramp","episode":1,"choice":"walk"});
    run.solo_decide(answer.clone()).unwrap();
    assert!(run.solo_decide(answer).is_err());
    run.rt.control.set_intensity(10);
    assert!(run.apply_solo_limit(false).is_none());
    assert_eq!(run.rt.control.intensity, Some(10));
    run.rt.control.set_intensity(75);
    run.resume(false);
    for _ in 0..90 {
        if run.pending.is_some() {
            run.resume(true);
        }
        run.step(Motion::Route);
        assert!(run.samples.last().unwrap().speed_mps <= 2.01);
    }
    assert_eq!(run.clock_s, 4586, "{:?}", run.pending);
    assert!(run.solo_limit().is_none(), "{:?}", run.solo_limit());
    assert_eq!(run.rt.control.intensity, Some(75));
    let state = run.solo_snapshot(true).unwrap();
    assert_eq!(state["impact"]["episodes"]["1"]["cappedS"], 90);
    assert_eq!(state["raceEvents"][0]["end"]["at"], 4586);
}

#[test]
fn forecast_keeps_stock_and_terrain_alerts_without_timing_incidents() {
    for alert in [
        AlertKind::Storm { in_min: 5 },
        AlertKind::ColdNoLayer,
        AlertKind::Dehydrated,
    ] {
        assert!(EventKind::Alert(alert).reveals_incident());
    }
    assert!(EventKind::Layer {
        index: 0,
        name: "Veste".into(),
        worn: true,
        auto: true
    }
    .reveals_incident());
    for alert in [
        AlertKind::FlasksEmpty,
        AlertKind::SacEmpty,
        AlertKind::OffDem,
    ] {
        assert!(!EventKind::Alert(alert).reveals_incident());
    }
}

#[test]
fn persistent_unreplaced_water_loss_closes_run_after_recovery_and_keeps_reason() {
    let mut s = Sortie::new(
        rt(&sac(vec![], vec![], vec![])),
        Some(line(50_000., 0.)),
        setup(Gestion::Auto, None),
    );
    s.rt.control.set_intensity(55);
    s.rt.hydration.as_mut().unwrap().lost_l = 7.;
    s.start(true, [0., 0., 1500.]);
    for _ in 0..5000 {
        if s.phase == Phase::Paused {
            s.resume(true);
        }
        let recovering = s.rt.resilience.recovery_s > 0.;
        let before = s.cursor_d;
        let out = s.step(Motion::Route);
        if recovering {
            assert_eq!(s.cursor_d, before);
        }
        if out.stopped && s.partial {
            break;
        }
    }
    assert!(s.partial && !s.arrived && !s.auto);
    assert_eq!(s.phase, Phase::Ended);
    let elapsed = s.clock_s;
    s.resume(true);
    assert!(s.step(Motion::Route).frame.is_none());
    assert_eq!(s.clock_s, elapsed);
    let report = build(
        &s,
        &BilanContext {
            name: None,
            source: "itineraire",
            estimated_s: None,
            weather: None,
            interrupted: false,
        },
    )
    .unwrap();
    let a = StoredBilan::from_json(&report.to_json())
        .unwrap()
        .analysis
        .unwrap();
    assert_eq!(a.withdrawal.as_deref(), Some("déficit hydrique persistant"));
    assert_eq!(a.forced_rest_s, 300);
    assert!(a.forced_walk_s > 0);
}

#[test]
fn live_thermal_readings_require_weather() {
    let mut settings = setup(Gestion::Auto, None);
    settings.weather = SimWeather::None;
    let mut run = Sortie::new(rt(&Sac::default()), Some(line(500., 0.)), settings);
    run.start(true, [0., 0., 1500.]);
    run.step(Motion::Route);
    let snapshot = super::vitals::Readings::default().snapshot(&run);
    assert!(snapshot["current"]["thermal"].is_null());
    assert!(snapshot["thermalHistory"].is_null());
}

#[test]
fn live_thermal_readings_and_bilan_preserve_exposure_without_extra_layers() {
    let mut settings = setup(Gestion::Auto, None);
    let mut air = ScenarioId::Chaud.scenario().values;
    air.t_c = 34.;
    air.elevation_m = 1500.;
    air.rh_pct = 50.;
    air.wind_kmh = 3.6;
    settings.weather = SimWeather::Fixed {
        values: air,
        source: Source::Scenario(ScenarioId::Chaud),
    };
    let mut run = Sortie::new(rt(&Sac::default()), Some(line(5000., 0.)), settings);
    run.rt.control.set_intensity(65);
    run.start(true, [0., 0., 1500.]);
    run.trace.set_sector_ends(vec![100, 200, 5000]);
    let mut values = super::vitals::Readings::default();
    let mut first = None;
    for i in 0..180 {
        values.record(&run);
        run.step(Motion::Route);
        if i == 119 {
            first = Some(values.snapshot(&run)["current"].clone());
        }
    }
    let snapshot = values.snapshot(&run);
    assert_eq!(snapshot["previous"], first.unwrap());
    let reading = &snapshot["current"]["thermal"];
    assert_eq!(reading["cause"], "ambient");
    assert_eq!(reading["cold"], 0);
    assert!(
        reading["heat"].as_i64().unwrap()
            > snapshot["previous"]["thermal"]["heat"].as_i64().unwrap()
    );
    let recap = &snapshot["thermalHistory"];
    assert_eq!(recap["heatS"], 180);
    assert_eq!(recap["coldS"], 0);
    run.pause();
    run.step(Motion::Route);
    assert_eq!(&values.snapshot(&run)["thermalHistory"], recap);
    run.resume(false);
    assert!(
        (recap["heatPeak"].as_f64().unwrap() * 1000. - reading["heat"].as_f64().unwrap()).abs()
            <= 0.5
    );
    // Both loads survive the switch, but recovery must not count as exposure.
    for (temp, cause) in [(-15., "insulation"), (10.4, "recovery")] {
        air.t_c = temp;
        run.setup.weather = SimWeather::Fixed {
            values: air,
            source: Source::Scenario(ScenarioId::BeauFroid),
        };
        for _ in 0..60 {
            values.record(&run);
            run.step(Motion::Route);
        }
        let snapshot = values.snapshot(&run);
        let current = &snapshot["current"]["thermal"];
        assert_eq!(current["cause"], cause);
        assert!(current["cold"].as_i64().unwrap() > 0);
        assert!(current["heat"].as_i64().unwrap() > 0);
        assert_eq!(snapshot["thermalHistory"]["heatS"], 180);
        assert_eq!(snapshot["thermalHistory"]["coldS"], 60);
    }
    let saved = build(&run, &BilanContext::default()).unwrap().to_json();
    let restored = StoredBilan::from_json(&saved).unwrap();
    let sectors = &values.snapshot(&run)["thermalSectors"];
    assert_eq!(sectors.as_array().unwrap().len(), 2);
    assert_eq!(sectors[0]["m"], 100);
    assert_eq!(sectors[1]["m"], 200);
    assert_eq!(sectors[1]["cold"], 0);
    assert!(sectors[0]["heat"].as_u64() < sectors[1]["heat"].as_u64());
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&saved).unwrap()["analysis"]["thermal_sectors"],
        *sectors
    );
    let html = super::ui::bilan_markup(
        &restored,
        &[],
        super::ui::Export::Ready,
        super::ui::Axis::Time,
    );
    assert!(html.contains("Exposition à la chaleur") && html.contains("0:03:00"));
    assert!(html.contains("Exposition au froid") && html.contains("0:01:00"));
    assert!(html.contains("Pic de fatigue liée à la chaleur"));
    assert!(html.contains("Pic de fatigue liée au froid"));
    let mut legacy: serde_json::Value = serde_json::from_str(&saved).unwrap();
    legacy["physio"]
        .as_object_mut()
        .unwrap()
        .remove("thermal_history");
    let old = StoredBilan::from_json(&legacy.to_string()).unwrap();
    assert!(
        !super::ui::bilan_markup(&old, &[], super::ui::Export::Ready, super::ui::Axis::Time)
            .contains("Pic de fatigue liée au froid")
    );
}

#[test]
fn live_readings_use_a_minute_of_simulation_even_at_high_speed() {
    let mut run = Sortie::new(
        rt(&Sac::default()),
        Some(line(500., 0.)),
        setup(Gestion::Auto, None),
    );
    run.start(true, [0., 0., 1500.]);
    let mut values = super::vitals::Readings::default();
    let first = values.snapshot(&run);
    for _ in 0..60 {
        assert!(values.snapshot(&run)["previous"].is_null());
        values.record(&run);
        run.step(Motion::Route);
    }
    assert_eq!(values.snapshot(&run)["previous"], first["current"]);
    let second = run.clock_s;
    run.pause();
    assert_eq!(values.snapshot(&run)["previous"], first["current"]);
    assert_eq!(second, 60);
}

#[test]
fn solo_station_can_be_planned_in_pause_without_moving_or_serving_early() {
    let kit = sac(vec![], vec![flasks(2)], vec![]);
    let mut run = Sortie::new(rt(&kit), Some(line(200., 0.)), setup(Gestion::Auto, None));
    run.start(true, [0., 0., 1500.]);
    run.step(Motion::Route);
    run.plan_station("rest").unwrap();
    run.pause();
    let at = (run.clock_s, run.cursor_d);
    let initial = run.rt.hydration.as_ref().unwrap().drunk_l;
    run.plan_station("rest").unwrap();
    run.plan_station("cup").unwrap();
    run.step(Motion::Route);
    assert_eq!(run.phase, Phase::Paused);
    assert!(run.rt.paused);
    assert_eq!((run.clock_s, run.cursor_d), at);
    assert_eq!(run.rt.hydration.as_ref().unwrap().drunk_l, initial);

    run.resume(false);
    let plan = run.station.as_ref().unwrap();
    assert!(plan.cup && !plan.rest);
    for _ in 0..100 {
        run.step(Motion::Route);
        if run.station.is_none() {
            break;
        }
    }
    assert!(run.cursor_d >= 100. && run.station.is_none());
    assert_eq!(run.rt.hydration.as_ref().unwrap().drunk_l, initial + 0.2);
    run.pause();
    assert!(run.plan_station("cup").is_err());
}

#[test]
fn solo_station_rejects_pauses_without_autoplay_or_with_a_pending_alert() {
    let kit = sac(vec![], vec![flasks(2)], vec![]);
    let mut run = Sortie::new(rt(&kit), Some(line(200., 0.)), setup(Gestion::Auto, None));
    run.start(false, [0., 0., 1500.]);
    run.pause();
    assert!(run.plan_station("cup").is_err());
    run.set_auto(true, 1.);
    run.pending = Some(Alert {
        t_s: run.clock_s,
        d_m: run.cursor_d,
        kind: AlertKind::AskDrink,
    });
    assert!(run.plan_station("cup").is_err());
    assert!(run.station.is_none());
}

#[test]
fn solo_station_is_optional_and_applies_choices_once() {
    let kit = sac(vec![], vec![flasks(2)], vec![]);
    let mut run = Sortie::new(rt(&kit), Some(line(200., 0.)), setup(Gestion::Auto, None));
    run.start(true, [0., 0., 1500.]);
    assert!(run.station.is_none());
    assert_eq!(run.station_site(), Some((100., false)));
    assert!(run.plan_station("banana").is_err());
    run.plan_station("cup").unwrap();
    run.plan_station("rest").unwrap();
    run.plan_station("refill").unwrap();
    run.plan_station("refill").unwrap();
    assert!(!run.station.as_ref().unwrap().refill);
    let initial = run.rt.hydration.as_ref().unwrap().drunk_l;
    for _ in 0..100 {
        run.step(Motion::Route);
        if run.station.is_none() {
            break;
        }
    }
    assert!(run.cursor_d >= 100. && run.station.is_none());
    let h = run.rt.hydration.as_ref().unwrap();
    assert_eq!(h.drunk_l, initial + 0.2);
    assert_eq!(h.refill_left_s, 130.);
    assert!(run.plan_station("cup").is_err());
    let at = run.cursor_d;
    run.step(Motion::Route);
    assert_eq!(at, run.cursor_d);
    assert_eq!(run.rt.hydration.as_ref().unwrap().drunk_l, initial + 0.2);
    let mut featured = line(10702., 0.);
    featured.name = Some("Boucle de l’Aneto".into());
    run.route = Some(featured);
    assert_eq!(run.station_site(), Some((3500., true)));
    run.route.as_mut().unwrap().circuit = true;
    assert_eq!(run.station_site(), None);
}
