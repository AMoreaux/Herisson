use super::*;

fn config(bib: u8) -> Config {
    Config {
        mode: Mode::Realiste,
        seed: 912345,
        bib,
    }
}

fn point(at: u32) -> Point {
    Point { at, m: at * 2 }
}

#[test]
fn continuous_conditions_create_one_episode_even_across_repeated_ticks() {
    let mut engine = Engine::new(config(1));
    for at in [1, 2, 2, 3, 4, 5, 6, 7] {
        engine.observe(
            point(at),
            Kind::Precipitation,
            (2..5).contains(&at) || at == 7,
            0,
        );
    }
    let log = engine.journal();
    assert_eq!(log.len(), 2);
    assert_eq!(log[0].start, point(2));
    assert_eq!(log[0].end, Some(point(5)));
    assert_eq!(log[1].start, point(7));
    assert_ne!(log[0].id, log[1].id);
    assert_eq!(log[1].end, None);
}

#[test]
fn cooldown_is_local_to_a_kind_and_finishing_closes_only_open_episodes() {
    let mut engine = Engine::new(config(1));
    engine.observe(point(1), Kind::Blister, true, 10);
    engine.observe(point(2), Kind::Blister, false, 10);
    engine.observe(point(11), Kind::Blister, true, 10);
    engine.observe(point(11), Kind::Digestion, true, 0);
    engine.observe(point(12), Kind::Blister, true, 10);
    engine.finish(point(13));
    engine.finish(point(14));
    let log = engine.journal();
    assert_eq!(log.len(), 3);
    assert_eq!(log[0].end, Some(point(2)));
    assert_eq!(log[1].kind, Kind::Digestion);
    assert_eq!(log[2].start, point(12));
    assert_eq!(log[1].end, Some(point(13)));
    assert_eq!(log[2].end, Some(point(13)));
}

#[test]
fn draws_are_keyed_by_race_kind_second_and_scope_not_polling_order() {
    let a = config(1);
    let b = config(2);
    assert_eq!(a.draw(Kind::Storm, 12), b.draw(Kind::Storm, 12));
    let fall = a.draw(Kind::Fall, 12);
    assert_eq!(fall, 0.311132693623836);
    assert_ne!(fall, b.draw(Kind::Fall, 12));
    assert_ne!(fall, a.draw(Kind::Fall, 13));
    assert_ne!(fall, a.draw(Kind::Blister, 12));
    assert_ne!(fall, Config { seed: 123, ..a }.draw(Kind::Fall, 12));
    assert_eq!(fall, config(1).draw(Kind::Fall, 12));
    assert!((0.0..1.0).contains(&fall));
}

#[test]
fn the_mode_selects_the_risk_threshold_without_rerolling() {
    let normal = Engine::new(config(1));
    let adventure = Engine::new(Config {
        mode: Mode::Aventure,
        ..config(1)
    });
    // The pinned draw is between these synthetic thresholds.
    assert!(!normal.check_risk(Kind::Fall, 12, 0.3, 0.4));
    assert!(adventure.check_risk(Kind::Fall, 12, 0.3, 0.4));
    assert!(!adventure.check_risk(Kind::Fall, 12, 1.0, 0.0));
    assert!(normal.check_risk(Kind::Fall, 12, 1.0, 0.0));
}
