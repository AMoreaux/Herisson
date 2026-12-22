//! Route cards share the committed geometry and pace. No ticks, draws or awards.
use super::*;
use crate::aventure::climbing::distance;

fn pitches(id: &str) -> Option<Vec<Pitch>> {
    if id == "sacs" {
        return Some(Journey::sacs_pitches());
    }
    let (route, r) = ROUTES.iter().enumerate().find(|(_, r)| r.id == id)?;
    Some(
        (0..r.anchors.len() - 1)
            .map(|edge| {
                Wall {
                    route,
                    edge,
                    entry: r.anchors[0],
                    from_top: false,
                    action: Climb,
                }
                .pitch()
            })
            .collect(),
    )
}

impl Journey {
    pub fn wall_target(id: &str, bypass: bool) -> Option<[f64; 2]> {
        let path = pitches(id)?;
        let p = if bypass {
            path.last()?.end
        } else {
            path.first()?.start
        };
        Some([p[0], p[1]])
    }
    pub fn wall_plan(&self, run: &Sortie, pack: &Pack, id: &str) -> Option<Value> {
        let path = pitches(id)?;
        let first = path.first()?;
        let mut length = 0.;
        let mut gain = 0.;
        let mut seconds = Some(0.);
        for p in &path {
            let m = distance(p.start, p.end);
            length += m;
            gain += (p.end[2] - p.start[2]).max(0.);
            seconds = seconds.and_then(|total| {
                let speed = p.pace(run, pack, self).ok()?.0;
                (speed > 0.).then(|| total + (m / speed).ceil())
            });
        }
        // Fit to uninterrupted reference traversals at 65% effort. Bound the
        // endurance correction and discount fatigue already included in pace.
        // Never run thousands of physiology ticks on the map UI thread.
        let seconds = seconds.map(|base| {
            let capacity = Pitch::capacity(run);
            let fresh = base * capacity;
            let endurance = (fresh / 1100.).min(1.6);
            base * (1. + endurance * capacity)
        });
        let closure = if self.environment.storm {
            Some("Accès fermé par la météo")
        } else if matches!(first.technique, Technique::SteepIce) {
            self.environment.ice_closure(first.start[2])
        } else {
            None
        };
        Some(
            json!({"length":length.round(),"gain":gain.round(),"seconds":seconds,"closure":closure,
            "equipped":first.equipped(run,pack)}),
        )
    }

    // Reject graph connectors that cut across the inner wall even when both
    // endpoints are outside it. Leave room to walk up to either entrance.
    pub fn avoids_wall(id: &str, line: &[[f64; 2]]) -> bool {
        let Some(path) = pitches(id) else {
            return false;
        };
        let xy = |p: [f64; 3]| [p[0], p[1]];
        let start = xy(path[0].start);
        let end = xy(path.last().unwrap().end);
        let dist = |a: [f64; 2], b: [f64; 2]| (a[0] - b[0]).hypot(a[1] - b[1]);
        line.len() > 1
            && path.iter().all(|pitch| {
                let a = xy(pitch.start);
                let b = xy(pitch.end);
                let n = dist(a, b).ceil().max(1.) as usize;
                (0..=n).all(|i| {
                    let t = i as f64 / n as f64;
                    let p = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
                    dist(p, start) < 4.
                        || dist(p, end) < 4.
                        || line.windows(2).all(|w| {
                            let [x, y] = w[0];
                            let (dx, dy) = (w[1][0] - x, w[1][1] - y);
                            let u = (((p[0] - x) * dx + (p[1] - y) * dy)
                                / (dx * dx + dy * dy).max(1e-9))
                            .clamp(0., 1.);
                            dist(p, [x + u * dx, y + u * dy]) > 2.
                        })
                })
            })
    }
}

#[test]
fn no_shortcut_through_the_wall() {
    let a = Journey::wall_target("dalles", false).unwrap();
    let b = Journey::wall_target("dalles", true).unwrap();
    assert!(!Journey::avoids_wall("dalles", &[a, b]));
    assert!(Journey::avoids_wall(
        "dalles",
        &[a, [a[0], a[1] + 25.], [b[0], b[1] + 25.], b]
    ));
    assert!(Journey::wall_target("inconnu", true).is_none());
}
