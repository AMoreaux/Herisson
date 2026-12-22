use super::*;
use pyren3d_terrain::{
    aventure::start,
    sortie::sim::{SimWeather, Sortie},
    trail_mode::glb::parse_glb,
};

const OUTFIT: [u8; 7] = [1, 3, 2, 2, 0, 1, 0];
const HUT: &str = "way/220270171";

fn model() -> Wardrobe {
    let glb = parse_glb(include_bytes!("../../../assets/runner.glb")).unwrap();
    let rig = Rig::from_glb(&glb).unwrap();
    Wardrobe::new(&rig, &glb.meshes[0]).unwrap()
}

fn run() -> Sortie {
    start([0., 0., 1800.], 1_798_675_200., SimWeather::None)
}

fn change(pack: &mut Pack, run: &mut Sortie, op: &str, id: &str, slot: &str) {
    // Use the simulator's own JSON object directly.
    let mut cmd = pack.view(run, None, false);
    cmd["op"] = op.into();
    cmd["id"] = id.into();
    if !slot.is_empty() {
        cmd["slot"] = slot.into();
    }
    let mut drops = 50_000;
    pack.apply(run, &mut drops, Some(HUT), false, &cmd).unwrap();
    for _ in 0..pack.busy_s() {
        pack.tick(run);
    }
}

fn redraw(model: &mut Wardrobe, look: Outfit) -> GlbMesh {
    let mut pose = [Mat4::IDENTITY.to_cols_array(); JOINTS];
    let mesh = model.update(look, &mut pose, |_, _| 0.).unwrap();
    let n = mesh.positions.len();
    assert_eq!(
        [
            mesh.normals.len(),
            mesh.weights.len(),
            mesh.colors.len(),
            mesh.joints.len()
        ],
        [n; 4]
    );
    assert!(mesh.indices.iter().all(|i| (*i as usize) < n));
    assert!(mesh.joints.iter().all(|j| usize::from(j[0]) < JOINTS));
    assert!(mesh
        .positions
        .iter()
        .chain(&mesh.normals)
        .flatten()
        .all(|v| v.is_finite()));
    assert!(mesh.colors.iter().all(|c| c[3] == 0.));
    assert!(model.update(look, &mut pose, |_, _| 0.).is_none());
    mesh
}

#[test]
fn starting_look_uses_chosen_skin_underwear_and_hair_without_course_cap_or_shoes() {
    let rt = run().rt;
    let pack = Pack::default();
    let mut model = model();
    let look = Outfit::adventure(&rt, false, OUTFIT, &pack);
    assert!(!look.pack && look.female && look.top.is_none());
    let uncapped = redraw(&mut model, look);
    let skin = rgb(0xa46240);
    assert!(uncapped.colors.contains(&skin));
    assert!(uncapped.colors.contains(&rgb(0xe05c32)));
    assert!(uncapped.colors.contains(&rgb(0xa5572d)));
    for (p, c) in uncapped.positions.iter().zip(&uncapped.colors) {
        if p[1] < 0.1 {
            assert_eq!(*c, skin);
        }
    }
    let mut style = OUTFIT;
    style[6] = 1;
    let capped = redraw(&mut model, Outfit::adventure(&rt, false, style, &pack));
    // The haircut's top volume is hidden underneath the cap. Count only
    // faces from the original runner asset, excluding the new hair geometry.
    let original_faces = |mesh: &GlbMesh| {
        mesh.indices
            .chunks_exact(3)
            .filter(|t| (t[0] as usize) < model.original.positions.len())
            .count()
    };
    assert_eq!(original_faces(&capped), model.original.indices.len() / 3);
    assert!(original_faces(&uncapped) < original_faces(&capped));
    let other = redraw(
        &mut model,
        Outfit::adventure(&rt, false, [0, 0, 5, 3, 1, 2, 0], &pack),
    );
    assert_ne!(other.positions, uncapped.positions);
    let mut pose = [Mat4::IDENTITY.to_cols_array(); JOINTS];
    let bare_model = model
        .update(Outfit::default(), &mut pose, |_, _| 0.)
        .unwrap();
    assert_eq!(bare_model.colors, model.original.colors);
    assert_eq!(bare_model.indices, model.original.indices);
}

#[test]
fn the_belt_has_no_shoulder_straps() {
    let mut run = run();
    let mut pack = Pack::default();
    change(&mut pack, &mut run, "buy", "ceinture-trail-2", "worn");
    let look = Outfit::adventure(&run.rt, false, OUTFIT, &pack);
    assert!(!look.gesture_gear().straps);
    assert!(look.snow_gear().bag.is_empty());
}

#[test]
fn bag_and_grips_are_independent_while_breaking_camp() {
    let mut run = run();
    let mut pack = Pack::default();
    let mut model = model();
    change(&mut pack, &mut run, "buy", "sac-rando-20", "worn");
    change(
        &mut pack,
        &mut run,
        "buy",
        "salomon-soft-flask-250-28",
        "hand",
    );
    let look = Outfit::adventure(&run.rt, false, OUTFIT, &pack);
    let mut folding = look;
    folding.free_hands();
    let mesh = redraw(&mut model, folding);
    assert!(mesh.joints.iter().any(|j| j[0] as usize == BAG));
    assert!(mesh.joints.iter().all(|j| (j[0] as usize) < LEFT));
    let mut joints = [Mat4::IDENTITY.to_cols_array(); JOINTS];
    joints[model.back as usize] = Mat4::from_translation(Vec3::Y).to_cols_array();
    assert!(model.update(folding, &mut joints, |_, _| 0.).is_none());
    assert_eq!(joints[BAG], joints[model.back as usize]);
    assert_eq!(look, Outfit::adventure(&run.rt, false, OUTFIT, &pack));
    assert_ne!(look, folding);
}

#[test]
fn flasks_differ_by_size_follow_the_grip_then_move_to_the_pocket() {
    let mut run = run();
    let mut pack = Pack::default();
    let mut model = model();
    let mut sizes = Vec::new();
    for id in ["salomon-soft-flask-250-28", "salomon-soft-flask-500-42"] {
        change(&mut pack, &mut run, "buy", id, "hand");
        let look = Outfit::adventure(&run.rt, false, OUTFIT, &pack);
        assert!(!look.pack);
        let mesh = redraw(&mut model, look);
        let top = mesh
            .joints
            .iter()
            .zip(&mesh.positions)
            .filter(|(j, _)| j[0] as usize == LEFT)
            .map(|(_, p)| p[1])
            .reduce(f32::max)
            .unwrap();
        sizes.push(top);
        change(&mut pack, &mut run, "move", id, "reserve");
    }
    assert!(sizes[0] < sizes[1]);
    let id = "salomon-soft-flask-500-42";
    change(&mut pack, &mut run, "buy", "salomon-adv-skin-5", "worn");
    change(&mut pack, &mut run, "move", id, "pocket");
    let pocket = Outfit::adventure(&run.rt, false, OUTFIT, &pack);
    assert!(pocket.pack);
    assert_eq!(pocket.flasks, 1);
    let worn = redraw(&mut model, pocket);
    assert!(worn.joints.iter().all(|j| usize::from(j[0]) < LEFT));
    change(&mut pack, &mut run, "move", id, "bag");
    let stored = Outfit::adventure(&run.rt, false, OUTFIT, &pack);
    let inside = redraw(&mut model, stored);
    assert!(inside.positions.len() < worn.positions.len());
    change(&mut pack, &mut run, "move", id, "reserve");
    assert_eq!(Outfit::adventure(&run.rt, false, OUTFIT, &pack), stored);
}

#[test]
fn remote_outfit_does_not_expose_the_contents_of_a_bag_or_local_wardrobe() {
    let mut run = run();
    let mut pack = Pack::default();
    let mut model = model();
    let id = "salomon-soft-flask-500-42";
    change(&mut pack, &mut run, "buy", "salomon-adv-skin-5", "worn");
    change(&mut pack, &mut run, "buy", id, "pocket");
    let local = Outfit::adventure(&run.rt, false, OUTFIT, &pack);
    let wire = local.public_look();
    assert!(wire.to_string().contains(id));
    let remote = Outfit::remote_look(&wire).unwrap();
    assert_eq!(local, remote);
    let mut pose = [Mat4::IDENTITY.to_cols_array(); JOINTS];
    let mut slot = Outfit::default();
    assert!(model.for_slot(&mut slot, remote, &mut pose).is_some());
    assert!(model.for_slot(&mut slot, remote, &mut pose).is_none());
    assert_eq!(model.last, Outfit::default());
    change(&mut pack, &mut run, "move", id, "bag");
    let mut hidden = Outfit::adventure(&run.rt, false, OUTFIT, &pack).public_look();
    assert!(!hidden.to_string().contains(id));
    hidden["style"][1] = 255.into();
    assert_eq!(Outfit::remote_look(&hidden), None);
}

#[test]
fn active_layers_and_external_tools_follow_the_equipment_slots() {
    let mut run = run();
    let mut pack = Pack::default();
    let mut model = model();
    let shell = "kiprun-run-900-pluie-h";
    let axe = "petzl-ride-45";
    for (id, slot) in [
        ("sac-alpinisme-35", "worn"),
        ("salomon-speedcross-6", "worn"),
        ("frontale-endurance", "worn"),
        ("jumelles-8", "worn"),
        ("baudrier", "worn"),
        ("petzl-vasak-leverlock-fil", "worn"),
        ("kiprun-trail-carbone-130", "strap"),
        (shell, "worn"),
        (axe, "hand"),
    ] {
        change(&mut pack, &mut run, "buy", id, slot);
    }
    let look = Outfit::adventure(&run.rt, false, OUTFIT, &pack);
    let gear = look.gesture_gear();
    assert!(gear.straps && gear.jacket && gear.occupied);
    let snowy = look.snow_gear();
    assert_eq!(snowy.shirt, shell);
    assert_eq!(snowy.bag, "sac-alpinisme-35");
    assert!(snowy.hood);
    assert_eq!(look.axe, Place::On);
    assert_eq!(look.spikes, Place::On);
    assert!(look.waterproof);
    let held = redraw(&mut model, look);
    assert!(held.joints.iter().any(|j| usize::from(j[0]) == RIGHT));
    change(&mut pack, &mut run, "move", axe, "strap");
    change(&mut pack, &mut run, "move", shell, "bag");
    let packed = Outfit::adventure(&run.rt, false, OUTFIT, &pack);
    let gear = packed.gesture_gear();
    assert!(gear.straps && !gear.jacket && !gear.occupied);
    assert_eq!(packed.top, None);
    assert!(!packed.snow_gear().hood && packed.snow_gear().shirt.is_empty());
    assert_eq!(packed.snow_gear().bag, snowy.bag);
    let attached = redraw(&mut model, packed);
    assert!(attached.joints.iter().all(|j| usize::from(j[0]) < LEFT));
    change(
        &mut pack,
        &mut run,
        "move",
        "kiprun-trail-carbone-130",
        "hand",
    );
    let poles = Outfit::adventure(&run.rt, false, OUTFIT, &pack);
    let mesh = redraw(&mut model, poles);
    assert!(mesh.joints.iter().any(|j| usize::from(j[0]) == LEFT));
    assert!(mesh.joints.iter().any(|j| usize::from(j[0]) == RIGHT));
    let length = poles.pole_length().unwrap();
    assert!(length > 1.2);
    assert_eq!(packed.pole_length(), None);
    let mut joints = [Mat4::from_translation(Vec3::Y).to_cols_array(); JOINTS];
    let tips = [Vec3::new(0.42, 0.12, 0.24), Vec3::new(-0.41, -0.05, -0.32)];
    Wardrobe::aim_poles(&mut joints, tips, length);
    for (i, tip) in tips.into_iter().enumerate() {
        let pole = Mat4::from_cols_array(&joints[LEFT + i]);
        assert!(pole.transform_point3(-Vec3::Y * length).distance(tip) < 0.001);
        assert_eq!(pole.w_axis.truncate(), Vec3::Y);
    }
    joints[BAG] = Mat4::IDENTITY.to_cols_array();
    Wardrobe::fold_poles(&mut joints, 1.);
    for j in [LEFT, RIGHT] {
        let held = Mat4::from_cols_array(&joints[j]);
        assert!(held.w_axis.z < -0.25 && held.y_axis.length() < 0.4);
    }
    assert_eq!(Outfit::adventure(&run.rt, false, OUTFIT, &pack), poles);
}

#[test]
fn worn_shorts_change_the_mesh_and_are_visible_to_other_players() {
    let mut run = run();
    let mut pack = Pack::default();
    let mut model = model();
    let before = redraw(&mut model, Outfit::adventure(&run.rt, false, OUTFIT, &pack));
    change(&mut pack, &mut run, "buy", "short-thermique", "");
    let look = Outfit::adventure(&run.rt, false, OUTFIT, &pack);
    assert_eq!(Outfit::remote_look(&look.public_look()), Some(look));
    let after = redraw(&mut model, look);
    assert_ne!(before.colors, after.colors);
}

#[test]
fn public_lamp_tracks_the_switch_and_requires_a_real_headlamp() {
    let mut run = run();
    let mut pack = Pack::default();
    let id = "frontale-compacte";
    change(&mut pack, &mut run, "buy", id, "worn");
    for mode in [1_u8, 2, 3, 0] {
        let mut cmd = pack.view(&run, None, false);
        cmd["op"] = "light".into();
        cmd["mode"] = mode.into();
        let mut drops = 0;
        pack.apply(&mut run, &mut drops, None, false, &cmd).unwrap();
        let local = Outfit::adventure(&run.rt, false, OUTFIT, &pack);
        assert_eq!(local.headlamp(), mode);
        let mut wire = local.public_look();
        assert_eq!(Outfit::remote_look(&wire).unwrap().headlamp(), mode);
        for invalid in ["", "sac-rando-20"] {
            wire["models"][2] = invalid.into();
            assert_eq!(Outfit::remote_look(&wire).unwrap().headlamp(), 0);
        }
    }
}

#[test]
fn axe_switches_hands_in_both_local_and_shared_looks() {
    let mut run = run();
    let mut pack = Pack::default();
    let axe = "petzl-ride-45";
    change(&mut pack, &mut run, "buy", axe, "hand");
    change(
        &mut pack,
        &mut run,
        "buy",
        "salomon-soft-flask-500-42",
        "hand",
    );
    let cmd = serde_json::json!({"op":"move","id":axe,"slot":"hand","side":"left"});
    pack.apply(&mut run, &mut 0, None, false, &cmd).unwrap();
    let look = Outfit::adventure(&run.rt, false, OUTFIT, &pack);
    let public = look.public_look();
    assert_eq!(public["models"][6], axe);
    assert_eq!(public["models"][7], "salomon-soft-flask-500-42");
    assert_eq!(Outfit::remote_look(&public).unwrap(), look);
}
