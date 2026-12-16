//! Graphics quality controls, WebGL renderer detection and terrain diagnostics.
use crate::graphics::Quality;
use std::cell::{Cell, RefCell};

use pyren3d_terrain::{RELIEF_LEVELS, RELIEF_STORAGE_KEY};
use wasm_bindgen::prelude::*;
use wasm_bindgen::JsCast;
use web_sys::{Document, Element, Event, HtmlInputElement};

pub enum Request {
    Quality(Quality),
    Detail(u8),
}

const QUALITY_KEY: &str = "pyren3d.graphicsQuality";

thread_local! {
    static REQUEST: Cell<Option<Request>> = const { Cell::new(None) };
    static CURRENT: Cell<u8> = const { Cell::new(1) };
    static INFO_JSON: RefCell<String> = RefCell::new(String::from("{}"));
}

pub fn take_request() -> Option<Request> {
    REQUEST.with(Cell::take)
}

pub fn quality() -> Quality {
    let storage = web_sys::window().and_then(|w| w.local_storage().ok().flatten());
    let read = |key| storage.as_ref()?.get_item(key).ok().flatten();
    let value = read(QUALITY_KEY).or_else(|| read(RELIEF_STORAGE_KEY));
    Quality::from_key(value.as_deref().unwrap_or_default())
}

/// The unmasked WebGL renderer string, or an empty one when the browser hides
/// it. A throw-away canvas keeps the main context untouched.
pub fn probe_renderer() -> String {
    let probe = || -> Option<String> {
        let document = web_sys::window()?.document()?;
        let canvas = document
            .create_element("canvas")
            .ok()?
            .dyn_into::<web_sys::HtmlCanvasElement>()
            .ok()?;
        let context = canvas.get_context("webgl2").ok()??;
        let call = |name: &str, arg: &JsValue| -> Option<JsValue> {
            let function = js_sys::Reflect::get(&context, &name.into())
                .ok()?
                .dyn_into::<js_sys::Function>()
                .ok()?;
            function.call1(&context, arg).ok()
        };
        let extension = call("getExtension", &"WEBGL_debug_renderer_info".into())?;
        // UNMASKED_RENDERER_WEBGL, else RENDERER.
        let parameter = if extension.is_object() {
            js_sys::Reflect::get(&extension, &"UNMASKED_RENDERER_WEBGL".into())
                .ok()
                .unwrap_or_else(|| JsValue::from_f64(f64::from(0x9246)))
        } else {
            JsValue::from_f64(f64::from(0x1F01))
        };
        call("getParameter", &parameter)?.as_string()
    };
    probe().unwrap_or_default()
}

pub fn wire(document: &Document, quality: Quality, level: u8) {
    publish_level(level);
    if let Some(group) = document.get_element_by_id("graphics-quality") {
        if let Ok(Some(el)) = group.query_selector(&format!("input[value='{}']", quality.key())) {
            if let Some(input) = el.dyn_ref::<HtmlInputElement>() {
                input.set_checked(true);
            }
        }
        let change = Closure::<dyn FnMut(Event)>::new(|event: Event| {
            let Some(input) = event
                .target()
                .and_then(|t| t.dyn_into::<HtmlInputElement>().ok())
            else {
                return;
            };
            let quality = Quality::from_key(&input.value());
            if let Some(storage) = web_sys::window().and_then(|w| w.local_storage().ok().flatten())
            {
                let _ = storage.set_item(QUALITY_KEY, quality.key());
            }
            REQUEST.with(|cell| cell.set(Some(Request::Quality(quality))));
        });
        let _ = group.add_event_listener_with_callback("change", change.as_ref().unchecked_ref());
        change.forget();
    }
    let Some(window) = web_sys::window() else {
        return;
    };
    let set = Closure::<dyn FnMut(f64)>::new(|value: f64| {
        if value.is_finite() {
            let index = value.round().clamp(0.0, (RELIEF_LEVELS.len() - 1) as f64) as u8;
            REQUEST.with(|cell| cell.set(Some(Request::Detail(index))));
        }
    });
    let _ = js_sys::Reflect::set(&window, &"pyren3dSetReliefDetail".into(), set.as_ref());
    set.forget();
    let get = Closure::<dyn FnMut() -> u8>::new(|| CURRENT.with(Cell::get));
    let _ = js_sys::Reflect::set(&window, &"pyren3dReliefDetail".into(), get.as_ref());
    get.forget();
    let info = Closure::<dyn FnMut() -> String>::new(|| INFO_JSON.with(|j| j.borrow().clone()));
    let _ = js_sys::Reflect::set(&window, &"pyren3dReliefInfo".into(), info.as_ref());
    info.forget();
}

pub fn publish_level(level: u8) {
    CURRENT.with(|cell| cell.set(level));
    crate::vegetation::follow_level(level);
}

pub fn publish_info(json: String) {
    INFO_JSON.with(|slot| *slot.borrow_mut() = json);
}

/// Shows or hides the CNIG credit. `text` comes from `index.json`.
pub fn sync_credit(visible: bool, text: &str) {
    let Some(el) = web_sys::window()
        .and_then(|w| w.document())
        .and_then(|d| d.get_element_by_id("credit-mdt05"))
    else {
        return;
    };
    if el.text_content().as_deref() != Some(text) {
        el.set_text_content(Some(text));
    }
    set_hidden(&el, !visible);
}

fn set_hidden(el: &Element, hidden: bool) {
    if hidden {
        let _ = el.set_attribute("hidden", "");
    } else {
        let _ = el.remove_attribute("hidden");
    }
}
