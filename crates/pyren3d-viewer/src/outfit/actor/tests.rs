use super::*;
use crate::outfit::{portrait::FaceClock, ITEM};
use pyren3d_terrain::{
    aventure::{
        pack::{Pack, StorageAction, StorageGesture},
        start, SPEED,
    },
    sortie::sim::SimWeather,
    trail_mode::glb::parse_glb,
};

fn outfit() -> Outfit {
    let run = start([0., 0., 1800.], 1_798_675_200., SimWeather::None);
    let look = Outfit::adventure(&run.rt, false, [1, 3, 2, 2, 0, 1, 0], &Pack::default());
    Outfit::remote_look(&look.public_look()).unwrap()
}

fn step(speed: f64, dt: f64) -> Step {
    Step {
        model: Mat4::from_scale(Vec3::new(-1., 1., 1.)),
        heading: 0.,
        speed,
        dt,
        reduced: false,
        cue: None,
    }
}

fn model() -> (Rig, Wardrobe) {
    let glb = parse_glb(include_bytes!("../../../assets/runner.glb")).unwrap();
    let rig = Rig::from_glb(&glb).unwrap();
    let wardrobe = Wardrobe::new(&rig, &glb.meshes[0]).unwrap();
    (rig, wardrobe)
}

#[test]
fn the_same_walk_reaches_a_companion_at_game_speed_and_pauses_in_phase() {
    let (rig, _) = model();
    let local = Stride::new(1.25, 30., true);
    let peer = Stride::new(peer_speed(1.25 * SPEED), 30., true);
    assert_eq!(peer.target, local.target);
    assert_eq!(peer.target.climb, 1.);
    assert_eq!(Stride::new(1.5, 0., true).target.run, 1.);
    assert_eq!(Stride::new(1.5, 0., false).target.walk, 1.);
    let mut phases = [0.; 4];
    let mut companion = Companion::default();
    let ground = |_: f32, z: f32| 0.3 * z;
    let mut planar = None;
    for slope in [0., 0.3] {
        let mut p = [0.; 4];
        let mut walker = Companion::default();
        for _ in 0..24 {
            let pose = walker.pose(&rig, &mut p, step(1.25, 0.04), None, |_, z| slope * z);
            assert!(skin(&rig, &pose).iter().flatten().all(|v| v.is_finite()));
        }
        let ankles = rig.ankles(&walker.pose(&rig, &mut p, step(1.25, 0.), None, |_, z| slope * z));
        if let Some(flat) = planar {
            assert_ne!(flat, ankles);
        }
        planar = Some(ankles);
    }
    companion.pose(&rig, &mut phases, step(1.25, 0.04), None, ground);
    let previous = phases;
    companion.pose(&rig, &mut phases, step(1.25, 0.), None, ground);
    assert_eq!(phases, previous);
}

#[test]
fn a_drink_uses_the_same_grip_after_ik_on_a_cache_hit_without_changing_the_local_mesh() {
    let (rig, mut wardrobe) = model();
    let public = outfit();
    let packet = public.public_look();
    let mut slot = Outfit::default();
    let mut companion = Companion::default();
    let mut phases = [0.; 4];
    let mut face = FaceClock::default();
    let mut joints = skin(&rig, &rig.sample(0, 0.));
    let local = Outfit::trail_vest();
    assert!(wardrobe.update(local, &mut joints, |_, _| 0.).is_some());
    let action = StorageAction {
        gesture: StorageGesture::Drink,
        id: "salomon-soft-flask-500-42",
        hand: Some(0),
        source: "hand",
        slot: "hand",
        target: "",
        consuming: true,
        stowing: false,
        total: 0,
        handling: 0,
    };
    let ground = |x: f32, z: f32| 0.2 * z - 0.09 * x;
    let mut previous = None;
    for t in [0.45, 0.54] {
        let actor = Actor::new(public, Some(Handling::from_event((action, t))));
        let mut pose = companion.pose(&rig, &mut phases, step(1.2, 0.06), Some(&actor), ground);
        let planted = rig.ankles(&pose);
        actor.contact(&rig, &mut pose);
        assert_eq!(planted, rig.ankles(&pose));
        let mut joints = skin(&rig, &pose);
        let changed = wardrobe
            .for_slot(&mut slot, actor.look, &mut joints)
            .is_some();
        assert_eq!(changed, previous.is_none());
        companion.gear(actor.look, &mut joints, 0.06);
        let expression = face.advance(0.06, breathing(1.2), phases[1], 1.2);
        actor.finish(&wardrobe, &mut joints, ground, Some(expression));
        let flask = Mat4::from_cols_array(&joints[ITEM]);
        assert!(
            flask
                .transform_point3(Vec3::Y * 0.121)
                .distance(rig.mouth(&pose))
                < 0.003
        );
        if let Some(last) = previous {
            assert!(flask.y_axis.distance(last) > 0.2);
        }
        previous = Some(flask.y_axis);
        assert_eq!(wardrobe.last, local);
        assert_eq!(actor.look.public_look(), packet);
    }
}

#[test]
fn at_rest_both_pole_tips_follow_the_same_cross_slope_as_the_companion() {
    let (rig, mut wardrobe) = model();
    let mut packet = outfit().public_look();
    packet["models"][9] = "black-diamond-distance-carbon-z-120".into();
    let look = Outfit::remote_look(&packet).unwrap();
    let length = look.pole_length().unwrap();
    let actor = Actor::new(look, None);
    let mut companion = Companion::default();
    let ground = |x: f32, z: f32| 0.23 * x + 0.11 * z;
    let pose = companion.pose(&rig, &mut [0.; 4], step(0., 0.05), Some(&actor), ground);
    let mut joints = skin(&rig, &pose);
    let mut slot = Outfit::default();
    wardrobe.for_slot(&mut slot, look, &mut joints);
    companion.gear(look, &mut joints, 0.05);
    for hand in [crate::outfit::LEFT, crate::outfit::RIGHT] {
        let pole = Mat4::from_cols_array(&joints[hand]);
        let tip = pole.transform_point3(Vec3::NEG_Y * length);
        assert!((ground(tip.x, tip.z) - tip.y).abs() < 0.001);
    }
}

#[test]
fn camp_handoff_and_manual_gestures_share_the_walkers_rig_and_respect_reduced_motion() {
    use crate::{
        adventure_habits::{Habits, Kit},
        adventure_motion::cue::{Cue, RemoteCue},
    };
    let (rig, _) = model();
    let kit = Kit::default();
    let mut habits = Habits::default();
    assert!(habits.public_gesture().is_none());
    habits.request(kit, "view", 0.).unwrap();
    let (manual, _) = habits.public_gesture().unwrap();
    let render = |cue, reduced| {
        let mut step = step(0., 0.05);
        step.cue = cue;
        step.reduced = reduced;
        let pose = Companion::default().pose(&rig, &mut [0.; 4], step, None, |_, z| 0.12 * z);
        skin(&rig, &pose)
    };
    let idle = render(None, false);
    for name in ["give", "take", "pitch", "fold", manual] {
        let packet = Cue::packet(name, 0.45, false);
        let remote = RemoteCue::update(None, &packet, kit, 1, 0.).unwrap();
        let cue = remote.sample(0.).unwrap();
        assert_eq!(cue.camp(), matches!(name, "pitch" | "fold"));
        let gesture = render(Some((cue, false)), false);
        assert!(gesture.iter().flatten().all(|v| v.is_finite()));
        assert_ne!(gesture, idle, "{name}");
        assert_eq!(
            render(Some((cue, false)), true),
            render(None, true),
            "{name}"
        );
    }
}
