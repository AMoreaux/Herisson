//! Sculpted visual cross-section of OSM way 451568261. Never used for
//! elevation profiles or routing. Both the mesh and drawn surface sample
//! the same displacement on the same sub-grid.
use crate::{QuadtreeLayout, TileId};

pub const MAHOMET_START: (f64, f64) = (0.65642, 42.63165);
/// East and north in metres from the north end of the crossing.
pub const MAHOMET_AXIS: &[[f32; 2]] = &[
    [0., 0.],
    [1.64, -7.78],
    [1.64, -11.11],
    [5.74, -20.],
    [9.84, -28.88],
];

#[derive(Clone, Copy)]
pub(crate) struct Ridge {
    x: f32,
    z: f32,
    pub divisions: u32,
}

fn ease(t: f32) -> f32 {
    let t = t.clamp(0., 1.);
    t * t * (3. - 2. * t)
}

impl Ridge {
    pub fn for_tile(layout: &QuadtreeLayout, id: TileId, step: f32) -> Option<Self> {
        if id.level < 5 || !(2.0..=10.).contains(&step) {
            return None;
        }
        let (x, z) = layout.projection.to_local(MAHOMET_START.0, MAHOMET_START.1);
        let (ox, oz) = layout.tile_origin(id);
        let size = layout.tile_size(id.level);
        if x - 16. < ox || x + 26. > ox + size || z - 38. < oz || z + 9. > oz + size {
            return None;
        }
        Some(Self {
            x: x as f32,
            z: z as f32,
            divisions: if step > 6. { 12 } else { 6 },
        })
    }

    pub fn touches(self, x: f32, z: f32, step: f32) -> bool {
        x + step > self.x - 16. && x < self.x + 26. && z > self.z - 38. && z - step < self.z + 9.
    }

    pub fn drop(self, x: f32, z: f32) -> f32 {
        let south = self.z - z;
        let fade = ease((south + 8.) / 12.) * ease((37. - south) / 12.);
        if fade == 0. {
            return 0.;
        }
        let mut east = 0.;
        for pair in MAHOMET_AXIS.windows(2) {
            let [a, b] = [pair[0], pair[1]];
            east += (b[0] - a[0]) * ((south + a[1]) / (a[1] - b[1])).clamp(0., 1.);
        }
        let side = x - self.x - east;
        let d = side.abs();
        // An uneven shoulder, followed by a steep fracture that merges
        // back into the measured slope before the edge of the patch.
        let lip = 0.88 + 0.14 * (south * 1.15).sin();
        fade * ease((d - lip) / 4.8)
            * (1. - ease((d - 6.) / 9.))
            * (5.8 + 0.52 * (south * 0.86 + side * 0.6).sin())
    }
}
