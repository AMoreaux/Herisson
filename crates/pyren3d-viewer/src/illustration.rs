//! Land cover, vegetation, atmosphere and camera motion for Crêtes.

use pyren3d_terrain::vegetation::{
    mesh::{VegMesh, VegVertex},
    CandidateRng,
};
use pyren3d_terrain::weather::{atmo::freezing_altitude, Conditions, MeteoParams, RenderParams};

/// Six tapered blades per clump. The buried base keeps small slope changes
/// from revealing gaps, and the tips bend independently of the roots.
pub fn tuft_mesh() -> VegMesh {
    let mut mesh = VegMesh::default();
    for i in 0..6u16 {
        let (s, c) = (f32::from(i) * 2.4).sin_cos();
        let height = 1.0 - 0.1 * f32::from(i);
        for (u, y, lean) in [
            (-0.12, -0.22, 0.24),
            (0.12, -0.22, 0.24),
            (0., height, 0.35 + 0.06 * f32::from(i)),
        ] {
            mesh.vertices.push(VegVertex {
                position: [u * c + lean * s, y, lean * c - u * s],
                normal: [s, 0.7, c],
                part: 1.,
            });
        }
        mesh.indices.extend([3 * i, 3 * i + 1, 3 * i + 2]);
    }
    mesh
}

/// A stable, jittered metre grid. No per-frame randomness when the camera
/// crosses a bin boundary. Thin tufts rather than changing the survivors.
pub fn tuft_at(x: i32, z: i32, density: f32) -> Option<[f32; 4]> {
    let mut rng = CandidateRng::new(0xc4e7_e501, x as u32, z as u32);
    if rng.next_f32() >= density * 0.72 {
        return None;
    }
    Some([
        x as f32 + rng.next_f32(),
        z as f32 + rng.next_f32(),
        0.14 + 0.19 * rng.next_f32(),
        std::f32::consts::TAU * rng.next_f32(),
    ])
}

/// Channels for the illustrated terrain only. Preserve overlaps for blending
/// and keep lake shores on the separate, high resolution swimming mask.
pub fn land_cover(bits: u8) -> [u8; 4] {
    let a = pyren3d_terrain::AreaFlags::from_bits(bits);
    [a.forest, a.scree, a.bare_rock, a.glacier].map(|v| if v { 255 } else { 0 })
}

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
    fn grass_is_bounded_and_stable_across_density_changes() {
        let mesh = tuft_mesh();
        assert_eq!(mesh.triangles(), 6);
        assert!(mesh
            .indices
            .iter()
            .all(|i| (*i as usize) < mesh.vertices.len()));
        let mut kept = 0;
        for i in -50..50 {
            assert!(tuft_at(i, 2, 0.).is_none());
            if let Some(t) = tuft_at(i, 2, 0.5) {
                assert_eq!(Some(t), tuft_at(i, 2, 1.));
                assert!((0.0..1.0).contains(&(t[0] - i as f32)));
                assert!((0.14..=0.33).contains(&t[2]));
                kept += 1;
            }
        }
        assert!(kept > 0 && kept < 100);
    }

    #[test]
    fn cover_retains_mapped_overlaps_and_excludes_water() {
        use pyren3d_terrain::AreaFlags;
        let mut a = AreaFlags {
            water: true,
            ..Default::default()
        };
        assert_eq!(land_cover(a.bits()), [0; 4]);
        a.forest = true;
        a.scree = true;
        assert_eq!(land_cover(a.bits()), [255, 255, 0, 0]);
        a.forest = false;
        a.glacier = true;
        a.bare_rock = true;
        assert_eq!(land_cover(a.bits()), [0, 255, 255, 255]);
    }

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
