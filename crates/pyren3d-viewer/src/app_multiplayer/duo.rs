//! Pair two visible runners without sharing their health or route data.
use super::{page, App, MpState, PlayMode, State, PALETTE};
use pyren3d_terrain::multiplayer::{
    duo::{bearing, proposal, Duo, Kind, Signal, Stage, PING_MS},
    ui::{distance_text, esc},
};

fn tell(text: &str, now: f64) {
    crate::trail_mode::show_pill(text, 3.5, true, now / 1000.);
}

impl MpState {
    fn signal(&self, pair: &Duo, kind: Kind) {
        if let Some(me) = self.me_id().filter(|_| self.broadcasting()) {
            page::send_duo(&pair.signal(&me, kind));
        }
    }

    pub(super) fn available(&self) -> bool {
        self.broadcasting() && self.roster.offline_since.is_none()
    }

    pub(super) fn end_duo(&mut self, now: f64, notify: bool, message: &str) {
        if let Some(pair) = self.duo.take() {
            if self.selected.as_ref() == Some(&pair.peer) {
                self.selected = None;
            }
            if notify {
                self.signal(&pair, Kind::End);
            }
            self.next_invite = now + 2500.;
            if !message.is_empty() {
                tell(message, now);
            }
        }
    }
}

impl App {
    pub(in crate::app) fn duo_protected(&self) -> bool {
        self.sortie_running()
            || self.sortie_guard_open()
            || self
                .trail_run()
                .is_some_and(|r| r.started() || r.route.is_some())
    }

    pub(super) fn request_duo(&mut self, peer: String, now: f64) {
        if !self.mp.available() || self.mp.duo.is_some() || !page::can_meet() {
            return;
        }
        if now < self.mp.next_invite {
            tell("Patientez quelques secondes avant de réinviter.", now);
            return;
        }
        let Some(other) = self.mp.roster.get(&peer) else {
            return;
        };
        let Some(kind) = proposal(
            self.mp_local_sample().mode,
            self.duo_protected(),
            other.state(now, false),
        ) else {
            return;
        };
        let Some(key) = page::duo_key() else { return };
        let pair = Duo::new(peer, key, kind == Kind::Invite, false, now);
        self.mp.signal(&pair, kind);
        self.mp.duo = Some(pair);
        self.mp_open(false);
    }

    pub(super) fn receive_duo(&mut self, json: &str, now: f64) {
        let Some(me) = self.mp.me_id().filter(|_| self.mp.available()) else {
            return;
        };
        let Some(s) = Signal::parse(json, &me) else {
            return;
        };
        let Some(other) = self.mp.roster.get(&s.from) else {
            return;
        };
        if matches!(s.kind, Kind::Ask | Kind::Invite) {
            if now < self.mp.next_invite || page::page_hidden() {
                return;
            }
            if self.mp.duo.as_ref().is_some_and(|d| d.matches(&s)) {
                return;
            }
            let state = other.state(now, false);
            let host = s.kind == Kind::Ask;
            let pair = Duo::new(s.from, s.key, host, true, now);
            if self.mp.duo.is_some()
                || !page::can_meet()
                || proposal(self.mp_local_sample().mode, self.duo_protected(), state).is_none()
                || (!host
                    && (self.duo_protected()
                        || !matches!(state, State::Live(PlayMode::TrailFree, _))))
            {
                self.mp.signal(&pair, Kind::Busy);
                self.mp.next_invite = now + 2500.;
                return;
            }
            self.mp.duo = Some(pair);
            return;
        }
        let Some(pair) = self.mp.duo.as_mut().filter(|d| d.matches(&s)) else {
            return;
        };
        if s.kind == Kind::End || (s.kind == Kind::Busy && pair.stage == Stage::Sent) {
            let msg = match (s.kind, pair.stage) {
                (Kind::Busy, _) => "Partenaire indisponible pour le moment.",
                (_, Stage::Running) => "Votre partenaire a quitté le duo.",
                (_, Stage::Sent) => "Invitation déclinée.",
                _ => "Invitation annulée.",
            };
            self.mp.end_duo(now, false, msg);
        } else {
            pair.receive(&s, now);
        }
    }

    pub(super) fn accept_duo(&mut self, now: f64) {
        let Some(pair) = self
            .mp
            .duo
            .as_ref()
            .filter(|d| d.stage == Stage::Received && d.deadline > now)
        else {
            return;
        };
        if !page::can_meet() || !self.mp.available() {
            return;
        }
        let other = self.mp.roster.get(&pair.peer).map(|p| p.state(now, false));
        let local = self.mp_local_sample();
        if other
            .and_then(|s| proposal(local.mode, self.duo_protected(), s))
            .is_none()
            || (!pair.host && self.duo_protected())
        {
            self.mp.end_duo(
                now,
                true,
                "Impossible de rejoindre ce duo pendant cette sortie.",
            );
            return;
        }
        if pair.host && local.mode != PlayMode::TrailFree {
            let point = self.centre_target().unwrap_or([local.x, 0., local.y]);
            if !self.duo_start(point[0], point[2], local.heading_deg, false) {
                self.mp
                    .end_duo(now, true, "Choisissez un point de départ praticable.");
                return;
            }
        }
        if let Some(pair) = self.mp.duo.as_mut() {
            pair.accept(now);
        }
        self.mp.signal(self.mp.duo.as_ref().unwrap(), Kind::Accept);
        self.mp.emitter.force();
        self.mp_open(false);
    }

    pub(super) fn duo_frame(&mut self, now: f64) {
        self.duo_update(now);
        let Some(pair) = &self.mp.duo else {
            page::paint_duo("", "");
            return;
        };
        let Some(peer) = self.mp.roster.get(&pair.peer) else {
            return;
        };
        let name = esc(peer.label());
        let dot = format!(
            r#"<i class="mp-dot" style="background:{}"></i>"#,
            PALETTE[peer.colour]
        );
        let seconds = ((pair.deadline - now) / 1000.).ceil() as u32;
        let (detail, action) = match pair.stage {
            Stage::Received => {
                let text = if !pair.host {
                    "Vous invite à rejoindre son trail"
                } else if self.mp_local_sample().mode == PlayMode::TrailFree {
                    if self.trail.free.swimming {
                        "Souhaite nager avec vous"
                    } else {
                        "Souhaite vous rejoindre sur le sentier"
                    }
                } else {
                    "Souhaite partir avec vous depuis cette vue"
                };
                (format!("{text} · {seconds} s"), "Décliner")
            }
            Stage::Sent => (format!("Invitation envoyée · {seconds} s"), "Annuler"),
            Stage::Meeting => ("Rendez-vous en cours…".into(), "Annuler"),
            Stage::Running => {
                let label = if peer.paused_since.is_some() {
                    "En pause".into()
                } else if let Some(s) = peer.shown() {
                    let [x, _, y] = self.trail_feet();
                    let (dx, dy) = (s.x - x, s.y - y);
                    let d = dx.hypot(dy);
                    let angle = bearing(dx, dy, self.camera.heading_deg.into());
                    let gap = if d < 3. {
                        "Côte à côte".into()
                    } else {
                        distance_text(d)
                    };
                    let pace = if !s.frozen && s.speed > 0.6 && s.speed < 15. {
                        let (metres, unit) = if self.mp_swimming(s.mode, s.x, s.y) {
                            (100., "100 m")
                        } else {
                            (1000., "km")
                        };
                        let secs = (metres / s.speed).round() as u32;
                        format!(" · {}′{:02}″/{unit}", secs / 60, secs % 60)
                    } else {
                        String::new()
                    };
                    let arrow = if d < 3. {
                        String::new()
                    } else {
                        format!(
                            r#"<span class="mp-dir" style="transform:rotate({angle}deg)" aria-hidden="true">↑</span>"#
                        )
                    };
                    format!("{arrow}{gap}{pace}")
                } else {
                    "Position en attente".into()
                };
                (label, "Quitter le duo")
            }
        };
        let accept = if pair.stage == Stage::Received {
            r#"<button type="button" class="mp-primary" data-duo="accept">Accepter</button>"#
        } else {
            ""
        };
        page::paint_duo(
            &format!(
                r#"{dot}<span class="mp-text"><strong class="mp-name">{name}</strong><span class="mp-state"></span></span>{accept}<button type="button" data-duo="leave">{action}</button>"#
            ),
            &detail,
        );
    }

    fn duo_update(&mut self, now: f64) {
        let Some(pair) = self.mp.duo.as_ref() else {
            return;
        };
        if now >= pair.deadline {
            let msg = if pair.stage == Stage::Running {
                "Connexion au duo perdue."
            } else {
                "Invitation expirée."
            };
            self.mp.end_duo(now, true, msg);
            return;
        }
        let Some(peer) = self.mp.roster.get(&pair.peer) else {
            self.mp.end_duo(now, false, "Partenaire déconnecté.");
            return;
        };
        let local = self.mp_local_sample().mode;
        let state = peer.state(now, false);
        if !self.mp.available()
            || matches!(
                state,
                State::Leaving
                    | State::SignalLost
                    | State::Suspended
                    | State::Unavailable
                    | State::Live(PlayMode::TrailReplay | PlayMode::TrailAutoplay, _)
            )
            || matches!(local, PlayMode::TrailReplay | PlayMode::TrailAutoplay)
        {
            self.mp
                .end_duo(now, true, "Duo indisponible. Votre sortie continue.");
            return;
        }
        match pair.stage {
            Stage::Meeting => {
                if page::page_hidden() {
                    return;
                }
                if !page::can_meet()
                    || (!pair.host && self.duo_protected())
                    || (pair.host && local != PlayMode::TrailFree)
                {
                    self.mp
                        .end_duo(now, true, "Duo annulé. Votre position est conservée.");
                    return;
                }
                let Some(pos) = peer
                    .interp
                    .last()
                    .copied()
                    .filter(|p| p.mode == PlayMode::TrailFree && peer.paused_since.is_none())
                else {
                    return;
                };
                let id = pair.peer.clone();
                if !pair.host && !self.duo_start(pos.x, pos.y, pos.heading_deg, true) {
                    self.mp
                        .end_duo(now, true, "Terrain impraticable à proximité du partenaire.");
                    return;
                }
                self.mp.selected = Some(id);
                self.mp_open(false);
                self.mp.emitter.force();
                let pair = self.mp.duo.as_mut().unwrap();
                pair.sync(now);
                pair.next_ping = now + PING_MS;
                self.mp.signal(self.mp.duo.as_ref().unwrap(), Kind::Here);
            }
            Stage::Running => {
                if local != PlayMode::TrailFree
                    || peer
                        .interp
                        .last()
                        .is_some_and(|p| p.mode != PlayMode::TrailFree)
                {
                    self.mp.end_duo(now, true, "Duo terminé.");
                } else if now >= pair.next_ping {
                    self.mp.signal(pair, Kind::Here);
                    self.mp.duo.as_mut().unwrap().next_ping = now + PING_MS;
                }
            }
            _ => {}
        }
    }
}
