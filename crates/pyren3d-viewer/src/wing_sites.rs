//! Practice flights sample the same changing atmosphere as hike & fly.
//! These are game coordinates and simulated weather, not real launch sites.
use pyren3d_terrain::{
    aventure::climate,
    madrid_to_utc_ms,
    paraglider::{airflow, Air, Flight, Ground, Outcome, Phase, Sun, Surface},
    solar_position,
    trail_mode::daylight::sun_times,
    utc_to_madrid,
    weather::{conditions_at, MeteoParams, Source},
    AreaFlags, ANETO_LAT_DEG, ANETO_LON_DEG,
};

#[derive(Clone, Copy)]
pub struct Site {
    pub name: &'static str,
    pub meadow: &'static str,
    pub launch: [f64; 2],
    pub target: [f64; 2],
    pub heading_deg: f64,
    pub time_s: f64,
}

// Only the launch instant is fixed. Keep the clock advancing with flight
// time so wind, terrain lift and thermals evolve even after leaving the site.
pub const SITES: [Site; 3] = [
    Site {
        name: "La Renclusa",
        meadow: "Villamuerta",
        launch: [2727., 1153.],
        target: [3170., 2365.],
        heading_deg: 24.,
        time_s: 1_782_550_800., // 27 June 2026, 11:00 CEST
    },
    Site {
        name: "La Picada",
        meadow: "Aigualluts",
        launch: [3647., 2696.],
        target: [4506., 180.],
        heading_deg: 167.,
        time_s: 1_781_193_600., // 11 June 2026, 18:00 CEST
    },
    Site {
        name: "Sacroux",
        meadow: "Hospice de France",
        launch: [-769., 7161.],
        target: [3140., 6368.],
        heading_deg: 106.,
        time_s: 1_786_428_000., // 11 August 2026, 08:00 CEST
    },
];

/// Local minute on the practice calendar, independent of the device time zone.
pub fn local_minute(time_s: f64) -> u16 {
    let t = utc_to_madrid(time_s * 1000.);
    (60 * t.hour + t.minute) as u16
}

/// Change the departure time without changing the scenario's date in Madrid.
pub fn at_minute(time_s: f64, minute: u16) -> Option<f64> {
    if minute >= 1440 || !time_s.is_finite() {
        return None;
    }
    let mut t = utc_to_madrid(time_s * 1000.);
    t.hour = u32::from(minute / 60);
    t.minute = u32::from(minute % 60);
    let ms = madrid_to_utc_ms(t);
    (utc_to_madrid(ms) == t).then_some(ms / 1000.)
}

/// The same horizon as the Aventure calendar. Start the solar search at
/// Madrid noon, even when the chosen hour falls on the previous UTC day.
pub fn sun_minutes(time_s: f64) -> (u16, u16) {
    let noon = at_minute(time_s, 12 * 60).expect("Madrid noon");
    let (rise, set) = sun_times(noon * 1000., ANETO_LAT_DEG, ANETO_LON_DEG)
        .expect("The Aneto has a sunrise and sunset year round");
    (
        local_minute((rise / 60_000.).ceil() * 60.),
        local_minute((set / 60_000.).floor() * 60.),
    )
}

/// Adventure supplies its own visibility rule to flight_air.
pub fn school_daylight(time_s: f64) -> bool {
    solar_position(time_s * 1000., ANETO_LAT_DEG, ANETO_LON_DEG).elevation_deg >= -2.
}

/// Try the exact map point. A preset keeps its heading if it can complete the
/// run, or the nearest viable bearing. Elsewhere search from headwind out.
pub fn find_launch(
    point @ [x, y]: [f64; 2],
    preferred: Option<f64>,
    air: Air,
    terrain: &impl Fn([f64; 2]) -> Option<Ground>,
) -> Result<Flight, &'static str> {
    if !school_daylight(air.time_s) {
        return Err("Lumière insuffisante. Essaie entre le lever et le coucher du soleil.");
    }
    let position = [x, y, 0.]; // Flight::new samples the actual ground.
    let preferred = preferred.filter(|angle| angle.is_finite());
    let first = preferred.unwrap_or(air.wind_dir_deg);
    let Some(ground) = terrain(point).filter(|g| g.clear && g.height_m.is_finite()) else {
        return Flight::new(position, first, air, terrain);
    };
    if air.storm || air.precipitating || !air.visibility_ok {
        return Flight::new(position, first, air, terrain);
    }

    // Gusts can close a marginal strip during inflation. Rehearse only the
    // short run and return the untouched initial state for the real flight.
    let trial = |heading| {
        let flight = Flight::new(position, heading, air, terrain)?;
        let mut probe = flight;
        while probe.phase != Phase::Flying {
            let time = air.time_s + probe.elapsed_s;
            let weather = if air.sun.is_some() {
                flight_air(time, probe.position[2], school_daylight(time), air.fitness)
            } else {
                air
            };
            match probe.step(0.1, 0., 0., weather, terrain) {
                Outcome::Active => (),
                Outcome::Aborted(reason) => return Err(reason),
                _ => return Err("Relief trop proche à l’envol."),
            }
        }
        Ok(flight)
    };
    // The local wind depends on position and time, never on the heading.
    // Reuse it for strip screening to avoid sampling the terrain and thermal
    // columns for every bearing. Confirm each candidate with the full model.
    let flow = airflow([x, y, ground.height_m], air, terrain);
    let axis = preferred.unwrap_or(flow.wind_dir_deg);
    let reason = match trial(axis) {
        Ok(flight) => return Ok(flight),
        Err(reason) => reason,
    };
    let local = Air {
        sun: None,
        wind_mps: flow.wind_mps,
        wind_dir_deg: flow.wind_dir_deg,
        gust_mps: flow.gust_mps,
        ..air
    };
    for i in 1..72 {
        let offset = if i % 2 == 0 { i / 2 } else { -(i + 1) / 2 };
        let heading = (axis + f64::from(offset * 5)).rem_euclid(360.);
        if Flight::new(position, heading, local, terrain).is_err() {
            continue;
        }
        if let Ok(flight) = trial(heading) {
            return Ok(flight);
        }
    }
    Err(reason)
}

/// A more detailed tile can arrive while the pilot is still stationary.
/// Re-check the same strip at the new elevation without resetting the clock.
pub fn refresh_launch(
    flight: &mut Flight,
    air: Air,
    terrain: &impl Fn([f64; 2]) -> Option<Ground>,
) -> Result<(), &'static str> {
    let [x, y, z] = flight.position;
    if flight.phase == Phase::Inflating
        && !terrain([x, y]).is_some_and(|g| g.clear && g.height_m == z)
    {
        let mut fresh = Flight::new(flight.position, flight.heading_deg, air, terrain)?;
        fresh.inflation = flight.inflation;
        fresh.canopy = flight.canopy;
        fresh.elapsed_s = flight.elapsed_s;
        *flight = fresh;
    }
    Ok(())
}

pub fn flight_ground(height_m: f64, flags: AreaFlags, outside_walls: bool) -> Ground {
    let surface = if flags.water {
        Surface::Water
    } else if flags.glacier {
        Surface::Ice
    } else if flags.forest {
        Surface::Forest
    } else if flags.bare_rock || flags.scree {
        Surface::Rock
    } else {
        Surface::Grass
    };
    Ground {
        height_m,
        surface,
        clear: outside_walls && matches!(surface, Surface::Grass),
    }
}

pub fn flight_air(time_s: f64, altitude: f64, daylight: bool, fitness: f64) -> Air {
    let v = climate::weather(time_s).values;
    let sun = solar_position(time_s * 1000., ANETO_LAT_DEG, ANETO_LON_DEG);
    let weather = conditions_at(MeteoParams::v1(), &v, Source::Adventure, altitude);
    Air {
        time_s,
        sun: Some(Sun {
            azimuth_deg: sun.azimuth_deg,
            elevation_deg: sun.elevation_deg,
            cloud: weather.cloud,
        }),
        wind_mps: weather.wind_mps,
        wind_dir_deg: weather.wind_dir_deg,
        gust_mps: weather.gust_mps,
        precipitating: weather.precipitating,
        storm: weather.code >= 95,
        visibility_ok: daylight && weather.visibility_m >= 1000.,
        fitness: fitness.clamp(0., 1.),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use pyren3d_terrain::{
        decode_u16_le, drawn_height_and_level, parse_osm_areas, parse_refuges, tiles_in,
        LevelRange, TileIndex,
    };
    use std::{collections::HashMap, fs, path::Path};

    #[test]
    fn madrid_clock_and_horizon_keep_the_scenario_date() {
        for (site, minute, morning, evening) in [
            (SITES[0], 660, 382, 1299),
            (SITES[1], 1080, 380, 1295),
            (SITES[2], 480, 420, 1264),
        ] {
            let time = site.time_s;
            assert_eq!(local_minute(time), minute);
            assert_eq!(at_minute(time, minute), Some(time));
            assert_eq!(at_minute(time, 1440), None);
            for m in [0, morning, evening, 1439] {
                let t = at_minute(time, m).unwrap();
                assert_eq!(local_minute(t), m);
                assert_eq!(at_minute(t, minute), Some(time));
                assert_eq!(sun_minutes(t), (morning, evening));
            }
            let rise = at_minute(time, morning).unwrap();
            let set = at_minute(time, evening).unwrap();
            let (start, end) = sun_times(time * 1000., ANETO_LAT_DEG, ANETO_LON_DEG).unwrap();
            assert!((0. ..60.).contains(&(rise - start / 1000.)));
            assert!((0. ..60.).contains(&(end / 1000. - set)));
            assert!(school_daylight(rise - 60.) && school_daylight(set + 60.));
            assert!(!school_daylight(rise - 900.) && !school_daylight(set + 900.));
        }
    }

    #[test]
    fn terrain_refinement_rechecks_the_strip_during_inflation() {
        let slope = |[_, y]: [f64; 2]| {
            Some(Ground {
                height_m: 2152. - 0.3 * y,
                surface: Surface::Grass,
                clear: true,
            })
        };
        let air = Air {
            sun: None,
            wind_mps: 3.,
            wind_dir_deg: 0.,
            gust_mps: 4.,
            ..flight_air(SITES[0].time_s, 2152., true, 1.)
        };
        let mut f = Flight::new([0.; 3], 0., air, &slope).unwrap();
        assert_eq!(f.step(0.1, 0., 0., air, &slope), Outcome::Active);
        let progress = (f.inflation, f.elapsed_s, f.canopy.shape());
        refresh_launch(&mut f, air, &|[x, y]| slope([x, y - 30.])).unwrap();
        assert_eq!(f.position, [0., 0., 2161.]);
        assert_eq!(progress, (f.inflation, f.elapsed_s, f.canopy.shape()));
        assert!(refresh_launch(&mut f, air, &|_| slope([0., 0.])).is_err());
    }

    #[test]
    fn map_search_changes_only_the_bearing_and_obeys_closures() {
        let point = [123., 456.];
        let slope = |[_, y]: [f64; 2]| {
            Some(Ground {
                height_m: 2000. - 0.3 * (y - point[1]),
                surface: Surface::Grass,
                clear: true,
            })
        };
        let air = Air {
            sun: None,
            wind_mps: 3.,
            wind_dir_deg: 0.,
            gust_mps: 4.,
            ..flight_air(SITES[0].time_s, 2000., true, 1.)
        };
        let f = find_launch(point, None, air, &slope).unwrap();
        assert_eq!(f.position, [point[0], point[1], 2000.]);
        assert_eq!(f.heading_deg, 0.);
        assert_eq!(f.phase, Phase::Inflating);
        assert_eq!(f.elapsed_s, 0.);
        assert_eq!(
            find_launch(point, Some(25.), air, &slope)
                .unwrap()
                .heading_deg,
            25.
        );
        assert!(find_launch(point, Some(180.), air, &slope).is_ok());
        assert!(find_launch(point, None, air, &|_| None).is_err());
        assert!(find_launch(point, None, air, &|_| slope(point)).is_err());
        let blocked = |p| {
            slope(p).map(|g| Ground {
                clear: p != point,
                ..g
            })
        };
        assert!(find_launch(point, None, air, &blocked).is_err());
        let midnight = at_minute(air.time_s, 0).unwrap();
        for closed in [
            Air {
                time_s: midnight,
                ..air
            },
            Air {
                visibility_ok: false,
                ..air
            },
            Air { storm: true, ..air },
            Air {
                precipitating: true,
                ..air
            },
            Air {
                gust_mps: 11.,
                ..air
            },
        ] {
            assert!(find_launch(point, None, closed, &slope).is_err());
        }
    }

    #[test]
    fn fair_weather_departures_keep_the_live_wind_and_light() {
        for site in SITES {
            let at_launch = flight_air(site.time_s, 2200., true, 1.);
            let later = flight_air(site.time_s + 120., 2050., true, 1.);
            assert!(at_launch.visibility_ok && !at_launch.precipitating && !at_launch.storm);
            assert!(at_launch.sun.unwrap().elevation_deg > 5.);
            assert_ne!(at_launch.wind_mps, later.wind_mps);
            assert_ne!(
                at_launch.sun.unwrap().azimuth_deg,
                later.sun.unwrap().azimuth_deg
            );
            assert!(!flight_air(site.time_s, 2200., false, 1.).visibility_ok);
        }
    }

    #[test]
    #[ignore = "requires generated Maladeta tiles"]
    fn every_meadow_is_reachable_on_the_drawn_terrain() {
        let dir = Path::new("../../data/tiles/maladeta");
        let index: TileIndex =
            serde_json::from_slice(&fs::read(dir.join("index.json")).unwrap()).unwrap();
        let mut layout = index.layout();
        let areas = parse_osm_areas(include_str!("../assets/osm-areas.geojson"))
            .unwrap()
            .project(&layout.projection);
        let refuges = parse_refuges(include_str!("../assets/refuges.geojson")).unwrap();
        let buildings: Vec<_> = refuges
            .iter()
            .map(|r| layout.projection.to_local(r.lon, r.lat))
            .collect();
        let mut ranges = vec![LevelRange {
            level: 4,
            x_min: 0,
            x_max: 15,
            y_min: 0,
            y_max: 15,
        }];
        if let Some(detail) = index.detail {
            ranges.extend(detail.levels);
        }
        let mut heights = HashMap::new();
        let mut drawn = Vec::new();
        for id in tiles_in(&ranges) {
            let bytes = fs::read(dir.join(format!("{id}.u16"))).unwrap();
            heights.insert(
                id,
                decode_u16_le(&bytes, index.samples.pow(2) as usize).unwrap(),
            );
            drawn.push((id.level, id.x, id.y));
        }
        drawn.sort_unstable();
        for (level, stride) in [(4, 2), (4, 1), (5, 1), (6, 1)] {
            if level > index.max_level {
                continue;
            }
            layout.max_level = level;
            let terrain = |[x, y]: [f64; 2]| {
                let (z, _) = drawn_height_and_level(&layout, &heights, &drawn, stride, x, y)?;
                // Exclude the whole area around each hut, including its outbuildings.
                let outside = buildings.iter().all(|&(u, v)| (x - u).hypot(y - v) > 60.);
                Some(flight_ground(z.into(), areas.flags_at(x, y), outside))
            };
            for site in SITES {
                let [x, y] = site.launch;
                let [east, north] = site.target;
                assert!(terrain(site.target).unwrap().clear, "{}", site.meadow);
                let z = terrain(site.launch).unwrap().height_m;
                let (am, pm) = sun_minutes(site.time_s);
                for minute in [am, pm] {
                    let t = at_minute(site.time_s, minute).unwrap();
                    let weather = |elapsed, altitude| {
                        flight_air(t + elapsed, altitude, school_daylight(t + elapsed), 1.)
                    };
                    let mut probe = find_launch(
                        site.launch,
                        Some(site.heading_deg),
                        weather(0., z),
                        &terrain,
                    )
                    .unwrap();
                    assert_eq!(probe.position, [x, y, z]);
                    for _ in 0..300 {
                        let air = weather(probe.elapsed_s, probe.position[2]);
                        assert_eq!(probe.step(0.1, 0., 0., air, &terrain), Outcome::Active);
                    }
                    assert_eq!(probe.phase, Phase::Flying);
                    assert!(probe.clearance_m > 5.);
                }
                let air = flight_air(site.time_s, z, true, 1.);
                let mut f =
                    find_launch(site.launch, Some(site.heading_deg), air, &terrain).unwrap();
                assert_eq!(f.heading_deg, site.heading_deg);
                // Hands off until the final flare. No scripted path or autopilot.
                let outcome = loop {
                    let air = flight_air(site.time_s + f.elapsed_s, f.position[2], true, 1.);
                    let brake = if f.distance_m > 35. && f.clearance_m < 1.5 {
                        1.
                    } else {
                        0.
                    };
                    let outcome = f.step(0.1, 0., brake, air, &terrain);
                    assert!(f.elapsed_s < 600.);
                    if outcome != Outcome::Active {
                        break outcome;
                    }
                };
                assert_eq!(outcome, Outcome::Landed { hard: false }, "{}", site.name);
                assert!(f.elapsed_s > 120.);
                let miss = (f.position[0] - east).hypot(f.position[1] - north);
                assert!(miss < 40., "{}: {miss:.0} m", site.meadow);
            }
        }
    }
}
