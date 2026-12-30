use super::*;
use crate::{aventure::reference_height, build_mesh_strided, mesh_height, LocalProjection};
use std::collections::HashMap;

fn massif() -> QuadtreeLayout {
    let size = ROOT_SIZE_M;
    QuadtreeLayout {
        origin_x: -size / 2.,
        origin_y: -size / 2.,
        root_size_m: size,
        segments: 64,
        max_level: 6,
        projection: LocalProjection::local_equirectangular(0.615, 42.66),
    }
}

fn tile(layout: &QuadtreeLayout, level: u32, x: f64, y: f64) -> TileId {
    let size = layout.tile_size(level);
    TileId {
        level,
        x: ((x - layout.origin_x) / size) as u32,
        y: ((y - layout.origin_y) / size) as u32,
    }
}

fn drawn(layout: &QuadtreeLayout, x: f64, y: f64, level: u32, stride: u32) -> f32 {
    let mut scene = crate::Selection {
        leaves: vec![tile(layout, level, x, y)],
        ..Default::default()
    };
    scene.adventure_ground(layout, [x, y]);
    let id = tile(layout, 6, x, y);
    assert!(scene.leaves.contains(&id));
    mesh_height(
        layout,
        id,
        adventure_tile(layout, id).unwrap(),
        stride,
        x,
        y,
    )
    .unwrap()
}

#[test]
fn crabioules_crosses_tile_edges_and_descends_in_every_quality() {
    let layout = massif();
    let (u, v) = 292.27053_f64.to_radians().sin_cos();
    let mut terrain = HashMap::new();
    let mut at = |d: f64| {
        let (x, y) = (-6858.14 + d * u, 4676.91 + d * v);
        let h = reference_height(&layout, &terrain, x, y).unwrap();
        for level in 4..=6 {
            terrain
                .entry(tile(&layout, level, x, y))
                .or_insert_with(|| vec![23000 + level as u16 * 1000; 65 * 65]);
        }
        assert_eq!(Some(h), reference_height(&layout, &terrain, x, y));
        for (level, stride) in [(4, 2), (4, 1), (5, 1), (6, 1)] {
            let surface = drawn(&layout, x, y, level, stride);
            assert!(
                (h - f64::from(surface)).abs() < 0.001,
                "{level}/{stride} {d}m"
            );
        }
        h
    };
    for i in -200..=355 {
        at(i as f64 / 10.);
    }
    assert!((at(0.) - 3030.4302).abs() < 0.001);
    assert!((at(6.8) - 3032.7034).abs() < 0.001);
    assert!((at(12.) - 3027.0793).abs() < 0.001);
}

#[test]
fn submitted_triangles_follow_the_same_surface_including_mahomet() {
    let layout = massif();
    for (x, y) in [
        (-6858.14, 4676.91),
        (3387.79, 6620.73),
        (3397.63, -3159.29),
        (2687.0294, 3784.4817),
        (-5455.3154, 4498.4995),
    ] {
        let id = tile(&layout, 6, x, y);
        let raw = adventure_tile(&layout, id).unwrap();
        for stride in [1, 2] {
            let mesh = build_mesh_strided(&layout, id, raw, stride).unwrap();
            assert!(ridge_detail_visible(&layout, &[id]));
            let mut count = 0;
            for tri in mesh.indices[..mesh.surface_count as usize].chunks_exact(3) {
                let [a, b, c] = [tri[0], tri[1], tri[2]].map(|i| {
                    glam::DVec3::from_array(mesh.vertices[i as usize].position.map(f64::from))
                });
                let mid = (a + b + c) / 3.;
                let h = reference(&layout, &HashMap::new(), mid.x, mid.z).unwrap();
                assert!(
                    (mid.y - f64::from(h)).abs() < 0.005,
                    "{id}/{stride} {mid} vs {h}"
                );
                count += 1;
            }
            assert!(count >= 8192);
        }
    }
}

#[test]
fn physical_grid_ignores_streaming_and_changes_the_direction_of_the_maupas_step() {
    let layout = massif();
    let terrain = HashMap::new();
    let mut worker = layout.clone();
    worker.max_level = 4;
    for (x, y, expected) in [
        (2687.029436, 3784.481771, 2704.1880),
        (2159.265469, -2269.044988, 3351.1829),
        (-5455.315445, 4498.499492, 3009.0999),
        (-5463.216768, 4490.598169, 3031.0635),
        (3937.75513, -3806.42749, 3246.6462),
        (3937.344604, -3795.303917, 3257.4014),
    ] {
        let h = reference_height(&worker, &terrain, x, y).unwrap();
        assert!((h - expected).abs() < 0.002, "{x} {y} {h}");
        for quality in crate::RELIEF_LEVELS {
            assert_eq!(
                h as f32,
                drawn(&layout, x, y, quality.max_level, quality.mesh_stride)
            );
        }
    }
}

#[test]
fn northern_extension_is_fine_and_unrelated_grids_are_unchanged() {
    let mut layout = massif();
    layout.max_level = 4;
    layout = layout.with_adventure_ground();
    assert_eq!(layout.max_level, 6);
    let (x, y) = (1500., 7500.);
    let id = tile(&layout, 4, x, y);
    let terrain = HashMap::from([(id, vec![24860; 65 * 65])]);
    let h = reference(&layout, &terrain, x, y).unwrap();
    assert_ne!(h, 2486.);
    for stride in [1, 2] {
        assert_eq!(drawn(&layout, x, y, 4, stride), h);
    }
    assert!(reference(&layout, &terrain, 10001., 0.).is_none());
    layout.origin_x += 20.;
    layout.max_level = 4;
    assert_eq!(layout.clone().with_adventure_ground().max_level, 4);
    let id = tile(&layout, 4, -6858., 4677.);
    let terrain = HashMap::from([(id, vec![24860; 65 * 65])]);
    assert!(!ridge_detail_visible(&layout, &[id]));
    assert_eq!(reference(&layout, &terrain, -6858., 4677.), Some(2486.));
}

#[test]
fn refinement_covers_both_sides_of_a_seam_without_overlap() {
    let layout = massif();
    for y in [0., layout.origin_y + layout.tile_size(6) * 52.] {
        let mut scene = crate::Selection {
            leaves: vec![TileId {
                level: 0,
                x: 0,
                y: 0,
            }],
            ..Default::default()
        };
        scene.adventure_ground(&layout, [0., y]);
        let mut counts = vec![0; 64 * 64];
        for id in scene.leaves {
            let size = 64 >> id.level;
            for i in id.x * size..(id.x + 1) * size {
                for j in id.y * size..(id.y + 1) * size {
                    counts[(i + j * 64) as usize] += 1;
                    if [31, 32].contains(&i)
                        && (j == 31 || j == 32 || j == 51 || j == 52)
                        && (f64::from(j) * layout.tile_size(6) + layout.origin_y - y).abs() < 313.
                    {
                        assert_eq!(id.level, 6);
                    }
                }
            }
        }
        assert!(counts.into_iter().all(|n| n == 1));
    }
}

#[test]
#[ignore = "requires generated level-six Maladeta tiles"]
fn permanent_grid_matches_every_repaired_source_post() {
    let layout = massif();
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../data/tiles/maladeta");
    for y in 0..49 {
        for x in 0..COLS {
            let id = TileId { level: 6, x, y };
            let raw = std::fs::read(dir.join(format!("{id}.u16"))).unwrap();
            let tile = adventure_tile(&layout, id).unwrap();
            assert_eq!(
                tile,
                crate::decode_u16_le(&raw, SIDE * SIDE).unwrap(),
                "{id}"
            );
        }
    }
}

#[test]
fn every_tile_including_the_survey_joins_shares_its_edges() {
    let layout = massif();
    let get = |x, y| adventure_tile(&layout, TileId { level: 6, x, y }).unwrap();
    for y in 0..ROWS {
        for x in 0..COLS {
            let tile = get(x, y);
            if x > 0 {
                let left = get(x - 1, y);
                for i in 0..SIDE {
                    assert_eq!(
                        left[i * SIDE + SIDE - 1],
                        tile[i * SIDE],
                        "{x},{y}, row {i}"
                    );
                }
            }
            if y > 0 {
                assert_eq!(
                    &get(x, y - 1)[..SIDE],
                    &tile[SIDE * (SIDE - 1)..],
                    "{x},{y}"
                );
            }
        }
    }
}

#[test]
#[ignore = "requires generated regional Maladeta tiles"]
fn morin_contact_skirt_reaches_the_regional_surface_in_eco() {
    let l = massif();
    let x = l.origin_x + 2617. * l.tile_size(6) / 64.;
    let y = l.origin_y + l.tile_size(4) * 11.;
    let id = tile(&l, 6, x, y + 1.);
    let high = adventure_tile(&l, id).unwrap();
    let coarse = tile(&l, 4, x, y - 1.);
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../data/tiles/maladeta");
    let bytes = std::fs::read(dir.join(format!("{coarse}.u16"))).unwrap();
    let low = crate::decode_u16_le(&bytes, SIDE * SIDE).unwrap();
    let floor = mesh_height(&l, coarse, &low, 2, x, y).unwrap();
    let mesh = build_mesh_strided(&l, id, high, 2).unwrap();
    let col = 2617 % 64;
    let top = mesh.vertices[(SIDE - 1) * SIDE + col].position;
    let bottom = mesh.vertices[SIDE * SIDE + col].position;
    assert!((f64::from(top[0]) - x).abs() < 0.001 && (f64::from(top[2]) - y).abs() < 0.001);
    assert!(top[1] - floor > 140. && bottom[1] < floor);
}

#[test]
#[cfg(not(target_arch = "wasm32"))]
fn all_decoded_samples_match_the_original_fine_grid() {
    // Includes both copies of each shared border and the northern survey.
    // This checksum covers the original u16 grids, independent of the codec.
    let layout = massif();
    let mut crc = flate2::Crc::new();
    for y in 0..ROWS {
        for x in 0..COLS {
            let tile = adventure_tile(&layout, TileId { level: 6, x, y }).unwrap();
            crc.update(&crate::encode_u16_le(tile));
        }
    }
    assert_eq!(crc.sum(), 2_274_106_804);
}
