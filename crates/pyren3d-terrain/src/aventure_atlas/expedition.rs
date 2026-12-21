//! Personal itinerary, independent of outings, GPS routes and paid objectives.
//! Store only stable atlas identifiers and the length of the validated prefix.
use super::{Deserialize, Serialize};

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExpeditionPlan {
    ids: Vec<String>,
    completed: usize,
}

impl ExpeditionPlan {
    pub const LIMIT: usize = 7;

    pub fn is_empty(&self) -> bool {
        self.ids.is_empty()
    }

    pub fn ids(&self) -> &[String] {
        &self.ids
    }

    pub fn completed(&self) -> usize {
        self.completed
    }

    pub fn next_id(&self) -> Option<&str> {
        self.ids.get(self.completed).map(String::as_str)
    }

    pub fn valid(&self) -> bool {
        self.ids.len() <= Self::LIMIT
            && self.completed <= self.ids.len()
            && self.ids.iter().all(|id| !id.is_empty() && id.len() <= 128)
            && self.ids.windows(2).all(|pair| pair[0] != pair[1])
    }

    /// The caller checks availability against the current atlas and keeper.
    /// Edits may only replace the remaining stages.
    pub fn revise(&self, remaining: &[String]) -> Result<Self, &'static str> {
        if remaining.is_empty() || self.completed + remaining.len() > Self::LIMIT {
            return Err("Choisis entre une et sept étapes au total.");
        }
        let mut next = self.clone();
        next.ids.truncate(self.completed);
        next.ids.extend_from_slice(remaining);
        if !next.valid() {
            return Err("Choisis deux arrivées successives différentes.");
        }
        Ok(next)
    }

    /// Only accepted passport arrivals can consume an objective. Visiting
    /// another destination early does not pre-validate a later stage.
    pub(super) fn arrive(&mut self, id: &str) -> bool {
        if self.next_id() != Some(id) {
            return false;
        }
        self.completed += 1;
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::aventure_atlas::Book;

    #[test]
    fn old_book_round_trip_returns_and_completion() {
        let mut book: Book = serde_json::from_str("{}").unwrap();
        assert!(book.plan.is_empty());
        assert!(serde_json::to_value(&book).unwrap().get("plan").is_none());
        book.plan = book
            .plan
            .revise(&["a".into(), "b".into(), "a".into()])
            .unwrap();
        assert!(!book.plan.arrive("b"));
        assert!(book.plan.arrive("a"));
        assert!(!book.plan.arrive("a"));
        let mut resumed: Book =
            serde_json::from_slice(&serde_json::to_vec(&book).unwrap()).unwrap();
        assert_eq!(resumed.plan.next_id(), Some("b"));
        assert!(resumed.plan.arrive("b"));
        assert!(resumed.plan.arrive("a"));
        assert_eq!(resumed.plan.completed(), 3);
        assert!(resumed.plan.next_id().is_none());
        assert!(!resumed.plan.arrive("a"));
    }

    #[test]
    fn editing_preserves_history_and_checks_the_combined_limit() {
        let mut plan = ExpeditionPlan::default()
            .revise(&["a".into(), "b".into()])
            .unwrap();
        assert!(plan.arrive("a"));
        assert!(plan.revise(&["a".into()]).is_err());
        assert!(plan.revise(&[]).is_err());
        assert!(plan
            .revise(&(0..7).map(|i| i.to_string()).collect::<Vec<_>>())
            .is_err());
        let next = plan.revise(&["c".into()]).unwrap();
        assert_eq!(next.ids(), ["a", "c"]);
        assert_eq!(next.next_id(), Some("c"));
        assert_eq!(plan.next_id(), Some("b"));
        let bad: ExpeditionPlan = serde_json::from_str(r#"{"ids":["a"],"completed":2}"#).unwrap();
        assert!(!bad.valid());
    }
}
