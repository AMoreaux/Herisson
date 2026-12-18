//! Build the lightweight route previews used before the 3D viewer starts.
//! Run from the repository root with the Maladeta tiles present.
use pyren3d_terrain::{
    discover::*,
    physio::{model::Surface, params::Params},
    *,
};
use serde_json::json;
use std::{collections::HashMap, fs};

fn main() {
    let dir = "data/tiles/maladeta";
    let index: TileIndex =
        serde_json::from_slice(&fs::read(format!("{dir}/index.json")).unwrap()).unwrap();
    let layout = index.layout();
    let projection = layout.projection;
    let mut tiles = HashMap::new();
    for level in 0..=layout.max_level {
        for x in 0..1 << level {
            for y in 0..1 << level {
                let id = TileId { level, x, y };
                if index
                    .detail
                    .as_ref()
                    .is_none_or(|d| !d.levels.iter().any(|r| r.level == level) || d.has_tile(id))
                {
                    let bytes = fs::read(format!("{dir}/{id}.u16")).unwrap();
                    tiles.insert(
                        id,
                        decode_u16_le(&bytes, (layout.segments as usize + 1).pow(2)).unwrap(),
                    );
                }
            }
        }
    }
    let height = |x, y| ground_height(&layout, &tiles, x, y).map(f64::from);
    let trails = parse_trails(include_str!("../../pyren3d-viewer/assets/trails.geojson")).unwrap();
    let lines: Vec<Vec<[f64; 2]>> = trails
        .iter()
        .map(|t| {
            t.coords
                .iter()
                .map(|&(lon, lat)| {
                    let (x, y) = projection.to_local(lon, lat);
                    [x, y]
                })
                .collect()
        })
        .collect();
    let ways: Vec<WayInput<'_>> = trails
        .iter()
        .zip(&lines)
        .enumerate()
        .filter(|(_, (t, _))| routable(&t.highway))
        .map(|(i, (t, l))| WayInput {
            way: i,
            points: l,
            difficulty: t.difficulty,
        })
        .collect();
    let refuges =
        parse_refuges(include_str!("../../pyren3d-viewer/assets/refuges.geojson")).unwrap();
    let peaks = peaks_from_geojson(include_str!("../../../data/peaks.geojson")).unwrap();
    let mut places = places_from_refuges(&refuges);
    places.extend(places_from_peaks(&peaks));
    places.extend(
        parse_discover_places(include_str!(
            "../../pyren3d-viewer/assets/discover-places.geojson"
        ))
        .unwrap(),
    );
    name_parkings(&mut places);
    let net = Network::build(
        &ways,
        places,
        |lon, lat| {
            let (x, y) = projection.to_local(lon, lat);
            [x, y]
        },
        height,
        |_, _| Surface::Normal,
        Params::v1(),
    );

    if std::env::args().any(|a| a == "--race-atlas") {
        // Freeze each shared trail once. Signed, one-based references preserve
        // direction on out-and-backs without duplicating any geometry.
        let mut edges = Vec::new();
        let mut refs = HashMap::new();
        let mut paths = Vec::new();
        // Existing rooms store only a route ID. Keep their geometry available
        // separately from the paths eligible for new competitions.
        let mut retired = Vec::new();
        let limits = Limits::default();
        for &i in &net.starts {
            for r in generate(
                &net.graph,
                net.node_of(i).unwrap(),
                &net.destinations,
                &Limits {
                    min_total_m: 0.0,
                    ..limits
                },
            ) {
                let slug = |id: &str| id.replace([':', '/'], "-");
                let key = format!(
                    "{}--{}--{}",
                    slug(&net.places[i].id),
                    slug(&net.places[net.destinations[r.dest].place].id),
                    r.kind.key()
                );
                let legs: Vec<i32> = r
                    .legs
                    .iter()
                    .map(|leg| {
                        let id = *refs.entry(leg.edge).or_insert_with(|| {
                            let edge = &net.graph.edges[leg.edge];
                            // SAC class followed by x, y (dm), elevation (cm).
                            let mut data = vec![edge.difficulty as i32];
                            // Four trails extend just past the tile boundary.
                            // Sample the nearest covered point on the edge.
                            let limit = layout.root_size_m / 2. - 0.01;
                            let mut push = |x: f64, y: f64| {
                                let h =
                                    height(x.clamp(-limit, limit), y.clamp(-limit, limit)).unwrap();
                                data.extend([
                                    (x * 10.).round() as i32,
                                    (y * 10.).round() as i32,
                                    (h * 100.).round() as i32,
                                ]);
                            };
                            for pair in edge.line.windows(2) {
                                let [x, y] = pair[0];
                                let dx = pair[1][0] - x;
                                let dy = pair[1][1] - y;
                                let n = (dx.hypot(dy) / 10.).ceil() as usize;
                                for k in 0..n {
                                    let t = k as f64 / n as f64;
                                    push(x + dx * t, y + dy * t);
                                }
                            }
                            let [x, y] = *edge.line.last().unwrap();
                            push(x, y);
                            edges.push(json!(data).to_string());
                            edges.len() as i32
                        });
                        if leg.forward {
                            id
                        } else {
                            -id
                        }
                    })
                    .collect();
                if r.distance_m < limits.min_total_m {
                    let entry = json!({
                        "from": net.places[i].name,
                        "dest": r.dest_name,
                        "kind": r.kind.key(),
                        "m": r.distance_m.round() as u32,
                        "up": r.ascent_m.round() as u32,
                        "legs": legs,
                    });
                    retired.push(format!("{}:{}", json!(key), entry));
                } else {
                    paths.push(format!("{}:{}", json!(key), json!(legs)));
                }
            }
        }
        println!(
            "{{\"edges\":[\n{}\n],\"paths\":{{\n{}\n}},\"retired\":{{\n{}\n}}}}",
            edges.join(",\n"),
            paths.join(",\n"),
            retired.join(",\n")
        );
        return;
    }

    if std::env::args().any(|a| a == "--catalogue") {
        let mut groups = vec![];
        for &i in &net.starts {
            let start = &net.places[i];
            let routes = generate(
                &net.graph,
                net.node_of(i).unwrap(),
                &net.destinations,
                &Limits::default(),
            );
            if routes.is_empty() {
                continue;
            }
            // One line per route, without geometry or profile-dependent estimates.
            let entries: Vec<_> = routes
                .iter()
                .map(|r| {
                    let dest = &net.places[net.destinations[r.dest].place];
                    json!([
                        dest.id,
                        r.dest_name,
                        r.kind.key(),
                        r.distance_m.round() as u32,
                        r.ascent_m.round() as u32,
                        r.difficulty.grade().unwrap_or("NC")
                    ])
                    .to_string()
                })
                .collect();
            groups.push(format!(
                "[{},{},[\n{}]]",
                json!(start.id),
                json!(start.name),
                entries.join(",\n")
            ));
        }
        println!("[\n{}\n]", groups.join(",\n"));
        return;
    }

    let mut routes = vec![];
    for (id, name, start, dest) in [
        (
            "aneto",
            "Boucle de l’Aneto",
            "refuge:way/220270171",
            "Pico Aneto",
        ),
        (
            "villamuerta",
            "Lac de Villamuerta",
            "refuge:way/220270171",
            "Ibón de Villamuerta",
        ),
        (
            "paderna",
            "Pico de Paderna",
            "refuge:way/220270171",
            "Pico de Paderna",
        ),
        (
            "venasque",
            "Refuge de Vénasque",
            "parking:way/34983460",
            "Refuge de Vénasque",
        ),
    ] {
        let i = *net
            .starts
            .iter()
            .find(|&&i| net.places[i].id == start)
            .expect(start);
        let r = net
            .routes(net.node_of(i).unwrap(), None, &Limits::default())
            .into_iter()
            .find(|r| r.kind == RouteKind::Loop && r.dest_name == dest)
            .expect(dest);
        let line = net.graph.legs_line(&r.legs);
        // Freeze the competition on one shared DEM, independent of viewer LOD.
        if std::env::args().any(|a| a == format!("--race={id}") || (a == "--race" && id == "aneto"))
        {
            use pyren3d_terrain::sortie::route::{GraphTech, RouteInput, RouteProfile};
            let tech = GraphTech::of(&net.graph, &r.legs);
            let course = RouteProfile::build(
                &Params::v1().sortie,
                &RouteInput {
                    name: Some(name.into()),
                    parts: &[line],
                    ground: &height,
                    tech: &|_, _, d| tech.at(d),
                    water: &[],
                    potable: &[],
                    water_radius_m: 15.,
                    is_loop: true,
                },
            );
            assert!(course.partial.is_none());
            // At 1 m intervals, elevation in cm, smoothed grade in ‰ and SAC class.
            let rows: Vec<_> = course
                .pts
                .iter()
                .map(|p| {
                    [
                        (p.h * 100.).round() as i32,
                        (p.slope * 1000.).round() as i32,
                        p.difficulty.unwrap_or(Difficulty::Unrated) as i32,
                    ]
                })
                .collect();
            println!("{}", serde_json::to_string(&rows).unwrap());
            return;
        }
        let mut points = Vec::new();
        for pair in line.windows(2) {
            let [x, y] = pair[0];
            let dx = pair[1][0] - x;
            let dy = pair[1][1] - y;
            let n = (dx.hypot(dy) / 40.).ceil() as usize;
            for k in 0..n {
                let t = k as f64 / n as f64;
                let (a, b) = (x + dx * t, y + dy * t);
                points.push([
                    a.round() as i32,
                    b.round() as i32,
                    height(a, b).unwrap().round() as i32,
                ]);
            }
        }
        points.push(points[0]);
        routes.push(json!({"id":id,"name":name,"start":start,"from":net.places[i].name,"dest":dest,"m":r.distance_m.round() as u32,"up":r.ascent_m.round() as u32,"seconds":r.time.seconds.round() as u32,"points":points}));
    }
    let grid = json!({"size":layout.root_size_m,"lat":projection.center_lat_deg,"lon":projection.center_lon_deg,"east":projection.meters_per_deg_lon,"north":projection.meters_per_deg_lat});
    println!("{}", json!({"grid":grid,"routes":routes}));
}
