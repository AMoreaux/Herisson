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

fn renclusa() -> Model {
    let mut m = Model::new(33., 267.);
    let w = Wing::new(Vec3::ZERO, 61.5, [20., 8.], 6.2, 3.55);
    let main = Wing {
        center: w.rotate(vec3(-8., 0.35, -1.6)),
        ..w
    };
    main.house(&mut m, STONE, SLATE, 0.28, 0.);
    main.row(&mut m, Z, 3.97, 5, [1.10, 1.42], Some(GREEN));
    for x in [-8., -4., 0., 8.] {
        main.panel(&mut m, Z, x, 1.28, [1.18, 1.35], WINDOW);
        for d in [-0.88, 0.88] {
            main.panel(&mut m, Z, x + d, 1.28, [0.52, 1.35], GREEN);
        }
    }
    for y in [1.32, 3.97] {
        main.row(&mut m, -X, y, 2, [1.08, 1.3], Some(GREEN));
        main.row(&mut m, -Z, y, 6, [0.98, 1.3], Some(GREEN));
    }
    main.skylights(&mut m, 1., 6, 0.34);
    main.chimney(&mut m, -6.);
    // The stone party walls project above the roof in steps.
    for end in [-main.x, main.x] {
        for step in 0..5 {
            main.block(
                &mut m.detail,
                vec3(end, 6.42 + step as f32 * 0.76, 0.),
                vec3(0.42, 0.8, 8.35 - step as f32 * 1.6),
                STONE,
            );
        }
    }
    let porch = Wing::new(
        w.rotate(vec3(-4.15, 0., 3.4)),
        151.5,
        [2.45, 3.1],
        2.65,
        0.95,
    );
    porch.house(&mut m, STONE, SLATE, 0.23, 0.);
    porch.door(&mut m, X, 0., GREEN);
    // Level stone forecourt between the porch and the return wing.
    w.landing(
        &mut m,
        vec3(-6., -3.32, 5.),
        vec3(15., 6., 5.4),
        BASE,
        false,
    );
    w.steps(&mut m, Z, vec3(-4.15, -0.5, 7.7));
    for x in [-10.8, -7.5, -0.8] {
        let table = vec3(x, -0.32, 5.4);
        w.slab(
            &mut m.detail,
            table + Vec3::Y * 0.75,
            vec3(2.35, 0.09, 0.78),
            TIMBER,
        );
        for s in [-1., 1.] {
            w.slab(
                &mut m.detail,
                table + vec3(0., 0.43, s * 0.7),
                vec3(2.35, 0.09, 0.32),
                TIMBER,
            );
            let leg = table + vec3(s * 0.83, 0.35, 0.);
            w.slab(&mut m.detail, leg, vec3(0.13, 0.72, 0.55), TIMBER);
            w.slab(&mut m.detail, leg, vec3(0.13, 0.1, 1.58), TIMBER);
        }
    }
    let east = Wing::new(
        w.rotate(vec3(8., -0.7, -1.55)),
        61.5,
        [12., 10.2],
        5.65,
        3.3,
    );
    east.house(&mut m, STONE, IRON, 0.24, 0.);
    for side in [X, -Z, Z] {
        east.row(&mut m, side, 3.6, 3, [1., 1.24], Some(GREEN));
        east.row(&mut m, side, 1., 3, [1., 1.24], Some(GREEN));
    }
    let north = Wing::new(
        w.rotate(vec3(5.55, -1.45, 8.7)),
        151.5,
        [10.4, 7.2],
        3.7,
        2.4,
    );
    north.house(&mut m, STONE, SLATE, 0.25, 0.);
    north.skylights(&mut m, 1., 2, 0.97);
    north.row(&mut m, Z, 1.6, 4, [1., 1.24], Some(GREEN));
    north.row(&mut m, X, 1.6, 2, [1., 1.24], Some(GREEN));
    let rear = Wing::new(w.rotate(vec3(-2.4, 1.2, -7.)), 61.5, [9.1, 3.1], 3.2, 1.2);
    rear.house(&mut m, STONE, SLATE, 0.2, 0.);
    rear.row(&mut m, -Z, 1.2, 3, [1.3, 1.3], None);
    m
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
        hall.panel(&mut m, s * X, 0., 1.1, [1.32, 1.9], WINDOW);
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
    hall.skylights(&mut m, -1., 4, 0.98);
    let porch = Wing::new(w.rotate(vec3(-2.1, 0., -1.9)), -54.7, [5.9, 5.], 3.2, 1.7);
    porch.house(&mut m, STONE, ZINC, 0.15, 0.);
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
    for i in 0..32 {
        let t = (i % 16) as f32 / 15.;
        let z = (if i < 16 { t } else { 1. - t }) * 5. - 2.5;
        w.slab(
            &mut m.detail,
            vec3(w.x + 0.62, 0.18 * i as f32 - 0.09, z),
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
    for side in [X, -X] {
        w.row(&mut m, side, 0.48, 6, [1.78, 2.38], None);
        w.row(&mut m, side, 4., 4, [1.3, 1.87], None);
    }
    w.row(&mut m, Z, 1.2, 5, [1.3, 1.5], None);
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
    w.panel(
        &mut m,
        X,
        0.84,
        1.34,
        [0.65, 0.72],
        if door == GREEN { GREEN } else { WINDOW },
    );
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
