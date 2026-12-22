//! Public rendering data only. Remote samples are never authoritative
//! for inventory, belay constraints, shared summits or records.
use super::*;
use crate::{outfit::Outfit, project::project_css};
use glam::{Mat4, Vec3};
use std::fmt::Write;

/// Freeze movement before restoring a GPS route. The JS party module takes
/// over the countdown and queries the server once the seat is available.
/// The marker is local to this owner and avatar and grants no group rights.
pub(super) fn restore_party(avatar: &str) -> aventure::Party {
    let owner = crate::store::account_key("pyren3d.aventure.party");
    let until = storage()
        .ok()
        .and_then(|store| store.get_item(&format!("{owner}.{avatar}")).ok().flatten())
        .and_then(|value| value.parse::<f64>().ok());
    let mut party = aventure::Party::default();
    if until.is_some_and(|end| end.is_finite() && end > js_sys::Date::now()) {
        party.update(&json!({"paused": true}));
    }
    party
}

#[derive(Default)]
pub(in crate::app) struct People {
    peers: Vec<Peer>,
    line: Vec<String>,
    leader: String,
}
impl People {
    pub(in crate::app) fn map_pins(&self) -> impl Iterator<Item = (String, [f64; 2])> + '_ {
        self.peers
            .iter()
            .map(|peer| (format!("av-peer-{}", peer.id), peer.to))
    }

    pub(super) fn partners(&self) -> Vec<[f64; 2]> {
        self.peers
            .iter()
            .filter(|peer| peer.partner)
            .map(|peer| peer.to)
            .collect()
    }
}
struct Peer {
    id: String,
    from: [f64; 2],
    to: [f64; 2],
    start: f64,
    duration: f64,
    heading: f64,
    look: Outfit,
    partner: bool,
}
impl Peer {
    fn sample(&self, now: f64) -> ([f64; 2], f64) {
        let t = ((now - self.start) / self.duration).clamp(0., 1.);
        let xy = std::array::from_fn(|i| self.from[i] + (self.to[i] - self.from[i]) * t);
        let speed = if t < 1. {
            distance(self.from, self.to) / self.duration
        } else {
            0.
        };
        (xy, speed)
    }
}

pub(in crate::app) struct Body {
    pub id: String,
    pub point: [f64; 2],
    pub heading: f64,
    pub speed: f64,
    pub look: Option<Outfit>,
    pub partner: bool,
    pub alpha: f64,
}

impl Adventure {
    pub(in crate::app) fn bodies(&self, now: f64) -> Vec<Body> {
        let mut list = self
            .people
            .peers
            .iter()
            .map(|peer| {
                let (point, speed) = peer.sample(now);
                Body {
                    id: format!("adventure-{}", peer.id),
                    point,
                    speed,
                    heading: peer.heading,
                    look: Some(peer.look),
                    partner: peer.partner,
                    alpha: 1.,
                }
            })
            .collect::<Vec<_>>();
        if let Some([x, y, heading, speed]) = self.book.records.ghost() {
            list.push(Body {
                id: "ghost".into(),
                point: [x, y],
                heading,
                speed,
                look: None,
                partner: false,
                alpha: 0.38,
            });
        }
        list
    }
}

impl App {
    fn meet_player(
        &mut self,
        id: String,
        goal: [f64; 2],
        initial: bool,
    ) -> Result<(), &'static str> {
        let here = [self.trail.free.x, self.trail.free.y];
        // At the same spot the GPS has no segment to walk. Stay ready for
        // the next sample instead of treating it as an unreachable player.
        let line = if distance(here, goal) < 1e-6 {
            vec![here, goal]
        } else {
            self.rendezvous_path(goal)?
        };
        if initial {
            self.interrupt_walk();
            self.trail.snapper.release();
        }
        if distance(here, goal) < crate::adventure_follow::NEAR {
            self.begin_following(id, line);
        } else if initial {
            self.nav_start(line, "Point de rencontre".into());
            self.trail.adventure.as_mut().unwrap().rendezvous = Some(id);
        } else {
            self.replace_walk_line(line);
        }
        Ok(())
    }

    // Only a new position from the selected player warrants a graph search.
    fn update_rendezvous(&mut self) {
        let Some(a) = &self.trail.adventure else {
            return;
        };
        let Some(id) = &a.rendezvous else { return };
        let Some(target) = self.trail.free.target else {
            self.stop_walk();
            return;
        };
        let goal = a
            .people
            .peers
            .iter()
            .find(|peer| &peer.id == id)
            .map(|peer| peer.to);
        if goal == Some(target) {
            return;
        }
        let id = id.clone();
        let result = goal
            .ok_or("Ce joueur n’est plus visible.")
            .and_then(|goal| self.meet_player(id, goal, false));
        if let Err(reason) = result {
            self.stop_walk();
            ui::show_pill(reason, 4., true, now_s());
        }
    }

    fn begin_following(&mut self, id: String, line: Vec<[f64; 2]>) {
        self.stop_walk();
        self.trail.snapper.release();
        self.trail.adventure.as_mut().unwrap().follow =
            Some(crate::adventure_follow::Follow::from_route(id, line));
    }

    // The local walker can catch up even without a new position packet.
    pub(in crate::app) fn handoff_rendezvous(&mut self) {
        let Some(id) = self
            .trail
            .adventure
            .as_ref()
            .and_then(|a| a.rendezvous.as_ref())
        else {
            return;
        };
        let Some(goal) = self.trail.free.target else {
            self.stop_walk();
            return;
        };
        let here = [self.trail.free.x, self.trail.free.y];
        if distance(here, goal) < crate::adventure_follow::NEAR {
            if let Some(line) = self.trail.walk.resume_line(&self.trail.free) {
                self.begin_following(id.clone(), line);
            }
        }
    }

    pub(in crate::app) fn adventure_presence(&mut self, v: &Value) -> Reply {
        let a = self
            .trail
            .adventure
            .as_mut()
            .ok_or("Aucune aventure en cours.")?;
        let p = [self.trail.free.x, self.trail.free.y];
        let now = now_s();
        match v["event"].as_str() {
            Some("rendezvous") => {
                let peer = a
                    .people
                    .peers
                    .iter()
                    .find(|peer| Some(peer.id.as_str()) == v["id"].as_str())
                    .ok_or("Ce joueur n’est plus visible.")?;
                let id = peer.id.clone();
                let goal = peer.to;
                if a.book.indoors
                    || a.party.paused()
                    || self.seat.is_some()
                    || a.pack.camped()
                    || a.journey.resting()
                    || a.journey.waiting()
                    || a.journey.distress_cause(&a.physio.run).is_some()
                {
                    return Err("Reprends la marche avant de rejoindre ce joueur.");
                }
                self.meet_player(id, goal, true)?;
                Ok(json!({"ok":true}))
            }
            Some("follow") => {
                let Some(id) = v["id"].as_str() else {
                    a.follow = None;
                    return Ok(json!({}));
                };
                if a.book.indoors
                    || a.pack.camped()
                    || a.journey.resting()
                    || a.journey.waiting()
                    || a.journey.distress_cause(&a.physio.run).is_some()
                    || self.seat.is_some()
                {
                    return Err("Reprends la marche avant de suivre ce joueur.");
                }
                let follow = a
                    .people
                    .peers
                    .iter()
                    .find(|peer| peer.id == id)
                    .and_then(|peer| crate::adventure_follow::Follow::start(id, p, peer.to))
                    .ok_or("Ce joueur n’est plus à proximité.")?;
                self.interrupt_walk();
                self.trail.snapper.release();
                self.trail.adventure.as_mut().unwrap().follow = Some(follow);
                Ok(json!({}))
            }
            Some("self") => {
                let x = &a.avatar;
                let look = Outfit::adventure(
                    &a.physio.run.rt,
                    false,
                    [
                        x.female as u8,
                        x.skin,
                        x.hair,
                        x.style,
                        x.beard as u8,
                        x.shorts,
                        x.cap as u8,
                    ],
                    &a.pack,
                );
                let mut sample = json!({"id":x.id,"name":x.name,"x":p[0],"y":p[1],"heading":self.trail.free.heading,"look":look.public_look()});
                if let Some(hut) = a.book.shelter_access(&a.atlas, p).filter(|s| s.guarded()) {
                    sample["room"] = json!(hut.id);
                }
                if v["profile"] == true {
                    let count = a
                        .atlas
                        .sites
                        .iter()
                        .filter(|s| s.family == "sommet" && a.journey.visited(&s.id))
                        .count();
                    sample["profile"] = json!({"title":a.journey.status_title(),"rank":a.journey.ui(&a.physio.run)["skills"][0]["rank"],"summits":count});
                }
                Ok(sample)
            }
            Some("board") => {
                let here = a.book.shelter_access(&a.atlas, p).filter(|s| s.guarded());
                let offers = here.map_or_else(Vec::new, |_| a.table(p));
                let sites = |huts: bool| {
                    a.atlas
                        .sites
                        .iter()
                        .filter(|site| {
                            if huts {
                                site.guarded()
                                    && (a.visible(&site.id)
                                        || here.is_some_and(|s| s.id == site.id))
                            } else {
                                a.visible(&site.id)
                                    || offers.iter().any(|offer| offer["id"] == site.id)
                            }
                        })
                        .map(|s| json!({"id":s.id,"name":s.name}))
                        .collect::<Vec<_>>()
                };
                Ok(json!({"huts":sites(true),"sites":sites(false),"here":here.map(|s| &s.id)}))
            }
            Some("site") => {
                let id = v["id"].as_str().unwrap_or("");
                let site = a.atlas.get(id).ok_or("Repère inconnu.")?;
                let name = site.name.clone();
                if v["accept"] == true && a.book.known.insert(id.into()) {
                    self.label_view = None;
                    self.adventure_checkpoint();
                }
                Ok(json!({"name":name}))
            }
            Some("meeting") => {
                if a.journey.social("meeting") {
                    self.adventure_checkpoint();
                }
                Ok(json!({}))
            }
            Some("move") => {
                let mut peers = Vec::new();
                for record in v["peers"].as_array().into_iter().flatten().take(9) {
                    let (Some(id), Some(x), Some(y), Some(heading), Some(look)) = (
                        record["id"].as_str(),
                        record["x"].as_f64(),
                        record["y"].as_f64(),
                        record["heading"].as_f64(),
                        Outfit::remote_look(&record["look"]),
                    ) else {
                        continue;
                    };
                    if !self.bounds.contains(x, y) || id.len() > 80 || id == a.avatar.id {
                        continue;
                    }
                    let partner = record["partner"] == true;
                    let to = [x, y];
                    let (mut from, mut start, mut duration) =
                        (to, now, if partner { 0.36 } else { 1.8 });
                    if let Some(prev) = a.people.peers.iter().find(|peer| peer.id == id) {
                        if prev.to == to {
                            (from, start, duration) = (prev.from, prev.start, prev.duration);
                        } else if distance(prev.to, to) < 60. {
                            from = prev.sample(now).0;
                        }
                    }
                    peers.push(Peer {
                        id: id.to_owned(),
                        from,
                        to,
                        start,
                        duration,
                        heading,
                        look,
                        partner,
                    });
                }
                let line = v["line"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .take(4)
                    .filter_map(Value::as_str)
                    .map(str::to_owned)
                    .collect();
                if let Some(follow) = &mut a.follow {
                    let point = peers
                        .iter()
                        .find(|peer| peer.id == follow.id)
                        .map(|peer| peer.to);
                    if !follow.observe(point) {
                        a.follow = None;
                    }
                }
                a.people = People {
                    peers,
                    line,
                    leader: v["leader"].as_str().unwrap_or("").into(),
                };
                self.update_rendezvous();
                Ok(json!({}))
            }
            _ => Err("Commande de rencontre inconnue."),
        }
    }

    pub(in crate::app) fn adventure_overlays(&self, view: Mat4, now: f64) {
        let Some(a) = self.trail.adventure.as_ref() else {
            return;
        };
        let Some(doc) = web_sys::window().and_then(|w| w.document()) else {
            return;
        };
        let Some(overlay) = doc.get_element_by_id("av-rope") else {
            return;
        };
        let w = self.canvas.client_width().max(1) as f32;
        let h = self.canvas.client_height().max(1) as f32;
        let project = |[x, y]: [f64; 2], lift: f32| {
            let ground = self.ground_at(x as f32, y as f32);
            project_css(view, Vec3::new(x as f32, ground + lift, y as f32), w, h).filter(
                |(x, y)| x.is_finite() && y.is_finite() && x.abs() < w * 3. && y.abs() < h * 3.,
            )
        };
        for peer in &a.people.peers {
            let (xy, _) = peer.sample(now);
            if let Some(label) = doc.get_element_by_id(&format!("av-tag-{}", peer.id)) {
                let transform = project(xy, 2.1)
                    .map(|(x, y)| format!("translate({x:.1} {y:.1})"))
                    .unwrap_or_else(|| "translate(-999 -999)".into());
                let _ = label.set_attribute("transform", &transform);
            }
        }
        let point = |id: &str| {
            if id == a.avatar.id {
                Some([self.trail.free.x, self.trail.free.y])
            } else {
                a.people
                    .peers
                    .iter()
                    .find(|p| p.id == id)
                    .map(|p| p.sample(now).0)
            }
        };
        let mut rope = String::new();
        for pair in a.people.line.windows(2) {
            let (Some(left), Some(right)) = (point(&pair[0]), point(&pair[1])) else {
                continue;
            };
            let mid = [(left[0] + right[0]) / 2., (left[1] + right[1]) / 2.];
            if let (Some((x, y)), Some((u, v)), Some((mx, my))) =
                (project(left, 1.), project(right, 1.), project(mid, 0.42))
            {
                let _ = write!(rope, "M{x:.1} {y:.1}Q{mx:.1} {my:.1} {u:.1} {v:.1}");
            }
        }
        let _ = overlay.set_attribute("d", &rope);
        if let Some(marker) = doc.get_element_by_id("av-leader") {
            let leader = point(&a.people.leader).and_then(|xy| project(xy, 2.65));
            let _ = marker.set_attribute(
                "transform",
                &leader
                    .map(|(x, y)| format!("translate({x:.1} {y:.1})"))
                    .unwrap_or_else(|| "translate(-999 -999)".into()),
            );
        }
    }
}
