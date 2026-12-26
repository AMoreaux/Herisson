//! « Sac et alimentation » (US-28): the articles the runner packs (typed by
//! the user from the packaging — no catalogue, no invented value), the Sac
//! and its totals, the gut pool of the Réaliste ([`Fuel`]), the reminder,
//! the account row and the intake used by the US-27 badge. Pure, native.
//!
//! **Absorption (parameters `alimentation` of `modele-physio.v1.json`).**
//! Eating one portion puts its carbohydrates `g` in a gut pool. Passe
//! réalisme ([`passed_share`], `notes.alimentation_courbe`): nothing of a
//! portion passes before 5 min, its passing rate ramps up linearly until
//! 15 min then stays constant until all has passed, after
//! `1 200 s + 20 s/g` bounded to 30–45 min (closed form, exact whatever the
//! step). What has passed leaves the pool at most at the availability caps
//! (hypothesis built on the published landmarks, Jeukendrup 2014; Thomas,
//! Erdman and Burke 2016, ACSM); the rest waits in the gut (« Digestion
//! chargée » above `seuil_digestion_g`, [`Fuel::digestion_loaded`]):
//! * 60 g/h for glucose-only portions, 90 g/h total with glucose + fructose.
//!   The planning threshold does not delay absorption of mixed portions.
//!
//! Absorption feeds the engine's post-absorption pool. Only the share
//! oxidized on this step offsets carbohydrate demand. Glycogen never rises.
//! The simulation does not distinguish muscle from liver glycogen.
//!
//! Conservation: `eaten = absorbed + pending + expelled` (grams).
//! The curve uses effective transit time, adjusted for product form,
//! effort, heat and digestive load by [`super::nutrition`].
//!
//! US-29 « Hydratation »: the water containers join the Sac
//! ([`Sac::contenants`], [`super::hydratation::Contenant`]); water (1 kg/L)
//! and empty containers add in [`Sac::mass_g`]; « Boire » and « Remplir »
//! are buttons of the Sac (no new key). In the Réaliste the LIVE carried
//! mass — food left ([`Fuel::carried_g`]) + water left + empty containers —
//! feeds `Modifiers::carried_kg` (`Realiste::mods_now`); an empty Sac gives
//! 0 and the US-25 step bit for bit.
//!
//! US-31 « Vêtements »: the clothing layers join the Sac ([`Sac::vetements`],
//! [`super::thermique::Couche`]); every layer, worn or packed, is carried: its
//! mass adds in [`Sac::mass_g`] and in the live carried mass
//! (`Realiste::mods_now`). The account row has its own column
//! ([`CLOTHING_COLUMN`], migration `20261211220000_vetements.sql`); a table
//! without it keeps the layers on this device only. No layer: the US-29 Sac
//! bit for bit.
//!
//! Food items are not health data: no consent step (unlike the US-25
//! profile). Nothing of the Sac or the intake is ever broadcast (US-24).

use serde::{Deserialize, Serialize};

use super::hydratation::{sanitise_contenants, Contenant};
use super::params::Alimentation;
use super::profile::parse_number;
use super::thermique::{sanitise_couches, Couche};
use crate::catalogue::copie::Copie;

/// Visitor's copy (and the account's local copy), `localStorage`.
pub const LOCAL_KEY: &str = "pyren3d.sac.v1";
pub const LOCAL_VERSION: u32 = 1;
/// Limits of an article (the form, the load and the migration agree).
pub const NAME_MAX_CHARS: usize = 40;
pub const CARBS_MAX_G: f64 = 200.0;
pub const MASS_MIN_G: f64 = 1.0;
pub const MASS_MAX_G: f64 = 2_000.0;
pub const QTY_MAX: u32 = 99;
pub const MAX_ARTICLES: usize = 30;
/// « Durée prévue (h) ».
pub const DURATION_MIN_H: f64 = 0.25;
pub const DURATION_MAX_H: f64 = 48.0;

/// Which carbohydrates a portion contains (read on the packaging).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CarbKind {
    #[default]
    Glucose,
    GlucoseFructose,
}

impl CarbKind {
    pub fn key(self) -> &'static str {
        match self {
            CarbKind::Glucose => "glucose",
            CarbKind::GlucoseFructose => "glucose_fructose",
        }
    }

    pub fn parse(key: &str) -> Option<Self> {
        match key {
            "glucose" => Some(CarbKind::Glucose),
            "glucose_fructose" => Some(CarbKind::GlucoseFructose),
            _ => None,
        }
    }

    /// « glucose seul », « glucose + fructose ».
    pub fn label(self) -> &'static str {
        match self {
            CarbKind::Glucose => "glucose seul",
            CarbKind::GlucoseFructose => "glucose + fructose",
        }
    }

    pub fn multi(self) -> bool {
        self == CarbKind::GlucoseFructose
    }
}

/// One article of the Sac, as typed by the user.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Article {
    pub nom: String,
    pub glucides_g_par_portion: f64,
    pub kind: CarbKind,
    pub masse_g_par_portion: f64,
    pub quantite: u32,
    /// US-38: the copy of a catalogue entry (`origine`, `reference`,
    /// `modifie`); absent in Sacs saved before (« Personnalisé »).
    #[serde(flatten)]
    pub copie: Copie,
}

/// Fields of the article form.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ArticleField {
    Nom,
    Glucides,
    Masse,
    Quantite,
}

impl ArticleField {
    pub const ALL: [ArticleField; 4] = [
        ArticleField::Nom,
        ArticleField::Glucides,
        ArticleField::Masse,
        ArticleField::Quantite,
    ];

    /// Element id of the input.
    pub fn id(self) -> &'static str {
        match self {
            ArticleField::Nom => "sac-f-nom",
            ArticleField::Glucides => "sac-f-glu",
            ArticleField::Masse => "sac-f-masse",
            ArticleField::Quantite => "sac-f-qte",
        }
    }

    pub fn from_id(id: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|f| f.id() == id)
    }
}

pub const ERR_NAME: &str = "Nom requis, 40 caractères au plus.";
pub const ERR_CARBS: &str = "Glucides par portion : de 0 à 200 g.";
pub const ERR_MASS: &str = "Masse par portion : de 1 à 2 000 g.";
pub const ERR_QTY: &str = "Quantité : un nombre entier de 1 à 99.";
pub const ERR_DURATION: &str = "Durée prévue : de 0,25 à 48 h.";
pub const ERR_FULL: &str = "Le sac contient déjà 30 articles.";

impl Article {
    /// The errors of an article (empty when valid).
    pub fn errors(&self) -> Vec<(ArticleField, &'static str)> {
        let mut out = Vec::new();
        let name = self.nom.trim();
        if name.is_empty() || name.chars().count() > NAME_MAX_CHARS {
            out.push((ArticleField::Nom, ERR_NAME));
        }
        let g = self.glucides_g_par_portion;
        if !(g.is_finite() && (0.0..=CARBS_MAX_G).contains(&g)) {
            out.push((ArticleField::Glucides, ERR_CARBS));
        }
        let m = self.masse_g_par_portion;
        if !(m.is_finite() && (MASS_MIN_G..=MASS_MAX_G).contains(&m)) {
            out.push((ArticleField::Masse, ERR_MASS));
        }
        if !(1..=QTY_MAX).contains(&self.quantite) {
            out.push((ArticleField::Quantite, ERR_QTY));
        }
        out
    }

    pub fn is_valid(&self) -> bool {
        self.errors().is_empty()
    }

    /// Carbohydrates of all its portions, g.
    pub fn carbs_g(&self) -> f64 {
        self.glucides_g_par_portion * f64::from(self.quantite)
    }

    pub fn mass_g(&self) -> f64 {
        self.masse_g_par_portion * f64::from(self.quantite)
    }
}

/// The article form, as typed (decimal comma accepted).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct ArticleDraft {
    pub nom: String,
    pub glucides: String,
    pub kind: CarbKind,
    pub masse: String,
    pub quantite: String,
}

impl ArticleDraft {
    pub fn from_article(a: &Article) -> Self {
        let num = |x: f64| {
            if x.fract() == 0.0 {
                format!("{x:.0}")
            } else {
                format!("{x}").replace('.', ",")
            }
        };
        Self {
            nom: a.nom.clone(),
            glucides: num(a.glucides_g_par_portion),
            kind: a.kind,
            masse: num(a.masse_g_par_portion),
            quantite: a.quantite.to_string(),
        }
    }

    pub fn set(&mut self, field: ArticleField, value: &str) {
        let slot = match field {
            ArticleField::Nom => &mut self.nom,
            ArticleField::Glucides => &mut self.glucides,
            ArticleField::Masse => &mut self.masse,
            ArticleField::Quantite => &mut self.quantite,
        };
        *slot = value.to_string();
    }

    pub fn get(&self, field: ArticleField) -> &str {
        match field {
            ArticleField::Nom => &self.nom,
            ArticleField::Glucides => &self.glucides,
            ArticleField::Masse => &self.masse,
            ArticleField::Quantite => &self.quantite,
        }
    }

    /// The article, or every error. Nothing is filled in for the user.
    pub fn validate(&self) -> Result<Article, Vec<(ArticleField, &'static str)>> {
        let num = |t: &str| parse_number(t).ok().flatten();
        let qty = self
            .quantite
            .trim()
            .parse::<u32>()
            .ok()
            .or_else(|| {
                num(&self.quantite)
                    .filter(|q| q.fract() == 0.0 && *q >= 0.0 && *q <= 1e6)
                    .map(|q| q as u32)
            })
            .unwrap_or(0);
        let article = Article {
            nom: self.nom.trim().to_string(),
            glucides_g_par_portion: num(&self.glucides).unwrap_or(f64::NAN),
            kind: self.kind,
            masse_g_par_portion: num(&self.masse).unwrap_or(f64::NAN),
            quantite: qty,
            copie: Default::default(),
        };
        let errors = article.errors();
        if errors.is_empty() {
            Ok(article)
        } else {
            Err(errors)
        }
    }
}

/// « Durée prévue (h) » typed: `Ok(None)` when empty.
pub fn parse_duration_h(text: &str) -> Result<Option<f64>, &'static str> {
    match parse_number(text) {
        Ok(None) => Ok(None),
        Ok(Some(h)) if (DURATION_MIN_H..=DURATION_MAX_H).contains(&h) => Ok(Some(h)),
        _ => Err(ERR_DURATION),
    }
}

fn valid_duration(h: Option<f64>) -> Option<f64> {
    h.filter(|h| h.is_finite() && (DURATION_MIN_H..=DURATION_MAX_H).contains(h))
}

/// The Sac: empty by default, the reminder on.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Sac {
    pub articles: Vec<Article>,
    pub rappel_actif: bool,
    pub duree_prevue_h: Option<f64>,
    /// US-29: the Eau column (empty in Sacs saved before).
    #[serde(default)]
    pub contenants: Vec<Contenant>,
    /// US-31: the Vêtements column (empty in Sacs saved before).
    #[serde(default)]
    pub vetements: Vec<Couche>,
}

impl Default for Sac {
    fn default() -> Self {
        Self {
            articles: Vec::new(),
            rappel_actif: true,
            duree_prevue_h: None,
            contenants: Vec::new(),
            vetements: Vec::new(),
        }
    }
}

/// Articles from untrusted JSON: invalid ones are dropped, at most
/// [`MAX_ARTICLES`].
fn sanitise_articles(value: Option<&serde_json::Value>) -> Vec<Article> {
    value
        .and_then(|v| v.as_array())
        .map(|items| {
            items
                .iter()
                .filter_map(|item| serde_json::from_value::<Article>(item.clone()).ok())
                .map(|mut a| {
                    a.nom = a.nom.trim().to_string();
                    a
                })
                .filter(Article::is_valid)
                .take(MAX_ARTICLES)
                .collect()
        })
        .unwrap_or_default()
}

impl Sac {
    pub fn is_empty(&self) -> bool {
        self.articles.is_empty()
    }

    /// Same as the default (nothing worth storing in an account).
    pub fn is_default(&self) -> bool {
        *self == Sac::default()
    }

    /// Carbohydrates packed, g.
    pub fn carbs_g(&self) -> f64 {
        self.articles.iter().map(Article::carbs_g).sum()
    }

    /// Mass of the Sac at the start, g: food, and (US-29) the water at the
    /// start (1 kg/L) with the empty containers, and (US-31) every clothing
    /// layer, worn or packed.
    pub fn mass_g(&self) -> f64 {
        self.articles.iter().map(Article::mass_g).sum::<f64>()
            + self
                .contenants
                .iter()
                .map(Contenant::mass_start_g)
                .sum::<f64>()
            + self.clothing_mass_g()
    }

    /// US-31: the clothing layers, worn or packed, g.
    pub fn clothing_mass_g(&self) -> f64 {
        self.vetements.iter().map(|c| c.masse_g).sum()
    }

    /// US-31: adds a layer (validated); `Err` when full or invalid.
    pub fn add_couche(&mut self, c: Couche) -> Result<(), &'static str> {
        if self.vetements.len() >= super::thermique::MAX_COUCHES {
            return Err(super::thermique::ERR_FULL);
        }
        if !c.is_valid() {
            return Err(super::thermique::ERR_NAME);
        }
        self.vetements.push(c);
        Ok(())
    }

    /// US-29: water carried at the start, L.
    pub fn water_start_l(&self) -> f64 {
        self.contenants.iter().map(Contenant::water_start_l).sum()
    }

    /// US-29: adds a container (validated); `Err` when full or invalid.
    pub fn add_contenant(&mut self, c: Contenant) -> Result<(), &'static str> {
        if self.contenants.len() >= super::hydratation::MAX_CONTENANTS {
            return Err(super::hydratation::ERR_FULL);
        }
        if !c.is_valid() {
            return Err(super::hydratation::ERR_NAME);
        }
        self.contenants.push(c);
        Ok(())
    }

    /// Some glucose + fructose portion is packed.
    pub fn has_multi(&self) -> bool {
        self.articles.iter().any(|a| a.kind.multi())
    }

    /// Adds an article (validated); `Err` when full or invalid.
    pub fn add(&mut self, a: Article) -> Result<(), &'static str> {
        if self.articles.len() >= MAX_ARTICLES {
            return Err(ERR_FULL);
        }
        if !a.is_valid() {
            return Err(ERR_NAME);
        }
        self.articles.push(a);
        Ok(())
    }

    pub fn to_local_json(&self) -> String {
        serde_json::json!({
            "version": LOCAL_VERSION,
            "articles": self.articles,
            "rappel_actif": self.rappel_actif,
            "duree_prevue_h": valid_duration(self.duree_prevue_h),
            "contenants": self.contenants,
            "vetements": self.vetements,
        })
        .to_string()
    }

    /// Sanitising load: invalid articles dropped, unknown fields ignored, a
    /// broken text or another version gives `None`.
    pub fn from_local_json(text: &str) -> Option<Sac> {
        let v: serde_json::Value = serde_json::from_str(text).ok()?;
        if v.get("version").and_then(|x| x.as_u64()) != Some(u64::from(LOCAL_VERSION)) {
            return None;
        }
        Some(Self::from_value(&v))
    }

    fn from_value(v: &serde_json::Value) -> Sac {
        Sac {
            articles: sanitise_articles(v.get("articles")),
            rappel_actif: v
                .get("rappel_actif")
                .and_then(|x| x.as_bool())
                .unwrap_or(true),
            duree_prevue_h: valid_duration(v.get("duree_prevue_h").and_then(|x| x.as_f64())),
            contenants: sanitise_contenants(v.get("contenants")),
            vetements: sanitise_couches(v.get("vetements")),
        }
    }
}

/// One row of `public.sac` (`supabase/migrations/20261211170000_sac.sql`);
/// column names match (a unit test checks them). `updated_at` is the
/// table's (trigger).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SacRow {
    pub user_id: String,
    pub articles: Vec<Article>,
    pub rappel_actif: bool,
    pub duree_prevue_h: Option<f64>,
    /// US-29 (`20261211200000_hydratation.sql`).
    #[serde(default)]
    pub contenants: Vec<Contenant>,
    /// US-31 (`20261211220000_vetements.sql`, nullable).
    #[serde(default)]
    pub vetements: Vec<Couche>,
}

/// The US-29 column of the row: left out of the request when the account's
/// table does not have it yet (the food is still saved).
pub const WATER_COLUMN: &str = "contenants";

/// The US-31 column of the row: left out of the request when the account's
/// table does not have it yet (food and water are still saved).
pub const CLOTHING_COLUMN: &str = "vetements";

/// The failure says a column of the request is missing from the table
/// (PostgREST `PGRST204`, « Could not find the 'x' column of 't' in the
/// schema cache », or Postgres `42703`).
pub fn missing_column(code: Option<&str>, message: &str, column: &str) -> bool {
    matches!(code, Some("PGRST204") | Some("42703")) && message.contains(column)
}

impl SacRow {
    pub fn new(user_id: &str, sac: &Sac) -> Self {
        Self {
            user_id: user_id.to_string(),
            articles: sac.articles.clone(),
            rappel_actif: sac.rappel_actif,
            duree_prevue_h: valid_duration(sac.duree_prevue_h),
            contenants: sac.contenants.clone(),
            vetements: sac.vetements.clone(),
        }
    }

    /// The row as JSON; `with_water: false` leaves `contenants` out (and
    /// `vetements`, which comes in a later migration).
    pub fn to_json(&self, with_water: bool) -> serde_json::Value {
        self.to_json_with(with_water, with_water)
    }

    /// The row as JSON, each later column only when the table has it.
    pub fn to_json_with(&self, with_water: bool, with_clothing: bool) -> serde_json::Value {
        let mut v = serde_json::to_value(self).unwrap_or_default();
        if let Some(o) = v.as_object_mut() {
            if !with_water {
                o.remove(WATER_COLUMN);
            }
            if !with_clothing {
                o.remove(CLOTHING_COLUMN);
            }
        }
        v
    }

    /// The Sac of a row read back, sanitised like the local copy.
    pub fn sac_from_json(value: &serde_json::Value) -> Option<Sac> {
        value.as_object()?;
        Some(Sac::from_value(value))
    }
}

/// At sign-in, once the row was read.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SignIn {
    /// The account's Sac is used (and copied locally).
    UseServer,
    /// No row yet: the local Sac is stored in the account (food only, no
    /// consent needed).
    UploadLocal,
    Nothing,
}

pub fn on_sign_in(has_row: bool, local: &Sac) -> SignIn {
    if has_row {
        SignIn::UseServer
    } else if !local.is_default() {
        SignIn::UploadLocal
    } else {
        SignIn::Nothing
    }
}

/// O opens or closes the Sac, in every mode; ignored when repeated, in a
/// text field, or with Ctrl, Alt or Meta.
pub fn key_toggles_sac(
    code: &str,
    repeat: bool,
    ctrl: bool,
    meta: bool,
    alt: bool,
    in_text: bool,
) -> bool {
    code == "KeyO" && !repeat && !ctrl && !meta && !alt && !in_text
}

/// Planned intake, g/h, with a known duration and packed carbohydrates.
pub fn planned_g_per_h(carbs_g: f64, duration_h: Option<f64>) -> Option<f64> {
    let h = duration_h.filter(|h| *h > 0.0 && h.is_finite())?;
    if carbs_g > 0.0 {
        Some(carbs_g / h)
    } else {
        None
    }
}

/// Passe réalisme: the intake the autoplay and the ghost aim at, g/h, for
/// `carbs_g` packed and a run of `duration_h` (`notes.alimentation_plan`):
/// `min(carbs / duration, cap)`, the cap being 0 below `plan_court_h`
/// (45 min), `plan_moyen_g_h` (30 g/h) below `plan_moyen_h` (1 h 15), 60 g/h
/// beyond, 90 g/h from `seuil_multi_h` (2,5 h) with glucose + fructose
/// portions. `None`: no plan (nothing packed, no duration, or too short).
/// Fixes the « Sac vide » of short runs (the whole Sac divided by 10 min).
pub fn autoplay_plan_g_h(
    a: &Alimentation,
    carbs_g: f64,
    duration_h: Option<f64>,
    multi: bool,
) -> Option<f64> {
    let h = duration_h.filter(|h| *h > 0.0 && h.is_finite())?;
    if !(carbs_g > 0.0 && carbs_g.is_finite()) {
        return None;
    }
    let cap = if h < a.plan_court_h {
        0.0
    } else if h < a.plan_moyen_h {
        a.plan_moyen_g_h.min(a.plafond_glucose_g_h)
    } else if multi && h >= a.seuil_multi_h {
        a.plafond_multi_g_h
    } else {
        a.plafond_glucose_g_h
    };
    let g = (carbs_g / h).min(cap);
    (g > 0.0).then_some(g)
}

/// Share of a portion of `g` grams passed (available to absorb) `since_s`
/// seconds after it was eaten (passe réalisme): 0 before
/// `absorption_debut_s`, quadratic during the ramp to `absorption_pic_s`,
/// then linear until 1.
pub fn passed_share(a: &Alimentation, g: f64, since_s: f64) -> f64 {
    let t0 = a.absorption_debut_s.max(0.0);
    let t1 = a.absorption_pic_s.max(t0);
    let total = (a.absorption_duree_base_s + a.absorption_duree_par_g_s * g.max(0.0))
        .clamp(a.absorption_duree_min_s, a.absorption_duree_max_s)
        .max(t1 + 1.0);
    // Rate r on the plateau: ramp area r (t1 − t0) / 2 + r (total − t1) = 1.
    let r = 1.0 / (0.5 * (t1 - t0) + (total - t1));
    if since_s <= t0 {
        0.0
    } else if since_s <= t1 {
        r * (since_s - t0).powi(2) / (2.0 * (t1 - t0).max(1e-9))
    } else {
        (r * (0.5 * (t1 - t0) + (since_s - t1))).min(1.0)
    }
}

/// The US-27 badge: a constant intake `min(60 g/h, carbs / duration)`,
/// starting after the absorption delay (see [`super::estimate::estimate_with_intake`]).
pub fn estimate_intake_g_per_h(a: &Alimentation, carbs_g: f64, duration_s: f64) -> f64 {
    if !(carbs_g > 0.0 && duration_s > 0.0 && duration_s.is_finite()) {
        return 0.0;
    }
    (carbs_g / (duration_s / 3_600.0)).min(a.plafond_glucose_g_h)
}

/// One portion in the gut.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
struct Pending {
    /// Effective transit time, distinct from the race clock.
    progress_s: f64,
    portion: super::nutrition::Portion,
    original_g: f64,
    /// Its carbohydrates, g.
    g: f64,
    /// Passed so far (available to absorb, or absorbed), g.
    passed_g: f64,
    /// Not absorbed yet, g.
    left_g: f64,
    multi: bool,
}

impl Pending {
    /// Passed and waiting for the absorption caps, g.
    fn ready_g(&self) -> f64 {
        (self.left_g - (self.g - self.passed_g)).max(0.0)
    }
}

/// What the run carries of one article (the run's stock, not the saved
/// preparation).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct StockItem {
    pub portion: super::nutrition::Portion,
    pub nom: String,
    pub glucides_g: f64,
    pub kind: CarbKind,
    pub masse_g: f64,
    pub packed: u32,
    pub left: u32,
}

/// The run's food: stock, gut pool, intake clock and reminder. Ticks with
/// the session (pauses excluded).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Fuel {
    // Race mode pools water. Adventure assigns each prepared dose to a
    // stable inventory ID, independent of the order of hydration rows.
    mix: Option<(usize, f64)>,
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub(crate) drinks: std::collections::BTreeMap<String, (usize, f64)>,
    pub caffeine_mg: f64,
    pub caffeine_ingested_mg: f64,
    pub minerals_absorbed: super::nutrition::Minerals,
    pub expelled_g: f64,
    pub stock: Vec<StockItem>,
    pool: Vec<Pending>,
    /// Session time, pauses excluded, s.
    pub clock_s: f64,
    pub eaten_g: f64,
    pub absorbed_g: f64,
    /// Absorbed last tick, g/h.
    pub rate_g_h: f64,
    /// Cap in use last tick, g/h.
    pub cap_g_h: f64,
    /// Session time since the last intake (or the start), s.
    pub since_intake_s: f64,
    pub portions: u32,
    reminders: u32,
    pub reminder_enabled: bool,
    /// Set by a tick when the reminder is due, until taken.
    reminder_due: bool,
}

impl Default for Fuel {
    fn default() -> Self {
        Self {
            mix: None,
            drinks: Default::default(),
            caffeine_mg: 0.,
            caffeine_ingested_mg: 0.,
            minerals_absorbed: Default::default(),
            expelled_g: 0.,
            stock: Vec::new(),
            pool: Vec::new(),
            clock_s: 0.0,
            eaten_g: 0.0,
            absorbed_g: 0.0,
            rate_g_h: 0.0,
            cap_g_h: 0.0,
            since_intake_s: 0.0,
            portions: 0,
            reminders: 0,
            reminder_enabled: true,
            reminder_due: false,
        }
    }
}

impl Fuel {
    /// The run's stock from the Sac (and its reminder setting).
    pub fn load(&mut self, sac: &Sac) {
        self.stock = sac
            .articles
            .iter()
            .map(|a| StockItem {
                portion: super::nutrition::Portion::of(a),
                nom: a.nom.clone(),
                glucides_g: a.glucides_g_par_portion,
                kind: a.kind,
                masse_g: a.masse_g_par_portion,
                packed: a.quantite,
                left: a.quantite,
            })
            .collect();
        self.reminder_enabled = sac.rappel_actif;
    }

    /// The Sac (the preparation) changed during the run: the reminder
    /// setting always follows it (switched off, a due reminder is dropped);
    /// the stock too as long as nothing was eaten.
    pub fn follow(&mut self, sac: &Sac) {
        if self.untouched() {
            self.load(sac);
        } else {
            self.reminder_enabled = sac.rappel_actif;
        }
        if !self.reminder_enabled {
            self.reminder_due = false;
        }
    }

    /// Nothing eaten yet this session (the preparation may still change the
    /// run's stock).
    pub fn untouched(&self) -> bool {
        self.portions == 0
    }

    /// A new session: full stock, empty pool, clocks at zero.
    pub fn reset(&mut self) {
        for s in &mut self.stock {
            s.left = s.packed;
        }
        let stock = std::mem::take(&mut self.stock);
        let enabled = self.reminder_enabled;
        *self = Fuel {
            stock,
            reminder_enabled: enabled,
            ..Fuel::default()
        };
    }

    /// Dissolved carbohydrate still carried, excluding previous sips.
    fn doses(&self) -> impl Iterator<Item = (usize, f64)> + '_ {
        self.mix.into_iter().chain(self.drinks.values().copied())
    }

    pub(crate) fn dose_carbs_g(&self, (index, litres): (usize, f64)) -> f64 {
        let item = &self.stock[index];
        item.glucides_g * litres / item.portion.dilution_l
    }

    pub fn mixed_carbs_g(&self) -> f64 {
        self.doses()
            .fold(0., |total, dose| total + self.dose_carbs_g(dose))
    }

    pub fn mix_left_l(&self) -> f64 {
        // An empty f64 sum produces -0.0, unlike a JSON round trip in the race client.
        self.doses().fold(0., |total, (_, litres)| total + litres)
    }

    pub(crate) fn bind_drink(&mut self, id: &str) {
        if let Some(dose) = self.mix.take() {
            self.drinks.insert(id.to_owned(), dose);
        }
    }

    // Equivalent litres at the original dilution stay constant on refill.
    pub(crate) fn sip_bottle(&mut self, id: &str, litres: f64, before: f64) {
        if let Some(&(i, left)) = self.drinks.get(id) {
            let taken = left * (litres / before).min(1.);
            self.ingest_dose(i, taken);
            if left - taken <= 1e-9 {
                self.drinks.remove(id);
            } else {
                self.drinks.get_mut(id).unwrap().1 = left - taken;
            }
        } else {
            self.sip_mix(litres);
        }
    }

    pub fn prepare(&mut self, i: usize, water_l: f64) -> Result<(), &'static str> {
        if self.mix.is_some() {
            return Err("Termine la boisson préparée avant la suivante.");
        }
        let s = self
            .stock
            .get_mut(i)
            .filter(|s| s.left > 0 && s.portion.dilution_l > 0.)
            .ok_or("Dose indisponible.")?;
        if water_l + 1e-9 < s.portion.dilution_l {
            return Err("Eau insuffisante pour diluer cette dose.");
        }
        s.left -= 1;
        self.mix = Some((i, s.portion.dilution_l));
        self.portions += 1;
        Ok(())
    }
    pub fn sip_mix(&mut self, litres: f64) {
        let Some((i, left)) = self.mix else {
            return;
        };
        self.ingest_dose(i, litres.clamp(0., left));
        self.mix = (left - litres > 1e-9).then_some((i, left - litres));
    }
    fn ingest_dose(&mut self, i: usize, litres: f64) {
        let s = &self.stock[i];
        let mut portion = s.portion;
        let fraction = litres / portion.dilution_l;
        if fraction <= 0. {
            return;
        }
        portion.minerals.sodium_mg *= fraction;
        portion.minerals.potassium_mg *= fraction;
        portion.caffeine_mg *= fraction;
        self.ingest(s.glucides_g * fraction, s.kind, portion);
        self.portions -= 1;
    }
    pub fn carried_g(&self) -> f64 {
        let dissolved = self
            .doses()
            .map(|(i, l)| self.stock[i].masse_g * l / self.stock[i].portion.dilution_l)
            .sum::<f64>();
        dissolved
            + self
                .stock
                .iter()
                .map(|s| s.masse_g * f64::from(s.left))
                .sum::<f64>()
    }

    /// Grams eaten, not yet absorbed (the hatched zone).
    pub fn pending_g(&self) -> f64 {
        self.pool.iter().map(|p| p.left_g).sum()
    }

    /// Of which not passed yet (still on its absorption curve).
    pub fn waiting_g(&self) -> f64 {
        self.pool.iter().map(|p| (p.g - p.passed_g).max(0.0)).sum()
    }

    /// Passe réalisme: « Digestion chargée » — more than `seuil_digestion_g`
    /// eaten and not absorbed yet.
    pub fn digestion_loaded(&self, a: &Alimentation) -> bool {
        self.pending_g() > a.seuil_digestion_g
    }

    /// Eats one portion of `g` grams now.
    /// (`_a`: the absorption curve is read at each tick, passe réalisme.)
    pub fn eat_grams(&mut self, _a: &Alimentation, g: f64, kind: CarbKind) {
        self.ingest(g, kind, Default::default());
    }

    /// Remove only material still in the stomach. Already passed grams,
    /// including material queued at the absorption cap, stay available.
    pub(super) fn expel_unpassed(&mut self, share: f64) -> f64 {
        let mut expelled = 0.;
        for p in &mut self.pool {
            let removed = (p.g - p.passed_g).max(0.) * share.clamp(0., 1.);
            p.g -= removed;
            p.left_g -= removed;
            expelled += removed;
        }
        self.expelled_g += expelled;
        expelled
    }

    pub fn ingest(&mut self, g: f64, kind: CarbKind, portion: super::nutrition::Portion) {
        self.portions += 1;
        if !(g > 0.0 && g.is_finite()) {
            return;
        }
        self.caffeine_ingested_mg += portion.caffeine_mg;
        self.pool.push(Pending {
            progress_s: 0.,
            original_g: g,
            portion,
            g,
            passed_g: 0.0,
            left_g: g,
            multi: kind.multi(),
        });
        self.eaten_g += g;
        self.since_intake_s = 0.0;
        self.reminders = 0;
        self.reminder_due = false;
    }

    /// « Manger » on stock item `i`: one portion. `Err` when none is left.
    pub fn eat(&mut self, _a: &Alimentation, i: usize) -> Result<f64, &'static str> {
        let item = self.stock.get_mut(i).ok_or("Article inconnu.")?;
        if item.left == 0 {
            return Err("Plus de portion de cet article.");
        }
        if item.portion.dilution_l > 0. {
            return Err("Dilue cette dose dans l’eau du sac.");
        }
        item.left -= 1;
        let (g, kind, portion) = (item.glucides_g, item.kind, item.portion);
        self.ingest(g, kind, portion);
        Ok(g)
    }

    /// Takes the reminder event (true once per due reminder).
    pub fn take_reminder(&mut self) -> bool {
        std::mem::take(&mut self.reminder_due)
    }

    pub fn reminder_due(&self) -> bool {
        self.reminder_due
    }

    /// One unpaused frame of `dt` s: the absorbed rate, g/h (0 exactly when
    /// the pool is empty). No allocation.
    pub fn tick(&mut self, a: &Alimentation, dt: f64) -> f64 {
        self.tick_transit(a, dt, 1.)
    }

    pub(crate) fn tick_transit(&mut self, a: &Alimentation, dt: f64, transit: f64) -> f64 {
        if !(dt > 0.0 && dt.is_finite()) {
            return 0.0;
        }
        let t0 = self.clock_s;
        let t1 = t0 + dt;
        self.clock_s = t1;
        self.since_intake_s += dt;
        if a.rappel_s > 0.0 {
            let n = (self.since_intake_s / a.rappel_s).floor() as u32;
            if n > self.reminders {
                self.reminders = n;
                if self.reminder_enabled {
                    self.reminder_due = true;
                }
            }
        }
        // Effective mass, not plasma concentration. Elimination continues
        // at rest and after the last carbohydrate has been absorbed.
        self.caffeine_mg *= (-std::f64::consts::LN_2 * dt / 18000.).exp();
        self.cap_g_h = a.plafond_glucose_g_h;
        if self.pool.is_empty() {
            self.rate_g_h = 0.0;
            return 0.0;
        }
        // Passe réalisme: what each portion has passed by the end of the
        // step (closed form).
        for p in &mut self.pool {
            p.progress_s += dt * transit * p.portion.form.transit();
            let share = passed_share(a, p.original_g, p.progress_s);
            p.passed_g = p.passed_g.max(p.original_g * share).min(p.g);
        }
        let any_multi = self.pool.iter().any(|p| p.multi && p.ready_g() > 0.0);
        let cap = if any_multi {
            a.plafond_multi_g_h
        } else {
            a.plafond_glucose_g_h
        };
        let mut total = cap * dt / 3_600.0;
        let mut glucose = a.plafond_glucose_g_h * dt / 3_600.0;
        let mut fructose = a.plafond_multi_g_h * 0.45 * dt / 3600.;
        let mut absorbed = 0.0;
        for p in &mut self.pool {
            let ready = p.ready_g();
            if ready <= 0.0 || total <= 0.0 {
                continue;
            }
            let fast = p.multi;
            let own = if fast {
                a.plafond_multi_g_h
            } else {
                a.plafond_glucose_g_h
            };
            let mut take = ready.min(total).min(own * dt / 3_600.0);
            // Share the two transport budgets across all known ratios.
            // For an undeclared mixture retain the previous combined cap.
            let fraction = if fast {
                p.portion.glucose_fraction
            } else {
                Some(1.)
            };
            if let Some(g) = fraction {
                if g > 0. {
                    take = take.min(glucose / g);
                }
                if g < 1. {
                    take = take.min(fructose / (1. - g));
                }
                glucose = (glucose - take * g).max(0.);
                fructose = (fructose - take * (1. - g)).max(0.);
            }
            self.caffeine_mg += p.portion.caffeine_mg * take / p.original_g;
            self.minerals_absorbed
                .credit(p.portion.minerals, take / p.original_g);
            p.left_g -= take;
            total -= take;
            absorbed += take;
        }
        self.pool.retain(|p| p.left_g > 1e-12);
        self.absorbed_g += absorbed;
        self.cap_g_h = cap;
        self.rate_g_h = absorbed / dt * 3_600.0;
        self.rate_g_h
    }
}

#[cfg(test)]
mod tests {
    use super::super::params::Params;
    use super::*;

    fn a() -> &'static Alimentation {
        &Params::v1().alimentation
    }

    fn gel() -> Article {
        Article {
            nom: "Gel".into(),
            glucides_g_par_portion: 25.0,
            kind: CarbKind::GlucoseFructose,
            masse_g_par_portion: 32.0,
            quantite: 4,
            copie: Default::default(),
        }
    }

    fn barre() -> Article {
        Article {
            nom: "Barre".into(),
            glucides_g_par_portion: 40.0,
            kind: CarbKind::Glucose,
            masse_g_par_portion: 55.0,
            quantite: 2,
            copie: Default::default(),
        }
    }

    #[test]
    fn article_validation_with_french_messages() {
        assert!(gel().is_valid());
        let mut bad = gel();
        bad.nom = "  ".into();
        bad.glucides_g_par_portion = 201.0;
        bad.masse_g_par_portion = 0.5;
        bad.quantite = 100;
        let e = bad.errors();
        assert_eq!(
            e,
            vec![
                (ArticleField::Nom, ERR_NAME),
                (ArticleField::Glucides, ERR_CARBS),
                (ArticleField::Masse, ERR_MASS),
                (ArticleField::Quantite, ERR_QTY),
            ]
        );
        let mut long = gel();
        long.nom = "x".repeat(41);
        assert!(!long.is_valid());
        long.nom = "é".repeat(40);
        assert!(long.is_valid(), "40 characters, not bytes");
        let mut zero = gel();
        zero.glucides_g_par_portion = 0.0;
        zero.quantite = 0;
        assert_eq!(zero.errors(), vec![(ArticleField::Quantite, ERR_QTY)]);
    }

    #[test]
    fn draft_parses_decimal_comma_and_reports_every_field() {
        let d = ArticleDraft {
            nom: " Gel ".into(),
            glucides: "22,5".into(),
            kind: CarbKind::GlucoseFructose,
            masse: "32".into(),
            quantite: "4".into(),
        };
        let a = d.validate().unwrap();
        assert_eq!(a.nom, "Gel");
        assert_eq!(a.glucides_g_par_portion, 22.5);
        assert_eq!(ArticleDraft::from_article(&a).glucides, "22,5");
        let empty = ArticleDraft::default().validate().unwrap_err();
        assert_eq!(empty.len(), 4, "nothing is filled in for the user");
        let mut q = d.clone();
        q.quantite = "2,5".into();
        assert_eq!(
            q.validate().unwrap_err(),
            vec![(ArticleField::Quantite, ERR_QTY)]
        );
    }

    #[test]
    fn empty_by_default_no_catalogue() {
        let s = Sac::default();
        assert!(s.is_empty() && s.rappel_actif && s.duree_prevue_h.is_none());
        assert_eq!((s.carbs_g(), s.mass_g()), (0.0, 0.0));
        assert!(s.is_default());
    }

    #[test]
    fn totals_and_mass() {
        let s = Sac {
            articles: vec![gel(), barre()],
            ..Sac::default()
        };
        assert_eq!(s.carbs_g(), 180.0);
        assert_eq!(s.mass_g(), 4.0 * 32.0 + 2.0 * 55.0);
        assert!(s.has_multi());
        assert_eq!(planned_g_per_h(180.0, Some(4.0)), Some(45.0));
        assert_eq!(planned_g_per_h(180.0, None), None);
        assert_eq!(planned_g_per_h(0.0, Some(4.0)), None);
    }

    #[test]
    fn local_json_round_trip_and_sanitising_load() {
        let s = Sac {
            articles: vec![gel(), barre()],
            rappel_actif: false,
            duree_prevue_h: Some(4.0),
            contenants: Vec::new(),
            vetements: Vec::new(),
        };
        assert_eq!(Sac::from_local_json(&s.to_local_json()), Some(s));
        let dirty = r#"{"version":1,"articles":[
            {"nom":"Gel","glucides_g_par_portion":25,"kind":"glucose_fructose","masse_g_par_portion":32,"quantite":4},
            {"nom":"","glucides_g_par_portion":25,"kind":"glucose","masse_g_par_portion":32,"quantite":1},
            {"nom":"Trop","glucides_g_par_portion":900,"kind":"glucose","masse_g_par_portion":32,"quantite":1},
            {"nom":"Type","glucides_g_par_portion":20,"kind":"maltodextrine","masse_g_par_portion":32,"quantite":1},
            {"nom":"Qté","glucides_g_par_portion":20,"kind":"glucose","masse_g_par_portion":32,"quantite":-3},
            "texte", 12, null],
            "rappel_actif":"oui","duree_prevue_h":99,"extra":1}"#;
        let s = Sac::from_local_json(dirty).unwrap();
        assert_eq!(s.articles, vec![gel()]);
        assert!(s.rappel_actif, "invalid flag: default");
        assert_eq!(s.duree_prevue_h, None, "out of range");
        assert_eq!(Sac::from_local_json("nope"), None);
        assert_eq!(Sac::from_local_json(r#"{"version":2}"#), None);
        let many = serde_json::json!({"version":1,"articles": vec![gel(); 40]});
        assert_eq!(
            Sac::from_local_json(&many.to_string())
                .unwrap()
                .articles
                .len(),
            MAX_ARTICLES
        );
        let mut full = Sac {
            articles: vec![gel(); MAX_ARTICLES],
            ..Sac::default()
        };
        assert_eq!(full.add(gel()), Err(ERR_FULL));
    }

    #[test]
    fn duration_field() {
        assert_eq!(parse_duration_h(""), Ok(None));
        assert_eq!(parse_duration_h("3,5"), Ok(Some(3.5)));
        assert_eq!(parse_duration_h("0,1"), Err(ERR_DURATION));
        assert_eq!(parse_duration_h("abc"), Err(ERR_DURATION));
    }

    #[test]
    fn row_matches_the_migration_columns() {
        let s = Sac {
            articles: vec![gel()],
            rappel_actif: true,
            duree_prevue_h: Some(4.0),
            contenants: Vec::new(),
            vetements: Vec::new(),
        };
        let row = SacRow::new("u1", &s);
        let value = serde_json::to_value(&row).unwrap();
        // US-29: `contenants` lives in the later migration; US-31:
        // `vetements` in the one after.
        let migration = concat!(
            include_str!("../../../../supabase/migrations/20261211170000_sac.sql"),
            include_str!("../../../../supabase/migrations/20261211200000_hydratation.sql"),
            include_str!("../../../../supabase/migrations/20261211220000_vetements.sql")
        );
        for key in value.as_object().unwrap().keys() {
            assert!(
                migration.contains(&format!("  {key} ")),
                "column {key} is missing from the migration"
            );
        }
        assert!(migration.contains("  updated_at "));
        assert!(migration.contains("enable row level security"));
        assert!(!migration.contains("to anon"));
        let article = &value["articles"][0];
        for key in [
            "nom",
            "glucides_g_par_portion",
            "kind",
            "masse_g_par_portion",
            "quantite",
        ] {
            assert!(article.get(key).is_some(), "{key}");
        }
        assert_eq!(article["kind"], "glucose_fructose");
        let mut back = value.clone();
        back["updated_at"] = "2026-12-11T17:00:00+00:00".into();
        assert_eq!(SacRow::sac_from_json(&back), Some(s));
        assert_eq!(SacRow::sac_from_json(&serde_json::Value::Null), None);
    }

    #[test]
    fn sign_in_plan() {
        let local = Sac {
            articles: vec![gel()],
            ..Sac::default()
        };
        assert_eq!(on_sign_in(true, &local), SignIn::UseServer);
        assert_eq!(on_sign_in(false, &local), SignIn::UploadLocal);
        assert_eq!(on_sign_in(false, &Sac::default()), SignIn::Nothing);
    }

    #[test]
    fn o_key_rules() {
        assert!(key_toggles_sac("KeyO", false, false, false, false, false));
        assert!(!key_toggles_sac("KeyO", true, false, false, false, false));
        assert!(!key_toggles_sac("KeyO", false, true, false, false, false));
        assert!(!key_toggles_sac("KeyO", false, false, true, false, false));
        assert!(!key_toggles_sac("KeyO", false, false, false, true, false));
        assert!(!key_toggles_sac("KeyO", false, false, false, false, true));
        assert!(!key_toggles_sac("KeyP", false, false, false, false, false));
        // O was free: no Trail key uses it.
        use crate::trail_mode::keys::{trail_key, SubMode};
        for sub in [SubMode::Replay, SubMode::FreeRun, SubMode::Realistic] {
            assert_eq!(trail_key("KeyO", sub), None);
        }
    }

    fn run(f: &mut Fuel, seconds: u32) -> f64 {
        let mut max = 0.0f64;
        for _ in 0..seconds {
            max = max.max(f.tick(a(), 1.0));
        }
        max
    }

    /// Passe réalisme: nothing before 5 min, a ramp until 15 min, a gel of
    /// 25 g fully passed after 30 min (no more all-or-nothing at 15 min).
    #[test]
    fn nothing_is_absorbed_during_the_first_5_min_then_progressively() {
        let mut f = Fuel::default();
        f.eat_grams(a(), 25.0, CarbKind::Glucose);
        assert_eq!(run(&mut f, 300), 0.0);
        assert_eq!(f.absorbed_g, 0.0);
        assert_eq!(f.pending_g(), 25.0);
        assert_eq!(f.waiting_g(), 25.0, "nothing passed yet");
        // At 10 min: started, well below the cap.
        let r10 = run(&mut f, 300);
        assert!(r10 > 0.0 && r10 < 60.0, "{r10}");
        let at10 = f.absorbed_g;
        assert!(at10 > 0.5 && at10 < 5.0, "{at10}");
        // At 15 min the ramp is over; the gel has passed after 30 min.
        run(&mut f, 300);
        let at15 = f.absorbed_g;
        assert!(at15 > at10 && at15 < 12.5, "{at15}");
        assert!((passed_share(a(), 25.0, 1_800.0) - 1.0).abs() < 1e-12);
        assert!(passed_share(a(), 25.0, 1_799.0) < 1.0);
        run(&mut f, 1_500);
        assert!(f.waiting_g() < 1e-9);
        assert!((f.absorbed_g + f.pending_g() - 25.0).abs() < 1e-9);
        run(&mut f, 900);
        assert!(f.pending_g() < 1e-9);
        assert!((f.absorbed_g - 25.0).abs() < 1e-9);
    }

    /// The curve: 30 min for 25 g, 40 min for 60 g, 45 min at most;
    /// continuous and increasing.
    #[test]
    fn absorption_curve_by_mass() {
        let done = |g: f64| {
            (0..=4_000)
                .find(|&t| passed_share(a(), g, f64::from(t)) >= 1.0 - 1e-12)
                .unwrap()
        };
        assert_eq!(done(25.0), 1_800);
        assert_eq!(done(60.0), 2_400);
        assert_eq!(done(150.0), 2_700);
        for g in [10.0, 25.0, 60.0, 120.0] {
            let mut last = 0.0;
            for t in 0..=3_000 {
                let x = passed_share(a(), g, f64::from(t));
                assert!(x >= last - 1e-12 && (x - last) < 0.01, "{g} {t}");
                last = x;
            }
            assert_eq!(passed_share(a(), g, 300.0), 0.0);
        }
    }

    /// Beyond the absorption cap the carbohydrates wait in the gut (not
    /// lost, not teleported): « Digestion chargée » above 80 g.
    #[test]
    fn rate_capped_at_60_and_pool_conserved() {
        let mut f = Fuel::default();
        for _ in 0..4 {
            f.eat_grams(a(), 40.0, CarbKind::Glucose);
        }
        assert!(f.digestion_loaded(a()), "160 g at once");
        let max = run(&mut f, 3_600);
        assert!((max - 60.0).abs() < 1e-9, "{max}");
        // Under 60 g in the first hour (the ramp), more than 45 (old 15 min
        // all-or-nothing delay).
        assert!(
            f.absorbed_g > 45.0 && f.absorbed_g < 60.0,
            "{}",
            f.absorbed_g
        );
        assert!((f.eaten_g - (f.absorbed_g + f.pending_g())).abs() < 1e-6);
        assert!(f.waiting_g() < 1e-9, "all passed: the rest is queued");
        assert!(f.pending_g() > 100.0 && f.digestion_loaded(a()));
        run(&mut f, 3 * 3_600);
        assert!(f.pending_g() < 1e-9);
        assert!(!f.digestion_loaded(a()));
        assert!((f.absorbed_g - 160.0).abs() < 1e-6);
    }

    /// The step does not change the result (closed-form curve, linear
    /// caps): 1 s, 7 s and 60 s steps agree.
    #[test]
    fn absorption_is_dt_independent() {
        let absorbed = |dt: f64| {
            let mut f = Fuel::default();
            f.eat_grams(a(), 30.0, CarbKind::Glucose);
            f.eat_grams(a(), 45.0, CarbKind::Glucose);
            let mut t = 0.0;
            let mut marks = Vec::new();
            while t < 5_400.0 - 1e-9 {
                f.tick(a(), dt);
                t += dt;
                if (t % 1_260.0).abs() < 1e-6 {
                    marks.push(f.absorbed_g);
                }
            }
            (marks, f.absorbed_g)
        };
        let (m1, a1) = absorbed(1.0);
        let (m7, a7) = absorbed(7.0);
        let (m60, a60) = absorbed(60.0);
        assert!((a1 - 75.0).abs() < 1e-6 && (a7 - 75.0).abs() < 1e-6 && (a60 - 75.0).abs() < 1e-6);
        for k in 0..m1.len().min(m7.len()) {
            assert!((m1[k] - m7[k]).abs() < 1.0, "{k}: {} vs {}", m1[k], m7[k]);
        }
        for k in 0..m1.len().min(m60.len()) {
            assert!((m1[k] - m60[k]).abs() < 2.0, "{k}: {} vs {}", m1[k], m60[k]);
        }
    }

    /// Passe réalisme, the « Sac vide » bug: 200 g packed for a 10 min run
    /// used to give a plan of 1 200 g/h (8 gels in 13 min).
    #[test]
    fn autoplay_plan_is_capped_and_zero_for_short_runs() {
        let old = planned_g_per_h(200.0, Some(10.0 / 60.0)).unwrap();
        assert!((old - 1_200.0).abs() < 1e-9, "the old plan");
        assert_eq!(
            autoplay_plan_g_h(a(), 200.0, Some(10.0 / 60.0), false),
            None
        );
        assert_eq!(autoplay_plan_g_h(a(), 200.0, Some(0.7), true), None);
        // 1 h: at most 30 g/h.
        assert_eq!(autoplay_plan_g_h(a(), 200.0, Some(1.0), false), Some(30.0));
        assert_eq!(autoplay_plan_g_h(a(), 20.0, Some(1.0), false), Some(20.0));
        // 4 h: at most 60, 90 only with glucose + fructose.
        assert_eq!(autoplay_plan_g_h(a(), 400.0, Some(4.0), false), Some(60.0));
        assert_eq!(autoplay_plan_g_h(a(), 400.0, Some(4.0), true), Some(90.0));
        assert_eq!(autoplay_plan_g_h(a(), 160.0, Some(4.0), true), Some(40.0));
        // 2 h with glucose + fructose: below 2,5 h, 60.
        assert_eq!(autoplay_plan_g_h(a(), 400.0, Some(2.0), true), Some(60.0));
        assert_eq!(autoplay_plan_g_h(a(), 0.0, Some(4.0), false), None);
        assert_eq!(autoplay_plan_g_h(a(), 100.0, None, false), None);
    }

    #[test]
    fn empty_drink_totals_keep_positive_zero_across_replays() {
        let fuel = Fuel::default();
        assert_eq!(fuel.mix_left_l().to_bits(), 0_f64.to_bits());
        assert_eq!(fuel.mixed_carbs_g().to_bits(), 0_f64.to_bits());
    }

    #[test]
    fn mixed_portions_can_exceed_glucose_cap_before_two_hours() {
        // Stomach transit still limits early availability.
        let mut f = Fuel::default();
        for _ in 0..8 {
            f.eat_grams(a(), 25.0, CarbKind::GlucoseFructose);
        }
        let early = run(&mut f, 1_800);
        assert!((early - 90.0).abs() < 1e-9);
        // After 2,5 h: 90 g/h with glucose + fructose, 60 with glucose.
        let mut multi = Fuel {
            clock_s: 2.5 * 3_600.0,
            ..Fuel::default()
        };
        let mut glu = multi.clone();
        for _ in 0..8 {
            multi.eat_grams(a(), 25.0, CarbKind::GlucoseFructose);
            glu.eat_grams(a(), 25.0, CarbKind::Glucose);
        }
        let m = run(&mut multi, 1_800);
        let g = run(&mut glu, 1_800);
        assert!((m - 90.0).abs() < 1e-9, "{m}");
        assert_eq!(multi.cap_g_h, 90.0);
        assert!((g - 60.0).abs() < 1e-9, "{g}");
        // Mixed: never above 90, glucose share never above 60.
        let mut mixed = Fuel {
            clock_s: 3.0 * 3_600.0,
            ..Fuel::default()
        };
        for _ in 0..6 {
            mixed.eat_grams(a(), 40.0, CarbKind::Glucose);
            mixed.eat_grams(a(), 25.0, CarbKind::GlucoseFructose);
        }
        let mx = run(&mut mixed, 3_600);
        assert!(mx <= 90.0 + 1e-9 && mx > 60.0, "{mx}");
        assert!((mixed.eaten_g - (mixed.absorbed_g + mixed.pending_g())).abs() < 1e-6);
    }

    #[test]
    fn reminder_every_45_min_off_and_reset_by_eating() {
        let mut f = Fuel::default();
        run(&mut f, 2_699);
        assert!(!f.take_reminder());
        run(&mut f, 1);
        assert!(f.take_reminder(), "45 min");
        assert!(!f.take_reminder(), "taken once");
        run(&mut f, 2_699);
        assert!(!f.reminder_due());
        run(&mut f, 1);
        assert!(f.take_reminder(), "every 45 min");
        f.eat_grams(a(), 25.0, CarbKind::Glucose);
        assert_eq!(f.since_intake_s, 0.0);
        run(&mut f, 2_699);
        assert!(!f.reminder_due());
        run(&mut f, 1);
        assert!(f.take_reminder());
        // Off: never due, no backlog when switched back on.
        let mut off = Fuel {
            reminder_enabled: false,
            ..Fuel::default()
        };
        run(&mut off, 3 * 2_700);
        assert!(!off.take_reminder());
        off.reminder_enabled = true;
        run(&mut off, 10);
        assert!(!off.take_reminder());
    }

    #[test]
    fn run_stock_is_the_snapshot_not_the_preparation() {
        let sac = Sac {
            articles: vec![gel(), barre()],
            rappel_actif: false,
            duree_prevue_h: None,
            contenants: Vec::new(),
            vetements: Vec::new(),
        };
        let mut f = Fuel::default();
        f.load(&sac);
        assert!(!f.reminder_enabled);
        assert_eq!(f.eat(a(), 1), Ok(40.0));
        assert_eq!(f.eat(a(), 1), Ok(40.0));
        assert!(f.eat(a(), 1).is_err());
        assert!(f.eat(a(), 7).is_err());
        assert_eq!(f.stock[1].left, 0);
        assert_eq!(sac.articles[1].quantite, 2, "preparation untouched");
        assert_eq!(f.eaten_g, 80.0);
        f.reset();
        assert_eq!(f.stock[1].left, 2);
        assert_eq!((f.eaten_g, f.pending_g(), f.clock_s), (0.0, 0.0, 0.0));
        assert!(f.untouched());
    }

    #[test]
    fn the_run_follows_the_preparation() {
        let full = Sac {
            articles: vec![gel()],
            rappel_actif: true,
            duree_prevue_h: None,
            contenants: Vec::new(),
            vetements: Vec::new(),
        };
        let empty = Sac {
            articles: Vec::new(),
            rappel_actif: false,
            duree_prevue_h: None,
            contenants: Vec::new(),
            vetements: Vec::new(),
        };
        // A finished session, then the Sac emptied and the reminder off
        // before the next one ticks: no reminder, no stock.
        let mut f = Fuel::default();
        f.load(&full);
        assert_eq!(f.eat(a(), 0), Ok(25.0));
        f.reset();
        f.load(&full);
        f.follow(&empty);
        assert!(f.stock.is_empty() && !f.reminder_enabled);
        run(&mut f, 14_000);
        assert!(!f.take_reminder());
        // Something eaten: the stock stays, the setting follows; a reminder
        // already due is dropped when switched off.
        let mut g = Fuel::default();
        g.load(&full);
        assert_eq!(g.eat(a(), 0), Ok(25.0));
        run(&mut g, 2_700);
        assert!(g.reminder_due());
        g.follow(&empty);
        assert!(!g.reminder_due() && !g.reminder_enabled);
        assert_eq!(g.stock.len(), 1);
        g.follow(&full);
        assert!(g.reminder_enabled);
        run(&mut g, 2_700);
        assert!(g.take_reminder());
    }

    /// US-29: water and containers in the Sac, its mass, its copies.
    #[test]
    fn containers_in_the_sac_mass_and_persistence() {
        use super::super::hydratation::tests::flasques;
        let mut s = Sac {
            articles: vec![gel()],
            ..Sac::default()
        };
        assert_eq!(s.mass_g(), 128.0);
        s.add_contenant(flasques()).unwrap();
        // 4 × 32 g of gels + 1 L of water + 2 × 30 g of flasks.
        assert_eq!(s.mass_g(), 128.0 + 1_000.0 + 60.0);
        assert_eq!(s.water_start_l(), 1.0);
        assert!(!s.is_default());
        assert_eq!(Sac::from_local_json(&s.to_local_json()), Some(s.clone()));
        // A Sac saved by US-28 (no `contenants`) loads with none.
        let old = r#"{"version":1,"articles":[],"rappel_actif":true,"duree_prevue_h":null}"#;
        assert!(Sac::from_local_json(old).unwrap().contenants.is_empty());
        // Sanitised like the articles.
        let dirty = r#"{"version":1,"contenants":[{"nom":"","contenance_l":0.5,"quantite":1},{"nom":"Bidon","contenance_l":0.75,"quantite":1}]}"#;
        assert_eq!(Sac::from_local_json(dirty).unwrap().contenants.len(), 1);
        let mut full = Sac::default();
        for _ in 0..10 {
            full.add_contenant(flasques()).unwrap();
        }
        assert_eq!(
            full.add_contenant(flasques()),
            Err(super::super::hydratation::ERR_FULL)
        );
        // The row: with the column, or without it for an older table.
        let row = SacRow::new("u1", &s);
        assert_eq!(row.to_json(true)["contenants"][0]["nom"], "Flasque");
        assert!(row.to_json(false).get("contenants").is_none());
        assert_eq!(SacRow::sac_from_json(&row.to_json(true)), Some(s.clone()));
        let without = SacRow::sac_from_json(&row.to_json(false)).unwrap();
        assert!(without.contenants.is_empty());
        let migration =
            include_str!("../../../../supabase/migrations/20261211200000_hydratation.sql");
        assert!(migration.contains("  contenants "));
        assert!(migration.contains("add column if not exists"));
        assert!(!migration.contains("to anon"));
        assert!(missing_column(
            Some("PGRST204"),
            "Could not find the 'contenants' column of 'sac' in the schema cache",
            WATER_COLUMN
        ));
        assert!(!missing_column(
            Some("PGRST205"),
            "contenants",
            WATER_COLUMN
        ));
        assert!(!missing_column(Some("PGRST204"), "other", WATER_COLUMN));
    }

    /// US-31: layers in the Sac, their mass, their copies, the column.
    #[test]
    fn layers_in_the_sac_mass_and_persistence() {
        use super::super::thermique::tests::{maillot, veste};
        use super::super::thermique::{ERR_FULL as VFULL, MAX_COUCHES};
        let mut s = Sac {
            articles: vec![gel()],
            ..Sac::default()
        };
        let before = s.mass_g();
        s.add_couche(veste()).unwrap();
        s.add_couche(maillot()).unwrap();
        // Worn (maillot) and packed (veste) both count.
        assert_eq!(s.clothing_mass_g(), 480.0);
        assert_eq!(s.mass_g(), before + 480.0);
        assert!(!s.is_default());
        assert_eq!(Sac::from_local_json(&s.to_local_json()), Some(s.clone()));
        // A Sac saved by US-28 / US-29 (no `vetements`) loads with none.
        let old = r#"{"version":1,"articles":[],"rappel_actif":true,"duree_prevue_h":null,"contenants":[]}"#;
        assert!(Sac::from_local_json(old).unwrap().vetements.is_empty());
        let null = r#"{"version":1,"vetements":null}"#;
        assert!(Sac::from_local_json(null).unwrap().vetements.is_empty());
        let dirty = r#"{"version":1,"vetements":[{"nom":"","type":"veste","masse_g":300},{"nom":"Veste","type":"veste","masse_g":300}]}"#;
        assert_eq!(Sac::from_local_json(dirty).unwrap().vetements.len(), 1);
        let mut full = Sac::default();
        for _ in 0..MAX_COUCHES {
            full.add_couche(veste()).unwrap();
        }
        assert_eq!(full.add_couche(veste()), Err(VFULL));
        // The row: with the column, or without it for an older table; a
        // null column reads as no layer.
        let row = SacRow::new("u1", &s);
        assert_eq!(
            row.to_json_with(true, true)["vetements"][0]["type"],
            "veste"
        );
        assert!(row.to_json_with(true, false).get("vetements").is_none());
        assert!(row.to_json_with(true, false).get("contenants").is_some());
        assert!(row.to_json(false).get("vetements").is_none());
        assert_eq!(SacRow::sac_from_json(&row.to_json(true)), Some(s.clone()));
        let mut nulled = row.to_json(true);
        nulled["vetements"] = serde_json::Value::Null;
        assert!(SacRow::sac_from_json(&nulled).unwrap().vetements.is_empty());
        let migration =
            include_str!("../../../../supabase/migrations/20261211220000_vetements.sql");
        assert!(migration.contains(&format!("  {CLOTHING_COLUMN} jsonb")));
        assert!(migration.contains("add column if not exists"));
        assert!(migration.contains("drop constraint if exists sac_vetements_check"));
        assert!(migration.contains("vetements is null or"));
        assert!(!migration.contains("to anon"));
        assert!(missing_column(
            Some("PGRST204"),
            "Could not find the 'vetements' column of 'sac' in the schema cache",
            CLOTHING_COLUMN
        ));
    }

    #[test]
    fn fuel_carried_mass_follows_the_portions_left() {
        let mut f = Fuel::default();
        assert_eq!(f.carried_g(), 0.0);
        f.load(&Sac {
            articles: vec![gel(), barre()],
            ..Sac::default()
        });
        assert_eq!(f.carried_g(), 4.0 * 32.0 + 2.0 * 55.0);
        f.eat(a(), 1).unwrap();
        assert_eq!(f.carried_g(), 4.0 * 32.0 + 55.0);
    }

    #[test]
    fn estimate_intake_is_capped_at_60() {
        assert_eq!(estimate_intake_g_per_h(a(), 0.0, 3_600.0), 0.0);
        assert_eq!(estimate_intake_g_per_h(a(), 100.0, 7_200.0), 50.0);
        assert_eq!(estimate_intake_g_per_h(a(), 500.0, 3_600.0), 60.0);
    }
}
