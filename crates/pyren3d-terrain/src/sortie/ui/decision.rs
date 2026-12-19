//! One explanation per pause, based on the same parameters as the run.
//! The viewer also renders previews without a runner or a loaded pack.
use super::{alert_question, comma, AlertKind};
use crate::physio::{
    materiel::{gestures_for, Gesture},
    params::Params,
};
use crate::ravitaillement::arret::{duration_text, supply_s, water_s};
use crate::sortie::sim::Sortie;

pub(super) struct Decision {
    pub category: &'static str,
    pub title: &'static str,
    pub cause: String,
    pub impact: String,
    pub explanation: String,
}

fn decision(
    category: &'static str,
    title: &'static str,
    cause: impl Into<String>,
    impact: impl Into<String>,
    explanation: impl Into<String>,
) -> Decision {
    Decision {
        category,
        title,
        cause: cause.into(),
        impact: impact.into(),
        explanation: explanation.into(),
    }
}

fn stop(seconds: f64) -> String {
    format!("+{} au chrono si tu acceptes", duration_text(seconds))
}

pub(super) fn describe(kind: AlertKind, run: Option<&Sortie>) -> Decision {
    use AlertKind::*;
    let p = run.map_or_else(Params::v1, |s| s.rt.engine.params);
    let layer = |i: usize| run.and_then(|s| s.rt.thermal.as_ref()?.layers.get(i));
    let water = run.and_then(|s| s.rt.hydration.as_ref());
    let units = water.map_or(0, |h| h.units_to_fill() as u32);
    let hold = duration_text(p.sortie.couches_maintien_s);
    match kind {
        ColdNoLayer => decision(
            "Température", "Froid persistant",
            format!("Tu as froid depuis au moins {hold} et tu n’as plus de couche à enfiler."),
            run.and_then(|s| s.rt.mods_now().souffle_refill_scale).map_or_else(
                || "Le froid peut ralentir la récupération du souffle".into(),
                |scale| {
                    let loss = 100. * (1. - scale);
                    if loss < 1. {
                        "Le souffle se recharge légèrement moins vite (moins de 1 %)".into()
                    } else {
                        format!("Le souffle se recharge {loss:.0} % moins vite")
                    }
                },
            ),
            "La récupération du souffle s’améliore dès que tu n’as plus froid. La fatigue accumulée se dissipe progressivement.",
        ),
        AskLayer { index, worn } => {
            let name = layer(index).map_or("Cette couche", |l| l.nom.as_str());
            let (title, state, effect) = if worn {
                ("Ajouter une couche ?", "froid", "Une couche de plus limite les pertes de chaleur et aide ton souffle à récupérer.")
            } else {
                ("Retirer une couche ?", "chaud", "Avec moins d’isolation, tu peux retrouver ton confort thermique et limiter les pertes d’eau dues à la chaleur.")
            };
            decision("Confort thermique", title, format!("{name} · Tu as {state} depuis au moins {hold}."),
                stop(p.vetements.changement_s), effect)
        }
        AskShell { index } => decision(
            "Météo", "Enfiler une couche imperméable ?",
            format!("Les précipitations commencent. Dans ton sac, tu as une couche imperméable ({}).", layer(index).map_or("veste", |l| l.nom.as_str())),
            stop(p.vetements.changement_s),
            "La veste protège les autres couches de la pluie. Elle peut aussi te donner plus chaud.",
        ),
        AskEat { item } => {
            let food = run.and_then(|s| s.rt.fuel.stock.get(item));
            decision("Alimentation", "Prendre une portion ?",
                food.map_or_else(|| "Une prise est prévue maintenant.".into(), |f| format!("Une portion de {} est prévue maintenant.", f.nom)),
                food.map_or_else(|| "Une portion en moins dans le sac".into(), |f| format!("{} g de glucides à digérer", comma(f.glucides_g, 1))),
                "La digestion prend du temps. Une fois utilisés, ces glucides ralentissent la baisse de ta réserve sans la faire remonter.")
        }
        AskDrink => {
            let amount = run.zip(water).map(|(s, h)| {
                let sip = p.hydratation.gorgee_ml;
                let lost = s.loss_since_drink_l() * 1000.;
                (((lost + 1e-8) / sip).floor() * sip).min(h.water_left_l() * 1000.)
            });
            decision("Hydratation", "Boire maintenant ?",
                "La quantité proposée dépend de tes pertes d’eau depuis la dernière prise.",
                amount.map_or_else(|| "Une partie de l’eau des flasques sera utilisée".into(), |ml| format!("{ml:.0} ml prélevés dans tes flasques")),
                "Le déficit hydrique baisse progressivement, à mesure que le coureur absorbe l’eau.")
        }
        AskRefill { .. } | NonPotable { .. } => {
            let unknown = matches!(kind, NonPotable { .. });
            let cause = if unknown { "La potabilité de cette source n’est pas renseignée." } else { "Tu passes près d’un point d’eau." };
            let seconds = p.hydratation.remplissage_s_par_contenant;
            let impact = if units > 0 { stop(seconds * f64::from(units)) } else { format!("{} d’arrêt par contenant à remplir", duration_text(seconds)) };
            let explanation = water.filter(|_| units > 0).map_or_else(
                || "Le remplissage prend du temps et ne fait pas boire le coureur.".into(),
                |h| format!("Tu repars avec {} L d’eau. Chaque contenant à compléter prend {}.", comma(h.capacity_l(), 2), duration_text(seconds)));
            decision("Point d’eau", "Remplir les flasques ?", cause, impact, explanation)
        }
        FlasksEmpty => decision(
            "Hydratation", "Flasques vides", "Tu as utilisé toute l’eau de ton sac.",
            "Impossible de boire avant le prochain remplissage",
            "Si tes pertes d’eau continuent, ton déficit hydrique peut finir par limiter l’intensité de tes efforts.",
        ),
        Dehydrated => {
            let threshold = p.hydratation.seuil_deshydratation * 100.;
            let cut = p.hydratation.plafond_par_point_vo2r * 100.;
            decision("Hydratation", "Déficit hydrique",
                format!("Tes pertes d’eau non compensées dépassent {threshold:.0} % de ta masse de départ."),
                "Ton intensité maximale diminue",
                format!("Pour chaque point de déficit au-delà de {threshold:.0} %, le plafond baisse de {cut:.0} points. Une cible inférieure à ce plafond reste possible."))
        }
        LowReserves => {
            let threshold = 100. * p.glycogen.low_reserve_from;
            let floor = 100. * p.glycogen.low_reserve_cap_vo2r;
            decision("Énergie", "Réserves basses",
                format!("Il te reste au plus {threshold:.0} % de ton stock initial de glycogène."),
                "Les efforts intenses deviennent plus difficiles",
                format!("Sous {threshold:.0} % de réserves, l’intensité maximale baisse progressivement. Elle atteint {floor:.0} % quand les réserves sont épuisées."))
        }
        SacEmpty => decision(
            "Alimentation", "Plus de vivres dans le sac", "Tu n’as plus de portion disponible.",
            "Plus d’apport possible avant un ravitaillement",
            "Après la digestion des dernières portions, le coureur puise davantage dans ses réserves à effort égal.",
        ),
        NoPlan => decision(
            "Alimentation", "Aucun apport prévu",
            format!("Tu n’as pas pris de glucides depuis {}.", duration_text(p.alimentation.rappel_s)),
            "Aucune portion ne sera prise automatiquement",
            "Sans plan d’alimentation, le coureur puise dans ses réserves. Reprends la main pour utiliser les portions disponibles.",
        ),
        SouffleTwice => decision(
            "Effort", "Souffle épuisé deux fois",
            format!("Tu as vidé ta réserve de souffle deux fois en {} ou moins.", duration_text(p.sortie.souffle_fenetre_s)),
            "Ta puissance diminue quand ta réserve baisse",
            format!("Ralentis pour récupérer. La relance sera disponible dès que ton souffle aura atteint {:.0} %.", 100. * p.souffle.release_at),
        ),
        GearMissing { missing, in_sac, .. } => {
            let gear = run.and_then(|s| s.rt.gear.as_ref());
            let cause = run.and_then(|s| s.gear_block).map_or_else(|| alert_question(kind).into(), |b| b.detail(gear));
            if in_sac {
                let cost = gear.map_or_else(|| "Le chrono avance pendant l’arrêt".into(), |g| {
                    stop(gestures_for(missing, g.equip).iter().map(|g| g.duration_s()).sum())
                });
                decision("Terrain", "Équiper le matériel ?", cause, cost,
                    "Équipe-toi pour continuer sur le tracé ou termine la sortie ici.")
            } else {
                decision("Terrain", "Passage bloqué", cause, "La progression automatique s’arrête ici",
                    "Le matériel requis manque dans ton sac. Termine la sortie pour revoir ton équipement depuis l’accueil.")
            }
        }
        GroundFreezes { in_sac: true } => decision(
            "Météo", "Le sol gèle", "Tes crampons sont dans le sac.",
            stop(Gesture::Chausser.duration_s()),
            "Les chausser permet de franchir les passages gelés où ils sont requis.",
        ),
        GroundFreezes { in_sac: false } => decision(
            "Météo", "Le sol gèle", "Tu n’as pas de crampons dans le sac.",
            "Certains passages peuvent devenir impraticables",
            "La progression automatique s’arrêtera si la suite du parcours exige des crampons.",
        ),
        Storm { in_min } => decision(
            "Météo", "Orage annoncé", format!("Un orage est prévu dans {in_min} min sur ta zone."),
            "La pluie peut ralentir la progression",
            "Dans la simulation, la roche mouillée demande plus d’effort. La foudre n’est pas simulée.",
        ),
        Sunset => decision(
            "Luminosité", "Fin de journée",
            format!("Il reste au plus {} avant le coucher du soleil dans la simulation.", duration_text(p.sortie.lumiere_figee_avant_coucher_s)),
            "La luminosité de la vue 3D reste fixe", "Le chrono continue. Avec les imprévus activés, la frontale suit le cycle du soleil.",
        ),
        SlopeOutOfModel { deg } => decision(
            "Parcours", "Pente hors modèle", format!("La pente atteint {deg}° sur cette portion."),
            "L’estimation d’allure est moins fiable",
            format!("Le modèle de déplacement n’est pas calibré pour les pentes au-delà de {:.0}°.", p.sortie.pente_hors_modele_deg),
        ),
        OffDem => decision(
            "Parcours", "Fin du tracé exploitable", "Le relief ou le tracé est incomplet sur la portion suivante.",
            "Le suivi de l’itinéraire s’arrête ici", "La simulation ne peut plus calculer la pente et l’allure sur la suite du parcours.",
        ),
        TrackHidden => decision(
            "Parcours", "Trace masquée", "La trace suivie n’est plus visible.",
            "Le guidage est interrompu", "Le coureur ne peut plus suivre automatiquement cette trace tant qu’elle reste masquée.",
        ),
        RefugeClosed { at } => decision(
            "Refuge", "Refuge fermé", run.map_or_else(|| "Le refuge est fermé à cette heure.".into(), |s| s.refuge_name(at)),
            "Les achats prévus ne seront pas ajoutés au sac", "Tu poursuis la course avec les vivres que tu transportes déjà.",
        ),
        AskRefuge { at } | RefugeUnverified { at } => {
            let unknown = matches!(kind, RefugeUnverified { .. });
            let title = if unknown { "Ouverture non vérifiée" } else { "Se ravitailler au refuge ?" };
            let cause = run.map_or_else(|| "Tu passes près d’un refuge.".into(), |s| s.refuge_name(at));
            let supply = run.and_then(|s| {
                let passage = s.route.as_ref()?.refuges.get(at)?;
                let site = s.refuges.sites.iter().find(|site| site.id == passage.id)?;
                Some(!s.refuges.planned_for(site).is_empty())
            });
            let impact = match supply {
                Some(true) => stop(supply_s(p, units)),
                Some(false) if units > 0 => stop(water_s(p, units)),
                _ => "Le chrono avance pendant l’arrêt".into(),
            };
            let explanation = if unknown { "Si tu acceptes, la simulation considère le refuge comme ouvert pour cet arrêt." }
                else if supply == Some(true) { "Le temps d’arrêt inclut le ravitaillement. Les achats prévus rejoignent ton sac à la fin de l’arrêt." }
                else { "Le temps d’arrêt inclut l’accès au point d’eau et le remplissage de tes contenants." };
            decision("Refuge", title, cause, impact, explanation)
        }
    }
}
