//! Versioned metre profiles, private to one worker. The server owns the
//! fingerprint and receives the new index after each profile transfer.
use super::{from_rows, Request, RouteProfile};
use std::collections::VecDeque;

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
            let route = from_rows(id, rows, !id.ends_with("--aller-simple"));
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
    use crate::{test_request, ProfilePoint, Worker};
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
