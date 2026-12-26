//! Crown peaks from tools/massif/canopy.py. The viewer and the native
//! bivouac replay read the same immutable index, without fetching a DEM.

const MAP: &[u8] = include_bytes!("maladeta.bin");
const SIDE: i32 = 80;
const HEADER: usize = (SIDE * SIDE + 1) as usize * 4;

fn offset(i: usize) -> usize {
    let count = u32::from_le_bytes(MAP[i * 4..][..4].try_into().unwrap());
    HEADER + count as usize * 3
}

fn records(col: i32, row: i32) -> &'static [u8] {
    let range = -SIDE / 2..SIDE / 2;
    if !range.contains(&col) || !range.contains(&row) {
        return &[];
    }
    let i = ((row + SIDE / 2) * SIDE + col + SIDE / 2) as usize;
    &MAP[offset(i)..offset(i + 1)]
}

/// Local metre cell (east, north) and height above ground in metres.
/// The upper two bits of the height encode the source for offline audits.
pub(super) fn tile(col: i32, row: i32) -> impl ExactSizeIterator<Item = (i64, i64, f32)> {
    records(col, row).chunks_exact(3).map(move |p| {
        (
            i64::from(col) * 256 + i64::from(p[0]),
            i64::from(row) * 256 + i64::from(p[1]),
            f32::from(p[2] & 63),
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn index_covers_the_massif_once_in_south_to_north_order() {
        assert_eq!(super::super::spec::TILE_M, 256.);
        assert_eq!(offset(0), HEADER);
        assert_eq!(offset((SIDE * SIDE) as usize), MAP.len());
        assert_eq!(tile(-41, 0).len() + tile(0, 40).len(), 0);
        let mut sources = [0; 4];
        for row in -40..40 {
            for col in -40..40 {
                let mut last = None;
                for p in records(col, row).chunks_exact(3) {
                    let pos = (p[1], p[0]);
                    assert!(last.is_none_or(|prev| prev < pos));
                    last = Some(pos);
                    assert!((4..=45).contains(&(p[2] & 63)));
                    sources[(p[2] >> 6) as usize] += 1;
                }
            }
        }
        assert!(sources.iter().all(|&count| count > 0));
        // Summit of Aneto, then forest near the Hospice de France.
        assert_eq!(tile(13, -13).len(), 0);
        assert!(tile(10, 28).len() > 10);
    }
}
