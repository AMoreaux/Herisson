use super::*;
use crate::aventure::{
    climbing::{Block, Pitch, Progress},
    Journey,
};

fn equipped() -> Player {
    let mut p = Player::new();
    for id in [
        "sac-expedition-50",
        "casque-escalade",
        "baudrier-club",
        "longe-ferrata",
        "assureur-descendeur",
        "mousquetons-vis",
        "degaines-6",
        "chaussons-escalade",
        "corde-escalade-40",
    ] {
        p.buy(id);
    }
    p
}

fn rock() -> Pitch {
    Pitch {
        start: [0., 0., 1800.],
        end: [0., 0., 1830.],
        technique: Technique::EquippedRock,
        school: false,
        required_rope_m: 40,
        difficulty: 0.5,
    }
}

fn tick(p: &mut Player, j: &mut Journey, pitch: &Pitch) -> std::result::Result<Progress, Block> {
    pitch.advance(&mut p.run, &mut p.pack, j, true)
}

#[test]
fn vertical_work_survives_resume_and_stops_at_the_anchor() {
    let mut p = equipped();
    let mut j = Journey::new_adventure();
    let pitch = rock();
    let first = tick(&mut p, &mut j, &pitch).unwrap();
    let mut travelled = first.travelled_3d_m;
    for _ in 1..180 {
        travelled += tick(&mut p, &mut j, &pitch).unwrap().travelled_3d_m;
    }
    let rt = &p.run.rt;
    assert_eq!(rt.session.moving_s, 180.);
    assert_eq!(rt.session.distance_m, 0.);
    assert!(p.run.last_readout.unwrap().hr > 90.);
    assert!(rt.fatigue.arms > rt.fatigue.legs && rt.fatigue.legs > 0.);
    assert!(rt.arms.deep > 0. && rt.arms.damage > 0.);
    let loads = rt.visible_fatigue();
    println!("180 s rock: {travelled:.3} m {loads:?}");
    p.resume();
    assert!((p.run.rt.visible_fatigue().arms - loads.arms).abs() < 1e-10);
    loop {
        let q = tick(&mut p, &mut j, &pitch).unwrap();
        assert!(q.travelled_3d_m < first.travelled_3d_m);
        travelled += q.travelled_3d_m;
        assert!(p.run.clock_s < 2000);
        if q.remaining_3d_m == 0. {
            assert_eq!(q.position, pitch.end);
            break;
        }
    }
    assert!((travelled - 30.).abs() < 1e-8);
    assert_eq!(j.lifetime_metres(), [0., 30.]);
    let now = p.run.clock_s;
    assert_eq!(tick(&mut p, &mut j, &pitch).unwrap_err(), Block::Finished);
    assert_eq!(p.run.clock_s, now);
    let tired = p.run.rt.fatigue.arms;
    let deep = p.run.rt.arms.deep;
    for _ in 0..180 {
        j.step(
            &mut p.run,
            ManualInput {
                pos: pitch.end,
                moved_m: 0.,
                slope: 0.,
                surface: Surface::Normal,
                difficulty: None,
                boost: false,
            },
        );
        p.pack.tick(&mut p.run);
    }
    assert!(p.run.rt.fatigue.arms < tired);
    assert!(p.run.rt.arms.deep < deep && p.run.rt.arms.deep > deep * 0.95);
}

#[test]
fn refusal_does_not_spend_time_or_move() {
    let mut p = Player::new();
    let mut j = Journey::new_adventure();
    for (pitch, reason) in [
        (rock(), Block::Equipment),
        (
            Pitch {
                technique: Technique::Rappel,
                ..rock()
            },
            Block::InvalidPitch,
        ),
        (
            Pitch {
                difficulty: f64::NAN,
                ..rock()
            },
            Block::InvalidPitch,
        ),
        (
            Pitch {
                required_rope_m: 0,
                ..rock()
            },
            Block::InvalidPitch,
        ),
        (
            Pitch {
                start: [1., 0., 1800.],
                ..rock()
            },
            Block::OffPitch,
        ),
    ] {
        assert_eq!(tick(&mut p, &mut j, &pitch).unwrap_err(), reason);
    }
    assert_eq!(p.run.clock_s, 0);
    let mut p = equipped();
    p.run.rt.paused = true;
    assert_eq!(
        tick(&mut p, &mut j, &rock()).unwrap_err(),
        Block::Unavailable
    );
    assert_eq!(p.run.clock_s, 0);
}

#[test]
fn pace_and_grip_depend_on_technique_load_and_difficulty() {
    let simulate = |pitch: Pitch, extra: bool| {
        let mut p = equipped();
        if extra {
            p.buy("corde-escalade-60");
        }
        let mut j = Journey::new_adventure();
        for _ in 0..90 {
            tick(&mut p, &mut j, &pitch).unwrap();
        }
        (
            p.run.samples.last().unwrap().h - 1800.,
            p.run.rt.fatigue.arms,
        )
    };
    let (up, arms) = simulate(rock(), false);
    let (via, grip) = simulate(
        Pitch {
            technique: Technique::ViaFerrata,
            ..rock()
        },
        false,
    );
    let (down, braking) = simulate(
        Pitch {
            technique: Technique::Rappel,
            end: [0., 0., 1770.],
            ..rock()
        },
        false,
    );
    assert!(via > up && grip < arms);
    assert!(-down > up && braking < arms);
    assert!(simulate(rock(), true).0 < up);
    assert!(
        simulate(
            Pitch {
                difficulty: 1.,
                ..rock()
            },
            false
        )
        .0 < up
    );
}

#[test]
fn ice_uses_the_active_kit_and_counts_only_horizontal_map_metres() {
    let mut p = Player::new();
    for id in [
        "sac-alpinisme-35",
        "casque-escalade",
        "baudrier",
        "petzl-summit-evo-52",
        "simond-makalu-12-auto",
    ] {
        p.buy(id);
    }
    let mut j = Journey::new_adventure();
    let pitch = Pitch {
        technique: Technique::SteepIce,
        end: [3., 4., 1812.],
        required_rope_m: 0,
        ..rock()
    };
    let mut total = 0.;
    for _ in 0..1000 {
        let q = tick(&mut p, &mut j, &pitch).unwrap();
        total += q.travelled_3d_m;
        if q.remaining_3d_m == 0. {
            break;
        }
    }
    assert!(j.valid(&p.run));
    assert!((total - 13.).abs() < 1e-8);
    assert!((p.run.rt.session.distance_m - 5.).abs() < 1e-8);
    assert_eq!(p.run.rt.session.ascent_m, 12.);
}

#[test]
fn technical_walking_keeps_its_own_recruitment() {
    let mut walk = equipped();
    let mut climb = equipped();
    let mut j = Journey::new_adventure();
    let mut w = Journey::new_adventure();
    for second in 1..=180 {
        tick(&mut climb, &mut j, &rock()).unwrap();
        w.step_with_tracking(
            &mut walk.run,
            ManualInput {
                pos: [second as f64, 0., 1800.],
                moved_m: 1.,
                slope: 0.,
                surface: Surface::Rock,
                difficulty: Some(crate::Difficulty::T6),
                boost: false,
            },
            true,
            false,
        );
        walk.pack.tick(&mut walk.run);
    }
    let a = walk.run.rt.visible_fatigue();
    let b = climb.run.rt.visible_fatigue();
    println!(
        "180 s T6 / rock: arms {:.4}/{:.4}, legs {:.4}/{:.4}",
        a.arms, b.arms, a.legs, b.legs
    );
    assert!(b.arms > a.arms * 3.);
    assert!(b.legs > a.legs);
}

#[test]
fn reverse_from_saved_position_and_reject_stale_or_unsafe_choices() {
    use crate::aventure::climbing::{Choice::*, Outcome};
    let mut p = equipped();
    let mut j = Journey::new_adventure();
    let pitch = rock();
    let start = pitch.decision(&p.run, &p.pack, &j).unwrap();
    assert_eq!(start.choices, [Climb, Rest, Leave]);
    let choose = |p: &mut Player, j: &mut Journey, at, choice| {
        pitch.choose(&mut p.run, &mut p.pack, j, true, at, choice)
    };
    assert!(matches!(
        choose(&mut p, &mut j, start.clock, Leave),
        Ok(Outcome::Left)
    ));
    assert_eq!(p.run.clock_s, start.clock);
    for now in 0..60 {
        choose(&mut p, &mut j, now, Climb).unwrap();
    }
    let here = p.run.samples.last().unwrap().h;
    p.resume();
    assert_eq!(
        pitch.decision(&p.run, &p.pack, &j).unwrap().choices,
        [Climb, Downclimb]
    );
    assert_eq!(
        choose(&mut p, &mut j, start.clock, Climb).unwrap_err(),
        Block::Unavailable
    );
    for choice in [Rest, Leave] {
        assert_eq!(
            choose(&mut p, &mut j, 60, choice).unwrap_err(),
            Block::OffPitch
        );
    }
    assert_eq!(p.run.clock_s, 60);
    choose(&mut p, &mut j, 60, Downclimb).unwrap();
    let lower = p.run.samples.last().unwrap().h;
    assert!(lower < here && lower > 1800.);
    for now in 61..300 {
        if let Outcome::Moved { remaining_m: 0. } = choose(&mut p, &mut j, now, Downclimb).unwrap()
        {
            break;
        }
    }
    assert_eq!(p.run.samples.last().unwrap().h, 1800.);
    assert_eq!(
        pitch.decision(&p.run, &p.pack, &j).unwrap().choices,
        start.choices
    );
}

#[test]
fn rehearsal_recovers_at_the_anchor_and_keeps_real_state_untouched() {
    use crate::aventure::climbing::{Choice::*, Trial};
    let p = equipped();
    let j = Journey::new_adventure();
    let snapshot =
        || serde_json::to_value((&p.pack, &j, save(&p.run, &Accumulator::default()))).unwrap();
    let before = snapshot();
    let mut trial = Trial::new(&p.run, &p.pack, &j, Technique::EquippedRock).unwrap();
    let mut view = trial.view().unwrap();
    let clock = |v: &Value| v["decision"]["clock"].as_u64().unwrap() as u32;
    for _ in 0..15 {
        let at = clock(&view);
        view = trial.play(at, Climb).unwrap();
        assert!(trial.play(at, Climb).is_err());
        if view["decision"]["toUpperM"] == 0. {
            break;
        }
    }
    assert_eq!(
        view["decision"]["choices"],
        json!(["downclimb", "rest", "leave"])
    );
    let after = trial.play(clock(&view), Rest).unwrap();
    assert!(after["arms"].as_f64().unwrap() > view["arms"].as_f64().unwrap());
    assert_eq!(clock(&after), clock(&view) + 60);
    let back = trial.play(clock(&after), Downclimb).unwrap();
    assert!(back["decision"]["toUpperM"].as_f64().unwrap() > 0.);
    assert_eq!(before, snapshot());
}
