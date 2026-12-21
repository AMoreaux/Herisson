//! The GPS profile is shared by the viewer and the native expedition replay.
//! Keep the displayed surface for slope probes separate from the elevation model.
use super::{Sortie, Supplies};
use crate::{aventure_atlas::FirstApproach, weather, AreaFlags, Difficulty};

pub trait ForecastTerrain {
    fn elevation(&self, x: f64, y: f64) -> f64;
    fn surface_height(&self, x: f64, y: f64) -> Option<f32>;
    fn flags(&self, x: f64, y: f64) -> AreaFlags;
    fn difficulty(&self, point: [f64; 2]) -> Option<Difficulty>;
    fn weather(&self, height: f64) -> Option<weather::Conditions>;
    /// The browser can turn at each movement substep. A route driven by
    /// individual server orders can only change its target once a second.
    fn whole_second_orders(&self) -> bool {
        false
    }
    fn first_approach(&self) -> Option<&FirstApproach> {
        None
    }
}

/// Sample the departure and each step of at most three metres. The caller
/// supplies a private runner and decides which water sources are known.
pub fn forecast_profile(
    map: &impl ForecastTerrain,
    line: &[[f64; 2]],
    run: &mut Sortie,
    mut sample: impl FnMut([f64; 2], bool, &mut Sortie, &Supplies),
) -> (Vec<[f64; 3]>, Supplies) {
    let mut supplies = Supplies::new(run);
    let steering_s = if map.whole_second_orders() {
        1.
    } else {
        run.rt.engine.params.sortie.image_max_s
    };
    // A known spring can already be within reach before the first step.
    if let Some(&[x, y]) = line.first() {
        let swimming = map.flags(x, y).water;
        sample([x, y], swimming, run, &supplies);
    }
    let mut profile = vec![[0.; 3]];
    let (mut length, mut climb, mut seconds) = (0., 0., 0.);
    for pair in line.windows(2) {
        let [x, y] = pair[0];
        let [u, v] = pair[1];
        let len = (x - u).hypot(y - v);
        let heading = (u - x).atan2(v - y).to_degrees();
        let steps = (len / 3.).ceil().max(1.) as usize;
        let mut last = map.elevation(x, y);
        for k in 1..=steps {
            let f = k as f64 / steps as f64;
            let (a, b) = (x + (u - x) * f, y + (v - y) * f);
            let height = map.elevation(a, b);
            let delta = height - last;
            let ds = len / steps as f64;
            let flags = map.flags(a, b);
            let slope = crate::trail_mode::speed::slope_along(
                a - (u - x) / (2. * steps as f64),
                b - (v - y) / (2. * steps as f64),
                heading,
                &|x, y| map.surface_height(x, y),
            )
            .unwrap_or(delta / ds.max(1e-6));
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
                let ground = ground_at(a, b, &|x, y| Some(map.elevation(x, y)), flags, false);
                let impact = run.gear_eval(ground, height);
                let exempt = map
                    .first_approach()
                    .is_some_and(|path| path.allows([a, b], &impact));
                supplies.gear.sample(impact, length + f * len, exempt);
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
            seconds += supplies.project_sample(
                run,
                at,
                [a, b, height],
                ds,
                (k == steps).then_some((seconds, steering_s)),
            );
            sample([a, b], flags.water, run, &supplies);
            climb += delta.max(0.);
            last = height;
        }
        length += len;
        profile.push([length, climb, seconds]);
    }
    // The GPS interpolates backwards from the destination.
    profile.reverse();
    for [d, h, t] in &mut profile {
        *d = length - *d;
        *h = climb - *h;
        *t = seconds - *t;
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
        fn difficulty(&self, _: [f64; 2]) -> Option<Difficulty> {
            None
        }
        fn weather(&self, _: f64) -> Option<weather::Conditions> {
            None
        }
    }

    #[test]
    fn short_bends_cost_a_substep_each_without_adding_distance() {
        let mut run = aventure::start([0., 0., 1800.], 1_783_843_200., SimWeather::None);
        let tick = run.rt.engine.params.sortie.image_max_s;
        let (profile, _) = forecast_profile(
            &Ridge,
            &[[0., 0.], [0., 0.01], [0., 0.01], [0., 0.02]],
            &mut run,
            |_, _, _, _| {},
        );
        assert_eq!(profile.last().unwrap()[2], 2. * tick);
        assert!((run.rt.state.elapsed_s - 2. * tick).abs() < 1e-9);
        assert!((run.rt.session.distance_m - 0.02).abs() < 1e-9);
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
        assert_eq!(profile[0], [0.; 3]);
        assert_eq!(&profile[1][..2], &[6., 0.]);
        assert_eq!(&profile[2][..2], &[14., 1.]);
        assert!(profile[2][2] > profile[1][2] && profile[1][2] > 0.);
    }
}
