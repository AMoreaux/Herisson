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
struct Peer {
    id: String,
    from: [f64; 2],
    to: [f64; 2],
    start: f64,
    duration: f64,
    heading: f64,
    look: Outfit,
    lamp: u64,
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
    pub(in crate::app) fn adventure_presence(&mut self, v: &Value) -> Reply {
        let a = self
            .trail
            .adventure
            .as_mut()
            .ok_or("Aucune aventure en cours.")?;
        let p = [self.trail.free.x, self.trail.free.y];
        let now = now_s();
        match v["event"].as_str() {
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
                    sample["profile"] = json!({"rank":a.journey.ui(&a.physio.run)["skills"][0]["rank"],"summits":count});
                }
                Ok(sample)
            }
            Some("board") => {
                let sites = |huts: bool| {
                    a.atlas
                        .sites
                        .iter()
                        .filter(|site| {
                            if huts {
                                site.guarded()
                            } else {
                                site.iconic
                                    || a.atlas.known(&a.book, &site.id)
                                    || a.journey.visited(&site.id)
                            }
                        })
                        .map(|s| json!({"id":s.id,"name":s.name}))
                        .collect::<Vec<_>>()
                };
                Ok(
                    json!({"huts":sites(true),"sites":sites(false),"here":a.book.shelter_access(&a.atlas,p).map(|s| &s.id)}),
                )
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
                        lamp: record["look"]["light"].as_u64().unwrap_or(0).min(3),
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
                a.people = People {
                    peers,
                    line,
                    leader: v["leader"].as_str().unwrap_or("").into(),
                };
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
        let mut lights: [String; 3] = Default::default();
        for peer in &a.people.peers {
            let (xy, _) = peer.sample(now);
            if let Some(label) = doc.get_element_by_id(&format!("av-tag-{}", peer.id)) {
                let transform = project(xy, 2.1)
                    .map(|(x, y)| format!("translate({x:.1} {y:.1})"))
                    .unwrap_or_else(|| "translate(-999 -999)".into());
                let _ = label.set_attribute("transform", &transform);
            }
            if peer.lamp > 0 && self.gpu.lighting.elevation_deg < 0. {
                let (s, c) = peer.heading.to_radians().sin_cos();
                let range = 6. + 6. * peer.lamp as f64;
                let end = |d: f64| {
                    project(
                        [xy[0] + range * (s + c * d), xy[1] + range * (c - s * d)],
                        0.12,
                    )
                };
                if let (Some((x, y)), Some((lx, ly)), Some((rx, ry))) =
                    (project(xy, 1.7), end(-0.15), end(0.15))
                {
                    let _ = write!(
                        lights[peer.lamp as usize - 1],
                        "M{x:.1} {y:.1}L{lx:.1} {ly:.1}L{rx:.1} {ry:.1}Z"
                    );
                }
            }
        }
        for (i, path) in lights.iter().enumerate() {
            if let Some(light) = doc.get_element_by_id(&format!("av-beam-{i}")) {
                let _ = light.set_attribute("d", path);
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
