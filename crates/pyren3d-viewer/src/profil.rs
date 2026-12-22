//! « Profil coureur » (US-25) in the page: the profile form (`#profil-dialog`),
//! where the profile lives (local copy in `localStorage`, or the account's
//! `profil_physio` row with consent), the bridge to `profil.js`
//! (`window.pyren3dProfil`), and the hooks `pyren3dProfilInfo()`,
//! `pyren3dProfilOpen()` (or `pyren3dProfilOpen("course")` from solo setup)
//! and `pyren3dProfilSet({...})`.
//!
//! The decisions are pure and tested in `pyren3d_terrain::physio`
//! (`storage.rs`, `profile.rs`, `ui.rs`). Like `account`, this module keeps
//! its own state; the frame loop asks it for the active profile and tells
//! it the altitude and the model readout.
//!
//! DEV ONLY: `?profil=dev-compte` in the address emulates a signed-in
//! account (uid `dev-compte`) whose server is an in-memory store in
//! `profil.js`, so the consent flow can be screenshotted headless without a
//! real sign-in. Same code path above the storage layer. Off by default.

use std::cell::RefCell;

use pyren3d_terrain::physio::athlete_ui::Avatar;
use pyren3d_terrain::physio::downhill::Downhill;
use pyren3d_terrain::physio::profile::Carbs;
use pyren3d_terrain::physio::profile::{
    ActivitySync, Draft, Field, HrZones, ProfilPhysioRow, Profile, ThresholdKind, LOCAL_KEY,
    MIGRATION_LATER_KEY,
};
use pyren3d_terrain::physio::storage::{self, Active, Role, SavePlan, SignIn};
use pyren3d_terrain::physio::ui::{
    derived_markup, form_markup, sheet_estimates, sheet_markup, sheet_zones, FormView,
};
use wasm_bindgen::prelude::*;
use wasm_bindgen::JsCast;
use web_sys::{Element, Event, HtmlElement, HtmlInputElement, KeyboardEvent, MouseEvent};

use crate::backend::{parsed, BackendResult};
use crate::tracks::{toast_error, toast_ok};

/// The emulated account of `?profil=dev-compte`.
const DEV_UID: &str = "dev-compte";

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_name = pyren3dCalibrationPanel)]
    fn calibration_panel(uid: &str);
    #[wasm_bindgen(js_name = pyren3dActivityPanel)]
    fn activity_panel(reset: bool, uid: &str, sync: &str, provider: &str);
    #[wasm_bindgen(js_namespace = pyren3dProfil, js_name = configure, catch)]
    fn js_configure(mode: &str) -> Result<JsValue, JsValue>;
    #[wasm_bindgen(js_namespace = pyren3dProfil, js_name = bib, catch)]
    fn js_bib() -> Result<String, JsValue>;
    #[wasm_bindgen(js_namespace = pyren3dProfil, js_name = saveBib, catch)]
    async fn js_save_bib(uid: &str, alias: &str, badge: &str) -> Result<JsValue, JsValue>;
    #[wasm_bindgen(js_namespace = pyren3dProfil, js_name = load, catch)]
    async fn js_load(uid: &str) -> Result<JsValue, JsValue>;
    #[wasm_bindgen(js_namespace = pyren3dProfil, js_name = save, catch)]
    async fn js_save(row: &str, expected: &str) -> Result<JsValue, JsValue>;
    #[wasm_bindgen(js_namespace = pyren3dProfil, js_name = remove, catch)]
    async fn js_remove(uid: &str) -> Result<JsValue, JsValue>;
}

/// The account's row as read.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Server {
    Unknown,
    Loading,
    Loaded,
    Failed,
}

// Tab only. No raw tracks, activity IDs or profile writes.
struct History {
    days: Vec<[u32; 3]>,
    since_ms: f64,
    age: u32,
    effect: Downhill,
}

impl History {
    fn summary(&self) -> serde_json::Value {
        let mut metres = 0;
        let mut recent = 0;
        for &[day, loss, _] in &self.days {
            if day + self.age < 84 {
                metres += loss;
                if day + self.age < 3 {
                    recent += loss;
                }
            }
        }
        serde_json::json!({"metres": metres, "recent": recent})
    }
}

struct State {
    history: Option<History>,
    form: Option<(u8, f64)>,
    started: bool,
    dev: bool,
    /// Signed-in account (or the dev one).
    scope: u32,
    uid: Option<String>,
    server_state: Server,
    partial_sync: Option<String>,
    local: Option<Profile>,
    server: Option<(Profile, f64)>,
    open: bool,
    draft: Draft,
    avatar: Avatar,
    editing_avatar: Avatar,
    import_from: Option<&'static str>,
    saved_links: std::collections::BTreeMap<&'static str, ActivitySync>,
    link_choices: std::collections::BTreeMap<&'static str, (ActivitySync, Draft)>,
    updated_at: String,
    tab: &'static str,
    course_setup: bool,
    errors: Vec<(Field, &'static str)>,
    consent_checked: bool,
    confirm_revoke: bool,
    migration: bool,
    message: Option<String>,
    saving: bool,
    /// Opened by the Réaliste sub-mode: switch to it once saved.
    altitude: Option<f64>,
    readout: serde_json::Value,
    trail_sub: String,
    /// Bumped whenever the active profile changes.
    version: u64,
    prev_focus: Option<Element>,
}

impl Default for State {
    fn default() -> Self {
        Self {
            started: false,
            dev: false,
            scope: 0,
            history: None,
            form: None,
            uid: None,
            server_state: Server::Unknown,
            partial_sync: None,
            local: None,
            server: None,
            open: false,
            draft: Draft::default(),
            avatar: Avatar::default(),
            editing_avatar: Avatar::default(),
            import_from: None,
            saved_links: Default::default(),
            link_choices: Default::default(),
            updated_at: String::new(),
            tab: "physio",
            course_setup: false,
            errors: Vec::new(),
            consent_checked: false,
            confirm_revoke: false,
            migration: false,
            message: None,
            saving: false,
            altitude: None,
            readout: serde_json::Value::Null,
            trail_sub: String::new(),
            version: 0,
            prev_focus: None,
        }
    }
}

thread_local! {
    static STATE: RefCell<State> = RefCell::new(State::default());
    /// US-33 (S-2): the text last painted in the HUD « Profil » pill.
    static PILL: RefCell<String> = const { RefCell::new(String::new()) };
}

/// US-33 (S-2): « Profil » / « Profil · VO2 52 » in the HUD pill.
fn paint_pill() {
    let text = pyren3d_terrain::physio::ui::hud_pill_text(active_profile().as_ref());
    if PILL.with(|p| *p.borrow() == text) {
        return;
    }
    if let Some(el) = element("profil-pill-text") {
        el.set_text_content(Some(&text));
        PILL.with(|p| *p.borrow_mut() = text);
    }
}

fn st<R>(f: impl FnOnce(&mut State) -> R) -> R {
    STATE.with(|s| f(&mut s.borrow_mut()))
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

const AVATAR_KEY: &str = "pyrenees3d.avatar.v1";

fn local_avatar() -> Avatar {
    storage()
        .and_then(|store| {
            store
                .get_item(&crate::store::account_key(AVATAR_KEY))
                .ok()
                .flatten()
        })
        .and_then(|text| Avatar::from_local(&text))
        .unwrap_or_default()
}

fn remember_avatar(avatar: Avatar) {
    if let Some(store) = storage() {
        let _ = store.set_item(
            &crate::store::account_key(AVATAR_KEY),
            &serde_json::json!(avatar).to_string(),
        );
    }
    st(|s| s.avatar = avatar);
}

pub fn female_runner() -> bool {
    st(|s| s.avatar.appearance.female_runner())
}

fn inline() -> bool {
    element("profil-dialog").is_some_and(|host| host.has_attribute("data-inline"))
}

const BIB_TAKEN: &str = "Ce pseudo est déjà pris. Choisis-en un autre.";
const COROS_ONCE: &str = "coros_once";
const DRAFT_READY: &str = "Brouillon mis à jour. Vérifie tes valeurs avant d’enregistrer.";
const DRAFT_INCOMPLETE: &str =
    "Brouillon mis à jour. Complète les mesures manquantes avant d’enregistrer.";

// Use exactly the same field ownership for the badges and the next save.
// Manual edits drop their source. A field can only have one owner at a time.
fn draft_links(s: &State) -> std::collections::BTreeMap<&'static str, ActivitySync> {
    let mut links = s.saved_links.clone();
    if let Some(profile) = active_of(s) {
        let before = Draft::from_profile(&profile);
        for selection in links.values_mut() {
            *selection = selection.unchanged(&before, &s.draft);
        }
    }
    for (&provider, (choice, before)) in &s.link_choices {
        let selection = choice.unchanged(before, &s.draft);
        for old in links.values_mut() {
            old.exclude(&selection.fields);
        }
        links.insert(provider, selection);
    }
    links
}

fn field_sources(s: &State) -> std::collections::BTreeMap<String, &'static str> {
    let mut sources = std::collections::BTreeMap::new();
    for (provider, choice) in draft_links(s) {
        let provider = if provider == COROS_ONCE {
            "coros"
        } else {
            provider
        };
        for key in choice.fields {
            if !(provider == "coros" && key == "hrmax") {
                sources.insert(key, provider);
            }
        }
    }
    sources
}

fn profile_changed(s: &State) -> bool {
    let baseline = active_of(s)
        .as_ref()
        .map(Draft::from_profile)
        .unwrap_or_default();
    let mut draft = s.draft.clone();
    draft.estimate_note = None;
    if draft.stock.trim().is_empty() {
        draft.advanced = false;
    }
    if draft.sweat_rate.trim().is_empty() {
        draft.sweat_temp.clear();
        draft.sweat_zone = None;
    }
    draft != baseline || s.consent_checked || !s.link_choices.is_empty()
}

fn read_local() -> Option<Profile> {
    let text = storage()?
        .get_item(&crate::store::account_key(LOCAL_KEY))
        .ok()
        .flatten()?;
    Profile::from_local_json(&text)
}

fn write_local(profile: &Profile) {
    if let Some(s) = storage() {
        let _ = s.set_item(
            &crate::store::account_key(LOCAL_KEY),
            &profile.to_local_json(),
        );
    }
}

fn later_uids() -> Vec<String> {
    storage()
        .and_then(|s| s.get_item(MIGRATION_LATER_KEY).ok().flatten())
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}

fn remember_later(uid: &str) {
    let mut uids = later_uids();
    if !uids.iter().any(|u| u == uid) {
        uids.push(uid.to_string());
    }
    if let Some(s) = storage() {
        let _ = s.set_item(
            MIGRATION_LATER_KEY,
            &serde_json::to_string(&uids).unwrap_or_default(),
        );
    }
}

fn role_of(s: &State) -> Role {
    match &s.uid {
        None => Role::Visitor,
        Some(_) => Role::Account {
            consent_at_ms: s.server.as_ref().map(|(_, at)| *at),
        },
    }
}

fn active_of(s: &State) -> Option<Profile> {
    match storage::active(role_of(s), s.local.is_some(), s.server.is_some()) {
        Active::Server => s.server.as_ref().map(|(p, _)| p.clone()),
        Active::Local => s.local.clone(),
        Active::None => None,
    }
}

// ---------------------------------------------------------------------------
// Questions the frame loop asks

/// The profile the model uses, if complete.
pub fn active_profile() -> Option<Profile> {
    st(|s| {
        let mut profile = active_of(s)?;
        apply_snapshot(s, &mut profile);
        Some(profile)
    })
}

fn apply_snapshot(s: &State, profile: &mut Profile) {
    profile.downhill = s.history.as_ref().map(|h| h.effect).unwrap_or_default();
    profile.initial_fatigue = s.form.map_or(0, |(value, _)| value);
}

pub fn refresh_snapshot(profile: &mut Profile) {
    st(|s| apply_snapshot(s, profile));
}

/// Changes whenever the active profile does.
pub fn version() -> u64 {
    st(|s| s.version)
}

pub fn is_open() -> bool {
    st(|s| s.open)
}

/// Once per frame: follows the account, reads its row, offers the
/// migration. `altitude`: the ground under the runner or the camera.
pub fn frame(altitude: Option<f64>, readout: serde_json::Value, trail_sub: &str) {
    let first = st(|s| {
        if s.form
            .is_some_and(|(_, expiry)| js_sys::Date::now() >= expiry)
        {
            s.form = None;
        }
        if let Some(h) = &mut s.history {
            let age = ((js_sys::Date::now() - h.since_ms) / 86_400_000.) as u32;
            if age > h.age {
                if age >= 84 || h.days.iter().all(|d| d[0] + age >= 84) {
                    s.history = None;
                } else {
                    h.age = age;
                    h.effect = Downhill::from_days(&h.days, age).unwrap_or_default();
                }
            }
        }
        s.altitude = altitude;
        s.readout = readout;
        if s.trail_sub != trail_sub {
            s.trail_sub = trail_sub.to_string();
        }
        !std::mem::replace(&mut s.started, true)
    });
    if first {
        start();
    }
    paint_pill();
    let dev = st(|s| s.dev);
    let uid = if dev {
        Some(DEV_UID.to_string())
    } else {
        crate::account::owner()
    };
    let changed = st(|s| {
        if s.uid != uid {
            s.scope = s.scope.wrapping_add(1);
            s.uid = uid.clone();
            s.saving = false;
            s.saved_links.clear();
            s.link_choices.clear();
            s.updated_at.clear();
            s.server = None;
            s.form = None;
            s.history = None;
            s.server_state = Server::Unknown;
            s.partial_sync = None;
            s.consent_checked = false;
            s.confirm_revoke = false;
            s.migration = false;
            s.version += 1;
            true
        } else {
            false
        }
    });
    if changed && is_open() {
        // An open draft and its consent belong to the previous account.
        close();
    }
    let ready = dev || crate::account::can_sync_now();
    let fetch = st(|s| s.uid.is_some() && s.server_state == Server::Unknown && ready);
    if let (true, Some(uid)) = (fetch, uid) {
        st(|s| s.server_state = Server::Loading);
        wasm_bindgen_futures::spawn_local(load_server(uid, st(|s| s.scope)));
    }
}

fn start() {
    let dev = window()
        .and_then(|w| w.location().search().ok())
        .is_some_and(|q| q.contains("profil=dev-compte"));
    if dev {
        let _ = js_configure("dev");
        web_sys::console::info_1(&JsValue::from_str(
            "?profil=dev-compte : compte émulé, profil serveur en mémoire (développement uniquement).",
        ));
    }
    let local = read_local();
    st(|s| {
        s.dev = dev;
        s.local = local;
        s.avatar = local_avatar();
        s.version += 1;
    });
}

fn skills_key(uid: &str) -> String {
    format!("pyren3d.aptitudes.v1.{uid}")
}

// Legacy key. The server takes precedence, including an explicit reset.
fn zones_key(uid: &str) -> String {
    format!("pyren3d.hr_zones.v1.{uid}")
}

async fn load_server(uid: String, scope: u32) {
    let reply: BackendResult<serde_json::Value> = parsed(js_load(&uid).await);
    if st(|s| s.scope != scope) {
        return;
    }
    match reply {
        Ok(value) => {
            let row = if value.is_null() {
                None
            } else {
                ProfilPhysioRow::from_json(&value)
            };
            if !value.is_null() && row.is_none() {
                st(|s| s.server_state = Server::Failed);
                if is_open() || inline() {
                    paint();
                }
                return;
            }
            // US-29: a table without the sweat columns yet: the sweat rate
            // of this device's copy (written when the account could not
            // take it) completes the account's profile.
            let no_sweat_columns = !value.is_null() && value.get("sweat_rate_l_h").is_none();
            let mut zones_local = false;
            let row = row.map(|(mut p, at)| {
                if let Some(mode) = storage()
                    .and_then(|store| store.get_item(&zones_key(&uid)).ok().flatten())
                    .and_then(|text| serde_json::from_str::<HrZones>(&text).ok())
                    .filter(|mode| value["hr_zones"].is_null() && mode.valid_for(p.hr_max))
                {
                    p.hr_zones = mode;
                    zones_local = true;
                } else if !value["hr_zones"].is_null() {
                    if let Some(store) = storage() {
                        let _ = store.remove_item(&zones_key(&uid));
                    }
                }
                if value
                    .get("aptitudes")
                    .and_then(|v| v.as_object())
                    .is_none_or(|o| o.is_empty())
                {
                    if let Some(text) =
                        storage().and_then(|s| s.get_item(&skills_key(&uid)).ok().flatten())
                    {
                        if let Ok(skills) = serde_json::from_str::<
                            pyren3d_terrain::physio::aptitudes::Aptitudes,
                        >(&text)
                        {
                            p.aptitudes = skills.checked();
                        }
                    }
                }
                if no_sweat_columns {
                    if let Some(local) = read_local() {
                        p.sweat_rate_l_h = local.sweat_rate_l_h;
                        p.sweat_ref_temp_c = local.sweat_ref_temp_c;
                        p.sweat_ref_zone = local.sweat_ref_zone;
                    }
                }
                (p, at)
            });
            let (has_local, later) = st(|s| {
                s.saved_links.clear();
                for provider in ["coros", "strava"] {
                    if let Ok(link) =
                        serde_json::from_value(value[format!("{provider}_sync")].clone())
                    {
                        s.saved_links.insert(provider, link);
                    }
                }
                s.updated_at = value["updated_at"].as_str().unwrap_or_default().into();
                s.partial_sync = local_settings(
                    value["appearance"].is_null() && s.avatar.appearance.sex.is_some(),
                    zones_local,
                    row.is_some() && value.get("aptitudes").is_none(),
                    no_sweat_columns,
                );
                s.server = row;
                s.server_state = Server::Loaded;
                s.version += 1;
                (s.local.is_some(), later_uids().contains(&uid))
            });
            let has_server = st(|s| s.server.is_some());
            if has_server && value["appearance"].is_object() {
                if let Ok(appearance) = serde_json::from_value(value["appearance"].clone()) {
                    let mut avatar = local_avatar();
                    avatar.appearance = appearance;
                    remember_avatar(avatar);
                }
            }
            match storage::on_sign_in(has_server, has_local, later) {
                SignIn::OfferMigration => {
                    let local = st(|s| s.local.clone());
                    if let Some(local) = local {
                        open_with(Draft::from_profile(&local), Opening::Migration);
                    }
                }
                SignIn::UseServer | SignIn::Nothing => {
                    if is_open() || inline() {
                        paint();
                    }
                }
            }
        }
        Err(failure) => {
            web_sys::console::warn_1(&format!("profil : {}", failure.message).into());
            st(|s| s.server_state = Server::Failed);
            if is_open() || inline() {
                paint();
            }
        }
    }
}

// ---------------------------------------------------------------------------
// The form

enum Opening {
    Full,
    CourseSetup,
    Migration,
}

/// Opens the form on the active profile (empty without one).
pub fn open() {
    let draft = active_profile()
        .map(|p| Draft::from_profile(&p))
        .unwrap_or_default();
    open_with(draft, Opening::Full);
}

fn open_with(draft: Draft, opening: Opening) {
    // US-28: the profile form and the Sac are exclusive.
    crate::sac::close();
    activity_panel(true, "", "", "");
    let first = st(|s| !s.open);
    if first {
        // Only hydrate an opening sheet. Repaints must preserve the draft.
        if let Some(bib) = js_bib().ok().and_then(|json| Avatar::from_local(&json)) {
            st(|s| {
                s.avatar.alias = bib.alias;
                s.avatar.badge = bib.badge;
            });
        }
    }
    if first {
        let active = document().and_then(|d| d.active_element());
        st(|s| s.prev_focus = active);
    }
    st(|s| {
        s.open = true;
        s.tab = if draft.validate(true).is_ok() {
            "overview"
        } else {
            "physio"
        };
        s.draft = draft;
        s.editing_avatar = s.avatar.clone();
        s.import_from = None;
        s.link_choices.clear();
        s.errors.clear();
        s.consent_checked = false;
        s.confirm_revoke = false;
        s.migration = matches!(opening, Opening::Migration);
        s.course_setup = matches!(opening, Opening::CourseSetup);
        s.message = None;
        s.saving = false;
    });
    paint();
    if inline() {
        return;
    }
    let initial = if st(|s| s.tab == "overview") {
        "pf-tab-overview"
    } else {
        Field::Mass.id()
    };
    focus(initial);
}

fn focus(id: &str) {
    if let Some(input) = element(id).and_then(|e| e.dyn_into::<HtmlElement>().ok()) {
        let _ = input.focus();
    }
}

fn close() {
    activity_panel(true, "", "", "");
    let (prev, migration, uid) = st(|s| {
        s.open = false;
        s.confirm_revoke = false;
        (
            s.prev_focus.take(),
            std::mem::take(&mut s.migration),
            s.uid.clone(),
        )
    });
    // « Plus tard » to the migration offer: not asked again on this device.
    if let (true, Some(uid)) = (migration, uid) {
        remember_later(&uid);
    }
    paint();
    if let Some(html) = prev.and_then(|el| el.dyn_into::<HtmlElement>().ok()) {
        let _ = html.focus();
    }
}

fn view_message(s: &State) -> Option<String> {
    if s.message.is_some() {
        return s.message.clone();
    }
    match (s.uid.is_some(), s.server_state) {
        (true, Server::Unknown | Server::Loading) => {
            Some("Lecture du profil de votre compte…".to_string())
        }
        (true, Server::Failed) => Some(
            "Impossible de vérifier ton compte. Seule la fiche de cet appareil est disponible."
                .to_string(),
        ),
        _ => None,
    }
}

fn apply_tab() {
    let selected = st(|s| s.tab);
    let sheet = inline();
    for (name, id) in [
        ("overview", "pf-overview"),
        ("physio", "pf-form"),
        ("skills", "pf-skills"),
        ("coros", "pf-coros"),
        ("strava", "pf-strava"),
    ] {
        if let Some(page) = element(id) {
            if selected == name || (sheet && matches!(name, "physio" | "skills")) {
                let _ = page.remove_attribute("hidden");
            } else {
                let _ = page.set_attribute("hidden", "");
            }
        }
        if let Some(button) = element(&format!("pf-tab-{name}")) {
            let _ = button.set_attribute(
                if sheet {
                    "aria-expanded"
                } else {
                    "aria-pressed"
                },
                if name == selected { "true" } else { "false" },
            );
        }
    }
    if sheet || selected == "skills" {
        let uid = st(|s| {
            s.uid
                .clone()
                .filter(|_| !s.dev && s.server_state == Server::Loaded)
                .unwrap_or_default()
        });
        calibration_panel(&uid);
    }
    if matches!(selected, "coros" | "strava") {
        let (uid, sync) = st(|s| {
            let uid = s
                .uid
                .clone()
                .filter(|_| !s.dev && s.server_state == Server::Loaded)
                .unwrap_or_default();
            let sync = s.saved_links.get(selected).filter(|_| {
                !s.updated_at.is_empty()
                    && s.import_from.is_none()
                    && s.avatar == s.editing_avatar
                    && !s.consent_checked
                    && s.server
                        .as_ref()
                        .is_some_and(|(p, _)| Draft::from_profile(p) == s.draft)
            });
            (uid, serde_json::json!(sync).to_string())
        });
        activity_panel(false, &uid, &sync, selected);
    }
}

fn local_settings(sex: bool, zones: bool, skills: bool, sweat: bool) -> Option<String> {
    let labels = [
        (sex, "sexe"),
        (zones, "zones cardiaques"),
        (skills, "aptitudes"),
        (sweat, "sudation"),
    ]
    .into_iter()
    .filter_map(|(local, name)| local.then_some(name))
    .collect::<Vec<_>>();
    (!labels.is_empty()).then(|| format!("Sur cet appareil uniquement · {}", labels.join(", ")))
}

fn sync_status(s: &State) -> &str {
    if s.saving {
        "Enregistrement…"
    } else if s.server.is_none() || s.server_state != Server::Loaded {
        ""
    } else if profile_changed(s) || s.avatar != s.editing_avatar {
        "Modifications non enregistrées"
    } else if let Some(message) = &s.partial_sync {
        message
    } else if s.dev {
        "Compte de démonstration · sauvegarde temporaire"
    } else {
        "Synchronisé avec ton compte"
    }
}

fn refresh_storage() {
    if let Some(status) = element("pf-sync") {
        st(|s| status.set_text_content(Some(sync_status(s))));
    }
    if inline() {
        return;
    }
    if let Some(input) = element("pf-consent").and_then(|el| el.dyn_into::<HtmlInputElement>().ok())
    {
        if let Some(save) = element("pf-save").filter(|el| !el.has_attribute("disabled")) {
            save.set_text_content(Some(if input.checked() {
                "Enregistrer"
            } else {
                "Enregistrer ici"
            }));
        }
    }
}

fn paint() {
    let Some(host) = element("profil-dialog") else {
        return;
    };
    // A closed inline sheet still needs the render event after the server
    // answers. Its listener opens the editor with the resolved draft.
    let render = if inline() { sheet_markup } else { form_markup };
    let html = st(|s| {
        if !s.open {
            return None;
        }
        let message = view_message(s);
        let waiting =
            s.uid.is_some() && matches!(s.server_state, Server::Unknown | Server::Loading);
        Some(render(&FormView {
            draft: &s.draft,
            errors: &s.errors,
            course_setup: s.course_setup,
            role: role_of(s),
            consent_checked: s.consent_checked,
            account_ready: s.server_state == Server::Loaded,
            sync_status: sync_status(s),
            confirm_revoke: s.confirm_revoke,
            migration: s.migration,
            message: message.as_deref(),
            saving: s.saving || waiting,
            altitude_m: s.altitude,
        }))
    });
    match html {
        Some(html) => {
            host.set_inner_html(&html);
            refresh_storage();
            apply_tab();
            let _ = host.remove_attribute("hidden");
        }
        None => {
            let _ = host.set_attribute("hidden", "");
            host.set_inner_html("");
        }
    }
    if inline() {
        if let Ok(event) = Event::new("sheet-render") {
            let _ = host.dispatch_event(&event);
        }
    }
}

/// While typing: the right column, the errors and the badges only (the
/// fields keep their focus and caret).
fn refresh_live() {
    let (derived, errors, est_vo2, est_hr, stock) = st(|s| {
        s.errors = match s.draft.validate(false) {
            Ok(_) => Vec::new(),
            Err(e) => e,
        };
        let p = pyren3d_terrain::physio::params::Params::v1();
        let stock = pyren3d_terrain::physio::profile::parse_number(&s.draft.stock)
            .ok()
            .flatten()
            .filter(|_| s.draft.advanced)
            .unwrap_or_else(|| s.draft.carbs.preset_g(p));
        (
            if inline() {
                sheet_estimates(&s.draft, s.altitude)
            } else {
                derived_markup(&s.draft, s.altitude)
            },
            s.errors.clone(),
            s.draft.vo2max_estimated,
            s.draft.hr_max_estimated,
            stock,
        )
    });
    if let Some(el) = element("pf-derived") {
        el.set_inner_html(&derived);
    }
    for f in Field::ALL {
        let text = errors.iter().find(|(g, _)| *g == f).map_or("", |(_, e)| *e);
        if let Some(el) = element(&format!("{}-err", f.id())) {
            el.set_text_content(Some(text));
        }
        if let Some(el) = element(f.id()) {
            if text.is_empty() {
                let _ = el.remove_attribute("aria-invalid");
            } else {
                let _ = el.set_attribute("aria-invalid", "true");
            }
        }
    }
    for (id, shown) in [("pf-vo2max-badge", est_vo2), ("pf-hrmax-badge", est_hr)] {
        if let Some(el) = element(id) {
            if shown {
                let _ = el.remove_attribute("hidden");
            } else {
                let _ = el.set_attribute("hidden", "");
            }
        }
    }
    if let Some(el) = element("pf-sweat-conditions") {
        if st(|s| s.draft.sweat_rate.trim().is_empty()) {
            let _ = el.set_attribute("hidden", "");
        } else {
            let _ = el.remove_attribute("hidden");
        }
    }
    if let Some(el) = element("pf-stock-value") {
        el.set_text_content(Some(&format!("{stock:.0}\u{202f}g")));
    }
}

/// Reads every field of the page into the draft.
fn read_fields() {
    for f in Field::ALL {
        if let Some(input) = element(f.id()).and_then(|e| e.dyn_into::<HtmlInputElement>().ok()) {
            let value = input.value();
            st(|s| s.draft.set(f, &value));
        }
    }
    if let Some(check) = element("pf-consent").and_then(|e| e.dyn_into::<HtmlInputElement>().ok()) {
        let checked = check.checked();
        st(|s| s.consent_checked = checked);
    }
}

/// « Estimer »: the value and its method, or the missing fields, inline
/// under the field (US-33, P1-3).
fn estimate(which: &str) {
    read_fields();
    let target = st(|s| {
        s.message = None;
        let note = s.draft.estimate_with_note(which != "hrmax");
        if !s.course_setup {
            return None;
        }
        if note.ok {
            return Some(note.field);
        }
        if note.field == Field::HrMax {
            return Some(Field::Age);
        }
        s.draft
            .validate(true)
            .err()?
            .into_iter()
            .map(|(f, _)| f)
            .find(|f| matches!(f, Field::HrMax | Field::HrRest))
    });
    paint();
    refresh_live();
    if let Some(field) = target {
        focus(field.id());
    }
}

fn save() {
    save_profile(false);
}

fn save_profile(automatic: bool) {
    if st(|s| {
        s.saving
            || !s.open
            || (s.uid.is_some() && matches!(s.server_state, Server::Unknown | Server::Loading))
    }) {
        return;
    }
    read_fields();
    let avatar = st(|s| s.editing_avatar.clone());
    let changed =
        st(|s| !s.dev && (s.avatar.alias != avatar.alias || s.avatar.badge != avatar.badge));
    if inline() && changed {
        let (uid, scope) = st(|s| {
            s.saving = true;
            s.message = None;
            (s.uid.clone().unwrap_or_default(), s.scope)
        });
        paint();
        wasm_bindgen_futures::spawn_local(async move {
            let result = parsed(js_save_bib(&uid, &avatar.alias, &avatar.badge).await);
            if st(|s| s.scope != scope || !s.open || !s.saving || s.editing_avatar != avatar) {
                return;
            }
            st(|s| s.saving = false);
            match result {
                Ok(serde_json::Value::Bool(true)) => {
                    let mut avatar = avatar;
                    if avatar.alias.is_empty() {
                        if let Some(bib) = js_bib().ok().and_then(|json| Avatar::from_local(&json))
                        {
                            avatar.alias = bib.alias;
                            st(|s| s.editing_avatar.alias.clone_from(&avatar.alias));
                        }
                    }
                    // A later health validation error must not roll back a confirmed bib.
                    st(|s| {
                        s.avatar.alias.clone_from(&avatar.alias);
                        s.avatar.badge.clone_from(&avatar.badge);
                    });
                    save_fields(avatar, automatic);
                }
                failure => {
                    let message = if matches!(&failure, Err(e) if e.code.as_deref() == Some("bib_taken"))
                    {
                        BIB_TAKEN
                    } else if matches!(failure, Ok(serde_json::Value::Bool(false))) {
                        "Ton pseudo ou ton avatar a changé sur un autre appareil. Recharge la fiche avant de modifier ton compte."
                    } else {
                        "Pseudo et avatar non enregistrés. Vérifie ta connexion et réessaie."
                    };
                    st(|s| s.message = Some(message.into()));
                    paint();
                }
            }
        });
        return;
    }
    save_fields(avatar, automatic);
}

fn save_fields(avatar: Avatar, automatic: bool) {
    let appearance_changed = st(|s| s.avatar.appearance != avatar.appearance);
    // A nickname, or a local look, never requires filling out or uploading health fields.
    let avatar_only = inline() && st(|s| !profile_changed(s));
    if avatar_only && (!appearance_changed || st(|s| s.server.is_none() || s.updated_at.is_empty()))
    {
        remember_avatar(avatar);
        close();
        return;
    }
    let checked = st(|s| {
        (
            s.draft.validate(true),
            role_of(s),
            s.consent_checked && s.server_state == Server::Loaded,
            s.uid.clone(),
        )
    });
    let (result, role, consent, uid) = checked;
    let profile = match result {
        Ok(p) => p,
        Err(errors) => {
            let first = st(|s| {
                s.tab = "physio";
                s.errors = errors;
                s.message = Some("Vérifiez les champs signalés.".into());
                s.errors
                    .first()
                    .filter(|_| s.course_setup)
                    .map(|(f, _)| f.id())
            });
            paint();
            if let Some(id) = first {
                focus(id);
            }
            return;
        }
    };
    match storage::plan_save(role, consent, js_sys::Date::now()) {
        SavePlan::Local => {
            remember_avatar(avatar);
            write_local(&profile);
            st(|s| {
                s.saved_links = draft_links(s);
                s.local = Some(profile);
                s.version += 1;
                s.migration = false;
            });
            close();
            toast_ok("Profil coureur", "enregistré sur cet appareil", None);
        }
        SavePlan::Server { consent_at_ms } => {
            let Some(uid) = uid else {
                return;
            };
            st(|s| {
                s.saving = true;
                s.message = None;
            });
            paint();
            let mut row = ProfilPhysioRow::new(&uid, &profile, consent_at_ms);
            let source = st(|s| s.import_from);
            if let Some(provider) = source {
                row.source = provider.into();
            }
            let (sync, expected, scope, zones_only) = st(|s| {
                // Editing zone boundaries must not relabel an imported profile as manual.
                let zones_only = source.is_none()
                    && s.link_choices.is_empty()
                    && !s.updated_at.is_empty()
                    && s.server.as_ref().is_some_and(|(previous, _)| {
                        let mut updated = previous.clone();
                        updated.hr_zones = profile.hr_zones;
                        previous.hr_zones != profile.hr_zones && updated == profile
                    });
                let sync = draft_links(s);
                // Never recreate a profile whose consent was revoked elsewhere.
                (sync, s.updated_at.clone(), s.scope, zones_only)
            });
            wasm_bindgen_futures::spawn_local(async move {
                // Older account tables may lack either extension. Drop each
                // unsupported group at most once, never retry unrelated failures.
                use pyren3d_terrain::physio::{profile::SWEAT_COLUMNS, sac::missing_column};
                // Only patch these settings on an existing, versioned row.
                let mut payload = if avatar_only || zones_only {
                    let mut patch =
                        serde_json::json!({"user_id": uid, "consent_at": row.consent_at});
                    if zones_only {
                        patch["hr_zones"] = serde_json::json!(profile.hr_zones);
                    }
                    patch
                } else {
                    let mut full = row.to_json(true);
                    for (provider, selection) in &sync {
                        // One-off provenance is session-only. Never create a sync grant for it.
                        if *provider != COROS_ONCE {
                            full[format!("{provider}_sync")] = serde_json::json!(selection);
                        }
                    }
                    full
                };
                if appearance_changed
                    || (!avatar_only && !zones_only && avatar.appearance.sex.is_some())
                {
                    payload["appearance"] = serde_json::json!(avatar.appearance);
                }

                let mut sweat_kept_local = false;
                let mut skills_local = false;
                let mut appearance_local = false;
                let reply: BackendResult<serde_json::Value> = loop {
                    let result = parsed(js_save(&payload.to_string(), &expected).await);
                    if st(|s| s.scope != scope) {
                        return;
                    }
                    let Err(f) = &result else { break result };
                    let missing = |key: &str| missing_column(f.code.as_deref(), &f.message, key);
                    if payload.get("appearance").is_some() && missing("appearance") {
                        if avatar_only {
                            remember_avatar(avatar);
                            st(|s| {
                                s.partial_sync = local_settings(true, false, false, false);
                                s.saving = false;
                            });
                            close();
                            return;
                        }
                        appearance_local = true;
                        payload.as_object_mut().unwrap().remove("appearance");
                    } else if !skills_local && missing("aptitudes") {
                        skills_local = true;
                        payload.as_object_mut().unwrap().remove("aptitudes");
                    } else if !sweat_kept_local && SWEAT_COLUMNS.iter().any(|key| missing(key)) {
                        sweat_kept_local = true;
                        for key in SWEAT_COLUMNS {
                            payload.as_object_mut().unwrap().remove(key);
                        }
                    } else {
                        break result;
                    }
                };
                if avatar_only {
                    if let Ok(saved) = &reply {
                        remember_avatar(avatar);
                        st(|s| {
                            s.updated_at = saved["updated_at"].as_str().unwrap_or_default().into();
                            s.partial_sync = local_settings(
                                false,
                                saved["hr_zones"].is_null() && profile.hr_zones != HrZones::Reserve,
                                saved.get("aptitudes").is_none(),
                                saved.get("sweat_rate_l_h").is_none(),
                            );
                            s.saving = false;
                        });
                        close();
                        return;
                    }
                }
                let mut cached = false;
                if reply.is_ok() {
                    if let Some(store) = storage() {
                        let _ = store.remove_item(&zones_key(&uid));
                        let key = skills_key(&uid);
                        if skills_local {
                            cached = store
                                .set_item(&key, &serde_json::json!(profile.aptitudes).to_string())
                                .is_ok();
                        } else {
                            let _ = store.remove_item(&key);
                        }
                    }
                }
                if sweat_kept_local && reply.is_ok() {
                    write_local(&profile);
                }
                match reply {
                    Ok(saved) => {
                        remember_avatar(avatar);
                        st(|s| {
                            s.updated_at = saved["updated_at"].as_str().unwrap_or_default().into();
                            s.saved_links = sync;
                            s.partial_sync = local_settings(
                                appearance_local
                                    || (saved["appearance"].is_null()
                                        && s.avatar.appearance.sex.is_some()),
                                false,
                                skills_local || saved.get("aptitudes").is_none(),
                                sweat_kept_local || saved.get("sweat_rate_l_h").is_none(),
                            );
                            s.server = Some((profile, consent_at_ms));
                            s.server_state = Server::Loaded;
                            s.version += 1;
                            s.saving = false;
                            s.migration = false;
                        });
                        close();
                        toast_ok(
                            "Profil coureur",
                            if automatic && source == Some("strava") {"actualisé depuis Strava"} else if automatic {"actualisé depuis COROS"} else {"enregistré dans votre compte"},
                            match (skills_local,cached,sweat_kept_local) {
                                (true,false,_)=>Some("Aptitudes non enregistrées. Stockage local indisponible."),
                                (true,true,true)=>Some("Aptitudes et sudation enregistrées uniquement sur cet appareil."),
                                (true,true,false)=>Some("Aptitudes enregistrées uniquement sur cet appareil."),
                                (_,_,true)=>Some("Taux de sueur gardé sur cet appareil."),
                                _=>None,
                            },
                        );
                    }
                    Err(failure) => {
                        st(|s| {
                            s.saving = false;
                            let reason = if failure.network {
                                "Vérifie ta connexion et réessaie."
                            } else if failure.code.as_deref() == Some("stale_profile") {
                                "La fiche a changé ailleurs. Recharge la page avant de réessayer."
                            } else {
                                "Ton brouillon reste disponible. Réessaie dans un instant."
                            };
                            s.message = Some(format!("Sauvegarde non confirmée. {reason}"));
                        });
                        paint();
                    }
                }
            });
        }
    }
}

fn revoke() {
    let (role, uid, server, scope) = st(|s| (role_of(s), s.uid.clone(), s.server.clone(), s.scope));
    let (Some(_plan), Some(uid), Some((profile, _))) = (storage::plan_revoke(role), uid, server)
    else {
        return;
    };
    st(|s| s.saving = true);
    paint();
    wasm_bindgen_futures::spawn_local(async move {
        let result = parsed(js_remove(&uid).await);
        if st(|s| s.scope != scope) {
            return;
        }
        match result {
            Ok(_) => {
                // US-32: the bilan's HR came from this profile (6.3).
                crate::sortie::forget_bilan();
                if let Some(store) = storage() {
                    let _ = store.remove_item(&skills_key(&uid));
                    let _ = store.remove_item(&zones_key(&uid));
                }
                write_local(&profile);
                st(|s| {
                    s.local = Some(profile);
                    s.saved_links.clear();
                    s.link_choices.clear();
                    s.updated_at.clear();
                    s.server = None;
                    s.form = None;
                    s.history = None;
                    s.partial_sync = None;
                    s.consent_checked = false;
                    s.saving = false;
                    s.confirm_revoke = false;
                    s.version += 1;
                });
                paint();
                toast_ok(
                    "Profil coureur",
                    "supprimé du compte",
                    Some("Accord retiré. Une copie reste sur cet appareil."),
                );
            }
            Err(failure) => {
                st(|s| {
                    s.saving = false;
                    s.message = Some(format!(
                        "Suppression impossible ({}). Réessayez.",
                        if failure.network {
                            "espace en ligne injoignable".to_string()
                        } else {
                            failure.message
                        }
                    ));
                });
                paint();
                toast_error("Profil coureur", "suppression impossible", None);
            }
        }
    });
}

// Only selected suggestions enter the draft. The normal Save action still
// owns validation, consent, account storage and simulation invalidation.
fn apply_activity(link: Option<String>, action: &str) {
    let automatic = action == "activity-sync";
    let review = action == "activity-review";
    let provider = st(|s| s.tab);
    if !st(|s| s.open && matches!(provider, "coros" | "strava") && !s.saving) {
        return;
    }
    read_fields();
    if automatic
        && !st(|s| {
            s.import_from.is_none()
                && s.avatar == s.editing_avatar
                && !s.consent_checked
                && !s.updated_at.is_empty()
                && s.server_state == Server::Loaded
                && s.saved_links
                    .get(provider)
                    .is_some_and(|c| Some(&c.link) == link.as_ref())
                && s.server
                    .as_ref()
                    .is_some_and(|(p, _)| Draft::from_profile(p) == s.draft)
        })
    {
        return;
    }
    let selected = |key: &str| {
        let input = element(&format!("co-{key}"))?
            .dyn_into::<HtmlInputElement>()
            .ok()?;
        (input.checked() && !input.disabled()).then(|| input.value())
    };
    let mut fields = Vec::new();
    st(|s| {
        let origin = if link.is_none() { COROS_ONCE } else { provider };
        // A compact review contains only the differences. Keep earlier choices
        // from this same connection, except for fields the player edited.
        let prior = if matches!(action, "activity-review" | "activity-merge") {
            draft_links(s).remove(origin)
        } else {
            None
        };
        for (key, field) in [
            ("mass", Field::Mass),
            ("age", Field::Age),
            ("vo2max", Field::Vo2max),
            ("hrrest", Field::HrRest),
            ("hrmax", Field::HrMax),
            ("threshold", Field::Threshold),
        ] {
            if provider == "coros" && field == Field::HrMax {
                continue;
            }
            if let Some(value) = selected(key) {
                s.draft.set(field, &value);
                match field {
                    Field::Threshold => {
                        s.draft.threshold_kind = if value.contains(':') {
                            ThresholdKind::Pace
                        } else {
                            ThresholdKind::Hr
                        }
                    }
                    Field::Vo2max => s.draft.vo2max_estimated = true,
                    Field::HrMax => s.draft.hr_max_estimated = true,
                    _ => {}
                }
                fields.push(key.to_string());
            }
        }
        for key in ["climb", "descent", "endurance"] {
            if let Some(level) = selected(key)
                .and_then(|v| v.parse::<u8>().ok())
                .filter(|&n| n <= 100)
            {
                s.draft.aptitudes.set(key, level);
                fields.push(key.to_string());
            }
        }
        if !fields.is_empty() {
            s.draft.estimate_note = None;
            s.import_from = Some(provider);
            for (selection, _) in s.link_choices.values_mut() {
                selection.exclude(&fields);
            }
            let mut population_v2: Vec<_> = fields
                .iter()
                .filter(|key| matches!(key.as_str(), "climb" | "descent" | "endurance"))
                .cloned()
                .collect();
            if let Some(mut choice) =
                prior.filter(|c| c.link == link.as_deref().unwrap_or_default())
            {
                choice.exclude(&fields);
                fields.extend(choice.fields);
                population_v2.extend(choice.population_v2);
            }
            s.link_choices.insert(
                origin,
                (
                    ActivitySync {
                        link: link.unwrap_or_default(),
                        fields: fields.clone(),
                        population_v2,
                    },
                    s.draft.clone(),
                ),
            );
            if inline()
                && s.draft.hr_max.is_empty()
                && provider == "coros"
                && fields.iter().any(|key| key == "age")
            {
                let _ = s.draft.estimate_hr_max();
            }
            // Missing fields are normal while assembling a draft from two services.
            let valid = s.draft.validate(true).is_ok();
            s.errors = s
                .draft
                .validate(automatic || !inline())
                .err()
                .unwrap_or_default();
            s.tab = if review {
                provider
            } else if valid {
                "overview"
            } else {
                "physio"
            };
            s.message = Some(if valid { DRAFT_READY } else { DRAFT_INCOMPLETE }.into());
        }
    });
    if !fields.is_empty() {
        if !review {
            activity_panel(true, "", "", "");
        }
        paint();
        if automatic && st(|s| s.draft.validate(true).is_ok()) {
            save_profile(true);
        }
    }
}

fn action(name: &str, value: Option<String>) {
    match name {
        "full" => {
            read_fields();
            st(|s| s.course_setup = false);
            paint();
            focus("pf-tab-physio");
        }
        "tab" => {
            let tab = match value.as_deref() {
                Some("skills") => "skills",
                Some("coros") => "coros",
                Some("strava") => "strava",
                Some("overview") => "overview",
                _ => "physio",
            };
            read_fields();
            let toggle = inline() && matches!(tab, "coros" | "strava");
            st(|s| {
                s.tab = if toggle && s.tab == tab {
                    "physio"
                } else {
                    tab
                }
            });
            if tab == "overview" {
                if let Some(page) = element("pf-overview") {
                    let result = st(|s| s.draft.validate(true));
                    match result {
                        Ok(profile) => page
                            .set_inner_html(&pyren3d_terrain::physio::athlete_ui::card(&profile)),
                        Err(_) => page.set_text_content(Some(
                            "Complète le profil physiologique pour afficher ta fiche.",
                        )),
                    }
                }
            }
            apply_tab();
        }
        "activity-prefill" => {
            // Leave an existing profile or unsaved edits in the comparison view.
            read_fields();
            if st(|s| s.tab == "coros" && s.import_from.is_none() && s.draft == Draft::default()) {
                apply_activity(value, name);
            }
        }
        "activity-apply" | "activity-sync" | "activity-review" | "activity-merge" => {
            apply_activity(value, name)
        }
        "neutral" => {
            st(|s| s.draft.aptitudes = Default::default());
            for (key, _, _, score) in st(|s| s.draft.aptitudes.rows()) {
                if let Some(input) = element(&format!("pf-skill-{key}"))
                    .and_then(|e| e.dyn_into::<HtmlInputElement>().ok())
                {
                    input.set_value(&score.to_string());
                }
                if let Some(out) = element(&format!("pf-level-{key}")) {
                    out.set_text_content(Some(&format!("{score}/100")));
                }
            }
            refresh_storage();
        }
        "close" => close(),
        "save" => save(),
        "est-vo2" => estimate("vo2"),
        "hrzones" => {
            read_fields();
            st(|s| {
                let d = &mut s.draft;
                d.hr_zones = match value.as_deref() {
                    Some("max") => HrZones::Max,
                    Some("custom") => {
                        let max = pyren3d_terrain::physio::profile::parse_number(&d.hr_max)
                            .ok()
                            .flatten()
                            .filter(|x| (120.0..=230.0).contains(x));
                        let starts = match d.hr_zones {
                            HrZones::Custom(starts) => starts,
                            _ => max.and_then(|m| HrZones::Max.starts(m)).unwrap_or_default(),
                        };
                        HrZones::Custom(starts)
                    }
                    _ => HrZones::Reserve,
                };
                s.message = None;
                s.errors.clear();
            });
            paint();
            refresh_live();
        }
        "est-hrmax" => estimate("hrmax"),
        "carbs" => {
            read_fields();
            if let Some(c) = value.as_deref().and_then(Carbs::parse) {
                st(|s| {
                    s.draft.carbs = c;
                    if inline() {
                        s.draft.stock.clear();
                        s.draft.advanced = false;
                        s.errors.retain(|(f, _)| *f != Field::Stock);
                    }
                });
            }
            paint();
        }
        "tkind" => {
            read_fields();
            let kind = if value.as_deref() == Some("pace") {
                ThresholdKind::Pace
            } else {
                ThresholdKind::Hr
            };
            st(|s| {
                if s.draft.threshold_kind != kind {
                    s.draft.threshold_kind = kind;
                    s.draft.threshold.clear();
                }
            });
            paint();
        }
        "advanced" => {
            read_fields();
            st(|s| {
                s.draft.advanced = !s.draft.advanced;
                if inline() && !s.draft.advanced {
                    s.draft.stock.clear();
                    s.errors.retain(|(f, _)| *f != Field::Stock);
                }
            });
            paint();
        }
        // US-29: the zone of the sweat-rate measurement (click again: none).
        "szone" => {
            read_fields();
            let z = value.as_deref().and_then(|v| v.parse::<u8>().ok());
            st(|s| {
                s.draft.sweat_zone = if s.draft.sweat_zone == z { None } else { z };
            });
            paint();
        }
        "revoke" => {
            read_fields();
            st(|s| {
                s.confirm_revoke = true;
                s.message = None;
            });
            paint();
        }
        "revoke-cancel" => {
            st(|s| s.confirm_revoke = false);
            paint();
        }
        "revoke-confirm" => revoke(),
        _ => {}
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
    // US-33 (S-2): the HUD pill opens the form.
    if let Some(pill) = document.get_element_by_id("profil-pill") {
        listen(&pill, "click", |event: MouseEvent| {
            event.prevent_default();
            event.stop_propagation();
            if is_open() {
                close();
            } else {
                open();
            }
        });
    }
    if let Some(host) = document.get_element_by_id("profil-dialog") {
        listen(&host, "click", |event: MouseEvent| {
            let Some(target) = event.target().and_then(|t| t.dyn_into::<Element>().ok()) else {
                return;
            };
            event.stop_propagation();
            if target.id() == "profil-dialog" && !inline() {
                close();
                return;
            }
            let Some(button) = target.closest("[data-pf]").ok().flatten() else {
                return;
            };
            let name = button.get_attribute("data-pf").unwrap_or_default();
            action(&name, button.get_attribute("data-v"));
        });
        listen(&host, "input", |event: Event| {
            if let Some(select) = event
                .target()
                .and_then(|t| t.dyn_into::<web_sys::HtmlSelectElement>().ok())
                .filter(|s| s.id() == "pf-szone")
            {
                let zone = select
                    .value()
                    .parse::<u8>()
                    .ok()
                    .filter(|z| (1..=5).contains(z));
                st(|s| {
                    let default = pyren3d_terrain::physio::params::Params::v1()
                        .hydratation
                        .zone_reference_defaut;
                    s.draft.sweat_zone = zone.filter(|&z| {
                        z != default || active_of(s).is_some_and(|p| p.sweat_ref_zone == Some(z))
                    });
                    s.message = None;
                });
                return;
            }
            let Some(input) = event
                .target()
                .and_then(|t| t.dyn_into::<HtmlInputElement>().ok())
            else {
                return;
            };
            if let Some(index) = input
                .get_attribute("data-hr-zone")
                .and_then(|v| v.parse::<usize>().ok())
            {
                st(|s| {
                    if let HrZones::Custom(starts) = &mut s.draft.hr_zones {
                        if let Some(start) = starts.get_mut(index) {
                            *start = input.value().parse().unwrap_or_default();
                        }
                    }
                });
                refresh_live();
                return;
            }
            if input.id() == "pf-avatar" {
                if let Some(avatar) = Avatar::from_local(&input.value()) {
                    st(|s| {
                        if s.editing_avatar.alias != avatar.alias
                            && s.message.as_deref() == Some(BIB_TAKEN)
                        {
                            s.message = None;
                        }
                        s.editing_avatar = avatar;
                    });
                }
                return;
            }
            if input.id() == "pf-zones" {
                if let Ok(zones) = serde_json::from_str::<HrZones>(&input.value()) {
                    st(|s| s.draft.hr_zones = zones);
                    refresh_live();
                }
                return;
            }
            if input.id() == "pf-efficiency" {
                if let Ok(value) = serde_json::from_str::<
                    pyren3d_terrain::physio::calibration::Efficiency,
                >(&input.value())
                {
                    st(|s| s.draft.efficiency = value.checked());
                }
                return;
            }
            if let Some(key) = input.get_attribute("data-apt") {
                if let Ok(value) = input.value().parse::<u8>() {
                    st(|s| s.draft.aptitudes.set(&key, value));
                    if let Some(out) = element(&format!("pf-level-{key}")) {
                        out.set_text_content(Some(&format!("{value}/100")));
                    }
                }
                return;
            }
            if input.id() == "pf-consent" {
                st(|s| s.consent_checked = input.checked());
                return;
            }
            if let Some(field) = Field::from_id(&input.id()) {
                let value = input.value();
                // A typed input in an estimate's field makes its note stale.
                let stale = st(|s| {
                    s.draft.set(field, &value);
                    s.message = None;
                    let stale = matches!(
                        field,
                        Field::Vo2max | Field::HrMax | Field::HrRest | Field::Age
                    ) && s.draft.estimate_note.is_some();
                    if stale {
                        s.draft.estimate_note = None;
                    }
                    stale
                });
                if stale {
                    for id in ["pf-vo2max-est", "pf-hrmax-est"] {
                        if let Some(el) = element(id) {
                            el.remove();
                        }
                    }
                }
                refresh_live();
            }
        });
        listen(&host, "input", |_: Event| refresh_storage());
        listen(&host, "change", |event: Event| {
            if let Some(input) = event
                .target()
                .and_then(|t| t.dyn_into::<HtmlInputElement>().ok())
                .filter(|i| i.id() == "pf-consent")
            {
                st(|s| s.consent_checked = input.checked());
            }
        });
        listen(&host, "submit", |event: Event| {
            event.prevent_default();
            save();
        });
    }
    // While the form is open, no viewer shortcut fires (capture phase on
    // `window`, before the viewer's handler); Escape closes it. Typing
    // still reaches the fields (default actions).
    if let Some(window) = window() {
        let handler = Closure::<dyn FnMut(KeyboardEvent)>::new(|event: KeyboardEvent| {
            if !is_open() || inline() {
                return;
            }
            event.stop_immediate_propagation();
            match event.code().as_str() {
                "Escape" => {
                    event.prevent_default();
                    if st(|s| s.confirm_revoke) {
                        action("revoke-cancel", None);
                    } else {
                        close();
                    }
                }
                "Enter" | "NumpadEnter" => {
                    let in_field = event
                        .target()
                        .and_then(|t| t.dyn_into::<HtmlInputElement>().ok())
                        .is_some_and(|i| i.type_() == "text");
                    if in_field {
                        event.prevent_default();
                        save();
                    }
                }
                _ => {}
            }
        });
        let _ = window.add_event_listener_with_callback_and_bool(
            "keydown",
            handler.as_ref().unchecked_ref(),
            true,
        );
        handler.forget();
        expose_hooks(&window);
    }
}

fn info_json() -> String {
    let sheet = inline();
    st(|s| {
        let role = role_of(s);
        let active = active_of(s);
        let which = match storage::active(role, s.local.is_some(), s.server.is_some()) {
            Active::Server => "server",
            Active::Local => "local",
            Active::None => "none",
        };
        serde_json::json!({
            "scope": s.scope,
            "downhill": s.history.as_ref().map(History::summary),
            "form":s.form,
            "version": s.version,
            "sheet": (sheet && s.open).then(|| serde_json::json!({
                "avatar": s.editing_avatar,
                "bib_taken": s.message.as_deref() == Some(BIB_TAKEN),
                "sources": field_sources(s),
                "import_notice": matches!(s.message.as_deref(), Some(DRAFT_READY | DRAFT_INCOMPLETE)),
                "dirty": profile_changed(s) || s.avatar != s.editing_avatar,
                "saving": s.saving,
                "zones": sheet_zones(&s.draft),
                "tab": s.tab,
            })),
            "efficiency": active.as_ref().map(|p| p.efficiency),
            "skills": active.as_ref().map(|p| p.aptitudes).unwrap_or_default().rows(),
            "zone_starts": active.as_ref().map(|p| {
                use pyren3d_terrain::physio::{athlete_ui::zone_starts, model::Zones, params::Params};
                let params = Params::v1();
                let zones = Zones::new(params, p.threshold_fcr(params));
                serde_json::json!({
                    "reserve": zone_starts(HrZones::Reserve, p.hr_max, p.hr_rest, zones),
                    "max": HrZones::Max.starts(p.hr_max),
                })
            }),
            "role": role.key(),
            "dev": s.dev,
            "has_local": s.local.is_some(),
            "has_server": s.server.is_some(),
            "server_state": format!("{:?}", s.server_state).to_lowercase(),
            "consent_at": s.server.as_ref().map(|(_, at)| pyren3d_terrain::physio::profile::iso_utc(*at)),
            "active": which,
            "profile": active,
            "estimated": active.as_ref().map(|p| serde_json::json!({
                "vo2max": p.vo2max_estimated,
                "hr_max": p.hr_max_estimated,
            })),
            "open": s.open,
            "migration": s.migration,
            "confirm_revoke": s.confirm_revoke,
            "draft": {
                "mass": s.draft.mass, "vo2max": s.draft.vo2max, "hr_max": s.draft.hr_max,
                "hr_rest": s.draft.hr_rest, "age": s.draft.age, "threshold": s.draft.threshold,
                "carbs": s.draft.carbs.key(), "vo2max_estimated": s.draft.vo2max_estimated,
                "hr_max_estimated": s.draft.hr_max_estimated,
                "sweat_rate": s.draft.sweat_rate, "sweat_temp": s.draft.sweat_temp,
                "sweat_zone": s.draft.sweat_zone,
                "estimate_note": s.draft.estimate_note.as_ref().map(|n| serde_json::json!({
                    "field": n.field.id(), "ok": n.ok, "text": n.text, "method": n.method,
                })),
            },
            "errors": s.errors.iter().map(|(f, e)| serde_json::json!({"field": f.id(), "message": e})).collect::<Vec<_>>(),
            "message": view_message(s),
            "altitude": s.altitude,
            "readout": s.readout,
            "trail_submode": s.trail_sub,
        })
        .to_string()
    })
}

/// `pyren3dProfilSet({...})`, for tests and screenshots: opens the form if
/// needed, then `fields` (`{mass, vo2max, hr_max, hr_rest, age, threshold,
/// stock}` as typed), `carbs`, `estimate` (`"hrmax"` or `"vo2"`),
/// `consent` (ticks the box), then one of `save`, `revoke`, `confirm`,
/// `close`.
fn debug_set(options: JsValue) {
    let text = js_sys::JSON::stringify(&options)
        .ok()
        .and_then(|t| t.as_string())
        .unwrap_or_default();
    let v: serde_json::Value = serde_json::from_str(&text).unwrap_or_default();
    if !is_open() {
        open();
    }
    if let Some(fields) = v.get("fields").and_then(|f| f.as_object()) {
        for (key, value) in fields {
            let field = match key.as_str() {
                "mass" => Field::Mass,
                "vo2max" => Field::Vo2max,
                "hr_max" => Field::HrMax,
                "hr_rest" => Field::HrRest,
                "age" => Field::Age,
                "threshold" => Field::Threshold,
                "stock" => Field::Stock,
                "sweat_rate" => Field::SweatRate,
                "sweat_temp" => Field::SweatTemp,
                "sweat_zone" => {
                    let z = value.as_u64().map(|z| z.clamp(1, 5) as u8);
                    st(|s| s.draft.sweat_zone = z);
                    continue;
                }
                _ => continue,
            };
            let text = value
                .as_str()
                .map(str::to_string)
                .unwrap_or_else(|| value.to_string());
            if field == Field::Stock {
                st(|s| s.draft.advanced = true);
            }
            st(|s| s.draft.set(field, &text));
        }
        paint();
        refresh_live();
    }
    if let Some(c) = v.get("carbs").and_then(|c| c.as_str()) {
        action("carbs", Some(c.to_string()));
    }
    if let Some(which) = v.get("estimate").and_then(|e| e.as_str()) {
        estimate(which);
    }
    if v.get("consent").and_then(|c| c.as_bool()) == Some(true) {
        if let Some(check) =
            element("pf-consent").and_then(|e| e.dyn_into::<HtmlInputElement>().ok())
        {
            check.set_checked(true);
        }
        st(|s| s.consent_checked = true);
    }
    if v.get("save").and_then(|c| c.as_bool()) == Some(true) {
        save();
    } else if v.get("revoke").and_then(|c| c.as_bool()) == Some(true) {
        action("revoke", None);
    } else if v.get("confirm").and_then(|c| c.as_bool()) == Some(true) {
        action("revoke-confirm", None);
    } else if v.get("close").and_then(|c| c.as_bool()) == Some(true)
        || v.get("cancel").and_then(|c| c.as_bool()) == Some(true)
    {
        close();
    }
}

fn expose_hooks(window: &web_sys::Window) {
    let form = Closure::<dyn FnMut(String) -> bool>::new(|raw: String| {
        let Ok((scope, choice)) = serde_json::from_str::<(u32, Option<(u8, f64)>)>(&raw) else {
            return false;
        };
        let now = js_sys::Date::now();
        if choice.is_some_and(|(level, expiry)| {
            level > 100 || expiry <= now || expiry > now + 43_200_000.
        }) {
            return false;
        }
        st(|s| {
            if s.scope != scope || !s.open || s.uid.is_none() {
                return false;
            }
            s.form = choice;
            true
        })
    });
    let _ = js_sys::Reflect::set(window, &"pyren3dForm".into(), form.as_ref());
    form.forget();
    let apply = Closure::<dyn FnMut(String) -> bool>::new(|raw: String| {
        let Ok((scope, days)) = serde_json::from_str::<(u32, Vec<[u32; 3]>)>(&raw) else {
            return false;
        };
        let Some(effect) = Downhill::from_days(&days, 0) else {
            return false;
        };
        st(|s| {
            if scope != s.scope || !s.open || s.uid.is_none() {
                return false;
            }
            // Changing the profile version would end a run already underway.
            s.history = (!days.is_empty()).then(|| History {
                days,
                since_ms: js_sys::Date::now(),
                age: 0,
                effect,
            });
            true
        })
    });
    let _ = js_sys::Reflect::set(window, &"pyren3dDownhill".into(), apply.as_ref());
    apply.forget();
    let replay = Closure::<dyn FnMut(String) -> String>::new(|raw: String| {
        use pyren3d_terrain::physio::calibration::{reference, Window};
        let profile = st(|s| s.open.then(|| s.draft.validate(true).ok()).flatten());
        let Some(profile) = profile else {
            return "null".into();
        };
        let Ok((rows, scores)) =
            serde_json::from_str::<(Vec<Window>, std::collections::BTreeMap<String, u8>)>(&raw)
        else {
            return "null".into();
        };
        if rows.len() > 120 * 480 {
            return "null".into();
        }
        serde_json::json!({"rest":profile.hr_rest,"max":profile.hr_max,"predictions":reference(&profile,&rows,&scores)}).to_string()
    });
    let _ = js_sys::Reflect::set(window, &"pyren3dReplay".into(), replay.as_ref());
    replay.forget();
    let info = Closure::<dyn FnMut() -> String>::new(info_json);
    let _ = js_sys::Reflect::set(window, &"pyren3dProfilInfo".into(), info.as_ref());
    info.forget();
    let open_hook = Closure::<dyn FnMut(JsValue)>::new(|source: JsValue| {
        if inline() && is_open() {
            paint();
        } else if source.as_string().as_deref() == Some("course")
            && !inline()
            // A pending account read is not proof of an empty profile.
            && st(|s| {
                active_of(s).is_none()
                    && (s.uid.is_none() || matches!(s.server_state, Server::Loaded | Server::Failed))
            })
        {
            open_with(Draft::default(), Opening::CourseSetup);
        } else {
            open();
        }
    });
    let _ = js_sys::Reflect::set(window, &"pyren3dProfilOpen".into(), open_hook.as_ref());
    open_hook.forget();
    let close_hook = Closure::<dyn FnMut()>::new(|| {
        if inline() && is_open() {
            close();
        }
    });
    let _ = js_sys::Reflect::set(
        window,
        &"pyren3dProfilLeaveSheet".into(),
        close_hook.as_ref(),
    );
    close_hook.forget();
    let set = Closure::<dyn FnMut(JsValue)>::new(debug_set);
    let _ = js_sys::Reflect::set(window, &"pyren3dProfilSet".into(), set.as_ref());
    set.forget();
}
