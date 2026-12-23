//! Compile the same immutable routes into the native worker and the WASM client.
//! The manifest, not JSON order, assigns the historical Wall.route numbers.
use serde::Deserialize;
use std::collections::BTreeMap;
use std::fmt::Write;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Catalogue {
    version: u8,
    terrain: String,
    walls: Vec<Wall>,
    cable: Cable,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Wall {
    id: String,
    name: String,
    kind: Kind,
    difficulty: f64,
    rope_m: Option<u16>,
    #[serde(default)]
    school: bool,
    anchors: Vec<[f64; 3]>,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Kind {
    Rock,
    Ice,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Cable {
    id: String,
    name: String,
    osm_way: u64,
    difficulty: f64,
    anchors: Vec<[f64; 3]>,
}

fn validate(id: &str, name: &str, difficulty: f64, points: &[[f64; 3]]) -> Result<(), String> {
    if name.trim().is_empty() || !(0.0..=1.0).contains(&difficulty) || points.len() < 2 {
        return Err(format!(
            "{id}: nom, difficulté ou nombre de points invalide"
        ));
    }
    for [x, y, z] in points {
        if x.abs().max(y.abs()) > 9997.750363480833 || !(0.0..=3500.0).contains(z) {
            return Err(format!("{id}: point hors du massif"));
        }
    }
    if points.windows(2).any(|p| p[0] == p[1]) {
        return Err(format!("{id}: segment de longueur nulle"));
    }
    Ok(())
}

pub fn compile(json: &str, slots: &str) -> Result<String, String> {
    let cat: Catalogue = serde_json::from_str(json).map_err(|e| e.to_string())?;
    if cat.version != 1 || cat.terrain != "maladeta-4" || cat.walls.is_empty() {
        return Err("version, terrain ou liste de voies invalide".into());
    }
    let cable = cat.cable;
    if cable.id != "sacs" || cable.osm_way != 379620529 {
        return Err("câble de Sacs inconnu".into());
    }
    validate(&cable.id, &cable.name, cable.difficulty, &cable.anchors)?;
    let mut source = format!(
        "pub(super) const SACS_NAME: &str = {:?};\npub(super) const SACS_DIFFICULTY: f64 = {:?};\npub(super) const SACS_LINE: &[[f64;3]] = &{:?};\n",
        cable.name, cable.difficulty, cable.anchors
    );
    let mut walls = BTreeMap::new();
    for wall in &cat.walls {
        let id = wall.id.as_str();
        if id == "sacs"
            || id
                .split('-')
                .any(|part| part.is_empty() || !part.bytes().all(|b| b.is_ascii_lowercase()))
        {
            return Err(format!("{id}: identifiant invalide"));
        }
        validate(id, &wall.name, wall.difficulty, &wall.anchors)?;
        if wall.school && wall.rope_m != Some(40) {
            return Err(format!(
                "{id}: le kit école exige une voie rocheuse de 40 m de corde"
            ));
        }
        match (&wall.kind, wall.rope_m) {
            (Kind::Rock, Some(1..=60)) | (Kind::Ice, None) => (),
            _ => return Err(format!("{id}: corde incompatible avec la technique")),
        }
        for pair in wall.anchors.windows(2) {
            let [x, y, z] = pair[0];
            let [u, v, w] = pair[1];
            if w <= z
                || wall
                    .rope_m
                    .is_some_and(|m| (x - u).hypot(y - v).hypot(z - w) * 2. > f64::from(m))
            {
                return Err(format!(
                    "{id}: longueur descendante ou corde trop courte pour le rappel"
                ));
            }
        }
        if walls.insert(id, wall).is_some() {
            return Err(format!("{id}: identifiant dupliqué"));
        }
    }
    source.push_str("pub(super) const ROUTES: &[Route] = &[\n");
    let mut entries: Vec<[f64; 3]> = vec![];
    for id in slots.lines() {
        let w = walls
            .remove(id)
            .ok_or_else(|| format!("{id}: voie absente ou indice répété"))?;
        for &[x, y, z] in [&w.anchors[0], w.anchors.last().unwrap()] {
            if entries
                .iter()
                .any(|[a, b, h]| (x - a).hypot(y - b) <= 8. && (z - h).abs() <= 14.)
            {
                return Err(format!("{id}: accès ambigu entre deux extrémités"));
            }
            entries.push([x, y, z]);
        }
        writeln!(
            source,
            "Route {{ id: {:?}, name: {:?}, rope_m: {:?}, school: {}, difficulty: {:?}, anchors: &{:?} }},",
            w.id, w.name, w.rope_m, w.school, w.difficulty, w.anchors
        )
        .unwrap();
    }
    if let Some(id) = walls.keys().next() {
        return Err(format!("{id}: ajouter à la fin de voies.ids.txt"));
    }
    source.push_str("];\n");
    Ok(source)
}
