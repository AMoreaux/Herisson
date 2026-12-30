//! Adventure elevation and terrain readings. They never grant access or reject a step.
use super::{ForecastTerrain, Sortie};
use crate::physio::materiel::{ground_at, Class};
use crate::trail_mode::{
    spec::MAX_SLOPE_DEG,
    speed::{slope_from_pair, SLOPE_TOLERANCE_DEG},
};
use crate::{AreaFlags, Difficulty};
use serde::Serialize;

/// Highest regional level needed at startup. The finer massif grid is bundled.
pub const REFERENCE_LEVEL: u32 = 4;

pub fn reference_height(
    layout: &crate::QuadtreeLayout,
    heights: &std::collections::HashMap<crate::TileId, Vec<u16>>,
    x: f64,
    y: f64,
) -> Option<f64> {
    crate::ridges::reference(layout, heights, x, y).map(f64::from)
}

/// A crest can pass between two walk ticks or two GPS samples. On the
/// triangular mesh all intermediate extrema lie on a grid edge or a
/// diagonal. Both possible diagonals are inexpensive to visit, and the
/// unused one lies on an already linear slope. The caller still commits
/// the endpoint once, with the same physiology and elapsed time.
pub(super) fn sample_relief(
    elevation: &mut crate::physio::session::Elevation,
    from: [f64; 2],
    to: [f64; 2],
    height: impl Fn(f64, f64) -> Option<f64>,
) {
    // At level six the local origin is a vertex of the 64 × 64 cells per tile.
    const SPACING: f64 = crate::ridges::ROOT_SIZE_M / (64. * 64.);
    let axes = |[x, y]: [f64; 2]| [x, y, x + y, x - y];
    let delta = [to[0] - from[0], to[1] - from[1]];
    let mut crossings: [(f64, f64); 4] = std::array::from_fn(|i| {
        let start = axes(from)[i] / SPACING;
        let step = axes(delta)[i] / SPACING;
        if step == 0. {
            return (f64::INFINITY, 0.);
        }
        let edge = if step > 0. {
            start.floor() + 1.
        } else {
            start.ceil() - 1.
        };
        ((edge - start) / step, step.abs().recip())
    });
    while let Some((next, stride)) = crossings
        .iter_mut()
        .min_by(|a, b| a.0.total_cmp(&b.0))
        .filter(|(t, _)| *t < 1.)
    {
        if let Some(h) = height(from[0] + delta[0] * *next, from[1] + delta[1] * *next) {
            elevation.push(h);
        }
        *next += *stride;
    }
}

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
            _ if angle.is_some_and(|s| s > MAX_SLOPE_DEG + SLOPE_TOLERANCE_DEG) => {
                Some(Passage::BeyondWalking)
            }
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
    slope_from_pair(x, y, heading, map.trail_bed(x, y), |[[ax, ay], [bx, by]]| {
        Some([map.surface_height(ax, ay)?, map.surface_height(bx, by)?])
    })
    .map(|s| s.atan().to_degrees())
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
    let ground = ground_at(
        x,
        y,
        &|a, b| map.surface_height(a, b).map(f64::from),
        flags,
        false,
    );
    let ground = super::seasonal_ground(ground, p, run.scene_unix_s());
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
    fn a_diagonal_crest_between_samples_counts_once_at_any_pace() {
        // The peak on x + y = 0 rises just beyond the five-metre threshold.
        // A three-metre step from x = 0 to x = 3 would miss it entirely.
        let height = |x: f64, y: f64| 1800. + (5.25 - (x + y).abs()).max(0.);
        for steps in [6, 19, 53] {
            for sign in [1., -1.] {
                let mut elevation = crate::physio::session::Elevation::resume(1800., 0., 0.);
                let mut from = [-9. * sign, -1.25];
                for i in 1..=steps {
                    let to = [sign * (18. * f64::from(i) / f64::from(steps) - 9.), -1.25];
                    sample_relief(&mut elevation, from, to, |x, y| Some(height(x, y)));
                    elevation.push(height(to[0], to[1]));
                    from = to;
                }
                assert_eq!(elevation.totals(), (5.25, 5.25));
            }
        }
    }

    #[test]
    fn streaming_a_higher_ridge_does_not_change_the_adventure_altitude() {
        let layout = crate::QuadtreeLayout {
            projection: crate::LocalProjection::local_equirectangular(0.61, 42.66),
            origin_x: 0.,
            origin_y: 0.,
            root_size_m: 1024.,
            max_level: 6,
            segments: 1,
        };
        let tile = |level| crate::TileId { level, x: 0, y: 0 };
        let mut heights = std::collections::HashMap::from([(tile(4), vec![33500; 4])]);
        assert_eq!(reference_height(&layout, &heights, 1., 1.), Some(3350.));
        heights.insert(tile(6), vec![33870; 4]);
        assert_eq!(
            crate::ground_height(&layout, &heights, 1.2, 1.),
            Some(3387.)
        );
        assert_eq!(reference_height(&layout, &heights, 1.2, 1.), Some(3350.));
    }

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

    struct Traverse;

    impl ForecastTerrain for Traverse {
        fn trail_bed(&self, x: f64, y: f64) -> Option<crate::trail_mode::tread::Bed> {
            (x.abs() <= 0.5).then_some(crate::trail_mode::tread::Bed {
                center: [0., y],
                axis: [0., 1.],
            })
        }
        fn elevation(&self, x: f64, _: f64) -> f64 {
            if x.abs() <= 0.5 {
                1500.
            } else {
                1500. - x
            }
        }
        fn surface_height(&self, x: f64, _: f64) -> Option<f32> {
            Some((1500. - x) as f32)
        }
        fn flags(&self, _: f64, _: f64) -> AreaFlags {
            AreaFlags::default()
        }
        fn difficulty(&self, _: [f64; 2]) -> Option<Difficulty> {
            // The grade is visible within three metres of the trail.
            Some(Difficulty::T4)
        }
        fn weather(&self, _: f64) -> Option<weather::Conditions> {
            None
        }
    }

    #[test]
    fn forecast_and_local_angle_use_the_tread_only_underfoot() {
        let at = |x| {
            let mut run = aventure::start(
                [x, 0., Traverse.elevation(x, 0.)],
                1_783_843_200.,
                SimWeather::None,
            );
            let reading = terrain_at(&Traverse, &run, [x, 0.], 90.);
            let (profile, _) =
                forecast_profile(&Traverse, &[[x, 0.], [x, 9.]], &mut run, |_, _, _, _| {});
            (reading, profile.last().unwrap()[2])
        };
        let (bed, passage) = at(0.25);
        let (bank, ledge) = at(2.);
        assert_eq!(bed.slope_deg, Some(0.));
        assert_eq!(bed.passage, Some(Passage::TechnicalTrail));
        assert_eq!(bank.slope_deg, Some(-45.));
        assert_eq!(angle(&Traverse, [0.61, 0.], 90.), Some(-45.));
        assert!(passage < ledge && ledge >= 9. / 0.18);
    }

    struct Hollow;
    impl ForecastTerrain for Hollow {
        fn elevation(&self, x: f64, y: f64) -> f64 {
            let (dx, dy) = (x + 7285., y - 4579.);
            2975. - 0.4 * dy + 0.012 * (dx * dx + dy * dy)
        }
        fn surface_height(&self, x: f64, y: f64) -> Option<f32> {
            Some(self.elevation(x, y) as f32)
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
    fn a_cold_dry_august_night_does_not_turn_a_hollow_into_a_snowfield() {
        use crate::physio::materiel::Winter;
        let [x, y] = [-7285., 4579.];
        let z = Hollow.elevation(x, y);
        let raw = ground_at(
            x,
            y,
            &|a, b| Some(Hollow.elevation(a, b)),
            Hollow.flags(x, y),
            false,
        );
        assert_eq!(raw.winter, Winter::Neve);
        assert!((15.0..30.0).contains(&raw.theta_deg));
        // 19 August at 03:32 in the game. Cold air, no recent precipitation.
        let night = 1_787_103_120.;
        let mut run = aventure::start([x, y, z], night, aventure::climate::simulation(night));
        let wx = run.wx_now().unwrap().wx(z);
        assert!((-1.5..-0.5).contains(&wx.t_c) && !wx.wet_ground);
        let dry = aventure::seasonal_ground(raw, [x, y], night);
        let impact = run.gear_eval(dry, z);
        assert_eq!(impact.class, Class::Dry);
        assert_eq!(impact.missing, None);
        assert_eq!(impact.v_max, None);
        assert!(!impact.precarious);
        assert_eq!(
            terrain_at(&Hollow, &run, [x, y], 90.).surface,
            Surface::Rock
        );
        let line = [[x - 2., y], [x, y]];
        let mut journey = Journey::default();
        journey.prepare(&mut run, 2, 1);
        let (_, supplies) = forecast_profile(&Hollow, &line, &mut run, |_, _, _, _| {});
        let info = journey.route_plan(&run, &line, &Pack::default(), supplies.gear);
        assert_eq!(info["gear"]["crampons"], false);
        assert_eq!(info["gear"]["axe"], false);
    }

    #[test]
    fn winter_hollows_and_mapped_ice_keep_their_gear_requirements() {
        use crate::physio::materiel::{Ground, Missing, Winter};
        let p = [-7285., 4579.];
        let raw = Ground {
            winter: Winter::Neve,
            theta_deg: 24.,
        };
        let january = 1_768_435_200.;
        let run = aventure::start(
            [p[0], p[1], 2975.],
            january,
            aventure::climate::simulation(january),
        );
        let winter = aventure::seasonal_ground(raw, p, january);
        assert_eq!(winter, raw);
        let impact = run.gear_eval(winter, 2975.);
        assert_eq!(impact.class, Class::Frozen);
        assert_eq!(impact.missing, Some(Missing::Crampons));
        let august = 1_787_103_120.;
        for winter in [Winter::Snow, Winter::Glacier] {
            let mapped = Ground { winter, ..raw };
            assert_eq!(aventure::seasonal_ground(mapped, p, august), mapped);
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
