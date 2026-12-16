//! Tracks panel, track card, notifications and the read-only list hook.
//!
//! Like `overlay`, this module never touches the app state. It turns DOM
//! events into [`TrackAction`]s that the next frame
//! consumes (`app_tracks.rs`), and it paints markup it is handed.

use std::cell::{Cell, RefCell};

use pyren3d_terrain::toast_markup;
use wasm_bindgen::prelude::*;
use wasm_bindgen::JsCast;
use web_sys::{Element, Event, HtmlElement, HtmlInputElement, KeyboardEvent, MouseEvent};

/// A request from the page, handled by the next frame.
#[derive(Clone, Debug, PartialEq)]
pub enum TrackAction {
    /// Panel row: opens the card, or closes it when it is already open.
    Open(String),
    /// Click on the 3D track: always opens.
    Select(String),
    ToggleVisible(String),
    ShowAll,
    HideAll,
    Frame(String),
    Menu(String),
    StartRename(String),
    Rename(String, String),
    AskDelete(String),
    AskDeleteInCard(String),
    Delete(String),
    CancelRow,
    TogglePanel,
    ClosePanel,
    CloseCard,
    /// Escape outside a text field: leaves a row prompt, else closes the card.
    Escape,
}

thread_local! {
    static ACTIONS: RefCell<Vec<TrackAction>> = const { RefCell::new(Vec::new()) };
    static PROFILE_HOVER: Cell<Option<f64>> = const { Cell::new(None) };
    static PROFILE_HOVER_DIRTY: Cell<bool> = const { Cell::new(false) };
    static TRACKS_JSON: RefCell<String> = RefCell::new(String::from("[]"));
}

pub fn push(action: TrackAction) {
    ACTIONS.with(|queue| queue.borrow_mut().push(action));
}

pub fn take_actions() -> Vec<TrackAction> {
    ACTIONS.with(|queue| std::mem::take(&mut *queue.borrow_mut()))
}

/// Distance along the open track under the profile cursor, when it moved.
pub fn take_profile_hover() -> Option<Option<f64>> {
    PROFILE_HOVER_DIRTY.with(|dirty| {
        if dirty.replace(false) {
            Some(PROFILE_HOVER.with(Cell::get))
        } else {
            None
        }
    })
}

pub fn profile_hover() -> Option<f64> {
    PROFILE_HOVER.with(Cell::get)
}

pub fn set_tracks_json(json: String) {
    TRACKS_JSON.with(|slot| *slot.borrow_mut() = json);
}

fn document() -> Option<web_sys::Document> {
    web_sys::window().and_then(|window| window.document())
}

fn element(id: &str) -> Option<Element> {
    document().and_then(|document| document.get_element_by_id(id))
}

/// Closest ancestor (or self) carrying `attr`.
fn closest_with(event: &Event, selector: &str) -> Option<Element> {
    event
        .target()
        .and_then(|target| target.dyn_into::<Element>().ok())
        .and_then(|el| el.closest(selector).ok().flatten())
}

fn listen<E: wasm_bindgen::convert::FromWasmAbi + 'static>(
    target: &web_sys::EventTarget,
    kind: &str,
    f: impl FnMut(E) + 'static,
) {
    let closure = Closure::<dyn FnMut(E)>::new(f);
    let _ = target.add_event_listener_with_callback(kind, closure.as_ref().unchecked_ref());
    closure.forget();
}

pub fn wire(document: &web_sys::Document) {
    wire_panel(document);
    wire_card(document);
    wire_toasts(document);
    if let Some(toggle) = document.get_element_by_id("traces-toggle") {
        listen(&toggle, "click", |event: MouseEvent| {
            event.prevent_default();
            event.stop_propagation();
            push(TrackAction::TogglePanel);
            blur_after_click(&event);
        });
    }
    expose_hooks();
}

fn blur_after_click(event: &MouseEvent) {
    if event.detail() > 0 {
        if let Some(html) = event
            .target()
            .and_then(|target| target.dyn_into::<Element>().ok())
            .and_then(|el| el.closest("button").ok().flatten())
            .and_then(|el| el.dyn_into::<HtmlElement>().ok())
        {
            let _ = html.blur();
        }
    }
}

fn wire_panel(document: &web_sys::Document) {
    let Some(panel) = document.get_element_by_id("traces-panel") else {
        return;
    };
    listen(&panel, "click", |event: MouseEvent| {
        let Some(button) = closest_with(&event, "[data-action]") else {
            return;
        };
        event.stop_propagation();
        let action = button.get_attribute("data-action").unwrap_or_default();
        // The account row, the sync offer and the retry buttons.
        if crate::account::panel_click(&action, &button) {
            blur_after_click(&event);
            return;
        }
        let id = button
            .closest("[data-track]")
            .ok()
            .flatten()
            .and_then(|row| row.get_attribute("data-track"))
            .unwrap_or_default();
        match action.as_str() {
            "hide-all" => push(TrackAction::HideAll),
            "show-all" => push(TrackAction::ShowAll),
            "close-panel" => push(TrackAction::ClosePanel),
            "eye" => push(TrackAction::ToggleVisible(id)),
            "open" => push(TrackAction::Open(id)),
            "menu" => push(TrackAction::Menu(id)),
            "frame" => push(TrackAction::Frame(id)),
            // US-22: « Rejouer » opens the Trail's replay of this track.
            "replay" => crate::trail_mode::push(crate::trail_mode::TrailAction::Replay(id)),
            "rename" => push(TrackAction::StartRename(id)),
            "delete" => push(TrackAction::AskDelete(id)),
            "delete-confirm" => push(TrackAction::Delete(id)),
            "delete-cancel" => push(TrackAction::CancelRow),
            _ => {}
        }
        if action != "rename" {
            blur_after_click(&event);
        }
    });
    listen(&panel, "keydown", |event: KeyboardEvent| {
        let Some(input) = event
            .target()
            .and_then(|target| target.dyn_into::<HtmlInputElement>().ok())
            .filter(|input| input.class_list().contains("tp-rename"))
        else {
            if event.code() == "Escape" && closest_with(&event, ".tp-row").is_some() {
                event.stop_propagation();
                push(TrackAction::CancelRow);
            }
            return;
        };
        match event.code().as_str() {
            "Enter" | "NumpadEnter" => {
                event.prevent_default();
                event.stop_propagation();
                let id = input.get_attribute("data-track").unwrap_or_default();
                push(TrackAction::Rename(id, input.value()));
            }
            "Escape" => {
                event.prevent_default();
                event.stop_propagation();
                push(TrackAction::CancelRow);
            }
            _ => {}
        }
    });
    // Leaving the field keeps what was typed, like Enter.
    listen(&panel, "focusout", |event: web_sys::FocusEvent| {
        if let Some(input) = event
            .target()
            .and_then(|target| target.dyn_into::<HtmlInputElement>().ok())
            .filter(|input| input.class_list().contains("tp-rename"))
        {
            let id = input.get_attribute("data-track").unwrap_or_default();
            push(TrackAction::Rename(id, input.value()));
        }
    });
}

fn wire_card(document: &web_sys::Document) {
    let Some(card) = document.get_element_by_id("track-card") else {
        return;
    };
    listen(&card, "click", |event: MouseEvent| {
        let Some(button) = closest_with(&event, "[data-action]") else {
            return;
        };
        event.prevent_default();
        event.stop_propagation();
        let id = element("track-card")
            .and_then(|card| card.get_attribute("data-track"))
            .unwrap_or_default();
        match button.get_attribute("data-action").as_deref() {
            Some("close") => push(TrackAction::CloseCard),
            Some("frame") => push(TrackAction::Frame(id)),
            Some("replay") => crate::trail_mode::push(crate::trail_mode::TrailAction::Replay(id)),
            Some("eye") => push(TrackAction::ToggleVisible(id)),
            Some("delete") => push(TrackAction::AskDeleteInCard(id)),
            Some("delete-confirm") => push(TrackAction::Delete(id)),
            Some("delete-cancel") => push(TrackAction::CancelRow),
            _ => {}
        }
        blur_after_click(&event);
    });
    listen(&card, "pointermove", |event: web_sys::PointerEvent| {
        let Some(svg) = closest_with(&event, "svg.tc-profile") else {
            set_profile_hover(None);
            return;
        };
        let rect = svg.get_bounding_client_rect();
        if rect.width() <= 0.0 {
            return;
        }
        let x =
            (f64::from(event.client_x()) - rect.left()) * pyren3d_terrain::PROFILE_W / rect.width();
        let Some(scale) = element("track-card")
            .and_then(|card| card.get_attribute("data-dmax"))
            .and_then(|text| text.parse::<f64>().ok())
            .map(|d_max| pyren3d_terrain::ProfileScale {
                d_max,
                h_lo: 0.0,
                h_hi: 1.0,
            })
        else {
            return;
        };
        set_profile_hover(Some(scale.d_at(x)));
    });
    listen(&card, "pointerleave", |_event: web_sys::PointerEvent| {
        set_profile_hover(None);
    });
    // US-22: in the Trail a click on the profile moves the playhead.
    listen(&card, "click", |event: MouseEvent| {
        if closest_with(&event, "svg.tc-profile").is_none() {
            return;
        }
        if let Some(d) = profile_hover() {
            if crate::trail_mode::profile_clicked(d) {
                event.stop_propagation();
            }
        }
    });
}

fn set_profile_hover(d: Option<f64>) {
    let previous = PROFILE_HOVER.with(|cell| cell.replace(d));
    if previous != d {
        PROFILE_HOVER_DIRTY.with(|dirty| dirty.set(true));
    }
}

fn expose_hooks() {
    let Some(window) = web_sys::window() else {
        return;
    };
    let list =
        Closure::<dyn FnMut() -> String>::new(|| TRACKS_JSON.with(|slot| slot.borrow().clone()));
    let _ = js_sys::Reflect::set(&window, &"pyren3dTracks".into(), list.as_ref());
    list.forget();
}

fn wire_toasts(document: &web_sys::Document) {
    let Some(host) = document.get_element_by_id("toasts") else {
        return;
    };
    listen(&host, "click", |event: MouseEvent| {
        if let Some(toast) = closest_with(&event, "[data-action=close-toast]")
            .and_then(|button| button.closest(".toast").ok().flatten())
        {
            event.stop_propagation();
            toast.remove();
        }
    });
}

/// Red notification; stays until closed.
pub fn toast_error(file_name: &str, detail: &str, message: Option<&str>) {
    toast(false, file_name, detail, message);
}

/// Green notification; fades after 6 s.
pub fn toast_ok(file_name: &str, detail: &str, message: Option<&str>) {
    toast(true, file_name, detail, message);
}

fn toast(ok: bool, file_name: &str, detail: &str, message: Option<&str>) {
    let Some(document) = document() else {
        return;
    };
    let Some(host) = document.get_element_by_id("toasts") else {
        return;
    };
    let Ok(node) = document.create_element("div") else {
        return;
    };
    let _ = node.set_attribute("class", if ok { "toast is-ok" } else { "toast is-error" });
    let _ = node.set_attribute("role", if ok { "status" } else { "alert" });
    node.set_inner_html(&toast_markup(ok, file_name, detail, message));
    let _ = host.append_child(&node);
    // Keep the stack short: drop the oldest success first.
    let toasts = host.children();
    if toasts.length() > 5 {
        if let Some(oldest) = host
            .query_selector(".toast.is-ok")
            .ok()
            .flatten()
            .or_else(|| toasts.item(0))
        {
            oldest.remove();
        }
    }
    if ok {
        let Some(window) = web_sys::window() else {
            return;
        };
        let remove = Closure::once_into_js(move || node.remove());
        let _ = window
            .set_timeout_with_callback_and_timeout_and_arguments_0(remove.unchecked_ref(), 6_000);
    }
}

/// Clicks on the Traces UI never reach the terrain (no deselect, no pick).
pub fn pointer_on_track_ui(event: &web_sys::PointerEvent) -> bool {
    event
        .target()
        .and_then(|target| target.dyn_into::<Element>().ok())
        .is_some_and(|el| {
            el.closest("#traces-panel, #track-card, #traces-toggle, #toasts, #auth-dialog, #service-banner")
                .ok()
                .flatten()
                .is_some()
        })
}

/// Paints the Traces panel only when its markup changed (keeps focus
/// and hover). The pill that opens it hides while the panel is open.
pub fn paint_panel(open: bool, html: &str) {
    if let Some(toggle) = element("traces-toggle") {
        set_hidden(&toggle, open);
        let _ = toggle.set_attribute("aria-expanded", if open { "true" } else { "false" });
    }
    let Some(panel) = element("traces-panel") else {
        return;
    };
    set_hidden(&panel, !open);
    if panel.get_attribute("data-sig").as_deref() != Some(&signature(html)) {
        panel.set_inner_html(html);
        let _ = panel.set_attribute("data-sig", &signature(html));
        if let Some(input) = panel
            .query_selector(".tp-rename")
            .ok()
            .flatten()
            .and_then(|el| el.dyn_into::<HtmlInputElement>().ok())
        {
            let _ = input.focus();
            input.select();
        }
    }
}

/// Shows the card for `id` with `html`, or hides it.
pub fn paint_card(card: Option<(&str, &str, f64)>) {
    let Some(host) = element("track-card") else {
        return;
    };
    let Some(body) = element("track-card-body") else {
        return;
    };
    match card {
        None => {
            set_hidden(&host, true);
            let _ = host.remove_attribute("data-track");
            if host.has_attribute("data-sig") {
                let _ = host.remove_attribute("data-sig");
                body.set_inner_html("");
            }
        }
        Some((id, html, d_max)) => {
            let sig = signature(html);
            if host.get_attribute("data-sig").as_deref() != Some(&sig) {
                body.set_inner_html(html);
                let _ = host.set_attribute("data-sig", &sig);
            }
            let _ = host.set_attribute("data-track", id);
            let _ = host.set_attribute("data-dmax", &format!("{d_max:.1}"));
            set_hidden(&host, false);
        }
    }
}

/// Moves the profile cursor and its tooltip. `None` hides them.
pub fn paint_profile_cursor(at: Option<(f64, f64, &str)>) {
    let Some(card) = element("track-card") else {
        return;
    };
    let cursor = card.query_selector(".tc-cursor").ok().flatten();
    let tip = card.query_selector(".tc-tip").ok().flatten();
    match at {
        None => {
            if let Some(cursor) = cursor {
                let _ = cursor.set_attribute("visibility", "hidden");
            }
            if let Some(tip) = tip {
                let _ = tip.set_attribute("hidden", "");
            }
        }
        Some((x, y, label)) => {
            if let Some(cursor) = cursor {
                let _ = cursor.set_attribute("visibility", "visible");
                if let Some(line) = cursor.query_selector("line").ok().flatten() {
                    let _ = line.set_attribute("x1", &format!("{x:.1}"));
                    let _ = line.set_attribute("x2", &format!("{x:.1}"));
                }
                if let Some(dot) = cursor.query_selector("circle").ok().flatten() {
                    let _ = dot.set_attribute("cx", &format!("{x:.1}"));
                    let _ = dot.set_attribute("cy", &format!("{y:.1}"));
                }
            }
            if let Some(tip) = tip {
                tip.set_text_content(Some(label));
                let left = (x / pyren3d_terrain::PROFILE_W * 100.0).clamp(0.0, 100.0);
                let _ = tip.set_attribute("style", &format!("--x:{left:.1}%"));
                let _ = tip.remove_attribute("hidden");
            }
        }
    }
}

/// Places a DOM marker (start, end, cursor) at CSS pixels, or hides it.
pub fn place_marker(id: &str, at: Option<(f32, f32)>, color: &str) {
    let Some(marker) = element(id) else {
        return;
    };
    match at {
        None => set_hidden(&marker, true),
        Some((x, y)) => {
            let _ =
                marker.set_attribute("style", &format!("--x:{x:.1}px;--y:{y:.1}px;--c:{color}"));
            set_hidden(&marker, false);
        }
    }
}

pub fn set_marker_text(id: &str, text: &str) {
    if let Some(marker) = element(id) {
        if marker.text_content().as_deref() != Some(text) {
            marker.set_text_content(Some(text));
        }
    }
}

fn set_hidden(el: &Element, hidden: bool) {
    if hidden && !el.has_attribute("hidden") {
        let _ = el.set_attribute("hidden", "");
    } else if !hidden && el.has_attribute("hidden") {
        let _ = el.remove_attribute("hidden");
    }
}

fn signature(html: &str) -> String {
    // FNV-1a: cheap change detection for the markup.
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in html.bytes() {
        hash ^= u64::from(byte);
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    format!("{hash:016x}:{}", html.len())
}

pub fn new_uuid() -> String {
    let from_crypto = web_sys::window()
        .and_then(|window| js_sys::Reflect::get(&window, &"crypto".into()).ok())
        .and_then(|crypto| {
            let f = js_sys::Reflect::get(&crypto, &"randomUUID".into()).ok()?;
            let f: js_sys::Function = f.dyn_into().ok()?;
            f.call0(&crypto).ok()?.as_string()
        });
    if let Some(uuid) = from_crypto {
        return uuid;
    }
    let mut bytes = [0u8; 16];
    for byte in &mut bytes {
        *byte = (js_sys::Math::random() * 256.0) as u8;
    }
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    let hex: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    format!(
        "{}-{}-{}-{}-{}",
        &hex[0..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..32]
    )
}
