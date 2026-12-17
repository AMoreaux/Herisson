//! Account session, sign-out and sync for the viewer. The entry page handles
//! sports sign-in and verifies the user before the viewer starts.

use std::cell::RefCell;

use pyren3d_terrain::{
    account_row_markup, ago, dialog_markup, restore_view, service_banner_markup, should_offer_sync,
    sync_error_markup, sync_offer_markup, AccountLine, AccountPanel, AuthFailure, DialogView,
    SavedView, SyncStatus, LAST_SYNC_KEY, SYNC_LATER_KEY, VIEW_KEY,
};
use wasm_bindgen::prelude::*;
use wasm_bindgen::JsCast;
use web_sys::{Element, Event, HtmlElement, KeyboardEvent, MouseEvent};

use crate::backend::{self, SessionInfo};
use crate::sync;
use crate::tracks::{toast_error, toast_ok};

#[derive(Clone, Debug, PartialEq, Eq)]
enum Auth {
    SignedOut,
    SignedIn(SessionInfo),
}

/// Screenshot-only fake account (`window.pyren3dDebugAuth`). Never a session.
#[derive(Clone, Debug, Default)]
struct Debug {
    email: String,
    sync: Option<String>,
    ago_s: f64,
    offer: Option<usize>,
}

#[derive(Default)]
struct State {
    auth: Option<Auth>,
    athlete_only: bool,
    confirm_signout: bool,
    service_down: bool,
    menu_open: bool,
    syncing: Option<(usize, usize)>,
    last_sync_ms: Option<f64>,
    dirty: bool,
    debug: Option<Debug>,
    restore: Option<SavedView>,
    reconnecting: bool,
    backend_ready: bool,
    local_imports: usize,
    prev_focus: Option<Element>,
}

thread_local! {
    static STATE: RefCell<State> = RefCell::new(State::default());
}

fn st<R>(f: impl FnOnce(&mut State) -> R) -> R {
    STATE.with(|state| f(&mut state.borrow_mut()))
}

fn now() -> f64 {
    js_sys::Date::now()
}

fn window() -> Option<web_sys::Window> {
    web_sys::window()
}

fn document() -> Option<web_sys::Document> {
    window().and_then(|w| w.document())
}

fn element(id: &str) -> Option<Element> {
    document().and_then(|d| d.get_element_by_id(id))
}

fn storage() -> Option<web_sys::Storage> {
    window().and_then(|w| w.local_storage().ok().flatten())
}

fn storage_get(key: &str) -> Option<String> {
    storage().and_then(|s| s.get_item(key).ok().flatten())
}

fn storage_set(key: &str, value: &str) {
    if let Some(s) = storage() {
        let _ = s.set_item(key, value);
    }
}

fn storage_remove(key: &str) {
    if let Some(s) = storage() {
        let _ = s.remove_item(key);
    }
}

fn online() -> bool {
    window().is_none_or(|w| w.navigator().on_line())
}

// ---------------------------------------------------------------------------
// Questions the rest of the viewer asks

/// A session is there (or the screenshot hook fakes one).
pub fn signed_in() -> bool {
    st(|s| matches!(s.auth, Some(Auth::SignedIn(_))) || s.debug.is_some())
}

/// The signed-in user's UUID, from a real session only.
pub fn owner() -> Option<String> {
    st(|s| match &s.auth {
        Some(Auth::SignedIn(session)) if s.debug.is_none() => Some(session.uid.clone()),
        _ => None,
    })
}

/// Signed in with a loaded client, and the browser is online.
pub fn can_sync_now() -> bool {
    st(|s| s.backend_ready && s.debug.is_none() && matches!(s.auth, Some(Auth::SignedIn(_))))
        && online()
}

/// A record already on the server needs the account to be changed.
pub fn can_modify(sync: SyncStatus) -> bool {
    pyren3d_terrain::can_modify(sync, signed_in())
}

/// A record that may exist on the server is deleted there first, which
/// needs a connection; a local import never does.
pub fn can_delete(sync: SyncStatus) -> bool {
    sync == SyncStatus::Local || can_sync_now()
}

/// The notification for a refused change or deletion.
pub fn toast_needs_account(name: &str, delete: bool) {
    let text = if signed_in() {
        "Cet élément est dans votre espace en ligne : la suppression demande une connexion."
    } else if delete {
        "Connectez-vous pour supprimer un élément déjà synchronisé."
    } else {
        "Connectez-vous pour modifier un élément déjà synchronisé."
    };
    toast_error(name, "action refusée", Some(text));
}

pub fn mark_dirty() {
    st(|s| s.dirty = true);
}

/// True once after any change the panel should show.
pub fn take_dirty() -> bool {
    st(|s| std::mem::take(&mut s.dirty))
}

/// Badge of a row. The screenshot hook can override it.
pub fn display_sync(real: SyncStatus, index: usize) -> SyncStatus {
    let mode = st(|s| s.debug.as_ref().and_then(|d| d.sync.clone()));
    match mode.as_deref() {
        Some("synced") => SyncStatus::Synced,
        Some("local") => SyncStatus::Local,
        Some("pending") => SyncStatus::PendingSync,
        Some("error") => SyncStatus::SyncError,
        Some("mixed") => [
            SyncStatus::Synced,
            SyncStatus::Local,
            SyncStatus::Local,
            SyncStatus::Synced,
            SyncStatus::SyncError,
        ][index % 5],
        _ => real,
    }
}

pub fn set_syncing(progress: Option<(usize, usize)>) {
    st(|s| {
        s.syncing = progress;
        s.dirty = true;
    });
}

/// A backend call worked: the service answers, and « Synchronisé » is fresh.
pub fn report_success() {
    let at = now();
    st(|s| {
        s.service_down = false;
        s.last_sync_ms = Some(at);
        s.dirty = true;
    });
    storage_set(LAST_SYNC_KEY, &format!("{at}"));
    paint_banner();
}

/// A backend call failed. Only a network failure means « ne répond pas ».
pub fn report_failure(failure: &AuthFailure) {
    let down = failure.network;
    st(|s| {
        s.service_down = down;
        s.dirty = true;
    });
    paint_banner();
}

// ---------------------------------------------------------------------------
// Panel

/// The account block at the top of the panel, and the foot's counts.
/// `local_*` are the imports without an account, `failed` the uploads that
/// failed; the app counts them from its own lists.
pub fn panel(local_tracks: usize, failed: usize) -> AccountPanel {
    let at = now();

    st(|s| s.local_imports = local_tracks);
    let (line, forced_offer) = st(|s| {
        let line = match (&s.auth, &s.debug) {
            (_, Some(debug)) => AccountLine::SignedIn {
                email: debug.email.clone(),
                status: format!("Synchronisé {}", ago(debug.ago_s)),
                menu_open: s.menu_open,
            },
            (Some(Auth::SignedIn(session)), None) => {
                let status = if let Some((done, total)) = s.syncing {
                    format!("Synchronisation… {done} / {total}")
                } else if s.service_down {
                    "Espace en ligne injoignable".to_string()
                } else if !online() {
                    "Hors connexion".to_string()
                } else if let Some(last) = s.last_sync_ms {
                    format!("Synchronisé {}", ago((at - last) / 1000.0))
                } else {
                    "Connecté".to_string()
                };
                AccountLine::SignedIn {
                    email: session.email.clone(),
                    status,
                    menu_open: s.menu_open,
                }
            }
            (None, None) => AccountLine::Checking,
            (Some(Auth::SignedOut), None) => AccountLine::SignedOut,
        };
        (line, s.debug.as_ref().and_then(|d| d.offer))
    });
    let signed = signed_in();
    let mut html = account_row_markup(&line);
    if signed {
        let progress = st(|s| s.syncing);
        let dismissed = storage_get(SYNC_LATER_KEY).and_then(|v| v.parse::<f64>().ok());
        if let Some(tracks) = forced_offer {
            html.push_str(&sync_offer_markup(tracks, None));
        } else if progress.is_some() {
            html.push_str(&sync_offer_markup(local_tracks, progress));
            if local_tracks == 0 {
                html.push_str(&sync_offer_markup(1, progress));
            }
        } else if should_offer_sync(local_tracks, dismissed, at) {
            html.push_str(&sync_offer_markup(local_tracks, None));
        }
        html.push_str(&sync_error_markup(failed));
    }
    AccountPanel {
        top_html: format!(r#"<div class="ac">{html}</div>"#),
        signed_in: signed,
        local_total: local_tracks,
    }
}

/// Clicks of the panel that belong to the account. `true` when handled.
pub fn panel_click(action: &str, button: &Element) -> bool {
    match action {
        "acct-signin" => open_signin(),
        "acct-menu" => {
            st(|s| s.menu_open = !s.menu_open);
            mark_dirty();
        }
        "acct-profil" => {
            st(|s| s.menu_open = false);
            mark_dirty();
            crate::profil::open(false);
        }
        "acct-signout" => {
            st(|s| s.menu_open = false);
            confirm_signout();
            mark_dirty();
        }
        "acct-later" => {
            storage_set(SYNC_LATER_KEY, &format!("{}", now()));
            mark_dirty();
        }
        "acct-sync" => start_sync(false),
        "acct-retry-all" => start_sync(true),
        "sync-retry" => {
            let id = button
                .closest("[data-track]")
                .ok()
                .flatten()
                .and_then(|row| row.get_attribute("data-track"));
            if let Some(id) = id {
                wasm_bindgen_futures::spawn_local(async move { sync::retry(&id).await });
            }
        }
        _ => return false,
    }
    true
}

fn start_sync(only_failed: bool) {
    if !can_sync_now() {
        toast_error(
            "Synchronisation",
            "impossible",
            Some("Connexion à l’espace en ligne indisponible pour le moment."),
        );
        return;
    }
    wasm_bindgen_futures::spawn_local(async move { sync::sync_locals(only_failed).await });
}

// ---------------------------------------------------------------------------
// Re-enter through the same provider screen as a fresh visit. In the 3D
// viewer, capture the camera once on the next frame before leaving.

fn open_signin() {
    if st(|s| s.athlete_only) {
        reload();
    } else {
        st(|s| s.reconnecting = true);
    }
}

fn reload() {
    if let Some(window) = window() {
        let _ = window.location().reload();
    }
}

pub fn wants_view() -> bool {
    st(|s| s.reconnecting)
}

pub fn publish_view(view: SavedView) {
    st(|s| s.reconnecting = false);
    if let Some(storage) = window().and_then(|w| w.session_storage().ok().flatten()) {
        let _ = storage.set_item(VIEW_KEY, &view.to_json());
    }
    reload();
}

pub fn take_restore() -> Option<SavedView> {
    st(|s| s.restore.take())
}

fn read_saved_view() -> Option<SavedView> {
    let storage = window()?.session_storage().ok().flatten()?;
    let json = storage.get_item(VIEW_KEY).ok().flatten()?;
    let _ = storage.remove_item(VIEW_KEY);
    restore_view(&json, now())
}

// Sign-out confirmation

fn confirm_signout() {
    let first = st(|s| !s.confirm_signout);
    if first {
        let active = document().and_then(|d| d.active_element());
        st(|s| s.prev_focus = active);
    }
    st(|s| s.confirm_signout = true);
    paint_dialog();
}

fn close_dialog() {
    let prev = st(|s| {
        s.confirm_signout = false;
        s.prev_focus.take()
    });
    paint_dialog();
    if let Some(html) = prev.and_then(|el| el.dyn_into::<HtmlElement>().ok()) {
        let _ = html.focus();
    }
}

fn paint_dialog() {
    let Some(host) = element("auth-dialog") else {
        return;
    };
    if !st(|s| s.confirm_signout) {
        let _ = host.set_attribute("hidden", "");
        host.set_inner_html("");
        return;
    }
    host.set_inner_html(&dialog_markup(&DialogView::ConfirmSignOut {
        local_imports: st(|s| s.local_imports),
    }));
    let _ = host.remove_attribute("hidden");
    let focus = host.query_selector(".ad-secondary");
    if let Some(html) = focus
        .ok()
        .flatten()
        .and_then(|el| el.dyn_into::<HtmlElement>().ok())
    {
        let _ = html.focus();
    }
}

fn wire_dialog(document: &web_sys::Document) {
    let Some(host) = document.get_element_by_id("auth-dialog") else {
        return;
    };
    listen(&host, "click", |event: MouseEvent| {
        let target = event.target().and_then(|t| t.dyn_into::<Element>().ok());
        let Some(target) = target else {
            return;
        };
        event.stop_propagation();
        // A click on the dimmed view closes the window.
        if target.id() == "auth-dialog" {
            close_dialog();
            return;
        }
        let Some(button) = target.closest("[data-action]").ok().flatten() else {
            return;
        };
        match button.get_attribute("data-action").as_deref() {
            Some("auth-close" | "auth-signout-cancel") => close_dialog(),
            Some("auth-signout-confirm") => {
                close_dialog();
                sign_out();
            }
            _ => {}
        }
    });
    // Keep the camera still while the confirmation is open.
    if let Some(window) = window() {
        let handler = Closure::<dyn FnMut(KeyboardEvent)>::new(|event: KeyboardEvent| {
            if !st(|s| s.confirm_signout) {
                return;
            }
            event.stop_propagation();
            match event.code().as_str() {
                "Escape" => {
                    event.prevent_default();
                    close_dialog();
                }
                "Tab" => trap_focus(&event),
                _ => {}
            }
        });
        let _ = window.add_event_listener_with_callback_and_bool(
            "keydown",
            handler.as_ref().unchecked_ref(),
            true,
        );
        handler.forget();
    }
}

/// Tab and Shift+Tab stay inside the window.
fn trap_focus(event: &KeyboardEvent) {
    let Some(host) = element("auth-dialog") else {
        return;
    };
    let Ok(list) = host.query_selector_all(
        "button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex='-1'])",
    ) else {
        return;
    };
    let count = list.length();
    if count == 0 {
        event.prevent_default();
        return;
    }
    let first = list.item(0).and_then(|n| n.dyn_into::<HtmlElement>().ok());
    let last = list
        .item(count - 1)
        .and_then(|n| n.dyn_into::<HtmlElement>().ok());
    let active = document().and_then(|d| d.active_element());
    let (Some(first), Some(last)) = (first, last) else {
        return;
    };
    let on = |el: &HtmlElement| active.as_ref().is_some_and(|a| a == el.as_ref());
    let outside = active
        .as_ref()
        .is_none_or(|a| !host.contains(Some(a.as_ref())));
    if event.shift_key() && (on(&first) || outside) {
        event.prevent_default();
        let _ = last.focus();
    } else if !event.shift_key() && (on(&last) || outside) {
        event.prevent_default();
        let _ = first.focus();
    }
}

// ---------------------------------------------------------------------------
// Banner « L'espace en ligne ne répond pas »

fn paint_banner() {
    let Some(host) = element("service-banner") else {
        return;
    };
    let show =
        st(|s| s.service_down && (matches!(s.auth, Some(Auth::SignedIn(_))) || s.debug.is_some()));
    if show {
        if host.get_attribute("hidden").is_some() || host.inner_html().is_empty() {
            host.set_inner_html(&service_banner_markup());
        }
        let _ = host.remove_attribute("hidden");
    } else {
        let _ = host.set_attribute("hidden", "");
    }
}

fn retry_service() {
    wasm_bindgen_futures::spawn_local(async {
        if let Err(failure) = ensure_backend().await {
            report_failure(&failure);
            return;
        }
        match backend::ping().await {
            Ok(()) => {
                st(|s| s.service_down = false);
                paint_banner();
                resume().await;
            }
            Err(failure) => report_failure(&failure),
        }
    });
}

// ---------------------------------------------------------------------------
// Session

/// Listen for session changes, including in other tabs.
async fn ensure_backend() -> Result<(), AuthFailure> {
    if st(|s| s.backend_ready) {
        return Ok(());
    }
    backend::init().await?;
    st(|s| s.backend_ready = true);
    backend::on_auth(|json| {
        let Ok(value) = serde_json::from_str::<serde_json::Value>(&json) else {
            return;
        };
        let event = value.get("event").and_then(|e| e.as_str()).unwrap_or("");
        let session = value.get("session").and_then(|s| {
            Some(SessionInfo {
                uid: s.get("uid")?.as_str()?.to_string(),
                email: s.get("email")?.as_str()?.to_string(),
            })
        });
        match (event, session) {
            ("SIGNED_IN", Some(session)) => {
                if st(|s| s.auth != Some(Auth::SignedIn(session.clone()))) {
                    wasm_bindgen_futures::spawn_local(signed_in_now(session));
                }
            }
            ("SIGNED_OUT", _) if st(|s| matches!(s.auth, Some(Auth::SignedIn(_)))) => {
                wasm_bindgen_futures::spawn_local(signed_out_elsewhere());
            }
            _ => {}
        }
    });
    Ok(())
}

/// The session a previous visit left in `localStorage`
/// (`sb-<project>-auth-token`), read without the library: it is what lets a
/// page that is offline, or whose CDN is blocked, still know who is signed
/// in. It is never trusted for requests (`can_sync_now` needs the client).
fn stored_session() -> Option<SessionInfo> {
    let storage = storage()?;
    let length = storage.length().ok()?;
    for i in 0..length {
        let key = storage.key(i).ok().flatten()?;
        if key == "sb-qhqeihwpukhviwmrvhll-auth-token" {
            let value: serde_json::Value =
                serde_json::from_str(&storage.get_item(&key).ok().flatten()?).ok()?;
            let user = value.get("user")?;
            return Some(SessionInfo {
                uid: user.get("id")?.as_str()?.to_string(),
                email: user
                    .get("email")
                    .and_then(|e| e.as_str())
                    .unwrap_or_default()
                    .to_string(),
            });
        }
    }
    None
}

async fn signed_in_now(session: SessionInfo) {
    st(|s| {
        s.auth = Some(Auth::SignedIn(session));
        s.dirty = true;
    });
    paint_dialog();
    resume().await;
}

/// Pull, then the pending uploads; the account row and the offer follow.
async fn resume() {
    if !signed_in() || st(|s| s.debug.is_some() || s.athlete_only) {
        return;
    }
    if let Some(at) = storage_get(LAST_SYNC_KEY).and_then(|v| v.parse::<f64>().ok()) {
        st(|s| s.last_sync_ms = s.last_sync_ms.or(Some(at)));
    }
    if online() {
        let _ = sync::pull().await;
    }
    mark_dirty();
}

/// The browser's `online` event, signed in: the same path as a sign-in
/// (`resume`: pull, then every `pending_sync` and `sync_error` record is
/// uploaded again). A page that started offline with a stored session has
/// no client yet: it is loaded and the session checked first.
async fn reconnect() {
    if st(|s| s.debug.is_some()) {
        return;
    }
    if !signed_in() {
        return;
    }
    if st(|s| s.backend_ready) {
        resume().await;
        return;
    }
    if let Err(failure) = ensure_backend().await {
        report_failure(&failure);
        return;
    }
    match backend::session().await {
        Ok(Some(session)) => signed_in_now(session).await,
        Ok(None) => st(|s| {
            s.auth = Some(Auth::SignedOut);
            s.dirty = true;
        }),
        Err(failure) => report_failure(&failure),
    }
}

async fn signed_out_elsewhere() {
    st(|s| {
        s.auth = Some(Auth::SignedOut);
        s.menu_open = false;
        s.last_sync_ms = None;
        s.dirty = true;
    });
    storage_remove(LAST_SYNC_KEY);
    // US-32: the last bilan goes with the session (6.3).
    crate::sortie::forget_bilan();
    sync::after_sign_out().await;
    paint_banner();
}

fn sign_out() {
    if st(|s| s.debug.is_some()) {
        st(|s| {
            s.debug = None;
            s.dirty = true;
        });
        paint_banner();
        return;
    }
    wasm_bindgen_futures::spawn_local(async {
        // A failing network never keeps the user signed in: the bridge
        // removes the stored token itself.
        let _ = backend::sign_out().await;
        signed_out_elsewhere().await;
        toast_ok(
            "Déconnecté",
            "traces synchronisées retirées",
            Some("Vos imports locaux jamais synchronisés restent sur cet ordinateur."),
        );
    });
}

pub async fn boot_athlete() {
    st(|s| s.athlete_only = true);
    boot().await;
    crate::profil::frame(None, serde_json::Value::Null, "");
}

/// Restore the session already verified by the entry page.
pub async fn boot() {
    let stored = stored_session();
    st(|s| {
        s.auth = Some(match &stored {
            Some(session) => Auth::SignedIn(session.clone()),
            None => Auth::SignedOut,
        });
        s.dirty = true;
    });
    if let Some(at) = storage_get(LAST_SYNC_KEY).and_then(|v| v.parse::<f64>().ok()) {
        st(|s| s.last_sync_ms = Some(at));
    }
    // Publish the stored owner before the phone can open a provider dialog.
    if st(|s| s.athlete_only) {
        crate::profil::frame(None, serde_json::Value::Null, "");
    }
    if let Err(failure) = ensure_backend().await {
        if stored.is_some() {
            report_failure(&failure);
        }
        return;
    }
    match backend::session().await {
        Ok(Some(session)) => {
            if !st(|s| s.athlete_only) {
                let view = read_saved_view();
                st(|s| s.restore = view);
            }
            signed_in_now(session).await;
        }
        Ok(None) => st(|s| {
            s.auth = Some(Auth::SignedOut);
            s.dirty = true;
        }),
        Err(failure) => report_failure(&failure),
    }
}

// ---------------------------------------------------------------------------
// Wiring and hooks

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
    wire_dialog(document);
    if let Some(banner) = document.get_element_by_id("service-banner") {
        listen(&banner, "click", |event: MouseEvent| {
            let on_retry = event
                .target()
                .and_then(|t| t.dyn_into::<Element>().ok())
                .and_then(|el| {
                    el.closest("[data-action=acct-retry-service]")
                        .ok()
                        .flatten()
                })
                .is_some();
            if on_retry {
                event.stop_propagation();
                retry_service();
            }
        });
    }
    if let Some(window) = window() {
        // Back online: pull, and send every pending and failed record.
        listen(window.as_ref(), "online", |_: Event| {
            mark_dirty();
            wasm_bindgen_futures::spawn_local(reconnect());
        });
        listen(window.as_ref(), "offline", |_: Event| mark_dirty());
        let tick = Closure::<dyn FnMut()>::new(|| {
            if st(|s| s.athlete_only) {
                crate::profil::frame(None, serde_json::Value::Null, "");
            }
            // « Synchronisé il y a … » ages.
            if signed_in() {
                let at = now();
                st(|s| {
                    if ((at / 1000.0) as u64).is_multiple_of(30) {
                        s.dirty = true;
                    }
                });
            }
        });
        let _ = window.set_interval_with_callback_and_timeout_and_arguments_0(
            tick.as_ref().unchecked_ref(),
            1_000,
        );
        tick.forget();
        expose_hooks(&window);
    }
    paint_banner();
}

/// `window.pyren3dOpenAuth()` returns to the sign-in screen;
/// `window.pyren3dAuthState()` returns the state as JSON;
/// `window.pyren3dDebugAuth({...})` fakes an account **for screenshots**
/// (see the README). Nothing here reaches the network or `localStorage`.
fn expose_hooks(window: &web_sys::Window) {
    let open = Closure::<dyn FnMut()>::new(open_signin);
    let _ = js_sys::Reflect::set(window, &"pyren3dOpenAuth".into(), open.as_ref());
    open.forget();
    let logout = Closure::<dyn FnMut()>::new(confirm_signout);
    let _ = js_sys::Reflect::set(window, &"pyren3dConfirmLogout".into(), logout.as_ref());
    logout.forget();
    let state = Closure::<dyn FnMut() -> String>::new(state_json);
    let _ = js_sys::Reflect::set(window, &"pyren3dAuthState".into(), state.as_ref());
    state.forget();
    let debug = Closure::<dyn FnMut(JsValue)>::new(debug_auth);
    let _ = js_sys::Reflect::set(window, &"pyren3dDebugAuth".into(), debug.as_ref());
    debug.forget();
    // `?debug=1` only announces the hook; it changes nothing by itself.
    if window
        .location()
        .search()
        .is_ok_and(|q| q.contains("debug=1"))
    {
        web_sys::console::info_1(&JsValue::from_str(
            "pyren3dDebugAuth({email, sync, dialog, offer}) fake un compte pour les captures d’écran.",
        ));
    }
}

fn state_json() -> String {
    let at = now();
    let saved = window()
        .and_then(|w| w.session_storage().ok().flatten())
        .and_then(|s| s.get_item(VIEW_KEY).ok().flatten())
        .is_some();
    st(|s| {
        let auth = match &s.auth {
            Some(Auth::SignedIn(_)) => "signed_in",
            Some(Auth::SignedOut) => "signed_out",
            None => "checking",
        };
        let dialog = s.confirm_signout.then_some("confirm_sign_out");
        let email = match (&s.debug, &s.auth) {
            (Some(d), _) => Some(d.email.clone()),
            (None, Some(Auth::SignedIn(session))) => Some(session.email.clone()),
            _ => None,
        };
        serde_json::json!({
            "auth": if s.debug.is_some() { "signed_in" } else { auth },
            "debug": s.debug.is_some(),
            "email": email,
            "dialog": dialog,
            "serviceDown": s.service_down,
            "online": online(),
            "backendReady": s.backend_ready,
            "syncing": s.syncing.map(|(done, total)| serde_json::json!({"done": done, "total": total})),
            "lastSyncAgoS": s.last_sync_ms.map(|t| ((at - t) / 1000.0).round()),
            "localImports": s.local_imports,
            "viewSaved": saved,
        })
        .to_string()
    })
}

/// `pyren3dDebugAuth(null)` clears the fake. Otherwise an object:
/// `email` (default `antoine.moreaux@exemple.fr`), `sync` (`synced`, `local`,
/// `pending`, `error`, `mixed`: the badges of every row), `agoS` (« il y a »,
/// default 60), `offer` (`{tracks}`: shows the sync offer),
/// `serviceDown` (the banner), `dialog` (`confirm`).
fn debug_auth(options: JsValue) {
    if options.is_null() || options.is_undefined() {
        st(|s| {
            s.debug = None;
            s.confirm_signout = false;
            s.service_down = false;
            s.dirty = true;
        });
        paint_dialog();
        paint_banner();
        return;
    }
    let text = js_sys::JSON::stringify(&options)
        .ok()
        .and_then(|t| t.as_string())
        .unwrap_or_default();
    let value: serde_json::Value = serde_json::from_str(&text).unwrap_or_default();
    let get = |key: &str| value.get(key).and_then(|v| v.as_str()).map(str::to_string);
    let signed = value.get("email").is_some()
        || value.get("sync").is_some()
        || value.get("offer").is_some()
        || value.get("serviceDown").is_some();
    st(|s| {
        s.debug = signed.then(|| Debug {
            email: get("email").unwrap_or_else(|| "antoine.moreaux@exemple.fr".into()),
            sync: get("sync"),
            ago_s: value.get("agoS").and_then(|v| v.as_f64()).unwrap_or(60.0),
            offer: value
                .get("offer")
                .map(|o| o.get("tracks").and_then(|v| v.as_u64()).unwrap_or(0) as usize),
        });
        s.service_down = value
            .get("serviceDown")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        s.dirty = true;
    });
    if get("dialog").as_deref() == Some("confirm") {
        confirm_signout();
    }
    paint_banner();
}
