//! The first shop must be reachable before the player owns crampons.
//! Index only the fixed starting routes, never a player-supplied GPS line.
use super::{nearest, Point};
use crate::{
    physio::materiel::{Impact, Label},
    trail_mode::snap::SnapIndex,
    LocalProjection, Trail,
};

pub struct FirstApproach(SnapIndex, Point);

impl FirstApproach {
    pub fn new(projection: &LocalProjection, trails: &[Trail], hut: Point) -> Self {
        if super::distance(hut, super::records::HOSPICE_ANCHOR) < 20. {
            return Self(
                SnapIndex::new(&[super::records::HOSPICE_ACCESS.to_vec()]),
                hut,
            );
        }
        let local = |(lon, lat)| {
            let (x, y) = projection.to_local(lon, lat);
            [x, y]
        };
        let parking = super::records::parking_position(projection);
        let mut lines = Vec::new();
        for trail in trails {
            // OSM ways shared by the starting routes. Clip the road
            // west of the parking and include both short GPS access legs.
            let endpoint = match trail.osm_id {
                192313115 => Some(parking),
                177363995 | 700641749 | 700641748 | 177364003 | 175572128 => None,
                177363999 => Some(hut),
                _ => continue,
            };
            let mut line: Vec<_> = trail.coords.iter().copied().map(local).collect();
            if let Some(p) = endpoint {
                let Some((i, q)) = line
                    .windows(2)
                    .enumerate()
                    .map(|(i, w)| (i, nearest(p, w[0], w[1])))
                    .min_by(|a, b| super::distance(a.1, p).total_cmp(&super::distance(b.1, p)))
                else {
                    continue;
                };
                if super::distance(p, q) > 80. {
                    continue;
                }
                if p == parking {
                    line.splice(..=i, [p, q]);
                } else {
                    line.truncate(i + 1);
                    line.extend([q, p]);
                }
            }
            lines.push(line);
        }
        Self(SnapIndex::new(&lines), hut)
    }

    /// Weather still affects traction, speed, fatigue and cold. Only the
    /// equipment refusal is waived, never permanent snow or glacier checks.
    pub fn allows(&self, point: Point, impact: &Impact) -> bool {
        matches!(impact.label, Label::NeigeFraiche | Label::Verglas)
            // Include the forecourt where wall avoidance takes the walker off trail.
            && (self.0.nearest(point, 3.).is_some() || super::distance(point, self.1) <= 20.)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        aventure_atlas::{
            distance,
            records::{parking_position, start_line, FINAL_BEND, FINAL_BEND_POS, TRAILHEAD_POS},
            RENCLUSE,
        },
        discover::{
            graph::{Graph, WayInput},
            network::routable,
        },
        parse_refuges, parse_trails,
        physio::{
            materiel::{evaluate, step_allowed, Equip, Ground, Winter, Wx},
            model::Surface,
            params::Params,
        },
    };

    #[test]
    fn starting_routes_remain_walkable_on_fresh_snow_and_ice_only() {
        let proj = LocalProjection::local_equirectangular(0.615, 42.66);
        let local = |(lon, lat)| {
            let (x, y) = proj.to_local(lon, lat);
            [x, y]
        };
        let hut = parse_refuges(include_str!(
            "../../../pyren3d-viewer/assets/refuges.geojson"
        ))
        .unwrap()
        .into_iter()
        .find(|r| Some(r.id.as_str()) == RENCLUSE.strip_prefix("refuge:"))
        .unwrap();
        let goal = local((hut.lon, hut.lat));
        let trails = parse_trails(include_str!(
            "../../../pyren3d-viewer/assets/trails.geojson"
        ))
        .unwrap();
        let approach = FirstApproach::new(&proj, &trails, goal);
        let goal = super::super::doorstep(&hut.id, goal).unwrap();

        // Route independently over the full network. Exercise a blocking
        // cross-slope at every metre, including bends and both access legs.
        let lines: Vec<Vec<_>> = trails
            .iter()
            .map(|t| t.coords.iter().copied().map(local).collect())
            .collect();
        let ways: Vec<_> = trails
            .iter()
            .enumerate()
            .filter(|(_, t)| routable(&t.highway))
            .map(|(way, t)| WayInput {
                way,
                points: &lines[way],
                difficulty: t.difficulty,
            })
            .collect();
        let params = Params::v1();
        let graph = Graph::build(&ways, |_, _| Some(1900.), |_, _| Surface::Normal, params);
        let impact = |winter, fresh_snow| {
            evaluate(
                &params.materiel,
                Ground {
                    winter,
                    theta_deg: 32.,
                },
                Some(Wx {
                    t_c: -4.,
                    wet_ground: true,
                    fresh_snow,
                }),
                Equip::default(),
            )
        };
        let snow = impact(Winter::None, true);
        let ice = impact(Winter::None, false);
        let road = super::super::records::HOSPICE_ACCESS;
        let driveway = FirstApproach::new(&proj, &[], *road.last().unwrap());
        for w in road.windows(2) {
            for i in 0..=32 {
                let p = std::array::from_fn(|k| w[0][k] + (w[1][k] - w[0][k]) * i as f64 / 32.);
                assert!(driveway.allows(p, &snow) && driveway.allows(p, &ice));
                assert!(!driveway.allows(p, &impact(Winter::Glacier, true)));
            }
        }
        assert!(!driveway.allows([road[0][0], road[0][1] + 15.], &snow));
        for obstacle in [snow, ice] {
            assert!(!step_allowed(&Impact::default(), &obstacle));
            assert!(obstacle.precarious && obstacle.v_max.is_some());
            assert!(!approach.allows([0., 0.], &obstacle));
            assert!(!approach.allows([TRAILHEAD_POS[0] + 15., TRAILHEAD_POS[1]], &obstacle));
        }
        for winter in [Winter::Glacier, Winter::Neve, Winter::Snow] {
            assert!(!approach.allows(TRAILHEAD_POS, &impact(winter, true)));
        }
        assert!(distance(FINAL_BEND_POS, goal) > params.refuges.hysteresis_m);
        assert_eq!(start_line(FINAL_BEND_POS).unwrap().0, FINAL_BEND);
        for start in [parking_position(&proj), TRAILHEAD_POS, FINAL_BEND_POS] {
            let line = graph
                .gps(
                    start,
                    goal,
                    params.destination.rayon_hors_sentier_m,
                    |_, _| true,
                )
                .unwrap();
            if start == FINAL_BEND_POS {
                let metres: f64 = line.windows(2).map(|w| distance(w[0], w[1])).sum();
                assert!((90. ..=110.).contains(&metres), "{metres} m");
            }
            for w in line.windows(2) {
                let n = distance(w[0], w[1]).ceil().max(1.) as usize;
                for i in 0..=n {
                    let p = std::array::from_fn(|k| {
                        w[0][k] + (w[1][k] - w[0][k]) * i as f64 / n as f64
                    });
                    assert!(
                        approach.allows(p, &snow) && approach.allows(p, &ice),
                        "{p:?}"
                    );
                }
            }
        }
    }
}
