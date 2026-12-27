//! A short approach to a real herd, followed by its actual movements.
use super::{Footprints, Print, Snowpack, Vec2, LIMIT};
use pyren3d_terrain::fauna::{Activity, Animal, Species};
use std::collections::{HashMap, HashSet};

const STEP: f32 = 0.86;
const RANGE: f32 = 125.;

struct Stride {
    last: Vec2,
    side: f32,
}

#[derive(Default)]
pub(super) struct Tracking {
    strides: HashMap<usize, Stride>,
    approached: HashSet<usize>,
    last_attempt: Option<Vec2>,
}

fn hoof(
    point: Vec2,
    forward: Vec2,
    side: f32,
    pack: &Snowpack,
    land: &impl Fn(Vec2) -> Option<f32>,
) -> Option<Print> {
    let center = point + forward.perp() * (side * 0.085);
    let altitude = land(center)?;
    let cover = pack.cover(altitude);
    // Exact snow patches, including rock and exposure, are resolved in WGSL.
    if altitude < 2350. && cover < 0.15 {
        return None;
    }
    Some(Print {
        wet: false,
        mud: false,
        pole: None,
        previous: None,
        center,
        altitude,
        forward,
        side,
        cover,
        depth: 1.,
    })
}

// Infer the recent passage before the animals came into simulation range.
// Reject an entire crossing over water, a cliff or a gap in the loaded terrain.
fn approach(
    here: Vec2,
    animal: &Animal,
    pack: &Snowpack,
    land: &impl Fn(Vec2) -> Option<f32>,
) -> Option<Vec<Print>> {
    let delta = animal.point - here;
    let length = delta.length();
    let count = (length / STEP).round() as usize;
    let across = delta.normalize().perp();
    let bend = if animal.seed < 0.5 { -1. } else { 1. };
    for sway in [bend, -bend, 0.] {
        let path = |i: usize| {
            let t = i as f32 / count as f32;
            let d = t * length;
            let wave = (d * 0.13).sin() * 1.6 + (d * 0.052).sin() * 2.4;
            here + delta * t + across * (1. - t) * (1.05 * bend + sway * wave * (d / 24.).min(1.))
        };
        let mut line = Vec::with_capacity(count);
        let mut last = path(0);
        let mut height = land(last)?;
        for i in 1..=count {
            let at = path(i);
            let side = if i % 2 == 0 { -1. } else { 1. };
            let Some(mut mark) = hoof(at, (at - last).normalize(), side, pack, land) else {
                break;
            };
            if (mark.altitude - height).abs() > 0.95 * at.distance(last)
                || mark.cover < 0.5 && mark.altitude < 2350.
            {
                break;
            }
            mark.depth -= (1. - i as f32 / count as f32) * 0.16;
            height = mark.altitude;
            last = at;
            line.push(mark);
        }
        if line.len() == count {
            return Some(line);
        }
    }
    None
}

impl Footprints {
    pub fn observe_isards(
        &mut self,
        here: Vec2,
        animals: &[Animal],
        pack: &Snowpack,
        land: &impl Fn(Vec2) -> Option<f32>,
    ) {
        let near = |a: &Animal| {
            a.species == Species::Isard
                && a.activity != Activity::Shelter
                && a.point.distance_squared(here) <= RANGE * RANGE
        };
        self.herd
            .strides
            .retain(|&id, _| animals.get(id).is_some_and(near));
        // At most one approach per group per walk. Never refresh it as
        // the hiker turns, opens the map, or waits for snow to bury it.
        let settled = |p| land(p).is_some_and(|h| pack.cover(h) >= 0.82 || h >= 2600.);
        let retry = self
            .herd
            .last_attempt
            .is_none_or(|p| p.distance(here) > 10.);
        if retry {
            if let Some((id, a)) = animals.iter().enumerate().find(|(_, a)| {
                near(a)
                    && !self.herd.approached.contains(&a.group)
                    && a.point.distance(here) > 18.
                    && settled(a.point)
                    && settled(here)
            }) {
                self.herd.last_attempt = Some(here);
                if let Some(line) = approach(here, a, pack, land) {
                    self.herd.approached.insert(a.group);
                    self.hooves.extend(line);
                    self.herd.strides.insert(
                        id,
                        Stride {
                            last: a.point,
                            side: self.hooves.back().unwrap().side,
                        },
                    );
                    self.dirty = true;
                }
            }
        }
        for (id, a) in animals.iter().enumerate().filter(|(_, a)| near(a)) {
            let stride = self.herd.strides.entry(id).or_insert(Stride {
                last: a.point,
                side: 1.,
            });
            let delta = a.point - stride.last;
            let distance = delta.length();
            // The wildlife poll may miss several frames. Never bridge a
            // discontinuity after a pause or a transfer.
            if distance > 4. {
                stride.last = a.point;
                continue;
            }
            if distance < STEP {
                continue;
            }
            let forward = delta / distance;
            for _ in 0..(distance / STEP) as usize {
                stride.last += forward * STEP;
                stride.side = -stride.side;
                if let Some(mark) = hoof(stride.last, forward, stride.side, pack, land) {
                    self.hooves.push_back(mark);
                    self.dirty = true;
                }
            }
        }
        if self.hooves.len() > LIMIT {
            self.hooves.drain(..self.hooves.len() - LIMIT);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use glam::Vec3;
    use pyren3d_terrain::{fauna::Population, LocalProjection};

    fn snow() -> Snowpack {
        let mut pack = Snowpack::default();
        pack.bands = [[1.; 4]; 4];
        pack
    }

    fn herd() -> Vec<Animal> {
        let proj = LocalProjection::local_equirectangular(0.615, 42.66);
        Population::new(&proj, 0.)
            .animals
            .into_iter()
            .filter(|a| a.species == Species::Isard)
            .take(3)
            .collect()
    }

    #[test]
    fn one_followable_line_ends_at_the_herd_and_stays_put() {
        let herd = herd();
        let pack = snow();
        let land = |_: Vec2| Some(2000.);
        let here = herd[0].point - Vec2::Y * 121.;
        let mut tracks = Footprints::default();
        tracks.observe_isards(here, &herd, &pack, &land);
        let count = tracks.hooves.len();
        assert!((135..150).contains(&count));
        assert!(tracks.hooves[0].center.distance(here) < 2.);
        assert!(tracks.hooves[count - 1].center.distance(herd[0].point) < 0.1);
        for (prev, next) in tracks.hooves.iter().zip(tracks.hooves.iter().skip(1)) {
            assert_eq!(prev.side, -next.side);
            assert!((0.7..1.1).contains(&next.center.distance(prev.center)));
            assert!(next.forward.dot(next.center - prev.center) > 0.7);
            assert!(next.depth > prev.depth);
        }
        let first = tracks.hooves[0].center;
        for i in 0..=12 {
            let at = here + Vec2::Y * (10. * i as f32);
            tracks.observe_isards(at, &herd, &pack, &land);
            tracks.update(1., at, &pack);
            assert!(tracks
                .grid
                .marks
                .iter()
                .any(|m| m[1][3] == 1. && Vec2::new(m[0][0], m[0][1]).distance(at) < 5.));
        }
        assert_eq!(tracks.hooves.len(), count);
        assert_eq!(tracks.hooves[0].center, first);
        tracks.update(1., here, &Snowpack::default());
        tracks.observe_isards(here + Vec2::Y * 15., &herd, &pack, &land);
        assert!(tracks.hooves.is_empty());
        assert_eq!(tracks.grid.region()[3], 0.);
    }

    #[test]
    fn no_invented_crossing_over_water_cliffs_or_dry_ground() {
        let herd = herd();
        let here = herd[0].point - Vec2::Y * 72.;
        for (pack, barrier) in [
            (snow(), None),
            (snow(), Some(2090.)),
            (Snowpack::default(), Some(2000.)),
        ] {
            let mut tracks = Footprints::default();
            tracks.observe_isards(here, &herd, &pack, &|p| {
                if (30. ..35.).contains(&(p.y - here.y)) {
                    barrier
                } else {
                    Some(2000.)
                }
            });
            assert!(tracks.hooves.is_empty());
        }
    }

    #[test]
    fn each_moving_isard_continues_its_own_trail_without_bridging_jumps() {
        let mut animals = herd();
        let mut tracks = Footprints::default();
        let here = Vec2::ZERO;
        let pack = snow();
        let land = |_: Vec2| Some(2000.);
        animals[2].species = Species::Marmot;
        for x in [0., 0.35, 1., 1., 2., 9.] {
            for (i, a) in animals.iter_mut().enumerate() {
                a.point = Vec2::new(x, i as f32 * 3.);
            }
            tracks.observe_isards(here, &animals, &pack, &land);
        }
        assert_eq!(tracks.hooves.len(), 4);
        for (i, mark) in tracks.hooves.iter().enumerate() {
            assert_eq!(mark.forward, Vec2::X);
            assert!((mark.center.x - STEP * (1 + i / 2) as f32).abs() < 0.001);
            assert!((mark.center.y - (i % 2) as f32 * 3.).abs() < 0.1);
        }
        for i in 0..LIMIT {
            tracks.stamp(
                Vec3::new(30. + i as f32 * 0.05, 2000., 0.),
                0.,
                i % 2,
                &pack,
                false,
                None,
            );
        }
        tracks.update(0., here, &pack);
        assert_eq!(tracks.grid.marks.len(), LIMIT);
        assert_eq!(
            tracks.grid.marks.iter().filter(|m| m[1][3] == 1.).count(),
            4
        );
        assert_eq!(tracks.prints.len(), LIMIT);
    }
}
