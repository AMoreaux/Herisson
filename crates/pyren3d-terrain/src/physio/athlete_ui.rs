//! Shared, read-only view of the profile in the editor and the live HUD.
//! Only typed numbers and static labels enter the markup.
use super::{
    aptitudes::Aptitudes,
    hydratation::SweatProfile,
    model::Zones,
    params::Params,
    profile::{format_number as num, format_pace_input, Profile},
};
use std::fmt::Write;

/// A private display preference. Never used by the physiology model or packets.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Style {
    Female,
    Male,
}

#[derive(Default, Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(default)]
pub struct Appearance {
    pub sex: Option<Style>,
    pub portrait: Option<Style>,
    pub runner: Option<Style>,
}

impl Appearance {
    pub fn female_runner(self) -> bool {
        self.runner.or(self.sex) == Some(Style::Female)
    }
}

#[derive(Default, Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(default)]
pub struct Avatar {
    // The existing nickname remains device-only.
    pub alias: String,
    pub appearance: Appearance,
}

impl Avatar {
    pub fn from_local(text: &str) -> Option<Self> {
        let value: serde_json::Value = serde_json::from_str(text).ok()?;
        let mut result: Self = serde_json::from_value(value.clone()).ok()?;
        if let Some(summit) = value.get("summit").and_then(|b| b.as_bool()) {
            result.appearance.portrait = Some(if summit { Style::Male } else { Style::Female });
        }
        result.alias = result.alias.chars().take(24).collect();
        Some(result)
    }
}

/// First whole bpm of each zone, shared by the readout and profile editor.
pub fn zone_starts(mode: super::profile::HrZones, max: f64, rest: f64, zones: Zones) -> [u16; 5] {
    mode.starts(max).unwrap_or_else(|| {
        std::array::from_fn(|i| (rest + (max - rest) * zones.bounds[i]).ceil() as u16)
    })
}

pub(super) fn heart_bands(
    mode: super::profile::HrZones,
    max: f64,
    rest: f64,
    zones: Zones,
) -> [(&'static str, String); 6] {
    let labels = mode.labels();
    let starts = zone_starts(mode, max, rest, zones);
    std::array::from_fn(|i| {
        let range = match i {
            0 => format!("&lt; {}", starts[0]),
            5 => format!("{} à {:.0}", starts[4], max),
            _ => format!("{} à {}", starts[i - 1], starts[i].saturating_sub(1)),
        };
        (labels[i], range)
    })
}

pub fn card(p: &Profile) -> String {
    let params = Params::v1();
    let zones = Zones::new(params, p.threshold_fcr(params));
    let sweat = SweatProfile::of(params, Some(p), &zones);
    let mut html = String::from(r#"<div class="ath-card"><div class="ath-metrics">"#);
    let measured = |estimated| if estimated { " · estimée" } else { "" };
    let threshold = match (p.threshold_hr, p.threshold_pace_s_per_km) {
        (Some(t), _) => format!("{} bpm", num(t)),
        (_, Some(t)) => format!("{} /km", format_pace_input(t)),
        _ => "Par défaut".into(),
    };
    for (name, value, unit) in [
        (
            "VO₂max",
            num(p.vo2max),
            format!("ml/kg/min{}", measured(p.vo2max_estimated)),
        ),
        ("FC au repos", num(p.hr_rest), "bpm".into()),
        (
            "FC max",
            num(p.hr_max),
            format!("bpm{}", measured(p.hr_max_estimated)),
        ),
    ] {
        let _ = write!(
            html,
            r#"<div><span>{name}</span><strong>{value}</strong><small>{unit}</small></div>"#
        );
    }
    html.push_str(r#"</div><div class="ath-grid"><section><h3>Physiologie</h3>"#);
    for (label, value) in [
        ("Masse", format!("{} kg", num(p.mass_kg))),
        (
            "Âge",
            p.age
                .map_or_else(|| "Non renseigné".into(), |age| format!("{} ans", num(age))),
        ),
        ("Seuil", threshold),
        (
            "Glycogène au départ",
            format!("{} g", num(p.glycogen0_g(params))),
        ),
        (
            "Sudation",
            format!(
                "{} L/h{}",
                num(sweat.rate_l_h),
                if sweat.measured { "" } else { " · estimée" }
            ),
        ),
        (
            "Référence",
            format!("{} °C · Z{}", num(sweat.ref_temp_c), sweat.ref_zone),
        ),
    ] {
        let _ = write!(
            html,
            r#"<div class="ath-line"><span>{label}</span><b>{value}</b></div>"#
        );
    }
    let method = match p.hr_zones {
        super::profile::HrZones::Reserve => "Réserve",
        super::profile::HrZones::Max => "% FC max",
        super::profile::HrZones::Custom(_) => "Personnalisées",
    };
    let _ = write!(
        html,
        r#"<h3>Zones cardiaques <small>{method} · bpm</small></h3>"#
    );
    for (i, (name, range)) in heart_bands(p.hr_zones, p.hr_max, p.hr_rest, zones)
        .iter()
        .enumerate()
    {
        if i == 0 && p.hr_zones == super::profile::HrZones::Reserve {
            continue;
        }
        let label = if i == 0 || name.starts_with('Z') {
            name.to_string()
        } else {
            format!("Z{i} · {name}")
        };
        let _ = write!(
            html,
            r#"<div class="ath-line ath-zone" data-zone="{i}"><span>{label}</span><b>{range}</b></div>"#
        );
    }
    html.push_str(r#"</section><section><h3>Aptitudes trail <small>sur 100</small></h3>"#);
    if p.efficiency != Default::default() {
        let _ = write!(
            html,
            r#"<p>Rendement · Route {:.1} % · Trail {:.1} %</p>"#,
            p.efficiency.road * 100.,
            p.efficiency.trail * 100.
        );
    }
    for (_, label, hint, level) in p.aptitudes.rows() {
        let band = match level {
            0..=39 => "low",
            40..=60 => "standard",
            _ => "high",
        };
        let _ = write!(
            html,
            r#"<div class="ath-line ath-rating" title="{hint}" data-rating="{band}"><span>{label}</span><i><i style="width:{level}%"></i></i><b>{level}</b></div>"#
        );
    }
    html.push_str(r#"<div class="ath-legend"><span>Point fort</span><span>Standard</span><span>À travailler</span></div></section></div></div>"#);
    html
}

pub fn controls(a: Aptitudes) -> String {
    let mut html = String::from(
        r#"<div class="ath-intro"><span>Ajuste chaque aptitude avec le curseur ou les flèches du clavier, point par point.</span><button type="button" class="pf-link" data-pf="neutral">Aptitudes à 50</button></div><div class="ath-scale"><span>0 · À travailler</span><span>50 · Standard</span><span>100 · Point fort</span></div>"#,
    );
    for (key, label, hint, level) in a.rows() {
        let _ = write!(
            html,
            r#"<div class="ath-adjust"><div><label for="pf-skill-{key}">{label}</label><small id="pf-hint-{key}">{hint}</small></div><input type="range" min="0" max="100" step="1" value="{level}" id="pf-skill-{key}" data-apt="{key}" aria-describedby="pf-hint-{key}"><output id="pf-level-{key}" for="pf-skill-{key}">{level}/100</output></div>"#
        );
    }
    html
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn explicit_choices_survive_and_do_not_infer_sex_from_previous_portraits() {
        let avatar = Avatar::from_local(r#"{"alias":"Camille","summit":false}"#).unwrap();
        assert_eq!(avatar.appearance.sex, None);
        assert_eq!(avatar.appearance.portrait, Some(Style::Female));
        assert!(!avatar.appearance.female_runner());
        let mut look = Appearance {
            sex: Some(Style::Female),
            ..Default::default()
        };
        assert!(look.female_runner());
        look.runner = Some(Style::Male);
        assert!(!look.female_runner());
        look.sex = None;
        look.runner = Some(Style::Female);
        assert!(look.female_runner());
        assert!(Avatar::from_local(r#"{"appearance":{"sex":"other"}}"#).is_none());
        let saved = serde_json::to_string(&avatar).unwrap();
        assert_eq!(Avatar::from_local(&saved).unwrap(), avatar);
    }

    #[test]
    fn athlete_card_read_only_and_all_adjustments_are_labeled() {
        let mut p = crate::physio::profile::tests::draft()
            .validate(true)
            .unwrap();
        p.aptitudes.poles = 73;
        let html = card(&p);
        assert!(!html.contains("<input") && !html.contains("<button"));
        assert_eq!(html.matches("ath-line ath-zone").count(), 5);
        assert!(html.contains("Maîtrise des bâtons") && html.contains("width:73%"));
        let fields = controls(p.aptitudes);
        assert!(fields.contains("73/100"));
        assert_eq!(fields.matches(r#"min="0" max="100" step="1""#).count(), 9);
        for (key, label, hint, _) in p.aptitudes.rows() {
            assert!(html.contains(label));
            assert!(fields.contains(hint));
            assert!(fields.contains(&format!("for=\"pf-skill-{key}\"")));
            assert!(fields.contains(&format!("id=\"pf-skill-{key}\"")));
        }
    }
}
