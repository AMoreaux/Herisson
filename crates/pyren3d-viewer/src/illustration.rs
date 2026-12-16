//! Atmosphere, camera motion and the local trail ink for the Crêtes dressing.

use pyren3d_terrain::weather::{atmo::freezing_altitude, Conditions, MeteoParams, RenderParams};

/// Cloud cover, exposure, approximate lower limit of fresh snow and lightning.
/// A dry cold spell alone should never paint the valley white. Keep a little
/// exposure compensation under thick clouds, as the eye adapts to the light.
pub fn atmosphere(c: Option<&Conditions>, render: &RenderParams, flash: f32) -> [f32; 4] {
    let line = c
        .filter(|c| c.fresh_snow || c.wet || c.precipitating)
        .map_or(10_000., |c| {
            let zero = freezing_altitude(MeteoParams::v1(), c.t_c, c.altitude_m);
            if c.fresh_snow || c.snowing {
                zero.min(c.altitude_m)
            } else {
                zero
            }
        });
    [render.cloud, render.global.sqrt(), line as f32, flash]
}

/// Lift and pitch over the live chase camera, descending from 1,600 m.
pub fn descent(t: f32, pitch: f32) -> (f32, f32) {
    let u = t * t * (3.0 - 2.0 * t);
    let lift = 1601.0_f32.powf(1.0 - u) - 1.0;
    (lift, pitch + (-84.0 - pitch) * lift / (lift + 18.0))
}

/// Paint the guide into the green channel of the local water mask. Distances
/// use pixel centres, so moving the cache window does not move the trail.
pub fn paint_path(pixels: &mut [u8], line: &[[f64; 2]], origin: [f64; 2], cell: f64, size: usize) {
    let radius = 1.5 / cell;
    for pair in line.windows(2) {
        let local = |i: usize, axis: usize| (pair[i][axis] - origin[axis]) / cell;
        let (ax, ay) = (local(0, 0), local(0, 1));
        let (bx, by) = (local(1, 0), local(1, 1));
        let bounds = |a: f64, b: f64| {
            (a.min(b) - radius) as usize..size.min((a.max(b) + radius).ceil() as usize)
        };
        let xs = bounds(ax, bx);
        let ys = bounds(ay, by);
        if xs.is_empty() || ys.is_empty() {
            continue;
        }
        let (dx, dy) = (bx - ax, by - ay);
        let len_sq = (dx * dx + dy * dy).max(1e-8);
        for y in ys {
            for x in xs.clone() {
                let (u, v) = (x as f64 + 0.5 - ax, y as f64 + 0.5 - ay);
                let t = ((u * dx + v * dy) / len_sq).clamp(0., 1.);
                let d = ((u - t * dx).powi(2) + (v - t * dy).powi(2)).sqrt();
                let ink = &mut pixels[2 * (y * size + x) + 1];
                *ink = (*ink).max((255. * (1. - d / radius)) as u8);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn weather_dresses_the_whole_valley_from_one_reference_point() {
        use pyren3d_terrain::weather::{conditions_at, render_params, ScenarioId, Source};
        let at = |id: ScenarioId, z| {
            let c = conditions_at(
                MeteoParams::v1(),
                &id.scenario().values,
                Source::Scenario(id),
                z,
            );
            atmosphere(Some(&c), &render_params(Some(&c)), 0.)
        };
        let clear = at(ScenarioId::BeauFroid, 2200.);
        assert_eq!(clear, atmosphere(None, &RenderParams::NEUTRAL, 0.));
        let rain = at(ScenarioId::Pluie, 2200.);
        assert!(rain[0] > clear[0] && rain[1] < clear[1] && rain[2] > 3400.);
        let snow = at(ScenarioId::Neige, 2200.);
        assert!((snow[2] - 1902.).abs() < 1.);
        assert!((snow[2] - at(ScenarioId::Neige, 1500.)[2]).abs() < 0.01);
    }

    #[test]
    fn descent_lands_at_exact_chase_pose() {
        let mut last = 1601.;
        for i in 0..=100 {
            let (lift, _) = descent(i as f32 / 100., 4.);
            assert!(lift <= last && lift >= 0.);
            last = lift;
        }
        assert_eq!(descent(1., 4.), (0., 4.));
    }

    #[test]
    fn path_crosses_window_and_preserves_water() {
        let mut mask = vec![0; 8 * 8 * 2];
        mask[0] = 255;
        paint_path(
            &mut mask,
            &[[-2., 4.5], [12., 4.5], [12., 4.5]],
            [0., 0.],
            1.,
            8,
        );
        assert_eq!(mask[0], 255);
        assert_eq!(mask[1], 0);
        for x in 0..8 {
            assert_eq!(mask[2 * (4 * 8 + x) + 1], 255);
        }
    }
}
