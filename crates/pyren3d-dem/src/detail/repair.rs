//! Two isolated pits in the MDT05 WCS mosaic. At Crabioules the source
//! drops from 3,007 m to 2,279 m in two rows, then rises to 3,042 m in
//! three. Lézat has the same 7 × 4 pixel footprint. Locate the measured
//! centre triplets before resampling, so a revised source stays untouched.

use pyren3d_terrain::{DemRaster, LocalProjection};

const PITS: [(f64, f64, [f32; 3]); 2] = [
    (0.531284, 42.702230, [2438., 2279., 2415.]), // Crabioules
    (0.520968, 42.704752, [2650., 2592., 2649.]), // Lézat
];

pub(super) fn mdt05(dem: &DemRaster, projection: &LocalProjection) -> Option<DemRaster> {
    let w = dem.width;
    let source = dem.samples();
    let mut repaired = None;
    for (lon, lat, centre) in PITS {
        let x = ((lon - dem.origin_lon) / dem.pixel_size_lon) as usize;
        let y = ((dem.origin_lat - lat) / dem.pixel_size_lat) as usize;
        // The WCS has returned the same pixels offset by one column on
        // different strip widths. Require the complete intact perimeter.
        if !(5..w.saturating_sub(5)).contains(&x) || !(2..dem.height.saturating_sub(3)).contains(&y)
        {
            continue;
        }
        let row = y * w + x;
        let Some(pit) = (row - 1..=row + 1).find(|&i| source[i - 1..=i + 1] == centre) else {
            continue;
        };
        let start = pit - 2 * w - 4;
        let mut patch = [[0.; 9]; 6];
        for (r, line) in patch.iter_mut().enumerate() {
            let i = start + r * w;
            line.copy_from_slice(&source[i..i + 9]);
        }
        let enclosed = patch[0]
            .iter()
            .chain(&patch[5])
            .chain(patch[1..5].iter().flat_map(|line| [&line[0], &line[8]]))
            .all(|z| *z >= centre[1] + 200.);
        if !enclosed || !patch.iter().flatten().all(|z| z.is_finite()) {
            continue;
        }

        // Harmonic interpolation with a fixed rim. Weight by inverse
        // squared distance because these geographic pixels are not square.
        let dx = dem.pixel_size_lon * projection.meters_per_deg_lon;
        let dy = dem.pixel_size_lat * projection.meters_per_deg_lat;
        let weight = (dy / dx).powi(2) as f32;
        for _ in 0..64 {
            for r in 1..5 {
                for c in 1..8 {
                    let horizontal = patch[r][c - 1] + patch[r][c + 1];
                    let vertical = patch[r - 1][c] + patch[r + 1][c];
                    patch[r][c] = (weight * horizontal + vertical) / (2. * (weight + 1.));
                }
            }
        }
        let samples = repaired.get_or_insert_with(|| source.to_vec());
        for (r, line) in patch.iter().enumerate().take(5).skip(1) {
            for (c, z) in line.iter().enumerate().take(8).skip(1) {
                let i = start + r * w + c;
                samples[i] = source[i].max(z.round());
            }
        }
    }
    DemRaster::new(
        w,
        dem.height,
        dem.origin_lon,
        dem.origin_lat,
        dem.pixel_size_lon,
        dem.pixel_size_lat,
        repaired?,
    )
    .ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::MDT05_PIXEL_DEG;

    const W: usize = 13;
    const H: usize = 10;

    fn raster(lon: f64, lat: f64, samples: Vec<f32>) -> DemRaster {
        let p = MDT05_PIXEL_DEG;
        DemRaster::new(W, H, lon - 6.5 * p, lat + 4.5 * p, p, p, samples).unwrap()
    }

    #[test]
    fn both_known_pits_recover_the_local_slope_without_lowering_a_peak() {
        let projection = LocalProjection::local_equirectangular(0.615, 42.66);
        for (lon, lat, centre) in PITS {
            for x in [5, 6, 7] {
                let mut expected: Vec<f32> = (0..W * H)
                    .map(|k| 3000. + (k % W + 2 * (k / W)) as f32)
                    .collect();
                let mut damaged = expected.clone();
                for y in 3..7 {
                    damaged[y * W + x - 3..=y * W + x + 3].fill(2800.);
                }
                damaged[4 * W + x - 1..=4 * W + x + 1].copy_from_slice(&centre);
                for heights in [&mut expected, &mut damaged] {
                    heights[5 * W + x] = 3028.;
                }
                let source = raster(lon, lat, damaged);
                let result = mdt05(&source, &projection).unwrap();
                assert_eq!(result.samples(), expected);
                assert!(mdt05(&result, &projection).is_none());
            }
        }
    }

    #[test]
    fn untouched_if_revised_out_of_area_or_missing_a_sound_rim() {
        let (lon, lat, centre) = PITS[0];
        let projection = LocalProjection::local_equirectangular(0.615, 42.66);
        let mut samples = vec![3000.; W * H];
        samples[4 * W + 5..=4 * W + 7].copy_from_slice(&centre);
        let elsewhere = raster(lon + 0.1, lat, samples.clone());
        assert!(mdt05(&elsewhere, &projection).is_none());
        for (i, z) in [
            (4 * W + 6, 3002.),
            (2 * W + 6, f32::NAN),
            (4 * W + 2, 2400.),
        ] {
            let mut changed = samples.clone();
            changed[i] = z;
            assert!(mdt05(&raster(lon, lat, changed), &projection).is_none());
        }
    }
}
