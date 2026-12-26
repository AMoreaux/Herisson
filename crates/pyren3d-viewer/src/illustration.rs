//! Land cover, vegetation, atmosphere and camera motion for the illustrated style.

use pyren3d_terrain::trail_mode::snap::SnapIndex;
use pyren3d_terrain::vegetation::{
    mesh::{VegMesh, VegVertex},
    smoothstep, CandidateRng,
};
use pyren3d_terrain::weather::{atmo::freezing_altitude, Conditions, MeteoParams, RenderParams};

/// A low ridge between adjacent granite blocks. Local X follows the
/// bank. Five sections cut a notch between unequal shoulders above a projecting granite lip.
pub fn cliff_mesh() -> VegMesh {
    use glam::Vec3;
    let mut mesh = VegMesh::default();
    let mut face = |a: Vec3, b: Vec3, c: Vec3| {
        let normal = (b - a).cross(c - a).normalize().to_array();
        for p in [a, b, c] {
            mesh.indices.push(mesh.vertices.len() as u16);
            mesh.vertices.push(VegVertex {
                position: p.to_array(),
                normal,
                part: 0.,
            });
        }
    };
    let section = |x: f32, h: f32, z: f32, bevel: f32| {
        // Slanted end cuts, a narrow crown and a wide buried root.
        let tip = if x.abs() > 0.5 { x.signum() } else { 0. };
        let taper = 1. - 0.50 * tip.abs();
        let top = x - tip * 0.095;
        [
            Vec3::new(x, -0.5, -0.27),
            Vec3::new(top, h, z - 0.145 * taper),
            Vec3::new(top - tip * 0.045, h + bevel, z + 0.235 * taper),
            Vec3::new(top - tip * 0.028, h + bevel - 0.09, z + 0.265 * taper),
            Vec3::new(top, h + bevel - 0.16, z + 0.115 * taper),
            Vec3::new(x, -0.5, 0.235),
        ]
    };
    let rings = [
        section(-0.58, 0.195, 0.035, 0.055),
        section(-0.24, 0.52, -0.055, -0.06),
        section(-0.035, 0.32, 0.025, -0.09),
        section(0.10, 0.44, 0.01, 0.04),
        section(0.58, 0.18, -0.04, -0.07),
    ];
    for pair in rings.windows(2) {
        let [a, b] = [pair[0], pair[1]];
        for i in 0..5 {
            face(a[i], a[i + 1], b[i]);
            face(b[i], a[i + 1], b[i + 1]);
        }
    }
    // Fan from the recessed corner to close the concave end caps.
    for [i, j] in [[5, 0], [0, 1], [1, 2], [2, 3]] {
        face(rings[0][4], rings[0][j], rings[0][i]);
        face(rings[4][4], rings[4][i], rings[4][j]);
    }
    // Flat normals duplicate the rim. Give coincident vertices identical
    // snow weights so the overhanging lip stays closed as the pack changes.
    for vertex in &mut mesh.vertices {
        let p = Vec3::from(vertex.position);
        for ring in &rings {
            if let Some(i) = ring.iter().position(|v| *v == p) {
                vertex.part = [0., 1., 2., 0.75, 0., 0.][i];
                break;
            }
        }
    }
    mesh
}

/// Fractured granite in a single instanced mesh. Each shard has its own
/// buried foot and a sloping cap. Split vertices keep the planes distinct.
pub fn outcrop_mesh(variant: u8) -> VegMesh {
    use glam::Vec3;
    let mut mesh = VegMesh::default();
    let mut rng = CandidateRng::new(0xc4e7_e503, variant.into(), 0);
    let mut face = |a: Vec3, b: Vec3, c: Vec3| {
        let normal = (b - a).cross(c - a).normalize().to_array();
        for p in [a, b, c] {
            mesh.indices.push(mesh.vertices.len() as u16);
            mesh.vertices.push(VegVertex {
                position: p.to_array(),
                normal,
                part: 0.,
            });
        }
    };
    let mut shard = |x: f32, z: f32, radius: f32, height: f32| {
        let turn = rng.next_f32() * std::f32::consts::TAU;
        let lean = rng.next_f32() * 0.32 - 0.16;
        let mut foot = [Vec3::ZERO; 6];
        let mut rim = foot;
        let mut shoulder = foot;
        let bevel = radius > 0.3;
        for i in 0..6 {
            let (s, c) = (turn + i as f32 * std::f32::consts::FRAC_PI_3).sin_cos();
            let r = radius * (0.88 + 0.24 * rng.next_f32());
            foot[i] = Vec3::new(x + c * r, -0.46 * radius, z + s * r * 0.81);
            // The large slab fractures along a second, uneven ring.
            // Smaller fragments keep just the cap and sides.
            let k = if bevel { 0.28 } else { 0.45 } + 0.30 * rng.next_f32();
            shoulder[i] = Vec3::new(
                x + c * r * 0.9,
                height * (0.32 + 0.27 * rng.next_f32() + 0.15 * c),
                z + s * r * 0.73,
            );
            rim[i] = Vec3::new(
                x + (c * k + lean) * r,
                height * (0.81 + c * 0.19 + s * lean),
                z + s * r * k * 0.81,
            );
        }
        for i in 0..6 {
            let j = (i + 1) % 6;
            let side = if bevel { &shoulder } else { &rim };
            face(foot[i], side[i], foot[j]);
            face(foot[j], side[i], side[j]);
            if bevel {
                face(side[i], rim[i], side[j]);
                face(side[j], rim[i], rim[j]);
            }
        }
        for i in 1..5 {
            face(rim[0], rim[i + 1], rim[i]);
        }
    };
    let v = f32::from(variant);
    shard(0., 0., 0.48, 0.28 + 0.125 * v);
    shard(0.39, 0.15 - 0.17 * v, 0.215, 0.15 + 0.035 * v);
    if variant != 1 {
        shard(-0.31, 0.29, 0.145, 0.11);
    }
    mesh
}

/// A split slab and two chips share the twenty triangles of a single clast.
/// The buried skirts meet the slope after the instance shear.
pub fn talus_mesh() -> VegMesh {
    use glam::Vec3;
    let mut mesh = VegMesh::default();
    let mut face = |a: Vec3, b: Vec3, c: Vec3| {
        let normal = (b - a).cross(c - a).normalize().to_array();
        for p in [a, b, c] {
            mesh.indices.push(mesh.vertices.len() as u16);
            mesh.vertices.push(VegVertex {
                position: p.to_array(),
                normal,
                part: 0.,
            });
        }
    };
    let center = Vec3::new(-0.09, 0., 0.);
    let rim = [
        [-0.37, 0.025, -0.09],
        [0.09, 0.29, -0.19],
        [0.29, 0.08, 0.04],
        [-0.08, 0.15, 0.21],
    ]
    .map(|p| center + Vec3::from(p));
    let foot = rim.map(|v| (center + (v - center) * 1.68).with_y(-0.22));
    for i in 0..4 {
        let j = (i + 1) % 4;
        face(foot[i], rim[i], foot[j]);
        face(foot[j], rim[i], rim[j]);
    }
    face(rim[1], rim[0], rim[3]);
    face(rim[1], rim[3], rim[2]);

    // Five sloping faces per chip. Offset the peaks to catch light on
    // different sides. Instance rotation turns the whole cluster together.
    for (origin, scale, lean) in [
        (Vec3::new(0.30, 0., 0.18), 1., -0.08),
        (Vec3::new(0.28, 0., -0.23), 0.72, 0.065),
    ] {
        let top = origin + Vec3::new(lean, 0.15, 0.025) * scale;
        let skirt = [
            [-0.22, -0.058, -0.06],
            [0.04, -0.058, -0.16],
            [0.21, -0.058, -0.02],
            [0.13, -0.058, 0.11],
            [-0.15, -0.058, 0.16],
        ]
        .map(|p| origin + Vec3::from(p) * scale);
        for i in 0..5 {
            face(skirt[i], top, skirt[(i + 1) % 5]);
        }
    }
    mesh
}

/// Shorter, thinner turf on exposed slopes, fading out above the pastures.
/// The same cells survive density changes and shifts in the camera.
pub fn grass_growth(y: f32, dx: f32, dz: f32, rank: f32) -> f32 {
    let slope = dx * dx + dz * dz;
    let exposed = y - 120. * dz;
    let shelter = 1. - smoothstep(0.18, 0.53, slope);
    let cover = shelter * (1. - smoothstep(2150., 2510., exposed));
    if rank >= cover {
        return 0.;
    }
    (1. - 0.58 * smoothstep(1840., 2500., exposed)) * (0.65 + 0.35 * shelter)
}

/// A central fan and two shorter side shoots share a terrain sample.
/// The vertex shader shears all roots against the same local slope.
pub fn tuft_mesh() -> VegMesh {
    let mut mesh = VegMesh::default();
    for i in 0..20u16 {
        let (s, c) = (f32::from(i) * 2.4).sin_cos();
        let ring = f32::from(i % 3);
        let (x, z, scale) = match i {
            0..=9 => (0., 0., 1.),
            10..=14 => (-0.81, 0.32, 0.64),
            _ => (0.53, -0.73, 0.73),
        };
        let height = 1.08 - 0.19 * ring - 0.05 * f32::from(i % 4);
        for (u, y, lean) in [
            (-0.15, -0.19, 0.11 + 0.07 * ring),
            (0.15, -0.19, 0.11 + 0.07 * ring),
            (0.09, height, 0.34 + 0.28 * ring),
        ] {
            mesh.vertices.push(VegVertex {
                position: [
                    x + scale * (u * c + lean * s),
                    y * scale,
                    z + scale * (lean * c - u * s),
                ],
                normal: [s, 0.7, c],
                part: 1.,
            });
        }
        mesh.indices.extend([3 * i, 3 * i + 1, 3 * i + 2]);
    }
    mesh
}

fn plant_face(mesh: &mut VegMesh, points: [glam::Vec3; 3], part: f32) {
    let [a, b, c] = points;
    let n = (b - a).cross(c - a).normalize();
    for p in points {
        mesh.indices.push(mesh.vertices.len() as u16);
        mesh.vertices.push(VegVertex {
            position: p.to_array(),
            normal: n.to_array(),
            part,
        });
    }
}

/// Three flowers share the roots of a tuft. The two crossed stems meet
/// the centres of open cups. Part 2 is the petal surface.
pub fn flower_mesh() -> VegMesh {
    use glam::Vec3;
    let mut mesh = tuft_mesh();
    for (x, y, z) in [(0.12, 1.26, 0.18), (-0.39, 0.99, 0.11), (0.26, 0.86, -0.38)] {
        let tip = Vec3::new(x, y, z);
        let root = Vec3::new(0.55 * x, -0.12, 0.55 * z);
        for axis in [Vec3::X, Vec3::Z] {
            plant_face(
                &mut mesh,
                [root - axis * 0.044, root + axis * 0.044, tip],
                1.,
            );
        }
        for i in 0..5 {
            let (s, c) = (i as f32 * std::f32::consts::TAU / 5.).sin_cos();
            let rim = tip + Vec3::new(0.194 * c, 0.12 + 0.04 * s, 0.194 * s);
            let side = Vec3::new(-s, 0., c) * 0.135;
            plant_face(&mut mesh, [tip, rim + side, rim - side], 2.);
        }
    }
    mesh
}

/// Overlapping low crowns, each with a buried base and a tilted apex.
pub fn shrub_mesh() -> VegMesh {
    use glam::Vec3;
    let mut mesh = VegMesh::default();
    for (x, z, h) in [
        (0., 0., 1.),
        (-0.46, 0.18, 0.68),
        (0.4, 0.23, 0.74),
        (0.08, -0.45, 0.57),
    ] {
        let base = Vec3::new(x, -0.24, z);
        let tip = Vec3::new(x * 1.22 + 0.08, h, z * 1.24);
        let ring: [Vec3; 5] = std::array::from_fn(|i| {
            let (s, c) = (i as f32 * std::f32::consts::TAU / 5. + h * 3.).sin_cos();
            Vec3::new(x + 0.52 * c, h * (0.39 + 0.13 * c), z + 0.45 * s)
        });
        for i in 0..5 {
            let (a, b) = (ring[i], ring[(i + 1) % 5]);
            plant_face(&mut mesh, [a, tip, b], 3.);
            plant_face(&mut mesh, [a, b, base], 3.);
        }
    }
    mesh
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Plant {
    Grass,
    Flower([u8; 4]),
    Shrub,
}

/// Use the same small patch of colour across neighbouring metre cells.
/// Independent thinning keeps the species fixed as quality changes.
pub fn meadow_plant(x: f32, z: f32, y: f32, slope_sq: f32) -> Plant {
    let mut rng = CandidateRng::new(
        0x61ea_32cc,
        x.floor() as i32 as u32,
        z.floor() as i32 as u32,
    );
    let pick = rng.next_f32();
    if y < 2220. && slope_sq < 0.31 && pick < 0.125 {
        return Plant::Shrub;
    }
    let cx = (x / 4.).floor();
    let cz = (z / 4.).floor();
    let mut patch = CandidateRng::new(0x1862_5bae, cx as i32 as u32, cz as i32 as u32);
    let dx = x - 4. * cx - 1.6 - 0.8 * patch.next_f32();
    let dz = z - 4. * cz - 1.6 - 0.8 * patch.next_f32();
    if pick > 0.34 && dx * dx + dz * dz < 2.8 && y < 2400. {
        let palette = [
            [255, 191, 55, 255],
            [178, 145, 255, 255],
            [255, 245, 206, 255],
            [247, 115, 137, 255],
        ];
        return Plant::Flower(palette[(patch.next_f32() * 4.) as usize % 4]);
    }
    Plant::Grass
}

/// A stable, jittered metre grid. No per-frame randomness when the camera
/// crosses a bin boundary. Thin tufts rather than changing the survivors.
pub fn tuft_at(x: i32, z: i32, density: f32) -> Option<[f32; 5]> {
    let mut rng = CandidateRng::new(0xc4e7_e501, x as u32, z as u32);
    if rng.next_f32() >= density * 0.96 {
        return None;
    }
    Some([
        x as f32 + rng.next_f32(),
        z as f32 + rng.next_f32(),
        0.27 + 0.24 * rng.next_f32(),
        std::f32::consts::TAU * rng.next_f32(),
        rng.next_f32(),
    ])
}

/// Channels for the illustrated terrain only. Preserve overlaps for blending
/// and keep lake shores on the separate, high resolution swimming mask.
pub fn land_cover(bits: u8) -> [u8; 4] {
    let a = pyren3d_terrain::AreaFlags::from_bits(bits);
    [a.forest, a.scree, a.bare_rock, a.glacier].map(|v| if v { 255 } else { 0 })
}

/// Cloud cover, exposure, approximate lower limit of fresh snow and lightning.
/// A dry cold spell alone should never paint the valley white. Keep a little
/// exposure compensation under thick clouds, as the eye adapts to the light.
pub fn atmosphere(c: Option<&Conditions>, render: &RenderParams, flash: f32) -> [f32; 4] {
    let line = c
        .filter(|c| c.fresh_snow || c.wet || c.precipitating)
        .map_or(10_000., |c| {
            let zero = freezing_altitude(MeteoParams::v1(), c.t_c, c.altitude_m);
            if c.fresh_snow || c.snowing {
                zero.min(c.altitude_m)
            } else {
                zero
            }
        });
    [render.cloud, render.global.sqrt(), line as f32, flash]
}

/// Residual spray is local to the current landscape. A shower fills it
/// quickly, then the light can catch the last drops for about two minutes.
pub fn spray(previous: f32, rain_mm_h: Option<f32>, seconds: f32) -> f32 {
    let Some(rain) = rain_mm_h else { return 0. };
    let target = (rain / 1.5).clamp(0., 1.).sqrt();
    if target > previous {
        target + (previous - target) * (-seconds / 1.2).exp()
    } else {
        (previous - seconds / 120.).max(target)
    }
}

/// Integrate velocity so a change of wind never relocates the whole sky.
/// The sheet remains in world metres even when motion is paused.
pub fn advance_clouds(sheet: &mut [f32; 4], render: &RenderParams, dt: f32, landscape: bool) {
    for (offset, speed) in sheet[..2].iter_mut().zip(render.wind) {
        *offset += speed * dt;
    }
    let cover = render.cloud;
    sheet[2] = smoothstep(0.01, 0.19, cover) * (1. - smoothstep(0.72, 0.96, cover));
    sheet[3] = if landscape { 1. } else { 0. };
}

/// Artistic inversion layer for the Maladeta, not a meteorological forecast.
/// The rising sun clears the nocturnal pool later than the sunset builds it.
/// Return mean cloud top (metres ASL) and extinction per metre.
pub fn valley_mist(c: &Conditions, elevation: f32, azimuth: f32) -> [f32; 2] {
    let humid = smoothstep(40., 96., c.rh_pct as f32);
    let sheltered = 1. - smoothstep(1.5, 8., c.wind_mps as f32);
    let overcast = c.cloud as f32;
    let wet = humid * (0.45 + 0.55 * overcast);
    let morning = 1. - smoothstep(150., 210., azimuth);
    let cooling = 1. - smoothstep(-16. + 20. * morning, 6. + 31. * morning, elevation);
    let cold_pool = cooling * sheltered * (0.45 + 0.55 * humid);
    let persistent = wet * (0.3 + 0.7 * sheltered);
    // A windy, humid inversion spills up the passes but remains thinner
    // than a sheltered cold pool. Dry wind alone must not create fog.
    let spill = wet * (1. - sheltered) * smoothstep(0.24, 0.66, overcast);
    let top = 1660. + 635. * cooling * sheltered + 465. * persistent + 590. * spill;
    let extinction = (0.0035 * cold_pool + 0.0025 * persistent).min(0.004);
    [top, extinction]
}

/// Centre, half depth, extinction and sample budget of the broken upper deck.
/// Keep the altitude independent of the camera, including on ridge crossings.
pub fn summit_deck(cover: f32, elevation: f32, full: bool) -> [f32; 4] {
    let c = cover.clamp(0., 1.);
    let low_sun = 1. - smoothstep(8., 32., elevation);
    let broken = smoothstep(0.06, 0.64, c);
    let strength = (0.32 * low_sun + broken).min(1.);
    [
        2570. + 375. * broken - 220. * smoothstep(0.8, 1., c),
        245. + 235. * broken,
        0.00155 * strength,
        if full { 7. } else { 4. },
    ]
}

/// Lift and pitch over the live chase camera, descending from 1,600 m.
pub fn descent(t: f32, pitch: f32) -> (f32, f32) {
    let u = t * t * (3.0 - 2.0 * t);
    let lift = 1601.0_f32.powf(1.0 - u) - 1.0;
    (lift, pitch + (-84.0 - pitch) * lift / (lift + 18.0))
}

/// Story playback keeps the local ground texture independently of map
/// preferences. Leaving a story restores the current layer automatically.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum TrailView {
    Map,
    Exploration,
    Immersive,
    Story,
}

impl TrailView {
    pub fn select(story: bool, exploring: bool) -> Self {
        match (story, exploring) {
            (true, _) => Self::Story,
            (_, true) => Self::Exploration,
            _ => Self::Map,
        }
    }

    pub fn lines(self) -> bool {
        matches!(self, Self::Map | Self::Exploration)
    }

    pub fn route(self) -> bool {
        self != Self::Story
    }

    pub fn ground(self, visible: bool) -> bool {
        self == Self::Story || visible
    }
}

pub enum GroundPath<'a> {
    Unmarked,
    Route(&'a [[f64; 2]]),
    Network(&'a SnapIndex),
}

impl<'a> GroundPath<'a> {
    pub fn select(guide: &'a [[f64; 2]], network: Option<&'a SnapIndex>) -> Option<Self> {
        if guide.len() >= 2 {
            Some(Self::Route(guide))
        } else {
            network.filter(|index| !index.is_empty()).map(Self::Network)
        }
    }

    pub fn paint(&self, pixels: &mut [u8], origin: [f64; 2], cell: f64, size: usize) {
        match self {
            Self::Unmarked => {}
            Self::Route(line) => paint_path(pixels, line, origin, cell, size),
            Self::Network(index) => {
                // Query the existing spatial index once per mask, not per frame.
                // Keep ways separate so disconnected trails never acquire a shortcut.
                let half = cell * size as f64 * 0.5;
                let centre = [origin[0] + half, origin[1] + half];
                for hit in index.near(centre, half.hypot(half) + 1.5) {
                    let s = index.segment(hit.segment);
                    paint_path(pixels, &[s.a, s.b], origin, cell, size);
                }
            }
        }
    }
}

/// Paint the guide into the green channel of the local water mask. Distances
/// use pixel centres, so moving the cache window does not move the trail.
pub fn paint_path(pixels: &mut [u8], line: &[[f64; 2]], origin: [f64; 2], cell: f64, size: usize) {
    let radius = 1.5 / cell;
    for pair in line.windows(2) {
        let local = |i: usize, axis: usize| (pair[i][axis] - origin[axis]) / cell;
        let (ax, ay) = (local(0, 0), local(0, 1));
        let (bx, by) = (local(1, 0), local(1, 1));
        let bounds = |a: f64, b: f64| {
            (a.min(b) - radius) as usize..size.min((a.max(b) + radius).ceil() as usize)
        };
        let xs = bounds(ax, bx);
        let ys = bounds(ay, by);
        if xs.is_empty() || ys.is_empty() {
            continue;
        }
        let (dx, dy) = (bx - ax, by - ay);
        let len_sq = (dx * dx + dy * dy).max(1e-8);
        for y in ys {
            for x in xs.clone() {
                let (u, v) = (x as f64 + 0.5 - ax, y as f64 + 0.5 - ay);
                let t = ((u * dx + v * dy) / len_sq).clamp(0., 1.);
                let d = ((u - t * dx).powi(2) + (v - t * dy).powi(2)).sqrt();
                let ink = &mut pixels[2 * (y * size + x) + 1];
                *ink = (*ink).max((255. * (1. - d / radius)) as u8);
            }
        }
    }
}

/// Ground-space footprints, snapped to half metres to prevent camera shimmer.
/// Red stores contact, green the broader shelter around neighbouring stones.
pub const CONTACT_SIDE: usize = 256;
pub fn stamp_contact(pixels: &mut [u8], offset: [f32; 2], size: f32, yaw: f32, slab: bool) {
    let [x, z] = offset.map(|d| d * 2. + CONTACT_SIDE as f32 * 0.5 - 0.5);
    let radius = (size * 1.85 + 0.65).min(32.);
    let (s, c) = yaw.sin_cos();
    let bounds =
        |a: f32| ((a - radius).max(0.) as usize)..((a + radius + 1.) as usize).min(CONTACT_SIDE);
    for j in bounds(z) {
        for i in bounds(x) {
            let dx = i as f32 - x;
            let dz = j as f32 - z;
            let along = (dx * c + dz * s) / radius;
            let across = (dz * c - dx * s) / radius * if slab { 1.65 } else { 1.13 };
            let r2 = along * along + across * across;
            if r2 >= 1. {
                continue;
            }
            let k = 2 * (j * CONTACT_SIDE + i);
            let core = 1. - smoothstep(0.06, 0.64, r2);
            let halo = (1. - r2) * (1. - r2);
            pixels[k] = pixels[k].max((255. * core) as u8);
            pixels[k + 1] = pixels[k + 1].saturating_add((174. * halo) as u8);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ridge_keeps_water_and_leaves_the_tread_empty() {
        let water = [255, 0, 0, 0, 190, 0, 0, 0];
        let mut pixels = water;
        GroundPath::Unmarked.paint(&mut pixels, [0.; 2], 0.5, 2);
        assert_eq!(pixels, water);
    }

    #[test]
    fn immersive_hides_map_lines_but_retains_gps_and_ground_preference() {
        for visible in [true, false] {
            let view = TrailView::Immersive;
            assert!(!view.lines());
            assert!(view.route());
            assert_eq!(view.ground(visible), visible);
        }
        assert!(!TrailView::Story.route());
        for view in [TrailView::Map, TrailView::Exploration] {
            assert!(view.lines() && view.route());
        }
    }

    #[test]
    fn stories_keep_only_the_ground_path_without_changing_map_preferences() {
        for exploring in [true, false] {
            for visible in [true, false] {
                let story = TrailView::select(true, exploring);
                assert!(story.ground(visible));
                assert!(!story.lines());
                let after = TrailView::select(false, exploring);
                assert_eq!(after.ground(visible), visible);
                assert!(after.lines());
                assert_eq!(after == TrailView::Exploration, exploring);
            }
        }
    }

    #[test]
    fn only_a_shower_leaves_spray_and_it_disperses() {
        assert_eq!(spray(0., Some(0.), 60.), 0.);
        let wet = spray(0., Some(3.), 6.);
        assert!(wet > 0.98 && wet <= 1.);
        assert!(spray(0., Some(0.1), 6.) < wet);
        let clearing = spray(wet, Some(0.), 60.);
        assert!((0.48..0.51).contains(&clearing));
        assert_eq!(spray(clearing, Some(0.), 61.), 0.);
        assert_eq!(spray(wet, None, 0.), 0.);
    }

    #[test]
    fn split_clast_keeps_its_budget_and_buried_sides() {
        let m = talus_mesh();
        assert_eq!(m.triangles(), 20);
        let (slab, chips) = m.vertices.split_at(30);
        assert_eq!(chips.len(), 30);
        for shard in [slab, &chips[..15], &chips[15..]] {
            assert!(shard.iter().any(|v| v.position[1] < 0.));
            assert!(shard.iter().any(|v| v.position[1] > 0.));
            assert!(shard
                .iter()
                .all(|v| glam::Vec3::from(v.normal).is_normalized()));
        }
    }

    #[test]
    fn footprints_follow_the_bank_and_bound_overlap() {
        let mut map = vec![0; 2 * CONTACT_SIDE * CONTACT_SIDE];
        let k = 2 * (128 * CONTACT_SIDE + 128);
        stamp_contact(&mut map, [0.25, 0.25], 5., 0., true);
        assert_eq!(map[k], 255);
        assert!(map[k + 10] > map[k + 10 * CONTACT_SIDE]);
        assert_eq!(map[k + 24], 0);
        let first = map[k + 1];
        stamp_contact(&mut map, [0.25, 0.25], 5., 0., true);
        assert!(map[k + 1] > first);
        assert_eq!(map[k + 1], 255);
        stamp_contact(&mut map, [-64., 64.], 7., 1., true);
        assert_eq!(map[0], 0);
    }

    #[test]
    fn snow_lips_share_their_vertices_and_keep_buried_feet_fixed() {
        let m = cliff_mesh();
        assert_eq!(
            m.vertices
                .iter()
                .filter(|v| v.part == 2.)
                .map(|v| v.position[0].to_bits())
                .collect::<std::collections::HashSet<_>>()
                .len(),
            5
        );
        for v in &m.vertices {
            assert!(v.position[1] > -0.5 || v.part == 0.);
            assert!(m
                .vertices
                .iter()
                .all(|other| v.position != other.position || v.part == other.part));
        }
    }

    #[test]
    fn cliff_has_solid_ends_and_unit_normals() {
        let mesh = cliff_mesh();
        assert_eq!(mesh.indices.len(), 48 * 3);
        let crest = |x: f32| {
            mesh.vertices
                .iter()
                .filter(|v| v.position[0] == x)
                .map(|v| v.position[1])
                .reduce(f32::max)
                .unwrap()
        };
        assert!(crest(-0.035) + 0.1 < crest(-0.24).min(crest(0.10)));
        assert!(mesh
            .vertices
            .iter()
            .all(|v| v.position[1] >= -0.5 && v.position[1] <= 0.6));
        assert!(mesh
            .vertices
            .iter()
            .all(|v| (glam::Vec3::from(v.normal).length() - 1.).abs() < 1e-5));
    }

    #[test]
    fn granite_has_flat_faces_and_buried_roots() {
        for variant in 0..3 {
            let m = outcrop_mesh(variant);
            assert_eq!(m, outcrop_mesh(variant));
            assert!(matches!(m.triangles(), 44 | 60));
            assert!(m.vertices.iter().any(|v| v.position[1] < 0.));
            assert!(m.vertices.iter().any(|v| v.position[1] > 0.2));
            for tri in m.vertices.chunks_exact(3) {
                let n = glam::Vec3::from(tri[0].normal);
                assert!(n.is_normalized());
                assert!(tri.iter().all(|v| v.normal == tri[0].normal));
            }
        }
    }

    #[test]
    fn alpine_grass_thins_gradually_and_prefers_sheltered_slopes() {
        let meadow = grass_growth(1800., 0., 0., 0.5);
        let alpine = grass_growth(2300., 0., 0., 0.5);
        assert!(meadow > alpine && alpine > 0.);
        assert_eq!(grass_growth(2300., 0., 0., 0.9), 0.);
        assert_eq!(grass_growth(2520., 0., 0., 0.), 0.);
        assert_eq!(grass_growth(1800., 0.8, 0., 0.), 0.);
        assert!(grass_growth(2300., 0., 0.4, 0.5) > grass_growth(2300., 0., -0.4, 0.5));
    }

    #[test]
    fn flower_and_shrub_meshes_have_roots_and_finite_faces() {
        for (mesh, triangles, part) in [(flower_mesh(), 41, 2.), (shrub_mesh(), 40, 3.)] {
            assert_eq!(mesh.triangles(), triangles);
            assert!(mesh.vertices.iter().any(|v| v.position[1] < 0.));
            assert!(mesh
                .vertices
                .iter()
                .any(|v| v.part == part && v.position[1] > 0.75));
            assert!(mesh
                .vertices
                .iter()
                .all(|v| glam::Vec3::from(v.normal).is_finite()));
            assert!(mesh
                .indices
                .iter()
                .all(|&i| (i as usize) < mesh.vertices.len()));
        }
    }

    #[test]
    fn colonies_repeat_and_keep_shrubs_off_steep_high_slopes() {
        let mut counts = [0; 3];
        for i in -32..32 {
            for j in -32..32 {
                let (x, z) = (i as f32 + 0.5, j as f32 + 0.5);
                let plant = meadow_plant(x, z, 1900., 0.04);
                assert_eq!(plant, meadow_plant(x, z, 1900., 0.04));
                assert_ne!(meadow_plant(x, z, 1900., 0.35), Plant::Shrub);
                assert_ne!(meadow_plant(x, z, 2250., 0.04), Plant::Shrub);
                assert_eq!(meadow_plant(x, z, 2420., 0.04), Plant::Grass);
                counts[match plant {
                    Plant::Grass => 0,
                    Plant::Flower(_) => 1,
                    Plant::Shrub => 2,
                }] += 1;
            }
        }
        assert!(counts[0] > counts[1] && counts[1] > counts[2] && counts[2] > 0);
    }

    #[test]
    fn grass_is_bounded_and_stable_across_density_changes() {
        let mesh = tuft_mesh();
        assert_eq!(mesh.triangles(), 20);
        assert!(mesh
            .indices
            .iter()
            .all(|i| (*i as usize) < mesh.vertices.len()));
        let mut kept = 0;
        for i in -50..50 {
            assert!(tuft_at(i, 2, 0.).is_none());
            if let Some(t) = tuft_at(i, 2, 0.5) {
                assert_eq!(Some(t), tuft_at(i, 2, 1.));
                assert!((0.0..1.0).contains(&(t[0] - i as f32)));
                assert!((0.27..=0.51).contains(&t[2]));
                kept += 1;
            }
        }
        assert!(kept > 0 && kept < 100);
    }

    #[test]
    fn cover_retains_mapped_overlaps_and_excludes_water() {
        use pyren3d_terrain::AreaFlags;
        let mut a = AreaFlags {
            water: true,
            ..Default::default()
        };
        assert_eq!(land_cover(a.bits()), [0; 4]);
        a.forest = true;
        a.scree = true;
        assert_eq!(land_cover(a.bits()), [255, 255, 0, 0]);
        a.forest = false;
        a.glacier = true;
        a.bare_rock = true;
        assert_eq!(land_cover(a.bits()), [0, 255, 255, 255]);
    }

    #[test]
    fn weather_dresses_the_whole_valley_from_one_reference_point() {
        use pyren3d_terrain::weather::{conditions_at, render_params, ScenarioId, Source};
        let at = |id: ScenarioId, z| {
            let c = conditions_at(
                MeteoParams::v1(),
                &id.scenario().values,
                Source::Scenario(id),
                z,
            );
            atmosphere(Some(&c), &render_params(Some(&c)), 0.)
        };
        let clear = at(ScenarioId::BeauFroid, 2200.);
        assert_eq!(clear, atmosphere(None, &RenderParams::NEUTRAL, 0.));
        let rain = at(ScenarioId::Pluie, 2200.);
        assert!(rain[0] > clear[0] && rain[1] < clear[1] && rain[2] > 3400.);
        let snow = at(ScenarioId::Neige, 2200.);
        assert!((snow[2] - 1902.).abs() < 1.);
        assert!((snow[2] - at(ScenarioId::Neige, 1500.)[2]).abs() < 0.01);
    }

    #[test]
    fn cloud_sheet_integrates_turns_and_fades_under_uniform_skies() {
        let mut sheet = [0.; 4];
        let mut weather = RenderParams::NEUTRAL;
        advance_clouds(&mut sheet, &weather, 1., true);
        assert_eq!(sheet, [0., 0., 0., 1.]);
        weather.cloud = 0.12;
        advance_clouds(&mut sheet, &weather, 0., true);
        assert!(sheet[2] > 0.5 && sheet[2] < 1.);
        weather.cloud = 0.55;
        weather.wind = [6., 0.];
        advance_clouds(&mut sheet, &weather, 0.5, true);
        weather.wind = [0., -8.];
        advance_clouds(&mut sheet, &weather, 0.25, true);
        assert_eq!(sheet, [3., -2., 1., 1.]);
        weather.cloud = 1.;
        advance_clouds(&mut sheet, &weather, 0., false);
        assert_eq!(sheet, [3., -2., 0., 0.]);
    }

    #[test]
    fn valley_clouds_lift_after_dawn_and_disperse_in_wind() {
        use pyren3d_terrain::weather::{conditions_at, ScenarioId, Source};
        let id = ScenarioId::BeauFroid;
        let mut c = conditions_at(
            MeteoParams::v1(),
            &id.scenario().values,
            Source::Scenario(id),
            1900.,
        );
        c.wind_mps = 1.;
        c.rh_pct = 35.;
        let dawn = valley_mist(&c, 5., 95.);
        assert!(dawn[0] > 1900. && dawn[1] > 0.);
        assert!(valley_mist(&c, 5., 265.)[1] < dawn[1]);
        assert_eq!(valley_mist(&c, 55., 180.)[1], 0.);
        c.rh_pct = 98.;
        c.cloud = 1.;
        let wet = valley_mist(&c, 5., 95.);
        assert!(wet[0] > dawn[0] && wet[1] > dawn[1]);
        assert!(valley_mist(&c, 55., 180.)[1] > 0.);
        c.wind_mps = 10.;
        let windy = valley_mist(&c, 5., 95.);
        assert!(windy[1] < wet[1] * 0.25);
        assert!(windy[0] > 2200.);
        c.rh_pct = 30.;
        assert_eq!(valley_mist(&c, 5., 95.)[1], 0.);
    }

    #[test]
    fn upper_clouds_leave_clear_noon_open_and_reach_the_ridges_in_wind() {
        let noon = summit_deck(0., 55., true);
        let dawn = summit_deck(0., 5., false);
        let broken = summit_deck(0.7, 18., false);
        assert_eq!(noon[2], 0.);
        assert!(dawn[2] > 0. && dawn[2] < broken[2]);
        assert!(broken[0] + broken[1] > 3300.);
        assert!(summit_deck(1., 18., false)[0] < broken[0]);
        assert_eq!(&broken[..3], &summit_deck(0.7, 18., true)[..3]);
        assert!(broken[3] < noon[3]);
    }

    #[test]
    fn descent_lands_at_exact_chase_pose() {
        let mut last = 1601.;
        for i in 0..=100 {
            let (lift, _) = descent(i as f32 / 100., 4.);
            assert!(lift <= last && lift >= 0.);
            last = lift;
        }
        assert_eq!(descent(1., 4.), (0., 4.));
    }

    #[test]
    fn paint_the_selected_route_or_independent_local_trails() {
        let trails = SnapIndex::new(&[vec![[0., 1.5], [8., 1.5]], vec![[0., 6.5], [8., 6.5]]]);
        let route = [[0., 4.5], [8., 4.5]];
        let sample = |guide: &[[f64; 2]], network: Option<&SnapIndex>| {
            let mut mask = vec![0; 8 * 8 * 2];
            GroundPath::select(guide, network)
                .unwrap()
                .paint(&mut mask, [0., 0.], 1., 8);
            [1, 4, 6].map(|y| mask[2 * (y * 8 + 4) + 1])
        };
        assert_eq!(sample(&route, Some(&trails)), [0, 255, 0]);
        assert_eq!(sample(&route, None), [0, 255, 0]);
        assert_eq!(sample(&[], Some(&trails)), [255, 0, 255]);
        assert!(GroundPath::select(&[], None).is_none());
    }

    #[test]
    fn path_crosses_window_and_preserves_water() {
        let mut mask = vec![0; 8 * 8 * 2];
        mask[0] = 255;
        paint_path(
            &mut mask,
            &[[-2., 4.5], [12., 4.5], [12., 4.5]],
            [0., 0.],
            1.,
            8,
        );
        assert_eq!(mask[0], 255);
        assert_eq!(mask[1], 0);
        for x in 0..8 {
            assert_eq!(mask[2 * (4 * 8 + x) + 1], 255);
        }
    }
}
