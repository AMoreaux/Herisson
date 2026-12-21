//! Ephemeral walks on the local OSM paths.
//! The film clock is independent of exploration speed and never serialized.
pub mod ascent;
pub mod christmas;
pub mod crossing;
pub mod dream;
pub mod firefly;
pub mod passage;
pub mod tales;
use glam::DVec2;
use pyren3d_terrain::{LocalProjection, Trail};
pub use tales::Tale;

pub const END: f64 = 720.;
pub const ARRIVAL: f64 = 536.;
const DEPART: f64 = 28.;

pub fn ease(t: f64, start: f64, end: f64) -> f64 {
    let u = ((t - start) / (end - start)).clamp(0., 1.);
    u * u * (3. - 2. * u)
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Story {
    Dawn,
    Lake,
    Return,
    Firefly,
    Storm,
    Stars,
    Crossing,
    Dream,
    Tale(Tale),
}

impl Story {
    const ALL: [Self; 17] = [
        Self::Tale(Tale::Aurora),
        Self::Tale(Tale::Mirror),
        Self::Tale(Tale::Lantern),
        Self::Firefly,
        Self::Storm,
        Self::Stars,
        Self::Crossing,
        Self::Dream,
        Self::Tale(Tale::Race),
        Self::Tale(Tale::Bird),
        Self::Tale(Tale::Drop),
        Self::Tale(Tale::Eclipse),
        Self::Tale(Tale::Wolf),
        Self::Tale(Tale::Years),
        Self::Tale(Tale::Ember),
        Self::Tale(Tale::Wind),
        Self::Tale(Tale::Christmas),
    ];
    pub fn from_id(id: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|s| s.id() == id)
    }
    pub fn id(self) -> &'static str {
        match self {
            Self::Dawn => "aube",
            Self::Lake => "lac",
            Self::Return => "retour",
            Self::Firefly => "luciole",
            Self::Storm => "orage",
            Self::Stars => "etoiles",
            Self::Crossing => "traversee",
            Self::Dream => "songe",
            Self::Tale(k) => k.id(),
        }
    }

    pub fn duration(self) -> f64 {
        match self {
            Self::Crossing => 600.,
            Self::Tale(k) => k.duration(),
            Self::Firefly => 180.,
            Self::Storm => 240.,
            Self::Stars | Self::Dream => 300.,
            _ => END,
        }
    }
    pub fn bearing(self) -> f64 {
        match self {
            Self::Crossing => 315.,
            Self::Firefly | Self::Tale(_) => 90.,
            Self::Dream | Self::Stars | Self::Dawn => 180.,
            Self::Lake => 24.,
            Self::Storm => 150.,
            Self::Return => 293.,
        }
    }
}

pub struct Journey {
    pub story: Story,
    line: Vec<(f64, DVec2)>,
    pub christmas: Option<Box<christmas::Route>>,
    legs: Vec<Vec<(f64, DVec2)>>,
    #[cfg(target_arch = "wasm32")]
    pub detached: Option<(glam::Vec3, f32, f32)>,
    #[cfg(target_arch = "wasm32")]
    pub movement: u8,
    #[cfg(target_arch = "wasm32")]
    pub framing: [f64; 3],
    // Shared cue timeline, 0..720. Playback and audio use real seconds.
    pub time: f64,
    pub paused: bool,
}

impl Journey {
    pub fn from_trails(
        story: Story,
        trails: &[Trail],
        projection: LocalProjection,
    ) -> Option<Self> {
        if let Story::Tale(k) = story {
            return Self::tale(k, trails, projection);
        }
        if story == Story::Dream {
            return Self::dream(trails, projection);
        }
        if story == Story::Crossing {
            return Self::crossing(trails, projection);
        }
        if story == Story::Firefly {
            return Self::firefly(trails, projection);
        }
        let mut points = Vec::new();
        let ways: &[u64] = match story {
            Story::Lake => &[192728278],
            Story::Storm => &[1498147180, 451568261, 314843271],
            _ => &[1190012181, 219456594, 398181690, 1245189413],
        };
        for &id in ways {
            let trail = trails.iter().find(|way| way.osm_id == id)?;
            for &(lon, lat) in &trail.coords {
                let (x, z) = projection.to_local(lon, lat);
                points.push(DVec2::new(x, z));
            }
        }
        if story == Story::Return {
            // Stop on the path outside the hut.
            points = points.into_iter().skip(1).collect();
        }
        if !matches!(story, Story::Dawn | Story::Stars | Story::Storm) {
            points.reverse();
        }
        if story == Story::Lake {
            // The trail continues into the trees beyond the south shore.
            let (x, z) = projection.to_local(0.65651, 42.67824);
            let center = DVec2::new(x, z);
            let (i, _) = points.iter().enumerate().min_by(|(_, a), (_, b)| {
                a.distance_squared(center)
                    .total_cmp(&b.distance_squared(center))
            })?;
            points.truncate(i + 1);
        }
        Self::new(story, points)
    }

    fn new(story: Story, points: Vec<DVec2>) -> Option<Self> {
        let mut line = Vec::new();
        let mut length = 0.;
        for p in points {
            if let Some(&(_, last)) = line.last() {
                let step = p.distance(last);
                if step < 0.01 {
                    continue;
                }
                if step > 100. {
                    return None;
                }
                length += step;
            }
            line.push((length, p));
        }
        (if matches!(story, Story::Crossing | Story::Dream | Story::Storm) {
            length > 200.
        } else {
            length > 1000. && length < 1500.
        })
        .then(|| Self::with_line(story, line))
    }

    fn with_line(story: Story, line: Vec<(f64, DVec2)>) -> Self {
        Self {
            story,
            line,
            christmas: None,
            legs: vec![],
            #[cfg(target_arch = "wasm32")]
            detached: None,
            #[cfg(target_arch = "wasm32")]
            movement: 0,
            #[cfg(target_arch = "wasm32")]
            framing: [0.; 3],
            time: 0.,
            paused: true,
        }
    }

    pub fn seconds(&self) -> f64 {
        self.time * self.story.duration() / END
    }
    pub fn seek(&mut self, seconds: f64) {
        self.time = seconds.clamp(0., self.story.duration()) * END / self.story.duration();
        if self.time >= END {
            self.paused = true;
        }
    }
    pub fn advance(&mut self, dt: f64) {
        if !self.paused {
            self.time = (self.time + dt.clamp(0., 1.) * END / self.story.duration()).min(END);
            self.paused = self.time >= END;
        }
    }

    pub fn scene_ms(&self) -> f64 {
        // Local summer time in the Pyrenees, with timestamps in UTC.
        let (start, minutes) = match self.story {
            Story::Crossing => return self.crossing_clock(),
            Story::Tale(k) => return k.clock(self.seconds()),
            Story::Dream => (1_786_568_700_000., 95.),
            Story::Storm => (1_786_509_120_000., 84.), // 12 August, 06:32
            Story::Firefly => (1_786_566_900_000., 60.), // 12 August, 22:35
            Story::Stars => (1_786_558_800_000., 680.),
            Story::Dawn => (1_786_501_800_000., 187.), // 12 August, 04:30
            Story::Lake => (1_789_042_800_000., 100.), // 10 September, 14:20
            Story::Return => (1_786_557_000_000., 185.), // 12 August, 19:50
        };
        start + self.time * (minutes * 60_000. / END)
    }

    pub fn position(&self, offset: f64) -> DVec2 {
        self.position_at(self.seconds(), offset)
    }

    /// Round abrupt trail bends without delaying the shot. Symmetric samples
    /// also work after a seek and never pull the camera across a tunnel cut.
    pub fn camera_anchor(&self) -> DVec2 {
        let t = self.seconds();
        let here = self.position(0.);
        // The dream choreographs its own glide and instant return to camp.
        if matches!(self.story, Story::Dream | Story::Firefly | Story::Tale(_)) {
            return here;
        }
        let sample = |delta: f64| {
            let at = (t + delta).clamp(0., self.story.duration());
            if self.story == Story::Crossing && Self::chapter_at(at).0 != self.chapter().0 {
                here
            } else {
                self.position_at(at, 0.)
            }
        };
        (sample(-0.6) + sample(0.6) + 4. * (sample(-0.3) + sample(0.3)) + 6. * here) / 16.
    }

    /// Predict the next shot without advancing the clock or leaving a pause.
    pub fn ahead(&self) -> DVec2 {
        if self.story == Story::Crossing {
            let next = (self.chapter().0 + 1) as f64 * crossing::DURATION;
            return self.position_at((next + 4.).min(self.story.duration()), 0.);
        }
        let lookahead = if matches!(self.story, Story::Firefly | Story::Tale(_)) {
            3.
        } else {
            25.
        };
        self.position_at((self.seconds() + lookahead).min(self.story.duration()), 0.)
    }

    pub fn position_at(&self, seconds: f64, offset: f64) -> DVec2 {
        if let Story::Tale(k) = self.story {
            return self.tale_point(k, seconds, offset);
        }
        if self.story == Story::Firefly {
            return self.firefly_shot(seconds + offset * 0.02).point;
        }
        let (i, progress) = Self::chapter_at(seconds);
        let line = if self.story == Story::Crossing {
            &self.legs[i]
        } else {
            &self.line
        };
        let length = line.last().unwrap().0;
        // Start on the path outside the hut, never inside its footprint.
        let u =
            ((seconds * END / self.story.duration() - DEPART) / (ARRIVAL - DEPART)).clamp(0., 1.);
        // Short stories use a stretch of the path at normal walking speed.
        let (start, end) = match self.story {
            Story::Crossing => (0., length),
            Story::Dream => (0., length),
            Story::Storm => (0., length),
            Story::Stars => (length - 485., length),
            _ => (18., length),
        };
        let distance = if self.story == Story::Crossing {
            Self::crossing_distance(i, progress, length)
        } else if self.story == Story::Storm {
            self.ascent_distance(seconds)
        } else if self.story == Story::Dream {
            self.dream_distance(seconds)
        } else {
            start + (end - start) * u
        };
        Self::along(line, (distance + offset).clamp(0., end))
    }

    fn along(line: &[(f64, DVec2)], d: f64) -> DVec2 {
        let i = line.partition_point(|p| p.0 < d).max(1);
        let (a, p) = line[i - 1];
        let (b, q) = line[i];
        p.lerp(q, (d - a) / (b - a))
    }

    pub fn walking(&self) -> bool {
        !self.paused
            && self.story != Story::Firefly
            && if let Story::Tale(k) = self.story {
                k == Tale::Eclipse && self.seconds() < 222.
            } else if self.story == Story::Dream {
                (dream::RISE..dream::TAKEOFF).contains(&self.seconds())
            } else if self.story == Story::Crossing {
                self.seconds() < self.story.duration() - crossing::REST
            } else if self.story == Story::Storm {
                self.seconds() < ascent::ARRIVE
            } else {
                (DEPART..ARRIVAL).contains(&self.time)
            }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn soundtrack_ids_round_trip() {
        for story in Story::ALL {
            assert!(Story::from_id(story.id()) == Some(story));
        }
        assert!(Story::from_id("").is_none());
    }
    #[test]
    fn camera_stays_with_the_walker_even_at_cuts() {
        let trails =
            pyren3d_terrain::parse_trails(include_str!("../assets/trails.geojson")).unwrap();
        let proj = LocalProjection::local_equirectangular(0.64, 42.69);
        for story in Story::ALL {
            let mut j = Journey::from_trails(story, &trails, proj).unwrap();
            for frame in 0..=(story.duration() as usize * 10) {
                j.seek(frame as f64 / 10.);
                assert!(j.camera_anchor().distance(j.position(0.)) < 0.7);
            }
        }
    }
    #[test]
    fn actual_route_connects_refuge_and_pass() {
        let trails =
            pyren3d_terrain::parse_trails(include_str!("../assets/trails.geojson")).unwrap();
        let proj = LocalProjection::local_equirectangular(0.64, 42.69);
        let mut d = Journey::from_trails(Story::Dawn, &trails, proj).unwrap();
        d.time = ARRIVAL;
        let end = d.position(0.);
        let (x, z) = proj.to_local(0.64119, 42.69266);
        assert!(end.distance(DVec2::new(x, z)) < 0.01);
    }
    #[test]
    fn alternate_routes_reach_the_lake_and_hut() {
        let trails =
            pyren3d_terrain::parse_trails(include_str!("../assets/trails.geojson")).unwrap();
        let proj = LocalProjection::local_equirectangular(0.64, 42.69);
        for (story, lon, lat, minutes) in [
            (Story::Lake, 0.65632, 42.67793, 100.),
            (Story::Return, 0.64211, 42.70015, 185.),
        ] {
            let mut j = Journey::from_trails(story, &trails, proj).unwrap();
            let start = j.scene_ms();
            let target = match story {
                Story::Lake => (0.65651, 42.67824),
                _ => (0.641882, 42.700224),
            };
            let (tx, tz) = proj.to_local(target.0, target.1);
            j.time = END;
            let (x, z) = proj.to_local(lon, lat);
            let direction = (tx - x).atan2(tz - z).to_degrees().rem_euclid(360.);
            assert!((j.story.bearing() - direction).abs() < 5.);
            assert!(j.position(0.).distance(DVec2::new(x, z)) < 0.01);
            assert_eq!(j.scene_ms() - start, minutes * 60_000.);
        }
    }
    #[test]
    fn short_stories_keep_real_seconds_and_walking_speed() {
        let trails =
            pyren3d_terrain::parse_trails(include_str!("../assets/trails.geojson")).unwrap();
        let proj = LocalProjection::local_equirectangular(0.64, 42.69);
        for (story, seconds) in [(Story::Storm, 240.), (Story::Stars, 300.)] {
            let mut j = Journey::from_trails(story, &trails, proj).unwrap();
            j.seek(seconds / 2.);
            assert_eq!(j.time, 360.);
            j.paused = false;
            let p = j.position(0.);
            j.advance(1.);
            assert!((j.seconds() - seconds / 2. - 1.).abs() < 1e-6);
            assert!(j.walking() && j.position(0.).distance(p) < 2.6);
            j.seek(seconds);
            assert!(j.paused && !j.walking());
            assert_eq!(j.seconds(), seconds);
        }
    }
    #[test]
    fn dawn_stops_at_pass_and_pause_preserves_scene() {
        let mut d = Journey::new(
            Story::Dawn,
            (0..=120).map(|i| DVec2::new(0., -10. * i as f64)).collect(),
        )
        .unwrap();
        d.advance(1.);
        assert_eq!(d.time, 0.);
        assert_eq!(d.position(0.).y, -18.);
        d.paused = false;
        d.time = 200.;
        assert!(d.walking());
        let p = d.position(0.);
        d.advance(0.5);
        assert!(d.position(0.).y < p.y);
        d.paused = true;
        let sky = d.scene_ms();
        d.advance(1.);
        assert_eq!(sky, d.scene_ms());
        d.time = ARRIVAL;
        assert_eq!(d.position(0.).y, -1200.);
        d.paused = false;
        d.time = END - 0.1;
        d.advance(1.);
        assert!(d.paused && !d.walking());
        assert_eq!(d.time, END);
        assert_eq!(d.position(0.).y, -1200.);
        assert_eq!(ease(END, 640., 705.), 1.);
        assert!(Journey::new(Story::Dawn, vec![DVec2::ZERO, DVec2::splat(900.)]).is_none());
    }
}
