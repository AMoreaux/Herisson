//! Personal records. Only the passport's committed physical arrivals may
//! finish a leg. Private traces are never a proof for public rankings.
use super::Site;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[path = "aventure_records/ghost.rs"]
mod ghost;
#[cfg(test)]
#[path = "aventure_records/tests.rs"]
mod tests;

/// Start by the camper in the northwest car park.
pub const HOSPICE: &str = "start:hospice-france";
pub const HOSPICE_ANCHOR: [f64; 2] = [3274.3175, 6791.5829];
pub const HOSPICE_DOOR: (f64, f64) = (-11.8414, -5.839);
const fn offset(x: f64, z: f64) -> [f64; 2] {
    [HOSPICE_ANCHOR[0] + x, HOSPICE_ANCHOR[1] + z]
}
/// IGN orthophoto, in metres relative to the OSM anchor. Shared by the
/// road mesh, first walk, snow exception and headless simulation.
pub const HOSPICE_ACCESS: [[f64; 2]; 9] = [
    offset(-86., 27.),
    offset(-75., 24.),
    offset(-70., 24.),
    offset(-65., 21.5),
    offset(-46.1, -1.),
    offset(-37.9, -8.8),
    offset(-22.1, -15.),
    offset(-14., -16.5),
    offset(HOSPICE_DOOR.0, HOSPICE_DOOR.1),
];
pub const HOSPICE_POS: [f64; 2] = HOSPICE_ACCESS[0];

/// Rejoin the driveway from the closest segment, even after interrupting the walk.
pub fn hospice_line(p: [f64; 2]) -> Option<Vec<[f64; 2]>> {
    let (i, join, d) = HOSPICE_ACCESS
        .windows(2)
        .enumerate()
        .map(|(i, w)| {
            let join = super::nearest(p, w[0], w[1]);
            (i, join, super::distance(p, join))
        })
        .min_by(|a, b| a.2.total_cmp(&b.2))?;
    if d > 10. {
        return None;
    }
    let mut line = vec![p];
    if d > 1. {
        line.push(join);
    }
    line.extend_from_slice(&HOSPICE_ACCESS[i + 1..]);
    Some(line)
}

pub const PARKING: &str = "parking:way/1530149422";
pub const TRAILHEAD: &str = "start:besurta-sentier";
pub const TRAILHEAD_POS: [f64; 2] = [2964.7147, 1871.2537];

// Separate timing line on the final marked bend. Keep historic starts and
// their ghosts intact. The bend is outside the refuge's 40 m exit radius.
pub const FINAL_BEND: &str = "start:rencluse-virage";
pub const FINAL_BEND_POS: [f64; 2] = [2986.0438, 1060.8724];

/// OSM parking way/1530149422, distinct from the nearby cabin.
pub fn parking_position(projection: &crate::LocalProjection) -> [f64; 2] {
    let (x, y) = projection.to_local(0.64547, 42.6805);
    [x, y]
}

pub fn start_line(pos: [f64; 2]) -> Option<(&'static str, &'static str)> {
    if super::distance(pos, HOSPICE_POS) <= 5.1 {
        Some((HOSPICE, "Hospice de France"))
    } else if super::distance(pos, FINAL_BEND_POS) <= 5. {
        Some((FINAL_BEND, "Dernier virage de La Rencluse"))
    } else if super::distance(pos, TRAILHEAD_POS) <= 5. {
        Some((TRAILHEAD, "Sentier de La Rencluse"))
    } else if super::distance(pos, [2498.2, 2277.3]) <= 5. {
        Some((PARKING, "La Besurta"))
    } else {
        None
    }
}
type Point = [i32; 3]; // local decimetres and simulated seconds relative to the start

#[derive(Clone, Debug)]
pub struct Reading<'a> {
    pub trip: &'a str,
    pub origin: Option<(&'a str, &'a str)>,
    pub pos: [f64; 2],
    pub start: [f64; 2],
    pub clock: u32,
    pub now: u64,
    pub distance: f64,
    pub ascent: f64,
    pub pack_g: u32,
    pub team: u8,
    pub weather: Option<(f64, f64, bool, bool)>, // °C, km/h, rain, snowfall
    pub snow: Option<bool>,
    pub day: bool,
}

#[derive(Default, Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Conditions {
    temperature: Option<[f64; 2]>,
    wind: Option<[f64; 2]>,
    weather: u8, // dry 1, rain 2, snowfall 4
    light: u8,   // day 1, night 2
    partial: bool,
    snow_m: f64,
    unknown_m: f64,
    team: u8,
    changed: bool,
}

#[derive(Default, Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Attempt {
    id: String,
    from: String,
    start_name: String,
    to: String,
    finish_name: String,
    kind: String,
    via: Vec<String>,
    route: Vec<String>,
    at: u64,
    pack_g: u32,
    seconds: u32,
    metres: f64,
    ascent: f64,
    conditions: Conditions,
    trace: Vec<Point>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
struct Leg {
    row: Attempt,
    start_s: u32,
    start_m: f64,
    start_up: f64,
    last: Point,
    moving: bool,
    invalid: bool,
}

#[derive(Default, Clone, Debug, Serialize, Deserialize)]
#[serde(default)]
pub struct Records {
    results: Vec<Attempt>,
    segment: Option<Leg>,
    climb: Option<Leg>,
    endurance: Option<Leg>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    mixed: bool,
    longest: f64,
    highest: f64,
    cursor: Option<Cursor>,
    selected: Option<String>,
    #[serde(skip)]
    public: Option<Attempt>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Cursor {
    trip: String,
    pos: Point,
    now: u64,
    distance: f64,
    ascent: f64,
    pack_g: u32,
    team: u8,
}

fn point(pos: [f64; 2], clock: u32) -> Point {
    [
        (pos[0] * 10.).round() as i32,
        (pos[1] * 10.).round() as i32,
        clock as i32,
    ]
}

fn span(span: &mut Option<[f64; 2]>, value: f64) {
    let v = span.get_or_insert([value, value]);
    v[0] = v[0].min(value);
    v[1] = v[1].max(value);
}

impl Leg {
    fn new(cursor: &Cursor, id: &str, name: &str) -> Self {
        let [x, y, t] = cursor.pos;
        Self {
            row: Attempt {
                from: id.to_owned(),
                start_name: name.to_owned(),
                at: cursor.now,
                pack_g: cursor.pack_g,
                trace: vec![[x, y, 0]],
                ..Default::default()
            },
            start_s: t as u32,
            start_m: cursor.distance,
            start_up: cursor.ascent,
            last: [x, y, 0],
            ..Default::default()
        }
    }

    fn observe(&mut self, r: &Reading<'_>) {
        let a = &mut self.row;
        let elapsed = r.clock.saturating_sub(self.start_s);
        if elapsed <= a.seconds {
            return;
        }
        let p = point(r.pos, elapsed);
        let advanced = r.distance - self.start_m - a.metres;
        let step = ghost::distance(self.last, p);
        // A discontinuity, a missing moving sample or a relocation cannot
        // close a personal record. Stops and rests do count on the clock.
        self.invalid |= advanced < -0.01
            || step > advanced + 1.
            || advanced > 30.
            || (elapsed > a.seconds + 1 && step > 1.);
        let moving = advanced > 0.001;
        if moving != self.moving && a.trace.last().is_some_and(|q| q[2] < self.last[2]) {
            a.trace.push(self.last);
        }
        if moving && a.trace.last().is_some_and(|q| ghost::distance(*q, p) >= 8.) {
            a.trace.push(p);
        }
        self.moving = moving;
        self.last = p;
        a.seconds = elapsed;
        a.metres = r.distance - self.start_m;
        a.ascent = (r.ascent - self.start_up).max(0.);
        let c = &mut a.conditions;
        if c.team == 0 {
            c.team = r.team;
        }
        c.changed |= c.team != r.team;
        c.light |= if r.day { 1 } else { 2 };
        if let Some((temp, wind, rain, snow)) = r.weather {
            span(&mut c.temperature, temp);
            span(&mut c.wind, wind);
            c.weather |= if rain || snow {
                u8::from(rain) * 2 + u8::from(snow) * 4
            } else {
                1
            };
        } else {
            c.partial = true;
        }
        match r.snow {
            Some(true) => c.snow_m += advanced.max(0.),
            None => c.unknown_m += advanced.max(0.),
            _ => {}
        }
    }

    fn finish(self, site: &Site, cursor: &Cursor, kind: &str) -> Option<Attempt> {
        self.complete(&site.id, &site.name, cursor, kind)
    }

    fn complete(mut self, id: &str, name: &str, cursor: &Cursor, kind: &str) -> Option<Attempt> {
        let a = &mut self.row;
        if self.invalid || a.from == id || a.metres < 1. || a.seconds == 0 {
            return None;
        }
        a.id = format!(
            "{}:{}:{}:{}",
            cursor.trip, self.start_s, cursor.pos[2], kind
        );
        a.kind = kind.to_owned();
        a.to = id.to_owned();
        a.finish_name = name.to_owned();
        if a.trace.last().is_some_and(|q| q[2] < self.last[2]) {
            a.trace.push(self.last);
        }
        Some(self.row)
    }
}

impl Records {
    /// Only ticks actually committed by Journey::rest_frame. Pausing the
    /// game, waiting for the network or omitting movement samples is not rest.
    pub fn rest(&mut self, ticks: u32) {
        if ticks == 0 {
            return;
        }
        let Some(cursor) = &mut self.cursor else {
            return;
        };
        let elapsed = i32::try_from(ticks).unwrap_or(i32::MAX);
        cursor.pos[2] = cursor.pos[2].saturating_add(elapsed);
        for leg in [&mut self.segment, &mut self.climb, &mut self.endurance]
            .into_iter()
            .flatten()
        {
            if leg.moving && leg.row.trace.last().is_some_and(|p| p[2] < leg.last[2]) {
                leg.row.trace.push(leg.last);
            }
            leg.moving = false;
            leg.last[2] = leg.last[2].saturating_add(elapsed);
            leg.row.seconds = leg.row.seconds.saturating_add(ticks);
        }
    }

    /// Exactly one reading per simulated second, before the accepted visit.
    pub fn tick(&mut self, r: Reading<'_>) {
        if let Some(last) = &self.cursor {
            if last.trip == r.trip && last.pos[2] >= r.clock as i32 {
                return;
            }
            if last.trip != r.trip {
                self.climb = None;
                self.segment = None;
                self.endurance = None;
            }
        }
        let mut cursor = Cursor {
            trip: r.trip.to_owned(),
            pos: point(r.pos, r.clock),
            now: r.now,
            distance: r.distance,
            ascent: r.ascent,
            pack_g: r.pack_g,
            team: r.team,
        };
        let first_step = r.clock == 1
            || self
                .cursor
                .as_ref()
                .is_some_and(|previous| previous.trip == r.trip && previous.distance == 0.);
        if !self.mixed && self.segment.is_none() && first_step && r.distance > 0. {
            let Some((id, name)) = r.origin.or_else(|| start_line(r.start)) else {
                self.cursor = Some(cursor);
                return;
            };
            cursor.pos = point(r.start, r.clock.saturating_sub(1));
            cursor.distance = 0.;
            cursor.ascent = 0.;
            self.segment = Some(Leg::new(&cursor, id, name));
            self.climb = self.segment.clone();
            self.endurance = self.segment.clone();
            cursor.pos = point(r.pos, r.clock);
            cursor.distance = r.distance;
            cursor.ascent = r.ascent;
        }
        for leg in [&mut self.segment, &mut self.climb, &mut self.endurance]
            .into_iter()
            .flatten()
        {
            leg.observe(&r);
        }
        self.cursor = Some(cursor);
    }

    pub(super) fn arrived(&mut self, site: &Site, second: u32) {
        let Some(cursor) = &self.cursor else { return };
        if cursor.pos[2] != second as i32 || !matches!(site.family, "sommet" | "col" | "refuge") {
            return;
        }
        if self
            .segment
            .as_ref()
            .is_some_and(|leg| leg.row.from == site.id)
        {
            return;
        }
        let next = Leg::new(cursor, &site.id, &site.name);
        if let Some(outing) = &mut self.endurance {
            outing.row.via.push(site.id.clone());
            outing.row.route.push(site.name.clone());
        }
        let summit = site.family == "sommet";
        let segment = self.segment.replace(next.clone());
        if let Some(leg) = segment {
            let same = summit
                && self
                    .climb
                    .as_ref()
                    .is_some_and(|a| a.start_s == leg.start_s);
            if !same {
                self.results.extend(leg.finish(site, cursor, "segment"));
            }
        }
        if summit {
            if let Some(leg) = self.climb.take() {
                self.results.extend(leg.finish(site, cursor, "summit"));
            }
        } else if let Some(climb) = &mut self.climb {
            if climb.row.from != site.id {
                climb.row.via.push(site.id.clone());
                climb.row.route.push(site.name.clone());
            }
        } else if site.family == "refuge" {
            self.climb = Some(next);
        }
    }

    pub(super) fn break_for_flight(&mut self) {
        self.close(true, 0., 0.);
        self.mixed = true;
    }

    pub fn close(&mut self, assisted: bool, distance_m: f64, ascent_m: f64) {
        let mixed = std::mem::take(&mut self.mixed);
        let outing = self.endurance.take();
        if !assisted {
            if let (Some(mut leg), Some(cursor)) = (outing, &self.cursor) {
                let (id, name) = match &self.segment {
                    Some(end)
                        if end.row.from != leg.row.from
                            && end.row.metres < 1.
                            && leg.row.via.last() == Some(&end.row.from) =>
                    {
                        leg.row.via.pop();
                        leg.row.route.pop();
                        (end.row.from.as_str(), end.row.start_name.as_str())
                    }
                    _ => ("expedition:end", "Fin d’expédition"),
                };
                self.results
                    .extend(leg.complete(id, name, cursor, "endurance"));
            }
        }
        self.segment = None;
        self.climb = None;
        self.cursor = None;
        if !assisted && !mixed {
            self.longest = self.longest.max(distance_m);
            self.highest = self.highest.max(ascent_m);
        }
    }

    /// Trusted replay worker only. Consume completed legs once, leaving the
    /// active segment, summit approach and full expedition intact.
    pub fn take_results(&mut self) -> Value {
        json!(std::mem::take(&mut self.results))
    }

    pub fn view(&self) -> Value {
        let rows: Vec<_> = self
            .results
            .iter()
            .map(|r| {
                json!({
                    "id":r.id,"kind":r.kind,"from":r.from,"to":r.to,
                    "startName":r.start_name,"finishName":r.finish_name,"seconds":r.seconds,
                    "metres":r.metres,"ascent":r.ascent,"via":r.via,"route":r.route,"at":r.at,
                    "conditions":r.conditions,"packG":r.pack_g,"ghost":r.kind!="endurance" && r.trace.len()>1,
                })
            })
            .collect();
        let origin = self.climb.as_ref().map(|l| &l.row.from);
        json!({"origin":origin,"attempts":rows,"longest":self.longest,"highest":self.highest,
            "selected":self.reference().map(|r|&r.id),"gap":self.gap(),
            "reference":self.reference().map(|r|json!({"from":r.from,"to":r.to,
                "startName":r.start_name,"finishName":r.finish_name,"seconds":r.seconds}))})
    }
}
