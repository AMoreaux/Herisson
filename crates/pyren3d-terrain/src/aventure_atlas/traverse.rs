//! Keeper routes. The ordered passport stamps identify a performance, even
//! when the player changes guidance, stops recording or sleeps en route.
use super::{Book, Deserialize, ExpeditionPlan, Serialize, WalkTotals};

const HOSPICE: &str = "refuge:way/63820853";
const VENASQUE: &str = "refuge:way/1190012180";
const RENCLUSE: &str = "refuge:way/220270171";
const LLAUSET: &str = "refuge:way/390374444";
const PORTILLON: &str = "refuge:way/326817179";
const MAUPAS: &str = "refuge:node/11190742937";

pub fn traverse_stops(from: &str, days: usize) -> Option<&'static [&'static str]> {
    let stops: &[_; 5] = match from {
        HOSPICE => &[VENASQUE, RENCLUSE, LLAUSET, MAUPAS, PORTILLON],
        VENASQUE => &[HOSPICE, MAUPAS, PORTILLON, RENCLUSE, LLAUSET],
        RENCLUSE => &[VENASQUE, HOSPICE, MAUPAS, PORTILLON, LLAUSET],
        LLAUSET => &[RENCLUSE, VENASQUE, HOSPICE, MAUPAS, PORTILLON],
        PORTILLON => &[MAUPAS, HOSPICE, VENASQUE, RENCLUSE, LLAUSET],
        MAUPAS => &[HOSPICE, VENASQUE, RENCLUSE, LLAUSET, PORTILLON],
        _ => return None,
    };
    matches!(days, 2 | 3 | 5).then(|| &stops[..days])
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Traverse {
    pub from: String,
    start: WalkTotals,
    finish: Option<WalkTotals>,
}

impl Traverse {
    pub fn elapsed(&self, now: WalkTotals) -> Option<u64> {
        let end = self.finish.unwrap_or(now);
        (end.interruptions == self.start.interruptions)
            .then(|| end.active_s.saturating_sub(self.start.active_s))
    }

    pub(super) fn matches(&self, ids: &[String]) -> bool {
        traverse_stops(&self.from, ids.len()).is_some_and(|route| route == ids)
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TraverseTime {
    from: String,
    stops: Vec<String>,
    seconds: u64,
    metres: u64,
    up: u64,
}

impl ExpeditionPlan {
    pub fn start_traverse(&mut self, from: &str, start: WalkTotals) -> Result<(), &'static str> {
        let trek = Traverse {
            from: from.into(),
            start,
            finish: None,
        };
        if self.completed() != 0 || !trek.matches(self.ids()) {
            return Err("Traversée inconnue depuis ce refuge.");
        }
        self.traverse = Some(trek);
        Ok(())
    }
}

impl Book {
    pub fn traverse_times(&self, from: &str, stops: &[&str]) -> Vec<&TraverseTime> {
        self.traverse_times
            .iter()
            .filter(|t| t.from == from && stops == t.stops)
            .collect()
    }

    /// Called only on a newly accepted arrival. Count all active simulation
    /// ticks, including any detours made with the outing recorder paused.
    pub fn finish_traverse(&mut self, now: WalkTotals) {
        if self.plan.next_id().is_some() {
            return;
        }
        let stops = self.plan.ids().to_vec();
        let Some(trek) = &mut self.plan.traverse else {
            return;
        };
        if !trek.matches(&stops) || trek.finish.is_some() {
            return;
        }
        trek.finish = Some(now);
        let Some(seconds) = trek.elapsed(now).filter(|s| *s > 0) else {
            return;
        };
        let time = TraverseTime {
            from: trek.from.clone(),
            stops: stops.clone(),
            seconds,
            metres: now.metres.saturating_sub(trek.start.metres),
            up: now.up.saturating_sub(trek.start.up),
        };
        let mut count = 0;
        self.traverse_times.push(time);
        self.traverse_times.sort_by_key(|t| t.seconds);
        self.traverse_times.retain(|t| {
            if t.from != trek.from || t.stops != stops {
                return true;
            }
            count += 1;
            count <= 5
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_a_complete_unassisted_traverse_sets_a_personal_best() {
        let stops = traverse_stops(HOSPICE, 2).unwrap();
        let initial = WalkTotals {
            metres: 5,
            up: 1,
            active_s: 23,
            interruptions: 1,
        };
        let mut book = Book::default();
        for (elapsed, rescues, best) in [
            (12, 1, None),
            (96, 0, Some(96)),
            (110, 0, Some(96)),
            (54, 0, Some(54)),
            (99, 0, Some(54)),
            (68, 0, Some(54)),
            (55, 0, Some(54)),
        ] {
            book.plan = ExpeditionPlan::default()
                .revise(&stops.iter().map(|s| s.to_string()).collect::<Vec<_>>())
                .unwrap();
            assert!(book.plan.start_traverse(MAUPAS, initial).is_err());
            book.plan.start_traverse(HOSPICE, initial).unwrap();
            assert!(!book.plan.arrive(stops[1]));
            assert!(book.plan.arrive(stops[0]));
            book = serde_json::from_str(&serde_json::to_string(&book).unwrap()).unwrap();
            assert!(book.plan.valid());
            assert!(book
                .plan
                .revise(&["alt".into()])
                .unwrap()
                .traverse
                .is_none());
            assert!(book.plan.arrive(stops[1]));
            book.finish_traverse(WalkTotals {
                active_s: initial.active_s + elapsed,
                metres: 9000,
                interruptions: 1 + rescues,
                ..initial
            });
            book.finish_traverse(initial);
            book.plan = ExpeditionPlan::default();
            assert_eq!(
                book.traverse_times(HOSPICE, stops)
                    .first()
                    .map(|r| r.seconds),
                best
            );
        }
        assert_eq!(
            book.traverse_times
                .iter()
                .map(|t| t.seconds)
                .collect::<Vec<_>>(),
            [54, 55, 68, 96, 99]
        );
    }
}
