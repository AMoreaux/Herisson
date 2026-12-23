//! Traverses are replayed across outings. Only the server's movement
//! counters and accepted passport arrivals can advance the clock or a gate.
use super::*;
use pyren3d_terrain::aventure_atlas::{traverse_stops, WalkTotals};

#[derive(Serialize, Deserialize)]
pub(super) struct Traverse {
    from: String,
    days: usize,
    start: WalkTotals,
    departure_ms: i64,
    pack_g: u32,
    // One position per validated refuge, in decimetres and active seconds.
    controls: Vec<[i64; 3]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    rope: Option<Rope>,
}

// Server time is used only to compare teammates. Active seconds determine
// the result. Long stops split the coverage required from the tether ledger.
#[derive(Serialize, Deserialize)]
struct Rope {
    team: u8,
    gates: Vec<i64>,
    movement: Vec<[i64; 2]>,
}

impl Traverse {
    pub(super) fn team(&self) -> u8 {
        self.rope.as_ref().map_or(1, |r| r.team)
    }

    pub(super) fn moved(&mut self, ms: i64) {
        let Some(rope) = &mut self.rope else { return };
        match rope.movement.last_mut() {
            Some(window) if ms - window[1] <= 15000 => window[1] = ms,
            _ => rope.movement.push([ms, ms]),
        }
    }
}

fn control(at: Point, seconds: u64) -> [i64; 3] {
    [
        (at[0] * 10.).round() as i64,
        (at[1] * 10.).round() as i64,
        seconds as i64,
    ]
}

impl State {
    pub(super) fn start_traverse(
        &mut self,
        w: &World,
        action: &Value,
        team: u8,
        ms: i64,
    ) -> Result<(), String> {
        let hut = self
            .book
            .shelter_access(&w.atlas, self.at)
            .filter(|s| s.guarded() && action["from"] == s.id)
            .ok_or("Départ de traversée hors refuge.")?;
        let days = action["days"].as_u64().ok_or("Durée manquante.")? as usize;
        traverse_stops(&hut.id, days).ok_or("Traversée inconnue.")?;
        if self.traverse.is_some() {
            return Err("Traversée déjà en cours.".into());
        }
        // A requested category cannot promote an unverified party or
        // silently turn its attempt into a solo result.
        if action.get("team").is_none_or(|value| *value == team) {
            self.traverse = Some(Traverse {
                from: hut.id.clone(),
                days,
                start: self.journey.walk_totals(),
                departure_ms: ms,
                pack_g: self.pack.mass_g(),
                controls: vec![control(self.at, 0)],
                rope: (team > 1).then(|| Rope {
                    team,
                    gates: vec![ms],
                    movement: Vec::new(),
                }),
            });
        }
        Ok(())
    }

    pub(super) fn check_traverse(&mut self, id: &str, ms: i64) {
        let Some(trek) = &mut self.traverse else {
            return;
        };
        let now = self.journey.walk_totals();
        if now.interruptions != trek.start.interruptions {
            self.traverse = None;
            return;
        }
        let next = traverse_stops(&trek.from, trek.days)
            .and_then(|route| route.get(trek.controls.len() - 1));
        if next == Some(&id) {
            if let Some(rope) = &mut trek.rope {
                rope.gates.push(ms);
            }
            trek.controls.push(control(
                self.at,
                now.active_s.saturating_sub(trek.start.active_s),
            ));
        }
    }

    pub(super) fn traverse_result(&mut self, atlas: &Atlas) -> Option<Value> {
        let trek = self.traverse.take_if(|t| t.controls.len() == t.days + 1)?;
        let route = traverse_stops(&trek.from, trek.days)?;
        let (to, via) = route.split_last()?;
        let names = via
            .iter()
            .map(|id| atlas.get(id).map(|site| &site.name))
            .collect::<Option<Vec<_>>>()?;
        let totals = self.journey.walk_totals();
        let seconds = totals.active_s.checked_sub(trek.start.active_s)?;
        if totals.interruptions != trek.start.interruptions
            || seconds == 0
            || trek.controls.windows(2).any(|p| p[0][2] >= p[1][2])
        {
            return None;
        }
        let mut result = json!({
            "kind":"traverse","id":format!("{}:traverse:{}",self.trip,trek.departure_ms),
            "from":trek.from,"to":to,"via":via,"route":names,
            "startName":atlas.get(&trek.from)?.name,"finishName":atlas.get(to)?.name,
            "seconds":seconds,"at":trek.departure_ms/1000,"departureMs":trek.departure_ms,"packG":trek.pack_g,
            "metres":totals.metres.checked_sub(trek.start.metres)?,
            "ascent":totals.up.checked_sub(trek.start.up)?,
            "conditions":{"changed":false,"team":trek.team(),"partial":true},
            "trace":trek.controls
        });
        if let Some(rope) = trek.rope {
            result["gates"] = json!(rope.gates);
            result["movement"] = json!(rope.movement);
        }
        Some(result)
    }
}
