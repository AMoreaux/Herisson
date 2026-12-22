//! Local Aventure routes in the same east/north metres as the passport.
use super::{distance, records::HOSPICE_ACCESS, Point};

pub const LOOP_ID: &str = "hospice-loop";
pub const LOOP_NAME: &str = "Boucle de l’Hospice";

mod trails;
pub const LOOPS: [(&str, &str); 3] = [
    (LOOP_ID, LOOP_NAME),
    ("hospice-2", "Boucle des prairies"),
    ("hospice-4", "Boucle du versant est"),
];

pub fn circuit(id: &str, start: Point) -> Option<Vec<Point>> {
    let mut line = first_loop(start);
    match id {
        LOOP_ID => (),
        "hospice-2" => {
            // Detour from the meadow junction, then share the return via the van.
            let fork = line.iter().position(|&p| p == [3251.7, 6722.9])?;
            let join = line.iter().position(|&p| p == [3183.6, 6545.2])?;
            line.splice(fork + 1..join, trails::MEADOW.iter().copied());
        }
        "hospice-4" => {
            line.truncate(2);
            line.extend_from_slice(trails::FOREST);
            line.extend([line[1], *HOSPICE_ACCESS.last()?]);
        }
        _ => return None,
    }
    Some(line)
}

/// Simplified OSM paths around the meadow (35037754, 398306623,
/// 1214146476, 743654890, 849702264). Return via the van and front steps.
/// Keep it independent of the loaded trail graph, including offline.
pub fn first_loop(start: Point) -> Vec<Point> {
    let mut line = vec![
        start,
        [3262.3, 6771.8],
        [3251.7, 6749.6],
        [3255.0, 6739.6],
        [3251.7, 6734.0],
        [3251.7, 6722.9],
        [3242.7, 6714.0],
        [3232.0, 6690.7],
        [3216.4, 6667.4],
        [3200.0, 6660.7],
        [3177.9, 6619.6],
        [3179.5, 6604.1],
        [3174.6, 6567.4],
        [3183.6, 6545.2],
        [3188.6, 6559.6],
        [3195.9, 6567.4],
        [3228.7, 6570.7],
        [3236.1, 6577.4],
        [3255.0, 6627.4],
        [3259.9, 6630.7],
        [3281.2, 6634.1],
        [3355.0, 6628.5],
        [3393.5, 6620.7],
        [3403.4, 6627.4],
        [3404.2, 6636.3],
        [3379.6, 6666.3],
        [3353.4, 6705.2],
        [3335.3, 6722.9],
        [3314.0, 6779.6],
        [3305.0, 6792.9],
        [3283.7, 6812.9],
        [3274.6, 6830.7],
        [3256.6, 6841.8],
        [3253.3, 6838.5],
        [3233.7, 6850.7],
        [3184.5, 6865.1],
        [3157.4, 6882.9],
        [3137.7, 6891.8],
        [3150.0, 6849.6],
        [3184.5, 6820.7],
    ];
    line.extend(HOSPICE_ACCESS);
    line
}

/// At the Vénasque hairpin the level-4 DEM measures 50.31° at one
/// intermediate GPS vertex. Join the neighbouring trail samples directly
/// (0.55 m lateral change) in either direction. No slope limit is changed.
pub fn smooth_venasque(line: &mut Vec<Point>) {
    const BEND: Point = [2716.29955, 5176.61296];
    const EAST: Point = [2722.03879, 5176.61296];
    const WEST: Point = [2710.56031, 5177.72383];
    if let Some(i) = line.windows(3).position(|w| {
        distance(w[1], BEND) < 0.1
            && ((distance(w[0], EAST) < 0.1 && distance(w[2], WEST) < 0.1)
                || (distance(w[0], WEST) < 0.1 && distance(w[2], EAST) < 0.1))
    }) {
        line.remove(i + 1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn longer_circuits_rejoin_the_door_at_the_advertised_distance() {
        let door = *HOSPICE_ACCESS.last().unwrap();
        for (id, km) in [("hospice-2", 2.), ("hospice-4", 4.)] {
            let line = circuit(id, door).unwrap();
            assert_eq!(line.last(), Some(&door));
            assert_eq!(line.first(), Some(&door));
            let m: f64 = line.windows(2).map(|w| distance(w[0], w[1])).sum();
            assert!((m - km * 1000.).abs() < 100.);
        }
    }

    #[test]
    fn loop_rejoins_the_door_after_the_first_kilometre() {
        let door = *HOSPICE_ACCESS.last().unwrap();
        let line = first_loop(door);
        assert_eq!(line.last(), Some(&door));
        let metres: f64 = line.windows(2).map(|p| distance(p[0], p[1])).sum();
        assert!((1050.0..1200.0).contains(&metres));
    }
}
