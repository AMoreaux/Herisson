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
            // At low effort on rock, more elapsed seconds don't mean
            // more forearm recruitment. Ice and cable stay grip-intensive.
            let intensity = run.rt.control.demand().unwrap_or(0.65);
            let recruitment = if matches!(first.technique, Technique::EquippedRock) {
                (intensity / 0.65).min(1.).powi(2)
            } else {
                1.
            };
            let endurance = (fresh * recruitment / 1100.).min(1.6);
            // After a walk, fresh arms still have most of their fatigue
            // ahead. After a repeat climb it is already in the current pace.
            let fatigue = run.rt.visible_fatigue();
            // The axe also recruits the arms during the approach to ice.
            let prior_load = if matches!(first.technique, Technique::SteepIce) {
                fatigue.legs + fatigue.arms
            } else {
                fatigue.legs
            };
            let approach = (0.5 * prior_load * (1. - fatigue.arms) * capacity).min(0.20);
            base * (1. + endurance * capacity) * (1. + approach)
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
            "school":first.school,"schoolKit":first.school && self.school_kit,
            "equipped":first.equipped(run,pack,self)}),
        )
    }

    // Reject graph connectors that cut across the inner wall even when both
    // endpoints are outside it. Leave room to walk up to either entrance.
    pub fn wall_filter(id: &str) -> Option<impl Fn(&[[f64; 2]]) -> bool> {
        let path = pitches(id)?;
        let xy = |p: [f64; 3]| [p[0], p[1]];
        let start = xy(path.first()?.start);
        let end = xy(path.last()?.end);
        let dist = |a: [f64; 2], b: [f64; 2]| (a[0] - b[0]).hypot(a[1] - b[1]);
        let mut points = Vec::new();
        let mut min = start;
        let mut max = start;
        for pitch in path {
            let a = xy(pitch.start);
            let b = xy(pitch.end);
            for k in 0..2 {
                min[k] = min[k].min(b[k]);
                max[k] = max[k].max(b[k]);
            }
            let n = dist(a, b).ceil().max(1.) as usize;
            for i in 0..n {
                let t = i as f64 / n as f64;
                let p = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
                if dist(p, start) >= 4. && dist(p, end) >= 4. {
                    points.push(p);
                }
            }
        }
        // A* can visit many edges. Discard distant segments before checking
        // the one-metre samples, which are computed once per route request.
        Some(move |line: &[[f64; 2]]| {
            line.windows(2).all(|w| {
                if (0..2).any(|k| {
                    w[0][k].max(w[1][k]) < min[k] - 2. || w[0][k].min(w[1][k]) > max[k] + 2.
                }) {
                    return true;
                }
                let [x, y] = w[0];
                let (dx, dy) = (w[1][0] - x, w[1][1] - y);
                points.iter().all(|p| {
                    let u = (((p[0] - x) * dx + (p[1] - y) * dy) / (dx * dx + dy * dy).max(1e-9))
                        .clamp(0., 1.);
                    dist(*p, [x + u * dx, y + u * dy]) > 2.
                })
            })
        })
    }
}

#[test]
fn no_shortcut_through_the_wall() {
    let a = Journey::wall_target("dalles", false).unwrap();
    let b = Journey::wall_target("dalles", true).unwrap();
    let clear = Journey::wall_filter("dalles").unwrap();
    assert!(!clear(&[a, b]));
    assert!(!clear(&[
        [a[0] - 10., a[1] - 25.],
        [a[0] - 10., a[1] + 25.]
    ]));
    assert!(clear(&[a, [a[0], a[1] + 25.], [b[0], b[1] + 25.], b]));
    assert!(Journey::wall_target("inconnu", true).is_none());
}
