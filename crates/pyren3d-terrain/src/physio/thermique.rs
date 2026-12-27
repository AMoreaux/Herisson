//! « Vêtements et bilan thermique » (US-31): the clothing layers the runner
//! packs (typed by the user in the Vêtements column of the Sac), the
//! required insulation IREQ of ISO 11079 for the cold, the effective
//! insulation of the worn layers (reduced by the wind, the runner's speed
//! and the wetting of a non-waterproof layer), the thermal state (Froid /
//! Confort / Chaud) and its two gentle effects. Pure, native, tested.
//!
//! **Version simplifiée v1 (page US-31, explicit hypothesis).** The
//! effective insulation of the worn layers is compared with IREQ computed
//! from the US-25 metabolism and the local US-30 weather. Every constant that
//! is not published is a named hypothesis of `modele-physio.v1.json`
//! (`vetements`, notes `vetements_*`).
//!
//! **Layers and clo.** The ISO 9920 tables were not accessible: no value here
//! is presented as copied from ISO 9920. Each type has a default clo taken
//! from the garment values published by ASHRAE (ANSI/ASHRAE 55 and ASHRAE
//! Handbook Fundamentals ch. 9, after McCullough and Jones), « à vérifier
//! contre l'ISO 9920 »; the user may type the clo of a layer. Basic
//! insulation of the outfit: plain sum `I_cl = Σ I_clu` of the worn layers
//! (ASHRAE summation rule; the ISO 9920 regression `0,835 Σ + 0,161` is not
//! used). 1 clo = 0,155 m²·K/W.
//!
//! **IREQ (ISO 11079:2007; equations of the IREQ program of Holmér, Lund
//! University, as published with the standard — to verify against the
//! text).** Steady state (S = 0), W = 0 (hypothesis), `t_r = t_a`
//! (hypothesis). With `M` in W/m²:
//! * respiration: `C_res = 0,0014 M (t_ex − t_a)`, `E_res = 0,0173 M (p_ex −
//!   p_a)`, `t_ex = 29 + 0,2 t_a`, `p(t) = 0,1333 exp(18,6686 − 4030,183 /
//!   (t + 235))` kPa, `p_a = RH × p(t_a)`;
//! * skin: IREQ_min `t_sk = 33,34 − 0,0354 M`, wettedness `w = 0,06`;
//!   IREQ_neutral `t_sk = 35,7 − 0,0285 M`, `w = 0,001 M`;
//! * boundary layer: `I_a,r = 0,092 exp(−0,15 v_ar − 0,22 w_walk) − 0,0045`;
//! * evaporation `E = w (p_sk,s − p_a) / R_e,T`, `R_e,T = 0,06 / 0,38 ×
//!   (I_a,r + IREQ)`;
//! * `t_cl = t_sk − IREQ (M − E_res − C_res − E)`, `f_cl = 1 + 1,97 IREQ`,
//!   `h_r = 5,67·10⁻⁸ × 0,95 × 0,77 × ((t_cl + 273)⁴ − (t_r + 273)⁴) / (t_cl
//!   − t_r)`, `h_c = 1 / I_a,r − h_r`, `R = f_cl h_r (t_cl − t_r)`, `C = f_cl
//!   h_c (t_cl − t_a)`;
//! * IREQ solves `M − E_res − C_res − E − R − C = 0` (bisection on
//!   `[0 ; 2]` m²·K/W; 0 when no clothing is needed).
//!
//! Domain of ISO 11079: `t_a ≤ +10 °C`. Above, the band is shown « hors
//! domaine IREQ (> 10 °C) », « Froid » is impossible, and « Chaud » keeps the
//! same rule on the extrapolated IREQ_neutral (floored, see below).
//!
//! **Inputs.** `M` = whole-body metabolic power of the US-25 model
//! (`Readout::power_w`) / Du Bois area (`A = 0,202 m^0,425 h^0,725`, Du Bois
//! and Du Bois 1916; the profile has no height: 1,75 m, hypothesis). In the
//! Réaliste: the current effort (it falls to rest when standing — stopping
//! in the cold chills). In the Sac bar: the middle of zone 2 on the flat
//! (the US-25 / US-27 reference effort). Air: `t_a = Conditions::t_c`,
//! `RH = rh_pct`; wind at body height = 10 m wind × 2/3 (JAG/TI 2001 factor,
//! hypothesis). Relative air velocity uses the wind vector and travel
//! heading, assuming crosswind if unknown, clamped to 0.4 to 10 m/s.
//! Walking-speed term `w_walk = min(v_run, 1.2)`.
//!
//! **Effective insulation.** Wetting first (hypothesis): under rain or snow
//! (`precip_mm_h ≥ 0.1`), exposed layers gradually lose up to 50% of their
//! clo. The static preview assumes saturation. A shell prevents new ingress.
//! Sweat wetting is out of scope. Then the resultant insulation of
//! the ISO 7933:2004 PHS program (Malchaire et al. 2001, the ISO 9920
//! dynamic correction; to verify): `I_T = I_cl + 0,111 / f_cl`, `CORcl =
//! min(1, 1,044 exp((0,066 v − 0,398) v + (0,094 w − 0,378) w))`, `CORia =
//! min(1, exp((0,047 v − 0,472) v + (0,117 w − 0,342) w))` with `v =
//! min(v_ar, 3)`, `w = min(v_run, 1,5)`; `CORtot = CORcl`, interpolated with
//! CORia under 0,6 clo; `I_cl,r = I_T CORtot − CORia × 0,111 / f_cl`.
//!
//! **State.** Raw: Froid when `I_cl,r < IREQ_min` (domain only), Chaud when
//! `I_cl,r > max(IREQ_neutral, 0.15 to 0.20 clo)`, else Confort. A change of state
//! must last 30 s (`maintien_s`) to be retained for messages. The raw
//! balance feeds continuous strain, up to 30% slower Souffle recovery
//! and the sweat multiplier `g_V` (up to 1.5).
//!
//! **Carried mass.** Every layer, worn or packed, is carried: their masses
//! add in `Sac::mass_g` and in the live carried mass (`Modifiers::carried_kg`,
//! Minetti's cost per kg of body + load — an approximation known to be
//! imperfect depending on where the load sits).
//!
//! **Layer change.** « Mettre / Retirer » in the Réaliste stands the runner
//! still 30 s (`changement_s`), one change at a time, never in pause; the
//! layer counts at once.
//!
//! An empty starting outfit gets an implicit shirt and shorts. Only missing
//! weather disables the balance after loading. Clothing is not health
//! data (no consent step) and is never broadcast: the US-24 outfit colour
//! stays the only visual identity (PO 6.11).
//!
//! US-32 (implemented in `crate::sortie::sim`, the run's 1 s step): the autoplay
//! « Vêtements » policy reads [`Thermal::state`] and [`Thermal::state_s`]
//! (same state for 5 min simulated → [`Thermal::most_insulating_packed`],
//! [`Thermal::waterproof_packed`] under rain, [`Thermal::outer_worn`] when
//! hot) and calls `Realiste::toggle_layer` (30 s each); « Froid persistant
//! sans couche disponible » is `state == Froid` with nothing packed; the
//! bilan rows are [`ThermalBilan`] (`band_s` below / within / above the IREQ
//! band, `froid_s`, `changes`); the timestamped events are
//! [`Thermal::events`] (session time, the GPX immobile points of a change).

use serde::{Deserialize, Serialize};

use super::params::Vetements as VParams;
use super::profile::parse_number;
use crate::catalogue::copie::Copie;

/// 1 clo in m²·K/W.
pub const CLO: f64 = 0.155;

/// Limits of a layer (the form, the load and the migration agree).
pub const NAME_MAX_CHARS: usize = 40;
pub const MASS_G: (f64, f64) = (1.0, 3_000.0);
pub const CLO_RANGE: (f64, f64) = (0.0, 3.0);
pub const MAX_COUCHES: usize = 12;

pub const ERR_NAME: &str = "Nom requis, 40 caractères au plus.";
pub const ERR_MASS: &str = "Masse : de 1 à 3 000 g.";
pub const ERR_CLO: &str = "clo : de 0 à 3 (ou vide pour la valeur du type).";
pub const ERR_CLO_AUTRE: &str = "clo requis pour le type « Autre ».";
pub const ERR_FULL: &str = "Le sac contient déjà 12 couches.";
pub const ERR_NO_LAYER: &str = "Aucune couche de vêtement dans le sac.";
pub const ERR_CHANGING: &str = "Changement de couche en cours.";
pub const ERR_BUSY: &str = "Remplissage en cours.";
pub const ERR_NO_SUCH: &str = "Couche introuvable.";

/// ISO 9920-style garment categories (keys stored in the Sac).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TypeCouche {
    MaillotCourt,
    #[default]
    MaillotLong,
    Short,
    Collant,
    Pantalon,
    Polaire,
    Veste,
    VesteIsolante,
    Autre,
}

impl TypeCouche {
    pub const ALL: [TypeCouche; 9] = [
        TypeCouche::MaillotCourt,
        TypeCouche::MaillotLong,
        TypeCouche::Short,
        TypeCouche::Collant,
        TypeCouche::Pantalon,
        TypeCouche::Polaire,
        TypeCouche::Veste,
        TypeCouche::VesteIsolante,
        TypeCouche::Autre,
    ];

    pub fn key(self) -> &'static str {
        match self {
            TypeCouche::MaillotCourt => "maillot_court",
            TypeCouche::MaillotLong => "maillot_long",
            TypeCouche::Short => "short",
            TypeCouche::Collant => "collant",
            TypeCouche::Pantalon => "pantalon",
            TypeCouche::Polaire => "polaire",
            TypeCouche::Veste => "veste",
            TypeCouche::VesteIsolante => "veste_isolante",
            TypeCouche::Autre => "autre",
        }
    }

    pub fn parse(key: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|t| t.key() == key)
    }

    pub fn label(self) -> &'static str {
        match self {
            TypeCouche::MaillotCourt => "Maillot manches courtes",
            TypeCouche::MaillotLong => "Maillot manches longues",
            TypeCouche::Short => "Short",
            TypeCouche::Collant => "Collant long",
            TypeCouche::Pantalon => "Pantalon, surpantalon",
            TypeCouche::Polaire => "Polaire, pull",
            TypeCouche::Veste => "Veste coupe-vent ou imperméable",
            TypeCouche::VesteIsolante => "Veste isolante (doudoune)",
            TypeCouche::Autre => "Autre",
        }
    }

    /// The default clo of the parameters (`None` for « Autre »).
    pub fn default_clo(self, v: &VParams) -> Option<f64> {
        v.clo_defaut.get(self.key()).copied()
    }
}

fn yes() -> bool {
    true
}

/// One line of the Vêtements column, as typed by the user (« Veste
/// imperméable · Imperméable · 320 g »).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Couche {
    pub nom: String,
    #[serde(rename = "type")]
    pub type_couche: TypeCouche,
    pub masse_g: f64,
    #[serde(default)]
    pub impermeable: bool,
    /// Typed by the user; `None`: the default of the type.
    #[serde(default)]
    pub clo: Option<f64>,
    /// Worn at the start (the switch of MockSac).
    #[serde(default = "yes")]
    pub portee_au_depart: bool,
    /// US-38: windproof (stored and shown; the engine reads the type).
    #[serde(default, skip_serializing_if = "is_false")]
    pub coupe_vent: bool,
    /// US-38: the copy of a catalogue entry.
    #[serde(flatten)]
    pub copie: Copie,
}

fn is_false(b: &bool) -> bool {
    !*b
}

/// Fields of the layer form.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CoucheField {
    Nom,
    Masse,
    Clo,
}

impl CoucheField {
    pub const ALL: [CoucheField; 3] = [CoucheField::Nom, CoucheField::Masse, CoucheField::Clo];

    pub fn id(self) -> &'static str {
        match self {
            CoucheField::Nom => "sac-v-nom",
            CoucheField::Masse => "sac-v-masse",
            CoucheField::Clo => "sac-v-clo",
        }
    }

    pub fn from_id(id: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|f| f.id() == id)
    }
}

/// The type `<select>` of the form.
pub const TYPE_SELECT_ID: &str = "sac-v-type";

fn in_range(x: f64, (lo, hi): (f64, f64)) -> bool {
    x.is_finite() && (lo..=hi).contains(&x)
}

impl Couche {
    pub fn errors(&self) -> Vec<(CoucheField, &'static str)> {
        let mut out = Vec::new();
        let name = self.nom.trim();
        if name.is_empty() || name.chars().count() > NAME_MAX_CHARS {
            out.push((CoucheField::Nom, ERR_NAME));
        }
        if !in_range(self.masse_g, MASS_G) {
            out.push((CoucheField::Masse, ERR_MASS));
        }
        match self.clo {
            Some(c) if !in_range(c, CLO_RANGE) => out.push((CoucheField::Clo, ERR_CLO)),
            None if self.type_couche == TypeCouche::Autre => {
                out.push((CoucheField::Clo, ERR_CLO_AUTRE))
            }
            _ => {}
        }
        out
    }

    pub fn is_valid(&self) -> bool {
        self.errors().is_empty()
    }

    fn textile(&self) -> Option<&'static str> {
        let r = self
            .copie
            .reference
            .as_ref()
            .filter(|_| !self.copie.modifie)?;
        crate::catalogue::bundled()
            .get(&r.id)?
            .vetement
            .as_ref()?
            .textile
            .as_deref()
    }

    /// User-entered insulation wins. Unlined shells receive less than the generic jacket.
    pub fn clo_used(&self, v: &VParams) -> f64 {
        self.clo.unwrap_or_else(|| {
            let base = self.type_couche.default_clo(v).unwrap_or_default();
            if self.copie.reference.is_none() || self.copie.modifie {
                return base;
            }
            // Bounded sensitivity within comparable categories only. No
            // manufacturer specifies measured clo for these garments.
            match self.type_couche {
                TypeCouche::Veste => {
                    if self.impermeable {
                        0.20
                    } else {
                        0.12
                    }
                }
                TypeCouche::Polaire => base * (self.masse_g / 300.).sqrt().clamp(0.9, 1.1),
                TypeCouche::MaillotLong if self.textile() == Some("merinos") => base * 1.1,
                _ => base,
            }
        })
    }

    /// The clo is the type's default (not typed).
    pub fn clo_is_default(&self) -> bool {
        self.clo.is_none()
    }
}

/// The layer form, as typed (decimal comma accepted).
#[derive(Clone, Debug, PartialEq)]
pub struct CoucheDraft {
    pub nom: String,
    pub type_couche: TypeCouche,
    pub masse: String,
    pub clo: String,
    pub impermeable: bool,
    pub portee: bool,
    /// US-38: « Coupe-vent » (stored and shown).
    pub coupe_vent: bool,
}

impl Default for CoucheDraft {
    fn default() -> Self {
        Self {
            nom: String::new(),
            type_couche: TypeCouche::default(),
            masse: String::new(),
            clo: String::new(),
            impermeable: false,
            portee: true,
            coupe_vent: false,
        }
    }
}

fn num_text(x: f64) -> String {
    if x.fract() == 0.0 {
        format!("{x:.0}")
    } else {
        format!("{x}").replace('.', ",")
    }
}

impl CoucheDraft {
    pub fn from_couche(c: &Couche) -> Self {
        Self {
            nom: c.nom.clone(),
            type_couche: c.type_couche,
            masse: num_text(c.masse_g),
            clo: c.clo.map(num_text).unwrap_or_default(),
            impermeable: c.impermeable,
            portee: c.portee_au_depart,
            coupe_vent: c.coupe_vent,
        }
    }

    pub fn set(&mut self, field: CoucheField, value: &str) {
        let slot = match field {
            CoucheField::Nom => &mut self.nom,
            CoucheField::Masse => &mut self.masse,
            CoucheField::Clo => &mut self.clo,
        };
        *slot = value.to_string();
    }

    pub fn get(&self, field: CoucheField) -> &str {
        match field {
            CoucheField::Nom => &self.nom,
            CoucheField::Masse => &self.masse,
            CoucheField::Clo => &self.clo,
        }
    }

    /// The layer, or every error. Nothing is filled in for the user (an
    /// empty clo means the type's default).
    pub fn validate(&self) -> Result<Couche, Vec<(CoucheField, &'static str)>> {
        let clo = match parse_number(&self.clo) {
            Ok(None) => None,
            Ok(Some(c)) => Some(c),
            Err(_) => Some(f64::NAN),
        };
        let c = Couche {
            nom: self.nom.trim().to_string(),
            type_couche: self.type_couche,
            masse_g: parse_number(&self.masse).ok().flatten().unwrap_or(f64::NAN),
            impermeable: self.impermeable,
            clo,
            portee_au_depart: self.portee,
            coupe_vent: self.coupe_vent,
            copie: Default::default(),
        };
        let errors = c.errors();
        if errors.is_empty() {
            Ok(c)
        } else {
            Err(errors)
        }
    }
}

/// Layers from untrusted JSON (local copy, account row): invalid ones
/// dropped, at most [`MAX_COUCHES`]; `null` or missing gives none.
pub fn sanitise_couches(value: Option<&serde_json::Value>) -> Vec<Couche> {
    value
        .and_then(|v| v.as_array())
        .map(|items| {
            items
                .iter()
                .filter_map(|item| serde_json::from_value::<Couche>(item.clone()).ok())
                .map(|mut c| {
                    c.nom = c.nom.trim().to_string();
                    c
                })
                .filter(Couche::is_valid)
                .take(MAX_COUCHES)
                .collect()
        })
        .unwrap_or_default()
}

// ---------------------------------------------------------------------------
// Body, air

/// Du Bois and Du Bois 1916: body surface area, m².
pub fn du_bois_m2(mass_kg: f64, height_m: f64) -> f64 {
    0.202 * mass_kg.max(1.0).powf(0.425) * height_m.max(0.5).powf(0.725)
}

/// Saturated vapour pressure, kPa (the ISO 11079 program's formula).
pub fn p_sat_kpa(t_c: f64) -> f64 {
    0.1333 * (18.6686 - 4030.183 / (t_c + 235.0)).exp()
}

/// Wind at body height from the 10 m value (hypothesis `vent_hauteur_corps`).
pub fn body_wind_mps(v: &VParams, wind_10m_mps: f64) -> f64 {
    wind_10m_mps.max(0.0) * v.vent_hauteur_corps
}

/// Relative air magnitude given body-height wind and heading cosine.
pub(super) fn air_speed(speed: f64, wind: f64, alignment: f64) -> f64 {
    (wind * wind + speed * speed + 2. * wind * speed * alignment.clamp(-1., 1.))
        .max(0.)
        .sqrt()
}

/// Relative air velocity: `√(v_wind² + v_run²)`, clamped (hypothesis).
pub fn relative_air_mps(v: &VParams, wind_10m_mps: f64, speed_mps: f64) -> f64 {
    let w = body_wind_mps(v, wind_10m_mps);
    let s = speed_mps.max(0.0);
    (w * w + s * s).sqrt().clamp(v.v_ar_min_mps, v.v_ar_max_mps)
}

/// ISO 11079: resultant insulation of the boundary air layer, m²·K/W.
pub fn i_a_r(v_ar: f64, walk: f64) -> f64 {
    (0.092 * (-0.15 * v_ar - 0.22 * walk).exp() - 0.0045).max(0.005)
}

// ---------------------------------------------------------------------------
// IREQ

/// Which IREQ.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Ireq {
    /// Lowest skin temperature and wettedness accepted (body cooling).
    Min,
    /// Thermal neutrality.
    Neutral,
}

/// The heat-balance inputs.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct IreqInput {
    /// Metabolic rate, W/m².
    pub m_w_m2: f64,
    pub t_a: f64,
    /// Mean radiant temperature (`t_a` here, hypothesis).
    pub t_r: f64,
    pub rh_pct: f64,
    /// Relative air velocity, m/s.
    pub v_ar: f64,
    /// Walking speed of the I_a,r term, m/s.
    pub walk: f64,
}

/// `M − E_res − C_res − E − R − C` for a clothing insulation `i` (m²·K/W):
/// rises with `i`.
fn heat_balance(x: &IreqInput, kind: Ireq, i: f64) -> f64 {
    let m = x.m_w_m2.max(1.0);
    let (t_sk, w) = match kind {
        Ireq::Min => (33.34 - 0.0354 * m, 0.06),
        Ireq::Neutral => (35.7 - 0.0285 * m, (0.001 * m).min(1.0)),
    };
    let t_ex = 29.0 + 0.2 * x.t_a;
    let p_a = (x.rh_pct / 100.0).clamp(0.0, 1.0) * p_sat_kpa(x.t_a);
    let c_res = 0.0014 * m * (t_ex - x.t_a);
    let e_res = 0.0173 * m * (p_sat_kpa(t_ex) - p_a);
    let iar = i_a_r(x.v_ar, x.walk);
    let r_et = 0.06 / 0.38 * (iar + i);
    let e = w * (p_sat_kpa(t_sk) - p_a) / r_et;
    let h = m - e_res - c_res - e;
    let t_cl = t_sk - i * h;
    let f_cl = 1.0 + 1.97 * i;
    let (a, b) = (t_cl + 273.0, x.t_r + 273.0);
    let sigma = 5.67e-8 * 0.95 * 0.77;
    let h_r = if (t_cl - x.t_r).abs() < 1e-6 {
        4.0 * sigma * a.powi(3)
    } else {
        sigma * (a.powi(4) - b.powi(4)) / (t_cl - x.t_r)
    };
    let h_c = (1.0 / iar - h_r).max(0.0);
    let r = f_cl * h_r * (t_cl - x.t_r);
    let c = f_cl * h_c * (t_cl - x.t_a);
    h - r - c
}

/// Upper end of the search, m²·K/W (≈ 13 clo).
const IREQ_MAX: f64 = 2.0;

/// IREQ (ISO 11079), m²·K/W: the resultant clothing insulation that
/// balances the heat exchange; 0 when none is needed, [`IREQ_MAX`] at most.
pub fn ireq(x: &IreqInput, kind: Ireq) -> f64 {
    if heat_balance(x, kind, 0.0) >= 0.0 {
        return 0.0;
    }
    if heat_balance(x, kind, IREQ_MAX) < 0.0 {
        return IREQ_MAX;
    }
    let (mut lo, mut hi) = (0.0, IREQ_MAX);
    for _ in 0..48 {
        let mid = 0.5 * (lo + hi);
        if heat_balance(x, kind, mid) < 0.0 {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    0.5 * (lo + hi)
}

/// IREQ in clo.
pub fn ireq_clo(x: &IreqInput, kind: Ireq) -> f64 {
    ireq(x, kind) / CLO
}

// ---------------------------------------------------------------------------
// Effective insulation

/// One worn layer as the balance sees it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct WornLayer {
    pub windproof: bool,
    pub clo: f64,
    pub impermeable: bool,
}

/// Basic insulation of the worn layers after wetting, clo: plain sum; under
/// precipitation each non-waterproof layer loses `mouillage_perte` unless a
/// waterproof layer is worn. Returns `(clo, wetted)`.
pub fn worn_basic_clo(v: &VParams, worn: &[WornLayer], precip_mm_h: f64) -> (f64, bool) {
    let raining = precip_mm_h >= v.mouillage_seuil_mm_h;
    let shell = worn.iter().any(|l| l.impermeable);
    let wetted = raining && !shell && worn.iter().any(|l| !l.impermeable && l.clo > 0.0);
    let keep = 1.0 - v.mouillage_perte.clamp(0.0, 1.0);
    let clo = worn
        .iter()
        .map(|l| {
            let c = l.clo.max(0.0);
            if wetted && !l.impermeable {
                c * keep
            } else {
                c
            }
        })
        .sum();
    (clo, wetted)
}

/// Static boundary-layer insulation of ISO 7933 (PHS), m²·K/W.
pub const I_A_STATIC: f64 = 0.111;

/// Resultant clothing insulation, clo: the basic `clo` corrected for the
/// relative air velocity and the runner's speed (ISO 7933:2004 PHS program).
pub fn resultant_clo(basic_clo: f64, v_ar: f64, speed_mps: f64) -> f64 {
    let clo = basic_clo.max(0.0);
    let icl = clo * CLO;
    let f_cl = 1.0 + 1.97 * icl;
    let v = v_ar.clamp(0.0, 3.0);
    let w = speed_mps.clamp(0.0, 1.5);
    let cor_cl = (1.044 * ((0.066 * v - 0.398) * v + (0.094 * w - 0.378) * w).exp()).min(1.0);
    let cor_ia = (((0.047 * v - 0.472) * v + (0.117 * w - 0.342) * w).exp()).min(1.0);
    let cor_tot = if clo <= 0.6 {
        ((0.6 - clo) * cor_ia + clo * cor_cl) / 0.6
    } else {
        cor_cl
    };
    let i_t = icl + I_A_STATIC / f_cl;
    ((i_t * cor_tot - cor_ia * I_A_STATIC / f_cl) / CLO).max(0.0)
}

// ---------------------------------------------------------------------------
// The balance at an instant

/// The weather the balance reads (US-30 `Conditions` at the runner).
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct ThermalWeather {
    pub t_c: f64,
    pub rh_pct: f64,
    /// At 10 m.
    pub wind_mps: f64,
    pub precip_mm_h: f64,
}

impl ThermalWeather {
    pub fn of(c: &crate::weather::Conditions) -> Self {
        Self {
            t_c: c.t_c,
            rh_pct: c.rh_pct,
            wind_mps: c.wind_mps,
            precip_mm_h: c.precip_mm_h,
        }
    }
}

/// Thermal state (page US-31).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ThermalState {
    #[serde(alias = "Froid")]
    Froid,
    #[default]
    #[serde(alias = "Confort")]
    Confort,
    #[serde(alias = "Chaud")]
    Chaud,
}

impl ThermalState {
    pub fn key(self) -> &'static str {
        match self {
            ThermalState::Froid => "froid",
            ThermalState::Confort => "confort",
            ThermalState::Chaud => "chaud",
        }
    }

    fn index(self) -> usize {
        match self {
            ThermalState::Froid => 0,
            ThermalState::Confort => 1,
            ThermalState::Chaud => 2,
        }
    }
}

/// Where the effective insulation sits against the IREQ band.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Band {
    Below,
    Within,
    Above,
}

/// The balance of an instant.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Balance {
    pub m_w_m2: f64,
    pub v_ar: f64,
    pub ireq_min_clo: f64,
    pub ireq_neutral_clo: f64,
    /// `t_a ≤ 10 °C`.
    pub in_domain: bool,
    /// Basic insulation worn (dry), clo.
    pub worn_clo: f64,
    /// After wetting and the wind / speed correction, clo.
    pub effective_clo: f64,
    pub wetted: bool,
    /// The raw state (before the 30 s dwell).
    pub raw: ThermalState,
    pub band: Band,
    /// Excess over the hot threshold, clo (0 when not above).
    pub excess_clo: f64,
}

/// The balance for the worn layers at metabolic rate `m_w_m2` and speed.
pub fn balance(
    v: &VParams,
    worn: &[WornLayer],
    w: &ThermalWeather,
    m_w_m2: f64,
    speed_mps: f64,
) -> Balance {
    let v_ar = relative_air_mps(v, w.wind_mps, speed_mps);
    let dry = worn.iter().map(|l| l.clo.max(0.)).sum();
    let (wet, wetted) = worn_basic_clo(v, worn, w.precip_mm_h);
    balance_at(
        v,
        w,
        m_w_m2,
        speed_mps,
        v_ar,
        dry,
        (
            wet,
            wetted,
            clothing_air(v_ar, worn.iter().any(|l| l.windproof)),
        ),
    )
}

fn clothing_air(air: f64, windproof: bool) -> f64 {
    if windproof {
        air - 0.35 * (air - 0.4).max(0.)
    } else {
        air
    }
}

fn balance_at(
    v: &VParams,
    w: &ThermalWeather,
    m_w_m2: f64,
    speed_mps: f64,
    v_ar: f64,
    worn_clo: f64,
    (wet_clo, wetted, air_inside): (f64, bool, f64),
) -> Balance {
    let x = IreqInput {
        m_w_m2,
        t_a: w.t_c,
        t_r: w.t_c,
        rh_pct: w.rh_pct,
        v_ar,
        walk: speed_mps.clamp(0.0, v.marche_max_mps),
    };
    let ireq_min_clo = ireq_clo(&x, Ireq::Min);
    let ireq_neutral_clo = ireq_clo(&x, Ireq::Neutral).max(ireq_min_clo);
    let in_domain = w.t_c <= v.domaine_t_max_c;
    let effective_clo = resultant_clo(wet_clo, air_inside, speed_mps);
    // Taper the running allowance beyond the cold domain. A light
    // top stays neutral even when the cold model returns zero.
    let warm = ((w.t_c - v.domaine_t_max_c) / 10.).clamp(0., 1.);
    let hot_at = ireq_neutral_clo.max(v.chaud_plancher_neutre_clo * (1. - 0.25 * warm));
    let excess_clo = (effective_clo - hot_at).max(0.0);
    let raw = if in_domain && effective_clo < ireq_min_clo {
        ThermalState::Froid
    } else if effective_clo > hot_at {
        ThermalState::Chaud
    } else {
        ThermalState::Confort
    };
    let band = if effective_clo < ireq_min_clo {
        Band::Below
    } else if effective_clo > ireq_neutral_clo {
        Band::Above
    } else {
        Band::Within
    };
    Balance {
        m_w_m2,
        v_ar,
        ireq_min_clo,
        ireq_neutral_clo,
        in_domain,
        worn_clo,
        effective_clo,
        wetted,
        raw,
        band,
        excess_clo,
    }
}

/// `g_V` of the clothing: 1 out of « Chaud »; else `1 + pente × excess`,
/// capped.
pub fn g_v(v: &VParams, state: ThermalState, excess_clo: f64) -> f64 {
    if state != ThermalState::Chaud {
        return 1.0;
    }
    (1.0 + v.g_v_pente_par_clo * excess_clo.max(0.0)).min(v.g_v_max.max(1.0))
}

// ---------------------------------------------------------------------------
// The Sac bar: required band at the planned effort

/// The required band and the worn marker of the Sac bar.
#[derive(Clone, Debug, PartialEq)]
pub struct Required {
    pub balance: Balance,
    /// The hour used (unix s) when from the forecast; `None`: now.
    pub hour_s: Option<i64>,
    pub t_c: f64,
    pub wind_mps: f64,
    pub precip_mm_h: f64,
}

/// The most demanding of `hours` (highest IREQ_min, then lowest
/// temperature) for the worn layers at `m_w_m2` and `speed_mps`.
pub fn most_demanding(
    v: &VParams,
    worn: &[WornLayer],
    hours: &[(Option<i64>, ThermalWeather)],
    m_w_m2: f64,
    speed_mps: f64,
) -> Option<Required> {
    hours
        .iter()
        .map(|(t, w)| Required {
            balance: balance(v, worn, w, m_w_m2, speed_mps),
            hour_s: *t,
            t_c: w.t_c,
            wind_mps: w.wind_mps,
            precip_mm_h: w.precip_mm_h,
        })
        .max_by(|a, b| {
            a.balance
                .ireq_min_clo
                .total_cmp(&b.balance.ireq_min_clo)
                .then(b.t_c.total_cmp(&a.t_c))
        })
}

// ---------------------------------------------------------------------------
// The run

/// One layer of the run (the run's copy, not the preparation).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct RunLayer {
    pub type_couche: TypeCouche,
    pub nom: String,
    pub clo: f64,
    pub masse_g: f64,
    pub impermeable: bool,
    pub worn: bool,
    pub windproof: bool,
    textile: Option<std::borrow::Cow<'static, str>>,
    worn_at_start: bool,
    pub(crate) wetness: f64,
}

impl RunLayer {
    pub(crate) fn drying_tau_s(&self, protected: bool) -> f64 {
        let drying_s = if !self.worn || protected {
            5400.
        } else {
            1800.
        };
        drying_s
            * if self.textile.as_deref() == Some("merinos") {
                1.3
            } else {
                1.
            }
    }
}

/// A layer put on or taken off (US-32's timestamped events).
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct LayerEvent {
    /// Session time (pauses excluded), s.
    pub t_s: f64,
    pub index: usize,
    pub worn: bool,
}

/// End-of-session thermal figures.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ThermalBilan {
    /// Time in each retained state, s: Froid (« Vous avez froid »),
    /// Confort, Chaud.
    pub froid_s: f64,
    pub confort_s: f64,
    pub chaud_s: f64,
    /// Time below / within / above the IREQ band (raw), s (US-32).
    pub band_s: [f64; 3],
    pub changes: u32,
}

/// The run's clothing and thermal balance. Ticks with the session (pauses
/// excluded).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Thermal {
    pub body_area_m2: f64,
    pub layers: Vec<RunLayer>,
    // No declared starting outfit: use the race base, without changing
    // mass, inventory or the indices of recorded clothing commands.
    base: Option<RunLayer>,
    /// The weather at the runner, set by the viewer each frame (`None`:
    /// no weather, the balance is inactive).
    pub weather: Option<ThermalWeather>,
    state: ThermalState,
    /// A different raw state and how long it has lasted, s.
    pending: Option<(ThermalState, f64)>,
    /// Time in the retained state, s.
    pub state_s: f64,
    pub last: Option<Balance>,
    pub froid_s: f64,
    pub confort_s: f64,
    pub chaud_s: f64,
    pub band_s: [f64; 3],
    pub changes: u32,
    /// Change under way: seconds still standing.
    pub change_left_s: f64,
    pub events: Vec<LayerEvent>,
    /// Session clock, s.
    pub clock_s: f64,
    /// « Vous avez froid » to show (entering Froid, then every 10 min).
    cold_message_due: bool,
    cold_message_clock_s: f64,
    /// Time the balance was active (layers and weather), s.
    pub active_s: f64,
    /// Slow component of exposure, seconds at equivalent full strain.
    pub(crate) dose_s: f64,
    /// Opt in per race so old command logs retain their original pacing.
    pub shell_cooling: bool,
}

impl Thermal {
    pub fn new(body_area_m2: f64) -> Self {
        Self {
            body_area_m2,
            layers: Vec::new(),
            base: None,
            weather: None,
            state: ThermalState::Confort,
            pending: None,
            state_s: 0.0,
            last: None,
            froid_s: 0.0,
            confort_s: 0.0,
            chaud_s: 0.0,
            band_s: [0.0; 3],
            changes: 0,
            change_left_s: 0.0,
            events: Vec::new(),
            clock_s: 0.0,
            cold_message_due: false,
            cold_message_clock_s: 0.0,
            active_s: 0.0,
            dose_s: 0.,
            shell_cooling: false,
        }
    }

    /// The run's layers from the Sac's.
    pub fn load(&mut self, v: &VParams, couches: &[Couche]) {
        self.layers = couches
            .iter()
            .map(|c| RunLayer {
                type_couche: c.type_couche,
                nom: c.nom.clone(),
                clo: c.clo_used(v),
                masse_g: c.masse_g,
                impermeable: c.impermeable,
                worn: c.portee_au_depart,
                windproof: c.coupe_vent,
                textile: c.textile().map(std::borrow::Cow::Borrowed),
                worn_at_start: c.portee_au_depart,
                wetness: 0.,
            })
            .collect();
        self.base = (!self.layers.iter().any(|l| l.worn)).then(|| RunLayer {
            type_couche: TypeCouche::Autre,
            nom: String::new(),
            clo: TypeCouche::MaillotLong.default_clo(v).unwrap_or_default()
                + TypeCouche::Short.default_clo(v).unwrap_or_default(),
            masse_g: 0.,
            impermeable: false,
            worn: true,
            windproof: false,
            textile: None,
            worn_at_start: true,
            wetness: 0.,
        });
        if !self.has_layers() {
            self.last = None;
            self.pending = None;
            self.state = ThermalState::Confort;
        }
    }

    /// Aventure starts in shorts only. Reattaching inventory after a
    /// checkpoint never restarts exposure timers or dries the base layer.
    pub(crate) fn load_adventure(&mut self, v: &VParams, couches: &[Couche]) {
        let mut outfit = Self::new(self.body_area_m2);
        outfit.load(v, couches);
        if let Some(base) = &mut outfit.base {
            base.clo = TypeCouche::Short.default_clo(v).unwrap_or_default();
            if let Some(previous) = &self.base {
                base.wetness = previous.wetness;
            }
        }
        self.layers = outfit.layers;
        self.base = outfit.base;
    }

    /// No layer changed this session.
    pub fn untouched(&self) -> bool {
        self.changes == 0
    }

    /// The preparation changed: the run follows it while untouched.
    pub fn follow(&mut self, v: &VParams, couches: &[Couche]) {
        if self.untouched() {
            self.load(v, couches);
        }
    }

    /// Neutralise current strain without erasing the session or drying layers.
    pub(crate) fn balance_in_hut(&mut self) {
        self.state = ThermalState::Confort;
        self.state_s = 0.;
        self.pending = None;
        self.last = None;
        self.dose_s = 0.;
        self.cold_message_due = false;
    }

    /// Sleeping at a staffed hut dries the current outfit. Leave packed
    /// garments packed, even if they were worn on the previous departure.
    pub(crate) fn dry_for_departure(&mut self) {
        for layer in &mut self.layers {
            layer.worn_at_start = layer.worn;
        }
        self.reset();
    }

    /// A new session: layers back to their start, counters at 0.
    pub fn reset(&mut self) {
        let mut layers = std::mem::take(&mut self.layers);
        let mut base = self.base.take();
        for l in layers.iter_mut().chain(&mut base) {
            l.worn = l.worn_at_start;
            l.wetness = 0.;
        }
        *self = Thermal {
            base,
            layers,
            weather: self.weather,
            shell_cooling: self.shell_cooling,
            ..Thermal::new(self.body_area_m2)
        };
    }

    pub fn has_layers(&self) -> bool {
        !self.layers.is_empty()
    }

    /// Layers and weather: the balance runs.
    pub fn active(&self) -> bool {
        (self.has_layers() || self.base.is_some()) && self.weather.is_some()
    }

    /// The retained state (Confort when inactive).
    pub fn state(&self) -> ThermalState {
        if self.active() {
            self.state
        } else {
            ThermalState::Confort
        }
    }

    /// Every layer, worn or packed, g (the live carried mass).
    pub fn carried_g(&self) -> f64 {
        self.layers.iter().map(|l| l.masse_g).sum()
    }

    pub fn worn(&self) -> Vec<WornLayer> {
        self.layers
            .iter()
            .chain(&self.base)
            .filter(|l| l.worn)
            .map(|l| WornLayer {
                windproof: l.windproof,
                clo: l.clo,
                impermeable: l.impermeable,
            })
            .collect()
    }

    /// Continuous clothing load above the neutral band. The 0.35 clo
    /// saturation scale and shell factor are sensitivity assumptions.
    pub(super) fn overheat(&self) -> f64 {
        if !self.active() {
            return 0.;
        }
        let resistance = if self
            .layers
            .iter()
            .any(|l| l.worn && l.impermeable && l.textile.as_deref() == Some("membrane"))
        {
            1.08
        } else if self.layers.iter().any(|l| l.worn && l.impermeable) {
            1.15
        } else {
            1.
        };
        self.last
            .map_or(0., |b| (resistance * b.excess_clo / 0.35).clamp(0., 1.))
    }

    /// Residual cooling of wet layers. The magnitude is a bounded assumption.
    pub(super) fn wet_strain(&self) -> f64 {
        let (Some(w), Some(b)) = (self.weather, self.last) else {
            return 0.;
        };
        if !self.active() || !b.wetted {
            return 0.;
        }
        let damp_clo: f64 = self
            .layers
            .iter()
            .chain(&self.base)
            .filter(|l| l.worn)
            .map(|l| l.wetness * l.clo)
            .sum();
        let damp = damp_clo / b.worn_clo.max(0.1);
        // Wetness already reduces insulation. Keep the extra cooling small
        // now that it also feeds the sustained cold dose and recovery.
        0.05 * damp * ((15. - w.t_c) / 10.).clamp(0., 1.) * (b.v_ar / 5.).clamp(0.25, 1.)
    }

    pub fn changing(&self) -> bool {
        self.change_left_s > 0.0
    }

    /// `g_V` of this instant (1 when inactive or out of « Chaud »).
    pub fn g_v(&self, v: &VParams) -> f64 {
        match (&self.last, self.active()) {
            (Some(b), true) => g_v(v, b.raw, b.excess_clo),
            _ => 1.0,
        }
    }

    /// Shortfall from minimum insulation. Start gently when the remaining
    /// margin is small, and taper over the last 4 °C of the IREQ range.
    pub(super) fn insulation_strain(&self, v: &VParams) -> f64 {
        let (Some(b), Some(w)) = (self.last, self.weather) else {
            return 0.;
        };
        let margin = b.ireq_min_clo - b.effective_clo;
        let gap = (margin / b.ireq_min_clo.max(0.5)).clamp(0., 1.);
        let near = ((margin + 0.08) / 0.16).clamp(0., 1.);
        let cool = ((v.domaine_t_max_c - w.t_c) / 4.).clamp(0., 1.);
        let smooth = |x: f64| x * x * (3. - 2. * x);
        (0.20 * smooth(near) + 0.75 * gap) * smooth(cool)
    }

    /// The dwell stabilises messages only. The recharge loss varies up to 30%.
    pub fn souffle_refill_scale(&self, v: &VParams) -> Option<f64> {
        let cold = self.insulation_strain(v).max(self.wet_strain());
        (cold > 0.).then(|| 1. - v.souffle_recharge_froid * (cold / 0.70).min(1.))
    }

    /// « Mettre / Retirer » layer `i`: it counts at once, the runner stands
    /// `changement_s`. One change at a time. Returns the standing time.
    pub fn toggle(&mut self, v: &VParams, i: usize) -> Result<f64, &'static str> {
        if self.changing() {
            return Err(ERR_CHANGING);
        }
        let none = self.layers.is_empty();
        let layer = self
            .layers
            .get_mut(i)
            .ok_or(if none { ERR_NO_LAYER } else { ERR_NO_SUCH })?;
        layer.worn = !layer.worn;
        let worn = layer.worn;
        self.changes += 1;
        self.change_left_s = v.changement_s;
        self.events.push(LayerEvent {
            t_s: self.clock_s,
            index: i,
            worn,
        });
        Ok(v.changement_s)
    }

    /// Raw balance on the first second back at the current effort and heading.
    /// Keep the weather fixed and the real session (including wetness) intact.
    pub fn preview_layer(
        &self,
        v: &VParams,
        index: usize,
        power_w: f64,
        speed_mps: f64,
        wind_alignment: Option<f64>,
    ) -> Option<Balance> {
        self.weather?;
        let mut next = self.clone();
        let stop = next.toggle(v, index).ok()?;
        // Soaking and drying depend on time and protection, not resting power.
        next.tick(v, 0., 0., stop);
        next.tick_directional(v, power_w, speed_mps, 1., wind_alignment);
        next.last
    }

    /// One unpaused tick of `dt` s at whole-body metabolic power `power_w`
    /// and speed `speed_mps`. No allocation beyond the worn list.
    pub fn tick(&mut self, v: &VParams, power_w: f64, speed_mps: f64, dt: f64) {
        self.tick_directional(v, power_w, speed_mps, dt, None);
    }

    pub(super) fn tick_directional(
        &mut self,
        v: &VParams,
        power_w: f64,
        speed_mps: f64,
        dt: f64,
        alignment: Option<f64>,
    ) {
        if !(dt > 0.0 && dt.is_finite()) {
            return;
        }
        self.clock_s += dt;
        self.change_left_s = (self.change_left_s - dt).max(0.0);
        let Some(w) = self.weather.filter(|_| self.active()) else {
            return;
        };
        let m = power_w.max(0.0) / self.body_area_m2.max(0.5);
        let body = body_wind_mps(v, w.wind_mps);
        let air = air_speed(speed_mps.max(0.), body, alignment.unwrap_or(0.))
            .clamp(v.v_ar_min_mps, v.v_ar_max_mps);
        let protected = self.layers.iter().any(|l| l.worn && l.impermeable);
        let rain = !protected && w.precip_mm_h >= v.mouillage_seuil_mm_h;
        let mut dry = 0.;
        let mut insulated = 0.;
        // Simulation time constants, not measured textile properties.
        // A shell stops new ingress without instantly drying the layers.
        // Snow wets more slowly than liquid precipitation. Allow partial
        // melting against the body, even below freezing.
        let snow = if rain {
            crate::weather::series::snow_fraction(
                &crate::weather::MeteoParams::v1().evolution,
                w.t_c,
            )
        } else {
            0.
        };
        let soak_s = 600. / (w.precip_mm_h.clamp(0.25, 5.) * (1. - 0.75 * snow));
        let repellent = self
            .layers
            .iter()
            .any(|l| l.worn && l.textile.as_deref() == Some("deperlant"));
        let soak_s = if repellent { 1.5 * soak_s } else { soak_s };
        for l in self.layers.iter_mut().chain(&mut self.base) {
            let wool = l.textile.as_deref() == Some("merinos");
            if !l.impermeable {
                if rain && l.worn {
                    l.wetness += (1. - l.wetness) * (-(-dt / soak_s).exp_m1());
                } else {
                    l.wetness *= (-dt / l.drying_tau_s(protected)).exp();
                }
            }
            if l.worn {
                dry += l.clo;
                insulated += l.clo
                    * (1.
                        - l.wetness
                            * v.mouillage_perte.clamp(0., 1.)
                            * if wool { 0.8 } else { 1. });
            }
        }
        // The shell limits ventilation inside the clothing, not the
        // actual wind acting on the body (drag and IREQ are unchanged).
        let air_inside = clothing_air(air, self.layers.iter().any(|l| l.worn && l.windproof));
        let mut b = balance_at(
            v,
            &w,
            m,
            speed_mps,
            air,
            dry,
            (insulated, dry - insulated > 1e-6, air_inside),
        );
        // A wet outer surface can dissipate heat while the inner layers
        // stay dry. Bounded game assumption, not a change to IREQ or the
        // cold insulation of the garment. Never add cooling in dry heat.
        if self.shell_cooling && protected && b.raw == ThermalState::Chaud {
            let rain = ((w.precip_mm_h - v.mouillage_seuil_mm_h) / 1.5).clamp(0., 1.);
            let cool = ((20. - w.t_c) / 10.).clamp(0., 1.);
            b.excess_clo = (b.excess_clo - 0.10 * rain * cool).max(0.);
            if b.excess_clo == 0. {
                b.raw = ThermalState::Confort;
            }
        }
        self.last = Some(b);
        self.active_s += dt;
        // The 30 s dwell.
        let before = self.state;
        if b.raw == self.state {
            self.pending = None;
        } else {
            let t = match self.pending {
                Some((s, t)) if s == b.raw => t + dt,
                _ => dt,
            };
            if t >= v.maintien_s {
                self.state = b.raw;
                self.pending = None;
            } else {
                self.pending = Some((b.raw, t));
            }
        }
        if self.state != before {
            self.state_s = 0.0;
            if self.state == ThermalState::Froid {
                self.cold_message_due = true;
                self.cold_message_clock_s = 0.0;
            } else {
                self.cold_message_due = false;
            }
        } else {
            self.state_s += dt;
        }
        if self.state == ThermalState::Froid {
            self.cold_message_clock_s += dt;
            if self.cold_message_clock_s >= v.rappel_froid_s {
                self.cold_message_clock_s = 0.0;
                self.cold_message_due = true;
            }
        }
        match self.state.index() {
            0 => self.froid_s += dt,
            1 => self.confort_s += dt,
            _ => self.chaud_s += dt,
        }
        let k = match b.band {
            Band::Below => 0,
            Band::Within => 1,
            Band::Above => 2,
        };
        self.band_s[k] += dt;
    }

    /// « Vous avez froid » is due (taken once).
    pub fn take_cold_message(&mut self) -> bool {
        let due = self.cold_message_due && self.state() == ThermalState::Froid;
        self.cold_message_due = false;
        due
    }

    pub fn cold_message_due(&self) -> bool {
        self.cold_message_due && self.state() == ThermalState::Froid
    }

    /// US-32: the most insulating packed (not worn) layer.
    pub fn most_insulating_packed(&self) -> Option<usize> {
        self.layers
            .iter()
            .enumerate()
            .filter(|(_, l)| !l.worn)
            .max_by(|a, b| a.1.clo.total_cmp(&b.1.clo))
            .map(|(i, _)| i)
    }

    /// US-32: a packed waterproof layer (rain).
    pub fn waterproof_packed(&self) -> Option<usize> {
        self.layers.iter().position(|l| !l.worn && l.impermeable)
    }

    /// US-32: the outer worn layer (« retirer la couche extérieure »): a
    /// worn waterproof layer, else the last worn one in the Sac's order.
    pub fn outer_worn(&self) -> Option<usize> {
        self.layers
            .iter()
            .position(|l| l.worn && l.impermeable)
            .or_else(|| self.layers.iter().rposition(|l| l.worn))
    }

    /// The bilan, `None` when the balance never ran.
    pub fn bilan(&self) -> Option<ThermalBilan> {
        (self.active_s > 0.0 || self.changes > 0).then_some(ThermalBilan {
            froid_s: self.froid_s,
            confort_s: self.confort_s,
            chaud_s: self.chaud_s,
            band_s: self.band_s,
            changes: self.changes,
        })
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::super::params::Params;
    use super::*;

    pub fn vp() -> &'static VParams {
        &Params::v1().vetements
    }

    pub fn veste() -> Couche {
        Couche {
            nom: "Veste imperméable".into(),
            type_couche: TypeCouche::Veste,
            masse_g: 320.0,
            impermeable: true,
            clo: None,
            portee_au_depart: false,
            coupe_vent: false,
            copie: Default::default(),
        }
    }

    pub fn polaire() -> Couche {
        Couche {
            nom: "Polaire légère".into(),
            type_couche: TypeCouche::Polaire,
            masse_g: 280.0,
            impermeable: false,
            clo: None,
            portee_au_depart: false,
            coupe_vent: false,
            copie: Default::default(),
        }
    }

    pub fn maillot() -> Couche {
        Couche {
            nom: "Maillot manches longues".into(),
            type_couche: TypeCouche::MaillotLong,
            masse_g: 160.0,
            impermeable: false,
            clo: None,
            portee_au_depart: true,
            coupe_vent: false,
            copie: Default::default(),
        }
    }

    fn input(m: f64, t: f64, v_ar: f64) -> IreqInput {
        IreqInput {
            m_w_m2: m,
            t_a: t,
            t_r: t,
            rh_pct: 80.0,
            v_ar,
            walk: 0.0,
        }
    }

    fn cold(t: f64, wind: f64, precip: f64) -> ThermalWeather {
        ThermalWeather {
            t_c: t,
            rh_pct: 80.0,
            wind_mps: wind,
            precip_mm_h: precip,
        }
    }

    #[test]
    fn layer_validation_and_draft() {
        assert!(veste().is_valid());
        let mut c = veste();
        c.nom = "  ".into();
        c.masse_g = 0.0;
        c.clo = Some(4.0);
        let fields: Vec<_> = c.errors().into_iter().map(|e| e.0).collect();
        assert_eq!(
            fields,
            vec![CoucheField::Nom, CoucheField::Masse, CoucheField::Clo]
        );
        c = veste();
        c.nom = "x".repeat(41);
        assert!(!c.is_valid());
        // « Autre » needs a clo.
        let mut autre = veste();
        autre.type_couche = TypeCouche::Autre;
        assert_eq!(autre.errors(), vec![(CoucheField::Clo, ERR_CLO_AUTRE)]);
        autre.clo = Some(0.1);
        assert!(autre.is_valid());
        // The draft: decimal comma, empty clo = the type's default.
        let mut d = CoucheDraft {
            type_couche: TypeCouche::Polaire,
            ..CoucheDraft::default()
        };
        d.set(CoucheField::Nom, " Polaire ");
        d.set(CoucheField::Masse, "280");
        let p = d.validate().unwrap();
        assert_eq!((p.nom.as_str(), p.masse_g, p.clo), ("Polaire", 280.0, None));
        assert!(p.portee_au_depart);
        d.set(CoucheField::Clo, "0,3");
        assert_eq!(d.validate().unwrap().clo, Some(0.3));
        d.set(CoucheField::Clo, "abc");
        assert_eq!(d.validate().unwrap_err(), vec![(CoucheField::Clo, ERR_CLO)]);
        let back = CoucheDraft::from_couche(&Couche {
            clo: Some(0.25),
            ..polaire()
        });
        assert_eq!((back.masse.as_str(), back.clo.as_str()), ("280", "0,25"));
        assert_eq!(back.get(CoucheField::Clo), "0,25");
        assert_eq!(CoucheField::from_id("sac-v-clo"), Some(CoucheField::Clo));
        for t in TypeCouche::ALL {
            assert_eq!(TypeCouche::parse(t.key()), Some(t));
        }
    }

    #[test]
    fn clo_defaults_come_from_the_json() {
        let v = vp();
        assert_eq!(TypeCouche::Veste.default_clo(v), Some(0.36));
        assert_eq!(TypeCouche::MaillotCourt.default_clo(v), Some(0.08));
        assert_eq!(TypeCouche::VesteIsolante.default_clo(v), Some(0.44));
        assert_eq!(TypeCouche::Autre.default_clo(v), None);
        for t in TypeCouche::ALL {
            if t != TypeCouche::Autre {
                assert!(t.default_clo(v).is_some(), "{t:?}");
            }
        }
        assert_eq!(veste().clo_used(v), 0.36);
        assert_eq!(
            Couche {
                clo: Some(0.2),
                ..veste()
            }
            .clo_used(v),
            0.2
        );
    }

    #[test]
    fn serde_and_sanitising() {
        let json = serde_json::to_value(veste()).unwrap();
        assert_eq!(json["type"], "veste");
        assert_eq!(json["masse_g"], 320.0);
        let back: Couche = serde_json::from_value(json).unwrap();
        assert_eq!(back, veste());
        let dirty = serde_json::json!([
            {"nom": "", "type": "veste", "masse_g": 300},
            {"nom": "Bonnet", "type": "chapeau", "masse_g": 50},
            {"nom": "Autre", "type": "autre", "masse_g": 50},
            {"nom": " Polaire ", "type": "polaire", "masse_g": 280},
            "nope"
        ]);
        let kept = sanitise_couches(Some(&dirty));
        assert_eq!(kept.len(), 1);
        assert_eq!(kept[0].nom, "Polaire");
        assert!(kept[0].portee_au_depart, "worn by default");
        assert!(sanitise_couches(Some(&serde_json::Value::Null)).is_empty());
        assert!(sanitise_couches(None).is_empty());
        let many = serde_json::Value::Array(
            (0..20)
                .map(|_| serde_json::to_value(veste()).unwrap())
                .collect(),
        );
        assert_eq!(sanitise_couches(Some(&many)).len(), MAX_COUCHES);
    }

    #[test]
    fn du_bois_and_air() {
        // 70 kg, 1,75 m: ≈ 1,85 m².
        assert!((du_bois_m2(70.0, 1.75) - 1.85).abs() < 0.01);
        // Saturated pressure: ≈ 0,611 kPa at 0 °C, ≈ 2,34 at 20 °C.
        assert!((p_sat_kpa(0.0) - 0.611).abs() < 0.01);
        assert!((p_sat_kpa(20.0) - 2.34).abs() < 0.03);
        let v = vp();
        assert!((body_wind_mps(v, 9.0) - 6.03).abs() < 1e-9);
        // √(6,03² + 0) clamped; still air: 0,4.
        assert_eq!(relative_air_mps(v, 0.0, 0.0), 0.4);
        assert!((relative_air_mps(v, 0.0, 3.0) - 3.0).abs() < 1e-12);
        assert_eq!(relative_air_mps(v, 40.0, 3.0), 10.0);
        // I_a,r ≈ 0,082 m²K/W at 0,4 m/s standing.
        assert!((i_a_r(0.4, 0.0) - 0.0821).abs() < 1e-3);
        assert!(i_a_r(5.0, 1.0) < i_a_r(0.4, 0.0));
    }

    /// The solution balances the heat exchange (residual ≈ 0) and lands in
    /// the ranges ISO 11079 publishes for light work in the cold.
    #[test]
    fn ireq_balances_and_is_plausible() {
        let x = input(90.0, -10.0, 0.4);
        let min = ireq(&x, Ireq::Min);
        let neu = ireq(&x, Ireq::Neutral);
        assert!(heat_balance(&x, Ireq::Min, min).abs() < 1e-6);
        assert!(heat_balance(&x, Ireq::Neutral, neu).abs() < 1e-6);
        assert!(neu > min, "neutral needs more than minimal");
        // Light work (90 W/m²) at −10 °C: a few clo (ISO 11079 orders of
        // magnitude, 2–4 clo).
        let (a, b) = (min / CLO, neu / CLO);
        assert!((1.5..4.0).contains(&a), "{a}");
        assert!((2.0..5.0).contains(&b), "{b}");
        // Running (400 W/m²) at −5 °C needs well under 1 clo.
        let run = input(400.0, -5.0, 3.0);
        let r = ireq_clo(&run, Ireq::Min);
        assert!((0.0..0.8).contains(&r), "{r}");
    }

    #[test]
    fn ireq_is_monotone_colder_windier_lower_m() {
        let base = input(200.0, -5.0, 1.0);
        for kind in [Ireq::Min, Ireq::Neutral] {
            let i0 = ireq(&base, kind);
            let colder = ireq(
                &IreqInput {
                    t_a: -15.0,
                    t_r: -15.0,
                    ..base
                },
                kind,
            );
            let windier = ireq(&IreqInput { v_ar: 6.0, ..base }, kind);
            let lazier = ireq(
                &IreqInput {
                    m_w_m2: 120.0,
                    ..base
                },
                kind,
            );
            assert!(colder > i0 && windier > i0 && lazier > i0, "{kind:?}");
        }
        // Warm enough: no clothing needed (bounded at 0).
        let warm = input(500.0, 25.0, 3.0);
        assert_eq!(ireq(&warm, Ireq::Min), 0.0);
    }

    #[test]
    fn worn_sum_wetting_and_shell() {
        let v = vp();
        let fleece = WornLayer {
            windproof: false,
            clo: 0.25,
            impermeable: false,
        };
        let shirt = WornLayer {
            windproof: false,
            clo: 0.20,
            impermeable: false,
        };
        let shell = WornLayer {
            windproof: false,
            clo: 0.36,
            impermeable: true,
        };
        // Plain sum, dry.
        assert_eq!(worn_basic_clo(v, &[fleece, shirt], 0.0), (0.45, false));
        // Rain: each non-waterproof layer loses half.
        let (wet, w) = worn_basic_clo(v, &[fleece, shirt], 2.0);
        assert!(w && (wet - 0.225).abs() < 1e-12);
        // Under a waterproof layer worn: protected.
        let (dry, w2) = worn_basic_clo(v, &[fleece, shirt, shell], 2.0);
        assert!(!w2 && (dry - 0.81).abs() < 1e-12);
        // Drizzle under the threshold: dry.
        assert!(!worn_basic_clo(v, &[fleece], 0.05).1);
    }

    #[test]
    fn wind_and_speed_reduce_the_resultant_insulation() {
        let still = resultant_clo(1.0, 0.4, 0.0);
        let windy = resultant_clo(1.0, 3.0, 0.0);
        let running = resultant_clo(1.0, 3.0, 3.0);
        assert!(still > windy && windy > running);
        assert!(still <= 1.0 + 1e-9 && still > 0.8);
        assert!(running > 0.0);
        assert_eq!(resultant_clo(0.0, 3.0, 3.0), 0.0);
        // Continuity at 0,6 clo.
        let below = resultant_clo(0.6 - 1e-9, 2.0, 1.0);
        let above = resultant_clo(0.6 + 1e-9, 2.0, 1.0);
        assert!((below - above).abs() < 1e-6);
    }

    #[test]
    fn states_domain_and_g_v() {
        let v = vp();
        let tee = [WornLayer {
            windproof: false,
            clo: 0.08,
            impermeable: false,
        }];
        let heavy = [
            WornLayer {
                windproof: false,
                clo: 0.44,
                impermeable: false,
            },
            WornLayer {
                windproof: false,
                clo: 0.25,
                impermeable: false,
            },
            WornLayer {
                windproof: false,
                clo: 0.20,
                impermeable: false,
            },
        ];
        // −10 °C, standing (M ≈ 50 W/m²) in a T-shirt: cold.
        let b = balance(v, &tee, &cold(-10.0, 5.0, 0.0), 50.0, 0.0);
        assert!(b.in_domain);
        assert_eq!((b.raw, b.band), (ThermalState::Froid, Band::Below));
        // Running hard at 5 °C in a doudoune + fleece + shirt: hot.
        let h = balance(v, &heavy, &cold(5.0, 1.0, 0.0), 450.0, 3.0);
        assert_eq!(h.raw, ThermalState::Chaud);
        assert!(h.excess_clo > 0.0);
        let gv = g_v(v, ThermalState::Chaud, h.excess_clo);
        assert!(gv > 1.0 && gv <= 1.5);
        assert_eq!(g_v(v, ThermalState::Chaud, 10.0), 1.5, "capped");
        assert_eq!(g_v(v, ThermalState::Confort, h.excess_clo), 1.0);
        assert_eq!(g_v(v, ThermalState::Froid, h.excess_clo), 1.0);
        // Out of the domain (> 10 °C): never cold, even standing naked-ish.
        let warm = balance(v, &tee, &cold(14.0, 8.0, 0.0), 50.0, 0.0);
        assert!(!warm.in_domain);
        assert_ne!(warm.raw, ThermalState::Froid);
        // A light running kit never counts as too warm (floor 0,2 clo).
        let kit = [
            WornLayer {
                windproof: false,
                clo: 0.08,
                impermeable: false,
            },
            WornLayer {
                windproof: false,
                clo: 0.06,
                impermeable: false,
            },
        ];
        let summer = balance(v, &kit, &cold(25.0, 1.0, 0.0), 450.0, 3.0);
        assert_eq!(summer.raw, ThermalState::Confort);
        // Rain wets the fleece: the effective insulation drops.
        let fleece = [WornLayer {
            windproof: false,
            clo: 0.25,
            impermeable: false,
        }];
        let dry = balance(v, &fleece, &cold(2.0, 3.0, 0.0), 300.0, 2.5);
        let wet = balance(v, &fleece, &cold(2.0, 3.0, 3.0), 300.0, 2.5);
        assert!(wet.wetted && wet.effective_clo < dry.effective_clo);
    }

    fn run_with(layers: &[Couche]) -> Thermal {
        let mut t = Thermal::new(1.85);
        t.load(vp(), layers);
        t
    }

    #[test]
    fn shell_reduces_internal_ventilation_and_small_excess_is_proportional() {
        let c = crate::catalogue::bundled();
        let shell = c
            .get("patagonia-houdini-homme")
            .unwrap()
            .to_couche(&c.revision)
            .unwrap();
        assert_eq!(shell.clo_used(vp()), 0.12);
        let mut t = run_with(&[shell]);
        let mut layers = t.worn();
        let wx = cold(5., 4., 0.);
        let shield = balance(vp(), &layers, &wx, 250., 1.);
        layers[0].windproof = false;
        let open = balance(vp(), &layers, &wx, 250., 1.);
        assert!(shield.effective_clo > open.effective_clo);
        assert_eq!(shield.ireq_min_clo, open.ireq_min_clo);
        t.weather = Some(wx);
        t.state = ThermalState::Chaud;
        t.last = Some(Balance {
            excess_clo: 0.001,
            ..shield
        });
        assert!(t.overheat() > 0. && t.overheat() < 0.01);
        t.last.as_mut().unwrap().excess_clo = 0.4;
        assert_eq!(t.overheat(), 1.);
    }

    #[test]
    fn preview_layer_keeps_wet_insulation_through_the_stop_and_resumes_in_the_same_wind() {
        let mut fleece = polaire();
        fleece.portee_au_depart = true;
        let mut shell = veste();
        shell.coupe_vent = true;
        let mut runner = run_with(&[fleece, shell]);
        runner.shell_cooling = true;
        for (wind, alignment) in [(0., None), (6., Some(1.)), (6., Some(-1.))] {
            runner.reset();
            runner.weather = Some(ThermalWeather {
                rh_pct: 85.,
                ..cold(5., wind, 1.)
            });
            let power = 250. * runner.body_area_m2;
            runner.tick_directional(vp(), power, 2., 600., alignment);
            let mut actual = runner.clone();
            let preview = runner.preview_layer(vp(), 1, power, 2., alignment).unwrap();
            assert_eq!(runner, actual);
            let stop = actual.toggle(vp(), 1).unwrap();
            for _ in 0..stop as u32 {
                actual.tick(vp(), 90., 0., 1.);
            }
            actual.tick_directional(vp(), power, 2., 1., alignment);
            let resumed = actual.last.unwrap();
            assert!(preview.wetted);
            assert_eq!(preview.raw, resumed.raw);
            assert_eq!(preview.v_ar, resumed.v_ar);
            assert!((preview.effective_clo - resumed.effective_clo).abs() < 1e-10);
            if wind == 0. {
                assert_eq!(preview.raw, ThermalState::Froid);
            }
        }
    }

    #[test]
    fn preview_layer_starts_soaking_during_removal_and_hides_unavailable_changes() {
        let mut runner = run_with(&[maillot(), veste()]);
        assert!(runner.preview_layer(vp(), 1, 600., 2., None).is_none());
        runner.weather = Some(cold(8., 4., 1.));
        let stop = runner.toggle(vp(), 1).unwrap();
        assert!(runner.preview_layer(vp(), 1, 600., 2., None).is_none());
        runner.tick(vp(), 90., 0., stop);
        assert!(!runner.last.unwrap().wetted);
        let preview = runner.preview_layer(vp(), 1, 600., 2., None).unwrap();
        assert!(preview.wetted);
        runner.toggle(vp(), 1).unwrap();
        for _ in 0..stop as u32 {
            runner.tick(vp(), 90., 0., 1.);
        }
        runner.tick(vp(), 600., 2., 1.);
        assert!((preview.effective_clo - runner.last.unwrap().effective_clo).abs() < 1e-10);
    }

    #[test]
    fn moisture_survives_shelter_and_gear_changes_and_resets() {
        let mut t = run_with(&[maillot(), veste()]);
        t.weather = Some(cold(5., 6., 5.));
        t.tick(vp(), 350., 2., 1.);
        let first = t.last.unwrap().effective_clo;
        t.tick(vp(), 350., 2., 599.);
        assert!(t.last.unwrap().effective_clo < first && t.wet_strain() > 0.);
        let soaked = t.layers[0].wetness;
        t.toggle(vp(), 1).unwrap();
        t.tick(vp(), 350., 2., 60.);
        assert!(t.layers[0].wetness < soaked && t.layers[0].wetness > 0.8);
        t.weather = Some(cold(5., 6., 0.));
        t.tick(vp(), 350., 2., 3600.);
        assert!(t.layers[0].wetness < 0.6 && t.last.unwrap().wetted);
        t.reset();
        assert_eq!(t.layers[0].wetness, 0.);
        t.toggle(vp(), 1).unwrap();
        t.weather = Some(cold(5., 6., 5.));
        t.tick(vp(), 350., 2., 3600.);
        assert!(!t.last.unwrap().wetted);
    }

    #[test]
    fn dwell_keeps_the_state_from_flickering() {
        let v = vp();
        let mut t = run_with(&[maillot()]);
        t.weather = Some(cold(-10.0, 5.0, 0.0));
        assert_eq!(t.state(), ThermalState::Confort);
        // Standing in the cold: Froid only after 30 s.
        for _ in 0..29 {
            t.tick(v, 90.0, 0.0, 1.0);
        }
        assert_eq!(t.state(), ThermalState::Confort);
        t.tick(v, 90.0, 0.0, 1.0);
        assert_eq!(t.state(), ThermalState::Froid);
        assert!(t.take_cold_message());
        assert!(!t.take_cold_message(), "once");
        // A short warm blip does not leave Froid.
        t.weather = Some(cold(25.0, 0.0, 0.0));
        for _ in 0..10 {
            t.tick(v, 90.0, 0.0, 1.0);
        }
        t.weather = Some(cold(-10.0, 5.0, 0.0));
        t.tick(v, 90.0, 0.0, 1.0);
        assert_eq!(t.state(), ThermalState::Froid);
        // The reminder every 10 min in Froid.
        for _ in 0..600 {
            t.tick(v, 90.0, 0.0, 1.0);
        }
        assert!(t.take_cold_message());
        assert!(t.froid_s > 600.0 && t.confort_s >= 29.0);
        assert!(t.band_s[0] > 0.0);
        assert_eq!(
            t.souffle_refill_scale(v),
            Some(1.0 - 0.30),
            "×0,70 in Froid"
        );
    }

    #[test]
    fn implicit_base_persists_under_a_shell_but_never_replaces_removed_clothing() {
        let v = vp();
        let mut implicit = run_with(&[veste()]);
        implicit.weather = Some(cold(1., 5., 2.));
        implicit.tick(v, 90., 0., 600.);
        let base = implicit.last.unwrap();
        assert!(base.wetted && (base.worn_clo - 0.26).abs() < 1e-9);
        implicit.toggle(v, 0).unwrap();
        implicit.tick(v, 90., 0., 30.);
        assert!(implicit.last.unwrap().wetted);
        assert_eq!(implicit.worn().len(), 2);
        implicit.reset();
        implicit.weather = Some(cold(1., 5., 0.));
        implicit.tick(v, 90., 0., 1.);
        assert!(!implicit.last.unwrap().wetted);
        assert_eq!(implicit.last.unwrap().worn_clo, base.worn_clo);
        let mut explicit = run_with(&[maillot()]);
        explicit.toggle(v, 0).unwrap();
        assert!(explicit.worn().is_empty());
    }

    #[test]
    fn cold_recharge_tracks_temperature_even_with_a_large_insulation_gap() {
        let v = vp();
        let refill = |temp| {
            let mut t = run_with(&[maillot()]);
            t.weather = Some(cold(temp, 6., 0.));
            t.tick(v, 50., 0., 60.);
            t.souffle_refill_scale(v).unwrap_or(1.)
        };
        assert!(refill(6.) < refill(8.) && refill(8.) < refill(9.));
        assert!(refill(9.) < refill(10.));
    }

    #[test]
    fn snow_soaks_more_slowly_and_cold_recharge_varies_before_the_alert() {
        let v = vp();
        let sample = |temp| {
            let mut t = run_with(&[maillot()]);
            t.weather = Some(cold(temp, 3., 1.));
            t.tick(v, 90., 0., 10.);
            assert_eq!(t.state(), ThermalState::Confort);
            (t.layers[0].wetness, t.souffle_refill_scale(v).unwrap())
        };
        let snow = sample(-3.);
        let mix = sample(1.);
        let rain = sample(8.);
        assert!(snow.0 < mix.0 && mix.0 < rain.0);
        assert!(snow.1 < rain.1 && rain.1 < 1.);
    }

    #[test]
    fn implicit_outfit_needs_weather_and_adds_no_inventory() {
        let v = vp();
        let mut none = run_with(&[]);
        none.weather = Some(cold(-20.0, 15.0, 5.0));
        for _ in 0..120 {
            none.tick(v, 50.0, 0.0, 1.0);
        }
        assert!(none.active() && !none.has_layers());
        assert_eq!(none.state(), ThermalState::Froid);
        assert_eq!(none.g_v(v), 1.0);
        assert_eq!(none.souffle_refill_scale(v), Some(0.7));
        assert_eq!(none.carried_g(), 0.0);
        assert!(none.bilan().unwrap().froid_s > 0.);
        let mut dry = run_with(&[maillot()]);
        for _ in 0..120 {
            dry.tick(v, 50.0, 0.0, 1.0);
        }
        assert!(!dry.active() && dry.bilan().is_none());
    }

    #[test]
    fn toggle_counts_and_stands_30_s() {
        let v = vp();
        let mut t = run_with(&[veste(), polaire(), maillot()]);
        assert_eq!(t.carried_g(), 320.0 + 280.0 + 160.0, "worn and packed");
        assert_eq!(t.worn().len(), 1);
        t.tick(v, 100.0, 0.0, 5.0);
        assert_eq!(t.toggle(v, 0), Ok(30.0));
        assert!(t.layers[0].worn && t.changing());
        assert_eq!(t.toggle(v, 1), Err(ERR_CHANGING), "one at a time");
        t.tick(v, 100.0, 0.0, 29.0);
        assert!(t.changing());
        t.tick(v, 100.0, 0.0, 1.0);
        assert!(!t.changing());
        assert_eq!(t.toggle(v, 0), Ok(30.0));
        assert!(!t.layers[0].worn);
        assert_eq!(t.changes, 2);
        assert_eq!(
            t.events,
            vec![
                LayerEvent {
                    t_s: 5.0,
                    index: 0,
                    worn: true
                },
                LayerEvent {
                    t_s: 35.0,
                    index: 0,
                    worn: false
                }
            ]
        );
        assert_eq!(t.carried_g(), 760.0, "the mass does not change");
        assert!(!t.untouched());
        // The run follows the preparation only while untouched.
        t.follow(v, &[]);
        assert_eq!(t.layers.len(), 3);
        t.reset();
        assert_eq!(t.changes, 0);
        assert!(!t.layers[0].worn && t.layers[2].worn, "start state");
        t.follow(v, &[]);
        assert!(t.layers.is_empty());
        // US-32 helpers.
        let u = run_with(&[veste(), polaire(), maillot()]);
        assert_eq!(u.most_insulating_packed(), Some(0));
        assert_eq!(u.waterproof_packed(), Some(0));
        assert_eq!(u.outer_worn(), Some(2));
    }

    #[test]
    fn most_demanding_hour_for_the_sac_bar() {
        let v = vp();
        let worn = [WornLayer {
            windproof: false,
            clo: 0.2,
            impermeable: false,
        }];
        let hours = [
            (Some(1), cold(2.0, 2.0, 0.0)),
            (Some(2), cold(-3.0, 8.0, 0.0)),
            (Some(3), cold(0.0, 1.0, 0.0)),
        ];
        let r = most_demanding(v, &worn, &hours, 300.0, 2.8).unwrap();
        assert_eq!(r.hour_s, Some(2));
        assert!(r.balance.ireq_neutral_clo >= r.balance.ireq_min_clo);
        assert!(most_demanding(v, &worn, &[], 300.0, 2.8).is_none());
    }
}
