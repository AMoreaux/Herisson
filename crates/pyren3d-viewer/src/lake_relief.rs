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

#[cfg(test)]
mod tests {
    use super::*;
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
}
