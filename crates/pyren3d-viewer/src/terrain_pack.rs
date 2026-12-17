//! Inverse of scripts/pack-terrain.mjs. Each tile is independently decodable.
pub fn tiles(
    bytes: &[u8],
    count: usize,
    width: usize,
) -> Option<impl Iterator<Item = Vec<u16>> + '_> {
    let payload = bytes.strip_prefix(b"PYR2")?;
    let size = width.checked_mul(width)?.checked_mul(2)?;
    if size == 0 || count.checked_mul(size)? != payload.len() {
        return None;
    }
    Some(payload.chunks_exact(size).map(move |tile| {
        let (low, high) = tile.split_at(size / 2);
        let mut heights = Vec::with_capacity(low.len());
        // Accumulate across the row to recover vertical differences, then
        // down the column to recover the original unsigned sample.
        for start in (0..low.len()).step_by(width) {
            let mut vertical = 0u16;
            for i in start..start + width {
                let code = u16::from_le_bytes([low[i], high[i]]);
                let delta = (code >> 1) ^ 0u16.wrapping_sub(code & 1);
                vertical = vertical.wrapping_add(delta);
                let above = if start == 0 { 0 } else { heights[i - width] };
                heights.push(vertical.wrapping_add(above));
            }
        }
        heights
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recovers_edges_wraparound_and_independent_tiles() {
        let mut pack = b"PYR2".to_vec();
        // Heights [0, 65535; 32768, 32769] have deltas [0, -1; -32768, 2].
        pack.extend([0, 1, 255, 4, 0, 0, 255, 0]);
        pack.extend([2, 2, 4, 0, 0, 0, 0, 0]);
        let decoded: Vec<_> = tiles(&pack, 2, 2).unwrap().collect();
        assert_eq!(decoded, [[0, 65535, 32768, 32769], [1, 2, 3, 4]]);
        assert!(tiles(&pack[4..], 2, 2).is_none());
        assert!(tiles(&pack[..19], 2, 2).is_none());
        assert!(tiles(&pack, 1, 2).is_none());
    }
}
