//! Landscape style, imagery credits and viewer diagnostics.

use crate::graphics::style;
use std::cell::{Cell, RefCell};

use pyren3d_terrain::{Habillage, ATTRIBUTION_IGN_FR, ATTRIBUTION_PNOA, HABILLAGE_STORAGE_KEY};
use wasm_bindgen::prelude::*;
use wasm_bindgen::JsCast;
use web_sys::{Document, Element, HtmlElement, KeyboardEvent};

const MODES: [&str; 2] = ["cretes", "photo"];

thread_local! {
    static CURRENT: Cell<Habillage> = const { Cell::new(pyren3d_terrain::DEFAULT_HABILLAGE) };
    static REQUEST: Cell<Option<Habillage>> = const { Cell::new(None) };
    static INFO_JSON: RefCell<String> = RefCell::new(String::from("{}"));
    static CREDIT: Cell<Option<bool>> = const { Cell::new(None) };
    static FR_CREDIT: Cell<Option<bool>> = const { Cell::new(None) };
    static HALO: Cell<Option<bool>> = const { Cell::new(None) };
}

/// What the browser remembers, raw.
fn read_stored() -> Option<String> {
    web_sys::window()?
        .local_storage()
        .ok()??
        .get_item(HABILLAGE_STORAGE_KEY)
        .ok()?
}

/// A preview link must not overwrite the saved dressing.
pub fn initial() -> Habillage {
    web_sys::window()
        .and_then(|w| w.location().search().ok())
        .and_then(|s| {
            s.trim_start_matches('?').split('&').find_map(|p| match p {
                "style=cretes" => Some(Habillage::Cretes),
                "style=photo" => Some(Habillage::Photo),
                _ => None,
            })
        })
        .or_else(|| read_stored().as_deref().and_then(style))
        .unwrap_or(Habillage::Cretes)
}

pub fn compare() {
    apply(if illustrated() {
        Habillage::Photo
    } else {
        Habillage::Cretes
    });
}

pub fn illustrated() -> bool {
    current() == Habillage::Cretes
}

fn write_stored(h: Habillage) {
    if let Some(storage) = web_sys::window().and_then(|w| w.local_storage().ok().flatten()) {
        let _ = storage.set_item(HABILLAGE_STORAGE_KEY, &h.stored_value());
    }
}

/// The choice asked for since the last frame, if any.
pub fn take_request() -> Option<Habillage> {
    REQUEST.with(Cell::take)
}

pub fn current() -> Habillage {
    CURRENT.with(Cell::get)
}

pub fn publish_info(json: String) {
    INFO_JSON.with(|slot| *slot.borrow_mut() = json);
}

fn apply(h: Habillage) {
    CURRENT.with(|c| c.set(h));
    REQUEST.with(|r| r.set(Some(h)));
    write_stored(h);
    paint(h);
}

/// Hooks the segmented control and the `window` functions.
pub fn wire(document: &Document) {
    let h = initial();
    CURRENT.with(|c| c.set(h));
    paint(h);
    if let Some(group) = document.get_element_by_id("habillage-modes") {
        let click = Closure::<dyn FnMut(web_sys::MouseEvent)>::new(|event: web_sys::MouseEvent| {
            let Some(button) = event
                .target()
                .and_then(|t| t.dyn_into::<Element>().ok())
                .and_then(|el| el.closest("[data-mode]").ok().flatten())
            else {
                return;
            };
            let mode = button.get_attribute("data-mode").unwrap_or_default();
            select_mode(&mode);
            // A mouse click should not keep the keyboard (arrows fly).
            if event.detail() > 0 {
                if let Some(html) = button.dyn_ref::<HtmlElement>() {
                    let _ = html.blur();
                }
            }
        });
        let _ = group.add_event_listener_with_callback("click", click.as_ref().unchecked_ref());
        click.forget();
        let keys = Closure::<dyn FnMut(KeyboardEvent)>::new(|event: KeyboardEvent| {
            let modes = MODES;
            let index = modes
                .iter()
                .position(|m| *m == current().mode())
                .unwrap_or(0);
            let next = match event.key().as_str() {
                "ArrowRight" | "ArrowDown" => (index + 1) % modes.len(),
                "ArrowLeft" | "ArrowUp" => (index + modes.len() - 1) % modes.len(),
                "Home" => 0,
                "End" => modes.len() - 1,
                " " | "Enter" => index,
                _ => return,
            };
            // Keep the arrows from flying the camera.
            event.prevent_default();
            event.stop_propagation();
            select_mode(modes[next]);
            focus_mode(modes[next]);
        });
        let _ = group.add_event_listener_with_callback("keydown", keys.as_ref().unchecked_ref());
        keys.forget();
    }
    let Some(window) = web_sys::window() else {
        return;
    };
    let set = Closure::<dyn FnMut(JsValue) -> bool>::new(|mode: JsValue| {
        let Some(h) = mode.as_string().as_deref().and_then(style) else {
            return false;
        };
        apply(h);
        true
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

fn select_mode(mode: &str) {
    let Some(h) = style(mode) else {
        return;
    };
    if h != current() {
        apply(h);
    }
}

fn focus_mode(mode: &str) {
    if let Some(button) = web_sys::window()
        .and_then(|w| w.document())
        .and_then(|d| {
            d.query_selector(&format!("#habillage-modes [data-mode=\"{mode}\"]"))
                .ok()
                .flatten()
        })
        .and_then(|el| el.dyn_into::<HtmlElement>().ok())
    {
        let _ = button.focus();
    }
}

fn paint(h: Habillage) {
    let Some(document) = web_sys::window().and_then(|w| w.document()) else {
        return;
    };
    if let Some(body) = document.body() {
        let _ = body.set_attribute("data-habillage", h.mode());
    }
    if let Ok(buttons) = document.query_selector_all("#habillage-modes [data-mode]") {
        for i in 0..buttons.length() {
            let Some(el) = buttons.item(i).and_then(|n| n.dyn_into::<Element>().ok()) else {
                continue;
            };
            let on = el.get_attribute("data-mode").as_deref() == Some(h.mode());
            let _ = el.set_attribute("aria-checked", if on { "true" } else { "false" });
            let _ = el.set_attribute("tabindex", if on { "0" } else { "-1" });
        }
    }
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
