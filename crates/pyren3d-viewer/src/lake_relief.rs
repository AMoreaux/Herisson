//! Compact, continuous height field for tracing reflections across tile seams.
use pyren3d_terrain::TileId;
use std::collections::HashMap;

/// South to north, omitting shared posts. Two normalized channels allow
/// linear filtering of decimetres even on devices without float filtering.
pub fn atlas(tiles: &HashMap<TileId, Vec<u16>>, level: u32, samples: usize) -> (u32, Vec<[u8; 2]>) {
    let edge = samples - 1;
    let side = edge << level;
    let mut pixels = vec![[0; 2]; side * side];
    for (id, tile) in tiles {
        if id.level != level {
            continue;
        }
        for y in 0..edge {
            let dst = (id.y as usize * edge + y) * side + id.x as usize * edge;
            let src = (edge - y) * samples;
            for (p, &h) in pixels[dst..dst + edge]
                .iter_mut()
                .zip(&tile[src..src + edge])
            {
                if h != u16::MAX {
                    *p = h.to_be_bytes();
                }
            }
        }
    }
    (side as u32, pixels)
}

/// Sine of the elevation of the visible horizon toward E, N, W and S.
/// Use the continuous base DEM, independent of streamed tiles. One texel
/// per four posts, bounded work even when the eye crosses a tile border.
/// The lower half stores the rise of each horizon above the receiver.
/// A zero rise on a flat plain or a void leaves no reflected wall.
pub fn horizons(heights: &[[u8; 2]], side: usize, span: f32) -> (u32, Vec<[u8; 4]>) {
    let pitch = side.div_ceil(256).max(1);
    let width = side.div_ceil(pitch);
    let mut field = vec![[0; 4]; 2 * width * width];
    let (horizons, rises) = field.split_at_mut(width * width);
    let metres = span / side as f32;
    let at = |x: usize, y: usize| u16::from_be_bytes(heights[y * side + x]);
    for (i, pixel) in horizons.iter_mut().enumerate() {
        let x = (i % width * pitch + pitch / 2).min(side - 1);
        let y = (i / width * pitch + pitch / 2).min(side - 1);
        let h = at(x, y);
        if h == 0 {
            continue;
        }
        let mut sky = [0_f32; 8];
        let mut wall = [0_f32; 8];
        for (k, (dx, dy)) in [
            (1, 0),
            (1, 1),
            (0, 1),
            (-1, 1),
            (-1, 0),
            (-1, -1),
            (0, -1),
            (1, -1),
        ]
        .into_iter()
        .enumerate()
        {
            let mut slope = 0_f32;
            for step in [2, 5, 12, 28, 64, 144, 320] {
                let xx = x as i32 + dx * step;
                let yy = y as i32 + dy * step;
                if xx < 0 || yy < 0 || xx >= side as i32 || yy >= side as i32 {
                    break;
                }
                let rise = at(xx as usize, yy as usize).saturating_sub(h);
                let candidate = rise as f32 / step as f32;
                if candidate > slope {
                    slope = candidate;
                    wall[k] = f32::from(rise) * 0.1;
                }
            }
            slope *= 0.1 / metres;
            if k % 2 != 0 {
                slope *= std::f32::consts::FRAC_1_SQRT_2;
            }
            sky[k] = slope / (1. + slope * slope).sqrt();
        }
        // Fold the diagonal rays into each sector to avoid striping.
        for (k, out) in pixel.iter_mut().enumerate() {
            let m = 2 * k;
            let left = (m + 7) % 8;
            let right = m + 1;
            let weight = 2. * sky[m] + sky[left] + sky[right];
            *out = (255. * 0.25 * weight).round() as u8;
            // Weight by visible angle so open neighbours cannot drag a
            // snow-covered wall down into the valley. Eight metres per unit.
            if weight > 0. {
                let rise =
                    2. * sky[m] * wall[m] + sky[left] * wall[left] + sky[right] * wall[right];
                rises[i][k] = (rise / (8. * weight)).round() as u8;
            }
        }
    }
    (width as u32, field)
}

/// Keep the original shoreline in level zero. Filtered coverage over
/// progressively wider footprints estimates how sheltered a pixel is
/// from the banks without a depth texture or per-frame CPU work.
pub const LAKE_LEVELS: u32 = 4;

pub fn shoreline_mips(mut pixels: Vec<u8>, mut side: usize) -> Vec<u8> {
    debug_assert_eq!(pixels.len(), side * side);
    let mut start = 0;
    pixels.reserve(pixels.len() / 3);
    for _ in 1..LAKE_LEVELS {
        let next = pixels.len();
        for y in 0..side / 2 {
            for x in 0..side / 2 {
                let i = start + 2 * (y * side + x);
                let sum = u16::from(pixels[i])
                    + u16::from(pixels[i + 1])
                    + u16::from(pixels[i + side])
                    + u16::from(pixels[i + side + 1]);
                pixels.push(((sum + 2) / 4) as u8);
            }
        }
        start = next;
        side /= 2;
    }
    pixels
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn shoreline_keeps_the_mask_and_averages_each_level() {
        let mut mask = vec![0; 64];
        for row in mask.chunks_exact_mut(8) {
            row[..4].fill(255);
        }
        let levels = shoreline_mips(mask.clone(), 8);
        assert_eq!(&levels[..64], &mask);
        assert_eq!(&levels[64..80], &[255, 255, 0, 0].repeat(4));
        assert_eq!(&levels[80..], &[255, 0, 255, 0, 128]);
    }

    #[test]
    fn joins_tiles_north_up_without_duplicate_edges_or_nodata_peaks() {
        let tiles = HashMap::from([
            (
                TileId {
                    level: 1,
                    x: 0,
                    y: 0,
                },
                vec![5, 6, 7, 3, 4, 8, 1, 2, 9],
            ),
            (
                TileId {
                    level: 1,
                    x: 1,
                    y: 0,
                },
                vec![7, 0, 0, 8, u16::MAX, 0, 9, 2049, 0],
            ),
            (
                TileId {
                    level: 1,
                    x: 0,
                    y: 1,
                },
                vec![0, 0, 0, 10, 11, 0, 5, 6, 7],
            ),
        ]);
        let (side, pixels) = atlas(&tiles, 1, 3);
        assert_eq!(side, 4);
        let h: Vec<_> = pixels.into_iter().map(u16::from_be_bytes).collect();
        assert_eq!(h, [1, 2, 9, 2049, 3, 4, 8, 0, 5, 6, 0, 0, 10, 11, 0, 0]);
    }

    #[test]
    fn horizon_faces_the_blocking_slope_and_ignores_voids() {
        let mut dem = vec![1000_u16.to_be_bytes(); 32 * 32];
        assert!(horizons(&dem, 32, 320.).1.iter().all(|p| *p == [0; 4]));
        for y in 0..32 {
            dem[y * 32 + 18] = 1200_u16.to_be_bytes();
        }
        let (_, atlas) = horizons(&dem, 32, 320.);
        let east = atlas[16 * 32 + 16];
        assert!(east[0] > 140 && east[2] == 0);
        assert_eq!(atlas[16 * 32 + 20][2], east[0]);
        assert_eq!(atlas[16 * 32 + 18], [0; 4]);
        dem[16 * 32 + 16] = [0; 2];
        assert_eq!(horizons(&dem, 32, 320.).1[16 * 32 + 16], [0; 4]);
    }
    #[test]
    fn reflected_height_uses_the_visible_wall_not_the_highest_peak() {
        let mut dem = vec![24000_u16.to_be_bytes(); 32 * 32];
        dem[16 * 32 + 18] = 28000_u16.to_be_bytes();
        dem[16 * 32 + 28] = 32000_u16.to_be_bytes();
        let (width, atlas) = horizons(&dem, 32, 320.);
        assert_eq!(atlas.len(), 2 * (width as usize).pow(2));
        assert_eq!(atlas[32 * 32 + 16 * 32 + 16], [50, 0, 0, 0]);
        dem[16 * 32 + 18] = [0; 2];
        assert_eq!(
            horizons(&dem, 32, 320.).1[32 * 32 + 16 * 32 + 16],
            [100, 0, 0, 0]
        );
    }

    #[test]
    fn enclosed_floor_loses_more_skylight_than_a_single_slope() {
        let mut dem = vec![1200_u16.to_be_bytes(); 32 * 32];
        dem[16 * 32 + 16] = 1000_u16.to_be_bytes();
        let (_, atlas) = horizons(&dem, 32, 320.);
        assert!(atlas[16 * 32 + 16].iter().all(|h| *h > 150));
    }
}
