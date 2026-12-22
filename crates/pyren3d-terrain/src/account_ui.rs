//! Markup and wording of the account UI (US-13): the account row and the
//! sync offer, sign-out confirmation and service banner.

/// What the account row shows.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum AccountLine {
    /// Session being restored.
    Checking,
    SignedOut,
    SignedIn {
        email: String,
        /// `Synchronisé il y a 2 min`, `Synchronisation…`, `Hors connexion`…
        status: String,
        menu_open: bool,
    },
}

/// What sits above the rows of the panel, and the counts the foot needs.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AccountPanel {
    /// Account row, sync offer, failure line.
    pub top_html: String,
    pub signed_in: bool,
    /// Imports without an account, tracks only.
    pub local_total: usize,
}

impl AccountPanel {
    /// No account UI: tests and the markup of the panel alone.
    pub fn none() -> Self {
        Self {
            top_html: String::new(),
            signed_in: true,
            local_total: 0,
        }
    }
}

/// `Se connecter pour synchroniser`, in the foot of the panel.
pub fn foot_markup(panel: &AccountPanel) -> String {
    if panel.signed_in || panel.local_total == 0 {
        return String::new();
    }
    let n = panel.local_total;
    let noun = if n == 1 {
        "import local"
    } else {
        "imports locaux"
    };
    format!(
        r#"<p class="tp-foot ac-foot">{n} {noun} · non synchronisés <button type="button" class="tp-link" data-action="acct-signin">Se connecter pour synchroniser</button></p>"#
    )
}

/// `AM` for `antoine.moreaux@…`, `A` for `antoine@…`.
pub fn initials(email: &str) -> String {
    let local = email.split('@').next().unwrap_or("");
    let mut letters: Vec<char> = local
        .split(['.', '_', '-', '+'])
        .filter_map(|part| part.chars().find(|c| c.is_alphanumeric()))
        .take(2)
        .flat_map(char::to_uppercase)
        .collect();
    if letters.is_empty() {
        letters.push('?');
    }
    letters.into_iter().collect()
}

/// `à l'instant`, `il y a 3 min`, `il y a 2 h`, `il y a 4 j`.
pub fn ago(elapsed_s: f64) -> String {
    let s = elapsed_s.max(0.0);
    if s < 45.0 {
        "à l’instant".to_string()
    } else if s < 3_600.0 {
        format!("il y a {}\u{a0}min", (s / 60.0).round().max(1.0) as u64)
    } else if s < 86_400.0 {
        format!("il y a {}\u{a0}h", (s / 3_600.0).round() as u64)
    } else {
        format!("il y a {}\u{a0}j", (s / 86_400.0).floor() as u64)
    }
}

pub fn account_row_markup(line: &AccountLine) -> String {
    match line {
        AccountLine::Checking => {
            r#"<div class="ac-row"><span class="ac-avatar is-off" aria-hidden="true">…</span><span class="ac-text"><span class="ac-title">Compte</span><span class="ac-sub">Vérification…</span></span></div>"#
                .to_string()
        }
        AccountLine::SignedOut => {
            r#"<div class="ac-row"><span class="ac-avatar is-off" aria-hidden="true"><svg viewBox="0 0 20 20"><circle cx="10" cy="7" r="3.2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M3.5 17c.8-3.2 3.3-4.8 6.5-4.8s5.7 1.6 6.5 4.8" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg></span><span class="ac-text"><span class="ac-title">Non connecté</span><span class="ac-sub">Imports gardés dans ce navigateur</span></span><button type="button" class="ac-btn is-ghost" data-action="acct-profil" title="Profil coureur, gardé dans ce navigateur">Mon profil</button><button type="button" class="ac-btn" data-action="acct-signin">Se connecter</button></div>"#
                .to_string()
        }
        AccountLine::SignedIn {
            email,
            status,
            menu_open,
        } => {
            let email = if email.is_empty() { "Mon compte" } else { email };
            let menu = if *menu_open {
                r#"<div class="tp-menu ac-menu" role="menu"><button type="button" role="menuitem" data-action="acct-profil">Mon profil</button><button type="button" role="menuitem" class="is-danger" data-action="acct-signout">Se déconnecter</button></div>"#
            } else {
                ""
            };
            format!(
                r#"<div class="ac-row is-in"><span class="ac-avatar" aria-hidden="true">{ini}</span><span class="ac-text"><span class="ac-title" title="{mail}">{mail}</span><span class="ac-sub" aria-live="polite">{status}</span></span><button type="button" class="tp-more" data-action="acct-menu" aria-haspopup="menu" aria-expanded="{open}" aria-label="Menu du compte">⋯</button>{menu}</div>"#,
                ini = esc(&initials(email)),
                mail = esc(email),
                status = esc(status),
                open = menu_open,
            )
        }
    }
}

pub fn import_counts(tracks: usize) -> String {
    if tracks == 1 {
        "1 trace".into()
    } else {
        format!("{tracks} traces")
    }
}
/// « N imports locaux sur cet ordinateur », with « Plus tard » and
/// « Synchroniser (N) ». While it runs: a progress line.
pub fn sync_offer_markup(tracks: usize, progress: Option<(usize, usize)>) -> String {
    let n = tracks;
    if n == 0 {
        return String::new();
    }
    if let Some((done, total)) = progress {
        return format!(
            r#"<div class="ac-offer" role="status"><p class="ac-offer-title">Synchronisation… {done} / {total}</p><p class="ac-offer-text">Les badges « Local » disparaissent au fur et à mesure.</p></div>"#
        );
    }
    let title = if n == 1 {
        "1 import local sur cet ordinateur".to_string()
    } else {
        format!("{n} imports locaux sur cet ordinateur")
    };
    let verb = if n == 1 { "importée" } else { "importées" };
    format!(
        r#"<div class="ac-offer" role="region" aria-label="Synchronisation"><p class="ac-offer-title">{title}</p><p class="ac-offer-text">{} {verb} localement. Les ajouter à votre espace en ligne ?</p><div class="ac-offer-actions"><button type="button" class="tp-ghost" data-action="acct-later">Plus tard</button><button type="button" class="ac-primary" data-action="acct-sync">Synchroniser ({n})</button></div></div>"#,
        esc(&import_counts(tracks)),
    )
}

/// Items whose upload failed.
pub fn sync_error_markup(failed: usize) -> String {
    if failed == 0 {
        return String::new();
    }
    let text = if failed == 1 {
        "1 élément n’a pas pu être envoyé.".to_string()
    } else {
        format!("{failed} éléments n’ont pas pu être envoyés.")
    };
    format!(
        r#"<div class="ac-offer is-error" role="alert"><p class="ac-offer-text">{text} <button type="button" class="tp-link" data-action="acct-retry-all">Réessayer</button></p></div>"#
    )
}

/// Banner shown while the online space does not answer.
pub fn service_banner_markup() -> String {
    r#"<p class="sb-text">L’espace en ligne ne répond pas. Le relief et les sommets restent disponibles, ainsi que la copie locale de vos traces.</p><button type="button" class="sb-retry" data-action="acct-retry-service">Réessayer</button>"#
        .to_string()
}

/// Retry button on a row whose upload failed.
pub fn retry_button() -> &'static str {
    r#"<button type="button" class="tp-retry" data-action="sync-retry" title="Réessayer l’envoi">Réessayer</button>"#
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum DialogView {
    ConfirmSignOut { local_imports: usize },
}

const ICON_OUT: &str = r#"<svg class="ad-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M10 4H6.5A1.5 1.5 0 0 0 5 5.5v13A1.5 1.5 0 0 0 6.5 20H10M15 8l4 4-4 4M19 12H9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>"#;
fn card(title: &str, icon: &str, body: &str) -> String {
    format!(
        r#"<div class="ad-card" tabindex="-1" role="dialog" aria-modal="true" aria-labelledby="ad-title"><button type="button" class="ad-x" data-action="auth-close" aria-label="Fermer">×</button>{icon}<h2 id="ad-title" class="ad-title">{title}</h2>{body}</div>"#
    )
}

/// Inner markup of `#auth-dialog` (the dimmed backdrop is the element).
pub fn dialog_markup(view: &DialogView) -> String {
    match view {
        DialogView::ConfirmSignOut { local_imports } => {
            let tail = match local_imports {
                0 => String::new(),
                1 => " Votre import local jamais synchronisé reste sur cet ordinateur.".to_string(),
                n => format!(
                    " Vos {n} imports locaux jamais synchronisés restent sur cet ordinateur."
                ),
            };
            let body = format!(
                r#"<p class="ad-text">Vous devrez vous reconnecter pour retrouver vos données synchronisées.{tail}</p><div class="ad-actions is-row"><button type="button" class="ad-secondary" data-action="auth-signout-cancel">Annuler</button><button type="button" class="ad-danger" data-action="auth-signout-confirm">Se déconnecter</button></div>"#
            );
            card("Se déconnecter ?", ICON_OUT, &body)
        }
    }
}

fn esc(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::track_store::SyncStatus;

    #[test]
    fn initials_from_the_address() {
        assert_eq!(initials("antoine.moreaux@exemple.fr"), "AM");
        assert_eq!(initials("antoine@exemple.fr"), "A");
        assert_eq!(initials("@x"), "?");
    }

    #[test]
    fn last_sync_wording() {
        assert_eq!(ago(10.0), "à l’instant");
        assert_eq!(ago(60.0), "il y a 1\u{a0}min");
        assert_eq!(ago(7_200.0), "il y a 2\u{a0}h");
        assert_eq!(ago(3.0 * 86_400.0), "il y a 3\u{a0}j");
    }

    #[test]
    fn sports_account_has_a_label_without_an_email() {
        let html = account_row_markup(&AccountLine::SignedIn {
            email: String::new(),
            status: String::new(),
            menu_open: false,
        });
        assert!(html.contains(">Mon compte<"));
    }

    #[test]
    fn confirm_wording_follows_the_local_imports() {
        let none = dialog_markup(&DialogView::ConfirmSignOut { local_imports: 0 });
        assert!(!none.contains("restent sur cet ordinateur"));
        let two = dialog_markup(&DialogView::ConfirmSignOut { local_imports: 2 });
        assert!(
            two.contains("Vos 2 imports locaux jamais synchronisés restent sur cet ordinateur.")
        );
        assert!(two.contains("Annuler") && two.contains("Se déconnecter"));
    }

    #[test]
    fn account_row_and_sync_offer() {
        let out = account_row_markup(&AccountLine::SignedOut);
        assert!(out.contains("Se connecter") && out.contains("acct-signin"));
        // US-25: « Mon profil » for visitors (local profile) and accounts.
        assert!(out.contains(">Mon profil<") && out.contains("acct-profil"));
        let line = AccountLine::SignedIn {
            email: "antoine.moreaux@exemple.fr".into(),
            status: "Synchronisé il y a 1\u{a0}min".into(),
            menu_open: true,
        };
        let html = account_row_markup(&line);
        assert!(html.contains(">AM<") && html.contains("Synchronisé il y a 1"));
        assert!(html.contains("acct-signout"));
        assert!(html.contains(r#"data-action="acct-profil">Mon profil<"#));
        let offer = sync_offer_markup(3, None);
        assert!(offer.contains("3 imports locaux sur cet ordinateur"));
        assert!(offer.contains("3 traces importées localement"));
        assert!(offer.contains("Plus tard") && offer.contains("Synchroniser (3)"));
        assert!(sync_offer_markup(0, None).is_empty());
        assert!(sync_offer_markup(3, Some((1, 3))).contains("1 / 3"));
        assert!(service_banner_markup().contains("L’espace en ligne ne répond pas."));
    }

    #[test]
    fn badges_follow_the_sync_status() {
        // A synced element has no badge or pill; the others do.
        assert!(SyncStatus::Synced.badge_markup().is_empty());
        assert!(SyncStatus::Synced.pill_markup().is_empty());
        assert!(SyncStatus::Local.badge_markup().contains("is-local"));
        assert!(SyncStatus::SyncError
            .badge_markup()
            .contains("Échec de synchro"));
        assert!(SyncStatus::PendingSync.pill_markup().contains("is-pending"));
        assert!(sync_error_markup(2).contains("2 éléments n’ont pas pu être envoyés."));
        assert!(retry_button().contains("sync-retry"));
    }

    #[test]
    fn foot_link_only_when_signed_out_with_local_imports() {
        let mut panel = AccountPanel {
            top_html: String::new(),
            signed_in: false,
            local_total: 3,
        };
        let foot = foot_markup(&panel);
        assert!(foot.contains("3 imports locaux · non synchronisés"));
        assert!(foot.contains("Se connecter pour synchroniser"));
        panel.signed_in = true;
        assert!(foot_markup(&panel).is_empty());
        panel.signed_in = false;
        panel.local_total = 0;
        assert!(foot_markup(&panel).is_empty());
    }
}
