//! Short, contextual explanations for the live run and previews without a runner.
use super::{alert_action, comma, AlertKind};
use crate::physio::{
    materiel::{block_title, gestures_for, gestures_label},
    params::Params,
};
use crate::ravitaillement::arret::{duration_text, supply_s, water_s};
use crate::sortie::sim::Sortie;

pub(super) struct Decision {
    pub category: &'static str,
    pub title: &'static str,
    pub cause: String,
    pub impact: String,
    pub action: Option<String>,
}

fn stop(seconds: f64) -> String {
    format!("+{} au chrono si tu acceptes", duration_text(seconds))
}

fn cold_impact(run: Option<&Sortie>) -> String {
    let Some(scale) = run.and_then(|s| s.rt.mods_now().souffle_refill_scale) else {
        return "Le froid peut ralentir la récupération du souffle.".into();
    };
    let loss = 100. * (1. - scale);
    let impact = if loss < 1. {
        "Ton souffle se recharge un peu moins vite (moins de 1 %).".into()
    } else {
        format!("Ton souffle se recharge {loss:.0} % moins vite.")
    };
    format!("{impact} L’effet diminue dès que tu n’as plus froid. La fatigue se dissipe peu à peu.")
}

// Mirror Sortie::drink_policy on a copy of the flasks. A flask can end
// with a partial sip, and thirst can allow less than the total water lost.
fn drink_ml(s: &Sortie) -> Option<f64> {
    let mut h = s.rt.hydration.clone()?;
    let p = &s.rt.engine.params.hydratation;
    let mut budget = s.rt.nutrition.drink_budget(&h);
    let mut drunk = 0.;
    while budget + 1e-12 >= p.gorgee_ml / 1000. {
        let Ok(l) = h.drink(p) else { break };
        if l <= 0. {
            break;
        }
        drunk += l;
        budget -= l;
    }
    Some(drunk * 1000.)
}

pub(super) fn describe(kind: AlertKind, run: Option<&Sortie>) -> Decision {
    use AlertKind::*;
    let p = run.map_or_else(Params::v1, |s| s.rt.engine.params);
    let layer = |i: usize| run.and_then(|s| s.rt.thermal.as_ref()?.layers.get(i));
    let water = run.and_then(|s| s.rt.hydration.as_ref());
    let units = water.map_or(0, |h| h.units_to_fill() as u32);
    let hold = duration_text(p.sortie.couches_maintien_s);
    let mut action = alert_action(kind).map(str::to_owned);
    let (category, title, cause, impact) = match kind {
        ColdNoLayer => (
            "Température", "Froid persistant",
            format!("Tu as froid depuis au moins {hold}. Aucune couche de rechange."),
            cold_impact(run),
        ),
        AskLayer { index, worn } => {
            let name = layer(index).map_or("Cette couche", |l| l.nom.as_str());
            let (title, state) = if worn {
                ("Ajouter une couche ?", "froid")
            } else {
                ("Retirer une couche ?", "chaud")
            };
            ("Température", title, format!("{name} · Tu as {state} depuis au moins {hold}."), stop(p.vetements.changement_s))
        }
        AskShell { index } => {
            action = Some("Enfiler".into());
            let name = layer(index).map_or("Veste imperméable", |l| l.nom.as_str());
            ("Météo", "Enfiler l’imperméable ?", format!("{name} · Les précipitations commencent. Cette couche peut te donner chaud."), stop(p.vetements.changement_s))
        }
        AskEat { item } => {
            let food = run.and_then(|s| s.rt.fuel.stock.get(item));
            match food {
                Some(f) if f.portion.dilution_l > 0. => {
                    action = Some("Préparer la boisson".into());
                    ("Alimentation", "Préparer une portion ?", f.nom.clone(),
                     format!("{} g de glucides à diluer dans {} ml d’eau. Tu les prends à chaque gorgée.", comma(f.glucides_g, 1), comma(f.portion.dilution_l * 1000., 0)))
                }
                Some(f) => ("Alimentation", "Prendre une portion ?", f.nom.clone(),
                    format!("{} g de glucides à digérer. Ils ralentissent la baisse de ta réserve sans la recharger.", comma(f.glucides_g, 1))),
                None => ("Alimentation", "Prendre une portion ?", "Le plan prévoit une prise maintenant.".into(), String::new()),
            }
        }
        AskDrink => (
            "Hydratation", "Boire maintenant ?",
            run.and_then(drink_ml).map_or_else(|| "Une prise est prévue.".into(), |ml| format!("{ml:.0} ml prélevés dans tes flasques.")),
            "L’eau est absorbée progressivement.".into(),
        ),
        AskRefill { water: index } | NonPotable { water: index } => {
            let unknown = matches!(kind, NonPotable { .. }) || run.and_then(|s| s.route.as_ref())
                .and_then(|r| r.water.iter().find(|w| w.index == index))
                .is_some_and(|w| !w.potable);
            let filtered = unknown && water.is_some_and(|h| h.has_filter());
            if filtered {
                action = Some("Remplir et filtrer".into());
            }
            let title = if unknown { "Potabilité non garantie" } else { "Remplir les flasques ?" };
            let (cause, impact) = match water {
                Some(h) if units > 0 => {
                    let mut preview = h.clone();
                    let cost = if filtered { preview.refill_filtered(&p.hydratation) } else { preview.refill(&p.hydratation) };
                    (format!("Tu repartiras avec {} L d’eau.", comma(h.capacity_l(), 2)), cost.map(stop).unwrap_or_default())
                }
                Some(h) if h.has_containers() => ("Tes flasques sont déjà pleines.".into(), String::new()),
                _ if run.is_some() => ("Tu n’as aucun contenant à remplir.".into(), String::new()),
                _ => ("Point d’eau sur le tracé.".into(), format!("{} d’arrêt par contenant à remplir", duration_text(p.hydratation.remplissage_s_par_contenant))),
            };
            ("Point d’eau", title, cause, impact)
        }
        FlasksEmpty => ("Hydratation", "Flasques vides", "Tu pourras boire après le prochain remplissage.".into(), String::new()),
        Dehydrated => (
            "Hydratation", "Déficit hydrique",
            format!("Tes pertes d’eau nettes dépassent {:.0} % de ta masse de départ.", p.hydratation.seuil_deshydratation * 100.),
            format!("Chaque point de déficit supplémentaire réduit l’intensité maximale de {:.0} points.", p.hydratation.plafond_par_point_vo2r * 100.),
        ),
        LowReserves => (
            "Énergie", "Réserves basses",
            format!("Il te reste au plus {:.0} % de ton glycogène initial.", 100. * p.glycogen.low_reserve_from),
            format!("L’intensité maximale baisse jusqu’à {:.0} % quand tes réserves s’épuisent.", 100. * p.glycogen.low_reserve_cap_vo2r),
        ),
        SacEmpty => ("Alimentation", "Plus de glucides dans le sac", "Tu puiseras dans tes réserves jusqu’au prochain ravitaillement.".into(), String::new()),
        NoPlan => (
            "Alimentation", "Aucune prise automatique",
            format!("Tu n’as pas pris de glucides depuis {}.", duration_text(p.alimentation.rappel_s)),
            if run.is_some_and(|s| s.rt.fuel.stock.iter().any(|f| f.left > 0 && f.glucides_g > 0.)) {
                "Pour manger, ouvre ton sac à la reprise.".into()
            } else { String::new() },
        ),
        SouffleTwice => (
            "Effort", "Souffle épuisé",
            format!("Deux fois en {} ou moins. Ralentis pour récupérer.", duration_text(p.sortie.souffle_fenetre_s)),
            format!("La relance redevient possible à {:.0} % de souffle.", 100. * p.souffle.release_at),
        ),
        GearMissing { missing, class, label, deg, in_sac, .. } => {
            let gear = run.and_then(|s| s.rt.gear.as_ref());
            let cause = run.and_then(|s| s.gear_block).map_or_else(
                || block_title(missing, class, label, f64::from(deg)),
                |b| b.detail(gear)
            );
            if let Some(g) = gear.filter(|_| in_sac) {
                let gestures = gestures_for(missing, g.equip);
                if !gestures.is_empty() {
                    action = Some(gestures_label(&gestures));
                }
            }
            ("Terrain", if in_sac { "Équipe-toi pour continuer" } else { "Passage bloqué" }, cause, String::new())
        }
        GroundFreezes { .. } => (
            "Terrain", "Le sol gèle",
            format!("Sans crampons, ta vitesse est limitée à {} km/h.", comma(p.materiel.precaire.v_max_mps * 3.6, 1)),
            String::new(),
        ),
        Storm { in_min } => (
            "Météo", "Orage annoncé",
            if in_min > 0 { format!("Dans {in_min} min sur ta zone. La foudre n’est pas simulée.") } else { "La foudre n’est pas simulée.".into() },
            "La roche mouillée demande plus d’effort.".into(),
        ),
        Sunset => (
            "Luminosité", "Fin de journée",
            if run.is_some_and(|s| s.lamp_kg > 0.) { "La lumière de la vue 3D reste fixe. Ta frontale suit l’heure simulée." } else { "La lumière de la vue 3D reste fixe." }.into(),
            String::new(),
        ),
        SlopeOutOfModel { deg } => (
            "Parcours", "Pente hors modèle",
            format!("Pente de {deg}°. Au-delà de {:.0}°, l’allure estimée est moins fiable.", p.sortie.pente_hors_modele_deg),
            String::new(),
        ),
        OffDem => ("Parcours", "Fin du tracé exploitable", "Le relief ou le tracé est incomplet. Le suivi s’arrête ici.".into(), String::new()),
        TrackHidden => ("Parcours", "Trace masquée", "Le guidage est interrompu.".into(), String::new()),
        RefugeClosed { at } => (
            "Refuge", "Refuge fermé", run.map_or_else(|| "Les achats prévus sont indisponibles.".into(), |s| format!("{} · Achats prévus indisponibles.", s.refuge_name(at))), String::new(),
        ),
        AskRefuge { at } | RefugeUnverified { at } => {
            let unknown = matches!(kind, RefugeUnverified { .. });
            let title = if unknown { "Ouverture non vérifiée" } else { "S’arrêter au refuge ?" };
            let mut cause = run.map_or_else(|| "Refuge sur le parcours.".into(), |s| s.refuge_name(at));
            if unknown {
                cause.push_str(" · Si tu acceptes, le refuge sera considéré comme ouvert.");
            }
            let supply = run.and_then(|s| {
                let passage = s.route.as_ref()?.refuges.get(at)?;
                let site = s.refuges.sites.iter().find(|site| site.id == passage.id)?;
                Some(!s.refuges.planned_for(site).is_empty())
            });
            let impact = match supply {
                Some(true) => stop(supply_s(p, units)),
                Some(false) if units > 0 => {
                    action = Some("Remplir les flasques".into());
                    stop(water_s(p, units))
                }
                _ => String::new(),
            };
            ("Refuge", title, cause, impact)
        }
    };
    Decision {
        category,
        title,
        cause,
        impact,
        action,
    }
}
