//! The GPS profile is shared by the viewer and the native expedition replay.
//! The path supplies the walking height. Directional probes select their own axis.
use super::super::{terrain, SPEED};
use super::{Sortie, Supplies};
use crate::{aventure_atlas::FirstApproach, weather, AreaFlags, Difficulty};

pub trait ForecastTerrain {
    /// Simulated seconds until the walker can aim at the next GPS point.
    /// Use a stable 60 Hz frame for the viewer, independent of transient lag.
    fn steering_interval_s(&self) -> f64 {
        let frame = SPEED / 60.;
        frame / (frame / crate::physio::params::Params::v1().sortie.image_max_s).ceil()
    }

    /// Height under the walker, including the cut across the hillside.
    fn elevation(&self, x: f64, y: f64) -> f64;
    /// Natural ground for equipment and already projected slope probes.
    fn surface_height(&self, x: f64, y: f64) -> Option<f32>;
    fn trail_bed(&self, _x: f64, _y: f64) -> Option<crate::trail_mode::tread::Bed> {
        None
    }
    fn flags(&self, x: f64, y: f64) -> AreaFlags;
    fn difficulty(&self, point: [f64; 2]) -> Option<Difficulty>;
    fn weather(&self, height: f64) -> Option<weather::Conditions>;
    fn first_approach(&self) -> Option<&FirstApproach> {
        None
    }
}

/// Each reversed entry holds remaining metres, ascent, seconds and descent.
/// Sample the departure and each step of at most three metres. The caller
/// supplies a private runner and decides which water sources are known.
pub fn forecast_profile(
    map: &impl ForecastTerrain,
    line: &[[f64; 2]],
    run: &mut Sortie,
    mut sample: impl FnMut([f64; 2], bool, &mut Sortie, &Supplies),
) -> (Vec<[f64; 4]>, Supplies) {
    let mut supplies = Supplies::new(run);
    let mut grade = crate::trail_mode::grade::GradeWindow::default();
    // A known spring can already be within reach before the first step.
    if let Some(&[x, y]) = line.first() {
        run.rt.session.seed_elevation(map.elevation(x, y));
        let swimming = map.flags(x, y).water;
        if !swimming {
            grade.sample(x, y, map.elevation(x, y));
        }
        sample([x, y], swimming, run, &supplies);
    }
    // The projected session already applies the same elevation filter as the
    // walk. Keep its running totals, including the starting value on a replan,
    // so a pending rise survives bends without counting past climbs again.
    let mut profile = vec![[0., run.rt.session.ascent_m, 0., run.rt.session.descent_m]];
    let (mut length, mut seconds) = (0., 0.);
    let interval = map.steering_interval_s();
    assert!(interval.is_finite() && interval > 0.);
    for pair in line.windows(2) {
        let segment_start = seconds;
        let [x, y] = pair[0];
        let [u, v] = pair[1];
        let len = (x - u).hypot(y - v);
        let heading = (u - x).atan2(v - y).to_degrees();
        // A three-metre step can straddle the entire path, even when both
        // endpoints are on the hillside. Integrate every metre while keeping
        // the existing spacing of water and food decisions.
        let intervals = (len / 3.).ceil().max(1.) as usize;
        let parts = (len / intervals as f64).ceil().max(1.) as usize;
        let steps = intervals * parts;
        let mut last = map.elevation(x, y);
        let mut previous = [x, y];
        for k in 1..=steps {
            let f = k as f64 / steps as f64;
            let (a, b) = (x + (u - x) * f, y + (v - y) * f);
            let height = map.elevation(a, b);
            let delta = height - last;
            let ds = len / steps as f64;
            let flags = map.flags(a, b);
            let mx = a - (u - x) / (2. * steps as f64);
            let my = b - (v - y) / (2. * steps as f64);
            let mut footing = Default::default();
            let slope = if flags.water {
                grade = Default::default();
                0.
            } else {
                let z = map.elevation(mx, my);
                let bed = map.trail_bed(mx, my);
                footing = crate::trail_mode::exposed::footing(mx, my, heading, bed, |x, y| {
                    map.surface_height(x, y)
                });
                grade
                    .sample(mx, my, z)
                    .or(footing.grade)
                    .unwrap_or(delta / ds.max(1e-6))
            };
            let wx = map.weather(height);
            let at = {
                use crate::physio::{
                    materiel::ground_at,
                    model::{m_tech, Conditions, Surface},
                    params::Params,
                };
                let surface = if flags.glacier {
                    Surface::Glacier
                } else if flags.scree {
                    Surface::Scree
                } else if flags.bare_rock {
                    Surface::Rock
                } else {
                    Surface::Normal
                };
                let difficulty = map.difficulty([a, b]);
                let base = weather::m_tech_with_grip(
                    Params::v1(),
                    weather::MeteoParams::v1(),
                    difficulty,
                    surface,
                    wx.map(|w| w.grip()).unwrap_or_default(),
                );
                let ground = ground_at(
                    a,
                    b,
                    &|x, y| map.surface_height(x, y).map(f64::from),
                    flags,
                    false,
                );
                let ground = super::super::seasonal_ground(ground, [a, b], run.scene_unix_s());
                let impact = run.gear_eval(ground, height);
                let exempt = map
                    .first_approach()
                    .is_some_and(|path| path.allows([a, b], &impact));
                supplies.sample_grade = difficulty;
                supplies.sample_need = if exempt {
                    Default::default()
                } else {
                    impact.need
                };
                let end = length + f * len;
                supplies.gear.sample(impact, end, exempt);
                let local = if flags.water {
                    None
                } else {
                    terrain::angle(map, [a, b], heading)
                };
                if ds > 0. {
                    supplies.gear.technical.push(
                        (end - ds).max(0.),
                        end,
                        terrain::TerrainReading::classify(flags, impact.class, difficulty, local),
                    );
                }
                run.rt.mods = weather::physio_modifiers(Default::default(), wx.as_ref());
                run.rt.mods.trail = Some(
                    m_tech(Params::v1(), difficulty, surface) > 1.
                        || !matches!(difficulty, Some(crate::Difficulty::Unrated)),
                );
                run.rt.mods.v_max_mps = impact.v_max;
                run.rt.mods.walk_only = impact.walk_only;
                run.apply_lighting();
                run.rt.mods.wind_alignment = wx.map(|w| w.wind_alignment(heading));
                if let Some(h) = run.rt.hydration.as_mut() {
                    h.apparent_c = wx.map(|w| w.apparent_c);
                }
                if let Some(t) = run.rt.thermal.as_mut() {
                    t.weather = wx
                        .as_ref()
                        .map(crate::physio::thermique::ThermalWeather::of);
                }
                Conditions {
                    slope,
                    altitude_m: height,
                    moving: true,
                    m_tech: run.gear_tech(base, impact, surface, wx.is_some_and(|w| w.wet)),
                }
            };
            // The walker is clipped at the target until the next steering
            // update. Interior terrain samples do not change the target.
            let bend = (k == steps).then_some((seconds - segment_start, interval));
            if !flags.water {
                terrain::sample_relief(
                    run.rt.session.seed_elevation(last),
                    previous,
                    [a, b],
                    |x, y| Some(map.elevation(x, y)),
                );
            }
            seconds += supplies.project_sample(
                run,
                at,
                [a, b, height],
                ds,
                bend,
                (footing, grade.steepest()),
            );
            if !flags.water {
                grade.sample(a, b, height);
            }
            if k % parts == 0 {
                sample([a, b], flags.water, run, &supplies);
            }
            last = height;
            previous = [a, b];
        }
        length += len;
        profile.push([
            length,
            run.rt.session.ascent_m,
            seconds,
            run.rt.session.descent_m,
        ]);
    }
    // The GPS interpolates backwards from the destination.
    profile.reverse();
    for [d, h, t, down] in &mut profile {
        *d = length - *d;
        *h = run.rt.session.ascent_m - *h;
        *t = seconds - *t;
        *down = run.rt.session.descent_m - *down;
    }
    (profile, supplies)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{aventure, sortie::sim::SimWeather};

    struct Ridge;

    impl ForecastTerrain for Ridge {
        fn elevation(&self, x: f64, _: f64) -> f64 {
            1800. + x * 0.125
        }
        fn surface_height(&self, _: f64, _: f64) -> Option<f32> {
            None // Use the altitude delta if the visible mesh is not ready.
        }
        fn flags(&self, _: f64, _: f64) -> AreaFlags {
            AreaFlags::default()
        }
        fn difficulty(&self, [_, y]: [f64; 2]) -> Option<Difficulty> {
            (y >= 3.).then_some(Difficulty::T3)
        }
        fn weather(&self, _: f64) -> Option<weather::Conditions> {
            None
        }
    }

    #[test]
    fn technical_sample_is_local_and_tracks_the_return_leg() {
        let mut run = aventure::start([0., 0., 1800.], 1_783_843_200., SimWeather::None);
        let mut marks = Vec::new();
        forecast_profile(
            &Ridge,
            &[[0., 0.], [0., 6.], [0., 0.]],
            &mut run,
            |_, _, trial, forecast| {
                marks.push((
                    trial.rt.session.distance_m.round() as u32,
                    forecast.sample_grade,
                ));
            },
        );
        assert_eq!(
            marks,
            [
                (0, None),
                (3, Some(Difficulty::T3)),
                (6, Some(Difficulty::T3)),
                (9, Some(Difficulty::T3)),
                (12, None)
            ]
        );
    }

    #[test]
    fn short_downhill_targets_follow_the_viewer_clock() {
        use crate::sortie::clock::Accumulator;
        use crate::trail_mode::speed::{FreeRunner, WalkPath};

        // Even a target closer than a single step uses one steering update.
        let line: Vec<_> = (0..=8).map(|i| [-0.01 * f64::from(i), 0.]).collect();
        let mut path = WalkPath::default();
        let mut walker = FreeRunner::new(0., 0., 0.);
        path.start(&mut walker, line.clone());
        let mut clock = Accumulator::default();
        let mut elapsed = 0.;
        for _ in 0..8 {
            for (dt, _) in aventure::frame(&mut clock, 1. / 60.).manual_intervals() {
                let (_, remaining) = path.steering(&walker).unwrap();
                let step = remaining.min(dt); // 1 m/s, clipped at the target
                walker.x -= step;
                path.commit_step(&mut walker, step);
                elapsed += dt;
            }
        }
        assert!(walker.target.is_none());
        let mut run = aventure::start([0., 0., 1800.], 1_783_843_200., SimWeather::None);
        let start = run.rt.state.elapsed_s;
        let (profile, _) = forecast_profile(&Ridge, &line, &mut run, |_, _, _, _| {});
        let [metres, up, seconds, _] = *profile.last().unwrap();
        assert!((seconds - elapsed).abs() < 1e-8);
        assert!((run.rt.state.elapsed_s - start - seconds).abs() < 1e-8);
        assert!((run.rt.session.distance_m - 0.08).abs() < 1e-8);
        assert!((metres - 0.08).abs() < 1e-8);
        assert_eq!(up, 0.);
    }

    #[test]
    fn downhill_samples_do_not_each_round_to_a_steering_tick() {
        let mut run = aventure::start([0., 0., 1800.], 1_783_843_200., SimWeather::None);
        let mut elapsed = Vec::new();
        let line = [[0., 0.], [-30., 0.], [-30., 0.]];
        let (profile, _) = forecast_profile(&Ridge, &line, &mut run, |_, _, trial, _| {
            elapsed.push(trial.rt.state.elapsed_s);
        });
        let tick = Ridge.steering_interval_s();
        let ticks = |s: f64| (s - elapsed[0]) / tick;
        assert!(elapsed[1..10]
            .iter()
            .any(|&s| (ticks(s) - ticks(s).round()).abs() > 0.01));
        assert!((ticks(elapsed[10]) - ticks(elapsed[10]).round()).abs() < 1e-8);
        assert_eq!(elapsed[10], elapsed[11]);
        assert_eq!(profile[0], profile[1]);
    }

    #[test]
    fn remaining_ascent_follows_the_session_through_bends_and_reversals() {
        let mut run = aventure::start([0., 0., 1800.], 1_783_843_200., SimWeather::None);
        // Relative heights: 0, 5, 6, 4, 7, 0, 5, 6 m. The two-metre dip
        // does not start a new climb. Crossing the threshold credits the full rise.
        let line = [0., 40., 48., 32., 56., 0., 40., 48.].map(|x| [x, 0.]);
        let (profile, _) = forecast_profile(&Ridge, &line, &mut run, |_, _, _, _| {});
        let remaining: Vec<_> = profile.iter().rev().map(|p| p[1]).collect();
        assert_eq!(remaining, [13., 13., 7., 7., 6., 6., 6., 0.]);
        assert_eq!(run.rt.session.ascent_m, 13.);
        let down: Vec<_> = profile.iter().rev().map(|p| p[3]).collect();
        assert_eq!(down, [7., 7., 7., 7., 7., 0., 0., 0.]);
    }

    #[test]
    fn recalculation_preserves_a_pending_rise_and_excludes_prior_climbs() {
        let mut run = aventure::start([0., 0., 1800.], 1_783_843_200., SimWeather::None);
        for h in [1790., 1800., 1794., 1798.] {
            run.rt.session.record(1., 1., [0., 0., h], true, 1, 400.);
        }
        assert_eq!(run.rt.session.ascent_m, 10.);
        let line = [[-16., 0.], [-8., 0.], [0., 0.]];
        let (profile, _) = forecast_profile(&Ridge, &line, &mut run, |_, _, _, _| {});
        assert_eq!(profile[2][1], 6.);
        assert_eq!(profile[2][3], 0.);
        assert_eq!(profile[1][1], 6.);
        assert_eq!(profile[0][1], 0.);
        assert_eq!(run.rt.session.ascent_m, 16.);
        let (repeat, _) =
            forecast_profile(&Ridge, &[[0., 0.], [0., 0.]], &mut run, |_, _, _, _| {});
        assert_eq!(repeat, [[0.; 4]; 2]);
    }

    #[test]
    fn sample_forward_and_report_remaining_walk_from_each_bend() {
        let mut run = aventure::start([0., 0., 1800.], 1_783_843_200., SimWeather::None);
        let mut points = Vec::new();
        let (profile, _) = forecast_profile(
            &Ridge,
            &[[0., 0.], [8., 0.], [2., 0.]],
            &mut run,
            |p, _, _, _| points.push(p),
        );
        assert_eq!(points.len(), 6);
        assert!(points.windows(2).all(|p| (p[1][0] - p[0][0]).abs() <= 3.));
        assert_eq!(points[0], [0., 0.]);
        assert_eq!(points[3], [8., 0.]);
        assert_eq!(points[5], [2., 0.]);
        assert_eq!(profile.len(), 3);
        assert_eq!(profile[0], [0.; 4]);
        assert_eq!(&profile[1][..2], &[6., 0.]);
        assert_eq!(&profile[2][..2], &[14., 0.]);
        assert!(profile[2][2] > profile[1][2] && profile[1][2] > 0.);
    }
}
