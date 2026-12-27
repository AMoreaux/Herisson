//! Simplified footprints © OpenStreetMap contributors (ODbL).
//! See docs/refuges.md for sources. Angles run from east towards north.
//! View bearings are compass bearings from the hut to the camera.
use super::*;

mod renclusa;

const X: Vec3 = Vec3::X;
const Z: Vec3 = Vec3::Z;
const GREEN: Finish = [38, 101, 69, 3];
const RED: Finish = [149, 53, 38, 3];
const LIGHT: Finish = [218, 210, 192, 0];
const IRON: Finish = [101, 115, 124, 4];

pub fn model(id: &str) -> Option<Model> {
    let mut m = match id {
        "way/220270171" => renclusa::model(),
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
        .chain(&m.terrace)
        .map(|p| p.position[1])
        .fold(0., f32::max);
    Some(m)
}

impl Wing {
    /// Raised joinery around an existing opening. Leave the two glazing
    /// triangles intact so the evening light still covers the whole pane.
    fn frame(
        self,
        m: &mut Model,
        side: Vec3,
        at: f32,
        bottom: f32,
        size: [f32; 2],
        finish: Finish,
    ) {
        let along = side.abs().zyx();
        let [width, height] = size;
        let c = side * vec3(self.x + 0.075, 0., self.z + 0.075)
            + along * at
            + Vec3::Y * (bottom + height * 0.5);
        let depth = side.abs() * 0.16;
        for sign in [-1., 1.] {
            self.slab(
                &mut m.detail,
                c + along * (sign * (width + 0.09) * 0.5),
                depth + along * 0.09 + Vec3::Y * height,
                finish,
            );
            self.slab(
                &mut m.detail,
                c + Vec3::Y * (sign * (height + 0.09) * 0.5),
                depth + along * (width + 0.18) + Vec3::Y * 0.09,
                finish,
            );
        }
    }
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
        // The small roof lights run in alternating high and low groups.
        for (i, offset) in [-0.12, 0.12, -0.12, -0.12, 0.12, -0.12, -0.12, 0.12]
            .into_iter()
            .enumerate()
        {
            let mid = (i as f32 - 3.5) * w.x * 0.212;
            let point = |dx: f32, f: f32| {
                let t = f + offset;
                vec3(mid + dx, w.eave + w.rise * (1. - t) + 0.085, w.z * t)
            };
            w.face(
                &mut m.detail,
                &[
                    point(-0.49, 0.34),
                    point(0.49, 0.34),
                    point(0.49, 0.62),
                    point(-0.49, 0.62),
                ],
                Vec3::Y,
                WINDOW,
            );
        }
        w.row(&mut m, -facade, 3.8, 1, [1.05, 2.9], None);
        w.row(&mut m, facade, 4., 4, [0.82, 2.35], None);
        // A single ribbon of glass below the four upright openings.
        let ribbon = [w.z * 1.2, 1.20];
        w.panel(&mut m, facade, 0., 1.56, ribbon, WINDOW);
        w.frame(&mut m, facade, 0., 1.56, ribbon, SLATE);
        for i in -2..=2 {
            w.slab(
                &mut m.detail,
                facade * (w.x + 0.085) + vec3(0., 2.16, i as f32 * ribbon[0] / 6.),
                vec3(0.1, 1.20, 0.06),
                SLATE,
            );
        }
        // Dark base under the projecting silver cladding.
        w.slab(
            &mut m.detail,
            facade * (w.x + 0.04) + Vec3::Y * 0.49,
            vec3(0.12, 0.88, 2. * w.z - 0.8),
            TRIM,
        );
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
    side_stairs(
        w,
        &mut m,
        Z,
        vec3(0., 0.24, w.z),
        [1.95, 2.2],
        [25, 27],
        STONE,
    );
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
    w.doorway(&mut m, Z, 0., TIMBER);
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
    for z in [-6.6, 0., 6.6] {
        m.clearance_points.push(w.rotate(vec3(-9.45, 0.17, z)));
    }
    w.stepped_landing(&mut m, -X, vec3(-w.x, 0.25, 0.), [2.9, 13.6], 12, TIMBER);
    w.door(&mut m, -Z, 0., TRIM);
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
    // The slatted timber canopy shades the western group of patio doors.
    // Its last upright is set back from the central entrance and GPS path.
    for x in [-12.18, -8.97, -5.42, -1.96] {
        b.slab(
            &mut m.detail,
            vec3(x, 1.09, -b.z - 2.01),
            vec3(0.16, 3.32, 0.16),
            TIMBER,
        );
    }
    b.slab(
        &mut m.detail,
        vec3(-7.07, 2.77, -b.z - 2.01),
        vec3(10.75, 0.19, 0.16),
        wood,
    );
    for i in 0..18 {
        b.slab(
            &mut m.detail,
            vec3(-12.28 + i as f32 * 0.61, 2.92, -b.z - 1.11),
            vec3(0.12, 0.14, 2.26),
            TIMBER,
        );
    }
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
    maupas_terrace(w, &mut m);
    // The chase camera skims this gable when turning onto the stairs.
    // Only cut away the refuge inside its actual roof outline.
    let overhang = 0.26;
    m.cutaway_margin = overhang;
    main.house(&mut m, STONE, SLATE, overhang, 0.);
    // Three shutters in a continuous recess over the terrace wall.
    main.panel(&mut m, X, 0., 1.36, [6.36, 1.29], TRIM);
    main.frame(&mut m, X, 0., 1.36, [6.36, 1.29], STONE);
    let inset = Wing {
        x: main.x + 0.04,
        ..main
    };
    for z in [-2.1, 0., 2.1] {
        inset.panel(&mut m, X, z - 0.40, 1.45, [1.10, 1.11], WINDOW);
        inset.panel(&mut m, X, z + 0.58, 1.45, [0.78, 1.11], RED);
    }
    let sill = main.doorway(&mut m, Z, 0., RED);
    // Keep both treads within the narrow end of the terrace.
    for (depth, drop) in [(0.155, 0.), (0.465, 0.18)] {
        main.landing(
            &mut m,
            sill + vec3(0., -0.09 - drop, depth),
            vec3(1.55, 0.18, 0.31),
            STONE,
        );
    }
    main.frame(&mut m, Z, 0., 0.28, [1.15, 2.1], STONE);
    Wing {
        z: main.z + 0.07,
        ..main
    }
    .panel(&mut m, Z, 0., 1.61, [0.78, 0.55], WINDOW);
    for x in [-3., 2.] {
        main.block(
            &mut m.detail,
            vec3(x, 4.28, 0.),
            vec3(0.32, 1.45, 0.32),
            SLATE,
        );
    }
    m
}

fn maupas_terrace(w: Wing, m: &mut Model) {
    // The trail arrives on -Z. Turn around the window gable (+X) to
    // reach the existing doorstep on +Z, two risers below the sill.
    let deck = 0.15;
    let front = -1.45;
    let back = 8.2;
    let end = -1.05;
    let gable = [4.6, 7.];
    let entrance = [5.45, back];
    let mut paving = |[left, right]: [f32; 2], [near, far]: [f32; 2], height: f32| {
        let cap = vec3(right - left, 0.08, far - near);
        let center = vec3((left + right) * 0.5, height - 0.04, (near + far) * 0.5);
        w.landing(m, center, cap, STONE);
        w.slab(
            &mut m.terrace,
            center - Vec3::Y * 4.04,
            vec3(cap.x, 8., cap.z),
            BASE,
        );
    };
    paving(gable, [front, back], deck);
    paving([end, gable[0]], entrance, deck);

    // Continue below the slope so even the downhill edge meets the ground.
    let run = 0.31;
    let rise = 0.18;
    for i in 1..=14 {
        let z = front - run * i as f32;
        paving(gable, [z, z + run], deck - rise * i as f32);
    }
    // The uphill path approaches the other end diagonally. Flare the lower
    // treads towards it so walkers meet the first riser, not the side wall.
    let flare = 0.24;
    for i in 1..=7 {
        let x = end - run * i as f32;
        let edge = back + flare * i as f32;
        paving([x, x + run], [entrance[0], edge], deck - rise * i as f32);
    }

    // Both ends are open at ground level. Follow the outside edge of each
    // flight so a diagonal approach cannot cut across the retaining wall.
    let outer = gable[1] - 0.1;
    let corner = back - 0.1;
    let first = vec3(outer, deck, front);
    let last = vec3(end, deck, corner);
    let rail = [
        first - vec3(0., rise, run) * 12.,
        first,
        vec3(outer, deck, corner),
        last,
        last + vec3(-run, -rise, flare) * 6.,
    ];
    railing(w, m, &rail, TIMBER);
}

fn railing(w: Wing, m: &mut Model, rail: &[Vec3], finish: Finish) {
    let post = |m: &mut Model, foot| {
        w.slab(
            &mut m.terrace,
            foot + Vec3::Y * 0.57,
            vec3(0.1, 1.27, 0.1),
            finish,
        );
    };
    post(m, rail[0]);
    for pair in rail.windows(2) {
        let [a, b] = [pair[0], pair[1]];
        let delta = b - a;
        let top = 1.19;
        m.barriers
            .push([a, b].map(|p| w.center + w.rotate(p + Vec3::Y * top)));
        let spans = delta.xz().length().ceil() as usize;
        for i in 1..=spans {
            post(m, a.lerp(b, i as f32 / spans as f32));
        }
        let side = delta.cross(Vec3::Y).normalize() * 0.05;
        let up = Vec3::Y * 0.045;
        for h in [0.6, top] {
            let a = a + Vec3::Y * h;
            let b = b + Vec3::Y * h;
            for (u, v) in [(side, up), (up, side), (-side, up), (-up, side)] {
                w.face(
                    &mut m.terrace,
                    &[a + u - v, a + u + v, b + u + v, b + u - v],
                    u,
                    finish,
                );
            }
        }
    }
}

// On a steep downhill face, run the flights along the contour. The deck
// stays level with the door and the outer rail guides both approaches.
fn side_stairs(
    w: Wing,
    m: &mut Model,
    side: Vec3,
    sill: Vec3,
    [depth, width]: [f32; 2],
    counts: [usize; 2],
    finish: Finish,
) {
    let along = side.abs().zyx();
    let center = sill + side * (depth * 0.5);
    let mut tread = |top: Vec3, length: f32| {
        let cap = side.abs() * depth + along * length + Vec3::Y * 0.12;
        let p = top - Vec3::Y * 0.06;
        w.landing(m, p, cap, finish);
        w.slab(
            &mut m.terrace,
            top - Vec3::Y * 3.12,
            side.abs() * depth + along * length + Vec3::Y * 6.,
            BASE,
        );
    };
    tread(center, width);
    let edge = sill + side * (depth - 0.07);
    let mut rail = [edge; 4];
    for (index, sign) in [-1., 1.].into_iter().enumerate() {
        let dir = along * sign;
        let start = center + dir * (width * 0.5);
        let delta = dir * 0.26 - Vec3::Y * 0.18;
        for i in 1..=counts[index] {
            tread(start + delta * i as f32 - dir * 0.13, 0.26);
        }
        rail[1 + index] = edge + dir * (width * 0.5);
        rail[index * 3] = rail[1 + index] + delta * (counts[index] - 1) as f32;
    }
    railing(w, m, &rail, IRON);
}

fn vault(angle: f32, width: f32, bearing: f32, door: Finish) -> Model {
    let mut m = Model::new(8., bearing);
    let w = Wing::new(Vec3::ZERO, angle, [6.48, width], 0.86, 2.38);
    w.walls(&mut m, [STONE; 2], |_| w.eave);
    let skin = if door == GREEN { ZINC } else { IRON };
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
        skin,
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
            skin,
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
                skin,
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
    if door == GREEN {
        // The uphill ground at Ardonés used to cover the bottom of the door.
        m.clearance_points.push(w.rotate(vec3(w.x, 0.06, -0.43)));
    }
    w.door(&mut m, X, -0.43, door);
    w.frame(&mut m, X, -0.43, 0.28, [1.15, 2.1], STONE);
    if door == GREEN {
        w.panel(&mut m, X, 0.84, 1.16, [0.65, 1.02], GREEN);
        w.frame(&mut m, X, 0.84, 1.16, [0.65, 1.02], LIGHT);
        // Sheet overlaps on the barrel roof of Ardonés.
        for i in [3, 6, 10, 13] {
            let a = point(-x, i, 0.145);
            let b = point(x, i, 0.145);
            w.slab(
                &mut m.detail,
                (a + b) * 0.5,
                vec3(2. * x, 0.038, 0.038),
                ZINC,
            );
        }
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
    let mut m = Model::new(8., 101.);
    let w = Wing::new(Vec3::ZERO, 21.5, [5.47, 3.7], 2.65, 0.42);
    let white = [227, 230, 225, 0];
    let sill = vec3(w.x, 0.30, 0.);
    m.doorstep = Some(w.rotate(sill + X * 0.78).xz());
    m.entrance = Some((w.rotate(sill + vec3(0.09, 1.25, 0.)), w.rotate(X)));
    m.clearance_points.push(w.rotate(vec3(w.x, 0.22, 1.75)));
    side_stairs(w, &mut m, X, sill, [1.55, 3.5], [16, 5], IRON);
    // The lower flight continues past the corner of the hut.
    railing(
        w,
        &mut m,
        &[sill - Z * 1.75, sill - Z * 5.65 - Vec3::Y * 2.7],
        IRON,
    );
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
    // The prefabricated sections have visible joints over the curved edge.
    for i in -2..=2 {
        let x = i as f32 * 1.04;
        for side in [-1., 1.] {
            w.slab(
                &mut m.detail,
                vec3(x, 1.44, side * (w.z + 0.025)),
                vec3(0.026, 2.41, 0.047),
                IRON,
            );
            let a = vec3(x, 2.63, side * 1.88);
            let b = vec3(x, 3.10, side * 1.43);
            let strip = X * 0.04;
            w.face(&mut m.detail, &[a, b, b + strip, a + strip], Vec3::Y, IRON);
        }
        w.slab(
            &mut m.detail,
            vec3(x, 3.08, 0.),
            vec3(0.04, 0.03, 2.88),
            IRON,
        );
    }
    w.slab(
        &mut m.detail,
        vec3(-1.66, 3.27, 0.48),
        vec3(0.22, 0.44, 0.22),
        IRON,
    );
    w.slab(
        &mut m.detail,
        vec3(-1.66, 3.52, 0.48),
        vec3(0.36, 0.07, 0.36),
        TRIM,
    );
    m
}

fn coronas() -> Model {
    let mut m = Model::new(9., 217.);
    let w = Wing::new(Vec3::ZERO, -58.7, [8.25, 6.15], 2.85, 0.72);
    let wall = [187, 217, 201, 0];
    let slope = |p: Vec3| 3.21 - p.z * 0.117;
    w.walls(&mut m, [wall; 2], |p| slope(p) - 0.16);
    // A deep, pale green soffit rests on three freestanding stone piers.
    let edge = outline(4.52, 4.20, 0.55).map(|p| p - Z * 0.80);
    let inset = outline(4.4, 4.08, 0.43).map(|p| p - Z * 0.80);
    let base = edge.map(|p| p + Vec3::Y * (slope(p) - 0.16));
    let top = inset.map(|p| p + Vec3::Y * slope(p));
    w.band(&mut m.shell, &base, &top, [ZINC; 2]);
    w.face(&mut m.shell, &base, -Vec3::Y, wall);
    w.face(&mut m.shell, &top, Vec3::Y, ZINC);
    for x in [-3.91, 0., 3.91] {
        w.block(
            &mut m.shell,
            vec3(x, 1.51, -4.46),
            vec3(0.52, 4.13, 0.62),
            STONE,
        );
    }
    w.door(&mut m, -Z, -1.7, TIMBER);
    w.frame(&mut m, -Z, -1.7, 0.28, [1.15, 2.1], wall);
    w.panel(&mut m, -Z, -2.83, 2.16, [0.65, 0.27], LIGHT);
    w.panel(&mut m, -Z, 1.73, 0.68, [1.28, 1.76], WINDOW);
    w.frame(&mut m, -Z, 1.73, 0.68, [1.28, 1.76], wall);
    w.slab(
        &mut m.detail,
        vec3(1.73, 0.57, -w.z - 0.19),
        vec3(1.56, 0.15, 0.45),
        STONE,
    );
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
            [51, 74, 73, 4], // dark green-grey roof in the PNOA orthophoto
            126.,
        ), // Cap de la Vall
        _ => return None,
    };
    let mut m = Model::new(f32::max(size[0], 8.), bearing);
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
            m.span = 11.;
            let sill = w.doorway(&mut m, -Z, 0.65, IRON);
            w.stepped_landing(&mut m, -Z, sill, [0.31, 1.55], 23, STONE);
            w.panel(&mut m, X, 0., 1.45, [0.6, 0.55], TRIM);
            w.frame(&mut m, X, 0., 1.45, [0.6, 0.55], STONE);
            w.frame(&mut m, -Z, 0.65, 0.28, [1.15, 2.1], STONE);
            // Black timber lintel over the narrow opening at Lliterola.
            w.slab(
                &mut m.detail,
                vec3(0.65, 2.37, -w.z - 0.09),
                vec3(1.59, 0.17, 0.23),
                TRIM,
            );
        }
        "way/192747802" => {
            w.door(&mut m, X, -1., GREEN);
            w.panel(&mut m, X, 0.9, 0.31, [1.42, 2.14], TRIM);
            w.frame(&mut m, X, -1., 0.28, [1.15, 2.1], STONE);
            w.frame(&mut m, X, 0.9, 0.31, [1.42, 2.14], STONE);
            // Santa Ana has a small green hatch with a timber hood.
            w.panel(&mut m, X, -0.31, 2.71, [0.49, 0.71], GREEN);
            w.slab(
                &mut m.detail,
                vec3(w.x + 0.21, 3.52, -0.31),
                vec3(0.51, 0.12, 0.92),
                TIMBER,
            );
            w.slab(
                &mut m.detail,
                vec3(w.x + 0.20, 0.54, 0.10),
                vec3(0.41, 0.17, 1.04),
                TIMBER,
            );
            w.row(&mut m, Z, 1.2, 2, [0.82, 1.], Some(GREEN));
        }
        "way/569386142" => {
            w.door(&mut m, X, 0.68, TIMBER);
            w.frame(&mut m, X, 0.68, 0.28, [1.15, 2.1], TRIM);
            w.panel(&mut m, X, -0.86, 1.25, [0.83, 0.98], TIMBER);
            w.frame(&mut m, X, -0.86, 1.25, [0.83, 0.98], TRIM);
            for h in [1.38, 2.09] {
                w.slab(
                    &mut m.detail,
                    vec3(w.x + 0.11, h, -0.86),
                    vec3(0.08, 0.077, 0.82),
                    TRIM,
                );
            }
            // Deep ridge post and tie beam on the timber front at Angliós.
            w.slab(
                &mut m.detail,
                vec3(w.x + 0.085, 2.53, 0.),
                vec3(0.16, 0.16, 3.86),
                TRIM,
            );
            w.slab(
                &mut m.detail,
                vec3(w.x + 0.085, 3.47, 0.),
                vec3(0.16, 1.82, 0.16),
                TRIM,
            );
            w.slab(
                &mut m.detail,
                vec3(w.x + 0.1, 1.89, 0.68),
                vec3(0.05, 0.27, 0.42),
                LIGHT,
            );
        }
        "way/983797423" => {
            w.chimney(&mut m, -1.73);
            m.span = 16.;
            w.doorway(&mut m, X, 0.72, RED);
            w.frame(&mut m, X, 0.72, 0.28, [1.15, 2.1], STONE);
            for h in [0.62, 1.95] {
                w.slab(
                    &mut m.detail,
                    vec3(w.x + 0.11, h, 0.72),
                    vec3(0.06, 0.064, 0.91),
                    TRIM,
                );
            }
            w.stepped_landing(&mut m, X, vec3(w.x, 0.24, 0.), [1.33, 4.], 31, STONE);
            railing(
                w,
                &mut m,
                &[
                    vec3(w.x, 0.24, -1.94),
                    vec3(w.x + 1.23, 0.24, -1.94),
                    vec3(w.x + 1.23, 0.24, -0.095),
                ],
                ZINC,
            );
        }
        _ => {
            // Cap de la Vall. Keep the existing gable openings. Only the
            // roof and orientation can be checked in the aerial view.
            w.slab(
                &mut m.detail,
                vec3(0., w.ridge_height(), 0.),
                vec3(2. * w.x + 0.21, 0.09, 0.35),
                roof,
            );
            for s in [-1., 1.] {
                for z in [-0.87, 0.87] {
                    w.panel(&mut m, s * X, z, 1.45, [1.3, 1.18], TRIM);
                    w.frame(&mut m, s * X, z, 1.45, [1.3, 1.18], TIMBER);
                }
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
