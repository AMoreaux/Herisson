//! Crown peaks from tools/massif/canopy.py. The viewer and the native
//! bivouac replay read the same immutable index, without fetching a DEM.

use super::place::Species;

const MAP: &[u8] = include_bytes!("maladeta.bin");
const SIDE: i32 = 80;
const RECORD: usize = 5;
// CHM2, palette length, one mesh family and sRGB triplet per taxon.
const OFFSETS: usize = 5 + MAP[4] as usize * 4;
const HEADER: usize = OFFSETS + (SIDE * SIDE + 1) as usize * 4;

fn offset(i: usize) -> usize {
    let count = u32::from_le_bytes(MAP[OFFSETS + i * 4..][..4].try_into().unwrap());
    HEADER + count as usize * RECORD
}

fn records(col: i32, row: i32) -> &'static [u8] {
    let range = -SIDE / 2..SIDE / 2;
    if !range.contains(&col) || !range.contains(&row) {
        return &[];
    }
    let i = ((row + SIDE / 2) * SIDE + col + SIDE / 2) as usize;
    &MAP[offset(i)..offset(i + 1)]
}

#[derive(Clone, Copy, Debug)]
pub(super) struct Crown {
    pub x: i64,
    pub y: i64,
    pub height: f32,
    pub diameter: f32,
    pub family: Species,
    pub tint: [u8; 3],
}

/// Local metre cell (east, north), height and horizontal span in metres.
/// Source and inference flags occupy the high bits of the last three bytes.
pub(super) fn tile(col: i32, row: i32) -> impl ExactSizeIterator<Item = Crown> {
    records(col, row).chunks_exact(RECORD).map(move |p| {
        let start = 5 + usize::from(p[3] & 63) * 4;
        let entry = &MAP[start..start + 4];
        Crown {
            x: i64::from(col) * 256 + i64::from(p[0]),
            y: i64::from(row) * 256 + i64::from(p[1]),
            height: f32::from(p[2] & 63),
            family: Species::ALL[usize::from(entry[0])],
            tint: [entry[1], entry[2], entry[3]],
            diameter: f32::from(p[4] & 127) * 0.25,
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn index_covers_the_massif_once_in_south_to_north_order() {
        assert_eq!(&MAP[..4], b"CHM2");
        assert!((1..=64).contains(&MAP[4]));
        for entry in MAP[5..OFFSETS].chunks_exact(4) {
            assert!(usize::from(entry[0]) < Species::ALL.len());
        }
        assert_eq!(super::super::spec::TILE_M, 256.);
        assert_eq!(offset(0), HEADER);
        assert_eq!(offset((SIDE * SIDE) as usize), MAP.len());
        assert_eq!(tile(-41, 0).len() + tile(0, 40).len(), 0);
        let mut sources = [0; 4];
        let mut stands = [0; 4];
        let mut widths = [0; 2];
        for row in -40..40 {
            for col in -40..40 {
                let mut last = None;
                for p in records(col, row).chunks_exact(RECORD) {
                    let pos = (p[1], p[0]);
                    assert!(last.is_none_or(|prev| prev < pos));
                    last = Some(pos);
                    assert!((4..=45).contains(&(p[2] & 63)));
                    assert!((p[3] & 63) < MAP[4]);
                    assert!((4..=96).contains(&(p[4] & 127)));
                    if p[2] >> 6 == 0 {
                        assert_ne!(p[4] & 128, 0, "satellite width marked as LiDAR");
                    }
                    sources[(p[2] >> 6) as usize] += 1;
                    stands[(p[3] >> 6) as usize] += 1;
                    widths[(p[4] >> 7) as usize] += 1;
                }
            }
        }
        assert!(sources.iter().all(|&count| count > 0));
        assert!(stands.iter().all(|&count| count > 0));
        assert!(widths[0] > widths[1]);
        // Summit of Aneto, then forest near the Hospice de France.
        assert_eq!(tile(13, -13).len(), 0);
        assert!(tile(10, 28).len() > 10);
    }
}
