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
            if trace.len() < 2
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
                seconds: trace.last().unwrap()[2] as u32,
                trace,
                ..Default::default()
            });
        } else if self.results.iter().any(|r| r.id == id && r.trace.len() > 1) {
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
        let running = [self.segment.as_ref(), self.climb.as_ref()]
            .into_iter()
            .flatten()
            .find(|leg| leg.row.from == reference.from && !leg.invalid)?;
        Some((reference, running))
    }

    pub fn ghost(&self) -> Option<[f64; 4]> {
        let (r, leg) = self.race()?;
        sample(&r.trace, leg.row.seconds)
    }

    pub fn gap(&self) -> Option<String> {
        let (r, leg) = self.race()?;
        let previous = r
            .trace
            .iter()
            .filter(|p| distance(**p, leg.last) <= 15.)
            .min_by(|p, q| distance(**p, leg.last).total_cmp(&distance(**q, leg.last)));
        let Some(at) = previous else {
            return Some("Voies différentes".into());
        };
        let delta = i64::from(at[2]) - i64::from(leg.row.seconds);
        Some(match delta.cmp(&0) {
            std::cmp::Ordering::Equal => "À égalité".into(),
            std::cmp::Ordering::Greater => format!("{delta} s d’avance"),
            std::cmp::Ordering::Less => format!("{} s de retard", -delta),
        })
    }
}
