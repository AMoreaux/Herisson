//! Vegetation follows the active quality level. Diagnostic overrides are session-only.
use std::cell::{Cell, RefCell};

use pyren3d_terrain::vegetation::{Density, VegetationSettings};
use wasm_bindgen::prelude::*;

thread_local! {
    static SETTINGS: Cell<VegetationSettings> = Cell::new(VegetationSettings::default());
    static INFO_JSON: RefCell<String> = RefCell::new(String::from("{\"enabled\":true}"));
}

pub fn current() -> VegetationSettings {
    SETTINGS.with(Cell::get)
}

pub fn publish_info(json: String) {
    INFO_JSON.with(|slot| *slot.borrow_mut() = json);
}

pub fn follow_level(level: u8) {
    SETTINGS.with(|s| {
        s.set(VegetationSettings {
            enabled: true,
            density: crate::graphics::density(level),
        })
    });
}

pub fn wire() {
    let Some(window) = web_sys::window() else {
        return;
    };
    let set =
        Closure::<dyn FnMut(JsValue, JsValue) -> bool>::new(|on: JsValue, density: JsValue| {
            let mut s = current();
            if let Some(on) = on.as_bool() {
                s.enabled = on;
            } else if !on.is_undefined() && !on.is_null() {
                return false;
            }
            if let Some(text) = density.as_string() {
                match Density::parse(&text) {
                    Some(d) => s.density = d,
                    None => return false,
                }
            }
            SETTINGS.with(|cell| cell.set(s));
            true
        });
    let _ = js_sys::Reflect::set(&window, &"pyren3dSetVegetation".into(), set.as_ref());
    set.forget();
    let info = Closure::<dyn FnMut() -> String>::new(|| INFO_JSON.with(|j| j.borrow().clone()));
    let _ = js_sys::Reflect::set(&window, &"pyren3dVegetationInfo".into(), info.as_ref());
    info.forget();
}
