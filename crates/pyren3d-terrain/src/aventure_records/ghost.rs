use super::*;
use crate::trail_mode::replay::catmull_rom;

pub(super) fn distance(a: Point, b: Point) -> f64 {
    (f64::from(a[0]) - f64::from(b[0])).hypot(f64::from(a[1]) - f64::from(b[1])) / 10.
}

fn sample(trace: &[Point], t: u32) -> Option<[f64; 4]> {
    let i = trace.partition_point(|p| p[2] < t as i32).max(1);
    let p = *trace.get(i - 1)?;
    let q = *trace.get(i)?;
    let dt = f64::from(q[2]) - f64::from(p[2]);
    if dt <= 0. {
        return None;
    }
    let u = ((f64::from(t) - f64::from(p[2])) / dt).clamp(0., 1.);
    let prev = trace[i.saturating_sub(2)];
    let next = *trace.get(i + 1).unwrap_or(&q);
    let coord = |k: usize| {
        let a = f64::from(p[k]);
        let b = f64::from(q[k]);
        catmull_rom(f64::from(prev[k]), a, b, f64::from(next[k]), u).clamp(a.min(b), a.max(b)) / 10.
    };
    let heading = (f64::from(q[0]) - f64::from(p[0]))
        .atan2(f64::from(q[1]) - f64::from(p[1]))
        .to_degrees();
    Some([coord(0), coord(1), heading, distance(p, q) / dt])
}

impl Records {
    pub fn select(&mut self, v: &Value) -> Result<(), &'static str> {
        let id = v["id"].as_str().ok_or("Fantôme indisponible.")?;
        if id.is_empty() {
            self.selected = None;
            self.public = None;
            return Ok(());
        }
        if let Some(data) = v.get("public") {
            let trace: Vec<Point> =
                serde_json::from_value(data["trace"].clone()).map_err(|_| "Trace illisible.")?;
            let from = data["from"].as_str().ok_or("Départ absent.")?;
            let to = data["to"].as_str().ok_or("Arrivée absente.")?;
            if from.is_empty()
                || to.is_empty()
                || trace.len() < 2
                || trace.len() > 50_000
                || trace[0][2] != 0
                || from == to
                || trace
                    .windows(2)
                    .any(|p| p[1][2] <= p[0][2] || distance(p[0], p[1]) > 120.)
            {
                return Err("Trace illisible.");
            }
            self.public = Some(Attempt {
                id: id.to_owned(),
                from: from.to_owned(),
                to: to.to_owned(),
                kind: if data["kind"] == "summit" {
                    "summit"
                } else {
                    "segment"
                }
                .into(),
                start_name: data["startName"].as_str().unwrap_or_default().into(),
                finish_name: data["finishName"].as_str().unwrap_or_default().into(),
                seconds: trace.last().unwrap()[2] as u32,
                trace,
                ..Default::default()
            });
        } else if self
            .results
            .iter()
            .any(|r| r.id == id && r.kind != "endurance" && r.trace.len() > 1)
        {
            self.public = None;
        } else {
            return Err("Fantôme indisponible.");
        }
        self.selected = Some(id.to_owned());
        Ok(())
    }

    pub(super) fn reference(&self) -> Option<&Attempt> {
        let id = self.selected.as_deref()?;
        self.public
            .as_ref()
            .filter(|r| r.id == id)
            .or_else(|| self.results.iter().find(|r| r.id == id))
    }

    fn race(&self) -> Option<(&Attempt, &Leg)> {
        let reference = self.reference()?;
        // Crossing a hut ends a segment but can leave a summit approach
        // from the same origin in progress. Never extend the former.
        let running = if reference.kind == "summit" {
            &self.climb
        } else {
            &self.segment
        }
        .as_ref()
        .filter(|leg| leg.row.from == reference.from && !leg.invalid)?;
        Some((reference, running))
    }

    pub fn ghost(&self) -> Option<[f64; 4]> {
        let (r, leg) = self.race()?;
        sample(&r.trace, leg.row.seconds)
    }

    pub fn gap(&self) -> Option<String> {
        let (r, leg) = self.race()?;
        let Some(delta) = common_gap(&r.trace, leg.last) else {
            return Some("Voies différentes".into());
        };
        Some(match delta.cmp(&0) {
            std::cmp::Ordering::Equal => "À égalité".into(),
            std::cmp::Ordering::Greater => format!("{delta} s d’avance"),
            std::cmp::Ordering::Less => format!("{} s de retard", -delta),
        })
    }
}

// Project onto the reference polyline for the split only. The renderer
// keeps its original time-based interpolation and the stored trace is untouched.
fn common_gap(trace: &[Point], current: Point) -> Option<i64> {
    let mut best: Option<(f64, i64)> = None;
    for pair in trace.windows(2) {
        let [x, y, t] = current.map(f64::from);
        let [ax, ay, start] = pair[0].map(f64::from);
        let [bx, by, end] = pair[1].map(f64::from);
        let (dx, dy) = (bx - ax, by - ay);
        let len_sq = dx * dx + dy * dy;
        let u = if len_sq > 0. {
            (((x - ax) * dx + (y - ay) * dy) / len_sq).clamp(0., 1.)
        } else if end > start {
            ((t - start) / (end - start)).clamp(0., 1.)
        } else {
            0.
        };
        let dist = (x - ax - u * dx).powi(2) + (y - ay - u * dy).powi(2);
        if dist > 150. * 150. {
            continue;
        }
        let delta = (start + u * (end - start) - t).round() as i64;
        if best.is_none_or(|(d, s)| dist < d || (dist == d && delta.abs() < s.abs())) {
            best = Some((dist, delta));
        }
    }
    best.map(|(_, delta)| delta)
}
