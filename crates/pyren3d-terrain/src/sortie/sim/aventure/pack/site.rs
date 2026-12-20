//! A site is a compass sector around the stationary walker. Its centre and
//! footprint are recomputed from the reference terrain, never client heights.
use super::{Pack, Result, Sortie, INVALID};
use crate::{
    aventure_atlas::{distance, Atlas},
    physio::params::Params,
    segment_distance, AreaKind, OsmAreas,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

type Point = [f64; 2];
pub const CAMP_DISTANCE: f64 = 3.6;
const DIRECTIONS: [&str; 8] = [
    "Nord",
    "Nord-est",
    "Est",
    "Sud-est",
    "Sud",
    "Sud-ouest",
    "Ouest",
    "Nord-ouest",
];
const UNKNOWN: &str = "Terrain indisponible. Réessaie après le chargement.";
pub(super) const MAX_SLOPE_PCT: u8 = 15;
const STEEP: &str = "Pente supérieure à 15 %.";

/// Half width and half length shared with the 3D shelter.
pub fn shelter_size(id: &str) -> Option<[f32; 2]> {
    Some(match id {
        "tente-trek" => [1.23, 1.45],
        "tente-altitude" => [1.06, 1.53],
        "tarp-rando" => [1.28, 1.52],
        "tarp-leger" => [0.94, 1.32],
        _ => return None,
    })
}

pub struct CampGround<'a> {
    pub origin: Point,
    pub atlas: &'a Atlas,
    pub areas: &'a OsmAreas,
    pub height: &'a dyn Fn(Point) -> Option<f64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Terrain {
    pub slope: u8,
    pub forest: bool,
}

impl Terrain {
    pub fn label(self) -> &'static str {
        if self.forest {
            "Forêt"
        } else {
            "Sol ouvert"
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(super) struct Pitch {
    pub site: u8,
    pub terrain: Terrain,
}

// Check whole polygons against a circle enclosing the footprint. A narrow
// shoreline can otherwise slip between two elevation samples.
fn ground(areas: &OsmAreas, [x, y]: Point, clearance: f64) -> Result<bool> {
    let flags = areas.flags_at(x, y);
    for (inside, kind, reason) in [
        (flags.water, AreaKind::Water, "Eau."),
        (flags.glacier, AreaKind::Glacier, "Glacier."),
        (flags.scree, AreaKind::Scree, "Éboulis."),
        (flags.bare_rock, AreaKind::BareRock, "Roche nue."),
    ] {
        if inside || areas.edge_distance(kind, x, y, clearance).is_some() {
            return Err(reason);
        }
    }
    Ok(flags.forest)
}

pub(super) fn direction(site: u8) -> Result<&'static str> {
    DIRECTIONS
        .get(usize::from(site))
        .copied()
        .ok_or("Emplacement inconnu.")
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(super) enum Exposure {
    Head,
    Cross,
    Lee,
    Variable,
}

impl Exposure {
    pub fn at(site: u8, from_deg: f64) -> Self {
        // The entrance faces back towards the walker.
        let facing = (f64::from(site) * 45. + 180. - from_deg).to_radians().cos();
        if facing > 0.5 {
            Self::Head
        } else if facing < -0.5 {
            Self::Lee
        } else {
            Self::Cross
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Head => "Entrée face au vent",
            Self::Lee => "Entrée sous le vent",
            Self::Cross => "Vent de côté",
            Self::Variable => "Vent variable",
        }
    }
}

impl CampGround<'_> {
    fn inspect(&self, id: &str, site: u8) -> Result<Pitch> {
        direction(site)?;
        let [x, y] = self.origin;
        let flags = self.areas.flags_at(x, y);
        if flags.water || flags.glacier {
            return Err("Rejoins la terre ferme, hors glacier, pour installer ton bivouac.");
        }
        let [width, length] = shelter_size(id).ok_or(INVALID)?;
        // Include guy pegs and the cooking area in the clearance.
        let w = f64::from(width) + 0.43;
        let l = f64::from(length) + 0.65;
        let (s, c) = (f64::from(site) * 45.).to_radians().sin_cos();
        let center = [x + s * CAMP_DISTANCE, y + c * CAMP_DISTANCE];
        let clearance = w.hypot(l);
        if self.atlas.sites.iter().any(|a| {
            a.hut.is_some()
                && distance(a.xy, center) <= Params::v1().refuges.hysteresis_m + clearance
        }) {
            return Err("Trop près du refuge.");
        }
        if self.areas.roads.iter().any(|(_, line)| {
            line.windows(2)
                .any(|ab| segment_distance(center, ab[0], ab[1]) <= clearance + 1.)
        }) {
            return Err("Route ou piste.");
        }
        let forest = ground(self.areas, center, clearance)?;
        let sample = |p: Point| (self.height)(p).filter(|v| v.is_finite()).ok_or(UNKNOWN);
        let base = sample(center)?;
        let mut slope = 0_f64;
        for dx in [-w, 0., w] {
            for dy in [-l, 0., l] {
                if dx == 0. && dy == 0. {
                    continue;
                }
                let p = [center[0] + c * dx + s * dy, center[1] - s * dx + c * dy];
                let z = sample(p)?;
                slope = slope.max((z - base).abs() / dx.hypot(dy));
            }
        }
        if slope > f64::from(MAX_SLOPE_PCT) / 100. {
            return Err(STEEP);
        }
        Ok(Pitch {
            site,
            terrain: Terrain {
                slope: (100. * slope).round() as u8,
                forest,
            },
        })
    }

    pub(super) fn choose(&self, id: &str, cmd: &Value) -> Result<Pitch> {
        if let Some(value) = cmd.get("site") {
            let site = value
                .as_u64()
                .and_then(|n| u8::try_from(n).ok())
                .ok_or(INVALID)?;
            return self.inspect(id, site);
        }
        // Old queued pitch orders have no sector. Still validate the ground.
        (0..8)
            .find_map(|n| self.inspect(id, n).ok())
            .ok_or("Aucun emplacement disponible. Déplace-toi.")
    }
}

impl Pack {
    pub fn camp_sites(&self, run: &Sortie, land: &CampGround<'_>) -> Value {
        let mut sites = json!({});
        for (p, _) in self.carried().filter(|(p, _)| shelter_size(p.id).is_some()) {
            let mut estimate = self.site_estimator(run, p.id);
            let mut rows: Vec<_> = (0..8)
                .map(|site: u8| {
                    let mut row = match land.inspect(p.id, site) {
                        Err(e) => json!({"error":e}),
                        Ok(pitch) => estimate(pitch),
                    };
                    row["site"] = json!(site);
                    row["direction"] = json!(DIRECTIONS[site as usize]);
                    row
                })
                .collect();
            rows.sort_by_key(|r| r["slope"].as_u64().unwrap_or(u64::MAX));
            sites[p.id] = Value::Array(rows);
        }
        sites
    }
}

#[test]
fn the_entrance_faces_the_walker() {
    assert_eq!(Exposure::at(0, 0.).label(), "Entrée sous le vent");
    assert_eq!(Exposure::at(4, 0.).label(), "Entrée face au vent");
    assert_eq!(Exposure::at(6, 0.).label(), "Vent de côté");
}

#[test]
fn even_a_narrow_mapped_obstacle_between_samples_blocks_the_shelter() {
    for kind in [
        AreaKind::Water,
        AreaKind::Glacier,
        AreaKind::BareRock,
        AreaKind::Scree,
    ] {
        let mut areas = OsmAreas::default();
        areas.polygons.push(crate::LocalPolygon {
            osm_id: 1,
            kind,
            rings: vec![vec![[1., 0.4], [1.1, 0.4], [1.1, 0.5], [1., 0.5]]],
            min: [1., 0.4],
            max: [1.1, 0.5],
        });
        assert!(ground(&areas, [0., 0.], 2.).is_err());
        assert!(ground(&areas, [0., 0.], 0.5).is_ok());
    }
}

#[test]
fn the_size_of_the_carried_shelter_affects_clearance() {
    let mut areas = OsmAreas::default();
    areas
        .roads
        .push(("track".into(), vec![[3.5, 0.], [3.5, 6.]]));
    let land = CampGround {
        origin: [0., 0.],
        areas: &areas,
        atlas: &Atlas::default(),
        height: &|_| Some(1600.),
    };
    assert!(land.inspect("tarp-leger", 0).is_ok());
    assert_eq!(land.inspect("tente-trek", 0), Err("Route ou piste."));
}
