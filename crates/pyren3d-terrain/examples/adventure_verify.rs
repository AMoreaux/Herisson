//! Trusted, local replay worker for the first V1 segment. The host supplies
//! the online journal and its attempt ID, never a user's edited checkpoint.
//! Rebuild every movement and time from the authorised start, controls,
//! topology and reference weather. Any other version or route fails closed.
use pyren3d_terrain::{
    aventure::{self, pack::Pack, Journey},
    aventure_atlas::{
        distance,
        records::{Reading, PARKING, TRAILHEAD, TRAILHEAD_POS},
        Atlas, Book, FIRST_HUT,
    },
    discover::{
        graph::{Graph, WayInput},
        network::routable,
    },
    physio::{
        materiel::{step_allowed, Ground},
        model::{m_tech, Conditions, Surface},
        params::Params,
    },
    sortie::sim::{ManualInput, SimWeather},
    weather::{ScenarioId, Source},
    *,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{collections::HashMap, fs, io};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Journal {
    attempt: String,
    start: u64,
    rules: u8,
    terrain: String,
    from: String,
    to: String,
    // Changes in simulated seconds. Zero effort means standing still.
    controls: Vec<[u32; 2]>,
    // Required controls recorded live by the server, in order.
    checks: Vec<String>,
}

fn verify(j: Journal) -> Result<Value, String> {
    if j.rules != 1
        || j.terrain != "maladeta-4"
        || !matches!(j.from.as_str(), PARKING | TRAILHEAD)
        || j.to != FIRST_HUT
        || j.attempt.is_empty()
        || j.controls.first().is_none_or(|c| c[0] != 0)
        || j.controls.windows(2).any(|p| p[1][0] <= p[0][0])
        || j.controls.iter().any(|c| c[1] > 100)
        || j.checks != [j.from.as_str(), FIRST_HUT]
    {
        return Err("unattested start, controls or checkpoints".into());
    }
    let dir = "data/tiles/maladeta";
    let index: TileIndex =
        serde_json::from_slice(&fs::read(format!("{dir}/index.json")).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
    let mut layout = index.layout();
    layout.max_level = 4;
    let bounds = AreaBounds::for_layout(&layout, index.bounds_wgs84);
    let mut tiles = HashMap::new();
    for level in 0..=4 {
        for x in 0..1 << level {
            for y in 0..1 << level {
                let key = TileId { level, x, y };
                let bytes = fs::read(format!("{dir}/{key}.u16")).map_err(|e| e.to_string())?;
                tiles.insert(
                    key,
                    decode_u16_le(&bytes, (layout.segments as usize + 1).pow(2))
                        .map_err(|e| e.to_string())?,
                );
            }
        }
    }
    let height = |x, y| ground_height(&layout, &tiles, x, y).map(f64::from);
    let z = |p: [f64; 2]| height(p[0], p[1]).ok_or("missing height");
    let xy = |lon, lat| {
        let (x, y) = layout.projection.to_local(lon, lat);
        [x, y]
    };
    let huts = parse_refuges(include_str!("../../pyren3d-viewer/assets/refuges.geojson"))?;
    let atlas = Atlas::build(&layout.projection, &bounds, &[], &huts, &[], |p| z(p).ok());
    let start = if j.from == TRAILHEAD {
        TRAILHEAD_POS
    } else {
        xy(0.64547, 42.6805)
    };
    let goal = atlas.get(FIRST_HUT).ok_or("missing hut")?.xy;
    let trails = parse_trails(include_str!("../../pyren3d-viewer/assets/trails.geojson"))?;
    let lines: Vec<Vec<_>> = trails
        .iter()
        .map(|t| t.coords.iter().map(|&(x, y)| xy(x, y)).collect())
        .collect();
    let ways: Vec<_> = trails
        .iter()
        .zip(&lines)
        .enumerate()
        .filter(|(_, (t, _))| routable(&t.highway))
        .map(|(way, (t, points))| WayInput {
            way,
            points,
            difficulty: t.difficulty,
        })
        .collect();
    let params = Params::v1();
    let graph = Graph::build(&ways, height, |_, _| Surface::Normal, params);
    let path = graph
        .gps(
            start,
            goal,
            params.destination.rayon_hors_sentier_m,
            |line, _| line.iter().all(|p| bounds.contains(p[0], p[1])),
        )
        .ok_or("unreachable segment")?;
    let mut d = vec![0.];
    for points in path.windows(2) {
        d.push(d.last().unwrap() + distance(points[0], points[1]));
    }
    let at = |m: f64| {
        let i = d.partition_point(|&v| v <= m);
        if i >= path.len() {
            return goal;
        }
        let u = (m - d[i - 1]) / (d[i] - d[i - 1]);
        std::array::from_fn(|k| path[i - 1][k] + u * (path[i][k] - path[i - 1][k]))
    };
    let v = ScenarioId::Chaud.scenario().values;
    let scenario = SimWeather::Fixed {
        values: v,
        source: Source::Scenario(ScenarioId::Chaud),
    };
    let mut run = aventure::start(
        [start[0], start[1], z(start)?],
        j.start as f64,
        scenario.clone(),
    );
    let mut journey = Journey::default();
    let mut pack = Pack::default();
    let mut book = Book::default();
    let mut covered = 0.;
    let mut control = 0;
    for t in 0..7200_u32 {
        if j.controls.get(control + 1).is_some_and(|c| c[0] == t) {
            control += 1;
        }
        let intensity = j.controls[control][1] as u8;
        run.rt.control.set_intensity(intensity.max(1));
        let now = j.start as f64 + f64::from(t) / aventure::SPEED;
        aventure::refresh(&mut run, now, scenario.clone());
        journey.prepare(&mut run, pack.light(), 1);
        if journey.waiting() {
            // The starter replay's fixed incident policy never uses supplies.
            let incident = journey.incident();
            let response = incident["choices"]
                .as_array()
                .and_then(|choices| choices.iter().find(|c| c["item"].is_null()))
                .and_then(|c| c["id"].as_str())
                .ok_or("missing event response")?;
            journey.decide(&mut run, &mut pack, response)?;
        }
        let here = at(covered);
        let h = z(here)?;
        let slope = (z(at(covered + 10.))? - h) / 10.;
        let surface = Surface::Normal;
        let conditions = Conditions {
            slope,
            altitude_m: h,
            moving: true,
            m_tech: m_tech(params, Some(Difficulty::Unrated), surface),
        };
        let speed = if intensity == 0 || journey.stopped(&run) {
            0.
        } else {
            run.rt
                .movement_probe(run.rt.effort(false).0, conditions)
                .speed_mps
                .min(run.light_cap_mps.unwrap_or(f64::INFINITY))
        };
        let moved_m = speed.min(d.last().unwrap() - covered).max(0.);
        covered += moved_m;
        let pos = at(covered);
        let ground = Ground {
            theta_deg: slope.atan().abs().to_degrees(),
            ..Default::default()
        };
        if journey.blocked(&run, here, pos).is_some()
            || !step_allowed(
                &run.gear_eval(run.manual_ground.unwrap_or_default(), h),
                &run.gear_eval(ground, z(pos)?),
            )
        {
            return Err("route blocked".into());
        }
        run.manual_ground = Some(ground);
        let out = journey.step(
            &mut run,
            ManualInput {
                pos: [pos[0], pos[1], z(pos)?],
                moved_m,
                slope,
                surface,
                difficulty: Some(Difficulty::Unrated),
                boost: false,
            },
        );
        if out.frame.is_none() || run.clock_s != t + 1 {
            return Err("invalid step".into());
        }
        let wx = run.wx_now().ok_or("missing weather")?.wx(z(pos)?);
        book.records.tick(Reading {
            trip: &j.attempt,
            origin: None,
            pos,
            start,
            clock: run.clock_s,
            now: now as u64,
            distance: run.rt.session.distance_m,
            ascent: run.rt.session.ascent_m,
            pack_g: pack.mass_g(),
            team: 1,
            weather: Some((wx.t_c, v.wind_kmh, v.rain_mm_h > 0., v.snowfall_cm_h > 0.)),
            snow: Some(wx.fresh_snow),
            day: journey.ambient() >= 0.55,
        });
        if moved_m > 0. {
            book.walk(&atlas, pos, run.clock_s, |p| z(p).ok(), |_| true);
        }
        if book.shelter.as_deref() == Some(FIRST_HUT) {
            if control + 1 != j.controls.len() {
                return Err("inputs after finish".into());
            }
            let raw = serde_json::to_value(&book.records).map_err(|e| e.to_string())?;
            let result = raw["results"]
                .as_array()
                .and_then(|rows| {
                    rows.iter()
                        .find(|r| r["from"] == j.from && r["to"] == FIRST_HUT)
                })
                .ok_or("missing validated arrival")?;
            return Ok(
                json!({"result":result,"rules":j.rules,"terrain":j.terrain,"checks":j.checks,
                "catalogue":catalogue::bundled().revision,"weather":"chaud","start":"fresh-v1",
                "members":1,"ticks":run.clock_s}),
            );
        }
    }
    Err("no arrival".into())
}

fn main() -> Result<(), String> {
    let journal = serde_json::from_reader(io::stdin().lock()).map_err(|e| e.to_string())?;
    println!("{}", verify(journal)?);
    Ok(())
}
