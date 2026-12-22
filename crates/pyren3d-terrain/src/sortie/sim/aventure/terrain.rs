//! Descriptive terrain readings only. They never grant access or reject a step.
use super::{ForecastTerrain, Sortie};
use crate::physio::materiel::{ground_at, Class};
use crate::trail_mode::{spec::MAX_SLOPE_DEG, speed::slope_along};
use crate::{AreaFlags, Difficulty};
use serde::Serialize;

// Game threshold for highlighting a steep section, not a climbing grade.
const STEEP_DEG: f64 = 30.;

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
enum Surface {
    Water,
    Glacier,
    Frozen,
    Snow,
    Scree,
    Rock,
    Ground,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
enum Passage {
    BeyondWalking,
    Glacier,
    Frozen,
    SteepSnow,
    SteepRock,
    Steep,
    TechnicalTrail,
}

#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerrainReading {
    surface: Surface,
    trail_grade: Option<&'static str>,
    slope_deg: Option<f64>,
    passage: Option<Passage>,
}

impl TerrainReading {
    pub fn downhill_rock(self) -> bool {
        self.passage == Some(Passage::SteepRock) && self.slope_deg.is_some_and(|s| s < 0.)
    }

    pub fn walkable_lip(self) -> bool {
        matches!(self.surface, Surface::Rock | Surface::Ground)
            && self
                .slope_deg
                .is_some_and(|s| (-5.0..STEEP_DEG).contains(&s))
    }

    pub fn uphill_rock(self) -> bool {
        self.passage == Some(Passage::SteepRock) && self.slope_deg.is_some_and(|s| s > 0.)
    }

    pub(super) fn classify(
        flags: AreaFlags,
        class: Class,
        difficulty: Option<Difficulty>,
        slope_deg: Option<f64>,
    ) -> Self {
        let surface = match class {
            _ if flags.water => Surface::Water,
            _ if flags.glacier => Surface::Glacier,
            Class::Glacier => Surface::Glacier,
            Class::Frozen => Surface::Frozen,
            Class::Snow => Surface::Snow,
            Class::Dry if flags.scree => Surface::Scree,
            Class::Dry if flags.bare_rock => Surface::Rock,
            Class::Dry => Surface::Ground,
        };
        let slope_deg = slope_deg.filter(|s| s.is_finite() && !flags.water);
        let angle = slope_deg.map(f64::abs);
        let passage = match surface {
            Surface::Water => None,
            _ if angle.is_some_and(|s| s > MAX_SLOPE_DEG) => Some(Passage::BeyondWalking),
            Surface::Glacier => Some(Passage::Glacier),
            Surface::Frozen => Some(Passage::Frozen),
            _ if angle.is_some_and(|s| s >= STEEP_DEG) => Some(match surface {
                Surface::Snow => Passage::SteepSnow,
                Surface::Rock => Passage::SteepRock,
                _ => Passage::Steep,
            }),
            _ if matches!(
                difficulty,
                Some(Difficulty::T4 | Difficulty::T5 | Difficulty::T6)
            ) =>
            {
                Some(Passage::TechnicalTrail)
            }
            _ => None,
        };
        Self {
            surface,
            trail_grade: difficulty.and_then(Difficulty::grade),
            slope_deg,
            passage,
        }
    }
}

pub(super) fn angle(map: &impl ForecastTerrain, [x, y]: [f64; 2], heading: f64) -> Option<f64> {
    slope_along(x, y, heading, &|a, b| map.surface_height(a, b)).map(|s| s.atan().to_degrees())
}

/// Read the terrain facing the avatar, independently of camera and speed.
pub fn terrain_at(
    map: &impl ForecastTerrain,
    run: &Sortie,
    p: [f64; 2],
    heading: f64,
) -> TerrainReading {
    let [x, y] = p;
    let flags = map.flags(x, y);
    let ground = ground_at(x, y, &|a, b| Some(map.elevation(a, b)), flags, false);
    TerrainReading::classify(
        flags,
        run.gear_eval(ground, map.elevation(x, y)).class,
        map.difficulty(p),
        angle(map, p, heading),
    )
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Section {
    from_m: f64,
    to_m: f64,
    peak: TerrainReading,
}

/// Bound the size of the route preview even on a noisy, very long track.
#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TechnicalProfile {
    sections: Vec<Section>,
    truncated: bool,
    missing_slope: bool,
    first_beyond_walking_m: Option<f64>,
    #[serde(skip)]
    continuous: bool,
}

impl TechnicalProfile {
    pub(super) fn push(&mut self, from: f64, to: f64, reading: TerrainReading) {
        if to <= from {
            return;
        }
        self.missing_slope |= reading.surface != Surface::Water && reading.slope_deg.is_none();
        if reading.passage.is_none() {
            self.continuous = false;
            return;
        }
        if reading.passage == Some(Passage::BeyondWalking) {
            self.first_beyond_walking_m.get_or_insert(to);
        }
        if self.truncated {
            return;
        }
        if let Some(last) = self.sections.last_mut().filter(|_| self.continuous) {
            let peak = last.peak;
            if peak.passage == reading.passage
                && peak.surface == reading.surface
                && (matches!(
                    peak.passage,
                    Some(Passage::Glacier | Passage::Frozen | Passage::TechnicalTrail)
                ) || peak.slope_deg.map(f64::is_sign_negative)
                    == reading.slope_deg.map(f64::is_sign_negative))
            {
                last.to_m = to;
                if reading.slope_deg.map(f64::abs) > peak.slope_deg.map(f64::abs) {
                    last.peak = reading;
                }
                return;
            }
        }
        if self.sections.len() >= 32 {
            self.truncated = true;
            return;
        }
        self.sections.push(Section {
            from_m: from,
            to_m: to,
            peak: reading,
        });
        self.continuous = true;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        aventure::{self, forecast_profile, pack::Pack, Journey},
        sortie::sim::SimWeather,
        weather,
    };

    #[test]
    fn slope_thresholds_use_unsigned_degrees_but_keep_the_direction() {
        for sign in [-1., 1.] {
            for (angle, expected) in [
                (29.99, None),
                (30., Some(Passage::Steep)),
                (50., Some(Passage::Steep)),
                (50.01, Some(Passage::BeyondWalking)),
            ] {
                let r = TerrainReading::classify(
                    AreaFlags::default(),
                    Class::Dry,
                    None,
                    Some(angle * sign),
                );
                assert_eq!(r.passage, expected);
                assert_eq!(r.slope_deg, Some(angle * sign));
            }
        }
    }

    #[test]
    fn surface_and_trail_evidence_do_not_invent_a_cliff() {
        let rock = AreaFlags {
            bare_rock: true,
            ..Default::default()
        };
        let sample = |flags, class, deg| TerrainReading::classify(flags, class, None, Some(deg));
        assert!(sample(rock, Class::Dry, 30.).uphill_rock());
        assert!(!sample(rock, Class::Dry, -38.).uphill_rock());
        assert!(sample(rock, Class::Dry, -38.).downhill_rock());
        assert!(!sample(rock, Class::Dry, -29.).downhill_rock());
        assert!(!sample(rock, Class::Dry, -51.).downhill_rock());
        assert!(!sample(rock, Class::Frozen, -38.).downhill_rock());
        assert!(!sample(rock, Class::Dry, 51.).uphill_rock());
        assert!(!sample(rock, Class::Frozen, 38.).uphill_rock());
        assert_eq!(
            sample(rock, Class::Dry, 38.).passage,
            Some(Passage::SteepRock)
        );
        assert_eq!(
            sample(rock, Class::Snow, 38.).passage,
            Some(Passage::SteepSnow)
        );
        assert_eq!(
            sample(rock, Class::Frozen, 5.).passage,
            Some(Passage::Frozen)
        );
        assert_eq!(
            sample(rock, Class::Glacier, 0.).passage,
            Some(Passage::Glacier)
        );
        let scree = AreaFlags {
            scree: true,
            ..rock
        };
        assert_eq!(sample(scree, Class::Dry, 38.).surface, Surface::Scree);
        let lake = sample(
            AreaFlags {
                water: true,
                glacier: true,
                ..rock
            },
            Class::Glacier,
            80.,
        );
        assert_eq!(
            (lake.surface, lake.passage, lake.slope_deg),
            (Surface::Water, None, None)
        );
        for (grade, technical) in [
            (Difficulty::Unrated, false),
            (Difficulty::T3, false),
            (Difficulty::T4, true),
            (Difficulty::T6, true),
        ] {
            let r = TerrainReading::classify(rock, Class::Dry, Some(grade), None);
            assert_eq!(r.passage.is_some(), technical);
            assert!(r.slope_deg.is_none());
        }
    }

    struct Ledge;
    impl ForecastTerrain for Ledge {
        fn elevation(&self, x: f64, _: f64) -> f64 {
            1500. + x.clamp(0., 2.) * 2.
        }
        fn surface_height(&self, x: f64, y: f64) -> Option<f32> {
            (y < 10.).then(|| self.elevation(x, y) as f32)
        }
        fn flags(&self, _: f64, _: f64) -> AreaFlags {
            AreaFlags {
                bare_rock: true,
                ..Default::default()
            }
        }
        fn difficulty(&self, _: [f64; 2]) -> Option<Difficulty> {
            None
        }
        fn weather(&self, _: f64) -> Option<weather::Conditions> {
            None
        }
    }

    #[test]
    fn walking_across_the_face_and_crossing_the_ledge_are_different() {
        let mut run = aventure::start([0., 0., 1500.], 1_783_843_200., SimWeather::None);
        let along = terrain_at(&Ledge, &run, [1., 0.], 0.);
        let up = terrain_at(&Ledge, &run, [1., 0.], 90.);
        assert_eq!(along.passage, None);
        assert_eq!(up.passage, Some(Passage::BeyondWalking));
        // A 3 m endpoint probe alone would miss the first metre.
        let line = [[0., 0.], [3., 0.], [3., 0.], [0., 0.], [0., 12.]];
        let (_, supplies) = forecast_profile(&Ledge, &line, &mut run, |_, _, _, _| {});
        let j = Journey::default();
        let info = j.route_plan(&run, &line, &Pack::default(), supplies.gear);
        let profile = &info["technical"];
        assert_eq!(profile["missingSlope"], true);
        assert_eq!(profile["firstBeyondWalkingM"], 1.);
        let sections = profile["sections"].as_array().unwrap();
        // ±1 m sees a 45° shoulder on either side of the steepest point.
        // On the return leg both shoulders are sampled before the turn north.
        assert_eq!(sections.len(), 5);
        assert_eq!(sections[1]["peak"]["slopeDeg"], 45.);
        assert_eq!(sections[2]["peak"]["slopeDeg"], -45.);
        assert_eq!(sections[4]["peak"]["slopeDeg"], -45.);
        assert_eq!(sections[0]["peak"]["passage"], "beyondWalking");
        assert_eq!(sections[0]["peak"]["surface"], "rock");
        assert_eq!(sections[0]["peak"]["slopeDeg"], up.slope_deg.unwrap());
        assert!(sections[3]["peak"]["slopeDeg"].as_f64().unwrap() < -50.);
        assert_eq!(info["firstBlock"], j.route_info(&run, &line)["firstBlock"]);
    }

    #[test]
    fn sections_merge_adjacent_samples_but_split_at_turns_and_gaps() {
        let mut profile = TechnicalProfile::default();
        for (i, slope) in [31., 48., 32., -34., 0., -33.].into_iter().enumerate() {
            profile.push(
                i as f64,
                i as f64 + 1.,
                TerrainReading::classify(Default::default(), Class::Dry, None, Some(slope)),
            );
        }
        assert_eq!(profile.sections.len(), 3);
        let first = &profile.sections[0];
        assert_eq!(
            (first.from_m, first.to_m, first.peak.slope_deg),
            (0., 3., Some(48.))
        );
        assert_eq!(profile.sections[2].from_m, 5.);
        assert_eq!(profile.first_beyond_walking_m, None);
    }

    #[test]
    fn summary_keeps_the_first_limit_after_truncation() {
        let mut profile = TechnicalProfile::default();
        for i in 0..80 {
            let slope = match i {
                79 => 60.,
                _ if i % 2 == 0 => 32.,
                _ => 0.,
            };
            profile.push(
                i as f64,
                i as f64 + 1.,
                TerrainReading::classify(Default::default(), Class::Dry, None, Some(slope)),
            );
        }
        assert!(profile.truncated);
        assert_eq!(profile.sections.len(), 32);
        assert_eq!(profile.first_beyond_walking_m, Some(80.));
    }
}
