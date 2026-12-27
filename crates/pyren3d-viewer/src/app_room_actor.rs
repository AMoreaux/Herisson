//! A room owns one dressed mesh per actor, never the active adventure or its
//! trail rig. Borrow the loaded skeleton briefly for each set of contacts.
use super::{wasm_bindgen, WORLD};
use crate::outfit::{Outfit, RoomActor};
use js_sys::{Uint16Array, Uint8Array};

#[wasm_bindgen]
pub struct RefugeActor(RoomActor);

#[wasm_bindgen(js_name = adventureRoomActor)]
pub fn adventure_room_actor(public_look: &str, asleep: bool) -> Option<RefugeActor> {
    let look = Outfit::remote_look(&serde_json::from_str(public_look).ok()?)?;
    let state = WORLD.with(|world| world.borrow().upgrade())?;
    let mut app = state.try_borrow_mut().ok()?;
    let look = look.styled(app.mobile.is_some());
    app.trail
        .wardrobe
        .as_mut()?
        .room_actor(look, asleep)
        .map(RefugeActor)
}

#[wasm_bindgen]
impl RefugeActor {
    pub fn indices(&self) -> Uint16Array {
        Uint16Array::from(self.0.indices.as_slice())
    }

    pub fn frame(&mut self, points: &[f32]) -> Option<Uint8Array> {
        let state = WORLD.with(|world| world.borrow().upgrade())?;
        let mut app = state.try_borrow_mut().ok()?;
        let trail = &mut app.trail;
        self.0
            .frame(trail.rig.as_ref()?, trail.wardrobe.as_mut()?, points)
            .map(Uint8Array::from)
    }
}
