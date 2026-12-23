//! Landscape style, imagery credits and viewer diagnostics.

use crate::graphics::style;
use std::cell::{Cell, RefCell};

use pyren3d_terrain::{Habillage, ATTRIBUTION_IGN_FR, ATTRIBUTION_PNOA};
use wasm_bindgen::prelude::*;
use web_sys::{Document, Element};

thread_local! {
    static INFO_JSON: RefCell<String> = RefCell::new(String::from("{}"));
    static CREDIT: Cell<Option<bool>> = const { Cell::new(None) };
    static FR_CREDIT: Cell<Option<bool>> = const { Cell::new(None) };
    static HALO: Cell<Option<bool>> = const { Cell::new(None) };
}

pub fn current() -> Habillage {
    crate::relief::landscape().habillage()
}

pub fn illustrated() -> bool {
    current() == Habillage::Cretes
}

pub fn publish_info(json: String) {
    INFO_JSON.with(|slot| *slot.borrow_mut() = json);
}

pub fn wire(document: &Document) {
    if let Some(body) = document.body() {
        let _ = body.set_attribute("data-habillage", current().mode());
    }
    let Some(window) = web_sys::window() else {
        return;
    };
    let set = Closure::<dyn FnMut(JsValue) -> bool>::new(|mode: JsValue| {
        mode.as_string().as_deref().and_then(style) == Some(current())
    });
    let _ = js_sys::Reflect::set(&window, &"pyren3dSetHabillage".into(), set.as_ref());
    set.forget();
    let get = Closure::<dyn FnMut() -> String>::new(|| current().stored_value());
    let _ = js_sys::Reflect::set(&window, &"pyren3dHabillage".into(), get.as_ref());
    get.forget();
    let info = Closure::<dyn FnMut() -> String>::new(|| INFO_JSON.with(|j| j.borrow().clone()));
    let _ = js_sys::Reflect::set(&window, &"pyren3dOrthoInfo".into(), info.as_ref());
    info.forget();
}

/// Shows the PNOA credit while a photo contributes to the image.
pub fn sync_credit(visible: bool) {
    if CREDIT.with(Cell::get) == Some(visible) {
        return;
    }
    let Some(el) = web_sys::window()
        .and_then(|w| w.document())
        .and_then(|d| d.get_element_by_id("credit-pnoa"))
    else {
        return;
    };
    CREDIT.with(|c| c.set(Some(visible)));
    if el.text_content().as_deref() != Some(ATTRIBUTION_PNOA) {
        el.set_text_content(Some(ATTRIBUTION_PNOA));
    }
    set_hidden(&el, !visible);
}

/// Shows the IGN France credit while a French photo contributes (US-17b).
pub fn sync_french_credit(visible: bool) {
    if FR_CREDIT.with(Cell::get) == Some(visible) {
        return;
    }
    let Some(el) = web_sys::window()
        .and_then(|w| w.document())
        .and_then(|d| d.get_element_by_id("credit-ign-fr"))
    else {
        return;
    };
    FR_CREDIT.with(|c| c.set(Some(visible)));
    if el.text_content().as_deref() != Some(ATTRIBUTION_IGN_FR) {
        el.set_text_content(Some(ATTRIBUTION_IGN_FR));
    }
    set_hidden(&el, !visible);
}

/// Labels over photos take the 4 px halo (`#labels.is-ortho`); over the
/// relief they keep the 3 px one. Leaders get a thin dark edge too.
pub fn sync_halo(on: bool) {
    if HALO.with(Cell::get) == Some(on) {
        return;
    }
    let Some(document) = web_sys::window().and_then(|w| w.document()) else {
        return;
    };
    HALO.with(|c| c.set(Some(on)));
    for id in ["labels", "leaders"] {
        if let Some(el) = document.get_element_by_id(id) {
            let _ = el.class_list().toggle_with_force("is-ortho", on);
        }
    }
}

fn set_hidden(el: &Element, hidden: bool) {
    if hidden {
        let _ = el.set_attribute("hidden", "");
    } else {
        let _ = el.remove_attribute("hidden");
    }
}
