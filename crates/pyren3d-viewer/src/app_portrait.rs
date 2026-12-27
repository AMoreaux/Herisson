use super::{wasm_bindgen, WORLD};

// Local preview only. A guest always needs a complete public look and never
// falls back to the local player. No stock or health data cross this boundary.
#[wasm_bindgen(js_name = adventurePortrait)]
pub fn adventure_portrait(
    avatar: &str,
    guest: &str,
    item: &str,
    slot: &str,
    part: &str,
) -> Option<js_sys::Array> {
    use crate::outfit::Outfit;
    use js_sys::{Array, Float32Array, Uint32Array};

    let state = WORLD.with(|world| world.borrow().upgrade())?;
    let mut app = state.try_borrow_mut().ok()?;
    let mobile = app.mobile.is_some();
    let trail = &mut app.trail;
    let rig = trail.rig.as_ref()?;
    let wardrobe = trail.wardrobe.as_mut()?;
    let head = match part {
        "body" => None,
        "head" => Some(false),
        "asleep" => Some(true),
        _ => return None,
    };
    let look = if avatar.is_empty() {
        Outfit::remote_look(&serde_json::from_str(guest).ok()?)?
    } else {
        let a = trail.adventure.as_ref().filter(|a| a.avatar.id == avatar)?;
        let mut look = a.walker_outfit(false);
        if !item.is_empty() {
            look = look.fitting(item, slot)?;
        }
        look.apply_load(&a.physio.run.rt, Some(&a.pack));
        look
    };
    let mesh = wardrobe.preview(rig, look.styled(mobile), head)?;
    Some(Array::of3(
        &Float32Array::from(mesh.positions.as_flattened()),
        &Uint32Array::from(mesh.indices.as_slice()),
        &Uint32Array::from(mesh.colors.as_slice()),
    ))
}
