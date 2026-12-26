//! Simplified footprints © OpenStreetMap contributors (ODbL).
//! See docs/refuges.md for sources. Angles run from east towards north.
//! View bearings are compass bearings from the hut to the camera.
use super::*;

const X: Vec3 = Vec3::X;
const Z: Vec3 = Vec3::Z;
const GREEN: Finish = [38, 101, 69, 3];
const RED: Finish = [149, 53, 38, 3];
const LIGHT: Finish = [218, 210, 192, 0];
const IRON: Finish = [101, 115, 124, 4];

pub fn model(id: &str) -> Option<Model> {
    let mut m = match id {
        "way/220270171" => renclusa(),
        "way/390374444" => llauset(),
        "way/1190012180" => venasque(),
        "way/326817179" => portillon(),
        "way/188469292" => artiga(),
        "way/63820853" => hospice(),
        "node/11190742937" => maupas(),
        "way/850069362" => vault(-87.9, 4.51, 153., IRON), // Besurta
        "way/701745128" => vault(42.8, 4.64, 75., GREEN),  // Ardonés
        "way/188485906" => molieres(),
        "way/374407667" => coronas(),
        _ => cabin(id)?,
    };
    m.top = m
        .shell
        .iter()
        .chain(&m.detail)
        .map(|p| p.position[1])
        .fold(0., f32::max);
    Some(m)
}

impl Wing {
    fn furnish(self, m: &mut Model, offset: Vec3, data: &[u8]) {
        for ([a, b, c], finish) in crate::blender::triangles(data) {
            let n = (b - a).cross(c - a).normalize();
            // The same planar projection on both halves of a board.
            let u = if n.y.abs() > 0.95 {
                X
            } else {
                Vec3::Y.cross(n).normalize()
            };
            let v = n.cross(u);
            let normal = self.rotate(n).to_array();
            m.detail.extend([a, b, c].map(|p| Vertex {
                position: (self.center + self.rotate(p + offset)).to_array(),
                normal,
                uv: [p.dot(u), p.dot(v)],
                finish,
            }));
        }
    }
}

fn renclusa() -> Model {
    let mut m = Model::new(33., 267.);
    let w = Wing::new(Vec3::ZERO, 61.5, [20., 8.], 6.2, 3.55);
    let main = Wing {
        center: w.rotate(vec3(-8., 0.35, -1.6)),
        ..w
    };
    main.house(&mut m, STONE, SLATE, 0.28, 0.);
    for x in [-8., -4., 0., 4., 8.] {
        for bottom in [1.28, 3.97] {
            if x == 4. && bottom == 1.28 {
                continue; // Porch
            }
            // Keep the paired UV triangles used for the lit rooms at night.
            main.panel(&mut m, Z, x, bottom, [1.10, 1.42], WINDOW);
            main.furnish(
                &mut m,
                vec3(x, bottom, main.z),
                crate::blender::WINDOW_FRAME,
            );
        }
    }
    for y in [1.32, 3.97] {
        main.row(&mut m, -Z, y, 6, [0.98, 1.3], Some(GREEN));
    }
    // Small low roof lights and a stepped stone coping, on both gables.
    for i in 0..6 {
        let x = -7.65 + i as f32 * 2.58;
        let point =
            |dx: f32, z: f32| vec3(x + dx, main.eave + main.rise * (1. - z / main.z) + 0.08, z);
        main.face(
            &mut m.detail,
            &[
                point(-0.4, 2.38),
                point(0.4, 2.38),
                point(0.4, 3.01),
                point(-0.4, 3.01),
            ],
            Vec3::Y,
            WINDOW,
        );
    }
    for end in [-main.x, main.x] {
        for step in 0..8 {
            main.slab(
                &mut m.detail,
                vec3(end, 6.46 + step as f32 * 0.49, 0.),
                vec3(0.38, 0.54, 8.35 - step as f32 * 1.09),
                STONE,
            );
        }
    }
    let gable = Wing {
        x: main.x + 0.19,
        ..main
    };
    gable.panel(&mut m, -X, 0., 6.45, [0.95, 1.27], WINDOW);
    for side in [-1., 1.] {
        gable.panel(&mut m, -X, side * 0.7, 6.45, [0.4, 1.27], GREEN);
    }
    // Four collectors on a rack against the exposed gable.
    for z in [-2.4, -0.8, 0.8, 2.4] {
        main.face(
            &mut m.detail,
            &[
                vec3(-10.22, 6.1, z - 0.77),
                vec3(-10.22, 6.1, z + 0.77),
                vec3(-11.98, 4.52, z + 0.77),
                vec3(-11.98, 4.52, z - 0.77),
            ],
            Vec3::Y,
            SOLAR,
        );
    }
    for z in [-2.91, 2.91] {
        main.slab(
            &mut m.detail,
            vec3(-11.87, 1.78, z),
            vec3(0.12, 5.48, 0.12),
            IRON,
        );
    }
    main.slab(
        &mut m.detail,
        vec3(-11.88, 4.45, 0.),
        vec3(0.2, 0.16, 6.52),
        IRON,
    );
    renclusa_porch(&mut m, w, main);
    renclusa_court(&mut m, w);
    renclusa_annexes(&mut m, w);
    m
}

fn renclusa_porch(m: &mut Model, w: Wing, main: Wing) {
    // A recessed door at the back of a walkable porch. Keep the entrance
    // marker and the GPS destination on the outside edge of its steps.
    let threshold = vec3(-4.15, 0.24, 4.625);
    m.entrance = Some((w.rotate(threshold + vec3(0., 1.31, 0.09)), w.rotate(Z)));
    m.doorstep = Some(w.rotate(threshold + Z * 1.3).xz());
    w.steps(m, Z, threshold);
    w.landing(
        m,
        vec3(-4.15, -0.26, 3.5),
        vec3(2.94, 1., 2.25),
        BASE,
        false,
    );
    main.panel(m, Z, 3.85, -0.11, [1.18, 2.14], [34, 37, 33, 0]);
    for s in [-1., 1.] {
        let wall = Wing::new(
            w.rotate(vec3(-4.15 + s * 1.27, 0., 3.5)),
            61.5,
            [0.42, 2.25],
            2.55,
            0.,
        );
        m.wings.push(wall);
        for (z, length, height) in [(2.51, 0.29, 2.64), (3.46, 1.61, 1.31), (4.445, 0.36, 2.64)] {
            w.slab(
                &mut m.shell,
                vec3(-4.15 + s * 1.27, height / 2., z),
                vec3(0.42, height, length),
                STONE,
            );
        }
        let roof = [
            vec3(-4.15, 3.57, 2.34),
            vec3(-4.15 + s * 1.72, 2.51, 2.34),
            vec3(-4.15 + s * 1.72, 2.51, 4.87),
            vec3(-4.15, 3.57, 4.87),
        ];
        let soffit = roof.map(|p| p - Vec3::Y * 0.11);
        w.face(&mut m.shell, &roof, Vec3::Y, SLATE);
        w.face(&mut m.shell, &soffit, -Vec3::Y, TRIM);
        for (i, outward) in [(1, s * X), (2, Z)] {
            w.face(
                &mut m.shell,
                &[roof[i], roof[i + 1], soffit[i + 1], soffit[i]],
                outward,
                SLATE,
            );
        }
    }
    w.furnish(m, Vec3::ZERO, crate::blender::PORCH);
}

fn renclusa_court(m: &mut Model, w: Wing) {
    // Level stone forecourt between the porch and the return wing.
    w.landing(m, vec3(-6., -3.32, 5.), vec3(15., 6., 5.4), BASE, false);
    // Sample the perimeter and centre, leaving 8 cm below the deck.
    for x in [-13.4, -6., 1.4] {
        for z in [2.4, 5., 7.6] {
            m.clearance_points.push(w.rotate(vec3(x, -0.4, z)));
        }
    }
    w.steps(m, Z, vec3(-4.15, -0.5, 7.7));
    // Continue below the seventh tread when the uphill edge lifts the site.
    w.steps(m, Z, vec3(-4.15, -1.76, 9.87));
    w.furnish(m, vec3(-0.15, -0.32, 2.95), crate::blender::BENCH);
    w.furnish(m, vec3(-8.27, -0.32, 6.25), crate::blender::GARDEN);
}

fn renclusa_annexes(m: &mut Model, w: Wing) {
    let east = Wing::new(
        w.rotate(vec3(8., -0.7, -1.55)),
        61.5,
        [12., 10.2],
        5.65,
        3.3,
    );
    east.house(m, STONE, IRON, 0.24, 0.);
    for side in [X, -Z, Z] {
        east.row(m, side, 3.6, 3, [1.55, 1.12], Some(GREEN));
        east.row(m, side, 1., 3, [1., 1.24], Some(GREEN));
    }
    east.panel(m, X, 0., 5.94, [1.55, 1.12], WINDOW);
    for z in [-1.12, 1.12] {
        east.panel(m, X, z, 5.94, [0.65, 1.12], GREEN);
    }
    let north = Wing::new(
        w.rotate(vec3(5.55, -1.45, 8.7)),
        151.5,
        [10.4, 7.2],
        3.7,
        2.4,
    );
    north.house(m, STONE, SLATE, 0.25, 0.);
    // The solar array occupies the outer end of the return roof.
    for x in [2.28_f32, 4.04] {
        let point = |dx: f32, z: f32| {
            vec3(
                x + dx,
                north.eave + north.rise * (1. - z / north.z) + 0.11,
                z,
            )
        };
        north.face(
            &mut m.detail,
            &[
                point(-0.85, 0.22),
                point(0.85, 0.22),
                point(0.85, 3.21),
                point(-0.85, 3.21),
            ],
            Vec3::Y,
            SOLAR,
        );
    }
    north.row(m, Z, 2.22, 3, [1.53, 1.08], Some(GREEN));
    north.row(m, X, 2.22, 1, [1.53, 1.08], Some(GREEN));
    for z in [-0.95, 0.95] {
        north.panel(m, X, z, -0.32, [1.18, 1.88], TRIM);
    }
    // Extend the paving beneath the long bench along the return wall.
    w.landing(
        m,
        vec3(1.48, -3.325, 7.30),
        vec3(1.12, 6., 7.62),
        BASE,
        false,
    );
    for x in [-3.02, 0.43] {
        north.furnish(m, vec3(x, 1.13, 4.01), crate::blender::BENCH);
    }
    let rear = Wing::new(w.rotate(vec3(-2.4, 1.2, -7.)), 61.5, [9.1, 3.1], 3.2, 1.2);
    rear.house(m, STONE, SLATE, 0.2, 0.);
    rear.row(m, -Z, 1.2, 3, [1.3, 1.3], None);
}

fn llauset() -> Model {
    let mut m = Model::new(33., 190.);
    let west = Wing::new(vec3(-9.44, -0.6, 7.77), 13., [19., 9.2], 5.3, 4.35);
    let east = Wing::new(vec3(3.38, 0.55, -4.58), 41.8, [17.1, 10.45], 5.35, 4.9);
    for (w, facade) in [(west, X), (east, -X)] {
        w.house(&mut m, ZINC, ZINC, 0., 0.);
        for side in [Z, -Z] {
            w.row(&mut m, side, 1.4, 7, [0.75, 2.1], None);
        }
        w.skylights(&mut m, -1., 3, 0.98);
        w.skylights(&mut m, 1., 6, 0.34);
        w.row(&mut m, -facade, 3.8, 1, [1.05, 2.9], None);
        w.row(&mut m, facade, 4., 4, [0.82, 2.35], None);
        // A single ribbon of glass below the four upright openings.
        w.panel(&mut m, facade, 0., 1.56, [w.z * 1.2, 1.20], WINDOW);
    }
    let link = Wing::new(vec3(0.1, 0., 3.), -45., [6.6, 4.2], 3.1, 0.4);
    link.house(&mut m, IRON, IRON, 0., 0.);
    link.door(&mut m, -Z, 0., TRIM);
    m
}

fn venasque() -> Model {
    let mut m = Model::new(30., 166.);
    let w = Wing::new(Vec3::ZERO, -12.7, [29.5, 9.], 4.6, 3.);
    let hall = Wing {
        center: w.rotate(vec3(1.65, 0., 2.5)),
        ..w
    };
    hall.pitched(&mut m, [ZINC, STONE], ZINC, 0.08, 0.);
    for s in [-1., 1.] {
        // Broad tripartite window recessed in the schist gable.
        for z in [-1.34, 0., 1.34] {
            hall.panel(&mut m, s * X, z, 0.61, [1.23, 2.88], WINDOW);
        }
        hall.slab(
            &mut m.detail,
            vec3(s * (hall.x + 0.12), 3.58, 0.),
            vec3(0.35, 0.18, 4.35),
            TIMBER,
        );
    }
    hall.row(&mut m, Z, 1.9, 5, [1.38, 2.15], None);
    for x in [-12., 1., 5., 9., 12.] {
        hall.panel(&mut m, -Z, x, 0.42, [2.15, 2.62], WINDOW);
    }
    for x in [-10., 0., 10.] {
        hall.block(
            &mut m.detail,
            vec3(x, 7.25, 1.55),
            vec3(1.15, 2.7, 1.2),
            ZINC,
        );
        hall.block(
            &mut m.detail,
            vec3(x, 8.64, 1.55),
            vec3(1.4, 0.15, 1.4),
            IRON,
        );
    }
    // The solar field ends at the joint with the light-coloured wing.
    for i in 0..3 {
        let x = -2.95 + i as f32 * 5.85;
        let edge = |dx: f32, f: f32| {
            vec3(
                x + dx,
                hall.eave + hall.rise * (1. - f) + 0.085,
                -hall.z * f,
            )
        };
        hall.face(
            &mut m.detail,
            &[
                edge(-2.87, 0.14),
                edge(2.87, 0.14),
                edge(2.87, 0.93),
                edge(-2.87, 0.93),
            ],
            Vec3::Y,
            SOLAR,
        );
    }
    let porch = Wing::new(w.rotate(vec3(-2.1, 0., -1.9)), -54.7, [5.9, 5.], 3.2, 1.7);
    porch.house(&mut m, IRON, ZINC, 0.15, 0.);
    porch.door(&mut m, X, 0., TIMBER);
    m
}

fn portillon() -> Model {
    let mut m = Model::new(21., 69.);
    let w = Wing::new(Vec3::ZERO, -30.9, [19.1, 11.34], 4.35, 5.);
    w.house(&mut m, STONE, [87, 103, 103, 4], 0.27, 0.);
    for s in [-1., 1.] {
        w.row(&mut m, s * X, 1., 4, [1.25, 1.94], None);
        w.row(&mut m, s * X, 5., 3, [0.87, 1.45], None);
        w.row(&mut m, s * Z, 1., 6, [1.78, 1.95], None);
        // Long shed dormers, with a much shallower pitch than the roof.
        let z = s * 4.6;
        w.block(
            &mut m.shell,
            vec3(0., 5.42, s * 3.4),
            vec3(12., 2.42, 2.4),
            IRON,
        );
        w.face(
            &mut m.shell,
            &[
                vec3(-6.25, 6.62, z),
                vec3(6.25, 6.62, z),
                vec3(6.25, 7.6, s * 1.9),
                vec3(-6.25, 7.6, s * 1.9),
            ],
            Vec3::Y,
            SLATE,
        );
        // Space the three panes across the dormer, inside its rounded lip.
        Wing { x: 6., z: 4.6, ..w }.row(&mut m, s * Z, 5.29, 3, [1.5, 1.1], None);
    }
    w.door(&mut m, Z, 0., TIMBER);
    // Sheet-metal cladding on the stair gable, with two steel landings.
    let gable = w.x + 0.021;
    w.face(
        &mut m.detail,
        &[
            vec3(gable, 3.8, -5.27),
            vec3(gable, 3.8, 5.27),
            vec3(gable, 9.02, 0.),
        ],
        X,
        SLATE,
    );
    for z in [-3.02, -1.86, 2.95] {
        let height = if z < -2. { 6.78 } else { 3.9 };
        w.slab(
            &mut m.detail,
            vec3(w.x + 1.22, height / 2. - 0.4, z),
            vec3(0.14, height + 0.8, 0.14),
            IRON,
        );
    }
    for (z, h) in [(2.89, 2.88), (-2.89, 5.76)] {
        w.slab(
            &mut m.detail,
            vec3(w.x + 0.62, h - 0.09, z),
            vec3(1.33, 0.18, 1.16),
            IRON,
        );
        for dz in [-0.48, 0.48] {
            w.slab(
                &mut m.detail,
                vec3(w.x + 1.22, h + 0.49, z + dz),
                vec3(0.074, 1., 0.074),
                IRON,
            );
        }
        for y in [0.46, 0.96] {
            w.slab(
                &mut m.detail,
                vec3(w.x + 1.22, h + y, z),
                vec3(0.07, 0.07, 1.13),
                IRON,
            );
        }
    }
    for i in 0..32 {
        let t = (i % 16) as f32 / 15.;
        let z = (if i < 16 { t } else { 1. - t }) * 5. - 2.5;
        let h = 0.18 * i as f32;
        if i % 3 == 0 || i == 16 {
            w.slab(
                &mut m.detail,
                vec3(w.x + 1.22, h + 0.48, z),
                vec3(0.05, 1., 0.05),
                IRON,
            );
        }
        if i % 16 == 0 {
            let start = vec3(w.x + 1.22, h + 0.93, z);
            let end = start + vec3(0., 2.7, -2. * z);
            for offset in [0., -0.5] {
                let v = Vec3::Y * offset;
                let t = Vec3::Y * 0.075;
                w.face(
                    &mut m.detail,
                    &[start + v, end + v, end + v + t, start + v + t],
                    X,
                    IRON,
                );
            }
        }
        w.slab(
            &mut m.detail,
            vec3(w.x + 0.62, h - 0.09, z),
            vec3(1.28, 0.30, 0.38),
            IRON,
        );
    }
    m
}

fn artiga() -> Model {
    let mut m = Model::new(16., 229.);
    let w = Wing::new(Vec3::ZERO, 19.2, [13.2, 13.4], 4.95, 4.5);
    w.house(&mut m, TIMBER, IRON, 0.72, 0.);
    // Timber terrace gable with a single central group of upstairs panes.
    w.row(&mut m, -X, 0.48, 6, [1.89, 2.38], None);
    for z in [-1.57, 0., 1.57] {
        w.panel(&mut m, -X, z, 4.13, [1.44, 2.47], WINDOW);
    }
    for y in [4.1, 5.19] {
        w.slab(
            &mut m.detail,
            vec3(-w.x - 0.18, y, 0.),
            vec3(0.11, 0.09, 4.79),
            TRIM,
        );
    }
    for z in [-2.32, -0.78, 0.78, 2.32] {
        w.slab(
            &mut m.detail,
            vec3(-w.x - 0.18, 4.64, z),
            vec3(0.092, 1.12, 0.09),
            TRIM,
        );
    }
    // Zinc on the opposite end and the north side. The six red-brown
    // shutters follow the slope of the gable.
    for (side, half) in [(X, w.z), (Z, w.x)] {
        let c = side * (if side == X { w.x } else { w.z } + 0.019);
        let edge = side.zyx() * (half - 0.28);
        let top = Vec3::Y * 4.83;
        w.face(
            &mut m.shell,
            &[c - edge, c + edge, c + edge + top, c - edge + top],
            side,
            ZINC,
        );
        if side == X {
            w.face(
                &mut m.shell,
                &[c - edge + top, c + edge + top, c + Vec3::Y * 9.15],
                X,
                ZINC,
            );
        }
    }
    for (i, h) in [1.18, 2.14, 3.01, 1.45, 2.61, 1.95].into_iter().enumerate() {
        let z = (i as f32 - 2.5) * 1.69;
        w.panel(&mut m, X, z, 4.91 - h / 2., [0.87, h], [138, 76, 53, 3]);
        if i != 1 {
            w.panel(&mut m, X, z, 1.37, [0.84, 1.21], WINDOW);
        }
    }
    w.door(&mut m, -Z, 0., TRIM);
    w.landing(
        &mut m,
        vec3(-8., -0.55, 0.),
        vec3(3., 1.6, 13.6),
        TIMBER,
        true,
    );
    m
}

// IGN LiDAR HD 0507-6184, BD TOPO BATIMENT0000000347507074.
// Local bounds and roof profiles in metres, relative to the terrace (1386 m).
fn hospice() -> Model {
    let mut m = Model::new(62., 205.);
    m.view.y = 0.62;
    let frame = Wing::new(Vec3::ZERO, -29.4, [1., 1.], 0., 0.);
    let blue = Some([106, 137, 152, 3]);
    // Lower the western plinth to follow the game's coarser terrain.
    for (x, base, z, len, width, eave, peak, rear, wall) in [
        (-28.85, -2.35, -5.25, 17.1, 8.7, 3.7, 7.6, false, LIGHT),
        (-7.45, -1.65, -5.25, 25.7, 8.7, 5.65, 10.1, false, TIMBER),
        (12.45, -0.5, -6.15, 14.1, 8.6, 6.95, 11.1, false, LIGHT),
        (-10.3, -1.65, 1., 10., 6.5, 5.7, 9.1, true, LIGHT),
        (2.1, -1.65, 1., 10., 6.5, 6., 9.3, true, TIMBER),
        (14.25, -0.5, 1., 10., 6.5, 7., 10., true, LIGHT),
    ] {
        let b = Wing::new(
            frame.rotate(vec3(x, base, z)),
            if rear { 60.6 } else { -29.4 },
            [len, width],
            eave - 1.65 - base,
            peak - eave,
        );
        b.house(&mut m, wall, SLATE, 0.32, if rear { 3.2 } else { 0. });
        if !rear {
            b.chimney(&mut m, -b.x * 0.68);
        }
        let sides: &[Vec3] = if rear {
            &[X]
        } else if wall == TIMBER {
            &[Z]
        } else {
            &[-Z, Z, if x < 0. { -X } else { X }]
        };
        for &side in sides {
            let count = if side.x != 0. { 2 } else { (len / 3.) as usize };
            b.row(&mut m, side, 0.82, count, [1.15, 1.58], blue);
            if b.eave > 5. {
                b.row(&mut m, side, 3.54, count, [1.04, 1.34], blue);
            }
        }
        if !rear && wall == TIMBER {
            hospice_terrace(&mut m, b);
        }
    }
    m
}

fn hospice_terrace(m: &mut Model, b: Wing) {
    let wood = [173, 89, 44, 3];
    b.door(m, -Z, 0., WINDOW);
    b.row(m, -Z, 3.24, 7, [1.25, 1.89], Some(wood));
    for i in [-3, -2, -1, 1, 2, 3] {
        let x = i as f32 * 3.56;
        b.panel(m, -Z, x, 0.29, [1.75, 2.1], WINDOW);
        for sign in [-1., 1.] {
            b.panel(m, -Z, x + sign * 1.28, 0.29, [0.74, 2.1], wood);
        }
        b.slab(
            &mut m.detail,
            vec3(x, 1.34, -b.z - 0.065),
            vec3(0.06, 2.1, 0.07),
            TIMBER,
        );
    }
    for x in [-1.46, 1.46] {
        b.slab(
            &mut m.detail,
            vec3(x, 1.41, -b.z - 0.68),
            vec3(0.16, 2.82, 0.16),
            TIMBER,
        );
    }
    b.slab(
        &mut m.shell,
        vec3(0., 2.83, -b.z - 0.47),
        vec3(3.28, 0.17, 1.05),
        TIMBER,
    );
    b.slab(
        &mut m.detail,
        vec3(0., 2.78, -b.z - 1.04),
        vec3(1.7, 0.48, 0.08),
        TRIM,
    );
    // HOSPICE, painted on the canopy sign in the facade's local frame.
    let letters = [
        [5, 5, 7, 5, 5],
        [7, 5, 5, 5, 7],
        [7, 4, 7, 1, 7],
        [7, 5, 7, 4, 4],
        [7, 2, 2, 2, 7],
        [7, 4, 4, 4, 7],
        [7, 4, 7, 4, 7],
    ];
    let sign = Wing {
        center: b.center + b.rotate(-Z * 1.05),
        ..b
    };
    for (i, letter) in letters.iter().enumerate() {
        for (row, bits) in letter.iter().enumerate() {
            for col in 0..3 {
                if bits & (4 >> col) != 0 {
                    let x = (i as f32 * 4. + col as f32 - 13.) * 0.055;
                    sign.panel(m, -Z, x, 2.855 - row as f32 * 0.055, [0.055, 0.055], LIGHT);
                }
            }
        }
    }
}

fn maupas() -> Model {
    let mut m = Model::new(13., 357.);
    let w = Wing::new(Vec3::ZERO, 69.5, [9.7, 10.2], 3.35, 0.78);
    let main = Wing {
        center: w.rotate(vec3(-0.2, 0.25, 0.35)),
        ..w
    };
    main.house(&mut m, STONE, SLATE, 0.26, 0.);
    main.row(&mut m, X, 1.28, 4, [1.1, 1.15], Some(RED));
    main.row(&mut m, Z, 1.28, 2, [1., 1.2], Some(RED));
    main.door(&mut m, Z, 0., RED);
    for x in [-3., 2.] {
        main.block(
            &mut m.detail,
            vec3(x, 4.28, 0.),
            vec3(0.32, 1.45, 0.32),
            SLATE,
        );
    }
    w.landing(
        &mut m,
        vec3(5.8, -4., 2.5),
        vec3(2.45, 8.3, 7.9),
        BASE,
        false,
    );
    railing(w, &mut m, 7., 2.5, 7.9, TIMBER);
    m
}

fn railing(w: Wing, m: &mut Model, x: f32, z: f32, length: f32, finish: Finish) {
    for h in [0.75, 1.34] {
        w.slab(
            &mut m.detail,
            vec3(x, h, z),
            vec3(0.1, 0.09, length),
            finish,
        );
    }
    let n = length.ceil() as usize;
    for i in 0..=n {
        w.slab(
            &mut m.detail,
            vec3(x, 0.72, z + length * (i as f32 / n as f32 - 0.5)),
            vec3(0.08, 1.27, 0.08),
            finish,
        );
    }
}

fn vault(angle: f32, width: f32, bearing: f32, door: Finish) -> Model {
    let mut m = Model::new(7., bearing);
    let w = Wing::new(Vec3::ZERO, angle, [6.48, width], 0.86, 2.38);
    w.walls(&mut m, [STONE; 2], |_| w.eave);
    let point = |x, i, r| {
        let (s, c) = (std::f32::consts::PI * i as f32 / 16.).sin_cos();
        vec3(x, w.eave + (w.rise + r) * s, (w.z + r) * c)
    };
    // Close the overhang where the barrel roof meets the rounded wall.
    let x = w.x - 0.12;
    w.face(
        &mut m.shell,
        &[
            point(-x, 0, 0.13),
            point(x, 0, 0.13),
            point(w.x, 0, 0.),
            point(w.x, 16, 0.),
            point(x, 16, 0.13),
            point(-x, 16, 0.13),
            point(-w.x, 16, 0.),
            point(-w.x, 0, 0.),
        ],
        -Vec3::Y,
        IRON,
    );
    for i in 0..16 {
        w.face(
            &mut m.shell,
            &[
                point(-x, i, 0.13),
                point(x, i, 0.13),
                point(x, i + 1, 0.13),
                point(-x, i + 1, 0.13),
            ],
            Vec3::Y,
            IRON,
        );
        for s in [-1., 1.] {
            let end = s * w.x;
            w.face(
                &mut m.shell,
                &[
                    point(s * x, i, 0.13),
                    point(end, i, 0.),
                    point(end, i + 1, 0.),
                    point(s * x, i + 1, 0.13),
                ],
                s * X,
                IRON,
            );
            w.face(
                &mut m.shell,
                &[
                    vec3(end, w.eave, 0.),
                    point(end, i, 0.),
                    point(end, i + 1, 0.),
                ],
                end * X,
                STONE,
            );
        }
    }
    w.chimney(&mut m, 2.);
    w.door(&mut m, X, -0.43, door);
    if door == GREEN {
        w.panel(&mut m, X, 0.84, 1.34, [0.65, 0.72], GREEN);
    } else {
        // At La Besurta the barred light belongs to the steel door.
        let inset = Wing {
            x: w.x + 0.051,
            ..w
        };
        inset.panel(&mut m, X, -0.43, 1.29, [0.61, 0.74], WINDOW);
        for z in [-0.59, -0.43, -0.27] {
            w.slab(
                &mut m.detail,
                vec3(w.x + 0.115, 1.66, z),
                vec3(0.035, 0.77, 0.033),
                TRIM,
            );
        }
    }
    m
}

fn molieres() -> Model {
    let mut m = Model::new(7., 101.);
    let w = Wing::new(Vec3::ZERO, 21.5, [5.47, 3.7], 2.65, 0.42);
    let white = [227, 230, 225, 0];
    w.walls(&mut m, [white; 2], |_| w.eave);
    let stripe = w.outline(0.015);
    w.band(
        &mut m.shell,
        &stripe.map(|p| p + Vec3::Y * 1.345),
        &stripe.map(|p| p + Vec3::Y * 1.895),
        [[197, 44, 40, 0]; 2],
    );
    let base = w.outline(0.).map(|p| p + Vec3::Y * w.eave);
    let rim = outline(w.x, 1.53, 0.27).map(|p| p + Vec3::Y * 3.);
    let top = outline(w.x - 0.09, 1.43, 0.23).map(|p| p + Vec3::Y * 3.07);
    w.band(&mut m.shell, &base, &rim, [white; 2]);
    w.band(&mut m.shell, &rim, &top, [white; 2]);
    w.face(&mut m.shell, &top, Vec3::Y, white);
    w.panel(&mut m, -X, 0., 1.24, [0.9, 0.84], WINDOW);
    w.panel(&mut m, X, 0., 0.3, [1.05, 2.18], IRON);
    Wing { x: w.x + 0.04, ..w }.panel(&mut m, X, 0., 1.26, [0.76, 0.88], WINDOW);
    w.slab(
        &mut m.detail,
        vec3(3.28, 0.22, 0.),
        vec3(1.2, 0.16, 3.5),
        IRON,
    );
    railing(w, &mut m, 3.84, 0., 3.45, IRON);
    m
}

fn coronas() -> Model {
    let mut m = Model::new(9., 217.);
    let w = Wing::new(Vec3::ZERO, -58.7, [8.25, 6.15], 2.85, 0.72);
    let wall = [186, 202, 174, 0];
    let slope = |p: Vec3| 3.21 - p.z * 0.117;
    w.walls(&mut m, [wall; 2], |p| slope(p) - 0.16);
    let edge = outline(4.52, 3.75, 0.55).map(|p| p - Z * 0.35);
    let inset = outline(4.4, 3.63, 0.43).map(|p| p - Z * 0.35);
    let base = edge.map(|p| p + Vec3::Y * (slope(p) - 0.16));
    let top = inset.map(|p| p + Vec3::Y * slope(p));
    w.band(&mut m.shell, &base, &top, [ZINC; 2]);
    w.face(&mut m.shell, &base, -Vec3::Y, TRIM);
    w.face(&mut m.shell, &top, Vec3::Y, ZINC);
    for x in [-3.91, 0., 3.91] {
        w.block(
            &mut m.shell,
            vec3(x, 1.78, -3.3),
            vec3(0.52, 3.6, 0.62),
            STONE,
        );
    }
    w.door(&mut m, -Z, -1.7, TIMBER);
    w.panel(&mut m, -Z, 1.73, 0.84, [1.4, 1.91], WINDOW);
    m
}

fn cabin(id: &str) -> Option<Model> {
    let (angle, size, eave, rise, wall, roof, bearing) = match id {
        "way/390798950" => (59.65, [4.58, 3.93], 2.35, 1.38, STONE, SLATE, 145.), // Lliterola
        "way/192747802" => (-54.36, [10.07, 4.76], 3.02, 1.91, STONE, IRON, 122.), // Santa Ana
        "way/569386142" => (-38.2, [4.98, 4.35], 2.42, 2.34, TIMBER, ZINC, 161.), // Angliós
        "way/983797423" => (-5.94, [5.36, 4.45], 2.42, 1.14, STONE, SLATE, 69.),  // Pomero
        "way/390281738" => (
            -67.7,
            [9.53, 6.85],
            1.06,
            5.6,
            [117, 137, 149, 3],
            SLATE,
            126.,
        ), // Cap de la Vall
        _ => return None,
    };
    let mut m = Model::new(size[0], bearing);
    let w = Wing::new(Vec3::ZERO, angle, size, eave, rise);
    w.house(
        &mut m,
        wall,
        roof,
        0.25,
        if id == "way/390798950" { 0.72 } else { 0. },
    );
    match id {
        "way/390798950" => {
            w.chimney(&mut m, -1.5);
            w.door(&mut m, -Z, 0.65, IRON);
            w.panel(&mut m, X, 0., 1.45, [0.6, 0.55], TRIM);
        }
        "way/192747802" => {
            w.door(&mut m, X, -1., GREEN);
            w.panel(&mut m, X, 0.9, 0.31, [1.42, 2.14], TRIM);
            w.panel(&mut m, X, 0., 3., [0.58, 0.62], TRIM);
            w.row(&mut m, Z, 1.2, 2, [0.82, 1.], Some(GREEN));
        }
        "way/569386142" => {
            w.door(&mut m, X, 0.68, TIMBER);
            w.panel(&mut m, X, -0.86, 1.25, [0.83, 0.98], TRIM);
        }
        "way/983797423" => {
            w.chimney(&mut m, -1.73);
            w.door(&mut m, X, 0.72, RED);
            w.landing(
                &mut m,
                vec3(w.x + 0.65, -2.39, 0.),
                vec3(1.33, 5.25, 4.),
                BASE,
                true,
            );
            railing(w, &mut m, w.x + 1.23, -0.65, 2.5, IRON);
        }
        _ => {
            for s in [-1., 1.] {
                w.panel(&mut m, s * X, -0.87, 1.45, [1.3, 1.18], TRIM);
                w.panel(&mut m, s * X, 0.87, 1.45, [1.3, 1.18], TRIM);
                let x = s * (w.x + 0.04);
                w.face(
                    &mut m.shell,
                    &[
                        vec3(x, 3.4, -1.88),
                        vec3(x, 3.4, 1.88),
                        vec3(x, w.ridge_height() - 0.16, 0.),
                    ],
                    s * X,
                    TIMBER,
                );
            }
        }
    }
    Some(m)
}
