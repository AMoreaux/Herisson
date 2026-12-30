use super::*;
use crate::{physio::model::Surface, sortie::sim::ManualInput, AreaFlags};

const FOOT: [f64; 3] = [0., 0., 1800.];

fn rock() -> [AreaFlags; 2] {
    [AreaFlags {
        bare_rock: true,
        ..Default::default()
    }; 2]
}

#[test]
fn dry_rock_requires_personal_kit_and_free_hands_at_both_contacts() {
    let (mut j, mut run, mut pack) = start(FOOT, "corde-escalade-40");
    j.prepare_with_pack(&mut run, &pack, 1);
    j.school_kit = true;
    assert!(j.rock_step(&run, &Pack::default(), rock(), 51.).is_err());
    assert!(j.rock_step(&run, &pack, rock(), 51.).is_ok());
    for i in [0, 1] {
        let mut contacts = rock();
        contacts[i].scree = true;
        assert!(j.rock_step(&run, &pack, contacts, 51.).is_err());
        contacts[i] = AreaFlags::default();
        assert!(j.rock_step(&run, &pack, contacts, 51.).is_err());
        contacts[i] = AreaFlags {
            glacier: true,
            ..rock()[i]
        };
        assert!(j.rock_step(&run, &pack, contacts, -51.).is_err());
    }
    j.environment.storm = true;
    assert!(j.rock_step(&run, &pack, rock(), 51.).is_err());
    j.environment.storm = false;
    j.environment.rain = true;
    assert!(j.rock_step(&run, &pack, rock(), 51.).is_err());
    j.environment.rain = false;
    pack.apply(
        &mut run,
        &mut 50000,
        Some("refuge:way/220270171"),
        false,
        &json!({"op":"buy", "id":"kiprun-trail-carbone-120", "slot":"hand"}),
    )
    .unwrap();
    assert_eq!(
        j.rock_step(&run, &pack, rock(), 51.).unwrap_err(),
        "Libère tes deux mains"
    );
}

#[test]
fn authored_routes_keep_their_own_access_rules() {
    for route in ROUTES {
        let (j, run, pack) = start(route.anchors[0], "corde-escalade-60");
        assert!(j.rock_step(&run, &pack, rock(), 51.).is_err());
    }
}

#[test]
fn rock_uses_rope_experience_and_arm_work_without_creating_a_route() {
    let (mut j, mut run, mut pack) = start(FOOT, "corde-escalade-40");
    j.prepare_with_pack(&mut run, &pack, 1);
    let initial = run.rt.visible_fatigue().arms;
    let up = j.rock_step(&run, &pack, rock(), 51.).unwrap();
    let down = j.rock_step(&run, &pack, rock(), -51.).unwrap();
    assert!(up.uphill && !down.uphill);
    assert!(up.horizontal_mps > down.horizontal_mps && up.horizontal_mps < 0.06);
    assert!(j.rock_step(&run, &pack, rock(), 60.).is_ok());
    assert!(j.rock_step(&run, &pack, rock(), 61.).is_err());
    j.practice.0[2] = 1600.;
    assert!(j.rock_step(&run, &pack, rock(), -64.).is_ok());
    assert!(j.rock_step(&run, &pack, rock(), 65.).is_err());
    let mut pos = FOOT;
    for _ in 0..60 {
        let step = j.rock_step(&run, &pack, rock(), 51.).unwrap();
        pos[1] += step.horizontal_mps;
        pos[2] += step.horizontal_mps * 51_f64.to_radians().tan();
        let input = ManualInput {
            pos,
            moved_m: step.horizontal_mps,
            slope: 0.,
            difficulty: None,
            surface: Surface::Rock,
            boost: true,
        };
        let out = j.step_off_route(&mut run, input, true, step);
        assert!(out.frame.is_some());
        pack.tick(&mut run);
    }
    assert!(run.rt.visible_fatigue().arms > initial);
    assert!(!j.on_climb());
    assert!((run.rt.session.ascent_m - (pos[2] - FOOT[2])).abs() < 1e-6);
}

#[test]
fn the_same_ridge_can_be_snowbound_in_june_and_dry_in_august() {
    let at = [-6867.63, 4680.80, 3029.32];
    let (mut j, _, pack) = start(at, "corde-escalade-40");
    for day in [21, 28] {
        let date = crate::days_from_civil(2026, 12, day) as f64 * 86400. + 4800.;
        let now = aventure::climate::game_time(date);
        let mut run = aventure::start(at, now, aventure::climate::simulation(now));
        j.prepare_with_pack(&mut run, &pack, 1);
        let step = j.rock_step(&run, &pack, rock(), -51.);
        if day == 21 {
            assert!(step.unwrap_err().contains("enneigé"));
        } else {
            assert!(!step.unwrap().uphill);
        }
    }
}
