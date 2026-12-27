//! Graphics quality controls, and terrain diagnostics.
use crate::graphics::{Landscape, Quality};
use crate::lidar::Detail;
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

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum FlightStyle {
    Off,
    Adventure,
    School { mobile: bool },
}

thread_local! {
    static FLIGHT: Cell<FlightStyle> = const { Cell::new(FlightStyle::Off) };
    static IMMERSIVE: Cell<bool> = const { Cell::new(false) };
    static DETAIL: Cell<Detail> = const { Cell::new(Detail::Standard) };
    static LANDSCAPE: Cell<Landscape> = const { Cell::new(Landscape::Illustrated) };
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
    let value = parameter("qualite")
        .or_else(|| read(QUALITY_KEY))
        .or_else(|| read(RELIEF_STORAGE_KEY));
    Quality::from_key(value.as_deref().unwrap_or_default())
}

pub fn landscape() -> Landscape {
    if FLIGHT.get() != FlightStyle::Off {
        Landscape::Realistic
    } else {
        LANDSCAPE.get()
    }
}

/// A flight borrows the photo layer without changing the saved landscape.
pub fn flight_style(style: FlightStyle) {
    if FLIGHT.replace(style) != style {
        if let Some(body) = web_sys::window().and_then(|w| w.document()?.body()) {
            let _ = body.set_attribute("data-habillage", landscape().habillage().mode());
        }
    }
}

/// Use the Aventure cover atlas even when aerial photos are unavailable.
pub fn school_cover() -> bool {
    matches!(FLIGHT.get(), FlightStyle::School { .. }) && CURRENT.get() > 0
}

/// Reserve the closer ground meshes for desktop. Honour the regulator's
/// Eco fallback and leave the user's saved Aventure setting untouched.
pub fn school_detail() -> bool {
    FLIGHT.get() == FlightStyle::School { mobile: false } && CURRENT.get() > 0
}

pub fn detail() -> Detail {
    match DETAIL.get() {
        Detail::Standard if school_detail() => Detail::Ultra,
        saved => saved,
    }
}

pub fn parameter(key: &str) -> Option<String> {
    let query = web_sys::window()?.location().search().ok()?;
    web_sys::UrlSearchParams::new_with_str(&query)
        .ok()?
        .get(key)
}

fn wire_detail(document: &Document) {
    const KEY: &str = "pyren3d.realisticDetail";
    let Some(group) = document.get_element_by_id("realistic-detail") else {
        return;
    };
    let storage = web_sys::window().and_then(|w| w.local_storage().ok().flatten());
    wire_range(document);
    wire_immersion(document);
    let saved = parameter("detail").or_else(|| storage.as_ref()?.get_item(KEY).ok().flatten());
    let (id, initial) = match saved.as_deref() {
        Some("cinema") => ("near-cinema", Detail::Cinema),
        Some("ultra") => ("near-ultra", Detail::Ultra),
        _ => ("near-standard", Detail::Standard),
    };
    DETAIL.with(|v| v.set(initial));
    if let Some(radio) = input(document, id) {
        radio.set_checked(true)
    }
    let change = Closure::<dyn FnMut(Event)>::new(move |event: Event| {
        let Some(radio) = event
            .target()
            .and_then(|node| node.dyn_into::<HtmlInputElement>().ok())
        else {
            return;
        };
        if radio.name() != "near-detail" {
            return;
        }
        let key = radio.value();
        DETAIL.with(|v| {
            v.set(match key.as_str() {
                "ultra" => Detail::Ultra,
                "cinema" => Detail::Cinema,
                _ => Detail::Standard,
            })
        });
        if let Some(storage) = &storage {
            let _ = storage.set_item(KEY, &key);
        }
    });
    let _ = group.add_event_listener_with_callback("change", change.as_ref().unchecked_ref());
    change.forget();
}

/// Ultra and Cinematic share the detailed meshes. Density and distance
/// are controlled separately so Ultra can keep the lighter ground grid.
pub fn detailed_landscape() -> bool {
    landscape() == Landscape::Realistic && detail() != Detail::Standard
}

pub fn diorama() -> bool {
    landscape() == Landscape::Diorama
}

pub fn wire(document: &Document, quality: Quality, level: u8, mobile: bool) {
    if !mobile {
        wire_detail(document);
    }
    if let (Some(styles), Some(illustrated), Some(diorama), Some(realistic)) = (
        document.get_element_by_id("landscape-style"),
        input(document, "illustre"),
        input(document, "diorama"),
        input(document, "realiste"),
    ) {
        const KEY: &str = "pyren3d.landscape";
        let storage = web_sys::window().and_then(|w| w.local_storage().ok().flatten());
        let read = |key| storage.as_ref()?.get_item(key).ok().flatten();
        realistic.set_disabled(mobile);
        let initial = Landscape::for_device(
            parameter("style").as_deref(),
            read(KEY).as_deref(),
            read("pyren3d.diorama").as_deref() == Some("true"),
            mobile,
        );

        illustrated.set_checked(initial == Landscape::Illustrated);
        diorama.set_checked(initial == Landscape::Diorama);
        realistic.set_checked(initial == Landscape::Realistic);
        LANDSCAPE.with(|v| v.set(initial));
        let body = document.body();
        let change = Closure::<dyn FnMut(Event)>::new(move |event: Event| {
            let Some(radio) = event
                .target()
                .and_then(|t| t.dyn_into::<HtmlInputElement>().ok())
            else {
                return;
            };
            let value = radio.value();
            if mobile && value == "realiste" {
                return;
            }
            let next = Landscape::from_storage(Some(&value), false);
            LANDSCAPE.with(|v| v.set(next));
            if let Some(body) = &body {
                let _ = body.set_attribute("data-habillage", next.habillage().mode());
            }
            if let Some(s) = &storage {
                let _ = s.set_item(KEY, &value);
            }
        });
        let _ = styles.add_event_listener_with_callback("change", change.as_ref().unchecked_ref());
        change.forget();
    }
    if let Some(group) = document.get_element_by_id("graphics-quality") {
        if let Some(auto) = input(document, "quality-auto") {
            auto.set_checked(quality == Quality::Auto);
        }
        let doc = document.clone();
        let change = Closure::<dyn FnMut(Event)>::new(move |event: Event| {
            let (Some(auto), Some(range)) =
                (input(&doc, "quality-auto"), input(&doc, "quality-level"))
            else {
                return;
            };
            // The nested ground controls have their own storage. In particular
            // a range drag must never save an URL override as global quality.
            let Some(target) = event
                .target()
                .and_then(|t| t.dyn_into::<HtmlInputElement>().ok())
            else {
                return;
            };
            if target == range {
                auto.set_checked(false);
            } else if target != auto {
                return;
            }
            let level = range.value_as_number() as u8;
            let quality = if auto.checked() {
                Quality::Auto
            } else {
                Quality::from_level(level)
            };
            describe(&doc, level);
            if let Some(storage) = web_sys::window().and_then(|w| w.local_storage().ok().flatten())
            {
                let _ = storage.set_item(QUALITY_KEY, quality.key());
            }
            REQUEST.with(|cell| cell.set(Some(Request::Quality(quality))));
        });
        let _ = group.add_event_listener_with_callback("input", change.as_ref().unchecked_ref());
        change.forget();
    }
    publish_level(level);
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

fn input(document: &Document, id: &str) -> Option<HtmlInputElement> {
    document.get_element_by_id(id)?.dyn_into().ok()
}

fn describe(document: &Document, level: u8) {
    let Some(range) = input(document, "quality-level") else {
        return;
    };
    let label = pyren3d_terrain::relief_detail(level).label;
    range.set_value_as_number(level.into());
    let _ = range.set_attribute("aria-valuetext", label);
    if let Some(output) = document.get_element_by_id("quality-name") {
        output.set_text_content(Some(label));
    }
    if let Some(hint) = document.get_element_by_id("quality-hint") {
        hint.set_text_content(Some(match level {
            0 => "Relief simplifié et végétation légère.",
            1 => "Relief standard et végétation modérée.",
            2 => "Relief fin à proximité et végétation dense.",
            3 => "Relief à 5 m près de toi en zone couverte.",
            _ => "Relief fin plus loin et rochers détaillés. Plus exigeant.",
        }));
    }
}

pub fn publish_level(level: u8) {
    if let Some(doc) = web_sys::window().and_then(|w| w.document()) {
        describe(&doc, level);
    }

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

use crate::cinema_range::Range;
thread_local! {
    static RANGE: Cell<Range> = const { Cell::new(Range::new()) };
}
pub fn cinematic() -> bool {
    landscape() == Landscape::Realistic && detail() == Detail::Cinema
}
pub fn range() -> Range {
    RANGE.with(Cell::get)
}
pub fn adapt_distance(ms: f64) {
    if !cinematic() {
        return;
    }
    let mut r = range();
    let changed = r.sample(ms);
    RANGE.with(|v| v.set(r));
    if changed {
        if let Some(doc) = web_sys::window().and_then(|w| w.document()) {
            display_range(&doc);
        }
    }
}
fn display_range(doc: &Document) {
    let r = range();
    let m = r.metres();
    if let Some(auto) = input(doc, "cinema-auto") {
        auto.set_checked(r.manual.is_none());
    }
    if let Some(slider) = input(doc, "cinema-range") {
        slider.set_disabled(r.manual.is_none());
        slider.set_value(&m.to_string());
        let _ = slider.set_attribute("aria-valuetext", &format!("{m} mètres"));
    }
    if let Some(v) = doc.get_element_by_id("cinema-value") {
        v.set_text_content(Some(&format!("{m} m")));
    }
    if let Some(v) = doc.get_element_by_id("cinema-bands") {
        let [trees, _, forest] = r.trees();
        let trees = trees.to_string().replace('.', ",");
        v.set_text_content(Some(&format!(
            "Relief {:.0} m · Herbe {:.0} m · Pierres {:.0} m · Arbres détaillés {trees} m · Forêt {forest:.0} m",
            r.terrain(),r.grass(),r.gravel()
        )));
    }
}
pub fn immersive() -> bool {
    cinematic() && IMMERSIVE.with(Cell::get)
}

fn wire_immersion(doc: &Document) {
    const KEY: &str = "pyren3d.cinemaImmersive";
    let Some(input) = input(doc, "cinema-immersive") else {
        return;
    };
    let storage = web_sys::window().and_then(|w| w.local_storage().ok().flatten());
    let saved = parameter("immersion").or_else(|| storage.as_ref()?.get_item(KEY).ok().flatten());
    let initial = saved.as_deref() == Some("1");
    IMMERSIVE.with(|v| v.set(initial));
    input.set_checked(initial);
    let control = input.clone();
    let change = Closure::<dyn FnMut(Event)>::new(move |_| {
        let active = control.checked();
        IMMERSIVE.with(|v| v.set(active));
        if let Some(s) = &storage {
            let _ = s.set_item(KEY, if active { "1" } else { "0" });
        }
    });
    let _ = input.add_event_listener_with_callback("change", change.as_ref().unchecked_ref());
    change.forget();
}

fn wire_range(doc: &Document) {
    const KEY: &str = "pyren3d.cinemaDistance";
    let storage = web_sys::window().and_then(|w| w.local_storage().ok().flatten());
    let saved = storage
        .as_ref()
        .and_then(|s| s.get_item(KEY).ok().flatten());
    RANGE.with(|v| v.set(Range::from_saved(saved.as_deref())));
    display_range(doc);
    let (Some(group), Some(auto), Some(slider)) = (
        doc.get_element_by_id("cinema-distance"),
        input(doc, "cinema-auto"),
        input(doc, "cinema-range"),
    ) else {
        return;
    };
    let doc = doc.clone();
    let change = Closure::<dyn FnMut(Event)>::new(move |event: Event| {
        let Some(target) = event
            .target()
            .and_then(|t| t.dyn_into::<HtmlInputElement>().ok())
        else {
            return;
        };
        if target != auto && target != slider {
            return;
        }
        let value = if auto.checked() {
            "auto".to_owned()
        } else {
            slider.value()
        };
        RANGE.with(|v| v.set(Range::from_saved(Some(&value))));
        if let Some(s) = &storage {
            let _ = s.set_item(KEY, &value);
        }
        display_range(&doc);
    });
    let _ = group.add_event_listener_with_callback("input", change.as_ref().unchecked_ref());
    change.forget();
}
