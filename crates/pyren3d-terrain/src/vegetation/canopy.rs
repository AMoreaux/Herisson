//! Crown peaks from tools/massif/canopy.py. The viewer and the native
//! bivouac replay read the same immutable index, without fetching a DEM.

use super::place::Species;

const MAP: &[u8] = include_bytes!("maladeta.bin");
const SIDE: i32 = 80;
const RECORD: usize = 5;
// CHM2, palette length, one mesh family and sRGB triplet per taxon.
const OFFSETS: usize = 5 + MAP[4] as usize * 4;
const HEADER: usize = OFFSETS + (SIDE * SIDE + 1) as usize * 4;

// In tools/massif/forest_stands.py TAXA order, including the eight groups.
// Artistic estimates in hundredths of tree height, not LiDAR observations.
// The first coefficient raises the crown, the second lifts (+) or droops
// (−) its outer branches. Both effects taper to zero at the root and tip.
const HABITS: [[i8; 2]; MAP[4] as usize] = [
    [0, 3],   // Pinus uncinata
    [0, -3],  // Abies alba
    [0, -2],  // Fagus sylvatica
    [8, 5],   // Pinus sylvestris
    [4, -7],  // Betula alba
    [-14, 3], // Juniperus communis
    [-15, 2], // Corylus avellana
    [4, 8],   // Fraxinus excelsior
    [0, 14],  // Populus nigra
    [-7, 1],  // Quercus humilis
    [2, 2],   // Quercus petraea
    [-4, 7],  // Sorbus aucuparia
    [3, 9],   // Populus tremula
    [-2, 5],  // Acer platanoides
    [-10, 4], // Salix caprea
    [2, 6],   // Ulmus glabra
    [-3, -4], // Tilia cordata
    [-5, 2],  // Quercus faginea
    [5, -10], // Betula pendula
    [5, 11],  // Populus x canadensis
    [4, -8],  // Betula sp.
    [-6, -6], // Salix sp.
    [0, -4],  // Abies spp.
    [-2, -5], // Abies / Picea
    [4, 4],   // Pinus spp.
    [-2, 1],  // Quercus spp.
    [0, 1],   // Unspecified broadleaf
    [-1, -1], // Unspecified conifer
];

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
    pub habit: [i8; 2],
}

/// Local metre cell (east, north), height and horizontal span in metres.
/// Source and inference flags occupy the high bits of the last three bytes.
pub(super) fn tile(col: i32, row: i32) -> impl ExactSizeIterator<Item = Crown> {
    records(col, row).chunks_exact(RECORD).map(move |p| {
        let taxon = usize::from(p[3] & 63);
        let start = 5 + taxon * 4;
        let entry = &MAP[start..start + 4];
        Crown {
            x: i64::from(col) * 256 + i64::from(p[0]),
            y: i64::from(row) * 256 + i64::from(p[1]),
            height: f32::from(p[2] & 63),
            family: Species::ALL[usize::from(entry[0])],
            tint: [entry[1], entry[2], entry[3]],
            habit: HABITS[taxon],
            diameter: f32::from(p[4] & 127) * 0.25,
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn habits_follow_the_chm2_palette_and_preserve_vertical_order() {
        // Family and summer RGB, packed as 0xFF_RRGGBB in palette order.
        // Betula alba and Betula sp. share a colour, but not a taxon ID.
        let palette: [u32; 28] = [
            0x0032462e, 0x01243a2a, 0x02446230, 0x03384e32, 0x02658438, 0x00435b4c, 0x02577539,
            0x02597433, 0x02476b42, 0x02596438, 0x02515e2d, 0x02536a36, 0x02668348, 0x024c7132,
            0x02697f4e, 0x024c683c, 0x02637736, 0x025c6537, 0x02728d45, 0x02527148, 0x02658438,
            0x02607744, 0x012a4134, 0x01304d3d, 0x03385036, 0x024f6031, 0x0250703a, 0x01365242,
        ];
        assert_eq!(HABITS.len(), palette.len());
        for (i, entry) in palette.into_iter().enumerate() {
            let start = 5 + i * 4;
            assert_eq!(MAP[start..start + 4], entry.to_be_bytes(), "taxon {i}");
            let [insertion, tips] = HABITS[i];
            assert_ne!(HABITS[i], [0; 2]);
            assert!(!HABITS[..i].contains(&HABITS[i]), "duplicate habit {i}");
            // |k| <= 0.17 keeps y + 4y(1-y)k strictly increasing for every
            // radius from the axis (insertion) to the rim (insertion + tips).
            for value in [insertion, tips, insertion + tips] {
                assert!((-17..=17).contains(&value), "taxon {i}");
            }
        }
    }

    #[test]
    fn aerial_review_covers_open_meadows_but_skips_rock_and_gravel() {
        // December 2026 review, in local metre cells. Allow small differences
        // in the summit chosen by each survey without accepting nearby woods.
        fn nearby(x: i32, y: i32) -> bool {
            ((x - 6).div_euclid(256)..=(x + 6).div_euclid(256)).any(|col| {
                ((y - 6).div_euclid(256)..=(y + 6).div_euclid(256)).any(|row| {
                    tile(col, row)
                        .any(|p| (p.x - i64::from(x)).pow(2) + (p.y - i64::from(y)).pow(2) <= 36)
                })
            })
        }
        assert!(nearby(-4767, 8640)); // IGN, grove at the edge of a meadow
        assert!(nearby(7081, 4776)); // ICGC, trees in a pasture
        assert!(nearby(-7415, -5667)); // IGEAR, row between two fields
        assert!(!nearby(8565, 8229)); // gravel bank
        assert!(!nearby(-4452, 3322)); // cliff
    }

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
                for (p, peak) in records(col, row).chunks_exact(RECORD).zip(tile(col, row)) {
                    let pos = (p[1], p[0]);
                    assert!(last.is_none_or(|prev| prev < pos));
                    last = Some(pos);
                    assert!((4..=45).contains(&(p[2] & 63)));
                    assert!((p[3] & 63) < MAP[4]);
                    assert_eq!(peak.habit, HABITS[usize::from(p[3] & 63)]);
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
