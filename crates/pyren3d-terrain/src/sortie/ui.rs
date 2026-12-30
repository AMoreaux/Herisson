//! Markup of the run (pure strings, tested natively): the control bar above
//! the Trail dock (D32-14), the guard dialog (D32-10), the pause on alert,
//! the end-of-run bilan screen (D32-12) and its « Dernière sortie » line.
//! Glass HUD style (`sortie.css`), French typography.

use super::bilan::{SlopeClass, StoredBilan};
use super::clock::multiplier_text;
use super::sim::{AlertKind, Gestion};
use super::text::{alert_action, comma, duration, hms, km, pace};
use crate::fantome::tz::{date_fr, paris_civil};
use crate::physio::realiste_ui::{zone_color, Candidate};

pub const OPEN_METEO_CREDIT: &str = "Données météo : Open-Meteo.com (CC BY 4.0)";
pub const READY_PILL: &str = "Prêt · bougez, Espace ou Y (autoplay) pour partir";
pub const NO_ROUTE_PILL: &str =
    "Choisissez un itinéraire (Découvrir) ou une trace (T) pour l’autoplay";
pub const PAUSED_PILL: &str = "En pause · Espace pour reprendre";
pub const ARRIVAL_PILL: &str = "Fin du parcours automatique";
pub const UNAVAILABLE_PILL: &str = "Disponible en mode Course";
pub const INTERRUPTED_PILL: &str = "Dernière sortie interrompue";
pub const SUNSET_PILL: &str = "Lumière figée, la nuit n’est pas rendue";
pub const EXPORT_GONE: &str =
    "Export indisponible : la sortie complète n’est gardée que jusqu’au rechargement";
pub const NOTHING_CHOSEN: &str = "Choisissez un itinéraire (Découvrir) ou une trace (T)";

pub fn esc(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

/// « Itinéraire à 420 m · rejoignez-le ».
pub fn far_text(m: f64) -> String {
    format!("Itinéraire à {} · rejoignez-le", km(m))
}

/// « Heure simulée 11:02 ».
pub fn scene_time_text(unix_s: f64) -> String {
    let c = paris_civil(unix_s as i64);
    format!("Heure simulée {}:{:02}", c.h, c.mi)
}

/// Confirm the end of the current run.
pub fn guard_text(total_s: u32) -> String {
    format!("Terminer la sortie après {} ?", hms(total_s))
}

/// What the control bar shows.
#[derive(Clone, Debug, PartialEq)]
pub struct BarView<'a> {
    /// `prete`, `en-cours`, `pause`, `terminee`.
    pub phase: &'a str,
    pub auto: bool,
    pub multipliers: &'a [f64],
    pub mult_index: usize,
    pub total_s: u32,
    pub moving_s: u32,
    /// Share of the route done, with its water points `(share, potable)`.
    pub progress: Option<f64>,
    pub water: &'a [(f64, bool)],
    pub scene: String,
    pub gestion: Gestion,
    pub zone: u8,
    pub route_name: Option<&'a str>,
}

/// US-37: where the viewer puts the destination line (it replaces the key
/// reminder of line 2; the keys go to the tooltips and the help).
pub const DEST_SLOT: &str = "<!--dest-->";

/// The bar's badge: « AUTOPLAY ×20 », « MANUEL », « EN PAUSE », « PRÊTE ».
pub fn badge(v: &BarView<'_>) -> String {
    match v.phase {
        "prete" => "PRÊTE".into(),
        "pause" => "EN PAUSE".into(),
        "terminee" => "TERMINÉE".into(),
        _ if v.auto => format!(
            "AUTOPLAY {}",
            multiplier_text(v.multipliers.get(v.mult_index).copied().unwrap_or(1.0))
        ),
        _ => "MANUEL".into(),
    }
}

/// The structure of the bar (stable between frames; the timers, badge and
/// progress are fields filled every frame).
pub fn bar_markup(v: &BarView<'_>) -> String {
    let notches: String = v
        .multipliers
        .iter()
        .enumerate()
        .map(|(i, m)| {
            format!(
                r#"<button type="button" class="so-notch{on}" data-so="mult" data-i="{i}" aria-pressed="{p}" title="Multiplicateur {t}">{t}</button>"#,
                on = if i == v.mult_index { " is-on" } else { "" },
                p = i == v.mult_index,
                t = multiplier_text(*m),
            )
        })
        .collect();
    let ticks: String = v
        .water
        .iter()
        .map(|(f, potable)| {
            format!(
                r#"<span class="so-water{}" style="left:{:.2}%" title="{}"></span>"#,
                if *potable { "" } else { " is-unsure" },
                f.clamp(0.0, 1.0) * 100.0,
                if *potable {
                    "Point d’eau potable"
                } else {
                    "Potabilité non garantie"
                }
            )
        })
        .collect();
    let progress = match v.progress {
        Some(_) => format!(
            r#"<div class="so-progress" aria-label="Progression"><span class="so-done" id="so-done"></span>{ticks}</div>"#
        ),
        None => String::new(),
    };
    let route = v
        .route_name
        .map(|n| {
            format!(
                r#"<span class="so-route" title="Itinéraire suivi">{}</span>"#,
                esc(n)
            )
        })
        .unwrap_or_default();
    // US-37: J / K drawn next to « Temps » in the autoplay only.
    let jk = if v.auto {
        r#"<span class="ef-keys" id="so-jk" aria-hidden="true"><kbd>J</kbd><kbd>K</kbd></span>"#
    } else {
        ""
    };
    let jk_title = if v.auto {
        "J / K : multiplicateur"
    } else {
        "Vitesse de simulation · J / K pour ajuster l’effort"
    };
    format!(
        r#"<div class="so-bar" role="group" aria-label="Sortie" data-phase="{phase}" data-auto="{auto}"><div class="so-row"><span class="so-badge" id="so-badge">{badge}</span><span class="so-timer"><span class="so-k">Total</span><span class="so-v" id="so-total">{total}</span></span><span class="so-timer"><span class="so-k">En mouvement</span><span class="so-v" id="so-moving">{moving}</span></span><button type="button" class="so-btn" data-so="pause" id="so-pause" title="Pause · Espace">{pause}</button><span class="so-time" id="so-time"><span class="so-k">TEMPS</span>{jk}<span class="so-notches" role="group" aria-label="Multiplicateur" title="{jk_title}">{notches}</span></span><button type="button" class="so-btn so-end" data-so="end" title="Terminer · X">Terminer</button></div><div class="so-row so-row2">{route}{progress}<span class="so-scene" id="so-scene">{scene}</span><div class="so-gestion" role="group" aria-label="Gestion en autoplay">Décisions<button type="button" data-so="gestion" data-v="auto" aria-pressed="{ga}" title="Le coureur gère son sac et s’arrête en cas d’alerte">Auto</button><button type="button" data-so="gestion" data-v="demander" aria-pressed="{gd}" title="Valider chaque action du coureur">Me demander</button></div></div>{DEST_SLOT}</div>"#,
        phase = v.phase,
        auto = v.auto,
        badge = badge(v),
        total = hms(v.total_s),
        moving = hms(v.moving_s),
        pause = if v.phase == "pause" {
            "Reprendre"
        } else {
            "Pause"
        },
        scene = esc(&v.scene),
        ga = v.gestion == Gestion::Auto,
        gd = v.gestion == Gestion::Ask,
    )
}

/// The guard dialog: focus on « Continuer la sortie » (Entrée, Échap).
pub fn guard_markup(total_s: u32) -> String {
    format!(
        r#"<div class="so-guard" role="alertdialog" aria-modal="true" aria-labelledby="so-guard-t"><p class="so-guard-t" id="so-guard-t">{}</p><div class="so-guard-b"><button type="button" class="so-btn so-primary" data-so="guard-continue" autofocus>Continuer la sortie</button><button type="button" class="so-btn" data-so="guard-end">Terminer et voir le bilan <kbd>X</kbd></button></div></div>"#,
        esc(&guard_text(total_s))
    )
}

/// Zone limits come from the runner's own reserve and threshold.
pub fn effort_bounds(s: &super::sim::Sortie, zone: u8) -> String {
    let engine = &s.rt.engine;
    let a = &engine.athlete;
    let b = &engine.zones.bounds;
    let z = zone.clamp(1, 5) as usize;
    let hr = |v: f64| a.hr_rest + v * (a.hr_max - a.hr_rest);
    format!("{:.0}–{:.0} bpm", hr(b[z - 1]), hr(b[z]))
}

mod decision;

pub fn alert_markup(kind: AlertKind, at_s: u32) -> String {
    decision_markup(kind, at_s, None)
}

pub fn decision_markup(kind: AlertKind, at_s: u32, run: Option<&super::sim::Sortie>) -> String {
    use crate::physio::realiste_ui::zone_label;
    use AlertKind::*;
    let blocked = matches!(kind, GearMissing { in_sac: false, .. } | OffDem);
    let decision::Decision {
        category,
        title,
        cause,
        impact,
        action,
    } = decision::describe(kind, run);
    let (description, effect) = if impact.is_empty() {
        ("so-detail", String::new())
    } else {
        (
            "so-detail so-impact",
            format!(
                r#"<div id="so-impact"><span>Impact</span><strong>{}</strong></div>"#,
                esc(&impact)
            ),
        )
    };
    let mut stats = String::new();
    let mut intensity = String::new();
    let mut distance = String::new();
    let mut meteo = String::new();
    if let Some(s) = run {
        distance = format!(" · {}", km(s.cursor_d));
        let show_weather = matches!(
            kind,
            ColdNoLayer | AskLayer { .. } | AskShell { .. } | Storm { .. }
        );
        if let Some(c) = s.meteo.conditions.filter(|_| show_weather) {
            meteo = format!(
                r#"<div class="so-conditions"><span>{} · {} °C · vent {} km/h</span><a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo (CC BY 4.0)</a></div>"#,
                esc(c.label()),
                comma(if c.t_c.abs() < 0.05 { 0. } else { c.t_c }, 1),
                comma(c.wind_kmh(), 0)
            );
        }
        let stocks = matches!(
            kind,
            AskEat { .. } | NoPlan | AskRefuge { .. } | RefugeUnverified { .. }
        );
        if matches!(kind, LowReserves | SacEmpty) {
            let energy = 100. * s.rt.state.glycogen_g / s.rt.engine.athlete.glycogen0_g.max(1.);
            stats.push_str(&format!("<span>Glycogène<b>{energy:.0} %</b></span>"));
        }
        if stocks
            || matches!(
                kind,
                AskDrink | Dehydrated | AskRefill { .. } | NonPotable { .. }
            )
        {
            let water = s.rt.hydration.as_ref().map_or(0., |h| h.water_left_l());
            stats.push_str(&format!(
                "<span>Eau restante<b>{} L</b></span>",
                comma(water, 2)
            ));
        }
        if stocks || matches!(kind, LowReserves | RefugeClosed { .. }) {
            let carbs =
                s.rt.fuel
                    .stock
                    .iter()
                    .fold(0., |total, f| total + f.glucides_g * f64::from(f.left));
            stats.push_str(&format!("<span>Glucides en sac<b>{carbs:.0} g</b></span>"));
        }
        if !stats.is_empty() {
            stats = format!(r#"<div class="so-metrics">{stats}</div>"#);
        }
        if let Some(i) = s.rt.control.intensity.filter(|_| !blocked) {
            intensity = format!(
                r#"<div class="so-effort"><div><b>Intensité à la reprise</b><output>{i} %</output></div><input type="range" min="0" max="100" step="1" value="{i}" data-intensity="alert" aria-label="Intensité à la reprise"></div>"#
            );
        } else if !blocked {
            let zone = s.rt.control.target;
            let buttons:String=(1..=5).map(|z|format!(r#"<button type="button" data-so="zone" data-v="{z}" aria-pressed="{}" title="{} · {}">Z{z}</button>"#,zone==z,zone_label(z),effort_bounds(s,z))).collect();
            intensity = format!(
                r#"<div class="so-effort"><div><b>Effort à la reprise</b><span>{} · {}</span></div><div role="group" aria-label="Intensité à la reprise">{buttons}</div></div>"#,
                zone_label(zone),
                effort_bounds(s, zone)
            );
        }
    }
    let primary=action.as_deref().map(|label|format!(r#"<button type="button" class="so-btn so-primary" data-so="alert-apply">{}</button>"#,esc(label))).unwrap_or_default();
    let options = if matches!(kind, GearMissing { .. } | OffDem) {
        let main = if primary.is_empty() { "so-primary" } else { "" };
        format!(
            r#"{primary}<button type="button" class="so-btn {main}" data-so="end">Terminer la sortie</button>"#
        )
    } else {
        let (skip, main) = if primary.is_empty() {
            ("Reprendre la course", "so-primary")
        } else {
            ("Passer cette fois", "")
        };
        format!(
            r#"{primary}<button type="button" class="so-btn {main}" data-so="alert-continue">{skip}</button>"#
        )
    };
    format!(
        r#"<div class="so-alert" role="alertdialog" aria-modal="true" aria-labelledby="so-alert-t" aria-describedby="{description}" data-kind="{}"><h2 class="so-alert-t" id="so-alert-t">{}</h2><div class="so-alert-k"><b>{category}</b><span>En pause · {}{distance}</span></div><p id="so-detail">{}</p>{effect}{meteo}{stats}{intensity}<div class="so-guard-b">{options}</div></div>"#,
        kind.key(),
        esc(title),
        hms(at_s),
        esc(&cause),
    )
}

/// « Dernière sortie » in the dock: durée, distance, D+.
pub fn dock_last(b: &StoredBilan) -> String {
    format!(
        r#"<button type="button" class="rg-btn so-last" data-ta="bilan" title="Rouvrir le bilan">Dernière sortie{} · {} · {} · D+ {:.0}&#8239;m</button>"#,
        if b.interrupted { " (interrompue)" } else { "" },
        hms(b.totals.total_s),
        km(b.totals.distance_m),
        b.totals.ascent_m
    )
}

/// The export button's state.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Export {
    /// The full 1 s recording is in memory.
    Ready,
    /// Reloaded since: disabled with its tooltip.
    Gone,
}

/// The chart's x axis.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Axis {
    Distance,
    Time,
}

fn chart(b: &StoredBilan, axis: Axis) -> String {
    const W: f64 = 560.0;
    const H: f64 = 120.0;
    let s = &b.series;
    if s.len() < 2 {
        return String::new();
    }
    let xi = if axis == Axis::Distance { 0 } else { 1 };
    let x_max = s.last().map_or(1.0, |r| r[xi]).max(1e-9);
    let x = |r: &[f64; 5]| r[xi] / x_max * W;
    let (h_lo, h_hi) = s.iter().fold((f64::MAX, f64::MIN), |(a, b2), r| {
        (a.min(r[2]), b2.max(r[2]))
    });
    let (r_lo, r_hi) = s.iter().fold((f64::MAX, f64::MIN), |(a, b2), r| {
        (a.min(r[3]), b2.max(r[3]))
    });
    let y = |v: f64, lo: f64, hi: f64| H - 6.0 - (v - lo) / (hi - lo).max(1e-9) * (H - 12.0);
    let mut alt = format!("M0,{H} ");
    let mut hr = String::new();
    let mut en = String::new();
    for (k, r) in s.iter().enumerate() {
        let px = x(r);
        alt.push_str(&format!("L{px:.1},{:.1} ", y(r[2], h_lo, h_hi)));
        let c = if k == 0 { 'M' } else { 'L' };
        hr.push_str(&format!("{c}{px:.1},{:.1} ", y(r[3], r_lo, r_hi)));
        en.push_str(&format!("{c}{px:.1},{:.1} ", y(r[4], 0.0, 1.0)));
    }
    alt.push_str(&format!("L{W},{H} Z"));
    // Event marks: by time, or at the distance reached at that time.
    let marks: String = b
        .marks
        .iter()
        .map(|(t, key)| {
            let t = f64::from(*t);
            let px = match axis {
                Axis::Time => t / x_max * W,
                Axis::Distance => {
                    let i = s.partition_point(|r| r[1] < t).min(s.len() - 1);
                    s[i][0] / x_max * W
                }
            };
            format!(
                r#"<line class="so-mark" data-k="{}" x1="{px:.1}" x2="{px:.1}" y1="0" y2="{H}"/>"#,
                esc(key)
            )
        })
        .collect();
    let end = match axis {
        Axis::Distance => km(x_max),
        Axis::Time => hms(x_max as u32),
    };
    format!(
        r#"<div class="so-chart" data-series="{series}" data-curves="{curves}" data-endurance="{endurance}" data-events="{events}" data-incidents="{incidents}"><div class="so-chart-h"><span class="so-k">Altitude, FC et énergie</span><span class="so-legend"><i class="l-alt"></i>Altitude {lo:.0}–{hi:.0}&#8239;m <i class="l-hr"></i>FC {rlo:.0}–{rhi:.0} <i class="l-en"></i>Énergie</span><span class="so-axis" role="group" aria-label="Axe"><button type="button" data-so="axis" data-v="distance" aria-pressed="{d}">Distance</button><button type="button" data-so="axis" data-v="temps" aria-pressed="{t}">Temps</button></span></div><svg viewBox="0 0 {W} {H}" preserveAspectRatio="none" class="so-svg" role="img" aria-label="Altitude, FC et énergie selon la {ax}"><path class="so-alt" d="{alt}"/>{marks}<path class="so-hr" d="{hr}"/><path class="so-en" d="{en}"/></svg><div class="so-chart-f"><span>0</span><span>{end}</span></div></div>"#,
        series = esc(&serde_json::to_string(s).unwrap_or_default()),
        endurance = esc(
            &serde_json::to_string(&b.analysis.as_ref().map(|a| &a.endurance)).unwrap_or_default()
        ),
        curves = esc(
            &serde_json::to_string(&b.analysis.as_ref().map(|a| &a.curves)).unwrap_or_default()
        ),
        incidents = esc(&serde_json::to_string(&b.incidents).unwrap_or_default()),
        events = esc(&serde_json::to_string(&b.events).unwrap_or_default()),
        lo = h_lo,
        hi = h_hi,
        rlo = r_lo,
        rhi = r_hi,
        d = axis == Axis::Distance,
        t = axis == Axis::Time,
        ax = if axis == Axis::Distance {
            "distance"
        } else {
            "durée"
        },
    )
}

fn fig(k: &str, v: String, sub: String) -> String {
    format!(
        r#"<div class="so-fig"><span class="so-k">{k}</span><span class="so-big">{v}</span><span class="so-sub">{sub}</span></div>"#
    )
}

/// The bilan screen.
/// A non-negative figure, never « −0 » (an empty f64 sum is −0.0, and
/// `max` may keep the sign of a zero).
fn nonneg(x: f64) -> f64 {
    if x > 0.0 {
        x
    } else {
        0.0
    }
}

/// Passe réalisme: the « Physiologie » section of the bilan.
pub fn physio_section(p: &super::bilan::PhysioBilan) -> String {
    let loads = p.fatigue.map_or_else(String::new, |q| {
        [
            ("Cardio", q.cardio),
            ("Jambes", q.legs),
            ("Bras", q.arms),
            ("Mental", q.mental),
            ("Fatigue digestive", q.gut),
            ("Stress thermique", q.thermal),
        ]
        .into_iter()
        .map(|(name, v)| {
            format!(
                "<dt>{name} à l’arrivée</dt><dd>{}&#8239;%</dd>",
                comma(v * 100., 0)
            )
        })
        .collect::<String>()
    });
    let heat = match p.apparent_max_c {
        Some(t) => format!(
            "+{}&#8239;bpm (ressenti max {}&#8239;°C)",
            comma(nonneg(p.thermal_hr_max_bpm), 0),
            comma(t, 0)
        ),
        None => format!("+{}&#8239;bpm", comma(nonneg(p.thermal_hr_max_bpm), 0)),
    };
    let plan = p.plan_g_h.map_or_else(
        || "aucun".to_string(),
        |g| format!("{}&#8239;g/h", comma(nonneg(g), 0)),
    );
    format!(
        r#"<section class="so-sec" data-so-physio><h3>Physiologie</h3><dl><dt>Chaleur sur la FC</dt><dd>{heat}</dd><dt>Dérive cardiaque à la fin</dt><dd>+{}&#8239;%</dd><dt>Sueur au plus fort</dt><dd>{}&#8239;L/h (g<sub>T</sub> {})</dd><dt>Eau dans l’estomac au maximum</dt><dd>{}&#8239;L</dd><dt>Glucides en attente au maximum</dt><dd>{}&#8239;g de glucides</dd><dt>Temps au-dessus de {}&#8239;g en attente</dt><dd>{}</dd><dt>Apport visé</dt><dd>{plan}</dd>{loads}<dt>Fatigue musculaire durable</dt><dd>{}&#8239;% · D− excentrique {}&#8239;m</dd><dt>Surcoût · plafond de descente</dt><dd>+{}&#8239;% · {}&#8239;m/s</dd></dl></section>"#,
        comma(nonneg(p.drift_end * 100.0), 1),
        comma(nonneg(p.sweat_max_l_h), 2),
        comma(nonneg(p.g_t_at_max), 2),
        comma(nonneg(p.gastric_water_max_l), 2),
        comma(nonneg(p.gastric_carbs_max_g), 0),
        comma(
            crate::physio::params::Params::v1()
                .alimentation
                .seuil_digestion_g,
            0
        ),
        if p.digestion_s > 0 {
            hms(p.digestion_s)
        } else {
            "jamais".into()
        },
        comma(nonneg(p.muscle_fatigue * 100.0), 0),
        comma(nonneg(p.eccentric_m), 0),
        comma(nonneg(p.economy_penalty * 100.0), 1),
        comma(nonneg(p.descent_cap_mps), 1),
    )
}

fn brief_time(seconds: u32) -> String {
    if seconds < 60 {
        format!("{seconds} s")
    } else {
        duration(f64::from(seconds))
    }
}

fn thermal_section(b: &StoredBilan) -> String {
    let mut rows = String::new();
    if let Some(history) = b.physio.and_then(|p| p.thermal_history) {
        for (source, seconds, peak) in [
            ("à la chaleur", history.heat_s, history.heat_peak),
            ("au froid", history.cold_s, history.cold_peak),
        ] {
            rows.push_str(&format!(
                "<dt>Exposition {source}</dt><dd>{}</dd><dt>Pic de fatigue liée {source}</dt><dd>{}&#8239;%</dd>",
                hms(seconds),
                comma(100. * peak, 1)
            ));
        }
    }
    if let Some(th) = b.thermal {
        let sum: f64 = th.band_s.iter().sum();
        if sum > 0. {
            rows.push_str(&format!(
                "<dt>Isolation sous / dans / au-dessus de la plage (IREQ)</dt><dd>{:.0} / {:.0} / {:.0}&#8239;%</dd><dt>Tenue trop légère</dt><dd>{}</dd>",
                th.band_s[0] / sum * 100.,
                th.band_s[1] / sum * 100.,
                th.band_s[2] / sum * 100.,
                hms(th.froid_s.round() as u32),
            ));
        }
        rows.push_str(&format!(
            "<dt>Changements de couche</dt><dd>{}</dd>",
            th.changes
        ));
    }
    if rows.is_empty() {
        return rows;
    }
    format!(r#"<section class="so-sec"><h3>Thermique</h3><dl>{rows}</dl></section>"#)
}

fn debrief(b: &StoredBilan) -> String {
    let Some(a) = &b.analysis else {
        return String::new();
    };
    let t = &b.totals;
    let n = &b.nutrition;
    let energy = 100. * n.glycogen_end_g / n.glycogen_start_g.max(1.);
    let z5 = 100. * f64::from(t.zone_s[5]) / f64::from(t.total_s.max(1));
    let mut highlights = Vec::new();
    if let Some(cause) = &a.withdrawal {
        highlights.push(format!(
            "<span class='db-stop'>Abandon simulé · {}</span>",
            esc(cause)
        ));
    }
    for (label, seconds) in [
        ("Marche imposée", a.forced_walk_s),
        ("Récupération imposée", a.forced_rest_s),
    ] {
        if seconds > 0 {
            highlights.push(format!("<span>{label} · {}</span>", brief_time(seconds)));
        }
    }
    if let Some(reason) = &a.blocked {
        highlights.push(format!(
            "<span class='db-stop'>Passage bloqué · {}</span>",
            esc(reason)
        ));
    }
    if z5 >= 1. {
        highlights.push(format!("<span>{z5:.0} % du temps en Z5</span>"));
    }
    if let Some(history) = b.physio.and_then(|p| p.thermal_history) {
        for (label, seconds) in [("Chaleur", history.heat_s), ("Froid", history.cold_s)] {
            if seconds > 0 {
                highlights.push(format!("<span>{label} · {}</span>", brief_time(seconds)));
            }
        }
    } else if let Some(th) = b.thermal.filter(|v| v.froid_s >= 1.) {
        highlights.push(format!(
            "<span>{} de froid</span>",
            brief_time(th.froid_s.round() as u32)
        ));
    }
    if b.souffle_empties > 0 {
        highlights.push(format!(
            "<span>Réserve intense épuisée ×{}</span>",
            b.souffle_empties
        ));
    }
    highlights.push(format!(
        "<span class='{}'>{energy:.0} % de glycogène restant (estimé)</span>",
        if energy > 25. { "db-ok" } else { "db-stop" }
    ));
    let advice = if a.withdrawal.is_some() {
        "La récupération n’a pas suffi pour poursuivre. Revois le départ et les ravitaillements du parcours."
    } else if a.blocked.is_some() {
        "Vérifie le matériel requis pour éviter un nouveau blocage sur ce passage."
    } else if b.souffle_empties > 0 {
        "Pour retrouver de la réserve, baisse l’intensité après les passages exigeants."
    } else if n.low_s > 0 {
        "Compare les apports prévus et absorbés avant de revoir ton ravitaillement."
    } else if z5 >= 30. {
        "Essaie un départ plus progressif pour limiter le temps passé à intensité maximale."
    } else {
        ""
    };
    format!(
        "<section class='db-brief' aria-label='Débriefing'><div>{}</div>{advice}</section>",
        highlights.join("")
    )
}

fn strategy(b: &StoredBilan) -> String {
    use super::analysis::CAUSES;
    let Some(a) = &b.analysis else {
        return String::new();
    };
    let n = &b.nutrition;
    let mut rows = String::new();
    let mut row = |label: &str, plan: String, actual: String| {
        rows.push_str(&format!(
            "<tr><th scope='row'>{label}</th><td>{plan}</td><td>{actual}</td></tr>"
        ))
    };
    if let Some(initial) = a.initial {
        row(
            "Intensité",
            format!("{initial} % au départ"),
            a.mean.map_or("Aucun déplacement".into(), |[i, e]| {
                format!("{i:.0} % demandés · {e:.0} % d’effort")
            }),
        );
    }
    row(
        "Glucides",
        a.plan_g_h
            .map_or("Sans objectif".into(), |g| format!("{g:.0} g/h")),
        format!("{:.0} g/h ingérés", n.rate_g_h),
    );
    if let Some(time) = a.forecast_s.filter(|_| a.comparison.is_none()) {
        row(
            "Temps total",
            hms(time),
            if a.completed {
                hms(b.totals.total_s)
            } else {
                "Arrivée non atteinte".into()
            },
        );
        if a.completed {
            if let Some(e) = a.forecast_energy {
                row(
                    "Glycogène à l’arrivée",
                    format!("{e:.0} %"),
                    format!(
                        "{:.0} %",
                        100. * n.glycogen_end_g / n.glycogen_start_g.max(1.)
                    ),
                );
            }
        }
    }
    let mut stops = String::new();
    for (cause, seconds) in CAUSES.iter().zip(a.stops) {
        if seconds > 0 {
            stops.push_str(&format!(
                "<li><span>{cause}</span><b>{}</b></li>",
                hms(seconds)
            ));
        }
    }
    if stops.is_empty() {
        stops.push_str("<li>Aucun arrêt enregistré</li>");
    }
    let mut climbs = String::new();
    for climb in &a.climbs {
        let vam = climb.gain_m * 3600. / f64::from(climb.moving_s.max(1));
        climbs.push_str(&format!(
            "<li><span>{} à {} · +{:.0} m</span><b>{vam:.0} m/h</b></li>",
            km(climb.start_m),
            km(climb.end_m),
            climb.gain_m
        ));
    }
    if climbs.is_empty() {
        climbs.push_str("<li>Aucune montée de 30 m ou plus</li>");
    }
    let detail = a
        .dietary_used_g
        .map(|g| format!(" dont {g:.0} g issus des apports"))
        .unwrap_or_default();
    let comparison = a
        .comparison
        .as_ref()
        .map(|metrics| {
            let data = esc(&serde_json::to_string(metrics).unwrap_or_default());
            format!(r#"<div data-plan-comparison="{data}"></div>"#)
        })
        .unwrap_or_default();
    format!(
        r#"{comparison}<section class="db-plan"><table><thead><tr><th>Stratégie</th><th>Prévu</th><th>Réalisé</th></tr></thead><tbody>{rows}</tbody></table>
        <p>Intensité et effort moyens en mouvement · Effort mesuré en % de réserve cardiaque</p>
        <div class="db-carbs">Glucides <b>{:.0} g ingérés</b> <b>{:.0} g absorbés</b> <b>{:.0} g consommés</b>{detail}</div>
        </section><section class="db-section" data-report="stops"><h3>Arrêts et montées · {} d’arrêt</h3>
        <div class="so-cols"><div>Temps par cause, hors pauses du jeu<ul>{stops}</ul></div>
        <div>Vitesse ascensionnelle en mouvement<ul>{climbs}</ul></div></div></section>"#,
        n.eaten_g,
        a.absorbed_g,
        a.used_g,
        hms(a.stops.iter().sum())
    )
}

pub fn bilan_markup(
    b: &StoredBilan,
    candidates: &[Candidate<'_>],
    export: Export,
    axis: Axis,
) -> String {
    let t = &b.totals;
    let run_id = esc(b.run_id.as_deref().unwrap_or_default());
    let name = b.name.clone().unwrap_or_else(|| "Sortie libre".to_string());
    let start = b.start_unix_s as i64;
    let c = paris_civil(start);
    let modes: Vec<String> = b
        .modes
        .iter()
        .filter(|(_, s)| *s > 0)
        .map(|(m, s)| format!("{} {}", esc(m), brief_time(*s)))
        .collect();
    let state = if b.interrupted {
        "Interrompue"
    } else if b.analysis.as_ref().is_some_and(|a| a.withdrawal.is_some()) {
        "Abandon simulé"
    } else if b.shortened_m.is_some()
        || b.analysis
            .as_ref()
            .is_some_and(|a| a.blocked.is_some() || !a.completed)
    {
        "Sortie écourtée"
    } else {
        "Terminée"
    };
    let partial = if b.partial { " · Partielle" } else { "" };
    let debrief = debrief(b);
    let strategy = strategy(b);
    let head = format!(
        r#"<header class="so-bh"><div><p class="so-bt" id="so-bt">{name}</p><p class="so-bsub">{date} · départ à {h}:{mi:02} · <span class="so-state" data-state="{sk}">{state}</span>{partial}</p></div><button type="button" class="so-close" data-so="close-bilan" aria-label="Fermer le bilan">×</button></header>"#,
        name = esc(&name),
        date = date_fr(start),
        h = c.h,
        mi = c.mi,
        sk = if b.interrupted {
            "interrompue"
        } else {
            "terminee"
        },
    );
    let hr = match (t.hr_avg, t.hr_max) {
        (Some(a), Some(m)) => (format!("{a:.0}&#8239;bpm"), format!("max {m:.0}&#8239;bpm")),
        (None, Some(m)) => ("—".into(), format!("max {m:.0}&#8239;bpm")),
        _ => ("—".into(), String::new()),
    };
    let figures = [
        fig("Temps total", hms(t.total_s), "arrêts compris".into()),
        fig("En mouvement", hms(t.moving_s), "≥ 0,2&#8239;m/s".into()),
        fig("Distance", km(t.distance_m), String::new()),
        fig(
            "D+ / D−",
            format!("{:.0} / {:.0}&#8239;m", t.ascent_m, t.descent_m),
            String::new(),
        ),
        fig(
            "Allure moyenne",
            pace(t.pace_s_per_km),
            t.speed_kmh()
                .map(|v| format!("{}&#8239;km/h", comma(v, 1)))
                .unwrap_or_default(),
        ),
        fig("FC moyenne", hr.0, hr.1),
    ]
    .concat();
    let total = f64::from(t.total_s.max(1));
    let zones: String = (0..=5u8)
        .map(|z| {
            let s = t.zone_s[usize::from(z)];
            let label = if z == 0 { "sous Z1".to_string() } else { format!("Z{z}") };
            let color = if z == 0 { "#8A93A3" } else { zone_color(z) };
            format!(
                r#"<div class="so-zone"><span class="so-zk">{label}</span><span class="so-zbar"><span style="width:{w:.1}%;background:{color}"></span></span><span class="so-zv">{d} · {w:.0}&#8239;%</span></div>"#,
                w = f64::from(s) / total * 100.0,
                d = hms(s),
            )
        })
        .collect();
    let n = &b.nutrition;
    let articles: Vec<String> = n
        .per_article
        .iter()
        .map(|(a, k, g)| format!("{} ×{} ({:.0}&#8239;g)", esc(a), k, g))
        .collect();
    let g0 = n.glycogen_start_g.max(1e-9);
    let nutrition = format!(
        r#"<section class="so-sec"><h3>Alimentation</h3><dl><dt>Glycogène</dt><dd>{:.0} → {:.0}&#8239;g (au plus bas {:.0}&#8239;g, {:.0}&#8239;%)</dd><dt>Glucides ingérés</dt><dd>{:.0}&#8239;g · {:.0}&#8239;g/h</dd><dt>Par article</dt><dd>{}</dd><dt>Réserves basses</dt><dd>{}</dd></dl></section>"#,
        n.glycogen_start_g,
        n.glycogen_end_g,
        n.glycogen_min_g,
        n.glycogen_min_g / g0 * 100.0,
        n.eaten_g,
        n.rate_g_h,
        if articles.is_empty() {
            "—".to_string()
        } else {
            articles.join(", ")
        },
        if n.low_s > 0 {
            hms(n.low_s)
        } else {
            "non atteintes".into()
        },
    );
    // US-36: the refills by place (sources and refuges apart), the refuges
    // passed without a stop, the resupplies at the refuges.
    let refuges = b.refuges.as_ref();
    let water = match (&b.water, refuges) {
        (Some(w), Some(r)) => {
            let mut refills = crate::ravitaillement::ui::refills_text(&r.refills);
            let mut unused = Vec::new();
            if w.unused_points > 0 {
                unused.push(format!(
                    "{} point{} d’eau",
                    w.unused_points,
                    if w.unused_points > 1 { "s" } else { "" }
                ));
            }
            unused.extend(r.unused.iter().cloned());
            if !unused.is_empty() {
                refills.push_str(&format!(
                    " · à proximité, non utilisés\u{a0}: {}",
                    unused.join(", ")
                ));
            }
            format!(
                r#"<section class="so-sec"><h3>Hydratation</h3><dl><dt>Eau bue</dt><dd>{}&#8239;L</dd><dt>Perte sudorale estimée</dt><dd>{}&#8239;L</dd><dt>Bilan au plus bas · à la fin</dt><dd>−{}&#8239;% · −{}&#8239;%</dd><dt>Remplissages</dt><dd id="so-refills">{}</dd><dt>Au-delà de −2&#8239;%</dt><dd>{}</dd></dl></section>"#,
                comma(w.drunk_l, 2),
                comma(w.lost_l, 2),
                comma(w.max_deficit * 100.0, 1),
                comma(w.end_deficit * 100.0, 1),
                esc(&refills),
                if w.beyond_s > 0.0 {
                    hms(w.beyond_s as u32)
                } else {
                    "jamais".into()
                },
            )
        }
        (Some(w), None) => format!(
            r#"<section class="so-sec"><h3>Hydratation</h3><dl><dt>Eau bue</dt><dd>{}&#8239;L</dd><dt>Perte sudorale estimée</dt><dd>{}&#8239;L</dd><dt>Bilan au plus bas · à la fin</dt><dd>−{}&#8239;% · −{}&#8239;%</dd><dt>Remplissages</dt><dd>{}{}</dd><dt>Au-delà de −2&#8239;%</dt><dd>{}</dd></dl></section>"#,
            comma(w.drunk_l, 2),
            comma(w.lost_l, 2),
            comma(w.max_deficit * 100.0, 1),
            comma(w.end_deficit * 100.0, 1),
            w.refills,
            if w.unused_points > 0 {
                format!(
                    " · {} point{} à proximité, non utilisé{}",
                    w.unused_points,
                    if w.unused_points > 1 { "s" } else { "" },
                    if w.unused_points > 1 { "s" } else { "" }
                )
            } else {
                String::new()
            },
            if w.beyond_s > 0.0 {
                hms(w.beyond_s as u32)
            } else {
                "jamais".into()
            },
        ),
        (None, _) => String::new(),
    };
    let nutrition = match refuges {
        Some(r) => nutrition.replace(
            "<dt>Réserves basses</dt>",
            &format!(
                r#"<dt>Ravitaillement au refuge</dt><dd id="so-supplies">{}</dd><dt>Réserves basses</dt>"#,
                esc(&crate::ravitaillement::ui::supplies_text(&r.supplies))
            ),
        ),
        None => nutrition,
    };
    let thermal = thermal_section(b);
    let souffle = format!(
        r#"<section class="so-sec"><h3>Souffle et mode de jeu</h3><dl><dt>Vidanges du Souffle</dt><dd>{}</dd><dt>{}</dt><dd>{}</dd></dl></section>"#,
        b.souffle_empties,
        if b.intensity.is_some() {
            "Dernière intensité"
        } else {
            "Zone cible"
        },
        b.intensity
            .map_or_else(|| format!("Z{}", b.target_zone), |i| format!("{i} %"))
    );
    // Passe réalisme: heat on the HR, drift, digestion, stomach, muscles.
    let physio = b.physio.as_ref().map(physio_section).unwrap_or_default();
    let events: String = if b.events.is_empty() {
        r#"<li class="so-none">Aucun événement</li>"#.to_string()
    } else {
        b.events
            .iter()
            .map(|e| {
                format!(
                    r#"<li data-k="{}"><span class="so-et">{}</span> {}</li>"#,
                    esc(&e.key),
                    hms(e.t_s),
                    esc(&e.label)
                )
            })
            .collect()
    };
    let estimate = match &b.estimate {
        Some(e) => {
            let causes: String = e
                .causes
                .iter()
                .map(|(k, v)| format!("<li>{} · {}</li>", esc(k), esc(v)))
                .collect();
            format!(
                r#"<div class="so-est"><p class="so-k">Comparaison au temps de référence du parcours</p><p>Estimé {} · réalisé en mouvement {} · écart {}{}&#8239;%</p><ul class="so-causes">{}</ul></div>"#,
                hms(e.estimated_s.round() as u32),
                hms(e.moving_s.round() as u32),
                if e.gap_pct >= 0.0 { "+" } else { "−" },
                comma(e.gap_pct.abs(), 1),
                causes
            )
        }
        None => b.shortened_m.map(|total| format!(
            r#"<div class="so-est"><p class="so-k">Itinéraire inachevé</p><p>{:.0} m parcourus sur {:.0} m prévus. La comparaison de temps nécessite une arrivée.</p></div>"#,
            b.totals.distance_m,total)).unwrap_or_default(),
    };
    let compare = if candidates.is_empty() {
        r#"<p class="so-note">Aucune trace comparable sur ce parcours.</p>"#.to_string()
    } else {
        candidates
            .iter()
            .map(|c| {
                format!(
                    r#"<div class="rb-cand"><span class="rb-swatch" style="background:{}"></span><span class="rb-name">{}</span><button type="button" class="rb-btn" data-ra="compare" data-id="{}">Comparer à cette trace</button></div>"#,
                    esc(c.color),
                    esc(c.name),
                    esc(c.id)
                )
            })
            .collect()
    };
    // US-37: per destination, estimated at « Aller ici » vs realised.
    let destination = b
        .destination
        .as_ref()
        .map(destination_section)
        .unwrap_or_default();
    let credit = if b.weather.is_some() {
        format!(r#"<p class="so-credit">{OPEN_METEO_CREDIT}</p>"#)
    } else {
        String::new()
    };
    let export_btn = match export {
        Export::Ready => r#"<button type="button" class="so-btn" data-so="export">Exporter le fantôme (GPX)</button>"#.to_string(),
        Export::Gone => format!(r#"<button type="button" class="so-btn" data-so="export" disabled aria-disabled="true" title="{EXPORT_GONE}">Exporter le fantôme (GPX)</button>"#),
    };
    format!(
        r#"<div class="so-bilan" role="dialog" aria-modal="true" aria-labelledby="so-bt">{head}<div class="so-body">{debrief}<div class="so-figs">{figures}</div>{chart}{strategy}{wildlife}<section class="db-section" data-report="body"><h3>Physiologie, équipement et météo</h3><p class="so-sub" data-report="play">{play}</p><div class="so-cols"><section class="so-sec"><h3>Zones cardiaques</h3>{basis}{zones}</section>{nutrition}{water}{thermal}{souffle}{physio}</div><div class="so-cols" data-report="conditions">{materiel}{meteo}</div></section><section class="db-section" data-report="route"><h3>Événements et comparaison des traces</h3><section class="so-sec so-events"><h3>Événements clés</h3><ol>{events}</ol></section><section class="so-sec">{estimate}{destination}<div class="rb-compare">{compare}</div></section></section>{credit}</div><footer class="so-foot"><button type="button" class="so-btn" data-feedback="bilan" data-run-id="{run_id}" aria-haspopup="dialog">Donner un avis</button>{export_btn}<button type="button" class="so-btn" data-so="delete-bilan">Supprimer ce bilan</button><button type="button" class="so-btn so-primary" data-so="close-bilan">Fermer</button></footer></div>"#,
        wildlife = if b.wildlife.iter().all(|n| *n == 0) {
            String::new()
        } else {
            let species = [
                "Ours brun",
                "Marmotte",
                "Isard",
                "Gypaète barbu",
                "Vautour fauve",
                "Mouton",
                "Vache",
            ]
            .into_iter()
            .zip(b.wildlife)
            .filter(|(_, n)| *n > 0)
            .map(|(name, n)| format!("{name} × {n}"))
            .collect::<Vec<_>>()
            .join(" · ");
            format!(
                r#"<section class="so-sec"><h3>Rencontres en montagne</h3><p>{species}</p></section>"#
            )
        },
        basis = if b.analysis.is_some() {
            "<p class=so-sub>Arrêts compris</p>"
        } else {
            "<p class=so-sub>Ancien bilan · FC moyenne en mouvement, zones sur le temps total</p>"
        },
        chart = chart(b, axis),
        play = format_args!(
            "{} · Temps de jeu {}",
            modes.join(", "),
            brief_time(b.real_played_s.round() as u32)
        ),
        materiel = b
            .materiel
            .as_ref()
            .map(crate::physio::materiel_ui::bilan_markup)
            .unwrap_or_default(),
        meteo = b
            .meteo
            .as_ref()
            .map(super::meteo::bilan_markup)
            .unwrap_or_default(),
    )
}

/// US-37: « Destinations »: each destination's estimate at « Aller ici »
/// against the total time realised, the gap; waypoints reached,
/// cancellations, gestures of the action panel (« manuel »).
fn destination_section(d: &crate::destination::guide::DestBilan) -> String {
    use crate::destination::guide::gap_text;
    let rows: String = d
        .rows
        .iter()
        .map(|r| {
            format!(
                r#"<li data-status="{st}">{n} · estimé {e}{sim} · {real}</li>"#,
                st = esc(&r.status),
                n = esc(&r.name),
                e = hms(r.estimated_s.round() as u32),
                sim = if r.simulated { "" } else { " (≈)" },
                real = match (r.realised_s, r.gap_pct()) {
                    (Some(t), Some(g)) => format!(
                        "réalisé {} · écart {}",
                        hms(t.round() as u32),
                        esc(&gap_text(g))
                    ),
                    _ => esc(&r.status),
                }
            )
        })
        .collect();
    let list = |items: &[(u32, String)]| -> String {
        if items.is_empty() {
            "—".to_string()
        } else {
            items
                .iter()
                .map(|(t, s)| format!("{} {}", hms(*t), esc(s)))
                .collect::<Vec<_>>()
                .join(" · ")
        }
    };
    format!(
        r#"<div class="so-est so-dest-b"><p class="so-k">Destinations</p><ul class="so-causes">{rows}</ul><dl><dt>Étapes atteintes</dt><dd>{}</dd><dt>Annulations et remplacements</dt><dd>{}</dd><dt>Actions manuelles</dt><dd>{}</dd></dl></div>"#,
        list(&d.steps),
        list(&d.cancels),
        list(&d.manual)
    )
}

/// « montée / replat / descente » of the ghost's summary.
pub fn slope_rows(classes: &[SlopeClass; 3]) -> String {
    ["Montée (≥ +5&#8239;%)", "Replat", "Descente (≤ −5&#8239;%)"]
        .iter()
        .zip(classes)
        .map(|(k, c)| {
            let (p, d) = if c.distance_m > 0.0 {
                (pace(c.pace_s_per_km()), km(c.distance_m))
            } else {
                ("—".to_string(), "—".to_string())
            };
            format!(r#"<div class="fg-slope"><span class="so-k">{k}</span><span>{p}</span><span class="so-sub">{d}</span></div>"#)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::physio::materiel::{Class, Label, Missing};
    use crate::physio::model::{tests::athlete, Engine};
    use crate::physio::session::Realiste;
    use crate::sortie::bilan::{KeyEvent, Nutrition, Totals, VsEstimate};
    use crate::sortie::sim::{SimWeather, Sortie};
    use crate::weather::{ScenarioId, Source};

    fn rainy_run() -> Sortie {
        let mut s = Sortie::new(
            Realiste::new(Engine::new(athlete())),
            None,
            Default::default(),
        );
        s.rt.control.set_intensity(65);
        s.meteo.conditions = SimWeather::Fixed {
            values: ScenarioId::Pluie.scenario().values,
            source: Source::Scenario(ScenarioId::Pluie),
        }
        .at(0., 1500.);
        s
    }

    #[test]
    fn decision_keeps_only_relevant_conditions_and_stocks() {
        use AlertKind::*;
        let s = rainy_run();
        let panel = |kind| decision_markup(kind, 3600, Some(&s));
        for kind in [
            AskEat { item: 0 },
            NoPlan,
            AskDrink,
            Dehydrated,
            LowReserves,
        ] {
            let html = panel(kind);
            assert!(!html.contains("so-conditions") && !html.contains("Open-Meteo"));
            assert!(html.contains(r#"data-intensity="alert""#));
        }
        assert!(!panel(AskDrink).contains("Glucides en sac"));
        assert!(!panel(LowReserves).contains("Eau restante"));
        for kind in [AskShell { index: 0 }, ColdNoLayer, Storm { in_min: 5 }] {
            let html = panel(kind);
            assert!(html.contains("so-conditions") && html.contains("Open-Meteo"));
            assert!(!html.contains("so-metrics"));
        }
        let frost = panel(GroundFreezes { in_sac: true });
        assert!(frost.contains("Sans crampons") && frost.contains("2,2 km/h"));
        assert!(frost.contains("Chausser (2 min)") && !frost.contains("so-metrics"));
        let mut near_zero = rainy_run();
        near_zero.meteo.conditions.as_mut().unwrap().t_c = -0.02;
        let cold = decision_markup(ColdNoLayer, 3600, Some(&near_zero));
        assert!(cold.contains("0,0 °C") && !cold.contains("−0,0 °C"));
        let sunset = panel(Sunset);
        assert!(!sunset.contains("so-metrics") && !sunset.contains("so-conditions"));
        assert!(!sunset.contains("chrono") && !sunset.contains("so-impact"));
        assert!(sunset.contains(r#"aria-describedby="so-detail""#));
        assert!(sunset.contains("alert-continue") && sunset.contains("data-intensity"));
    }

    #[test]
    fn gear_decision_preserves_required_choices_without_pack_summary() {
        let s = rainy_run();
        for in_sac in [true, false] {
            let kind = AlertKind::GearMissing {
                missing: Missing::Crampons,
                class: Class::Glacier,
                label: Label::Glacier,
                deg: 14,
                at_m: 6100,
                in_sac,
            };
            let html = decision_markup(kind, 60, Some(&s));
            assert!(!html.contains("so-metrics") && !html.contains("so-conditions"));
            assert!(html.contains(r#"data-so="end""#) && !html.contains("alert-continue"));
            assert_eq!(html.contains("alert-apply"), in_sac);
            assert_eq!(html.contains("data-intensity"), in_sac);
        }
    }

    #[test]
    fn drink_decision_respects_thirst_and_does_not_spend_stock() {
        use crate::physio::hydratation::{Contenant, Hydration, SweatProfile};
        let mut s = rainy_run();
        let engine = &s.rt.engine;
        let sweat = SweatProfile::of(engine.params, None, &engine.zones);
        let mut water = Hydration::new(sweat, engine.athlete.mass_kg);
        water.load(&[Contenant {
            nom: "Flasque".into(),
            contenance_l: 0.5,
            quantite: 1,
            masse_vide_g: None,
            plein_au_depart: true,
            filtre: false,
            copie: Default::default(),
        }]);
        water.lost_l = 0.5;
        s.rt.hydration = Some(water);
        s.rt.nutrition.thirst = 0.;
        let html = decision_markup(AlertKind::AskDrink, 1800, Some(&s));
        assert!(html.contains("150 ml") && html.contains("0,50 L"), "{html}");
        assert_eq!(s.rt.hydration.as_ref().unwrap().water_left_l(), 0.5);
    }

    fn bilan() -> StoredBilan {
        StoredBilan {
            incidents: None,
            run_id: None,
            analysis: None,
            wildlife: [0; 7],
            version: 1,
            interrupted: false,
            name: Some("Boucle du Forau d'Aiguallut".into()),
            source: "itineraire".into(),
            start_unix_s: 1_796_983_200.0,
            real_played_s: 640.0,
            modes: vec![("Manuel".into(), 600), ("×20".into(), 9_000)],
            totals: Totals {
                total_s: 9_600,
                moving_s: 9_000,
                distance_m: 7_400.0,
                ascent_m: 390.0,
                descent_m: 390.0,
                hr_avg: Some(141.0),
                hr_max: Some(162.0),
                zone_s: [600, 0, 9_000, 0, 0, 0],
                pace_s_per_km: Some(1_216.0),
            },
            target_zone: 2,
            intensity: None,
            nutrition: Nutrition {
                glycogen_start_g: 540.0,
                glycogen_min_g: 300.0,
                glycogen_end_g: 310.0,
                eaten_g: 50.0,
                rate_g_h: 18.75,
                per_article: vec![("Gel".into(), 2, 50.0)],
                low_s: 0,
            },
            water: None,
            thermal: None,
            souffle_empties: 0,
            series: (0..10)
                .map(|k| {
                    [
                        k as f64 * 800.0,
                        k as f64 * 1_000.0,
                        2_000.0 + k as f64,
                        140.0,
                        0.9,
                    ]
                })
                .collect(),
            marks: vec![(3_000, "manger".into())],
            events: vec![KeyEvent {
                t_s: 3_000,
                key: "manger".into(),
                label: "Gel · 25 g".into(),
            }],
            shortened_m: None,
            estimate: Some(VsEstimate {
                estimated_s: 8_000.0,
                moving_s: 9_000.0,
                gap_pct: 12.5,
                causes: vec![],
            }),
            weather: Some("du jour".into()),
            partial: false,
            materiel: None,
            meteo: None,
            refuges: None,
            destination: None,
            physio: None,
        }
    }

    #[test]
    fn fauna_survives_reload_and_old_results_still_open() {
        let mut b = bilan();
        b.wildlife = [0, 2, 1, 0, 0, 0, 0];
        let saved = StoredBilan::from_json(&b.to_json()).unwrap();
        let html = bilan_markup(&saved, &[], Export::Ready, Axis::Distance);
        assert!(html.contains("Marmotte × 2 · Isard × 1"));
        let mut legacy = serde_json::to_value(b).unwrap();
        legacy.as_object_mut().unwrap().remove("wildlife");
        let old = StoredBilan::from_json(&legacy.to_string()).unwrap();
        assert_eq!(old.wildlife, [0; 7]);
        assert!(!bilan_markup(&old, &[], Export::Ready, Axis::Distance)
            .contains("Rencontres en montagne"));
    }

    #[test]
    fn feedback_references_the_displayed_run_and_supports_old_saves() {
        let mut b = StoredBilan::from_json(&bilan().to_json()).unwrap();
        assert_eq!(b.run_id, None);
        b.run_id = Some("6ccd5e2e-8a64-465e-985d-9949b9949c1b".into());
        let loaded = StoredBilan::from_json(&b.to_json()).unwrap();
        let html = bilan_markup(&loaded, &[], Export::Ready, Axis::Distance);
        assert!(html.contains(
            r#"data-feedback="bilan" data-run-id="6ccd5e2e-8a64-465e-985d-9949b9949c1b""#
        ));
    }

    #[test]
    fn bilan_screen_has_every_quantity_and_the_credit() {
        let html = bilan_markup(&bilan(), &[], Export::Ready, Axis::Distance);
        assert!(!html.contains("<details") && !html.contains("<summary"));
        for s in [
            "Boucle du Forau d&#39;Aiguallut",
            "Terminée",
            "Temps total",
            "2:40:00",
            "En mouvement",
            "Distance",
            "7,4\u{202f}km",
            "D+ / D−",
            "Allure moyenne",
            "FC moyenne",
            "sous Z1",
            "Alimentation",
            "data-report=\"body\"><h3>",
            "data-report=\"route\"><h3>",
            "Événements clés",
            "Gel · 25 g",
            "Estimé 2:13:20",
            "+12,5",
            OPEN_METEO_CREDIT,
            "Exporter le fantôme (GPX)",
            "Supprimer ce bilan",
            "Fermer",
            "data-so=\"axis\"",
        ] {
            assert!(html.contains(s), "{s}");
        }
        assert!(!html.contains("disabled"));
        let gone = bilan_markup(&bilan(), &[], Export::Gone, Axis::Time);
        assert!(gone.contains(EXPORT_GONE) && gone.contains("disabled"));
        let mut b = bilan();
        b.weather = None;
        b.interrupted = true;
        let html = bilan_markup(&b, &[], Export::Ready, Axis::Distance);
        assert!(!html.contains("Open-Meteo") && html.contains("Interrompue"));
        assert!(dock_last(&b).contains("Dernière sortie (interrompue)"));
    }

    #[test]
    fn bar_badge_and_guard() {
        let m = [1.0, 2.0, 5.0, 10.0, 20.0, 50.0];
        let v = BarView {
            phase: "en-cours",
            auto: true,
            multipliers: &m,
            mult_index: 4,
            total_s: 5_560,
            moving_s: 5_000,
            progress: Some(0.5),
            water: &[(0.3, true), (0.6, false)],
            scene: scene_time_text(1_796_983_200.0 + 9_720.0),
            gestion: Gestion::Auto,
            zone: 2,
            route_name: Some("Boucle"),
        };
        assert_eq!(badge(&v), "AUTOPLAY ×20");
        let html = bar_markup(&v);
        assert!(
            html.contains("AUTOPLAY ×20") && html.contains("1:32:40") && html.contains("is-unsure")
        );
        assert!(!html.contains("data-so=\"manuel\""));
        assert!(html.contains("Heure simulée 13:42"));
        assert!(html.contains("J / K : multiplicateur"));
        let manual = BarView {
            auto: false,
            ..v.clone()
        };
        assert_eq!(badge(&manual), "MANUEL");
        let manual_html = bar_markup(&manual);
        assert!(manual_html.contains(r#"aria-pressed="true" title="Multiplicateur ×20""#));
        assert!(!manual_html.contains("autoplay seulement"));
        assert_eq!(guard_text(5_560), "Terminer la sortie après 1:32:40 ?");
        assert!(
            guard_markup(5_560).contains("Continuer la sortie")
                && guard_markup(1).contains("Terminer et voir le bilan")
        );
        assert_eq!(far_text(420.0), "Itinéraire à 420\u{202f}m · rejoignez-le");
        let a = alert_markup(AlertKind::NonPotable { water: 3 }, 4_320);
        assert!(a.contains("Remplir") && a.contains("1:12:00"));
    }
}
