//! Terrain ray casting for navigation and map zoom.

/// Longest ray marched, metres. The camera ceiling is 7 km and the box is
/// about 20 km wide.
pub const MAX_RAY_M: f64 = 60_000.0;

/// Where a ray met the terrain.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TerrainHit {
    /// Local metres, X east.
    pub x: f64,
    /// Local metres, Y north.
    pub y: f64,
    /// Ground altitude, metres.
    pub ground_m: f32,
    /// Distance from the ray origin, metres.
    pub distance_m: f64,
}

/// World point under normalised device coordinates `(x, y)` at depth `z`
/// (wgpu: 0 near, 1 far). `inverse` is the column-major inverse of the
/// view-projection matrix, as `glam::Mat4::to_cols_array_2d` gives it.
pub fn unproject(inverse: &[[f32; 4]; 4], ndc_x: f64, ndc_y: f64, ndc_z: f64) -> Option<[f64; 3]> {
    let v = [ndc_x, ndc_y, ndc_z, 1.0];
    let mut out = [0.0_f64; 4];
    for (row, slot) in out.iter_mut().enumerate() {
        *slot = (0..4)
            .map(|col| f64::from(inverse[col][row]) * v[col])
            .sum();
    }
    if out[3].abs() < 1e-12 {
        return None;
    }
    let world = [out[0] / out[3], out[1] / out[3], out[2] / out[3]];
    world.iter().all(|c| c.is_finite()).then_some(world)
}

/// Ray through a CSS-pixel point: `(origin, unit direction)` in the viewer
/// frame (X east, Y up, Z north). `origin` is the camera position.
pub fn screen_ray(
    inverse: &[[f32; 4]; 4],
    camera: [f64; 3],
    css_x: f64,
    css_y: f64,
    css_w: f64,
    css_h: f64,
) -> Option<([f64; 3], [f64; 3])> {
    if css_w <= 0.0 || css_h <= 0.0 {
        return None;
    }
    let ndc_x = css_x / css_w * 2.0 - 1.0;
    let ndc_y = 1.0 - css_y / css_h * 2.0;
    let far = unproject(inverse, ndc_x, ndc_y, 1.0)?;
    let d = [far[0] - camera[0], far[1] - camera[1], far[2] - camera[2]];
    let len = (d[0] * d[0] + d[1] * d[1] + d[2] * d[2]).sqrt();
    (len > 1e-9).then(|| (camera, [d[0] / len, d[1] / len, d[2] / len]))
}

/// Marches a ray against the heightmap. `origin` and `dir` are in the viewer
/// frame; `sample(x, y)` gives the ground at local metres (X east, Y north).
///
/// The first crossing from above to below the ground is refined by
/// bisection. A ray that starts underground, or never comes down, hits
/// nothing. Cells without data are stepped over.
pub fn intersect_terrain(
    origin: [f64; 3],
    dir: [f64; 3],
    sample: impl Fn(f64, f64) -> Option<f32>,
    max_distance: f64,
) -> Option<TerrainHit> {
    let at = |t: f64| {
        [
            origin[0] + dir[0] * t,
            origin[1] + dir[1] * t,
            origin[2] + dir[2] * t,
        ]
    };
    // Height above the ground at distance `t`; `None` without data.
    let above = |t: f64| {
        let p = at(t);
        sample(p[0], p[2]).map(|g| p[1] - f64::from(g))
    };
    let mut t = 0.0;
    let mut previous: Option<(f64, f64)> = None;
    while t <= max_distance {
        if let Some(h) = above(t) {
            if let Some((t0, h0)) = previous {
                if h0 > 0.0 && h <= 0.0 {
                    return Some(refine(origin, dir, &sample, t0, t));
                }
            } else if h <= 0.0 {
                return None;
            }
            previous = Some((t, h));
        } else {
            // Out of the data: forget the last height, a re-entry must start
            // from above again.
            previous = None;
        }
        // Finer near the camera, coarser far away, never above the 30 m
        // posting's scale of ridges.
        t += (t * 0.002).clamp(8.0, 40.0);
        // A ray going up above the highest terrain cannot come back.
        if dir[1] >= 0.0 && at(t)[1] > 7_000.0 {
            return None;
        }
    }
    None
}

fn refine(
    origin: [f64; 3],
    dir: [f64; 3],
    sample: &impl Fn(f64, f64) -> Option<f32>,
    mut near: f64,
    mut far: f64,
) -> TerrainHit {
    let height = |t: f64| {
        let x = origin[0] + dir[0] * t;
        let z = origin[2] + dir[2] * t;
        sample(x, z).map(|g| (origin[1] + dir[1] * t - f64::from(g), g))
    };
    for _ in 0..32 {
        let mid = 0.5 * (near + far);
        match height(mid) {
            Some((h, _)) if h > 0.0 => near = mid,
            _ => far = mid,
        }
    }
    let t = 0.5 * (near + far);
    let x = origin[0] + dir[0] * t;
    let y = origin[2] + dir[2] * t;
    TerrainHit {
        x,
        y,
        ground_m: sample(x, y).unwrap_or(0.0),
        distance_m: t,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A plane tilted 10 % up to the north, x in 0..10 km, y in 0..10 km.
    fn slope(x: f64, y: f64) -> Option<f32> {
        ((0.0..=10_000.0).contains(&x) && (0.0..=10_000.0).contains(&y))
            .then_some((1_000.0 + 0.1 * y) as f32)
    }

    #[test]
    fn a_ray_looking_down_hits_the_ground_below_it() {
        let hit = intersect_terrain(
            [5_000.0, 3_000.0, 5_000.0],
            [0.0, -1.0, 0.0],
            slope,
            MAX_RAY_M,
        )
        .expect("hit");
        assert!((hit.x - 5_000.0).abs() < 0.01 && (hit.y - 5_000.0).abs() < 0.01);
        assert!((f64::from(hit.ground_m) - 1_500.0).abs() < 0.01);
        assert!((hit.distance_m - 1_500.0).abs() < 0.01);
    }

    #[test]
    fn an_oblique_ray_meets_the_slope_where_geometry_says() {
        // From (5000, 4000, 2000) heading north at 20 degrees down.
        let pitch = (-20.0_f64).to_radians();
        let dir = [0.0, pitch.sin(), pitch.cos()];
        let hit = intersect_terrain([5_000.0, 4_000.0, 2_000.0], dir, slope, MAX_RAY_M).unwrap();
        // 4000 + tan(-20)*d = 1000 + 0.1*(2000 + d)  =>  d = 2800 / (0.3640 + 0.1)
        let d = 2_800.0 / (20.0_f64.to_radians().tan() + 0.1);
        assert!((hit.y - (2_000.0 + d)).abs() < 0.5, "{hit:?}");
        let ground = 1_000.0 + 0.1 * hit.y;
        assert!((f64::from(hit.ground_m) - ground).abs() < 0.01);
    }

    #[test]
    fn a_ray_into_the_sky_or_from_underground_hits_nothing() {
        assert!(intersect_terrain(
            [5_000.0, 3_000.0, 5_000.0],
            [0.0, 1.0, 0.0],
            slope,
            MAX_RAY_M
        )
        .is_none());
        assert!(intersect_terrain(
            [5_000.0, 900.0, 5_000.0],
            [0.0, -1.0, 0.0],
            slope,
            MAX_RAY_M
        )
        .is_none());
    }

    #[test]
    fn a_ridge_in_front_wins_over_the_valley_behind() {
        // A 400 m wall at y = 3000..3100 on flat ground at 1000 m.
        let wall = |x: f64, y: f64| {
            ((0.0..=10_000.0).contains(&x) && (0.0..=10_000.0).contains(&y)).then(|| {
                if (3_000.0..3_100.0).contains(&y) {
                    1_400.0
                } else {
                    1_000.0
                }
            })
        };
        let pitch = (-5.0_f64).to_radians();
        let dir = [0.0, pitch.sin(), pitch.cos()];
        let hit = intersect_terrain([5_000.0, 1_500.0, 1_000.0], dir, wall, MAX_RAY_M).unwrap();
        assert!(hit.ground_m > 1_399.0, "{hit:?}");
    }

    #[test]
    fn data_gaps_are_stepped_over() {
        // No data for y in 2000..3000; the ray still lands beyond it.
        let gap = |x: f64, y: f64| {
            if (2_000.0..3_000.0).contains(&y) {
                None
            } else {
                slope(x, y)
            }
        };
        let pitch = (-3.0_f64).to_radians();
        let dir = [0.0, pitch.sin(), pitch.cos()];
        let hit = intersect_terrain([5_000.0, 1_600.0, 1_000.0], dir, gap, MAX_RAY_M).unwrap();
        assert!(hit.y > 3_000.0, "{hit:?}");
    }

    #[test]
    fn a_screen_ray_through_the_centre_follows_the_camera() {
        // Identity view-projection: unprojecting returns the NDC point.
        let identity = [
            [1.0, 0.0, 0.0, 0.0],
            [0.0, 1.0, 0.0, 0.0],
            [0.0, 0.0, 1.0, 0.0],
            [0.0, 0.0, 0.0, 1.0],
        ];
        let (origin, dir) =
            screen_ray(&identity, [0.0, 0.0, -5.0], 400.0, 300.0, 800.0, 600.0).unwrap();
        assert_eq!(origin, [0.0, 0.0, -5.0]);
        // Far point (0, 0, 1) from camera (0, 0, -5): straight along +z.
        assert!(dir[0].abs() < 1e-9 && dir[1].abs() < 1e-9 && (dir[2] - 1.0).abs() < 1e-9);
        // Right of centre tilts toward +x, below centre toward -y.
        let (_, d) = screen_ray(&identity, [0.0, 0.0, -5.0], 800.0, 600.0, 800.0, 600.0).unwrap();
        assert!(d[0] > 0.0 && d[1] < 0.0);
        assert!(screen_ray(&identity, [0.0; 3], 1.0, 1.0, 0.0, 600.0).is_none());
    }
}
