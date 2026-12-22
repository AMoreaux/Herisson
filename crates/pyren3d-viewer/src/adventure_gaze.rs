//! A glance is local to the walker. Neither camera framing nor the
//! naturalist's journal decides which way the walker is looking.
use glam::{Vec2, Vec3, Vec3Swizzles};
use pyren3d_terrain::{
    fauna::{Activity, Animal, Species},
    OsmAreas,
};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Subject {
    Isard(usize),
    Griffon(usize),
    Lake,
}

impl Subject {
    fn group(self) -> usize {
        match self {
            Self::Isard(_) => 0,
            Self::Griffon(_) => 1,
            Self::Lake => 2,
        }
    }

    fn duration(self) -> f32 {
        match self {
            Self::Isard(_) => 3.2,
            Self::Griffon(_) => 4.8,
            Self::Lake => 4.,
        }
    }
}

pub struct View<'a> {
    pub eye: Vec3,
    pub heading: f32,
    pub range: f32,
    pub terrain: &'a dyn Fn(Vec2) -> Option<f32>,
    pub land: &'a dyn Fn(Vec2) -> Option<f32>,
    pub trees: &'a dyn Fn(Vec3, Vec3) -> bool,
}

impl View<'_> {
    // The runner mesh is mirrored around X. Its positive yaw turns left
    // while geographical bearings increase clockwise from north.
    fn angles(&self, point: Vec3, tracking: bool) -> Option<Vec2> {
        let v = point - self.eye;
        let horizontal = v.xz().length();
        if horizontal < 1. || v.length() > self.range {
            return None;
        }
        let (sin, cos) = self.heading.to_radians().sin_cos();
        let yaw = (sin * v.z - cos * v.x).atan2(sin * v.x + cos * v.z);
        let pitch = v.y.atan2(horizontal);
        if yaw.abs() > (if tracking { 100_f32 } else { 83_f32 }).to_radians()
            || pitch.abs() > 69_f32.to_radians()
        {
            return None;
        }
        let steps = (v.length() / 3.).ceil().clamp(3., 100.) as usize;
        for i in 1..steps {
            let p = self.eye.lerp(point, i as f32 / steps as f32);
            if (self.terrain)(p.xz())? >= p.y {
                return None;
            }
        }
        if (self.trees)(self.eye, point) {
            return None;
        }
        Some(Vec2::new(yaw.clamp(-1.1, 1.1), pitch.clamp(-0.49, 0.71)))
    }

    fn animal(&self, a: &Animal, tracking: bool) -> Option<(Vec2, f32)> {
        if a.activity == Activity::Shelter || a.point.distance(self.eye.xz()) > a.species.range() {
            return None;
        }
        let y = if a.species == Species::Isard {
            (self.land)(a.point)? + a.species.size() * 0.84
        } else {
            a.altitude
        };
        let point = Vec3::new(a.point.x, y, a.point.y);
        let distance = point.distance(self.eye);
        if distance > a.species.range() {
            return None;
        }
        Some((self.angles(point, tracking)?, distance))
    }

    // Sample open water, not the centre of a bounding box (possibly an
    // island). Keep that same spot throughout the glance along the shore.
    fn lake(&self, lakes: &OsmAreas) -> Option<(Vec3, Vec2)> {
        for offset in [45., -45., 70., -70., 20., -20., 0.] {
            let (x, z) = (self.heading + offset).to_radians().sin_cos();
            let ray = Vec2::new(x, z);
            for distance in [32., 64., 110., 165., 230., 15.] {
                let p = self.eye.xz() + ray * distance;
                if !lakes.in_water(p.x.into(), p.y.into()) {
                    continue;
                }
                if let Some(y) = (self.terrain)(p) {
                    let point = Vec3::new(p.x, y + 0.18, p.y);
                    if let Some(angles) = self.angles(point, false) {
                        return Some((point, angles));
                    }
                }
            }
        }
        None
    }
}

#[derive(Default)]
pub struct Gaze {
    pub subject: Option<Subject>,
    pub angles: Vec2,
    aim: Vec2,
    water: Vec3,
    remaining: f32,
    rest: f32,
    cooldown: [f32; 3],
    available: bool,
}

impl Gaze {
    fn release(&mut self) {
        if let Some(subject) = self.subject.take() {
            self.cooldown[subject.group()] = 18.;
            self.rest = 2.5;
            self.aim = Vec2::ZERO;
        }
    }

    /// The wildlife poll runs at 10 Hz. Track the same individual through
    /// a herd or a thermal, even when another comes closer.
    pub fn observe(&mut self, view: View<'_>, animals: &[Animal], lakes: &OsmAreas) {
        if !self.available || self.rest > 0. {
            return;
        }
        if view.range <= 0. {
            self.release();
            return;
        }
        if let Some(subject) = self.subject {
            let aim = match subject {
                Subject::Isard(i) | Subject::Griffon(i) => animals
                    .get(i)
                    .and_then(|a| view.animal(a, true))
                    .map(|(angles, _)| angles),
                Subject::Lake => view.angles(self.water, true),
            };
            if let Some(aim) = aim {
                self.aim = aim;
            } else {
                self.release();
            }
            return;
        }

        let nearest = animals
            .iter()
            .enumerate()
            .filter_map(|(i, a)| {
                let subject = match a.species {
                    Species::Isard => Subject::Isard(i),
                    Species::Griffon => Subject::Griffon(i),
                    _ => return None,
                };
                if self.cooldown[subject.group()] > 0. {
                    return None;
                }
                let (aim, distance) = view.animal(a, false)?;
                Some((subject, aim, distance))
            })
            .min_by(|a, b| a.2.total_cmp(&b.2));

        let (subject, aim) = if let Some((subject, aim, _)) = nearest {
            (subject, aim)
        } else {
            if self.cooldown[Subject::Lake.group()] > 0. {
                return;
            }
            let Some((water, aim)) = view.lake(lakes) else {
                return;
            };
            self.water = water;
            (Subject::Lake, aim)
        };
        self.subject = Some(subject);
        self.remaining = subject.duration();
        self.aim = aim;
    }

    /// Real seconds, independent of the pace of the expedition.
    pub fn advance(&mut self, dt: f32, available: bool) {
        self.available = available;
        self.rest = (self.rest - dt).max(0.);
        for timer in &mut self.cooldown {
            *timer = (*timer - dt).max(0.);
        }
        self.remaining = (self.remaining - dt).max(0.);
        if !available || self.remaining <= 0. {
            self.release();
        }
        let rate = if available { 4.5 } else { 10. };
        self.angles = self.angles.lerp(self.aim, 1. - (-rate * dt).exp());
        if self.subject.is_none() && self.angles.length_squared() < 1e-6 {
            self.angles = Vec2::ZERO;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use pyren3d_terrain::{
        fauna::Population, AreaKind, AreaPolygon, LocalProjection, OsmAreasExtract,
    };

    fn view() -> View<'static> {
        View {
            eye: Vec3::Y * 1.65,
            heading: 0.,
            range: 500.,
            terrain: &|_| Some(0.),
            land: &|_| Some(0.),
            trees: &|_, _| false,
        }
    }

    fn walkers_view() -> Gaze {
        let mut gaze = Gaze::default();
        gaze.advance(0.1, true);
        gaze
    }

    fn animal(species: Species, x: f32, z: f32) -> Animal {
        let mut a = Population::new(&LocalProjection::local_equirectangular(0.615, 42.66), 0.)
            .animals
            .into_iter()
            .find(|a| a.species == species)
            .unwrap();
        a.point = Vec2::new(x, z);
        a.altitude = 40.;
        a
    }

    #[test]
    fn one_isard_keeps_the_attention_until_it_passes_behind() {
        let mut g = walkers_view();
        let mut herd = [
            animal(Species::Isard, -18., 18.),
            animal(Species::Isard, 20., 24.),
        ];
        let dry = OsmAreas::default();
        g.observe(view(), &herd, &dry);
        assert_eq!(g.subject, Some(Subject::Isard(0)));
        g.advance(0.1, true);
        assert!(g.angles.x > 0. && g.angles.x < g.aim.x);
        herd[1].point = Vec2::new(4., 3.);
        herd[0].point = Vec2::new(-20., -1.);
        g.observe(view(), &herd, &dry);
        assert_eq!(g.subject, Some(Subject::Isard(0)));
        assert!(g.aim.x <= 1.1);
        herd[0].point.y = -30.;
        g.observe(view(), &herd, &dry);
        assert_eq!(g.subject, None);
        for _ in 0..40 {
            g.advance(0.1, true);
        }
        g.observe(view(), &herd, &dry);
        assert_eq!(g.subject, None);
        assert_eq!(g.angles, Vec2::ZERO);
        for _ in 0..150 {
            g.advance(0.1, true);
        }
        g.observe(view(), &herd, &dry);
        assert_eq!(g.subject, Some(Subject::Isard(1)));
    }

    #[test]
    fn an_ascending_griffon_crosses_the_path_and_is_lost_in_the_mist() {
        let mut g = walkers_view();
        let mut birds = [animal(Species::Griffon, 35., 70.)];
        let dry = OsmAreas::default();
        g.observe(view(), &birds, &dry);
        let start = g.aim;
        assert!(start.x < 0. && start.y > 0.);
        birds[0].point.x = -20.;
        birds[0].altitude += 25.;
        g.observe(view(), &birds, &dry);
        assert!(g.aim.x > 0. && g.aim.y > start.y);
        g.observe(
            View {
                range: 50.,
                ..view()
            },
            &birds,
            &dry,
        );
        assert_eq!(g.subject, None);
    }

    #[test]
    fn night_terrain_trees_and_shelter_prevent_a_glance() {
        let mut herd = [animal(Species::Isard, 2., 30.)];
        let mut g = walkers_view();
        let dry = OsmAreas::default();
        for blocked in [
            View {
                range: 0.,
                ..view()
            },
            View {
                terrain: &|p| Some(if p.y < 20. { 6. } else { 0. }),
                ..view()
            },
            View {
                trees: &|_, _| true,
                ..view()
            },
            View {
                heading: 180.,
                ..view()
            },
        ] {
            g.observe(blocked, &herd, &dry);
            assert_eq!(g.subject, None);
        }
        herd[0].activity = Activity::Shelter;
        g.observe(view(), &herd, &dry);
        assert_eq!(g.subject, None);
    }

    #[test]
    fn the_greeting_and_a_hand_near_the_face_take_priority() {
        use crate::adventure_gestures::{Gestures, Walk};
        use pyren3d_terrain::trail_mode::skeleton::gesture::{Gesture, Motion};
        let herd = [animal(Species::Isard, -18., 18.)];
        let dry = OsmAreas::default();
        for action in [None, Some(Gesture::Brow), Some(Gesture::Collar)] {
            let mut gestures = Gestures::default();
            let mut walk = Walk {
                moving: true,
                ..Walk::default()
            };
            walk.gear.jacket = true;
            gestures.advance(0.1, walk);
            gestures.gaze.observe(view(), &herd, &dry);
            gestures.advance(0.1, walk);
            assert!(gestures.gaze.angles.x > 0.);
            gestures.motion = action.map(|gesture| Motion {
                gesture,
                seconds: 0.,
            });
            walk.greeting = action.is_none();
            for _ in 0..8 {
                gestures.advance(0.1, walk);
                gestures.gaze.observe(view(), &herd, &dry);
            }
            assert_eq!(gestures.gaze.subject, None);
            assert_eq!(gestures.gaze.angles, Vec2::ZERO);
        }
    }

    #[test]
    fn a_walk_along_the_shore_keeps_one_point_on_the_water_then_looks_ahead() {
        let proj = LocalProjection::local_equirectangular(0.615, 42.66);
        let lake = AreaPolygon {
            osm_id: 1,
            kind: AreaKind::Water,
            flowing: false,
            name: None,
            rings: vec![[(15., 10.), (40., 10.), (40., 35.), (15., 35.)]
                .map(|(x, z)| proj.to_wgs84(x, z))
                .to_vec()],
        };
        let lakes = OsmAreasExtract {
            polygons: vec![lake],
            roads: vec![],
        }
        .project(&proj);
        let mut g = walkers_view();
        g.observe(view(), &[], &lakes);
        assert_eq!(g.subject, Some(Subject::Lake));
        let p = g.water;
        let start = g.aim;
        assert!(lakes.in_water(p.x.into(), p.z.into()) && start.x < 0.);
        g.observe(
            View {
                eye: view().eye + Vec3::Z * 10.,
                ..view()
            },
            &[],
            &lakes,
        );
        assert_eq!(g.water, p);
        assert!(g.aim.x < start.x);
        for _ in 0..41 {
            g.advance(0.1, true);
        }
        assert!(g.subject.is_none());
        assert!(g.angles.x < 0.);
        for _ in 0..20 {
            g.advance(0.1, true);
        }
        assert_eq!(g.angles, Vec2::ZERO);
    }
}
