//! Versioned metre profiles, private to one worker. The server owns the
//! fingerprint and receives the new index after each profile transfer.
use super::Request;
use pyren3d_terrain::{
    physio::{
        materiel::{Ground, Winter},
        model::Surface,
    },
    sortie::route::{ProfilePoint, RouteProfile},
    Difficulty,
};
use std::collections::VecDeque;

// Each record is (east, north, packed) in little-endian 16-bit words,
// sorted by signed cell coordinates. See examples/race_ground.rs.
fn terrain(x: f64, y: f64) -> Option<(Surface, Ground)> {
    let data: &[[u8; 6]] =
        bytemuck::cast_slice(include_bytes!("../../../../../server/race-ground.bin"));
    let key = ((x / 5.).round() as i16, (y / 5.).round() as i16);
    let i = data
        .binary_search_by_key(&key, |&[a, b, c, d, _, _]| {
            (i16::from_le_bytes([a, b]), i16::from_le_bytes([c, d]))
        })
        .ok()?;
    let [_, _, _, _, a, b] = data[i];
    let packed = u16::from_le_bytes([a, b]);
    let surface = [
        Surface::Normal,
        Surface::Rock,
        Surface::Scree,
        Surface::Glacier,
    ][((packed >> 10) & 3) as usize];
    let winter = [Winter::None, Winter::Neve, Winter::Glacier][(packed >> 12) as usize];
    Some((
        surface,
        Ground {
            winter,
            theta_deg: (packed & 1023) as f64 / 10.,
        },
    ))
}

fn from_rows(name: &str, rows: Vec<[i32; 5]>, is_loop: bool) -> Option<RouteProfile> {
    if rows.is_empty() {
        return None;
    }
    let pts = rows
        .into_iter()
        .enumerate()
        .map(|(i, [h, s, grade, east, north])| {
            let d = i as f64;
            let (x, y) = (east as f64 / 10., north as f64 / 10.);
            let (surface, ground) = terrain(x, y)?;
            Some(ProfilePoint {
                x,
                y,
                d,
                h: h as f64 / 100.,
                slope: s as f64 / 1000.,
                difficulty: Some(*Difficulty::ALL.get(grade as usize)?),
                surface,
                ground,
            })
        })
        .collect::<Option<_>>()?;
    Some(RouteProfile {
        name: Some(name.into()),
        pts,
        circuit: name.contains("--tour-pyrenees-"),
        vertices: vec![],
        water: vec![],
        refuges: vec![],
        links: vec![],
        partial: None,
        is_loop,
        off_trail_m_tech: None,
    })
}

const MAX_BYTES: usize = 48 * 1024 * 1024;
const MAX_ENTRIES: usize = 16;

struct Resident {
    key: Option<String>,
    route: RouteProfile,
}

impl Resident {
    // from_rows leaves the optional geometry and station vectors empty.
    fn bytes(&self) -> usize {
        size_of::<Self>()
            + size_of_val(self.route.pts.as_ref())
            + self.route.name.as_ref().map_or(0, String::capacity)
            + self.key.as_ref().map_or(0, String::capacity)
    }
}

#[derive(Default)]
pub(super) struct Profiles<const BUDGET: usize = MAX_BYTES> {
    entries: VecDeque<Resident>,
    bytes: usize,
}

impl<const BUDGET: usize> Profiles<BUDGET> {
    pub(super) fn select(&mut self, req: &mut Request) -> Option<RouteProfile> {
        let id = req.entry.route.as_deref().unwrap_or("aneto");
        let key = req.profile_key.as_deref();
        if let Some(rows) = req.profile.take() {
            let route = from_rows(id, rows, !id.ends_with("--aller-simple"))?;
            self.insert(Resident {
                key: req.profile_key.clone(),
                route: route.clone(),
            });
            return Some(route);
        }
        let index = self
            .entries
            .iter()
            .position(|p| p.key.as_deref() == key && p.route.name.as_deref() == Some(id))?;
        let hit = self.entries.remove(index)?;
        let route = hit.route.clone();
        self.entries.push_back(hit);
        Some(route)
    }

    fn insert(&mut self, new: Resident) {
        // Unversioned callers have only one current profile. Never reuse
        // their selection across a change of protocol.
        if new.key.is_none() || self.entries.front().is_some_and(|p| p.key.is_none()) {
            self.entries.clear();
            self.bytes = 0;
        } else if let Some(index) = self.entries.iter().position(|p| p.key == new.key) {
            self.bytes -= self.entries.remove(index).unwrap().bytes();
        }
        let bytes = new.bytes();
        if bytes > BUDGET {
            return; // still usable for this request, without evicting smaller routes
        }
        while self.bytes + bytes > BUDGET || self.entries.len() >= MAX_ENTRIES {
            self.bytes -= self.entries.pop_front().unwrap().bytes();
        }
        self.bytes += bytes;
        self.entries.push_back(new);
    }

    pub(super) fn keys(&self) -> Vec<&str> {
        self.entries
            .iter()
            .filter_map(|p| p.key.as_deref())
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{test_request, Worker};
    use serde_json::json;

    fn request(route: &str, key: Option<&str>, count: usize) -> Request {
        let mut req = test_request("a", 30);
        req.entry.route = Some(route.into());
        req.profile_key = key.map(str::to_owned);
        if count > 0 {
            // Fixed cell inside the checked-in race atlas.
            req.profile = Some(vec![[180000, 0, 0, -101400, 39400]; count]);
        }
        req
    }

    #[test]
    fn alternation_updates_recency_and_evicts_by_bytes() {
        let mut profiles = Profiles::<{ size_of::<ProfilePoint>() * 1100 }>::default();
        for name in ["a", "b"] {
            profiles
                .select(&mut request(name, Some(name), 500))
                .unwrap();
        }
        assert!(profiles.select(&mut request("b", Some("a"), 0)).is_none());
        assert!(profiles
            .select(&mut request("a", Some("other"), 0))
            .is_none());
        profiles.select(&mut request("a", Some("a"), 0)).unwrap();
        profiles.select(&mut request("c", Some("c"), 500)).unwrap();
        assert_eq!(profiles.keys(), ["a", "c"]);
        assert!(profiles.select(&mut request("b", Some("b"), 0)).is_none());
        profiles.select(&mut request("d", Some("d"), 1000)).unwrap();
        assert_eq!(profiles.keys(), ["d"]);
        profiles.select(&mut request("e", Some("e"), 1200)).unwrap();
        assert_eq!(profiles.keys(), ["d"]);
        assert!(profiles.select(&mut request("e", Some("e"), 0)).is_none());
    }

    #[test]
    fn legacy_clients_keep_only_the_selected_route() {
        let mut worker = Worker::default();
        let reply = worker.answer(request("a", None, 500)).unwrap();
        assert_eq!(reply["workerVersion"], 180);
        assert!(reply.get("retainedProfiles").is_none());
        assert_eq!(worker.answer(request("a", None, 0)).unwrap(), reply);
        worker.answer(request("b", None, 500)).unwrap();
        assert!(worker.answer(request("a", None, 0)).is_none());
    }

    #[test]
    fn version_change_cannot_extend_a_stale_runner_and_reports_keys_before_retry() {
        let mut worker = Worker::default();
        let first = worker.answer(request("a", Some("v1"), 500)).unwrap();
        assert_eq!(first["retainedProfiles"], json!(["v1"]));
        let mut changed = request("a", Some("v2"), 500);
        changed.checkpoint_at = 15;
        let miss = worker.answer(changed).unwrap();
        assert_eq!(miss["needsCheckpoint"], true);
        assert_eq!(miss["retainedProfiles"], json!(["v1", "v2"]));
        assert!(worker.answer(request("a", Some("v3"), 0)).is_none());
        let mut invalid = request("a", Some("v2"), 500);
        invalid.entry.aid = Some(1);
        invalid.commands =
            serde_json::from_value(json!([{"at":20,"action":"refill","value":1}])).unwrap();
        let rejected = worker.answer(invalid).unwrap();
        assert_eq!(rejected["errorIndex"], 0);
        assert_eq!(rejected["retainedProfiles"], json!(["v1", "v2"]));
        assert!(worker
            .answer(request("a", Some("v1"), 0))
            .unwrap()
            .get("retainedProfiles")
            .is_none());
    }
}
