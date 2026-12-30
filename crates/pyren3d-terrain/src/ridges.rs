//! Permanent Adventure terrain. The level-six tiles are the repaired
//! MDT05 tiles plus the French and Spanish extension to 42.75° N. A request never depends on which
//! meshes the renderer currently has in its streaming cache.
use crate::{mesh_height, QuadtreeLayout, TileId};
use std::collections::HashMap;
use std::sync::OnceLock;

pub const RIDGE_DATA: &[u8] = include_bytes!("ridges.bin");
pub(crate) const ROOT_SIZE_M: f64 = 19995.500726961665;
const COLS: u32 = 64;
const ROWS: u32 = 64;
const SIDE: usize = 65;
const COUNT: usize = (COLS * ROWS) as usize;

// This grid is only valid for this exact projection, extent and spacing.
// The worker and offline walks can have max_level == 4.
pub(crate) fn matches(layout: &QuadtreeLayout) -> bool {
    layout.segments == 64
        && layout.projection.center_lon_deg == 0.615
        && layout.projection.center_lat_deg == 42.66
        && (layout.root_size_m - ROOT_SIZE_M).abs() < 1e-6
        && (layout.origin_x + layout.root_size_m * 0.5).abs() < 1e-6
        && (layout.origin_y + layout.root_size_m * 0.5).abs() < 1e-6
}

// scripts/ridge-terrain.py writes offsets, eight shared rANS frequency
// tables and one independent stream per tile. The terrain is trusted,
// embedded data. Nothing in this format comes from network responses.
const SCALE: u32 = 4096;
const LOW: u32 = 1 << 23;
const ESCAPE: u8 = 127;

#[derive(Clone, Copy)]
struct Symbol {
    code: u8,
    start: u16,
    freq: u16,
}

fn table(group: usize) -> Option<&'static [Symbol]> {
    static TABLES: [OnceLock<Vec<Symbol>>; 8] = [const { OnceLock::new() }; 8];
    let entries = TABLES.get(group)?.get_or_init(|| {
        let start = 4 * (COUNT + 1) + group * 256;
        let mut entries = Vec::with_capacity(SCALE as usize);
        for (code, pair) in RIDGE_DATA[start..start + 256].chunks_exact(2).enumerate() {
            let freq = u16::from_le_bytes([pair[0], pair[1]]);
            let symbol = Symbol {
                code: code as u8,
                start: entries.len() as u16,
                freq,
            };
            entries.resize(entries.len() + usize::from(freq), symbol);
        }
        entries
    });
    (entries.len() == SCALE as usize).then_some(entries)
}

// Extrapolate the edges, then use a planar predictor with a correction
// for local curvature. Signed integer shifts match the packer exactly.
fn predict(grid: &[u16]) -> i32 {
    let i = grid.len();
    let at = |back: usize| i32::from(grid[i - back]);
    match (i / SIDE, i % SIDE) {
        (0, 0) => 0,
        (0, 1) => at(1),
        (1, 0) => at(SIDE),
        (0, _) => 2 * at(1) - at(2),
        (_, 0) => 2 * at(SIDE) - at(2 * SIDE),
        (_, 1) | (1, _) => at(1) + at(SIDE) - at(SIDE + 1),
        _ => {
            (9 * (at(1) + at(SIDE)) - 7 * at(SIDE + 1) - 2 * (at(2) + at(2 * SIDE))
                + at(2 * SIDE + 2)
                + 4)
                >> 3
        }
    }
}

fn unpack(i: usize) -> Option<Box<[u16]>> {
    let offset =
        |k: usize| u32::from_le_bytes(RIDGE_DATA[k * 4..k * 4 + 4].try_into().unwrap()) as usize;
    let tile = RIDGE_DATA.get(offset(i)..offset(i + 1))?;
    let header = tile.get(..7)?;
    let table = table(usize::from(header[0]))?;
    let mut state = u32::from_le_bytes(header[1..5].try_into().ok()?);
    let len = usize::from(u16::from_le_bytes([header[5], header[6]]));
    let (mut literals, stream) = tile[7..].split_at_checked(len)?;
    let mut stream = stream.iter();
    let mut grid = Vec::with_capacity(SIDE * SIDE);
    for _ in 0..SIDE * SIDE {
        let slot = state % SCALE;
        let symbol = table[slot as usize];
        state = (state / SCALE) * u32::from(symbol.freq) + (slot - u32::from(symbol.start));
        while state < LOW {
            state = (state << 8) | u32::from(*stream.next()?);
        }
        let h = if symbol.code == ESCAPE {
            let (pair, rest) = literals.split_first_chunk::<2>()?;
            literals = rest;
            u16::from_le_bytes(*pair)
        } else {
            let code = i32::from(symbol.code);
            let residual = (code >> 1) ^ -(code & 1);
            u16::try_from(predict(&grid) + residual).ok()?
        };
        grid.push(h);
    }
    (state == LOW && literals.is_empty() && stream.len() == 0).then(|| grid.into_boxed_slice())
}

/// Lazily decode each visited tile once. No request or allocation per step.
/// Even a complete scan of the massif is bounded by 4,096 × 8,450 bytes.
pub fn adventure_tile(layout: &QuadtreeLayout, id: TileId) -> Option<&'static [u16]> {
    static TILES: [OnceLock<Box<[u16]>>; COUNT] = [const { OnceLock::new() }; COUNT];
    if id.level != 6 || id.x >= COLS || id.y >= ROWS || !matches(layout) {
        return None;
    }
    let i = (id.y * COLS + id.x) as usize;
    Some(TILES[i].get_or_init(|| unpack(i).expect("invalid bundled MDT05 tile")))
}

impl QuadtreeLayout {
    /// Keep a full contact surface through camera turns, local
    /// switchbacks and quality changes on either side of a tile boundary.
    pub fn near_walker(&self, id: TileId, [x, y]: [f64; 2]) -> bool {
        let (a, b) = self.tile_origin(id);
        let edge = self.tile_size(id.level);
        x >= a - 80. && y >= b - 80. && x <= a + edge + 80. && y <= b + edge + 80.
    }

    /// A distribution can ship only the regional tile index. Still allow
    /// drawing the bundled contact tiles, without extending the fetch plan.
    pub fn with_adventure_ground(mut self) -> Self {
        if matches(&self) && (4..6).contains(&self.max_level) {
            self.max_level = 6;
        }
        self
    }
}

pub(crate) fn reference(
    layout: &QuadtreeLayout,
    heights: &HashMap<TileId, Vec<u16>>,
    x: f64,
    y: f64,
) -> Option<f32> {
    if !matches(layout) || layout.max_level < 4 {
        let mut base = layout.clone();
        base.max_level = base.max_level.min(4);
        return crate::ground_height(&base, heights, x, y);
    }
    if !x.is_finite() || !y.is_finite() {
        return None;
    }
    let size = layout.tile_size(6);
    let id = TileId {
        level: 6,
        x: (((x - layout.origin_x) / size).floor() as u32).min(COLS - 1),
        y: (((y - layout.origin_y) / size).floor() as u32).min(ROWS - 1),
    };
    let mut fine = layout.clone();
    fine.max_level = 6;
    mesh_height(&fine, id, adventure_tile(layout, id)?, 1, x, y)
}

impl crate::Selection {
    /// Replace whole nearby leaves, never just one child. A walker next to
    /// a tile seam needs both sides before the first frame, even if the
    /// camera is at the other end of the map. The fetch plan stays separate.
    pub fn adventure_ground(&mut self, layout: &QuadtreeLayout, [x, y]: [f64; 2]) {
        if layout.max_level < 6 || !matches(layout) {
            return;
        }
        let mut i = 0;
        while i < self.leaves.len() {
            let id = self.leaves[i];
            if id.level >= 6 || !layout.near_walker(id, [x, y]) {
                i += 1;
                continue;
            }
            // Base tiles already reside in memory. Beyond level four go
            // straight to the embedded data, without requiring level five.
            let level = if id.level < 4 { id.level + 1 } else { 6 };
            let count = 1 << (level - id.level);
            self.leaves.swap_remove(i);
            for row in 0..count {
                for col in 0..count {
                    self.leaves.push(TileId {
                        level,
                        x: id.x * count + col,
                        y: id.y * count + row,
                    });
                }
            }
        }
    }
}

/// A contact tile is always drawn at its native spacing, even in Eco.
pub(crate) fn stride(layout: &QuadtreeLayout, id: TileId, requested: u32) -> u32 {
    if requested > 1 && id.level == 6 && matches(layout) {
        1
    } else {
        requested
    }
}

pub fn ridge_detail_visible(layout: &QuadtreeLayout, leaves: &[TileId]) -> bool {
    matches(layout) && leaves.iter().any(|id| id.level == 6)
}

#[cfg(test)]
mod tests;
