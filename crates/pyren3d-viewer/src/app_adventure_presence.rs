//! Public rendering data only. Remote samples are never authoritative
//! for inventory, belay constraints, shared summits or records.
use super::*;
use crate::adventure_motion::{
    cue::{Cue, RemoteCue},
    Motion, Pose, Wing,
};
use crate::{
    outfit::{Handling, Outfit, RemoteHandling},
    project::project_css,
};
use glam::{Mat4, Vec3};
use pyren3d_terrain::trail_mode::skeleton::{Pose as Skeleton, Rig};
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
    handoff: Option<(bool, f64)>,
}
impl People {
    fn handoff(&self, now: f64) -> Option<Cue> {
        let (receiving, start) = self.handoff?;
        Cue::handoff(receiving, now - start)
    }

    pub(in crate::app) fn handoff_pose(&self, rig: &Rig, pose: &mut Skeleton, now: f64) {
        if let Some(cue) = self.handoff(now) {
            cue.pose(rig, pose, false);
        }
    }

    pub(in crate::app) fn map_pins(&self) -> impl Iterator<Item = (String, [f64; 2])> + '_ {
        self.peers
            .iter()
            .map(|peer| (format!("av-peer-{}", peer.id), peer.motion.to.point))
    }

    pub(super) fn partners(&self) -> Vec<[f64; 2]> {
        self.peers
            .iter()
            .filter(|peer| peer.partner)
            .map(|peer| peer.motion.to.point)
            .collect()
    }
}
struct Peer {
    id: String,
    motion: Motion,
    handling: Option<RemoteHandling>,
    cue: Option<RemoteCue>,
    look: Outfit,
    partner: bool,
}

pub(in crate::app) struct Body {
    pub id: String,
    pub point: [f64; 2],
    pub heading: f64,
    pub speed: f64,
    pub wing: Option<Wing>,
    pub look: Option<Outfit>,
    pub handling: Option<Handling>,
    pub cue: Option<Cue>,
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
                let (pose, speed) = peer.motion.sample(now);
                Body {
                    id: format!("adventure-{}", peer.id),
                    point: pose.point,
                    speed,
                    heading: pose.heading,
                    wing: pose.wing,
                    look: Some(peer.look),
                    handling: peer.handling.and_then(|clip| clip.sample(now)),
                    cue: peer.cue.and_then(|clip| clip.sample(now)),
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
                wing: None,
                look: None,
                handling: None,
                cue: None,
                partner: false,
                alpha: 0.38,
            });
        }
        list
    }
}

impl App {
    pub(in crate::app) fn nearby_pilots(&self) -> usize {
        let [x, h, y] = self.trail.feet;
        let Some(a) = &self.trail.adventure else {
            return 0;
        };
        a.people
            .peers
            .iter()
            .filter(|peer| {
                let pose = peer.motion.to;
                pose.wing.is_some_and(|wing| {
                    distance([x, y], pose.point).hypot(h - wing.altitude) <= 1000.
                })
            })
            .count()
    }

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
        let goal = match a.people.peers.iter().find(|peer| &peer.id == id) {
            Some(peer) if peer.motion.to.wing.is_some() => {
                Err("Ce joueur a déplié sa voile. Guidage interrompu.")
            }
            Some(peer) => Ok(peer.motion.to.point),
            None => Err("Ce joueur n’est plus visible."),
        };
        if goal == Ok(target) {
            return;
        }
        let id = id.clone();
        let result = goal.and_then(|goal| self.meet_player(id, goal, false));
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
        // The practice flight borrows only the camera. Stay in the hut for other players.
        let flight = self
            .paraglider_pose()
            .filter(|_| self.trail.school.is_none());
        let brake = self.paraglider_brake();
        if flight.is_some() && !matches!(v["event"].as_str(), Some("self" | "move")) {
            return Err("Termine ton vol avant cette action.");
        }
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
                if peer.motion.to.wing.is_some() {
                    return Err("Attends son atterrissage pour le rejoindre à pied.");
                }
                let goal = peer.motion.to.point;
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
                    .find(|peer| peer.id == id && peer.motion.to.wing.is_none())
                    .and_then(|peer| {
                        crate::adventure_follow::Follow::start(id, p, peer.motion.to.point)
                    })
                    .ok_or("Ce joueur n’est plus à proximité.")?;
                self.interrupt_walk();
                self.trail.snapper.release();
                self.trail.adventure.as_mut().unwrap().follow = Some(follow);
                Ok(json!({}))
            }
            Some("handoff") => {
                // Visual feedback only. No public packet can enter this branch
                // or touch either pack. The private save already changed.
                if let Some(receiving) = v["receiving"].as_bool() {
                    a.people.handoff = Some((receiving, now));
                }
                Ok(json!({}))
            }
            Some("self") => {
                let x = &a.avatar;
                let look = a.walker_outfit(false);
                let mut sample = json!({"id":x.id,"name":x.name,"x":p[0],"y":p[1],"heading":self.trail.free.heading,"look":look.public_look()});
                if let Some(f) = flight {
                    // The save and private party state remain at launch.
                    // Only the advisory channel follows the actual pilot.
                    sample["x"] = json!(f.position[0]);
                    sample["y"] = json!(f.position[1]);
                    sample["heading"] = json!(f.heading_deg);
                    // Peers use this fraction for the riser rotation and name
                    // tag height. Pressure builds before the wing actually rises.
                    sample["wing"] = json!({
                        "altitude":f.position[2], "bank":f.bank_deg, "brake":brake,
                        "seated":pyren3d_terrain::vegetation::smoothstep(0.5, 3., f.clearance_m as f32),
                        "inflation":if f.reserve { f.reserve_inflation } else { f.canopy.rise },
                        "reserve":f.reserve, "stalled":f.stalled, "collapse":f.collapse,
                    });
                } else if let Some(hut) = a.book.shelter_access(&a.atlas, p).filter(|s| s.guarded())
                {
                    sample["room"] = json!(hut.id);
                } else if let Some(Evening::Pitch(pitch)) = a.evening {
                    sample["cue"] = Cue::packet("pitch", pitch.progress(), a.playback.paused());
                } else if let Some(fold) = a.departure {
                    let phase = (fold.elapsed / crate::bivouac::Departure::DURATION) as f32;
                    sample["cue"] = Cue::packet("fold", phase, a.playback.paused());
                } else if !a.book.indoors
                    && !self.trail.free.swimming
                    && self.trail.swim.blend <= 0.1
                    && self.seat.is_none()
                    && self.dawn.is_none()
                    && a.fall.is_none()
                    && a.scramble.support(look.pole_length().is_some()) <= 0.
                    && a.wake.is_none()
                    && a.evening.is_none()
                    && a.departure.is_none()
                    && a.ridge.is_none()
                    && !a.journey.resting()
                    && !a.journey.on_climb()
                    && !a.gestures.balance.recovering()
                {
                    let paused = a.playback.paused() || a.journey.waiting() || a.waiting_for_move();
                    if let Some(packet) =
                        a.storage
                            .public_handling(&a.pack, &a.physio.run, look, paused)
                    {
                        sample["handling"] = packet;
                    } else if let Some((name, phase)) = a.habits.public_gesture() {
                        sample["cue"] = Cue::packet(name, phase, paused);
                    } else if let Some(pass) = a
                        .people
                        .handoff(now)
                        .filter(|_| a.habits.active().is_none())
                    {
                        sample["cue"] = pass.pass_packet();
                    }
                } else {
                    // Cancel an unsent short clip on entering water, a climb,
                    // or another incompatible activity. Never sent on the wire.
                    sample["handling"] = Value::Null;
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
                    let wing = if let Some(data) = record.get("wing") {
                        let Some(wing) = Wing::read(data) else {
                            continue;
                        };
                        Some(wing)
                    } else {
                        None
                    };
                    let partner = wing.is_none() && record["partner"] == true;
                    let to = Pose {
                        point: [x, y],
                        heading: heading.rem_euclid(360.),
                        wing,
                    };
                    let prev = a.people.peers.iter().find(|peer| peer.id == id);
                    let on_foot = wing.is_none() && record["room"].is_null();
                    let cue = if on_foot && record["handling"].is_null() {
                        RemoteCue::update(
                            prev.and_then(|p| p.cue),
                            &record["cue"],
                            look.break_kit(),
                            record["handlingSeq"].as_u64().unwrap_or_default(),
                            now,
                        )
                    } else {
                        None
                    };
                    let handling = if on_foot && cue.is_none() {
                        RemoteHandling::update(
                            prev.and_then(|p| p.handling),
                            &record["handling"],
                            look,
                            record["handlingSeq"].as_u64().unwrap_or_default(),
                            now,
                        )
                    } else {
                        None
                    };
                    peers.push(Peer {
                        id: id.to_owned(),
                        motion: Motion::update(prev.map(|p| &p.motion), to, now, partner),
                        handling,
                        cue,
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
                        .find(|peer| peer.id == follow.id && peer.motion.to.wing.is_none())
                        .map(|peer| peer.motion.to.point);
                    if !follow.observe(point) {
                        a.follow = None;
                    }
                }
                a.people = People {
                    handoff: a.people.handoff,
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
        let at_height = |[x, y]: [f64; 2], height: f32| {
            project_css(view, Vec3::new(x as f32, height, y as f32), w, h).filter(|(x, y)| {
                x.is_finite() && y.is_finite() && x.abs() < w * 3. && y.abs() < h * 3.
            })
        };
        let project = |xy: [f64; 2], lift: f32| {
            let [x, z] = xy.map(|v| v as f32);
            at_height(xy, self.mp_footing(x, z, self.ground_at(x, z)) + lift)
        };
        for peer in &a.people.peers {
            let (pose, _) = peer.motion.sample(now);
            if let Some(label) = doc.get_element_by_id(&format!("av-tag-{}", peer.id)) {
                let visible = if let Some(wing) = pose.wing {
                    at_height(pose.point, wing.altitude as f32 + 2.5 + 7. * wing.inflation)
                } else {
                    project(pose.point, 2.1)
                };
                let transform = visible
                    .map(|(x, y)| format!("translate({x:.1} {y:.1})"))
                    .unwrap_or_else(|| "translate(-999 -999)".into());
                let _ = label.set_attribute("transform", &transform);
            }
        }
        let point = |id: &str| {
            if id == a.avatar.id {
                a.wing
                    .is_none()
                    .then_some([self.trail.free.x, self.trail.free.y])
            } else {
                a.people
                    .peers
                    .iter()
                    .find(|p| p.id == id && p.motion.to.wing.is_none())
                    .map(|p| p.motion.sample(now).0.point)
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
