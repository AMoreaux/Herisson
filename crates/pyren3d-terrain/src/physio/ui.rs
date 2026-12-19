//! Markup and wording of the profile form (MockProfil) and of the Réaliste
//! readout, in French typography. The viewer paints these strings and
//! routes clicks by `data-pf`.

use super::model::{vo2max_at, Engine, GaitKind, Readout, Surface};
use super::params::Params;
use super::profile::{Carbs, Draft, EstimateNote, Field, HrZones, ThresholdKind};
use super::storage::Role;
use crate::peaks::format_metres;

fn esc(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// « 5:07 min/km »; « — » when standing.
pub fn format_pace_min_km(v: f64) -> String {
    if v.is_nan() || v <= 0.05 {
        return "—".to_string();
    }
    let s = (1_000.0 / v).round() as u64;
    if s >= 100 * 60 {
        return "—".to_string();
    }
    format!("{}:{:02}\u{202f}min/km", s / 60, s % 60)
}

/// « 4 h 10 », « 45 min ».
pub fn format_duration_hm(seconds: f64) -> String {
    let m = (seconds.max(0.0) / 60.0).round() as u64;
    if m < 60 {
        format!("{m}\u{a0}min")
    } else {
        format!("{}\u{a0}h\u{a0}{:02}", m / 60, m % 60)
    }
}

/// « 48,7 ».
pub fn format_one(x: f64) -> String {
    format!("{x:.1}").replace('.', ",")
}

/// « 5 déc. 2026 ».
pub fn format_date_fr(ms: f64) -> String {
    const MONTHS: [&str; 12] = [
        "janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.",
        "déc.",
    ];
    let (y, m, d) = crate::sun::civil_from_days((ms / 86_400_000.0).floor() as i64);
    format!("{d}\u{a0}{} {y}", MONTHS[(m as usize).clamp(1, 12) - 1])
}

/// Signed percent « +14 % », « −3 % ».
pub fn format_grade_pct(slope: f64) -> String {
    let p = (slope * 100.0).round() as i64;
    match p {
        0 => "0\u{202f}%".to_string(),
        p if p > 0 => format!("+{p}\u{202f}%"),
        p => format!("−{}\u{202f}%", -p),
    }
}

/// US-33 (S-2): the « Profil » pill of the HUD: « Profil » without a
/// profile, « Profil · VO2 52 » once one is saved (rounded VO2max).
pub fn hud_pill_text(profile: Option<&super::profile::Profile>) -> String {
    match profile {
        Some(p) if p.vo2max.is_finite() && p.vo2max > 0.0 => {
            format!("Profil · VO2\u{a0}{:.0}", p.vo2max)
        }
        _ => "Profil".to_string(),
    }
}

/// What the form shows besides the draft.
#[derive(Clone, Debug, PartialEq)]
pub struct FormView<'a> {
    pub draft: &'a Draft,
    pub errors: &'a [(Field, &'static str)],
    /// First profile opened from solo preparation, before expanding the dialog.
    pub course_setup: bool,
    pub role: Role,
    pub consent_checked: bool,
    pub account_ready: bool,
    pub sync_status: &'a str,
    pub confirm_revoke: bool,
    /// Opened at sign-in to offer storing the local profile in the account.
    pub migration: bool,
    /// Footer message (failure of a save…).
    pub message: Option<&'a str>,
    pub saving: bool,
    /// Ground altitude here (runner or camera), for the right column.
    pub altitude_m: Option<f64>,
}

fn error_of(errors: &[(Field, &'static str)], f: Field) -> &'static str {
    errors.iter().find(|(g, _)| *g == f).map_or("", |(_, e)| *e)
}

#[allow(clippy::too_many_arguments)]
fn field_markup(
    f: Field,
    label: &str,
    unit: &str,
    value: &str,
    errors: &[(Field, &'static str)],
    badge: Option<bool>,
    estimate: Option<&str>,
    placeholder: &str,
    note: Option<&EstimateNote>,
) -> String {
    let err = error_of(errors, f);
    // US-33 (P1-3): the feedback of « Estimer », under the field.
    let note = note.filter(|n| n.field == f).map_or(String::new(), |n| {
        if n.ok {
            format!(
                r#"<p class="pf-estnote" id="{id}-est" role="status" data-ok="true"><strong>{t}</strong> <span class="pf-badge is-hyp">Estimation</span><br/><span class="pf-estm">{m}</span></p>"#,
                id = f.id(),
                t = esc(&n.text),
                m = esc(&n.method)
            )
        } else {
            format!(
                r#"<p class="pf-estnote" id="{id}-est" role="status" data-ok="false">{t}</p>"#,
                id = f.id(),
                t = esc(&n.text)
            )
        }
    });
    let badge = badge.map_or(String::new(), |shown| {
        format!(
            r#"<span class="pf-badge is-est" id="{id}-badge"{h}>Estimée</span>"#,
            id = f.id(),
            h = if shown { "" } else { " hidden" }
        )
    });
    let estimate = estimate.map_or(String::new(), |action| {
        format!(r#"<button type="button" class="pf-est" data-pf="{action}" aria-label="Estimer la {label}">Estimer</button>"#)
    });
    format!(
        r#"<div class="pf-field"><label class="pf-label" for="{id}">{label}</label><div class="pf-row"><input id="{id}" class="pf-input" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" value="{v}" placeholder="{placeholder}" aria-describedby="{id}-err"{inv}/><span class="pf-unit">{unit}</span>{estimate}{badge}</div><p class="pf-err" id="{id}-err" role="alert">{err}</p>{note}</div>"#,
        id = f.id(),
        v = esc(value),
        inv = if err.is_empty() {
            ""
        } else {
            r#" aria-invalid="true""#
        },
    )
}

pub fn sheet_zones(draft: &Draft) -> Option<serde_json::Value> {
    use super::profile::{parse_number, HR_MAX, HR_RESERVE_MIN, HR_REST};
    let max = parse_number(&draft.hr_max).ok()??;
    if !(HR_MAX.0..=HR_MAX.1).contains(&max) {
        return None;
    }
    let rest = parse_number(&draft.hr_rest)
        .ok()
        .flatten()
        .filter(|r| (HR_REST.0..=HR_REST.1).contains(r) && max - r >= HR_RESERVE_MIN);
    let params = Params::v1();
    let zones = super::model::Zones::new(
        params,
        draft
            .validate(true)
            .ok()
            .and_then(|p| p.threshold_fcr(params)),
    );
    Some(serde_json::json!({
        "max": max,
        "mode": draft.hr_zones,
        "starts": {
            "max": HrZones::Max.starts(max),
            "reserve": rest.map(|r| super::athlete_ui::zone_starts(HrZones::Reserve, max, r, zones)),
        }
    }))
}

/// The right column « Ce que le modèle en déduit », from whatever part of
/// the draft is valid.
pub fn derived_markup(draft: &Draft, altitude_m: Option<f64>) -> String {
    estimates(draft, altitude_m, false)
}

pub fn sheet_estimates(draft: &Draft, altitude_m: Option<f64>) -> String {
    estimates(draft, altitude_m, true)
}

fn estimates(draft: &Draft, altitude_m: Option<f64>, inline: bool) -> String {
    let p = Params::v1();
    let n = |s: &str| super::profile::parse_number(s).ok().flatten();
    let vo2 = n(&draft.vo2max).filter(|v| (20.0..=90.0).contains(v));
    let hr_max = n(&draft.hr_max).filter(|v| (120.0..=230.0).contains(v));
    let hr_rest = n(&draft.hr_rest).filter(|v| (30.0..=110.0).contains(v));
    let mut rows = String::new();
    let row = |k: &str, v: &str, note: &str| {
        format!(
            r#"<div class="pf-d"><span class="pf-dk">{k}</span><span class="pf-dv">{v}</span>{}</div>"#,
            if note.is_empty() {
                String::new()
            } else {
                format!(r#"<span class="pf-dn">{note}</span>"#)
            }
        )
    };
    let dash = "—";
    if inline {
        rows.push_str(r#"<section><h3>VO₂max en altitude</h3><p>En ml/kg/min, selon ta VO₂max en plaine.</p>"#);
    }
    for h in [1_000.0, 2_000.0, 3_000.0] {
        let v = vo2.map_or(dash.to_string(), |v| format_one(vo2max_at(p, v, h).0));
        let height = format_metres(h);
        let label = if inline {
            height
        } else {
            format!("VO2max à {height}")
        };
        rows.push_str(&row(&label, &v, ""));
    }
    if !inline {
        rows.push_str(r#"<p class="pf-dnote">au-delà de 2 800 m : extrapolation</p>"#);
    }
    if let Some(h) = altitude_m {
        let v = vo2.map_or(dash.to_string(), |v| format_one(vo2max_at(p, v, h).0));
        let height = format_metres(h.round());
        let label = if inline {
            format!("Position actuelle · {height}")
        } else {
            format!("VO2max ici ({height})")
        };
        let note = if !inline && h > p.altitude.validated_max_m {
            "extrapolation"
        } else {
            ""
        };
        rows.push_str(&row(&label, &v, note));
    }
    if inline {
        let height = format_metres(altitude_m.unwrap_or(0.).round());
        rows.push_str(&format!(
            r#"<p>Valeurs extrapolées au-delà de 2 800 m.</p></section>
            <section><h3>Effort en zone 2</h3><p>Simulation à {height}, à effort constant.</p>"#
        ));
    }
    let complete = draft.validate(true).ok();
    // Absolute BPM bands can be previewed even before entering HR at rest.
    if let Some(max) = hr_max.filter(|_| !inline) {
        let rest = hr_rest.unwrap_or(0.);
        let valid = match draft.hr_zones {
            HrZones::Reserve => hr_rest.is_some() && max - rest >= super::profile::HR_RESERVE_MIN,
            other => other.valid_for(max),
        };
        if valid {
            let zones =
                super::model::Zones::new(p, complete.as_ref().and_then(|c| c.threshold_fcr(p)));
            rows.push_str(r#"<div class="pf-zones">"#);
            for (i, (name, range)) in
                super::athlete_ui::heart_bands(draft.hr_zones, max, rest, zones)
                    .iter()
                    .enumerate()
            {
                let label = if i == 0 || name.starts_with('Z') {
                    name.to_string()
                } else {
                    format!("Z{i} · {name}")
                };
                rows.push_str(&format!(
                    r#"<div class="pf-z pf-z{i}"><span>{label}</span><b>{range} bpm</b></div>"#
                ));
            }
            rows.push_str("</div>");
        }
    }
    let at = altitude_m.unwrap_or(0.0);
    let place = if altitude_m.is_some() { "ici" } else { "0 m" };
    match (vo2, complete.as_ref()) {
        (Some(vo2), _) => {
            let athlete = complete.as_ref().map_or(
                super::model::Athlete {
                    mass_kg: 70.0,
                    vo2max: vo2,
                    hr_max: hr_max.unwrap_or(190.0),
                    hr_rest: hr_rest.unwrap_or(50.0),
                    threshold_fcr: None,
                    hr_zones: Default::default(),
                    glycogen0_g: draft.carbs.preset_g(p),
                },
                |c| c.athlete(p),
            );
            let e = Engine::new(athlete);
            let f = match draft.hr_zones.starts(athlete.hr_max) {
                Some(starts) if draft.hr_zones.valid_for(athlete.hr_max) => {
                    let mid = (f64::from(starts[1]) + f64::from(starts[2]) - 1.) / 2.;
                    ((mid - athlete.hr_rest) / (athlete.hr_max - athlete.hr_rest).max(1.))
                        .clamp(0., 1.)
                }
                _ => e.reference_effort().vo2r,
            };
            let flat = e.speed_at(f, 0.0, at, 1.0);
            let up = e.speed_at(f, 0.20, at, 1.0);
            let flat_label = if inline {
                "Sur le plat".into()
            } else {
                format!("Zone 2 · à plat ({place})")
            };
            let uphill_label = if inline {
                "Pente à 20 %".into()
            } else {
                format!("Zone 2 · pente +20\u{202f}% ({place})")
            };
            rows.push_str(&row(
                &flat_label,
                &format_pace_min_km(flat.v),
                flat.gait.label(),
            ));
            rows.push_str(&row(
                &uphill_label,
                &format_pace_min_km(up.v),
                up.gait.label(),
            ));
            if !inline {
                let reserve = complete
                    .as_ref()
                    .map_or(dash.to_string(), |_| format_duration_hm(e.reserve_s(f, at)));
                rows.push_str(&row("Réserve en zone 2", &reserve, "calculée"));
            }
        }
        (None, _) if inline => {
            rows.push_str("<p>Renseigne ta VO₂max pour estimer tes allures.</p>");
        }
        (None, _) => {
            rows.push_str(&row("Zone 2 · à plat", dash, ""));
            rows.push_str(&row("Zone 2 · pente +20\u{202f}%", dash, ""));
            rows.push_str(&row("Réserve en zone 2", dash, ""));
        }
    }
    if inline {
        rows.push_str("</section>");
        return rows;
    }
    rows.push_str(r#"<p class="pf-src">Minetti 2002 · Wehrlin et Hallén 2006<br/>Swain et Leutholtz 1997 · Tanaka 2001 · Uth 2004<br/><span class="pf-badge is-hyp">Hypothèse</span> Paramètres : hypothèses designer (modele-physio v1)</p>"#);
    rows
}

/// The whole dialog.
pub fn form_markup(v: &FormView<'_>) -> String {
    editor_markup(v, false)
}

/// The home sheet and the in-game dialog share field ids, errors and consent.
pub fn sheet_markup(v: &FormView<'_>) -> String {
    editor_markup(v, true)
}

fn editor_markup(v: &FormView<'_>, inline: bool) -> String {
    let p = Params::v1();
    let d = v.draft;
    let e = v.errors;
    let setup = v.course_setup && !inline;
    let mut left = String::new();
    left.push_str(&field_markup(
        Field::Mass,
        if inline { "Poids" } else { "Masse corporelle" },
        "kg",
        &d.mass,
        e,
        None,
        None,
        "",
        None,
    ));
    left.push_str(&field_markup(
        Field::Vo2max,
        if inline {
            "VO₂max"
        } else if setup {
            "VO₂max (en plaine)"
        } else {
            "VO2max (mesuré en plaine)"
        },
        if inline || setup {
            "ml/kg/min"
        } else {
            "ml·kg⁻¹·min⁻¹"
        },
        &d.vo2max,
        e,
        Some(d.vo2max_estimated),
        (!inline || d.vo2max.trim().is_empty()).then_some("est-vo2"),
        "",
        d.estimate_note.as_ref(),
    ));
    left.push_str(&field_markup(
        Field::HrMax,
        "FC maximale",
        "bpm",
        &d.hr_max,
        e,
        Some(d.hr_max_estimated),
        (!inline || d.hr_max.trim().is_empty()).then_some("est-hrmax"),
        "",
        d.estimate_note.as_ref(),
    ));
    left.push_str(&field_markup(
        Field::HrRest,
        if inline {
            "FC au repos"
        } else {
            "FC de repos (au réveil)"
        },
        "bpm",
        &d.hr_rest,
        e,
        None,
        None,
        "",
        None,
    ));
    left.push_str(&field_markup(
        Field::Age,
        if inline {
            "Âge"
        } else if setup {
            "Âge (facultatif)"
        } else {
            "Âge (facultatif, pour estimer la FC max)"
        },
        "ans",
        &d.age,
        e,
        None,
        None,
        "",
        None,
    ));
    if setup {
        let storage = storage_markup(v);
        let foot = foot_markup(v, "");
        return format!(
            r#"<div class="pf-card pf-setup" role="dialog" aria-modal="true" aria-labelledby="pf-title" aria-describedby="pf-setup-intro">
              <header class="pf-head">
                <div>
                  <h2 id="pf-title" class="pf-title">Fiche athlète</h2>
                  <p class="pf-sub" id="pf-setup-intro">Quatre mesures suffisent pour simuler ta sortie.</p>
                </div>
                <button type="button" class="pf-close" data-pf="close" aria-label="Fermer le profil">×</button>
              </header>
              <form class="pf-body" id="pf-form" novalidate>
                <p class="pf-help">Tu peux estimer ta FC maximale avec ton âge, puis ta VO₂max avec tes deux fréquences cardiaques.</p>
                {left}
                <button type="button" class="pf-link" data-pf="full">Ouvrir la fiche complète<span>Import COROS ou Strava et réglages avancés</span></button>
                {storage}
              </form>
              {foot}
            </div>"#
        );
    }
    let pace = d.threshold_kind == ThresholdKind::Pace;
    let seg = |on: bool, val: &str, label: &str, key: &str| {
        format!(
            r#"<button type="button" class="pf-opt" role="radio" data-pf="{key}" data-v="{val}" aria-checked="{on}">{label}</button>"#
        )
    };
    if !inline {
        left.push_str(&format!(
        r#"<div class="pf-field"><span class="pf-label">Zones de fréquence cardiaque</span>
        <div class="pf-seg is-small" role="radiogroup" aria-label="Calcul des zones de FC">{}{}{}</div><p class="pf-dnote">Ces zones suivent les réglages de synchronisation de ta fiche.</p>"#,
        seg(d.hr_zones == HrZones::Reserve,"reserve","Réserve","hrzones"),
        seg(d.hr_zones == HrZones::Max,"max","% FC max","hrzones"),
        seg(matches!(d.hr_zones,HrZones::Custom(_)),"custom","Personnalisées","hrzones")
    ));
        let note = match d.hr_zones {
        HrZones::Reserve => "Calcul selon la FC de repos et la FC max. Le seuil peut ajuster le début de Z4.",
        HrZones::Max => "Pour le réglage « Zone FC max » de COROS, recopiez la FC maximale de la montre ci-dessus.",
        HrZones::Custom(starts) => {
            left.push_str(r#"<div class="pf-zone-fields">"#);
            for (i,start) in starts.iter().enumerate() {
                let z=i+1;
                let value = if *start==0 {String::new()} else {start.to_string()};
                left.push_str(&format!(r#"<label>Z{z}<input class="pf-input" type="number" aria-label="Début Z{z} en bpm" min="30" max="230" step="1" data-hr-zone="{i}" value="{value}"></label>"#));
            }
            left.push_str("</div>");
            "Recopiez le premier bpm de chaque zone, de Z1 à Z5. Les valeurs sous Z1 forment la plage de récupération."
        }
    };
        left.push_str(&format!(r#"<p class="pf-dnote">{note}</p></div>"#));
    }
    if inline {
        left.push_str(r#"<div class="runner-threshold">"#);
    }
    left.push_str(&format!(
        r#"<div class="pf-tkind pf-seg is-small" role="radiogroup" aria-label="Seuil en FC ou en allure">{}{}</div>"#,
        seg(!pace, "hr", "FC", "tkind"),
        seg(pace, "pace", "Allure", "tkind")
    ));
    left.push_str(&field_markup(
        Field::Threshold,
        if inline {
            "Seuil"
        } else if d.hr_zones == HrZones::Reserve {
            "Seuil (facultatif, cale la frontière Z3 / Z4)"
        } else {
            "Seuil physiologique (facultatif)"
        },
        if pace { "min/km" } else { "bpm" },
        &d.threshold,
        e,
        None,
        None,
        if pace { "4:30" } else { "" },
        None,
    ));
    if inline {
        left.push_str("</div>");
    }
    let measurements = std::mem::take(&mut left);
    let storage = storage_markup(v);
    // Keep the initial consent next to the fields and the storage status by the account actions.
    let (consent, footer_note) = match v.role {
        Role::Account {
            consent_at_ms: None,
        } if inline => (storage.as_str(), ""),
        _ => ("", storage.as_str()),
    };
    let foot = foot_markup(v, footer_note);
    let saved = serde_json::json!(d.efficiency.checked());
    let calibration = format!(
        r#"<input type="hidden" id="pf-efficiency" value='{saved}'><div id="pf-calibration"></div>"#
    );
    if inline {
        let sweat = sweat_fields(d, e, true);
        let derived = sheet_estimates(d, v.altitude_m);
        let sliders = super::athlete_ui::sliders(d.aptitudes);
        return format!(
            r#"
          <div class="runner-top">
            <section class="runner-id">
              <div id="runner-identity"></div>
              {consent}
              <form id="pf-form" class="runner-metrics" novalidate>{measurements}</form>
              <div class="runner-imports"></div>
            </section>
            <section id="pf-skills">
              <div class="runner-skill-heading"><h2>Aptitudes trail</h2><button type="button" class="pf-link" data-pf="neutral">Aptitudes à 50</button></div>
              <p class="runner-scale">50/100 correspond au niveau de référence en jeu.</p>
              {sliders}
              {calibration}
            </section>
          </div>
          <div id="runner-heart"></div>
          <section id="pf-strava" aria-label="Importer depuis Strava" hidden></section>
          <section id="pf-coros" aria-label="Importer depuis COROS" hidden></section>
          <section class="runner-extra" aria-labelledby="runner-extra-title">
            <h2 id="runner-extra-title">Sudation et estimations</h2>
            <div class="runner-extra-grid">
              <div class="runner-columns runner-metrics">
                <section><h3>Transpiration</h3>
                <p>Le jeu estime tes pertes en eau selon la chaleur et ton effort. Sans mesure, laisse le taux sur Auto.</p>
                {sweat}</section>
              </div>
              <div class="runner-columns" id="pf-derived" aria-live="polite">{derived}</div>
            </div>
          </section>
          {foot}"#
        );
    }
    let carbs: String = Carbs::ALL
        .iter()
        .map(|c| seg(*c == d.carbs, c.key(), c.label(), "carbs"))
        .collect();
    let stock = super::profile::parse_number(&d.stock)
        .ok()
        .flatten()
        .filter(|_| d.advanced)
        .unwrap_or_else(|| d.carbs.preset_g(p));
    left.push_str(&format!(
            r#"<div class="pf-field"><span class="pf-label" id="pf-carbs-title">Disponibilité en glucides au départ</span><div class="pf-seg" role="radiogroup" aria-labelledby="pf-carbs-title">{carbs}</div><p class="pf-stock">Stock de départ : <span id="pf-stock-value">{stock:.0} g</span> · <button type="button" class="pf-link" data-pf="advanced" aria-expanded="{adv}">Avancé ›</button> <span class="pf-badge is-hyp">Hypothèse</span></p></div>"#,
            adv = d.advanced,
        ));
    if d.advanced {
        left.push_str(&field_markup(
            Field::Stock,
            "Stock de glycogène au départ",
            "g",
            &d.stock,
            e,
            None,
            None,
            &format!("{:.0}", d.carbs.preset_g(p)),
            None,
        ));
    }
    left.push_str(&sweat_markup(d, e));
    let sliders = super::athlete_ui::controls(d.aptitudes);
    let overview = d.validate(true).map_or_else(
        |_| String::from("<p>Complète le profil physiologique pour afficher ta fiche.</p>"),
        |p| super::athlete_ui::card(&p),
    );
    format!(
        r#"<div class="pf-card" role="dialog" aria-modal="true" aria-labelledby="pf-title"><header class="pf-head"><div><h2 id="pf-title" class="pf-title">Fiche athlète</h2><p class="pf-sub">Profil physiologique · Saisie manuelle ou import COROS et Strava</p></div><button type="button" class="pf-close" data-pf="close" aria-label="Fermer le profil">×</button></header>{mig}<nav class="pf-tabs" aria-label="Fiche athlète"><button type="button" data-pf="tab" data-v="overview" id="pf-tab-overview">Vue d’ensemble</button><button type="button" data-pf="tab" data-v="physio" id="pf-tab-physio">Physiologie</button><button type="button" data-pf="tab" data-v="skills" id="pf-tab-skills">Aptitudes trail</button><button type="button" data-pf="tab" data-v="coros" id="pf-tab-coros">COROS</button><button type="button" data-pf="tab" data-v="strava" id="pf-tab-strava">Strava</button></nav><section id="pf-strava" class="pf-sheet" aria-label="Importer depuis Strava" hidden></section><section id="pf-coros" class="pf-sheet" aria-label="Importer depuis COROS" hidden></section><section id="pf-overview" class="pf-sheet">{overview}</section><section id="pf-skills" class="pf-sheet">{calibration}{sliders}</section><form class="pf-body" id="pf-form" novalidate><div class="pf-left">{measurements}{left}</div><aside class="pf-right" aria-live="polite"><h3 class="pf-rt">Ce que le modèle en déduit</h3><div id="pf-derived">{derived}</div></aside></form>{foot}</div>"#,
        mig = if v.migration {
            r#"<p class="pf-mig">Un profil coureur est enregistré sur cet appareil. Voulez-vous le garder aussi dans votre compte ?</p>"#
        } else {
            ""
        },
        derived = derived_markup(d, v.altitude_m),
    )
}

/// US-29, optional: « Taux de sueur (L/h) », its measurement conditions
/// and the weighing help. Empty: « 1,0 L/h · à mesurer » (PO 6.10).
pub fn sweat_markup(d: &Draft, e: &[(Field, &'static str)]) -> String {
    sweat_fields(d, e, false)
}

fn sweat_fields(d: &Draft, e: &[(Field, &'static str)], inline: bool) -> String {
    let mut html = String::new();
    html.push_str(&field_markup(
        Field::SweatRate,
        if inline {
            "Taux mesuré"
        } else {
            "Taux de sueur (facultatif)"
        },
        "L/h",
        &d.sweat_rate,
        e,
        None,
        None,
        if inline { "Auto" } else { "1,0 · à mesurer" },
        None,
    ));
    if inline {
        let hidden = if d.sweat_rate.trim().is_empty() {
            " hidden"
        } else {
            ""
        };
        html.push_str(&format!(r#"<div id="pf-sweat-conditions"{hidden}>
            <p>Reprends la température et la zone cardiaque moyenne de la sortie où tu as mesuré ce taux. Elles servent de référence pour les autres sorties.</p>"#));
    }
    html.push_str(&field_markup(
        Field::SweatTemp,
        if inline {
            "Température ressentie lors du test"
        } else {
            "Mesuré à (température ressentie)"
        },
        "°C",
        &d.sweat_temp,
        e,
        None,
        None,
        "20",
        None,
    ));
    if inline {
        let reference = d
            .sweat_zone
            .unwrap_or(Params::v1().hydratation.zone_reference_defaut);
        let options: String = ["Très facile", "Facile", "Modéré", "Intense", "Maximal"]
            .iter()
            .enumerate()
            .map(|(i, label)| {
                let z = i + 1;
                let selected = if z == usize::from(reference) {
                    " selected"
                } else {
                    ""
                };
                format!(r#"<option value="{z}"{selected}>Z{z} · {label}</option>"#)
            })
            .collect();
        html.push_str(&format!(
            r#"<label class="runner-szone">Effort pendant le test<select id="pf-szone">{options}</select></label>
            </div>
            <details><summary>Comment mesurer mon taux ?</summary><p>Pèse-toi avant et après une heure d’effort. Ajoute les litres bus aux kilos perdus. Par exemple, 0,5 kg perdu et 0,3 L bu donnent 0,8 L/h.</p></details>"#
        ));
        return html;
    }
    let rate_set = super::profile::parse_number(&d.sweat_rate)
        .ok()
        .flatten()
        .is_some();
    let status = if rate_set {
        "Mesuré : sueur = taux × facteurs (température, intensité), égaux à 1 dans ces conditions."
    } else {
        "Vide : 1,0\u{202f}L/h · à mesurer (milieu de la plage publiée 0,5–2,0\u{202f}L/h)."
    };
    let zones: String = (1..=5u8)
        .map(|z| {
            format!(
                r#"<button type="button" class="pf-opt" role="radio" data-pf="szone" data-v="{z}" aria-checked="{}">Z{z}</button>"#,
                d.sweat_zone == Some(z)
            )
        })
        .collect();
    html.push_str(&format!(
        r#"<div class="pf-field"><span class="pf-label" id="pf-szone-title">Intensité de la mesure (zone de FC, Z2 par défaut)</span><div class="pf-seg is-small" role="radiogroup" aria-labelledby="pf-szone-title">{zones}</div><p class="pf-stock" id="pf-sweat-status">{status} <span class="pf-badge is-hyp">Hypothèse</span></p><p class="pf-dnote">{aide}</p></div>"#,
        aide = esc(super::hydratation_ui::AIDE_PESEE),
    ));
    html
}

fn storage_markup(v: &FormView<'_>) -> String {
    if v.confirm_revoke {
        return String::new();
    }
    match v.role {
        Role::Visitor => String::from(r#"<p class="pf-note">Sur cet appareil uniquement</p>"#),
        Role::Account { .. } if !v.account_ready => String::new(),
        Role::Account {
            consent_at_ms: None,
        } => format!(
            r#"<div class="pf-consent">
            <label class="pf-check"><input type="checkbox" id="pf-consent" aria-describedby="pf-privacy"{checked}/>J’accepte d’enregistrer mes données de santé dans mon compte</label>
            <p class="pf-ctext" id="pf-privacy">Tes données de santé restent privées. Sans accord, le sexe, les zones cardiaques, les mesures et les aptitudes restent sur cet appareil. Tu peux retirer ton accord à tout moment.</p></div>"#,
            checked = if v.consent_checked { " checked" } else { "" },
        ),
        Role::Account {
            consent_at_ms: Some(_),
        } => format!(
            r#"<p class="pf-note" id="pf-sync" role="status">{}</p>"#,
            esc(v.sync_status)
        ),
    }
}

fn foot_markup(v: &FormView<'_>, storage: &str) -> String {
    let msg = v.message.map_or(String::new(), |m| {
        format!(r#"<p class="pf-msg" role="alert">{}</p>"#, esc(m))
    });
    let save = format!(
        r#"<button type="button" class="pf-primary" id="pf-save" data-pf="save"{}>{}</button>"#,
        if v.saving { " disabled" } else { "" },
        if v.saving {
            "Enregistrement…"
        } else {
            "Enregistrer"
        }
    );
    let cancel = format!(
        r#"<button type="button" class="pf-secondary" data-pf="close">{}</button>"#,
        if v.migration { "Plus tard" } else { "Annuler" }
    );
    let revoke = if let Role::Account {
        consent_at_ms: Some(at),
    } = v.role
    {
        if v.confirm_revoke {
            return format!(
                r#"<footer class="pf-foot"><p class="pf-note">Retirer ton accord déconnecte COROS et Strava et supprime la fiche enregistrée dans ton compte depuis le {}. Une copie reste sur cet appareil.</p>{msg}<div class="pf-actions"><button type="button" class="pf-secondary" data-pf="revoke-cancel">Annuler</button><button type="button" class="pf-danger" data-pf="revoke-confirm">Retirer et supprimer</button></div></footer>"#,
                format_date_fr(at)
            );
        }
        r#"<button type="button" class="pf-link" data-pf="revoke">Retirer mon accord</button>"#
    } else {
        ""
    };
    format!(
        r#"<footer class="pf-foot">{storage}{revoke}{msg}<div class="pf-actions">{cancel}{save}</div></footer>"#
    )
}

/// « Pente hors domaine du modèle ».
pub const OUT_OF_DOMAIN_MESSAGE: &str = "Pente hors domaine du modèle";
/// Above 2 800 m.
pub const EXTRAPOLATION_MESSAGE: &str = "Altitude au-delà de 2 800 m : déclin extrapolé";

/// The four cells of the Réaliste readout: allure (with the gait), FC,
/// zone, glycogen.
pub fn readout_cells(r: &Readout) -> [String; 4] {
    let gait = if r.speed_mps > 0.0 {
        match r.gait {
            GaitKind::Walk => " · marche",
            GaitKind::Run => " · course",
        }
    } else {
        ""
    };
    let zone = if r.zone == 0 {
        "sous Z1".to_string()
    } else {
        format!("Z{}", r.zone)
    };
    [
        format!("{}{gait}", format_pace_min_km(r.speed_mps)),
        format!("{:.0}\u{202f}bpm", r.hr),
        zone,
        format!("{:.0}\u{202f}%", (r.glycogen_frac * 100.0).round()),
    ]
}

/// « 2 450 m · pente +14 % · VO2 dispo −15 % (altitude) · T3 · éboulis »,
/// then the notes.
pub fn readout_line(
    r: &Readout,
    altitude_m: f64,
    slope: f64,
    grade: Option<&str>,
    surface: Surface,
) -> String {
    let mut parts = vec![
        format_metres(altitude_m.round()),
        format!("pente {}", format_grade_pct(slope)),
        format!(
            "VO2 dispo −{:.0}\u{202f}% (altitude)",
            ((1.0 - r.vo2max_ratio) * 100.0).max(0.0)
        ),
    ];
    parts.push(match grade {
        Some(g) => format!("{g} · × {}", format_m_tech(r.m_tech)),
        None => format!("hors sentier · × {}", format_m_tech(r.m_tech)),
    });
    if let Some(s) = surface.label() {
        parts.push(s.to_string());
    }
    if r.slope_out_of_domain {
        parts.push(OUT_OF_DOMAIN_MESSAGE.to_string());
    }
    if r.altitude_extrapolated {
        parts.push(EXTRAPOLATION_MESSAGE.to_string());
    }
    if r.refuel_needed {
        parts.push("Réserves basses".to_string());
    }
    // Passe réalisme: the muscular fatigue, once it shows (≥ 1 %).
    if r.muscle_fatigue >= 0.01 {
        parts.push(format!(
            "fatigue musculaire {:.0}\u{202f}% (+{}\u{202f}% de coût)",
            r.muscle_fatigue * 100.0,
            format!("{:.1}", r.economy_penalty * 100.0).replace('.', ",")
        ));
    }
    parts.join(" · ")
}

fn format_m_tech(m: f64) -> String {
    format!("{m:.2}").replace('.', ",")
}

#[cfg(test)]
mod tests {
    use super::super::profile::tests::draft;
    use super::*;

    fn view<'a>(d: &'a Draft, role: Role) -> FormView<'a> {
        FormView {
            draft: d,
            errors: &[],
            course_setup: false,
            role,
            consent_checked: false,
            account_ready: true,
            sync_status: "Synchronisé avec ton compte",
            confirm_revoke: false,
            migration: false,
            message: None,
            saving: false,
            altitude_m: Some(2_450.0),
        }
    }

    #[test]
    fn inline_sheet_uses_one_editor_with_consent_and_no_navigation() {
        let d = draft();
        let html = sheet_markup(&view(
            &d,
            Role::Account {
                consent_at_ms: None,
            },
        ));
        for id in [
            "pf-form",
            "pf-consent",
            "runner-extra-title",
            "pf-derived",
            "runner-identity",
            "runner-heart",
            "pf-coros",
            "pf-strava",
            "pf-mass",
            "pf-hrmax",
            "pf-threshold",
            "pf-skill-climb",
            "pf-calibration",
            "pf-efficiency",
        ] {
            assert_eq!(html.matches(&format!(r#"id="{id}""#)).count(), 1);
        }
        assert_eq!(html.matches("data-apt=").count(), 9);
        for (key, label, hint, _) in d.aptitudes.rows() {
            assert!(html.contains(&format!(r#"<label for="pf-skill-{key}">{label}</label>"#)));
            assert!(html.contains(&format!(r#"<small id="pf-hint-{key}">{hint}</small>"#)));
            assert!(html.contains(&format!(r#"aria-describedby="pf-hint-{key}""#)));
        }
        assert!(html.contains(r#"<h2 id="runner-extra-title">Sudation et estimations</h2>"#));
        for absent in [
            ">Estimer<",
            r#"<details class="runner-extra""#,
            "pf-tabs",
            "aria-modal",
            "pf-overview",
            "pf-zone-fields",
            "itinéraire",
            "équipement",
        ] {
            assert!(!html.contains(absent));
        }
    }

    #[test]
    fn incomplete_import_offers_estimates_for_missing_fields() {
        let mut d = draft();
        d.vo2max.clear();
        let html = sheet_markup(&view(&d, Role::Visitor));
        assert!(html.contains(r#"data-pf="est-vo2""#));
        assert!(!html.contains(r#"data-pf="est-hrmax""#));
        d.hr_max.clear();
        assert!(sheet_markup(&view(&d, Role::Visitor)).contains(r#"data-pf="est-hrmax""#));
    }

    #[test]
    fn sheet_keeps_departure_reserves_out_of_the_profile() {
        let mut d = draft();
        let html = sheet_markup(&view(&d, Role::Visitor));
        for label in [
            "Sudation",
            "Effort en zone 2",
            "VO₂max en altitude",
            "pf-sweat-temp",
        ] {
            assert!(html.contains(label), "{label}");
        }
        assert!(html.contains("pf-calibration"));
        assert!(html.contains(r#"<section class="runner-extra""#));
        let base = sheet_estimates(&d, Some(1850.0));
        assert!(!base.contains("pf-zones"));
        assert!(!base.contains("Avant le ravitaillement") && base.contains("Position actuelle"));
        d.carbs = Carbs::Low;
        assert_eq!(base, sheet_estimates(&d, Some(1850.0)));
        d.advanced = true;
        d.stock = "650".into();
        let html = sheet_markup(&view(&d, Role::Visitor));
        for removed in ["Nutrition", "pf-stock", r#"data-pf="carbs""#, "Glycogène"] {
            assert!(!html.contains(removed));
        }
    }

    #[test]
    fn sweat_reference_requires_a_measurement_and_describes_effort() {
        let mut d = draft();
        let html = sheet_markup(&view(&d, Role::Visitor));
        assert!(html.contains(r#"placeholder="Auto""#));
        assert!(html.contains(r#"id="pf-sweat-conditions" hidden"#));
        assert!(html.contains(r#"<option value="2" selected>Z2 · Facile"#));
        d.sweat_rate = "0,8".into();
        d.sweat_zone = Some(3);
        let html = sheet_markup(&view(&d, Role::Visitor));
        assert!(html.contains(r#"id="pf-sweat-conditions">"#));
        assert!(html.contains(r#"<option value="3" selected>Z3 · Modéré"#));
    }

    #[test]
    fn sheet_bands_follow_the_unsaved_draft_without_inventing_a_heart_rate() {
        let mut d = Draft::default();
        assert_eq!(sheet_zones(&d), None);
        d.hr_max = "188".into();
        let zones = sheet_zones(&d).unwrap();
        assert!(zones["starts"]["reserve"].is_null());
        assert_eq!(zones["starts"]["max"][0], 94);
        d = draft();
        let before = sheet_zones(&d).unwrap();
        d.hr_rest = "65".into();
        let after = sheet_zones(&d).unwrap();
        assert_ne!(before["starts"]["reserve"], after["starts"]["reserve"]);
        assert_eq!(before["starts"]["max"], after["starts"]["max"]);
        d.hr_zones = HrZones::Custom([90, 110, 130, 150, 170]);
        assert_eq!(sheet_zones(&d).unwrap()["mode"]["custom"][2], 130);
    }

    #[test]
    fn formats() {
        assert_eq!(format_pace_min_km(1_000.0 / 465.0), "7:45\u{202f}min/km");
        assert_eq!(format_pace_min_km(0.0), "—");
        assert_eq!(format_duration_hm(15_000.0), "4\u{a0}h\u{a0}10");
        assert_eq!(format_duration_hm(2_700.0), "45\u{a0}min");
        assert_eq!(format_grade_pct(0.14), "+14\u{202f}%");
        assert_eq!(format_grade_pct(-0.03), "−3\u{202f}%");
        assert_eq!(format_date_fr(1_796_479_380_000.0), "5\u{a0}déc. 2026");
    }

    #[test]
    fn course_setup_only_asks_for_the_required_measures_and_optional_age() {
        let d = Draft::default();
        let mut v = view(&d, Role::Visitor);
        v.course_setup = true;
        let html = form_markup(&v);
        assert_eq!(html.matches(r#"class="pf-input""#).count(), 5);
        for field in [
            Field::Mass,
            Field::Vo2max,
            Field::HrMax,
            Field::HrRest,
            Field::Age,
        ] {
            assert_eq!(html.matches(&format!(r#"id="{}""#, field.id())).count(), 1);
        }
        assert_eq!(html.matches(r#"value="""#).count(), 5);
        assert!(html.contains("Âge (facultatif"));
        for action in ["est-vo2", "est-hrmax", "full", "save", "close"] {
            assert!(html.contains(&format!(r#"data-pf="{action}""#)));
        }
        assert!(
            html.contains("fiche complète") && html.contains("COROS") && html.contains("Strava")
        );
        assert!(html.contains("Sur cet appareil uniquement"));
        for absent in [
            "pf-consent",
            "pf-tabs",
            "pf-derived",
            "pf-skills",
            "pf-carbs-title",
        ] {
            assert!(!html.contains(absent));
        }
    }

    #[test]
    fn course_setup_and_full_dialog_share_draft_errors_estimates_and_consent() {
        let mut d = Draft {
            mass: "24".into(),
            age: "40".into(),
            hr_rest: "56".into(),
            ..Draft::default()
        };
        d.estimate_with_note(false);
        d.estimate_with_note(true);
        let errors = d.validate(true).unwrap_err();
        let mut v = view(
            &d,
            Role::Account {
                consent_at_ms: None,
            },
        );
        v.errors = &errors;
        v.course_setup = true;
        assert!(form_markup(&v).contains(r#"id="pf-consent" aria-describedby="pf-privacy"/>"#));
        v.consent_checked = true;
        for setup in [true, false] {
            v.course_setup = setup;
            let html = form_markup(&v);
            assert!(html.contains(r#"id="pf-consent" aria-describedby="pf-privacy" checked"#));
            assert!(html.contains(r#"value="24""#) && html.contains(r#"aria-invalid="true""#));
            assert!(html.contains(errors[0].1));
            assert!(html.contains(r#"id="pf-hrmax-badge">Estimée"#));
            assert!(html.contains(r#"id="pf-vo2max-est" role="status" data-ok="true""#));
            assert_eq!(html.contains("pf-tab-coros"), !setup);
            assert_eq!(html.contains("pf-tab-strava"), !setup);
            assert_eq!(html.contains("pf-threshold"), !setup);
        }
    }

    #[test]
    fn empty_form_shows_dashes_and_estimer_buttons() {
        let d = Draft::default();
        let html = form_markup(&view(&d, Role::Visitor));
        assert!(html.contains("Profil physiologique"));
        assert!(html.contains("Saisie manuelle"));
        assert!(html.contains("pf-tab-coros"));
        assert_eq!(html.matches(">Estimer<").count(), 2);
        assert!(html.contains(r#"data-v="normal" aria-checked="true""#));
        assert!(html.contains("Stock de départ : <span id=\"pf-stock-value\">540\u{202f}g</span>"));
        assert!(html.contains("Hypothèse"));
        assert!(html.contains("Sur cet appareil uniquement"));
        assert!(!html.contains("pf-consent"));
        assert!(html.contains(r#"value="""#));
    }

    /// MockProfil values: VO2max 52 → 48,7 / 45,4 / 42,2.
    #[test]
    fn derived_column_follows_the_mock_up() {
        let d = draft();
        let html = derived_markup(&d, None);
        for v in ["48,7", "45,4", "42,2", "au-delà de 2 800 m : extrapolation"] {
            assert!(html.contains(v), "{v}");
        }
        assert!(
            html.contains("Z2 · Endurance</span><b>132 à 145 bpm"),
            "{html}"
        );
        assert!(html.contains("course") && html.contains("marche"));
        assert!(html.contains("calculée"));
        assert!(html.contains("Swain et Leutholtz 1997"));
        let here = derived_markup(&d, Some(3_100.0));
        assert!(
            here.contains("VO2max ici (3\u{202f}100\u{202f}m)") && here.contains("extrapolation")
        );
    }

    /// US-33 (S-2): the HUD pill reads the saved profile only.
    #[test]
    fn hud_pill_text_summarises_the_profile() {
        assert_eq!(hud_pill_text(None), "Profil");
        let p = draft().validate(true).expect("complete draft");
        assert_eq!(hud_pill_text(Some(&p)), "Profil · VO2\u{a0}52");
        let mut q = p.clone();
        q.vo2max = 51.6;
        assert_eq!(hud_pill_text(Some(&q)), "Profil · VO2\u{a0}52");
    }

    /// US-33 (P1-3): the « Estimer » feedback sits under its field.
    #[test]
    fn estimate_note_under_its_field() {
        let mut d = Draft {
            hr_max: "190".into(),
            hr_rest: "56".into(),
            ..Draft::default()
        };
        d.estimate_with_note(true);
        let html = form_markup(&view(&d, Role::Visitor));
        assert!(html.contains(r#"id="pf-vo2max-est" role="status" data-ok="true""#));
        assert!(html.contains("Uth 2004 : 15,3 × FC max / FC de repos = 15,3 × 190 / 56"));
        assert!(html.contains(r#"<span class="pf-badge is-hyp">Estimation</span>"#));
        assert!(!html.contains("pf-hrmax-est"));
        let mut e = Draft::default();
        e.estimate_with_note(false);
        let html = form_markup(&view(&e, Role::Visitor));
        assert!(html.contains(r#"id="pf-hrmax-est" role="status" data-ok="false">Il manque l’âge"#));
    }

    #[test]
    fn estimated_badges_visible() {
        let mut d = draft();
        d.hr_max_estimated = true;
        let html = form_markup(&view(&d, Role::Visitor));
        assert!(html.contains(r#"id="pf-hrmax-badge">Estimée"#));
        assert!(html.contains(r#"id="pf-vo2max-badge" hidden>Estimée"#));
    }

    #[test]
    fn consent_footer_by_role() {
        let d = draft();
        let no = Role::Account {
            consent_at_ms: None,
        };
        let html = form_markup(&view(&d, no));
        assert!(html.contains("J’accepte d’enregistrer mes données de santé dans mon compte"));
        assert!(
            html.contains(r#"id="pf-consent" aria-describedby="pf-privacy"/>"#),
            "unchecked by default"
        );
        assert!(html.contains("restent privées") && html.contains("Sans accord"));
        let sheet = sheet_markup(&view(&d, no));
        assert!(sheet.find("pf-consent").unwrap() < sheet.find("pf-mass").unwrap());
        for role in [Role::Visitor, no] {
            assert!(!sheet_markup(&view(&d, role)).contains("Synchronisé"));
        }
        let mut offline = view(&d, no);
        offline.account_ready = false;
        assert!(!sheet_markup(&offline).contains("pf-consent"));
        let yes = Role::Account {
            consent_at_ms: Some(1_796_479_380_000.0),
        };
        let html = form_markup(&view(&d, yes));
        assert!(
            html.contains("Synchronisé avec ton compte") && html.contains("data-pf=\"revoke\"")
        );
        let sheet = sheet_markup(&view(&d, yes));
        assert!(!sheet.contains("pf-consent"));
        assert_eq!(sheet.matches("pf-sync").count(), 1);
        assert!(sheet.find("<footer").unwrap() < sheet.find("pf-sync").unwrap());
        let mut v = view(&d, yes);
        v.confirm_revoke = true;
        assert!(form_markup(&v).contains("revoke-confirm"));
        assert!(!sheet_markup(&v).contains("Synchronisé"));
        assert!(form_markup(&v).contains("depuis le 5\u{a0}déc. 2026"));
        let mut v = view(&d, no);
        v.migration = true;
        let html = form_markup(&v);
        assert!(html.contains("Plus tard") && html.contains("garder aussi dans votre compte"));
    }

    /// US-29: the optional sweat fields, empty by default.
    #[test]
    fn sweat_fields_in_the_form() {
        let d = draft();
        let html = form_markup(&view(&d, Role::Visitor));
        assert!(html.contains("Taux de sueur (facultatif)"));
        assert!(html.contains(r#"id="pf-sweat""#) && html.contains(r#"id="pf-sweat-temp""#));
        assert!(html.contains(r#"placeholder="1,0 · à mesurer""#));
        assert!(html.contains("1,0\u{202f}L/h · à mesurer"));
        assert_eq!(html.matches(r#"data-pf="szone""#).count(), 5);
        assert!(!html.contains(r#"data-pf="szone" data-v="2" aria-checked="true""#));
        assert!(html.contains("masse avant − masse après + boisson bue"));
        let mut d = draft();
        d.set(Field::SweatRate, "1,4");
        d.sweat_zone = Some(3);
        let html = form_markup(&view(&d, Role::Visitor));
        assert!(html.contains(r#"data-v="3" aria-checked="true""#));
        assert!(html.contains("Mesuré : sueur = taux × facteurs"));
    }

    #[test]
    fn errors_are_shown_in_their_field() {
        let d = draft();
        let errors = [(Field::Mass, "Masse entre 30 et 200 kg.")];
        let mut v = view(&d, Role::Visitor);
        v.errors = &errors;
        let html = form_markup(&v);
        assert!(html.contains(r#"id="pf-mass-err" role="alert">Masse entre 30 et 200 kg."#));
        assert!(html.contains(r#"aria-invalid="true""#));
    }

    #[test]
    fn readout_texts() {
        let e = Engine::new(super::super::model::tests::athlete());
        let mut s = e.start();
        let at = super::super::model::Conditions {
            slope: 0.6,
            altitude_m: 3_100.0,
            m_tech: 1.2,
            moving: true,
        };
        // Passe réalisme: a steady HR (a run starts at rest).
        e.settle(&mut s, e.reference_effort(), at, &Default::default());
        let r = e.step(&mut s, e.reference_effort(), at, &Default::default(), 0.016);
        let cells = readout_cells(&r);
        assert!(cells[0].ends_with("marche"), "{}", cells[0]);
        assert_eq!(cells[2], "Z2");
        assert_eq!(cells[3], "100\u{202f}%");
        let line = readout_line(&r, 3_100.0, 0.6, Some("T3"), Surface::Scree);
        assert!(line.starts_with("3\u{202f}100\u{202f}m · pente +60\u{202f}% · VO2 dispo −20\u{202f}% (altitude) · T3 · × 1,20 · éboulis"), "{line}");
        assert!(line.contains(OUT_OF_DOMAIN_MESSAGE) && line.contains("extrapolé"));
    }
}
